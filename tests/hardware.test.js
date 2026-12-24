import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, hydrate, clone } from '../src/core/model.js';
import { SLIDE_LENGTHS, slideLengthFor, hardware, drawerBox, buildLayout, normalize, cm } from '../src/core/geometry.js';
import { quote, slidePrice, hardwareRows } from '../src/core/price.js';

const drawerOf = (p) => {
  const { g, mods } = buildLayout(p);
  let depth = 0;
  mods.forEach((m) => m.rows.forEach((r) => { if (r.type === 'drawer' && !depth) depth = drawerBox(g, m, r).depth; }));
  return depth;
};

test('the slide length is the longest standard pair that fits the box', () => {
  assert.deepEqual(SLIDE_LENGTHS, [25, 30, 35, 40, 45, 50, 55]);
  assert.equal(slideLengthFor(50), 50);
  assert.equal(slideLengthFor(59), 55, '59 cm takes the 55 pair');
  assert.equal(slideLengthFor(54.9), 50, '54.9 cm is still too short for the 55 pair');
  assert.equal(slideLengthFor(42), 40);
  assert.equal(slideLengthFor(30), 30);
  assert.equal(slideLengthFor(24), 25, 'a tiny box still gets the shortest pair sold');
  assert.equal(slideLengthFor(120), 55);
});

test('a default 60 cm carcass bills the 50 cm pair at its own price', () => {
  const p = normalizeCopy(defaultProject());
  assert.equal(drawerOf(p), 50);
  const q = quote(p);
  const slides = q.hardware.filter((h) => h.key === 'slide');
  assert.equal(slides.length, 1);
  assert.equal(slides[0].len, 50);
  assert.equal(slides[0].qty, 3);
  assert.equal(slides[0].unit, 130);
  assert.equal(slides[0].total, 390);
  assert.match(slides[0].ar, /50/);
});

test('a shallower carcass picks a shorter — and cheaper — pair', () => {
  for (const [P, len, unit] of [[46, 35, 110], [42, 30, 100], [36, 25, 95], [50, 40, 115]]) {
    const p = normalizeCopy(defaultProject());
    p.global.P = P;
    const line = quote(p).hardware.find((h) => h.key === 'slide');
    assert.equal(line.len, len, `P=${P}`);
    assert.equal(line.unit, unit, `P=${P} unit`);
    assert.equal(line.total, unit * 3);
  }
});

test('two drawer banks of different depths bill two separate glisse lines', () => {
  const p = normalizeCopy(defaultProject());
  const t = cm(p.global.panel);
  const w = Math.floor((p.global.L - t * 3) / 2);
  assert.ok(w >= 50, `each module ${w} cm`);
  p.modules = [
    { id: 'm1', w, doors: 1, rows: [{ id: 'a', type: 'drawer', h: 20, depth: 50, qty: 1 }, { id: 'b', type: 'shelf', h: 30 }] },
    { id: 'm2', w, doors: 1, rows: [{ id: 'c', type: 'drawer', h: 20, depth: 38, qty: 2 }, { id: 'd', type: 'shelf', h: 30 }] },
  ];
  p.flexRow = null;
  const q = quote(p);
  const slides = q.hardware.filter((h) => h.key === 'slide');
  assert.equal(slides.length, 2);
  const byLen = Object.fromEntries(slides.map((s) => [s.len, s]));
  assert.equal(byLen[50].qty, 1);
  assert.equal(byLen[50].unit, 130);
  assert.equal(byLen[35].qty, 2);
  assert.equal(byLen[35].unit, 110);
  assert.equal(byLen[35].total, 220);
  const hw = hardware(p);
  assert.equal(hw.find((h) => h.key === 'slide' && h.len === 50).qty, 1);
});

test('editing one length price moves only that line of the quote', () => {
  const p = normalizeCopy(defaultProject());
  const before = quote(p).hardware.find((h) => h.key === 'slide').total;
  const soft = clone(p);
  soft.materials.slide.mad = { ...soft.materials.slide.mad, 50: 200 };
  const after = quote(soft).hardware.find((h) => h.key === 'slide');
  assert.equal(after.unit, 200);
  assert.equal(after.total, 600);
  assert.ok(after.total > before);
});

test('slide price tolerates a missing length and a legacy single number', () => {
  const M = normalizeCopy(defaultProject()).materials;
  assert.equal(slidePrice(M, 50), 130);
  const gap = { slide: { mad: { 25: 95, 45: 120 } } };
  assert.equal(slidePrice(gap, 35), 120, 'missing length borrows the next longer pair');
  assert.equal(slidePrice(gap, 50), 120, 'past the last key it borrows the longest');
  assert.equal(slidePrice(gap, 20), 95);
  assert.equal(slidePrice({ slide: { mad: 150 } }, 50), 150, 'old numeric price still reads');
  assert.equal(slidePrice({}, 50), 0);
  assert.equal(slidePrice({ slide: { mad: { 50: '140' } } }, 50), 140, 'an input string is a price');
});

test('hinge type bills the matching hinge, same count, new price', () => {
  const base = normalizeCopy(defaultProject());
  const std = hardware(base);
  const hingeQty = std[0].qty;
  assert.equal(std[0].key, 'hinge');
  assert.ok(hingeQty >= 8, `default project hinges ${hingeQty}`);
  assert.equal(quote(base).hardware[0].unit, 19);

  const soft = clone(base);
  soft.global.hingeType = 'soft';
  const hwS = hardware(soft);
  assert.equal(hwS.find((h) => h.key === 'hinge'), undefined);
  assert.equal(hwS[0].key, 'hingeSoft');
  assert.equal(hwS[0].qty, std[0].qty);
  const qS = quote(soft);
  assert.equal(qS.hardware[0].unit, 38);
  assert.equal(qS.hardware[0].total, 38 * hingeQty);
  assert.equal(qS.cost - quote(base).cost, (38 - 19) * hingeQty, 'cost moves by the hinge difference alone');

  const wide = clone(base);
  wide.global.hingeType = 'wide';
  assert.equal(hardware(wide)[0].key, 'hingeWide');
  assert.equal(quote(wide).hardware[0].unit, 48);

  wide.global.hingeType = 'nonsense';
  assert.equal(hardware(wide)[0].key, 'hinge', 'unknown type falls back to the standard hinge');
});

test('an edited hinge price in the project moves the hinge line', () => {
  const p = normalizeCopy(defaultProject());
  p.global.hingeType = 'soft';
  p.materials.hingeSoft.mad = 50;
  const line = quote(p).hardware[0];
  assert.equal(line.unit, 50);
  assert.equal(line.total, 50 * hardware(p)[0].qty);
});

test('saving and reloading keeps hinge type and migrates old price shapes', () => {
  const old = clone(defaultProject());
  old.global.hingeType = 'soft';
  const back = hydrate(JSON.parse(JSON.stringify(old)));
  assert.equal(back.global.hingeType, 'soft');

  const legacy = JSON.parse(JSON.stringify(defaultProject()));
  delete legacy.global.hingeType;
  legacy.materials = { slide: { ...legacy.materials.slide, mad: 150 } };
  const h = hydrate(legacy);
  assert.equal(h.global.hingeType, 'std', 'old projects hinge the standard way');
  assert.equal(h.materials.slide.mad[50], 150, 'old slide price becomes the 50 cm price');
  assert.equal(h.materials.slide.mad[25], 95, 'the other lengths come from the catalogue');
  assert.equal(h.materials.hingeSoft.mad, 38, 'new hinge rows exist even if the save predates them');
  assert.equal(slidePrice(h.materials, 50), 150);

  const junk = JSON.parse(JSON.stringify(defaultProject()));
  junk.global.hingeType = 'gold';
  assert.equal(hydrate(junk).global.hingeType, 'std');
});

function normalizeCopy(p) { return normalize(clone(p)); }

test('the supplier CSV carries one line per purchase and a matching total', () => {
  const p = defaultProject();
  const q = quote(p);
  const rows = hardwareRows(p, q);
  assert.deepEqual(rows[0], ['Article', 'Désignation', 'Désignation AR', 'Longueur cm', 'Unité', 'Quantité', 'Prix MAD', 'Total MAD']);
  assert.equal(rows.length, q.hardware.length + 4, 'header + hardware + edge + labor + TOTAL');
  rows.forEach((r) => assert.equal(r.length, 8, 'every row has the same columns'));
  const total = rows[rows.length - 1];
  assert.equal(total[0], 'TOTAL');
  assert.equal(total[7], q.hardware.reduce((s, h) => s + h.total, 0) + q.edge.total + q.labor.total);
  const byLen = rows.filter((r) => r[0] === 'slide');
  assert.equal(byLen.length, new Set(q.hardware.filter((h) => h.key === 'slide').map((h) => h.len)).size);
  assert.ok(byLen.every((r) => r[3] !== '' && r[4] === 'pc'), 'each glisse row states its length');
  assert.equal(rows.find((r) => r[0] === 'edge')[4], 'ml');
  assert.equal(rows.find((r) => r[0] === 'labor')[4], 'm2');
});

test('the CSV follows the quote when depths and hinge types change', () => {
  const base = defaultProject();
  const soft = hydrate({ ...clone(base), global: { ...base.global, hingeType: 'soft' } });
  const rowsSoft = hardwareRows(soft);
  assert.ok(rowsSoft.some((r) => r[0] === 'hingeSoft' && r[1].includes('fermeture douce')));
  assert.ok(!rowsSoft.some((r) => r[0] === 'hinge' && r[1].startsWith('Charnière 35mm +')));
  const deep = clone(base);
  deep.modules.forEach((m) => m.rows.forEach((r) => { if (r.type === 'drawer') r.depth = 54; }));
  const rowsDeep = hardwareRows(deep);
  const slideRows = rowsDeep.filter((r) => r[0] === 'slide');
  assert.ok(slideRows.length >= 1);
  assert.ok(slideRows.every((r) => Number(r[3]) <= 54), 'no glisse longer than the box it equips');
});
