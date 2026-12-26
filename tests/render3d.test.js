/* The renderer is allowed to look at the design and nothing else. These tests hold that line: the
 * scene must be a pure, deterministic read of the project, the ray maths must agree with an
 * independent triangle solver, and a frame must be painted from real light rather than ambient.
 *
 * The brute-force reference below deliberately does NOT reuse the slab code in trace.js: it builds
 * the box corners and crosses triangles, so a mistake in the yaw convention or in the BVH traversal
 * shows up as a disagreement instead of as a shared blind spot. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone } from '../src/core/model.js';
import { buildLayout, cutList, doorLeaves } from '../src/core/geometry.js';
import { BOARDS, board } from '../src/core/materials.js';
import { sceneOf, cameraFor, frameCam, obb, prim, LAMPS, bounds } from '../src/core/scene.js';
import { buildBvh, prepare, intersect, occluded, tonemap, mulberry32, paintAccum, materialOf, surfaceColor, bumpNormal, denoise, bloom, sampleBand, samplePixel } from '../src/core/trace.js';
import { RENDER_SIZES, createRender3d } from '../src/core/render3d.js';
import { propsFor } from '../src/core/views.js';

const base = () => clone(defaultProject());
const ajar = () => {
  const p = base();
  p.modules[0].open = 34;
  p.modules[0].hingeSide = 'left';
  p.modules[1].open = 12;
  return p;
};

/* ---- an independent reference: OBB → 12 triangles → Möller–Trumbore ---------------------- */

function corners(p) {
  const co = Math.cos(p.theta);
  const si = Math.sin(p.theta);
  // local axis i lands on these world directions (must match hitBox's inverse rotation)
  const A = [[co, 0, si], [0, 1, 0], [-si, 0, co]];
  const out = [];
  for (let i = 0; i < 8; i++) {
    const sx = i & 4 ? 1 : -1;
    const sy = i & 2 ? 1 : -1;
    const sz = i & 1 ? 1 : -1;
    out.push([
      p.c[0] + sx * p.e[0] * A[0][0] + sy * p.e[1] * A[1][0] + sz * p.e[2] * A[2][0],
      p.c[1] + sx * p.e[0] * A[0][1] + sy * p.e[1] * A[1][1] + sz * p.e[2] * A[2][1],
      p.c[2] + sx * p.e[0] * A[0][2] + sy * p.e[1] * A[1][2] + sz * p.e[2] * A[2][2],
    ]);
  }
  return out;
}

// Faces of a box indexed by the (sx,sy,sz) bit order above.
const BOX_TRIS = [
  [0, 1, 3], [0, 3, 2], // x−
  [4, 6, 7], [4, 7, 5], // x+
  [0, 4, 5], [0, 5, 1], // y−
  [2, 3, 7], [2, 7, 6], // y+
  [0, 2, 6], [0, 6, 4], // z−
  [1, 5, 7], [1, 7, 3], // z+
];

function triHit(o, d, a, b, c, out) {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const pv = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2];
  if (Math.abs(det) < 1e-12) return -1;
  const f = 1 / det;
  const sv = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
  const u = f * (sv[0] * pv[0] + sv[1] * pv[1] + sv[2] * pv[2]);
  if (u < -1e-9 || u > 1 + 1e-9) return -1;
  const tv = [sv[1] * e1[2] - sv[2] * e1[1], sv[2] * e1[0] - sv[0] * e1[2], sv[0] * e1[1] - sv[1] * e1[0]];
  const v = f * (d[0] * tv[0] + d[1] * tv[1] + d[2] * tv[2]);
  if (v < -1e-9 || u + v > 1 + 1e-9) return -1;
  const t = f * (e2[0] * tv[0] + e2[1] * tv[1] + e2[2] * tv[2]);
  if (t <= 1e-6) return -1;
  const nx = e1[1] * e2[2] - e1[2] * e2[1];
  const ny = e1[2] * e2[0] - e1[0] * e2[2];
  const nz = e1[0] * e2[1] - e1[1] * e2[0];
  const l = Math.hypot(nx, ny, nz) || 1;
  out.n = [nx / l, ny / l, nz / l];
  return t;
}

function bruteNearest(prims, o, d) {
  let best = { i: -1, t: Infinity, n: null };
  prims.forEach((p, i) => {
    const cs = corners(p);
    for (const tri of BOX_TRIS) {
      const out = {};
      const t = triHit(o, d, cs[tri[0]], cs[tri[1]], cs[tri[2]], out);
      if (t > 0 && t < best.t) best = { i, t, n: out.n };
    }
  });
  return best;
}

const unit = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/* ---- the read is pure and repeatable ----------------------------------------------------- */

test('the same plan builds the same scene twice, down to the last box', () => {
  const a = sceneOf(ajar(), { contents: true, lamp: 'studio', strip: true, seed: 'x' });
  const b = sceneOf(ajar(), { contents: true, lamp: 'studio', strip: true, seed: 'x' });
  assert.equal(a.prims.length, b.prims.length);
  assert.deepEqual(a.prims.map((p) => [p.c, p.e, p.theta, p.part]), b.prims.map((p) => [p.c, p.e, p.theta, p.part]));
  assert.deepEqual(a.lights.map((l) => [l.c, l.color, l.power]), b.lights.map((l) => [l.c, l.color, l.power]));
  assert.deepEqual(a.bounds, b.bounds);
});

test('building and running a render never writes to the project or the cut list', () => {
  const p = ajar();
  const before = JSON.stringify(p);
  const beforeCut = JSON.stringify(cutList(p).panels.map((x) => [x.kind, x.w, x.h, x.qty, x.mat]));
  const r = createRender3d({ seed: 11 });
  r.build(p, { contents: true, lamp: 'night', strip: true }, { az: -30, el: 22 }, 'draft');
  r.spp = 2; // two samples prove the paths run; the full draft belongs to the app, not the suite
  let guard = 0;
  while (r.tick(500) && guard++ < 4000) {
    if (r.sample >= r.spp) break;
  }
  assert.ok(r.sample >= 1, 'the frame actually advanced');
  assert.equal(JSON.stringify(p), before, 'the design is untouched by the renderer');
  assert.equal(JSON.stringify(cutList(p).panels.map((x) => [x.kind, x.w, x.h, x.qty, x.mat])), beforeCut);
});

test('every primitive is a real board: positive half-extents, finite box, known material', () => {
  const s = sceneOf(ajar(), { contents: true, lamp: 'studio', strip: true });
  assert.ok(s.prims.length > 20, 'a wardrobe is not one box');
  for (const q of s.prims) {
    q.e.forEach((v) => assert.ok(Number.isFinite(v) && v > 0, `${q.part} has a dead axis`));
    q.c.forEach((v, i) => assert.ok(v >= q.aabb[i] - 1e-9 && v <= q.aabb[i + 3] + 1e-9, `${q.part} centre leaves its bounds`));
    if (q.mat) assert.ok(BOARDS[q.mat], `${q.part} points at an unknown board`);
    else assert.ok(q.tone || q.metal, `${q.part} has neither a board nor a colour`);
    assert.ok(typeof q.part === 'string' && q.part.length, 'every piece says what it is');
  }
  // the carcass is built from the boards the shop buys, so thickness must agree with the catalogue
  const side = s.prims.find((q) => q.part === 'side');
  const door = s.prims.find((q) => q.part === 'door');
  assert.ok(Math.abs(side.e[side.thin] * 2 - board(side.mat).t / 10) < 1e-9, 'side thickness comes from the board');
  assert.ok(Math.abs(door.e[door.thin] * 2 - board(door.mat).t / 10) < 1e-9, 'door thickness comes from the board');
});

test('thin records the smallest axis and the yaw radius follows it', () => {
  const a = obb([0, 0, 0], [8, 40, 0.9]);
  assert.equal(a.thin, 2);
  const b = obb([0, 0, 0], [40, 8, 0.9], Math.PI / 2);
  assert.equal(b.thin, 2);
  // turned a quarter turn, the thin axis still costs the AABB the same 0.9, just on the other side
  // turned a quarter turn the long axis lies along depth, so the AABB swaps width and depth
  assert.ok(Math.abs(b.aabb[3] - b.aabb[0] - 1.8) < 1e-6, 'the thin axis becomes the width');
  assert.ok(Math.abs(b.aabb[5] - b.aabb[2] - 80) < 1e-6, 'and the long axis becomes the depth');
  const c = prim(0, 10, 0, 10, 0, 10);
  assert.deepEqual(c.c, [5, 5, -5], 'engine depth is negated so +Z comes toward the eye');
});

/* ---- the maths, checked against an independent solver ------------------------------------ */

test('nearest hit and shadow rays agree with a triangle solver on every ray', () => {
  const s = sceneOf(ajar(), { contents: true, lamp: 'studio', strip: true });
  prepare(s, { bounces: 3 });
  const cam = cameraFor(s, { az: 25, el: 11 });
  const rng = mulberry32(4242);
  const hit = { t: 0, i: -1, axis: 0, n: [0, 0, 0], p: [0, 0, 0] };
  const origins = [cam.pos, [s.dims.L * 0.5, 4, 90], [s.dims.L + 120, s.dims.H * 0.6, 60]];
  let checked = 0;
  let misses = 0;
  for (const ro of origins) {
    for (let k = 0; k < 70; k++) {
      const rd = unit([rng() - 0.5, rng() - 0.55, rng() - 0.85]);
      const got = intersect(s.bvh, ro, rd, hit, 1e6);
      const ref = bruteNearest(s.prims, ro, rd);
      if (ref.i < 0) {
        assert.equal(got, -1, 'the BVH invented a hit');
        assert.equal(occluded(s.bvh, ro, rd, 1e6), false);
        misses++;
        continue;
      }
      assert.equal(got, ref.i, `nearest primitive differs (rays checked: ${checked})`);
      assert.ok(Math.abs(hit.t - ref.t) < 1e-4, `distance differs: ${hit.t} vs ${ref.t}`);
      const dot = hit.n[0] * ref.n[0] + hit.n[1] * ref.n[1] + hit.n[2] * ref.n[2];
      assert.ok(Math.abs(dot) > 0.999, 'the face normal lands on a different side of the board');
      const tMax = hit.t + 0.5;
      assert.equal(occluded(s.bvh, ro, rd, tMax), true, 'shadow ray lost a box the tracer found');
      assert.equal(occluded(s.bvh, ro, rd, Math.max(1e-6, hit.t - 2)), ref.t < hit.t - 2, 'shadow cutoff disagrees');
      checked++;
    }
  }
  assert.ok(checked > 120, 'most rays must strike furniture, otherwise this proves nothing');
  assert.ok(misses > 0, 'and some rays must miss it, otherwise empty space is untested');
});

test('the BVH tree really splits: a query outside the bounds finds nothing', () => {
  const s = sceneOf(base(), { contents: true });
  const bvh = buildBvh(s.prims);
  const hit = { t: 0, i: -1, axis: 0, n: [0, 0, 0], p: [0, 0, 0] };
  assert.ok(bvh.nodes.length > 6, 'more than one leaf node');
  assert.equal(intersect(bvh, [s.dims.L * 4, s.dims.H * 4, 400], unit([0, -1, -1]), hit, 1e6), -1);
  assert.equal(intersect(bvh, [0, 0, 900], unit([0, 1, 1]), hit, 1e6), -1, 'a ray aimed away from the stage is refused');
  assert.equal(occluded(bvh, [0, 0, 900], unit([0, 1, 1]), 1e6), false);
});

/* ---- the stage, the camera and the light -------------------------------------------------- */

test('the room stands behind the furniture instead of in front of it', () => {
  const s = sceneOf(base(), { contents: true, lamp: 'day' });
  const floor = s.prims.find((q) => q.part === 'floor');
  const wall = s.prims.find((q) => q.part === 'wall');
  const carcass = s.prims.filter((q) => q.part === 'side' || q.part === 'back');
  const front = Math.max(...carcass.map((q) => q.aabb[5]));
  const z0 = Math.min(...carcass.map((q) => q.aabb[2]));
  assert.ok(wall.aabb[2] < z0, 'the fond sits behind the deepest board, so the key has something to bounce off');
  assert.ok(floor.aabb[2] <= wall.aabb[5] && floor.aabb[5] > 0, 'the floor runs from under the wall out to the eye');
  assert.ok(front <= 0.01, 'nothing of the carcass pokes in front of the door plane by default');
  assert.equal(floor.c[1] < 0, true, 'the floor plane sits under the plinth');
});

test('the camera frames the carcass instead of the room', () => {
  const s = sceneOf(ajar(), { contents: true });
  const cam = cameraFor(s, {});
  const project = (q) => {
    const d = [q[0] - cam.pos[0], q[1] - cam.pos[1], q[2] - cam.pos[2]];
    const w = d[0] * cam.fwd[0] + d[1] * cam.fwd[1] + d[2] * cam.fwd[2];
    const u = d[0] * cam.right[0] + d[1] * cam.right[1] + d[2] * cam.right[2];
    const v = d[0] * cam.up[0] + d[1] * cam.up[1] + d[2] * cam.up[2];
    return { w, x: u / (w * cam.tan), y: v / (w * cam.tan) };
  };
  const c = project(s.target);
  assert.ok(c.w > 0, 'the target is in front of the eye');
  assert.ok(Math.abs(c.x) < 0.12 && Math.abs(c.y) < 0.12, `the target lands off-centre: ${c.x.toFixed(3)}, ${c.y.toFixed(3)}`);
  const body = s.prims.filter((q) => q.part !== 'floor' && q.part !== 'wall');
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const q of body) {
    for (const cor of corners(q)) {
      const pc = project(cor);
      assert.ok(pc.w > 0, 'the camera is inside the furniture');
      b.x0 = Math.min(b.x0, pc.x);
      b.x1 = Math.max(b.x1, pc.x);
      b.y0 = Math.min(b.y0, pc.y);
      b.y1 = Math.max(b.y1, pc.y);
    }
  }
  assert.ok(b.x0 > -1.02 && b.x1 < 1.02 && b.y0 > -1.02 && b.y1 < 1.02, `the wardrobe is cropped: ${JSON.stringify(b)}`);
  assert.ok(b.x1 - b.x0 > 0.55 && b.y1 - b.y0 > 0.55, 'and it is not a postage stamp either');
});

test('lamps point at the furniture and pay for their own distance', () => {
  for (const key of Object.keys(LAMPS)) {
    const s = sceneOf(ajar(), { contents: true, strip: true, lamp: key });
    prepare(s, {});
    assert.ok(s.lights.length >= 3, `${key} needs a key, a fill and a background wash`);
    for (const li of s.lights) {
      assert.ok(li.power > 0 && Number.isFinite(li.power), 'a lamp with no irradiance is scenery');
      assert.ok(Math.hypot(li.u[0], li.u[1], li.u[2]) > 1, 'the softbox has an area');
      const at = li.tag === 'wash' ? s.target.map((v, i) => (i === 2 ? s.bounds[2] : v)) : s.target;
      const d = unit([at[0] - li.c[0], at[1] - li.c[1], at[2] - li.c[2]]);
      const n = li.n;
      const facing = n[0] * d[0] + n[1] * d[1] + n[2] * d[2];
      assert.ok(facing > (li.tag === 'strip' ? 0.5 : 0.55), `${key}/${li.tag}: the softbox faces away (${facing.toFixed(2)})`);
    }
    assert.ok(s.lights.some((li) => li.tag === 'wash'), `${key}: the fond needs its own light`);
    // the interior strips only exist while a hinged leaf is actually open
    const closed = sceneOf(base(), { contents: true, strip: true, lamp: key });
    assert.equal(closed.lights.filter((li) => li.tag === 'strip').length, 0, 'a shut wardrobe has nothing to light inside');
    assert.ok(s.lights.filter((li) => li.tag === 'strip').length > 0, `${key}: LED strips add light to an open module`);
    assert.ok(LAMPS[key].amb <= 0.3, `${key} must not flatten the frame with ambient`);
  }
});

test('tonemapping is a filmic shoulder that never leaves the display range', () => {
  assert.equal(tonemap(0, 1), 0);
  assert.equal(tonemap(-1, 1), 0, 'negative light reads as black, not as a wrap-around');
  let prev = -1;
  for (let i = 0; i <= 200; i++) {
    const v = tonemap(i / 40, 1.05);
    assert.ok(v >= prev - 1e-9, 'tone curve must be monotonic');
    assert.ok(v >= 0 && v <= 1, 'and stay in range');
    prev = v;
  }
  assert.ok(tonemap(0.35, 1) > 0.25, 'mid-greys keep their detail');
  assert.ok(tonemap(6, 1) < 1, 'highlights roll off instead of clipping instantly');
});

test('the sampler is reproducible and stays inside the unit square', () => {
  const a = mulberry32(7);
  const b = mulberry32(7);
  const c = mulberry32(8);
  const seq = Array.from({ length: 64 }, a);
  assert.deepEqual(seq, Array.from({ length: 64 }, b));
  assert.notDeepEqual(seq, Array.from({ length: 64 }, c));
  seq.forEach((v) => assert.ok(v >= 0 && v < 1, 'noise must be usable as a sample position'));
});

/* ---- the picture ------------------------------------------------------------------------ */

test('a frame accumulates finite light and paints a legible image', () => {
  const p = ajar();
  const r = createRender3d({ seed: 3 });
  r.build(p, { contents: true, lamp: 'studio', strip: true }, { az: 25, el: 11 }, 'draft');
  r.spp = 4;
  assert.equal(r.w, RENDER_SIZES.draft.w);
  assert.equal(r.canvas, null, 'nothing is attached yet, so painting must be a no-op');
  r.paint();
  let guard = 0;
  while (r.tick(2000) && guard++ < 4000) {
    if (r.sample >= r.spp) break;
  }
  assert.equal(r.sample, r.spp, 'the draft finishes');
  assert.equal(r.running, false);
  for (let i = 0; i < r.accum.length; i += 97) assert.ok(Number.isFinite(r.accum[i]), 'accumulator holds a number');
  const data = new Uint8ClampedArray(r.w * r.h * 4);
  paintAccum(Float32Array.from(r.accum, (v) => v / r.sample), r.w, r.h, data, 1.05);
  let sum = 0;
  let blown = 0;
  let flat = new Set();
  for (let px = 0; px < r.w * r.h; px++) {
    const o = px * 4;
    const lum = (data[o] + data[o + 1] + data[o + 2]) / 3;
    sum += lum;
    if (data[o] === 255 && data[o + 1] === 255 && data[o + 2] === 255) blown++;
    if (px % 61 === 0) flat.add(`${data[o] >> 4},${data[o + 1] >> 4},${data[o + 2] >> 4}`);
    assert.ok(data[o + 3] === 255, 'an offline render has no alpha holes');
  }
  const mean = sum / (r.w * r.h);
  assert.ok(mean > 30 && mean < 225, `frame is too dark or washed out: ${mean.toFixed(1)}`);
  assert.ok(blown / (r.w * r.h) < 0.08, `highlights blow out ${(100 * blown) / (r.w * r.h)}% of the frame`);
  assert.ok(flat.size > 20, 'a render with one colour is a wallpaper, not a picture');
});

/* The browser is the only place a paint bug shows: the probe reads the accumulator, the canvas reads
 * pixels. A stub context keeps that last centimetre under test — handing ImageData to paintAccum
 * instead of its .data wrote to properties nobody rendered and the app showed a black rectangle. */
test('paint pushes real pixels into the canvas, not onto the ImageData object', () => {
  const r = createRender3d({ seed: 5 });
  r.build(ajar(), { contents: true, lamp: 'studio', strip: true }, { az: 20, el: 12 }, 'draft');
  r.spp = 2;
  const put = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img) => put.push(img),
    }),
  };
  r.attach(canvas);
  assert.equal(canvas.width, r.w, 'the backing store matches the render size');
  assert.equal(put.length, 1, 'attaching paints what exists so a re-rendered card is not blank');
  assert.ok(put[0].data.every((v, i) => (i % 4 === 3 ? v === 255 : Number.isFinite(v))));
  let guard = 0;
  while (r.tick(2000) && guard++ < 4000) {
    if (r.sample >= r.spp) break;
  }
  const last = put[put.length - 1];
  let lit = 0;
  for (let i = 0; i < last.data.length; i += 4) if (last.data[i] + last.data[i + 1] + last.data[i + 2] > 24) lit++;
  assert.ok(lit / (r.w * r.h) > 0.5, `the picture is ${Math.round((100 * lit) / (r.w * r.h))}% black`);
});

/* The atelier switches from مسودة to صورة نهائية on the same open card, and a scratch buffer left
 * over from the smaller frame paints everything below its old height black. */
test('changing the render size repaints the whole canvas, not just the old rectangle', () => {
  const r = createRender3d({ seed: 9 });
  const put = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img) => put.push(img),
    }),
  };
  r.build(ajar(), { contents: true, lamp: 'studio' }, {}, 'draft');
  r.attach(canvas);
  r.tick(5000);
  r.build(ajar(), { contents: true, lamp: 'studio' }, {}, 'preview');
  r.spp = 1; // one full sweep is enough to see whether the lower half gets its pixels
  r.attach(canvas);
  assert.equal(r.canvas.height, RENDER_SIZES.preview.h, 'the backing store follows the new size');
  let guard = 0;
  while (r.tick(5000) && guard++ < 400) {
    if (r.sample >= r.spp) break;
  }
  const img = put[put.length - 1];
  const w = r.w;
  const h = r.h;
  const rowMean = (y) => {
    let s = 0;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      s += (img.data[o] + img.data[o + 1] + img.data[o + 2]) / 3;
    }
    return s / w;
  };
  const top = rowMean(2);
  const bottom = rowMean(h - 3);
  assert.ok(bottom > 8, `the last rows are black: top ${top.toFixed(1)}, bottom ${bottom.toFixed(1)}`);
  assert.ok(Number.isFinite(bottom));
});

/* The band is what the UI schedules, so a wrap that skips one silently costs the whole frame's
 * top strip its samples: it paints at 1/spp brightness and looks like a dark ceiling, not noise. */
test('every band receives every sample, including the one after the wrap', () => {
  const r = createRender3d({ seed: 4 });
  r.build(ajar(), { contents: true, lamp: 'studio' }, {}, 'draft');
  r.spp = 6;
  let guard = 0;
  while (r.tick(5000) && guard++ < 6000) {
    if (r.sample >= r.spp) break;
  }
  assert.equal(r.sample, 6);
  const w = r.w;
  const band = Math.max(2, Math.round(r.h / 14));
  const rowMean = (y) => {
    let s = 0;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      s += (r.accum[o] + r.accum[o + 1] + r.accum[o + 2]) / 3;
    }
    return s / w;
  };
  const inFirst = rowMean(2);
  const inSecond = rowMean(band + 2);
  const ratio = inFirst / inSecond;
  assert.ok(ratio > 0.7 && ratio < 1.4, `band 0 holds ${ratio.toFixed(2)}× the light of band 1 (${inFirst.toFixed(3)} vs ${inSecond.toFixed(3)})`);
});

test('the four sizes are a real ladder, named in both languages', () => {
  const keys = Object.keys(RENDER_SIZES);
  assert.deepEqual(keys, ['draft', 'preview', 'final', 'ultra']);
  let px = 0;
  let spp = 0;
  for (const k of keys) {
    const s = RENDER_SIZES[k];
    assert.ok(s.w > 0 && s.h > 0 && s.spp > 0);
    assert.ok(/[؀-ۿ]/.test(s.ar) && s.fr.length > 2, `${k} is labelled in Arabic and French`);
    assert.ok(s.w * s.h > px, `${k} is bigger than the step before`);
    assert.ok(s.w / s.h > 1.2 && s.w / s.h < 2, `${k} is a photograph shape, not a square`);
    if (k !== 'ultra') assert.ok(s.spp > spp, `${k} spends more samples than the step before`);
    px = s.w * s.h;
    spp = s.spp;
  }
  /* 4K is the print tier: 8.3 million pixels at 48 samples would be an hour on the shop laptop, so
   * the top rung deliberately buys its cleanliness from the denoiser instead of from sample count.
   * The ladder therefore has to keep the finish flag honest — the two tiers a client would print or
   * post are the two that carry it. */
  assert.equal(RENDER_SIZES.ultra.w, 3840);
  assert.equal(RENDER_SIZES.ultra.h, 2160);
  assert.ok(RENDER_SIZES.ultra.spp < RENDER_SIZES.final.spp, '4K trades samples for the denoiser');
  assert.equal(RENDER_SIZES.ultra.post, true);
  assert.equal(RENDER_SIZES.final.post, true);
  assert.equal(RENDER_SIZES.draft.post, false);
  assert.equal(RENDER_SIZES.preview.post, false);
});

/* ---- the render says the same thing as the drawing --------------------------------------- */

test('the tracer paints exactly the leaves the plan has, open ones included', () => {
  const p = ajar();
  const L = buildLayout(p);
  let expected = 0;
  L.mods.forEach((m) => { expected += doorLeaves(L.g, m).length; });
  const s = sceneOf(p, { contents: true });
  const doors = s.prims.filter((q) => q.part === 'door');
  assert.equal(doors.length, expected, 'one box per leaf, no ghost doors');
  // an open leaf must reach in front of the closed plane; a closed one may not
  assert.ok(doors.some((q) => q.aabb[5] > 1), 'a swung leaf stands out into the room');
  const shut = sceneOf(base(), { contents: true }).prims.filter((q) => q.part === 'door');
  assert.ok(shut.every((q) => q.aabb[5] <= 3.01), 'closed leaves stay on the front plane (sliding track aside)');
  assert.ok(doors.some((q) => Math.abs(q.theta) > 0.05), 'an open leaf is turned, not slid sideways');
});

test('sliding doors overlap on two tracks instead of floating in one plane', () => {
  const p = base();
  p.global.doorType = 'sliding';
  const s = sceneOf(p, { contents: true });
  const doors = s.prims.filter((q) => q.part === 'door');
  assert.ok(doors.length >= 2);
  const zs = new Set(doors.map((q) => `${q.aabb[2].toFixed(1)}..${q.aabb[5].toFixed(1)}`));
  assert.ok(zs.size >= 2, `leaves sit on separate tracks: ${[...zs].join(' ')}`);
  const x = doors.map((q) => [q.aabb[0], q.aabb[3]]).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < x.length; i++) assert.ok(x[i][0] < x[i - 1][1], 'adjacent leaves overlap so the front has no slit');
});

test('clothes in the render are the clothes in the drawing, part for part', () => {
  const p = ajar();
  const opt = { contents: true, seed: p.meta.ref || 'dlo' };
  const s = sceneOf(p, opt);
  const L = buildLayout(p);
  const items = L.mods.flatMap((m) => propsFor(p, L.g, m, opt));
  // addProps numbers the garments in the same walk the drawing takes, so a part belongs to an item
  const groups = new Map();
  for (const q of s.prims) {
    if (q.prop == null) continue;
    if (!groups.has(q.prop)) groups.set(q.prop, []);
    groups.get(q.prop).push(q);
  }
  assert.equal(groups.size, items.length, 'every garment the axo hangs is built in the scene');
  const KINDS = ['shirt', 'dress', 'trouser', 'stack', 'box', 'basket', 'roll', 'shoe'];
  items.forEach((it, i) => {
    const parts = groups.get(i) || [];
    assert.ok(KINDS.includes(it.kind), `${it.kind} has no shape in scene.js`);
    const need = it.kind === 'shirt' || it.kind === 'dress' ? 6 : it.kind === 'trouser' ? 4 : it.kind === 'stack' ? it.layers : 2;
    assert.ok(parts.length >= need, `a ${it.kind} is ${parts.length} boxes, not the ${need} parts the eye reads`);
    /* `gap` and `label` are not new objects: they are the shadow line under a lid and the paper stuck on
     * the face the plan already draws, and they only exist where a box was measured. */
    const named = ['cloth', 'hanger', 'box', 'shoe'];
    const detail = ['gap', 'label'];
    assert.ok(parts.every((q) => named.includes(q.part)
      || (detail.includes(q.part) && (it.kind === 'box' || it.kind === 'basket'))), `${it.kind} smuggles a part nobody named`);
  });
  const hung = items.findIndex((it) => it.kind === 'shirt' || it.kind === 'dress');
  if (hung >= 0) assert.ok(groups.get(hung).some((q) => q.part === 'hanger'), 'the clothes hang on nothing');
  const pile = items.findIndex((it) => it.kind === 'stack');
  if (pile >= 0) {
    const folds = groups.get(pile).filter((q) => q.part === 'cloth');
    // one fold per layer, counted on the folds that are a whole fold thick: the crown riding on the
    // top one is the same layer turned over, and a second box on it is what makes a pile end round
    const tall = Math.max(...folds.map((q) => q.aabb[4] - q.aabb[1]));
    const bodies = folds.filter((q) => q.aabb[4] - q.aabb[1] > tall * 0.7);
    assert.equal(bodies.length, items[pile].layers, 'a stack is one fold per layer, not one block');
    assert.ok(new Set(bodies.map((q) => q.tone)).size > 1, 'the folds all wear the same colour, so they are one brick');
  }
  assert.equal(sceneOf(p, { ...opt, contents: false }).prims.filter((q) => q.part === 'cloth').length, 0);
});

/* The printed section refuses to draw a sleeve through a side panel, and the render has no excuse
 * to do it: a garment crossing its upright would be cut by the shop that builds it. */
test('no garment crosses the column it hangs in', () => {
  const p = ajar();
  const opt = { contents: true, seed: 'dlo' };
  const s = sceneOf(p, opt);
  const L = buildLayout(p);
  const items = [];
  L.mods.forEach((m) => propsFor(p, L.g, m, opt).forEach((it) => items.push({ it, m })));
  assert.ok(items.length > 10, 'the default wardrobe is stocked enough to test');
  items.forEach(({ it, m }, i) => {
    const parts = s.prims.filter((q) => q.prop === i);
    assert.ok(parts.length, `${it.kind} was dropped from the scene`);
    const x0 = Math.min(...parts.map((q) => q.aabb[0]));
    const x1 = Math.max(...parts.map((q) => q.aabb[3]));
    assert.ok(x0 >= m.x0 - 1e-6 && x1 <= m.x1 + 1e-6, `${it.kind} at ${it.x.toFixed(0)} crosses its upright`);
    const y0 = Math.min(...parts.map((q) => q.aabb[1]));
    const y1 = Math.max(...parts.map((q) => q.aabb[4]));
    assert.ok(y0 >= 0 && y1 <= L.g.H, `${it.kind} passes through a shelf or the roof`);
    const z0 = Math.min(...parts.map((q) => q.aabb[2]));
    const z1 = Math.max(...parts.map((q) => q.aabb[5]));
    assert.ok(z0 >= -L.g.P + 0.5 && z1 <= -0.5, `${it.kind} is outside the carcass in depth`);
  });
});

/* A rail is a row of hangers leaned every which way and staggered in depth, and a box turned about the
 * vertical axis reaches further in depth than its own half-thickness. The stagger is paid for out of the
 * room behind it, so that no lean puts cloth through the fond on any rail the seed can produce. */
test('no lean or stagger puts a garment through the back panel', () => {
  const p = base();
  const L = buildLayout(p);
  for (const seed of ['dlo', 'a', 'mm', 'zq7', 'rail-3', '40/60']) {
    const opt = { contents: true, seed };
    const s = sceneOf(p, opt);
    const hung = s.prims.filter((q) => q.part === 'cloth' || q.part === 'hanger');
    assert.ok(hung.length > 40, `seed ${seed} stocked nothing to test`);
    for (const q of hung) {
      assert.ok(q.aabb[2] >= -L.g.P + 0.5, `seed ${seed}: ${q.part} leans ${(-q.aabb[2] - L.g.P).toFixed(1)} cm through the fond`);
      assert.ok(q.aabb[5] <= -0.5, `seed ${seed}: ${q.part} hangs outside the carcass`);
    }
  }
});

/* A flat tone on a flat box is what made the clothes read as painted card. The cloth has to arrive as
 * cloth: matte, fuzzy at grazing angles, and with a thread count that changes across the panel. */
test('cloth is woven rather than painted', () => {
  const p = ajar();
  const s = sceneOf(p, { contents: true, seed: 'dlo' });
  const cloth = s.prims.filter((q) => q.cloth);
  assert.ok(cloth.length > 20, `a stocked wardrobe must offer more than ${cloth.length} cloth faces`);
  const fabrics = new Set();
  for (const q of cloth) {
    const m = materialOf(q);
    assert.equal(m.kind, 'weave', `${q.fabric} renders as a board`);
    assert.ok(m.rough > 0.3 && m.rough <= 1, `${q.fabric} has no believable roughness`);
    assert.ok(m.sheen > 0, `${q.fabric} has no fuzzy rim`);
    assert.ok(m.warp > 0 && m.weft > 0, `${q.fabric} has no thread count`);
    fabrics.add(q.fabric);
  }
  assert.ok(fabrics.size >= 3, `one cloth for the whole wardrobe: ${[...fabrics].join(',')}`);
  const q = cloth.find((x) => x.fabric === 'cotton');
  const m = materialOf(q);
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const c = [0, 0, 0];
  surfaceColor(q, m, 40, 120, -50, a, true);
  surfaceColor(q, m, 41.6, 120, -50, b, true);
  surfaceColor(q, m, 40, 120, -50, c, false);
  assert.notEqual(a.join(), b.join(), 'the shirt is one flat colour again');
  [...a, ...b, ...c].forEach((v) => assert.ok(Number.isFinite(v) && v >= 0 && v <= 1.2, 'weave left the display range'));
  assert.notEqual(materialOf({ tone: '#3d5a7c', cloth: 1, fabric: 'silk' }).rough, materialOf({ tone: '#3d5a7c', cloth: 1, fabric: 'wool' }).rough,
    'silk and wool are the same cloth in different colours');
});

test('a wardrobe with no doors still renders its interiors', () => {
  const p = base();
  p.global.doorType = 'none';
  const s = sceneOf(p, { contents: true });
  assert.equal(s.prims.filter((q) => q.part === 'door').length, 0);
  assert.ok(s.prims.some((q) => q.part === 'shelf'));
  assert.ok(s.prims.some((q) => q.part === 'rail') || s.prims.some((q) => q.part === 'cloth'), 'the hanging row is still there');
  assert.ok(materialOf(s.prims.find((q) => q.part === 'side')).albedo.every((v) => v >= 0 && v <= 1));
});

/* A drawn room is the difference between a carcass on a stage and a wardrobe in a flat. The shell must
 * close the corner the eye is looking at, keep the furniture inside it, and leave the framing alone —
 * a room that pushes the lens back reads as a smaller wardrobe, which is the opposite of the point. */
test('a drawn room closes the corner without pushing the lens back', () => {
  const plain = sceneOf(base(), { contents: true, az: 25 });
  const withRoom = base();
  withRoom.room = { ...withRoom.room, on: true, L: 360, D: 340, off: 40 };
  const s = sceneOf(withRoom, { contents: true, az: 25 });
  const count = (sc, part) => sc.prims.filter((q) => q.part === part).length;
  assert.equal(count(plain, 'wall'), 1, 'a stage already pretends at one wall');
  assert.equal(count(s, 'wall'), 3, 'the shot needs the back, the near return and the ceiling');
  assert.equal(count(s, 'floor'), 1);
  assert.equal(s.radius, plain.radius, 'the room changed how big the wardrobe renders');
  const shell = (() => {
    const w = s.prims.filter((q) => q.part === 'wall');
    return [Math.min(...w.map((q) => q.aabb[0])), Math.max(...w.map((q) => q.aabb[1]))];
  })();
  const carcass = bounds(s.prims.filter((q) => !['floor', 'wall'].includes(q.part)));
  assert.ok(carcass[0] >= shell[0] && carcass[3] <= shell[1], 'the wardrobe pokes through the plaster');
  assert.ok(Math.max(...s.prims.filter((q) => q.part === 'cloth').map((q) => q.aabb[5])) < 0,
    'a garment sits behind the fond plane');
  const ceiling = s.prims.filter((q) => q.part === 'wall').map((q) => q.aabb[3]).sort((a, b) => b - a)[0];
  assert.ok(ceiling >= carcass[4], 'the ceiling is below the top of the wardrobe');
});

/* « داخل · Intérieur » is the framing the reference photos use. It is a lens decision and nothing else:
 * the traced scene must come out byte-identical, and the close-up has to land on the clothes — the rail
 * is where they hang from, but a garment occupies the metre *below* it. */
test('the close-up frames the clothes and never touches the furniture', () => {
  const p = base();
  const view = { contents: true, doors: true };
  const s = sceneOf(p, view);
  assert.deepEqual(frameCam(s, 'full'), {}, 'the default framing stopped being the old camera');
  assert.ok(s.focus, 'a wardrobe with a hanging row has no rail to aim at');
  const f = frameCam(s, 'in');
  assert.ok(f.dist < s.radius * 2, `the close-up is no closer: ${f.dist} of ${s.radius}`);
  assert.ok(f.target[2] > s.focus[2], 'the lens aims deeper than the rail, not out at the doors');
  assert.ok(f.target[1] < s.focus[1], 'the target sits above the rail instead of down the garment');
  const cam = cameraFor(s, { ...f, aspect: 1.48 });
  assert.ok(cam.pos[2] > 0, 'the close-up parked the lens inside the carcass');
  assert.ok(cam.dist < s.radius * 3.9, 'cameraFor ignored the requested distance');
  assert.equal(sceneOf(p, { ...view, frame: 'in' }).prims.length, s.prims.length, 'the framing changed geometry');
  const bare = base();
  bare.global.doorType = 'none';
  bare.modules.forEach((m) => { m.rows = m.rows.filter((r) => r.type !== 'hanging'); });
  const nb = sceneOf(bare, view);
  assert.equal(nb.focus, null, 'a wardrobe with no rail invented a focus');
  assert.ok(frameCam(nb, 'in').target === nb.target, 'with no rail the close-up lost its fallback');
});

/* ---- the poster keeps its light: a live tier pauses raw and continues from there ------------ */

/* The 4K rung cannot be traced inside a test, so the mechanism is driven on a مسودة size with the live
 * flags set by hand: what has to hold is the contract, not the pixel count. */
test('a live tier hands the frame back raw and finishes it from the same samples', () => {
  const r = createRender3d({ seed: 5 });
  r.build(base(), { contents: true, lamp: 'studio', frame: 'full' }, { az: 20, el: 12 }, 'draft');
  r.live = true;
  r.base = 2;
  r.spp = 2;
  r.cap = 5;
  while (r.tick(60000)) {
    if (r.sample >= r.spp) break;
  }
  assert.equal(r.sample, 2, 'the first target is reached');
  assert.equal(r.finished, false, 'a paused poster never saw the finish passes');
  assert.equal(r.ready, true);
  assert.equal(r.running, false, 'the pump stops, so the machine goes back to the shop');
  const sum = r.accum.reduce((a, v) => a + v, 0);
  assert.ok(sum > 1, `the accumulator is still a sum of light: ${sum}`);
  assert.ok(r.extend(2), 'the button adds samples to this frame');
  assert.equal(r.spp, 4);
  assert.equal(r.ready, false);
  assert.equal(r.running, true, 'and it starts tracing again where it stopped');
  while (r.tick(60000)) {
    if (r.sample >= r.spp) break;
  }
  assert.equal(r.sample, 4, 'four sweeps in total, not two plus a fresh start');
  const sum2 = r.accum.reduce((a, v) => a + v, 0);
  assert.ok(sum2 > sum * 1.5, 'the new light landed on top of the old');
  r.extend(9);
  assert.equal(r.spp, r.cap, 'and the ceiling is where the run stops growing');
  while (r.tick(60000)) {
    if (r.sample >= r.spp) break;
  }
  assert.equal(r.finished, true, 'at the cap the photographic passes finally run');
  assert.equal(r.ready, false);
  assert.ok(r.accum.every(Number.isFinite), 'the averaged frame holds no NaN');
  assert.equal(r.extend(2), false, 'a finished frame has nothing left to continue');
  r.dispose();
});

test('the quick tiers stop when their target is met, ceiling or no ceiling', () => {
  const r = createRender3d({ seed: 5 });
  r.build(base(), { contents: true, lamp: 'studio', frame: 'full' }, { az: 20, el: 12 }, 'draft');
  assert.equal(r.live, false, 'a مسودة is a check, not a poster');
  assert.equal(r.cap, RENDER_SIZES.draft.spp, 'with no ceiling above its own target');
  while (r.tick(60000)) {
    if (r.sample >= r.spp) break;
  }
  assert.equal(r.sample, RENDER_SIZES.draft.spp);
  assert.equal(r.finished, true, 'it finishes the way it always did');
  assert.equal(r.ready, false);
  assert.equal(r.extend(4), false, 'and it refuses to be refined');
  assert.equal(r.spp, RENDER_SIZES.draft.spp, 'no target moved');
  r.dispose();
});

test('a poster stopped halfway keeps the light it already gathered', () => {
  const r = createRender3d({ seed: 5 });
  r.build(base(), { contents: true, lamp: 'studio', frame: 'full' }, { az: 20, el: 12 }, 'draft');
  r.live = true;
  r.base = 3;
  r.spp = 3;
  r.cap = 9;
  r.tick(0);
  assert.equal(r.sample, 0, 'one row is not one sweep');
  r.stop();
  assert.equal(r.running, false);
  const sum = r.accum.reduce((a, v) => a + v, 0);
  assert.ok(sum > 0, 'the rows traced before «إيقاف» are still in the accumulator');
  assert.ok(r.extend(1), 'so a press continues them instead of starting over');
  assert.equal(r.spp, 4);
  while (r.tick(60000)) {
    if (r.sample >= r.spp) break;
  }
  assert.equal(r.sample, 4, 'the partial row counted toward the first sweep');
  assert.equal(r.finished, false, 'and the frame is still raw at four samples');
  assert.equal(r.ready, true);
  assert.ok(r.accum.reduce((a, v) => a + v, 0) > sum, 'more light, not a different picture');
  r.dispose();
});

test('a continued frame lifts the per-pixel budget the books were closed at', () => {
  const r = createRender3d({ seed: 5 });
  r.build(base(), { contents: true, lamp: 'studio', frame: 'full' }, { az: 20, el: 12 }, 'final');
  assert.ok(r.counts && r.maxSamples && r.done, 'this tier carries the variance books');
  r.live = true;
  r.base = 2;
  r.spp = 2;
  r.cap = 6;
  r.maxSamples.fill(2);
  // a band retired by the variance rule, which is what a flat wall looks like after twelve sweeps
  for (let p = 0; p < r.w; p++) r.done[p] = 1;
  while (r.tick(60000)) {
    if (r.sample >= r.spp) break;
  }
  const before = Uint16Array.from(r.counts);
  assert.equal(before[5], 0, 'the retired first row took no light at all');
  assert.equal(before[r.w + 5], 2, 'while its neighbour below sampled to the old ceiling');
  assert.ok(r.extend(2), 'and the poster button asks for more light');
  assert.ok(r.done.every((d) => d === 0), 'so the retired pixels are reopened');
  assert.ok(r.maxSamples.every((v) => v === 4), 'and their per-pixel budget moves with the target');
  while (r.tick(60000)) {
    if (r.sample >= r.spp) break;
  }
  let more = 0;
  for (let p = 0; p < before.length; p++) {
    if (r.counts[p] > before[p]) more++;
  }
  assert.ok(more > before.length * 0.5, `the continued frame actually sampled again: ${more} pixels`);
  r.dispose();
});

test('the poster rung is the only size that asks to be continued', () => {
  assert.deepEqual(
    Object.keys(RENDER_SIZES).filter((k) => RENDER_SIZES[k].live),
    ['ultra'],
    'one live tier, the one that takes minutes'
  );
  const u = RENDER_SIZES.ultra;
  assert.ok(u.max > u.spp, `the ceiling must sit above the first target: ${u.max} vs ${u.spp}`);
  assert.ok(u.max <= 48, 'and stay low enough that a forgotten tab cannot bake the laptop all afternoon');
});
