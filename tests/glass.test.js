/* The vitre8 lobe · §3 «زجاج: transmission مع IOR 1.5 ووجهين».
 *
 * A pane is the first material in this kernel that a ray goes *through*, so the tests are about the two
 * faces and the accounting between them: Snell in, Snell out, Fresnel paid at each interface, the
 * absorption over the centimetres spent inside, and — past the critical angle — nothing leaving at all.
 * The other thing they protect is the shop's other projects: a scene without a pane must not enter this
 * code at all, because that is what keeps the twelve delivered golden frames bit-identical. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone } from '../src/core/model.js';
import { sceneOf } from '../src/core/scene.js';
import { createRender3d } from '../src/core/render3d.js';
import { prepare, materialOf, intersect, shadowTint, refractDir, fresnelDielectric, GLASS_IOR, GLASS_ABSORB, mulberry32 } from '../src/core/trace.js';

const base = () => clone(defaultProject());
const glazed = () => {
  const p = base();
  p.modules.forEach((m) => m.rows.forEach((r) => {
    if (r.type === 'shelf') r.mat = 'vitre8';
  }));
  return p;
};
const sceneWith = (p) => {
  const s = sceneOf(p, { contents: false, lamp: 'studio', frame: 'full' });
  prepare(s, { bounces: 3 });
  return s;
};

test('a pane is a dielectric with two faces, not a pale board', () => {
  const g = materialOf({ mat: 'vitre8' });
  assert.equal(g.transmit, 1, 'the lobe is switched on for glass alone');
  assert.ok(!g.metal, 'glass is not a conductor — the mirror is, and the two are different laws');
  assert.equal(g.ior, GLASS_IOR, 'IOR 1.5, as the plan asked and as float glass has');
  assert.equal(g.f0, 0.04, 'polished glass at normal incidence returns 4% of the light');
  assert.equal(g.bump, 0, 'there is no grain on a pane to displace a ray');
  assert.ok(g.rough <= 0.05, `a pane face is flatter than a handle (got ${g.rough})`);
  assert.deepEqual(g.absorb, GLASS_ABSORB, 'the edge colour is a per-centimetre law, not a tint');
  assert.ok(GLASS_ABSORB[1] < GLASS_ABSORB[0] && GLASS_ABSORB[1] < GLASS_ABSORB[2],
    'green is absorbed least, which is why a thick glass edge reads green');
  assert.equal(materialOf({ mat: 'blanc18' }).transmit, 0, 'a melamine board stays opaque');
  assert.equal(materialOf({ mat: 'miro4' }).transmit, 0, 'a mirror backs its plate, it does not pass light');
});

test('Snell through two parallel faces bends in and bends back out', () => {
  const i = [0.5, -Math.sqrt(0.75), 0];
  const d = [0, 0, 0];
  // air → glass, normal facing the incoming ray
  assert.equal(refractDir(i[0], i[1], i[2], 0, 1, 0, 1 / 1.5, d), true, 'entering glass never total-reflects');
  assert.ok(Math.abs(Math.hypot(d[0], d[1], d[2]) - 1) < 1e-9, 'the refracted ray is still a direction');
  assert.ok(Math.abs(d[0] - 1 / 3) < 1e-9, `sin 30° / 1.5 = 1/3 tangentially, got ${d[0]}`);
  assert.ok(Math.abs(d[1]) > Math.abs(i[1]), 'the ray bends toward the normal going in');
  const e = [0, 0, 0];
  assert.equal(refractDir(d[0], d[1], d[2], 0, 1, 0, 1.5, e), true, '19.5° inside glass leaves freely');
  assert.ok(Math.abs(e[0] - i[0]) < 1e-9 && Math.abs(e[1] - i[1]) < 1e-9,
    'وجهين: the far face gives the original direction back, so a shelf does not shift the room');
});

test('past 41.8° the far face keeps the light inside', () => {
  const t = [0, 0, 0];
  const a41 = Math.PI * 41 / 180;
  const a50 = Math.PI * 50 / 180;
  assert.equal(refractDir(Math.sin(a41), -Math.cos(a41), 0, 0, 1, 0, 1.5, t), true, '41° is under the critical angle');
  assert.equal(refractDir(Math.sin(a50), -Math.cos(a50), 0, 0, 1, 0, 1.5, t), false, '50° inside glass cannot leave');
  assert.ok(Math.abs(t[0] - Math.sin(a50)) < 1e-9 && Math.abs(t[1] - Math.cos(a50)) < 1e-9,
    'and the face mirrors it back inside instead of losing the ray: the tangential part stays, the normal part flips');
});

test('Fresnel rises from 4% to a mirror as the ray grazes the plate', () => {
  const at = (deg) => {
    const ci = Math.cos(deg * Math.PI / 180);
    const sin2 = (1 / 1.5) ** 2 * (1 - ci * ci);
    return fresnelDielectric(ci, Math.sqrt(1 - sin2), 1, 1.5);
  };
  assert.ok(Math.abs(at(0) - 0.04) < 1e-9, `normal incidence returns ${at(0).toFixed(4)}`);
  assert.ok(at(60) > 0.06 && at(60) < 0.12, `60° returns ${at(60).toFixed(3)}`);
  assert.ok(at(85) > 0.5, `85° already mirrors (${at(85).toFixed(3)}) — that is the bright line along a pane edge`);
  assert.ok(at(0) < at(30) && at(30) < at(60) && at(60) < at(85), 'the curve only ever rises');
});

test('a pane dims a shadow ray, a board still stops it', () => {
  const scene = sceneWith(glazed());
  assert.equal(scene.glass, true, 'prepare() found the transmitting faces');
  assert.ok(scene.panes.length >= 1 && scene.panes.every((q) => materialOf(q).transmit === 1));
  let shot = null;
  for (const q of scene.panes) {
    const ro = [q.c[0], q.c[1] - q.e[1] - 3, q.c[2]];
    const rd = [0, 1, 0];
    const h = { t: 0, i: -1, axis: 0, n: [0, 0, 0], p: [0, 0, 0] };
    if (intersect(scene.bvh, ro, rd, h, 20) >= 0 && scene.prims[h.i] === q) {
      shot = { tr: shadowTint(scene, ro, rd, 20), inner: 2 * q.e[1] };
      break;
    }
  }
  assert.ok(shot, 'at least one glazed shelf has clear air under it for the ray');
  const tr = shot.tr;
  assert.ok(tr, 'the lamp is still seen through the plateau instead of blacked out under it');
  assert.ok(tr[0] < 0.999 && tr[2] < 0.999, `the path leaves a trace: ${tr.map((v) => v.toFixed(3)).join('/')}`);
  assert.ok(tr[1] > tr[0] && tr[1] > tr[2], 'green survives the centimetres best');
  assert.ok(tr[2] > 0.75, `an ${shot.inner.toFixed(1)} cm pane must not tint the compartment (${tr[2].toFixed(3)})`);
  const side = scene.prims.find((q) => q.part === 'side' && !materialOf(q).transmit);
  assert.ok(side, 'the project still has a solid side panel to compare with');
  const ro = [side.c[0] + side.e[0] + 3, side.c[1], side.c[2]];
  assert.equal(shadowTint(scene, ro, [-1, 0, 0], 10), null, 'and an opaque board still casts its shadow');
});

test('a project without glass never enters the transmitting path', () => {
  const plain = sceneWith(base());
  assert.equal(plain.glass, false, 'no board transmits');
  assert.equal(plain.panes, null, 'so the pane list stays absent and every shadow ray keeps the early-out walk');
});

test('the lobe reaches the finished frame and stays finite through the finish', () => {
  const frame = (glaze) => {
    const p = glaze ? glazed() : base();
    p.modules[1].rows.forEach((r) => {
      if (r.type !== 'shelf') delete r.mat;
    });
    p.modules.forEach((m) => { m.open = 95; });
    const r = createRender3d({ seed: 31 });
    r.build(p, { contents: true, lamp: 'studio', strip: true, frame: 'full' }, { az: 22, el: 24, dof: 0, exposure: 1.18 }, 'draft');
    /* The draft tier is raw on purpose, so the finish passes are switched on by hand: one NaN in the
     * transmission term would otherwise be caught by the golden gate minutes later, not here. */
    r.post = { bloom: true, denoise: true, vignette: 0.16, edge: 0.055 };
    r.spp = 3;
    let guard = 0;
    while (r.tick(6000) && guard++ < 4000) {
      /* */
    }
    assert.equal(r.finished, true, `the ${glaze ? 'pane' : 'board'} frame completed`);
    return r.accum;
  };
  const mat = frame(false);
  const glass = frame(true);
  let bad = 0;
  let moved = 0;
  let peak = 0;
  for (let i = 0; i < mat.length; i++) {
    if (!Number.isFinite(glass[i])) bad++;
    const d = Math.abs(glass[i] - mat[i]);
    if (d > 0.01) moved++;
    if (d > peak) peak = d;
  }
  assert.equal(bad, 0, 'a transmitting frame stays finite through bloom + denoise');
  assert.ok(moved > mat.length * 0.002, `only ${moved} channels changed — the pane was painted, not traced`);
  assert.ok(peak > 0.05, `the two faces move the picture by ${peak.toFixed(3)}`);
  assert.ok(peak < 50, `no firefly survived the ceiling (${peak.toFixed(2)})`);
});
