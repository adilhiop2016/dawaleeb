import { DEFAULT_MAT, BOARDS, board, EDGE_TYPES } from './materials.js';
import { cutOffsets, buildLayout } from './geometry.js';

export const COMPARTMENTS = ['shelf', 'hanging', 'drawer', 'shoe', 'reserve'];

export const DEFAULT_MATERIALS = {
  panel18: { ar: 'ميلامين 18mm', fr: 'Mélaminé 18mm', mad_m2: 195 },
  panel15: { ar: 'ميلامين 15mm', fr: 'Mélaminé 15mm', mad_m2: 165 },
  panel3: { ar: 'MDF ظهر 3mm', fr: 'MDF fond 3mm', mad_m2: 95 },
  edge: { ar: 'حافة PVC 2mm', fr: 'Chant PVC 2mm', mad_ml: 9, mad_10: 7, mad_04: 5 },
  hinge: { ar: 'مفصلة 35mm', fr: 'Charnière 35mm', mad: 19 },
  hingeSoft: { ar: 'مفصلة 35mm غلق هادئ', fr: 'Charnière 35mm fermeture douce', mad: 38 },
  hingeWide: { ar: 'مفصلة زاوية 165°', fr: 'Charnière 165°', mad: 48 },
  // The glisse is bought by its length: the pair that closes a 50 cm box is not the 35 cm one.
  slide: {
    ar: 'سكة درج (زوج)', fr: 'Glisse (paire)',
    mad: { 25: 95, 30: 100, 35: 110, 40: 115, 45: 120, 50: 130, 55: 140 },
  },
  slideRail: { ar: 'سكة باب جرار علوية + سفلية (متر)', fr: 'Rail coulissant haut + bas (ml)', mad_ml: 95 },
  slideRoller: { ar: 'طقم عجلات + أوقفات (لكل باب)', fr: 'Roulettes + arrêtoirs (par porte)', mad: 140 },
  handle: { ar: 'مقبض', fr: 'Poignée', mad: 28 },
  rail: { ar: 'أنبوب معلّقة + مساندات', fr: 'Tube penderie + supports', mad: 65 },
  foot: { ar: 'رجل قابل للضبط', fr: 'Pied réglable', mad: 11 },
  labor_m2: { ar: 'يد العمل (م² مصدوع)', fr: 'Main d’œuvre (m²)', mad: 70 },
};

function boardForThickness(t, fallback) {
  const keys = Object.keys(BOARDS).filter((k) => BOARDS[k].t === Number(t));
  if (!keys.length) return fallback;
  return keys.sort((a, b) => BOARDS[a].mad - BOARDS[b].mad)[0];
}

// Offcuts kept in the shop: { mat, w, h, qty } in cm, same unit as the nesting sheet.
export function cleanStock(list) {
  return (Array.isArray(list) ? list : [])
    .map((s) => ({
      mat: BOARDS[s && s.mat] ? s.mat : DEFAULT_MAT.body,
      w: Math.round(Number(s && s.w) || 0),
      h: Math.round(Number(s && s.h) || 0),
      qty: Math.max(1, Math.min(99, Math.round(Number(s && s.qty) || 1))),
    }))
    .filter((s) => Math.min(s.w, s.h) >= 10)
    .sort((a, b) => b.w * b.h - a.w * a.h);
}

// Sheet size the supplier actually delivers, per board. A draft with no entry for a board
// falls back to the catalogue default inside sheetOf(), so an empty table costs nothing.
function cleanSheets(map) {
  const out = {};
  Object.keys(BOARDS).forEach((k) => {
    const s = map && map[k];
    if (!s) return;
    const W = Math.round(Number(s.W) || 0);
    const H = Math.round(Number(s.H) || 0);
    if (W >= 30 && H >= 30) out[k] = { W, H };
  });
  return out;
}

// Which PVC band goes on which piece kind; anything unknown bills as the 2 mm reference.
function cleanEdgeTypes(map) {
  const out = {};
  Object.entries(map || {}).forEach(([k, v]) => {
    const n = Number(v);
    if (EDGE_TYPES.includes(n)) out[k] = n;
  });
  return out;
}

export const PAY_MODES = ['especes', 'cheque', 'virement', 'carte'];

// Money the client actually handed over, in the order it arrived. A payment without an amount is
// not a payment, and a negative one is a refund kept as a negative row rather than dropped.
// The atelier types with a French keyboard: 1500,5 must not read as 1505 or as nothing.
const money = (v) => {
  const n = Number(String(typeof v === 'number' ? v : (v == null ? '' : v)).replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n) : 0;
};

export function cleanPayments(list) {
  return (Array.isArray(list) ? list : [])
    .map((p, i) => ({
      id: String((p && p.id) || `pay${i + 1}`).slice(0, 24),
      at: /^\d{4}-\d{2}-\d{2}$/.test(String(p && p.at)) ? String(p.at) : new Date().toISOString().slice(0, 10),
      amount: money(p && p.amount),
      mode: PAY_MODES.includes(p && p.mode) ? p.mode : 'especes',
      note: String((p && p.note) || '').slice(0, 120),
    }))
    .filter((p) => p.amount !== 0)
    .sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at.localeCompare(b.at)));
}

// A draft saved before the prancha lettered a second coupe keeps the trace its shop drew and gains
// the B-B through another column. An offset outside the carcass would slice empty air, so it is
// dropped rather than clamped: clamping lands the trace on a side panel and the section reads as a
// wall. Two traces through one column draw the same section twice, so the sheet gets one per column.
function cleanSections(stored, p) {
  const L = p.global.L;
  const { mods } = buildLayout(p);
  const column = (x) => (mods.find((m) => x >= m.x0 && x <= m.x1) || {}).id;
  const inside = (Array.isArray(stored) ? stored : [])
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0 && n < L)
    .map(Math.round);
  const out = [];
  const seen = new Set();
  [...inside, ...cutOffsets(p)].forEach((n) => {
    const v = Math.round(n);
    if (out.length >= 4 || v <= 0 || v >= L || seen.has(column(v))) return;
    seen.add(column(v));
    out.push(v);
  });
  return out.length ? out : [Math.round(L / 2)];
}

/* The shape this build writes. hydrate() already fills every field an older draft can lack, but it had to
 * guess from missing keys; the stamp lets a later build branch on what was actually stored instead.
 * Bump it whenever a saved field changes meaning, and teach hydrate the old shape before you do. */
export const SCHEMA = 3;

export function hydrate(p) {
  if (!p || !Array.isArray(p.modules)) return defaultProject();
  const d = defaultProject();
  const storedView = p.view || {};
  const view = { ...d.view, ...storedView };
  // A draft saved before the quality selector existed carries only the old shade switch. Left alone, the
  // default below repaints a shop's flat line drawing shaded the moment the file opens, so honour what was
  // actually stored. qualityOf() covers a hand-written JSON that has neither key.
  if (!storedView.quality && 'shade' in storedView) view.quality = storedView.shade ? 'shaded' : 'line';
  const stored = p.global || {};
  const mat = { ...d.global.mat, ...(stored.mat || {}) };
  if (!stored.mat && stored.panel) {
    mat.body = boardForThickness(stored.panel, mat.body);
    mat.door = mat.body;
    if (stored.back) mat.back = boardForThickness(stored.back, mat.back);
  }
  const global = { ...d.global, ...stored, mat, panel: board(mat.body).t, back: board(mat.back).t };
  if (!['std', 'soft', 'wide'].includes(global.hingeType)) global.hingeType = 'std';
  // A draft saved before the fil rule existed drew on a free-rotation sheet. Turning the rule
  // on cannot move a blanc/laqué job (no direction to respect), and it is what the atelier
  // expects on a bois, so it is the default; the shop can still switch it off per project.
  global.grain = stored.grain !== false;
  const drawn = p.materials || {};
  const mats = Object.fromEntries(Object.keys(d.materials).map((k) => [k, { ...d.materials[k], ...drawn[k] }]));
  // Projects saved before glisses were priced by length carry one number: it was the 50 cm pair.
  if (typeof mats.slide.mad === 'number') mats.slide.mad = { ...d.materials.slide.mad, 50: mats.slide.mad };
  else mats.slide.mad = { ...d.materials.slide.mad, ...(mats.slide.mad || {}) };
  const out = {
    ...p,
    meta: { ...d.meta, ...(p.meta || {}), payments: cleanPayments((p.meta || {}).payments) },
    global,
    view,
    room: { ...d.room, ...(p.room || {}) },
    matPrices: { ...d.matPrices, ...(p.matPrices || {}) },
    matSheets: cleanSheets(p.matSheets),
    edgeTypes: cleanEdgeTypes(p.edgeTypes),
    stock: cleanStock(p.stock),
    materials: mats,
    modules: p.modules.map((m) => ({
      ...m,
      open: Number.isFinite(m.open) ? Math.min(125, Math.max(0, m.open)) : 0,
      hingeSide: m.hingeSide === 'right' ? 'right' : 'left',
      mat: { ...(m.mat || {}) },
      rows: (m.rows || []).map((r) => {
        const depth = Number(r.depth);
        return {
          ...r,
          fill: Number.isFinite(r.fill) ? Math.min(1, Math.max(0, r.fill)) : 1,
          depth: Number.isFinite(depth) && depth >= 10 ? Math.min(120, Math.round(depth)) : undefined,
          bottom: r.bottom === 'panel' ? 'panel' : 'back',
        };
      }),
    })),
  };
  out.sections = cleanSections(p.sections, out);
  out.schema = SCHEMA;
  return out;
}

export function defaultProject() {
  return {
    schema: SCHEMA,
    meta: {
      name: 'دولاب غرفة النوم', client: '', clientPhone: '', clientCity: '', ref: '', date: new Date().toISOString().slice(0, 10),
      shop: '', phone: '', city: '', tva: 0, acompte: 30, validity: 15, notes: '', payments: [],
    },
    global: { L: 240, H: 240, P: 60, panel: 18, back: 3, plinth: 10, doorType: 'hinged', hingeType: 'std', buySheets: true, grain: true, mat: { ...DEFAULT_MAT } },
    modules: [
      {
        id: 'm1',
        w: 120,
        doors: 2,
        open: 0,
        hingeSide: 'left',
        mat: {},
        rows: [
          { id: 'r1', type: 'reserve', h: 45, fill: 1 },
          { id: 'r2', type: 'hanging', h: 150, fill: 1 },
          { id: 'r3', type: 'shelf', h: 30, fill: 1 },
        ],
      },
      {
        id: 'm2',
        w: 120,
        doors: 2,
        open: 0,
        hingeSide: 'left',
        mat: {},
        rows: [
          { id: 'r4', type: 'reserve', h: 45, fill: 1 },
          { id: 'r5', type: 'shelf', h: 34, fill: 1 },
          { id: 'r6', type: 'drawer', h: 60, qty: 3, fill: 1 },
          { id: 'r7', type: 'shoe', h: 18, fill: 1 },
        ],
      },
    ],
    // The working canvas is the carcass: leaves are a preview you switch on, the way the
    // reference prancha keeps "Base" ticked and "Portas" free.
    view: { base: true, doors: false, dims: true, labels: true, shade: false, quality: 'shaded', contents: true, seed: 'dlo-1' },
    // The flat the wardrobe is built for, in centimetres: the wall it stands against, the depth of
    // the room, the ceiling height, and the gap from the near wall to the carcass. Off by default —
    // a quote for a shop fitting has no room to draw.
    room: { on: false, L: 360, D: 340, H: 250, off: 40, wall: 12 },
    matPrices: {},
    matSheets: {},
    edgeTypes: {},
    stock: [],
    flexRow: 'r2',
    sections: [60, 180],
    materials: { ...DEFAULT_MATERIALS },
  };
}

export function clone(o) {
  return JSON.parse(JSON.stringify(o));
}
