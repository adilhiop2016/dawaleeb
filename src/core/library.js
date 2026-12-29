/* The atelier's own boards · مكتبة المواد.
 *
 * The catalogue in `materials.js` is what the Moroccan market sells out of the box. A shop that buys a
 * door panel in a colour we have never seen still has to quote it, and the whole pipeline — `resolveMat`,
 * `board`, `sheetOf`, `boardSizes`, `isGrained`, the SVG `skin()`, the tracer's `materialOf` — already
 * reads one object. So the extension is not a second system that has to be threaded through every reader
 * (that is exactly the bug the glass row surfaced: three readers, one of them still asking the column):
 * an atelier material is **merged into `BOARDS`** at boot, and every reader sees it for free.
 *
 * What this file owns is the part a merged object cannot protect on its own: the entry is *typed by a
 * human and may come from a file*, so it is validated here, once, before anything reads it. Colours must
 * be hex because they are interpolated into `style="background:…"` and into SVG attributes; names and
 * codes must not carry `|` because the production sticker is a pipe-separated record, nor `<`/`>` because
 * they are painted into the interface.
 *
 * Storage is shop-wide, not per project — like the VAT stamp in `autosave.js` — so an old project opened
 * on a machine without the library still quotes: it falls back to the default board, and `missingMats()`
 * says so out loud instead of letting the invoice quietly change. */
import { BOARDS } from './materials.js';

export const LS_KEY = 'dawaleeb:mats:v1';
export const MAX_CUSTOM = 24;
export const KINDS = ['solid', 'wood', 'stone', 'mirror', 'glass'];

/* Keys the atelier added, so the interface can offer «remove» only where removal is honest. */
export const USER_KEYS = new Set();

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const HEX3 = /^#[0-9a-fA-F]{3}$/;
/* Control characters, the pipe (sticker field separator) and the angle brackets (markup) never survive. */
const clean = (v, max = 40) => String(v == null ? '' : v).replace(/[\u0000-\u001f|<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const clamp = (v, lo, hi, d) => Math.min(hi, Math.max(lo, num(v, d)));
const lum = (h) => (0.2126 * parseInt(h.slice(1, 3), 16) + 0.7152 * parseInt(h.slice(3, 5), 16) + 0.0722 * parseInt(h.slice(5, 7), 16)) / 255;

/** A colour the rest of the kernel can trust, or null. Three-digit shorthand is accepted and widened. */
export function hexColor(v) {
  const s = String(v == null ? '' : v).trim();
  if (HEX6.test(s)) return s.toLowerCase();
  if (HEX3.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  return null;
}

/** Multiply a colour toward black (f < 0) or white (f > 0), the way `dark`/`edge` relate to `base`. */
export function shade(hex, f) {
  const out = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16);
    const v = f < 0 ? c * (1 + f) : c + (255 - c) * f;
    return Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  });
  return `#${out.join('')}`;
}

/* The grain figure is what makes a `wood` read as wood in both the SVG filter and the tracer, and it is
 * carried on the look, not invented per reader. A custom board gets its own seed so two atelier oaks do
 * not wear the same vein. */
function figure(kind, id, raw) {
  /* `swatch.js` measures the stripe period off a photograph, and that measurement is the reason to import a
   * picture at all — so a sane freq arriving with the entry wins over the default. Mirror and glass keep
   * '0 0' whatever the file claims: a turbulence frequency on them is both wrong and an invalid
   * `baseFrequency` for the filter. */
  if (kind === 'wood') return { freq: measuredFreq(raw && raw.freq) || '0.021 0.13', oct: measuredOct(raw && raw.oct, 5), seed: 11 + (hash(id) % 97) };
  if (kind === 'stone') return { freq: measuredFreq(raw && raw.freq) || '0.09 0.07', oct: measuredOct(raw && raw.oct, 3), seed: 5 + (hash(id) % 89) };
  if (kind === 'mirror') return { freq: '0 0', oct: 1, seed: 23 };
  if (kind === 'glass') return { freq: '0 0', oct: 1, seed: 29 };
  return { freq: '0 0', oct: 1, seed: 3 };
}
const measuredFreq = (v) => {
  const m = /^([0-9]*\.?[0-9]+) ([0-9]*\.?[0-9]+)$/.exec(String(v == null ? '' : v).trim());
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a > 0 && a <= 1.4 && b > 0 && b <= 1.4 ? `${a} ${b}` : null;
};
const measuredOct = (v, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 8 ? n : d;
};
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < String(s).length; i++) h = (h ^ String(s).charCodeAt(i)) * 16777619 >>> 0;
  return h;
}

/**
 * Validate one raw entry into a `BOARDS`-shaped board, or say why it cannot be one.
 * `taken` is the set of keys already in use, so an imported file cannot overwrite the catalogue.
 */
export function makeBoard(raw, taken = new Set()) {
  const r = raw && typeof raw === 'object' ? raw : null;
  if (!r) return { err: 'not an object' };
  const kind = KINDS.includes(r.kind) ? r.kind : null;
  if (!kind) return { err: `kind must be one of ${KINDS.join('/')}` };
  const t = clamp(r.t, 2, 40, 18);
  const ar = clean(r.ar, 40);
  const fr = clean(r.fr, 40);
  if (!ar && !fr) return { err: 'a material needs a name' };
  const base = hexColor(r.base);
  if (!base) return { err: 'the face colour must be #rgb or #rrggbb' };
  const id = clean(r.id, 28).toLowerCase().replace(/[^a-z0-9-]+/g, '-') || `usr-${slug(fr || ar)}`;
  const key = id.startsWith('usr-') || id.startsWith('u-') ? id : `usr-${id}`;
  if (BOARDS[key] && !USER_KEYS.has(key)) return { err: `${key} is a catalogue board` };
  if (taken.has(key)) return { err: `two boards in one file claim ${key}` };
  /* A code lands in the nomenclature, the CNC file and the pipe-separated sticker, so two atelier boards
   * must not print the same one: the default carries the key, not just the thickness. */
  const code = (clean(r.code, 12).toUpperCase().replace(/\s+/g, '-') || `CST-${t}-${key.slice(4, 8).toUpperCase()}`);
  const dark = hexColor(r.dark) || shade(base, kind === 'mirror' || kind === 'glass' ? -0.28 : -0.16);
  /* A dark face needs its band lighter than it, a pale face darker — otherwise the chant disappears into
   * the panel and the drawing reads as one flat shape. */
  const edge = hexColor(r.edge) || shade(base, lum(base) > 0.55 ? -0.09 : 0.14);
  const vein = hexColor(r.vein) || (kind === 'wood' || kind === 'stone' ? shade(base, -0.34) : shade(base, kind === 'glass' ? -0.1 : -0.2));
  return {
    board: {
      code,
      ar: ar || fr,
      fr: fr || ar,
      t,
      mad: Math.max(0, Math.round(num(r.mad, 0))),
      custom: true,
      look: { kind, base, dark, edge, vein, sheen: clamp(r.sheen, 0, 1, kind === 'wood' ? 0.35 : 0.25), ...figure(kind, key, r) },
      ...(num(r.sheetW) >= 30 && num(r.sheetH) >= 30 ? { sheetW: Math.round(num(r.sheetW)), sheetH: Math.round(num(r.sheetH)) } : {}),
    },
    key,
  };
}
/* A key the shop can read in a DXF and in a backup file: accents folded, spaces dashed. When the name is
 * Arabic there is nothing to transliterate, so the key falls back to a short hash of it — stable across
 * machines, which is what lets an exported library re-import under the keys projects already point at. */
const slug = (s) => {
  const folded = clean(s, 24).toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const letters = (folded.match(/[a-z]/g) || []).length;
  return letters >= 2 ? folded.slice(0, 24) : `m${(hash(s || 'x') >>> 0).toString(36).slice(0, 5)}`;
};

/** Merge validated boards into the catalogue. Returns the keys now live; bad entries are dropped, kept out
 * of storage, and reported so the card can say what failed rather than silently losing a board. */
export function applyLibrary(list) {
  const added = [];
  const rejected = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (USER_KEYS.size + added.length >= MAX_CUSTOM) {
      rejected.push({ name: clean(raw && (raw.fr || raw.ar), 24), err: `the library holds ${MAX_CUSTOM} boards` });
      continue;
    }
    const out = makeBoard(raw, seen);
    if (out.err) {
      rejected.push({ name: clean(raw && (raw.fr || raw.ar), 24), err: out.err });
      continue;
    }
    BOARDS[out.key] = out.board;
    USER_KEYS.add(out.key);
    seen.add(out.key);
    added.push(out.key);
  }
  return { added, rejected };
}

/** Take one back out. The project that used it keeps its shape and falls back to the default board. */
export function unapply(key) {
  if (!USER_KEYS.has(key)) return false;
  delete BOARDS[key];
  USER_KEYS.delete(key);
  return true;
}

/** Rebuild the live set from a new list (used by «replace the whole library»). */
export function reloadLibrary(list) {
  for (const k of Array.from(USER_KEYS)) unapply(k);
  return applyLibrary(list);
}

/* `autosave.js` takes its storage as an option for exactly this reason: a test must be able to fail the
 * write, and a private-mode Safari throws on every setItem. */
export function readLibrary(ls = globalThis.localStorage) {
  try {
    const raw = ls && ls.getItem && ls.getItem(LS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.slice(0, MAX_CUSTOM) : [];
  } catch (e) {
    return [];
  }
}

export function writeLibrary(list, ls = globalThis.localStorage) {
  const kept = [];
  for (const raw of (Array.isArray(list) ? list : []).slice(0, MAX_CUSTOM)) {
    const out = makeBoard(raw, new Set(kept.map((b) => b.id)));
    if (!out.err) kept.push({ id: out.key, ...raw, code: out.board.code, t: out.board.t, mad: out.board.mad, kind: out.board.look.kind, base: out.board.look.base, dark: out.board.look.dark, edge: out.board.look.edge, vein: out.board.look.vein, sheen: out.board.look.sheen, freq: out.board.look.freq, oct: out.board.look.oct, ar: out.board.ar, fr: out.board.fr, ...(out.board.sheetW ? { sheetW: out.board.sheetW, sheetH: out.board.sheetH } : {}) });
  }
  try {
    ls && ls.setItem && ls.setItem(LS_KEY, JSON.stringify(kept));
    /* The caller keeps the canonical list rather than its own draft: what is on disk, what is merged into
     * `BOARDS` and what an export file contains must be the same entries, or a second save would quietly
     * differ from the catalogue the shop just looked at. */
    return { ok: true, kept: kept.length, list: kept };
  } catch (e) {
    // A full quota must not lose the shop its materials for the session: the merged catalogue stays.
    return { ok: false, kept: kept.length, list: kept };
  }
}

/** Every place a project names a material — the same fields `resolveMat` and `rowBoard` read. */
export function matRefs(p) {
  const out = [];
  if (!p || !Array.isArray(p.modules)) return out;
  const push = (v) => v && out.push(v);
  push(p.global && p.global.mat && p.global.mat.body);
  push(p.global && p.global.mat && p.global.mat.door);
  push(p.global && p.global.mat && p.global.mat.back);
  push(p.global && p.global.mat && p.global.mat.drawer);
  for (const m of p.modules) {
    if (m.mat) for (const role of Object.keys(m.mat)) push(m.mat[role]);
    for (const r of m.rows || []) push(r.mat);
  }
  return out;
}

/** Custom boards a project asks for that this machine's library does not have. */
export function missingMats(p) {
  const gone = new Set();
  for (const k of matRefs(p)) {
    if (!BOARDS[k] && String(k).startsWith('usr-')) gone.add(k);
  }
  return Array.from(gone);
}

/** Is `key` still referenced by `p`? Removal asks this before it deletes a board out of a live quote. */
export function usedBy(p, key) {
  return matRefs(p).filter((k) => k === key).length;
}

/* The library as the shop exports it and as `writeLibrary` stores it: one flat entry per board, the same
 * shape the file on disk carries. Deliberately *not* the `BOARDS` shape — a hand-edited JSON must stay
 * something `makeBoard` accepts, and the export of one machine has to re-import on another under the keys
 * its projects already point at. */
export function libraryOf() {
  return Array.from(USER_KEYS).map((k) => {
    const b = BOARDS[k] || {};
    const L = b.look || {};
    return {
      id: k, ar: b.ar, fr: b.fr, code: b.code, kind: L.kind, t: b.t, mad: b.mad,
      base: L.base, dark: L.dark, edge: L.edge, vein: L.vein, sheen: L.sheen, freq: L.freq, oct: L.oct,
      ...(b.sheetW ? { sheetW: b.sheetW, sheetH: b.sheetH } : {}),
    };
  });
}

