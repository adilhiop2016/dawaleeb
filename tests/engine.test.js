import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone } from '../src/core/model.js';
import { normalize, buildLayout, cutList, hardware, doorHinges } from '../src/core/geometry.js';
import { advisories } from '../src/core/rules.js';
import { nest, nestSummary } from '../src/core/nest.js';
import { quote } from '../src/core/price.js';

test('module widths fill the external width exactly', () => {
  const p = normalize(clone(defaultProject()));
  const t = p.global.panel;
  const sum = p.modules.reduce((s, m) => s + m.w, 0);
  assert.ok(Math.abs(sum + t * (p.modules.length + 1) - p.global.L) < 0.2, `sum=${sum}`);
});

test('rows stack between top and bottom panel', () => {
  const p = normalize(clone(defaultProject()));
  const { mods, g } = buildLayout(p);
  mods.forEach((m) => {
    assert.equal(m.rows[0].y1, g.H - g.panel);
    const last = m.rows.at(-1);
    assert.ok(Math.abs(last.y0 - (g.plinth + g.panel)) < 0.4, `bottom=${last.y0}`);
    m.rows.forEach((r) => assert.ok(r.h >= 12, `row too small ${r.h}`));
  });
});

test('cut list has structure, doors and drawer parts', () => {
  const { panels, stats } = cutList(clone(defaultProject()));
  const kinds = {};
  panels.forEach((x) => (kinds[x.kind] = (kinds[x.kind] || 0) + x.qty));
  assert.equal(kinds.side, 2);
  assert.equal(kinds.upright, 1);
  assert.equal(kinds.door, 4);
  assert.ok(kinds.drawerFront === 3 && kinds.drawerSide === 6 && kinds.drawerBottom === 3);
  assert.ok(stats.m2 > 5 && stats.ml > 3 && stats.pieces > 20);
});

test('back panel thickness is honoured and no duplicate shelves', () => {
  const p = clone(defaultProject());
  const { panels } = cutList(p);
  const { mods } = buildLayout(normalize(clone(p)));
  mods.forEach((m) => {
    const shelves = panels.filter((x) => x.kind === 'shelf' && x.moduleId === m.id);
    assert.equal(shelves.length, m.rows.length - 1, `module ${m.id} shelves`);
  });
  assert.ok(panels.some((x) => x.kind === 'back' && x.t === p.global.back));
});

test('hardware scales with doors and drawers', () => {
  const hw = Object.fromEntries(hardware(clone(defaultProject())).map((h) => [h.key, h.qty]));
  assert.equal(hw.hinge, 4 * doorHinges(233));
  assert.equal(hw.slide, 3);
  assert.ok(hw.handle >= 7);
  assert.ok(hw.rail >= 1);
});

test('rules warn on oversized drawers and shelves', () => {
  const p = clone(defaultProject());
  p.modules = [{ id: 'm1', w: 110, doors: 2, rows: [{ id: 'a', type: 'drawer', h: 20, qty: 3 }] }];
  p.flexRow = 'a';
  const avis = advisories(p);
  assert.ok(avis.some((a) => a.fr.includes('glisse fléchit')));
  assert.ok(avis.some((a) => a.fr.includes('fond de 3 mm')));
});

test('sliding doors need depth', () => {
  const p = clone(defaultProject());
  p.global.doorType = 'sliding';
  p.global.P = 50;
  assert.ok(advisories(p).some((a) => /Coulissant/.test(a.fr)));
});

test('nesting places every piece inside the sheet', () => {
  const { panels } = cutList(clone(defaultProject()));
  const n = nest(panels);
  const totalPlaced = Object.values(n).reduce((s, v) => s + v.sheets.reduce((a, x) => a + x.pieces.length, 0), 0);
  const totalWanted = panels.reduce((s, x) => s + x.qty, 0);
  assert.equal(totalPlaced + Object.values(n).reduce((s, v) => s + v.overflow.length, 0), totalWanted);
  Object.values(n).forEach((v) =>
    v.sheets.forEach((sh) =>
      sh.pieces.forEach((pc) => {
        assert.ok(pc.x >= 0 && pc.y >= 0 && pc.x + pc.w <= 280.001 && pc.y + pc.h <= 207.001, `out of sheet ${pc.w}x${pc.h}`);
      })
    )
  );
  const sum = nestSummary(n);
  sum.forEach((s) => assert.ok(s.avgFill > 0 && s.avgFill <= 100));
});

test('pieces do not overlap on a sheet', () => {
  const { panels } = cutList(clone(defaultProject()));
  const n = nest(panels);
  Object.values(n).forEach((v) =>
    v.sheets.forEach((sh) => {
      for (let i = 0; i < sh.pieces.length; i++)
        for (let j = i + 1; j < sh.pieces.length; j++) {
          const a = sh.pieces[i];
          const b = sh.pieces[j];
          const ov = a.x < b.x + b.w - 0.01 && a.x + a.w - 0.01 > b.x && a.y < b.y + b.h - 0.01 && a.y + a.h - 0.01 > b.y;
          assert.ok(!ov, `overlap ${a.ref} / ${b.ref}`);
        }
    })
  );
});

test('quote is cost + margin in MAD', () => {
  const q = quote(clone(defaultProject()), 25);
  assert.equal(q.price, q.cost + q.margin);
  assert.ok(q.cost > 1000 && q.cost < 20000, `cost=${q.cost}`);
});
