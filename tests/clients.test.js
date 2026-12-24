import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanClient, cleanClients, readClients, writeClients, upsertClient, clientStats, nextRef, isAutoRef, CLIENTS_KEY } from '../src/core/clients.js';

const store = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
};

test('the book keeps a client only if it has a name, and cleans what it keeps', () => {
  assert.equal(cleanClient({ name: '  ' }), null);
  assert.equal(cleanClient(null), null);
  const c = cleanClient({ name: ' سمير ', phone: '+212 6-12 34 56 78 (x)', city: 'الدار البيضاء', notes: 'x'.repeat(900) });
  assert.equal(c.name, 'سمير');
  assert.equal(c.phone, '+212 6-12 34 56 78');
  assert.equal(c.city, 'الدار البيضاء');
  assert.equal(c.notes.length, 400);
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(c.at));
});

test('a name is one line, but a shared landline stays two clients', () => {
  const list = cleanClients([
    { name: 'Karim', phone: '0600000000' },
    { name: 'Karim ', phone: '0611111111' },
    { name: 'Karim B.', phone: '0600000000' },
    { name: 'Samir' },
    { name: 'SAMIR' },
  ]);
  assert.deepEqual(list.map((c) => c.name), ['Karim', 'Karim B.', 'Samir']);
  assert.equal(list[0].phone, '0600000000', 'the line already on file is the one kept');
  assert.equal(list[1].phone, '0600000000', 'a brother with the same number is not merged away');
});

test('the book survives a corrupted localStorage and round-trips through it', () => {
  const s = store();
  assert.deepEqual(readClients(s), []);
  const saved = writeClients([{ name: 'Adil', phone: '0611' }, { name: '' }], s);
  assert.equal(saved.length, 1);
  assert.deepEqual(readClients(s).map((c) => c.name), ['Adil']);
  s.setItem(CLIENTS_KEY, '{oops');
  assert.deepEqual(readClients(s), []);
});

test('saving a devis adds the client once and fills the blanks it did not type', () => {
  const first = upsertClient({ client: 'سمير', clientPhone: '0600', clientCity: 'Rabat', phone: '0522', city: 'Casa' }, []);
  assert.equal(first.added, true);
  assert.equal(first.client.city, 'Rabat');
  assert.equal(first.client.phone, '0600', 'the atelier phone on the devis must not become the client number');
  const again = upsertClient({ client: 'سمير', clientPhone: '0600', clientCity: '' }, first.list);
  assert.equal(again.added, false);
  assert.equal(again.list.length, 1);
  assert.equal(again.client.city, 'Rabat', 'an empty field must not erase the known city');
  const blank = upsertClient({ client: '   ' }, first.list);
  assert.equal(blank.client, null);
  assert.equal(blank.list, first.list);
});

test('a second name on a number already filed stays a separate client, with a warning', () => {
  const one = upsertClient({ client: 'سمير', clientPhone: '0600', clientCity: 'Rabat' }, []);
  const twin = upsertClient({ client: 'كريم', clientPhone: '0600', clientCity: '' }, one.list);
  assert.equal(twin.added, true, 'the book must not rename سمير into كريم');
  assert.equal(twin.samePhone, 'سمير');
  assert.equal(twin.list.length, 2);
  assert.ok(twin.list.some((c) => c.name === 'كريم') && twin.list.some((c) => c.name === 'سمير'));
  assert.equal(twin.list.find((c) => c.name === 'سمير').city, 'Rabat');
  assert.equal(upsertClient({ client: 'سمير', clientPhone: '0600' }, one.list).samePhone, null);
});

test('the book counts the jobs without repricing them', () => {
  const projects = [
    { at: '2026-01-05T10:00:00.000Z', data: { meta: { client: 'Karim', ref: 'DEV-2026-001' } } },
    { at: '2026-03-11T10:00:00.000Z', data: { meta: { client: 'karim', ref: 'DEV-2026-004' } } },
    { at: '2026-02-01T10:00:00.000Z', data: { meta: { client: 'Samir', ref: 'BRIC-7' } } },
    { at: '2026-02-01T10:00:00.000Z', data: { meta: {} } },
  ];
  const list = [{ name: 'Karim' }, { name: 'Samir' }, { name: 'Nadia' }];
  clientStats(list, projects);
  assert.equal(list[0].jobs, 2);
  assert.equal(list[0].lastRef, 'DEV-2026-004');
  assert.equal(list[1].jobs, 1);
  assert.equal(list[2].jobs, 0);
});

test('DEV-YYYY-NNN follows the highest number of the same year', () => {
  const projects = [
    { data: { meta: { ref: 'DEV-2026-007' } } },
    { data: { meta: { ref: 'DEV-2026-12' } } },
    { data: { meta: { ref: 'DEV-2025-099' } } },
    { data: { meta: { ref: 'BRICOLAGE-3' } } },
    { data: { meta: {} } },
  ];
  assert.equal(nextRef(projects, 2026), 'DEV-2026-013');
  assert.equal(nextRef(projects, 2025), 'DEV-2025-100');
  assert.equal(nextRef([], 2026), 'DEV-2026-001');
  assert.equal(nextRef(null), `DEV-${new Date().getFullYear()}-001`);
  assert.equal(isAutoRef('DEV-2026-003'), true);
  assert.equal(isAutoRef('dev-2026-003'), true);
  assert.equal(isAutoRef('BRIC-3'), false);
});
