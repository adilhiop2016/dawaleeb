import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone } from '../src/core/model.js';
import { quote } from '../src/core/price.js';
import { cleanKit, readKit, writeKit, kitNeed, kitGap, kitDeduct, hwKey } from '../src/core/kit.js';

const memStore = (init = {}) => {
  const map = new Map(Object.entries(init));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), map };
};

const job = () => {
  const p = clone(defaultProject());
  p.modules[1].rows.find((r) => r.type === 'drawer').qty = 3;
  return quote(p, 25);
};

test('the need is one line per article, with the glisse length folded into its key', () => {
  const q = job();
  const need = kitNeed(q);
  const slideKeys = q.hardware.filter((h) => h.key === 'slide').map(hwKey);
  assert.ok(slideKeys.length && slideKeys.every((k) => /^slide:\d+$/.test(k)), 'a 50 cm pair is not a 35 cm pair');
  assert.equal(need['slide:50'], q.hardware.find((h) => hwKey(h) === 'slide:50').qty);
  assert.ok(need.hinge >= q.hardware.find((h) => h.key === 'hinge').qty, 'hinges are demanded in full');
  assert.ok(!('edge' in need) && !('labor_m2' in need), 'chant and labour are not shelf items');
});

test('the shelf compares need to stock and only the shortage has to be bought', () => {
  const q = job();
  const hingeNeed = kitNeed(q).hinge;
  const gap = kitGap(q, { hinge: hingeNeed - 2, 'slide:50': 99 });
  const h = gap.find((r) => r.key === 'hinge');
  const s = gap.find((r) => r.key === 'slide:50');
  assert.equal(h.gap, 2, 'two short of the job');
  assert.equal(h.have, hingeNeed - 2);
  assert.equal(s.gap, 0, 'more than enough buys nothing');
  assert.ok(gap.every((r) => r.ar && r.fr && r.unit), 'every line is printable in both languages');
  assert.equal(kitGap(q, {}).reduce((a, r) => a + r.gap, 0), Object.values(kitNeed(q)).reduce((a, b) => a + b, 0), 'an empty shelf asks for everything');
});

test('deducting a job leaves the leftovers and drops what ran out', () => {
  const q = job();
  const need = kitNeed(q);
  const left = kitDeduct({ hinge: need.hinge, handle: need.handle + 3, 'slide:50': 1 }, q);
  assert.equal(left.hinge, undefined, 'a finished box disappears from the shelf');
  assert.equal(left['slide:50'], undefined, 'a single pair cannot pay for three drawers');
  assert.equal(left.handle, 3, 'the spare handles stay');
  assert.equal(kitDeduct({}, q).hinge, undefined, 'nothing to deduct from nothing');
});

test('the shelf survives a save, and junk never enters it', () => {
  const store = memStore();
  writeKit({ hinge: 12, 'slide:45': 4, handle: -3, foot: 'x', rail: 1e9, slideRail: 0 }, store);
  assert.deepEqual(JSON.parse(store.map.get('dawaleeb:kit')), { hinge: 12, 'slide:45': 4 });
  assert.deepEqual(readKit(store), { hinge: 12, 'slide:45': 4 });
  assert.deepEqual(readKit(memStore({ 'dawaleeb:kit': '{broken' })), {}, 'a corrupted shelf reads as empty');
  assert.deepEqual(readKit(null), {}, 'no storage is not an error');
  assert.deepEqual(cleanKit({ hinge: 2.7, x: '3' }), { hinge: 2, x: 3 }, 'a shelf counts whole pieces');
});
