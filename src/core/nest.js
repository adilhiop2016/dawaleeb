import { board, sheetOf, boardSizes } from './materials.js';

// One door for every cutting plan so the sheet drawn, the harvested offcuts and the
// devis always describe the same layout: sheet size per material + the grain rule.
export function nestFor(p, panels, opts = {}) {
  return nest(panels, {
    sizes: boardSizes(p),
    grain: !(p && p.global && p.global.grain === false),
    ...opts,
  });
}

const KERF = 0.3;
const MARGIN = 2;
const MIN_OFFCUT = 15;
const MAX_REMS = 60;

// Fitting rules, each returning a comparable score (lower is better).
const FITS = {
  // Best area fit: consume the free rectangle that wastes the least.
  baf: (f, w, h) => [f.w * f.h - w * h, Math.min(f.w - w, f.h - h)],
  // Best short side fit: keep the narrow leftover as short as possible.
  bssf: (f, w, h) => [Math.min(f.w - w, f.h - h), f.w * f.h - w * h],
  // Bottom-left: pack against the corner the operator starts from.
  bl: (f, w, h) => [f.y + h * 0.001 + f.x * 0.000001, w * h],
};

const SORTS = {
  area: (a, b) => b.area - a.area,
  longSide: (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.area - a.area,
  shortSide: (a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h) || b.area - a.area,
  width: (a, b) => b.w - a.w || b.h - a.h,
};

const STRATEGIES = Object.keys(SORTS).flatMap((sort) => Object.keys(FITS).map((fit) => ({ sort, fit })));

// Lexicographic compare on any number of keys (all "lower is better").
const better = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d < -1e-9) return true;
    if (d > 1e-9) return false;
  }
  return false;
};

// rot=false lays a piece with its w on the sheet's W axis and its h on H. The vein of the
// board runs along one of those two axes (grainAxis), and a grained piece is placed with
// its own grain edge on that axis — which decides a single rotation.
function wantRot(pc, grainAxis) {
  return pc.grain ? pc.grain !== grainAxis : false;
}

// Offcuts the workshop already owns: same unit as the sheet (cm), one entry per material.
function stockRects(stock, matKey) {
  if (!Array.isArray(stock)) return [];
  const out = [];
  stock.forEach((s) => {
    if (!s || s.mat !== matKey) return;
    const w = Number(s.w);
    const h = Number(s.h);
    if (!(w > 0 && h > 0)) return;
    const qty = Math.max(1, Math.min(99, Math.round(Number(s.qty) || 1)));
    for (let i = 0; i < qty && out.length < MAX_REMS; i++) out.push({ w, h });
  });
  return out;
}

export function nest(panels, opts = {}) {
  const groups = {};
  panels.forEach((pv) => {
    const k = pv.mat || String(pv.t);
    (groups[k] = groups[k] || []).push(...Array.from({ length: pv.qty }, () => ({
      ref: pv.ref || pv.kind, ar: pv.ar, fr: pv.fr, w: pv.w, h: pv.h, t: pv.t,
      edge: pv.ml / pv.qty, grain: pv.grain || null,
      // Only the weekly plan sets this: a board shared by three devis has to say whose piece is whose.
      job: pv.job || null,
    })));
  });

  const result = {};
  const strategies = opts.strategy ? [{ sort: opts.strategy.sort || 'area', fit: opts.strategy.fit || 'baf' }] : STRATEGIES;
  const grain = opts.grain !== false;
  Object.entries(groups).forEach(([matKey, list]) => {
    const size = (opts.sizes && opts.sizes[matKey]) || sheetOf(matKey);
    const sheetW = opts.sheetW ?? size.W;
    const sheetH = opts.sheetH ?? size.H;
    const usableW = sheetW - 2 * MARGIN;
    const usableH = sheetH - 2 * MARGIN;
    // 'w' / 'h' name the cut-list edge the vein runs along. A plain `true` (an older caller)
    // is read as the length, and 'v' as the height, which is how the shop says "montant".
    const axisOf = (x) => (!grain ? null : x.grain === 'v' ? 'h' : x.grain === true ? 'w' : x.grain === 'w' || x.grain === 'h' ? x.grain : null);
    const base = list.map((x, i) => ({ ...x, area: x.w * x.h, i, grain: axisOf(x) }));
    const rems = stockRects(opts.stock, matKey);

    // The board vein runs along one sheet axis. Both are tried — a workshop may turn the
    // panel on the table — and the plan that buys fewer sheets wins.
    let best = null;
    const orientations = base.some((x) => x.grain) ? ['w', 'h'] : [null];
    orientations.forEach((axis) => {
      strategies.forEach((st) => {
        const plan = pack(base, { ...st, usableW, usableH, rems, grainAxis: axis });
        if (!best || better(planScore(plan), planScore(best.plan))) best = { st, plan, axis };
      });
    });

    const { plan } = best;
    const usable = usableW * usableH;
    const cells = (s) => {
      const area = s.pieces.reduce((a, b) => a + b.w * b.h, 0);
      const span = s.rem ? s.w * s.h : usable;
      return { ...s, pieces: s.pieces, used: Math.round(area), fill: Math.round((area / span) * 100) };
    };
    const used = (s) => s.pieces.reduce((a, b) => a + b.w * b.h, 0);
    result[matKey] = {
      mat: matKey, code: board(matKey).code, name: board(matKey).fr, t: board(matKey).t,
      sheetW, sheetH,
      strategy: best.st,
      grainAxis: best.axis || null,
      stock: rems.length,
      turns: plan.turns,
      rems: plan.sheets.filter((s) => s.rem && s.pieces.length).map(cells),
      sheets: plan.sheets.filter((s) => !s.rem).map(cells),
      overflow: plan.overflow,
      reuseM2: Math.round((plan.sheets.reduce((a, s) => a + (s.rem ? used(s) : 0), 0) / 10000) * 10) / 10,
    };
  });
  return result;
}

function pack(base, cfg) {
  const { sort, fit, usableW, usableH, rems = [], grainAxis } = cfg;
  const cmp = (a, b) => SORTS[sort](a, b) || a.i - b.i;
  const pieces = base.slice().sort(cmp);
  const score = FITS[fit];
  // An offcut is already paid for and has no clamping margin: it is used whole.
  const sheets = rems.map((r) => ({ rem: true, w: r.w, h: r.h, pieces: [], free: [{ x: 0, y: 0, w: r.w, h: r.h }] }));
  const overflow = [];
  let turns = 0;

  pieces.forEach((pc) => {
    // The fil of a grained board runs along one sheet axis, so a grained piece has exactly
    // one correct rotation. Only when that way cannot be placed is it turned, and the plan
    // counts the piece so the atelier can refuse the sheet instead of mounting it crooked.
    const modes = pc.grain ? [[wantRot(pc, grainAxis)], [!wantRot(pc, grainAxis)]] : [[false, true]];
    for (let mi = 0; mi < modes.length; mi++) {
      const rots = modes[mi];
      const broke = mi > 0;
      let spot = null;
      sheets.forEach((s, si) => {
        const found = findSpot(s.free, pc, score, rots);
        if (found) {
          // Take what is in the shop before opening a sheet.
          const rank = [s.rem ? 0 : 1, ...found.score];
          if (!spot || better(rank, spot.score)) spot = { ...found, sheet: si, score: rank };
        }
      });
      if (spot) {
        const s = sheets[spot.sheet];
        s.pieces.push({ ...pc, x: spot.x, y: spot.y, w: spot.w, h: spot.h, rot: spot.rot, broke });
        s.free = splitFree(s.free, spot);
        if (broke) turns++;
        return;
      }
      const fits = rots.some((rot) => (rot ? pc.h : pc.w) <= usableW + 1e-6 && (rot ? pc.w : pc.h) <= usableH + 1e-6);
      if (!fits) continue;
      const s = { pieces: [], free: [{ x: MARGIN, y: MARGIN, w: usableW, h: usableH }] };
      const first = findSpot(s.free, pc, score, rots);
      s.pieces.push({ ...pc, x: first.x, y: first.y, w: first.w, h: first.h, rot: first.rot, broke });
      s.free = splitFree(s.free, first);
      sheets.push(s);
      if (broke) turns++;
      return;
    }
    overflow.push(pc);
  });

  return { sheets, overflow, turns };
}

function findSpot(frees, pc, score, rots = [false, true]) {
  let best = null;
  for (const f of frees) {
    for (const rot of rots) {
      const w = rot ? pc.h : pc.w;
      const h = rot ? pc.w : pc.h;
      if (w <= f.w + 1e-6 && h <= f.h + 1e-6) {
        const s = score(f, w, h);
        if (!best || better(s, best.score)) best = { x: f.x, y: f.y, w, h, rot, score: s };
      }
    }
  }
  return best;
}

function splitFree(frees, spot) {
  const next = [];
  for (const f of frees) {
    const overlaps = spot.x < f.x + f.w && spot.x + spot.w > f.x && spot.y < f.y + f.h && spot.y + spot.h > f.y;
    if (!overlaps) {
      next.push(f);
      continue;
    }
    const right = spot.x + spot.w + KERF;
    const up = spot.y + spot.h + KERF;
    if (right < f.x + f.w) next.push({ x: right, y: f.y, w: f.x + f.w - right, h: f.h });
    if (up < f.y + f.h) next.push({ x: f.x, y: up, w: spot.w, h: f.y + f.h - up });
  }
  return next.filter((f) => f.w > MIN_OFFCUT && f.h > MIN_OFFCUT);
}

// Fewest sheets bought first, then the most offcut area consumed, then the least waste.
function planScore(plan) {
  const onSheet = (a, s) => a + (s.rem ? 0 : s.pieces.reduce((k, p) => k + p.w * p.h, 0));
  const onRem = (a, s) => a + (s.rem ? s.pieces.reduce((k, p) => k + p.w * p.h, 0) : 0);
  const used = plan.sheets.reduce(onSheet, 0);
  const reused = plan.sheets.reduce(onRem, 0);
  const bought = plan.sheets.filter((s) => !s.rem).length;
  return [bought + plan.overflow.length * 1000, -reused, -used];
}

// What the cut plan leaves on the table, merged by dimensions: the pool for the next job.
export function harvestOffcuts(n, opts = {}) {
  const min = opts.min ?? 25;
  const pool = new Map();
  Object.values(n).forEach((v) => {
    [...v.sheets, ...v.rems].forEach((s) => {
      s.free.forEach((f) => {
        const w = Math.floor(f.w);
        const h = Math.floor(f.h);
        if (Math.min(w, h) < min) return;
        const long = Math.max(w, h);
        const short = Math.min(w, h);
        const key = `${v.mat}|${long}|${short}`;
        const cell = pool.get(key);
        if (cell) cell.qty += 1;
        else pool.set(key, { mat: v.mat, w: long, h: short, qty: 1 });
      });
    });
  });
  return [...pool.values()].sort((a, b) => b.w * b.h - a.w * a.h);
}

export function stockArea(stock) {
  const cm2 = (Array.isArray(stock) ? stock : [])
    .reduce((s, r) => s + (Number(r.w) || 0) * (Number(r.h) || 0) * Math.max(1, Math.round(Number(r.qty) || 1)), 0);
  return Math.round((cm2 / 1000)) / 10;
}

export function nestSummary(n) {
  return Object.entries(n).map(([matKey, v]) => {
    // Nothing bought means nothing to judge: report the fill of what was actually cut.
    const cells = v.sheets.length ? v.sheets : v.rems;
    const avgFill = Math.round(cells.reduce((s, x) => s + x.fill, 0) / (cells.length || 1));
    return {
      mat: matKey,
      code: v.code || matKey,
      name: v.name || '',
      t: v.t || Number(matKey) || 0,
      sheetW: v.sheetW,
      sheetH: v.sheetH,
      sheets: v.sheets.length,
      rems: v.rems.length,
      reuseM2: v.reuseM2,
      avgFill,
      waste: v.sheets.length ? 100 - avgFill : 0,
      overflow: v.overflow.length,
    };
  });
}
