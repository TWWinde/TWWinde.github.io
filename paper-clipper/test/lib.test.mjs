// Unit tests for the pure helpers. Run: node --test paper-clipper/test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const lib = require("../lib.js");
const NOW = 1_800_000_000;
const PAGE = "https://twwinde.github.io";
const okMsg = (over = {}) => Object.assign({
  source: "twwinde-papers-page", type: "connect",
  api: "https://twwinde-notebook.twwinde-notebook.workers.dev",
  site: PAGE + "/papers/", token: "eyJ0IjoicGFwZXJzIn0.c2lnX3ZhbHVl-_", exp: NOW + 3600,
}, over);

test("validateConnect accepts a well-formed message", () => {
  const r = lib.validateConnect(okMsg(), PAGE, NOW);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { api: okMsg().api, site: PAGE + "/papers/", token: okMsg().token, exp: NOW + 3600 });
});

test("validateConnect accepts the local dev backend", () => {
  const r = lib.validateConnect(okMsg({ api: "http://localhost:8788", site: "http://localhost:4001/papers/" }), "http://localhost:4001", NOW);
  assert.equal(r.ok, true);
  assert.equal(r.value.site, "http://localhost:4001/papers/");
});

test("validateConnect rejects foreign APIs", () => {
  for (const api of ["https://evil.example", "http://localhost:8787", "https://twwinde-notebook.twwinde-notebook.workers.dev/", "http://twwinde-notebook.twwinde-notebook.workers.dev", 42, undefined]) {
    const r = lib.validateConnect(okMsg({ api }), PAGE, NOW);
    assert.equal(r.ok, false, String(api));
    assert.equal(r.reason, "api not allowed");
  }
});

test("validateConnect rejects malformed tokens", () => {
  for (const token of ["", "abc", "a.b.c", "a b.c", "a.", ".b", "a+b.c", "a/b.c", "a=.b", null, 5, "x".repeat(5000) + ".y"]) {
    assert.equal(lib.validateConnect(okMsg({ token }), PAGE, NOW).ok, false, String(token).slice(0, 20));
  }
});

test("validateConnect rejects expired or non-integer exp", () => {
  for (const exp of [NOW, NOW - 1, 0, "9999999999", NOW + 0.5, NaN, Infinity, null]) {
    assert.equal(lib.validateConnect(okMsg({ exp }), PAGE, NOW).ok, false, String(exp));
  }
});

test("validateConnect rejects wrong source/type and never takes a foreign site", () => {
  assert.equal(lib.validateConnect(okMsg({ source: "twwinde-papers-ext" }), PAGE, NOW).ok, false);
  assert.equal(lib.validateConnect(okMsg({ type: "hello" }), PAGE, NOW).ok, false);
  assert.equal(lib.validateConnect(null, PAGE, NOW).ok, false);
  const r = lib.validateConnect(okMsg({ site: "https://evil.example/papers/" }), PAGE, NOW);
  assert.equal(r.ok, true);
  assert.equal(r.value.site, PAGE + "/papers/");
  assert.equal(lib.validateConnect(okMsg({ site: PAGE + "/other/" }), PAGE, NOW).value.site, PAGE + "/papers/");
});

test("connectionUsable", () => {
  const c = lib.validateConnect(okMsg(), PAGE, NOW).value;
  assert.equal(lib.connectionUsable(c, NOW), true);
  assert.equal(lib.connectionUsable(c, NOW + 3600), false);
  assert.equal(lib.connectionUsable(null, NOW), false);
  assert.equal(lib.connectionUsable({ ...c, api: "https://evil.example" }, NOW), false);
});

test("savableUrl", () => {
  for (const u of ["https://arxiv.org/abs/2311.18828", "https://arxiv.org/pdf/2311.18828", "http://example.com/x", "https://chromewebstore.google.com/detail/x"]) {
    assert.equal(lib.savableUrl(u).ok, true, u);
  }
  for (const u of ["chrome://newtab/", "chrome://extensions", "about:blank", "edge://settings", "chrome-extension://abc/panel.html", "file:///tmp/a.pdf", "view-source:https://a.b", "data:text/html,hi", "", "not a url", "https://www.google.com/_/chrome/newtab?ie=UTF-8", "https://a.b/" + "x".repeat(2000)]) {
    const r = lib.savableUrl(u);
    assert.equal(r.ok, false, u);
    assert.match(r.reason, /[\u4e00-\u9fff]/);
  }
});

test("isSinglePaperPage: paper pages", () => {
  for (const u of [
    "https://arxiv.org/abs/2311.18828", "https://arxiv.org/abs/2311.18828v4", "https://arxiv.org/abs/hep-th/9901001",
    "https://arxiv.org/html/2311.18828v2", "https://arxiv.org/html/2311.18828v2/", "https://arxiv.org/html/2311.18828v2/#S3",
    "https://www.alphaxiv.org/abs/2311.18828", "https://www.alphaxiv.org/overview/2311.18828v2",
    "https://openreview.net/forum?id=uWvKBCYh4S", "https://openreview.net/forum?id=uWvKBCYh4S&noteId=abc",
    "https://aclanthology.org/2023.acl-long.1/", "https://aclanthology.org/P19-1001/", "https://aclanthology.org/2020.emnlp-main.12",
    "https://proceedings.mlr.press/v202/kim23i.html",
    "https://openaccess.thecvf.com/content/CVPR2022/html/Rombach_High-Resolution_Image_Synthesis_With_Latent_Diffusion_Models_CVPR_2022_paper.html",
    "https://openaccess.thecvf.com/content_cvpr_2018/html/Zhang_The_Unreasonable_Effectiveness_CVPR_2018_paper.html",
    "https://proceedings.neurips.cc/paper_files/paper/2020/hash/4c5bcfec8584af0d967f1ab10179ca4b-Abstract.html",
    "https://proceedings.neurips.cc/paper_files/paper/2023/hash/0123456789abcdef0123456789abcdef-Abstract-Conference.html",
    "https://papers.nips.cc/paper/2019/hash/0123456789abcdef0123456789abcdef-Abstract.html",
    "https://huggingface.co/papers/2311.18828",
    "https://www.semanticscholar.org/paper/Attention-is-All-you-Need-Vaswani-Shazeer/204e3073870fae3d05bcbc2f6a8e263d9b72e776",
    "https://dl.acm.org/doi/10.1145/3292500.3330701", "https://dl.acm.org/doi/abs/10.1145/3292500.3330701",
    "https://ieeexplore.ieee.org/document/9157012", "https://ieeexplore.ieee.org/abstract/document/9157012/",
    "https://link.springer.com/article/10.1007/s11263-015-0816-y", "https://link.springer.com/chapter/10.1007/978-3-319-24574-4_28",
    "https://www.nature.com/articles/nature14539", "https://www.nature.com/articles/s41586-021-03819-2",
    "https://www.sciencedirect.com/science/article/pii/S0893608014002135",
    "https://www.biorxiv.org/content/10.1101/2023.01.01.522222v1", "https://www.biorxiv.org/content/10.1101/2023.01.01.522222v1.full",
  ]) assert.equal(lib.isSinglePaperPage(u), true, u);
});

test("isSinglePaperPage: listings, search, home pages, other hosts", () => {
  for (const u of [
    "https://arxiv.org/", "https://arxiv.org/list/cs.CV/recent", "https://arxiv.org/list/cs.LG/new",
    "https://arxiv.org/search/?query=diffusion&searchtype=all", "https://arxiv.org/a/yin_t_1", "https://arxiv.org/pdf/2311.18828",
    "https://www.alphaxiv.org/", "https://www.alphaxiv.org/explore",
    "https://openreview.net/", "https://openreview.net/group?id=ICLR.cc/2024/Conference", "https://openreview.net/forum",
    "https://openreview.net/profile?id=~A_B1", "https://openreview.net/pdf?id=uWvKBCYh4S",
    "https://aclanthology.org/", "https://aclanthology.org/events/acl-2023/", "https://aclanthology.org/volumes/2023.acl-long/",
    "https://aclanthology.org/people/y/yajiao-liu/",
    "https://proceedings.mlr.press/", "https://proceedings.mlr.press/v202/", "https://proceedings.mlr.press/v202/index.html",
    "https://openaccess.thecvf.com/CVPR2022", "https://openaccess.thecvf.com/CVPR2022?day=all", "https://openaccess.thecvf.com/menu",
    "https://proceedings.neurips.cc/", "https://proceedings.neurips.cc/paper_files/paper/2020",
    "https://huggingface.co/papers", "https://huggingface.co/papers/trending", "https://huggingface.co/papers/date/2026-12-24",
    "https://www.semanticscholar.org/", "https://www.semanticscholar.org/search?q=diffusion", "https://www.semanticscholar.org/author/Tianwei-Yin/123",
    "https://dl.acm.org/", "https://dl.acm.org/action/doSearch?AllField=x", "https://dl.acm.org/toc/csur/2023/55/1",
    "https://ieeexplore.ieee.org/Xplore/home.jsp", "https://ieeexplore.ieee.org/search/searchresult.jsp?q=x",
    "https://link.springer.com/search?query=x", "https://link.springer.com/journal/11263",
    "https://www.nature.com/", "https://www.nature.com/nature/articles", "https://www.nature.com/search?q=x",
    "https://www.sciencedirect.com/search?qs=x", "https://www.sciencedirect.com/journal/neural-networks",
    "https://www.biorxiv.org/", "https://www.biorxiv.org/search/diffusion",
    "https://example.com/abs/2311.18828", "http://arxiv.org/abs/2311.18828", "not a url",
  ]) assert.equal(lib.isSinglePaperPage(u), false, u);
});

test("text helpers", () => {
  assert.equal(lib.cleanText("  a\n\t b\u0000c  "), "a bc");
  assert.equal(lib.truncate("abcdef", 4), "abc…");
  assert.equal(lib.truncate("abc", 4), "abc");
  assert.equal(lib.authorLine(["A", "B", "C"]), "A, B, C");
  assert.equal(lib.authorLine(["A", "B", "C", "D"]), "A, B, C 等 4 人");
  assert.equal(lib.authorLine([]), "");
  assert.deepEqual(lib.normCategoryName("  扩散  模型 "), { ok: true, value: "扩散 模型" });
  assert.equal(lib.normCategoryName("   ").ok, false);
  assert.equal(lib.normCategoryName("x".repeat(61)).ok, false);
});

test("errorMessage covers every contract status in Chinese", () => {
  for (const s of [0, 400, 401, 403, 404, 405, 409, 413, 422, 429, 500, 502, 503]) {
    assert.match(lib.errorMessage(s, "bad input"), /[\u4e00-\u9fff]/, String(s));
  }
  assert.match(lib.errorMessage(401), /重新登录/);
  assert.match(lib.errorMessage(0), /网络/);
});

test("summaryStalled", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  assert.equal(lib.summaryStalled({ sum: "pending", updated: "2026-12-25T11:58:00Z" }, now), true);
  assert.equal(lib.summaryStalled({ sum: "pending", updated: "2026-12-25T11:59:30Z" }, now), false);
  assert.equal(lib.summaryStalled({ sum: "done", updated: "2026-12-25T10:00:00Z" }, now), false);
});

test("extract.js text utilities (loaded in a bare VM context)", () => {
  const ctx = vm.createContext({ URL });
  const names = () => vm.runInContext("Object.getOwnPropertyNames(globalThis)", ctx);
  const before = new Set(names());
  const src = readFileSync(new URL("../extract.js", import.meta.url), "utf8");
  vm.runInContext(src, ctx);
  vm.runInContext(src, ctx); // idempotent
  assert.equal(names().filter((k) => !before.has(k) && k !== "console").join(","), "twwPapersExtract");
  const u = ctx.twwPapersExtract.util;
  assert.equal(u.stripAbstractLabel("Abstract: Diffusion models"), "Diffusion models");
  assert.equal(u.stripAbstractLabel("  ABSTRACT.  x"), "x");
  assert.equal(u.stripAbstractLabel("Abstraction is key"), "Abstraction is key");
  assert.equal(u.stripAbstractLabel("Abstract reasoning matters"), "Abstract reasoning matters");
  assert.equal(u.normAuthor("Yin, Tianwei"), "Tianwei Yin");
  assert.equal(u.normAuthor("Freeman, William T."), "William T. Freeman");
  assert.equal(u.normAuthor("Tianwei Yin"), "Tianwei Yin");
  assert.equal(u.normAuthor("King, Martin Luther, Jr."), "King, Martin Luther, Jr.");
  assert.equal(u.yearOf("2023/11/30"), 2023);
  assert.equal(u.yearOf("Nov 30, 2023"), 2023);
  assert.equal(u.yearOf(""), null);
  assert.equal(u.normDoi("https://doi.org/10.18653/v1/2023.acl-long.1"), "10.18653/v1/2023.acl-long.1");
  assert.equal(u.normDoi("doi:10.1145/3292500.3330701"), "10.1145/3292500.3330701");
  assert.equal(u.normDoi("not a doi"), "");
  assert.equal(u.normArxivId("arXiv:2311.18828v4"), "2311.18828");
  assert.equal(u.normArxivId("hep-th/9901001v2"), "hep-th/9901001");
  assert.equal(u.normArxivId("1234"), "");
  assert.equal(u.stripTitleNoise("Paper page - One-step Diffusion"), "One-step Diffusion");
  assert.equal(u.stripTitleNoise("[2311.18828] One-step Diffusion"), "One-step Diffusion");
});

test("manifest is valid and every file it names exists", async () => {
  const { existsSync } = await import("node:fs");
  const root = new URL("../", import.meta.url);
  const m = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));
  assert.equal(m.manifest_version, 3);
  const files = [m.background.service_worker, m.action.default_popup, ...Object.values(m.icons), ...Object.values(m.action.default_icon),
    ...m.content_scripts.flatMap((c) => c.js), ...m.web_accessible_resources.flatMap((w) => w.resources)];
  for (const f of files) assert.ok(existsSync(new URL(f, root)), f);
  assert.deepEqual([...m.permissions].sort(), ["activeTab", "scripting", "storage"]);
  for (const w of m.web_accessible_resources) for (const p of w.matches) assert.match(p, /^https:\/\/[^/]+\/\*$/, p);
  // Every page that gets the floating button can frame the panel.
  const fabCs = m.content_scripts.find((c) => c.js.includes("fab.js"));
  const warOrigins = new Set(m.web_accessible_resources[0].matches.map((p) => new URL(p.replace("*", "")).origin));
  for (const p of fabCs.matches) assert.ok(warOrigins.has(new URL(p.replace(/\*$/, "")).origin), p);
});
