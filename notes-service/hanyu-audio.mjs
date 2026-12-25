// Builds .hanyu/audio.pack: one recorded clip for every Chinese text the learning page can speak.
// Phones often stay silent with the Web Speech API (iOS ring/silent switch, Android without a
// Chinese voice, in-app browsers without speech synthesis); an <audio> element plays these clips
// on the media channel instead. The Worker serves the pack to the same viewers as the content.
//
//   node hanyu-audio.mjs [--voice Tingting] [srcDir] [outFile]
//
// Defaults: ~/Documents/notes/.hanyu/src and ~/Documents/notes/.hanyu/audio.pack.
// macOS only: clips are spoken with `say` and encoded with `afconvert` (AAC in an .m4a container,
// mono, 22.05 kHz, 32 kbit/s). Clips are cached per voice + text in ~/Library/Caches/hanyu-audio/,
// so a rerun only records new texts. Afterwards commit and push the notes repo.
//
// Tone demonstrations (app.js toneTexts: tone cards, tone pairs, tone exercise) get a second,
// "careful" clip stored under the key "tone:<text>" (app.js clipKey). It is spoken at the lowest
// `say` rate and then lengthened without changing the pitch (WSOLA time stretch, so the tones stay
// intact) to about CAREFUL_SECONDS_PER_SYLLABLE of speech per syllable.
//
// Pack format (big-endian): [u32 header length][UTF-8 JSON header][clip bytes …]
//   header = { format: 1, version, mime: "audio/mp4", voice, careful: { prefix: "tone:", … },
//              items: { "<text>": [offset, length], "tone:<text>": [offset, length] } }
//   offsets count from the first byte after the header. Texts are sorted, so an unchanged build
//   is byte-identical; version = first 16 hex chars of sha256(items JSON + clip bytes).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildContent, DEFAULT_SRC } from "./hanyu-content.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const APP_JS = path.resolve(here, "../assets/js/hanyu/app.js");
export const DEFAULT_OUT = path.join(os.homedir(), "Documents", "notes", ".hanyu", "audio.pack");
export const DEFAULT_VOICE = "Tingting";
export const CACHE_DIR = path.join(os.homedir(), "Library", "Caches", "hanyu-audio");
export const MIME = "audio/mp4";
const SAY = "/usr/bin/say";
const AFCONVERT = "/usr/bin/afconvert";
// Part of the cache key: changing the encoder settings re-records everything.
const ENCODE_ARGS = ["-f", "m4af", "-d", "aac@22050", "-c", "1", "-b", "32000"];
const ENCODER_ID = "m4af-aac22050-mono-32k-nofree-1";
export const CAREFUL_SAY_RATE = 30; // words per minute; Tingting does not get slower below ~30
export const CAREFUL_SECONDS_PER_SYLLABLE = 1.0;
export const CAREFUL_MAX_STRETCH = 3;
const CAREFUL_ID = `careful-r${CAREFUL_SAY_RATE}-s${CAREFUL_SECONDS_PER_SYLLABLE}-m${CAREFUL_MAX_STRETCH}-wsola1`;
const SAMPLE_RATE = 22050;

/* The page's own list of speakable texts (app.js exports speechTexts for exactly this). */
export function loadSpeechTexts(appJs = APP_JS) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(appJs, "utf8"), { module }, { filename: appJs, timeout: 5000 });
  if (typeof module.exports.speechTexts !== "function") throw new Error(`${appJs} does not export speechTexts`);
  return module.exports;
}

/* ---------- pack format ---------- */

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/* clips: Map or object text -> Buffer. Returns the pack as a Buffer. */
export function buildPack(clips, { voice = DEFAULT_VOICE, mime = MIME, careful = null } = {}) {
  const entries = (clips instanceof Map ? [...clips] : Object.entries(clips)).sort((a, b) => byCodeUnit(a[0], b[0]));
  const items = {};
  const parts = [];
  let offset = 0;
  for (const [text, bytes] of entries) {
    if (typeof text !== "string" || !text) throw new Error("clip text must be a non-empty string");
    const buf = Buffer.from(bytes);
    if (!buf.length) throw new Error(`empty clip for ${JSON.stringify(text)}`);
    items[text] = [offset, buf.length];
    parts.push(buf);
    offset += buf.length;
  }
  const data = Buffer.concat(parts);
  const version = crypto.createHash("sha256").update(JSON.stringify(items)).update(data).digest("hex").slice(0, 16);
  const head = { format: 1, version, mime, voice };
  if (careful) head.careful = careful;
  head.items = items;
  const header = Buffer.from(JSON.stringify(head), "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.length, 0);
  return Buffer.concat([len, header, data]);
}

/* Buffer -> { header, dataStart, clip(text) }; throws on anything malformed. */
export function parsePack(buf) {
  buf = Buffer.from(buf.buffer ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : buf);
  if (buf.length < 4) throw new Error("pack too short");
  const hlen = buf.readUInt32BE(0);
  if (hlen < 2 || 4 + hlen > buf.length) throw new Error("bad header length");
  const header = JSON.parse(buf.subarray(4, 4 + hlen).toString("utf8"));
  if (!header || header.format !== 1 || typeof header.version !== "string" || !header.items || typeof header.items !== "object") {
    throw new Error("not a format-1 pack");
  }
  const dataStart = 4 + hlen;
  const dataLen = buf.length - dataStart;
  for (const [text, r] of Object.entries(header.items)) {
    if (!Array.isArray(r) || r.length !== 2 || !(r[0] >= 0) || !(r[1] > 0) || r[0] + r[1] > dataLen) throw new Error(`bad range for ${text}`);
  }
  return {
    header,
    dataStart,
    clip: (text) => {
      const r = Object.hasOwn(header.items, text) ? header.items[text] : null;
      return r ? buf.subarray(dataStart + r[0], dataStart + r[0] + r[1]) : null;
    },
  };
}

/* afconvert pads the space between the moov and mdat boxes with a ~3 KB "free" box (page alignment).
   Remove it and shift the chunk offsets (stco) accordingly; anything unexpected is left untouched. */
export function stripMp4Free(buf) {
  const boxes = [];
  for (let o = 0; o + 8 <= buf.length; ) {
    const size = buf.readUInt32BE(o);
    if (size < 8 || o + size > buf.length) return buf;
    boxes.push({ type: buf.toString("latin1", o + 4, o + 8), start: o, size });
    o += size;
  }
  const types = boxes.map((b) => b.type).join(",");
  if (types !== "ftyp,moov,free,mdat") return buf;
  const [, moov, free] = boxes;
  const m = buf.subarray(moov.start, moov.start + moov.size);
  if (m.indexOf("co64") >= 0) return buf;
  const at = m.indexOf("stco");
  if (at < 4 || m.indexOf("stco", at + 4) >= 0) return buf; // exactly one track / one chunk table
  const out = Buffer.concat([buf.subarray(0, free.start), buf.subarray(free.start + free.size)]);
  const tbl = moov.start + at + 4 + 4; // after type + version/flags
  const n = out.readUInt32BE(tbl);
  for (let i = 0; i < n; i++) {
    const p = tbl + 4 + i * 4;
    const v = out.readUInt32BE(p);
    if (v < free.start + free.size) return buf;
    out.writeUInt32BE(v - free.size, p);
  }
  return out;
}

/* ---------- careful variant: PCM helpers + WSOLA time stretch ---------- */

/* 16-bit PCM WAV -> { rate, samples: Int16Array } (mono). */
export function readWav(buf) {
  if (buf.toString("latin1", 0, 4) !== "RIFF" || buf.toString("latin1", 8, 12) !== "WAVE") throw new Error("not a WAV file");
  let fmt = null;
  for (let o = 12; o + 8 <= buf.length; ) {
    const id = buf.toString("latin1", o, o + 4), size = buf.readUInt32LE(o + 4), body = o + 8;
    if (id === "fmt ") fmt = { channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    if (id === "data") {
      if (!fmt || fmt.channels !== 1 || fmt.bits !== 16) throw new Error("expected 16-bit mono PCM");
      const n = Math.floor(Math.min(size, buf.length - body) / 2);
      const samples = new Int16Array(n);
      for (let i = 0; i < n; i++) samples[i] = buf.readInt16LE(body + 2 * i);
      return { rate: fmt.rate, samples };
    }
    o = body + size + (size & 1);
  }
  throw new Error("WAV without data chunk");
}

export function writeWav(samples, rate) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write("RIFF", 0, "latin1"); b.writeUInt32LE(36 + samples.length * 2, 4); b.write("WAVEfmt ", 8, "latin1");
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36, "latin1"); b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(samples[i], 44 + 2 * i);
  return b;
}

/* Seconds from the first to the last sample louder than the threshold (the spoken part). */
export function speechSeconds(samples, rate, threshold = 500) {
  let a = 0, z = samples.length - 1;
  while (a < samples.length && Math.abs(samples[a]) <= threshold) a++;
  while (z > a && Math.abs(samples[z]) <= threshold) z--;
  return a >= samples.length ? 0 : (z - a) / rate;
}

/* WSOLA: make the signal `factor` times longer without changing its pitch. 40 ms Hann frames,
   50 % overlap, each next frame taken where it best continues the previous one (±10 ms). */
export function wsola(x, factor, rate = SAMPLE_RATE) {
  if (!(factor > 1)) return Int16Array.from(x);
  const N = Math.round(rate * 0.04) & ~1, Hs = N / 2, tol = Math.round(rate * 0.01);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const outLen = Math.ceil(x.length * factor) + N;
  const out = new Float64Array(outLen), norm = new Float64Array(outLen);
  const at = (i) => (i >= 0 && i < x.length ? x[i] : 0);
  let prev = 0;
  for (let k = 0; k * Hs < outLen - N; k++) {
    const nominal = Math.round((k * Hs) / factor);
    if (nominal >= x.length) break;
    let start = nominal;
    if (k > 0) {
      const nat = prev + Hs; // the samples that would naturally follow the previous frame
      let best = -Infinity;
      for (let d = -tol; d <= tol; d++) {
        const c = nominal + d;
        if (c < 0) continue;
        let sum = 0;
        for (let i = 0; i < N; i += 2) sum += at(c + i) * at(nat + i);
        if (sum > best) { best = sum; start = c; }
      }
    }
    const o = k * Hs;
    for (let i = 0; i < N; i++) { out[o + i] += win[i] * at(start + i); norm[o + i] += win[i]; }
    prev = start;
  }
  let end = outLen;
  while (end > 0 && norm[end - 1] === 0) end--;
  const y = new Int16Array(end);
  for (let i = 0; i < end; i++) y[i] = Math.max(-32768, Math.min(32767, Math.round(norm[i] > 1e-3 ? out[i] / norm[i] : 0)));
  return y;
}

export function syllables(text) {
  return Math.max(1, (String(text).match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length);
}

/* Stretch factor for a careful clip: about CAREFUL_SECONDS_PER_SYLLABLE of speech per syllable. */
export function carefulFactor(speech, text) {
  if (!(speech > 0)) return 1;
  return Math.max(1, Math.min(CAREFUL_MAX_STRETCH, (CAREFUL_SECONDS_PER_SYLLABLE * syllables(text)) / speech));
}

/* ---------- recording ---------- */

export function cacheKey(voice, text, careful = false) {
  return crypto.createHash("sha256").update(careful ? `${ENCODER_ID}\0${CAREFUL_ID}\0${voice}\0${text}` : `${ENCODER_ID}\0${voice}\0${text}`).digest("hex");
}

function checkTools(voice) {
  for (const tool of [SAY, AFCONVERT]) {
    if (!fs.existsSync(tool)) throw new Error(`${tool} not found (this script needs macOS)`);
  }
  const list = spawnSync(SAY, ["-v", "?"], { encoding: "utf8" });
  if (list.status !== 0) throw new Error(`could not list the voices of ${SAY}`);
  // "Tingting            zh_CN    # …", "Eddy (Chinese (China mainland)) zh_CN    # …"
  const names = list.stdout.split("\n").map((l) => (l.match(/^(.*?)\s+[a-z]{2,3}_[A-Za-z0-9]{2,4}\s+#/) || [])[1]).filter(Boolean);
  if (!names.includes(voice)) {
    throw new Error(`voice "${voice}" is not installed (System Settings → Accessibility → Spoken Content → System Voice → Manage Voices)`);
  }
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} exited with ${code}: ${err.trim()}`))));
  });
}

async function record(voice, text, tmpDir, n, careful) {
  const src = path.join(tmpDir, `${n}.${careful ? "wav" : "aiff"}`);
  const m4a = path.join(tmpDir, `${n}.m4a`);
  // Arguments, no shell. A leading "-" would be read as an option by say.
  const said = /^-/.test(text) ? ` ${text}` : text;
  let info = null;
  if (careful) {
    await run(SAY, ["-v", voice, "-r", String(CAREFUL_SAY_RATE), "--file-format=WAVE", `--data-format=LEI16@${SAMPLE_RATE}`, "-o", src, said]);
    const { rate, samples } = readWav(fs.readFileSync(src));
    const before = speechSeconds(samples, rate);
    const factor = carefulFactor(before, text);
    const out = wsola(samples, factor, rate);
    fs.writeFileSync(src, writeWav(out, rate));
    info = { before, after: speechSeconds(out, rate), factor };
  } else {
    await run(SAY, ["-v", voice, "-o", src, said]);
  }
  await run(AFCONVERT, [...ENCODE_ARGS, src, m4a]);
  const bytes = stripMp4Free(fs.readFileSync(m4a));
  fs.rmSync(src, { force: true });
  fs.rmSync(m4a, { force: true });
  if (!bytes.length) throw new Error(`empty clip for ${JSON.stringify(text)}`);
  return { bytes, info };
}

/* jobs: [{ key, text, careful }] -> Map key -> Buffer; stats in the result. */
export async function recordAll(list, { voice = DEFAULT_VOICE, cacheDir = CACHE_DIR, jobs = 6, log = () => {} } = {}) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const clips = new Map();
  const todo = [];
  const careful = {};
  for (const j of list) {
    const file = path.join(cacheDir, cacheKey(voice, j.text, j.careful) + ".m4a");
    if (fs.existsSync(file) && fs.statSync(file).size > 0) clips.set(j.key, fs.readFileSync(file));
    else todo.push([j, file]);
  }
  const cached = clips.size;
  if (todo.length) checkTools(voice);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanyu-audio-"));
  const t0 = Date.now();
  let next = 0, done = 0;
  try {
    await Promise.all(
      Array.from({ length: Math.min(jobs, todo.length) }, async () => {
        while (next < todo.length) {
          const i = next++;
          const [j, file] = todo[i];
          const { bytes, info } = await record(voice, j.text, tmpDir, i, j.careful);
          fs.writeFileSync(file + ".tmp", bytes);
          fs.renameSync(file + ".tmp", file);
          clips.set(j.key, bytes);
          if (info) careful[j.text] = info;
          done++;
          if (done % 50 === 0) log(`  recorded ${done}/${todo.length}`);
        }
      }),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return { clips, cached, generated: todo.length, seconds: (Date.now() - t0) / 1000, careful };
}

/* ---------- CLI ---------- */

function parseArgs(argv) {
  const out = { voice: DEFAULT_VOICE, pos: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--voice") out.voice = argv[++i];
    else if (argv[i].startsWith("--voice=")) out.voice = argv[i].slice(8);
    else out.pos.push(argv[i]);
  }
  if (!out.voice) throw new Error("--voice needs a name");
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const srcDir = path.resolve(args.pos[0] || DEFAULT_SRC);
    const outFile = path.resolve(args.pos[1] || DEFAULT_OUT);
    const app = loadSpeechTexts();
    const content = buildContent(srcDir);
    const texts = app.speechTexts(content);
    const tones = app.toneTexts(content);
    if (!texts.length) throw new Error("no texts to record");
    console.log(`${texts.length} texts + ${tones.length} careful tone clips, voice ${args.voice}`);
    const list = texts.map((text) => ({ key: app.clipKey(text, false), text, careful: false }))
      .concat(tones.map((text) => ({ key: app.clipKey(text, true), text, careful: true })));
    const r = await recordAll(list, { voice: args.voice, log: console.log });
    for (const [t, i] of Object.entries(r.careful)) {
      console.log(`  careful ${t}: speech ${i.before.toFixed(2)} s at -r ${CAREFUL_SAY_RATE} -> ${i.after.toFixed(2)} s (x${i.factor.toFixed(2)})`);
    }
    const pack = buildPack(r.clips, {
      voice: args.voice,
      careful: { prefix: app.CAREFUL_PREFIX, sayRate: CAREFUL_SAY_RATE, secondsPerSyllable: CAREFUL_SECONDS_PER_SYLLABLE, stretch: "wsola" },
    });
    const { header } = parsePack(pack);
    const before = fs.existsSync(outFile) ? fs.readFileSync(outFile) : null;
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    if (!before || !before.equals(pack)) fs.writeFileSync(outFile, pack);
    console.log(
      `${before && before.equals(pack) ? "Unchanged" : "Wrote"} ${outFile}\n` +
        `  ${Object.keys(header.items).length} clips, ${pack.length} bytes (${(pack.length / 1048576).toFixed(2)} MiB), version ${header.version}\n` +
        `  ${r.generated} recorded in ${r.seconds.toFixed(1)} s, ${r.cached} from cache (${CACHE_DIR})`,
    );
  } catch (err) {
    console.error(`hanyu-audio: ${err.message}`);
    process.exit(1);
  }
}
