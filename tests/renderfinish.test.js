/* The photographic finish: micro-relief, a lens, and the two post passes.
 *
 * These are the parts of the render that can silently destroy an image. A frame is only as
 * trustworthy as its worst pixel: one undefined field in a material produced Infinity × 0 = NaN in
 * the varnish term, and a filter then carried that NaN to every pixel inside its radius — half a
 * finished 4K frame went black with no error raised anywhere. So the tests below are mostly about
 * what a filter must NOT do. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone } from '../src/core/model.js';
import { BOARDS } from '../src/core/materials.js';
import { sceneOf, cameraFor } from '../src/core/scene.js';
import { prepare, mulberry32, paintAccum, materialOf, bumpNormal, denoise, clampFireflies, bloom, samplePixel } from '../src/core/trace.js';
import { RENDER_SIZES, createRender3d } from '../src/core/render3d.js';

const base = () => clone(defaultProject());

test('no pixel of a rendered frame is ever NaN, metal included', () => {
  const p = base();
  p.global.doorType = 'hinged';
  p.modules[0].open = 40;
  p.modules[1].rows.push({ type: 'shoe', h: 20, qty: 2 });
  const r = createRender3d({ seed: 11 });
  r.build(p, { contents: true, lamp: 'studio', strip: true, frame: 'in' }, { az: 18, el: 14, dof: 0.6, glow: true, smooth: true }, 'draft');
  r.spp = 3;
  let guard = 0;
  while (r.tick(2000) && guard++ < 4000) {
    /* */
  }
  assert.equal(r.finished, true, 'the frame completed');
  let bad = 0;
  for (let i = 0; i < r.accum.length; i++) if (!Number.isFinite(r.accum[i])) bad++;
  assert.equal(bad, 0, `${bad} non-finite channels after bloom + denoise`);
  const handles = r.scene.prims.filter((q) => q.part === 'handle' || q.part === 'pull');
  assert.ok(handles.length > 0, 'the scene actually contains the metal the bug was in');
});

test('paintAccum divides while it paints, so no 100 MB copy is needed', () => {
  const w = 6;
  const h = 4;
  const sum = new Float32Array(w * h * 3);
  for (let i = 0; i < sum.length; i++) sum[i] = (i % 11) * 0.31;
  const a = new Uint8ClampedArray(w * h * 4);
  const b = new Uint8ClampedArray(w * h * 4);
  const avg = Float32Array.from(sum, (v) => v / 4);
  paintAccum(avg, w, h, b, 1.05);
  paintAccum(sum, w, h, a, 1.05, 0.25);
  assert.deepEqual(Array.from(a), Array.from(b), 'invN paints exactly what a pre-divided frame paints');
});

test('the vignette pulls the corners down and leaves the centre alone', () => {
  const w = 21;
  const h = 21;
  const flat = new Float32Array(w * h * 3).fill(0.5);
  const data = new Uint8ClampedArray(w * h * 4);
  paintAccum(flat, w, h, data, 1, 1, 0);
  const centre = ((w * h) >> 1) * 4;
  const mid = data[centre];
  paintAccum(flat, w, h, data, 1, 1, 0.5);
  assert.equal(data[centre], mid, 'a flat field keeps its centre brightness');
  assert.ok(data[0] < mid, 'the corner falls off like a real lens');
  assert.ok(data[(w * h - 1) * 4] < mid, 'and so does the opposite corner');
});

test('the denoiser flattens grain but keeps a hard edge', () => {
  const w = 40;
  const h = 20;
  const mk = () => {
    const b = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const side = x < w / 2 ? 0.22 : 0.9;
        const grain = ((x * 7 + y * 13) % 5) * 0.012;
        const o = (y * w + x) * 3;
        b[o] = b[o + 1] = b[o + 2] = side + grain;
      }
    }
    return b;
  };
  /* Grain is the spread INSIDE a patch that is supposed to be flat, not the distance to a remembered
   * value: the pattern here sits above 0.22 on average, so a perfectly clean frame would still measure
   * 0.024 against the base and the test would never see the filter work. */
  const grain = (b) => {
    let n = 0;
    let sum = 0;
    for (let y = 2; y < 18; y++) for (let x = 2; x < 18; x++) { n++; sum += b[(y * w + x) * 3]; }
    const mean = sum / n;
    let varr = 0;
    for (let y = 2; y < 18; y++) for (let x = 2; x < 18; x++) { const dv = b[(y * w + x) * 3] - mean; varr += dv * dv; }
    return Math.sqrt(varr / n);
  };
  const before = grain(mk());
  assert.ok(before > 0.008, 'the test frame really is noisy');
  const out = denoise(mk(), w, h, { iters: 3 });
  const after = grain(out);
  assert.ok(after < before * 0.5, `grain only fell to ${((100 * after) / before).toFixed(0)}%`);
  const edge = (19 * w + (w >> 1) - 1) * 3;
  assert.ok(out[edge] < 0.35 && out[edge + 3] > 0.75, 'both sides stayed on their own side of the boundary');
  for (let i = 0; i < out.length; i += 91) assert.ok(Number.isFinite(out[i]));
});

test('a firefly is a grain, a chant line is not', () => {
  /* Found in a 4K frame at four samples: the panels were covered in single white dots, and turning the
   * denoiser up made them worse-looking, not better. The àrous pass protects discontinuities, and an
   * isolated spike IS a discontinuity, so the filter was faithfully preserving the artefact. The fix is
   * the outlier pre-pass — which means the contract is asymmetric: spikes go, thin real features stay. */
  const w = 40;
  const h = 20;
  const ground = 0.3;
  /* Spaced on a 3×4 lattice: two spikes inside each other's 3×3 ring would be genuine ambiguity — the
   * filter is allowed to distrust an isolated value, not a cluster of them. */
  const spot = (i) => (2 + (((i / 8) | 0) * 4)) * w + (3 + ((i % 8) * 3));
  const mk = () => {
    const b = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) b[i * 3] = b[i * 3 + 1] = b[i * 3 + 2] = ground;
    for (let i = 0; i < 20; i++) {
      const o = spot(i) * 3;
      b[o] = b[o + 1] = b[o + 2] = 3;
    }
    for (let y = 0; y < h; y++) {
      const o = (y * w + 32) * 3;
      b[o] = b[o + 1] = b[o + 2] = 1.2;
    }
    return b;
  };
  const spikes = [];
  for (let i = 0; i < 20; i++) spikes.push(spot(i));
  const out = clampFireflies(mk(), w, h);
  for (const p of spikes) assert.ok(out[p * 3] < ground * 1.5, `the grain at ${p} survived at ${out[p * 3]}`);
  // Float32Array stores 1.2 as 1.19999997, so an exact comparison against a double literal fails on a
  // pixel the filter never touched. Tolerances, everywhere.
  for (let y = 4; y < 16; y++) assert.ok(Math.abs(out[(y * w + 32) * 3] - 1.2) < 1e-6, 'a one-pixel-wide feature is detail, not an outlier');
  assert.ok(Math.abs(out[(9 * w + 9) * 3] - ground) < 1e-6, 'flat ground is left alone');
  const whole = denoise(mk(), w, h, { iters: 2 });
  for (const p of spikes) assert.ok(whole[p * 3] < ground * 1.6, 'denoise() runs the clamp, not only the blur');
});

test('bloom spills a strip light onto its neighbour without re-exposing the frame', () => {
  const w = 40;
  const h = 20;
  const b = new Float32Array(w * h * 3);
  for (let x = 18; x < 22; x++) {
    for (let y = 8; y < 12; y++) {
      const o = (y * w + x) * 3;
      b[o] = b[o + 1] = b[o + 2] = 1.6;
    }
  }
  const far = (3 * w + 3) * 3;
  const near = (9 * w + 15) * 3;
  const wasNear = b[near];
  bloom(b, w, h, { strength: 0.5, step: 4, threshold: 0.6 });
  /* A glow blurred through a 40-pixel frame does reach the corner; what it must not do is reach it as
   * anything like its source. The contract is a fringe, so the far pixel stays a few percent of the
   * highlight and a small fraction of the board that actually sits beside the lamp. */
  assert.ok(b[far] < 0.05, `the far corner keeps its dark (${b[far]})`);
  assert.ok(b[far] * 6 < b[near], 'the spill falls off away from the strip');
  assert.ok(b[near] > wasNear, `the board beside the strip catches its light (${wasNear} → ${b[near]})`);
  let s = 0;
  for (let i = 0; i < b.length; i++) {
    assert.ok(Number.isFinite(b[i]));
    s += b[i];
  }
  assert.ok(s < 1.6 * 16 * 3 * 2.5, 'the glow stays a fringe, not a second exposure');
});

test('a lens opens the frame: the rail holds, the distance blurs', () => {
  const p = base();
  const scene = sceneOf(p, { contents: true, lamp: 'studio', strip: true });
  prepare(scene, { bounces: 2, exposure: 1.05 });
  const w = 40;
  const h = 30;
  const pin = cameraFor(scene, { az: 0, el: 12, aspect: w / h });
  assert.equal(pin.aperture, 0, 'no depth-of-field request means a pinhole');
  const lens = cameraFor(scene, { az: 0, el: 12, aspect: w / h, dof: 1 });
  assert.ok(lens.aperture > 0.5 && lens.aperture < 14, `an f/2-ish opening at this distance: ${lens.aperture.toFixed(2)}`);
  const fd = Math.hypot(scene.focus[0] - lens.pos[0], scene.focus[1] - lens.pos[1], scene.focus[2] - lens.pos[2]);
  assert.ok(Math.abs(lens.focusDist - fd) < 1e-6, 'the focus plane is the hanging rail, not the camera target');
  const o = [0, 0, 0];
  const c = [0, 0, 0];
  let moved = 0;
  for (let k = 0; k < 24; k++) {
    samplePixel(scene, pin, 12 + (k % 5), 20 + (k % 3), w, h, k, mulberry32(31 + k), o);
    samplePixel(scene, lens, 12 + (k % 5), 20 + (k % 3), w, h, k, mulberry32(31 + k), c);
    if (Math.abs(o[0] - c[0]) > 1e-4) moved++;
  }
  assert.ok(moved > 10, 'the background genuinely defocused');
  let sharp = 0;
  for (let k = 0; k < 24; k++) {
    samplePixel(scene, lens, 20 + (k % 4), 12 + (k % 4), w, h, k, mulberry32(77 + k), c);
    if (Number.isFinite(c[0])) sharp++;
  }
  assert.equal(sharp, 24, 'a lens cannot produce a pixel that is not a number');
});

test('micro-relief bends the shading normal without ever turning a face around', () => {
  const s = sceneOf(base(), { contents: true });
  prepare(s, { bounces: 2 });
  const side = s.prims.find((q) => q.part === 'side');
  const mat = materialOf(side);
  assert.ok(mat.bump > 0, 'a melamine side still gets a pressed-foil relief');
  const out = [0, 0, 0];
  let worst = 1;
  for (let i = 0; i < 120; i++) {
    bumpNormal(side, mat, 2 + i * 0.47, 4 + (i % 9) * 7.3, 1 + (i % 5) * 1.7, 0, 0, 1, out, 1);
    const len = Math.hypot(out[0], out[1], out[2]);
    assert.ok(Math.abs(len - 1) < 1e-6, `the perturbed normal stopped being a direction: ${len}`);
    worst = Math.min(worst, out[2]);
  }
  assert.ok(worst > 0.04, 'no face was turned away from the viewer by the grain');
  const flat = bumpNormal(side, { bump: 0 }, 3, 3, 3, 0, 0, 1, out, 1);
  assert.deepEqual(Array.from(flat), [0, 0, 1], 'bump 0 is the geometric normal, untouched');
});

test('only a lacquered board gets a varnish lobe', () => {
  const laqu = Object.keys(BOARDS).find((k) => {
    const L = BOARDS[k].look || {};
    return (L.sheen == null ? 0.25 : L.sheen) >= 0.6;
  });
  assert.ok(laqu, 'the catalogue still sells a brillant finish');
  assert.ok(materialOf({ mat: laqu }).coat > 0.2, `${laqu} is varnished`);
  assert.equal(materialOf({ mat: 'blanc18' }).coat, 0, 'a matte panel has no film to reflect');
  assert.equal(materialOf({ tone: '#c3c8cd', metal: 1 }).coat, 0, 'a metal tone carries the field the maths multiplies by');
  assert.ok(materialOf({ tone: '#8a5a4a', cloth: 1, fabric: 'satin' }).sheen > 0.6, 'satin keeps its fibre sheen');
});

test('the shop sees handles on the drawers and leather on the shoes', () => {
  const p = base();
  p.modules.forEach((m) => {
    if (!m.rows.some((r) => r.type === 'drawer')) m.rows.push({ type: 'drawer', h: 18, qty: 3 });
  });
  const s = sceneOf(p, { contents: true });
  const fronts = s.prims.filter((q) => q.part === 'front');
  const pulls = s.prims.filter((q) => q.part === 'pull');
  assert.ok(fronts.length >= 3, 'the project has drawer fronts');
  assert.ok(pulls.length >= fronts.length, `${pulls.length} pull parts for ${fronts.length} fronts`);
  assert.ok(pulls.every((q) => q.metal), 'a pull is hardware, not painted board');
  /* World z is −engine z, so the outside of the wardrobe is the LARGER z: a pull that belongs to a
   * front has to start where that front ends, or it is a decoration buried inside a board. */
  const pull = pulls[0];
  const home = fronts.find((f) => pull.c[0] > f.aabb[0] && pull.c[0] < f.aabb[3]
    && pull.c[1] > f.aabb[1] && pull.c[1] < f.aabb[4]);
  assert.ok(home, 'every pull sits on a front that contains it');
  assert.ok(pull.aabb[4] >= home.aabb[5], 'and stands proud of the panel, not inside it');
  const shoe = s.prims.filter((q) => q.fabric === 'leather');
  const sole = s.prims.filter((q) => q.fabric === null && q.tone === '#1d1d21');
  assert.ok(shoe.length > 0, 'a shoe in the plan is drawn as leather');
  assert.ok(sole.length > 0, 'and gets a rubber sole darker than its upper');
});

test('a 4K tick stays inside its budget instead of freezing the tab', () => {
  const p = base();
  const r = createRender3d({ seed: 3 });
  r.build(p, { contents: true, lamp: 'studio', strip: true, frame: 'full' }, { az: 20, el: 10 }, 'ultra');
  const band = Math.max(2, Math.round(r.h / 14));
  const t0 = Date.now();
  r.tick(16);
  const ms = Date.now() - t0;
  /* The band was a fourteenth of the height, which at 3840 px is three seconds of tracing per slice:
   * the page stopped answering clicks and the shop called it a crash. One slice must be a ROW, and a
   * row must be roughly the budget — so a tick may not walk a whole band, and may not run away either
   * (the loop is allowed one overlong row, never two). */
  assert.ok(r.y >= 1, 'the tick traced something');
  assert.ok(r.y <= 2, `one 16 ms tick walked ${r.y} rows of a ${band}-row band at ${r.w} px wide`);
  assert.equal(r.sample, 0, 'a sample is not finished mid-band');
  assert.ok(ms < 2000, `the tick took ${ms} ms`);
  assert.ok(r.eta() === 0, 'no estimate is honest before the first percent');
  r.dispose();
});

test('a hamper is rattan and a closed box carries a label', () => {
  // fill < 1 is what leaves room for the seeded prop list to choose a basket instead of a fold stack
  const p = base();
  p.modules.forEach((m) => { m.rows = [{ type: 'shelf', h: 34, qty: 1, fill: 0.4 }]; });
  const s = sceneOf(p, { contents: true, seed: 'b1' });
  const woven = s.prims.filter((q) => q.fabric === 'wicker');
  assert.ok(woven.length >= 8, `${woven.length} rattan parts: body, four rim bands, two handles`);
  assert.ok(woven.every((q) => q.cloth), 'rattan shades as cloth, never as board');
  assert.equal(s.prims.filter((q) => q.fabric === 'wool' && q.prop === woven[0].prop).length, 0,
    'a basket is no longer dressed as a jumper');
  const xs0 = Math.min(...woven.map((q) => q.aabb[0]));
  const xs1 = Math.max(...woven.map((q) => q.aabb[3]));
  const widest = Math.max(...woven.map((q) => q.aabb[3] - q.aabb[0]));
  assert.ok(xs1 - xs0 - widest > 0.4, 'two handles frame the basket');
  assert.ok(xs1 - xs0 - widest < 5, `handles add ${(xs1 - xs0 - widest).toFixed(1)} cm, not a new silhouette`);
  // and nothing of it crosses the panel it stands next to
  const walls = s.prims.filter((q) => q.part === 'side' || q.part === 'upright');
  woven.forEach((b) => {
    walls.forEach((wl) => {
      const ox = b.aabb[0] < wl.aabb[3] - 0.05 && b.aabb[3] > wl.aabb[0] + 0.05;
      const oy = b.aabb[1] < wl.aabb[4] - 0.05 && b.aabb[4] > wl.aabb[1] + 0.05;
      const oz = b.aabb[2] < wl.aabb[5] - 0.05 && b.aabb[5] > wl.aabb[2] + 0.05;
      assert.ok(!(ox && oy && oz), 'wicker stays out of the carcass panel');
    });
  });

  const q = base();
  q.modules.forEach((m) => { m.rows = [{ type: 'reserve', h: 46, qty: 1 }]; });
  const rs = sceneOf(q, { contents: true, seed: 'r0' });
  const labels = rs.prims.filter((x) => x.part === 'label');
  assert.ok(labels.length > 0, 'a closed reserve box gets a paper label');
  const label = labels[0];
  const body = rs.prims.filter((x) => x.part === 'box' && x.prop === label.prop);
  assert.ok(body.length > 0, 'and the box it is stuck on');
  assert.ok(label.aabb[4] > Math.max(...body.map((x) => x.aabb[5])), 'the label sits proud of the front wall');
  assert.ok(rs.prims.some((x) => x.part === 'gap' && x.prop === label.prop), 'with a seam under the lid');
});

test('the finish belongs to the tier, not to the checkbox', () => {
  /* A draft with the boxes left ticked came back as fog: a bright pass run over eight samples per
   * pixel spreads every grain spike into its neighbours, and the shop reads that as a broken render.
   * The switches may clear a pass, never force one onto a size that is meant to stay raw. */
  const p = base();
  const view = { contents: true, lamp: 'studio', strip: true, frame: 'full' };
  const cam = { az: 25, el: 11, glow: true, smooth: true };
  const draft = createRender3d({}).build(p, view, cam, 'draft').post;
  assert.equal(draft.bloom, false, 'no halo on a مسودة');
  assert.equal(draft.denoise, false, 'no smoothing on a مسودة');
  assert.equal(draft.vignette, 0, 'and no lens falloff either');
  const shot = createRender3d({}).build(p, view, cam, 'final').post;
  assert.equal(shot.bloom, true, 'the photographic tiers still take the finish');
  assert.equal(shot.denoise, true);
  const cleared = createRender3d({}).build(p, view, { ...cam, glow: false }, 'ultra').post;
  assert.equal(cleared.bloom, false, 'a box the shop cleared is respected');
  assert.equal(cleared.denoise, true);
});
