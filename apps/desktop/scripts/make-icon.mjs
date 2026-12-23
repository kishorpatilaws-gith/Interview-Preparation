// Draws the app icon (the tray's blue ring and dot, on a dark rounded tile) and writes build/icon.ico for the
// installer and the .exe. Run it again after changing the drawing: node scripts/make-icon.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const TILE = [0x16, 0x20, 0x2c];
const BLUE = [0x5a, 0xa9, 0xff];

/** RGBA pixels, 4×4 supersampled so the edges are smooth. */
function draw(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const c = size / 2;
  const corner = size * 0.22;
  const inTile = (x, y) => {
    const dx = Math.max(Math.abs(x - c) - (c - corner), 0);
    const dy = Math.max(Math.abs(y - c) - (c - corner), 0);
    return Math.hypot(dx, dy) <= corner;
  };
  const inMark = (x, y) => {
    const d = Math.hypot(x - c, y - c) / size;
    return (d <= 0.36 && d >= 0.265) || d <= 0.14;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let tile = 0;
      let mark = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4;
          const py = y + (sy + 0.5) / 4;
          if (!inTile(px, py)) continue;
          tile++;
          if (inMark(px, py)) mark++;
        }
      }
      if (!tile) continue;
      const o = (y * size + x) * 4;
      const t = mark / tile;
      for (let i = 0; i < 3; i++) pixels[o + i] = Math.round(TILE[i] + (BLUE[i] - TILE[i]) * t);
      pixels[o + 3] = Math.round((tile / 16) * 255);
    }
  }
  return pixels;
}

function png(size, rgba) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** An .ico holding one PNG per size. */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size % 256, 0); // 0 means 256
    entry.writeUInt8(size % 256, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

const out = path.join(import.meta.dirname, "..", "build", "icon.ico");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, ico(SIZES.map((size) => ({ size, data: png(size, draw(size)) }))));
console.log(`Wrote ${path.relative(process.cwd(), out)}`);
