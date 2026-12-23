import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate } from '../src/core/model.js';
import { buildLayout, cutList, drawerBox, cm, BACK_RECESS, BACK_REVEAL, FRONT_REVEAL, DRAWER_CLEAR } from '../src/core/geometry.js';
import { front, plan, section } from '../src/core/views.js';
import { board, resolveMat } from '../src/core/materials.js';

const base = () => clone(defaultProject());
const find = (panels, kind, id) => panels.find((x) => x.kind === kind && (!id || x.moduleId === id));
const nH = (svg) => [...String(svg).matchAll(/H([-\d.]+)/g)].map((m) => Number(m[1]));

// The catalogue speaks millimetres, the engine and the drawings speak centimetres.
test('every carcass dimension is centimetres, even the 18 mm panel', () => {
  const p = base();
  const { g, tc, mods, rightEdge } = buildLayout(p);
  assert.equal(g.panel, 18, 'global.panel stays the raw catalogue millimetres');
  assert.equal(tc, 1.8, 'and the layout carries the centimetre thickness');

  const sum = mods.reduce((s, m) => s + m.w, 0);
  assert.ok(Math.abs(sum + tc * (mods.length + 1) - g.L) < 0.06, `Σ colonnes ${sum} + ${mods.length + 1} × ${tc} ≠ ${g.L}`);
  assert.ok(Math.abs(rightEdge - g.L) < 0.06, `right edge ${rightEdge} vs ${g.L}`);
  mods.forEach((m) => assert.ok(Math.abs(m.x1 - m.x0 - m.w) < 0.05, `column ${m.id} is ${m.x1 - m.x0} wide`));

  const { panels } = cutList(p);
  assert.equal(find(panels, 'side').w, g.H - g.plinth, 'a side is H − socle in cm');
  assert.equal(find(panels, 'side').h, g.P);
  assert.equal(find(panels, 'top').w, g.L - 2 * tc, `plateau ${find(panels, 'top').w} ≠ ${g.L} − 2 × ${tc}`);
  assert.ok(find(panels, 'top').w > g.L * 0.9, 'the top plate is nearly the full width, not 20 cm short');
  assert.equal(find(panels, 'top').h, g.P - BACK_RECESS, 'plateau depth stops 10 mm before the fond');
  const back = find(panels, 'back', 'm1');
  assert.equal(back.h, g.H - g.plinth - BACK_REVEAL, 'the fond reveals 10 mm top and bottom');
  assert.equal(back.t, g.back, 'the fond is still billed in millimetres');
});

test('no cm dimension ever mixes in a raw thickness', () => {
  const { g, tc, mods } = buildLayout(base());
  assert.ok(tc < 3, `${tc} cm is a board, not a panel width`);
  assert.ok(mods.every((m) => m.w > g.L / 4), 'columns stay wide: 18 mm never ate 18 cm');
  assert.ok(mods.every((m) => m.outerW > 10 && m.outerW < g.L), 'outer column width is a real body');
  const { panels } = cutList(base());
  panels.forEach((pv) => {
    assert.ok(pv.w <= 300 && pv.h <= 300, `${pv.fr} ${pv.w}×${pv.h} cm is off by ten`);
    assert.ok(pv.t >= 3 && pv.t <= 18, `${pv.fr} billed thickness ${pv.t} must stay in mm`);
  });
});

test('the drawer box is built from the column, not from a 28 cm clamp', () => {
  const p = base();
  const { g, tc, mods } = buildLayout(p);
  const m = mods.find((x) => x.rows.some((r) => r.type === 'drawer'));
  const r = m.rows.find((x) => x.type === 'drawer');
  const box = drawerBox(g, m, r, { sideT: 15 }); // the pool speaks catalogue millimetres
  assert.equal(box.depth, g.P - DRAWER_CLEAR, `${box.depth} cm of slide in a ${g.P} cm carcass`);
  assert.ok(box.depth > 30, 'a 60 cm wardrobe does not drawer 28 cm deep');
  assert.ok(box.depth <= g.P - BACK_RECESS, 'the box stops before the fond de caisse');
  assert.equal(box.fw, Math.round((m.outerW - 2 * FRONT_REVEAL) * 10) / 10, 'façade = colonne − jeu');
  assert.equal(box.innerW, Math.round((box.fw - 2 * cm(15)) * 10) / 10, '3 cm lost to two 15 mm sides, not 30');
  assert.equal(box.sideH, Math.round((box.fh - 8) * 10) / 10);
  assert.ok(box.innerW > 0 && box.bottomW > 0 && box.bottomD > 0, 'nothing degenerates');
});

test('the nomenclature bills the whole drawer box and honours its options', () => {
  const kindsOf = (panels, id) => panels.filter((x) => x.moduleId === id && x.kind.startsWith('drawer')).map((x) => x.kind);
  const p0 = base();
  const { g, mods } = buildLayout(p0);
  const m = mods.find((x) => x.rows.some((r) => r.type === 'drawer'));
  const r = m.rows.find((x) => x.type === 'drawer');
  const q = r.qty || 1;
  const list0 = cutList(p0).panels;
  assert.deepEqual(
    [...new Set(kindsOf(list0, m.id))].sort(),
    ['drawerBack', 'drawerBottom', 'drawerFront', 'drawerSide'],
    'a drawer is front + 2 sides + back + bottom',
  );
  const sides = find(list0, 'drawerSide', m.id);
  assert.equal(sides.qty, q * 2);
  assert.equal(find(list0, 'drawerBack', m.id).qty, q, 'one back per drawer');
  const box = drawerBox(g, m, r, { sideT: board(resolveMat(p0, null, 'drawer')).t });
  assert.equal(find(list0, 'drawerBack', m.id).w, box.innerW, 'the back fits between the two sides');
  const bottoms = find(list0, 'drawerBottom', m.id);
  assert.equal(bottoms.t, p0.global.back, 'default fond rides on the 3 mm backing');
  assert.equal(bottoms.qty, q);
  assert.ok(sides.w >= g.P - DRAWER_CLEAR - 1, 'the billed side is as deep as the box');

  const deep = base();
  deep.modules[1].rows[2].depth = 45;
  const ds = find(cutList(deep).panels, 'drawerSide', 'm2');
  assert.equal(ds.w, 45, 'r.depth reaches the cut list');
  assert.notEqual(ds.w, sides.w, 'and the default is left alone');

  const solid = base();
  solid.modules[1].rows[2].bottom = 'panel';
  const sb = find(cutList(solid).panels, 'drawerBottom', 'm2');
  assert.equal(sb.t, 15, 'a solid fond is a 15 mm panel');
  assert.equal(sb.mat, 'blanc15');

  const shallow = base();
  shallow.modules[1].rows[2].depth = 500;
  const clamped = find(cutList(shallow).panels, 'drawerSide', 'm2');
  assert.ok(clamped.w <= g.P - BACK_RECESS, `a 500 cm drawer is clamped to the carcass (${clamped.w})`);
});

test('a drawer depth survives a save and a junk value is dropped', () => {
  const p = base();
  p.modules[1].rows[2].depth = 48;
  p.modules[1].rows[2].bottom = 'panel';
  const h = hydrate(JSON.parse(JSON.stringify(p)));
  assert.equal(h.modules[1].rows[2].depth, 48);
  assert.equal(h.modules[1].rows[2].bottom, 'panel');

  const junk = base();
  junk.modules[1].rows[2].depth = 4;
  junk.modules[1].rows[2].bottom = 'glass';
  const j = hydrate(JSON.parse(JSON.stringify(junk))).modules[1].rows[2];
  assert.equal(j.depth, undefined, 'a 4 cm drawer is not a depth, it is a typo');
  assert.equal(j.bottom, 'back');
});

test('the drawings convert thickness once, so a band is 1.8 cm never 18', () => {
  const s = base();
  [['plan', plan(s)], ['front', front(s)], ['section', section(s, 150)]].forEach(([name, svg]) => {
    const txt = String(svg);
    assert.ok(!/(width|height)="18"/.test(txt), `${name} drew an 18 mm board as 18 cm`);
    assert.ok(/(width|height)="1\.8"/.test(txt), `${name} never drew the panel band`);
  });
});

test('the coupe draws the drawer at the depth the nomenclature bills', () => {
  const drawn = (p) => nH(section(p, 150));
  assert.ok(drawn(base()).every((d) => d === 50), `auto depth ${drawn(base())}`);
  const p = base();
  p.modules[1].rows[2].depth = 40;
  assert.ok(drawn(p).every((d) => d === 40), `r.depth 40 → ${drawn(p)}`);
});
