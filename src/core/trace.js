/* The tracing kernel: boxes, a BVH, and one path of light.
 *
 * Everything is plain typed-array arithmetic — no library, no worker, no network — because the
 * atelier runs this on a shop laptop with no internet and the project rule is zero runtime
 * dependencies. Colour maths are linear (sRGB is decoded once in materialOf, re-encoded by tonemap),
 * which is what makes a melamine white read as paint instead of as paper.
 */
import { board } from './materials.js';

const EPS = 1e-4;
const MAX_DEPTH = 6;
// Recursion depth owns one slot per pool, so a bounce can never scribble over the albedo or the
// hit its parent is still shading.
const POOL = MAX_DEPTH + 5;
const ALB = MAX_DEPTH + 2;
const ENVC = MAX_DEPTH + 1;
const SHADOW = MAX_DEPTH + 3;
const BUMP = MAX_DEPTH + 4;

export function mulberry32(a) {
  let t = a >>> 0;
  const next = function () {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  next.next = next;
  return next;
}

/* Halton + Cranley–Patterson: the cheap way to buy the same image from fewer samples. Random
 * samples cluster; these sequences spread one sample per pixel across every dimension, and the
 * per-pixel rotation keeps the pattern from becoming wallpaper. */
const QMC_DIMS = 64;
const QMC_MAX = 256;
const HALTON = (() => {
  const bases = [];
  for (let n = 2; bases.length < QMC_DIMS; n++) {
    let prime = true;
    for (let i = 0; i < bases.length; i++) if (n % bases[i] === 0) { prime = false; break; }
    if (prime) bases.push(n);
  }
  const radical = (i, b) => {
    let r = 0;
    let f = 1 / b;
    let k = i;
    while (k > 0) {
      r += f * (k % b);
      k = Math.floor(k / b);
      f /= b;
    }
    return r;
  };
  return bases.map((b) => {
    const row = new Float64Array(QMC_MAX);
    for (let i = 0; i < QMC_MAX; i++) row[i] = radical(i + 1, b);
    return row;
  });
})();

export function createQmc() {
  let ix = 0;
  let iy = 0;
  let sample = 0;
  let dim = 0;
  let rot = 0;
  let rot2 = 0;
  return {
    reset(x, y, s, seed = 0) {
      ix = x;
      iy = y;
      sample = Math.max(0, Math.min(QMC_MAX - 1, s | 0));
      dim = 0;
      rot = hash2(ix + 1, iy + 1, (seed | 0) + 31);
      rot2 = (rot * 1.618033988749895) % 1;
    },
    next() {
      const d = dim++;
      let v = HALTON[d % QMC_DIMS][sample] + ((d & 1) ? rot2 : rot);
      v -= Math.floor(v);
      return v < 0 ? 0 : v >= 1 ? 0.9999999 : v;
    },
  };
}

const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export function hexLinear(hex) {
  const n = parseInt(String(hex || '#808080').slice(1), 16);
  return [s2l(((n >> 16) & 255) / 255), s2l(((n >> 8) & 255) / 255), s2l((n & 255) / 255)];
}

/* --- BVH over the world AABBs -------------------------------------------------------------
 * A wardrobe is 60-140 boxes and a pixel fires 3-6 rays; testing them all would put a draft at
 * minutes. A median-split BVH brings a primary ray down to a couple of dozen slab tests, which is
 * what makes progressive rendering survivable in a browser tab. */
export function buildBvh(prims) {
  const n = prims.length;
  const cap = Math.max(16, n * 4);
  const nodes = new Float64Array(cap * 6);
  const child = new Int32Array(cap * 2); // leaf: [start, count] · branch: [left, ~right]
  const idx = new Int32Array(n);
  /* The same boxes, flattened. The inner loop runs a few million times per frame and reading
   * p.c[0] off an object graph costs more than the arithmetic — typed arrays make it worth it. */
  const flat = {
    cx: new Float64Array(n), cy: new Float64Array(n), cz: new Float64Array(n),
    ex: new Float64Array(n), ey: new Float64Array(n), ez: new Float64Array(n),
    cs: new Float64Array(n), ss: new Float64Array(n),
  };
  for (let i = 0; i < n; i++) {
    const b = prims[i];
    idx[i] = i;
    flat.cx[i] = b.c[0];
    flat.cy[i] = b.c[1];
    flat.cz[i] = b.c[2];
    flat.ex[i] = b.e[0];
    flat.ey[i] = b.e[1];
    flat.ez[i] = b.e[2];
    flat.cs[i] = Math.cos(b.theta || 0);
    flat.ss[i] = Math.sin(b.theta || 0);
  }
  const cen = [
    Float64Array.from(flat.cx),
    Float64Array.from(flat.cy),
    Float64Array.from(flat.cz),
  ];
  let used = 0;
  function node(start, count, depth) {
    const id = used++;
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    for (let k = start; k < start + count; k++) {
      const b = prims[idx[k]].aabb;
      if (b[0] < x0) x0 = b[0];
      if (b[1] < y0) y0 = b[1];
      if (b[2] < z0) z0 = b[2];
      if (b[3] > x1) x1 = b[3];
      if (b[4] > y1) y1 = b[4];
      if (b[5] > z1) z1 = b[5];
    }
    const o = id * 6;
    nodes[o] = x0;
    nodes[o + 1] = y0;
    nodes[o + 2] = z0;
    nodes[o + 3] = x1;
    nodes[o + 4] = y1;
    nodes[o + 5] = z1;
    if (count <= 3 || depth > 24 || used + 3 >= cap) {
      child[id * 2] = start;
      child[id * 2 + 1] = count;
      return id;
    }
    /* Split where the boxes actually are, not where the empty space between the floor and the wall
     * is: a spatial median on box minima leaves a room-sized box in both halves and the tree stops
     * pruning anything. */
    const ax = x1 - x0 >= y1 - y0 && x1 - x0 >= z1 - z0 ? 0 : y1 - y0 >= z1 - z0 ? 1 : 2;
    const c = cen[ax];
    const arr = idx.slice(start, start + count).sort((a, b) => c[a] - c[b]);
    const half = count >> 1;
    for (let k = 0; k < count; k++) idx[start + k] = arr[k];
    const split = start + half;
    const left = node(start, half, depth + 1);
    const right = node(split, count - half, depth + 1);
    child[id * 2] = left;
    child[id * 2 + 1] = ~right;
    return id;
  }
  const root = n ? node(0, n, 0) : -1;
  return { nodes, child, idx, root, prims, flat, nodesUsed: used };
}

const stack = new Int32Array(192);
const hitPool = Array.from({ length: POOL }, () => ({ t: 0, i: -1, axis: 0, n: [0, 0, 0], p: [0, 0, 0] }));
const rgbPool = Array.from({ length: POOL }, () => [0, 0, 0]);
const roPool = Array.from({ length: POOL }, () => [0, 0, 0]);
const rdPool = Array.from({ length: POOL }, () => [0, 0, 0]);
const envPool = Array.from({ length: POOL }, () => [0, 0, 0]);
const lightPool = Array.from({ length: POOL }, () => ({ i: -1, t: 0 }));
/* One primary-hit normal + distance + albedo handed back to the band loop; never touched by a bounce.
 * The albedo is the third guide because normal and depth cannot separate a dark metal handle from the
 * pale door board behind it: both faces point at the camera and sit centimetres apart. */
const GBUF = new Float32Array(7);

function slabHit(x0, y0, z0, x1, y1, z1, ox, oy, oz, dx, dy, dz, tMax) {
  let t0 = 0;
  let t1 = tMax;
  if (Math.abs(dx) < 1e-9) {
    if (ox < x0 || ox > x1) return false;
  } else {
    let a = (x0 - ox) / dx;
    let b = (x1 - ox) / dx;
    if (a > b) { const s = a; a = b; b = s; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }
  if (Math.abs(dy) < 1e-9) {
    if (oy < y0 || oy > y1) return false;
  } else {
    let a = (y0 - oy) / dy;
    let b = (y1 - oy) / dy;
    if (a > b) { const s = a; a = b; b = s; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }
  if (Math.abs(dz) < 1e-9) {
    if (oz < z0 || oz > z1) return false;
  } else {
    let a = (z0 - oz) / dz;
    let b = (z1 - oz) / dz;
    if (a > b) { const s = a; a = b; b = s; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }
  return true;
}

/* Ray against a yawed box, straight off the flattened arrays: the ray goes into the box frame and
 * the slab test runs there. Returns the entry distance, or -1. */
function hitFlat(f, i, ox, oy, oz, dx, dy, dz, tMax) {
  const co = f.cs[i];
  const si = f.ss[i];
  const ex = ox - f.cx[i];
  const ey = oy - f.cy[i];
  const ez = oz - f.cz[i];
  const lo0 = -f.ex[i];
  const hi0 = f.ex[i];
  const lo1 = -f.ey[i];
  const hi1 = f.ey[i];
  const lo2 = -f.ez[i];
  const hi2 = f.ez[i];
  let t0 = 0;
  let t1 = tMax;
  {
    const ax = dx * co + dz * si;
    const lx = ex * co + ez * si;
    if (Math.abs(ax) < 1e-9) {
      if (lx < lo0 || lx > hi0) return -1;
    } else {
      let a = (lo0 - lx) / ax;
      let b = (hi0 - lx) / ax;
      if (a > b) { const t2 = a; a = b; b = t2; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return -1;
    }
  }
  {
    const ay = dy;
    if (Math.abs(ay) < 1e-9) {
      if (ey < lo1 || ey > hi1) return -1;
    } else {
      let a = (lo1 - ey) / ay;
      let b = (hi1 - ey) / ay;
      if (a > b) { const t2 = a; a = b; b = t2; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return -1;
    }
  }
  {
    const az = -dx * si + dz * co;
    const lz = -ex * si + ez * co;
    if (Math.abs(az) < 1e-9) {
      if (lz < lo2 || lz > hi2) return -1;
    } else {
      let a = (lo2 - lz) / az;
      let b = (hi2 - lz) / az;
      if (a > b) { const t2 = a; a = b; b = t2; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return -1;
    }
  }
  return t0 > EPS ? t0 : t1 > EPS ? t1 : -1;
}

/* Ray against a yawed box: the ray goes into the box frame, the slab test runs there. */
function hitBox(p, ox, oy, oz, dx, dy, dz, tMax) {
  const th = p.theta;
  const co = th ? Math.cos(th) : 1;
  const si = th ? Math.sin(th) : 0;
  const c = p.c;
  const e = p.e;
  const ex = ox - c[0];
  const ey = oy - c[1];
  const ez = oz - c[2];
  const lo0 = -e[0];
  const hi0 = e[0];
  const lo1 = -e[1];
  const hi1 = e[1];
  const lo2 = -e[2];
  const hi2 = e[2];
  let t0 = 0;
  let t1 = tMax;
  {
    const ax = dx * co + dz * si;
    const lx = ex * co + ez * si;
    if (Math.abs(ax) < 1e-9) {
      if (lx < lo0 || lx > hi0) return -1;
    } else {
      let a = (lo0 - lx) / ax;
      let b = (hi0 - lx) / ax;
      if (a > b) { const t2 = a; a = b; b = t2; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return -1;
    }
  }
  {
    const ay = dy;
    if (Math.abs(ay) < 1e-9) {
      if (ey < lo1 || ey > hi1) return -1;
    } else {
      let a = (lo1 - ey) / ay;
      let b = (hi1 - ey) / ay;
      if (a > b) { const t2 = a; a = b; b = t2; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return -1;
    }
  }
  {
    const az = -dx * si + dz * co;
    const lz = -ex * si + ez * co;
    if (Math.abs(az) < 1e-9) {
      if (lz < lo2 || lz > hi2) return -1;
    } else {
      let a = (lo2 - lz) / az;
      let b = (hi2 - lz) / az;
      if (a > b) { const t2 = a; a = b; b = t2; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return -1;
    }
  }
  return t0 > EPS ? t0 : t1 > EPS ? t1 : -1;
}

/* Nearest hit. Writes t, primitive index, world point and world normal into `hit`. */
export function intersect(bvh, ro, rd, hit, tMax = 1e6) {
  const { nodes, child, idx, prims, flat } = bvh;
  const ox = ro[0];
  const oy = ro[1];
  const oz = ro[2];
  const dx = rd[0];
  const dy = rd[1];
  const dz = rd[2];
  let best = -1;
  let bestT = tMax;
  let sp = 0;
  if (bvh.root < 0) return -1;
  stack[sp++] = bvh.root;
  while (sp) {
    const id = stack[--sp];
    const o = id * 6;
    if (!slabHit(nodes[o], nodes[o + 1], nodes[o + 2], nodes[o + 3], nodes[o + 4], nodes[o + 5], ox, oy, oz, dx, dy, dz, bestT)) continue;
    const a = child[id * 2];
    const b = child[id * 2 + 1];
    if (b >= 0) {
      for (let k = a; k < a + b; k++) {
        const t = hitFlat(flat, idx[k], ox, oy, oz, dx, dy, dz, bestT);
        if (t >= 0) {
          bestT = t;
          best = idx[k];
        }
      }
    } else {
      if (sp + 2 > stack.length) continue;
      stack[sp++] = a;
      stack[sp++] = ~b;
    }
  }
  if (best < 0) return -1;
  const p = prims[best];
  hit.t = hitBox(p, ox, oy, oz, dx, dy, dz, 1e9);
  hit.i = best;
  const px = ox + dx * hit.t;
  const py = oy + dy * hit.t;
  const pz = oz + dz * hit.t;
  hit.p[0] = px;
  hit.p[1] = py;
  hit.p[2] = pz;
  hit.axis = boxNormal(p, px, py, pz, hit.n);
  return best;
}

/* Shadow ray. A visibility test needs no nearest hit, no point and no normal, so it returns on the
 * first box the slab test accepts — that is where most of the frame budget goes. */
export function occluded(bvh, ro, rd, tMax) {
  const { nodes, child, idx, flat } = bvh;
  const ox = ro[0];
  const oy = ro[1];
  const oz = ro[2];
  const dx = rd[0];
  const dy = rd[1];
  const dz = rd[2];
  if (bvh.root < 0) return false;
  let sp = 0;
  stack[sp++] = bvh.root;
  while (sp) {
    const id = stack[--sp];
    const o = id * 6;
    if (!slabHit(nodes[o], nodes[o + 1], nodes[o + 2], nodes[o + 3], nodes[o + 4], nodes[o + 5], ox, oy, oz, dx, dy, dz, tMax)) continue;
    const a = child[id * 2];
    const b = child[id * 2 + 1];
    if (b >= 0) {
      for (let k = a; k < a + b; k++) if (hitFlat(flat, idx[k], ox, oy, oz, dx, dy, dz, tMax) >= 0) return true;
    } else {
      if (sp + 2 > stack.length) continue;
      stack[sp++] = a;
      stack[sp++] = ~b;
    }
  }
  return false;
}

/* A glass plateau must not black out the compartment under it, which is what a binary visibility test
 * does to a lamp seen through a pane. This is the same walk with one extra law: it stops at the first
 * *opaque* board, and every pane it passes multiplies the light by its own absorption over the path the
 * ray actually travels inside that box — 2·extent along the hit axis, divided by how squarely the ray
 * crosses it. Only reached when the scene contains a pane, so every project without one pays nothing
 * and every frame already delivered stays bit-identical. */
const SH_HIT = { t: 0, i: -1, axis: 0, n: [0, 0, 0], p: [0, 0, 0] };
const SH_O = [0, 0, 0];
const SH_D = [0, 0, 0];
const SH_T = [1, 1, 1];

export function shadowTint(scene, ro, rd, tMax) {
  let tr = 1;
  let tg = 1;
  let tb = 1;
  SH_O[0] = ro[0];
  SH_O[1] = ro[1];
  SH_O[2] = ro[2];
  SH_D[0] = rd[0];
  SH_D[1] = rd[1];
  SH_D[2] = rd[2];
  let left = tMax;
  for (let k = 0; k < 3; k++) {
    const hit = intersect(scene.bvh, SH_O, SH_D, SH_HIT, left);
    if (hit < 0) break;
    const p = scene.prims[SH_HIT.i];
    const m = materialOf(p);
    if (!m.transmit) return null;
    const along = Math.abs(SH_D[0] * SH_HIT.n[0] + SH_D[1] * SH_HIT.n[1] + SH_D[2] * SH_HIT.n[2]);
    const inner = Math.min(80, (2 * p.e[SH_HIT.axis]) / Math.max(0.08, along));
    const s = m.absorb || GLASS_ABSORB;
    tr *= Math.exp(-s[0] * inner);
    tg *= Math.exp(-s[1] * inner);
    tb *= Math.exp(-s[2] * inner);
    const step = SH_HIT.t + inner + 0.2;
    if (!(step > 0) || step >= left) break;
    SH_O[0] += SH_D[0] * step;
    SH_O[1] += SH_D[1] * step;
    SH_O[2] += SH_D[2] * step;
    left -= step;
  }
  SH_T[0] = tr;
  SH_T[1] = tg;
  SH_T[2] = tb;
  return SH_T;
}

/* Normal from the entry axis recorded by the last hitBox call, turned back into world space.
 * local x → u = (cosθ, 0, sinθ) and local z → w = (−sinθ, 0, cosθ). */
function boxNormal(p, px, py, pz, out) {
  const th = p.theta;
  const co = th ? Math.cos(th) : 1;
  const si = th ? Math.sin(th) : 0;
  const c = p.c;
  const e = p.e;
  const lx = (px - c[0]) * co + (pz - c[2]) * si;
  const dy = py - c[1];
  const lz = -(px - c[0]) * si + (pz - c[2]) * co;
  const ex = e[0] - Math.abs(lx);
  const ey = e[1] - Math.abs(dy);
  const ez = e[2] - Math.abs(lz);
  let nx = 0;
  let ny = 0;
  let nz = 0;
  if (ex <= ey && ex <= ez) nx = lx >= 0 ? 1 : -1;
  else if (ey <= ez) ny = dy >= 0 ? 1 : -1;
  else nz = lz >= 0 ? 1 : -1;
  out[0] = nx * co - nz * si;
  out[1] = ny;
  out[2] = nx * si + nz * co;
  const l = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= l;
  out[1] /= l;
  out[2] /= l;
  return ex <= ey && ex <= ez ? 0 : ey <= ez ? 1 : 2;
}

/* --- surface appearance ---------------------------------------------------------------------
 * BOARDS already carries what a panel looks like (base/dark/vein/sheen/kind), so the tracer reads
 * the same catalogue the SVG skins use: a lacquered door gets a tight highlight, a melamine a wide
 * soft one, and a grained board gets veins from fbm instead of a flat fill. */
/* Where the light goes on a garment. A knit swallows it, silk throws it back, and everything with a
 * nap sits above 0.75 roughness with a grazing sheen from the fibres standing at the surface. The
 * warp/weft pair is the thread count: it decides the frequency of the weave in `surfaceColor`, so a
 * jersey and a denim are not the same cloth in a slightly different colour. */
const FABRIC = {
  cotton: { rough: 0.82, spec: 0.05, sheen: 0.5, warp: 5.6, weft: 4.8 },
  linen: { rough: 0.86, spec: 0.04, sheen: 0.42, warp: 3.2, weft: 2.8 },
  knit: { rough: 0.9, spec: 0.03, sheen: 0.62, warp: 4.2, weft: 2.4 },
  denim: { rough: 0.78, spec: 0.06, sheen: 0.34, warp: 6.6, weft: 2.1 },
  wool: { rough: 0.94, spec: 0.02, sheen: 0.72, warp: 2.5, weft: 2.2 },
  silk: { rough: 0.34, spec: 0.3, sheen: 0.9, warp: 8.6, weft: 7.8 },
  /* A basket or a fabric box is not a shirt. The weave there is coarse enough to see a strand at a
   * metre, dry instead of fuzzy, and it casts its own tiny shadow — so it needs a real relief
   * (`bump`) rather than a colour mottle, and a rougher facet for the specular. */
  wicker: { rough: 0.66, spec: 0.16, sheen: 0.16, warp: 1.5, weft: 1.0, bump: 1.0 },
  leather: { rough: 0.44, spec: 0.3, sheen: 0.22, warp: 3.4, weft: 2.9, bump: 0.7 },
  satin: { rough: 0.2, spec: 0.44, sheen: 1.0, warp: 9.5, weft: 8.6, bump: 0.28 },
};
const scale = (c, k) => [Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k)];
const phase = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 9973;
};

/* Beer-Lambert for the glazed row. Float glass is not clear: at 8 mm it passes roughly 88/90/83 % of
 * the light that reaches it, and the shortfall is per centimetre of *path inside the pane* — so the
 * absorption is a coefficient, and the green a shelf shows at the far end of a long grazing look is the
 * same law that barely tints it head-on. Measured at the pane, not invented per board. */
export const GLASS_ABSORB = [0.16, 0.132, 0.233];
export const GLASS_IOR = 1.5;

const cache = new Map();
export function materialOf(p) {
  const toneKey = p.tone && !p.mat
    ? 'tone:' + p.tone + (p.metal ? 'm' : 'd') + (p.matte || 0) + (p.rough == null ? '' : 'r' + p.rough)
      + (p.cloth ? 'w' + (p.fabric || '') : '')
    : null;
  const key = toneKey || p.mat || 'blanc18';
  const cached = cache.get(key);
  if (cached) return cached;
  let m;
  if (toneKey) {
    const al = hexLinear(p.tone);
    const cl = p.cloth ? FABRIC[p.fabric] || FABRIC.cotton : null;
    m = {
      albedo: al,
      dark: cl ? scale(al, 0.5) : al,
      vein: cl ? scale(al, 1.5) : al,
      edge: p.band ? hexLinear(p.band) : al,
      metal: !!p.metal,
      kind: cl ? 'weave' : 'solid',
      rough: p.metal ? 0.16 : cl ? cl.rough : p.rough != null ? p.rough : 0.55,
      spec: p.metal ? 0.85 : cl ? cl.spec : p.matte ? 0.05 : 0.2,
      sheen: cl ? cl.sheen : 0,
      warp: cl ? cl.warp : 0,
      weft: cl ? cl.weft : 0,
      // Metal and glass take their shape from the object, not from a surface texture: bumping a
      // handle with noise turns it into cast iron with the facet seams showing.
      bump: p.metal ? 0 : cl ? (cl.bump == null ? 0.5 : cl.bump * 0.7) : 0.1,
      // only a lacquered panel has a varnish film; without this the term below is undefined
      coat: 0,
      freq: '0.02 0.12',
      oct: 2,
      seed: cl ? phase(String(p.tone) + p.fabric) : 3,
    };
  } else {
    const b = board(p.mat);
    const L = b.look || {};
    const base = hexLinear(L.base || '#f0f0f0');
    const sheen = L.sheen == null ? 0.25 : L.sheen;
    m = {
      albedo: base,
      dark: hexLinear(L.dark || '#909090'),
      vein: hexLinear(L.vein || L.dark || '#7a7a7a'),
      // The PVC chant the shop presses on the thin faces: a slightly deeper, glossier band than the
      // foil, and the single detail that most tells a viewer "this is a panel, not a plastic toy".
      edge: hexLinear(L.edge || L.dark || '#909090'),
      /* A mirror is metal on a backing plate, and the shop's 4 mm sheet behaves exactly like the
       * hardware's chrome except in one thing: a polished mirror is *flatter* than a handle. Roughness
       * 0.03 is what makes the reflection of the strip light stay a line instead of a smudge, and
       * `metal: true` is what kills the diffuse — a grey diffuse term on a mirror is a wall. */
      metal: L.kind === 'mirror',
      kind: L.kind || 'solid',
      /* Polished float is the one thing in the catalogue you see *through*, so it gets a lobe rather
       * than a colour: `transmit` opens the refraction branch in `shade`, `ior` 1.5 is soda-lime glass
       * (and `f0` 0.04 is what that index says at normal incidence — the same number the varnish lobe
       * already uses), and `absorb` is per centimetre of path inside the pane, which is why the green
       * of a glass shelf deepens where the ray travels longer instead of being a tint on the face. */
      transmit: L.kind === 'glass' ? 1 : 0,
      ior: L.kind === 'glass' ? GLASS_IOR : 0,
      f0: L.kind === 'glass' ? 0.04 : null,
      absorb: L.kind === 'glass' ? GLASS_ABSORB : null,
      rough: L.kind === 'mirror' || L.kind === 'glass' ? 0.03 : Math.max(0.08, (0.66 - sheen * 0.52) * 0.75),
      spec: L.kind === 'mirror' ? 1 : L.kind === 'glass' ? 0.6 : 0.05 + sheen * 0.55,
      /* A laqué door is a colour under a varnish, not a colour: the varnish is a second, much tighter
       * lobe that follows the view rather than the wood. Without it a brillant front reads as a matte
       * panel with a hot spot, which is the difference between furniture and a painted board. */
      coat: L.kind === 'mirror' ? 0 : sheen >= 0.55 ? Math.min(1, (sheen - 0.55) / 0.4) : 0,
      bump: L.kind === 'wood' ? 0.75 : L.kind === 'stone' ? 0.5 : L.kind === 'mirror' || L.kind === 'glass' ? 0 : 0.14,
      // where the cathedral arcs open on this board — per catalogue code, so two doors of the same
      // foil do not print the same figure side by side like a wallpaper repeat
      ringC: 3 + ((L.seed || 11) % 7),
      freq: L.freq || '0.02 0.12',
      oct: L.oct || 4,
      seed: L.seed || 11,
    };
  }
  cache.set(key, m);
  return m;
}

function hash2(ix, iy, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y, oct, seed) {
  let s = 0;
  let amp = 0.5;
  let tot = 0;
  for (let i = 0; i < oct; i++) {
    s += vnoise(x, y, seed + i * 977) * amp;
    tot += amp;
    amp *= 0.55;
    x *= 2.07;
    y *= 2.07;
  }
  return s / tot;
}

/* The grain coordinates, shared by the colour and by the relief: one definition, so a groove can
 * never end up where the colour says there is no vein. `grain` is the axis the fil follows on that
 * piece — the same rule the cut list uses — so a render cannot show veins running across a door the
 * shop cut lengthwise. */
function grainUV(p, x, y, z, out) {
  const g = p.grain;
  if (g === 'y') { out[0] = x * 0.85 + z * 0.4; out[1] = y * 0.075; }
  else if (g === 'z') { out[0] = x * 0.85 + y * 0.3; out[1] = z * 0.075; }
  else { out[0] = y * 0.85 + z * 0.3; out[1] = x * 0.075; }
  return out;
}
const frac1 = (v) => v - Math.floor(v);

export function surfaceColor(p, mat, x, y, z, out, fine = true) {
  const uv = UV;
  grainUV(p, x, y, z, uv);
  const u = uv[0];
  const v = uv[1];
  const sh = p.shade || 1;
  if (mat.kind === 'weave') {
    /* Cloth is not a panel. What the eye reads on a garment is the slow column of light running down
     * its drape, with a thread count on top of it — and both come from the world position rather than
     * from a UV a box does not have, so a fold keeps its weave when the panel turns. Below the second
     * bounce only the drape survives: a weave nobody sees directly cannot alias either. */
    const s = mat.seed;
    const drape = fbm((x + z) * 0.62, y * 0.05, 2, s);
    let t = (drape - 0.5) * 0.55;
    if (fine) t += (vnoise((x + z) * mat.warp, y * 0.9, s + 21) - 0.5) * 0.2
      + (vnoise((x + z) * 0.9, y * mat.weft, s + 41) - 0.5) * 0.16;
    const c = t > 0 ? mat.vein : mat.dark;
    const k = Math.min(1, Math.abs(t)) * (fine ? 1 : 0.55);
    out[0] = (mat.albedo[0] + (c[0] - mat.albedo[0]) * k) * sh;
    out[1] = (mat.albedo[1] + (c[1] - mat.albedo[1]) * k) * sh;
    out[2] = (mat.albedo[2] + (c[2] - mat.albedo[2]) * k) * sh;
    return out;
  }
  if (mat.kind === 'mirror') {
    /* Silvered float has no figure of its own, but a perfectly flat albedo makes the plate look like
     * painted card once the reflection leaves frame. A slow drift toward the backing tone — one noise
     * call, no ring, no streak — is what reads as *glass with a coating* rather than as a grey panel. */
    const n = fine ? fbm(u * 0.02, v * 0.02, 1, mat.seed) - 0.5 : 0;
    const t = n * 0.12;
    out[0] = (mat.albedo[0] + (mat.vein[0] - mat.albedo[0]) * t) * sh;
    out[1] = (mat.albedo[1] + (mat.vein[1] - mat.albedo[1]) * t) * sh;
    out[2] = (mat.albedo[2] + (mat.vein[2] - mat.albedo[2]) * t) * sh;
    return out;
  }
  if (mat.kind === 'solid') {
    if (!fine) {
      out[0] = mat.albedo[0] * sh;
      out[1] = mat.albedo[1] * sh;
      out[2] = mat.albedo[2] * sh;
      return out;
    }
    const n = fbm(u * 0.05, v * 0.2, 2, mat.seed);
    const t = 0.1 * (n - 0.5);
    out[0] = mat.albedo[0] + (mat.dark[0] - mat.albedo[0]) * t;
    out[1] = mat.albedo[1] + (mat.dark[1] - mat.albedo[1]) * t;
    out[2] = mat.albedo[2] + (mat.dark[2] - mat.albedo[2]) * t;
    return out;
  }
  const fr = String(mat.freq).split(' ');
  const fu = Number(fr[0]) || 0.02;
  const fv = Number(fr[1]) || 0.12;
  const pore = fine ? fbm(u * 0.2, v * 0.08, 1, mat.seed + 71) - 0.5 : 0;
  let t;
  if (mat.kind === 'stone') {
    const n = fbm(u * fv * 1.5, v * fu * 1.5 * 1.2, fine ? 2 : 1, mat.seed);
    t = Math.min(1, Math.max(0, n * 1.1 - 0.1 + pore * 0.9));
  } else if (fine) {
    /* Oak foil is a flat colour with darker streaks pulled along the fil, not a stripe. The broad
     * term decides how this part of the board reads, the narrow one is the grain, and both drift
     * slowly down the panel — a ring function here made the doors look like corrugated card.
     *
     * `fine` off (second bounce and deeper) drops the noise: a grain you cannot see directly cannot
     * alias either, and it halves the cost of the path. The octave count stays low because the fourth
     * and fifth levels land below a pixel at print distance and turn oak into sand. */
    const broad = fbm(u * 0.05, v * 0.06, 2, mat.seed);
    const streak = fbm(u * 0.22, v * 0.05, 2, mat.seed + 31);
    /* Flat-sawn veneer is not only streaks. The growth rings are cylinders around a trunk, so on a
     * board cut off the quarter they project as long arcs that open and close down the panel — the
     * "cathedral" figure a joiner recognises as oak — and the open pores are short dashes that run
     * with the fil. A parabolic ring term buys both for a few multiplies. */
    const arc = Math.abs(frac1((u + 0.022 * (v - mat.ringC) * (v - mat.ringC)) * 0.1) - 0.5) * 2;
    const pores = Math.max(0, vnoise(u * 0.6, v * 0.02, mat.seed + 91) - 0.56) * 2.3;
    t = Math.min(1, Math.max(0, (broad - 0.5) * 0.8 + Math.pow(Math.max(0, streak - 0.5) * 2, 1.7) * 0.7
      + (0.52 - arc) * 0.4 + Math.min(1, pores) * 0.26 - 0.04));
  } else {
    t = 0.4;
  }
  const mix = (mat.kind === 'stone' ? 0.6 : 0.72) * (fine ? 1 : 0.6);
  out[0] = (mat.albedo[0] + (mat.vein[0] - mat.albedo[0]) * t * mix) * sh;
  out[1] = (mat.albedo[1] + (mat.vein[1] - mat.albedo[1]) * t * mix) * sh;
  out[2] = (mat.albedo[2] + (mat.vein[2] - mat.albedo[2]) * t * mix) * sh;
  return out;
}

/* --- micro-relief ---------------------------------------------------------------------------
 * A pressed board has grooves along its fil and a woven cloth has thread crossings; both throw the
 * highlight off by a degree or two. That deviation — not the colour — is what makes a surface read
 * as a material instead of as a painted box, and it is the cheapest quality a path tracer can buy:
 * two extra noise taps on the first two bounces, no geometry.
 *
 * The height field reuses `grainUV`, so a groove always sits on the vein the colour draws, and it is
 * sampled along two tangents built from the geometric normal, so it works on a yawed door leaf too. */
const UV = [0, 0];
const UV2 = [0, 0];

function relief(p, mat, x, y, z) {
  const uv = grainUV(p, x, y, z, UV2);
  const u = uv[0];
  const v = uv[1];
  if (mat.kind === 'weave') {
    // warp and weft at their own pitch: the crossing points are the highlights on a knit
    return vnoise(u * mat.warp * 0.5, v * 0.6, mat.seed + 21) * 0.6
      + vnoise(u * 0.6, v * mat.weft * 0.5, mat.seed + 41) * 0.4;
  }
  if (mat.kind === 'wood') {
    return vnoise(u * 0.22, v * 0.05, mat.seed + 31) * 0.7 + vnoise(u * 0.6, v * 0.02, mat.seed + 91) * 0.3;
  }
  if (mat.kind === 'stone') return vnoise(u * 0.3, v * 0.3, mat.seed + 7);
  return vnoise(u * 0.06, v * 0.06, mat.seed + 3);
}

/* Perturbed normal into `out`. `strength` scales the whole effect (0 turns it off, which is what the
 * draft tier does to stay cheap and what a test does to compare against the flat shading). */
export function bumpNormal(p, mat, x, y, z, nx, ny, nz, out, strength = 1) {
  const k = (mat.bump || 0) * strength;
  if (!k) {
    out[0] = nx;
    out[1] = ny;
    out[2] = nz;
    return out;
  }
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  let t1x = 0;
  let t1y = 0;
  let t1z = 0;
  if (ax <= ay && ax <= az) t1x = 1;
  else if (ay <= az) t1y = 1;
  else t1z = 1;
  const d = t1x * nx + t1y * ny + t1z * nz;
  t1x -= nx * d;
  t1y -= ny * d;
  t1z -= nz * d;
  const l1 = Math.hypot(t1x, t1y, t1z) || 1;
  t1x /= l1;
  t1y /= l1;
  t1z /= l1;
  const t2x = ny * t1z - nz * t1y;
  const t2y = nz * t1x - nx * t1z;
  const t2z = nx * t1y - ny * t1x;
  // Half a centimetre: a grain groove is a fraction of a millimetre in the shop, but at the distance
  // this frame is shot one pixel already covers several, and a finer step only measures noise.
  const e = 0.5;
  const h0 = relief(p, mat, x, y, z);
  const g1 = (relief(p, mat, x + t1x * e, y + t1y * e, z + t1z * e) - h0) / e;
  const g2 = (relief(p, mat, x + t2x * e, y + t2y * e, z + t2z * e) - h0) / e;
  const s = k * 2.4;
  let bx = nx - s * (g1 * t1x + g2 * t2x);
  let by = ny - s * (g1 * t1y + g2 * t2y);
  let bz = nz - s * (g1 * t1z + g2 * t2z);
  const l = Math.hypot(bx, by, bz) || 1;
  bx /= l;
  by /= l;
  bz /= l;
  // Never let the relief turn a face away from the viewer: a flipped normal means a self-shadow and
  // a black freckle the size of a pore.
  if (bx * nx + by * ny + bz * nz <= 0.05) {
    out[0] = nx;
    out[1] = ny;
    out[2] = nz;
    return out;
  }
  out[0] = bx;
  out[1] = by;
  out[2] = bz;
  return out;
}

function cross3(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  v[0] /= l;
  v[1] /= l;
  v[2] /= l;
  return v;
}
function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/* --- lighting -------------------------------------------------------------------------------
 * Rect lights are sampled directly (one shadow ray each) and the sky is analytic, so a soft window
 * plus ambient costs one ray per light instead of a thousand random ones. The bounce carries the
 * colour bleed: a melamine interior tinted by the clothes in front of it. */
export function envColor(env, dx, dy, dz, out) {
  const up = dy > 0 ? Math.min(1, dy) : 0;
  const dn = dy < 0 ? Math.min(1, -dy) : 0;
  const a = env.amb * env.dim;
  out[0] = (env.sky[0] * (0.34 + 0.66 * up) + env.ground[0] * dn * 0.7) * a;
  out[1] = (env.sky[1] * (0.34 + 0.66 * up) + env.ground[1] * dn * 0.7) * a;
  out[2] = (env.sky[2] * (0.34 + 0.66 * up) + env.ground[2] * dn * 0.7) * a;
  return out;
}

export function prepare(scene, opts = {}) {
  scene.bounces = Math.min(MAX_DEPTH, opts.bounces == null ? 3 : opts.bounces);
  scene.exposure = opts.exposure == null ? 1 : opts.exposure;
  scene.bump = opts.bump == null ? 1 : opts.bump;
  for (const li of scene.lights) {
    const cr = cross3(li.u, li.v);
    li.n = norm3([cr[0], cr[1], cr[2]]);
    li.area = Math.hypot(cr[0], cr[1], cr[2]);
    li.uu = li.u[0] * li.u[0] + li.u[1] * li.u[1] + li.u[2] * li.u[2];
    li.vv = li.v[0] * li.v[0] + li.v[1] * li.v[1] + li.v[2] * li.v[2];
    /* `power` was tuned by eye at furniture distance against an unnormalised Lambert lobe, so the
     * emitter has to carry the PI that the physical BRDF now divides by. Without this the whole
     * room reads as flat ambient: the lamps stop making shadows and the fronts lose their modelling. */
    const k = Math.PI * 0.42;
    li.lr = li.color[0] * li.power * k;
    li.lg = li.color[1] * li.power * k;
    li.lb = li.color[2] * li.power * k;
  }
  scene.bvh = buildBvh(scene.prims);
  scene.keyLights = scene.lights.slice(0, 2);
  /* Once per frame: the boxes a shadow ray could pass through. A ray that misses every one of them
   * takes the old early-out walk, so a glazed row costs the nearest-hit descent only on the rays that
   * actually cross glass rather than on every light sample in the frame. */
  scene.glass = scene.prims.some((pr) => !!materialOf(pr).transmit);
  scene.panes = scene.glass ? scene.prims.filter((pr) => !!materialOf(pr).transmit) : null;
  return scene;
}

function crossesPane(scene, ro, rd, tMax) {
  for (const pr of scene.panes) {
    const a = pr.aabb;
    if (slabHit(a[0], a[1], a[2], a[3], a[4], a[5], ro[0], ro[1], ro[2], rd[0], rd[1], rd[2], tMax)) return true;
  }
  return false;
}

/* Filmic shoulder + gamma. Without tone mapping every white panel clips into a flat blob and the
 * chant lines disappear next to the window highlight. */
export function tonemap(v, exposure) {
  const x = v * exposure < 0 ? 0 : v * exposure;
  const y = (x * (x + 0.35)) / (x * (0.82 * x + 1.6) + 0.14);
  return y < 0 ? 0 : y > 1 ? 1 : y;
}
const enc = (v) => {
  const g = Math.pow(v < 0 ? 0 : v > 1 ? 1 : v, 1 / 2.2);
  return g * 255 > 255 ? 255 : g * 255 < 0 ? 0 : Math.round(g * 255);
};

const PI = Math.PI;
const TWO_PI = Math.PI * 2;
let TX = 0;
let TY = 0;
let TZ = 0;
let BTX = 0;
let BTY = 0;
let BTZ = 0;

function frame(Nx, Ny, Nz) {
  const hz0 = Math.abs(Nz) > 0.9 ? 0 : 1;
  const d0 = Nx * (hz0 ? 0 : 1) + Nz * hz0;
  let tx = (hz0 ? 0 : 1) - Nx * d0;
  let ty = -Ny * d0;
  let tz = hz0 - Nz * d0;
  const tl = Math.hypot(tx, ty, tz) || 1;
  TX = tx / tl;
  TY = ty / tl;
  TZ = tz / tl;
  BTX = Ny * TZ - Nz * TY;
  BTY = Nz * TX - Nx * TZ;
  BTZ = Nx * TY - Ny * TX;
}

function ggxD(NdH, a) {
  if (NdH <= 0) return 0;
  const a2 = a * a;
  const den = NdH * NdH * (a2 - 1) + 1;
  return a2 / (PI * den * den);
}

function g1GGX(Nd, a) {
  if (Nd <= 0) return 0;
  const a2 = a * a;
  return (2 * Nd) / (Nd + Math.sqrt(a2 + (1 - a2) * Nd * Nd));
}

function visGGX(a, NdV, NdL, VdH) {
  if (NdV <= 0 || NdL <= 0 || VdH <= 0) return 0;
  const a2 = a * a;
  const vv = NdL * Math.sqrt(NdV * NdV * (1 - a2) + a2);
  const vl = NdV * Math.sqrt(NdL * NdL * (1 - a2) + a2);
  return 0.5 / Math.max(1e-8, vv + vl);
}

function ggxPdf(D, NdV, VdH, a) {
  if (NdV <= 0 || VdH <= 0) return 0;
  return Math.max(0, D * g1GGX(NdV, a) * VdH / Math.max(1e-6, NdV));
}

function fresnel(f0, VdH) {
  const m = Math.pow(1 - Math.max(0, VdH), 5);
  return f0 + (1 - f0) * m;
}

/* Fresnel for a dielectric interface, exact rather than Schlick. The (1−cos)⁵ form cannot say what
 * happens on the *inside* of a pane, and the inside is where a glass shelf does its most glassy thing:
 * past 41.8° the ray cannot leave, and the far face becomes a mirror along the length of the row. */
export function fresnelDielectric(ci, ct, n1, n2) {
  const rs = (n1 * ci - n2 * ct) / (n1 * ci + n2 * ct);
  const rp = (n1 * ct - n2 * ci) / (n1 * ct + n2 * ci);
  return (rs * rs + rp * rp) * 0.5;
}

/* Snell as a vector formula. `nx,ny,nz` must face the incoming ray (so the dot product is negative) and
 * `eta` is ηi/ηt. On total internal reflection the direction comes back mirrored and the function says
 * false — the caller keeps the same weight, because at that point the interface reflects everything. */
export function refractDir(ix, iy, iz, nx, ny, nz, eta, out) {
  const ci = -(ix * nx + iy * ny + iz * nz);
  const k = eta * eta * (1 - ci * ci);
  if (k > 1) {
    out[0] = ix + 2 * ci * nx;
    out[1] = iy + 2 * ci * ny;
    out[2] = iz + 2 * ci * nz;
    return false;
  }
  const ct = Math.sqrt(1 - k);
  out[0] = eta * ix + (eta * ci - ct) * nx;
  out[1] = eta * iy + (eta * ci - ct) * ny;
  out[2] = eta * iz + (eta * ci - ct) * nz;
  return true;
}

let BR0 = 0;
let BR1 = 0;
let BR2 = 0;
let BPDF = 0;

function bsdfEval(mat, ar, ag, ab, Nx, Ny, Nz, Vx, Vy, Vz, Lx, Ly, Lz, metal, pDiff, pSpec, pCoat, a, ac, f0) {
  BR0 = 0;
  BR1 = 0;
  BR2 = 0;
  BPDF = 0;
  const NdL = Nx * Lx + Ny * Ly + Nz * Lz;
  if (NdL <= 0) return;
  const NdV = Math.max(1e-5, Nx * Vx + Ny * Vy + Nz * Vz);
  let Hx = Vx + Lx;
  let Hy = Vy + Ly;
  let Hz = Vz + Lz;
  const hl = Math.hypot(Hx, Hy, Hz);
  if (hl < 1e-7) return;
  Hx /= hl;
  Hy /= hl;
  Hz /= hl;
  const VdH = Vx * Hx + Vy * Hy + Vz * Hz;
  const NdH = Nx * Hx + Ny * Hy + Nz * Hz;
  if (VdH <= 0 || NdH <= 0) return;

  if (pDiff > 0) {
    const Fd = fresnel(f0, VdH);
    const sheen = 1 + Math.pow(1 - NdV, 3) * (mat.sheen || 0) * 0.65;
    const kd = ((1 - Fd) * pDiff * sheen * (1 - (mat.coat || 0) * 0.12)) / PI;
    BR0 += ar * kd;
    BR1 += ag * kd;
    BR2 += ab * kd;
    BPDF += pDiff * NdL / PI;
  }
  if (pSpec > 0) {
    const D = ggxD(NdH, a);
    const V = visGGX(a, NdV, NdL, VdH);
    const pdf = ggxPdf(D, NdV, VdH, a);
    if (metal) {
      BR0 += D * V * fresnel(ar, VdH) * pSpec;
      BR1 += D * V * fresnel(ag, VdH) * pSpec;
      BR2 += D * V * fresnel(ab, VdH) * pSpec;
    } else {
      const F = fresnel(f0, VdH);
      BR0 += D * V * F * pSpec;
      BR1 += D * V * F * pSpec;
      BR2 += D * V * F * pSpec;
    }
    BPDF += pSpec * pdf;
  }
  if (pCoat > 0) {
    const D = ggxD(NdH, ac);
    const V = visGGX(ac, NdV, NdL, VdH);
    const F = fresnel(0.04, VdH);
    BR0 += D * V * F * pCoat;
    BR1 += D * V * F * pCoat;
    BR2 += D * V * F * pCoat;
    BPDF += pCoat * ggxPdf(D, NdV, VdH, ac);
  }
  if (!Number.isFinite(BR0) || BR0 < 0) BR0 = 0;
  if (!Number.isFinite(BR1) || BR1 < 0) BR1 = 0;
  if (!Number.isFinite(BR2) || BR2 < 0) BR2 = 0;
  if (!Number.isFinite(BPDF) || BPDF < 0) BPDF = 0;
}

function sampleCosine(Nx, Ny, Nz, u1, u2, out) {
  frame(Nx, Ny, Nz);
  const r = Math.sqrt(Math.max(0, u1));
  const phi = TWO_PI * u2;
  const x = r * Math.cos(phi);
  const y = r * Math.sin(phi);
  const z = Math.sqrt(Math.max(0, 1 - u1));
  out[0] = TX * x + BTX * y + Nx * z;
  out[1] = TY * x + BTY * y + Ny * z;
  out[2] = TZ * x + BTZ * y + Nz * z;
  return norm3(out);
}

export function sampleVNDF(rough, Nx, Ny, Nz, Vx, Vy, Vz, u1, u2, out) {
  const a = Math.max(0.0016, rough * rough);
  frame(Nx, Ny, Nz);
  let vx = Vx * TX + Vy * TY + Vz * TZ;
  let vy = Vx * BTX + Vy * BTY + Vz * BTZ;
  let vz = Vx * Nx + Vy * Ny + Vz * Nz;
  const vl = Math.hypot(vx, vy, vz) || 1;
  vx /= vl;
  vy /= vl;
  vz /= vl;
  if (vz < 0) {
    vx = -vx;
    vy = -vy;
    vz = -vz;
  }
  const lensq = vx * vx + vy * vy;
  let t1x;
  let t1y;
  let t1z;
  if (lensq > 1e-12) {
    const inv = 1 / Math.sqrt(lensq);
    t1x = -vy * inv;
    t1y = vx * inv;
    t1z = 0;
  } else {
    t1x = 1;
    t1y = 0;
    t1z = 0;
  }
  const t2x = vy * t1z - vz * t1y;
  const t2y = vz * t1x - vx * t1z;
  const t2z = vx * t1y - vy * t1x;
  const r = Math.sqrt(Math.max(0, Math.min(1, u1)));
  const phi = TWO_PI * u2;
  let x = r * Math.cos(phi);
  let y = r * Math.sin(phi);
  const s = 0.5 * (1 + vz);
  y = (1 - s) * Math.sqrt(Math.max(0, 1 - x * x)) + s * y;
  const hz = Math.sqrt(Math.max(0, 1 - x * x - y * y));
  const nhx = x * t1x + y * t2x + vx * hz;
  const nhy = x * t1y + y * t2y + vy * hz;
  const nhz = x * t1z + y * t2z + vz * hz;
  const nl = Math.hypot(nhx, nhy, nhz) || 1;
  const Hx = TX * nhx / nl + BTX * nhy / nl + Nx * nhz / nl;
  const Hy = TY * nhx / nl + BTY * nhy / nl + Ny * nhz / nl;
  const Hz = TZ * nhx / nl + BTZ * nhy / nl + Nz * nhz / nl;
  const VdH = Vx * Hx + Vy * Hy + Vz * Hz;
  if (VdH <= 0) return false;
  out[0] = 2 * VdH * Hx - Vx;
  out[1] = 2 * VdH * Hy - Vy;
  out[2] = 2 * VdH * Hz - Vz;
  if (out[0] * Nx + out[1] * Ny + out[2] * Nz <= 0) return false;
  norm3(out);
  return true;
}

function lightHit(lights, ro, rd, tMax, res) {
  res.i = -1;
  res.t = tMax;
  if (tMax <= EPS || !lights.length) return res;
  for (let i = 0; i < lights.length; i++) {
    const li = lights[i];
    const n = li.n;
    const denom = rd[0] * n[0] + rd[1] * n[1] + rd[2] * n[2];
    if (denom >= 0) continue;
    const t = ((li.c[0] - ro[0]) * n[0] + (li.c[1] - ro[1]) * n[1] + (li.c[2] - ro[2]) * n[2]) / denom;
    if (t <= EPS || t >= res.t) continue;
    const px = ro[0] + rd[0] * t - li.c[0];
    const py = ro[1] + rd[1] * t - li.c[1];
    const pz = ro[2] + rd[2] * t - li.c[2];
    const lu = (px * li.u[0] + py * li.u[1] + pz * li.u[2]) / li.uu;
    if (lu < -1 || lu > 1) continue;
    const lv = (px * li.v[0] + py * li.v[1] + pz * li.v[2]) / li.vv;
    if (lv < -1 || lv > 1) continue;
    res.i = i;
    res.t = t;
  }
  return res;
}

export function shade(scene, ro, rd, rng, depth, out, prefound, gout) {
  const hit = hitPool[depth];
  const found = prefound === undefined ? intersect(scene.bvh, ro, rd, hit, 1e6) : prefound;
  if (found < 0) {
    if (gout && depth === 0) {
      gout[0] = -rd[0];
      gout[1] = -rd[1];
      gout[2] = -rd[2];
      gout[3] = 1e6;
      gout[4] = -1;
    }
    envColor(scene.env, rd[0], rd[1], rd[2], out);
    return out;
  }
  const p = scene.prims[hit.i];
  const mat = materialOf(p);
  const fine = depth < 2;
  const alb = rgbPool[ALB];
  surfaceColor(p, mat, hit.p[0], hit.p[1], hit.p[2], alb, fine);
  /* The thin faces of a board carry the PVC band, not the foil. `thin` is the axis the board was
   * cut to (18 mm for a côté, 3 mm for a fond), so any face square to another axis is an edge the
   * atelier bands — edge colour, and the slightly wetter gloss real chant has. A glazed row is the
   * one thin board that gets no band: the shop polishes its arris instead, so the sides stay glass. */
  const glass = !!mat.transmit;
  const thin = p.thin;
  const onEdge = !glass && thin != null && p.e[thin] <= 2.6 && hit.axis !== thin;
  if (onEdge) {
    alb[0] += (mat.edge[0] - alb[0]) * 0.88;
    alb[1] += (mat.edge[1] - alb[1]) * 0.88;
    alb[2] += (mat.edge[2] - alb[2]) * 0.88;
  }
  const rough = onEdge ? Math.min(mat.rough, 0.24) : mat.rough;
  const spec = onEdge ? Math.max(mat.spec, 0.34) : mat.spec;
  // The geometric normal stays the truth: shadow rays leave the real face and the bounce origin is
  // offset along it, so a pore cannot pinch a black freckle out of its own shadow.
  const Gx = hit.n[0];
  const Gy = hit.n[1];
  const Gz = hit.n[2];
  /* The relief bends only the SHADING normal. A pressed chant is smooth and metal takes its shape from
   * the mesh, so neither gets bumped. */
  let Nx = Gx;
  let Ny = Gy;
  let Nz = Gz;
  if (fine && !onEdge && mat.bump) {
    const bn = rgbPool[BUMP];
    bumpNormal(p, mat, hit.p[0], hit.p[1], hit.p[2], Gx, Gy, Gz, bn, scene.bump == null ? 1 : scene.bump);
    Nx = bn[0];
    Ny = bn[1];
    Nz = bn[2];
  }
  const hx = hit.p[0];
  const hy = hit.p[1];
  const hz = hit.p[2];
  const Vx = -rd[0];
  const Vy = -rd[1];
  const Vz = -rd[2];
  const NdV = Math.max(0.03, Nx * Vx + Ny * Vy + Nz * Vz);
  const ar = Math.min(1, Math.max(0, alb[0]));
  const ag = Math.min(1, Math.max(0, alb[1]));
  const ab = Math.min(1, Math.max(0, alb[2]));
  if (gout && depth === 0) {
    gout[0] = Nx;
    gout[1] = Ny;
    gout[2] = Nz;
    gout[3] = hit.t;
    gout[4] = ar;
    gout[5] = ag;
    gout[6] = ab;
  }
  let or = 0;
  let og = 0;
  let ob = 0;
  const metal = mat.metal;
  const coat = mat.coat || 0;
  const pCoat = glass ? 0 : coat > 0 ? Math.min(0.4, coat * 0.35) : 0;
  /* A pane has no diffuse term to speak of: light leaves it either reflected (the GGX lobe below, whose
   * bsdfEval pdf then stays honest) or transmitted (the branch after the ambient), and the split between
   * them is the interface's own Fresnel rather than a roulette. */
  const pSpec = glass ? 1 : metal ? 1 - pCoat : (1 - pCoat) * Math.min(0.75, 0.05 + spec * 0.55);
  const pDiff = glass ? 0 : Math.max(0, 1 - pCoat - pSpec);
  const a = Math.max(0.0016, rough * rough);
  const roughC = coat > 0 ? Math.max(0.07, 0.07 + (1 - coat) * 0.18) : rough;
  const ac = coat > 0 ? Math.max(0.0025, roughC * roughC) : a;
  const f0 = mat.f0 != null ? mat.f0 : Math.min(0.16, 0.03 + spec * 0.12);
  const lights = depth === 0 ? scene.lights : scene.keyLights;

  // Bounces only see the two studio lamps. A strip light inside a column barely contributes to the
  // light leaving a shelf, and the shadow rays it costs are the whole render budget. The primary
  // surface pays for two points per lamp because one area sample turns the edge of a softbox into
  // visible speckle across every chant line.
  const lightSamples = depth === 0 ? 2 : 1;
  const lightWeight = 1 / lightSamples;
  for (const li of lights) {
    if (!(li.area > 0)) continue;
    for (let ls = 0; ls < lightSamples; ls++) {
      const sx = rng.next() * 2 - 1;
      const sy = rng.next() * 2 - 1;
      const px = li.c[0] + li.u[0] * sx + li.v[0] * sy;
      const py = li.c[1] + li.u[1] * sx + li.v[1] * sy;
      const pz = li.c[2] + li.u[2] * sx + li.v[2] * sy;
      const dx = px - hx;
      const dy = py - hy;
      const dz = pz - hz;
      const d2 = dx * dx + dy * dy + dz * dz;
      const d = Math.sqrt(d2) || 1;
      const lx = dx / d;
      const ly = dy / d;
      const lz = dz / d;
      const NdL = Nx * lx + Ny * ly + Nz * lz;
      const LdN = -(li.n[0] * lx + li.n[1] * ly + li.n[2] * lz);
      if (NdL <= 0 || LdN <= 0) continue;
      /* Solid angle of the card as seen from the surface. The +area/2 keeps a sample that lands on
       * the lamp itself from exploding, which is the price of one shadow ray per light. */
      const solid = (li.area * LdN) / (d2 + li.area * 0.5);
      // A strip light under a shelf contributes nothing to the wall across the room, and the shadow
      // ray it would cost is the most expensive line in the kernel.
      if (NdL * solid < 0.004) continue;
      const sro = roPool[SHADOW];
      const srd = rdPool[SHADOW];
      sro[0] = hx + Gx * 0.14;
      sro[1] = hy + Gy * 0.14;
      sro[2] = hz + Gz * 0.14;
      srd[0] = lx;
      srd[1] = ly;
      srd[2] = lz;
      let sh = null;
      if (scene.panes && crossesPane(scene, sro, srd, d - 0.25)) {
        const st = shadowTint(scene, sro, srd, d - 0.25);
        if (!st) continue;
        sh = st;
      } else if (occluded(scene.bvh, sro, srd, d - 0.25)) continue;
      /* Area-light roughness capture. A 60 × 80 softbox is ~0.04 sr wide from the door front, but a
       * GGX lobe polished to rough 0.16 reflects it as a razor: two light samples per pixel either
       * land dead on the highlight or miss it entirely, which is how a handle loses its sheen and a
       * chant line gains a glitter. Widening alpha by that solid angle draws the lobe at the size the
       * emitter actually subtends — the same blur the lamp would produce if it were traced as an
       * environment. The bounce keeps the true alpha, because there the ray already is the lobe. */
      const aN = Math.min(1, a + solid * 0.8);
      const acN = Math.min(1, ac + solid * 0.8);
      bsdfEval(mat, ar, ag, ab, Nx, Ny, Nz, Vx, Vy, Vz, lx, ly, lz, metal, pDiff, pSpec, pCoat, aN, acN, f0);
      if (BPDF <= 0) continue;
      const pdfLight = d2 / (li.area * LdN);
      const mis = pdfLight / (pdfLight + BPDF);
      const w = solid * lightWeight * NdL * mis;
      if (sh) {
        or += li.lr * BR0 * w * sh[0];
        og += li.lg * BR1 * w * sh[1];
        ob += li.lb * BR2 * w * sh[2];
      } else {
        or += li.lr * BR0 * w;
        og += li.lg * BR1 * w;
        ob += li.lb * BR2 * w;
      }
    }
  }

  /* The analytic room is the diffuse ambient term. Binary environment samples make the wall read as
   * salt-and-pepper before the denoiser can decide whether it is grain or detail; the lamps, their
   * shadow rays and the bounce already carry the real occlusion, so the ambient stays smooth. */
  const amb = rgbPool[ENVC];
  envColor(scene.env, Nx, Ny, Nz, amb);
  const sheen = (mat.sheen || 0) * Math.pow(1 - NdV, 3) * 0.55;
  const kenv = glass ? 0 : metal ? 0.18 : (0.55 * NdV + sheen) * (1 - coat * 0.35);
  or += ar * amb[0] * kenv;
  og += ag * amb[1] * kenv;
  ob += ab * amb[2] * kenv;

  /* The second face, which is what makes a glazed row a glazed row instead of a pale board: Snell in,
   * the far wall of the box found by one more descent, Snell out, and the light beyond weighted by what
   * the two interfaces give back and by the absorption over the centimetres the ray spends inside. The
   * η² etendue factors a plate costs at each face cancel across the pair, so the term carries Fresnel
   * and Beer-Lambert only. Always traced, never rouetted — a shelf that arrives speckled is worse than a
   * shelf that costs one extra path. */
  if (glass) {
    const ior = mat.ior || GLASS_IOR;
    const eta = 1 / ior;
    const ci1 = Math.max(0.02, -(rd[0] * Gx + rd[1] * Gy + rd[2] * Gz));
    const sin1 = eta * eta * (1 - ci1 * ci1);
    const F1 = fresnelDielectric(ci1, sin1 < 1 ? Math.sqrt(1 - sin1) : ci1, 1, ior);
    const d1 = rdPool[depth + 1];
    const o1 = roPool[depth + 1];
    const face2 = hitPool[depth + 1];
    if (sin1 < 1) {
      refractDir(rd[0], rd[1], rd[2], Gx, Gy, Gz, eta, d1);
      o1[0] = hx - Gx * 0.12;
      o1[1] = hy - Gy * 0.12;
      o1[2] = hz - Gz * 0.12;
      if (intersect(scene.bvh, o1, d1, face2, 1e6) === hit.i && face2.t > 0) {
        const n2x = face2.n[0];
        const n2y = face2.n[1];
        const n2z = face2.n[2];
        const inner = face2.t + 0.12;
        const ci2 = Math.max(0.02, d1[0] * n2x + d1[1] * n2y + d1[2] * n2z);
        const sin2 = ior * ior * (1 - ci2 * ci2);
        const F2 = sin2 < 1 ? fresnelDielectric(ci2, Math.sqrt(1 - sin2), ior, 1) : 1;
        const sig = mat.absorb || GLASS_ABSORB;
        /* Past 41.8° the far face stops handing light back and returns all of it to the inside, so the
         * weight of the continuation is the reflection rather than the transmission: the ray below is
         * mirrored, and a pane that keeps what it was given is exactly what a glazed shelf edge looks like. */
        const tPair = (1 - F1) * (sin2 < 1 ? 1 - F2 : 1);
        o1[0] += d1[0] * face2.t + n2x * 0.12;
        o1[1] += d1[1] * face2.t + n2y * 0.12;
        o1[2] += d1[2] * face2.t + n2z * 0.12;
        /* refractDir reads its direction as plain numbers, so writing the exit ray back over the
         * internal one is safe — and it keeps the child on the pools[depth+1] slot the rest of the
         * kernel already hands to depth+1, instead of borrowing the slot it will scratch into. */
        if (sin2 < 1) refractDir(d1[0], d1[1], d1[2], -n2x, -n2y, -n2z, ior, d1);
        else {
          d1[0] = d1[0] + 2 * ci2 * n2x;
          d1[1] = d1[1] + 2 * ci2 * n2y;
          d1[2] = d1[2] + 2 * ci2 * n2z;
        }
        const sub2 = rgbPool[depth + 1];
        if (depth + 1 >= scene.bounces) envColor(scene.env, d1[0], d1[1], d1[2], sub2);
        else shade(scene, o1, d1, rng, depth + 1, sub2);
        or += sub2[0] * tPair * Math.exp(-sig[0] * inner);
        og += sub2[1] * tPair * Math.exp(-sig[1] * inner);
        ob += sub2[2] * tPair * Math.exp(-sig[2] * inner);
      }
    }
  }

  if (depth >= scene.bounces) {
    out[0] = or;
    out[1] = og;
    out[2] = ob;
    return out;
  }
  const nro = roPool[depth + 1];
  const nrd = rdPool[depth + 1];
  nro[0] = hx + Gx * 0.12;
  nro[1] = hy + Gy * 0.12;
  nro[2] = hz + Gz * 0.12;
  const uLobe = rng.next();
  let diffuseLobe = false;
  if (uLobe < pCoat) {
    if (!sampleVNDF(roughC, Nx, Ny, Nz, Vx, Vy, Vz, rng.next(), rng.next(), nrd)) {
      out[0] = or;
      out[1] = og;
      out[2] = ob;
      return out;
    }
  } else if (uLobe < pCoat + pSpec) {
    if (!sampleVNDF(rough, Nx, Ny, Nz, Vx, Vy, Vz, rng.next(), rng.next(), nrd)) {
      out[0] = or;
      out[1] = og;
      out[2] = ob;
      return out;
    }
  } else {
    diffuseLobe = true;
    sampleCosine(Nx, Ny, Nz, rng.next(), rng.next(), nrd);
  }
  const bounceNdL = Nx * nrd[0] + Ny * nrd[1] + Nz * nrd[2];
  if (bounceNdL <= 0) {
    out[0] = or;
    out[1] = og;
    out[2] = ob;
    return out;
  }
  bsdfEval(mat, ar, ag, ab, Nx, Ny, Nz, Vx, Vy, Vz, nrd[0], nrd[1], nrd[2], metal, pDiff, pSpec, pCoat, a, ac, f0);
  if (BPDF <= 1e-8) {
    out[0] = or;
    out[1] = og;
    out[2] = ob;
    return out;
  }
  const pathPdf = BPDF;
  const tr = (BR0 * bounceNdL) / BPDF;
  const tg = (BR1 * bounceNdL) / BPDF;
  const tb = (BR2 * bounceNdL) / BPDF;
  const childHit = intersect(scene.bvh, nro, nrd, hitPool[depth + 1], 1e6);
  const lres = lightPool[depth];
  lightHit(lights, nro, nrd, childHit >= 0 ? hitPool[depth + 1].t : 1e6, lres);
  const sub = rgbPool[depth + 1];
  /* Only a glossy ray is allowed to look at a lamp. The next-event term above already pays for the
   * light arriving at this surface, so a diffuse ray that happens to land on the softbox measures a
   * second bounce nobody sees — and it buys it with a spike ~5× the average, which is the salt-and-
   * pepper the matte fronts were covered in. A specular ray keeps it: that is the lamp's reflection
   * in a chant edge, and its pdf is high enough that the weight stays near one. */
  if (lres.i >= 0) {
    if (!diffuseLobe) {
      const li = lights[lres.i];
      const cosL = -(nrd[0] * li.n[0] + nrd[1] * li.n[1] + nrd[2] * li.n[2]);
      if (cosL > 0) {
        const pdfLight = (lres.t * lres.t) / (li.area * cosL);
        const mis = pathPdf / (pathPdf + pdfLight);
        or += li.lr * tr * mis;
        og += li.lg * tg * mis;
        ob += li.lb * tb * mis;
      }
    }
  } else if (childHit < 0) {
    if (!diffuseLobe) {
      envColor(scene.env, nrd[0], nrd[1], nrd[2], sub);
      const pdfEnv = Math.max(1e-7, bounceNdL / PI);
      const mis = pathPdf / (pathPdf + pdfEnv);
      or += sub[0] * tr * mis;
      og += sub[1] * tg * mis;
      ob += sub[2] * tb * mis;
    }
  } else {
    shade(scene, nro, nrd, rng, depth + 1, sub, childHit);
    or += sub[0] * tr;
    og += sub[1] * tg;
    ob += sub[2] * tb;
  }
  out[0] = or;
  out[1] = og;
  out[2] = ob;
  return out;
}


/* One pixel of one sample, as linear radiance. `rng` can be a plain generator or a QMC stream that
 * the caller has already reset to (pixel, sample count); the sub-pixel offset walks that stream
 * instead of clustering random points, which is what stops a 60 cm chant line crawling.
 *
 * With `cam.aperture` the eye becomes a thin lens: the ray leaves a point on a disc instead of a
 * point, aimed at the focal plane. Everything in front of and behind the rail then softens by the
 * same law, which is how a shop photograph says "this is a room, not a model". */
export function samplePixel(scene, cam, ix, iy, w, h, sample, rng, out3, gout) {
  const px = (ix + (sample * 0.7548776662 + rng.next() * 0.3) % 1) / w;
  const py = (iy + (sample * 0.5698402910 + rng.next() * 0.3) % 1) / h;
  const nx = (px * 2 - 1) * cam.aspect;
  const ny = 1 - py * 2;
  const rd = rdPool[0];
  rd[0] = cam.fwd[0] + cam.right[0] * nx * cam.tan + cam.up[0] * ny * cam.tan;
  rd[1] = cam.fwd[1] + cam.right[1] * nx * cam.tan + cam.up[1] * ny * cam.tan;
  rd[2] = cam.fwd[2] + cam.right[2] * nx * cam.tan + cam.up[2] * ny * cam.tan;
  norm3(rd);
  let ox = cam.pos[0];
  let oy = cam.pos[1];
  let oz = cam.pos[2];
  if (cam.aperture && cam.focusDist) {
    const a = cam.aperture;
    const u = (rng.next() + rng.next() - 1) * a; // triangular disc, no sqrt
    const vv = (rng.next() + rng.next() - 1) * a;
    ox += cam.right[0] * u + cam.up[0] * vv;
    oy += cam.right[1] * u + cam.up[1] * vv;
    oz += cam.right[2] * u + cam.up[2] * vv;
    const fd = cam.focusDist / Math.max(1e-3, rd[0] * cam.fwd[0] + rd[1] * cam.fwd[1] + rd[2] * cam.fwd[2]);
    rd[0] = cam.pos[0] + rd[0] * fd - ox;
    rd[1] = cam.pos[1] + rd[1] * fd - oy;
    rd[2] = cam.pos[2] + rd[2] * fd - oz;
    norm3(rd);
  }
  const origin = roPool[0];
  origin[0] = ox;
  origin[1] = oy;
  origin[2] = oz;
  const c = shade(scene, origin, rd, rng, 0, rgbPool[0], undefined, gout);
  out3[0] = c[0];
  out3[1] = c[1];
  out3[2] = c[2];
  return out3;
}

/* One sample is unbiased and unbounded. A diffuse ray that happens to land whole on the LED strip
 * measures the lamp once and pays for it with a spike several times the pixel's own average, and the
 * running mean carries that grain for the rest of the frame: at eight samples it is still a white dot
 * twenty steps above a matte front, and only the final tier is allowed a denoiser to clean it.
 *
 * The ceiling comes from the samples this pixel already holds, so a genuinely bright area — where the
 * mean is high because the light really is there — keeps everything it traced, while a spike standing
 * over a flat neighbourhood is folded back into it. The first sample has no neighbourhood, so it is
 * measured against the frame's own p99 (≈1.9 linear) instead of against nothing. Dividing all three
 * channels by one factor keeps the hue: a clamp must not tint. */
const CAP_FIRST = 1.9;
const CAP_FLOOR = 0.42;
const CAP_REL = 2.4;

export function capSample(accum, o, n, c) {
  const y = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  if (y <= 0) return c;
  const cap = n > 0 ? CAP_FLOOR + (CAP_REL * (accum[o] + accum[o + 1] + accum[o + 2])) / (3 * n) : CAP_FIRST;
  if (y <= cap) return c;
  const k = cap / y;
  c[0] *= k;
  c[1] *= k;
  c[2] *= k;
  return c;
}

/* One sweep of a row band added into the linear accumulator. Without `opts`, every pixel receives the
 * named sweep's sample. With per-pixel `counts`, a converged flat area can stop early while a noisy
 * chant edge keeps its budget, and the paint divides each pixel by the samples it actually took. */
export function sampleBand(scene, cam, w, h, y0, y1, sample, rng, accum, opts) {
  const c = rgbPool[0];
  const counts = opts && opts.counts;
  const done = opts && opts.done;
  const max = opts && opts.maxSamples;
  const means = opts && opts.means;
  const varSum = opts && opts.varSum;
  const threshold = opts && opts.threshold ? opts.threshold : 0;
  const minSamples = opts && opts.minSamples != null ? opts.minSamples : 6;
  const qmc = opts && opts.qmc;
  const clamp = !opts || opts.clamp !== false;
  const seed = opts && opts.seed ? opts.seed : 0;
  const fixedMax = typeof max === 'number' ? max : 0;
  const gnorm = opts && opts.normal;
  const gdepth = opts && opts.depth;
  const galb = opts && opts.albedo;
  const gs = galb ? Math.max(1, opts.albedoScale || 1) : 1;
  const gaw = Math.ceil(w / gs);
  const gbuf = gnorm || gdepth || galb ? GBUF : null;
  for (let iy = y0; iy < y1; iy++) {
    for (let ix = 0; ix < w; ix++) {
      const p = iy * w + ix;
      const n = counts ? counts[p] : sample;
      const limit = counts ? (fixedMax || max[p]) : sample + 1;
      if ((counts && n >= limit) || (done && done[p])) continue;
      const stream = qmc || rng;
      if (qmc) qmc.reset(ix, iy, n, seed);
      const o = p * 3;
      if (gbuf) {
        gbuf[0] = 0;
        gbuf[1] = 0;
        gbuf[2] = 0;
        gbuf[3] = 0;
        gbuf[4] = 0;
        gbuf[5] = 0;
        gbuf[6] = 0;
      }
      samplePixel(scene, cam, ix, iy, w, h, n, stream, c, gbuf);
      if (clamp) capSample(accum, o, counts ? n : sample, c);
      accum[o] += c[0];
      accum[o + 1] += c[1];
      accum[o + 2] += c[2];
      /* The denoiser needs to know which pixels look at the same face. Luminance alone cannot tell a
       * chant line from a grain of noise, so the shading normal, the camera distance and the surface
       * albedo ride along as running sums and are averaged once the frame is done. */
      if (gbuf) {
        if (gnorm) {
          gnorm[o] += gbuf[0];
          gnorm[o + 1] += gbuf[1];
          gnorm[o + 2] += gbuf[2];
        }
        if (galb) {
          /* On a coarse grid the block, not the pixel, owns the slot: a 4K frame carries a quarter of the
           * guide. The driver divides a cell by samples × gs², since gs² pixels each contributed. */
          const go = gs > 1 ? (((iy / gs) | 0) * gaw + ((ix / gs) | 0)) * 3 : o;
          galb[go] += gbuf[4];
          galb[go + 1] += gbuf[5];
          galb[go + 2] += gbuf[6];
        }
        if (gdepth) gdepth[p] += gbuf[3];
      }
      if (counts) counts[p] = n + 1;
      if (means && varSum) {
        const y = (c[0] + c[1] + c[2]) * 0.3333333333;
        const m = means[p];
        const nextN = n + 1;
        if (n === 0) {
          means[p] = y;
          varSum[p] = 0;
        } else {
          const delta = y - m;
          const updated = m + delta / nextN;
          means[p] = updated;
          varSum[p] += delta * (y - updated);
        }
        if (done && threshold && nextN >= minSamples && varSum[p] / Math.max(1, nextN - 1) < threshold) {
          done[p] = 1;
        }
      }
    }
  }
  return accum;
}

/* Linear accumulator → screen pixels. Tone mapping happens here, once per paint, so averaging many
 * samples stays physically right and the preview never washes out as it refines.
 *
 * `invN` divides inside the loop instead of the caller copying the whole frame into a scratch buffer
 * first: at 3840 × 2160 that copy is 100 MB of allocation and 100 MB of traffic per repaint.
 * `vignette` is the lens falloff, applied while the value is still linear, which is where a real
 * corner darkening happens. `counts` overrides the single divisor with the samples each pixel took. */
export function paintAccum(accum, w, h, data, exposure, invN = 1, vignette = 0, counts = null) {
  let o = 0;
  let k = 0;
  for (let iy = 0; iy < h; iy++) {
    const cy = (iy + 0.5) / h - 0.5;
    for (let ix = 0; ix < w; ix++, o += 4, k += 3) {
      const cx = (ix + 0.5) / w - 0.5;
      const vg = vignette ? 1 - vignette * (cx * cx + cy * cy) * 3.2 : 1;
      const factor = counts ? invN / (counts[k / 3] || 1) : invN;
      data[o] = enc(tonemap(accum[k] * factor * vg, exposure));
      data[o + 1] = enc(tonemap(accum[k + 1] * factor * vg, exposure));
      data[o + 2] = enc(tonemap(accum[k + 2] * factor * vg, exposure));
      data[o + 3] = 255;
    }
  }
  return data;
}

/* --- post filters ---------------------------------------------------------------------------
 * A 4K frame at ten samples per pixel is honest light but visible grain. Production buys the clean
 * picture back with a denoiser, not with two hundred samples, because the samples cost minutes and
 * the filter costs seconds. Both work on the LINEAR averaged frame, before tone mapping, so a
 * smoothed value cannot invent a highlight the light never delivered. */

/* Fireflies, before anything edge-aware runs. A diffuse ray that happens to hit the LED strip whole
 * drops the lamp's entire energy into one pixel-sample, and after four sweeps that is a single white
 * grain twenty times brighter than its neighbours. The àrous blur below is designed to protect
 * discontinuities — which is exactly the wrong instinct for an isolated spike, because its range
 * kernel reads the spike as a chant line and keeps it. So an outlier is compared with its own ring:
 * when the ring is flat (the spread of its eight luma values is small) and the centre still stands far
 * outside it, the centre cannot be detail, and it is replaced by the ring's own colour. A real edge
 * fails the flatness test and is left exactly where it was. */
export function clampFireflies(buf, w, h, tol = 0.12) {
  for (let iy = 1; iy < h - 1; iy++) {
    for (let ix = 1; ix < w - 1; ix++) {
      const c = (iy * w + ix) * 3;
      const L = (buf[c] + buf[c + 1] + buf[c + 2]) * 0.3333;
      let sum = 0;
      let mn = Infinity;
      let mx = -Infinity;
      let mr = 0;
      let mg = 0;
      let mb = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = ((iy + dy) * w + ix) * 3;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const k = row + dx * 3;
          const r = buf[k];
          const g = buf[k + 1];
          const b = buf[k + 2];
          const l = (r + g + b) * 0.3333;
          sum += l;
          if (l < mn) mn = l;
          if (l > mx) mx = l;
          mr += r;
          mg += g;
          mb += b;
        }
      }
      const mean = sum * 0.125;
      const thr = tol * mean + 0.004;
      if (mx - mn > 0.16 * (mean + 0.03) || Math.abs(L - mean) < thr) continue;
      buf[c] = mr * 0.125;
      buf[c + 1] = mg * 0.125;
      buf[c + 2] = mb * 0.125;
    }
  }
  return buf;
}

/* One pass of the àrous ladder: the joint bilateral, over the whole frame at full resolution.
 * it. `P.arow`/`P.acol` exist when the albedo guide was captured coarser than the picture — two table
 * lookups per tap instead of a divide, and the blur itself never leaves full resolution. */
function blurLevel(L, rad, P) {
  const w = L.w;
  const h = L.h;
  const src = L.src;
  const dst = L.dst;
  const guide = L.guide;
  const gnorm = L.normal;
  const gdepth = L.depth;
  const galb = L.albedo;
  const gnoise = L.noise;
  const arow = P.arow;
  const acol = P.acol;
  const sigmaL = P.sigmaL;
  const kn = P.kn;
  const kd = P.kd;
  const kw = P.kw;
  const gain = P.gain;
  const cap = P.cap;
  const guided = P.guided;
  const spatial = P.spatial;
  const n = w * h;
  for (let i = 0, g = 0; i < n; i++, g += 3) {
    guide[i] = (src[g] + src[g + 1] + src[g + 2]) * 0.3333;
  }
  for (let iy = 0; iy < h; iy++) {
    const y0 = Math.max(0, iy - rad);
    const y1 = Math.min(h - 1, iy + rad);
    for (let ix = 0; ix < w; ix++) {
      const x0 = Math.max(0, ix - rad);
      const x1 = Math.min(w - 1, ix + rad);
      const c = (iy * w + ix) * 3;
      const gi = iy * w + ix;
      const gl = guide[gi];
      const cnr = gnorm ? c : 0;
      const car = galb ? (arow ? arow[iy] + acol[ix] : c) : 0;
      const ni0 = gnorm ? gnorm[cnr] : 0;
      const ni1 = gnorm ? gnorm[cnr + 1] : 0;
      const ni2 = gnorm ? gnorm[cnr + 2] : 0;
      const ai0 = galb ? galb[car] : 0;
      const ai1 = galb ? galb[car + 1] : 0;
      const ai2 = galb ? galb[car + 2] : 0;
      const di = gdepth ? gdepth[gi] : 0;
      const relI = gnoise ? Math.min(1, gnoise[gi] / (gl + 0.08)) : 0;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sw = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const dy = (yy - iy) * (yy - iy);
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          const dx = (xx - ix) * (xx - ix);
          const gj = row + xx;
          const k = gj * 3;
          const dl = guide[gj] - gl;
          let shape = 1;
          if (gnorm) {
            const dn = 1 - (ni0 * gnorm[k] + ni1 * gnorm[k + 1] + ni2 * gnorm[k + 2]);
            shape /= 1 + dn * kn;
          }
          if (gdepth) {
            const dj = gdepth[gj];
            const rel = Math.abs(di - dj) / (0.5 * (di + dj) + 1);
            shape /= 1 + (rel / kd) * (rel / kd);
          }
          if (galb) {
            const ak = arow ? arow[yy] + acol[xx] : k;
            const dr = ai0 - galb[ak];
            const dg = ai1 - galb[ak + 1];
            const db = ai2 - galb[ak + 2];
            shape /= 1 + (dr * dr + dg * dg + db * db) * kw;
          }
          /* Variance opens the luma window, but only as far as the guides allow and only by a
           * fraction of each pixel's own light. Capped, because past about four times sigmaL the
           * window stops being a filter and becomes a smudge: the grain metric keeps improving
           * while the metal handles dissolve into the door board behind them. */
          const open = guided ? Math.min(cap, gain * shape * (relI + (gnoise ? Math.min(1, gnoise[gj] / (guide[gj] + 0.08)) : 0))) : 0;
          const sl = sigmaL * (1 + open);
          const wgt = Math.exp(-(dl * dl) / (sl * sl + 1e-9)) * Math.exp(-(dx + dy) * spatial) * shape;
          sr += src[k] * wgt;
          sg += src[k + 1] * wgt;
          sb += src[k + 2] * wgt;
          sw += wgt;
        }
      }
      dst[c] = sr / sw;
      dst[c + 1] = sg / sw;
      dst[c + 2] = sb / sw;
    }
  }
}

/* Edge-aware àrous blur: a few widening steps, guided by luminance so a chant line or the shadow
 * edge of a door survives while flat panels and cloth lose their grain noise. `scratch` lets the
 * caller hand over a buffer it no longer needs (the driver gives up its accumulator when the frame
 * finishes) instead of asking a shop laptop for another hundred megabytes.
 *
 * Luminance alone cannot decide whether a bright pixel is a 2 mm chant or a GGX glint, because both
 * change the value by the same amount. `normal` (unit vectors, 3 floats per pixel) and `depth` say
 * which pixels look at the same face: a glint on a matte door shares its normal and its distance
 * with its neighbours and gets averaged, while the door gap fails both tests and stays sharp.
 *
 * `noise` is the standard error of each pixel's own sample mean, which the adaptive books already
 * measured. It opens the luma window only in proportion to the pixel's own brightness, and only while
 * the three guides agree: a panel still flickering between samples gets averaged, a well-sampled dark
 * chant line keeps its neighbours out of it.
 *
 * `albedoScale` says the albedo was captured on a coarser grid than the picture (one value per
 * `scale × scale` block). A 4K frame cannot afford 99 MB of guide on the shop laptop, and the guide only
 * has to answer "same face or not", which is a question about centimetres, not pixels. The blur stays at
 * full resolution, so nothing is smoothed that the coarse grid could not have seen. */
export function denoise(buf, w, h, opts = {}) {
  const iters = opts.iters == null ? 3 : opts.iters;
  const strength = opts.strength == null ? 1 : opts.strength;
  const ascale = Math.max(1, opts.albedoScale == null ? 1 : opts.albedoScale);
  const n = w * h;
  const need = n * 3;
  const other = opts.scratch && opts.scratch.length >= need ? opts.scratch : new Float32Array(need);
  const guide = opts.guide && opts.guide.length >= n ? opts.guide : new Float32Array(n);
  const gnorm = opts.normal && opts.normal.length >= need ? opts.normal : null;
  const gdepth = opts.depth && opts.depth.length >= n ? opts.depth : null;
  const aneed = Math.ceil(w / ascale) * Math.ceil(h / ascale) * 3;
  const galb = opts.albedo && opts.albedo.length >= aneed ? opts.albedo : null;
  const gnoise = opts.noise && opts.noise.length >= n ? opts.noise : null;
  const sigmaL = (opts.edge == null ? 0.055 : opts.edge) * strength;
  // 1 − dot(Ni, Nj): a board facet turns by more than a grain of noise, so it is penalised harder.
  const kn = (opts.normalWeight == null ? 40 : opts.normalWeight) / Math.max(0.25, strength);
  const kd = (opts.depthWeight == null ? 0.02 : opts.depthWeight) * Math.max(0.5, strength);
  const kw = opts.albedoWeight == null ? 26 : opts.albedoWeight;
  /* Variance buys window width, but as a FRACTION of the pixel's own light. An absolute standard error
   * is the wrong unit: a bright door and a dark handle a few centimetres in front of it carry the same
   * σ, so widening by σ let the door swallow the handle and the metal disappeared into the board. */
  const gain = opts.noiseGain == null ? 8 : opts.noiseGain;
  const cap = opts.noiseCap == null ? 3 : opts.noiseCap;
  const guided = !!(gnorm || gdepth || gnoise || galb);
  /* The blur stays at full resolution at every level. Reaching further by blurring a quarter-scale copy
   * instead (a true àrous pyramid) was tried and measured: on a four-pixel groove it cleaned the panel
   * less than widening the luma window did, and filled the groove in five times over — a guide that was
   * averaged away cannot protect what it can no longer see. */
  const aw = Math.ceil(w / ascale);
  const arow = galb && ascale > 1 ? new Int32Array(h) : null;
  const acol = arow ? new Int32Array(w) : null;
  if (arow) {
    for (let y = 0; y < h; y++) arow[y] = ((y / ascale) | 0) * aw * 3;
    for (let x = 0; x < w; x++) acol[x] = ((x / ascale) | 0) * 3;
  }
  const P = { sigmaL, kn, kd, kw, gain, cap, guided, spatial: 1, arow, acol };
  if (opts.clamp !== false) clampFireflies(buf, w, h, opts.clamp == null ? 0.12 : opts.clamp);
  let src = buf;
  let dst = other;
  for (let it = 0; it < iters; it++) {
    const rad = Math.max(1, 1 << it);
    P.spatial = 1 / (2 * (rad * rad) * (strength || 1));
    blurLevel({ w, h, src, dst, guide, normal: gnorm, depth: gdepth, albedo: galb, noise: gnoise }, rad, P);
    const t = src;
    src = dst;
    dst = t;
  }
  // the last pass landed in the scratch: put it back where the caller reads from
  if (src !== buf) buf.set(src.subarray(0, need));
  return buf;
}

/* Bloom: the bright parts of the frame, blurred and added back. An LED strip under a shelf is a few
 * centimetres of emissive plastic; painted flat it reads as a white sticker, and a real photograph of
 * it shows light spilling onto the neighbouring boards. Downsampled by `step`, so the cost is a few
 * hundred thousand operations whatever the frame size. */
export function bloom(buf, w, h, opts = {}) {
  const step = Math.max(2, opts.step || 8);
  const thr = opts.threshold == null ? 0.62 : opts.threshold;
  const amt = opts.strength == null ? 0.5 : opts.strength;
  const bw = Math.max(1, Math.ceil(w / step));
  const bh = Math.max(1, Math.ceil(h / step));
  const n = bw * bh;
  const small = new Float32Array(n * 3);
  const cnt = new Float32Array(n);
  const tmp = new Float32Array(n * 3);
  for (let iy = 0; iy < h; iy++) {
    const by = Math.min(bh - 1, (iy / step) | 0);
    for (let ix = 0; ix < w; ix++) {
      const k = (iy * w + ix) * 3;
      const l = (buf[k] + buf[k + 1] + buf[k + 2]) * 0.3333;
      // `!(l > thr)` rather than `l <= thr`: a filter widens whatever it sees, and one bad pixel
      // silently carried by the bright pass would smear across the whole frame.
      if (!(l > thr)) continue;
      const bx = Math.min(bw - 1, (ix / step) | 0);
      const q = (by * bw + bx) * 3;
      const gain = (l - thr) / (l + 1e-6);
      small[q] += buf[k] * gain;
      small[q + 1] += buf[k + 1] * gain;
      small[q + 2] += buf[k + 2] * gain;
      cnt[by * bw + bx]++;
    }
  }
  // a downsampled cell is a MEAN of the pixels that landed in it. Summed, a step of 8 would hand
  // the highlight sixty-four times its energy and the whole wardrobe would glow.
  for (let i = 0, q = 0; i < n; i++, q += 3) {
    const c = cnt[i];
    if (!c) continue;
    small[q] /= c;
    small[q + 1] /= c;
    small[q + 2] /= c;
  }
  const rad = Math.max(1, opts.radius || 2);
  for (let pass = 0; pass < 2; pass++) {
    const src = small;
    for (let iy = 0; iy < bh; iy++) {
      for (let ix = 0; ix < bw; ix++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let wn = 0;
        for (let d = -rad; d <= rad; d++) {
          const xx = ix + d;
          if (xx < 0 || xx >= bw) continue;
          const k = (iy * bw + xx) * 3;
          const wgt = rad + 1 - Math.abs(d);
          r += src[k] * wgt;
          g += src[k + 1] * wgt;
          b += src[k + 2] * wgt;
          wn += wgt;
        }
        const q = (iy * bw + ix) * 3;
        tmp[q] = r / wn;
        tmp[q + 1] = g / wn;
        tmp[q + 2] = b / wn;
      }
    }
    small.set(tmp);
    for (let iy = 0; iy < bh; iy++) {
      for (let ix = 0; ix < bw; ix++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let wn = 0;
        for (let d = -rad; d <= rad; d++) {
          const yy = iy + d;
          if (yy < 0 || yy >= bh) continue;
          const k = (yy * bw + ix) * 3;
          const wgt = rad + 1 - Math.abs(d);
          r += src[k] * wgt;
          g += src[k + 1] * wgt;
          b += src[k + 2] * wgt;
          wn += wgt;
        }
        const q = (iy * bw + ix) * 3;
        tmp[q] = r / wn;
        tmp[q + 1] = g / wn;
        tmp[q + 2] = b / wn;
      }
    }
    small.set(tmp);
  }
  for (let iy = 0; iy < h; iy++) {
    const fy = Math.min(bh - 1.001, iy / step);
    const y0 = fy | 0;
    const ty = fy - y0;
    const y1 = Math.min(bh - 1, y0 + 1);
    for (let ix = 0; ix < w; ix++) {
      const fx = Math.min(bw - 1.001, ix / step);
      const x0 = fx | 0;
      const tx = fx - x0;
      const x1 = Math.min(bw - 1, x0 + 1);
      const a = (y0 * bw + x0) * 3;
      const b2 = (y0 * bw + x1) * 3;
      const c = (y1 * bw + x0) * 3;
      const d = (y1 * bw + x1) * 3;
      const k = (iy * w + ix) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const top = small[a + ch] + (small[b2 + ch] - small[a + ch]) * tx;
        const bot = small[c + ch] + (small[d + ch] - small[c + ch]) * tx;
        buf[k + ch] += (top + (bot - top) * ty) * amt;
      }
    }
  }
  return buf;
}

