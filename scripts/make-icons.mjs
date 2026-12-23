import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

function png(size, draw) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = draw(x / size, y / size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const RED = [208, 2, 27, 255];
const WHITE = [255, 255, 255, 255];
const CLEAR = [0, 0, 0, 0];

const inRR = (u, v, x0, y0, x1, y1, r) => {
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const cx = Math.min(Math.max(u, x0 + r), x1 - r);
  const cy = Math.min(Math.max(v, y0 + r), y1 - r);
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
};

function icon(u, v) {
  if (!inRR(u, v, 0.02, 0.02, 0.98, 0.98, 0.2)) return CLEAR;
  if (!inRR(u, v, 0.19, 0.15, 0.81, 0.86, 0.04)) return RED;
  const left = inRR(u, v, 0.245, 0.205, 0.487, 0.805, 0.02);
  const right = inRR(u, v, 0.513, 0.205, 0.755, 0.805, 0.02);
  if (left || right) {
    const nearLeft = Math.abs(u - 0.455) < 0.016 && v > 0.44 && v < 0.57;
    const nearRight = Math.abs(u - 0.545) < 0.016 && v > 0.44 && v < 0.57;
    return nearLeft || nearRight ? WHITE : RED;
  }
  return WHITE;
}

const out = path.resolve('public/icons');
fs.mkdirSync(out, { recursive: true });
[192, 512].forEach((s) => fs.writeFileSync(path.join(out, `icon-${s}.png`), png(s, icon)));
fs.writeFileSync(path.join(out, 'icon-maskable-512.png'), png(512, (u, v) => {
  const scale = 0.78;
  const uu = (u - 0.5) / scale + 0.5;
  const vv = (v - 0.5) / scale + 0.5;
  return icon(uu, vv)[3] === 0 ? RED : icon(uu, vv);
}));
console.log('icons written to', out);
