import { board, sheetOf } from './materials.js';

const KERF = 0.3;
const MARGIN = 2;
const MIN_OFFCUT = 15;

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

const better = (a, b) => (a[0] < b[0] - 1e-9 ? true : a[0] > b[0] + 1e-9 ? false : a[1] < b[1]);

export function nest(panels, opts = {}) {
  const groups = {};
  panels.forEach((pv) => {
    const k = pv.mat || String(pv.t);
    (groups[k] = groups[k] || []).push(...Array.from({ length: pv.qty }, () => ({
      ref: pv.ref || pv.kind, ar: pv.ar, fr: pv.fr, w: pv.w, h: pv.h, t: pv.t, edge: pv.ml / pv.qty,
    })));
  });

  const result = {};
  const strategies = opts.strategy ? [{ sort: opts.strategy.sort || 'area', fit: opts.strategy.fit || 'baf' }] : STRATEGIES;
  Object.entries(groups).forEach(([matKey, list]) => {
    const size = sheetOf(matKey);
    const sheetW = opts.sheetW ?? size.W;
    const sheetH = opts.sheetH ?? size.H;
    const usableW = sheetW - 2 * MARGIN;
    const usableH = sheetH - 2 * MARGIN;
    const base = list.map((x, i) => ({ ...x, area: x.w * x.h, i }));

    let best = null;
    strategies.forEach((st) => {
      const plan = pack(base, { ...st, usableW, usableH });
      if (!best || better(planScore(plan), planScore(best.plan))) best = { st, plan };
    });

    const { plan } = best;
    const usable = usableW * usableH;
    result[matKey] = {
      mat: matKey, code: board(matKey).code, name: board(matKey).fr, t: board(matKey).t,
      sheetW, sheetH,
      strategy: best.st,
      sheets: plan.sheets.map((s) => {
        const used = s.pieces.reduce((a, b) => a + b.w * b.h, 0);
        return { pieces: s.pieces, used: Math.round(used), fill: Math.round((used / usable) * 100), free: s.free };
      }),
      overflow: plan.overflow,
    };
  });
  return result;
}

function pack(base, cfg) {
  const { sort, fit, usableW, usableH } = cfg;
  const cmp = (a, b) => SORTS[sort](a, b) || a.i - b.i;
  const pieces = base.slice().sort(cmp);
  const score = FITS[fit];
  const sheets = [];
  const overflow = [];

  pieces.forEach((pc) => {
    let spot = null;
    sheets.forEach((s, si) => {
      const found = findSpot(s.free, pc, score);
      if (found && (!spot || better(found.score, spot.score))) spot = { ...found, sheet: si };
    });
    if (spot) {
      const s = sheets[spot.sheet];
      s.pieces.push({ ...pc, x: spot.x, y: spot.y, w: spot.w, h: spot.h, rot: spot.rot });
      s.free = splitFree(s.free, spot);
      return;
    }
    const fits = (pc.w <= usableW + 1e-6 && pc.h <= usableH + 1e-6) || (pc.h <= usableW + 1e-6 && pc.w <= usableH + 1e-6);
    if (!fits) {
      overflow.push(pc);
      return;
    }
    const s = { pieces: [], free: [{ x: MARGIN, y: MARGIN, w: usableW, h: usableH }] };
    const first = findSpot(s.free, pc, score);
    s.pieces.push({ ...pc, x: first.x, y: first.y, w: first.w, h: first.h, rot: first.rot });
    s.free = splitFree(s.free, first);
    sheets.push(s);
  });

  return { sheets, overflow };
}

function findSpot(frees, pc, score) {
  let best = null;
  for (const f of frees) {
    for (const rot of [false, true]) {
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

// Fewest sheets first, then the least area left unused across them.
function planScore(plan) {
  const used = plan.sheets.reduce((a, s) => a + s.pieces.reduce((k, p) => k + p.w * p.h, 0), 0);
  return [plan.sheets.length + plan.overflow.length * 1000, -used];
}

export function nestSummary(n) {
  return Object.entries(n).map(([matKey, v]) => ({
    mat: matKey,
    code: v.code || matKey,
    name: v.name || '',
    t: v.t || Number(matKey) || 0,
    sheetW: v.sheetW,
    sheetH: v.sheetH,
    sheets: v.sheets.length,
    avgFill: Math.round(v.sheets.reduce((s, x) => s + x.fill, 0) / (v.sheets.length || 1)),
    waste: 100 - Math.round(v.sheets.reduce((s, x) => s + x.fill, 0) / (v.sheets.length || 1)),
    overflow: v.overflow.length,
  }));
}
