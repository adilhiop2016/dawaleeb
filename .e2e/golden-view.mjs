/* Judge a golden DIFF at 1:1 instead of trusting the count.
 *
 *   npm run golden:view 05-print-plancha
 *
 * Writes .e2e/golden/actual/<id>-ab.png: the six windows that moved most, baseline over actual, magnified
 * 3× nearest. A heavier pen and a lifted line look identical as a percentage; they do not look identical here.
 * Decoding goes through the gate's own pngcmp, because Chrome writes filter-adaptive RGB and a decoder that
 * assumes filter 0 or an alpha byte reconstructs garbage.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { decodePng } from './pngcmp.mjs';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const GOLD = join(HERE, 'golden');
const id = process.argv[2];
if (!id) {
  console.log('usage: npm run golden:view <frame-id>[,<frame-id>...]');
  process.exit(1);
}
const CS = 110;
const Z = 3;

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
function writePng(file, w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]));
}

for (const name of id.split(',')) {
  const a = decodePng(readFileSync(join(GOLD, 'baseline', name + '.png')));
  const b = decodePng(readFileSync(join(GOLD, 'actual', name + '.png')));
  if (a.w !== b.w || a.h !== b.h) {
  console.log(`${name}: ${a.w}×${a.h} vs ${b.w}×${b.h} — the frame changed size, no crop to compare`);
  continue;
}
  const lum = (im, x, y) => {
    const o = (y * im.w + x) * 4;
    return (im.px[o] + im.px[o + 1] + im.px[o + 2]) / 3;
  };
  const ink = (im, x, y) => (lum(im, x, y) < 110 ? 1 : 0);
  const grid = [];
  let moved = 0;
  let overOne = 0;
  let maxStep = 0;
  for (let y = 0; y < a.h; y++) {
    for (let x = 0; x < a.w; x++) {
      const o = (y * a.w + x) * 4;
      let d = 0;
      for (let c = 0; c < 4; c++) {
        const e = Math.abs(a.px[o + c] - b.px[o + c]);
        if (e > d) d = e;
      }
      if (d) moved++;
      if (d > 1) overOne++;
      if (d > maxStep) maxStep = d;
    }
  }
  for (let y = 0; y + CS < a.h; y += CS) {
    for (let x = 0; x + CS < a.w; x += CS) {
      let s = 0;
      let ia = 0;
      let ib = 0;
      for (let j = 0; j < CS; j += 2) {
        for (let i = 0; i < CS; i += 2) {
          const o = ((y + j) * a.w + x + i) * 4;
          s += Math.abs(a.px[o] - b.px[o]) + Math.abs(a.px[o + 1] - b.px[o + 1]) + Math.abs(a.px[o + 2] - b.px[o + 2]);
          ia += ink(a, x + i, y + j);
          ib += ink(b, x + i, y + j);
        }
      }
      if (s > 0) grid.push({ x, y, s: s / ((CS / 2) * (CS / 2)), ia, ib });
    }
  }
  grid.sort((p, q) => q.s - p.s);
  const picks = grid.slice(0, 6);
  const W = picks.length * CS * Z;
  const H = (CS * Z + 6) * 2;
  const buf = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    buf[i * 4] = 255;
    buf[i * 4 + 1] = 255;
    buf[i * 4 + 2] = 255;
    buf[i * 4 + 3] = 255;
  }
  const put = (x, y, r, g, bl) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const o = (y * W + x) * 4;
    buf[o] = r;
    buf[o + 1] = g;
    buf[o + 2] = bl;
    buf[o + 3] = 255;
  };
  picks.forEach((p, i) => {
    [a, b].forEach((im, row) => {
      for (let y = 0; y < CS * Z; y++) {
        for (let x = 0; x < CS * Z; x++) {
          const o = ((p.y + Math.floor(y / Z)) * im.w + p.x + Math.floor(x / Z)) * 4;
          put(i * CS * Z + x, row * (CS * Z + 6) + y, im.px[o], im.px[o + 1], im.px[o + 2]);
        }
      }
      for (let x = 0; x < CS * Z; x++) put(i * CS * Z + x, CS * Z + 2, 210, 40, 40);
    });
  });
  const out = join(GOLD, 'actual', name + '-ab.png');
  writePng(out, W, H, buf);
  console.log(`${name} · ${a.w}×${a.h} · moved ${((moved / (a.w * a.h)) * 100).toFixed(3)}% (${moved} px), over one step ${overOne}, worst step ${maxStep}`);
  console.log('  windows (Δ mean, dark px baseline→actual):');
  picks.forEach((p) => console.log(`   ${String(p.x).padStart(4)},${String(p.y).padStart(4)}  Δ${p.s.toFixed(1).padStart(6)}  ${p.ia}→${p.ib}`));
  console.log('  strip: ' + out);
}
