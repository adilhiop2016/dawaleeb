import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix } from '../src/core/qr.js';
import { qrFromPixels, pixelsFromMatrix, _internals as I } from '../src/core/qrread.js';

/* The decoder is judged on pixels, not on matrices: what matters is whether a phone held over a bench reads
 * the sticker this app prints. Everything here is synthetic and deterministic — the same rotation, the same
 * noise, the same flipped modules on every run — because a test that depends on a JPEG is a test that fails in
 * another country. */

const PAYLOAD = 'DLW1|DEV-2026-001|door|240x60x18|MEL-18-BLC|3/10|S2';

function shot(text, { scale = 4, border = 4, noise = 0 } = {}) {
  const qr = qrMatrix(text);
  assert.ok(qr, 'the encoder must accept what the decoder is asked to read');
  return { qr, img: pixelsFromMatrix(qr.modules, { scale, border, noise }) };
}

/* Nearest-neighbour rotation about the centre, sampled backwards so no hole is left behind. `pad` first: a
 * real photo has a bench around the sticker, and rotating a symbol inside its own tight frame would simply
 * cut the finder patterns off, which no decoder on earth reads. */
function pad(img, m) {
  const w = img.width + m * 2;
  const h = img.height + m * 2;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i + 3] = 255;
      const sx = x - m;
      const sy = y - m;
      if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue;
      const s = (sy * img.width + sx) * 4;
      data[i] = img.data[s];
      data[i + 1] = img.data[s + 1];
      data[i + 2] = img.data[s + 2];
    }
  }
  return { width: w, height: h, data };
}

function rotate(img, deg) {
  const a = (deg * Math.PI) / 180;
  const { width: w, height: h, data } = img;
  const c = [w / 2, h / 2];
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - c[0];
      const dy = y - c[1];
      const sx = Math.round(c[0] + dx * ca + dy * sa);
      const sy = Math.round(c[1] - dx * sa + dy * ca);
      const o = (y * w + x) * 4;
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) {
        out[o] = out[o + 1] = out[o + 2] = 255;
      } else {
        const i = (sy * w + sx) * 4;
        out[o] = data[i];
        out[o + 1] = data[i + 1];
        out[o + 2] = data[i + 2];
      }
      out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/* One lamp over the bench: half the frame loses a third of its contrast. */
function shade(img) {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const k = y > h / 2 ? 0.62 : 1;
      out[i] = out[i + 1] = out[i + 2] = 255 - (255 - data[i]) * k;
      out[i + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/* The sticker got a screw through it, or the printer missed a row. */
function damage(text, count, { scale = 5, border = 4 } = {}) {
  const qr = qrMatrix(text);
  const m = qr.modules.map((r) => r.slice());
  let seed = 20261228;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  let left = count;
  while (left) {
    const r = Math.floor(rnd() * m.length);
    const c = Math.floor(rnd() * m.length);
    if (m[r][c] === null) continue;
    m[r][c] = !m[r][c];
    left--;
  }
  return pixelsFromMatrix(m, { scale, border });
}

test('the decoder reads what the encoder writes', () => {
  const { qr, img } = shot(PAYLOAD);
  const got = qrFromPixels(img);
  assert.ok(got, 'a clean symbol at four pixels per module must read');
  assert.equal(got.text, PAYLOAD);
  assert.equal(got.ver, qr.ver);
  assert.equal(got.dim, qr.size);
  assert.equal(got.mask, qr.mask, 'the mask is read off the format strip, not guessed');
  assert.equal(got.ecc, 'L');
  assert.equal(got.dist, 0, 'a perfect grid leaves the BCH code untouched');
});

test('every version this app prints reads at atelier resolution', () => {
  // 27 characters lands on version 2, 90 on version 5: the whole range of a label.
  for (const len of [20, 40, 58, 74, 90]) {
    const text = 'DLW1|DEV-2026-001|' + 'x'.repeat(Math.max(0, len - 16));
    const { qr, img } = shot(text, { scale: 4 });
    const got = qrFromPixels(img);
    assert.ok(got, `${len} characters (version ${qr.ver}) must read`);
    assert.equal(got.text, text);
    assert.equal(got.ver, qr.ver);
  }
});

test('a coarse print still reads, a too-fine one says so instead of inventing', () => {
  const fine = qrFromPixels(shot(PAYLOAD, { scale: 3 }).img);
  assert.ok(fine && fine.text === PAYLOAD, 'three pixels per module is the atelier floor');
  const tooFine = qrFromPixels(shot(PAYLOAD, { scale: 1 }).img);
  assert.equal(tooFine, null, 'a 21-pixel symbol is not readable — and must not be guessed');
});

test('sensor noise and a shadow across the sheet', () => {
  const noisy = qrFromPixels(shot(PAYLOAD, { scale: 5, noise: 40 }).img);
  assert.ok(noisy && noisy.text === PAYLOAD, '±40 of luminance must not matter');
  const half = qrFromPixels(shade(shot(PAYLOAD, { scale: 5 }).img));
  assert.ok(half && half.text === PAYLOAD, 'one lamp over the bench is why the threshold is local');
});

test('the sticker is never square to the camera', () => {
  const base = pad(shot(PAYLOAD, { scale: 5 }).img, 40);
  for (const deg of [7, 30, 45, 90, 180, 200]) {
    const got = qrFromPixels(rotate(base, deg));
    assert.ok(got, `${deg}° must read`);
    assert.equal(got.text, PAYLOAD, `${deg}°`);
  }
});

test('Reed–Solomon carries the damage, and refuses when it cannot', () => {
  for (const count of [1, 3, 6, 10]) {
    const got = qrFromPixels(damage(PAYLOAD, count));
    assert.ok(got, `${count} flipped modules is inside the error budget`);
    assert.equal(got.text, PAYLOAD, `${count} flipped modules`);
  }
  // 55 data codewords against 30 ECC at version 5/L: a third of the symbol is the ceiling, and past it the
  // decoder is expected to say nothing rather than hand back a plausible door.
  assert.equal(qrFromPixels(damage(PAYLOAD, 26, { scale: 5 })), null, 'beyond capacity: silence, not garbage');
});

test('the other encoding modes and UTF-8 bytes', () => {
  for (const text of ['https://dawaleeb.site/j/DEV-2026-001', '12345678901234567890', 'HELLO WORLD 42', 'chêne · mélamine 18 mm']) {
    const got = qrFromPixels(shot(text, { scale: 4 }).img);
    assert.ok(got, `"${text}" must read`);
    assert.equal(got.text, text);
  }
});

test('a frame with no symbol in it returns nothing', () => {
  const w = 220;
  const h = 220;
  const data = new Uint8ClampedArray(w * h * 4);
  let seed = 7;
  for (let i = 0; i < w * h; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const v = seed % 2 ? 250 : 30;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  assert.equal(qrFromPixels({ width: w, height: h, data }), null);
  assert.equal(qrFromPixels(null), null);
  assert.equal(qrFromPixels({ width: 0, height: 0, data: new Uint8ClampedArray(0) }), null);
});

test('the format strip is the same oracle for the encoder and the decoder', () => {
  const { qr } = shot(PAYLOAD, { scale: 4 });
  const dim = qr.size;
  const m = new Int8Array(dim * dim);
  qr.modules.forEach((row, y) => row.forEach((on, x) => { m[y * dim + x] = on ? 1 : 0; }));
  const fmt = I.readFormat(m, dim);
  assert.ok(fmt, 'a printed symbol carries a legal format word');
  assert.equal(fmt.dist, 0);
  assert.equal(fmt.mask, qr.mask);
  assert.equal(fmt.lvl.name, 'L');
});

test('a photograph costs milliseconds, and a hopeless one costs a budget', () => {
  const t0 = Date.now();
  assert.ok(qrFromPixels(shot(PAYLOAD, { scale: 5 }).img));
  assert.ok(Date.now() - t0 < 400, 'the clean path stays far under a frame');
  const w = 900;
  const h = 900;
  const data = new Uint8ClampedArray(w * h * 4);
  let seed = 99;
  for (let i = 0; i < w * h; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const v = seed % 3 === 0 ? 250 : 20;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const t1 = Date.now();
  qrFromPixels({ width: w, height: h, data }, { budget: 300 });
  const spent = Date.now() - t1;
  assert.ok(spent < 1500, `a busy frame gives up on its own time, not ten times it — ${spent} ms for a 300 ms budget`);
});
