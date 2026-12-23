import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone } from '../src/core/model.js';
import { cncModel, panelHoles, toXml, toPointsCsv } from '../src/core/cnc.js';

test('side panel gets a 32 mm pitch column and hinge cups', () => {
  const holes = panelHoles({ kind: 'side', w: 230, h: 60, t: 18, qty: 1 });
  const pins = holes.filter((h) => h.tool === 1);
  const cups = holes.filter((h) => h.tool === 2);
  assert.ok(pins.length > 60, `pins=${pins.length}`);
  assert.equal(new Set(pins.map((h) => h.y)).size, 2);
  assert.ok(pins.every((h) => h.x >= 64 && h.x <= 2300 - 64 + 1));
  assert.deepEqual([...new Set(pins.map((h) => h.x))].slice(0, 3), [64, 96, 128]);
  assert.ok(cups.length >= 2 && cups.every((h) => h.y === 12 && h.x >= 100 && h.x <= 2300));
  assert.ok(cups.some((h) => h.x === 100) && cups.some((h) => h.x === 2200));
});

test('shelf gets four corner pins, door gets cups and handle holes', () => {
  assert.equal(panelHoles({ kind: 'shelf', w: 92, h: 50, t: 18, qty: 1 }).length, 4);
  const door = panelHoles({ kind: 'door', w: 50, h: 233, t: 18, qty: 1, doorIdx: 0 });
  assert.equal(door.filter((h) => h.tool === 2).length, 3);
  assert.equal(door.filter((h) => h.tool === 3).length, 2);
  assert.ok(door.every((h) => h.x >= 0 && h.x <= 500 && h.y >= 0 && h.y <= 2330));
  const right = panelHoles({ kind: 'door', w: 50, h: 233, t: 18, qty: 1, doorIdx: 1 });
  assert.ok(right.find((h) => h.tool === 2).x > 400, 'second leaf hinged on the right');
});

test('dense=false keeps only three pin rows', () => {
  const n = panelHoles({ kind: 'upright', w: 230, h: 60, t: 18, qty: 1 }, { dense: false }).filter((h) => h.tool === 1).length;
  assert.equal(n, 6);
});

test('cnc model explodes quantities and exports valid xml + points', () => {
  const m = cncModel(clone(defaultProject()), { dense: false });
  const total = m.pieces.length;
  assert.ok(total > 15, `pieces=${total}`);
  assert.equal(new Set(m.pieces.map((p) => p.id)).size, total);
  m.pieces.forEach((pc) => {
    assert.ok(pc.len > 0 && pc.wid > 0 && pc.t > 0);
    pc.holes.forEach((h) => {
      assert.ok(h.x >= 0 && h.y >= 0 && h.x <= pc.len + 0.5 && h.y <= pc.wid + 0.5, `hole ${pc.id} ${h.x},${h.y} in ${pc.len}x${pc.wid}`);
      assert.ok(m.tools.some((tl) => tl.num === h.tool));
    });
  });
  const xml = toXml(m);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<!-- .* -->\n<project unit="mm"/);
  assert.equal((xml.match(/<part /g) || []).length, total);
  assert.ok(!xml.includes('NaN'));
  const csv = toPointsCsv(m);
  assert.equal(csv.split('\r\n').length, 1 + m.pieces.reduce((s, p) => s + p.holes.length, 0));
});
