/* Reading an atelier sticker back, and keeping the score of who read what.
 *
 * `labels.js` writes `DLW1|…` so that a piece can be identified without anyone typing; this file turns the
 * string back into a row of the cut plan and remembers that it happened. The two halves stay in step because
 * the payload grammar lives here and nowhere else: `parseLabel` accepts exactly what `labelPayload` emits,
 * refuses anything else, and a code from another app is reported as «ما كانش من هاد التدفّق» rather than
 * silently matched to a piece that it resembles.
 *
 * Nothing here touches the DOM. Camera, canvas and `BarcodeDetector` belong to `main.js`; this is the part
 * that can be tested with a string and a plan, which is the part where a wrong answer costs a door.
 *
 * The ledger is a map of payload → {at, by} stored on the project's meta, so it survives with the draft
 * itself (same storage, same export, same backup) and a reprint of the sheet does not restart the count.
 */
import { labelPayload } from './labels.js';

export const SCAN_SCHEMA = 'DLW1';
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/* DLW1 | DEV-2026-001 | door | 240x60x18 | MEL-18-BLC | 3/10 | S2
 * The size is written longest-edge-first by labels.js, so `w` ≥ `h` here means the same thing it means on
 * the sheet. `SX` (overflow piece, cut outside the plan) and `S0` both arrive as sheet = 0. */
export function parseLabel(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, reason: 'empty' };
  const parts = raw.split('|');
  if (parts[0] !== SCAN_SCHEMA) return { ok: false, reason: 'foreign', raw };
  if (parts.length < 7) return { ok: false, reason: 'short', raw };
  const ref = parts[1].replace(/_/g, ' ');
  const kind = parts[2];
  const size = parts[3].split(/x/i);
  const w = num(size[0]);
  const h = num(size[1]);
  const t = num(size[2]);
  if (!kind || !w || !h || !t) return { ok: false, reason: 'size', raw };
  const code = parts[4];
  const seq = parts[5].split('/');
  const n = num(seq[0]);
  const of = num(seq[1]);
  /* `SX` is labels.js for «cut outside the plan» — glued up, or bought sized — so it is a sheet number of 0
   * here rather than a broken sticker. */
  let sheet = null;
  if (parts[6] === 'SX') sheet = 0;
  else {
    const sh = /^S(\d+)$/.exec(parts[6]);
    if (sh) sheet = Number(sh[1]);
  }
  if (sheet === null) return { ok: false, reason: 'sheet', raw };
  if (!n || !of || n > of) return { ok: false, reason: 'seq', raw };
  return {
    ok: true, raw, ref, kind, w, h, t, code: code.replace(/_/g, ' '), n, of, sheet,
    size: `${w}x${h}x${t}`,
    // identity of the piece, not of the sticker: two prints of the same sheet must agree
    key: [SCAN_SCHEMA, ref, kind, w, h, t, code, n, of, sheet].join('|'),
  };
}

/* A scan is worth something only if it lands on a piece of the job on the bench. Matching is on the
 * position within the size group (n/of) plus the board, which is what a sticker actually distinguishes. */
export function findRow(rows, parsed) {
  if (!parsed || !parsed.ok) return null;
  const list = Array.isArray(rows) ? rows : [];
  return list.find((r) => r && r.payload === parsed.raw)
    || list.find((r) => r && labelPayload(r) === parsed.raw)
    || list.find((r) => r && r.ref === parsed.ref && r.kind === parsed.kind && r.n === parsed.n && r.of === parsed.of)
    || list.find((r) => r && r.ref === parsed.ref && r.kind === parsed.kind && Math.round(r.w) === parsed.w
      && Math.round(r.h) === parsed.h && Number(r.t) === parsed.t)
    || null;
}

export function ledger(meta) {
  if (!meta || typeof meta !== 'object') return {};
  if (!meta.scans || typeof meta.scans !== 'object') return {};
  return meta.scans;
}

/* One scan, one entry. Returns what changed so the caller can say «أول مرة» or «تكرار» without keeping its
 * own copy of the truth. `by` is 'qr' from the camera, 'clavier' from a wedge/scan-gun, 'manuel' from a tap. */
export function recordScan(meta, text, opts = {}) {
  const parsed = parseLabel(text);
  if (!parsed.ok) return { ok: false, reason: parsed.reason, raw: parsed.raw || String(text || '') };
  if (!meta.scans || typeof meta.scans !== 'object') meta.scans = {};
  const prev = meta.scans[parsed.key];
  const at = opts.at || new Date().toISOString();
  meta.scans[parsed.key] = {
    at,
    by: opts.by || 'qr',
    // the sticker as printed, so the ledger can be listed, un-scanned and exported without the plan
    raw: parsed.raw,
    n: (prev && prev.n ? prev.n : 0) + 1,
    first: (prev && prev.first) || at,
  };
  return { ok: true, parsed, first: !prev, count: meta.scans[parsed.key].n };
}

/* Accepts either the printed payload or the ledger key, because the UI has both at hand. */
export function forgetScan(meta, text) {
  if (!meta || !meta.scans) return false;
  const raw = String(text ?? '').trim();
  if (meta.scans[raw]) {
    delete meta.scans[raw];
    return true;
  }
  const parsed = parseLabel(raw);
  if (!parsed.ok || !meta.scans[parsed.key]) return false;
  delete meta.scans[parsed.key];
  return true;
}

/* Where the workshop is: scanned / total, plus the rows still missing. A row that another row was scanned
 * against counts once — the plan is the denominator, the ledger is the numerator. */
export function scanProgress(meta, rows) {
  const list = Array.isArray(rows) ? rows : [];
  const seen = ledger(meta);
  const done = [];
  const missing = [];
  const foreign = [];
  list.forEach((r) => {
    const p = parseLabel(r.payload);
    if (!p.ok) {
      foreign.push(r);
      return;
    }
    if (seen[p.key]) done.push(r);
    else missing.push(r);
  });
  const extra = Object.keys(seen).filter((k) => !list.some((r) => {
    const p = parseLabel(r.payload);
    return p.ok && p.key === k;
  })).length;
  const total = list.length;
  return {
    done: done.length, total, missing, foreign, extra,
    pct: total ? Math.round((done.length / total) * 100) : 0,
    complete: total > 0 && done.length === total,
  };
}

/* The next piece nobody has confirmed yet — the question a mounter asks the phone. */
export function nextUnscanned(meta, rows) {
  const p = scanProgress(meta, rows);
  return p.missing[0] || null;
}

/* One line per row of the plan, so a scan session can be handed over or archived with the devis. */
export function scanCsv(meta, rows) {
  const out = [['N°', 'Total', 'Devis', 'Piece', 'Cotes', 'Panneau', 'Feuille', 'Code QR', 'Scanne', 'Par', 'Heure', 'Etat']];
  const seen = ledger(meta);
  (Array.isArray(rows) ? rows : []).forEach((r) => {
    const p = parseLabel(r.payload);
    const e = p.ok ? seen[p.key] : null;
    out.push([
      r.n, r.of, r.ref, r.fr, `${Math.round(r.w)}x${Math.round(r.h)}x${r.t}`, r.code, r.sheet || '-', r.payload,
      e ? String(e.n || 1) : '0', e ? (e.by || 'qr') : '', e ? e.at : '',
      e ? 'OK' : (p.ok ? 'MANQUE' : 'CODE ETRANGER'),
    ]);
  });
  return out;
}

/* What a camera (or a paste) hands back, judged against the job on the bench. Four answers, because the
 * workshop needs to know which of them is a problem: the sticker is not from this job, the sticker is from a
 * job but not from this plan, the code is not ours at all, or it is confirmed. */
export function resolveScan(meta, rows, text, opts = {}) {
  const parsed = parseLabel(text);
  if (!parsed.ok) {
    return parsed.reason === 'foreign'
      ? { status: 'foreign', raw: parsed.raw, message: 'foreign' }
      : { status: 'invalid', raw: parsed.raw || String(text || ''), reason: parsed.reason };
  }
  const row = findRow(rows, parsed);
  if (!row) {
    const otherJob = String(parsed.ref).trim() !== String((rows && rows[0] && rows[0].ref) || '').trim();
    return { status: otherJob ? 'other-job' : 'unknown', parsed, message: otherJob ? parsed.ref : 'unknown' };
  }
  if (opts.record !== false) {
    const res = recordScan(meta, parsed.raw, opts);
    return { status: res.first ? 'ok' : 'again', parsed, row, count: res.count };
  }
  return { status: 'seen', parsed, row };
}
