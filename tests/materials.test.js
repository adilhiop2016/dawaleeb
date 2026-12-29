import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate } from '../src/core/model.js';
import { cutList, buildLayout, doorLeaves, doorSwing } from '../src/core/geometry.js';
import { BOARDS, board, resolveMat, matPrice, isGrained, isGlass, sheetOf, faceInk } from '../src/core/materials.js';
import { quote } from '../src/core/price.js';
import { nest } from '../src/core/nest.js';
import { rowProps, rng } from '../src/core/props.js';
import { advisories } from '../src/core/rules.js';
import * as V from '../src/core/views.js';
import { cncModel, toXml, panelHoles } from '../src/core/cnc.js';

const base = () => clone(defaultProject());

test('every cut piece carries a real material code and matching thickness', () => {
  const { panels } = cutList(base());
  panels.forEach((pv) => {
    assert.ok(BOARDS[pv.mat], `material missing on ${pv.kind}`);
    if (pv.kind !== 'shelf' && pv.kind !== 'upright' && pv.kind !== 'side' && pv.kind !== 'top' && pv.kind !== 'bottom' && pv.kind !== 'plinth' && pv.kind !== 'shoe') {
      assert.equal(pv.t, board(pv.mat).t, `${pv.kind} thickness follows its board`);
    }
  });
  assert.ok(new Set(panels.map((p) => p.mat)).size >= 2, 'at least carcass and back differ');
});

test('changing the board material changes the price, not the geometry', () => {
  const a = base();
  const b = base();
  b.global.mat.body = 'noyer18';
  const ga = cutList(a).stats;
  const gb = cutList(b).stats;
  assert.equal(ga.m2, gb.m2);
  assert.equal(ga.pieces, gb.pieces);
  assert.ok(quote(b, 25).cost > quote(a, 25).cost, 'noyer costs more than blanc');
  assert.ok(quote(b, 25).boards.some((x) => x.mat === 'noyer18'));
});

test('price override per material is honoured and grouping stays complete', () => {
  const p = base();
  p.matPrices.blanc18 = 1000;
  const { stats } = cutList(p);
  const q = quote(p, 0, { bySheet: false });
  const boards = q.boards.reduce((s, v) => s + v.total, 0);
  const expected = Object.values(stats.byMat).reduce((s, v) => s + Math.round(v.m2 * matPrice(p, v.mat)), 0);
  assert.equal(boards, expected);
  assert.ok(q.boards.find((v) => v.mat === 'blanc18').unit === 1000);
  const grouped = Object.values(stats.byMat).reduce((s, v) => s + v.m2, 0);
  assert.ok(Math.abs(grouped - stats.m2) < 0.3, `byMat total ${grouped} vs ${stats.m2}`);
});

test('nesting groups per material with its own sheet size', () => {
  const p = base();
  const { panels } = cutList(p);
  const n = nest(panels);
  assert.ok(n.blanc18 && n.mdf3blanc, 'carcass and back nested separately');
  assert.equal(n.blanc18.code, BOARDS.blanc18.code);
  const placed = n.blanc18.sheets.reduce((s, sh) => s + sh.pieces.length, 0);
  const wanted = panels.filter((x) => x.mat === 'blanc18').reduce((s, x) => s + x.qty, 0);
  assert.equal(placed + (n.blanc18.overflow.length || 0), wanted);
});

test('cnc export names the material on each part', () => {
  const xml = toXml(cncModel(base()));
  assert.ok(xml.includes(`material="${BOARDS.blanc18.code}"`));
  assert.ok(xml.includes(`material="${BOARDS.mdf3blanc.code}"`));
});

test('door leaves sit closed at 0 deg and reach full depth at 90 deg', () => {
  const p = base();
  const { g, mods } = buildLayout(p);
  doorLeaves(g, mods[0]).forEach((lf) => {
    const c = doorSwing(lf, 0);
    assert.ok(Math.abs(c.fz) < 1e-9, 'closed leaf stays in the door plane');
    assert.ok(Math.abs(Math.abs(c.fx - lf.hx) - lf.dw) < 1e-6, 'closed tip is one leaf width from the hinge');
    const q = doorSwing(lf, 90);
    assert.equal(Math.round(q.fx * 100) / 100, Math.round(lf.hx * 100) / 100);
    assert.ok(Math.abs(Math.abs(q.fz) - lf.dw) < 1e-6, 'at 90 deg the tip is at full reach');
    const o = doorSwing(lf, 120);
    assert.ok(o.fx * lf.dir < lf.hx * lf.dir, 'past 90 deg the tip folds back');
  });
});

test('views stay finite for every quality and door angle', () => {
  const p = base();
  p.view.contents = true;
  p.modules.forEach((m) => { m.open = 95; });
  ['line', 'shaded', 'real'].forEach((quality) => {
    p.view.quality = quality;
    [V.axo(p, p.view), V.front(p, p.view), V.plan(p, p.view), V.section(p, 60, p.view)].forEach((s, i) => {
      assert.ok(s.startsWith('<svg'), `view ${quality}#${i}`);
      assert.ok(!/NaN|undefined|Infinity/.test(s), `no broken numbers in ${quality}#${i}`);
    });
  });
});

test('opening doors and toggling contents never moves the cut list', () => {
  const a = base();
  const b = base();
  b.view.quality = 'real';
  b.view.contents = true;
  b.modules.forEach((m) => { m.open = 110; });
  assert.deepEqual(cutList(a).panels, cutList(b).panels);
});

test('clothes placement is deterministic and stays inside the compartment', () => {
  const p = base();
  const { g, mods } = buildLayout(p);
  const m = mods[0];
  const src = p.modules.find((x) => x.id === m.id);
  const run = (seed) => src.rows.flatMap((r) => rowProps(g, m, m.rows.find((x) => x.id === r.id), { seed, fill: r.fill }));
  const one = run('dlo-1');
  const two = run('dlo-1');
  assert.deepEqual(one, two, 'same seed gives the same layout');
  assert.notDeepEqual(one, run('dlo-2'), 'another seed shuffles the wardrobe');
  assert.ok(one.length > 4, 'compartments actually get filled');
  const hangs = ['shirt', 'dress', 'trouser'];
  one.forEach((it) => {
    const row = m.rows.find((x) => it.y <= x.y1 + 0.5 && it.y >= x.y0 - 0.5);
    assert.ok(row, `${it.kind} sits in a compartment`);
    const half = (it.wid || 10) / 2;
    assert.ok(it.x - half >= m.x0 - 0.5 && it.x + half <= m.x0 + m.w + 0.5, `${it.kind} x=${it.x.toFixed(1)} overflows column ${m.x0}..${m.x0 + m.w}`);
    const top = hangs.includes(it.kind) ? it.y : it.y + (it.hei || (it.layers || 1) * 5.2);
    const bottom = hangs.includes(it.kind) ? it.y - 3 - it.len : it.y;
    assert.ok(top <= row.y1 + 0.5, `${it.kind} taller than ${row.type} (${top.toFixed(1)} > ${row.y1})`);
    assert.ok(bottom >= row.y0 - 0.5, `${it.kind} under the floor of ${row.type}`);
  });
});

test('empty fill leaves the compartment bare but keeps the boards', () => {
  const p = base();
  p.modules[0].rows.forEach((r) => { r.fill = 0; });
  const { g, mods } = buildLayout(p);
  const m = mods[0];
  const items = m.rows.flatMap((r) => rowProps(g, m, r, { seed: 'x', fill: (p.modules[0].rows.find((x) => x.id === r.id) || {}).fill }));
  assert.equal(items.length, 0);
  assert.equal(cutList(p).stats.pieces, cutList(base()).stats.pieces);
});

test('the seeded generator is uniform enough and repeatable', () => {
  const a = Array.from({ length: 200 }, rng('same'));
  const b = Array.from({ length: 200 }, rng('same'));
  assert.deepEqual(a, b);
  assert.ok(a.every((v) => v >= 0 && v < 1));
  assert.ok(Math.abs(a.reduce((s, v) => s + v, 0) / a.length - 0.5) < 0.12);
});

test('legacy projects keep their thickness by picking a matching board', () => {
  const legacy = { meta: { name: 'x' }, global: { L: 200, H: 220, P: 58, panel: 15, back: 3 }, view: { shade: true }, materials: {}, modules: [{ id: 'm1', w: 100, doors: 2, rows: [{ id: 'r1', type: 'shelf', h: 100 }] }] };
  const p = hydrate(legacy);
  assert.equal(p.global.panel, 15, 'a 15 mm carcass is not silently rebuilt in 18 mm');
  assert.equal(board(resolveMat(p, null, 'body')).t, 15);
  assert.equal(p.view.quality, 'shaded', 'the old shade switch maps to the new renderer');
  assert.equal(p.modules[0].open, 0);
});

test('doors left open are reported by the rules', () => {
  const p = base();
  p.modules[0].doors = 3;
  p.modules[0].open = 70;
  const avis = advisories(p);
  assert.ok(avis.some((a) => /charnées du même côté|evenements/.test(a.fr) || /débattement/.test(a.fr)), JSON.stringify(avis.map((a) => a.fr)));
  const closed = advisories(base());
  assert.ok(!closed.some((a) => /débattement/.test(a.fr)), 'no swing warning while closed');
});

test('clothes are sized from the fitted row, not the requested height', () => {
  const p = defaultProject();
  p.view.contents = true;
  p.modules[0].rows[1] = { id: 'r2', type: 'hanging', h: 200, fill: 1 };
  const { g, mods } = buildLayout(p);
  const m = mods[0];
  const row = m.rows.find((r) => r.type === 'hanging');
  assert.ok(row.h < 200, `the flex row was fitted down to ${row.h} cm`);
  const items = V.propsFor(p, g, m, { seed: 'x', contents: true });
  assert.ok(items.length > 0);
  items.filter((it) => it.len != null).forEach((it) => {
    const hem = it.y - 3 - it.len;
    assert.ok(it.y <= row.y1 + 0.1 && hem >= row.y0 - 0.1, `${it.kind} ${hem.toFixed(1)}..${it.y.toFixed(1)} inside hanging ${row.y0}..${row.y1}`);
  });
  assert.ok(items.some((it) => it.len != null), 'the penderie is filled');
});

test('every gradient and pattern a view paints with is emitted in that view', () => {
  const p = hydrate(base());
  p.modules[0].mat = { body: 'noyer18', door: 'laqueNoir' };
  p.modules[1].mat = { body: 'chene18', door: 'beton18' };
  p.modules.forEach((m) => (m.open = 75));
  ['line', 'shaded', 'real'].forEach((quality) => {
    const opt = { quality, contents: true, doors: true, seed: 'qa' };
    const views = { axo: V.axo(p, opt), front: V.front(p, opt), plan: V.plan(p, opt), section: V.section(p, 60, opt) };
    Object.entries(views).forEach(([name, svg]) => {
      const ids = new Set([...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
      const missing = [...new Set([...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]))].filter((r) => !ids.has(r));
      assert.deepEqual(missing, [], `${name} paints with undefined defs at ${quality}: ${missing.join(' ')}`);
      if (quality === 'real' && (name === 'axo' || name === 'front')) {
        assert.ok([...svg.matchAll(/<pattern /g)].length >= 3, `${name} has no grain tiles in real quality`);
      }
    });
  });
});

test('sliding columns draw closed and never inherit the swing angle', () => {
  const p = base();
  p.global.doorType = 'sliding';
  p.modules.forEach((m) => { m.open = 95; });
  p.view.contents = false;
  const { g, mods } = buildLayout(p);
  const svg = [V.axo(p, p.view), V.front(p, p.view), V.plan(p, p.view), V.section(p, 60, p.view)];
  svg.forEach((s, i) => {
    assert.ok(s.startsWith('<svg'), `view #${i}`);
    assert.ok(!/NaN|undefined|Infinity/.test(s), `no broken numbers in view #${i}`);
  });
  const leaves = doorLeaves(g, mods[0]);
  assert.ok(leaves.every((lf) => lf.slide && lf.track != null), 'leaves are marked for the sliding kinematics');
});

test('a mirrored board is a plate the shop mounts, not a colour it paints', () => {
  const silver = BOARDS.miro4;
  const brz = BOARDS.miroBrz;
  assert.equal(silver.look.kind, 'mirror');
  assert.equal(brz.look.kind, 'mirror');
  assert.notEqual(silver.look.base, BOARDS.blanc18.look.base, 'a mirror is not white melamine');
  assert.notEqual(brz.look.vein, silver.look.vein, 'bronze has its own grazing cast');
  assert.ok(silver.t <= 5 && brz.t <= 5, 'a mirrored plate fits the back role the atelier mounts it in');
  assert.equal(isGrained('miro4'), false, 'nothing in a mirror runs along a direction');
  assert.deepEqual(sheetOf('miro4'), { W: 214, H: 305 }, 'the market sells mirrors in the tall format');
  assert.equal(resolveMat(base(), null, 'back'), 'mdf3blanc', 'the default project is unchanged');

  // the paint: a streak gradient, and no turbulence asked for a frequency the board does not have
  const p = base();
  p.modules.forEach((m) => { m.mat = { ...m.mat, back: 'miro4' }; });
  p.global.mat.back = 'miro4';
  const svg = V.axo(p, { quality: 'real', contents: true, doors: true, dims: false, labels: false, seed: 'mir' });
  assert.ok(!/NaN|undefined|Infinity/.test(svg), 'the mirrored back paints clean numbers');
  assert.ok(!/baseFrequency="0 0"/.test(svg), 'a mirror never asks the grain filter for its frequency');
  assert.ok(/#e8eeef/i.test(svg), 'the silver face is painted, not the dark backing');
  assert.ok(/url\([^)]*miro4pf\)/.test(svg), 'the mirrored back uses the streak tile');
  assert.ok(!/url\([^)]*miro4I\)/.test(svg), 'the interior of a mirrored back is reflective, not a shadow box');
  assert.equal(faceInk(silver.look), '#1d1d1f', 'the cote on a silver plate stays dark ink');
  assert.equal(faceInk(BOARDS.noyer18.look), BOARDS.noyer18.look.vein, 'a figured board keeps its own vein');
});

test('a row can be a pane, and a pane is cut rather than worked', () => {
  assert.equal(isGlass('vitre8'), true, 'the catalogue sells 8 mm float');
  assert.equal(isGlass('blanc18'), false, 'a board is not glass because it is pale');
  assert.equal(isGrained('vitre8'), false, 'glass has no fibre to respect');
  assert.equal(faceInk(BOARDS.vitre8.look), '#1d1d1f', 'the cote on a pane stays dark ink');
  assert.deepEqual(sheetOf('vitre8'), { W: 214, H: 305 }, 'the glazier sells the tall format, not the 280 board');
  assert.ok(BOARDS.vitre8.t < 15 && BOARDS.vitre8.t > 5, 'an 8 mm pane answers no panel role, which is why it is a row choice');

  const p = base();
  const rows = p.modules[0].rows;
  rows[1].mat = 'vitre8';
  const { panels } = cutList(p);
  const shelf = (m) => panels.find((x) => x.kind === 'shelf' && x.mat === m);
  const pane = shelf('vitre8');
  const board18 = shelf('blanc18');
  assert.equal(pane.t, 8, 'the piece is listed at the pane thickness, not the carcass one');
  assert.equal(board18.t, 18, 'the rows that were not touched keep the module board');
  assert.equal(pane.et, 0, 'a pane carries no PVC band');
  assert.equal(pane.ml, 0, 'and bills no edge metre — the polish is inside the sheet price');
  assert.equal(pane.holes, 0, 'no shelf-pin hole is bored into glass');
  assert.deepEqual(panelHoles(pane), [], 'the CNC file gets an outline only for the pane');
  assert.equal(panelHoles(board18).length, 4, 'a melamine shelf still gets its four pins');
  assert.equal(pane.grain, null, 'nothing in a pane runs along a direction');

  const q = quote(p);
  const glassLine = q.boards.find((b) => b.mat === 'vitre8');
  assert.ok(glassLine, 'the quote shows the glass as its own material line');
  assert.equal(glassLine.unit, BOARDS.vitre8.mad, 'priced by the square metre of pane');
  assert.ok(!q.edge.lines.some((l) => l.ml > q.edge.ml), 'edge metres stay the melamine ones');

  // the paint: the streak gradient, and no turbulence asked for a frequency the pane does not have
  const svg = V.axo(p, { quality: 'real', contents: true, doors: true, dims: false, labels: false, seed: 'glz' });
  assert.ok(!/NaN|undefined|Infinity/.test(svg), 'the glazed shelf paints clean numbers');
  assert.ok(!/baseFrequency="0 0"/.test(svg), 'a pane never asks the grain filter for its frequency');
  assert.ok(/url\([^)]*vitre8pt\)/.test(svg), 'the shelf seen from above is painted as a pane, not as the module board');
  assert.ok(/vitre8I/.test(svg), 'the cabinet stays lit behind a shelf — you look through it, not at it');

  // an old project, which never wrote the key, quotes exactly as it did
  const plain = base();
  assert.deepEqual(quote(plain), quote(hydrate(JSON.stringify(plain))), 'hydrate is a no-op for rows without a board');
});

test('every board in the catalogue is complete, distinct and paints in real quality', () => {
  const keys = Object.keys(BOARDS);
  assert.equal(new Set(keys.map((k) => BOARDS[k].code)).size, keys.length, 'codes are unique');
  for (const k of keys) {
    const b = BOARDS[k];
    assert.ok(/^#[0-9a-f]{6}$/i.test(b.look.edge) && /^#[0-9a-f]{6}$/i.test(b.look.base), `${k} has a malformed tone`);
  }
  keys.forEach((k) => {
    const b = BOARDS[k];
    assert.ok(b.t > 0 && b.mad > 0 && b.ar && b.fr && b.code, `${k} is incomplete`);
    const p = base();
    p.global.mat.body = k;
    p.global.mat.door = k;
    const svg = V.axo(p, { quality: 'real', contents: false, dims: false, labels: false, seed: 'cat' });
    assert.ok(svg.startsWith('<svg') && !/NaN|undefined|Infinity/.test(svg), `${k} paints undefined tones`);
  });
});
