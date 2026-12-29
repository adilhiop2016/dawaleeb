const r1 = (n) => Math.round(n * 10) / 10;
// global.panel / global.back and every board thickness come from the catalogue in
// MILLIMETRES; every dimension the engine moves around is in CENTIMETRES. Convert once.
export const cm = (mm) => mm / 10;
// The shop writes a comma. One formatter for every printed number — cotes, devis, nomenclature —
// so a sheet never shows "17,3 m²" beside "5.8 m²" and lets the reader doubt which figure is metric.
export const fmt = (n) => r1(n).toFixed(1).replace('.', ',');
// A room is spoken of in metres — "3,60 sous plafond" — while every board stays in centimetres. Same
// decimal comma, two decimals, so the plan never writes 3.60 beside a cote that reads 360,0.
export const fmtM = (n) => (r1(n) / 100).toFixed(2).replace('.', ',');
export const BACK_RECESS = 1; // 10 mm de recouvrement du fond : plateau = P − 1
export const BACK_REVEAL = 2; // 20 mm au total, en haut et en bas du fond de caisse
export const FRONT_REVEAL = 0.3; // jeu de 3 mm entre deux façades / recouvrement de porte
export const DRAWER_CLEAR = 10; // un tiroir laisse 10 cm libres au fond de la colonne
const DRAWER_GAP = 0.6;
const DRAWER_BOX = 8; // la façade dépasse la caisse du tiroir de 8 cm
const SLIDE_OVERLAP = 6;
const clone = (o) => JSON.parse(JSON.stringify(o));

import { BOARDS, board, resolveMat, isGrained, isGlass, EDGE_TYPES, EDGE_DEFAULT, EDGE_LABELS } from './materials.js';

// A drawer row's h is the whole bank; each front shares it with reveals.
export function drawerFrontH(r) {
  const q = Math.max(1, r.qty || 1);
  return r1(Math.max(5, (r.h - FRONT_REVEAL - (q - 1) * DRAWER_GAP) / q));
}

// The whole drawer box, in centimetres: the cut list, the quote and the drawing all read this.
// r.depth overrides the default (10 cm less than the column), r.bottom picks 'back' (3 mm rainuré)
// or 'panel' (the fond reprend le panneau de tiroir). mats.sideT is a catalogue thickness in mm.
export function drawerBox(g, m, r, mats = {}) {
  const sideT = cm(mats.sideT || 15);
  const fh = drawerFrontH(r);
  const fw = r1(m.outerW - 2 * FRONT_REVEAL);
  const depth = r1(Math.min(g.P - BACK_RECESS, Math.max(12, Number(r.depth) || g.P - DRAWER_CLEAR)));
  const sideH = r1(Math.max(6, fh - DRAWER_BOX));
  const innerW = r1(fw - 2 * sideT);
  const solid = r.bottom === 'panel';
  return { fh, fw, depth, sideH, innerW, sideT, solid, bottomW: innerW, bottomD: r1(depth - (solid ? 2 : 1)) };
}

export function drawerStack(r) {
  const q = Math.max(1, r.qty || 1);
  const fh = drawerFrontH(r);
  return Array.from({ length: q }, (_, k) => {
    const y1 = r1(r.y1 - FRONT_REVEAL / 2 - k * (fh + DRAWER_GAP));
    return { y0: r1(y1 - fh), y1, h: fh };
  });
}

export function normalize(p) {
  const g = p.global;
  if (g.mat) {
    g.panel = board(resolveMat(p, null, 'body')).t;
    g.back = board(resolveMat(p, null, 'back')).t;
  }
  const t = cm(g.panel);
  const n = p.modules.length;
  const availW = g.L - t * (n + 1);
  const wantW = p.modules.reduce((s, m) => s + m.w, 0) || 1;
  p.modules.forEach((m) => {
    m.w = r1((m.w / wantW) * availW);
  });
  const drift = r1(availW - p.modules.reduce((s, m) => s + m.w, 0));
  if (p.modules.length) p.modules[0].w = r1(p.modules[0].w + drift);

  const clearH = g.H - g.plinth - 2 * t;
  p.modules.forEach((m) => {
    const k = m.rows.length;
    if (!k) return;
    const sumH = m.rows.reduce((s, r) => s + r.h, 0);
    const need = sumH + (k - 1) * t;
    const flex = m.rows.find((r) => r.id === p.flexRow);
    if (flex) flex.h = r1(Math.max(12, flex.h + (clearH - need)));
    else m.rows.forEach((r) => (r.h = r1((r.h * (clearH - (k - 1) * t)) / sumH)));
    const drift = r1(clearH - (m.rows.reduce((s, r) => s + r.h, 0) + (k - 1) * t));
    const last = m.rows.at(-1);
    last.h = r1(Math.max(12, last.h + drift));
  });
  return p;
}

export function buildLayout(p) {
  const q = normalize(clone(p));
  const g = q.global;
  const tc = cm(g.panel);
  let x = tc;
  const mods = [];
  q.modules.forEach((m, i) => {
    const x0 = x;
    const x1 = x + m.w;
    let y = g.H - tc;
    const rows = m.rows.map((r) => {
      const y1 = y;
      const y0 = y - r.h;
      y = y0 - tc;
      return { ...r, y0: r1(y0), y1: r1(y1) };
    });
    mods.push({ id: m.id, idx: i, x0: r1(x0), x1: r1(x1), w: m.w, outerW: r1(m.w + tc), doors: m.doors, rows });
    x = x1 + tc;
  });
  return { g, t: g.panel, tc, mods, rightEdge: r1(x) };
}

/* The room the carcass stands in, or null when the client has not drawn one. The wardrobe keeps its
 * own coordinates (x from 0, depth 0..P) and the room is placed around it: `off` is the gap from the
 * left wall to the carcass, and the back wall sits just behind the fond. Every figure is clamped to
 * something a flat actually has, because the plan and the render both read this and a 40 cm wall or a
 * room narrower than the wardrobe would swallow the drawing whole.
 *
 * A drawn flat is not always a rectangle — the shop traces an alcove, a bay, a wall that runs
 * diagonally to the corner — so `room.corners` is a ring of points and `segs` are its wall centre
 * lines. `x0/x1/zBack/zFront` remain the **bounding box** of that ring, because a floor, a ceiling and
 * a light rig can only be boxes; a ring that would put a corner inside the carcass has that corner
 * pushed out to the nearest face, since plaster through a wardrobe is not a room. */
export function roomOf(p, g) {
  const r = p && p.room;
  if (!r || !r.on) return null;
  const lim = (v, d, a, b) => r1(Math.min(b, Math.max(a, Number(v) || d)));
  const wall = lim(r.wall, 12, 4, 40);
  const off = lim(r.off, 0, 0, 400);
  const L = lim(r.L, 360, off + g.L + 10, 1200);
  const D = lim(r.D, 340, g.P + 20, 1200);
  const H = lim(r.H, 250, g.H, 400);
  const raw = Array.isArray(r.corners) ? r.corners.filter((c) => Array.isArray(c) && c.length >= 2) : [];
  // The keep-out band is the carcass plus the gap a door and a person need in front of it.
  const kx0 = -5;
  const kx1 = g.L + 5;
  const kz0 = -15;
  const kz1 = g.P + 5;
  const keep = (x, z) => {
    if (!(x > kx0 && x < kx1 && z > kz0 && z < kz1)) return [r1(x), r1(z)];
    const near = [[Math.abs(x - kx0), kx0, 'x'], [Math.abs(kx1 - x), kx1, 'x'],
      [Math.abs(z - kz0), kz0, 'z'], [Math.abs(kz1 - z), kz1, 'z']].sort((a, b) => a[0] - b[0])[0];
    return near[2] === 'x' ? [r1(near[1]), r1(z)] : [r1(x), r1(near[1])];
  };
  /* A traced corner stops where a flat stops being drawable: two metres and a half of floor in front of
   * the fond is the deepest room the plan and the editor both show whole, so a handle can never be
   * dragged out of the figure and left unreachable. Unlike a typed field, a corner at zero means the
   * door plane, not an empty box, so it is kept rather than replaced by the default. */
  const at = (v, d, a, b) => {
    const n = Number(v);
    return r1(Math.min(b, Math.max(a, Number.isFinite(n) ? n : d)));
  };
  const poly = raw.length >= 3
    ? raw.map((c) => keep(at(c[0], 0, -260, g.L + 260), at(c[1], g.P, g.P - 260, g.P + 40)))
    : null;
  // The box feeds the floor, the ceiling and the light rig, so a traced ring is widened until it holds
  // the whole carcass. The ring is left as drawn: a wall laid through the wardrobe reads wrong in the
  // figure, and the shop is the one who sees it.
  let x0 = poly ? Math.min(...poly.map((c) => c[0])) : r1(-off);
  let x1 = poly ? Math.max(...poly.map((c) => c[0])) : r1(-off + L);
  let zBack = poly ? Math.max(...poly.map((c) => c[1])) : r1(g.P);
  let zFront = poly ? Math.min(...poly.map((c) => c[1])) : r1(g.P - D);
  if (poly) {
    x0 = Math.min(x0, kx0);
    x1 = Math.max(x1, kx1);
    zBack = Math.max(zBack, g.P);
    zFront = Math.min(zFront, kz0);
  }
  const segs = poly
    ? poly.map((c, i) => {
      const n = poly[(i + 1) % poly.length];
      return n[0] === c[0] && n[1] === c[1] ? null : { x0: c[0], z0: c[1], x1: n[0], z1: n[1] };
    }).filter(Boolean)
    : [
      { x0, z0: zBack, x1, z1: zBack },
      { x0, z0: zBack, x1: x0, z1: zFront },
      { x0: x1, z0: zBack, x1, z1: zFront },
    ];
  return {
    wall,
    off: r1(-x0),
    L: r1(x1 - x0),
    D: r1(zBack - zFront),
    H,
    x0: r1(x0),
    x1: r1(x1),
    zBack: r1(zBack),
    zFront: r1(zFront),
    poly,
    segs,
  };
}

export function cutList(p) {
  const L = buildLayout(p);
  const { g, t, tc, mods } = L;
  const sd = r1(g.P - BACK_RECESS);
  const out = [];
  const add = (item) => out.push({ edges: { top: false, bottom: false, left: false, right: false }, holes: 0, ...item });

  const bodyK = resolveMat(p, null, 'body');
  const backK = resolveMat(p, null, 'back');
  const drawerK = resolveMat(p, null, 'drawer');
  const td = board(drawerK).t;
  const doorOf = (m) => {
    const key = resolveMat(p, (p.modules || []).find((x) => x.id === m.id), 'door');
    return { key, t: board(key).t };
  };

  add({
    kind: 'side', fr: 'Côté', ar: 'جانب', qty: 2, w: r1(g.H - g.plinth), h: g.P, t, mat: bodyK,
    edges: { front: true }, holeNote: 'perçage 32mm', holes: 24,
  });
  mods.slice(1).forEach((m) =>
    add({
      kind: 'upright', fr: 'Montant', ar: 'عمود', qty: 1, w: r1(g.H - g.plinth), h: g.P, t, mat: bodyK,
      edges: { front: true }, holes: 24,
    })
  );
  add({
    kind: 'top', fr: 'Plateau haut', ar: 'لوح علوي', qty: 1, w: r1(g.L - 2 * tc), h: sd, t, mat: bodyK,
    edges: { front: true },
  });
  if (g.plinth > 0)
    add({
      kind: 'bottom', fr: 'Plateau bas', ar: 'لوح سفلي', qty: 1, w: r1(g.L - 2 * tc), h: sd, t, mat: bodyK,
      edges: { front: true },
    });

  mods.forEach((m) => {
    const mKey = resolveMat(p, (p.modules || []).find((x) => x.id === m.id), 'body');
    /* A row may carry its own panel, which is how «رف زجاجي 8 mm» exists without a new material role: the
     * shelf takes the board's thickness rather than the carcass's, and a pane is neither banded nor
     * drilled — no PVC metre, and no 5 mm pilot in the DXF that a saw would shatter. Every other row keeps
     * the module board and the numbers an old project was quoted with. */
    const rowPiece = (r) => {
      const key = rowBoard(p, (p.modules || []).find((x) => x.id === m.id), r);
      return isGlass(key) ? { t: board(key).t, mat: key, edges: {}, holes: 0 } : { t, mat: key, edges: { front: true }, holes: 4 };
    };
    m.rows.forEach((r, i) => {
      if (i === 0) return;
      add({
        kind: 'shelf', fr: 'Plateau', ar: 'رفّ', moduleId: m.id, qty: 1, w: r1(m.w), h: sd, ...rowPiece(r), at: r.y1,
      });
    });
    m.rows.filter((r) => r.type === 'shoe').forEach((r) =>
      add({
        kind: 'shoe', fr: 'Casier chaussure', ar: 'رفّ أحذية', moduleId: m.id, qty: 1,
        w: r1(m.w), h: r1(sd * 0.6), ...rowPiece(r), at: r.y0,
      })
    );
    add({
      kind: 'back', fr: 'Fond', ar: 'الظهر', moduleId: m.id, qty: 1, w: r1(m.outerW), h: r1(g.H - g.plinth - BACK_REVEAL),
      t: g.back, mat: resolveMat(p, (p.modules || []).find((x) => x.id === m.id), 'back'), edges: {},
    });
    if (g.plinth > 0)
      add({
        kind: 'plinth', fr: 'Socle', ar: 'قاعدة', moduleId: m.id, qty: 1, w: r1(m.outerW), h: r1(g.plinth),
        t: g.back === 3 ? td : t, mat: g.back === 3 ? drawerK : mKey, edges: { front: true },
      });
  });

  if (g.doorType === 'hinged') {
    mods.forEach((m) => {
      const [leaf] = doorLeaves(g, m);
      const dh = doorLeafH(g);
      const hinges = doorHinges(dh);
      const dk = doorOf(m);
      add({
        kind: 'door', fr: 'Porte', ar: 'باب', moduleId: m.id, qty: doorCount(g, m), w: leaf.dw, h: dh, t: dk.t, mat: dk.key,
        edges: { top: true, bottom: true, left: true, right: true }, holes: hinges * 4, hinges,
      });
    });
  } else if (g.doorType === 'sliding') {
    const dh = doorLeafH(g);
    mods.forEach((m) => {
      const leaves = doorLeaves(g, m);
      const dk = doorOf(m);
      add({
        kind: 'door', fr: 'Porte coulissante', ar: 'باب جرار', moduleId: m.id, qty: leaves.length,
        w: leaves[0].dw, h: dh, t: dk.t, mat: dk.key, edges: { top: true, bottom: true, left: true, right: true },
        note: `تداخل ${SLIDE_OVERLAP} سم بين الأبواب · recouvrement ${SLIDE_OVERLAP} cm`,
      });
    });
  }

  mods.forEach((m) =>
    m.rows.filter((r) => r.type === 'drawer').forEach((r) => {
      const q = r.qty || 1;
      const box = drawerBox(g, m, r, { sideT: td });
      const dk = doorOf(m);
      const bottom = box.solid ? { t: td, mat: drawerK } : { t: g.back, mat: backK };
      add({ kind: 'drawerFront', fr: 'Façade de tiroir', ar: 'واجهة درج', moduleId: m.id, qty: q, w: box.fw, h: box.fh, t: dk.t, mat: dk.key, edges: { top: true, bottom: true, left: true, right: true } });
      add({ kind: 'drawerSide', fr: 'Côté de tiroir', ar: 'جانب درج', moduleId: m.id, qty: q * 2, w: box.depth, h: box.sideH, t: td, mat: drawerK, edges: { top: true } });
      add({ kind: 'drawerBack', fr: 'Fond de caisse tiroir', ar: 'ظهر درج', moduleId: m.id, qty: q, w: box.innerW, h: box.sideH, t: td, mat: drawerK, edges: { top: true } });
      add({ kind: 'drawerBottom', fr: 'Fond de tiroir', ar: 'قاع درج', moduleId: m.id, qty: q, w: box.bottomW, h: box.bottomD, ...bottom, edges: box.solid ? { front: true } : {} });
    })
  );

  const panels = out.map((x) => withM2(x, edgeTypeOf(p, x.kind)));
  return { layout: L, panels, stats: panelStats(panels) };
}

// Faces the client sees, and the cut-list edge their vein must run along once mounted:
// a door hangs with the fil along its height, every plate, front and upright along its
// length. A board without a visible direction (blanc, laqué) gets none, so the packer may
// turn it freely to save a sheet.
const GRAIN_AXIS = {
  door: 'h',
  side: 'w', upright: 'w', top: 'w', bottom: 'w', shelf: 'w', shoe: 'w', drawerFront: 'w',
};

// The shop buys PVC chant by thickness, and a door is not edged like a reserve plateau:
// the atelier picks the band per piece kind (EDGE_TYPES/EDGE_LABELS live with the catalogue).
export { EDGE_TYPES, EDGE_DEFAULT, EDGE_LABELS };

export function edgeTypeOf(p, kind) {
  const v = Number(p && p.edgeTypes && p.edgeTypes[kind]);
  return EDGE_TYPES.includes(v) ? v : EDGE_DEFAULT;
}

/* The board one row is cut from: its own when the atelier picked one (a pane), the module's otherwise.
 * Exported because the cut list, the drawing and the tracer must not disagree about which shelf is glass —
 * a quote that bills a pane while the picture paints melamine is the kind of lie this app cannot carry. */
export function rowBoard(p, mod, r) {
  return r && BOARDS[r.mat] ? r.mat : resolveMat(p, mod, 'body');
}

function withM2(item, type) {
  const m2 = (item.w / 100) * (item.h / 100) * item.qty;
  const ml = edgeLength(item);
  const axis = GRAIN_AXIS[item.kind];
  return {
    ...item, m2: r1(m2), ml: r1(ml), et: ml > 0 ? type : 0,
    grain: axis && isGrained(item.mat) ? axis : null,
  };
}

function edgeLength(item) {
  const e = item.edges || {};
  let ml = 0;
  if (e.top) ml += item.h;
  if (e.bottom) ml += item.h;
  if (e.left) ml += item.w;
  if (e.right) ml += item.w;
  if (e.front) ml += item.w;
  return (ml / 100) * item.qty;
}

export function doorCount(g, m) {
  return Math.max(g.doorType === 'sliding' ? 2 : 1, m.doors || 1);
}

// Hinged leaves overlie the carcass by FRONT_REVEAL; sliding leaves are inset
// inside the column and overlap each other so no gap is left on the front.
export function doorLeafW(g, m, n = doorCount(g, m)) {
  return g.doorType === 'sliding'
    ? r1((m.outerW + (n - 1) * SLIDE_OVERLAP) / n)
    : r1((m.outerW + 2 * FRONT_REVEAL - FRONT_REVEAL * (n - 1)) / n);
}

export function doorSpan(g) {
  const yBot = g.plinth;
  const yTop = g.doorType === 'sliding' ? g.H : g.H + FRONT_REVEAL;
  return { yTop, yBot, h: r1(yTop - yBot) };
}

export function doorLeafH(g) {
  return doorSpan(g).h;
}

export function doorLeaves(g, m) {
  const n = doorCount(g, m);
  const dw = doorLeafW(g, m, n);
  if (g.doorType === 'sliding') {
    const step = dw - SLIDE_OVERLAP;
    const left = m.x0 - cm(g.panel) / 2;
    return Array.from({ length: n }, (_, k) => {
      const x0 = r1(left + k * step);
      const track = k % 2;
      return { k, x0, x1: r1(x0 + dw), dw, track, slide: true, handleX: track ? r1(x0 + 3) : r1(x0 + dw - 3) };
    });
  }
  const leaves = [];
  for (let k = 0; k < n; k++) {
    const x0 = m.x0 - cm(g.panel) / 2 - FRONT_REVEAL + k * (dw + FRONT_REVEAL);
    const hingeLeft = n === 1 ? m.hingeSide !== 'right' : k * 2 < n;
    leaves.push({ k, x0, x1: x0 + dw, dw, hingeLeft, hx: hingeLeft ? x0 : x0 + dw, dir: hingeLeft ? 1 : -1 });
  }
  return leaves;
}

export function doorSwing(leaf, thetaDeg) {
  const deg = Math.min(180, Math.max(0, Math.abs(thetaDeg)));
  const th = (deg * Math.PI) / 180;
  const hx = leaf.hx != null ? leaf.hx : leaf.hingeLeft ? leaf.x0 : leaf.x1;
  const dir = leaf.dir || (leaf.hingeLeft ? 1 : -1);
  return {
    hx,
    fx: hx + dir * leaf.dw * Math.cos(th),
    fz: -leaf.dw * Math.sin(th),
    reach: Math.abs(leaf.dw * Math.sin(th)),
    deg,
  };
}

export function doorHinges(doorH) {
  if (doorH > 240) return 4;
  if (doorH > 200) return 3;
  if (doorH > 160) return 2;
  return 2;
}

function panelStats(panels) {
  const byT = {};
  const byMat = {};
  const mlByType = {};
  const mlByKind = {};
  let m2 = 0;
  let ml = 0;
  panels.forEach((pv) => {
    const key = String(pv.t);
    byT[key] = byT[key] || { t: pv.t, m2: 0, count: 0 };
    byT[key].m2 += (pv.w / 100) * (pv.h / 100) * pv.qty;
    byT[key].count += pv.qty;
    const mk = pv.mat || 'blanc18';
    byMat[mk] = byMat[mk] || { mat: mk, t: pv.t, m2: 0, count: 0, kinds: {} };
    byMat[mk].m2 += (pv.w / 100) * (pv.h / 100) * pv.qty;
    byMat[mk].count += pv.qty;
    byMat[mk].kinds[pv.kind] = (byMat[mk].kinds[pv.kind] || 0) + pv.qty;
    m2 += (pv.w / 100) * (pv.h / 100) * pv.qty;
    ml += edgeLength(pv);
    if (pv.et) mlByType[pv.et] = (mlByType[pv.et] || 0) + edgeLength(pv);
    if (pv.ml > 0) mlByKind[pv.kind] = r1((mlByKind[pv.kind] || 0) + pv.ml);
  });
  Object.values(byT).forEach((v) => (v.m2 = r1(v.m2)));
  Object.values(byMat).forEach((v) => (v.m2 = r1(v.m2)));
  Object.keys(mlByType).forEach((k) => (mlByType[k] = r1(mlByType[k])));
  return {
    byT, byMat, mlByType, mlByKind,
    m2: r1(m2), ml: r1(ml), pieces: panels.reduce((s, v) => s + v.qty, 0),
  };
}

// The prancha states what the piece IS before it shows how it is cut: the overall dimensions, how
// many leaves hang on it, and how many of each row type. Counted off the same layout the nomenclature
// bills, so the cartouche cannot drift away from the cut list. Rows keep the order they were drawn in.
export function composition(p) {
  const { g, mods } = buildLayout(p);
  const leaves = g.doorType === 'none' ? 0 : mods.reduce((s, m) => s + doorCount(g, m), 0);
  const order = [];
  const counts = {};
  mods.forEach((m) =>
    m.rows.forEach((r) => {
      if (!(r.type in counts)) order.push(r.type);
      counts[r.type] = (counts[r.type] || 0) + (r.qty || 1);
    }),
  );
  return {
    dims: { L: g.L, P: g.P, H: g.H, plinth: g.plinth },
    doorType: g.doorType,
    leaves,
    columns: mods.length,
    rows: order.map((type) => ({ type, qty: counts[type] })),
  };
}

// Two coupes must show two different interiors: one rail through the penderie, one through the
// tiroirs. Slicing the same plateau twice costs paper and teaches the saw nothing, so a carcass
// with a single column of identical rows is lettered with one trace only.
export function cutOffsets(p) {
  const { g, mods } = buildLayout(p);
  if (!mods.length) return [Math.round(g.L / 2)];
  const mid = (m) => Math.round((m.x0 + m.x1) / 2);
  const shape = (m) => m.rows.map((r) => r.type).join();
  const first = mods.find((m) => m.rows.some((r) => r.type === 'hanging')) || mods[0];
  const second =
    mods.find((m) => m !== first && m.rows.some((r) => r.type === 'drawer')) ||
    mods.find((m) => m !== first && shape(m) !== shape(first)) ||
    mods.find((m) => m !== first);
  const a = mid(first);
  return second && mid(second) !== a ? [a, mid(second)] : [a];
}


// The shop adds a coupe where the sheet has none yet: the middle of the first column still uncut.
// Two traces through one column would print the same section twice, so a cut carcass answers null.
export function nextCut(p, taken = []) {
  const { g, mods } = buildLayout(p);
  const column = (x) => (mods.find((m) => x >= m.x0 && x <= m.x1) || {}).id;
  const used = new Set(taken.map(column));
  const free = mods.find((m) => !used.has(m.id));
  if (!free) return null;
  const at = Math.round((free.x0 + free.x1) / 2);
  return at > 0 && at < g.L ? at : null;
}

export const SLIDE_LENGTHS = [25, 30, 35, 40, 45, 50, 55];
// The glisse never outruns the box: the longest standard length that still fits the drawer depth.
export function slideLengthFor(depth) {
  const fit = SLIDE_LENGTHS.filter((l) => l <= depth);
  return fit.length ? fit[fit.length - 1] : SLIDE_LENGTHS[0];
}

const HINGES = {
  std: { key: 'hinge', ar: 'مفصلة 35mm + embase', fr: 'Charnière 35mm + embase' },
  soft: { key: 'hingeSoft', ar: 'مفصلة 35mm غلق هادئ + embase', fr: 'Charnière 35mm fermeture douce + embase' },
  wide: { key: 'hingeWide', ar: 'مفصلة زاوية 165° + embase', fr: 'Charnière 165° + embase' },
};

export function hardware(p) {
  const L = buildLayout(p);
  const { g, mods } = L;
  const doors = g.doorType === 'none' ? 0 : mods.reduce((s, m) => s + doorCount(g, m), 0);
  const hinged = g.doorType === 'hinged';
  const hinges = hinged ? mods.reduce((s, m) => s + doorCount(g, m) * doorHinges(doorLeafH(g)), 0) : 0;
  // One glisse line per standard length actually needed: a 60 cm carcass takes 50 cm pairs,
  // a 42 cm TV unit 30 cm pairs, and the quote bills each at its own price.
  const byLen = new Map();
  mods.forEach((m) =>
    m.rows
      .filter((r) => r.type === 'drawer')
      .forEach((r) => {
        const len = slideLengthFor(drawerBox(g, m, r).depth);
        byLen.set(len, (byLen.get(len) || 0) + (r.qty || 1));
      })
  );
  const rails = mods.reduce((s, m) => s + m.rows.filter((r) => r.type === 'hanging').length, 0);
  const handles = doors + [...byLen.values()].reduce((s, v) => s + v, 0);
  const feet = g.plinth > 0 ? Math.max(4, Math.ceil(g.L / 60) * 2) : 0;
  // Two tracks span the whole carcass: the upper one carries the leaves, the lower guides them.
  const trackMl = r1((2 * g.L) / 100);
  return [
    hinges && { ...(HINGES[g.hingeType] || HINGES.std), qty: hinges },
    g.doorType === 'sliding' && { key: 'slideRail', ar: 'سكة باب جرار علوية + سفلية (متر)', fr: 'Rail coulissant haut + bas (ml)', qty: trackMl, perMl: true },
    g.doorType === 'sliding' && { key: 'slideRoller', ar: 'طقم عجلات + أوقفات (لكل باب)', fr: 'Roulettes + arrêtoirs (par porte)', qty: doors },
    ...SLIDE_LENGTHS.filter((len) => byLen.has(len)).map((len) => ({
      key: 'slide', len,
      ar: `سكة درج ${len} سم (زوج)`, fr: `Glisse ${len} cm (paire)`, qty: byLen.get(len),
    })),
    handles && { key: 'handle', ar: 'مقبض', fr: 'Poignée', qty: handles },
    rails && { key: 'rail', ar: 'أنبوب معلّقة + مساندات', fr: 'Tube penderie + supports', qty: rails },
    feet && { key: 'foot', ar: 'رجل قابل للضبط', fr: 'Pied réglable', qty: feet },
  ].filter(Boolean);
}
