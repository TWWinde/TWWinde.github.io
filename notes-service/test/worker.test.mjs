import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeGitHub, testEnv as env } from "./fake-github.mjs";
import worker, { checkPath, checkFolder, checkImagePath, noteImagePaths, resolveRelativeImage, utf8ToB64, b64ToUtf8 } from "../worker.js";

const gh = installFakeGitHub();
const W = "https://nb.example.workers.dev";
const call = (path, init = {}) => worker.fetch(new Request(W + path, init), env);

async function loginAs(code) {
  const start = await call("/auth/login?return=" + encodeURIComponent("http://localhost:4000/notes/"));
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get("Location"));
  assert.equal(loc.origin + loc.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(loc.searchParams.get("scope"), null);
  const state = loc.searchParams.get("state");
  return call(`/auth/callback?code=${code}&state=${state}`);
}

let token;
const authed = (path, init = {}) =>
  call(path, { ...init, headers: { Authorization: "Bearer " + token, Origin: "http://localhost:4000", "Content-Type": "application/json", ...(init.headers || {}) } });

test("base64 round-trips UTF-8", () => {
  const s = "中文笔记 ✓ emoji 🚀\nline2";
  assert.equal(b64ToUtf8(utf8ToB64(s)), s);
});

test("path validation", () => {
  assert.equal(checkPath("/ideas/今天.md"), "ideas/今天.md");
  for (const bad of ["../x.md", "a/../b.md", ".github/x.md", "a//b.md", "x.txt", "", "a\\b.md", 3]) {
    assert.throws(() => checkPath(bad), `${bad} should be rejected`);
  }
});

test("callback rejects bad, tampered or expired state", async () => {
  assert.equal((await call("/auth/callback?code=good&state=abc")).status, 400);
  const start = await call("/auth/login");
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  assert.equal((await call(`/auth/callback?code=good&state=${state.slice(0, -2)}AA`)).status, 400);
  const realNow = Date.now;
  Date.now = () => realNow() + 31 * 60 * 1000;
  try {
    assert.equal((await call(`/auth/callback?code=good&state=${state}`)).status, 400);
  } finally {
    Date.now = realNow;
  }
});

test("a state token cannot be used as a session", async () => {
  const start = await call("/auth/login");
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  assert.equal((await call("/api/me", { headers: { Authorization: "Bearer " + state } })).status, 401);
});

test("other GitHub users are refused", async () => {
  const res = await loginAs("intruder");
  assert.equal(res.status, 403);
});

test("owner login returns a session to the allowed return URL", async () => {
  const res = await loginAs("good");
  assert.equal(res.status, 302);
  const loc = res.headers.get("Location");
  assert.match(loc, /^http:\/\/localhost:4000\/notes\/#nb_token=/);
  token = loc.split("#nb_token=")[1];
});

test("foreign return URL falls back to FRONTEND_URL", async () => {
  const start = await call("/auth/login?return=" + encodeURIComponent("https://evil.example/steal"));
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  const res = await call(`/auth/callback?code=good&state=${state}`);
  assert.match(res.headers.get("Location"), /^https:\/\/twwinde\.github\.io\/notes\/#nb_token=/);
});

test("API needs a valid session", async () => {
  assert.equal((await call("/api/me")).status, 401);
  assert.equal((await call("/api/me", { headers: { Authorization: "Bearer " + token.slice(0, -2) + "AA" } })).status, 401);
  const old = await worker.fetch(new Request(W + "/api/me", { headers: { Authorization: "Bearer " + token } }), { ...env, SESSION_VERSION: "2" });
  assert.equal(old.status, 401, "bumping SESSION_VERSION logs everyone out");
  const me = await authed("/api/me");
  assert.equal(me.status, 200);
  assert.equal((await me.json()).login, "TWWinde");
  assert.equal(me.headers.get("Access-Control-Allow-Origin"), "http://localhost:4000");
});

test("disallowed origin gets no access", async () => {
  const res = await authed("/api/me", { headers: { Origin: "https://evil.example" } });
  assert.equal(res.status, 403);
  const pre = await call("/api/me", { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
  assert.equal(pre.status, 403);
});

test("create, list, read, update, conflict, rename, delete", async () => {
  assert.deepEqual(await (await authed("/api/tree")).json(), { files: [], folders: [], shares: [] });

  const content = "# 研究笔记\n\n" + "长文本 ".repeat(50);
  let res = await authed("/api/file", { method: "PUT", body: JSON.stringify({ path: "research/今天.md", content }) });
  assert.equal(res.status, 200);
  const { sha } = await res.json();

  res = await authed("/api/file", { method: "PUT", body: JSON.stringify({ path: "research/今天.md", content: "dup" }) });
  assert.equal(res.status, 409, "creating over an existing note is a conflict");

  const tree = await (await authed("/api/tree")).json();
  assert.deepEqual(tree.files.map((f) => f.path), ["research/今天.md"]);

  const read = await (await authed("/api/file?path=" + encodeURIComponent("research/今天.md"))).json();
  assert.equal(read.content, content);
  assert.equal(read.sha, sha);

  res = await authed("/api/file", { method: "PUT", body: JSON.stringify({ path: "research/今天.md", content: "v2", sha }) });
  const v2 = await res.json();
  assert.notEqual(v2.sha, sha);

  res = await authed("/api/file", { method: "PUT", body: JSON.stringify({ path: "research/今天.md", content: "stale", sha }) });
  assert.equal(res.status, 409, "stale sha is a conflict");

  res = await authed("/api/rename", { method: "POST", body: JSON.stringify({ from: "research/今天.md", to: "archive/old.md", sha: v2.sha }) });
  assert.equal(res.status, 200);
  const renamed = await res.json();
  assert.deepEqual([...gh.files.keys()], ["archive/old.md"]);

  res = await authed("/api/file", { method: "DELETE", body: JSON.stringify({ path: "archive/old.md", sha: renamed.sha }) });
  assert.equal(res.status, 200);
  assert.equal(gh.files.size, 0);
});

test("bad paths are rejected before touching GitHub", async () => {
  const before = gh.calls.length;
  const res = await authed("/api/file", { method: "PUT", body: JSON.stringify({ path: "../escape.md", content: "x" }) });
  assert.equal(res.status, 400);
  assert.equal(gh.calls.length, before);
});

test("folder validation", () => {
  assert.equal(checkFolder("/课程/机器学习/"), "课程/机器学习");
  for (const bad of ["", "../x", "a/../b", ".github", "a//b", "a\\b", null]) {
    assert.throws(() => checkFolder(bad), `${bad} should be rejected`);
  }
});

test("empty folders: create, list, delete", async () => {
  let res = await authed("/api/folder", { method: "POST", body: JSON.stringify({ path: "课程/机器学习" }) });
  assert.equal(res.status, 200);
  const { sha } = await res.json();
  assert.ok(gh.files.has("课程/机器学习/.keep"));

  res = await authed("/api/folder", { method: "POST", body: JSON.stringify({ path: "课程/机器学习" }) });
  assert.equal(res.status, 409, "folder already exists");

  const tree = await (await authed("/api/tree")).json();
  assert.deepEqual(tree.folders, [{ path: "课程/机器学习", sha }]);
  assert.ok(!tree.files.some((f) => f.path.includes(".keep")), "placeholder is not listed as a note");

  res = await authed("/api/file?path=" + encodeURIComponent("课程/机器学习/.keep"));
  assert.equal(res.status, 400, "placeholder cannot be opened as a note");

  res = await authed("/api/folder", { method: "DELETE", body: JSON.stringify({ path: "课程/机器学习", sha }) });
  assert.equal(res.status, 200);
  assert.ok(!gh.files.has("课程/机器学习/.keep"));
});

test("image path validation", () => {
  assert.equal(checkImagePath("/research/images/a.png"), "research/images/a.png");
  for (const ok of ["a.PNG", "b.jpg", "c.JPEG", "d.gif", "e.webp", "f.svg", "图/图片.png"]) {
    assert.doesNotThrow(() => checkImagePath(ok), `${ok} should be accepted`);
  }
  for (const bad of ["x.md", "../a.png", "a/../b.png", ".hidden/a.png", "a/.png", "a.exe", "png", "a.constructor", "a//b.png", "a\\b.png", "a:b.png", " /x.png ".repeat(40), "", null]) {
    assert.throws(() => checkImagePath(bad), `${bad} should be rejected`);
  }
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80, 0xc3, 0x28, 0x00, 0x01]);
const imageUrl = (path) => "/api/image?path=" + encodeURIComponent(path);
const putImage = (path, body, type = "image/png") => authed(imageUrl(path), { method: "PUT", body, headers: { "Content-Type": type } });

test("images: upload, read back byte-for-byte, no overwrite, not listed", async () => {
  const path = "research/images/20261117-101500-ab12.png";
  let res = await putImage(path, PNG);
  assert.equal(res.status, 200);
  const created = await res.json();
  assert.equal(created.path, path);
  assert.ok(created.sha);

  res = await authed(imageUrl(path));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "image/png");
  assert.equal(res.headers.get("Cache-Control"), "private, max-age=3600");
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(res.headers.get("Content-Security-Policy"), /sandbox/);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "http://localhost:4000");
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PNG);

  res = await putImage(path, PNG);
  assert.equal(res.status, 409, "uploading over an existing image is refused");
  assert.equal((await res.json()).error, "image already exists");

  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal((await putImage("logo.SVG", svg, "image/svg+xml")).status, 200);
  res = await authed(imageUrl("logo.SVG"));
  assert.equal(res.headers.get("Content-Type"), "image/svg+xml");

  const tree = await (await authed("/api/tree")).json();
  assert.deepEqual(tree.files, [], "images are not listed as notes");
  assert.deepEqual(tree.folders, []);
  gh.files.delete(path);
  gh.files.delete("logo.SVG");
});

test("images: empty, too large, missing, unauthenticated", async () => {
  let res = await putImage("a.png", new Uint8Array(0));
  assert.equal(res.status, 400);

  res = await putImage("big.png", new Uint8Array(5_000_001));
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error, "image too large");
  assert.ok(!gh.files.has("big.png"));
  const before = gh.calls.length;
  res = await authed(imageUrl("big.png"), { method: "PUT", body: PNG, headers: { "Content-Type": "image/png", "Content-Length": "9999999" } });
  assert.equal(res.status, 413, "declared Content-Length over the limit is refused up front");
  assert.equal(gh.calls.length, before);

  res = await authed(imageUrl("nope/missing.png"));
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, "image not found");

  assert.equal((await call(imageUrl("a.png"))).status, 401);
  assert.equal((await call(imageUrl("a.png"), { method: "PUT", body: PNG })).status, 401);
});

test("bad image paths are rejected before touching GitHub", async () => {
  const before = gh.calls.length;
  for (const bad of ["../a.png", ".hidden/a.png", "x.md", "a.exe"]) {
    assert.equal((await authed(imageUrl(bad))).status, 400, `GET ${bad}`);
    assert.equal((await putImage(bad, PNG)).status, 400, `PUT ${bad}`);
  }
  assert.equal((await authed("/api/image")).status, 400, "missing path");
  assert.equal(gh.calls.length, before);
});

/* ------------------------------------------------------------------ sharing */

const put = (path, content) => authed("/api/file", { method: "PUT", body: JSON.stringify({ path, content }) });
const share = (path) => authed("/api/share", { method: "POST", body: JSON.stringify({ path }) });
const pub = (path, init) => call(path, init); // no session, no Origin: what a stranger with the link sends

test("image references are found and resolved against the note's folder", () => {
  const md = [
    "![a](images/a.png) ![b](./images/b.jpg \"title\") ![c](<images/c d.png>)",
    '<img alt="x" src="../shared/d.webp" width="10"> <img src=images/e.gif>',
    "![f][ref] ![ext](https://example.com/x.png) ![up](../../../escape.png) ![dot](.git/x.png)",
    "",
    "[ref]: /top/f.svg",
  ].join("\n");
  assert.deepEqual(
    [...noteImagePaths(md, "research/notes/n.md")].sort(),
    ["research/notes/images/a.png", "research/notes/images/b.jpg", "research/notes/images/c d.png", "research/notes/images/e.gif", "research/shared/d.webp", "top/f.svg"],
  );
  assert.equal(resolveRelativeImage("https://example.com/x.png", "a/n.md"), null);
  assert.equal(resolveRelativeImage("../../x.png", "a/n.md"), "");
  assert.equal(resolveRelativeImage("images/x.txt", "a/n.md"), "");
});

test("sharing needs a session; a link reads exactly one note, without login", async () => {
  await put("研究/分享.md", "# 分享的笔记\n\n公式 $a^2$ 和图片 ![图](images/图.png)\n");
  await put("研究/私密.md", "# secret\n");

  assert.equal((await pub("/api/share", { method: "POST", body: JSON.stringify({ path: "研究/分享.md" }) })).status, 401);
  assert.equal((await share("研究/不存在.md")).status, 404);
  assert.equal((await share("../x.md")).status, 400);

  let res = await share("研究/分享.md");
  assert.equal(res.status, 200);
  const first = await res.json();
  assert.match(first.id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(first.path, "研究/分享.md");
  assert.equal((await (await share("研究/分享.md")).json()).id, first.id, "sharing twice keeps the same link");

  const tree = await (await authed("/api/tree")).json();
  assert.deepEqual(tree.shares.map((s) => [s.id, s.path]), [[first.id, "研究/分享.md"]]);
  assert.ok(!tree.files.some((f) => f.path.includes(".shares")), "the share list is not a note");
  assert.equal((await authed("/api/file?path=.shares.json")).status, 400, "and cannot be opened as one");
  assert.deepEqual((await (await authed("/api/shares")).json()).shares.length, 1);

  res = await pub("/public/note?s=" + first.id);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("X-Robots-Tag"), "noindex, nofollow");
  assert.deepEqual(await res.json(), { name: "分享", content: "# 分享的笔记\n\n公式 $a^2$ 和图片 ![图](images/图.png)\n" });

  res = await call("/public/note?s=" + first.id, { headers: { Origin: "http://localhost:4000" } });
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "http://localhost:4000");
  res = await call("/public/note?s=" + first.id, { headers: { Origin: "https://evil.example" } });
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), null, "other sites cannot read it from a page");

  for (const bad of ["", "?s=", "?s=short", "?s=" + "A".repeat(22), "?s=" + first.id + "x", "?s=../../etc"]) {
    const r = await pub("/public/note" + bad);
    assert.equal(r.status, 404, bad);
    assert.deepEqual(await r.json(), { error: "share not found" });
  }
  assert.equal((await pub("/public/note?s=" + first.id, { method: "POST" })).status, 405);
  assert.equal((await pub("/public/tree?s=" + first.id)).status, 404);
  assert.equal((await pub("/api/file?path=" + encodeURIComponent("研究/私密.md"))).status, 401);
});

test("a link serves only the images its note uses", async () => {
  const id = (await (await share("研究/分享.md")).json()).id;
  for (const p of ["研究/images/图.png", "研究/images/other.png", "top.png"]) assert.equal((await putImage(p, PNG)).status, 200);

  let res = await pub(`/public/image?s=${id}&src=${encodeURIComponent("images/图.png")}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "image/png");
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=300");
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PNG);

  for (const src of ["images/other.png", "/top.png", "../top.png", "../../x.png", "images/图.png/../other.png", "https://example.com/a.png", "", "私密.md"]) {
    assert.equal((await pub(`/public/image?s=${id}&src=${encodeURIComponent(src)}`)).status, 404, src);
  }
  assert.equal((await pub(`/public/image?s=${"B".repeat(22)}&src=images%2F%E5%9B%BE.png`)).status, 404);
});

test("links follow a moved note, show edits, and die with stop / delete", async () => {
  const id = (await (await share("研究/分享.md")).json()).id;
  const cur = await (await authed("/api/file?path=" + encodeURIComponent("研究/分享.md"))).json();

  let res = await authed("/api/file", { method: "PUT", body: JSON.stringify({ path: cur.path, content: "# v2\n", sha: cur.sha }) });
  const v2 = await res.json();
  assert.equal((await (await pub("/public/note?s=" + id)).json()).content, "# v2\n", "always the latest saved version");

  res = await authed("/api/rename", { method: "POST", body: JSON.stringify({ from: "研究/分享.md", to: "归档/新名字.md", sha: v2.sha }) });
  assert.equal(res.status, 200);
  const moved = await res.json();
  assert.deepEqual(await (await pub("/public/note?s=" + id)).json(), { name: "新名字", content: "# v2\n" });

  res = await authed("/api/share", { method: "DELETE", body: JSON.stringify({ path: "归档/新名字.md" }) });
  assert.deepEqual(await res.json(), { ok: true, removed: 1 });
  assert.equal((await pub("/public/note?s=" + id)).status, 404);
  assert.deepEqual((await (await authed("/api/tree")).json()).shares, []);

  const again = (await (await share("归档/新名字.md")).json()).id;
  assert.notEqual(again, id, "a new link after stopping; the old one stays dead");
  res = await authed("/api/share", { method: "DELETE", body: JSON.stringify({ id: again }) });
  assert.deepEqual(await res.json(), { ok: true, removed: 1 });

  const third = (await (await share("归档/新名字.md")).json()).id;
  res = await authed("/api/file", { method: "DELETE", body: JSON.stringify({ path: "归档/新名字.md", sha: moved.sha }) });
  assert.equal(res.status, 200);
  assert.equal((await pub("/public/note?s=" + third)).status, 404);
  await put("归档/新名字.md", "# reborn\n");
  assert.equal((await pub("/public/note?s=" + third)).status, 404, "a deleted note's link does not come back with a new note of that name");
});

test("a note removed behind the Worker's back just looks unshared", async () => {
  await put("temp/gone.md", "x");
  const id = (await (await share("temp/gone.md")).json()).id;
  gh.files.delete("temp/gone.md"); // e.g. deleted with git
  const res = await pub("/public/note?s=" + id);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "share not found" });
});

test("an unreadable share list is never overwritten, and the notebook still loads", async () => {
  const good = gh.files.get(".shares.json");
  gh.files.set(".shares.json", { content: utf8ToB64("{ not json"), sha: "9".repeat(40) });
  assert.equal((await share("研究/私密.md")).status, 500);
  assert.equal(b64ToUtf8(gh.files.get(".shares.json").content), "{ not json");
  const tree = await authed("/api/tree");
  assert.equal(tree.status, 200);
  assert.deepEqual((await tree.json()).shares, []);
  gh.files.set(".shares.json", good);
});

test("repeat views are served from the cache; stopping a share clears it", async () => {
  const cached = { ...env, SHARE_CACHE_SECONDS: "20" };
  const view = (id) => worker.fetch(new Request(`${W}/public/note?s=${id}`), cached);
  const id = (await (await share("研究/私密.md")).json()).id;

  assert.equal((await view(id)).status, 200);
  const before = gh.calls.length;
  for (let i = 0; i < 5; i++) assert.equal((await view(id)).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await view("C".repeat(21) + i)).status, 404);
  assert.equal(gh.calls.length, before, "no GitHub requests for repeat views or for guessing ids");

  const stop = await worker.fetch(
    new Request(`${W}/api/share`, {
      method: "DELETE",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    }),
    cached,
  );
  assert.equal(stop.status, 200);
  assert.equal((await view(id)).status, 404);
});
