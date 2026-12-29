export const SHEET = { W: 280, H: 207 };

// What the Moroccan panel market actually sells. The shop picks one per material,
// because a 183 × 275 sheet and a 280 × 207 one do not give the same waste.
export const SHEET_PRESETS = [
  { W: 280, H: 207, fr: 'Standard import 280 × 207', ar: 'ستاندار 280 × 207' },
  { W: 275, H: 183, fr: 'Panneau marocain 275 × 183', ar: 'لوح مغربي 275 × 183' },
  { W: 244, H: 122, fr: 'MDF / miroir 244 × 122', ar: 'MDF / ميروار 244 × 122' },
  { W: 305, H: 152, fr: 'Grand format 305 × 152', ar: 'فورما كبير 305 × 152' },
];

const solid = (base, dark, edge, sheen = 0.25) => ({ kind: 'solid', base, dark, edge, sheen });
const wood = (base, dark, edge, vein, sheen = 0.35) => ({ kind: 'wood', base, dark, edge, vein, sheen, freq: '0.021 0.13', oct: 5, seed: 11 });
const stone = (base, dark, edge, speck, sheen = 0.2) => ({ kind: 'stone', base, dark, edge, vein: speck, sheen, freq: '0.09 0.07', oct: 3, seed: 5 });
/* A mirror is the one board in the shop with no surface of its own: what it shows is the room. So the
 * look carries no vein and no frequency — the drawing and the tracer both get a reflective face (`base`,
 * the silver catching the light), the dull protective backing (`dark`, what the wall side shows), and the
 * green cast real float glass gives a reflection at an angle (`vein`, used as the grazing tint). */
const mirror = (base, dark, edge, tint, sheen = 1) => ({ kind: 'mirror', base, dark, edge, vein: tint, sheen, freq: '0 0', oct: 1, seed: 23 });
/* Float glass, the one panel in the shop you see *through*. Like the mirror it carries no figure of its
 * own — `vein` is the green cast a thick pane throws at a grazing angle, `edge` is the frosted-polished
 * arrêture, `dark` is what a stack of panes looks like seen end-on. `freq: '0 0'` because a grain frequency
 * on a pane is both wrong and (for the SVG filter) an invalid baseFrequency. */
const glass = (base, dark, edge, tint, sheen = 0.95) => ({ kind: 'glass', base, dark, edge, vein: tint, sheen, freq: '0 0', oct: 1, seed: 29 });

export const BOARDS = {
  blanc18: { code: 'MEL-18-BLC', ar: 'ميلامين أبيض 18mm', fr: 'Mélaminé blanc 18 mm', t: 18, mad: 195, look: solid('#f5f4f1', '#dedcd5', '#e6e4de') },
  sable18: { code: 'MEL-18-SAB', ar: 'ميلامين رملي 18mm', fr: 'Mélaminé sable 18 mm', t: 18, mad: 205, look: solid('#eee4d2', '#d8ccb4', '#e3d8c2') },
  gris18: { code: 'MEL-18-GRS', ar: 'ميلامين رمادي 18mm', fr: 'Mélaminé gris 18 mm', t: 18, mad: 235, look: solid('#c9cacb', '#a9abae', '#bcbdc0', 0.3) },
  anthrac18: { code: 'MEL-18-ANT', ar: 'أنتراسيت 18mm', fr: 'Mélaminé anthracite 18 mm', t: 18, mad: 245, look: solid('#5a5d61', '#414448', '#4d5054', 0.4) },
  chene18: { code: 'MEL-18-CHN', ar: 'بلوط 18mm', fr: 'Mélaminé chêne 18 mm', t: 18, mad: 245, look: wood('#d9b483', '#b98f5c', '#c69a68', '#8d6236') },
  noyer18: { code: 'MEL-18-NOY', ar: 'جوز 18mm', fr: 'Mélaminé noyer 18 mm', t: 18, mad: 268, look: wood('#9c6b43', '#7b4f30', '#8a5c39', '#4f2f19', 0.4) },
  beton18: { code: 'MEL-18-BTN', ar: 'خرسانة مصقولة 18mm', fr: 'Mélaminé béton ciré 18 mm', t: 18, mad: 250, look: stone('#d5d3cf', '#bcbab5', '#cac8c4', '#9a978f', 0.15) },
  agglo18: { code: 'AGG-18', ar: 'حبيبات مطلي 18mm', fr: 'Ammeloqué peint 18 mm', t: 18, mad: 145, look: solid('#efece5', '#d5d1c8', '#dedacf', 0.15) },
  massif18: { code: 'MAS-18-PIN', ar: 'صنوبر مصمت 18mm', fr: 'Pin massif 18 mm', t: 18, mad: 340, look: wood('#e6c894', '#cfa971', '#dbb982', '#b1854c', 0.45) },
  laqueBlanc: { code: 'LAC-18-BLC', ar: 'MDF لاقه أبيض لامع', fr: 'MDF laqué blanc brillant', t: 18, mad: 320, look: solid('#fbfbfa', '#e8e9e8', '#f0f0ee', 0.9) },
  laqueNoir: { code: 'LAC-18-NOI', ar: 'MDF لاقه أسود', fr: 'MDF laqué noir', t: 18, mad: 330, look: solid('#26282b', '#161719', '#1f2124', 0.75) },
  blanc15: { code: 'MEL-15-BLC', ar: 'ميلامين أبيض 15mm', fr: 'Mélaminé blanc 15 mm', t: 15, mad: 165, look: solid('#f4f3f0', '#dcdbd4', '#e6e4de') },
  chene15: { code: 'MEL-15-CHN', ar: 'بلوط 15mm', fr: 'Mélaminé chêne 15 mm', t: 15, mad: 215, look: wood('#d6b184', '#b78e5f', '#c49a6a', '#8d6236') },
  mdf3blanc: { code: 'MDF-3-BLC', ar: 'MDF ظهر أبيض 3mm', fr: 'MDF fond blanc 3 mm', t: 3, mad: 95, look: solid('#f0efeb', '#d9d8d2', '#e4e2dd', 0.15) },
  mdf3gris: { code: 'MDF-3-GRS', ar: 'MDF ظهر رمادي 3mm', fr: 'MDF fond gris 3 mm', t: 3, mad: 100, look: solid('#c6c7c9', '#a8aaad', '#b9babd', 0.15) },
  miro4: { code: 'MIR-4', ar: 'ميروار 4mm', fr: 'Miroir 4 mm', t: 4, mad: 190, sheetW: 214, sheetH: 305, look: mirror('#e8eeef', '#9fa9ad', '#cfd9da', '#cfe0dc') },
  miroBrz: { code: 'MIR-4-BRZ', ar: 'ميروار برونز 4mm', fr: 'Miroir bronze 4 mm', t: 4, mad: 245, sheetW: 214, sheetH: 305, look: mirror('#e3dbd0', '#9c8a76', '#cabfb2', '#e0cdb6') },
  /* The glazier sells a shelf by the square metre with the arrêture polished on all four sides, so this
   * price carries the edge work that a board pays for separately as a PVC band — see `isGlass()`. */
  vitre8: { code: 'VTR-8', ar: 'زجاج 8mm', fr: 'Verre 8 mm', t: 8, mad: 320, sheetW: 214, sheetH: 305, look: glass('#eef4f4', '#c3d2d2', '#dfeaea', '#a9cfc4') },
  sonoma18: { code: 'MEL-18-SON', ar: 'سونوما 18mm', fr: 'Mélaminé sonoma 18 mm', t: 18, mad: 238, look: wood('#dcc7a4', '#bda57c', '#cbb48c', '#93794f', 0.3) },
  terracotta18: { code: 'MEL-18-TER', ar: 'طيني 18mm', fr: 'Mélaminé terracotta 18 mm', t: 18, mad: 240, look: solid('#b96f54', '#9a563f', '#a9624a', 0.25) },
  nuit18: { code: 'MEL-18-NUI', ar: 'أزرق ليلي 18mm', fr: 'Mélaminé bleu nuit 18 mm', t: 18, mad: 250, look: solid('#333d4b', '#232b36', '#2c3541', 0.4) },
  sauge: { code: 'LAC-18-SAU', ar: 'MDF لاقه أخضر ساج', fr: 'MDF laqué vert sauge', t: 18, mad: 335, look: solid('#9caa90', '#7f8d74', '#8b9a80', 0.75) },
};

export const DEFAULT_MAT = { body: 'blanc18', door: 'blanc18', back: 'mdf3blanc', drawer: 'blanc15' };

// PVC bands the market actually stocks, thinnest first. 2 mm is the band the price table
// has always carried, so leaving every piece on it reproduces an old quote to the dirham.
export const EDGE_TYPES = [4, 10, 20];
export const EDGE_DEFAULT = 20;
// One band per thickness the atelier stocks. `short` is what fits in the per-piece selector,
// where the header already says the piece is an edge; `mad_ml` stays the 2 mm reference so a
// project saved before the choice existed bills exactly as it did.
export const EDGE_LABELS = {
  4: { ar: 'حافة PVC 0,4mm', fr: 'Chant PVC 0,4 mm', short: '0,4 mm', price: 'mad_04' },
  10: { ar: 'حافة PVC 1mm', fr: 'Chant PVC 1 mm', short: '1 mm', price: 'mad_10' },
  20: { ar: 'حافة PVC 2mm', fr: 'Chant PVC 2 mm', short: '2 mm', price: 'mad_ml' },
};

export function board(key) {
  return BOARDS[key] || BOARDS.blanc18;
}

export function boardKeys() {
  return Object.keys(BOARDS);
}

export function sheetOf(key, over) {
  const b = BOARDS[key];
  const o = over && over[key];
  const W = Number(o && o.W) || Number(o && o.w) || b?.sheetW || SHEET.W;
  const H = Number(o && o.H) || Number(o && o.h) || b?.sheetH || SHEET.H;
  return { W: Math.max(30, Math.round(W)), H: Math.max(30, Math.round(H)) };
}

// The whole sheet table of one project, for the nesting engine.
export function boardSizes(p) {
  const over = (p && p.matSheets) || {};
  return Object.fromEntries(Object.keys(BOARDS).map((k) => [k, sheetOf(k, over)]));
}

// Boards with a visible direction: rotating them 90° changes how the piece reads once mounted.
export function isGrained(key) {
  const kind = board(key).look?.kind;
  return kind === 'wood' || kind === 'stone';
}

/* A pane is the one panel the atelier does not band. It decides three things at once: no PVC metre is
 * billed (the polish is in the sheet price), no shelf-pin hole is routed (glass is cut, not drilled, and
 * a pilot line in a DXF sent to the saw would shatter the pane), and the fibre rule does not apply. */
export function isGlass(key) {
  return board(key).look?.kind === 'glass';
}

/* The cote colour on a sheet-layout face. Figured boards print their own dark vein so the label sits
 * inside the foil; a pale face needs the near-black ink. A mirror belongs with the pale ones even though
 * it is figured — its `vein` is the green cast of float glass at a grazing angle, a reflection colour,
 * and pale ink on a silver plate is unreadable. Glass belongs there for the same reason: its `vein` is a
 * tint seen through 8 mm of pane, never an ink. */
export function faceInk(look) {
  const k = look && look.kind;
  return k === 'solid' || k === 'mirror' || k === 'glass' ? '#1d1d1f' : (look && look.vein) || '#4a3a24';
}

export function matPrice(p, key) {
  const ov = p && p.matPrices ? p.matPrices[key] : null;
  const v = Number(ov);
  return Number.isFinite(v) && v > 0 ? v : board(key).mad;
}

export function resolveMat(p, mod, role) {
  const fromMod = mod && mod.mat ? mod.mat[role] : null;
  const fromGlobal = p && p.global && p.global.mat ? p.global.mat[role] : null;
  return BOARDS[fromMod] ? fromMod : BOARDS[fromGlobal] ? fromGlobal : DEFAULT_MAT[role];
}
