import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate } from '../src/core/model.js';
import { createAutosave, designSig, KEEP_CP } from '../src/core/autosave.js';

/* Node has no IndexedDB, so the vault is driven through the same request shape the browser hands back:
 * `open()` resolves asynchronously, every request carries `onsuccess`/`onerror`, and `put`/`delete` resolve
 * with no result. A fake that gets this wrong would not test the module — it would test the fake, which is
 * why the failure cases (a refused open, a throwing transaction) are exercised here too. */
function fakeLs() {
  const map = new Map();
  return {
    _map: map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function req(work) {
  const r = {};
  queueMicrotask(() => {
    try {
      r.result = work();
      r.onsuccess && r.onsuccess();
    } catch {
      r.onerror && r.onerror();
    }
  });
  return r;
}

function fakeIdb(opts = {}) {
  const data = new Map();
  return {
    _data: data,
    open() {
      if (opts.refuse) {
        const r = {};
        queueMicrotask(() => r.onerror && r.onerror());
        return r;
      }
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => ({}),
        transaction: () => ({
          objectStore: () => ({
            getAll: () => req(() => (opts.throwing ? (() => { throw new Error('boom'); })() : [...data.values()])),
            get: (key) => req(() => (opts.throwing ? (() => { throw new Error('boom'); })() : data.get(key))),
            put: (rec) => req(() => {
              if (opts.throwing) throw new Error('boom');
              data.set(rec.key, rec);
            }),
            delete: (key) => req(() => {
              if (opts.throwing) throw new Error('boom');
              data.delete(key);
            }),
          }),
        }),
      };
      const r = { result: db };
      queueMicrotask(() => {
        r.onupgradeneeded && r.onupgradeneeded();
        r.onsuccess && r.onsuccess();
      });
      return r;
    },
  };
}

// One clock for the whole vault, so the spacing rules can be walked without sleeping.
function clock(t0 = 1_760_000_000_000) {
  const c = { t: t0, now: () => c.t, step: (ms) => { c.t += ms; } };
  return c;
}

const vault = (opts = {}) => {
  const c = opts.clock || clock();
  const ls = opts.ls || fakeLs();
  const idb = 'idb' in opts ? opts.idb : fakeIdb();
  return { v: createAutosave({ idb, ls, now: c.now, ...opts.opts }), ls, c };
};

test('the live design comes back byte for byte', async () => {
  const { v } = vault();
  const p = defaultProject();
  p.meta.ref = 'DEV-2026-014';
  await v.flush(p);
  const rec = await v.live();
  assert.equal(rec.ref, 'DEV-2026-014');
  assert.equal(rec.dims, '240×240×60');
  assert.equal(rec.modules, 2);
  assert.ok(rec.bytes > 500, 'a record that fits in a hundred bytes is not a project');
  assert.deepEqual(v.read(rec), p);
});

test('the ladder gets a rung only when the design actually moved', async () => {
  const { v, c } = vault({ opts: { cpMs: 0, liveMs: 0 } });
  const p = defaultProject();
  await v.flush(p, { checkpoint: true });
  c.step(1000);
  await v.flush(clone(p), { checkpoint: true });
  assert.equal((await v.checkpoints()).length, 1, 'the same wardrobe copied twice is noise');
  c.step(1000);
  const q = clone(p);
  q.global.L = 260;
  await v.flush(q, { checkpoint: true });
  const rows = await v.checkpoints();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].dims, '260×240×60', 'newest first, or the shop restores the wrong morning');
});

test('the ladder is capped and drops its oldest rung', async () => {
  const { v, c } = vault({ opts: { cpMs: 0, liveMs: 0, keepCp: 3 } });
  for (let i = 0; i < 6; i++) {
    const p = defaultProject();
    p.global.L = 200 + i;
    await v.flush(p, { checkpoint: true });
    c.step(10);
  }
  const rows = await v.checkpoints();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.dims), ['205×240×60', '204×240×60', '203×240×60']);
  assert.equal(KEEP_CP, 8, 'the default is the number the card documents');
});

test('a rung older than the window is no longer offered', async () => {
  const { v, c } = vault({ opts: { cpMs: 0, liveMs: 0, ageDays: 1 } });
  const p = defaultProject();
  await v.flush(p, { checkpoint: true });
  c.step(2 * 86_400_000);
  const q = clone(p);
  q.global.L = 300;
  await v.flush(q, { checkpoint: true });
  const rows = await v.checkpoints();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].dims, '300×240×60');
});

test('the spacing keeps a dragged cote from writing forty copies a second', async () => {
  const { v, c } = vault({ opts: { cpMs: 60_000, liveMs: 0 } });
  await v.flush(defaultProject(), { checkpoint: true });
  c.step(1000);
  const p = defaultProject();
  p.global.L = 250;
  const r = await v.flush(p);
  assert.equal(r.checkpoint, false, 'a plain autosave inside the window must not add a rung');
  assert.ok(await v.live(), 'the live copy still moved');
  assert.equal((await v.checkpoints()).length, 1);
});

test('tick() stamps the slot and queues the vault write', async () => {
  const { v, ls } = vault({ opts: { liveMs: 0, cpMs: 0 } });
  v.tick(defaultProject());
  assert.ok(ls.getItem('dawaleeb:vat'), 'the slot timestamp is what recovery is weighed against');
  await new Promise((r) => setTimeout(r, 5));
  const rec = await v.live();
  assert.ok(rec && rec.json, 'the queued write landed');
});

test('with no IndexedDB the ladder still works out of localStorage', async () => {
  const { v, ls, c } = vault({ idb: null, opts: { cpMs: 0, liveMs: 0 } });
  for (const L of [220, 240, 260]) {
    const p = defaultProject();
    p.global.L = L;
    await v.flush(p, { checkpoint: true });
    c.step(10);
  }
  assert.ok(ls.getItem('dawaleeb:cp'), 'the fallback store was written');
  const rows = await v.checkpoints();
  assert.deepEqual(rows.map((r) => r.dims), ['260×240×60', '240×240×60', '220×240×60']);
  assert.equal((await v.live()).dims, '260×240×60');
  const st = await v.storage();
  assert.equal(st.mode, 'local', 'the card has to say which store is holding the work');
});

test('a refused database is remembered instead of retried on every save', async () => {
  const { v } = vault({ idb: fakeIdb({ refuse: true }) });
  await v.flush(defaultProject());
  const st = await v.storage();
  assert.equal(st.mode, 'local');
  const st2 = await v.storage();
  assert.equal(st2.mode, 'local');
});

test('a transaction that throws degrades to the slot instead of losing the design', async () => {
  const { v, ls } = vault({ idb: fakeIdb({ throwing: true }) });
  const p = defaultProject();
  p.meta.ref = 'DEV-2026-020';
  await v.flush(p);
  assert.ok(ls.getItem('dawaleeb:live'), 'the project is on disk somewhere');
  assert.equal((await v.live()).ref, 'DEV-2026-020');
});

test('recovery: an evicted slot takes the vault copy whole', async () => {
  const { v } = vault();
  const p = defaultProject();
  p.global.L = 285;
  await v.flush(p);
  const res = await v.recover(null, '');
  assert.equal(res.take, true);
  assert.equal(res.offer, false);
  assert.equal(v.read(res.rec).global.L, 285);
});

test('recovery: a slot written after the vault is kept, not overwritten', async () => {
  const { v, c } = vault();
  await v.flush(defaultProject());
  c.step(5000);
  const res = await v.recover('{"modules":[]}', new Date(c.now()).toISOString());
  assert.equal(res.take, false);
  assert.equal(res.offer, false, 'a newer slot means nothing to offer');
});

test('recovery: a vault written after the slot is offered, never silently swapped in', async () => {
  const { v, c } = vault();
  const slotStamp = new Date(c.now()).toISOString();
  c.step(5000);
  await v.flush(defaultProject());
  const res = await v.recover('{"modules":[]}', slotStamp);
  assert.equal(res.take, false);
  assert.equal(res.offer, true, 'the shop may be holding the version they want');
});

test('recovery: a vault that was never written asks nothing', async () => {
  const { v } = vault();
  const res = await v.recover(null, '');
  assert.deepEqual(res, { found: false, take: false, offer: false });
});

test('a rung that will not parse reads as no project', async () => {
  const { v } = vault();
  assert.equal(v.read({ json: '{oops' }), null);
  assert.equal(v.read(null), null);
});

test('clearAll empties both stores', async () => {
  const { v, c } = vault({ opts: { cpMs: 0, liveMs: 0 } });
  for (const L of [220, 240]) {
    const p = defaultProject();
    p.global.L = L;
    await v.flush(p, { checkpoint: true });
    c.step(10);
  }
  const n = await v.clearAll();
  assert.ok(n >= 3, `live + rungs, got ${n}`);
  assert.equal(await v.live(), null);
  assert.deepEqual(await v.checkpoints(), []);
});

test('the signature follows the design and ignores the drawing', () => {
  const a = defaultProject();
  const b = hydrate(clone(a));
  b.view.quality = 'line';
  b.view.doors = true;
  assert.equal(designSig(a), designSig(b), 'a shade switch is not a new wardrobe');
  const c = hydrate(clone(a));
  c.global.L = 250;
  assert.notEqual(designSig(a), designSig(c));
  const d = hydrate(clone(a));
  d.global.mat.body = 'agglo18';
  assert.notEqual(designSig(a), designSig(d), 'the panel the shop buys is part of the design');
  const e = hydrate(clone(a));
  e.modules[0].rows[0].h = 60;
  assert.notEqual(designSig(a), designSig(e));
});
