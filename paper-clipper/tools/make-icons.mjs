// Writes icons/icon{16,32,48,128}.png: a white bookmark glyph on a rounded blue square.
// Dependency-free: rasterises with 4x4 supersampling and encodes PNG with node:zlib.
// Usage: node tools/make-icons.mjs
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "icons");
const BG = [0x24, 0x52, 0x7a];
const FG = [0xff, 0xff, 0xff];

// Shapes in a unit square [0,1]^2.
function inRoundedSquare(x, y, r) {
  const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inBookmark(x, y) {
  // Rectangle 0.30..0.70 x 0.20..0.82 with a V notch cut from the bottom edge up to y = 0.64.
  if (x < 0.30 || x > 0.70 || y < 0.20 || y > 0.82) return false;
  const notchTop = 0.64, half = 0.20;
  const dx = Math.abs(x - 0.5);
  const cut = notchTop + (0.82 - notchTop) * (dx / half); // notch boundary
  return y <= cut;
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size) {
  const S = 4, raw = Buffer.alloc(size * (size * 4 + 1));
  const radius = size <= 16 ? 0.18 : 0.22;
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let bg = 0, fg = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const x = (px + (sx + 0.5) / S) / size, y = (py + (sy + 0.5) / S) / size;
        if (!inRoundedSquare(x, y, radius)) continue;
        if (inBookmark(x, y)) fg++; else bg++;
      }
      const n = S * S, a = (bg + fg) / n;
      const o = py * (size * 4 + 1) + 1 + px * 4;
      for (let i = 0; i < 3; i++) raw[o + i] = a ? Math.round((BG[i] * bg + FG[i] * fg) / (bg + fg)) : 0;
      raw[o + 3] = Math.round(a * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

mkdirSync(OUT, { recursive: true });
for (const s of [16, 32, 48, 128]) {
  writeFileSync(join(OUT, `icon${s}.png`), png(s));
  console.log(`icons/icon${s}.png`);
}
