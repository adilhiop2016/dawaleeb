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

// refPts: the 4 corners of the A4 sheet, cutPts: the 4 corners of the offcut, same image.
// frame is the image size in the same units as the points; it only rates how trustworthy the result is.
export function measureOffcut(refPts, cutPts, ref = A4, frame = null) {
  if (!Array.isArray(refPts) || refPts.length !== 4 || !Array.isArray(cutPts) || cutPts.length !== 4) return { ok: false, reason: 'points' };
  const R = orderQuad(refPts);
  const C = orderQuad(cutPts);
  if (!R || !C) return { ok: false, reason: 'points' };
  if (!convex(R) || !convex(C)) return { ok: false, reason: 'crossed' };
  const area = (q) => Math.abs((q[0][0] * (q[1][1] - q[3][1]) + q[1][0] * (q[2][1] - q[0][1]) + q[2][0] * (q[3][1] - q[1][1]) + q[3][0] * (q[0][1] - q[2][1])) / 2);
  if (area(R) < 40 || area(C) < 40) return { ok: false, reason: 'tiny' };
  const h = solveH(R, [[0, 0], [ref.w, 0], [ref.w, ref.h], [0, ref.h]]);
  if (!h) return { ok: false, reason: 'flat' };
  const p = C.map((q) => applyH(h, q));
  if (p.some((q) => !q || !Number.isFinite(q[0]) || !Number.isFinite(q[1]))) return { ok: false, reason: 'flat' };
  const w = (len(p[0], p[1]) + len(p[3], p[2])) / 2;
  const l = (len(p[1], p[2]) + len(p[0], p[3])) / 2;
  const skew = Math.max(Math.abs(len(p[0], p[1]) - len(p[3], p[2])), Math.abs(len(p[1], p[2]) - len(p[0], p[3])));
  if (skew > 0.35 * Math.max(w, l)) return { ok: false, reason: 'shape' };
  const big = Math.max(w, l);
  const small = Math.min(w, l);
  if (big > 400 || small < 10) return { ok: false, reason: 'range', w: roundHalf(big), l: roundHalf(small) };
  // A4 covering barely a corner of the frame makes one finger-pixel worth centimetres.
  const lowConf = Array.isArray(frame) && frame[0] * frame[1] > 0 && area(R) / (frame[0] * frame[1]) < 0.02;
  return { ok: true, w: roundHalf(big), l: roundHalf(small), raw: { w, l }, area: roundHalf(big * small), lowConf };
}
