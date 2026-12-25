import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { installFakeGitHub, testEnv as env } from "./fake-github.mjs";
import worker, { audioPackVersion, checkPath, checkFolder, checkImagePath, cleanInviteName, noteImagePaths, resolveRelativeImage, utf8ToB64, b64ToUtf8 } from "../worker.js";
import { buildPack, parsePack } from "../hanyu-audio.mjs";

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

/* -------------------------------------------------------------- hanyu page */

const LOCAL = "http://localhost:4000";
const CODE_RE = /^[A-Za-z0-9_-]{11}\.[A-Za-z0-9_-]{22}$/;
const hy = (path, cred, init = {}, e = env) =>
  worker.fetch(
    new Request(W + path, {
      ...init,
      headers: { Origin: LOCAL, "Content-Type": "application/json", ...(cred ? { Authorization: "Bearer " + cred } : {}), ...(init.headers || {}) },
    }),
    e,
  );
const newInvite = (name, cred = token, e = env) => hy("/hanyu/invites", cred, { method: "POST", body: JSON.stringify({ name }) }, e);
const dropInvite = (id, cred = token, e = env) => hy("/hanyu/invites/" + id, cred, { method: "DELETE" }, e);
// Computed independently of the Worker: proves the documented code format.
const signInvite = (id) => id + "." + createHmac("sha256", env.SESSION_SECRET).update("hanyu-invite:v1:" + id).digest().subarray(0, 16).toString("base64url");
const HANYU_SAMPLE = {
  scenarios: [{ id: "begruessung", title: "Begrüßen & Kennenlernen", phrases: [{ id: "begruessung-01", zh: "你好！", py: "Nǐ hǎo!", de: "Hallo! / Guten Tag!" }] }],
  patterns: [{ id: "moechte", zh: "我想要{x}。", fillers: [] }],
  pronunciation: { tones: ["ā", "á", "ǎ", "à"] },
};
const CONTENT_SHA = "c0".repeat(20);
const setContent = (obj, sha = CONTENT_SHA) => gh.files.set(".hanyu/content.json", { content: utf8ToB64(JSON.stringify(obj)), sha });
const assertHanyuHeaders = (res, cors = true) => {
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(res.headers.get("X-Robots-Tag"), "noindex, nofollow");
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), cors ? LOCAL : null);
};

let guest; // { id, code } of an active invite

test("hanyu: invite name cleaning", () => {
  assert.equal(cleanInviteName("  Anna\u0007 B\n "), "Anna B");
  assert.equal(cleanInviteName("汉".repeat(60)), "汉".repeat(60));
  for (const bad of ["", "   ", "\u0001\u0002", "a".repeat(61), "汉".repeat(61), 42, null, undefined]) {
    assert.throws(() => cleanInviteName(bad), `${JSON.stringify(bad)} should be rejected`);
  }
});

test("hanyu: only the owner can create invites; the code unlocks the content", async () => {
  setContent(HANYU_SAMPLE);
  let res = await newInvite("Testgast", null);
  assert.equal(res.status, 401);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { error: "unauthorized" });
  assert.ok(!gh.files.has(".hanyu/invites.json"));

  res = await newInvite("  Testgast \u0000");
  assert.equal(res.status, 201);
  assertHanyuHeaders(res);
  const { invite } = await res.json();
  assert.match(invite.id, /^[A-Za-z0-9_-]{11}$/);
  assert.match(invite.code, CODE_RE);
  assert.equal(invite.code, signInvite(invite.id));
  assert.equal(invite.name, "Testgast");
  assert.equal(invite.revoked, null);
  assert.ok(!Number.isNaN(Date.parse(invite.created)));
  const stored = JSON.parse(b64ToUtf8(gh.files.get(".hanyu/invites.json").content));
  assert.deepEqual(stored, { version: 1, invites: { [invite.id]: { name: "Testgast", created: invite.created } } });
  assert.ok(!JSON.stringify(stored).includes(invite.code.split(".")[1]), "the code itself is not stored");
  guest = invite;

  res = await hy("/hanyu/content", guest.code);
  assert.equal(res.status, 200);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { viewer: { role: "guest", name: "Testgast" }, version: CONTENT_SHA, content: HANYU_SAMPLE });

  // A guest code is no owner credential.
  assert.equal((await newInvite("Freund", guest.code)).status, 401);
  assert.equal((await hy("/hanyu/invites", guest.code)).status, 401);
  assert.equal((await dropInvite(guest.id, guest.code)).status, 401);
  assert.equal((await hy("/hanyu/invites", null)).status, 401);
  assert.equal((await dropInvite(guest.id, null)).status, 401);
});

test("hanyu: owner session reads the content; ?have= short-circuits", async () => {
  let res = await hy("/hanyu/content", token);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { viewer: { role: "owner", name: "TWWinde" }, version: CONTENT_SHA, content: HANYU_SAMPLE });

  res = await hy("/hanyu/content?have=" + CONTENT_SHA, guest.code);
  assert.equal(res.status, 200);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { viewer: { role: "guest", name: "Testgast" }, version: CONTENT_SHA, unchanged: true });

  res = await hy("/hanyu/content?have=" + "0".repeat(40), guest.code);
  assert.deepEqual((await res.json()).content, HANYU_SAMPLE, "an old version gets the new content");

  // Content with Chinese text larger than one base64 line survives GitHub's line wrapping.
  const big = { ...HANYU_SAMPLE, patterns: Array.from({ length: 50 }, (_, i) => ({ id: "p" + i, zh: "我想要一杯咖啡。" })) };
  setContent(big, "c1".repeat(20));
  res = await hy("/hanyu/content", guest.code);
  assert.deepEqual(await res.json(), { viewer: { role: "guest", name: "Testgast" }, version: "c1".repeat(20), content: big });
  setContent(HANYU_SAMPLE);
});

test("hanyu: bad credentials are 401 and never reach GitHub", async () => {
  const [id, sig] = guest.code.split(".");
  const flip = (s, i) => s.slice(0, i) + (s[i] === "A" ? "B" : "A") + s.slice(i + 1);
  const before = gh.calls.length;
  for (const cred of [
    id + "." + flip(sig, 0), // tampered signature
    id + "." + flip(sig, 21), // tampered last character
    flip(id, 3) + "." + sig, // other id, same signature
    guest.code + "A", // malformed
    id, // id only
    "abc.def",
    token.slice(0, -2) + "AA", // tampered session
  ]) {
    const res = await hy("/hanyu/content", cred);
    assert.equal(res.status, 401, cred);
    assertHanyuHeaders(res);
    assert.deepEqual(await res.json(), { error: "unauthorized" });
  }
  assert.equal((await hy("/hanyu/content", null)).status, 401, "no Authorization");
  assert.equal((await hy("/hanyu/content", null, { headers: { Authorization: "Basic " + guest.code } })).status, 401);
  assert.equal(gh.calls.length, before, "signature is checked before the registry is read");

  const start = await call("/auth/login");
  const state = new URL(start.headers.get("Location")).searchParams.get("state");
  assert.equal((await hy("/hanyu/content", state)).status, 401, "a login state token is not a session");
  assert.equal((await hy("/hanyu/content", token, {}, { ...env, SESSION_VERSION: "2" })).status, 401, "old session");
});

test("hanyu: a disallowed origin is refused, with the hanyu headers", async () => {
  const res = await hy("/hanyu/content", token, { headers: { Origin: "https://evil.example" } });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "origin not allowed" });
  assertHanyuHeaders(res, false);
  const pre = await hy("/hanyu/content", null, { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
  assert.equal(pre.status, 403);
});

test("hanyu: CORS preflight", async () => {
  const res = await hy("/hanyu/invites/" + guest.id, null, {
    method: "OPTIONS",
    headers: { "Access-Control-Request-Method": "DELETE", "Access-Control-Request-Headers": "authorization" },
  });
  assert.equal(res.status, 204);
  assertHanyuHeaders(res);
  assert.match(res.headers.get("Access-Control-Allow-Methods"), /DELETE/);
  assert.match(res.headers.get("Access-Control-Allow-Headers"), /Authorization/);
});

test("hanyu: revoke, then delete; both lock the code out", async () => {
  const { invite } = await (await newInvite("Zweiter Gast")).json();
  assert.equal((await hy("/hanyu/content", invite.code)).status, 200);

  let res = await dropInvite(invite.id);
  assert.equal(res.status, 200);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { ok: true, state: "revoked" });
  res = await hy("/hanyu/content", invite.code);
  assert.equal(res.status, 403);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { error: "revoked" });

  const listed = (await (await hy("/hanyu/invites", token)).json()).invites.find((i) => i.id === invite.id);
  assert.equal(listed.code, null);
  assert.ok(!Number.isNaN(Date.parse(listed.revoked)));
  assert.equal(listed.name, "Zweiter Gast");

  res = await dropInvite(invite.id);
  assert.deepEqual(await res.json(), { ok: true, state: "deleted" });
  assert.ok(!(invite.id in JSON.parse(b64ToUtf8(gh.files.get(".hanyu/invites.json").content)).invites));
  assert.deepEqual(await (await hy("/hanyu/content", invite.code)).json(), { error: "revoked" });
  assert.equal((await hy("/hanyu/content", invite.code)).status, 403);

  res = await dropInvite(invite.id);
  assert.equal(res.status, 404);
  assertHanyuHeaders(res);
  assert.equal((await dropInvite("abc")).status, 404, "malformed id");
  assert.equal((await dropInvite("A".repeat(11))).status, 404, "unknown id");
  // A correctly signed code for an id that was never issued.
  assert.deepEqual(await (await hy("/hanyu/content", signInvite("B".repeat(11)))).json(), { error: "revoked" });
  assert.equal((await hy("/hanyu/content", guest.code)).status, 200, "other invites are untouched");
});

test("hanyu: invite names are validated", async () => {
  for (const name of ["", "   ", "\u0001\u0007", "x".repeat(61)]) {
    const res = await newInvite(name);
    assert.equal(res.status, 400, JSON.stringify(name));
    assertHanyuHeaders(res);
  }
  assert.equal((await hy("/hanyu/invites", token, { method: "POST", body: JSON.stringify({}) })).status, 400);
  assert.equal((await hy("/hanyu/invites", token, { method: "POST", body: "{ nope" })).status, 400);
  const res = await newInvite("Li\tMing\u200b");
  assert.equal(res.status, 201);
  const { invite } = await res.json();
  assert.equal(invite.name, "LiMing\u200b", "control characters (Cc) are removed; other characters are kept");
  await dropInvite(invite.id);
  await dropInvite(invite.id);
});

test("hanyu: list is newest first, codes only for active invites; at most 200", async () => {
  const saved = gh.files.get(".hanyu/invites.json");
  const ids = { a: "aaaaaaaaaaa", b: "bbbbbbbbbbb", c: "ccccccccccc" };
  const registry = {
    version: 1,
    invites: {
      [ids.a]: { name: "Alt", created: "2026-01-01T00:00:00.000Z" },
      [ids.c]: { name: "Neu", created: "2026-03-01T00:00:00.000Z" },
      [ids.b]: { name: "Mitte", created: "2026-02-01T00:00:00.000Z", revoked: "2026-02-02T00:00:00.000Z" },
      "bad id": { name: "ignored", created: "2026-04-01T00:00:00.000Z" },
    },
  };
  gh.files.set(".hanyu/invites.json", { content: utf8ToB64(JSON.stringify(registry)), sha: "d0".repeat(20) });
  const res = await hy("/hanyu/invites", token);
  assert.equal(res.status, 200);
  assertHanyuHeaders(res);
  assert.deepEqual((await res.json()).invites, [
    { id: ids.c, name: "Neu", created: "2026-03-01T00:00:00.000Z", revoked: null, code: signInvite(ids.c) },
    { id: ids.b, name: "Mitte", created: "2026-02-01T00:00:00.000Z", revoked: "2026-02-02T00:00:00.000Z", code: null },
    { id: ids.a, name: "Alt", created: "2026-01-01T00:00:00.000Z", revoked: null, code: signInvite(ids.a) },
  ]);

  const full = { version: 1, invites: {} };
  for (let i = 0; i < 200; i++) full.invites[String(i).padStart(11, "x")] = { name: "g" + i, created: "2026-01-01T00:00:00.000Z" };
  gh.files.set(".hanyu/invites.json", { content: utf8ToB64(JSON.stringify(full)), sha: "d1".repeat(20) });
  const r = await newInvite("einer zu viel");
  assert.equal(r.status, 409);
  assert.equal(gh.files.get(".hanyu/invites.json").sha, "d1".repeat(20));
  gh.files.set(".hanyu/invites.json", saved);
});

test("hanyu: missing content is 503, broken content 500", async () => {
  gh.files.delete(".hanyu/content.json");
  let res = await hy("/hanyu/content", guest.code);
  assert.equal(res.status, 503);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { error: "content unavailable" });

  gh.files.set(".hanyu/content.json", { content: utf8ToB64("{ not json"), sha: "e0".repeat(20) });
  res = await hy("/hanyu/content", token);
  assert.equal(res.status, 500);
  assertHanyuHeaders(res);
  setContent(HANYU_SAMPLE);
});

test("hanyu: wrong methods and unknown routes", async () => {
  for (const [path, method, status] of [
    ["/hanyu/content", "POST", 405],
    ["/hanyu/content", "DELETE", 405],
    ["/hanyu/invites", "PUT", 405],
    ["/hanyu/invites/" + guest.id, "GET", 405],
    ["/hanyu/other", "GET", 404],
    ["/hanyu", "GET", 404],
  ]) {
    const res = await hy(path, token, { method });
    assert.equal(res.status, status, `${method} ${path}`);
    assertHanyuHeaders(res);
  }
});

test("hanyu: an unreadable invite list is a 500 and is never overwritten", async () => {
  const saved = gh.files.get(".hanyu/invites.json");
  gh.files.set(".hanyu/invites.json", { content: utf8ToB64("{ not json"), sha: "f0".repeat(20) });
  const writes = () => gh.calls.filter((c) => c.startsWith("PUT ") && c.includes(".hanyu")).length;
  const before = writes();
  for (const res of [await newInvite("Neu"), await dropInvite(guest.id), await hy("/hanyu/invites", token), await hy("/hanyu/content", guest.code)]) {
    assert.equal(res.status, 500);
    assertHanyuHeaders(res);
  }
  assert.equal(writes(), before);
  assert.equal(b64ToUtf8(gh.files.get(".hanyu/invites.json").content), "{ not json");
  gh.files.set(".hanyu/invites.json", saved);
  assert.equal((await hy("/hanyu/content", guest.code)).status, 200);
});

test("hanyu files cannot be reached through /api or /public", async () => {
  gh.files.set(".hanyu/secret.md", { content: utf8ToB64("# hidden\n"), sha: "ab".repeat(20) });
  gh.files.set(".hanyu/pic.png", { content: Buffer.from(PNG).toString("base64"), sha: "ac".repeat(20) });
  for (const p of [".hanyu/content.json", ".hanyu/invites.json", ".hanyu/secret.md", "/.hanyu/secret.md", "x/../.hanyu/secret.md"]) {
    assert.equal((await authed("/api/file?path=" + encodeURIComponent(p))).status, 400, `GET /api/file ${p}`);
    assert.equal((await authed(imageUrl(p))).status, 400, `GET /api/image ${p}`);
  }
  assert.equal((await authed(imageUrl(".hanyu/pic.png"))).status, 400);
  assert.equal((await authed("/api/file", { method: "PUT", body: JSON.stringify({ path: ".hanyu/content.json", content: "x" }) })).status, 400);
  assert.equal((await authed("/api/file", { method: "DELETE", body: JSON.stringify({ path: ".hanyu/secret.md", sha: "ab".repeat(20) }) })).status, 400);
  assert.equal((await share(".hanyu/secret.md")).status, 400);
  assert.equal((await authed("/api/folder", { method: "POST", body: JSON.stringify({ path: ".hanyu" }) })).status, 400);

  const tree = await (await authed("/api/tree")).json();
  assert.ok(![...tree.files, ...tree.folders].some((f) => f.path.includes(".hanyu")), "not listed");

  await put("hanyu-test/link.md", "![x](../.hanyu/pic.png) ![y](/.hanyu/pic.png)\n");
  const id = (await (await share("hanyu-test/link.md")).json()).id;
  for (const src of ["../.hanyu/pic.png", "/.hanyu/pic.png", "../.hanyu/content.json"]) {
    assert.equal((await pub(`/public/image?s=${id}&src=${encodeURIComponent(src)}`)).status, 404, src);
  }
  for (const s of [".hanyu/content.json", "../.hanyu/invites.json", guest.code, guest.id]) {
    assert.equal((await pub("/public/note?s=" + encodeURIComponent(s))).status, 404, s);
  }
  assert.equal((await pub("/api/file?path=" + encodeURIComponent(".hanyu/content.json"))).status, 401);
  assert.equal((await hy("/api/me", guest.code)).status, 401, "an invite code is no notebook session");
  gh.files.delete(".hanyu/secret.md");
  gh.files.delete(".hanyu/pic.png");
});

test("hanyu: registry and content are cached; revoking clears the registry cache", async () => {
  const cached = { ...env, HANYU_CACHE_SECONDS: "20", HANYU_CONTENT_CACHE_SECONDS: "120" };
  const { invite } = await (await newInvite("Cache-Gast", token, cached)).json();
  assert.equal((await hy("/hanyu/content", invite.code, {}, cached)).status, 200);

  const before = gh.calls.length;
  for (let i = 0; i < 5; i++) assert.equal((await hy("/hanyu/content", invite.code, {}, cached)).status, 200);
  assert.equal((await hy("/hanyu/content?have=" + CONTENT_SHA, guest.code, {}, cached)).status, 200);
  assert.equal(gh.calls.length, before, "no GitHub requests for repeat views");

  setContent({ ...HANYU_SAMPLE, patterns: [] }, "c2".repeat(20));
  assert.equal((await (await hy("/hanyu/content", invite.code, {}, cached)).json()).version, CONTENT_SHA, "content is cached");
  assert.equal((await (await hy("/hanyu/content", invite.code)).json()).version, "c2".repeat(20), "TTL 0 bypasses the cache");

  assert.deepEqual(await (await dropInvite(invite.id, token, cached)).json(), { ok: true, state: "revoked" });
  assert.equal((await hy("/hanyu/content", invite.code, {}, cached)).status, 403, "revocation is immediate in this isolate");
  await dropInvite(invite.id);
  setContent(HANYU_SAMPLE);
});

/* -------------------------------------------------------------- hanyu audio pack */

const AUDIO_FILE = ".hanyu/audio.pack";
// Not real AAC: the Worker never looks inside the clips. Includes bytes that are not valid UTF-8.
const AUDIO_CLIPS = new Map([
  ["你好", Buffer.from([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0xff, 0xfe, 0x80])],
  ["谢谢！", Buffer.from([0x01, 0x02, 0x03, 0xc3, 0x28])],
]);
const AUDIO_PACK = buildPack(AUDIO_CLIPS, { voice: "Tingting" });
const AUDIO_VERSION = parsePack(AUDIO_PACK).header.version;
const audio = (cred, query = "", init = {}, e = env) => hy("/hanyu/audio" + query, cred, init, e);

test("hanyu audio: pack format round trip and header check", () => {
  const again = buildPack(new Map([...AUDIO_CLIPS].reverse()), { voice: "Tingting" });
  assert.ok(again.equals(AUDIO_PACK), "deterministic: insertion order does not matter");
  const p = parsePack(AUDIO_PACK);
  assert.match(AUDIO_VERSION, /^[0-9a-f]{16}$/);
  assert.deepEqual(Object.keys(p.header.items), ["你好", "谢谢！"]);
  assert.equal(p.header.mime, "audio/mp4");
  for (const [t, bytes] of AUDIO_CLIPS) assert.ok(p.clip(t).equals(bytes), t);
  assert.equal(p.clip("nope"), null);
  assert.equal(audioPackVersion(new Uint8Array(AUDIO_PACK)), AUDIO_VERSION);
  assert.notEqual(buildPack(new Map([["你好", Buffer.from([1])]])).subarray(4).toString(), AUDIO_PACK.subarray(4).toString());
  for (const bad of [new Uint8Array(0), new Uint8Array([0, 0, 0, 9, 1]), new Uint8Array([0, 0, 0, 2, 0x7b, 0x7d]), Buffer.from([0, 0, 0, 4, 0x6e, 0x75, 0x6c, 0x6c]) /* "null" */]) {
    assert.equal(audioPackVersion(bad), null);
  }
});

test("hanyu audio: same access rules as the content", async () => {
  gh.setBinary(AUDIO_FILE, AUDIO_PACK);
  let res = await audio(null);
  assert.equal(res.status, 401);
  assertHanyuHeaders(res);
  assert.equal((await audio("not-a-credential")).status, 401);
  assert.equal((await audio(signInvite("Q".repeat(11)).slice(0, -1) + "A")).status, 401);
  const { invite } = await (await newInvite("Audio-Gast")).json();
  assert.equal((await audio(invite.code)).status, 200);
  await dropInvite(invite.id);
  res = await audio(invite.code);
  assert.equal(res.status, 403);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { error: "revoked" });
  await dropInvite(invite.id);
  assert.equal((await audio(invite.code)).status, 403, "deleted invite");
  assert.equal((await audio(token)).status, 200, "owner session");
});

test("hanyu audio: binary pack with its version; ?have= short-circuits", async () => {
  gh.setBinary(AUDIO_FILE, AUDIO_PACK);
  let res = await audio(guest.code);
  assert.equal(res.status, 200);
  assertHanyuHeaders(res);
  assert.equal(res.headers.get("Content-Type"), "application/octet-stream");
  assert.equal(res.headers.get("X-Hanyu-Audio-Version"), AUDIO_VERSION);
  assert.match(res.headers.get("Access-Control-Expose-Headers"), /X-Hanyu-Audio-Version/);
  const body = Buffer.from(await res.arrayBuffer());
  assert.ok(body.equals(AUDIO_PACK), "bytes unchanged");

  res = await audio(guest.code, "?have=" + AUDIO_VERSION);
  assert.equal(res.status, 200);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { unchanged: true, version: AUDIO_VERSION });

  res = await audio(guest.code, "?have=0123456789abcdef");
  assert.equal(res.headers.get("Content-Type"), "application/octet-stream", "other version -> full pack");
  assert.equal((await res.arrayBuffer()).byteLength, AUDIO_PACK.length);
  assert.equal((await audio(token, "", { method: "POST" })).status, 405);
});

test("hanyu audio: missing pack 404, malformed pack 503", async () => {
  gh.files.delete(AUDIO_FILE);
  let res = await audio(guest.code);
  assert.equal(res.status, 404);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { error: "audio not found" });
  gh.setBinary(AUDIO_FILE, Buffer.from("this is not a pack"));
  res = await audio(guest.code);
  assert.equal(res.status, 503);
  assertHanyuHeaders(res);
  assert.deepEqual(await res.json(), { error: "audio unavailable" });
  gh.setBinary(AUDIO_FILE, AUDIO_PACK);
});

test("hanyu audio: a foreign origin is refused before any GitHub request", async () => {
  gh.setBinary(AUDIO_FILE, AUDIO_PACK);
  const before = gh.calls.length;
  const res = await audio(guest.code, "", { headers: { Origin: "https://evil.example" } });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "origin not allowed" });
  assertHanyuHeaders(res, false);
  assert.equal(gh.calls.length, before);
});

test("hanyu audio: the pack is cached per isolate", async () => {
  const cached = { ...env, HANYU_AUDIO_CACHE_SECONDS: "600" };
  gh.setBinary(AUDIO_FILE, AUDIO_PACK);
  assert.equal((await audio(token, "", {}, cached)).headers.get("X-Hanyu-Audio-Version"), AUDIO_VERSION);
  const other = buildPack(new Map([["好", Buffer.from([7, 7])]]));
  gh.setBinary(AUDIO_FILE, other);
  assert.equal((await audio(token, "", {}, cached)).headers.get("X-Hanyu-Audio-Version"), AUDIO_VERSION, "cached");
  assert.equal((await audio(token)).headers.get("X-Hanyu-Audio-Version"), parsePack(other).header.version, "TTL 0 bypasses");
  gh.files.delete(AUDIO_FILE);
});
