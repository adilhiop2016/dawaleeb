import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A4, orderQuad, measureOffcut, roundHalf, applyH } from '../src/core/photo.js';

// A synthetic "photo": real centimetres pushed through a projective map into pixels.
function project(X, Y) {
  const a = 6, b = -1.6, c = 200, d = 1.6, e = 6, f = 150, g = 0.0012, h = -0.0008;
  const w = g * X + h * Y + 1;
  return [(a * X + b * Y + c) / w, (d * X + e * Y + f) / w];
}
const rect = (x, y, w, l) => [[x, y], [x + w, y], [x + w, y + l], [x, y + l]];
const shot = (pts) => pts.map(([X, Y]) => project(X, Y));
const REF = shot(rect(0, 0, A4.w, A4.h));

test('an A4 sheet measures itself, however the photo is turned', () => {
  const m = measureOffcut(REF, REF);
  assert.equal(m.ok, true);
  assert.equal(m.w, 29.5, '29,7 cm rounds to the nearest half');
  assert.equal(m.l, 21);
});

test('a 60 × 40 offcut next to the sheet comes back in centimetres', () => {
  const m = measureOffcut(REF, shot(rect(34, 4, 60, 40)));
  assert.equal(m.ok, true);
  assert.equal(m.w, 60);
  assert.equal(m.l, 40);
  assert.equal(m.area, 2400);
  assert.ok(Math.abs(m.raw.w - 60) < 0.6 && Math.abs(m.raw.l - 40) < 0.6, 'raw values stay near the truth');
});

test('the corner tap order does not matter', () => {
  const C = shot(rect(30, 25, 55, 30));
  const base = measureOffcut(REF, C);
  assert.equal(base.ok, true);
  for (const rot of [0, 1, 2, 3]) {
    const r = measureOffcut(REF, [...C.slice(rot), ...C.slice(0, rot)]);
    assert.deepEqual([r.w, r.l], [base.w, base.l], `rotation ${rot}`);
  }
  const rev = measureOffcut(REF, [...C].reverse());
  assert.deepEqual([rev.w, rev.l], [base.w, base.l], 'reversed order');
  const shuffled = measureOffcut([...REF].reverse(), [C[2], C[0], C[3], C[1]]);
  assert.deepEqual([shuffled.w, shuffled.l], [base.w, base.l], 'shuffled taps');
});

test('small pieces are measured too, down to the 10 cm usable limit', () => {
  const m = measureOffcut(REF, shot(rect(2, 2, 14, 10)));
  assert.equal(m.ok, true);
  assert.deepEqual([m.w, m.l], [14, 10]);
  const tooSmall = measureOffcut(REF, shot(rect(2, 2, 12, 7)));
  assert.equal(tooSmall.ok, false);
  assert.equal(tooSmall.reason, 'range', 'a 7 cm offcut is not worth a line');
  assert.equal(tooSmall.l, 7, 'the number is still shown so the user sees why');
  const huge = measureOffcut(REF, shot(rect(0, 0, 500, 120)));
  assert.equal(huge.ok, false);
  assert.equal(huge.reason, 'range');
});

test('a bad tap is refused instead of inventing a size', () => {
  assert.deepEqual(measureOffcut(REF, null), { ok: false, reason: 'points' });
  assert.equal(measureOffcut(REF, [[0, 0], [10, 0], [10, 10]]).reason, 'points');
  const crossed = shot(rect(30, 4, 60, 40));
  const bow = [crossed[0], crossed[2], crossed[1], crossed[3]];
  const repaired = measureOffcut(REF, bow);
  assert.deepEqual([repaired.w, repaired.l], [60, 40], 'taps are re-ringed before measuring, so a scrambled order is harmless');
  const flat = [[0, 0], [50, 0], [100, 0], [150, 0]];
  assert.ok(['flat', 'crossed', 'tiny'].includes(measureOffcut(REF, flat).reason), 'collinear taps');
  const sloppy = shot([[30, 4], [90, 4], [90, 44], [30, 69]]);
  assert.equal(measureOffcut(REF, sloppy).reason, 'shape', 'a corner tapped 25 cm off breaks the rectangle');
  const triangle = shot([[30, 4], [90, 4], [90, 44], [30, 4]]);
  assert.equal(measureOffcut(REF, triangle).reason, 'shape', 'two corners on the same spot are refused');
  const dust = [[100, 100], [104, 100], [104, 103], [100, 103]];
  assert.equal(measureOffcut(REF, dust).reason, 'tiny');
});

test('orderQuad starts at the longest edge and keeps the ring uncut', () => {
  const q = orderQuad([[100, 0], [100, 60], [0, 60], [0, 0]]);
  assert.equal(q.length, 4);
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  assert.ok(d(q[0], q[1]) >= d(q[1], q[2]), 'first edge is the long one');
  assert.deepEqual(orderQuad([[0, 0], [1, 1]]), null);
  const same = orderQuad([[5, 5], [5, 5], [9, 2], [1, 2]]);
  assert.equal(same.length, 4, 'a duplicated corner still returns four points');
});

test('roundHalf and the homography agree on a known map', () => {
  assert.equal(roundHalf(60.3), 60.5);
  assert.equal(roundHalf(60.1), 60);
  assert.equal(roundHalf(40.4), 40.5);
  assert.equal(roundHalf(29.7), 29.5);
  const h = applyH;
  assert.ok(typeof h === 'function');
  const p = applyH([2, 0, 10, 0, 2, 5, 0, 0, 1], [3, 4]);
  assert.deepEqual(p, [16, 13]);
});

test('a sheet lost in a wide frame is flagged as low confidence', () => {
  const cut = shot(rect(34, 4, 60, 40));
  assert.equal(measureOffcut(REF, cut).lowConf, false, 'no frame given, no judgement');
  assert.equal(measureOffcut(REF, cut, A4, [800, 600]).lowConf, false, 'the sheet fills a normal frame');
  const far = measureOffcut(REF, cut, A4, [4000, 3000]);
  assert.equal(far.ok, true, 'the number is still returned');
  assert.equal(far.lowConf, true, '2 % of a 12 Mpx frame cannot carry the scale');
});
