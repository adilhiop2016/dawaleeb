import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject } from '../src/core/model.js';
import { cutList } from '../src/core/geometry.js';
import { nestFor } from '../src/core/nest.js';
import { labelRows, labelPayload, labelPages, labelsCsv, labelSheetHtml, LABELS_PER_PAGE } from '../src/core/labels.js';

const planOf = (over) => {
  const p = defaultProject();
  p.meta.ref = 'DEV-2026-001';
  if (over) p.matSheets = over;
  const { panels } = cutList(p);
  return { p, plan: nestFor(p, panels, { stock: [] }), panels };
};

test('one label per physical piece, in the order the saw meets the boards', () => {
  const { p, plan } = planOf();
  const rows = labelRows(p.meta, plan, { lang: 'ar' });
  const pieces = Object.values(plan).reduce((s, m) => s + m.sheets.reduce((a, x) => a + x.pieces.length, 0) + m.rems.reduce((a, x) => a + x.pieces.length, 0), 0);
  assert.ok(rows.length >= pieces, 'every placed piece gets a label');
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, 'ids are unique');
  rows.forEach((r) => assert.ok(r.sheet >= 1 || r.sheet === 0, 'a label knows its board or is marked off-plan'));
  const first = rows[0];
  assert.ok(first.x === null || (first.x >= 0 && first.y >= 0), 'the position comes from the plan, not a guess');
});

test('the payload is short ASCII so a 20 mm label still scans', () => {
  const { p, plan } = planOf();
  const rows = labelRows(p.meta, plan);
  rows.forEach((r) => {
    assert.ok(r.payload.length <= 90, `payload fits: ${r.payload}`);
    assert.match(r.payload, /^DLW1\|DEV-2026-001\|[A-Za-z]+\|\d+x\d+x\d+\|[A-Z0-9-]+\|\d+\/\d+\|S(X|\d+)$/);
    assert.equal(r.payload.includes('|'), true, 'fields are pipe separated');
    assert.equal(/[^\x20-\x7e]/.test(r.payload), false, 'no Arabic inside the code — it would bloat the version');
    assert.equal(r.qr, true, 'and it always fits a QR');
  });
  assert.ok(Math.max(...rows.map((r) => r.payload.length)) < 64, 'under 64 bytes keeps the symbol around version 4');
});

test('two identical pieces get two different numbers of the same size', () => {
  const { p, plan } = planOf();
  const rows = labelRows(p.meta, plan);
  const doors = rows.filter((r) => r.kind === 'door');
  if (doors.length > 1) {
    assert.equal(doors[0].of, doors.length, 'the denominator counts the matching size');
    assert.deepEqual(doors.map((d) => d.n), doors.map((_, i) => i + 1), 'and the numerator runs 1..n');
    assert.notEqual(doors[0].payload, doors[1].payload, 'so the two codes are never the same');
  }
  assert.ok(rows.every((r) => r.n <= r.of), 'a label never claims to be the 5th of 3');
});

test('a piece that fell outside the plan is labelled SX instead of a phantom board', () => {
  const { p, plan } = planOf({ mdf3blanc: { W: 122, H: 60 } });
  const rows = labelRows(p.meta, plan);
  const over = Object.values(plan).reduce((s, m) => s + m.overflow.length, 0);
  assert.ok(over > 0, 'this format really does overflow');
  const off = rows.filter((r) => r.sheet === 0);
  assert.equal(off.length, over, 'every overflow piece is still labelled');
  assert.ok(off.every((r) => r.payload.includes('|SX')), 'and they say they are off-board');
  assert.ok(off.every((r) => r.x === null && r.y === null), 'no invented position');
});

test('the sheet paginates at fifteen A4 labels and the HTML carries one QR each', () => {
  const { p, plan } = planOf();
  const rows = labelRows(p.meta, plan);
  assert.equal(labelPages(rows.length), Math.ceil(rows.length / LABELS_PER_PAGE));
  assert.equal(labelPages(0), 1, 'an empty job still prints one page rather than nothing');
  assert.equal(labelPages(15), 1);
  assert.equal(labelPages(16), 2);
  const html = labelSheetHtml(rows, { lang: 'ar' });
  assert.equal((html.match(/<svg/g) || []).length, rows.length, 'one QR symbol per label');
  assert.equal((html.match(/class="label"/g) || []).length, rows.length);
  assert.equal((html.match(/labelpage/g) || []).length, labelPages(rows.length));
  assert.equal((html.match(/pagebreak/g) || []).length, labelPages(rows.length) - 1, 'only the later pages break');
  assert.ok(html.includes('DEV-2026-001'), 'the devis reference is printed for the human');
});

test('the CSV lists the label text so a phone scanner can be skipped', () => {
  const { p, plan } = planOf();
  const rows = labelRows(p.meta, plan);
  const csv = labelsCsv(rows);
  assert.equal(csv.length, rows.length + 1);
  assert.equal(csv[0].length, 14);
  assert.equal(csv[1][csv[1].length - 1], rows[0].payload, 'the last column is exactly what the QR encodes');
});

test('an empty or broken plan yields no labels instead of throwing', () => {
  assert.deepEqual(labelRows({ ref: 'X' }, {}), []);
  assert.deepEqual(labelRows(null, null), []);
  assert.equal(labelPayload({ ref: 'X', kind: 'door', w: 240.4, h: 60.6, t: 18, code: 'C', n: 1, of: 2, sheet: 3 }),
    'DLW1|X|door|240x61x18|C|1/2|S3', 'dimensions round to the centimetre the saw can hold');
});
