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
import { prepare, mulberry32, paintAccum, materialOf, bumpNormal, denoise, clampFireflies, capSample, bloom, samplePixel, sampleBand, createQmc, sampleVNDF } from '../src/core/trace.js';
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

test('a mirrored plate throws specular light instead of scattering it', () => {
  const m = materialOf({ mat: 'miro4' });
  assert.equal(m.metal, true, 'a mirror is silver on a backing plate');
  assert.ok(m.rough <= 0.05, `a polished plate is flatter than a handle (got ${m.rough})`);
  assert.equal(m.coat, 0, 'there is no varnish over the silvering');
  assert.equal(m.bump, 0, 'nothing textures a mirror but the room it shows');
  assert.ok(m.spec >= 0.9, 'the whole lobe is the reflection');
  // and the field reaches the frame: same seed, same geometry, only the plate changed
  const frame = (back) => {
    const p = base();
    p.modules.forEach((mm) => {
      mm.mat = { ...mm.mat, back };
      mm.open = 95;
    });
    p.global.mat.back = back;
    const r = createRender3d({ seed: 21 });
    r.build(p, { contents: true, lamp: 'studio', strip: true, frame: 'in' }, { az: 8, el: 10 }, 'draft');
    r.spp = 3;
    let guard = 0;
    while (r.tick(6000) && guard++ < 4000) {
      /* */
    }
    assert.equal(r.finished, true, `the ${back} frame completed`);
    return r.accum;
  };
  const mat = frame('mdf3blanc');
  const mir = frame('miro4');
  let bad = 0;
  let moved = 0;
  let peak = 0;
  for (let i = 0; i < mat.length; i++) {
    if (!Number.isFinite(mir[i])) bad++;
    const d = Math.abs(mir[i] - mat[i]);
    if (d > 0.01) moved++;
    if (d > peak) peak = d;
  }
  assert.equal(bad, 0, 'a mirrored frame stays finite through the accumulator');
  assert.ok(moved > mat.length * 0.01, `only ${moved} channels changed — the plate was painted, not traced`);
  assert.ok(peak > 0.05, `the reflection moves the picture by ${peak.toFixed(3)}`);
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

test('a QMC stream repeats itself and still covers the unit interval', () => {
  const a = createQmc();
  const b = createQmc();
  a.reset(17, 23, 4, 31);
  b.reset(17, 23, 4, 31);
  const first = [];
  const second = [];
  for (let i = 0; i < 32; i++) {
    first.push(a.next());
    second.push(b.next());
  }
  assert.deepEqual(first, second, 'the same pixel and sample index must produce the same path');
  assert.ok(first.every((v) => v >= 0 && v < 1), 'and the stream stays in [0,1)');
  const mean = first.reduce((s, v) => s + v, 0) / first.length;
  assert.ok(mean > 0.4 && mean < 0.6, `a low-discrepancy stream centres its spread (${mean})`);
  assert.equal(new Set(first).size, 32, 'the stream is not reusing one jittered value');
  const sorted = [...first].sort((x, y) => x - y);
  let gap = 1;
  for (let i = 1; i < sorted.length; i++) gap = Math.min(gap, sorted[i] - sorted[i - 1]);
  assert.ok(gap > 1e-6, `distinct dimensions remain distinct (closest ${gap})`);
});

test('adaptive books stop a settled pixel without losing its sample count', () => {
  const w = 8;
  const h = 6;
  const pixels = w * h;
  const scene = sceneOf(base(), { contents: false, lamp: 'studio' });
  prepare(scene, { bounces: 2 });
  const cam = cameraFor(scene, { az: 0, el: 10, aspect: w / h });

  const settled = new Float32Array(pixels * 3);
  const counts = new Uint16Array(pixels);
  const done = new Uint8Array(pixels);
  const max = new Uint16Array(pixels).fill(8);
  sampleBand(scene, cam, w, h, 0, h, 0, mulberry32(5), settled, {
    qmc: createQmc(),
    seed: 5,
    counts,
    done,
    maxSamples: max,
    means: new Float32Array(pixels),
    varSum: new Float32Array(pixels),
    minSamples: 1,
    threshold: 1e9,
  });
  assert.ok(Array.from(counts).every((c) => c === 1), 'a settled pixel keeps its real one-sample average');
  assert.ok(Array.from(done).every((c) => c === 1), 'and the book marks it finished');

  const noisy = new Float32Array(pixels * 3);
  const kept = new Uint16Array(pixels);
  const keptDone = new Uint8Array(pixels);
  const opts = { qmc: createQmc(), seed: 5, counts: kept, done: keptDone, maxSamples: max, threshold: 0 };
  for (let s = 0; s < 8; s++) sampleBand(scene, cam, w, h, 0, h, s, mulberry32(6), noisy, opts);
  assert.ok(Array.from(kept).every((c) => c === 8), 'without a variance stop, the base sample budget is complete');
  assert.ok(Array.from(keptDone).every((c) => c === 0), 'and no pixel is retired before its budget');
});

test('per-pixel counts paint exactly the image their averages would paint', () => {
  const w = 5;
  const h = 3;
  const pixels = w * h;
  const counts = Uint16Array.from({ length: pixels }, (_, i) => (i % 4) + 1);
  const sum = new Float32Array(pixels * 3);
  for (let i = 0; i < sum.length; i++) sum[i] = ((i * 13) % 17) * 0.031;
  const avg = Float32Array.from(sum, (v, i) => v / counts[(i / 3) | 0]);
  const a = new Uint8ClampedArray(pixels * 4);
  const b = new Uint8ClampedArray(pixels * 4);
  paintAccum(avg, w, h, a, 1.05);
  paintAccum(sum, w, h, b, 1.05, 1, 0, counts);
  assert.deepEqual(Array.from(a), Array.from(b), 'the adaptive divisor does the averaging in the paint loop');
});

test('the GGX sampler only throws accepted light above the surface', () => {
  const out = [0, 0, 0];
  for (const rough of [0.02, 0.2, 0.5, 0.85]) {
    let accepted = 0;
    for (let k = 0; k < 96; k++) {
      const q = createQmc();
      q.reset(k, rough * 1000, k, 17);
      if (!sampleVNDF(rough, 0, 0, 1, 0, 0, 1, q.next(), q.next(), out)) continue;
      accepted++;
      const len = Math.hypot(out[0], out[1], out[2]);
      assert.ok(Number.isFinite(len) && Math.abs(len - 1) < 1e-6, `a sampled lobe stays a direction (${len})`);
      assert.ok(out[2] > 0, 'no accepted bounce is sent through the back of the board');
    }
    assert.ok(accepted > 36, `the lobe still keeps enough energy (${accepted} of 96)`);
  }
  assert.equal(sampleVNDF(0.01, 0, 0, 1, 0, 0, 1, 0, 0, out), true);
  assert.ok(out[2] > 0.999, 'a polished normal reflection faces back at the lamp');
});

test('the G-buffer protects a facet seam that luminance alone would blur away', () => {
  const w = 48;
  const h = 20;
  const mk = () => {
    const b = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const side = x < (w >> 1) ? 1 : 1.06;
        const o = (y * w + x) * 3;
        /* The grain has to be the same order as the step it is hiding. At ±0.1 the 6% facet edge is
         * the only discontinuity in the frame and any blur keeps it; at ±0.03 the two look identical
         * to a luminance guide, which is the case the G-buffer exists for. */
        b[o] = b[o + 1] = b[o + 2] = side + ((x + y) % 2 ? 0.03 : -0.03);
      }
    }
    return b;
  };
  const frame = (nx, depthFlip) => {
    const normal = new Float32Array(w * h * 3);
    const depth = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const o = p * 3;
        const left = x < (w >> 1);
        normal[o] = left ? 0 : nx;
        normal[o + 1] = 0;
        normal[o + 2] = left ? 1 : Math.sqrt(Math.max(0, 1 - nx * nx));
        depth[p] = left ? 100 : depthFlip ? 190 : 100;
      }
    }
    return { normal, depth };
  };
  const seam = (img) => img[(10 * w + (w >> 1)) * 3] - img[(10 * w + (w >> 1) - 1) * 3];
  const spread = (img, x0, x1) => {
    let n = 0;
    let sum = 0;
    for (let y = 2; y < h - 2; y++) for (let x = x0; x < x1; x++) { n++; sum += img[(y * w + x) * 3]; }
    const mean = sum / n;
    let v = 0;
    for (let y = 2; y < h - 2; y++) for (let x = x0; x < x1; x++) { const d = img[(y * w + x) * 3] - mean; v += d * d; }
    return Math.sqrt(v / n);
  };
  const blind = denoise(mk(), w, h, { iters: 3, strength: 1 });
  const g = frame(0.72, false);
  const guided = denoise(mk(), w, h, { iters: 3, strength: 1, normal: g.normal, depth: g.depth });
  const bs = seam(blind);
  const gs = seam(guided);
  assert.ok(gs > 0.045, `the normal guide let a 6% facet step fall to ${(gs * 100).toFixed(1)}%`);
  assert.ok(bs < 0.03, `luminance alone kept only ${(bs * 100).toFixed(1)}% of the step, so the guide has work to do`);
  assert.ok(spread(guided, 4, 18) < 0.004, `the panel itself kept ${spread(guided, 4, 18).toFixed(3)} of grain`);
  const d = frame(0, true);
  const byDepth = denoise(mk(), w, h, { iters: 3, strength: 1, normal: d.normal, depth: d.depth });
  assert.ok(seam(byDepth) > 0.045, 'a nearer face is not blended into the wall behind it at the same brightness');
  for (let i = 0; i < guided.length; i += 97) assert.ok(Number.isFinite(guided[i]));
});

test('an albedo guide keeps a dark object on a bright face out of the blur', () => {
  const w = 48;
  const h = 20;
  const pull = (x, y) => x >= 22 && x < 26 && y >= 4 && y < 16;
  const mk = () => {
    const b = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 3;
        b[o] = b[o + 1] = b[o + 2] = (pull(x, y) ? 0.25 : 0.6) + ((x + y) % 2 ? 0.03 : -0.03);
      }
    }
    return b;
  };
  /* The case normal and depth cannot see: a metal pull standing half a unit proud of a door board. Both
   * faces look straight at the camera, the depth term barely moves, and a shared sample budget gives the
   * two areas the same σ, so the variance window opens the same way on both. Only the albedo knows one
   * is anodised aluminium and the other is painted board. */
  const guides = () => {
    const normal = new Float32Array(w * h * 3);
    const depth = new Float32Array(w * h);
    const albedo = new Float32Array(w * h * 3);
    const noise = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const o = p * 3;
        const dark = pull(x, y);
        normal[o] = 0;
        normal[o + 1] = 0;
        normal[o + 2] = 1;
        depth[p] = dark ? 99.5 : 100;
        albedo[o] = dark ? 0.12 : 0.72;
        albedo[o + 1] = dark ? 0.12 : 0.7;
        albedo[o + 2] = dark ? 0.13 : 0.68;
        noise[p] = 0.12;
      }
    }
    return { normal, depth, albedo, noise };
  };
  const mean = (img, x0, x1, y0, y1) => {
    let n = 0;
    let sum = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { n++; sum += img[(y * w + x) * 3]; }
    return sum / n;
  };
  const spread = (img, x0, x1, y0, y1) => {
    const m = mean(img, x0, x1, y0, y1);
    let n = 0;
    let v = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { n++; const d = img[(y * w + x) * 3] - m; v += d * d; }
    return Math.sqrt(v / n);
  };
  /* Inside the pull over the panel that stands behind it: 0.417 is untouched contrast, 1 is a handle
   * gone the colour of the door. */
  const contrast = (img) => mean(img, 22, 26, 4, 16) / mean(img, 4, 16, 4, 16);
  const seam = (img) => img[(10 * w + 22) * 3] - img[(10 * w + 21) * 3];
  const g = guides();
  /* The widening is deliberately the worst one the driver can ask for — the window is at its cap on
   * every pixel of this frame, so whatever protects the pull has to be a shape term. */
  const base = { iters: 3, strength: 1, normal: g.normal, depth: g.depth, noise: g.noise, noiseGain: 8, noiseCap: 3 };
  const raw = contrast(mk());
  assert.ok(raw < 0.43, `the frame is a dark bar on a bright board (${raw.toFixed(3)})`);
  const held = denoise(mk(), w, h, { ...base, albedo: g.albedo });
  const washed = denoise(mk(), w, h, base);
  assert.ok(contrast(held) < 0.45, `the albedo guide left the pull at ${contrast(held).toFixed(3)} of its board`);
  assert.ok(contrast(held) < raw + 0.02, 'and barely moved it off the traced value');
  assert.ok(contrast(washed) > 0.5, `without it the pull reads as door: ${contrast(washed).toFixed(3)}`);
  assert.ok(contrast(washed) > contrast(held) * 1.15,
    `the same call minus the albedo washed ${((contrast(washed) / contrast(held) - 1) * 100).toFixed(0)}% further into the board`);
  assert.ok(Math.abs(seam(held)) > 0.32, `the silhouette edge holds ${(Math.abs(seam(held)) * 100).toFixed(0)}% of its step`);
  assert.ok(Math.abs(seam(washed)) * 0.85 < Math.abs(seam(held)), 'the luminance guide alone softens that edge');
  // the third guide must not freeze anything: inside its own albedo the blur is untouched
  assert.ok(spread(held, 23, 25, 8, 12) < 0.005, `the pull still lost its grain (${spread(held, 23, 25, 8, 12).toFixed(4)})`);
  assert.ok(spread(held, 4, 16, 4, 16) < 0.005, 'and so did the board behind it');
  for (let i = 0; i < held.length; i += 97) assert.ok(Number.isFinite(held[i]));
});

test('a capped variance window cannot turn the filter into a smudge', () => {
  const w = 48;
  const h = 20;
  const mk = () => {
    const b = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        /* A three-pixel chant groove and a panel still shaking hard between samples — grain of the same
         * order as the feature, which is the only frame where the cap shows up at all. */
        const v = x >= 22 && x < 25 ? 0.05 : 0.5;
        const o = (y * w + x) * 3;
        b[o] = b[o + 1] = b[o + 2] = v + (((x * 7 + y * 13) % 5) - 2) * 0.18;
      }
    }
    return b;
  };
  const normal = new Float32Array(w * h * 3);
  const depth = new Float32Array(w * h);
  const noise = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) {
    normal[p * 3 + 2] = 1;
    depth[p] = 100;
    noise[p] = 0.6;
  }
  const run = (cap) => denoise(mk(), w, h, { iters: 3, strength: 1, normal, depth, noise, noiseCap: cap });
  const spread = (img) => {
    let n = 0;
    let sum = 0;
    for (let y = 3; y < 17; y++) for (let x = 30; x < 46; x++) { n++; sum += img[(y * w + x) * 3]; }
    const m = sum / n;
    let v = 0;
    for (let y = 3; y < 17; y++) for (let x = 30; x < 46; x++) { const d = img[(y * w + x) * 3] - m; v += d * d; }
    return Math.sqrt(v / n);
  };
  const groove = (img) => {
    let a = 0;
    let b = 0;
    for (let y = 6; y < 14; y++) {
      a += img[(y * w + 23) * 3];
      b += img[(y * w + 30) * 3];
    }
    return a / b;
  };
  const held = run(3);
  const smudge = run(40);
  const was = spread(mk());
  assert.ok(was > 0.2, `the panel starts filthy (${was.toFixed(3)})`);
  assert.ok(spread(held) < was * 0.7, `the capped window still cleans the panel, to ${spread(held).toFixed(3)}`);
  assert.ok(spread(smudge) * 8 < spread(held), `the uncapped window smoothed to ${spread(smudge).toFixed(4)} — a flat sheet, not a board`);
  assert.ok(groove(mk()) < 0.15, 'the groove starts dark');
  assert.ok(groove(held) < 0.4, `the capped window leaves it a line (${groove(held).toFixed(3)})`);
  assert.ok(groove(smudge) > 0.55, `the uncapped window filled it in (${groove(smudge).toFixed(3)})`);
  assert.ok(groove(smudge) > groove(held) * 1.6, 'extra smoothing is bought with the detail the shop asked for');
  for (let i = 0; i < smudge.length; i += 97) assert.ok(Number.isFinite(smudge[i]));
});

/* The poster tier is 8.3 M pixels and cannot carry 99 MB of G-buffer, so its albedo guide lives on a
 * 2×2 grid. These three tests are the whole argument for that design: a wide luma window is the only
 * thing that cleans a 12-sample frame, and it is only safe because the guide says which neighbours are
 * the same face. */
const panelScene = () => {
  const w = 96;
  const h = 48;
  const rnd = (x, y) => (((x * 73856093) ^ (y * 19349663)) % 1000) / 1000;
  const mk = () => {
    const b = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = x >= 30 && x < 34 ? 0.05 : 0.5 + (rnd(x, y) - 0.5) * 0.2;
        const o = (y * w + x) * 3;
        b[o] = b[o + 1] = b[o + 2] = v;
      }
    }
    return b;
  };
  const alb = (scale) => {
    const aw = Math.ceil(w / scale);
    const ah = Math.ceil(h / scale);
    const a = new Float32Array(aw * ah * 3);
    for (let y = 0; y < ah; y++) {
      for (let x = 0; x < aw; x++) {
        /* the cell centre is what a coarse capture sees */
        const cx = Math.min(w - 1, x * scale + (scale >> 1));
        const dark = cx >= 30 && cx < 34;
        const o = (y * aw + x) * 3;
        a[o] = a[o + 1] = a[o + 2] = dark ? 0.05 : 0.8;
      }
    }
    return a;
  };
  const spread = (img) => {
    let n = 0;
    let s = 0;
    for (let y = 4; y < 44; y++) for (let x = 60; x < 92; x++) { n++; s += img[(y * w + x) * 3]; }
    const m = s / n;
    let v = 0;
    for (let y = 4; y < 44; y++) for (let x = 60; x < 92; x++) { const d = img[(y * w + x) * 3] - m; v += d * d; }
    return Math.sqrt(v / n);
  };
  const groove = (img) => {
    let a = 0;
    let b = 0;
    for (let y = 8; y < 40; y++) {
      for (let x = 30; x < 34; x++) a += img[(y * w + x) * 3];
      for (let x = 60; x < 92; x++) b += img[(y * w + x) * 3];
    }
    return a / b;
  };
  return { w, h, mk, alb, spread, groove };
};

test('a wide luma window is only safe because the albedo guide is there', () => {
  const { w, h, mk, alb, spread, groove } = panelScene();
  const was = spread(mk());
  const tight = denoise(mk(), w, h, { iters: 3, strength: 1, albedo: alb(1) });
  const wide = denoise(mk(), w, h, { iters: 3, strength: 1, edge: 0.2, albedo: alb(1) });
  const blind = denoise(mk(), w, h, { iters: 3, strength: 1, edge: 0.2 });
  assert.ok(was > 0.07, `the poster panel starts filthy (${was.toFixed(4)})`);
  assert.ok(spread(wide) < spread(tight) * 0.85,
    `the window the 4K tier needs actually cleans: ${spread(tight).toFixed(4)} → ${spread(wide).toFixed(4)}`);
  assert.ok(groove(wide) < groove(tight) * 1.25,
    `and the chant line survives it (${groove(tight).toFixed(3)} → ${groove(wide).toFixed(3)})`);
  assert.ok(groove(blind) > groove(wide) * 1.6,
    `without the guide the same window fills the line in (${groove(wide).toFixed(3)} → ${groove(blind).toFixed(3)})`);
});

test('a guide captured on a 2×2 grid protects the edge as well as a full-res one', () => {
  const { w, h, mk, alb, spread, groove } = panelScene();
  const fine = denoise(mk(), w, h, { iters: 3, strength: 1, edge: 0.2, albedo: alb(1) });
  const coarse = denoise(mk(), w, h, { iters: 3, strength: 1, edge: 0.2, albedo: alb(2), albedoScale: 2 });
  const raw = groove(mk());
  assert.ok(Math.abs(spread(coarse) - spread(fine)) < 0.004,
    `quarter the memory, same cleanup (${spread(fine).toFixed(4)} vs ${spread(coarse).toFixed(4)})`);
  assert.ok(groove(coarse) < raw * 2, `the quarter-res guide still sees the groove (${groove(coarse).toFixed(3)})`);
  assert.ok(groove(coarse) < groove(denoise(mk(), w, h, { iters: 3, strength: 1, edge: 0.2 })) * 0.6,
    'and it is the guide doing the work, not the resolution');
});

test('the poster tier carries a coarse albedo and nothing else', () => {
  const p = base();
  const view = { contents: true, lamp: 'studio', strip: true, frame: 'full' };
  const cam = { az: 25, el: 11, dof: 0.6 };
  const ultra = createRender3d({ seed: 7 }).build(p, view, cam, 'ultra');
  const final = createRender3d({ seed: 7 }).build(p, view, cam, 'final');
  const cells = Math.ceil(3840 / 2) * Math.ceil(2160 / 2) * 3;
  assert.equal(ultra.gscale, 2, 'the 4K albedo is one value per 2×2 block');
  assert.equal(ultra.galbedo.length, cells, `which is ${cells} floats, not the 24.9 M a full grid would be`);
  assert.equal(ultra.gnormal, null, 'no normal on the poster: it would be 99 MB more');
  assert.equal(ultra.gdepth, null, 'no depth either');
  assert.equal(ultra.post.edge, 0.2, 'the tier that is starved of samples gets the wider window');
  assert.equal(final.gscale, 1, 'the print tier keeps its guides pixel-exact');
  assert.equal(final.galbedo.length, 960 * 640 * 3);
  assert.ok(final.gnormal && final.gdepth, 'and it can afford all three');
  assert.equal(final.post.edge, 0.055, 'which is what the default was always tuned for');
  assert.equal(RENDER_SIZES.draft.post, false, 'a مسودة is never denoised, wide window or not');
  ultra.dispose();
  final.dispose();
});

test('the coarse albedo grid collects exactly the pixels it covers', () => {
  const w = 16;
  const h = 12;
  const pixels = w * h;
  const scene = sceneOf(base(), { contents: false, lamp: 'studio' });
  prepare(scene, { bounces: 2 });
  const cam = cameraFor(scene, { az: 0, el: 10, aspect: w / h });
  const S = 4;
  const fine = new Float32Array(pixels * 3);
  const coarse = new Float32Array((w / 2) * (h / 2) * 3);
  for (let s = 0; s < S; s++) {
    const acc = () => new Float32Array(pixels * 3);
    sampleBand(scene, cam, w, h, 0, h, s, mulberry32(9), acc(), { seed: 9, albedo: fine });
    sampleBand(scene, cam, w, h, 0, h, s, mulberry32(9), acc(), { seed: 9, albedo: coarse, albedoScale: 2 });
  }
  let checked = 0;
  for (let cy = 0; cy < h / 2; cy++) {
    for (let cx = 0; cx < w / 2; cx++) {
      const co = (cy * (w / 2) + cx) * 3;
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) sum += fine[((cy * 2 + dy) * w + (cx * 2 + dx)) * 3 + ch];
        }
        assert.ok(Math.abs(coarse[co + ch] - sum) < 1e-4, `cell ${cx},${cy} ch${ch}: ${coarse[co + ch]} vs ${sum}`);
        checked++;
      }
    }
  }
  assert.equal(checked, (w / 2) * (h / 2) * 3, 'no cell left unwritten');
  const cellMean = coarse[0] / (S * 4);
  assert.ok(cellMean >= 0 && cellMean <= 1.0001, `the driver's divisor lands an albedo in [0,1], got ${cellMean}`);
});

/* The ceiling a single sample may carry, taken from the samples the same pixel already holds. */
test('a spike is folded into its own pixel, a highlight is left alone', () => {
  const flat = new Float32Array([0.9, 0.9, 0.9]);
  const bright = new Float32Array([4.8, 4.8, 4.8]);
  const spike = [2.5, 2.0, 1.5];
  const before = spike[0] / spike[1];
  capSample(flat, 0, 3, spike);
  const luma = spike[0] * 0.2126 + spike[1] * 0.7152 + spike[2] * 0.0722;
  assert.ok(luma <= 0.42 + 2.4 * 0.3 + 1e-9, `folded under its ceiling, got ${luma}`);
  assert.ok(Math.abs(spike[0] / spike[1] - before) < 1e-12, 'the three channels share one factor: a clamp must not tint');
  const kept = [1.0, 0.8, 0.6];
  const copy = kept.slice();
  capSample(flat, 0, 3, copy);
  assert.deepEqual(copy, kept, 'a sample inside the ceiling is not touched at all');
  const lamp = [3.6, 3.6, 3.6];
  capSample(bright, 0, 3, lamp);
  assert.equal(lamp[0], 3.6, 'a pixel whose own mean is bright keeps every sample it traced');
  const first = [6.2, 5.0, 4.0];
  capSample(new Float32Array(3), 0, 0, first);
  assert.ok(first[0] < 6.2, 'a lone sample is measured against the frame p99, not against nothing');
  const soft = [1.6, 1.5, 1.4];
  capSample(new Float32Array(3), 0, 0, soft);
  assert.deepEqual(soft, [1.6, 1.5, 1.4], 'the first sample of a real highlight still gets drawn');
});

test('the band loop clamps by default and stops when asked', () => {
  const scene = sceneOf(base(), { contents: true, lamp: 'studio' });
  prepare(scene, { bounces: 2 });
  const cam = cameraFor(scene, { az: 24, el: 12, aspect: 1.4 });
  const w = 14;
  const h = 10;
  const run = (clamp) => {
    const accum = new Float32Array(w * h * 3);
    for (let s = 0; s < 4; s++) {
      sampleBand(scene, cam, w, h, 0, h, s, mulberry32(7), accum, { seed: 7, clamp });
    }
    return accum;
  };
  const off = run(false);
  const on = run(true);
  assert.ok(on.every((v) => Number.isFinite(v) && v >= 0), 'no NaN and no negative light');
  let lower = 0;
  for (let p = 0; p < w * h * 3; p++) if (on[p] < off[p] - 1e-9) lower++;
  assert.ok(lower > 0, 'the ceiling actually reaches the accumulator');
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const drift = sum(on) / sum(off);
  assert.ok(drift > 0.9 && drift <= 1.0001, `the frame keeps its light: ${drift.toFixed(4)}`);
});
