import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject } from '../src/core/model.js';
import { nest } from '../src/core/nest.js';
import { cutList } from '../src/core/geometry.js';
import { quote } from '../src/core/price.js';
import { jobTag, weekPlan, weekSizes, weekSheets, weekCsv } from '../src/core/week.js';

const job = (name, ref, L, over) => {
  const p = defaultProject();
  p.meta.name = name;
  p.meta.ref = ref;
  p.global.L = L;
  if (over) p.matSheets = over;
  return { id: `id-${ref}`, name, at: '2026-12-24T00:00:00.000Z', data: p };
};

test('a devis on the bench is named by its reference, not by its title', () => {
  assert.equal(jobTag({ meta: { ref: 'DEV-2026-007', name: 'chambre' } }), 'DEV-2026-007');
  assert.equal(jobTag({ meta: { name: 'chambre parentale' } }), 'chambre parentale');
  assert.equal(jobTag({}, 'abc123'), 'abc123', 'a draft with no meta still gets a name');
  assert.equal(jobTag({ meta: { name: 'x'.repeat(60) } }).length, 24, 'the slip has a width to fit');
});

test('three jobs on one format buy fewer boards than three devis cut apart', () => {
  const recs = [job('A', 'DEV-2026-001', 240), job('B', 'DEV-2026-002', 200), job('C', 'DEV-2026-003', 160)];
  const plan = weekPlan(recs);
  assert.equal(plan.totals.jobs, 3);
  assert.equal(plan.totals.pieces, plan.jobs.reduce((s, j) => s + j.pieces, 0), 'nothing is lost in the merge');
  assert.ok(plan.totals.sheets <= plan.totals.alone, `batched ${plan.totals.sheets} must not exceed alone ${plan.totals.alone}`);
  assert.ok(plan.mats.some((m) => m.saved > 0), 'the whole point: at least one material saves sheets');
  assert.ok(plan.mats.every((m) => m.saved >= 0), 'a shared board never buys more than the same job alone');
  assert.ok(plan.totals.savedMad > 0, 'the saving is priced, not just counted');
});

test('every board of the week says which devis each piece came from', () => {
  const plan = weekPlan([job('A', 'DEV-2026-001', 240), job('B', 'DEV-2026-002', 200)]);
  const rows = weekSheets(plan);
  assert.equal(rows.length, plan.totals.sheets, 'one row per board bought');
  rows.forEach((r) => r.pieces.forEach((t) => assert.match(t, /^DEV-2026-00[12] · /, 'the cutter sees the job first')));
  const shared = rows.filter((r) => new Set(r.pieces.map((t) => t.split(' · ')[0])).size > 1);
  assert.ok(shared.length > 0, 'at least one board carries pieces of two different devis — that is the saving');
});

test('the week is cut on the format the majority of jobs declared', () => {
  const recs = [
    job('A', 'DEV-2026-001', 240, { blanc18: { W: 275, H: 183 } }),
    job('B', 'DEV-2026-002', 200, { blanc18: { W: 275, H: 183 } }),
    job('C', 'DEV-2026-003', 160, { blanc18: { W: 280, H: 207 } }),
  ];
  const { sizes, formats } = weekSizes(recs.map((r) => {
    const p = r.data;
    const { panels } = cutList(p);
    const byMat = {};
    panels.forEach((pv) => { byMat[pv.mat || String(pv.t)] = 1; });
    return { project: p, byMat };
  }));
  assert.deepEqual(sizes.blanc18, { W: 275, H: 183 }, 'two jobs on the Moroccan sheet outvote one on the import');
  assert.equal(formats.blanc18.length, 2, 'the format that lost is still listed');
  assert.equal(formats.blanc18.filter((f) => f.week).length, 1, 'exactly one format is the week');
  const plan = weekPlan(recs);
  const m = plan.mats.find((x) => x.mat === 'blanc18');
  assert.equal(m.mixed, true, 'the sheet admits the jobs did not agree on a format');
});

test('a piece too big for the week board is reported as overflow, not silently dropped', () => {
  // 244 x 122 MDF cannot hold a 240 x 60 back panel cut along the length of a 305 sheet it never had.
  const recs = [job('A', 'DEV-2026-001', 240, { mdf3blanc: { W: 122, H: 60 } })];
  const plan = weekPlan(recs);
  const mdf = plan.mats.find((x) => x.mat === 'mdf3blanc');
  assert.ok(mdf.overflow.length > 0, 'the back panels do not fit a 122 × 60 board');
  assert.ok(plan.totals.overflow > 0, 'the totals carry the overflow so the UI cannot miss it');
});

test('an empty order book plans nothing and never throws', () => {
  const plan = weekPlan([]);
  assert.equal(plan.totals.jobs, 0);
  assert.deepEqual(plan.mats, []);
  assert.deepEqual(weekSheets(plan), []);
  assert.equal(weekPlan(null).totals.sheets, 0);
});

test('picking a subset of the book plans only those devis', () => {
  const recs = [job('A', 'DEV-2026-001', 240), job('B', 'DEV-2026-002', 200), job('C', 'DEV-2026-003', 160)];
  const two = weekPlan(recs, ['id-DEV-2026-001', 'id-DEV-2026-003']);
  assert.equal(two.totals.jobs, 2);
  assert.deepEqual(two.jobs.map((j) => j.ref), ['DEV-2026-001', 'DEV-2026-003']);
  assert.ok(two.totals.sheets < weekPlan(recs).totals.sheets, 'fewer jobs, fewer boards');
});

test('the CSV TOTAL row is the sum of the material rows', () => {
  const plan = weekPlan([job('A', 'DEV-2026-001', 240), job('B', 'DEV-2026-002', 200)]);
  const rows = weekCsv(plan);
  const total = rows.find((r) => r[0] === 'TOTAL');
  assert.equal(Number(total[4]), plan.totals.sheets);
  assert.equal(Number(total[5]), plan.totals.alone);
  assert.equal(Number(total[6]), plan.totals.saved);
  assert.equal(Number(total[7]), plan.totals.savedMad);
  assert.ok(rows.some((r) => r[0] === 'DEV-2026-001' || r[1] === 'DEV-2026-001'), 'the per-job block is in there too');
});

test('tagging pieces for the week leaves a single-job plan byte-identical', () => {
  const p = defaultProject();
  const { panels } = cutList(p);
  const before = nest(panels, {});
  const q0 = quote(p, 25, { plan: before });
  const withJob = panels.map((pv) => ({ ...pv, job: 'DEV-2026-001' }));
  const after = nest(withJob, {});
  const q1 = quote(p, 25, { plan: after });
  assert.equal(q0.price, q1.price, 'the price does not move because a label was added');
  assert.deepEqual(Object.keys(before), Object.keys(after));
  Object.keys(before).forEach((k) => {
    assert.equal(before[k].sheets.length, after[k].sheets.length, 'same number of boards');
    assert.equal(after[k].sheets[0].pieces[0].job, 'DEV-2026-001', 'the week keeps its tag');
    assert.equal(before[k].sheets[0].pieces[0].job, null, 'and the old caller reads null, not undefined');
  });
});

// The cutter reads the slip and the drawing as one job: "230.3" beside a sheet written "230,3" is a
// unit question, and a whole centimetre must not grow a ",0" that nobody cuts.
test('the bench slips write cotes the way the drawings do', () => {
  const plan = weekPlan([job('A', 'DEV-2026-001', 240), job('B', 'DEV-2026-002', 205)]);
  const lines = weekSheets(plan).flatMap((r) => r.pieces);
  assert.ok(lines.length > 10, `only ${lines.length} piece lines on the bench list`);
  lines.forEach((t) => assert.ok(!/\d\.\d/.test(t), `a dot crept into: ${t}`));
  assert.ok(lines.some((t) => /\d,\d/.test(t)), 'a fractional cote must show its comma');
  assert.ok(lines.some((t) => / \d+×\d+/.test(t)), 'whole centimetres stay whole');
});
