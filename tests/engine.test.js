import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone } from '../src/core/model.js';
import { normalize, buildLayout, cutList, hardware, doorHinges, doorLeaves, doorSpan, drawerStack, drawerFrontH, cm } from '../src/core/geometry.js';
import { advisories } from '../src/core/rules.js';
import { nest, nestSummary } from '../src/core/nest.js';
import { quote } from '../src/core/price.js';

test('module widths fill the external width exactly', () => {
  const p = normalize(clone(defaultProject()));
  // global.panel comes from the catalogue in mm; the engine moves in cm.
  const t = cm(p.global.panel);
  const sum = p.modules.reduce((s, m) => s + m.w, 0);
  assert.ok(Math.abs(sum + t * (p.modules.length + 1) - p.global.L) < 0.2, `sum=${sum}`);
});

test('rows stack between top and bottom panel', () => {
  const p = normalize(clone(defaultProject()));
  const { mods, g } = buildLayout(p);
  mods.forEach((m) => {
    assert.equal(m.rows[0].y1, g.H - cm(g.panel));
    const last = m.rows.at(-1);
    assert.ok(Math.abs(last.y0 - (g.plinth + cm(g.panel))) < 0.4, `bottom=${last.y0}`);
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

test('drawer bank splits its row height across the fronts', () => {
  const p = clone(defaultProject());
  p.global.L = 84;
  p.global.H = 100;
  p.modules = [{ id: 'm1', w: 80, doors: 1, rows: [{ id: 'a', type: 'drawer', h: 60, qty: 3 }] }];
  p.flexRow = 'a';
  const row = buildLayout(p).mods[0].rows[0];
  const fronts = drawerStack(row);
  assert.equal(fronts.length, 3);
  fronts.forEach((f) => {
    assert.ok(f.y1 <= row.y1 + 1e-6 && f.y0 >= row.y0 - 1e-6, `front ${f.y0}..${f.y1} inside ${row.y0}..${row.y1}`);
    assert.ok(f.h >= 12, `each drawer gets ${f.h} cm of slide room`);
  });
  assert.ok(fronts[1].y1 < fronts[0].y0, 'fronts are stacked with a reveal between them');
  const df = cutList(p).panels.find((x) => x.kind === 'drawerFront');
  assert.equal(df.h, drawerFrontH(row));
  assert.ok(advisories(p).every((a) => !/glisse/.test(a.fr)), 'a sane bank raises no slide warning');
});

test('a bank too thin for slides is reported per drawer', () => {
  const p = clone(defaultProject());
  p.modules = [{ id: 'm1', w: 80, doors: 1, rows: [{ id: 'a', type: 'drawer', h: 20, qty: 3 }] }];
  p.global.H = 40;
  p.global.plinth = 0;
  const avis = advisories(p);
  assert.ok(avis.some((a) => /minimum 12 cm/.test(a.fr)));
});

const sliding = () => {
  const p = clone(defaultProject());
  p.global.L = 300;
  p.global.H = 250;
  p.global.P = 65;
  p.global.plinth = 10;
  p.global.doorType = 'sliding';
  p.modules = [
    { id: 'm1', w: 150, doors: 2, mat: {}, rows: [{ id: 'a', type: 'reserve', h: 50 }, { id: 'b', type: 'hanging', h: 150 }] },
    { id: 'm2', w: 150, doors: 2, mat: {}, rows: [{ id: 'c', type: 'shelf', h: 120 }, { id: 'd', type: 'drawer', h: 60, qty: 3 }] },
  ];
  p.flexRow = 'b';
  return normalize(p);
};

test('sliding leaves cover their own column, never the whole wardrobe', () => {
  const p = sliding();
  const { g, mods } = buildLayout(p);
  const doors = cutList(p).panels.filter((x) => x.kind === 'door');
  mods.forEach((m) => {
    const leaves = doorLeaves(g, m);
    assert.equal(leaves.length, 2, `column ${m.id} leaves`);
    assert.ok(Math.abs(leaves.at(-1).x1 - leaves[0].x0 - m.outerW) < 0.6, `leaves span ${m.outerW}, got ${leaves.at(-1).x1 - leaves[0].x0}`);
    assert.ok(leaves[0].dw < 110, `leaf of ${leaves[0].dw} cm is too wide for a two-track kit`);
    assert.ok(leaves.every((lf) => lf.x0 >= 0 && lf.x1 <= g.L), `leaf ${leaves[0].x0}..${leaves.at(-1).x1} outside 0..${g.L}`);
    const billed = doors.find((x) => x.moduleId === m.id);
    assert.equal(billed.w, leaves[0].dw, 'the billed leaf is the drawn leaf');
    assert.equal(billed.qty, leaves.length);
    assert.equal(billed.h, doorSpan(g).h, 'the billed height is the drawn height');
  });
});

test('a column left with one door still gets the two-leaf sliding minimum', () => {
  const p = sliding();
  p.modules[0].doors = 1;
  const { g, mods } = buildLayout(p);
  const leaves = doorLeaves(g, mods[0]);
  assert.equal(leaves.length, 2);
  assert.equal(cutList(p).panels.find((x) => x.kind === 'door' && x.moduleId === 'm1').qty, 2);
});

test('sliding hardware bills rails per metre and one roller set per leaf', () => {
  const hw = Object.fromEntries(hardware(sliding()).map((h) => [h.key, h]));
  assert.equal(hw.hinge, undefined, 'no hinge on a sliding door');
  assert.equal(hw.slideRail.qty, 6, 'two 3 m tracks');
  assert.equal(hw.slideRail.perMl, true);
  assert.equal(hw.slideRoller.qty, 4);
  assert.equal(hw.handle.qty, 7);
});

test('sliding leaves are too wide when a column is too wide', () => {
  const p = sliding();
  p.modules = [{ id: 'm1', w: 264, doors: 2, mat: {}, rows: [{ id: 'a', type: 'shelf', h: 200 }] }];
  p.flexRow = 'a';
  normalize(p);
  const avis = advisories(p);
  assert.ok(avis.some((a) => /trop lourd pour deux rails/.test(a.fr)), 'a 135 cm leaf is flagged');
});

test('the packer never invents a sheet for an oversize piece', () => {
  const panels = [
    { kind: 'big', ar: 'كبير', fr: 'Grand', qty: 1, w: 400, h: 100, t: 18, mat: 'blanc18', ml: 0, m2: 4 },
    { kind: 'tall', ar: 'طويل', fr: 'Haut', qty: 1, w: 210, h: 30, t: 18, mat: 'blanc18', ml: 0, m2: 0.63 },
    { kind: 'ok', ar: 'عادي', fr: 'Normal', qty: 2, w: 60, h: 60, t: 18, mat: 'blanc18', ml: 0, m2: 0.72 },
  ];
  const n = nest(panels);
  assert.equal(n.blanc18.overflow.length, 1, 'only the 400 cm piece is hors-format');
  assert.equal(n.blanc18.overflow[0].w, 400);
  assert.equal(n.blanc18.sheets.length, 1, 'the rest fits on one sheet');
  assert.equal(n.blanc18.sheets.reduce((s, sh) => s + sh.pieces.length, 0), 3);
});

test('the best packing strategy wins and stays repeatable', () => {
  const { panels } = cutList(clone(defaultProject()));
  const a = nest(panels);
  const b = nest(panels);
  assert.deepEqual(nestSummary(a).map((s) => [s.code, s.sheets, s.avgFill]), nestSummary(b).map((s) => [s.code, s.sheets, s.avgFill]));
  const one = nest(panels, { strategy: { sort: 'width', fit: 'bl' } });
  assert.deepEqual(one.blanc18.strategy, { sort: 'width', fit: 'bl' });
  assert.equal(one.blanc18.sheets.length >= a.blanc18.sheets.length, true, 'the search is never worse than a fixed strategy');
});
