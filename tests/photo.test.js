import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A4, orderQuad, measureOffcut, roundHalf, applyH, fitK, undistort, radialPush, MODES, SHEET_SIZES, K_LIMIT } from '../src/core/photo.js';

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
  assert.ok(Math.abs(m.raw.e1 - 60) < 0.6 && Math.abs(m.raw.e2 - 40) < 0.6, 'raw values stay near the truth');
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

/* ---------- the lens bow ----------
 * `project` is a pinhole, so every sheet edge it draws is a straight line. A phone wide-angle is not, and
 * the synthetic photo below is bent the way a real one is: a world point goes through the pinhole first and
 * only the lens pushes the resulting pixel outward by 1 + k·ρ². Tapping the pixel midpoint of a bowed chord
 * instead would not be a photo of anything — perspective already moves it, and that part a homography eats. */
const FRAME = [800, 600];
function bend(pts, k) {
  const cx = FRAME[0] / 2;
  const cy = FRAME[1] / 2;
  const r = Math.hypot(FRAME[0], FRAME[1]) / 2;
  return pts.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    const f = 1 + k * ((dx * dx + dy * dy) / (r * r));
    return [cx + dx * f, cy + dy * f];
  });
}
const WMID = [[A4.w / 2, 0], [A4.w, A4.h / 2], [A4.w / 2, A4.h], [0, A4.h / 2]];
const bowShot = (K) => ({
  ref: bend(REF, K),
  cut: bend(shot(rect(34, 4, 60, 40)), K),
  mids: WMID.map((w) => bend([project(w[0], w[1])], K)[0]),
});

test('a bowed sheet is read as bowed, and one tapped edge midpoint is enough to undo it', () => {
  for (const K of [0.1, 0.3, 0.5, -0.2]) {
    const { ref, cut, mids } = bowShot(K);
    const blind = measureOffcut(ref, cut, A4, FRAME);
    assert.ok(Math.abs(blind.w - 60) > 1.5, `k = ${K} moves the number a lot: ${blind.w} × ${blind.l}`);
    const fit = fitK(ref, [mids[0]], FRAME);
    assert.ok(fit, `one tap on one edge is enough for k = ${K}`);
    assert.ok(Math.abs(fit.k - K) < 0.01, `k = ${K} comes back, got ${fit.k.toFixed(4)}`);
    assert.equal(fit.n, 1);
    const fixed = measureOffcut(ref, cut, A4, FRAME, { k: fit.k });
    assert.deepEqual([fixed.w, fixed.l], [60, 40], `corrected with ${fit.k.toFixed(3)}, the true size returns`);
    assert.equal(fixed.k, fit.k, 'the answer carries the k it used');
    assert.equal(fixed.bow, Math.round(Math.abs(K) * 100), 'the bow is shown on the 0-100 scale');
  }
});

test('four tapped edges agree, and the fit says how far the sheet really bowed', () => {
  const { ref, cut, mids } = bowShot(0.3);
  const fit = fitK(ref, mids, FRAME);
  assert.ok(fit, 'every usable edge tap feeds the same answer');
  assert.equal(fit.n, 4);
  assert.ok(Math.abs(fit.k - 0.3) < 0.01, `got ${fit.k.toFixed(4)}`);
  assert.ok(fit.spread < 0.5, `the taps agree at the answer, spread ${fit.spread} px`);
  assert.ok(fit.px > 0.5 && fit.px < 3, `the bow was worth ${fit.px} px of tap, not nothing`);
  assert.equal(fit.edge, 2, 'the first usable tap belongs to a ring edge the module named');
  const m = measureOffcut(ref, cut, A4, FRAME, { k: fit.k });
  assert.deepEqual([m.w, m.l], [60, 40]);
  const straight = fitK(REF, shot(WMID), FRAME);
  assert.ok(straight && straight.k === 0 && straight.px === 0, 'a pinhole sheet fits with no lens at all');
});

test('the bow fit refuses the taps that cannot show it', () => {
  const M = shot(WMID);
  assert.equal(fitK(REF, [], FRAME), null, 'no edge tap, no opinion');
  assert.equal(fitK(REF, null, FRAME), null);
  assert.equal(fitK(REF, [REF[0]], FRAME), null, 'a corner is not a bow');
  assert.equal(fitK([REF[0], REF[1], REF[2]], [M[0]], FRAME), null, 'three corners are not four');
  assert.equal(fitK(REF, [M[0]], null), null, 'no frame, no optical centre');
  assert.equal(fitK(REF, [M[0]], [0, 0]), null, 'a zero-size frame is not a photo');
  const junk = fitK(REF, ['x', null, M[0]], FRAME);
  assert.ok(junk && junk.n === 1, 'junk taps are skipped, not fatal');
  const far = fitK(REF, [[5, 5], M[0]], FRAME);
  assert.equal(far.n, 1, 'a tap nowhere near a sheet edge is not quietly averaged in');
});

test('a fisheye beyond the model never hands out a plausible size', () => {
  assert.ok(K_LIMIT > 0.1 && K_LIMIT < 1, `the model only claims a phone-width bow, up to k = ${K_LIMIT}`);
  const { ref, cut, mids } = bowShot(4);
  /* One on-edge tap is not enough to prove a lens this strong — it only ever sees ~2 px of a bend that
   * really moved the corners by tens. What makes it safe is that the geometry then refuses itself: the
   * corrected corners no longer form the sheet and the piece, so no centimetres are printed. */
  const one = fitK(ref, [mids[0]], FRAME);
  assert.ok(one, 'a single tap still fits something');
  assert.ok(one.px < 3, `the tap only sees ${one.px} px of a bend that is far bigger`);
  assert.equal(measureOffcut(ref, cut, A4, FRAME, { k: one.k }).ok, false, 'and the number is refused');
  const wild = fitK(ref, mids, FRAME);
  assert.equal(wild, null, 'four taps that no single lens can place are refused outright');
});

test('a finger that missed one edge does not drag the lens it is not describing', () => {
  const { ref, cut, mids } = bowShot(0.3);
  const sloppy = [mids[0], [mids[1][0] + 6, mids[1][1] - 4], mids[2], mids[3]];
  const fit = fitK(ref, sloppy, FRAME);
  assert.ok(fit, 'the three honest taps carry the answer');
  assert.ok(Math.abs(fit.k - 0.3) < 0.01, `k = 0.3 still comes back, got ${fit.k.toFixed(4)}`);
  assert.ok(fit.spread > 1, `and the disagreement is reported, spread ${fit.spread} px`);
  assert.deepEqual([measureOffcut(ref, cut, A4, FRAME, { k: fit.k }).w, measureOffcut(ref, cut, A4, FRAME, { k: fit.k }).l], [60, 40]);
});

test('undistort is the exact inverse of the bend, and a no-op without a lens or a frame', () => {
  assert.deepEqual(undistort(REF, 0, FRAME), REF.map((p) => [p[0], p[1]]), 'k = 0 leaves the taps alone');
  assert.deepEqual(undistort(REF, 0.3, null), REF.map((p) => [p[0], p[1]]), 'no frame means nothing to push');
  assert.deepEqual(undistort(REF, 0.3, [0, 0]), REF.map((p) => [p[0], p[1]]), 'a zero-size frame is not a photo');
  for (const K of [0.35, -0.4, 0.6]) {
    const back = undistort(bend(REF, K), K, FRAME);
    for (let i = 0; i < 4; i++) {
      assert.ok(Math.abs(back[i][0] - REF[i][0]) < 1e-6 && Math.abs(back[i][1] - REF[i][1]) < 1e-6, `k = ${K} corner ${i} returns`);
    }
  }
  const f = radialPush(0.2, FRAME);
  assert.deepEqual(f([FRAME[0] / 2, FRAME[1] / 2]), [FRAME[0] / 2, FRAME[1] / 2], 'the optical centre never moves');
  assert.equal(radialPush(0.2, null), null);
});

/* ---------- the shop says how the piece is standing ---------- */
test('the mode decides which recovered edge is the height and how big it may be', () => {
  const tall = shot(rect(34, 4, 24, 120));
  const onFloor = measureOffcut(REF, tall, A4, FRAME, { mode: 'upright' });
  assert.equal(onFloor.ok, true);
  assert.deepEqual([onFloor.w, onFloor.l], [120, 24], 'a leaning door is read as hauteur × largeur');
  assert.equal(onFloor.mode, 'upright');
  assert.equal(MODES.upright.a.fr, 'Hauteur');

  const lying = measureOffcut(REF, tall, A4, FRAME, { mode: 'flat' });
  assert.deepEqual([lying.w, lying.l], [120, 24], 'the same picture flat is longueur × largeur');
  assert.equal(MODES.flat.a.fr, 'Longueur');

  const flip = measureOffcut(REF, tall, A4, FRAME, { mode: 'upright', flip: true });
  assert.equal(flip.ok, true);
  assert.deepEqual([flip.w, flip.l], [24, 120], 'the shop can swap the two edges it tapped');
  assert.equal(flip.flip, true);

  const front = measureOffcut(REF, shot(rect(34, 4, 60, 40)), A4, FRAME, { mode: 'face' });
  assert.equal(front.reason, 'range', 'a 60 × 40 offcut is not a wardrobe façade');
  assert.equal(front.mode, 'face');
  assert.equal(front.w, 60, 'the number is still shown so the shop sees why it was refused');
  assert.equal(MODES.face.into, 'project', 'a façade in place belongs to a project, not to the offcut shelf');
  assert.equal(MODES.flat.into, 'stock');
});

test('a standing piece is judged by the standing limits, not the flat ones', () => {
  const huge = shot(rect(0, 0, 380, 300));
  assert.equal(measureOffcut(REF, huge, A4, FRAME, { mode: 'flat' }).ok, true, '380 × 300 is a plausible board');
  const up = measureOffcut(REF, huge, A4, FRAME, { mode: 'upright' });
  assert.equal(up.ok, false, 'nothing leans 380 cm in a workshop');
  assert.equal(up.reason, 'range');
});

test('the reference sheet is a choice, not a constant', () => {
  for (const [key, sheet] of Object.entries(SHEET_SIZES)) {
    const R = shot(rect(0, 0, sheet.w, sheet.h));
    const cut = shot(rect(sheet.w + 5, 4, 60, 40));
    const m = measureOffcut(R, cut, sheet, FRAME);
    assert.equal(m.ok, true, key);
    assert.deepEqual([m.w, m.l], [60, 40], `${key} carries the scale`);
  }
  assert.equal(SHEET_SIZES.a4.w, A4.w);
  assert.equal(SHEET_SIZES.a2.h, 42);
  assert.ok(SHEET_SIZES.a3.ar.includes('42'), 'the chip shows the real size to the shop');
});
