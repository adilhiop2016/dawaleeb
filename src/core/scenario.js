/* Three prices for one wardrobe, so the client chooses a level instead of arguing about a number.
 *
 * The shop already configured the project it wants (that is scenario B). A and C are the same carcass,
 * the same doors, the same drawer bank — only the *grade* of what is bought moves: the panel at each
 * thickness, the PVC band on each piece, the hinge, and the margin the shop carries. Nothing here
 * changes a cote, because a quote a client cannot compare is not a ladder.
 *
 * The ladders are read out of the catalogue the shop already prices (`matPrice`), not hard-coded
 * dirhams: if `agglo18` costs more than `blanc18` on this machine, it stops being the economy panel.
 * When no cheaper or richer board exists at that thickness, the slot stays put and says so — a tier
 * that silently switched a 15 mm carcass to 18 mm would be quoting a different piece of furniture.
 */
import { BOARDS, board, matPrice } from './materials.js';
import { quote } from './price.js';
import { clone } from './model.js';

export const SCENARIO_KEYS = ['A', 'B', 'C'];
export const MARGIN_STEP = 5;

/* Lacquer is a door finish, not a carcass: 0,7 sheen and above is what the catalogue marks glossy.
 * Solid timber is the same story — a shop buys melamine sides and pine leaves, not a pine box. */
const isLacquer = (key) => (Number(board(key).look.sheen) || 0) >= 0.7;
const isMassif = (key) => String(board(key).code || '').startsWith('MAS');
const ROLE = {
  body: (key) => !isLacquer(key) && !isMassif(key),
  door: () => true,
  drawer: (key) => board(key).t <= 15,
  back: (key) => board(key).t <= 3,
};

const SLOTS = ['body', 'door', 'drawer', 'back'];
// Every band the cut list can ask for. A kind that does not exist in this job costs nothing:
// `edgeTypeOf` is only consulted where an edge length was actually measured.
const EDGEED_KINDS = ['door', 'drawerFront', 'side', 'upright', 'top', 'bottom', 'shelf', 'shoe', 'plinth', 'drawerSide', 'drawerBack'];

const priceOf = (p, key) => Number(matPrice(p, key)) || Number(board(key).mad) || 0;

/* Cheapest (dir < 0) or dearest (dir > 0) board that keeps the thickness the shop is already quoting
 * and is really a different board. Ties break on the code so two equal prices pick predictably. */
function stepBoard(p, slot, cur, dir) {
  const t = board(cur).t;
  const mine = Object.keys(BOARDS)
    .filter((k) => k !== cur && board(k).t === t && (ROLE[slot] || (() => true))(k))
    .sort((a, b) => (priceOf(p, a) - priceOf(p, b)) || a.localeCompare(b));
  if (!mine.length) return null;
  const want = dir < 0 ? mine[0] : mine[mine.length - 1];
  return dir < 0 ? (priceOf(p, want) < priceOf(p, cur) ? want : null)
    : (priceOf(p, want) > priceOf(p, cur) ? want : null);
}

export const SCENARIOS = {
  A: {
    ar: 'اقتصادية', fr: 'Économique',
    hint: { ar: 'أرخص لوح فكل سماكة، حرافة رفيعة، مفصلة عادية، هامش أخف', fr: 'Panneau le moins cher à chaque épaisseur, chant fin, charnière standard, marge allégée' },
    dir: -1, hingeType: 'std', edge: { panel: 4, visible: 10 }, margin: -MARGIN_STEP,
  },
  B: {
    ar: 'قياسية', fr: 'Standard',
    hint: { ar: 'نفس لي فرضتيه فالمشروع — بلا تبديل', fr: 'Le projet tel que configuré — aucun substitut' },
    dir: 0, hingeType: null, edge: null, margin: 0,
  },
  C: {
    ar: 'عليا', fr: 'Premium',
    hint: { ar: 'أغلى لوح فكل سماكة، حاف 2mm، غلق هادئ، هامش أعلى', fr: 'Panneau le plus cher à chaque épaisseur, chant 2 mm, fermeture douce, marge relevée' },
    dir: 1, hingeType: 'soft', edge: { panel: 20, visible: 20 }, margin: MARGIN_STEP,
  },
};

export function scenarioMeta(key) {
  return SCENARIOS[key] || SCENARIOS.B;
}

/* Every panel the job actually buys, global or per-module: a tier that only moved `global.mat` would
 * price a board the shop swapped out module by module. */
function boardsInUse(p) {
  const out = [];
  const cur = (p.global && p.global.mat) || {};
  SLOTS.forEach((slot) => out.push({ slot, key: cur[slot], where: 'global' }));
  (p.modules || []).forEach((m) => Object.keys(m.mat || {}).forEach((slot) => {
    if (SLOTS.includes(slot)) out.push({ slot, key: m.mat[slot], where: m.id });
  }));
  return out.filter((r) => BOARDS[r.key]);
}

/* What a tier means for this project: the panels it substitutes (each one named once, wherever it is
 * used), the bands it buys, and the slots it could not move with the thickness that froze them. */
export function scenarioPlan(p, key) {
  const s = scenarioMeta(key);
  const mat = {};
  const changes = [];
  const kept = [];
  const seen = new Set();
  const seenKept = new Set();
  boardsInUse(p).forEach(({ slot, key: from, where }) => {
    if (!s.dir) { if (where === 'global') mat[slot] = from; return; }
    const to = stepBoard(p, slot, from, s.dir);
    if (!to) {
      if (where === 'global') mat[slot] = from;
      const kk = `${slot}@${board(from).t}`;
      if (!seenKept.has(kk)) { seenKept.add(kk); kept.push({ slot, t: board(from).t }); }
      return;
    }
    const sig = `${slot}|${from}|${to}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      changes.push({ slot, from, to, mad: priceOf(p, to) - priceOf(p, from), mod: where !== 'global' });
    }
    if (where === 'global') mat[slot] = to;
  });
  const edge = s.edge ? Object.fromEntries(EDGEED_KINDS.map((k) => [k, (k === 'door' || k === 'drawerFront') ? s.edge.visible : s.edge.panel])) : null;
  return { key, ar: s.ar, fr: s.fr, hint: s.hint, mat, changes, kept, edge, hingeType: s.hingeType, dir: s.dir };
}

export function scenarioMargin(key, marginPct) {
  return Math.max(0, Math.min(80, (Number(marginPct) || 0) + scenarioMeta(key).margin));
}

/* The project a tier would actually be priced on — same substitution map the plan advertised, applied
 * to the global roles and to every module that carries its own panel. B returns the caller's object. */
export function applyScenario(p, key) {
  if (key === 'B') return p;
  const plan = scenarioPlan(p, key);
  const pick = (slot, from) => (plan.changes.find((c) => c.slot === slot && c.from === from) || {}).to || from;
  const q = clone(p);
  q.global = q.global || {};
  q.global.mat = { ...(q.global.mat || {}), ...plan.mat };
  // The thickness numbers on the form follow the panels chosen, exactly as hydrate() does it.
  q.global.panel = board(q.global.mat.body).t;
  q.global.back = board(q.global.mat.back).t;
  if (plan.hingeType) q.global.hingeType = plan.hingeType;
  if (plan.edge) q.edgeTypes = { ...(q.edgeTypes || {}), ...plan.edge };
  q.modules = (q.modules || []).map((m) => {
    if (!m || !m.mat) return m;
    const mat = { ...m.mat };
    Object.keys(mat).forEach((slot) => {
      if (SLOTS.includes(slot) && BOARDS[mat[slot]]) mat[slot] = pick(slot, mat[slot]);
    });
    return { ...m, mat };
  });
  return q;
}

/* One row per tier, priced by the same `quote()` the devis uses — no second arithmetic anywhere. */
export function compareScenarios(p, marginPct, opts = {}) {
  const rows = SCENARIO_KEYS.map((key) => {
    const plan = scenarioPlan(p, key);
    const proj = applyScenario(p, key);
    const margin = scenarioMargin(key, marginPct);
    const q = quote(proj, margin, key === 'B' && opts.plan ? { plan: opts.plan } : {});
    const m2 = (q.stats && q.stats.m2) || 0;
    return {
      key, ar: plan.ar, fr: plan.fr, hint: plan.hint, margin,
      cost: q.cost, price: q.price,
      perM2: m2 > 0 ? Math.round(q.price / m2) : 0,
      boards: q.boards.map((b) => ({ code: b.code, ar: b.ar, fr: b.fr, unit: b.unit, total: b.total, sheets: b.sheets })),
      edge: { ml: q.edge.ml, total: q.edge.total, kinds: q.edge.lines.map((l) => ({ ar: l.ar, fr: l.fr, unit: l.unit })) },
      hardware: q.hardware.map((h) => ({ key: h.key, ar: h.ar, fr: h.fr, qty: h.qty, total: h.total })),
      hwTotal: q.hardware.reduce((s, h) => s + h.total, 0),
      labor: q.labor.total,
      pieces: q.stats.pieces,
      sheets: q.boards.reduce((s, b) => s + b.sheets, 0),
      changes: plan.changes,
      kept: plan.kept,
      hinge: (proj.global && proj.global.hingeType) || 'std',
      band: plan.edge ? { door: plan.edge.door, panel: plan.edge.side } : null,
    };
  });
  const base = (rows.find((r) => r.key === 'B') || {}).price || 0;
  rows.forEach((r) => {
    r.delta = r.price - base;
    r.pct = base > 0 ? Math.round((r.delta / base) * 100) : 0;
  });
  return rows;
}

export function scenarioCsv(rows) {
  const out = [['Scenario', 'Désignation', 'Panneaux', 'Chant ml', 'Ferrures MAD', 'Cout MAD', 'Marge %', 'Prix client MAD', 'Ecart vs standard', 'MAD/m2', 'Pieces', 'Plateaux']];
  (Array.isArray(rows) ? rows : []).forEach((r) => out.push([
    r.key, r.fr, r.boards.map((b) => `${b.code} ${b.sheets}`).join(' + '), r.edge.ml, r.hwTotal,
    r.cost, r.margin, r.price, r.delta || 0, r.perM2, r.pieces, r.sheets,
  ]));
  return out;
}

const rd = (v) => String(Math.round(Number(v) || 0));

/* The sheet handed to the client: three columns, what each level buys, and the price it costs. */
export function scenarioHtml(rows, { lang = 'ar', foot = '' } = {}) {
  const nm = (o) => (lang === 'fr' ? o.fr : o.ar);
  return `<div class="scendoc">
    <table class="scen">
      <thead><tr><th>${lang === 'fr' ? 'Équipement' : 'التجهيز'}</th>
        ${rows.map((r) => `<th>${r.key} · ${nm(r)}</th>`).join('')}</tr></thead>
      <tbody>
        <tr><td>${lang === 'fr' ? 'Panneaux' : 'الألواح'}</td>
          ${rows.map((r) => `<td>${r.boards.map((b) => nm(b)).join('<br>') || '—'}</td>`).join('')}</tr>
        <tr><td>${lang === 'fr' ? 'Chants' : 'الأحزمة'}</td>
          ${rows.map((r) => `<td>${r.edge.kinds.map((e) => nm(e)).join('<br>') || '—'}</td>`).join('')}</tr>
        <tr><td>${lang === 'fr' ? 'Ferrures' : 'العتاد'}</td>
          ${rows.map((r) => `<td>${r.hardware.map((h) => `${nm(h)} ×${h.qty}`).join('<br>') || '—'}</td>`).join('')}</tr>
        <tr><td>${lang === 'fr' ? 'Main d’œuvre' : 'يد العمل'}</td>
          ${rows.map((r) => `<td>${rd(r.labor)} MAD</td>`).join('')}</tr>
        <tr><td>${lang === 'fr' ? 'Pièces / plateaux' : 'قطع / ألواح'}</td>
          ${rows.map((r) => `<td>${r.pieces} · ${r.sheets}</td>`).join('')}</tr>
        <tr class="tot"><td>${lang === 'fr' ? 'Prix client' : 'الثمن للزبون'}</td>
          ${rows.map((r) => `<td>${rd(r.price)} MAD${r.delta ? `<br><span class="mut">${r.delta > 0 ? '+' : '−'}${rd(Math.abs(r.delta))} (${r.pct > 0 ? '+' : ''}${r.pct}%)</span>` : ''}</td>`).join('')}</tr>
      </tbody>
    </table>
    ${foot ? `<div class="foot">${foot}</div>` : ''}
  </div>`;
}
