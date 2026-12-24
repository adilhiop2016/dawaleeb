import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectBackup, readBackup, applyBackup, backupName, BACKUP_KEYS } from '../src/core/backup.js';
import { zipStore, unzipStore } from '../src/core/zip.js';
import { defaultProject, hydrate } from '../src/core/model.js';

const store = (init = {}) => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    keys: () => [...m.keys()],
    dump: () => Object.fromEntries(m),
  };
};

const SHOP = {
  'dawaleeb:v1': JSON.stringify({ ...defaultProject(), meta: { ...defaultProject().meta, client: 'سمير', ref: 'DEV-2026-003' } }),
  'dawaleeb:index': JSON.stringify([
    { id: 'a', name: 'دولاب', at: '2026-12-01T10:00:00.000Z', data: defaultProject() },
    { id: 'b', name: 'Cuisine', at: '2026-12-20T10:00:00.000Z', data: defaultProject() },
  ]),
  'dawaleeb:pool': JSON.stringify([{ mat: 'blanc18', w: 60, h: 40, qty: 3 }]),
  'dawaleeb:kit': JSON.stringify({ hinge: 12, 'slide:50': 2 }),
  'dawaleeb:clients': JSON.stringify([{ id: 'c1', name: 'سمير', phone: '0600', city: 'Rabat' }]),
  'dawaleeb:settings': JSON.stringify({ lang: 'ar', margin: 25 }),
  'unrelated:thing': '"leave this alone"',
};

test('the backup carries the shop, not the stranger keys', () => {
  const { bytes, manifest } = collectBackup(BACKUP_KEYS, store(SHOP));
  assert.equal(manifest.app, 'dawaleeb');
  assert.equal(manifest.counts.projects, 2);
  assert.equal(manifest.counts.clients, 1);
  assert.equal(manifest.counts.offcuts, 1);
  assert.deepEqual(manifest.keys.sort(), BACKUP_KEYS.slice().sort());
  const names = unzipStore(bytes).map((e) => e.name);
  assert.ok(names.includes('manifest.json') && names.includes('README.txt'));
  assert.ok(names.includes('data/dawaleeb:index.json'));
  assert.ok(!names.some((n) => /unrelated/.test(n)));
});

test('a backup written on one machine restores the other one byte for byte', () => {
  const from = store(SHOP);
  const { bytes } = collectBackup(BACKUP_KEYS, from);
  const to = store();
  const res = applyBackup(readBackup(bytes), to, BACKUP_KEYS);
  assert.equal(res.written.length, BACKUP_KEYS.length);
  BACKUP_KEYS.forEach((k) => assert.deepEqual(JSON.parse(to.getItem(k)), JSON.parse(SHOP[k]), k));
  assert.equal(to.getItem('unrelated:thing'), null, 'restore must not invent keys it was not given');
});

test('an empty browser still produces a readable file — and restoring it is refused', () => {
  const { bytes, manifest } = collectBackup(BACKUP_KEYS, store());
  assert.deepEqual(manifest.keys, []);
  const names = unzipStore(bytes).map((e) => e.name);
  assert.deepEqual(names, ['manifest.json', 'README.txt']);
  // Wiping a populated shop with a backup taken before anything was saved is not a restore.
  assert.throws(() => readBackup(bytes), /sauvegarde est vide/);
});

test('a random zip is refused before anything is written', () => {
  const foreign = zipStore([{ name: 'notes.txt', data: 'c’est pas une sauvegarde' }]);
  assert.throws(() => readBackup(foreign), /manifest\.json manquant/);
  const wrong = zipStore([{ name: 'manifest.json', data: JSON.stringify({ app: 'autre' }) }]);
  const s = store({ 'dawaleeb:kit': '{"hinge":1}' });
  assert.throws(() => applyBackup(readBackup(wrong), s), /pas une sauvegarde/);
  assert.equal(s.getItem('dawaleeb:kit'), '{"hinge":1}', 'a rejected archive must not touch the shop');
});

test('the file name is dated so the atelier keeps a shelf of them', () => {
  assert.match(backupName({ at: '2026-12-24T11:00:00.000Z' }), /^dawaleeb-sauvegarde-2026-12-24\.zip$/);
  assert.match(backupName(null), /^dawaleeb-sauvegarde-\d{4}-\d{2}-\d{2}\.zip$/);
});

test('a restored project still draws: the state goes back through hydrate', () => {
  const p = JSON.parse(SHOP['dawaleeb:v1']);
  const h = hydrate(p);
  assert.equal(h.meta.client, 'سمير');
  assert.equal(h.meta.ref, 'DEV-2026-003');
  assert.equal(h.modules.length, 2);
  assert.equal(h.global.grain, true);
});
