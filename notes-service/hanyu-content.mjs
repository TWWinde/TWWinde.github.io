// Builds .hanyu/content.json (the Chinese-learning page content) from the three browser
// data scripts kept in the private notes repo. The Worker serves that file to invited
// guests; the public site no longer contains the content.
//
//   node hanyu-content.mjs [srcDir] [outFile]
//
// Defaults: ~/Documents/notes/.hanyu/src and ~/Documents/notes/.hanyu/content.json.
// Afterwards commit and push the notes repo so the Worker sees the new version.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

// Same order as the page used to load them: later files add to what earlier ones created.
export const SOURCE_FILES = ["data-alltag.js", "data-unterwegs.js", "data-extras.js"];
export const DEFAULT_SRC = path.join(os.homedir(), "Documents", "notes", ".hanyu", "src");
export const DEFAULT_OUT = path.join(os.homedir(), "Documents", "notes", ".hanyu", "content.json");

/* Runs the data scripts in an isolated context that only has a `window` object and
   returns window.HANYU_DATA as a plain JSON object. */
export function buildContent(srcDir = DEFAULT_SRC) {
  const sandbox = {};
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  for (const name of SOURCE_FILES) {
    const file = path.join(srcDir, name);
    const code = fs.readFileSync(file, "utf8");
    vm.runInContext(code, context, { filename: file, timeout: 5000 });
  }
  const data = sandbox.HANYU_DATA;
  if (!data || typeof data !== "object") throw new Error("the data scripts did not set window.HANYU_DATA");
  // JSON round trip: plain objects of this realm, and proof that the result is serialisable.
  const content = JSON.parse(JSON.stringify({
    scenarios: data.scenarios,
    patterns: data.patterns,
    pronunciation: data.pronunciation ?? null,
  }));
  if (!Array.isArray(content.scenarios) || !content.scenarios.length) throw new Error("no scenarios found");
  if (!Array.isArray(content.patterns)) content.patterns = [];
  return content;
}

export function contentStats(content) {
  return {
    scenarios: content.scenarios.length,
    phrases: content.scenarios.reduce((n, s) => n + (Array.isArray(s && s.phrases) ? s.phrases.length : 0), 0),
    patterns: content.patterns.length,
    pronunciation: Boolean(content.pronunciation),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const srcDir = path.resolve(process.argv[2] || DEFAULT_SRC);
  const outFile = path.resolve(process.argv[3] || DEFAULT_OUT);
  try {
    const content = buildContent(srcDir);
    const body = JSON.stringify(content) + "\n";
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, body);
    const s = contentStats(content);
    console.log(
      `Wrote ${outFile}\n  ${s.scenarios} scenarios, ${s.phrases} phrases, ${s.patterns} patterns, ` +
        `pronunciation: ${s.pronunciation ? "yes" : "no"}, ${Buffer.byteLength(body)} bytes`,
    );
  } catch (err) {
    console.error(`hanyu-content: ${err.message}`);
    process.exit(1);
  }
}
