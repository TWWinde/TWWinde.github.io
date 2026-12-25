// Helpers for tests that drive headless Chrome with a throw-away profile.
import { createServer } from "node:http";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";

export const CHROME = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const haveChrome = existsSync(CHROME);

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json" };

// Static server for a directory on 127.0.0.1 with an OS-assigned port.
// `routes` maps a path to an async function returning [contentType, body] for generated pages.
export async function serve(root, routes = {}) {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
    try {
      if (routes[path]) {
        const [type, body] = await routes[path]();
        res.writeHead(200, { "Content-Type": type });
        res.end(body);
        return;
      }
      const body = await readFile(join(root, path));
      res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404); res.end();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

function run(args) {
  return new Promise((resolve, reject) => {
    execFile(CHROME, args, { maxBuffer: 32 << 20, timeout: 60000 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

export async function withProfile(fn) {
  const dir = await mkdtemp(join(tmpdir(), "paper-clipper-chrome-"));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

const BASE = ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-gpu", "--hide-scrollbars"];

export function dumpDom(url, profile, budgetMs = 5000) {
  return run([...BASE, `--user-data-dir=${profile}`, `--virtual-time-budget=${budgetMs}`, "--dump-dom", url]);
}

export function screenshot(url, file, profile, size = "380,640", budgetMs = 3000) {
  return run([...BASE, `--user-data-dir=${profile}`, `--virtual-time-budget=${budgetMs}`, `--window-size=${size}`, `--screenshot=${file}`, url]);
}
