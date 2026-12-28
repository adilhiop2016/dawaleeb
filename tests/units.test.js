import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate } from '../src/core/model.js';
import { buildLayout, cutList, drawerBox, composition, cutOffsets, nextCut, hardware, cm, roomOf, BACK_RECESS, BACK_REVEAL, FRONT_REVEAL, DRAWER_CLEAR } from '../src/core/geometry.js';
import { quote } from '../src/core/price.js';
import { front, plan, section, axo, roomEditor, scaleOf, vbSpan, paperBox, paperFor, heroTracks, propsFor, cutMarks, SHEET_PAPER, SHEET_PAPER_A3, fmt, inkFloor, guardInk, guardBidi, MIN_INK_PX, INK_MAX } from '../src/core/views.js';
import { board, resolveMat } from '../src/core/materials.js';

const base = () => clone(defaultProject());
// The prancha letters its traces in order; the plan and every coupe title read this same list.
const cuts = (s) => cutMarks(s.sections);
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
  const elevSvg = front(s, OPT({ doors: true }));
  const elev = band(elevSvg, P.elev);
  const scale = (svg, mm) => scaleOf(mm, vbSpan(String(svg)));
  const coupes = cuts(s).map((c) => section(s, c.at, OPT({})));
  const planH = band(plan(s, OPT({})), P.plan);
  const axoH = band(axo(s, OPT({})), P.axo);
  assert.ok(coupes.length === 2, `the prancha letters ${coupes.length} coupes`);
  coupes.forEach((svg, i) => {
    const h = band(svg, P.coupe);
    assert.ok(Math.abs(elev - h) / elev < 0.12, `row ${i}: elevation ${elev} mm against a ${h} mm coupe`);
    assert.ok(h <= 194, `the ${cuts(s)[i].letter}-${cuts(s)[i].letter} coupe is ${h} mm tall on a 194 mm band`);
    assert.ok(h > 70, `a ${h} mm coupe cannot carry the depth cotes`);
    assert.equal(
      scale(elevSvg, P.elev),
      scale(svg, P.coupe),
      `coupe ${cuts(s)[i].letter} must be measured with the same scale rule as the elevation`,
    );
  });
  [['elevation', elev], ['plan', planH], ['perspective', axoH]].forEach(([n, h]) =>
    assert.ok(h <= 194, `the ${n} is ${h} mm tall on a 194 mm band`),
  );
  assert.ok(axoH > 100, `a ${axoH} mm perspective is not the client's figure`);
});

// The rows are laid out in millimetres taken from the same constants the captions sign with, so a
// row that overhangs the paper would clip the coupe strip and the cartouche on the printed sheet.
test('every prancha row fits its paper width', () => {
  const BAND = { a4: 278, a3: 396 };
  Object.keys(BAND).forEach((size) => {
    const P = paperFor(size);
    const row = (...w) => w.reduce((a, b) => a + b, 0) + 6.4;
    assert.ok(row(P.elev, P.elev, P.coupe) <= BAND[size], `${size.toUpperCase()} ortho row needs ${row(P.elev, P.elev, P.coupe)} mm of ${BAND[size]}`);
    assert.ok(row(P.plan) <= BAND[size], `${size.toUpperCase()} plan leaves nothing for the side column`);
    const used = row(P.axo, P.coupe);
    assert.ok(used <= BAND[size], `${size.toUpperCase()} hero row needs ${used} mm of ${BAND[size]}`);
    const cartouche = BAND[size] - used;
    assert.ok(cartouche >= 78, `${size.toUpperCase()} leaves the cartouche ${cartouche.toFixed(1)} mm`);
    assert.ok(used - cartouche > 60, `${size.toUpperCase()} wastes ${BAND[size] - used} mm beside the perspective`);
    // The shop's « + » puts a second coupe in this row too. The perspective pays for it, so the row
    // must still hold three figures and a readable cartouche — otherwise the sheet gains a page.
    const H = heroTracks(P, 2);
    assert.equal(H.axo, P.elev, `${size.toUpperCase()} keeps the elevation width for the perspective`);
    const trio = H.axo + H.coupes * P.coupe + 6.4;
    assert.ok(trio <= BAND[size], `${size.toUpperCase()} three-coupe hero row needs ${trio} mm of ${BAND[size]}`);
    const trioCart = BAND[size] - trio;
    assert.ok(trioCart >= 78, `${size.toUpperCase()} leaves the cartouche ${trioCart.toFixed(1)} mm with three coupes`);
    assert.ok(trioCart <= 120, `${size.toUpperCase()} leaves ${trioCart.toFixed(1)} mm of empty band beside the cartouche`);
  });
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

// The plan is where the shop measures the length, and the prancha names its coupes A-A and B-B:
// every trace has to be drawn, lettered, and drawn where the paper can see it.
test('the plan carries its length cote and both cut traces', () => {
  const s = base();
  const svg = String(plan(s, OPT({ cuts: cuts(s) })));
  assert.ok(svg.includes(`>${fmt(s.global.L)}<`), 'the plan lost its overall length cote');
  const traces = [...svg.matchAll(/<path d="M([-\d.]+) [-\d.]+V[-\d.]+" stroke="#d0021b"[^>]*stroke-dasharray="([-\d. ]+)"/g)];
  assert.equal(traces.length, s.sections.length, `${traces.length} cut traces for ${s.sections.length} coupes`);
  traces.forEach((t, i) => {
    assert.equal(Number(t[1]), s.sections[i], `trace ${i} is at ${t[1]}, not at the coupe ${s.sections[i]}`);
    assert.ok(t[2].startsWith('7 '), 'a plain dashed line reads as a plateau, not as a cut');
  });
  cuts(s).forEach(({ letter, at }) => {
    const labels = [...svg.matchAll(new RegExp(`<text x="([-\\d.]+)" y="[-\\d.]+" text-anchor="middle"[^>]*>${letter}<\\/text>`, 'g'))];
    assert.equal(labels.length, 1, `the ${letter} section is not signed once in its symbol`);
    assert.equal(Number(labels[0][1]), at, `the ${letter} symbol drifted off its trace`);
    // The ISO symbol needs its circle on the stem and its caps on the rail, or it reads as a cote.
    assert.ok(new RegExp(`<circle cx="${at}" cy="[\\d.]+" r="3\\.4"`).test(svg), `no section circle for ${letter}`);
    const caps = [...svg.matchAll(new RegExp(`<path d="M${at - 4} ([-\\d.]+)H${at + 4}" stroke="#d0021b" stroke-width="0.7"`, 'g'))];
    assert.equal(caps.length, 2, `the ${letter} rail has ${caps.length} thick caps, not an entry and an exit`);
  });
  assert.equal((svg.match(/<circle[^>]*r="3\.4"/g) || []).length, s.sections.length, 'a trace lost or gained its symbol');
});

// Two traces are only worth two strips of paper if they slice two different interiors, and a draft
// saved with one coupe has to gain the second without losing the offset its shop typed.
test('the coupes are lettered where the carcass actually differs', () => {
  const s = base();
  const at = cutOffsets(s);
  assert.deepEqual(at, s.sections, 'the automatic layout does not match the sections the sheet draws');
  const { mods } = buildLayout(s);
  const column = (x) => mods.find((m) => x >= m.x0 && x <= m.x1);
  assert.notDeepEqual(
    column(at[0]).rows.map((r) => r.type),
    column(at[1]).rows.map((r) => r.type),
    'both coupes go through the same interior',
  );

  const single = base();
  single.modules = [single.modules[1]];
  single.global.L = 120;
  assert.equal(cutOffsets(single).length, 1, 'one column of drawers has nothing second to show');

  const old = hydrate({ ...clone(defaultProject()), sections: [45] });
  assert.deepEqual(old.sections.slice(0, 1), [45], 'a draft loses the coupe its shop placed');
  assert.equal(old.sections.length, 2, 'a draft saved with one coupe has no B-B to print');
  assert.ok(old.sections[0] !== old.sections[1], 'both traces land on the same rail');

  const outside = hydrate({ ...clone(defaultProject()), sections: [999, -4] });
  outside.sections.forEach((x) => assert.ok(x > 0 && x < outside.global.L, `a ${x} cm trace is off the carcass`));
});

// The reference CORTE strip is not an empty box with labels: the saw shows the garment it passes
// through, the folds on the shelf, a shoe in the casier. Ours draws them from the same seeded list as
// the elevation, inside the paper the strip already has, and out of the way of the zone label.
test('the coupe draws the contents the trace passes through', () => {
  const s = base();
  // One seed for both drawings, or the test compares two wardrobes and proves nothing.
  const seed = 'dlo';
  const off = String(section(s, 60, OPT({ contents: false, seed })));
  const on = String(section(s, 60, OPT({ contents: true, seed })));
  assert.ok(!/polygon/.test(off), 'the plain coupe already drew a garment');
  assert.equal(vbSpan(off), vbSpan(on), 'the contents cost paper the strip does not have');
  // Which garment the cut lands on is the seed's business, and a dress is one polygon while a trouser
  // is two — so the switch is proved by the shapes it adds to the strip, not by one shape kind.
  const shapes = (svg) => (svg.match(/<(polygon|circle|rect)\b/g) || []).length;
  assert.ok(shapes(on) - shapes(off) >= 2, 'the coupe draws nothing for the contents switch');

  const { g, mods } = buildLayout(s);
  const hung = propsFor(s, g, mods[0], { contents: true, seed }).filter(
    (it) => it.kind === 'shirt' || it.kind === 'dress' || it.kind === 'trouser',
  );
  const near = hung.reduce((a, b) => (Math.abs(b.x - 60) < Math.abs(a.x - 60) ? b : a));
  assert.ok(on.includes(near.tone), `the coupe shows another garment than the one at ${near.x.toFixed(1)} cm`);
  assert.ok(String(front(s, OPT({ contents: true, seed }))).includes(near.tone), 'the elevation draws another wardrobe than the coupe');
  assert.ok(!String(section(s, 60, OPT({ contents: true, seed: 'other' }))).includes(near.tone), 'the coupe ignores the seed');

  const labY = (svg) => [...svg.matchAll(/y="(-?[\d.]+)" text-anchor="middle"[^>]*font-size="3\.8"/g)].map((m) => m[1]);
  assert.equal(labY(on).length, labY(off).length, 'a zone lost its label');
  assert.notEqual(labY(on).join(), labY(off).join(), 'the label still sits under the sleeve');
});

// The « + » on the prancha has to find a column nobody has cut yet, and fall silent once the
// carcass is fully lettered: a third strip repeating the second drawing wastes half an A4 page.
test('a further coupe is offered only on an uncut column', () => {
  const wide = base();
  wide.global.L = 300;
  wide.modules = ['hanging', 'shelf', 'drawer'].map((type, i) => ({
    id: `c${i}`,
    w: 100,
    doors: 2,
    open: 0,
    hingeSide: 'left',
    mat: {},
    rows: [{ id: `k${i}`, type, h: 200, fill: 1, ...(type === 'drawer' ? { qty: 3 } : {}) }],
  }));
  const { mods } = buildLayout(wide);
  const column = (x) => (mods.find((m) => x >= m.x0 && x <= m.x1) || {}).id;

  assert.equal(mods.length, 3, 'the three-column carcass lost a column');
  assert.equal(cutOffsets(wide).length, 2, 'the automatic layout still letters two coupes');
  const third = nextCut(wide, cutOffsets(wide));
  assert.ok(third, 'a three-column carcass offers no third coupe');
  assert.ok(!cutOffsets(wide).map(column).includes(column(third)), 'the new coupe lands on a cut column');
  assert.equal(nextCut(wide, [...cutOffsets(wide), third]), null, 'a fully lettered carcass offers nothing more');
  assert.deepEqual(cutMarks([60, 120, 180, 240]).map((c) => c.letter), ['A', 'B', 'C', 'D'], 'the traces lost their letters');

  const kept = hydrate({ ...wide, sections: [40, 130, 260, 20] });
  assert.deepEqual(kept.sections, [40, 130, 260], 'a saved draft keeps one coupe per column, in the order typed');
});

// Labels printed on top of each other are unreadable on paper and invisible in the markup, so the
// plan's own annotations — column widths, drawer bank, coupe letters — must keep their distance.
test('the plan never stacks two labels in the same place', () => {
  const s = base();
  const svg = String(plan(s, OPT({ cuts: cuts(s) })));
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
    plan: plan(s, OPT({ cuts: cuts(s) })),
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

/* The room is a presentation layer: it may change the plan and the render and must never change a board.
 * These hold that line, and hold the door swing on the side of the drawing where a leaf can actually
 * open — the client reads the plan as the wall it measured at the flat. */
test('roomOf clamps a flat that could not hold this carcass', () => {
  const p = base();
  const { g } = buildLayout(p);
  assert.equal(roomOf(p, g), null, 'a room nobody drew must not appear on the sheet');
  p.room = { on: true, L: 100, D: 10, H: 60, off: 900, wall: 100 };
  const r = roomOf(p, g);
  assert.ok(r.L >= r.off + g.L + 10, `a ${r.L} cm wall cannot hold a ${g.L} cm carcass at ${r.off} cm déport`);
  assert.ok(r.D >= g.P + 20, 'the room is shallower than the wardrobe is deep');
  assert.ok(r.H >= g.H, 'the ceiling comes in below the top of the wardrobe');
  assert.equal(r.wall, 40, 'a wall thicker than plaster is not a cloison');
  assert.equal(r.x0, -r.off, 'the déport is measured from the near wall to the left of the carcass');
  assert.ok(Math.abs(r.x1 - (r.x0 + r.L)) < 0.05, 'the far wall is not one wall-length away');
  assert.equal(r.zBack, g.P, 'the back wall rides the fond plane, not the door face');
});

/* The reference editor lets the shop draw walls anywhere, not one rectangle the fields size. A traced
 * ring therefore has to become the room itself: the box is read back out of the corners, a corner laid
 * inside the carcass is pushed onto the nearest face, and the typed numbers stay parked underneath so
 * « Rectangle » can give the old flat back. */
test('a traced ring of corners is the room the sheet draws', () => {
  const p = base();
  const { g } = buildLayout(p);
  p.room = { on: true, L: 360, D: 340, H: 250, off: 40, wall: 12 };
  const rect = roomOf(p, g);
  assert.equal(rect.poly, null, 'a flat nobody traced grew corners on its own');
  assert.equal(rect.segs.length, 3, 'the typed flat builds a back wall and two returns');
  const boards = () => JSON.stringify(cutList(p).panels.map((x) => [x.kind, x.w, x.h, x.qty]));
  const cutBefore = boards();

  p.room.corners = [[-40, 60], [320, 60], [320, -60], [200, -60], [200, -200], [-40, -200]];
  const r = roomOf(p, g);
  assert.equal(boards(), cutBefore, 'tracing walls moved a board');
  assert.deepEqual(r.poly, p.room.corners, 'the ring was rewritten instead of followed');
  assert.equal(r.segs.length, 6, 'a closed ring of six corners has six legs');
  assert.deepEqual([r.x0, r.x1, r.zBack, r.zFront], [-40, 320, 60, -200], 'the box is not the traced ring');
  assert.deepEqual([r.off, r.L, r.D], [40, 360, 260], 'the flat is measured from the typed field, not the walls');
  assert.equal(r.H, 250);
  assert.equal(r.wall, 12);
  assert.equal(roomOf({ ...p, room: { ...p.room, corners: null } }, g).zFront, -280,
    'the typed depth was spent by the trace');
});

test('a wall laid through the wardrobe is pushed onto its own face', () => {
  const p = base();
  const { g } = buildLayout(p);
  p.room = { on: true, corners: [[-40, 60], [120, 30], [320, -5], [120, -5], [-40, -200]] };
  assert.deepEqual(roomOf(p, g).poly, [[-40, 60], [120, 65], [320, -5], [120, -15], [-40, -200]],
    'a corner inside the carcass was left standing in it');
  // A ring the shop traced around half the wardrobe still has to hold all of it: the box feeds the floor,
  // the ceiling and the lamps, and a wardrobe poking through a wall is a lie the render cannot tell.
  const tiny = roomOf({ ...p, room: { on: true, corners: [[100, 20], [140, 20], [120, 40]] } }, g);
  assert.ok(tiny.x0 <= -5 && tiny.x1 >= g.L + 5 && tiny.zFront <= -15 && tiny.zBack >= g.P,
    `the traced box ${JSON.stringify(tiny)} does not hold the ${g.L} × ${g.P} carcass`);
  // A corner at zero is the door plane, not an empty field.
  assert.deepEqual(roomOf({ ...p, room: { on: true, corners: [[0, 60], [320, 60], [320, 12], [0, 12]] } }, g).poly,
    [[-5, 60], [320, 60], [320, 12], [-5, 12]], 'a traced corner on the zero axis fell back to the default');
});

test('junk corners fall back to the typed flat instead of a NaN wall', () => {
  const p = base();
  const { g } = buildLayout(p);
  p.room = { on: true, L: 360, D: 340, H: 250, off: 40, wall: 12, corners: ['x', null, [1], [NaN, NaN]] };
  assert.equal(roomOf(p, g).poly, null, 'two points make a wall, not a room');
  p.room.corners = [[1e9, 1e9], [-1e9, -1e9], [0, 0], [40, 40]];
  const r = roomOf(p, g);
  assert.ok(r.poly && r.poly.length === 4, 'a ring of four points was refused');
  assert.deepEqual([r.x0, r.x1, r.zBack, r.zFront], [-260, 500, 100, -200], 'the traced ring was never clamped');
  assert.ok(!/NaN|Infinity/.test(String(plan(p, OPT({ doors: true })))), 'the plan leaked a corner');
});

test('a drawn room costs the plan paper, never a board', () => {
  const p = base();
  p.modules.forEach((m) => { m.open = 100; });
  const boards = () => JSON.stringify(cutList(p).panels.map((x) => [x.kind, x.w, x.h, x.qty]));
  const cutBefore = boards();
  const plain = plan(p, OPT({ doors: true }));
  p.room = { ...p.room, on: true };
  const room = plan(p, OPT({ doors: true }));
  assert.equal(boards(), cutBefore, 'the walls changed the cut list');
  assert.match(room, /3,60 × 3,40/, 'the room is never labelled in its own metres');
  assert.ok(!/3,60 × 3,40/.test(plain), 'a room nobody drew still speaks');
  const box = (svg) => /viewBox="([-\d. ]+)"/.exec(String(svg))[1].split(' ').map(Number);
  const [px, py, pw, ph] = box(plain);
  const [rx, ry, rw, rh] = box(room);
  assert.ok(rw - pw < 90 && rx - px > -90, `the walls swallow the drawing: ${pw} → ${rw} cm wide`);
  assert.ok(Math.abs(rh - ph) < 40 && Math.abs(py - ry) < 2, 'the walls moved the front bands of the figure');
});

test('a leaf swings out of the front plane, not through the wall behind it', () => {
  const p = base();
  p.modules.forEach((m) => { m.open = 100; });
  p.room = { ...p.room, on: true };
  const s = String(plan(p, OPT({ doors: true })));
  // The swing is the only polyline that leaves the front plane in a run of steps; a carcass outline
  // starts with the same "M<x> 0L" and would be read as a leaf by a looser pattern.
  const swings = (svg) => [...String(svg).matchAll(/ d="([^"]+)"/g)].map((m) => m[1])
    .filter((d) => /^M[-\d.]+ 0L/.test(d) && (d.match(/L/g) || []).length > 6);
  const arcs = swings(s);
  assert.ok(arcs.length >= 2, 'an open hinged door drew no swing');
  const ys = (d) => [...d.matchAll(/ ([-\d.]+)/g)].map((m) => Number(m[1]));
  arcs.forEach((d) => {
    const v = ys(d);
    assert.ok(Math.max(...v) <= 0.01, `a leaf swings behind the fond: ${d.slice(0, 40)}`);
    assert.ok(Math.min(...v) < -30, 'a 100° swing barely left the hinge');
  });
  const closed = base();
  closed.modules.forEach((m) => { m.open = 0; });
  assert.equal(swings(plan(closed, OPT({ doors: true }))).length, 0, 'a shut door still draws its swing');
});

// The room is drawn by hand in the reference app, so the figure has to be the control — with the same
// numbers the fields hold and the same roomOf the render reads, or the shop drags one wardrobe and buys
// another.
test('the room editor hands the three numbers to the pointer', () => {
  const p = base();
  assert.equal(roomEditor(p), '', 'a room nobody drew gets no figure');
  p.room = { ...p.room, on: true };
  const { g } = buildLayout(p);
  const s = String(roomEditor(p));
  assert.ok(!/NaN|undefined/.test(s), 'the figure leaked a number');
  assert.deepEqual([...s.matchAll(/data-h="(\w+)"/g)].map((m) => m[1]).sort(), ['D', 'L', 'off'],
    'a handle is missing or invented');
  assert.equal((s.match(/tabindex="0"/g) || []).length, 3, 'a handle no keyboard can reach');
  assert.match(s, /3,60 × 3,40/, 'the room is not signed in metres');
  const box = (h) => {
    const m = new RegExp(`<rect[^>]*data-h="${h}"[^>]*/>`).exec(s);
    return /x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(m[0]).slice(1).map(Number);
  };
  assert.deepEqual(box('off'), [0, 0, g.L, g.P], 'the carcass is not the footprint the engine lays out');
  assert.ok(box('L')[0] >= g.L, 'the right wall was drawn inside the wardrobe');
  // a 340 cm flat must not shrink the carcass to a sliver: the threshold is broken off, not followed
  const [, vy, , vh] = /viewBox="([-\d. ]+)"/.exec(s)[1].split(' ').map(Number);
  assert.ok(vh < g.P + 170, `the figure is ${vh} cm tall for a ${g.P} cm carcass`);
  assert.equal((s.match(/class="brk"/g) || []).length, 2, 'a 340 cm flat is drawn whole instead of broken off');
  const shallow = base();
  shallow.room = { on: true, L: 300, D: 80, H: 250, off: 10, wall: 12 };
  assert.equal((String(roomEditor(shallow)).match(/class="brk"/g) || []).length, 0,
    'a room that fits on the figure still wears break marks');
});

const inkWidths = (svg) => [...String(svg).matchAll(/stroke-width="([\d.]+)"/g)].map((m) => Number(m[1]));

test('a phone gets the perspective with every line still on the paper', () => {
  const s = String(axo(base(), OPT({ quality: 'shaded' })));
  const before = inkWidths(s);
  // The box the sheet really gives the perspective on a 430×932 phone: 336 CSS px over a 280-unit viewBox,
  // measured in Chrome, not assumed. DPR 2 is a mid-range handset.
  const dev = (w) => (336 / 280) * 2 * w;
  const floor = inkFloor(336 / 280, 2);
  const after = inkWidths(guardInk(s, floor));
  assert.ok(before.filter((w) => dev(w) < MIN_INK_PX).length > before.length / 2,
    `${before.filter((w) => dev(w) < MIN_INK_PX).length}/${before.length} strokes were already safe — the guard proved nothing`);
  assert.equal(after.length, before.length, 'the guard moved a stroke out of the drawing');
  assert.ok(after.every((w) => dev(w) >= MIN_INK_PX - 0.01), 'a line stayed under the ink floor after the lift');
  before.forEach((w, i) => assert.ok(after[i] >= w - 1e-9, `stroke ${i} was thinned from ${w} to ${after[i]}`));
  assert.equal(Math.max(...after), Math.max(...before), 'the heaviest ink in the drawing changed');
  assert.equal(guardInk(guardInk(s, floor), floor), guardInk(s, floor), 'the guard is not idempotent');
});

test('a screen with room to spare is left exactly as drawn', () => {
  const s = String(axo(base(), OPT({ quality: 'shaded' })));
  assert.equal(guardInk(s, inkFloor(6, 1)), s, 'ink was lifted where every line already had a device pixel');
  assert.equal(guardInk(s, 0), s, 'a floor of zero rewrote the figure anyway');
});

test('the ink floor is a statement about device pixels', () => {
  assert.equal(inkFloor(2, 3), inkFloor(6, 1), 'a drawing twice as big and a screen twice as sharp were not the same case');
  assert.equal(inkFloor(0.1, 1), INK_MAX, 'a collapsed container was free to turn hairlines into slabs');
  assert.equal(inkFloor(0, 1), 0, 'a figure with no box got an ink floor');
  assert.equal(inkFloor(2, 0), inkFloor(2, 1), 'a device ratio of zero erased the floor');
  assert.ok(MIN_INK_PX > 0.4 && MIN_INK_PX < 1, 'the floor is no longer a sub-pixel target');
});

/* Bidi is a correctness bug, not a typographic taste: between two European numbers U+00D7 is a neutral,
 * so an Arabic paragraph renders «280×207» as «207×280» — the same board turned on its side. */
test('a dimension run is isolated without changing one readable character', () => {
  assert.equal(guardBidi('280×207'), '<bdi>280×207</bdi>');
  assert.equal(guardBidi('62 × 40 mm'), '<bdi>62 × 40</bdi> mm');
  assert.equal(guardBidi('240×240×60'), '<bdi>240×240×60</bdi>', 'a chain of cotes is one run, not two');
  assert.equal(guardBidi('×'), '×', 'a lone close sign has nothing to reorder');
  assert.equal(guardBidi(''), '');
  const src = '<p class="a">L 240×236,4×60</p> et 60×15';
  const once = guardBidi(src);
  assert.equal(guardBidi(once), once, 'guarding twice must not stack wrappers');
  const strip = (h) => h.replace(/<[^>]*>/g, '');
  assert.equal(strip(once), strip(src), 'the reader gets exactly the characters the app wrote');
  assert.equal(once.match(/<bdi>/g).length, 2, 'one wrapper per dimension run, and none inside a tag');
});

test('the guard stays out of the drawings and out of attributes', () => {
  const fig = '<svg viewBox="0 0 280 207"><text x="10" y="10">240×60</text></svg>';
  assert.equal(guardBidi(fig), fig, 'a wrapper inside SVG moves the centre of a cote');
  assert.equal(guardBidi('<i title="62 × 40 mm">62 × 40</i>'), '<i title="62 × 40 mm"><bdi>62 × 40</bdi></i>',
    'an attribute is not text: markup in a tooltip would be read aloud');
  const mixed = '<p>280×207</p>' + fig + '<i>59×236</i>';
  const out = guardBidi(mixed);
  assert.ok(out.includes(fig), 'the figure came through untouched');
  assert.equal(out.match(/<bdi>/g).length, 2, 'both prose runs were isolated');
});
