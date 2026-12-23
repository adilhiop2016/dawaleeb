import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate, cleanStock } from '../src/core/model.js';
import { cutList } from '../src/core/geometry.js';
import { BOARDS, board } from '../src/core/materials.js';
import { nest, nestSummary, harvestOffcuts, stockArea } from '../src/core/nest.js';
import { quote } from '../src/core/price.js';

const base = () => clone(defaultProject());
const pieces = (panels) => panels.reduce((s, p) => s + p.qty, 0);
const placed = (v) => [...v.sheets, ...v.rems].reduce((s, sh) => s + sh.pieces.length, 0);

test('the offcut pool opens fewer plateaux and bills less', () => {
  const p = base();
  const { panels } = cutList(p);
  const stock = harvestOffcuts(nest(panels));
  assert.ok(stock.length > 3, 'a finished job does leave usable offcuts');

  p.stock = stock;
  const withPool = nest(panels, { stock });
  const bare = nest(panels);
  Object.keys(withPool).forEach((mat) => {
    assert.ok(withPool[mat].sheets.length <= bare[mat].sheets.length, `${mat} never needs more plateaux`);
    assert.equal(placed(withPool[mat]) + withPool[mat].overflow.length, bare[mat].sheets.reduce((s, sh) => s + sh.pieces.length, 0) + bare[mat].overflow.length, `${mat} keeps every piece`);
  });

  const q0 = quote(base(), 25);
  const q1 = quote(p, 25);
  assert.equal(q1.reuseM2 > 0, true, 'some area came from the pool');
  assert.ok(q1.savedSheets > 0 && q1.savedMAD > 0, 'the pool is worth plateaux and money');
  assert.equal(q0.cost - q1.cost, q1.savedMAD, `the discount is exactly the plateaux avoided (${q0.cost} → ${q1.cost})`);
  assert.ok(q1.wasteM2 < q0.wasteM2, `declared waste shrinks ${q0.wasteM2} → ${q1.wasteM2}`);
});

test('a remnant only feeds its own material and thickness', () => {
  const p = base();
  const { panels } = cutList(p);
  p.stock = [{ mat: 'chene18', w: 240, h: 120, qty: 4 }];
  const q = quote(p, 25);
  assert.equal(q.reuseM2, 0, 'no oak piece on the drawing board');
  assert.equal(q.cost, quote(base(), 25).cost, 'an unrelated pool changes nothing');
  assert.equal(nest(panels, { stock: p.stock }).blanc18.rems.length, 0);
});

test('a big remnant can empty a plateau line without inventing one', () => {
  const p = base();
  const { panels } = cutList(p);
  p.stock = [{ mat: 'blanc15', w: 240, h: 120, qty: 2 }];
  const n = nest(panels, { stock: p.stock });
  assert.equal(n.blanc15.sheets.length, 0, 'the drawer boards fit the offcut');
  assert.ok(n.blanc15.rems.length >= 1 && n.blanc15.reuseM2 > 0);
  const line = quote(p, 25).boards.find((b) => b.mat === 'blanc15');
  assert.equal(line.sheets, 0);
  assert.equal(line.total, 0, 'nothing is billed for a plateau left on the rack');
  assert.ok(!line.qty.includes('♻'), 'the billed quantity stays a plain plateaux count');
  assert.ok(line.reuseM2 > 0, 'and the reused area rides on its own field');
});

test('harvest keeps usable leftovers only, merged and counted', () => {
  const { panels } = cutList(base());
  const pool = harvestOffcuts(nest(panels));
  assert.ok(pool.every((s) => Math.min(s.w, s.h) >= 25), 'nothing shorter than 25 cm');
  assert.ok(pool.every((s) => Number.isInteger(s.w) && Number.isInteger(s.h) && s.w >= s.h));
  assert.ok(pool.every((s) => BOARDS[s.mat]), 'every offcut knows its board');
  assert.ok(pool.every((s) => s.qty >= 1));
  const area = pool.reduce((s, r) => s + r.w * r.h * r.qty, 0) / 10000;
  assert.ok(Math.abs(stockArea(pool) - area) < 0.1, `stock ${stockArea(pool)} m² vs ${area.toFixed(1)}`);
  const again = harvestOffcuts(nest(panels));
  assert.deepEqual(pool, again, 'the same plan leaves the same pool');
});

test('the pool is reused deterministically and every piece still appears once', () => {
  const p = base();
  p.stock = harvestOffcuts(nest(cutList(p).panels));
  const a = nest(cutList(p).panels, { stock: p.stock });
  const b = nest(cutList(p).panels, { stock: p.stock });
  assert.deepEqual(nestSummary(a), nestSummary(b));
  const total = Object.values(a).reduce((s, v) => s + placed(v) + v.overflow.length, 0);
  assert.equal(total, pieces(cutList(p).panels), 'drawn plan matches the cut list');
});

test('billing the net surface ignores the pool, and a shared plan is accepted', () => {
  const p = base();
  p.stock = harvestOffcuts(nest(cutList(p).panels));
  const net = quote(p, 25, { bySheet: false });
  assert.equal(net.reuseM2, 0, 'net m² does not care where the board came from');
  assert.equal(net.cost, quote(base(), 25, { bySheet: false }).cost);
  const { panels } = cutList(p);
  const plan = nest(panels, { stock: p.stock });
  assert.equal(quote(p, 25, { plan }).cost, quote(p, 25).cost, 'the UI plan and the priced plan agree');
});

test('a dirty stock list is cleaned, not trusted', () => {
  const p = hydrate({ ...base(), stock: [{ mat: 'noyer18', w: 120.4, h: 60.6, qty: 2 }, { mat: 'zzz', w: 90, h: 90 }, { mat: 'blanc18', w: 8, h: 300 }, { mat: 'blanc18', w: 80, h: 40, qty: 999 }] });
  assert.deepEqual(p.stock, [
    { mat: 'blanc18', w: 90, h: 90, qty: 1 },
    { mat: 'noyer18', w: 120, h: 61, qty: 2 },
    { mat: 'blanc18', w: 80, h: 40, qty: 99 },
  ], 'rounded, capped, under-sized chutes dropped');
  assert.deepEqual(cleanStock(undefined), [], 'a save from an older version starts empty');
  assert.equal(board(p.stock[1].mat).t, 18);
});
