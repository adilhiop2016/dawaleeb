export const SHEET = { W: 280, H: 207 };

const solid = (base, dark, edge, sheen = 0.25) => ({ kind: 'solid', base, dark, edge, sheen });
const wood = (base, dark, edge, vein, sheen = 0.35) => ({ kind: 'wood', base, dark, edge, vein, sheen, freq: '0.021 0.13', oct: 5, seed: 11 });
const stone = (base, dark, edge, speck, sheen = 0.2) => ({ kind: 'stone', base, dark, edge, vein: speck, sheen, freq: '0.09 0.07', oct: 3, seed: 5 });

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
  sonoma18: { code: 'MEL-18-SON', ar: 'سونوما 18mm', fr: 'Mélaminé sonoma 18 mm', t: 18, mad: 238, look: wood('#dcc7a4', '#bda57c', '#cbb48c', '#93794f', 0.3) },
  terracotta18: { code: 'MEL-18-TER', ar: 'طيني 18mm', fr: 'Mélaminé terracotta 18 mm', t: 18, mad: 240, look: solid('#b96f54', '#9a563f', '#a9624a', 0.25) },
  nuit18: { code: 'MEL-18-NUI', ar: 'أزرق ليلي 18mm', fr: 'Mélaminé bleu nuit 18 mm', t: 18, mad: 250, look: solid('#333d4b', '#232b36', '#2c3541', 0.4) },
  sauge: { code: 'LAC-18-SAU', ar: 'MDF لاقه أخضر ساج', fr: 'MDF laqué vert sauge', t: 18, mad: 335, look: solid('#9caa90', '#7f8d74', '#8b9a80', 0.75) },
};

export const DEFAULT_MAT = { body: 'blanc18', door: 'blanc18', back: 'mdf3blanc', drawer: 'blanc15' };

export function board(key) {
  return BOARDS[key] || BOARDS.blanc18;
}

export function boardKeys() {
  return Object.keys(BOARDS);
}

export function sheetOf(key) {
  const b = BOARDS[key];
  return { W: b?.sheetW || SHEET.W, H: b?.sheetH || SHEET.H };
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
