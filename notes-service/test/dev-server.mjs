// Local preview without Jekyll or Cloudflare:
//   - Worker on http://localhost:8787 backed by an in-memory fake GitHub
//   - notes page on http://localhost:4000/notes/ (uses the live site CSS for the theme)
//   - Chinese-learning page on http://localhost:4000/chinesisch/
//   - AI help answered by an in-process fake DeepSeek (canned answers; no key, no network)
// Prints ready-to-open URLs that already carry a session token or an invite code.
// Does not depend on the working directory: every path is resolved from this file.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installFakeGitHub, testEnv } from "./fake-github.mjs";
import { FAKE_DEEPSEEK_URL, cannedReply, installFakeDeepSeek } from "./fake-deepseek.mjs";
import worker, { utf8ToB64 } from "../worker.js";
import { buildContent, contentStats, DEFAULT_SRC } from "../hanyu-content.mjs";
import { DEFAULT_OUT as AUDIO_PACK, parsePack } from "../hanyu-audio.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, "../..");
const gh = installFakeGitHub();
// Answers like a slow-ish model would, so the page's waiting states are visible.
installFakeDeepSeek(async (body) => {
  await new Promise((r) => setTimeout(r, 900));
  return cannedReply(body);
});
gh.files.set("README.md", { content: utf8ToB64("# Notes\n\nPrivate notebook."), sha: "a".repeat(40) });
gh.files.set("research/structured-pruning.md", {
  content: utf8ToB64("# Structured pruning\n\n- remove whole heads\n- **physically** shrink tensors\n\n```python\nprint('hi')\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"),
  sha: "b".repeat(40),
});
gh.files.set("research/pruning/heads/attention-heads.md", { content: utf8ToB64("# Heads\n"), sha: "d".repeat(40) });
gh.files.set("research/pruning/channels.md", { content: utf8ToB64("# Channels\n"), sha: "e".repeat(40) });
// Images are stored base64-encoded, like GitHub's contents API.
const DIAGRAM_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="90" viewBox="0 0 240 90">' +
  '<rect width="240" height="90" rx="10" fill="#0f766e"/>' +
  '<text x="120" y="54" font-family="sans-serif" font-size="20" fill="#fff" text-anchor="middle">diagram.svg</text></svg>';
gh.files.set("research/images/diagram.svg", { content: Buffer.from(DIAGRAM_SVG).toString("base64"), sha: "f".repeat(40) });
// 1x1 PNG.
gh.files.set("research/images/pixel.png", {
  content: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  sha: "1".repeat(40),
});
gh.files.set("research/images-demo.md", {
  content: utf8ToB64(
    "# Images\n\nRelative to this note:\n\n![diagram](images/diagram.svg)\n\nSame image via ./ and from the repo root:\n\n" +
      "![dot](./images/pixel.png) ![root](/research/images/diagram.svg)\n\nMissing: ![gone](images/missing.png)\n\nOutside the repo: ![escape](../../x.png)\n",
  ),
  sha: "2".repeat(40),
});
gh.files.set("daily/2026-11-10 周一.md", { content: utf8ToB64("# 2026-11-10\n\n今天的笔记。"), sha: "c".repeat(40) });
gh.files.set("research/math-demo.md", {
  content: utf8ToB64(
    String.raw`# Math

Inline $o_i=\sum_j a_{ij}\,v_j$ and $A\in\mathbb R^{N\times N}$, with *emphasis* after.

$$
O=\underbrace{\mathrm{softmax}\!\left(\frac{QK^\top}{\sqrt d}\right)}_{A}V
$$

Not math: costs $5 and $10. Code stays code: ` + "`$x_i$`" + String.raw`

| 结构 | 公式 |
| --- | --- |
| 低秩 | $A\approx \Phi_Q\Phi_K^\top$ |

Bad TeX: $\frac{1}{$
`,
  ),
  sha: "3".repeat(40),
});

// Chinese-learning content: built from the private sources when they are on this machine.
const HANYU_FALLBACK = {
  scenarios: [
    {
      id: "begruessung",
      icon: "👋",
      title: "Begrüßen (Beispiel)",
      zh: "打招呼",
      py: "dǎ zhāohu",
      intro: "Kleiner eingebauter Beispielinhalt: die echten Daten liegen nicht auf diesem Rechner.",
      phrases: [
        { id: "begruessung-01", zh: "你好！", py: "Nǐ hǎo!", de: "Hallo! / Guten Tag!", words: [{ zh: "你", py: "nǐ", de: "du" }, { zh: "好", py: "hǎo", de: "gut" }] },
        { id: "begruessung-02", zh: "谢谢！", py: "Xièxie!", de: "Danke!" },
      ],
    },
  ],
  patterns: [],
  pronunciation: null,
};
let hanyuContent = HANYU_FALLBACK;
let hanyuSource = "built-in sample";
if (fs.existsSync(DEFAULT_SRC)) {
  try {
    hanyuContent = buildContent(DEFAULT_SRC);
    hanyuSource = DEFAULT_SRC;
  } catch (err) {
    console.warn(`Could not build the hanyu content from ${DEFAULT_SRC} (${err.message}); using the built-in sample.`);
  }
}
gh.files.set(".hanyu/content.json", { content: utf8ToB64(JSON.stringify(hanyuContent)), sha: "4".repeat(40) });

// Recorded pronunciation: the pack from the notes clone (npm run hanyu-audio), if it was built.
let hanyuAudio = `none (${AUDIO_PACK} not found: the page falls back to speech synthesis)`;
if (fs.existsSync(AUDIO_PACK)) {
  try {
    const bytes = fs.readFileSync(AUDIO_PACK);
    const { header } = parsePack(bytes);
    gh.setBinary(".hanyu/audio.pack", bytes, "5".repeat(40));
    hanyuAudio = `${AUDIO_PACK} (${Object.keys(header.items).length} clips, ${bytes.length} bytes, version ${header.version})`;
  } catch (err) {
    hanyuAudio = `none (${AUDIO_PACK} is unreadable: ${err.message})`;
  }
}

const env = {
  ...testEnv,
  ALLOWED_ORIGINS: "http://localhost:4000,http://127.0.0.1:4000",
  DEEPSEEK_API_KEY: "dev-dummy-key",
  DEEPSEEK_BASE_URL: FAKE_DEEPSEEK_URL,
};

function exitOnListenError(port) {
  return (err) => {
    console.error(err.code === "EADDRINUSE" ? `Port ${port} is already in use.` : String(err));
    process.exit(1);
  };
}

http
  .createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request("http://localhost:8787" + req.url, {
      method: req.method,
      headers: req.headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
    });
    const r = await worker.fetch(request, env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  })
  .on("error", exitOnListenError(8787))
  .listen(8787);

// Read at request time, so pages edited (or created) while the server runs are picked up.
// null when the page does not exist.
function renderPage(file, title) {
  const full = path.join(site, "_pages", file);
  if (!fs.existsSync(full)) return null;
  const src = fs.readFileSync(full, "utf8").replace(/^---[\s\S]*?---\r?\n/, "");
  const content = src
    .replace(/\{%-?\s*include base_path\s*-?%\}/g, "")
    .replace(/\{\{\s*base_path\s*\}\}/g, "")
    .replace(/\{\{\s*site\.time[^}]*\}\}/g, String(Date.now()))
    .replace(/\{\{\s*site\.notes_api\s*\}\}/g, "http://localhost:8787");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} (dev)</title>
<link rel="stylesheet" href="https://twwinde.github.io/assets/css/main.css">
<script>try{if(localStorage.getItem("theme")==="dark")document.documentElement.setAttribute("data-theme","dark")}catch(e){}</script>
</head><body><div class="masthead"><div style="padding:22px 1.25rem;font-weight:700">Wenwu Tang（唐文武） — dev preview</div></div>
${content}</body></html>`;
}

const types = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const pages = {
  "/notes/": ["notes.html", "Notebook"],
  "/notes": ["notes.html", "Notebook"],
  "/notes/share/": ["notes-share.html", "Shared note"],
  "/chinesisch/": ["chinesisch.html", "Chinesisch lernen"],
  "/chinesisch": ["chinesisch.html", "Chinesisch lernen"],
};
const assetRes = [/^\/assets\/(js|css)\/notes[\w-]*\.(js|css)$/, /^\/assets\/js\/hanyu\/[\w-]+\.js$/, /^\/assets\/css\/hanyu\.css$/];
http
  .createServer((req, res) => {
    try {
      const url = new URL(req.url, "http://localhost:4000");
      if (Object.hasOwn(pages, url.pathname)) {
        const html = renderPage(...pages[url.pathname]);
        if (html === null) return res.writeHead(404).end("page not found");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(html);
      }
      if (assetRes.some((re) => re.test(url.pathname))) {
        const file = path.join(site, url.pathname);
        if (!fs.existsSync(file)) return res.writeHead(404).end("not found");
        res.writeHead(200, { "Content-Type": types[path.extname(url.pathname)], "Cache-Control": "no-store" });
        return res.end(fs.readFileSync(file));
      }
      res.writeHead(404).end("not found");
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end("dev server error");
    }
  })
  .on("error", exitOnListenError(4000))
  .listen(4000);

// Mint a session the same way the OAuth callback would.
const start = await worker.fetch(new Request("http://localhost:8787/auth/login?return=http://localhost:4000/notes/"), env);
const state = new URL(start.headers.get("Location")).searchParams.get("state");
const cb = await worker.fetch(new Request(`http://localhost:8787/auth/callback?code=good&state=${state}`), env);
const notesUrl = cb.headers.get("Location");
const ownerToken = notesUrl.split("#nb_token=")[1];

// Two invites through the real API: one active, one revoked.
const owner = (p, init = {}) =>
  worker.fetch(new Request("http://localhost:8787" + p, { ...init, headers: { Authorization: "Bearer " + ownerToken, "Content-Type": "application/json" } }), env);
async function makeInvite(name) {
  const res = await owner("/hanyu/invites", { method: "POST", body: JSON.stringify({ name }) });
  if (res.status !== 201) throw new Error(`creating the dev invite failed: ${res.status} ${await res.text()}`);
  return (await res.json()).invite;
}
const guest = await makeInvite("Testgast");
const revoked = await makeInvite("Widerrufener Gast");
await owner("/hanyu/invites/" + revoked.id, { method: "DELETE" });

const s = contentStats(hanyuContent);
const page = "http://localhost:4000/chinesisch/";
console.log("Open:", notesUrl);
console.log(`Hanyu content: ${hanyuSource} (${s.scenarios} scenarios, ${s.phrases} phrases, ${s.patterns} patterns)`);
console.log(`Hanyu audio:   ${hanyuAudio}`);
console.log("Hanyu AI help: FAKED – canned answers from test/fake-deepseek.mjs (an answer with 哪里 is \"acceptable\", everything else \"wrong\"); DeepSeek is never called.");
console.log("Hanyu AI chat: FAKED – scripted conversation (German -> \"answer in Chinese\", 是很/是好 -> correction, 谢谢 or the 3rd message -> done).");
console.log("Guest link:  ", `${page}?invite=${guest.code}`);
console.log("Revoked link:", `${page}?invite=${revoked.code}`);
console.log("Owner link:  ", `${page}#nb_token=${ownerToken}`);
console.log("Guest code:  ", guest.code);
console.log("Revoked code:", revoked.code);
