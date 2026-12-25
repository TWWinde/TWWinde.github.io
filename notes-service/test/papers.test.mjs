import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { installFakeGitHub, testEnv } from "./fake-github.mjs";
import { installFakePapersNet, SAMPLE_PAGE_URL, sampleArxivHtml } from "./fake-papers-net.mjs";
import worker from "../worker.js";
import {
  arxivHtmlToText,
  canonicalPaper,
  decodeEntities,
  paperId,
  parseArxivAtom,
  parseHtmlMeta,
  safeFetchUrl,
  shortAuthors,
  validateSummary,
} from "../papers.js";

const gh = installFakeGitHub();
const net = installFakePapersNet({ llmHosts: ["llm.fake.test", "api.deepseek.com"] });
const env = { ...testEnv, PAPERS_LLM_API_KEY: "sk-test", PAPERS_LLM_BASE_URL: "https://llm.fake.test" };
const noAiEnv = { ...testEnv };
const W = "https://nb.example.workers.dev";
const SITE = "http://localhost:4000";

const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
const flush = async () => {
  while (pending.length) await Promise.all(pending.splice(0));
};

function sign(payload, secret = env.SESSION_SECRET) {
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${p}.${createHmac("sha256", secret).update(p).digest("base64url")}`;
}
const now = () => Math.floor(Date.now() / 1000);
const owner = sign({ sub: "TWWinde", exp: now() + 3600, v: "1" });

async function api(method, path, body, { token = owner, origin = SITE, e = env, raw = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (origin) headers.Origin = origin;
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = typeof body === "string" ? body : JSON.stringify(body);
  }
  const res = await worker.fetch(new Request(W + path, { method, headers, body: payload }), e, ctx);
  if (raw) return res;
  return { status: res.status, body: await res.json(), headers: res.headers };
}

function file(path) {
  const f = gh.files.get(path);
  return f ? JSON.parse(Buffer.from(f.content, "base64").toString("utf8")) : null;
}
const index = () => file(".papers/index.json");
const item = (id) => file(`.papers/items/${id}.json`);
function setFile(path, data) {
  gh.files.set(path, { content: Buffer.from(typeof data === "string" ? data : JSON.stringify(data)).toString("base64"), sha: randomBytes(20).toString("hex") });
}
function reset() {
  gh.files.clear();
  net.llm.queue.length = 0;
  net.llm.requests.length = 0;
  net.llm.delayMs = 0;
  net.llm.fail = false;
}
const okReply = (extra = {}) => ({
  content: JSON.stringify({
    tldr: "一句话",
    problem: "问题",
    method: "方法",
    results: "结果",
    limitations: "",
    keywords: ["a", "b"],
    suggest: [],
    ...extra,
  }),
});
const sha12 = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);

/* ------------------------------------------------------------------ keys */

test("canonical keys for every URL shape", async () => {
  const arxiv = { key: "arxiv:2311.18828", url: "https://arxiv.org/abs/2311.18828" };
  for (const u of [
    "https://arxiv.org/abs/2311.18828",
    "https://arxiv.org/abs/2311.18828v2",
    "http://www.arxiv.org/abs/2311.18828v12",
    "https://arxiv.org/pdf/2311.18828",
    "https://arxiv.org/pdf/2311.18828v1",
    "https://arxiv.org/pdf/2311.18828.pdf",
    "https://arxiv.org/pdf/2311.18828v3.pdf",
    "https://arxiv.org/html/2311.18828v2",
    "https://arxiv.org/html/2311.18828v2/#S3",
    "http://export.arxiv.org/abs/2311.18828",
    "https://www.alphaxiv.org/abs/2311.18828",
    "https://alphaxiv.org/overview/2311.18828v1",
    "https://huggingface.co/papers/2311.18828",
    "https://arxiv.org/abs/2311.18828?context=cs#abstract",
  ]) {
    const c = canonicalPaper(u);
    assert.equal(c.key, arxiv.key, u);
    assert.equal(c.url, arxiv.url, u);
    assert.equal(c.arxivId, "2311.18828", u);
  }
  assert.equal(canonicalPaper("https://arxiv.org/abs/0704.0001v1").key, "arxiv:0704.0001", "2007-2014 ids have 4 digits");
  assert.equal(canonicalPaper("https://arxiv.org/abs/2311.188").key, "url:https://arxiv.org/abs/2311.188");
  assert.equal(canonicalPaper("https://arxiv.org/abs/1501.00001").key, "arxiv:1501.00001");
  assert.deepEqual(canonicalPaper("https://arxiv.org/abs/hep-th/9901001v1"), {
    key: "arxiv:hep-th/9901001",
    url: "https://arxiv.org/abs/hep-th/9901001",
    arxivId: "hep-th/9901001",
  });
  assert.equal(canonicalPaper("https://arxiv.org/pdf/math.GT/0309136v2.pdf").key, "arxiv:math.GT/0309136");
  assert.equal(canonicalPaper("https://huggingface.co/datasets/2311.18828").key, "url:https://huggingface.co/datasets/2311.18828");

  assert.deepEqual(canonicalPaper("https://doi.org/10.1109/CVPR52733.2024.00632"), {
    key: "doi:10.1109/cvpr52733.2024.00632",
    url: "https://doi.org/10.1109/cvpr52733.2024.00632",
    doi: "10.1109/cvpr52733.2024.00632",
  });
  assert.equal(canonicalPaper("https://dx.doi.org/10.1000%2FABC").key, "doi:10.1000/abc");
  const withDoi = canonicalPaper("https://Publisher.example.com/article/123/?utm_medium=x", "https://doi.org/10.5555/XYZ");
  assert.deepEqual(withDoi, { key: "doi:10.5555/xyz", url: "https://publisher.example.com/article/123", doi: "10.5555/xyz" });
  assert.equal(canonicalPaper("https://example.com/a", "not a doi").key, "url:https://example.com/a");

  for (const u of ["https://openreview.net/forum?id=AbC_12-x", "https://openreview.net/pdf?id=AbC_12-x", "https://openreview.net/forum?id=AbC_12-x&noteId=zz"]) {
    assert.deepEqual(canonicalPaper(u), { key: "openreview:AbC_12-x", url: "https://openreview.net/forum?id=AbC_12-x" }, u);
  }
  assert.equal(canonicalPaper("https://openreview.net/group?id=ICLR.cc").key.startsWith("url:"), true);

  assert.equal(
    canonicalPaper("HTTPS://Example.COM/Paper/?utm_source=x&b=2&fbclid=y&ref=z&UTM_campaign=q#sec").key,
    "url:https://example.com/Paper?b=2",
  );
  assert.equal(canonicalPaper("https://example.com/").key, "url:https://example.com");
  assert.equal(canonicalPaper("https://example.com:8443/x//").url, "https://example.com:8443/x");
  assert.equal(canonicalPaper("http://example.com:80/x").url, "http://example.com/x");

  for (const bad of ["", "   ", "ftp://example.com/x", "javascript:alert(1)", "not a url", "https://x.com/" + "a".repeat(2000), 42, null]) {
    assert.throws(() => canonicalPaper(bad), (e) => e.status === 400, String(bad).slice(0, 30));
  }

  assert.equal(await paperId("arxiv:2311.18828"), sha12("arxiv:2311.18828"));
  assert.match(await paperId("url:https://example.com"), /^[0-9a-f]{12}$/);
});

test("author display string", () => {
  assert.equal(shortAuthors([]), "");
  assert.equal(shortAuthors(["Tianwei Yin"]), "T. Yin");
  assert.equal(shortAuthors(["Tianwei Yin", "Michaël Gharbi", "Richard Zhang"]), "T. Yin, M. Gharbi, R. Zhang");
  assert.equal(shortAuthors(["Tianwei Yin", "Michaël Gharbi", "Richard Zhang", "Eli Shechtman"]), "T. Yin, M. Gharbi, R. Zhang et al.");
  assert.equal(shortAuthors(["Jun-Yan Zhu", "Laurens van der Maaten", "唐文武"]), "J.-Y. Zhu, L. van der Maaten, 唐文武");
});

/* ------------------------------------------------------------------ auth */

test("auth: missing, bad, expired, wrong-version, foreign and state tokens are 401", async () => {
  reset();
  const cases = {
    none: null,
    garbage: "abc.def",
    nonsense: "x",
    tampered: owner.slice(0, -3) + "AAA",
    otherSecret: sign({ sub: "TWWinde", exp: now() + 3600, v: "1" }, "y".repeat(40)),
    expired: sign({ sub: "TWWinde", exp: now() - 5, v: "1" }),
    noExp: sign({ sub: "TWWinde", v: "1" }),
    version: sign({ sub: "TWWinde", exp: now() + 3600, v: "2" }),
    otherUser: sign({ sub: "someone", exp: now() + 3600, v: "1" }),
    state: sign({ t: "state", n: "ab", r: "x", exp: now() + 600 }),
    otherScope: sign({ t: "hanyu", sub: "TWWinde", exp: now() + 3600, v: "1" }),
  };
  for (const [name, token] of Object.entries(cases)) {
    const r = await api("GET", "/papers/library", undefined, { token });
    assert.equal(r.status, 401, name);
    assert.deepEqual(r.body, { error: "unauthorized" }, name);
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    assert.equal(r.headers.get("X-Robots-Tag"), "noindex, nofollow");
  }
  const lower = sign({ sub: "twwinde", exp: now() + 3600, v: "1" });
  assert.equal((await api("GET", "/papers/library", undefined, { token: lower })).status, 200, "login compared case-insensitively");
});

test("papers-scoped token: works on /papers/*, refused by /api/* and by POST /papers/token", async () => {
  reset();
  const r = await api("POST", "/papers/token");
  assert.equal(r.status, 200);
  const days = (r.body.exp - now()) / 86400;
  assert.ok(days > 179.9 && days <= 180, `exp ${days} days`);
  const payload = JSON.parse(Buffer.from(r.body.token.split(".")[0], "base64url").toString());
  assert.deepEqual(payload, { t: "papers", sub: "TWWinde", exp: r.body.exp, v: "1" });

  const scoped = r.body.token;
  assert.equal((await api("GET", "/papers/library", undefined, { token: scoped })).status, 200);
  assert.equal((await api("POST", "/papers/categories", { name: "扩散模型蒸馏" }, { token: scoped })).status, 201);
  const me = await worker.fetch(new Request(W + "/api/me", { headers: { Authorization: "Bearer " + scoped } }), env);
  assert.equal(me.status, 401, "notebook API refuses papers tokens");
  const again = await api("POST", "/papers/token", undefined, { token: scoped });
  assert.equal(again.status, 403);
  assert.equal(again.body.error, "notebook session required");
  assert.equal((await api("GET", "/papers/library", undefined, { token: scoped, e: { ...env, SESSION_VERSION: "2" } })).status, 401);
});

test("origin rule", async () => {
  reset();
  let r = await api("GET", "/papers/library", undefined, { origin: "https://evil.example" });
  assert.equal(r.status, 403);
  assert.deepEqual(r.body, { error: "origin not allowed" });
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
  r = await api("GET", "/papers/library", undefined, { origin: "https://evil.example", token: null });
  assert.equal(r.status, 403, "origin is checked before auth");

  r = await api("GET", "/papers/library", undefined, { origin: SITE });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), SITE);
  r = await api("GET", "/papers/library", undefined, { origin: "https://twwinde.github.io" });
  assert.equal(r.status, 200, "FRONTEND_URL origin");
  r = await api("GET", "/papers/library", undefined, { origin: null });
  assert.equal(r.status, 200, "no Origin header");
  r = await api("GET", "/papers/library", undefined, { origin: "chrome-extension://abcdefghijklmnop" });
  assert.equal(r.status, 200, "extension");
  assert.equal(r.headers.get("X-Robots-Tag"), "noindex, nofollow");

  const pre = await worker.fetch(new Request(W + "/papers/library", { method: "OPTIONS", headers: { Origin: SITE } }), env);
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("Access-Control-Allow-Methods"), /PUT/);
});

/* --------------------------------------------------------------- library */

test("a missing index is an empty library; routes and methods", async () => {
  reset();
  let r = await api("GET", "/papers/library");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { categories: [], papers: [], ai: true, login: "TWWinde" });
  assert.equal(gh.files.size, 0, "reading does not create anything");
  r = await api("GET", "/papers/library", undefined, { e: noAiEnv });
  assert.equal(r.body.ai, false);
  r = await api("GET", "/papers/library", undefined, { e: { ...testEnv, DEEPSEEK_API_KEY: "sk-ds" } });
  assert.equal(r.body.ai, true, "DEEPSEEK_API_KEY is enough");

  assert.equal((await api("GET", "/papers/nope")).status, 404);
  assert.equal((await api("GET", "/papers")).status, 404);
  assert.equal((await api("GET", "/papers/items")).status, 405);
  assert.equal((await api("DELETE", "/papers/library")).status, 405);
  assert.equal((await api("GET", "/papers/token")).status, 405);
  assert.equal((await api("GET", "/papers/items/../../x")).status, 404);
  assert.equal((await api("GET", "/papers/items/ABCDEF123456")).status, 404);
  assert.equal((await api("GET", "/papers/items/0123456789ab")).status, 404);
  assert.equal((await api("GET", "/papers/items/0123456789ab/summary")).status, 405);
  assert.equal((await api("POST", "/papers/items", "{not json")).status, 400);
  assert.equal((await api("POST", "/papers/items", "[1]")).status, 400);
  assert.equal((await api("POST", "/papers/items", JSON.stringify({ url: "https://x.com", abstract: "a".repeat(500_000) }))).status, 413);

  setFile(".papers/index.json", "{broken");
  r = await api("GET", "/papers/library");
  assert.equal(r.status, 500);
  const before = gh.files.get(".papers/index.json").sha;
  assert.equal((await api("POST", "/papers/categories", { name: "x" })).status, 500);
  assert.equal(gh.files.get(".papers/index.json").sha, before, "an unreadable index is never overwritten");
});

test("categories: create, duplicate, validate, rename, reorder, delete", async () => {
  reset();
  let r = await api("POST", "/papers/categories", { name: "  扩散模型蒸馏 " });
  assert.equal(r.status, 201);
  assert.match(r.body.category.id, /^c_[0-9a-f]{6}$/);
  assert.equal(r.body.category.name, "扩散模型蒸馏");
  const distill = r.body.category;
  r = await api("POST", "/papers/categories", { name: "Pruning" });
  const pruning = r.body.category;
  r = await api("POST", "/papers/categories", { name: "PRUNING" });
  assert.equal(r.status, 200, "existing name, case-insensitive");
  assert.deepEqual(r.body.category, pruning);
  assert.equal(r.body.categories.length, 2);

  for (const bad of ["", "   ", "x".repeat(61), 5, null]) {
    assert.equal((await api("POST", "/papers/categories", { name: bad })).status, 400, String(bad));
  }
  assert.equal((await api("POST", "/papers/categories", { name: "端".repeat(60) })).status, 201, "60 CJK characters are fine");

  // A paper in two categories.
  r = await api("POST", "/papers/items", { url: "https://example.com/p1", title: "P1", cats: [distill.id, pruning.id] });
  assert.equal(r.status, 201);
  const pid = r.body.paper.id;
  const updatedBefore = r.body.paper.updated;
  await new Promise((res) => setTimeout(res, 5));

  // Rename distill, drop pruning and the long one, add a new one, new order.
  r = await api("PUT", "/papers/categories", { categories: [{ name: "端侧推理" }, { id: distill.id, name: "蒸馏" }] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.categories.map((c) => c.name), ["端侧推理", "蒸馏"]);
  assert.equal(r.body.categories[1].id, distill.id);
  assert.match(r.body.categories[0].id, /^c_[0-9a-f]{6}$/);
  const p = r.body.papers.find((x) => x.id === pid);
  assert.deepEqual(p.cats, [distill.id], "deleted category removed from the paper");
  assert.notEqual(p.updated, updatedBefore);
  assert.deepEqual(index().categories, r.body.categories);

  assert.equal((await api("PUT", "/papers/categories", { categories: [{ name: "A" }, { name: "a" }] })).status, 400);
  assert.equal((await api("PUT", "/papers/categories", { categories: [{ id: distill.id, name: "A" }, { id: distill.id, name: "B" }] })).status, 400);
  assert.equal((await api("PUT", "/papers/categories", { categories: [{ id: "bad", name: "A" }] })).status, 400);
  assert.equal((await api("PUT", "/papers/categories", { categories: "x" })).status, 400);
  assert.equal((await api("PUT", "/papers/categories", { categories: [{ name: "" }] })).status, 400);
  r = await api("PUT", "/papers/categories", { categories: [] });
  assert.deepEqual(r.body.categories, []);
  assert.deepEqual(r.body.papers[0].cats, []);
});

/* ---------------------------------------------------------------- papers */

test("add an arXiv paper: enrichment, duplicate, item file, subrequest budget", async () => {
  reset();
  const cat = (await api("POST", "/papers/categories", { name: "蒸馏" })).body.category;
  const cat2 = (await api("POST", "/papers/categories", { name: "其他" })).body.category;
  gh.calls.length = 0;
  let r = await api("POST", "/papers/items", {
    url: "https://arxiv.org/pdf/2311.18828v2.pdf",
    title: "Client title loses",
    authors: ["Someone Else"],
    year: 1999,
    cats: [cat.id],
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.created, true);
  const paper = r.body.paper;
  assert.ok(gh.calls.length <= 3, `GitHub subrequests: ${gh.calls.join(", ")}`);
  assert.equal(paper.id, sha12("arxiv:2311.18828"));
  assert.deepEqual(
    { ...paper, added: "", updated: "" },
    {
      id: paper.id,
      key: "arxiv:2311.18828",
      url: "https://arxiv.org/abs/2311.18828",
      title: "One-step Diffusion with Distribution Matching Distillation",
      authors: "T. Yin, M. Gharbi, R. Zhang et al.",
      year: 2023,
      venue: "arXiv",
      cats: [cat.id],
      status: "unread",
      star: false,
      added: "",
      updated: "",
      sum: "none",
      tldr: "",
    },
  );
  assert.equal(paper.added, paper.updated);
  const it = item(paper.id);
  assert.equal(it.pdf, "https://arxiv.org/pdf/2311.18828");
  assert.equal(it.arxivId, "2311.18828");
  assert.equal(it.authors.length, 7);
  assert.equal(it.authors[1], "Michaël Gharbi");
  assert.match(it.abstract, /^Diffusion models generate/);
  assert.match(it.abstract, /ImageNet 64x64 & 11\.49/, "entities decoded, whitespace collapsed");
  assert.deepEqual(Object.keys(it).sort(), ["abstract", "added", "arxivId", "authors", "doi", "id", "key", "note", "pdf", "summary", "summaryError", "title", "url", "venue", "year"].sort());
  assert.equal(it.summary, null);

  // Same paper through another URL shape: only new cats are added.
  await new Promise((res) => setTimeout(res, 5));
  r = await api("POST", "/papers/items", { url: "https://huggingface.co/papers/2311.18828", title: "Other", cats: [cat2.id, cat.id], status: "done", summarize: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.created, false);
  assert.deepEqual(r.body.paper.cats, [cat.id, cat2.id]);
  assert.equal(r.body.paper.title, paper.title);
  assert.equal(r.body.paper.status, "unread");
  assert.equal(r.body.paper.sum, "none");
  assert.notEqual(r.body.paper.updated, paper.updated);
  r = await api("POST", "/papers/items", { url: "https://arxiv.org/abs/2311.18828" });
  assert.equal(r.status, 200);
  assert.equal(index().papers.length, 1);

  assert.equal((await api("POST", "/papers/items", { url: "https://arxiv.org/abs/2311.18828", cats: ["c_000000"] })).status, 400);
  assert.equal((await api("POST", "/papers/items", { url: "https://example.com/x", cats: "c_000000" })).status, 400);
  assert.equal((await api("POST", "/papers/items", { url: "https://example.com/x", status: "later" })).status, 400);
  assert.equal((await api("POST", "/papers/items", { title: "no url" })).status, 400);

  r = await api("GET", `/papers/items/${paper.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.paper.id, paper.id);
  assert.equal(r.body.item.title, paper.title);

  r = await api("GET", "/papers/lookup?url=" + encodeURIComponent("https://www.alphaxiv.org/abs/2311.18828v1"));
  assert.equal(r.status, 200);
  assert.equal(r.body.paper.id, paper.id);
  assert.equal(r.body.categories.length, 2);
  assert.equal(r.body.ai, true);
  r = await api("GET", "/papers/lookup?url=" + encodeURIComponent("https://arxiv.org/abs/2401.00001"));
  assert.equal(r.body.paper, null);
  assert.equal((await api("GET", "/papers/lookup?url=nope")).status, 400);
  assert.equal((await api("GET", "/papers/lookup")).status, 400);
});

test("arXiv lookup failure falls back to the client's values (or the URL)", async () => {
  reset();
  let r = await api("POST", "/papers/items", {
    url: "https://arxiv.org/abs/2401.99999",
    title: "  Client   Title ",
    authors: ["Ada Lovelace", 5, ""],
    abstract: "Client abstract",
    year: "2024",
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.paper.title, "Client Title");
  assert.equal(r.body.paper.authors, "A. Lovelace");
  assert.equal(r.body.paper.year, 2024);
  assert.equal(item(r.body.paper.id).abstract, "Client abstract");
  assert.equal(item(r.body.paper.id).pdf, "https://arxiv.org/pdf/2401.99999");

  net.arxiv.delete("2311.18828");
  const realArxiv = net.arxiv;
  r = await api("POST", "/papers/items", { url: "https://arxiv.org/abs/2311.18828" });
  assert.equal(r.status, 201);
  assert.equal(r.body.paper.title, "https://arxiv.org/abs/2311.18828", "last resort: the URL");
  assert.equal(r.body.paper.year, null);
  realArxiv.set("2311.18828", (await import("./fake-papers-net.mjs")).SAMPLE_ARXIV["2311.18828"]);

  // arXiv API down (HTTP 503).
  const prev = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    new URL(typeof input === "string" ? input : input.url).host === "export.arxiv.org" ? new Response("busy", { status: 503 }) : prev(input, init);
  try {
    r = await api("POST", "/papers/items", { url: "https://arxiv.org/abs/hep-th/9901001", title: "Fallback" });
  } finally {
    globalThis.fetch = prev;
  }
  assert.equal(r.status, 201);
  assert.equal(r.body.paper.title, "Fallback");
  assert.equal(r.body.paper.key, "arxiv:hep-th/9901001");
});

test("generic pages: citation_* meta tags, redirects, refused hosts, client values win", async () => {
  reset();
  let r = await api("POST", "/papers/items", { url: SAMPLE_PAGE_URL + "?utm_source=twitter" });
  assert.equal(r.status, 201);
  const p = r.body.paper;
  assert.equal(p.key, "url:" + SAMPLE_PAGE_URL);
  assert.equal(p.title, "Structured Pruning & Recovery for Diffusion Transformers");
  assert.equal(p.authors, "W. Tang, A. Lovelace, G. B. Hopper et al.");
  assert.equal(p.year, 2025);
  assert.equal(p.venue, "Example Conference on Efficient Models");
  const it = item(p.id);
  assert.deepEqual(it.authors, ["Wenwu Tang", "Ada Lovelace", "Grace B. Hopper", "Alan Turing"]);
  assert.equal(it.pdf, "https://papers.example.org/paper/structured-pruning.pdf");
  assert.equal(it.doi, "10.1234/example.5678");
  assert.equal(it.abstract, "We remove whole attention heads and channels, physically shrinking tensors.");

  // Through a redirect: same metadata, key of the URL that was given.
  r = await api("POST", "/papers/items", { url: "https://papers.example.org/redirect?to=/paper/structured-pruning" });
  assert.equal(r.body.paper.title, p.title);

  // With a client title the page is not fetched.
  const calls = net.calls.length;
  r = await api("POST", "/papers/items", { url: "https://papers.example.org/paper/other", title: "Given", venue: "NeurIPS", pdf: "javascript:x" });
  assert.equal(net.calls.length, calls);
  assert.equal(r.body.paper.title, "Given");
  assert.equal(r.body.paper.venue, "NeurIPS");
  assert.equal(item(r.body.paper.id).pdf, "", "bad pdf url dropped");

  // Refused hosts are never fetched; title falls back to the URL.
  for (const u of ["http://127.0.0.1/paper", "http://localhost:8080/paper", "http://intranet/paper", "http://[::1]/x", "http://2130706433/x"]) {
    const n = net.calls.length;
    r = await api("POST", "/papers/items", { url: u });
    assert.equal(r.status, 201, u);
    assert.equal(net.calls.length, n, u);
    assert.equal(r.body.paper.title, canonicalPaper(u).url, u);
  }

  // DOI given in the body: doi key, found again by its page URL.
  r = await api("POST", "/papers/items", { url: "https://publisher.example.com/a/1", title: "DOI paper", doi: "10.5555/ABC" });
  assert.equal(r.body.paper.key, "doi:10.5555/abc");
  r = await api("GET", "/papers/lookup?url=" + encodeURIComponent("https://publisher.example.com/a/1/"));
  assert.equal(r.body.paper.key, "doi:10.5555/abc");

  // The same page saved again without the DOI (pasted link), and a link-keyed page saved again with a
  // DOI (extension): both are the paper that is already there, not a second one.
  const count = index().papers.length;
  r = await api("POST", "/papers/items", { url: "https://publisher.example.com/a/1", title: "DOI paper" });
  assert.equal(r.status, 200);
  assert.equal(r.body.created, false);
  assert.equal(r.body.paper.key, "doi:10.5555/abc");
  r = await api("POST", "/papers/items", { url: "https://papers.example.org/paper/other", title: "Given", doi: "10.5555/other" });
  assert.equal(r.status, 200);
  assert.equal(r.body.created, false);
  assert.equal(r.body.paper.key, "url:https://papers.example.org/paper/other");
  assert.equal(index().papers.length, count);

  r = await api("POST", "/papers/items", { url: "https://openreview.net/pdf?id=XyZ123", title: "OR" });
  assert.equal(r.body.paper.url, "https://openreview.net/forum?id=XyZ123");
  assert.equal(r.body.paper.venue, "OpenReview");
  assert.equal(item(r.body.paper.id).pdf, "https://openreview.net/pdf?id=XyZ123");
});

test("meta parsing and fetch-safety units", () => {
  const m = parseHtmlMeta(`<head><title> A &amp; B </title><meta content="OG" property="og:title"><meta name="description" content='d1'>
<meta name="citation_online_date" content="2021-03-01"></head><body><meta name="citation_title" content="in body"></body>`, "https://x.org/p");
  assert.equal(m.title, "OG");
  assert.equal(m.abstract, "d1");
  assert.equal(m.year, 2021);
  assert.equal(parseHtmlMeta("<title>Only &#x4e2d;&#25991;</title>", "https://x.org").title, "Only 中文");
  assert.equal(parseHtmlMeta(`<meta name="citation_arxiv_id" content="2311.18828v3">`, "https://x.org").arxivId, "2311.18828");
  assert.equal(decodeEntities("&lt;a&gt; &Eacute;&eacute; &#39;q&#39; &bogus; &#0;"), "<a> Éé 'q' &bogus; &#0;");

  for (const ok of ["https://openreview.net/forum?id=1", "http://papers.nips.cc/x"]) assert.equal(safeFetchUrl(ok), true, ok);
  for (const bad of ["http://127.0.0.1/", "http://10.0.0.1/", "http://localhost/", "http://foo.localhost/", "http://intranet/", "http://[::1]/", "http://2130706433/", "http://0x7f000001/", "file:///etc/passwd", "ftp://x.org/"]) {
    assert.equal(safeFetchUrl(bad), false, bad);
  }

  assert.equal(parseArxivAtom(`<feed><entry><id>http://arxiv.org/api/errors#x</id><title>Error</title></entry></feed>`, "x"), null);
  assert.equal(parseArxivAtom(`<feed><title>none</title></feed>`, "x"), null);
  assert.equal(parseArxivAtom(`<feed><entry><id>http://arxiv.org/abs/2101.00001v1</id><title>T</title></entry></feed>`, "2101.00002"), null, "other id");
  const a = parseArxivAtom(
    `<feed><entry><id>http://arxiv.org/abs/2101.00001v1</id><published>2021-01-01T00:00:00Z</published><title>A
  title</title><summary>S &lt;x&gt;</summary><author><name>A B</name><arxiv:affiliation>U</arxiv:affiliation></author><author><name>C D</name></author><arxiv:doi>10.1234/XY</arxiv:doi></entry></feed>`,
    "2101.00001",
  );
  assert.deepEqual(a, { title: "A title", authors: ["A B", "C D"], abstract: "S <x>", year: 2021, doi: "10.1234/xy" });
});

test("arXiv HTML to text", () => {
  const t = arxivHtmlToText(sampleArxivHtml("2311.18828"));
  assert.match(t, /^Full text of 2311\.18828/);
  assert.match(t, /\\nabla_\\theta D_\{KL\}/, "math replaced by its alttext");
  assert.match(t, /Figure 1: Overview/);
  assert.match(t, /Ours\s+2\.62/, "table text kept");
  for (const gone of ["tracker", "color:red", "Navigation junk", "BIBLIOGRAPHY-ENTRY", "References", "junk", "<"]) {
    assert.ok(!t.includes(gone), gone);
  }
  const long = arxivHtmlToText("<article><p>" + "word ".repeat(30000) + "</p></article>");
  assert.equal(long.length, 60000);
});

test("update, validate and delete a paper", async () => {
  reset();
  const cat = (await api("POST", "/papers/categories", { name: "A" })).body.category;
  const { paper } = (await api("POST", "/papers/items", { url: "https://example.com/u", title: "Old", authors: ["X Y"] })).body;
  await new Promise((res) => setTimeout(res, 5));
  let r = await api("PUT", `/papers/items/${paper.id}`, {
    title: " New  title ",
    authors: ["Tianwei Yin", "Taesung Park"],
    year: 2024,
    venue: "CVPR",
    note: "私人笔记\n第二行",
    abstract: "abs",
    pdf: "https://example.com/u.pdf",
    cats: [cat.id],
    status: "reading",
    star: true,
    ignored: 1,
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.paper.title, "New title");
  assert.equal(r.body.paper.authors, "T. Yin, T. Park");
  assert.equal(r.body.paper.venue, "CVPR");
  assert.equal(r.body.paper.year, 2024);
  assert.deepEqual(r.body.paper.cats, [cat.id]);
  assert.equal(r.body.paper.status, "reading");
  assert.equal(r.body.paper.star, true);
  assert.notEqual(r.body.paper.updated, paper.updated);
  assert.equal(r.body.item.note, "私人笔记\n第二行");
  assert.equal(r.body.item.pdf, "https://example.com/u.pdf");
  assert.ok(!JSON.stringify(index()).includes("私人笔记"), "the note lives only in the item file");
  assert.deepEqual(item(paper.id), r.body.item);

  r = await api("PUT", `/papers/items/${paper.id}`, { star: false, year: null });
  assert.equal(r.status, 200);
  assert.equal(r.body.paper.star, false);
  assert.equal(r.body.paper.year, null);
  // Organisation-only edit does not touch the item file.
  const itemSha = gh.files.get(`.papers/items/${paper.id}.json`).sha;
  r = await api("PUT", `/papers/items/${paper.id}`, { status: "done" });
  assert.equal(r.body.paper.status, "done");
  assert.equal(r.body.item.note, "私人笔记\n第二行");
  assert.equal(gh.files.get(`.papers/items/${paper.id}.json`).sha, itemSha);

  const bad = {
    title: "",
    authors: "X",
    status: "later",
    star: "yes",
    year: "20x4",
    url: "ftp://x",
    pdf: "nope",
    cats: ["c_ffffff"],
    note: "x".repeat(50001),
    abstract: "x".repeat(12001),
  };
  for (const [k, v] of Object.entries(bad)) {
    assert.equal((await api("PUT", `/papers/items/${paper.id}`, { [k]: v })).status, 400, k);
  }
  assert.equal((await api("PUT", `/papers/items/${paper.id}`, { title: "t".repeat(501) })).status, 400);
  assert.equal((await api("PUT", `/papers/items/${paper.id}`, { authors: Array(101).fill("A B") })).status, 400);
  assert.equal((await api("PUT", `/papers/items/${paper.id}`, { authors: ["x".repeat(121)] })).status, 400);
  assert.equal((await api("PUT", `/papers/items/${paper.id}`, { cats: Array.from({ length: 21 }, (_, i) => `c_${String(i).padStart(6, "0")}`) })).status, 400);
  assert.equal((await api("PUT", "/papers/items/0123456789ab", { title: "x" })).status, 404);

  // POST limits are lenient for scraped metadata, strict for the rest.
  r = await api("POST", "/papers/items", { url: "https://example.com/long", title: "t".repeat(600), abstract: "a".repeat(13000), authors: Array(150).fill("A B") });
  assert.equal(r.status, 201);
  assert.equal(r.body.paper.title.length, 500);
  assert.equal(item(r.body.paper.id).abstract.length, 12000);
  assert.equal(item(r.body.paper.id).authors.length, 100);

  r = await api("DELETE", `/papers/items/${paper.id}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(gh.files.has(`.papers/items/${paper.id}.json`), false);
  assert.ok(!index().papers.some((p) => p.id === paper.id));
  assert.equal((await api("DELETE", `/papers/items/${paper.id}`)).status, 404);
  assert.equal((await api("GET", `/papers/items/${paper.id}`)).status, 404);

  // Re-adding after delete works even if an item file was left over.
  setFile(`.papers/items/${paper.id}.json`, { stale: true });
  r = await api("POST", "/papers/items", { url: "https://example.com/u", title: "Again" });
  assert.equal(r.status, 201);
  assert.equal(item(paper.id).title, "Again");
});

/* ------------------------------------------------------------- summaries */

async function addArxiv(url = "https://arxiv.org/abs/2311.18828", extra = {}) {
  const r = await api("POST", "/papers/items", { url, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.paper;
}

test("summary: success, request shape, suggest filtering, note never sent", async () => {
  reset();
  const cat = (await api("POST", "/papers/categories", { name: "扩散模型蒸馏" })).body.category;
  const paper = await addArxiv();
  await api("PUT", `/papers/items/${paper.id}`, { note: "SECRET-NOTE" });
  net.llm.queue.push(
    okReply({
      tldr: "  **一句话** 概括  ",
      keywords: ["k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8", "k9", "x".repeat(61), 3, "K1"],
      suggest: ["c_000000", cat.id, cat.id, 7],
    }),
  );
  const r = await api("POST", `/papers/items/${paper.id}/summary`, { mode: "abstract" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const s = r.body.item.summary;
  assert.equal(s.mode, "abstract");
  assert.equal(s.model, "deepseek-flash");
  assert.equal(s.tldr, "一句话 概括");
  assert.deepEqual(s.keywords, ["k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8"]);
  assert.deepEqual(s.suggest, [cat.id]);
  assert.equal(s.limitations, "");
  assert.ok(Date.parse(s.at));
  assert.equal(r.body.paper.sum, "done");
  assert.equal(r.body.paper.tldr, "一句话 概括");
  assert.equal(r.body.item.summaryError, "");
  assert.deepEqual(item(paper.id).summary, s);
  assert.equal(index().papers[0].sum, "done");

  const req = net.llm.requests.at(-1);
  assert.equal(req.model, "deepseek-flash");
  assert.deepEqual(req.response_format, { type: "json_object" });
  assert.equal(req.stream, false);
  assert.equal(req.temperature, 0.2);
  assert.ok(req.max_tokens >= 1000);
  assert.equal(req.thinking, undefined, "no DeepSeek-only field for other hosts");
  const all = JSON.stringify(req.messages);
  assert.ok(!all.includes("SECRET-NOTE"), "the private note is never sent");
  assert.match(all, /json/i);
  assert.ok(all.includes(`${cat.id}: 扩散模型蒸馏`));
  assert.ok(all.includes("One-step Diffusion with Distribution Matching Distillation"));
  assert.ok(!all.includes("Full text:"));
});

test("summary: DeepSeek defaults (base URL, model, thinking disabled)", async () => {
  reset();
  const dsEnv = { ...testEnv, DEEPSEEK_API_KEY: "sk-ds" };
  const r0 = await api("POST", "/papers/items", { url: "https://example.com/d", title: "D", abstract: "Some abstract." }, { e: dsEnv });
  const before = net.calls.length;
  const r = await api("POST", `/papers/items/${r0.body.paper.id}/summary`, {}, { e: dsEnv });
  assert.equal(r.status, 200);
  assert.ok(net.calls.slice(before).includes("POST api.deepseek.com/chat/completions"));
  const req = net.llm.requests.at(-1);
  assert.deepEqual(req.thinking, { type: "disabled" });
  assert.equal(req.model, "deepseek-flash");
  const custom = await api("POST", `/papers/items/${r0.body.paper.id}/summary`, {}, { e: { ...dsEnv, PAPERS_LLM_MODEL: "deepseek-v4-pro" } });
  assert.equal(custom.body.item.summary.model, "deepseek-v4-pro");
});

test("summary: invalid replies and LLM errors", async () => {
  reset();
  const paper = await addArxiv();
  const sum = (body = {}) => api("POST", `/papers/items/${paper.id}/summary`, body);
  const cases = [
    [{ content: "not json" }, 502, "ai reply invalid"],
    [okReply({ method: "" }), 502, "ai reply invalid"],
    [okReply({ problem: 5 }), 502, "ai reply invalid"],
    [okReply({ keywords: "a, b" }), 502, "ai reply invalid"],
    [okReply({ suggest: "c_1" }), 502, "ai reply invalid"],
    [{ content: "[]" }, 502, "ai reply invalid"],
    [{ status: 401 }, 503, "ai unavailable"],
    [{ status: 402 }, 503, "ai unavailable"],
    [{ status: 403 }, 503, "ai unavailable"],
    [{ status: 429 }, 429, "ai rate limited"],
    [{ status: 500 }, 502, "ai request failed (500)"],
    [{ status: 503 }, 502, "ai request failed (503)"],
    [{ ...okReply(), finish_reason: "length" }, 502, "ai reply cut off"],
    [{ ...okReply(), finish_reason: "content_filter" }, 502, "ai reply incomplete (content_filter)"],
    [() => new Response("<html>gateway</html>", { status: 200 }), 502, "ai reply invalid"],
  ];
  for (const [reply, status, error] of cases) {
    net.llm.queue.length = 0;
    net.llm.queue.push(reply);
    const r = await sum({ mode: "abstract" });
    assert.equal(r.status, status, String(JSON.stringify(reply)).slice(0, 80));
    assert.equal(r.body.error, error);
  }
  // A failed manual run on a paper without summary is recorded.
  assert.equal(index().papers[0].sum, "failed");
  assert.equal(item(paper.id).summaryError, "ai reply invalid", "the last failure is recorded");

  // Blank content in JSON mode: one retry.
  net.llm.queue.push({ content: "   " }, okReply());
  const n = net.llm.requests.length;
  let r = await sum({ mode: "abstract" });
  assert.equal(r.status, 200);
  assert.equal(net.llm.requests.length - n, 2);
  assert.equal(r.body.paper.sum, "done");
  assert.equal(r.body.item.summaryError, "");
  net.llm.queue.push({ content: "" }, { content: " \n " });
  r = await sum({ mode: "abstract" });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, "ai reply empty");
  assert.equal(index().papers[0].sum, "done", "a failed retry never hides a good summary");
  assert.ok(item(paper.id).summary);

  // Network failure.
  net.llm.queue.push(() => {
    throw new TypeError("fetch failed");
  });
  assert.equal((await sum({ mode: "abstract" })).body.error, "ai request failed");

  // No key: 503, and nothing is called.
  const calls = net.llm.requests.length;
  r = await api("POST", `/papers/items/${paper.id}/summary`, {}, { e: noAiEnv });
  assert.equal(r.status, 503);
  assert.equal(r.body.error, "ai unavailable");
  assert.equal(net.llm.requests.length, calls);
  assert.equal((await sum({ mode: "everything" })).status, 400);
  assert.equal((await api("POST", "/papers/items/0123456789ab/summary", {})).status, 404);
});

test("summary modes: full text, auto fallback, nothing to summarize", async () => {
  reset();
  const withHtml = await addArxiv();
  let r = await api("POST", `/papers/items/${withHtml.id}/summary`); // no body = auto
  assert.equal(r.status, 200);
  assert.equal(r.body.item.summary.mode, "full");
  let user = net.llm.requests.at(-1).messages[1].content;
  assert.match(user, /Source: full text/);
  assert.match(user, /Full text:\nFull text of 2311\.18828/);
  assert.ok(!user.includes("BIBLIOGRAPHY-ENTRY"));
  assert.ok(!user.includes("tracker"));
  r = await api("POST", `/papers/items/${withHtml.id}/summary`, { mode: "full" });
  assert.equal(r.body.item.summary.mode, "full");

  const noHtml = await addArxiv("https://arxiv.org/abs/2401.99999", { title: "T", abstract: "An abstract." });
  r = await api("POST", `/papers/items/${noHtml.id}/summary`, { mode: "auto" });
  assert.equal(r.status, 200);
  assert.equal(r.body.item.summary.mode, "abstract", "auto falls back to the abstract");
  user = net.llm.requests.at(-1).messages[1].content;
  assert.match(user, /Source: abstract/);
  r = await api("POST", `/papers/items/${noHtml.id}/summary`, { mode: "full" });
  assert.equal(r.status, 422);
  assert.equal(r.body.error, "full text not available");

  const empty = (await api("POST", "/papers/items", { url: "https://example.com/empty", title: "Empty" })).body.paper;
  for (const mode of ["auto", "abstract"]) {
    r = await api("POST", `/papers/items/${empty.id}/summary`, { mode });
    assert.equal(r.status, 422);
    assert.equal(r.body.error, "nothing to summarize");
  }
  assert.equal(index().papers.find((p) => p.id === empty.id).sum, "none", "input problems change nothing");
});

test("background summary after adding: done, failed, no AI", async () => {
  reset();
  net.llm.delayMs = 20;
  let r = await api("POST", "/papers/items", { url: "https://arxiv.org/abs/2311.18828", summarize: true });
  assert.equal(r.status, 201);
  assert.equal(r.body.paper.sum, "pending");
  const id = r.body.paper.id;
  assert.equal((await api("GET", `/papers/items/${id}`)).body.paper.sum, "pending");
  await flush();
  r = await api("GET", `/papers/items/${id}`);
  assert.equal(r.body.paper.sum, "done");
  assert.equal(r.body.item.summary.mode, "full");
  assert.match(r.body.paper.tldr, /One-step Diffusion/);

  net.llm.fail = true;
  r = await api("POST", "/papers/items", { url: "https://example.com/bg", title: "BG", abstract: "Abstract.", summarize: true });
  const id2 = r.body.paper.id;
  await flush();
  r = await api("GET", `/papers/items/${id2}`);
  assert.equal(r.body.paper.sum, "failed");
  assert.equal(r.body.item.summaryError, "ai request failed (500)");
  assert.equal(r.body.item.summary, null);

  // Nothing to summarize in the background is a failure too.
  net.llm.fail = false;
  r = await api("POST", "/papers/items", { url: "https://example.com/bg2", title: "BG2", summarize: true });
  await flush();
  r = await api("GET", `/papers/items/${r.body.paper.id}`);
  assert.equal(r.body.paper.sum, "failed");
  assert.equal(r.body.item.summaryError, "nothing to summarize");

  // A failed paper can be retried by hand.
  r = await api("POST", `/papers/items/${id2}/summary`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.paper.sum, "done");
  assert.equal(r.body.item.summaryError, "");

  // No AI configured: summarize is ignored.
  r = await api("POST", "/papers/items", { url: "https://example.com/bg3", title: "BG3", abstract: "x", summarize: true }, { e: noAiEnv });
  assert.equal(r.body.paper.sum, "none");
  assert.equal(pending.length, 0);

  // Without ctx.waitUntil the job still runs.
  r = await worker.fetch(
    new Request(W + "/papers/items", {
      method: "POST",
      headers: { Authorization: "Bearer " + owner, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example.com/noctx", title: "NoCtx", abstract: "x", summarize: true }),
    }),
    env,
  );
  const id4 = (await r.json()).paper.id;
  for (let i = 0; i < 100 && index().papers.find((p) => p.id === id4).sum === "pending"; i++) await new Promise((res) => setTimeout(res, 10));
  assert.equal(index().papers.find((p) => p.id === id4).sum, "done");
});

test("background summary and a concurrent category edit both survive", async () => {
  reset();
  const cat = (await api("POST", "/papers/categories", { name: "A" })).body.category;
  net.llm.delayMs = 50;
  let r = await api("POST", "/papers/items", { url: "https://example.com/race", title: "Race", abstract: "x", summarize: true });
  const id = r.body.paper.id;
  r = await api("PUT", "/papers/categories", { categories: [{ id: cat.id, name: "A" }, { name: "B" }] });
  const b = r.body.categories[1];
  r = await api("PUT", `/papers/items/${id}`, { cats: [cat.id, b.id], note: "edited while summarising", status: "reading" });
  assert.equal(r.status, 200);
  assert.equal(r.body.paper.sum, "pending");
  await flush();
  const p = index().papers.find((x) => x.id === id);
  assert.equal(p.sum, "done");
  assert.deepEqual(p.cats, [cat.id, b.id]);
  assert.equal(p.status, "reading");
  assert.equal(index().categories.length, 2);
  assert.equal(item(id).note, "edited while summarising");
  assert.ok(item(id).summary);
});

/* Runs fn just before the first `times` PUTs of the index reach the fake GitHub. */
function beforeIndexPut(fn, times) {
  const prev = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(typeof input === "string" ? input : input.url);
    if ((init.method || "GET") === "PUT" && u.pathname.endsWith("/contents/.papers/index.json") && n < times) {
      n++;
      fn(n);
    }
    return prev(input, init);
  };
  return () => {
    globalThis.fetch = prev;
  };
}

test("index writes retry on a sha conflict and keep the other writer's change", async () => {
  reset();
  await api("POST", "/papers/categories", { name: "Mine 0" });
  const restore = beforeIndexPut((n) => {
    const idx = index();
    idx.categories.push({ id: `c_00000${n}`, name: `Theirs ${n}` });
    setFile(".papers/index.json", idx);
  }, 2);
  let r;
  try {
    r = await api("POST", "/papers/categories", { name: "Mine 1" });
  } finally {
    restore();
  }
  assert.equal(r.status, 201);
  assert.deepEqual(index().categories.map((c) => c.name), ["Mine 0", "Theirs 1", "Theirs 2", "Mine 1"]);

  // An add whose initial read went stale: both papers end up in the index.
  const restore2 = beforeIndexPut(() => {
    const idx = index();
    idx.papers.push({ id: "aaaaaaaaaaaa", key: "url:https://other", url: "https://other", title: "Other", authors: "", year: null, venue: "", cats: [], status: "unread", star: false, added: "", updated: "", sum: "none", tldr: "" });
    setFile(".papers/index.json", idx);
  }, 1);
  try {
    r = await api("POST", "/papers/items", { url: "https://example.com/mine", title: "Mine" });
  } finally {
    restore2();
  }
  assert.equal(r.status, 201);
  assert.deepEqual(index().papers.map((p) => p.title).sort(), ["Mine", "Other"]);

  // Someone keeps writing: give up after 5 attempts with 409.
  const restore3 = beforeIndexPut(() => setFile(".papers/index.json", index()), 100);
  const puts = gh.calls.length;
  try {
    r = await api("POST", "/papers/categories", { name: "Never" });
  } finally {
    restore3();
  }
  assert.equal(r.status, 409);
  assert.equal(r.body.error, "could not save, please retry");
  assert.equal(gh.calls.slice(puts).filter((c) => c.startsWith("PUT")).length, 5);
  assert.ok(!index().categories.some((c) => c.name === "Never"));
});

test("strict validation of the model reply (unit)", () => {
  const cats = [{ id: "c_aaaaaa", name: "x" }];
  const good = { tldr: "t", problem: "p", method: "m", results: "", limitations: "", keywords: [], suggest: [] };
  assert.deepEqual(validateSummary(JSON.stringify(good), cats), good);
  assert.ok(validateSummary("```json\n" + JSON.stringify(good) + "\n```", cats), "code fence tolerated");
  assert.deepEqual(validateSummary(JSON.stringify({ ...good, suggest: undefined, limitations: undefined }), cats).suggest, []);
  assert.equal(validateSummary(JSON.stringify({ ...good, tldr: "  " }), cats), null);
  assert.equal(validateSummary(JSON.stringify({ ...good, results: 3 }), cats), null);
  assert.equal(validateSummary(JSON.stringify({ ...good, keywords: undefined }), cats), null);
  assert.equal(validateSummary("null", cats), null);
  assert.equal(validateSummary(JSON.stringify({ ...good, tldr: "长".repeat(500) }), cats).tldr.length, 200);
  assert.equal(validateSummary(JSON.stringify({ ...good, method: "## 方法\n**粗体** `code`" }), cats).method, "方法\n粗体 code");
});
