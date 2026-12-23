import { cutList, hardware } from './geometry.js';

export function quote(p, marginPct = 25) {
  const { panels, stats } = cutList(p);
  const M = p.materials;
  const priceFor = (t) => (t >= 18 ? M.panel18.mad_m2 : t >= 15 ? M.panel15.mad_m2 : M.panel3.mad_m2);

  const boardLines = Object.values(stats.byT).map((v) => ({
    ar: v.t >= 18 ? 'لوح 18mm' : v.t >= 15 ? 'لوح 15mm' : 'ظهر 3mm',
    fr: v.t >= 18 ? 'Panneau 18 mm' : v.t >= 15 ? 'Panneau 15 mm' : 'Fond 3 mm',
    qty: `${v.m2} m²`,
    unit: priceFor(v.t),
    total: Math.round(v.m2 * priceFor(v.t)),
  }));

  const edgeTotal = Math.round(stats.ml * M.edge.mad_ml);
  const hw = hardware(p).map((h) => {
    const unit = M[h.key]?.mad ?? 0;
    return { ar: M[h.key]?.ar ?? h.ar, fr: M[h.key]?.fr ?? h.fr, qty: h.qty, unit, total: Math.round(unit * h.qty) };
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
