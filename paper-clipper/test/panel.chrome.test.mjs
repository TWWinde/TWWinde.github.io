// Renders the real panel.html + panel.js in headless Chrome with a fake `chrome` and a fake backend
// (test/fake-chrome.js, injected by this test's server in front of lib.js), one scenario per state.
// Set SHOTS=<dir> to also save a PNG screenshot of each state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { haveChrome, serve, withProfile, dumpDom, screenshot } from "./chrome-util.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.env.SHOTS;

async function panelUnderTest() {
  const html = await readFile(join(ROOT, "panel.html"), "utf8");
  const marker = '<script src="lib.js"></script>';
  assert.ok(html.includes(marker));
  return ["text/html; charset=utf-8", html.replace(marker, '<script src="test/fake-chrome.js"></script>\n  ' + marker)];
}

function unescapeHtml(s) {
  return s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

async function render(origin, state, budget, extra = "") {
  const url = `${origin}/panel-under-test.html?state=${state}${extra}`;
  const dom = await withProfile((p) => dumpDom(url, p, budget));
  const m = /<script type="application\/json" id="calls">([\s\S]*?)<\/script>/.exec(dom);
  const calls = m ? JSON.parse(m[1]) : [];
  const main = /<main id="view"[^>]*>([\s\S]*?)<\/main>/.exec(dom);
  const text = unescapeHtml((main ? main[1] : "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  if (SHOTS) {
    await mkdir(SHOTS, { recursive: true });
    await withProfile((p) => screenshot(url, join(SHOTS, `panel-${state}.png`), p, "600,560", Math.max(budget, 3000)));
  }
  return { dom, calls, text, fetches: calls.filter((c) => c.fetch).map((c) => c.fetch) };
}

test("panel states", { skip: !haveChrome && "Chrome not found" }, async (t) => {
  const { server, origin } = await serve(ROOT, { "/panel-under-test.html": panelUnderTest });
  t.after(() => server.close());

  await t.test("not connected", async () => {
    const r = await render(origin, "notconnected", 1500);
    assert.match(r.text, /还没有连接到你的文献库/);
    assert.match(r.dom, />打开文献库</);
    assert.equal(r.fetches.length, 0);
  });

  await t.test("expired token", async () => {
    const r = await render(origin, "expired", 1500);
    assert.match(r.text, /连接已失效/);
    assert.equal(r.fetches.length, 0);
  });

  await t.test("new paper", async () => {
    const r = await render(origin, "new", 1500);
    assert.match(r.dom, /One-step Diffusion with Distribution Matching Distillation<\/textarea>/);
    assert.match(r.text, /Tianwei Yin, Michaël Gharbi, Richard Zhang 等 7 人/);
    assert.match(r.text, /扩散模型蒸馏/);
    assert.match(r.dom, /生成中文总结/);
    assert.match(r.dom, /aria-pressed="false"/);
    assert.doesNotMatch(r.dom, /aria-pressed="true"/); // nothing preselected
    // The hostile category name is shown as text, not parsed as markup.
    assert.doesNotMatch(r.dom, /<img src="?x/);
    assert.match(r.dom, /&lt;img src=x onerror=alert\(1\)&gt;/);
    const lookup = r.fetches[0];
    assert.equal(lookup.path, "/papers/lookup?url=" + encodeURIComponent("https://arxiv.org/abs/2311.18828"));
    assert.equal(lookup.auth, "Bearer aGVsbG8.d29ybGQ");
    assert.ok(r.calls.some((c) => Array.isArray(c.executeScript) && c.executeScript[0] === "extract.js"));
  });

  await t.test("no AI configured hides the summary checkbox", async () => {
    const r = await render(origin, "noai", 1500);
    assert.doesNotMatch(r.dom, /生成中文总结/);
  });

  await t.test("saving (request in flight; double click sends once)", async () => {
    const r = await render(origin, "saving", 2000);
    assert.match(r.dom, /disabled="">保存中…<\/button>|保存中…/);
    assert.equal(r.fetches.filter((f) => f.method === "POST").length, 1);
    assert.doesNotMatch(r.dom, /class="chip"[^>]*aria-pressed="[a-z]+">/); // every chip carries disabled=""
    assert.match(r.dom, /<textarea[^>]*disabled=""/);
  });

  await t.test("saved, summary pending", async () => {
    const r = await render(origin, "pending", 2000);
    assert.match(r.text, /已保存到文献库/);
    assert.match(r.text, /总结生成中…/);
    assert.match(r.dom, /在文献库中查看/);
    assert.match(r.dom, /href="https:\/\/twwinde\.github\.io\/papers\/#p=9f2c41d07ab3"/);
    const posts = r.fetches.filter((f) => f.method === "POST");
    assert.equal(posts.length, 1);
    const b = posts[0].body;
    assert.equal(b.url, "https://arxiv.org/abs/2311.18828");
    assert.deepEqual(b.cats, ["c_2b3c4d"]);
    assert.equal(b.status, "unread");
    assert.equal(b.summarize, true);
    assert.equal(b.arxivId, "2311.18828");
    assert.equal(b.year, 2023);
    assert.equal(b.authors.length, 7);
  });

  await t.test("saved, tldr arrives by polling", async () => {
    const r = await render(origin, "tldr", 9000);
    assert.match(r.text, /把多步扩散模型蒸馏成一步图像生成器/);
    assert.doesNotMatch(r.text, /总结生成中/);
    const polls = r.fetches.filter((f) => f.method === "GET" && f.path.startsWith("/papers/items/"));
    assert.equal(polls.length, 2); // stops once done
  });

  await t.test("summary failed", async () => {
    const r = await render(origin, "sumfailed", 5000);
    assert.match(r.text, /总结未完成,可在文献库中重试/);
  });

  await t.test("already saved", async () => {
    const r = await render(origin, "already", 1500);
    assert.match(r.text, /已在文献库/);
    assert.match(r.text, /提出分布匹配蒸馏/);
    assert.equal((r.dom.match(/aria-pressed="true"/g) || []).length, 2);
    assert.match(r.dom, /<option value="reading" selected="">在读<\/option>|value="reading"/);
    assert.equal(r.fetches.filter((f) => f.method === "POST").length, 0);
  });

  await t.test("new category via Enter", async () => {
    const r = await render(origin, "newcat", 1500);
    const post = r.fetches.find((f) => f.method === "POST");
    assert.deepEqual(post.body, { name: "扩散 加速" });
    assert.match(r.text, /扩散 加速/);
    assert.equal((r.dom.match(/aria-pressed="true"/g) || []).length, 1);
    assert.equal(r.fetches.filter((f) => f.method === "POST" && f.path === "/papers/items").length, 0);
  });

  await t.test("errors", async () => {
    assert.match((await render(origin, "error500", 1500)).text, /文献库服务暂时出错\(502\)/);
    assert.match((await render(origin, "offline", 1500)).text, /无法连接文献库服务/);
    assert.match((await render(origin, "conflict", 2000)).text, /保存冲突/);
    assert.match((await render(origin, "ratelimit", 2000)).text, /请求太频繁/);
    const u = await render(origin, "unauthorized", 1500);
    assert.match(u.text, /连接已失效/);
    assert.ok(u.calls.some((c) => c.storageRemove === "conn"));
  });

  await t.test("unsavable page and PDF fallback", async () => {
    const r = await render(origin, "unsavable", 1500);
    assert.match(r.text, /浏览器内部页面/);
    assert.equal(r.fetches.length, 0);
    const p = await render(origin, "pdf", 1500);
    assert.match(p.text, /无法读取此页内容/);
    assert.match(p.dom, /<textarea[^>]*><\/textarea>/); // file-name tab title is not used as the paper title
    assert.equal(p.fetches[0].path, "/papers/lookup?url=" + encodeURIComponent("https://arxiv.org/pdf/2311.18828"));
  });

  await t.test("embedded mode gets metadata from the host tab, not from postMessage", async () => {
    const r = await render(origin, "new", 1500, "&embed=1");
    assert.ok(r.calls.some((c) => c.runtime && c.runtime.type === "twp-relay" && c.runtime.payload.type === "twp-extract"));
    assert.ok(!r.calls.some((c) => c.executeScript));
    assert.match(r.dom, /One-step Diffusion with Distribution Matching Distillation<\/textarea>/);
    assert.match(r.dom, /<body class="embed">/);
    assert.ok(r.calls.some((c) => c.runtime && c.runtime.payload && c.runtime.payload.type === "twp-resize"));
  });
});
