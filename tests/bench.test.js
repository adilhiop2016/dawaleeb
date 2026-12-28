import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject } from '../src/core/model.js';
import { weekPlan, weekSheets } from '../src/core/week.js';
import { benchBoards, benchSig, benchJobs, benchStats, benchBiggest, benchFit, benchLabel } from '../src/core/bench.js';

const job = (ref, L) => {
  const p = defaultProject();
  p.meta.name = `دولاب ${ref}`;
  p.meta.ref = ref;
  p.global.L = L;
  return { id: `id-${ref}`, name: ref, at: '2026-12-28T00:00:00.000Z', data: p };
};

const week = () => weekPlan([job('DEV-2026-001', 240), job('DEV-2026-002', 200), job('DEV-2026-003', 160)]);

test('the bench shows one row per bought board, numbered the way the printed plan numbers them', () => {
  const plan = week();
  const boards = benchBoards(plan);
  assert.equal(boards.length, plan.totals.sheets, `the wall lists ${boards.length} of ${plan.totals.sheets} plateaux`);
  assert.equal(new Set(boards.map((b) => b.key)).size, boards.length, 'two boards cannot share a tick mark');
  const paper = weekSheets(plan);
  boards.forEach((b, i) => {
    assert.equal(b.sheet, paper[i].sheet, 'plateau 3 on paper is plateau 3 on the wall');
    assert.equal(b.code, paper[i].code);
    assert.equal(b.fill, paper[i].fill, 'the same fill figure, not a recomputed one');
    assert.equal(b.pieces.length, paper[i].pieces.length);
    assert.ok(b.n === i + 1 && b.W > 0 && b.H > 0, 'a board has a size and a place in the week');
  });
});

test('every piece is drawn where the nesting put it, inside the panel and off the clamping margin', () => {
  benchBoards(week()).forEach((b) => {
    b.pieces.forEach((pc) => {
      assert.ok(pc.x >= 0 && pc.y >= 0, `${pc.label} starts inside the panel`);
      assert.ok(pc.x + pc.w <= b.W + 1e-6 && pc.y + pc.h <= b.H + 1e-6,
        `${b.code} ${pc.w}×${pc.h} at ${pc.x},${pc.y} fits ${b.W}×${b.H}`);
      assert.ok(pc.w > 0 && pc.h > 0);
    });
    const area = b.pieces.reduce((s, pc) => s + pc.w * pc.h, 0);
    assert.ok(area <= b.W * b.H, `${b.code}: ${area} cm² cannot exceed ${b.W * b.H} cm²`);
    for (let i = 0; i < b.pieces.length; i++) {
      for (let j = i + 1; j < b.pieces.length; j++) {
        const a = b.pieces[i]; const c = b.pieces[j];
        const over = Math.min(a.x + a.w, c.x + c.w) - Math.max(a.x, c.x);
        const overY = Math.min(a.y + a.h, c.y + c.h) - Math.max(a.y, c.y);
        assert.ok(!(over > 1e-6 && overY > 1e-6), `two pieces cut the same ${b.code} twice`);
      }
    }
  });
});

test('a board says whose pieces it carries, so the offcuts go back to the right pile', () => {
  const plan = week();
  const tags = new Set(plan.jobs.map((j) => j.tag));
  const mixed = benchBoards(plan).find((b) => benchJobs(b).length > 1);
  assert.ok(mixed, 'batching is supposed to put two devis on one panel — the wall has to show it');
  const rows = benchJobs(mixed);
  assert.equal(rows.reduce((s, r) => s + r.n, 0), mixed.pieces.length, 'every piece is counted once');
  assert.ok(rows.every((r) => tags.has(r.tag)), 'the board only names devis of this week');
  assert.ok(rows[0].n >= rows[1].n, 'the biggest job is the one the operator reads first');
  assert.deepEqual(benchJobs(null), [], 'no board, no claim');
});

test('the signature follows the week, so ticks never outlive the plan they belong to', () => {
  const a = week();
  const b = week();
  assert.equal(benchSig(a), benchSig(b), 'the same devis on the table give the same signature');
  assert.notEqual(benchSig(weekPlan([job('DEV-2026-001', 240), job('DEV-2026-002', 200)])), benchSig(a),
    'a devis taken off the bench changes the week');
  assert.notEqual(benchSig(weekPlan([job('DEV-2026-001', 236), job('DEV-2026-002', 200), job('DEV-2026-003', 160)], null, { grain: false })), benchSig(a),
    'a rule switched is a different week on the table');
  assert.equal(benchSig(null), '');
  assert.equal(benchSig({}), '');
});

test('progress is counted from the ticks, and the next board is the first untouched one', () => {
  const boards = benchBoards(week());
  const none = benchStats(boards, new Set());
  assert.equal(none.cut, 0);
  assert.equal(none.left, boards.length);
  assert.equal(none.next.key, boards[0].key, 'the saw starts at the first board');
  assert.equal(none.pieces, boards.reduce((s, b) => s + b.pieces.length, 0));
  assert.equal(none.piecesCut, 0);

  const half = new Set(boards.slice(0, 2).map((b) => b.key));
  const st = [half, [...half], Object.fromEntries([...half].map((k) => [k, 1]))]
    .map((done) => benchStats(boards, done));
  st.forEach((s) => {
    assert.equal(s.cut, 2, 'a Set, a list and a map of keys answer the same');
    assert.equal(s.left, boards.length - 2);
    assert.equal(s.next.key, boards[2].key);
    assert.equal(s.piecesCut, boards[0].pieces.length + boards[1].pieces.length);
    assert.ok(s.piecesCut + s.piecesLeft === s.pieces, 'pieces cut plus pieces left are the week');
  });
  const all = benchStats(boards, new Set(boards.map((b) => b.key)));
  assert.equal(all.left, 0);
  assert.equal(all.next, null, 'a finished week has no next board');
  assert.equal(benchStats(boards, null).cut, 0, 'no store, nothing ticked');
  assert.ok(all.mats.every((m) => m.cut === m.total && m.total > 0), 'the per-material tally adds up');
});

test('the number worth reading from three metres is the biggest piece on the panel', () => {
  const boards = benchBoards(week());
  boards.forEach((b) => {
    const big = benchBiggest(b);
    if (!b.pieces.length) return assert.equal(big, null);
    assert.ok(b.pieces.some((pc) => pc === big), 'the answer is a piece of this board');
    assert.ok(b.pieces.every((pc) => pc.w * pc.h <= big.w * big.h + 1e-6), 'and the largest of them');
  });
  assert.equal(benchBiggest(null), null);
});

test('the label is sized by the panel it lands on, never bigger than the piece it names', () => {
  const boards = benchBoards(week());
  boards.forEach((b) => {
    const fs = benchFit(b);
    const smallest = Math.min(...b.pieces.map((pc) => Math.min(pc.w, pc.h)));
    assert.ok(fs <= smallest + 1e-6, `${fs} cm of text inside a ${smallest} cm side`);
    assert.ok(fs >= 2.2 && fs <= 6.4, `${fs} stays between what a sawdust-covered wall can read`);
  });
  assert.equal(benchFit({ pieces: [] }), 0, 'an empty panel draws nothing');
  assert.equal(benchFit(null), 0);
  assert.equal(benchFit({ pieces: [{ w: 240, h: 120 }] }), 6.4, 'a door does not need a poster');
  assert.equal(benchFit({ pieces: [{ w: 6, h: 4 }] }), 2.2, 'and a small part keeps a readable floor');
});

test('a board cut from an offcut carries its own rectangle, not the plate format', () => {
  const synthetic = {
    totals: { sheets: 2, pieces: 3, jobs: 1 },
    jobs: [{ id: 'x', tag: 'DEV-1', pieces: 3 }],
    mats: [{
      mat: 'melamine:18:MEL-18-BLC', code: 'MEL-18-BLC', name: 'Mélaminé', ar: 'ميلامين', t: 18,
      sheetW: 280, sheetH: 210, grainAxis: 'w', sheets: 2, pieces: 3,
      plan: {
        grainAxis: 'w',
        sheets: [{ fill: 40, pieces: [{ ref: 'door', fr: 'Façade', w: 240, h: 60, x: 10, y: 10, job: 'DEV-1' }], free: [] }],
        rems: [{ rem: true, w: 90, h: 70, fill: 60, pieces: [
          { ref: 'shelf', fr: 'Plateau', w: 60, h: 40, x: 2, y: 2, job: 'DEV-1' },
          { ref: 'back', fr: 'Fond', w: 20, h: 15, x: 2, y: 50, job: 'DEV-1', broke: true },
        ], free: [] }],
      },
      formats: [], mixed: false, overflow: [],
    }],
  };
  const boards = benchBoards(synthetic);
  assert.equal(boards.length, 2);
  assert.equal(boards[0].rem, false);
  assert.deepEqual([boards[0].W, boards[0].H], [280, 210], 'a bought panel is drawn at the week format');
  assert.equal(boards[0].grainAxis, 'w', 'the fil arrow belongs to the full sheet');
  assert.equal(boards[1].rem, true);
  assert.deepEqual([boards[1].W, boards[1].H], [90, 70], 'a chute is drawn at its own size');
  assert.equal(boards[1].grainAxis, null, 'an offcut has no declared vein to promise');
  assert.equal(boards[1].sheet, 2, 'the numbering continues over the chutes, as on paper');
  assert.equal(boards[1].pieces[1].idx, 2, 'pieces are numbered in the order the saw meets them');
  assert.equal(boards[1].pieces[1].broke, true, 'a piece against the fil stays marked');
  assert.equal(benchStats(boards, new Set()).total, 2);
});

/* The label is the only text a cutter reads with a board under the saw, so it is judged on geometry: the
 * line has to live inside the piece it names. ADVANCE is the same estimate benchLabel uses. */
const ADVANCE = 0.62;
const fits = (lab, pc) => {
  const need = lab.text.length * ADVANCE * lab.size;
  return lab.turn ? need <= pc.h * 0.95 : need <= pc.w * 0.95;
};

test('a cote label is written with the comma of the drawings and the ↻ of the slip', () => {
  const wide = benchLabel({ idx: 3, w: 59.7, h: 230.3 }, { size: 6 });
  assert.equal(wide.text, '3 · 59,7×230,3');
  assert.equal(wide.turn, 0, 'a 60 cm face holds the line flat');
  assert.equal(wide.size, 6, 'and keeps the board size when it fits');
  const turned = benchLabel({ idx: 4, w: 27.7, h: 118.5, rot: true }, { size: 6 });
  assert.ok(/↻$/.test(turned.text), 'a piece laid against its fil says so, like the printed plan');
  assert.equal(turned.turn, -90, 'a 28 cm strip turns the line along its length instead of spilling');
  assert.equal(turned.size, 6, 'the length has room, so nothing is shrunk');
});

test('a label never promises more room than the piece has', () => {
  const pieces = [
    { idx: 1, w: 240, h: 60 }, { idx: 2, w: 59, h: 236.4 }, { idx: 3, w: 27.7, h: 118.5, rot: true },
    { idx: 4, w: 40, h: 30 }, { idx: 5, w: 12, h: 9 }, { idx: 6, w: 90, h: 8 }, { idx: 7, w: 6, h: 300 },
  ];
  pieces.forEach((pc) => {
    const lab = benchLabel(pc, { size: 6.4 });
    if (!lab) return assert.ok(pc.w * pc.h < 200, `${pc.w}×${pc.h} is too small to carry a label`);
    assert.ok(fits(lab, pc), `«${lab.text}» at ${lab.size} cm does not fit ${pc.w}×${pc.h}`);
    assert.ok(lab.size >= 1.6, 'a label smaller than 1,6 cm is not readable on a wall');
  });
});

test('a board with no pieces, no size or a piece of no size gets no label', () => {
  assert.equal(benchLabel({ idx: 1, w: 60, h: 40 }, { size: 0 }), null);
  assert.equal(benchLabel({ idx: 1, w: 0, h: 40 }, { size: 5 }), null);
  assert.equal(benchLabel(null, { size: 5 }), null);
  assert.equal(benchLabel({ w: 60, h: 40 }, { size: 5 }).text, '60×40', 'a piece with no number keeps its cotes');
});
