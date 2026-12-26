import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMA, hydrate, defaultProject } from '../src/core/model.js';
import { board } from '../src/core/materials.js';
import { saveProject, loadProject } from '../src/core/storage.js';

/* The atelier's order book lives in localStorage and nothing but hydrate() stands between an old draft
 * and today's shape. These tests pin the contract the plan asks for: every stored record carries the
 * version it was written under, an unversioned draft still opens, and a record from a future build is
 * never the reason a shop loses a devis. */

const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('a fresh project is stamped with the shape it is', () => {
  assert.equal(defaultProject().schema, SCHEMA);
  assert.equal(hydrate(defaultProject()).schema, SCHEMA);
});

test('a draft from before the version stamp still opens complete', () => {
  const v0 = {
    meta: { name: 'دولاب قديم', client: 'البشير' },
    global: { L: 260, H: 250, P: 58, panel: 15, back: 3 },
    modules: [{ id: 'm1', w: 130, doors: 2, rows: [{ id: 'r1', type: 'shelf', h: 30 }] }],
    materials: { slide: { mad: 42 } },
  };
  const out = hydrate(v0);
  assert.equal(out.schema, SCHEMA, 'the record is rewritten in today\'s shape');
  assert.equal(out.global.panel, 15, 'the old thickness survives');
  assert.equal(board(out.global.mat.body).t, 15, 'the thickness became a board, not a guess');
  assert.equal(board(out.global.mat.back).t, 3);
  assert.ok(out.room && typeof out.room === 'object', 'a project without a room gets the default one');
  assert.ok(out.view && out.view.base === true, 'the drawing switches come from the default');
  assert.equal(out.materials.slide.mad[50], 42, 'the single number was the 50 cm pair');
  assert.equal(out.materials.slide.mad[35], 110, 'the rest of the length ladder stays priced');
  assert.ok(Object.keys(out.materials).length >= 4, 'every material family still has a price row');
  assert.equal(out.modules[0].open, 0);
  assert.equal(out.modules[0].hingeSide, 'left');
  assert.ok(Array.isArray(out.stock), 'the offcut shelf starts empty rather than undefined');
  assert.equal(typeof out.matSheets, 'object', 'the supplier sheet table comes back as a map');
});

test('a draft saved flat stays flat, a draft saved shaded stays shaded', () => {
  // The quality selector replaced the old shade switch. Re-opening must not repaint the drawing.
  const flat = hydrate({ ...defaultProject(), view: { shade: false } });
  assert.equal(flat.view.quality, 'line');
  const shaded = hydrate({ ...defaultProject(), view: { shade: true } });
  assert.equal(shaded.view.quality, 'shaded');
  const modern = hydrate({ ...defaultProject(), view: { shade: false, quality: 'real' } });
  assert.equal(modern.view.quality, 'real', 'a stored quality outranks the older switch');
});

test('a record stamped by a future build still hydrates instead of throwing', () => {
  const future = {
    ...defaultProject(),
    schema: SCHEMA + 7,
    modules: [{ id: 'm9', w: 100, doors: 1, rows: [{ id: 'r9', type: 'hanging', h: 120 }] }],
    somethingNew: { toys: [1, 2, 3] },
  };
  const out = hydrate(future);
  assert.equal(out.schema, SCHEMA, 'the copy in memory is the shape this build draws');
  assert.deepEqual(out.somethingNew, { toys: [1, 2, 3] }, 'fields this build does not know are kept, not dropped');
  assert.equal(out.modules[0].id, 'm9');
});

test('the stamp survives a save and a load', () => {
  globalThis.localStorage = memStore();
  const id = saveProject(null, { ...defaultProject(), meta: { ...defaultProject().meta, name: 'دولاب مطبوع' } });
  const back = loadProject(id);
  assert.equal(back.schema, SCHEMA);
  assert.equal(hydrate(back).modules.length, 2, 'the whole wardrobe comes back, not a half of it');
});
