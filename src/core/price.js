import { cutList, hardware } from './geometry.js';
import { board, matPrice } from './materials.js';

export function quote(p, marginPct = 25) {
  const { panels, stats } = cutList(p);
  const M = p.materials;

  const boardLines = Object.values(stats.byMat)
    .sort((a, b) => b.m2 - a.m2)
    .map((v) => {
      const b = board(v.mat);
      const unit = matPrice(p, v.mat);
      return {
        mat: v.mat, code: b.code, t: v.t,
        ar: b.ar, fr: b.fr,
        qty: `${v.m2} m² · ${v.count} pc`,
        unit, total: Math.round(v.m2 * unit),
      };
    });

  const edgeTotal = Math.round(stats.ml * M.edge.mad_ml);
  const hw = hardware(p).map((h) => {
    const m = M[h.key];
    const unit = (h.perMl ? m?.mad_ml : m?.mad) ?? 0;
    return {
      key: h.key, ar: m?.ar ?? h.ar, fr: m?.fr ?? h.fr, qty: h.qty,
      unitLabel: h.perMl ? 'ml' : 'pc',
      unit, total: Math.round(unit * h.qty),
    };
  });
  const labor = Math.round(stats.m2 * M.labor_m2.mad);
  const subtotal = boardLines.reduce((s, v) => s + v.total, 0) + edgeTotal + hw.reduce((s, v) => s + v.total, 0) + labor;
  const margin = Math.round((subtotal * marginPct) / 100);

  return {
    boards: boardLines,
    edge: { ar: M.edge.ar, fr: M.edge.fr, qty: `${stats.ml} ml`, unit: M.edge.mad_ml, total: edgeTotal },
    hardware: hw,
    labor: { ar: M.labor_m2.ar, fr: M.labor_m2.fr, qty: `${stats.m2} m²`, unit: M.labor_m2.mad, total: labor },
    stats,
    cost: subtotal,
    marginPct,
    margin,
    price: subtotal + margin,
  };
}

export function invoice(q, { tvaPct = 0, acomptePct = 0 } = {}) {
  const r = (n) => Math.round(n);
  const ht = q.price;
  const tva = r((ht * tvaPct) / 100);
  const ttc = ht + tva;
  const acompte = r((ttc * acomptePct) / 100);
  return { ht, tvaPct, tva, ttc, acomptePct, acompte, reste: ttc - acompte };
}
