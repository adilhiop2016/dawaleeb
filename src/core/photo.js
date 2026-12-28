// Measuring an offcut from a photo: the workshop puts a sheet of A4 next to the piece,
// taps the 8 corners, and the ratio gives real centimetres — no caliper, no app to install.

export const A4 = { w: 29.7, h: 21 };

// Longest edge first, then clockwise — so the corners may be tapped in any order.
export function orderQuad(pts) {
  const p = pts.map(([x, y]) => ({ x, y }));
  if (p.length !== 4) return null;
  const cx = (p[0].x + p[1].x + p[2].x + p[3].x) / 4;
  const cy = (p[0].y + p[1].y + p[2].y + p[3].y) / 4;
  const sorted = p
    .map((q) => ({ q, a: Math.atan2(q.y - cy, q.x - cx) }))
    .sort((u, v) => u.a - v.a)
    .map((u) => u.q);
  const d = (i, j) => Math.hypot(sorted[i].x - sorted[j].x, sorted[i].y - sorted[j].y);
  let start = 0;
  for (const i of [0, 1, 2, 3]) if (d(i, (i + 1) % 4) > d(start, (start + 1) % 4)) start = i;
  const out = [0, 1, 2, 3].map((k) => sorted[(start + k) % 4]);
  return out.map((q) => [q.x, q.y]);
}

export function solveH(src, dst) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const n = 8;
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (Math.abs(A[piv][col]) < 1e-9) return null;
    [A[col], A[piv]] = [A[piv], A[col]];
    [b[col], b[piv]] = [b[piv], b[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = A[r][col] / A[col][col];
      for (let c = col; c < n; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const h = b.map((v, i) => v / A[i][i]);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyH(h, [x, y]) {
  const w = h[6] * x + h[7] * y + 1;
  if (Math.abs(w) < 1e-9) return null;
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
}

const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function convex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-7) continue;
    if (!sign) sign = Math.sign(z);
    else if (Math.sign(z) !== sign) return false;
  }
  return true;
}

export const roundHalf = (v) => Math.round(v * 2) / 2;

/* Where the piece is standing decides what the two recovered edges *are*: a homography unties the sheet
 * from the camera, but it has no idea about gravity. The shop says, and the mode then picks the words on the
 * panel, the plausibility limits (a 40 cm offcut is normal, a 40 cm wardrobe front is not) and where the
 * number goes — the offcut shelf or a new project. */
export const MODES = {
  flat: {
    ar: 'مسطّح (شّي مقصوص)', fr: 'À plat (chute)',
    a: { ar: 'الطول', fr: 'Longueur' }, b: { ar: 'العرض', fr: 'Largeur' },
    min: 10, max: 400, into: 'stock',
  },
  upright: {
    ar: 'واقف / مسنود (باب، جناب)', fr: 'Debout (porte, flank)',
    a: { ar: 'العلو', fr: 'Hauteur' }, b: { ar: 'العرض', fr: 'Largeur' },
    min: 15, max: 320, into: 'stock',
  },
  face: {
    ar: 'واجهة مركّبة (دولاب قائم)', fr: 'Façade en place (armoire)',
    a: { ar: 'العرض', fr: 'Largeur' }, b: { ar: 'العلو', fr: 'Hauteur' },
    min: 40, max: 620, into: 'project',
  },
};

export const SHEET_SIZES = {
  a4: { ar: 'A4 · 29,7 × 21', fr: 'A4 · 29,7 × 21 cm', w: 29.7, h: 21 },
  a3: { ar: 'A3 · 42 × 29,7', fr: 'A3 · 42 × 29,7 cm', w: 42, h: 29.7 },
  a2: { ar: 'A2 · 59,4 × 42', fr: 'A2 · 59,4 × 42 cm', w: 59.4, h: 42 },
};

/* ---------- lens bow ----------
 * A phone wide-angle bends the straight edge of the sheet outward. The four corners cannot show it — a
 * bowed edge still ends on the same corner — and a homography built from four points absorbs any quad,
 * so no amount of corner tapping can reveal the bow. What does reveal it is a point **on** the edge: tap
 * the middle of a bowed sheet edge and the corner-only map cannot be right at both the corners and there.
 *
 * The model is the standard single-term one: an ideal pixel at radius r from the optical centre is pushed
 * to r·(1 + k·r²). k > 0 is barrel (the usual phone case). */
export const K_LIMIT = 0.6;

function centre(frame) {
  const W = Number(frame && frame[0]) || 0;
  const H = Number(frame && frame[1]) || 0;
  if (W <= 0 || H <= 0) return null;
  return { cx: W / 2, cy: H / 2, r: Math.hypot(W, H) / 2 };
}

// k is expressed against the half-diagonal so the same number means the same thing on any phone.
/* Undoing the bow means solving r_obs = r·(1 + k·r²) for r, which Newton does in a few steps. Dividing the
 * observed radius by (1 + k·r_obs²) instead is ~1.4 % wrong on a real phone corner, and a fit built on that
 * approximation hands back a k that under-corrects by the same amount. */
export function radialPush(k, frame) {
  const c = centre(frame);
  if (!c) return null;
  const a = k / (c.r * c.r);
  return (x, y) => {
    const dx = x - c.cx;
    const dy = y - c.cy;
    const R = Math.hypot(dx, dy);
    if (!(R > 0)) return [c.cx, c.cy];
    let s = R;
    for (let i = 0; i < 8; i++) {
      const d = 1 + 3 * a * s * s;
      if (!Number.isFinite(d) || Math.abs(d) < 1e-9) break;
      const next = s - (s + a * s * s * s - R) / d;
      if (!Number.isFinite(next) || next < 0) break;
      const done = Math.abs(next - s) < 1e-10;
      s = next;
      if (done) break;
    }
    const g = s / R;
    if (!Number.isFinite(g)) return [c.cx + dx, c.cy + dy];
    return [c.cx + dx * g, c.cy + dy * g];
  };
}

export function undistort(pts, k, frame) {
  const f = radialPush(k, frame);
  if (!f || !k) return pts.map((p) => [p[0], p[1]]);
  return pts.map((p) => f(p[0], p[1]));
}

/* The tapped bow may sit on any sheet edge, so the nearest chord claims it and the shop never has to say
 * which side it is. For a trial k the whole picture is straightened, a fresh corner-only map is fitted to
 * the straightened corners, and every tap has to land where that map puts the physical middle of its edge.
 * The signed radial gap closes at the lens, and the range is walked on a grid to find where: past |k| ~ 0.4
 * the trial straightening bends the corner map hard enough that the gap turns around again, so the crossing
 * nearest no lens at all is the one that means something. When no crossing exists, the taps are refused
 * rather than fitted to nonsense.
 *
 * `px` is the gap before any correction, which is the number worth showing a workshop: it says how many
 * pixels the sheet edge visibly bowed. `spread` is how much the taps disagreed at the answer. */
export function fitK(refPts, midPts, frame, ref = A4) {
  const R0 = orderQuad(refPts);
  const c = centre(frame);
  if (!R0 || !c || !Array.isArray(midPts) || !midPts.length) return null;
  const world = [[0, 0], [ref.w, 0], [ref.w, ref.h], [0, ref.h]];
  const taps = [];
  for (const m of midPts) {
    if (!m || !Number.isFinite(m[0]) || !Number.isFinite(m[1])) continue;
    let best = null;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const mx = (R0[i][0] + R0[j][0]) / 2;
      const my = (R0[i][1] + R0[j][1]) / 2;
      const half = Math.hypot(R0[j][0] - R0[i][0], R0[j][1] - R0[i][1]) / 2;
      const d = Math.hypot(m[0] - mx, m[1] - my) / (half || 1);
      if (!best || d < best.d) {
        best = { d, i, w: [(world[i][0] + world[j][0]) / 2, (world[i][1] + world[j][1]) / 2] };
      }
    }
    if (!best || best.d > 0.45) continue; // not a sheet edge at all
    taps.push({ p: m, w: best.w, edge: best.i });
  }
  if (!taps.length) return null;
  const gaps = (k) => {
    const R = undistort(R0, k, frame);
    const h = solveH(world, R);
    if (!h) return null;
    const out = [];
    for (const t of taps) {
      const pred = applyH(h, t.w);
      if (!pred) return null;
      const rx = pred[0] - c.cx;
      const ry = pred[1] - c.cy;
      const rl = Math.hypot(rx, ry);
      if (rl < 4 || rl / c.r < 0.05) continue; // dead centre: no lens term shows up there
      const p = undistort([t.p], k, frame)[0];
      out.push(((p[0] - pred[0]) * rx + (p[1] - pred[1]) * ry) / rl);
    }
    return out.length ? out : null;
  };
  /* The middle of the taps, not the average: one finger on the wrong pixel moves a single tap by a whole
   * bow signal, and an average lets it drag the answer. */
  const vote = (k) => {
    const g = gaps(k);
    if (!g) return null;
    const s = [...g].sort((x, y) => x - y);
    const mid = s.length >> 1;
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  };
  const flat = gaps(0);
  if (!flat) return null;
  const px = flat.reduce((a, b) => a + Math.abs(b), 0) / flat.length;
  /* A bisection over the whole lens range looks tempting and is wrong: past |k| ~ 0.4 the trial
   * straightening bends the corner map so hard that the residuals turn around and grow again, so the two
   * ends can carry the same sign while a clean root sits in the middle. The range is walked on a grid and
   * every crossing is bracketed; the one closest to no lens at all wins, because a phone that bows more
   * than that is not a phone. */
  const GRID = 24;
  const seen = [];
  for (let i = 0; i <= GRID; i++) {
    const trial = -K_LIMIT + (2 * K_LIMIT * i) / GRID;
    const f = vote(trial);
    if (f !== null) seen.push([trial, f]);
  }
  let best = null;
  for (let i = 1; i < seen.length; i++) {
    if (seen[i - 1][1] * seen[i][1] > 0) continue;
    const half = (seen[i - 1][0] + seen[i][0]) / 2;
    if (!best || Math.abs(half) < Math.abs(best[0])) best = [half, i - 1];
  }
  if (!best) return null;
  let lo = seen[best[1]][0];
  let hi = seen[best[1] + 1][0];
  let flo = seen[best[1]][1];
  let fhi = seen[best[1] + 1][1];
  for (let i = 0; i < 34 && hi - lo > 1e-5; i++) {
    const half = (lo + hi) / 2;
    const f = vote(half);
    if (f === null) break;
    if (flo * f <= 0) { hi = half; fhi = f; } else { lo = half; flo = f; }
  }
  const k = Math.abs(flo) < Math.abs(fhi) ? lo : hi;
  const fin = gaps(k) || flat;
  const spread = fin.length > 1 ? Math.max(...fin) - Math.min(...fin) : 0;
  /* One lens cannot put the four edge taps four different places. When they disagree by more than the bow
   * they were meant to show, the picture is not a phone photograph of a flat sheet and no k is worth
   * applying — the panel then measures blind and says so. */
  if (fin.length > 1 && spread > Math.max(2, 2 * px)) return null;
  return { k, n: flat.length, spread: Math.round(spread * 100) / 100, px: Math.round(px * 100) / 100, edge: taps[0].edge };
}

/* refPts: the 4 corners of the reference sheet, cutPts: the 4 corners of the piece, same image.
 * frame is the image size in the same units as the points; it rates how trustworthy the result is.
 * opts.k bows the points back before the sheet is squared (see `fitK`), opts.mode says how the piece is
 * standing, which is the only way to know which recovered edge is the height and how big it may be. */
export function measureOffcut(refPts, cutPts, ref = A4, frame = null, opts = {}) {
  if (!Array.isArray(refPts) || refPts.length !== 4 || !Array.isArray(cutPts) || cutPts.length !== 4) return { ok: false, reason: 'points' };
  const k = Number(opts.k) || 0;
  const mode = MODES[opts.mode] ? opts.mode : 'flat';
  const lims = MODES[mode];
  const R = orderQuad(k ? undistort(refPts, k, frame) : refPts);
  const C = orderQuad(k ? undistort(cutPts, k, frame) : cutPts);
  if (!R || !C) return { ok: false, reason: 'points' };
  if (!convex(R) || !convex(C)) return { ok: false, reason: 'crossed' };
  const area = (q) => Math.abs((q[0][0] * (q[1][1] - q[3][1]) + q[1][0] * (q[2][1] - q[0][1]) + q[2][0] * (q[3][1] - q[1][1]) + q[3][0] * (q[0][1] - q[2][1])) / 2);
  if (area(R) < 40 || area(C) < 40) return { ok: false, reason: 'tiny' };
  const h = solveH(R, [[0, 0], [ref.w, 0], [ref.w, ref.h], [0, ref.h]]);
  if (!h) return { ok: false, reason: 'flat' };
  const p = C.map((q) => applyH(h, q));
  if (p.some((q) => !q || !Number.isFinite(q[0]) || !Number.isFinite(q[1]))) return { ok: false, reason: 'flat' };
  // The two edges keep the order of the ring, so a standing piece can be read as height × width instead of
  // "the longest one first" — the shop knows which one is which, the picture does not.
  const e1 = (len(p[0], p[1]) + len(p[3], p[2])) / 2;
  const e2 = (len(p[1], p[2]) + len(p[0], p[3])) / 2;
  const skew = Math.max(Math.abs(len(p[0], p[1]) - len(p[3], p[2])), Math.abs(len(p[1], p[2]) - len(p[0], p[3])));
  if (skew > 0.35 * Math.max(e1, e2)) return { ok: false, reason: 'shape' };
  const a = opts.flip ? e2 : e1;
  const b = opts.flip ? e1 : e2;
  const big = Math.max(e1, e2);
  const small = Math.min(e1, e2);
  if (big > lims.max || small < lims.min) {
    return { ok: false, reason: 'range', w: roundHalf(a), l: roundHalf(b), mode, e1: roundHalf(e1), e2: roundHalf(e2) };
  }
  // A sheet covering barely a corner of the frame makes one finger-pixel worth centimetres.
  const lowConf = Array.isArray(frame) && frame[0] * frame[1] > 0 && area(R) / (frame[0] * frame[1]) < 0.02;
  return {
    ok: true, mode, flip: !!opts.flip,
    w: roundHalf(a), l: roundHalf(b),
    e1: roundHalf(e1), e2: roundHalf(e2),
    raw: { e1, e2 }, area: roundHalf(a * b), lowConf,
    k, bow: k ? roundHalf(Math.abs(k) * 100) : 0,
  };
}
