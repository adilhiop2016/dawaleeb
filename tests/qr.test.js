import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix, qrSvg } from '../src/core/qr.js';

// ---- independent reader (written from the ISO tables, not sharing code with the encoder) ----
const ECC_L = [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
const BLK_L = [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25];

const EXP = new Array(512);
const LOG = new Array(256).fill(0);
{
  let x = 1;
  for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function fmtOf(mask) {
  const d = 8 | mask;
  let r = d;
  for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
  return ((d << 10) | r) ^ 0x5412;
}
function verBits(ver) {
  let r = ver;
  for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
  return (ver << 12) | r;
}
function alignOf(ver) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let p = ver * 4 + 10; out.length < n; p -= step) out.splice(1, 0, p);
  return out;
}
function isMasked(mask, x, y) {
  return [
    (x + y) % 2 === 0,
    y % 2 === 0,
    x % 3 === 0,
    (x + y) % 3 === 0,
    (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    ((x * y) % 2) + ((x * y) % 3) === 0,
    (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ][mask];
}
function rawModules(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const n = Math.floor(ver / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}

function readQR({ size, modules }) {
  const ver = (size - 17) / 4;
  assert.ok(Number.isInteger(ver) && ver >= 1 && ver <= 40, `version from size ${size}`);
  // format copy 1 (around top-left finder)
  let f1 = 0;
  const put1 = (i, x, y) => { if (modules[y][x]) f1 |= 1 << i; };
  for (let i = 0; i <= 5; i++) put1(i, 8, i);
  put1(6, 8, 7); put1(7, 8, 8); put1(8, 7, 8);
  for (let i = 9; i < 15; i++) put1(i, 14 - i, 8);
  // format copy 2 (bottom-left + top-right)
  let f2 = 0;
  for (let i = 0; i < 8; i++) if (modules[8][size - 1 - i]) f2 |= 1 << i;
  for (let i = 8; i < 15; i++) if (modules[size - 15 + i][8]) f2 |= 1 << i;
  assert.equal(f1, f2, 'the two format copies agree');
  let mask = -1;
  for (let m = 0; m < 8; m++) if (fmtOf(m) === f1) mask = m;
  assert.ok(mask >= 0, 'format bits are a valid level-L codeword');
  assert.equal((f1 ^ 0x5412) >>> 13, 1, 'level bits say L');
  assert.equal(modules[size - 8][8], true, 'dark module');

  // function map rebuilt by the reader
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const mark = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) fn[y][x] = true; };
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
  }
  const al = alignOf(ver);
  for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(al[i] + dx, al[j] + dy);
  }
  for (let i = 0; i <= 8; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) { mark(size - 1 - i, 8); mark(8, size - 1 - i); }
  for (let i = 8; i < 15; i++) { mark(8, size - 15 + i); }
  mark(8, size - 8);
  if (ver >= 7) {
    const vbits = verBits(ver);
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      assert.equal(modules[b][a], modules[a][b], 'version info copies agree');
      assert.equal(modules[b][a], ((vbits >>> i) & 1) === 1, 'version codeword is right');
      mark(a, b); mark(b, a);
    }
  } else {
    // small versions leave the version areas free for data
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      fn[b][a] = false; fn[a][b] = false;
    }
  }

  // zigzag read + unmask
  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const up = ((right + 1) & 2) === 0;
        const y = up ? size - 1 - vert : vert;
        if (!fn[y][x]) bits.push((modules[y][x] ? 1 : 0) ^ (isMasked(mask, x, y) ? 1 : 0));
      }
    }
  }
  const rawCw = Math.floor(rawModules(ver) / 8);
  assert.ok(bits.length >= rawCw * 8, 'enough modules for every raw codeword');
  const stream = [];
  for (let i = 0; i < rawCw; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    stream.push(b);
  }

  // de-interleave
  const nb = BLK_L[ver], eccLen = ECC_L[ver];
  const shortLen = Math.floor(rawCw / nb), numShort = nb - (rawCw % nb);
  const dlen = Array.from({ length: nb }, (_, i) => shortLen - eccLen + (i < numShort ? 0 : 1));
  const dat = Array.from({ length: nb }, () => []);
  const ecc = Array.from({ length: nb }, () => []);
  let k = 0;
  for (let i = 0; i < Math.max(...dlen); i++) for (let b = 0; b < nb; b++) if (i < dlen[b]) dat[b].push(stream[k++]);
  for (let i = 0; i < eccLen; i++) for (let b = 0; b < nb; b++) ecc[b].push(stream[k++]);
  assert.equal(k, rawCw, 'every raw codeword consumed');

  // Reed-Solomon syndromes must vanish for every block
  for (let b = 0; b < nb; b++) {
    const full = [...dat[b], ...ecc[b]];
    const syndrome = (root) => { let s = 0; for (const c of full) s = mul(s, root) ^ c; return s; };
    for (let i = 0; i < eccLen; i++) assert.equal(syndrome(EXP[i]), 0, `RS syndrome ${i} of block ${b}`);
  }

  // payload bits from the data codewords
  const pay = [];
  dat.forEach((blk) => blk.forEach((c) => { for (let j = 7; j >= 0; j--) pay.push((c >>> j) & 1); }));
  let pos = 0;
  const take = (n) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | pay[pos++]; return v; };
  const mode = take(4);
  assert.equal(mode, 4, 'byte mode');
  const count = take(ver <= 9 ? 8 : 16);
  assert.ok(count * 8 <= pay.length - pos, 'declared length fits');
  const out = [];
  for (let i = 0; i < count; i++) out.push(take(8));
  assert.ok(pos + 4 <= pay.length, 'terminator fits');
  return new TextDecoder().decode(new Uint8Array(out));
}

test('a short message encodes to version 1 and reads back', () => {
  const qr = qrMatrix('hello');
  assert.equal(qr.ver, 1);
  assert.equal(qr.size, 21);
  assert.equal(qr.modules.length, 21);
  assert.equal(readQR(qr), 'hello');
});

test('accented and Arabic text survives the byte-mode round trip', () => {
  const txt = 'دواليب · Armoire 240×240 — 1 366 MAD';
  const qr = qrMatrix(txt);
  assert.ok(qr.ver >= 2 && qr.ver <= 6);
  assert.equal(readQR(qr), txt);
});

test('a real share link (gzip token, >1 kB) packs into a readable symbol', () => {
  const url = 'http://127.0.0.1:5178/#p=z' + 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_'.repeat(35) + 'x';
  assert.ok(url.length > 1300);
  const qr = qrMatrix(url);
  assert.ok(qr && qr.ver >= 20 && qr.ver <= 30, `version ${qr && qr.ver}`);
  assert.equal(qr.size, qr.ver * 4 + 17);
  assert.equal(readQR(qr), url);
});

test('largest legal message fills version 40 and the next byte is refused', () => {
  const max = qrMatrix('a'.repeat(2953));
  assert.ok(max, '2953 bytes fit');
  assert.equal(max.ver, 40);
  assert.equal(max.size, 177);
  assert.equal(readQR(max), 'a'.repeat(2953));
  assert.equal(qrMatrix('a'.repeat(2954)), null, 'one byte over the limit');
  assert.equal(qrMatrix('é'.repeat(1477)), null, 'the limit is counted in UTF-8 bytes, not characters');
  assert.equal(readQR(qrMatrix('é'.repeat(1476))), 'é'.repeat(1476));
});

test('the fixed patterns sit where the spec puts them', () => {
  const { modules: m, size } = qrMatrix('دواليب');
  for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
      const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      assert.equal(m[oy + y][ox + x], ring !== 2, `finder pixel ${ox + x},${oy + y}`);
    }
  }
  for (let i = 8; i < size - 8; i++) assert.equal(m[6][i], i % 2 === 0, `timing row at ${i}`);
  assert.equal(m[6][8], true);
  assert.equal(m[6][9], false);
});

test('svg output is one crisp path with a quiet border, or empty when too big', () => {
  const qr = qrMatrix('hello');
  const svg = qrSvg('hello', { px: 230, border: 4 });
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('shape-rendering="crispEdges"'));
  assert.ok(svg.includes('width="230"') && svg.includes('height="230"'));
  assert.ok(svg.includes(`viewBox="0 0 ${qr.size + 8} ${qr.size + 8}"`));
  const dark = qr.modules.flat().filter(Boolean).length;
  assert.equal((svg.match(/M/g) || []).length, dark, 'one subpath per dark module');
  assert.ok(!svg.includes('NaN') && !svg.includes('undefined'));
  assert.equal(qrSvg('x'.repeat(3000)), '', 'no symbol when the text does not fit');
});
