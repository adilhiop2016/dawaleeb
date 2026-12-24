// The atelier's client book: a devis is signed by a person who comes back, and the paper has to
// carry the same name, phone and city every time. Stored per device like the offcut pool, because
// it is the shop's data, not one wardrobe's.
export const CLIENTS_KEY = 'dawaleeb:clients';

const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
// Only the characters a phone number is ever written with; the atelier pastes '+212 (0)6 ...'.
const tel = (v) => str(v, 24).replace(/[^\d+./ -]/g, '').replace(/[ ./-]+$/, '').trim();

export function cleanClient(c) {
  if (!c || typeof c !== 'object') return null;
  const name = str(c.name, 60);
  if (!name) return null;
  return {
    id: str(c.id, 24) || null,
    name,
    phone: tel(c.phone),
    city: str(c.city, 40),
    address: str(c.address, 120),
    notes: str(c.notes, 400),
    at: str(c.at, 40) || new Date().toISOString(),
  };
}

const nkey = (s) => String(s || '').toLocaleLowerCase('fr').replace(/\s+/g, ' ').trim();

export function cleanClients(list) {
  const out = [];
  const seen = new Set();
  (Array.isArray(list) ? list : []).forEach((c) => {
    const v = cleanClient(c);
    if (!v) return;
    // One name is one line. A phone is NOT an identity here: a flatshare, a couple or a workshop
    // colleague all answer the same number, and merging on it would rename a real client.
    const k = `n:${nkey(v.name)}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(v);
  });
  return out.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
}

export function readClients(store = globalThis.localStorage) {
  try {
    const raw = store && store.getItem(CLIENTS_KEY);
    return raw ? cleanClients(JSON.parse(raw)) : [];
  } catch (e) {
    void e;
    return [];
  }
}

export function writeClients(list, store = globalThis.localStorage) {
  const clean = cleanClients(list);
  try {
    if (store) store.setItem(CLIENTS_KEY, JSON.stringify(clean));
  } catch (e) {
    void e;
  }
  return clean;
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Saving a devis adds the client or refreshes the line they already have; an empty name never
// creates a record, so a blank draft does not pollute the book. The devis header carries the
// ATELIER's phone and city, so the client contact rides on its own meta fields.
export function upsertClient(meta, list = readClients()) {
  const c = cleanClient({
    name: meta && meta.client,
    phone: meta && meta.clientPhone,
    city: meta && meta.clientCity,
    address: meta && meta.clientAddress,
    notes: meta && meta.clientNotes,
  });
  if (!c) return { list, client: null, added: false, samePhone: null };
  const i = list.findIndex((x) => nkey(x.name) === nkey(c.name));
  const next = list.slice();
  if (i >= 0) {
    // Typed fields win, blanks keep what the book already knows.
    const merged = { ...next[i] };
    ['phone', 'city', 'address', 'notes'].forEach((k) => { if (c[k]) merged[k] = c[k]; });
    merged.name = c.name;
    merged.at = c.at;
    next[i] = merged;
    return { list: cleanClients(next), client: merged, added: false, samePhone: null };
  }
  // A new name on a number already in the book is most often the family or the colleague answering
  // for the same client — worth a word at the counter, never worth a silent merge.
  const twin = c.phone ? list.find((x) => x.phone === c.phone) : null;
  const rec = { ...c, id: uid() };
  next.unshift(rec);
  return { list: cleanClients(next), client: rec, added: true, samePhone: twin ? twin.name : null };
}

// What the book says about a client, counted off the saved projects — no re-pricing, because the
// devis of a job saved last year must not change because today's panel prices moved.
export function clientStats(list, projects) {
  const out = {};
  (Array.isArray(projects) ? projects : []).forEach((p) => {
    const name = nkey(p && p.data && p.data.meta && p.data.meta.client);
    if (!name) return;
    const row = out[name] || (out[name] = { jobs: 0, last: '', lastRef: '' });
    row.jobs += 1;
    const at = String(p.at || '');
    if (at >= row.last) {
      row.last = at;
      row.lastRef = str(p.data.meta.ref, 24);
    }
  });
  (Array.isArray(list) ? list : []).forEach((c) => {
    const s = out[nkey(c.name)];
    if (s) { c.jobs = s.jobs; c.last = s.last.slice(0, 10); c.lastRef = s.lastRef; }
    else { c.jobs = 0; c.last = ''; c.lastRef = ''; }
  });
  return out;
}

const REF_RE = /^DEV-(\d{4})-(\d{1,4})$/i;

// DEV-2026-007: the year of the job, the next free number after everything already on file.
// Existing hand-written references are left alone — a paper trail already sent to a client
// cannot be renumbered by an app.
export function nextRef(projects, year = new Date().getFullYear()) {
  let max = 0;
  (Array.isArray(projects) ? projects : []).forEach((p) => {
    const ref = str(p && p.data && p.data.meta && p.data.meta.ref, 24).toUpperCase();
    const m = REF_RE.exec(ref);
    if (m && Number(m[1]) === Number(year)) max = Math.max(max, Number(m[2]));
  });
  return `DEV-${Number(year)}-${String(max + 1).padStart(3, '0')}`;
}

export function isAutoRef(ref) {
  return REF_RE.test(str(ref, 24));
}
