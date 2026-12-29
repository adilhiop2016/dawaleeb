/* مكتبة المواد · the atelier's own boards.
 *
 * The claim these tests protect is narrow and load-bearing: a material the shop adds is read by **every**
 * reader in the app, because it is merged into the one object the app already consults. That is also the
 * failure mode worth naming — the glass round shipped with three readers of a row's material and one of
 * them still asked the column, so a quote could disagree with its own drawing. Here the proof is the same
 * shape: price, sheet table, cut list, nesting, the 3D prim and the tracer's lobe all see the new board,
 * and when the board is removed nothing crashes, it falls back and says so. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate } from '../src/core/model.js';
import { BOARDS, board, resolveMat, matPrice, isGrained, isGlass, sheetOf, boardSizes } from '../src/core/materials.js';
import { applyLibrary, unapply, reloadLibrary, readLibrary, writeLibrary, makeBoard, missingMats, usedBy, libraryOf, USER_KEYS, MAX_CUSTOM } from '../src/core/library.js';
import { rowBoard, cutList } from '../src/core/geometry.js';
import { quote } from '../src/core/price.js';
import { nestFor } from '../src/core/nest.js';
import { sceneOf } from '../src/core/scene.js';
import { prepare, materialOf } from '../src/core/trace.js';

const base = () => clone(defaultProject());
const N_CATALOGUE = Object.keys(BOARDS).length;

const oak = {
  id: 'usr-sapelle',
  kind: 'wood',
  ar: 'سابيلي 18',
  fr: 'Sapelle 18 mm',
  t: 18,
  mad: 262,
  base: '#a2704a',
};

test('a board the shop adds is priced, cut, nested and drawn like a catalogue one', () => {
  const { added, rejected } = applyLibrary([oak]);
  assert.deepEqual(rejected, [], 'the entry validated');
  const key = added[0];
  assert.equal(key, 'usr-sapelle', 'the id is kept so projects can point at it');
  try {
    assert.equal(board(key).t, 18);
    assert.equal(matPrice(base(), key), 262, 'the price table reads the atelier board');

    const p = base();
    p.global.mat.body = key;
    assert.equal(resolveMat(p, null, 'body'), key, 'resolveMat accepts it as a role');
    assert.equal(boardSizes(p)[key].W, 280, 'no sheet format declared → the standard plate');
    assert.ok(isGrained(key), 'a wood has a direction, so nesting must respect the fil');
    assert.equal(isGlass(key), false);

    const q = quote(p);
    const plain = quote(base());
    const line = q.boards.find((b) => b.mat === key);
    assert.ok(line, `the custom board reached the supplier table: ${JSON.stringify(q.boards.map((b) => b.mat))}`);
    assert.equal(line.unit, 262, 'billed at the price the shop typed, not at mélaminé');
    assert.match(line.code, /^CST/, `and it carries its own reference: ${line.code}`);
    assert.notEqual(q.price, plain.price, 'and it moved the invoice');
    assert.equal(q.boards.filter((b) => b.mat === key).length, 1, 'one line for the new board, not one per piece');
    assert.ok(!plain.boards.some((b) => b.mat === key), 'and the untouched job never sees it');

    const n = nestFor(p, cutList(p).panels);
    assert.ok(JSON.stringify(n).includes(key), 'the nesting groups it on its own sheet');

    // the row seam the glass round established: a row may name its own material
    const r = base();
    r.modules[0].rows[1].mat = key;
    assert.equal(rowBoard(r, r.modules[0], r.modules[0].rows[1]), key, 'rowBoard answers the atelier board for that row alone');
    assert.equal(rowBoard(r, r.modules[0], r.modules[0].rows[0]), 'blanc18', 'and only for that row');

    // and the 3D scene + the tracer lobe
    r.modules.forEach((m) => { m.open = 95; });
    const s = sceneOf(r, { contents: false, frame: 'full' });
    prepare(s, { bounces: 2 });
    const prim = s.prims.find((q2) => q2.mat === key);
    assert.ok(prim, 'the shelf prim carries the custom material into the scene');
    const m = materialOf(prim);
    assert.ok(!m.metal && !m.transmit, 'a wood is a dielectric diffuse board');
    assert.ok(m.bump > 0, 'and it keeps a grain for the bump map');
  } finally {
    unapply(key);
  }
  assert.equal(BOARDS[key], undefined, 'removal takes it out of the catalogue again');
  assert.equal(Object.keys(BOARDS).length, N_CATALOGUE, 'and leaves exactly the boards the market sells');
});

test('a custom glass gets the transmission lobe, a custom mirror the conductor', () => {
  const out = applyLibrary([
    { id: 'usr-verre-bleu', kind: 'glass', fr: 'Verre bleu 8', t: 8, mad: 340, base: '#cfe0ee' },
    { id: 'usr-miroir-or', kind: 'mirror', fr: 'Miroir or 4', t: 4, mad: 410, base: '#e8d9b0' },
  ]);
  assert.equal(out.added.length, 2);
  try {
    const g = materialOf({ mat: 'usr-verre-bleu' });
    assert.equal(g.transmit, 1, 'the §3 glass lobe is keyed on the kind, not on a hard-coded list');
    assert.equal(g.bump, 0);
    const m = materialOf({ mat: 'usr-miroir-or' });
    assert.equal(m.metal, true, 'and the mirror law is the conductor one');
    assert.ok(m.rough <= 0.05);
  } finally {
    out.added.forEach(unapply);
  }
});

test('an entry is validated before anything reads it, and cannot overwrite the catalogue', () => {
  assert.match(makeBoard({ kind: 'plastic', fr: 'x', base: '#fff' }).err, /kind must be one of/);
  assert.match(makeBoard({ kind: 'solid', base: '#fff' }).err, /needs a name/);
  assert.match(makeBoard({ kind: 'solid', fr: 'x', base: 'rouge' }).err, /must be #rgb/);
  const thin = makeBoard({ kind: 'solid', fr: 'x', base: '#fff', t: 900, mad: -5, sheetW: 5 });
  assert.equal(thin.board.t, 40, 'a runaway thickness is clamped, not trusted');
  assert.equal(thin.board.mad, 0, 'and a negative price is not a price');
  assert.equal(thin.board.sheetW, undefined, 'a 5 cm sheet is refused, the board keeps the standard plate');
  /* The sticker record is pipe-separated and the interface interpolates names, so those characters never
   * survive validation — whatever the UI also escapes. */
  const dirty = makeBoard({ kind: 'solid', fr: 'a|<script>b</script>', code: 'X|<Y>', base: '#fff' });
  assert.doesNotMatch(dirty.board.code, /[|<>]/, `code sanitised to ${dirty.board.code}`);
  assert.doesNotMatch(dirty.board.fr, /[|<>]/, 'name sanitised');
  /* A file cannot replace a board the market sells: the key is always namespaced. */
  const clash = makeBoard({ id: 'blanc18', kind: 'solid', fr: 'faux blanc', base: '#ffffff' });
  assert.equal(clash.key, 'usr-blanc18', 'the catalogue key is not reachable from a library entry');
  assert.equal(BOARDS.blanc18.mad, 195, 'and the real board is untouched');
});

test('two boards in one file cannot claim the same key, and the library is capped', () => {
  const dup = applyLibrary([
    { kind: 'solid', fr: 'Blanc mat', base: '#f2f2f2', t: 18, mad: 200 },
    { kind: 'solid', fr: 'Blanc mat', base: '#eee', t: 18, mad: 210 },
  ]);
  try {
    assert.equal(dup.added.length, 1, 'the first keeps the key');
    assert.match(dup.rejected[0].err, /claim/, dup.rejected[0].err);
    const many = Array.from({ length: MAX_CUSTOM + 6 }, (_, i) => ({ kind: 'solid', fr: `Teinte ${i}`, base: '#8899aa', t: 18, mad: 100 + i }));
    const filled = applyLibrary(many);
    assert.ok(filled.added.length <= MAX_CUSTOM, `${filled.added.length} boards is more than a shelf holds`);
    filled.added.forEach(unapply);
  } finally {
    dup.added.forEach(unapply);
  }
  assert.equal(USER_KEYS.size, 0, 'the catalogue is clean again');
});

test('the library survives a reload, and a full storage does not lose the session', () => {
  const mem = new Map();
  const ls = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const written = writeLibrary([oak], ls);
  assert.equal(written.ok, true);
  assert.equal(written.kept, 1);
  const back = readLibrary(ls);
  assert.equal(back.length, 1);
  assert.equal(back[0].base, '#a2704a', 'the colours round-trip, not only the name');
  const re = reloadLibrary(back);
  assert.deepEqual(re.added, ['usr-sapelle'], 'the same key comes back, so saved projects still point at it');
  try {
    const p = base();
    p.modules[0].mat = { ...p.modules[0].mat, body: 'usr-sapelle' };
    assert.equal(resolveMat(p, p.modules[0], 'body'), 'usr-sapelle');
    assert.deepEqual(quote(hydrate(JSON.stringify(p))).total, quote(p).total, 'and a saved project quotes the same after a reload');
  } finally {
    unapply('usr-sapelle');
  }
  const boom = { getItem: () => { throw new Error('private mode'); }, setItem: () => { throw new Error('quota'); } };
  assert.deepEqual(readLibrary(boom), [], 'a throwing read is an empty library, not a crash');
  const r = writeLibrary([oak], boom);
  assert.equal(r.ok, false, 'a throwing write is reported');
  assert.equal(r.kept, 1, 'and the boards stay merged for this session');
  unapply('usr-sapelle');
});

test('a project opened without its material falls back and says which one', () => {
  const applied = applyLibrary([oak]);
  const p = base();
  p.global.mat.body = 'usr-sapelle';
  p.modules[0].rows[1].mat = 'usr-sapelle';
  assert.equal(usedBy(p, 'usr-sapelle'), 2, 'the body role and one row name it');
  assert.deepEqual(missingMats(p), [], 'while it is installed, nothing is missing');
  unapply('usr-sapelle');
  assert.deepEqual(missingMats(p), ['usr-sapelle'], 'remove it and the app can name the gap');
  const fallback = resolveMat(p, p.modules[0], 'body');
  assert.equal(fallback, 'blanc18', 'the reference stays in the project, but it resolves to the default board');
  assert.equal(board('usr-sapelle').code, 'MEL-18-BLC', 'and every reader falls back, none of them to nothing');
  assert.equal(rowBoard(p, p.modules[0], p.modules[0].rows[1]), 'blanc18', 'the row seam falls back the same way');
  const q = quote(p);
  assert.ok(Number.isFinite(q.price) && q.price > 0, 'and the quote still computes on the fallback board');
  assert.deepEqual(libraryOf(), [], 'the library itself is empty');
  applied.added.forEach(unapply);
});

test('with no library, nothing about the app changes', () => {
  assert.equal(USER_KEYS.size, 0);
  assert.equal(Object.keys(BOARDS).length, N_CATALOGUE, 'the catalogue is the market list, no more');
  const p = base();
  assert.deepEqual(quote(p), quote(hydrate(JSON.stringify(p))), 'and the default job quotes identically');
});
