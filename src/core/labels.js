/* A QR on every piece, so the edge bander and the mounter know what they are holding.
 *
 * Walks the nesting plan rather than the cut list: a label is worth something only if it matches
 * the board the piece came off, so each row carries its sheet number and the order the saw will
 * meet it in. Two identical doors still get two labels (3/10 and 4/10) — a wardrobe cannot tell a
 * left side from a right side once the chant is on.
 *
 * The payload is ASCII and short on purpose. Arabic piece names would encode (QR byte mode handles
 * UTF-8) but they triple the size and push the symbol from version 4 to version 10, which stops
 * scanning off a 20 mm label on a laser printer. The human-readable line under the QR is bilingual;
 * the machine reads the code.
 */
import { qrMatrix, qrSvg } from './qr.js';

const num = (v) => String(Math.round(Number(v) || 0));
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// DLW1|DEV-2026-001|door|240x60x18|MEL-18-BLC|3/10|S2
export function labelPayload(row) {
  return ['DLW1', row.ref || 'DEV', row.kind, `${num(row.w)}x${num(row.h)}x${num(row.t)}`,
    row.code, `${row.n}/${row.of}`, row.sheet ? `S${row.sheet}` : 'SX']
    .join('|').replace(/\s+/g, '_').slice(0, 90);
}

const cellPieces = (m) => [...m.sheets, ...m.rems];

/* One row per physical piece, in board order. `plan` is a nestFor() result (material-keyed). */
export function labelRows(meta, plan, opts = {}) {
  const ref = String((meta && (meta.ref || meta.name)) || '').trim() || 'DEV';
  const mats = Object.values(plan || {}).sort((a, b) => String(a.code).localeCompare(String(b.code)));
  const rows = [];
  mats.forEach((m) => {
    const cells = cellPieces(m);
    cells.forEach((s, si) => {
      s.pieces.forEach((pc) => {
        rows.push({
          mat: m.mat, code: m.code, t: m.t,
          kind: pc.ref || 'piece', ar: pc.ar || pc.ref, fr: pc.fr || pc.ref,
          w: pc.w, h: pc.h, x: pc.x, y: pc.y, rot: !!pc.rot, broke: !!pc.broke,
          sheet: si + 1, sheetOf: cells.length, fromRem: !!s.rem, grain: m.grainAxis || null,
        });
      });
    });
  });
  // Overflow pieces are cut outside the plan (glued, or bought sized) — labelled SX so nobody looks
  // for them on a board that does not exist.
  mats.forEach((m) => {
    (m.overflow || []).forEach((pc) => {
      rows.push({
        mat: m.mat, code: m.code, t: m.t, kind: pc.ref || 'piece', ar: pc.ar || pc.ref, fr: pc.fr || pc.ref,
        w: pc.w, h: pc.h, x: null, y: null, rot: false, broke: false, sheet: 0, sheetOf: 0, fromRem: false,
        grain: m.grainAxis || null,
      });
    });
  });
  // Numbering runs per identical size, so "3/10" means the third of ten matching pieces.
  const sizeKey = (r) => `${r.kind}|${r.w}|${r.h}`;
  const totals = {};
  rows.forEach((r) => { totals[sizeKey(r)] = (totals[sizeKey(r)] || 0) + 1; });
  const seen = {};
  rows.forEach((r, i) => {
    const k = sizeKey(r);
    seen[k] = (seen[k] || 0) + 1;
    r.n = seen[k];
    r.of = totals[k];
    r.id = i + 1;
    r.ref = ref;
    r.text = `${ref} · ${opts.lang === 'fr' ? r.fr : r.ar} ${num(r.w)}×${num(r.h)}`;
    r.payload = labelPayload(r);
  });
  // Byte-mode capacity grows with the character count alone, so one probe on the longest payload
  // answers for the whole sheet — and it keeps a 60-piece job from spending 50 ms on every render.
  const worst = rows.reduce((a, r) => (!a || r.payload.length > a.payload.length ? r : a), null);
  const fits = worst ? qrMatrix(worst.payload) !== null : true;
  rows.forEach((r) => { r.qr = fits; });
  return rows;
}

// A4 at 10 mm margins holds a 3 × 5 grid of 62 × 40 mm labels.
export const LABELS_PER_PAGE = 15;
export function labelPages(count, perPage = LABELS_PER_PAGE) {
  return Math.max(1, Math.ceil((Number(count) || 0) / Math.max(1, perPage)));
}

export function labelsCsv(rows) {
  const out = [['N°', 'Total', 'Devis', 'Piece', 'Long cm', 'Larg cm', 'Epat mm', 'Code panneau', 'Feuille', 'X cm', 'Y cm', 'Tourne', 'Contre le fil', 'Texte QR']];
  rows.forEach((r) => out.push([
    r.n, r.of, r.ref, r.fr, num(r.w), num(r.h), r.t, r.code, r.sheet || '-', r.x ?? '', r.y ?? '',
    r.rot ? 'oui' : '', r.broke ? 'OUI' : '', r.payload,
  ]));
  return out;
}

/* The printable sheet: code plus the two lines a human needs, self-styled so the portable copy
 * prints identically without the app stylesheet. */
export function labelSheetHtml(rows, { lang = 'ar', perPage = LABELS_PER_PAGE } = {}) {
  const pages = [];
  for (let i = 0; i < rows.length; i += perPage) pages.push(rows.slice(i, i + perPage));
  return pages.map((pg, pi) => `<div class="labelpage${pi ? ' pagebreak' : ''}">${pg.map((r) => {
    const qr = r.qr ? qrSvg(r.payload, { px: 118, border: 2 }) : `<span class="mut">QR ${r.payload.length}</span>`;
    return `<div class="label">
      <div class="lq">${qr}</div>
      <div class="lt">
        <div class="lref">${esc(r.ref)} <span class="lnum">${r.n}/${r.of}</span></div>
        <div class="lname">${esc(lang === 'fr' ? r.fr : r.ar)}</div>
        <div class="ldim"><bdi>${num(r.w)} × ${num(r.h)} × ${num(r.t)} cm</bdi></div>
        <div class="lcode">${esc(r.code)}</div>
        <div class="lsheet">${lang === 'fr' ? 'Feuille' : 'لوح'} <bdi>${r.sheet || '—'}/${r.sheetOf || '—'}${r.rot ? ' · ↻' : ''}${r.broke ? ' · ⚠' : ''}</bdi></div>
      </div>
    </div>`;
  }).join('')}</div>`).join('');
}
