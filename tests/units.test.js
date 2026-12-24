import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate } from '../src/core/model.js';
import { buildLayout, cutList, drawerBox, composition, hardware, cm, BACK_RECESS, BACK_REVEAL, FRONT_REVEAL, DRAWER_CLEAR } from '../src/core/geometry.js';
import { quote } from '../src/core/price.js';
import { front, plan, section, axo, scaleOf, vbSpan, paperBox, SHEET_PAPER, SHEET_PAPER_A3, paperFor, fmt } from '../src/core/views.js';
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

const OPT = (over) => ({ base: true, doors: false, dims: true, labels: true, contents: false, ...over });
const polyEdges = (svg) =>
  [...String(svg).matchAll(/<polygon points="([^"]+)"/g)].map((m) => {
    const q = m[1].trim().split(/\s+/).map((pair) => pair.split(',').map(Number));
    return q.map((p, i) => {
      const n = q[(i + 1) % q.length];
      return [n[0] - p[0], n[1] - p[1]];
    });
  });
const key = (v) => v.map((x) => x.toFixed(1)).join(',');

// The reference drawing reads because every board is a slab: a flat top plane and a visible
// front edge. A back edge lifted by the thickness turns the shelf into a ramp that vanishes.
test('a plateau is a level slab across the depth, with its chant in every quality', () => {
  const s = base();
  const t = cm(board('blanc18').t);
  const line = String(axo(s, OPT({ quality: 'line' })));
  const shaded = String(axo(s, OPT({ quality: 'shaded' })));
  const counts = polyEdges(line).flat().filter((v) => v[0] < -1 && v[1] < -1).reduce((a, v) => ({ ...a, [key(v)]: (a[key(v)] || 0) + 1 }), {});
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  assert.ok(n >= 5, `only ${n} level depth edges: ${JSON.stringify(counts)}`);
  const [vx, vy] = best.split(',').map(Number);
  assert.ok(!counts[key([vx, vy + t])], `a back edge sits at ${key([vx, vy + t])}: the plateau is tilted by ${t} cm`);
  assert.ok((line.match(/fill="#efece6"/g) || []).length >= 5, 'no chant band on the plateaux in the line drawing');
  assert.ok((shaded.match(/fill="#e6e4de"/g) || []).length >= 5, 'no chant band on the plateaux in the shaded drawing');
});

test('closed leaves stay readable in the line drawing and solid when shaded', () => {
  const s = base();
  s.view = { ...s.view, doors: true };
  const line = String(axo(s, OPT({ quality: 'line', doors: true })));
  const shaded = String(axo(s, OPT({ quality: 'shaded', doors: true })));
  assert.ok(/fill="none" stroke="#1d1d1f"/.test(line), 'a leaf is painted over the carcass in the line view');
  assert.ok(line.includes('opacity="0.55"'), 'no diagonal cross on the leaf');
  assert.ok(shaded.includes('url(#'), 'the shaded view lost its material fill');
  assert.ok(!/opacity="0.55"/.test(shaded), 'the cross belongs to the line drawing only');
});

test('every column carries its own height rail', () => {
  const s = base();
  const rows = s.modules.reduce((a, m) => a + m.rows.length, 0);
  const svg = String(axo(s, OPT({ quality: 'line' })));
  assert.ok((svg.match(/rotate\(-90/g) || []).length >= rows + 1, `${(svg.match(/rotate\(-90/g) || []).length} rotated cotes for ${rows} rows`);
});

test('the plan places the fond and the drawer bank where the engine puts them', () => {
  const s = base();
  const { g, mods } = buildLayout(s);
  const svg = String(plan(s, OPT({ quality: 'shaded' })));
  const m = mods.find((x) => x.rows.some((r) => r.type === 'drawer'));
  const r = m.rows.find((x) => x.type === 'drawer');
  const box = drawerBox(g, m, r, { sideT: board(resolveMat(s, null, 'drawer')).t });
  assert.ok(svg.includes(`y="${g.P - cm(g.back)}"`), 'the fond band is not at the back of the carcass');
  assert.ok(svg.includes(`height="${box.depth}"`), `the drawer bank is not ${box.depth} cm deep`);
  assert.ok(!svg.includes(`M0 ${g.P - 10}H`), 'a 10 cm recess is a millimetre value used as centimetres');
  assert.ok(svg.includes(`درج ${fmt(box.depth)}`), 'the bank carries no depth label');
});

test('a figure signs itself with the scale it prints at', () => {
  const s = base();
  assert.equal(scaleOf(130, 240), 20, 'a 240 cm elevation across 130 mm of paper is 1:20');
  assert.equal(scaleOf(130, 60), 5, 'a 60 cm section on the same width is 1:5');
  assert.equal(scaleOf(0, 240), 20, 'a missing paper width falls back to the shop default');
  const svg = String(plan(s, OPT({})));
  assert.ok(vbSpan(svg) > 240, `the plan viewBox is ${vbSpan(svg)} cm wide`);
  assert.ok([5, 10, 15, 20, 25, 30, 40, 50].includes(scaleOf(130, vbSpan(svg))), 'not a draughting step');
});

// A prancha is printed, not scrolled: a figure taller than the A4 landscape band splits across
// pages, and a row whose figures disagree on height leaves the sheet ragged.
test('the prancha figures land inside the paper they print on', () => {
  const s = base();
  const P = SHEET_PAPER;
  const band = (svg, mm) => paperBox(String(svg), mm).h;
  const elev = band(front(s, OPT({ doors: true })), P.elev);
  const coupe = band(section(s, s.sections[0], OPT({})), P.coupe);
  const planH = band(plan(s, OPT({})), P.plan);
  const axoH = band(axo(s, OPT({})), P.axo);
  assert.ok(Math.abs(elev - coupe) / elev < 0.12, `ortho row: elevation ${elev} mm against a ${coupe} mm coupe`);
  [['elevation', elev], ['coupe', coupe], ['plan', planH], ['perspective', axoH]].forEach(([n, h]) =>
    assert.ok(h <= 194, `the ${n} is ${h} mm tall on a 194 mm band`),
  );
  assert.ok(coupe > 70, `a ${coupe} mm coupe cannot carry the depth cotes`);
  assert.ok(axoH > 100, `a ${axoH} mm perspective is not the client's figure`);
  const scale = (svg, mm) => scaleOf(mm, vbSpan(String(svg)));
  assert.equal(
    scale(front(s, OPT({ doors: true })), P.elev),
    scale(section(s, s.sections[0], OPT({})), P.coupe),
    'the elevation and its coupe must be measured with one scale rule',
  );
});

// The overall width cote and the column cotes are two rails, one above the other: stacked on the
// same line the 240 lands on the plateau band and the elevation stops reading.
test('the elevation stacks its width cotes on two rails', () => {
  const s = base();
  const svg = String(front(s, OPT({ doors: false })));
  const overall = [...svg.matchAll(/<path d="M([-\d.]+) ([-\d.]+)L([-\d.]+) \2"[^>]*\/>.*?<text[^>]*>([-\d.,]+)<\/text>/gs)].filter(
    (m) => m[4] === fmt(s.global.L) && Math.abs(Number(m[3]) - Number(m[1])) > 50,
  );
  const cols = [...svg.matchAll(/<path d="M([-\d.]+) ([-\d.]+)H([-\d.]+)"[^>]*\/><text[^>]*>([-\d.,]+)<\/text>/g)].filter((m) => m[4] !== fmt(s.global.L));
  assert.equal(overall.length, 1, `${overall.length} overall width rails`);
  assert.ok(cols.length >= s.modules.length, `only ${cols.length} column rails for ${s.modules.length} columns`);
  const y = Number(overall[0][2]);
  cols.forEach((c) =>
    assert.ok(y <= Number(c[2]) - 5, `the ${fmt(s.global.L)} cote at ${y} sits on the ${c[4]} rail at ${c[2]}`),
  );
});

// The plan is where the shop measures the length, and the prancha names its coupe A-A: the length
// cote and the cut trace have to be drawn, and drawn where the paper can see them.
test('the plan carries its length cote and the A-A trace', () => {
  const s = base();
  const cut = s.sections[0];
  const svg = String(plan(s, OPT({ cut })));
  assert.ok(svg.includes(`>${fmt(s.global.L)}<`), 'the plan lost its overall length cote');
  const trace = /<path d="M([-\d.]+) [-\d.]+V[-\d.]+" stroke="#d0021b"[^>]*stroke-dasharray="([-\d. ]+)"/.exec(svg);
  assert.ok(trace, 'the plan has no A-A cut trace');
  assert.equal(Number(trace[1]), cut, `the cut trace is at ${trace[1]}, not at the coupe ${cut}`);
  assert.ok(trace[2].startsWith('7 '), 'a plain dashed line reads as a plateau, not as a cut');
  const labels = [...svg.matchAll(/<text x="([-\d.]+)" y="[-\d.]+" text-anchor="middle"[^>]*>A<\/text>/g)];
  assert.equal(labels.length, 2, 'a coupe line is lettered A at both ends');
  labels.forEach((m) => assert.equal(Number(m[1]), cut, 'an A label drifted off the trace'));
});

// Labels printed on top of each other are unreadable on paper and invisible in the markup, so the
// plan's own annotations — column widths, drawer bank, coupe letters — must keep their distance.
test('the plan never stacks two labels in the same place', () => {
  const s = base();
  const svg = String(plan(s, OPT({ cut: s.sections[0] })));
  const at = [...svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*>([^<]+)<\/text>/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
    w: String(m[3]).length * 1.9,
    t: m[3],
  }));
  assert.ok(at.length >= 4, `only ${at.length} labels drawn on the plan`);
  at.forEach((a, i) =>
    at.slice(i + 1).forEach((b) => {
      const overlapX = Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1.5;
      const overlapY = Math.abs(a.y - b.y) < 4.2;
      assert.ok(!(overlapX && overlapY), `the "${a.t}" label at ${a.x},${a.y} sits on "${b.t}" at ${b.x},${b.y}`);
    }),
  );
});

// An off-canvas cote is silent in the markup and missing on paper, so every label must land inside
// the viewBox the sheet prints.
test('no prancha figure draws a cote outside its own box', () => {
  const s = base();
  const views = {
    front: front(s, OPT({ doors: true })),
    plan: plan(s, OPT({ cut: s.sections[0] })),
    section: section(s, s.sections[0], OPT({})),
    axo: axo(s, OPT({})),
  };
  Object.entries(views).forEach(([name, svg]) => {
    const [vx, vy, vw, vh] = /viewBox="([-\d. ]+)"/.exec(String(svg))[1].split(' ').map(Number);
    const out = [...String(svg).matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"/g)]
      .map((m) => [Number(m[1]), Number(m[2])])
      .filter(([x, y]) => x < vx || x > vx + vw || y < vy || y > vy + vh);
    assert.deepEqual(out, [], `${name} puts ${out.length} labels off the paper: ${JSON.stringify(out.slice(0, 4))}`);
  });
});

// The cartouche states what the piece is before the drawings show how it is cut. Counted on its own,
// it disagrees with the ferrures in front of the client.
test('the cartouche composition counts what the ferrures bill', () => {
  const p = base();
  const c = composition(p);
  const { g, mods } = buildLayout(p);
  assert.deepEqual(c.dims, { L: g.L, P: g.P, H: g.H, plinth: g.plinth }, 'the sheet prints other dimensions than the engine moves');
  assert.equal(c.columns, mods.length);
  const hw = Object.fromEntries(hardware(p).map((h) => [h.key, h.qty]));
  const of = (t) => (c.rows.find((r) => r.type === t) || {}).qty || 0;
  assert.equal(c.leaves, mods.reduce((s, m) => s + (m.doors || 1), 0), 'the leaves are not the ones doorCount hangs');
  assert.equal(of('drawer'), hw.slide, 'the cartouche counts tiroirs, the glisses bill another');
  assert.equal(of('hanging'), hw.rail, 'the cartouche counts penderies, the tubes bill another');
  const bank = mods.flatMap((m) => m.rows).find((r) => r.type === 'drawer');
  assert.equal(of('drawer'), bank.qty || 1, 'a bank of façades is counted as one row');
  assert.deepEqual(c.rows.map((r) => r.type), [...new Set(mods.flatMap((m) => m.rows.map((r) => r.type)))], 'the rows lost their drawn order');

  const bare = base();
  bare.global.doorType = 'none';
  assert.equal(composition(bare).leaves, 0, 'a bureau has no leaves to letter');
});

// The block is the only place the saw reads the materials: a panel billed by the nomenclature and
// absent from the sheet is cut on a plateau nobody ordered.
test('the prancha nomenclature covers every material the cut list bills', () => {
  const p = base();
  const { panels } = cutList(p);
  const q = quote(p, 25);
  const mats = [...new Set(panels.map((pv) => pv.mat || 'blanc18'))];
  assert.deepEqual(q.boards.map((b) => b.mat).sort(), mats.sort(), 'a material is missing from the sheet block');
  assert.equal(q.boards.reduce((s, b) => s + b.count, 0), q.stats.pieces, 'the block counts fewer pieces than the nomenclature bills');
  q.boards.forEach((b) => {
    assert.ok(b.code, `${b.mat} has no catalogue code to print`);
    assert.ok(b.t >= 3, `${b.code} prints a ${b.t} mm board`);
    assert.equal(b.count, panels.filter((pv) => (pv.mat || 'blanc18') === b.mat).reduce((s, pv) => s + pv.qty, 0), `${b.code} counts the wrong pieces`);
    assert.ok(b.qty.includes('×') || b.qty.includes('m²'), `${b.code} shows no quantity to buy`);
  });
});

// One separator on the whole sheet: an avis writing 117.3 beside a cote writing 117,3 reads as two
// different measurements, and the shop measures the panel off the wrong one.
test('the advisories write the numbers the way the drawings do', async () => {
  const { advisories } = await import('../src/core/rules.js');
  const p = base();
  p.modules[1].rows[2].depth = 33;
  const words = advisories(p).flatMap((a) => [a.ar, a.fr]);
  assert.ok(words.length >= 2, `only ${words.length} advisories on the default wardrobe`);
  words.forEach((t) => assert.ok(!/\d\.\d/.test(t), `a dot crept into: ${t}`));
});

// A3 is the same prancha with a wider row: the shop that prints big gets bigger figures, never a
// different layout, and the captions still quote a scale the draughtsman can rule.
test('the A3 sheet is the same prancha scaled up, not rearranged', () => {
  const s = base();
  assert.deepEqual(Object.keys(SHEET_PAPER_A3), Object.keys(SHEET_PAPER), 'A3 must carry one band per figure');
  assert.equal(paperFor('a3'), SHEET_PAPER_A3);
  assert.equal(paperFor('a4'), SHEET_PAPER);
  assert.equal(paperFor(undefined), SHEET_PAPER, 'an unknown paper falls back to A4');
  const ratio = SHEET_PAPER_A3.axo / SHEET_PAPER.axo;
  Object.keys(SHEET_PAPER).forEach((k) => {
    const r = SHEET_PAPER_A3[k] / SHEET_PAPER[k];
    assert.ok(Math.abs(r - ratio) / ratio < 0.06, `${k} grows ×${r.toFixed(3)} while the row grows ×${ratio.toFixed(3)}`);
  });
  const band = (svg, mm) => paperBox(String(svg), mm).h;
  // A3 landscape less 10 mm margins and the sheet padding is a 277 mm tall table.
  [['elevation', band(front(s, OPT({ doors: true })), SHEET_PAPER_A3.elev)],
   ['coupe', band(section(s, s.sections[0], OPT({})), SHEET_PAPER_A3.coupe)],
   ['plan', band(plan(s, OPT({})), SHEET_PAPER_A3.plan)],
   ['perspective', band(axo(s, OPT({})), SHEET_PAPER_A3.axo)]].forEach(([n, h]) =>
    assert.ok(h <= 270, `the ${n} is ${h} mm tall on a 277 mm A3 band`),
  );
  assert.ok(SHEET_PAPER_A3.elev > SHEET_PAPER.elev && SHEET_PAPER_A3.axo > SHEET_PAPER.axo, 'A3 must draw bigger, not smaller');
});
