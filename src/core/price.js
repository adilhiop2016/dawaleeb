import { cutList, hardware, fmt, EDGE_TYPES, EDGE_DEFAULT, EDGE_LABELS } from './geometry.js';
import { board, matPrice } from './materials.js';
import { nestFor } from './nest.js';

const r1 = (n) => Math.round(n * 10) / 10;

// Slide price depends on the pair length. Older saved projects keep a single number;
// a length missing from the table falls back to the nearest longer one (or the last).
export function slidePrice(M, len) {
  const t = M?.slide?.mad;
  if (typeof t === 'number') return Number(t) || 0;
  if (!t) return 0;
  if (t[len] != null && t[len] !== '') return Number(t[len]) || 0;
  const keys = Object.keys(t).map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!keys.length) return 0;
  const near = keys.find((k) => k >= len) ?? keys[keys.length - 1];
  return Number(t[near]) || 0;
}

export function quote(p, marginPct = 25, opts = {}) {
  const { panels, stats } = cutList(p);
  const M = p.materials;
  const bySheet = opts.bySheet ?? p.global?.buySheets !== false;
  const stock = Array.isArray(p.stock) ? p.stock.filter((s) => s && s.mat) : [];
  const packed = bySheet ? opts.plan || nestFor(p, panels, { stock }) : null;
  // A second, stock-free run is the only honest way to say how many plates the pool avoided.
  const bare = bySheet && stock.length ? nestFor(p, panels) : null;

  const boardLines = Object.values(stats.byMat)
    .sort((a, b) => b.m2 - a.m2)
    .map((v) => {
      const b = board(v.mat);
      const unit = matPrice(p, v.mat);
      const plan = packed && packed[v.mat];
      const sheets = plan ? plan.sheets.length : 0;
      const sheetM2 = plan ? r1((plan.sheetW * plan.sheetH) / 10000) : 0;
      const oversize = plan ? r1(plan.overflow.reduce((a, x) => a + x.w * x.h, 0) / 10000) : 0;
      const reuseM2 = plan ? plan.reuseM2 : 0;
      const saved = plan && bare && bare[v.mat] ? Math.max(0, bare[v.mat].sheets.length - sheets) : 0;
      const billed = bySheet ? r1(sheets * sheetM2 + oversize) : v.m2;
      return {
        mat: v.mat, code: b.code, t: v.t,
        ar: b.ar, fr: b.fr,
        m2: v.m2, count: v.count, sheets, sheetM2, oversize, reuseM2, saved, billed,
        qty: bySheet
          ? `${sheets} × ${fmt(sheetM2)} m²${oversize ? ` + ${fmt(oversize)} m²` : ''}`
          : `${fmt(v.m2)} m² · ${v.count} pc`,
        unit, total: Math.round(billed * unit),
      };
    });
  const wasteM2 = r1(boardLines.reduce((s, v) => s + Math.max(0, v.billed - v.m2 + v.reuseM2), 0));
  const reuseM2 = r1(boardLines.reduce((s, v) => s + v.reuseM2, 0));
  const savedSheets = boardLines.reduce((s, v) => s + v.saved, 0);
  const savedMAD = boardLines.reduce((s, v) => s + Math.round(v.saved * v.sheetM2 * v.unit), 0);

  // Chant is billed by band: the 2 mm of a door leaf and the 0,4 of a reserve plateau are
  // not bought at the same price, and the atelier chooses the band per piece kind.
  const edgeLines = EDGE_TYPES.map((ty) => {
    const ml = stats.mlByType[ty] || 0;
    if (!(ml > 0)) return null;
    const lbl = EDGE_LABELS[ty];
    const unit = Number(M.edge[lbl.price]) || (ty === EDGE_DEFAULT ? Number(M.edge.mad_ml) || 0 : 0);
    return { type: ty, ar: lbl.ar, fr: lbl.fr, ml, unit, total: Math.round(ml * unit) };
  }).filter(Boolean);
  const edgeTotal = edgeLines.reduce((s, e) => s + e.total, 0);
  const hw = hardware(p).map((h) => {
    const m = M[h.key];
    const sized = h.len != null;
    const unit = sized ? slidePrice(M, h.len) : ((h.perMl ? m?.mad_ml : m?.mad) ?? 0);
    return {
      key: h.key, len: h.len, ar: sized ? h.ar : (m?.ar ?? h.ar), fr: sized ? h.fr : (m?.fr ?? h.fr), qty: h.qty,
      unitLabel: h.perMl ? 'ml' : 'pc',
      unit, total: Math.round(unit * h.qty),
    };
  });
  const labor = Math.round(stats.m2 * M.labor_m2.mad);
  const subtotal = boardLines.reduce((s, v) => s + v.total, 0) + edgeTotal + hw.reduce((s, v) => s + v.total, 0) + labor;
  const margin = Math.round((subtotal * marginPct) / 100);

  return {
    boards: boardLines,
    bySheet,
    wasteM2,
    reuseM2,
    savedSheets,
    savedMAD,
    edge: {
      ar: M.edge.ar, fr: M.edge.fr, qty: `${fmt(stats.ml)} ml`, ml: stats.ml,
      // One band only: the classic single line. Mixed: the devis prints q.edge.lines instead.
      // Effective MAD/ml over all bands: one band shows its own price, a mix shows the average
      // the client is actually paying, and q.edge.lines carries the split.
      unit: stats.ml > 0 ? Math.round((edgeTotal / stats.ml) * 10) / 10 : 0,
      total: edgeTotal,
      lines: edgeLines,
    },
    hardware: hw,
    labor: { ar: M.labor_m2.ar, fr: M.labor_m2.fr, qty: `${fmt(stats.m2)} m²`, unit: M.labor_m2.mad, total: labor },
    stats,
    cost: subtotal,
    marginPct,
    margin,
    price: subtotal + margin,
  };
}

// One line per purchase, in the order the quote shows them, ready for the supplier sheet.
export function hardwareRows(p, q = quote(p)) {
  const rows = [['Article', 'Désignation', 'Désignation AR', 'Longueur cm', 'Unité', 'Quantité', 'Prix MAD', 'Total MAD']];
  q.hardware.forEach((h) => rows.push([h.key, h.fr, h.ar, h.len ?? '', h.unitLabel, h.qty, h.unit, h.total]));
  q.edge.lines.forEach((e) => rows.push(['edge', e.fr, e.ar, '', 'ml', e.ml, e.unit, e.total]));
  rows.push(['labor', q.labor.fr, q.labor.ar, '', 'm2', q.labor.qty.replace(/[^\d.,]/g, ''), q.labor.unit, q.labor.total]);
  rows.push(['TOTAL', 'Ferrures et façonnage', 'العتاد والتجهيز', '', '', '', '', q.hardware.reduce((s, h) => s + h.total, 0) + q.edge.total + q.labor.total]);
  return rows;
}

// `acompte` is what the shop ASKS for; `payments` is what the client actually brought. Once a payment
// is recorded the balance follows the money, not the percentage — otherwise a devis reprinted after a
// second cheque still claims the deposit was never paid.
export function invoice(q, { tvaPct = 0, acomptePct = 0, payments = [] } = {}) {
  const r = (n) => Math.round(n);
  const ht = q.price;
  const tva = r((ht * tvaPct) / 100);
  const ttc = ht + tva;
  const acompte = r((ttc * acomptePct) / 100);
  const rows = Array.isArray(payments) ? payments : [];
  const paid = rows.reduce((s, p) => s + (Number(String(p && p.amount).replace(',', '.')) || 0), 0);
  const due = paid > 0 ? paid : acompte;
  return {
    ht, tvaPct, tva, ttc, acomptePct, acompte,
    payments: rows, paid, due, recorded: paid > 0, reste: ttc - due,
  };
}
