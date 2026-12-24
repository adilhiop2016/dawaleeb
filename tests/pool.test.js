import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POOL_KEY, readPool, writePool, mergeStock } from '../src/core/pool.js';

const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('a written pool reads back cleaned and sorted', () => {
  const store = memStore();
  writePool([
    { mat: 'blanc18', w: '80', h: '40.4', qty: 2 },
    { mat: 'blanc18', w: 120, h: 60, qty: 1 },
    { mat: 'unknown', w: 60, h: 60, qty: 100 },
    { mat: 'blanc18', w: 5, h: 60, qty: 1 },
    null,
  ], store);
  const back = readPool(store);
  assert.equal(back.length, 3, 'the 5 cm sliver and the null row are dropped');
  assert.deepEqual(back.map((s) => [s.w, s.h]), [[120, 60], [60, 60], [80, 40]], 'biggest area first');
  assert.equal(back[0].qty, 1);
  assert.equal(back[1].qty, 99, 'quantity is capped at 99');
  assert.equal(back[1].mat, 'blanc18', 'unknown material falls back to the default body');
  assert.equal(back[2].qty, 2, 'decimal dimensions are rounded');
  assert.equal(JSON.parse(store.getItem(POOL_KEY)).length, 3);
});

test('a missing, empty or corrupt store is an empty pool, never a throw', () => {
  assert.deepEqual(readPool(memStore()), []);
  const bad = memStore();
  bad.setItem(POOL_KEY, '{not json');
  assert.deepEqual(readPool(bad), []);
  bad.setItem(POOL_KEY, '{"a":1}');
  assert.deepEqual(readPool(bad), []);
  assert.deepEqual(readPool(null), []);
  assert.doesNotThrow(() => writePool([{ mat: 'blanc18', w: 60, h: 50, qty: 1 }], { setItem() { throw new Error('quota'); } }));
  assert.deepEqual(readPool(null), []);
});

test('merging two pools adds matching offcuts and keeps the rest apart', () => {
  const a = [{ mat: 'blanc18', w: 100, h: 50, qty: 2 }, { mat: 'blanc18', w: 60, h: 40, qty: 1 }];
  const b = [{ mat: 'blanc18', w: 100, h: 50, qty: 3 }, { mat: 'chene18', w: 100, h: 50, qty: 1 }];
  const m = mergeStock(a, b);
  assert.equal(m.length, 3);
  const same = m.filter((s) => s.mat === 'blanc18' && s.w === 100 && s.h === 50);
  assert.equal(same.length, 1);
  assert.equal(same[0].qty, 5, '2 + 3 on one line');
  assert.ok(m.every((s) => s.qty <= 99));
  const capped = mergeStock([{ mat: 'blanc18', w: 80, h: 60, qty: 60 }], [{ mat: 'blanc18', w: 80, h: 60, qty: 70 }]);
  assert.equal(capped[0].qty, 99);
  assert.deepEqual(mergeStock([], a), [{ mat: 'blanc18', w: 100, h: 50, qty: 2 }, { mat: 'blanc18', w: 60, h: 40, qty: 1 }]);
  assert.deepEqual(mergeStock(a, null), a);
});

test('the pool lives under its own key and survives a fresh read', () => {
  const store = memStore();
  const h = [{ mat: 'chene18', w: 90, h: 45, qty: 4 }];
  assert.deepEqual(writePool(h, store), h, 'writePool returns what it stored');
  assert.deepEqual(readPool(store), h);
  assert.equal(POOL_KEY, 'dawaleeb:pool');
});
