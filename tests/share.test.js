import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate } from '../src/core/model.js';
import { packProject, unpackProject } from '../src/core/share.js';

const sample = () => {
  const p = clone(defaultProject());
  p.meta.name = 'دولاب الصالون';
  p.global.L = 300;
  p.global.doorType = 'sliding';
  p.global.mat.door = 'sauge';
  p.modules[0].rows[1].type = 'hanging';
  p.view.quality = 'real';
  p.room = { on: true, L: 415, D: 285, H: 244, off: 63, wall: 8 };
  return p;
};

test('a project survives the share round trip', async () => {
  const token = await packProject(sample());
  assert.match(token, /^[zr][A-Za-z0-9_-]+$/, 'the token is URL-safe');
  const back = await unpackProject(token);
  assert.deepEqual(hydrate(back), hydrate(sample()));
});

test('the token is compact and the plain fallback still reads', async () => {
  const token = await packProject(sample());
  const json = JSON.stringify(sample());
  assert.ok(token.startsWith('z'), 'compression is used when the browser offers it');
  assert.ok(token.length < json.length, `token ${token.length} vs json ${json.length}`);
  const plain = 'r' + Buffer.from(json).toString('base64url');
  assert.deepEqual(hydrate(await unpackProject(plain)), hydrate(sample()));
});

test('a broken or foreign token is refused instead of loading a blank wardrobe', async () => {
  for (const bad of ['', 'x123', 'z', 'zAAAA', 'z!!!', 'r' + Buffer.from('{"modules":[]}').toString('base64url'), 'r' + Buffer.from('not json').toString('base64url'), 'z' + Buffer.from('not gzip').toString('base64url')]) {
    assert.equal(await unpackProject(bad), null, JSON.stringify(bad));
  }
});
