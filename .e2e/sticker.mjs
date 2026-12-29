/* One sticker, as a file — so the smoke can prove the photo path and not only the typed one.
 *
 * The typed field exercises the ledger; a photograph exercises everything between the lens and the ledger:
 * the `<img>` decode, the canvas downscale to 1100 px, the binarisation and the corner search. That chain is
 * where an atelier failure actually lives, and it is the reason this app does not need a camera attached to
 * the test machine: the bytes are the same ones a phone produces.
 *
 * A rotation is applied on purpose. A sticker photographed on a bench is never square to the sensor, and a
 * reader that only passes on a perfectly axis-aligned symbol passes in a test suite and fails in a workshop.
 */
import { writeFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { qrMatrix } from '../src/core/qr.js';
import { pixelsFromMatrix } from '../src/core/qrread.js';

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
const crc32 = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
};

export function writePng(file, w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  }
  writeFileSync(file, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}

/* A sample board photographed on the bench: vertical veins, uneven light across the panel (a lamp is never
 * centred), and sensor noise. Deterministic, because a smoke run that depends on a random grain is a smoke
 * run that fails on a Tuesday. */
export function sampleBoardPng(file, w = 420, h = 300) {
  const base = [217, 180, 131];
  const vein = [141, 98, 54];
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const band = x % 16 < 3 || (x % 64) % 32 < 1;
      const light = 0.86 + 0.28 * (1 - x / w) - 0.1 * (y / h);
      const n = ((x * 7349 + y * 911) % 13) - 6;
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = (band ? vein[c] : base[c]) * light + n;
        rgba[o + c] = Math.max(0, Math.min(255, Math.round(v)));
      }
      rgba[o + 3] = 255;
    }
  }
  writePng(file, w, h, rgba);
  return { w, h };
}

/* White bench around the label, the sticker turned a few degrees, and a little sensor noise. */
export function stickerPng(file, text, { scale = 6, border = 4, pad = 46, deg = 9, noise = 26 } = {}) {
  const qr = qrMatrix(text);
  if (!qr) throw new Error(`payload too long for the encoder: ${text}`);
  const img = pixelsFromMatrix(qr.modules, { scale, border, noise });
  const w = img.width + pad * 2;
  const h = img.height + pad * 2;
  const a = (deg * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const cx = w / 2;
  const cy = h / 2;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = Math.round(cx + dx * ca + dy * sa) - pad;
      const sy = Math.round(cy - dx * sa + dy * ca) - pad;
      const o = (y * w + x) * 4;
      const inside = sx >= 0 && sy >= 0 && sx < img.width && sy < img.height;
      const src = inside ? (sy * img.width + sx) * 4 : -1;
      rgba[o] = src < 0 ? 236 : img.data[src];
      rgba[o + 1] = src < 0 ? 232 : img.data[src + 1];
      rgba[o + 2] = src < 0 ? 226 : img.data[src + 2];
      rgba[o + 3] = 255;
    }
  }
  writePng(file, w, h, rgba);
  return { w, h, ver: qr.ver };
}
