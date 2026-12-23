import { board, sheetOf } from './materials.js';

const KERF = 0.3;
const MARGIN = 2;

export function nest(panels, opts = {}) {
  const groups = {};
  panels.forEach((pv) => {
    const k = pv.mat || String(pv.t);
    (groups[k] = groups[k] || []).push(...Array.from({ length: pv.qty }, () => ({
      ref: pv.ref || pv.kind, ar: pv.ar, fr: pv.fr, w: pv.w, h: pv.h, t: pv.t, edge: pv.ml / pv.qty,
    })));
  });

  const result = {};
  Object.entries(groups).forEach(([matKey, list]) => {
    const size = sheetOf(matKey);
    const sheetW = opts.sheetW ?? size.W;
    const sheetH = opts.sheetH ?? size.H;
    const pieces = list
      .map((x) => ({ ...x, area: x.w * x.h }))
      .sort((a, b) => b.area - a.area);
    const sheets = [];
    const usableW = sheetW - 2 * MARGIN;
    const usableH = sheetH - 2 * MARGIN;

    pieces.forEach((pc) => {
      let placed = null;
      for (const s of sheets) {
        placed = findSpot(s.free, pc);
        if (placed) {
          s.pieces.push({ ...pc, ...placed });
          s.free = splitFree(s.free, placed);
          break;
        }
      }
      if (!placed) {
        if (pc.w > usableW && pc.h > usableW) {
          (sheets.overflow = sheets.overflow || []).push(pc);
          return;
        }
        const s = { pieces: [], free: [{ x: MARGIN, y: MARGIN, w: usableW, h: usableH }] };
        const spot = findSpot(s.free, pc);
        if (spot) {
          s.pieces.push({ ...pc, ...spot });
          s.free = splitFree(s.free, spot);
          sheets.push(s);
        } else {
          sheets.push({ pieces: [], free: [], overflow: [pc] });
        }
      }
    });

    const usable = usableW * usableH;
    result[matKey] = {
      mat: matKey, code: board(matKey).code, name: board(matKey).fr, t: board(matKey).t,
      sheetW, sheetH,
      sheets: sheets.map((s) => {
        const used = s.pieces.reduce((a, b) => a + b.w * b.h, 0);
        return { pieces: s.pieces, used: Math.round(used), fill: Math.round((used / usable) * 100), free: s.free };
      }),
      overflow: sheets.overflow || [],
    };
  });
  return result;
}

function findSpot(frees, pc) {
  let best = null;
  for (const f of frees) {
    for (const rot of [false, true]) {
      const w = rot ? pc.h : pc.w;
      const h = rot ? pc.w : pc.h;
      if (w <= f.w + 1e-6 && h <= f.h + 1e-6) {
        const score = Math.min(f.w - w, f.h - h) - Math.abs(f.w - w);
        if (!best || score < best.score) best = { x: f.x, y: f.y, w, h, rot, score };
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
  return next.filter((f) => f.w > 15 && f.h > 15);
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
