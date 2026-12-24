import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOM, csvBody } from '../src/core/export.js';

// The workshop opens these files in Excel at the counter. Two things decide whether it works:
// the byte-order mark (without it Arabic arrives as mojibake) and the semicolon separator
// (a comma would split "230,3" into two columns).
test('every CSV starts with the UTF-8 byte-order mark', () => {
  assert.equal(BOM.charCodeAt(0), 0xfeff, 'BOM must be U+FEFF, written as a code point, not pasted invisibly');
  assert.equal((BOM + csvBody([['a']])).codePointAt(0), 0xfeff);
});

test('the CSV is semicolon-separated, quoted, and CRLF-terminated', () => {
  const out = csvBody([['Ref', 'Cote'], ['DEV-2026-001', '230,3'], ['X', '']]);
  assert.deepEqual(out.split('\r\n'), ['"Ref";"Cote"', '"DEV-2026-001";"230,3"', '"X";""']);
  // the comma only ever lives inside quotes, so splitting on ";" keeps one cell per column
  out.split('\r\n').forEach((line) => assert.equal(line.split(';').length, 2, line));
});

test('a quote inside a value is doubled, never a column break', () => {
  const out = csvBody([['Note'], ['18" melaminé']]);
  assert.equal(out, '"Note"\r\n"18"" melaminé"');
  assert.equal(out.split('\r\n')[1].split(';').length, 1, 'the inch mark must not create a cell');
});
