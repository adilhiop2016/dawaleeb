import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject } from '../src/core/model.js';
import { quote, invoice } from '../src/core/price.js';
import { hydrate } from '../src/core/model.js';

test('invoice chains TVA on HT and deposit on TTC', () => {
  const q = quote(defaultProject(), 25);
  const iv = invoice(q, { tvaPct: 20, acomptePct: 30 });
  assert.equal(iv.ht, q.price);
  assert.equal(iv.tva, Math.round(q.price * 0.2));
  assert.equal(iv.ttc, iv.ht + iv.tva);
  assert.equal(iv.acompte, Math.round(iv.ttc * 0.3));
  assert.equal(iv.reste, iv.ttc - iv.acompte);
});

test('no tax and no deposit leave the client total untouched', () => {
  const iv = invoice(quote(defaultProject(), 0), {});
  assert.equal(iv.tva, 0);
  assert.equal(iv.ttc, iv.ht);
  assert.equal(iv.acompte, 0);
  assert.equal(iv.reste, iv.ttc);
});

test('hydrate backfills new fields into projects saved by an older build', () => {
  const old = { meta: { name: 'ancien' }, global: { L: 200 }, modules: [{ id: 'm1', w: 200, doors: 1, rows: [{ id: 'r1', type: 'shelf', h: 200 }] }] };
  const h = hydrate(old);
  assert.equal(h.meta.name, 'ancien');
  assert.equal(h.meta.acompte, 30);
  assert.equal(h.global.panel, 18);
  assert.equal(h.view.base, true);
  assert.equal(h.materials.hinge.mad, 19);
  assert.equal(quote(h, 25).price > 0, true);
  assert.equal(hydrate(null).modules.length, defaultProject().modules.length);
});
