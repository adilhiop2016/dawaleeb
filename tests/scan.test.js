import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLabel, findRow, recordScan, forgetScan, ledger, scanProgress, nextUnscanned, scanCsv, resolveScan, SCAN_SCHEMA } from '../src/core/scan.js';
import { labelPayload, labelRows } from '../src/core/labels.js';
import { qrMatrix } from '../src/core/qr.js';
import { qrFromPixels, pixelsFromMatrix } from '../src/core/qrread.js';

/* A plan small enough to read: two boards of mélamine, three doors and one back panel, plus an overflow piece
 * that is cut outside the plan and therefore wears `S0`. */
const PLAN = {
  mel18: {
    code: 'MEL-18-BLC', mat: 'melamine', t: 18, grainAxis: 'y',
    sheets: [
      { pieces: [{ ref: 'door', ar: 'باب', fr: 'porte', w: 240, h: 60 }, { ref: 'door', ar: 'باب', fr: 'porte', w: 240, h: 60 }] },
      { pieces: [{ ref: 'door', ar: 'باب', fr: 'porte', w: 240, h: 60 }] },
    ],
    rems: [],
    overflow: [{ ref: 'back', ar: 'ضهر', fr: 'fond', w: 236, h: 56 }],
  },
};

const rowsOf = (ref = 'DEV-2026-001') => labelRows({ ref }, PLAN, { lang: 'fr' });

test('a sticker parses back into the fields it was printed from', () => {
  const r = rowsOf()[0];
  const p = parseLabel(r.payload);
  assert.equal(p.ok, true, r.payload);
  assert.equal(p.ref, 'DEV-2026-001');
  assert.equal(p.kind, 'door');
  assert.deepEqual([p.w, p.h, p.t], [240, 60, 18]);
  assert.equal(p.code, 'MEL-18-BLC');
  assert.deepEqual([p.n, p.of], [1, 3]);
  assert.equal(p.sheet, 1);
  assert.equal(p.key, [SCAN_SCHEMA, 'DEV-2026-001', 'door', 240, 60, 18, 'MEL-18-BLC', 1, 3, 1].join('|'));
});

test('a reference with a space survives the underscore round-trip', () => {
  const r = rowsOf('DEV 2026 007')[0];
  assert.ok(!/\s/.test(r.payload), 'the printed payload carries no space');
  const p = parseLabel(r.payload);
  assert.equal(p.ok, true);
  assert.equal(p.ref, 'DEV 2026 007');
});

test('the overflow piece is a valid sticker, not a broken one', () => {
  const back = rowsOf().find((r) => r.kind === 'back');
  assert.equal(back.sheet, 0, 'labels.js prints SX for a piece outside the plan');
  const p = parseLabel(back.payload);
  assert.equal(p.ok, true);
  assert.equal(p.sheet, 0);
});

test('anything that is not ours is refused, with the reason', () => {
  const bad = [
    ['https://example.com', 'foreign'],
    ['MEIN|X|door|1x1x1|M|1/1|S1', 'foreign'],
    ['DLW1|DEV-1|door', 'short'],
    ['DLW1|DEV-1|door|240x60x18|MEL|1/3|S1|extra', null],
    ['DLW1|DEV-1|door|0x60x18|MEL|1/3|S1', 'size'],
    ['DLW1|DEV-1|door|240x60|MEL|1/3|S1', 'size'],
    ['DLW1|DEV-1|door|240x60x18|MEL|4/3|S1', 'seq'],
    ['DLW1|DEV-1|door|240x60x18|MEL|1/3|P2', 'sheet'],
    ['', 'empty'],
  ];
  for (const [text, reason] of bad) {
    const p = parseLabel(text);
    if (reason === null) {
      assert.equal(p.ok, true, `"${text}" is a payload with a trailing field`);
      continue;
    }
    assert.equal(p.ok, false, `"${text}" must be refused`);
    assert.equal(p.reason, reason, `"${text}"`);
  }
});

test('the same sticker scanned twice is one piece, counted twice', () => {
  const meta = {};
  const r = rowsOf()[0];
  const a = recordScan(meta, r.payload, { at: '2026-12-28T09:00:00.000Z' });
  assert.equal(a.ok, true);
  assert.equal(a.first, true);
  const b = recordScan(meta, r.payload, { at: '2026-12-28T09:02:00.000Z', by: 'clavier' });
  assert.equal(b.first, false);
  assert.equal(b.count, 2);
  const e = ledger(meta)[a.parsed.key];
  assert.equal(e.n, 2);
  assert.equal(e.at, '2026-12-28T09:02:00.000Z', 'the last pass wins');
  assert.equal(e.first, '2026-12-28T09:00:00.000Z', 'the first pass is remembered');
  assert.equal(forgetScan(meta, r.payload), true);
  assert.equal(ledger(meta)[a.parsed.key], undefined);
  assert.equal(forgetScan(meta, r.payload), false, 'nothing left to forget');
});

test('progress is measured against the plan, not against the stickers', () => {
  const meta = {};
  const rows = rowsOf();
  assert.equal(rows.length, 4);
  const start = scanProgress(meta, rows);
  assert.deepEqual([start.done, start.total, start.pct, start.complete], [0, 4, 0, false]);
  assert.equal(start.missing.length, 4);
  recordScan(meta, rows[0].payload);
  recordScan(meta, rows[2].payload);
  const mid = scanProgress(meta, rows);
  assert.deepEqual([mid.done, mid.missing.length, mid.pct], [2, 2, 50]);
  assert.equal(nextUnscanned(meta, rows).payload, rows[1].payload, 'the bench is offered the next one in board order');
  rows.forEach((r) => recordScan(meta, r.payload));
  const done = scanProgress(meta, rows);
  assert.equal(done.complete, true);
  assert.equal(done.missing.length, 0);
  assert.equal(nextUnscanned(meta, rows), null);
});

test('a sticker from a job that is no longer on the bench is counted, not hidden', () => {
  const meta = {};
  recordScan(meta, 'DLW1|DEV-2019-114|side|240x60x18|MEL-18-BLC|1/2|S1');
  const p = scanProgress(meta, rowsOf());
  assert.equal(p.extra, 1);
  assert.equal(p.done, 0);
  assert.equal(p.complete, false);
});

test('resolveScan answers with the four things a mounter needs to know', () => {
  const meta = {};
  const rows = rowsOf();
  const ok = resolveScan(meta, rows, rows[0].payload, { at: '2026-12-28T10:00:00.000Z' });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.row.payload, rows[0].payload);
  assert.equal(resolveScan(meta, rows, rows[0].payload).status, 'again');
  assert.equal(resolveScan(meta, rows, 'https://shop.example/qr/42').status, 'foreign');
  assert.equal(resolveScan(meta, rows, 'DLW1|DEV-2019-114|side|240x60x18|MEL-18-BLC|1/2|S1').status, 'other-job');
  // ours, same reference, but a size that is not in this plan
  assert.equal(resolveScan(meta, rows, 'DLW1|DEV-2026-001|drawer|40x12x18|MEL-18-BLC|1/6|S1').status, 'unknown');
  assert.equal(resolveScan(meta, rows, 'DLW1|DEV-2026-001|door|240x60x18|MEL-18-BLC|9/3|S1').status, 'invalid');
  // a preview scan must not leave a mark on the ledger
  const before = Object.keys(ledger(meta)).length;
  const seen = resolveScan(meta, rows, rows[1].payload, { record: false });
  assert.equal(seen.status, 'seen');
  assert.equal(Object.keys(ledger(meta)).length, before);
});

test('a row is found by sticker first, then by position, then by size', () => {
  const rows = rowsOf();
  const r = rows[1];
  const p = parseLabel(r.payload);
  assert.equal(findRow(rows, p), r, 'the printed payload is the identity');
  // the sticker was reprinted from another export: same reference and number, different bytes
  const reprinted = 'DLW1|DEV-2026-001|door|240x60x18|MEL-18-BLC|2/3|S2';
  assert.equal(findRow(rows, parseLabel(reprinted)).payload, r.payload);
  const bySize = parseLabel('DLW1|DEV-2026-001|door|240x60x18|MEL-18-BLC|7/9|S4');
  assert.ok(findRow(rows, bySize), 'a door of that size in that job is that door');
  assert.equal(findRow(rows, parseLabel('DLW1|OTHER|door|240x60x18|MEL-18-BLC|1/3|S1')), null);
  assert.equal(findRow(rows, null), null);
  assert.equal(findRow([], p), null);
});

test('the report lists every piece with the hour it was confirmed', () => {
  const meta = {};
  const rows = rowsOf();
  recordScan(meta, rows[0].payload, { at: '2026-12-28T08:15:00.000Z', by: 'qr' });
  const csv = scanCsv(meta, rows);
  assert.equal(csv.length, 5, 'header plus four pieces');
  assert.equal(csv[0].length, csv[1].length);
  assert.deepEqual(csv[1].slice(-4), ['1', 'qr', '2026-12-28T08:15:00.000Z', 'OK']);
  assert.equal(csv[2][csv[2].length - 1], 'MANQUE');
  assert.equal(csv[1][7], rows[0].payload, 'the machine line is the sticker itself');
});

/* End to end, through the pixels: the sheet this app prints, drawn, photographed at an angle, read back and
 * credited to the plan. If this passes, a shop can band the pieces and close the job from a phone. */
test('printed sticker → camera frame → the row it belongs to', () => {
  const meta = {};
  const rows = rowsOf();
  for (const r of rows) {
    const qr = qrMatrix(labelPayload(r));
    assert.ok(qr, 'every payload of the plan fits a symbol');
    const img = pixelsFromMatrix(qr.modules, { scale: 5, border: 4, noise: 30 });
    const got = qrFromPixels(img);
    assert.ok(got, `${r.payload} must read back`);
    assert.equal(got.text, r.payload);
    const res = resolveScan(meta, rows, got.text);
    assert.ok(res.status === 'ok' || res.status === 'again', res.status);
    assert.equal(res.row.id, r.id);
  }
  assert.equal(scanProgress(meta, rows).complete, true);
});
