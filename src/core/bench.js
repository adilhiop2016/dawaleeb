/* The week, one board at a time, on the wall above the saw.
 *
 * `week.js` answers the buying question (how many boards, how much saved) and the printed sheet answers
 * the planning question (what is on each board). Neither answers what the operator asks with sawdust in
 * the air: *this board — cut it, and what is left of the week?* So this module re-cuts the same plan into
 * a sequence: one entry per physical panel, in the order the nesting laid them out, with the pieces it
 * carries and the devis they belong to.
 *
 * It is deliberately a **view of `weekPlan()`**, never a second nesting. A bench screen that repacked the
 * pieces would disagree with the printed plan, and a disagreement at the saw is a ruined panel. Nothing
 * here touches the DOM or storage: `benchSig` is what the caller keys its tick marks on, so progress
 * belongs to the week that produced it and dies with it.
 */
import { board } from './materials.js';
import { cote } from './week.js';

const placed = (m) => [...(m.sheets || []), ...(m.rems || [])];

/* One row per panel the saw will meet. `sheet` keeps the number the printed plan uses (per material, so
 * «لوح 3 · MEL-18» means the same thing on paper and on the wall), `n` is the position in the week. */
export function benchBoards(plan) {
  const out = [];
  ((plan && plan.mats) || []).forEach((m) => {
    const look = (board(m.mat) || {}).look || {};
    placed(m.plan || {}).forEach((sh, i) => {
      const rem = !!sh.rem;
      out.push({
        key: `${m.mat}|${i}`,
        n: out.length + 1,
        sheet: i + 1,
        mat: m.mat,
        code: m.code,
        name: m.name,
        ar: m.ar || m.name,
        t: m.t,
        W: rem ? sh.w : m.sheetW,
        H: rem ? sh.h : m.sheetH,
        rem,
        fill: sh.fill,
        grainAxis: rem ? null : m.grainAxis,
        base: look.base || '#e8e0d2',
        dark: look.dark || '#8a6a3a',
        ink: look.kind === 'solid' ? '#1d1d1f' : (look.vein || '#4a3a24'),
        pieces: (sh.pieces || []).map((pc, k) => ({
          ...pc,
          idx: k + 1,
          job: pc.job || '—',
          label: pc.ar || pc.fr || pc.ref || '',
        })),
      });
    });
  });
  return out;
}

/* The signature is the shape of the week, not its timestamps: adding a devis, moving a cote or switching
 * the grain rule all change it, while re-running the same selection does not. Progress ticks are only
 * carried over while it matches — a stale ✓ on a board that no longer exists is worse than no ✓. */
export function benchSig(plan) {
  if (!plan || !plan.totals) return '';
  const jobs = (plan.jobs || []).map((j) => `${j.id || j.tag}:${j.pieces}`).join(',');
  const mats = (plan.mats || []).map((m) => `${m.code}/${m.t}:${m.sheets}:${m.pieces}`).join(',');
  // The grain rule re-lays every panel, so a tick earned with the fil followed does not belong to the week
  // cut with it free — the boards mean different pieces even when the counts happen to match.
  return `${plan.grain === false ? 'libre' : 'fil'}|${jobs}|${mats}`;
}

/* Which boards belong to which devis, so the operator can sort the offcuts back into the right pile
 * before the edges go on — the same reason the printed plan tags every piece. */
export function benchJobs(b) {
  const seen = {};
  (b && b.pieces || []).forEach((pc) => { seen[pc.job] = (seen[pc.job] || 0) + 1; });
  return Object.entries(seen).map(([tag, n]) => ({ tag, n })).sort((x, y) => (y.n - x.n) || x.tag.localeCompare(y.tag));
}

/* `done` is a Set, an array of keys or an object of truthy keys — the caller keeps whatever is cheapest. */
export function benchStats(boards, done) {
  const has = (k) => (!done ? false
    : done instanceof Set ? done.has(k)
      : Array.isArray(done) ? done.includes(k)
        : !!done[k]);
  const list = boards || [];
  let pieces = 0;
  let piecesCut = 0;
  const mats = {};
  list.forEach((b) => {
    const on = has(b.key);
    pieces += b.pieces.length;
    if (on) piecesCut += b.pieces.length;
    const m = (mats[b.code] = mats[b.code] || { code: b.code, name: b.name, total: 0, cut: 0, pieces: 0 });
    m.total += 1;
    m.pieces += b.pieces.length;
    if (on) m.cut += 1;
  });
  const cut = list.filter((b) => has(b.key)).length;
  return {
    total: list.length,
    cut,
    left: list.length - cut,
    pieces,
    piecesCut,
    piecesLeft: pieces - piecesCut,
    mats: Object.values(mats).sort((a, b) => (b.total - a.total) || a.code.localeCompare(b.code)),
    next: list.find((b) => !has(b.key)) || null,
  };
}

/* The biggest piece still on the board: said out loud, it is the number that decides whether the panel
 * goes on the table flat or turned, and it is the one thing worth reading from three metres. */
export function benchBiggest(b) {
  return ((b && b.pieces) || []).reduce((best, pc) => (!best || pc.w * pc.h > best.w * best.h ? pc : best), null);
}

/* Pieces are drawn in centimetres, so a label size is a property of the panel, not of the screen: the same
 * 244 cm board has to stay readable on a 55" TV and on a laptop. The size is a fraction of the smallest
 * side, clamped — a 30 × 40 cm drawer front cannot carry a sentence, and a 240 cm door does not need one. */
export function benchFit(b, ratio = 0.3) {
  const pieces = (b && b.pieces) || [];
  if (!pieces.length) return 0;
  const smallest = pieces.reduce((m, pc) => Math.min(m, Math.min(pc.w, pc.h)), Infinity);
  return Math.max(2.2, Math.min(6.4, Math.round(smallest * ratio * 100) / 100));
}

// Rough advance of the semibold sans the wall is drawn with, in cm per character per cm of size.
const ADVANCE = 0.62;

/* The cotes of one piece, sized to the room that piece actually has.
 *
 * A label spilling over its neighbour is worse than no label: at the saw it reads as a cote of the wrong
 * part. So the line is laid flat when it fits, turned along the length when only the length can hold it
 * (which is how a 28 cm strip is read anyway), and dropped below a size nobody can see from three metres.
 * The cotes are the drawn ones plus ↻, exactly as the printed slip writes them. */
export function benchLabel(pc, opts = {}) {
  if (!pc) return null;
  const fs = Number(opts.size) || 0;
  if (!fs) return null;
  const w = Number(pc.w) || 0;
  const h = Number(pc.h) || 0;
  const head = pc.idx ? `${pc.idx} · ` : '';
  const text = opts.text || `${head}${cote(w)}×${cote(h)}${pc.rot ? ' ↻' : ''}`;
  const floor = opts.floor ?? Math.max(1.6, fs * 0.5);
  if (w <= 0 || h <= 0) return null;
  const need = text.length * ADVANCE * fs;
  if (need <= w * 0.94) return { text, size: fs, turn: 0 };
  if (need <= h * 0.94) return { text, size: fs, turn: -90 };
  const long = Math.max(w, h);
  const shrunk = (long * 0.94) / (text.length * ADVANCE);
  if (shrunk < floor) return null;
  return { text, size: Math.round(shrunk * 100) / 100, turn: -90 };
}
