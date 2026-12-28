/* The design has to survive the browser being closed — and the browser deciding it needs the disk back.
 *
 * `dawaleeb:v1` in localStorage is the fast path: it is already there before the first paint, and it is
 * what a portable `file://` copy has. But it is a single slot, so an autosave of a ruined minute overwrites
 * the only good copy, and a phone under storage pressure deletes it first. IndexedDB is the vault: the live
 * design plus a short ladder of checkpoints, so a shop can come back a week later and take the morning
 * version instead of the last one.
 *
 * Nothing here may block the interface: every call is best-effort, `open` failures are remembered (private
 * mode, a locked-down `file://`), and a write that cannot be made is reported through `storage().mode`
 * instead of throwing at the person who is trying to quote a wardrobe. */

export const DB_NAME = 'dawaleeb';
export const DB_VERSION = 1;
export const STORE = 'autosave';
export const LIVE_KEY = 'live';
const LIVE_LS = 'dawaleeb:live';
const CP_LS = 'dawaleeb:cp';
const STAMP_LS = 'dawaleeb:vat';

export const CP_PREFIX = 'cp:';
export const KEEP_CP = 8;
export const CP_AGE_DAYS = 14;
const CP_SPACING_MS = 90_000;
const LIVE_SPACING_MS = 4_000;
const LS_JSON_MAX = 400_000;

/* Enough of a fingerprint to know the design moved: a ladder holding the same wardrobe twice is noise, and
 * cotes, panels, layout and reference are exactly what a shop wants back. */
export function designSig(p) {
  const g = p.global || {};
  const mods = (p.modules || [])
    .map((m) => `${m.w}/${m.doors}/${(m.rows || []).map((r) => `${r.type}${r.h}x${r.qty || 1}`).join(',')}`)
    .join(';');
  return [g.L, g.H, g.P, g.plinth, g.doorType, JSON.stringify(g.mat), mods, (p.meta || {}).ref, (p.meta || {}).name].join('#');
}

function openDb(idb) {
  return new Promise((resolve) => {
    let req;
    try {
      req = idb.open(DB_NAME, DB_VERSION);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result || null);
    // Private mode rejects the whole database. Remembering that beats retrying it on every save.
    req.onerror = () => resolve(null);
    if ('onblocked' in req) req.onblocked = () => resolve(null);
  });
}

// IndexedDB hands back a request, not a promise. A failed one resolves to `null`, never throws.
function ask(req) {
  return new Promise((resolve) => {
    if (!req) return resolve(null);
    req.onsuccess = () => resolve(req.result === undefined ? true : req.result);
    req.onerror = () => resolve(null);
  });
}

export function createAutosave(opts = {}) {
  const idb = 'idb' in opts ? opts.idb : globalThis.indexedDB;
  const ls = 'ls' in opts ? opts.ls : globalThis.localStorage;
  const now = opts.now || (() => Date.now());
  const keep = opts.keepCp || KEEP_CP;
  // Injectable spacing so a test can watch the debounce and the ladder without sleeping for seconds.
  const liveMs = opts.liveMs != null ? opts.liveMs : LIVE_SPACING_MS;
  const cpMs = opts.cpMs != null ? opts.cpMs : CP_SPACING_MS;
  const ageMs = (opts.ageDays != null ? opts.ageDays : CP_AGE_DAYS) * 86_400_000;
  let dbP = null;
  let dead = !idb;
  let lastLive = 0;
  let lastCp = 0;
  let liveTimer = 0;
  let pending = null;

  const lsGet = (k) => {
    try {
      return ls ? ls.getItem(k) : null;
    } catch {
      return null;
    }
  };
  const lsSet = (k, v) => {
    try {
      if (ls) ls.setItem(k, v);
      return true;
    } catch {
      return false;
    }
  };

  async function db() {
    if (dead) return null;
    if (!dbP) {
      dbP = openDb(idb).then((d) => {
        if (!d) dead = true;
        return d;
      });
    }
    return dbP;
  }

  /* One record shape for both stores, so `rows()` can merge them without asking where a row came from.
   * `bytes` is carried because the ladder shows it — a project with a photo is not the same weight. */
  function record(key, p, extra = {}) {
    const json = JSON.stringify(p);
    const g = p.global || {};
    const m = p.meta || {};
    return {
      key,
      at: new Date(now()).toISOString(),
      ref: m.ref || '',
      name: m.name || '',
      dims: `${g.L || 0}×${g.H || 0}×${g.P || 0}`,
      modules: (p.modules || []).length,
      schema: p.schema || 0,
      bytes: json.length,
      json,
      ...extra,
    };
  }

  // A localStorage row carries the whole project; three of them is already a lot of a 5 MB budget.
  const shrink = (rec) => ({ ...rec, json: rec.json.length > LS_JSON_MAX ? '' : rec.json });

  function readLocalCps() {
    try {
      const list = JSON.parse(lsGet(CP_LS) || '[]');
      return Array.isArray(list) ? list.filter((r) => r && r.key && r.json) : [];
    } catch {
      return [];
    }
  }

  async function put(rec) {
    const d = await db();
    if (d) {
      try {
        if (await ask(d.transaction(STORE, 'readwrite').objectStore(STORE).put(rec)) !== null) return true;
      } catch {
        dead = true;
      }
    }
    if (rec.key === LIVE_KEY) return lsSet(LIVE_LS, JSON.stringify(rec));
    const list = readLocalCps().filter((r) => r.key !== rec.key);
    list.unshift(shrink(rec));
    return lsSet(CP_LS, JSON.stringify(list.slice(0, 3)));
  }

  async function rows() {
    const d = await db();
    let list = [];
    if (d) {
      try {
        list = (await ask(d.transaction(STORE, 'readonly').objectStore(STORE).getAll())) || [];
      } catch {
        dead = true;
        list = [];
      }
    }
    const mirror = lsGet(LIVE_LS);
    let liveRow = null;
    try {
      liveRow = mirror ? JSON.parse(mirror) : null;
    } catch {
      liveRow = null;
    }
    const merged = new Map();
    [...readLocalCps(), ...(liveRow ? [liveRow] : []), ...(Array.isArray(list) ? list : [])].forEach((r) => {
      const prev = merged.get(r.key);
      // Both stores can hold the same key once IndexedDB is cleared while the app keeps running.
      if (!prev || String(prev.at) < String(r.at)) merged.set(r.key, r);
    });
    return [...merged.values()];
  }

  async function checkpoints() {
    const floor = new Date(now() - ageMs).toISOString();
    return (await rows())
      .filter((r) => r.key !== LIVE_KEY)
      .filter((r) => String(r.at) >= floor)
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  async function prune() {
    const stale = (await checkpoints()).slice(keep);
    for (const r of stale) await forget(r.key);
    return stale.length;
  }

  async function forget(key) {
    const d = await db();
    if (d) {
      try {
        await ask(d.transaction(STORE, 'readwrite').objectStore(STORE).delete(key));
      } catch {
        dead = true;
      }
    }
    if (key === LIVE_KEY) return lsSet(LIVE_LS, '');
    return lsSet(CP_LS, JSON.stringify(readLocalCps().filter((r) => r.key !== key)));
  }

  async function live() {
    const d = await db();
    if (d) {
      try {
        const r = await ask(d.transaction(STORE, 'readonly').objectStore(STORE).get(LIVE_KEY));
        if (r && r.json) return r;
      } catch {
        dead = true;
      }
    }
    try {
      const r = JSON.parse(lsGet(LIVE_LS) || 'null');
      return r && r.json ? r : null;
    } catch {
      return null;
    }
  }

  async function flush(p, { checkpoint = false } = {}) {
    clearTimeout(liveTimer);
    liveTimer = 0;
    pending = null;
    lastLive = now();
    const wroteLive = await put(record(LIVE_KEY, p));
    if (!checkpoint && now() - lastCp < CP_SPACING_MS) return { wroteLive, checkpoint: false };
    const sig = designSig(p);
    const top = (await checkpoints())[0];
    // Same design as the top of the ladder: the ladder does not need a second copy of it.
    if (top && top.sig === sig) return { wroteLive, checkpoint: false };
    lastCp = now();
    await put(record(CP_PREFIX + String(now()), p, { sig }));
    await prune();
    return { wroteLive, checkpoint: true };
  }

  const api = {
    LIVE_KEY,
    CP_PREFIX,
    KEEP_CP,
    CP_AGE_DAYS,

    /* Called from `persist()` — so from every render. It stamps the localStorage copy (that timestamp is
     * what `recover()` weighs the vault against) and queues the vault write behind a short timer: dragging a
     * cut line repaints fifty times a second and no single one of those frames deserves a disk write. */
    tick(p, { checkpoint = false } = {}) {
      lsSet(STAMP_LS, new Date(now()).toISOString());
      pending = { p, checkpoint };
      if (liveTimer) return;
      const wait = Math.max(0, LIVE_SPACING_MS - (now() - lastLive));
      liveTimer = setTimeout(() => {
        liveTimer = 0;
        const job = pending;
        pending = null;
        if (job) flush(job.p, { checkpoint: job.checkpoint });
      }, wait);
    },

    flush,
    live,
    checkpoints,
    forget,
    rows,

    /* The boot question the plan asks: the browser was closed, which copy is the design? An empty slot with
     * a full vault means localStorage was evicted — take the vault. A vault newer than the slot means the
     * slot could not be written — offer it, because the shop may have meant to keep what is on screen. */
    async recover(v1Raw, v1At) {
      const rec = await live();
      if (!rec || !rec.json) return { found: false, take: false, offer: false };
      if (!v1Raw) return { found: true, rec, take: true, offer: false };
      return { found: true, rec, take: false, offer: String(rec.at) > String(v1At || '') };
    },

    // The card only needs the project back; a row that will not parse is a broken row, not a crash.
    read(rec) {
      try {
        return rec && rec.json ? JSON.parse(rec.json) : null;
      } catch {
        return null;
      }
    },

    async clearAll() {
      const all = await rows();
      for (const r of all) await forget(r.key);
      lsSet(CP_LS, '');
      lsSet(LIVE_LS, '');
      return all.length;
    },

    /* A phone with a full disk throws away a site it has not seen in a week. `persist()` is the only lever a
     * page has against that, and it is granted silently once the app is installed. */
    async storage() {
      const st = globalThis.navigator && globalThis.navigator.storage;
      let used = null;
      let quota = null;
      let persisted = null;
      try {
        if (st && st.estimate) {
          const e = await st.estimate();
          used = e.usage || 0;
          quota = e.quota || 0;
        }
        if (st && st.persisted) persisted = await st.persisted();
      } catch {
        persisted = null;
      }
      return { mode: dead ? (ls ? 'local' : 'none') : 'idb', used, quota, persisted };
    },

    async askPersist() {
      const st = globalThis.navigator && globalThis.navigator.storage;
      try {
        if (st && st.persist) return await st.persist();
      } catch {
        return false;
      }
      return false;
    },

    stamp: () => lsGet(STAMP_LS) || '',
    cancel() {
      clearTimeout(liveTimer);
      liveTimer = 0;
      pending = null;
    },
  };
  return api;
}
