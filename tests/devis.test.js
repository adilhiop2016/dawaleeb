import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject } from '../src/core/model.js';
import { quote, invoice } from '../src/core/price.js';
import { hydrate } from '../src/core/model.js';
import { buildLayout, roomOf } from '../src/core/geometry.js';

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
  assert.deepEqual(h.room, defaultProject().room, 'a project saved before the room was drawn has no walls');
  assert.equal(h.room.on, false, 'an old client file must not suddenly gain a room on the sheet');
  assert.equal(quote(h, 25).price > 0, true);
  assert.equal(hydrate(null).modules.length, defaultProject().modules.length);
});

test('a half-typed room falls back to a flat that exists, not to NaN walls', () => {
  const p = defaultProject();
  p.room = { on: true, L: 'abc', D: null, H: '', off: -30, wall: 8 };
  const h = hydrate(p);
  assert.equal(h.room.on, true, 'the switch is the client\'s, junk typed beside it is not');
  assert.equal(h.room.wall, 8, 'a wall thickness someone typed is kept');
  const g = buildLayout(h).g;
  const r = roomOf(h, g);
  assert.ok(r.L >= r.off + g.L, `the wall came out ${r.L}`);
  assert.ok(r.D >= g.P, `the depth came out ${r.D}`);
  assert.ok(r.H >= g.H && r.H <= 400, `the ceiling came out ${r.H}`);
  assert.equal(r.off, 0, 'a negative déport puts the carcass through the wall');
  [r.wall, r.off, r.L, r.D, r.H, r.x0, r.x1, r.zBack].forEach((v) => assert.ok(Number.isFinite(v), 'a room figure came out NaN'));
});

const sliding = () => {
  const p = defaultProject();
  p.global.L = 300;
  p.global.H = 250;
  p.global.P = 65;
  p.global.doorType = 'sliding';
  p.modules = [
    { id: 'm1', w: 150, doors: 2, mat: {}, rows: [{ id: 'a', type: 'hanging', h: 200 }] },
    { id: 'm2', w: 150, doors: 2, mat: {}, rows: [{ id: 'b', type: 'shelf', h: 200 }] },
  ];
  p.flexRow = 'a';
  return p;
};

test('sliding rails are billed by the metre and rollers by the leaf', () => {
  const q = quote(sliding(), 25);
  const rail = q.hardware.find((h) => h.key === 'slideRail');
  const roller = q.hardware.find((h) => h.key === 'slideRoller');
  assert.equal(rail.unitLabel, 'ml');
  assert.equal(rail.total, Math.round(rail.unit * 6));
  assert.ok(rail.total > 0, 'the track is no longer free');
  assert.equal(roller.total, Math.round(roller.unit * 4));
});

test('editing the rail price moves the client total', () => {
  const cheap = quote(sliding(), 25);
  const p = sliding();
  p.materials = { ...p.materials, slideRail: { ...p.materials.slideRail, mad_ml: 300 } };
  const dear = quote(p, 25);
  assert.equal(dear.hardware.find((h) => h.key === 'slideRail').total, 1800);
  assert.ok(dear.price > cheap.price, `m ${cheap.price} → ${dear.price}`);
});

test('a project saved before the sliding kit still gets its prices', () => {
  const legacy = {
    meta: { name: 'coulissant' },
    global: { L: 300, H: 250, P: 65, panel: 18, back: 3, plinth: 10, doorType: 'sliding' },
    modules: [{ id: 'm1', w: 300, doors: 3, rows: [{ id: 'a', type: 'hanging', h: 240 }] }],
  };
  const h = hydrate(legacy);
  assert.equal(h.materials.slideRail.mad_ml, 95);
  assert.equal(h.materials.slideRoller.mad, 140);
  const q = quote(h, 25);
  assert.ok(q.hardware.every((x) => x.total > 0), JSON.stringify(q.hardware));
});

test('whole sheets are billed, not the net cut area', () => {
  const p = defaultProject();
  const bySheet = quote(p, 25);
  const net = quote(p, 25, { bySheet: false });
  const blanc = bySheet.boards.find((v) => v.mat === 'blanc18');
  assert.equal(blanc.sheets >= 1, true);
  assert.equal(blanc.sheetM2, 5.8, 'a 280x207 sheet');
  assert.equal(blanc.billed, Math.round(blanc.sheets * 5.8 * 10) / 10);
  assert.equal(blanc.total, Math.round(blanc.billed * blanc.unit));
  assert.ok(blanc.m2 < blanc.billed, 'offcuts are paid for');
  assert.ok(bySheet.cost > net.cost, `sheet ${bySheet.cost} vs net ${net.cost}`);
  assert.equal(net.boards.find((v) => v.mat === 'blanc18').billed, net.boards.find((v) => v.mat === 'blanc18').m2);
});

test('the sheet switch is remembered in the project, not in the margin', () => {
  const p = defaultProject();
  p.global.buySheets = false;
  const q = quote(p, 25);
  assert.equal(q.bySheet, false);
  assert.equal(q.boards.every((v) => v.billed === v.m2), true);
  assert.equal(quote(defaultProject(), 25).bySheet, true, 'a new project buys whole sheets');
});

test('waste reported by the quote matches the bought minus cut area', () => {
  const q = quote(defaultProject(), 25);
  const cut = q.boards.reduce((s, v) => s + v.m2, 0);
  const bought = q.boards.reduce((s, v) => s + v.billed, 0);
  assert.ok(Math.abs(q.wasteM2 - Math.round((bought - cut) * 10) / 10) < 0.2, `waste ${q.wasteM2} vs ${bought - cut}`);
  assert.ok(q.wasteM2 > 0);
});
