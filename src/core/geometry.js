const r1 = (n) => Math.round(n * 10) / 10;
const BACK_RECESS = 10;
const FRONT_REVEAL = 3;
const DRAWER_GAP = 0.6;
const clone = (o) => JSON.parse(JSON.stringify(o));

import { board, resolveMat } from './materials.js';

// A drawer row's h is the whole bank; each front shares it with reveals.
export function drawerFrontH(r) {
  const q = Math.max(1, r.qty || 1);
  return r1(Math.max(5, (r.h - FRONT_REVEAL - (q - 1) * DRAWER_GAP) / q));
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
  const t = g.panel;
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
  const t = g.panel;
  let x = t;
  const mods = [];
  q.modules.forEach((m, i) => {
    const x0 = x;
    const x1 = x + m.w;
    let y = g.H - t;
    const rows = m.rows.map((r) => {
      const y1 = y;
      const y0 = y - r.h;
      y = y0 - t;
      return { ...r, y0: r1(y0), y1: r1(y1) };
    });
    mods.push({ id: m.id, idx: i, x0: r1(x0), x1: r1(x1), w: m.w, outerW: r1(m.w + t), doors: m.doors, rows });
    x = x1 + t;
  });
  return { g, t, mods, rightEdge: r1(x) };
}

export function cutList(p) {
  const L = buildLayout(p);
  const { g, t, mods } = L;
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
    kind: 'top', fr: 'Plateau haut', ar: 'لوح علوي', qty: 1, w: r1(g.L - 2 * t), h: sd, t, mat: bodyK,
    edges: { front: true },
  });
  if (g.plinth > 0)
    add({
      kind: 'bottom', fr: 'Plateau bas', ar: 'لوح سفلي', qty: 1, w: r1(g.L - 2 * t), h: sd, t, mat: bodyK,
      edges: { front: true },
    });

  mods.forEach((m) => {
    const mKey = resolveMat(p, (p.modules || []).find((x) => x.id === m.id), 'body');
    m.rows.forEach((r, i) => {
      if (i === 0) return;
      add({
        kind: 'shelf', fr: 'Plateau', ar: 'رفّ', moduleId: m.id, qty: 1, w: r1(m.w), h: sd, t, mat: mKey,
        edges: { front: true }, holes: 4, at: r.y1,
      });
    });
    m.rows.filter((r) => r.type === 'shoe').forEach((r) =>
      add({
        kind: 'shoe', fr: 'Casier chaussure', ar: 'رفّ أحذية', moduleId: m.id, qty: 1,
        w: r1(m.w), h: r1(sd * 0.6), t, mat: mKey, edges: { front: true }, holes: 4, at: r.y0,
      })
    );
    add({
      kind: 'back', fr: 'Fond', ar: 'الظهر', moduleId: m.id, qty: 1, w: r1(m.outerW), h: r1(g.H - g.plinth - 20),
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
      const n = Math.max(1, m.doors || 1);
      const dw = r1((m.outerW + 6 - 3 * (n - 1)) / n);
      const dh = r1(g.H - g.plinth + 3);
      const hinges = doorHinges(dh);
      const dk = doorOf(m);
      add({
        kind: 'door', fr: 'Porte', ar: 'باب', moduleId: m.id, qty: n, w: dw, h: dh, t: dk.t, mat: dk.key,
        edges: { top: true, bottom: true, left: true, right: true }, holes: hinges * 4, hinges,
      });
    });
  } else if (g.doorType === 'sliding') {
    mods.forEach((m) => {
      const n = Math.max(2, m.doors || 2);
      const dw = r1((g.L + 30) / n);
      const dk = doorOf(m);
      add({
        kind: 'door', fr: 'Porte coulissante', ar: 'باب جرار', moduleId: m.id, qty: n,
        w: dw, h: r1(g.H - g.plinth), t: dk.t, mat: dk.key, edges: { top: true, bottom: true, left: true, right: true },
        note: 'ferrure coulissante en sus',
      });
    });
  }

  mods.forEach((m) =>
    m.rows.filter((r) => r.type === 'drawer').forEach((r) => {
      const q = r.qty || 1;
      const fw = r1(m.outerW - 3);
      const fh = drawerFrontH(r);
      const bd = r1(Math.max(28, g.P - 100));
      const bh = r1(Math.max(10, fh - 8));
      const dk = doorOf(m);
      add({ kind: 'drawerFront', fr: 'Façade de tiroir', ar: 'واجهة درج', moduleId: m.id, qty: q, w: fw, h: fh, t: dk.t, mat: dk.key, edges: { top: true, bottom: true, left: true, right: true } });
      add({ kind: 'drawerSide', fr: 'Côté de tiroir', ar: 'جانب درج', moduleId: m.id, qty: q * 2, w: bd, h: bh, t: td, mat: drawerK, edges: { top: true } });
      add({ kind: 'drawerBottom', fr: 'Fond de tiroir', ar: 'قاع درج', moduleId: m.id, qty: q, w: r1(fw - 2 * td), h: r1(bd), t: g.back, mat: backK, edges: {} });
    })
  );

  return { layout: L, panels: out.map(withM2), stats: panelStats(out) };
}

function withM2(item) {
  const m2 = (item.w / 100) * (item.h / 100) * item.qty;
  const ml = edgeLength(item);
  return { ...item, m2: r1(m2), ml: r1(ml) };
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

export function doorLeaves(g, m) {
  const n = Math.max(1, m.doors || 1);
  const dw = (m.outerW + 6 - 3 * (n - 1)) / n;
  const leaves = [];
  for (let k = 0; k < n; k++) {
    const x0 = m.x0 - g.panel / 2 - 3 + k * (dw + 3);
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
  });
  Object.values(byT).forEach((v) => (v.m2 = r1(v.m2)));
  Object.values(byMat).forEach((v) => (v.m2 = r1(v.m2)));
  return { byT, byMat, m2: r1(m2), ml: r1(ml), pieces: panels.reduce((s, v) => s + v.qty, 0) };
}

export function hardware(p) {
  const L = buildLayout(p);
  const { g, mods } = L;
  const doors = g.doorType === 'none' ? 0 : mods.reduce((s, m) => s + Math.max(1, m.doors || 1), 0);
  const hinges = g.doorType === 'sliding' ? 0 : mods.reduce((s, m) => s + Math.max(1, m.doors || 1) * doorHinges(r1(g.H - g.plinth + 3)), 0);
  const slides = mods.reduce((s, m) => s + m.rows.filter((r) => r.type === 'drawer').reduce((a, r) => a + (r.qty || 1), 0), 0);
  const rails = mods.reduce((s, m) => s + m.rows.filter((r) => r.type === 'hanging').length, 0);
  const handles = doors + slides;
  const feet = g.plinth > 0 ? Math.max(4, Math.ceil(g.L / 60) * 2) : 0;
  return [
    hinges && { key: 'hinge', ar: 'مفصلة 35mm + embase', fr: 'Charnière 35mm + embase', qty: hinges },
    g.doorType === 'sliding' && { key: 'slideDoor', ar: 'سكة باب جرار (2m)', fr: 'Coulissant rail 2m', qty: Math.max(1, doors / 2) },
    slides && { key: 'slide', ar: 'سكة درج (زوج)', fr: 'Glisse (paire)', qty: slides },
    handles && { key: 'handle', ar: 'مقبض', fr: 'Poignée', qty: handles },
    rails && { key: 'rail', ar: 'أنبوب معلّقة + مساندات', fr: 'Tube penderie + supports', qty: rails },
    feet && { key: 'foot', ar: 'رجل قابل للضبط', fr: 'Pied réglable', qty: feet },
  ].filter(Boolean);
}
