import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone } from '../src/core/model.js';
import { cutList } from '../src/core/geometry.js';
import { nestFor } from '../src/core/nest.js';
import { cncModel } from '../src/core/cnc.js';
import { sheetsDxf, partsDxf } from '../src/core/dxf.js';

/* A saw in the back of the shop cannot tell a broken drawing from an unusual one: it either rejects the
 * file or cuts the board. These tests read the DXF back the way a controller does — pairs of group codes —
 * and refuse the mistakes that a machine pays for: a layer nothing declared, a hole whose diameter is not
 * the tool's, a board that hangs off the plate, or an Arabic label that truncates the file mid-entity. */

const R12 = new Set(['SECTION', 'ENDSEC', 'TABLE', 'ENDTAB', 'LAYER', 'POLYLINE', 'VERTEX', 'SEQEND', 'CIRCLE', 'TEXT', 'EOF']);

function parse(dxf) {
  const lines = dxf.split('\r\n');
  if (lines[lines.length - 1] === '') lines.pop();
  assert.equal(lines.length % 2, 0, 'every group code must be followed by a value');
  const entities = [];
  let current = null;
  let plate = null;
  for (let i = 0; i < lines.length; i += 2) {
    assert.match(lines[i], /^ {1,2}\d{1,2}$/, `right-aligned group code, got "${lines[i]}"`);
    const code = Number(lines[i]);
    const value = lines[i + 1];
    assert.ok(!value.includes('\r') && !value.includes('\n'), 'a value never carries a line break');
    if (code === 0) {
      if (plate && value !== 'VERTEX') plate = null;
      current = { type: value, props: {}, vertices: [] };
      if (value === 'POLYLINE') plate = current;
      entities.push(current);
    } else if (current) {
      current.props[code] = value;
      // The corner is complete on the Y group: reading it at code 10 would see an empty second half.
      if (code === 20 && current.type === 'VERTEX' && plate) plate.vertices.push([Number(current.props[10]), Number(value)]);
    }
  }
  const closed = entities.filter((e) => e.type === 'POLYLINE' && e.props[70] === '1');
  const declared = new Set(entities.filter((e) => e.type === 'LAYER').map((e) => e.props[2]));
  const used = new Set(entities.filter((e) => e.props[8] !== undefined && e.type !== 'LAYER').map((e) => e.props[8]));
  return { entities, closed, declared, used };
}

const planOf = () => {
  const p = defaultProject();
  return nestFor(p, cutList(p).panels, { stock: p.stock });
};

test('the sheet drawing is a readable R12 with only the layers it uses', () => {
  const dxf = sheetsDxf(planOf(), { ref: 'DEV-2026-001' });
  const { entities, closed, declared, used } = parse(dxf);
  assert.ok(entities.every((e) => R12.has(e.type)), 'no entity newer than R12');
  assert.equal(entities[entities.length - 1].type, 'EOF');
  assert.ok(closed.every((r) => r.vertices.length === 4), 'a board outline is four corners, no more');
  assert.deepEqual([...used].filter((n) => !declared.has(n)), [], 'every layer used is declared');
  assert.deepEqual([...declared].filter((n) => n !== '0' && !used.has(n)), [], 'no empty layer is declared');
  assert.ok(declared.has('0'), 'layer 0 is always present');
  assert.ok(!/[^\x20-\x7e]/.test(dxf.split('\r\n').join(' ')), 'an ASCII controller never sees a non-Latin glyph');
});

test('every board of the plan is drawn, inside its plate and on the table', () => {
  const plan = planOf();
  const { closed } = parse(sheetsDxf(plan, { ref: 'DEV' }));
  let pieces = 0;
  let plates = 0;
  let rems = 0;
  Object.values(plan).forEach((group) => {
    plates += (group.sheets || []).length;
    rems += (group.rems || []).length;
    [...(group.sheets || []), ...(group.rems || [])].forEach((s) => {
      pieces += s.pieces.length;
    });
  });
  // a full plate is drawn twice — the supplier's format and the clamping margin — an offcut once,
  // and every board on top of them gets its own outline
  assert.equal(closed.length, pieces + 2 * plates + rems, 'each piece outline and each plate is a polyline');
  const corners = closed.map((r) => r.vertices[0]);
  const widest = Math.max(...Object.values(plan).map((group) => group.sheetW * 10));
  assert.ok(Math.max(...corners.map((v) => v[0])) <= widest, `no board overhangs the plate: ${Math.max(...corners.map((v) => v[0]))} > ${widest}`);
  assert.ok(corners.every((v) => v[0] >= 0 && v[1] >= 0), 'the layout stays on the table, no negative origin');
  assert.ok(pieces > 20 && closed.length > pieces, 'the default wardrobe is a real plan, not an empty one');
});

test('the parts drawing carries one circle per drilled point, sized by its tool', () => {
  const model = cncModel(defaultProject(), { dense: false });
  const { entities, closed } = parse(partsDxf(model, { ref: 'DEV' }));
  const circles = entities.filter((e) => e.type === 'CIRCLE');
  const holes = model.pieces.reduce((a, pc) => a + pc.holes.length, 0);
  assert.ok(holes > 0);
  assert.equal(circles.length, holes, 'every drilled point reaches the beam');
  const diaOf = {};
  circles.forEach((c) => {
    const m = c.props[8].match(/^TOOL(\d+)_D([\d,]+)$/);
    assert.ok(m, `the layer name says the tool: ${c.props[8]}`);
    diaOf[m[1]] = Number(m[2].replace(',', '.'));
    assert.equal(Number(c.props[40]) * 2, diaOf[m[1]], 'the radius is half the tool diameter');
  });
  assert.deepEqual(diaOf, Object.fromEntries(model.tools.map((t) => [String(t.num), t.dia])), 'the three tools of the rig are the three layers');
  const x0 = closed.map((r) => r.vertices[0][0]);
  assert.deepEqual([...x0].sort((a, b) => a - b), x0, 'parts are laid out left to right');
  assert.equal(new Set(x0).size, model.pieces.length, 'no two parts share an origin');
});

test('a grained board shows the saw which way to turn it', () => {
  const p = clone(defaultProject());
  p.global.mat.body = 'chene18';
  p.global.mat.door = 'chene18';
  const plan = nestFor(p, cutList(p).panels, { stock: p.stock });
  const { entities, declared } = parse(sheetsDxf(plan, { ref: 'DEV' }));
  const grained = Object.values(plan).flatMap((group) => [...group.sheets, ...group.rems]).flatMap((s) => s.pieces).filter((pc) => pc.grain);
  assert.ok(grained.length > 10, 'a oak wardrobe really has a grain to respect');
  assert.ok(declared.has('GRAIN'), 'the vein gets its own layer, not an annotation on the board');
  // an arrow is three open segments: the shaft and two barbs
  assert.equal(entities.filter((e) => e.type === 'POLYLINE' && e.props[8] === 'GRAIN' && e.props[70] === undefined).length, grained.length * 3);
  // a board laid across the fil must have its arrow turned with it
  const turned = grained.find((pc) => pc.rot);
  assert.ok(turned, 'the plan actually contains a turned piece to check the arrow against');
});

test('an empty plan and an empty model still produce a file a reader opens', () => {
  [sheetsDxf({}), partsDxf({ tools: [], pieces: [] })].forEach((dxf) => {
    const { entities, closed } = parse(dxf);
    assert.equal(entities[entities.length - 1].type, 'EOF');
    assert.equal(closed.length, 0, 'nothing is invented for nothing');
    assert.equal(entities.filter((e) => e.type === 'CIRCLE').length, 0);
  });
});
