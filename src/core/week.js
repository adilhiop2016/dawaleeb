/* One week on the saw: three devis cut as one job.
 *
 * The shop does not open a board for a door and another for a shelf of the same client — it
 * empties the week's order book onto the nesting table. Batching is where the money hides: a
 * 240 cm door leaves a 40 × 183 strip that a drawer front of another job eats. This module answers
 * the only two questions a weekly plan has: how many boards does the week buy, and how many did
 * gathering the jobs save against cutting each devis alone.
 *
 * Deliberately NOT counted here: the offcut pool. `nest()` consumes a declared stock without
 * remembering which job took which rectangle, so sharing the pool across devis would let two jobs
 * spend the same chute. Each project keeps its own `♻ m² évités` figure; the week compares boards
 * only, and says so on the sheet.
 */
import { cutList, fmt } from './geometry.js';
import { nest } from './nest.js';
import { board, sheetOf } from './materials.js';
import { hydrate } from './model.js';

// A devis is named by its reference when it has one, otherwise by its title: the slip stapled to a
// board must tell the cutter which job a piece belongs to.
export function jobTag(p, fallback = '') {
  const m = (p && p.meta) || {};
  return String(m.ref || m.name || fallback || '—').trim().slice(0, 24);
}

// A project only overrides the formats it touched, so the sizes it nests on are rebuilt per job.
function ownSizes(p, mats) {
  const over = (p && p.matSheets) || {};
  return Object.fromEntries(Object.keys(mats || {}).map((k) => [k, sheetOf(k, over)]));
}

/* Which board the week is cut on, per material.
 *
 * A format nobody stocks would be a lie, so the choice is always one of the formats the selected
 * jobs actually declared: the one the most jobs use, the bigger sheet winning a tie. A job whose own
 * format lost the vote is reported (`mixed`): its pieces may then overflow, which is the honest
 * answer about cutting a 240 cm door on a 244 × 122 MDF sheet, not a rounding error.
 */
export function weekSizes(jobs) {
  const votes = {};
  jobs.forEach((j) => {
    const over = (j.project && j.project.matSheets) || {};
    Object.keys(j.byMat).forEach((mat) => {
      const s = sheetOf(mat, over);
      const k = `${s.W}x${s.H}`;
      const v = (votes[mat] = votes[mat] || {});
      if (!v[k]) v[k] = { W: s.W, H: s.H, n: 0, area: s.W * s.H, week: false };
      v[k].n += 1;
    });
  });
  const sizes = {};
  const formats = {};
  Object.entries(votes).forEach(([mat, byFormat]) => {
    const list = Object.values(byFormat).sort((a, b) => (b.n - a.n) || (b.area - a.area));
    list[0].week = true;
    sizes[mat] = { W: list[0].W, H: list[0].H };
    formats[mat] = list;
  });
  return { sizes, formats };
}

const cells = (m) => (m ? m.sheets.length + m.rems.length : 0);
const placed = (m) => [...m.sheets, ...m.rems];

export function weekPlan(records, ids = null, opts = {}) {
  const picked = (records || []).filter((r) => r && r.data && (!ids || !ids.length || ids.includes(r.id)));
  const grain = opts.grain !== false;

  const jobs = picked.map((r) => {
    const project = hydrate(r.data);
    const tag = jobTag(project, r.id);
    const { panels } = cutList(project);
    const byMat = {};
    panels.forEach((pv) => {
      const k = pv.mat || String(pv.t);
      byMat[k] = (byMat[k] || 0) + pv.qty;
    });
    // The baseline this job would buy on its own sheet, on its own format, pool aside.
    const alone = nest(panels, { sizes: ownSizes(project, byMat), grain });
    const aloneByMat = {};
    Object.keys(alone).forEach((k) => { aloneByMat[k] = cells(alone[k]); });
    return {
      id: r.id,
      tag,
      ref: String(project.meta.ref || ''),
      name: String(project.meta.name || r.name || ''),
      client: String(project.meta.client || ''),
      project,
      panels: panels.map((pv) => ({ ...pv, job: tag })),
      byMat,
      aloneByMat,
      pieces: panels.reduce((s, pv) => s + pv.qty, 0),
      m2: Math.round(panels.reduce((s, pv) => s + (pv.w / 100) * (pv.h / 100) * pv.qty, 0) * 10) / 10,
      aloneSheets: Object.values(aloneByMat).reduce((a, b) => a + b, 0),
    };
  });

  const { sizes, formats } = weekSizes(jobs);
  const batch = nest(jobs.flatMap((j) => j.panels), { sizes, grain });

  const mats = Object.entries(batch).map(([mat, m]) => {
    const b = board(mat);
    const area = (m.sheetW * m.sheetH) / 10000;
    const sheets = cells(m);
    const alone = jobs.reduce((s, j) => s + (j.aloneByMat[mat] || 0), 0);
    const jobsIn = new Set();
    placed(m).forEach((s) => s.pieces.forEach((pc) => pc.job && jobsIn.add(pc.job)));
    const usedM2 = placed(m).reduce((a, s) => a + (s.used || 0), 0) / 10000;
    return {
      mat,
      code: m.code,
      name: m.name,
      ar: b.ar || m.name,
      t: m.t,
      sheetW: m.sheetW,
      sheetH: m.sheetH,
      formats: formats[mat] || [],
      mixed: (formats[mat] || []).some((f) => !f.week),
      pieces: placed(m).reduce((a, s) => a + s.pieces.length, 0),
      jobs: jobsIn.size,
      sheets,
      alone,
      saved: alone - sheets,
      savedM2: Math.round((alone - sheets) * area * 10) / 10,
      savedMad: Math.round((alone - sheets) * area * (b.mad || 0)),
      fill: sheets ? Math.round((usedM2 / (sheets * area)) * 100) : 0,
      wasteM2: Math.round((sheets * area - usedM2) * 10) / 10,
      turns: m.turns,
      grainAxis: m.grainAxis,
      overflow: m.overflow,
      plan: m,
    };
  }).sort((a, b2) => (b2.sheets - a.sheets) || String(a.code).localeCompare(String(b2.code)));

  return {
    grain,
    jobs: jobs.map(({ panels, project, byMat, aloneByMat, ...rest }) => rest),
    mats,
    totals: {
      jobs: jobs.length,
      pieces: mats.reduce((s, m) => s + m.pieces, 0),
      sheets: mats.reduce((s, m) => s + m.sheets, 0),
      alone: mats.reduce((s, m) => s + m.alone, 0),
      saved: mats.reduce((s, m) => s + m.saved, 0),
      savedMad: mats.reduce((s, m) => s + m.savedMad, 0),
      m2: Math.round(mats.reduce((s, m) => s + m.sheets * (m.sheetW * m.sheetH) / 10000, 0) * 10) / 10,
      overflow: mats.reduce((s, m) => s + m.overflow.length, 0),
    },
  };
}

/* The bench list: one row per board of the week, with the pieces it carries tagged by devis, so the
 * offcuts can be sorted back into the right job pile before the edges go on. */
// The drawings write cotes with a comma (230,3); a slip reading 230.3 beside them looks like another
// unit. Whole centimetres stay whole — nobody tells a cutter to trim 240,0.
export const cote = (v) => {
  const r = Math.round(Number(v) * 10) / 10;
  return Number.isInteger(r) ? String(r) : fmt(r);
};

export function weekSheets(plan) {
  const out = [];
  plan.mats.forEach((m) => {
    placed(m.plan).forEach((s, i) => {
      out.push({
        mat: m.mat,
        code: m.code,
        sheet: i + 1,
        fromRem: !!s.rem,
        fill: s.fill,
        pieces: s.pieces.map((pc) => `${pc.job} · ${pc.ar || pc.fr || pc.ref} ${cote(pc.w)}×${cote(pc.h)}${pc.rot ? ' ↻' : ''}${pc.broke ? ' ⚠' : ''}`),
      });
    });
  });
  return out;
}

export function weekCsv(plan) {
  const rows = [['Matiere', 'Code', 'Epaisseur mm', 'Format cm', 'Feuilles semaine', 'Feuilles par job', 'Economie feuilles', 'Economie MAD', 'Pieces', 'Jobs', 'Remplissage %', 'Chutes m2', 'Hors-format']];
  plan.mats.forEach((m) => rows.push([
    m.name, m.code, m.t, `${m.sheetW} x ${m.sheetH}`, m.sheets, m.alone, m.saved, m.savedMad,
    m.pieces, m.jobs, m.fill, m.wasteM2, m.overflow.length,
  ]));
  rows.push(['TOTAL', '', '', '', plan.totals.sheets, plan.totals.alone, plan.totals.saved, plan.totals.savedMad,
    plan.totals.pieces, plan.totals.jobs, '', '', plan.totals.overflow]);
  rows.push([]);
  rows.push(['Job', 'Reference', 'Client', 'Pieces', 'm2 nets', 'Feuilles seul']);
  plan.jobs.forEach((j) => rows.push([j.name, j.ref, j.client, j.pieces, j.m2, j.aloneSheets]));
  rows.push([]);
  rows.push(['Feuille', 'Matiere', 'Code', 'Provenance', 'Remplissage %', 'Pieces']);
  weekSheets(plan).forEach((s) => rows.push([s.sheet, s.code, s.code, s.fromRem ? 'refuse' : 'plateau neuf', s.fill, s.pieces.join(' | ')]));
  return rows;
}
