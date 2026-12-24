import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate } from '../src/core/model.js';
import { cutList, edgeTypeOf, EDGE_TYPES } from '../src/core/geometry.js';
import { BOARDS, board, sheetOf, boardSizes, isGrained, SHEET_PRESETS } from '../src/core/materials.js';
import { nest, nestFor } from '../src/core/nest.js';
import { quote, hardwareRows } from '../src/core/price.js';

const wood = () => {
  const p = clone(defaultProject());
  p.global.mat = { body: 'noyer18', door: 'chene18', back: 'mdf3blanc', drawer: 'blanc15' };
  p.global.panel = board('noyer18').t;
  p.global.back = board('mdf3blanc').t;
  return p;
};
const planOf = (p) => nestFor(p, cutList(p).panels, {});

test('a declared board format replaces the catalogue sheet for that material only', () => {
  const p = wood();
  const free = planOf(p);
  assert.equal(free.noyer18.sheetW, 280, 'catalogue default');
  p.matSheets = { noyer18: { W: 275, H: 183 } };
  const tight = planOf(p);
  assert.equal(tight.noyer18.sheetW, 275);
  assert.equal(tight.noyer18.sheetH, 183);
  assert.equal(tight.blanc15.sheetW, 280, 'the other boards keep their sheet');
  assert.ok(sheetOf('chene18').W > 200 && Object.keys(boardSizes(p)).length === Object.keys(BOARDS).length, 'sizes cover the whole catalogue');
});

test('sheet presets are usable as a group and junk formats never reach the engine', () => {
  SHEET_PRESETS.forEach((s) => assert.ok(s.W > s.H && s.ar && s.fr, 'a preset is a real panel'));
  const p = wood();
  p.matSheets = { noyer18: { W: 9, H: 400 }, chene18: { W: 'x', H: 2 }, blanc15: { W: 305, H: 152 } };
  const h = hydrate(p);
  assert.equal(h.matSheets.noyer18, undefined, 'a 9 cm sheet is not a board');
  assert.equal(h.matSheets.chene18, undefined, 'a string is not a width');
  assert.deepEqual(h.matSheets.blanc15, { W: 305, H: 152 });
});

test('a grained piece is laid with its vein on the board vein, in the cheaper sheet direction', () => {
  const p = wood();
  const n = planOf(p);
  ['noyer18', 'chene18'].forEach((k) => {
    assert.ok(isGrained(k), `${k} has a visible fil`);
    assert.ok(['w', 'h'].includes(n[k].grainAxis), 'the plan states which sheet axis carries the vein');
    n[k].sheets.forEach((sh) => sh.pieces.filter((pc) => pc.grain && !pc.broke).forEach((pc) => {
      assert.equal(!!pc.rot, pc.grain !== n[k].grainAxis, `${pc.ref} keeps its fil along the board`);
    }));
  });
  assert.equal(n.mdf3blanc.grainAxis, null, 'a plain back board has no direction to respect');
});

test('turning off the fil rule never buys more sheets, and turns only count real breaks', () => {
  const p = wood();
  const locked = planOf(p);
  p.global.grain = false;
  const loose = planOf(p);
  const sheets = (n) => Object.values(n).reduce((s, v) => s + v.sheets.length, 0);
  assert.ok(sheets(loose) <= sheets(locked), 'ignoring the fil can only save a plate');
  assert.equal(Object.values(loose).reduce((s, v) => s + v.turns, 0), 0, 'no rule, no break');
  Object.values(locked).forEach((v) => {
    const broken = v.sheets.reduce((s, sh) => s + sh.pieces.filter((pc) => pc.broke).length, 0);
    assert.equal(broken, v.turns, 'turns is exactly the count of pieces laid against the fil');
  });
});

test('a piece that only fits across the board is still cut, counted and flagged', () => {
  // 160 × 110 board, one sheet axis each: the vertical piece wants the long axis, the
  // horizontal one the short, so the second can only be laid against its fil.
  const panels = [
    { ref: 'porte', kind: 'door', fr: 'Porte', ar: 'باب', w: 100, h: 150, t: 18, mat: 'chene18', qty: 1, ml: 5, grain: 'h' },
    { ref: 'plateau', kind: 'shelf', fr: 'Plateau', ar: 'رفّ', w: 100, h: 150, t: 18, mat: 'chene18', qty: 1, ml: 5, grain: 'w' },
  ];
  const n = nest(panels, { sizes: { chene18: { W: 160, H: 110 } }, grain: true, sheetW: 160, sheetH: 110 });
  assert.equal(n.chene18.overflow.length, 0, 'nothing is hors-format');
  assert.ok(n.chene18.turns >= 1, 'one piece had to be turned');
  const turned = n.chene18.sheets.flatMap((sh) => sh.pieces).filter((pc) => pc.broke);
  assert.equal(turned.length, n.chene18.turns);
  assert.notEqual(n.chene18.grainAxis, null, 'the plan still states the vein direction');
});

test('the chant band is a per-piece choice and the default reproduces the old single price', () => {
  const p = wood();
  const q0 = quote(p, 25);
  assert.deepEqual(Object.keys(q0.stats.mlByType).map(Number), [20], 'everything defaults to the 2 mm band');
  assert.equal(q0.edge.lines.length, 1);
  assert.equal(q0.edge.total, Math.round(q0.stats.ml * p.materials.edge.mad_ml), 'same bill as before the split');
  assert.equal(edgeTypeOf(p, 'door'), 20);

  p.edgeTypes = { door: 4, shelf: 4, unknownKind: 10 };
  const q1 = quote(p, 25);
  assert.equal(q1.edge.lines.length, 2, 'one line per band actually cut');
  assert.deepEqual(q1.edge.lines.map((e) => e.type).sort((a, b) => a - b), [4, 20]);
  assert.equal(q1.edge.lines.reduce((s, e) => s + e.total, 0), q1.edge.total, 'the lines add up to the bill');
  assert.ok(q1.price < q0.price, 'thin band on the biggest ml saves money');
  assert.equal(hw(q1).filter((r) => r[0] === 'edge').length, 2, 'the purchase sheet lists each band');
  assert.deepEqual(EDGE_TYPES, [4, 10, 20], 'the shop picks among three bands');
});

const hw = (q) => hardwareRows(wood(), q).slice(1);

test('an unknown band value falls back to the reference and an unedged piece bills no ml', () => {
  const p = wood();
  p.edgeTypes = { door: 7 };
  assert.equal(edgeTypeOf(p, 'door'), 20, 'a 7 mm band does not exist');
  const { panels } = cutList(p);
  const back = panels.find((x) => x.kind === 'back');
  assert.equal(back.et, 0, 'the fond sits in a groove and takes no chant');
  assert.equal(back.ml, 0);
});
