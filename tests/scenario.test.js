import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone } from '../src/core/model.js';
import { board } from '../src/core/materials.js';
import { cutList } from '../src/core/geometry.js';
import { quote } from '../src/core/price.js';
import { nestFor } from '../src/core/nest.js';
import {
  SCENARIO_KEYS, scenarioPlan, scenarioMargin, applyScenario, compareScenarios, scenarioCsv, scenarioHtml, MARGIN_STEP,
} from '../src/core/scenario.js';

/* The default wardrobe is deliberately mixed: a 3 mm back, 15 mm drawer boxes and 18 mm carcass, so a tier
 * has to move three thicknesses at once and the "no substitute at this thickness" path gets walked too. */
const base = () => defaultProject();

test('the ladder goes up: A costs less than B, C costs more', () => {
  const rows = compareScenarios(base(), 25);
  assert.deepEqual(rows.map((r) => r.key), SCENARIO_KEYS);
  const [a, b, c] = rows;
  assert.ok(a.price < b.price, `A ${a.price} should be below B ${b.price}`);
  assert.ok(c.price > b.price, `C ${c.price} should be above B ${b.price}`);
  assert.equal(b.delta, 0);
  assert.ok(a.delta < 0 && c.delta > 0);
  assert.equal(a.pct, Math.round(((a.price - b.price) / b.price) * 100));
});

test('the margin moves by the documented step and B keeps the shop number', () => {
  const rows = compareScenarios(base(), 25);
  assert.deepEqual(rows.map((r) => r.margin), [25 - MARGIN_STEP, 25, 25 + MARGIN_STEP]);
});

test('a tier never changes a cote: the same pieces, the same sizes, the same count', () => {
  const p = base();
  const shape = (proj) => cutList(proj).panels
    .map((x) => `${x.kind}:${x.w}x${x.h}x${x.t}x${x.qty}`)
    .sort()
    .join('|');
  const first = shape(p);
  SCENARIO_KEYS.forEach((k) => assert.equal(shape(applyScenario(p, k)), first, `${k} moved a cote`));
});

test('every substitution keeps the thickness the shop is quoting', () => {
  const p = base();
  SCENARIO_KEYS.forEach((k) => {
    scenarioPlan(p, k).changes.forEach((c) => {
      assert.equal(board(c.to).t, board(c.from).t, `${k} ${c.slot}: ${c.from} (${board(c.from).t}) → ${c.to} (${board(c.to).t})`);
    });
  });
});

test('with nothing cheaper to buy, the economy tier says so instead of inventing a panel', () => {
  const p = base();
  p.global.mat.body = 'agglo18';
  p.global.mat.door = 'agglo18';
  const plan = scenarioPlan(p, 'A');
  assert.equal(plan.changes.some((c) => c.slot === 'body'), false);
  assert.deepEqual(plan.kept.map((k) => k.slot).sort(), ['back', 'body', 'door', 'drawer'].sort());
  assert.equal(applyScenario(p, 'A').global.mat.body, 'agglo18');
});

test('the premium carcass stays a carcass: no lacquer, no solid timber, only the doors go glossy', () => {
  const p = base();
  const plan = scenarioPlan(p, 'C');
  const body = plan.changes.find((c) => c.slot === 'body').to;
  const door = plan.changes.find((c) => c.slot === 'door').to;
  assert.equal(board(body).look.sheen < 0.7, true, `${body} is a lacquer`);
  assert.equal(String(board(body).code).startsWith('MAS'), false, `${body} is solid timber`);
  assert.equal(board(door).t, 18);
});

test('a module that carries its own door panel moves with the tier, and the plan admits it', () => {
  const p = base();
  p.modules[0].mat = { door: 'noyer18' };
  const plan = scenarioPlan(p, 'A');
  assert.ok(plan.changes.some((c) => c.slot === 'door' && c.from === 'noyer18' && c.mod), JSON.stringify(plan.changes));
  const cut = cutList(applyScenario(p, 'A'));
  const doors = cut.panels.filter((x) => x.kind === 'door');
  assert.ok(doors.length, 'no doors in the cut list');
  assert.equal(doors.every((d) => d.mat !== 'noyer18'), true, 'the module kept its walnut door');
});

test('the margin stays inside the range a shop can actually quote', () => {
  assert.equal(scenarioMargin('A', 0), 0);
  assert.equal(scenarioMargin('A', 2), MARGIN_STEP > 2 ? 0 : 2 - MARGIN_STEP);
  assert.equal(scenarioMargin('C', 80), 80);
  assert.equal(scenarioMargin('C', 78), 80);
  assert.equal(scenarioMargin('B', 40), 40);
});

test('the standard tier is the devis the shop already sees, dirham for dirham', () => {
  const p = base();
  const rows = compareScenarios(p, 22);
  assert.equal(rows.find((r) => r.key === 'B').price, quote(p, 22).price);
});

test('a tier is never written back into the project it was computed from', () => {
  const p = base();
  const before = JSON.stringify(p);
  SCENARIO_KEYS.forEach((k) => applyScenario(p, k));
  assert.equal(JSON.stringify(p), before);
});

test('the bands a tier buys are the ones the cut list bills', () => {
  const p = base();
  const a = scenarioPlan(p, 'A').edge;
  const c = scenarioPlan(p, 'C').edge;
  assert.deepEqual([a.door, a.side], [10, 4]);
  assert.deepEqual([c.door, c.side], [20, 20]);
  assert.equal(scenarioPlan(p, 'B').edge, null);
  const qA = quote(applyScenario(p, 'A'), 20);
  assert.ok(qA.edge.total < quote(p, 25).edge.total, 'the economy bands did not get cheaper');
});

test('the CSV and the client sheet carry every tier without leaking a placeholder', () => {
  const rows = compareScenarios(base(), 25);
  const csv = scenarioCsv(rows);
  assert.equal(csv.length, 4);
  assert.equal(csv[0].length, 12);
  assert.deepEqual(csv.slice(1).map((r) => r[0]), SCENARIO_KEYS);
  ['ar', 'fr'].forEach((lg) => {
    const html = scenarioHtml(rows, { lang: lg, foot: lg === 'ar' ? 'ملاحظة' : 'note' });
    assert.ok(!/undefined|NaN/.test(html), html.slice(0, 160));
    SCENARIO_KEYS.forEach((k) => assert.match(html, new RegExp(`>${k} · `)));
    rows.forEach((r) => assert.ok(html.includes(String(r.price)), `${lg} sheet lost ${r.key}`));
  });
});

test('a plan handed from the prod tab is the plan the standard row prices', () => {
  const p = base();
  const { panels } = cutList(p);
  const plan = nestFor(p, panels, { stock: p.stock });
  const rows = compareScenarios(p, 25, { plan });
  const b = rows.find((r) => r.key === 'B');
  assert.deepEqual(b.boards.map((x) => x.sheets), quote(p, 25, { plan }).boards.map((x) => x.sheets));
});

test('a 15 mm carcass still gets a tier: the ladder walks thicknesses, not just the common one', () => {
  const p = base();
  p.global.mat.body = 'blanc15';
  p.global.panel = 15;
  const a = scenarioPlan(p, 'A');
  const c = scenarioPlan(p, 'C');
  const bodyA = a.changes.find((x) => x.slot === 'body');
  assert.equal(bodyA, undefined, `15 mm has nothing cheaper than blanc15: ${JSON.stringify(bodyA)}`);
  assert.ok(a.kept.some((k) => k.slot === 'body' && k.t === 15), JSON.stringify(a.kept));
  assert.ok(a.changes.every((x) => x.slot === 'door' || board(x.to).t === board(x.from).t), JSON.stringify(a.changes));
  assert.equal(c.changes.find((x) => x.slot === 'body').to, 'chene15');
  assert.equal(applyScenario(p, 'C').global.panel, 15, 'the premium tier thickened the carcass');
});

test('the tiers keep the same piece count and only the purchase changes', () => {
  const rows = compareScenarios(base(), 25);
  assert.equal(new Set(rows.map((r) => r.pieces)).size, 1, JSON.stringify(rows.map((r) => [r.key, r.pieces])));
  assert.ok(rows.every((r) => r.sheets >= 1));
});
