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
const POOL = MAX_DEPTH + 4;
const ALB = MAX_DEPTH + 2;
const ENVC = MAX_DEPTH + 1;
const SHADOW = MAX_DEPTH + 3;

export function mulberry32(a) {
  let t = a >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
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
};
const scale = (c, k) => [Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k)];
const phase = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) % 9973;
};

const cache = new Map();
export function materialOf(p) {
  const toneKey = p.tone && !p.mat
    ? 'tone:' + p.tone + (p.metal ? 'm' : 'd') + (p.matte || 0) + (p.cloth ? 'w' + (p.fabric || '') : '')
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
      metal: false,
      kind: L.kind || 'solid',
      rough: Math.max(0.08, (0.66 - sheen * 0.52) * 0.75),
      spec: 0.05 + sheen * 0.55,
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

/* Albedo at a point. `grain` is the axis the fil follows on that piece — the same rule the cut
 * list uses — so a render cannot show veins running across a door the shop cut lengthwise.
 *
 * `fine` off (second bounce and deeper) drops the noise: a grain you cannot see directly cannot
 * alias either, and it halves the cost of the path. The octave count is capped because the fourth
 * and fifth levels land below a pixel at print distance and turn oak into sand. */
export function surfaceColor(p, mat, x, y, z, out, fine = true) {
  const g = p.grain;
  let u;
  let v;
  if (g === 'y') { u = x * 0.85 + z * 0.4; v = y * 0.075; }
  else if (g === 'z') { u = x * 0.85 + y * 0.3; v = z * 0.075; }
  else { u = y * 0.85 + z * 0.3; v = x * 0.075; }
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
     * slowly down the panel — a ring function here made the doors look like corrugated card. */
    const broad = fbm(u * 0.05, v * 0.06, 2, mat.seed);
    const streak = fbm(u * 0.22, v * 0.05, 2, mat.seed + 31);
    t = Math.min(1, Math.max(0, (broad - 0.5) * 0.85 + Math.pow(Math.max(0, streak - 0.5) * 2, 1.7) * 0.8 - 0.04));
  } else {
    t = 0.4;
  }
  const mix = (mat.kind === 'stone' ? 0.6 : 0.72) * (fine ? 1 : 0.6);
  out[0] = (mat.albedo[0] + (mat.vein[0] - mat.albedo[0]) * t * mix) * sh;
  out[1] = (mat.albedo[1] + (mat.vein[1] - mat.albedo[1]) * t * mix) * sh;
  out[2] = (mat.albedo[2] + (mat.vein[2] - mat.albedo[2]) * t * mix) * sh;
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
  for (const li of scene.lights) {
    const cr = cross3(li.u, li.v);
    li.n = norm3([cr[0], cr[1], cr[2]]);
    li.area = Math.hypot(cr[0], cr[1], cr[2]);
  }
  scene.bvh = buildBvh(scene.prims);
  scene.keyLights = scene.lights.slice(0, 2);
  return scene;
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

export function shade(scene, ro, rd, rng, depth, out) {
  const hit = hitPool[depth];
  const found = intersect(scene.bvh, ro, rd, hit, 1e6);
  if (found < 0) {
    envColor(scene.env, rd[0], rd[1], rd[2], out);
    return out;
  }
  const p = scene.prims[hit.i];
  const mat = materialOf(p);
  const alb = rgbPool[ALB];
  surfaceColor(p, mat, hit.p[0], hit.p[1], hit.p[2], alb, depth < 2);
  /* The thin faces of a board carry the PVC band, not the foil. `thin` is the axis the board was
   * cut to (18 mm for a côté, 3 mm for a fond), so any face square to another axis is an edge the
   * atelier bands — edge colour, and the slightly wetter gloss real chant has. */
  const thin = p.thin;
  const onEdge = thin != null && p.e[thin] <= 2.6 && hit.axis !== thin;
  if (onEdge) {
    alb[0] += (mat.edge[0] - alb[0]) * 0.88;
    alb[1] += (mat.edge[1] - alb[1]) * 0.88;
    alb[2] += (mat.edge[2] - alb[2]) * 0.88;
  }
  const rough = onEdge ? Math.min(mat.rough, 0.24) : mat.rough;
  const spec = onEdge ? Math.max(mat.spec, 0.34) : mat.spec;
  const Nx = hit.n[0];
  const Ny = hit.n[1];
  const Nz = hit.n[2];
  const hx = hit.p[0];
  const hy = hit.p[1];
  const hz = hit.p[2];
  const Vx = -rd[0];
  const Vy = -rd[1];
  const Vz = -rd[2];
  const NdV = Math.max(0.03, Nx * Vx + Ny * Vy + Nz * Vz);
  const ar = alb[0];
  const ag = alb[1];
  const ab = alb[2];
  let or = 0;
  let og = 0;
  let ob = 0;
  const metal = mat.metal;

  // Bounces only see the two studio lamps. A strip light inside a column barely contributes to the
  // light leaving a shelf, and the shadow rays it costs are the whole render budget.
  for (const li of depth === 0 ? scene.lights : scene.keyLights) {
    const sx = (rng() - 0.5) * 0.5;
    const sy = (rng() - 0.5) * 0.5;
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
    const falloff = (li.area * LdN) / (d2 + li.area * 0.5);
    // A strip light under a shelf contributes nothing to the wall across the room, and the shadow
    // ray it would cost is the most expensive line in the kernel.
    if (NdL * LdN * falloff < 0.004) continue;
    const sro = roPool[SHADOW];
    const srd = rdPool[SHADOW];
    sro[0] = hx + Nx * 0.14;
    sro[1] = hy + Ny * 0.14;
    sro[2] = hz + Nz * 0.14;
    srd[0] = lx;
    srd[1] = ly;
    srd[2] = lz;
    if (occluded(scene.bvh, sro, srd, d - 0.25)) continue;
    const lr = li.color[0] * li.power * falloff * NdL * 0.32;
    const lg = li.color[1] * li.power * falloff * NdL * 0.32;
    const lb = li.color[2] * li.power * falloff * NdL * 0.32;
    const kd = metal ? 0.06 : 1;
    or += ar * lr * kd;
    og += ag * lg * kd;
    ob += ab * lb * kd;
    if (spec > 0.02) {
      let vx = lx + Vx;
      let vy = ly + Vy;
      let vz = lz + Vz;
      const vl = Math.hypot(vx, vy, vz) || 1;
      vx /= vl;
      vy /= vl;
      vz /= vl;
      const NdH = Math.max(0, Nx * vx + Ny * vy + Nz * vz);
      const gloss = Math.max(3, 2 / Math.max(0.02, rough * rough));
      const s = Math.pow(NdH, gloss) * spec * falloff * (metal ? 1 : 0.75);
      or += li.color[0] * li.power * s;
      og += li.color[1] * li.power * s;
      ob += li.color[2] * li.power * s;
    }
  }

  const envc = rgbPool[ENVC];
  envColor(scene.env, Nx, Ny, Nz, envc);
  const kenv = metal ? 0.35 : 0.55 * NdV;
  or += ar * envc[0] * kenv;
  og += ag * envc[1] * kenv;
  ob += ab * envc[2] * kenv;
  /* Cloth is fuzzy: the fibres standing at the surface throw the room back at grazing angles, which is
   * the pale rim a real shirt has where it turns away from the lamp. A tighter highlight cannot fake
   * it, because that would follow the light and this follows the view. */
  if (mat.sheen) {
    const rim = Math.pow(1 - NdV, 3) * mat.sheen * 0.55;
    or += ar * (envc[0] + 0.22) * rim;
    og += ag * (envc[1] + 0.22) * rim;
    ob += ab * (envc[2] + 0.22) * rim;
  }

  if (depth >= scene.bounces) {
    out[0] = or;
    out[1] = og;
    out[2] = ob;
    return out;
  }
  const glossy = spec > 0.3 && rough < 0.32;
  const nro = roPool[depth + 1];
  const nrd = rdPool[depth + 1];
  nro[0] = hx + Nx * 0.12;
  nro[1] = hy + Ny * 0.12;
  nro[2] = hz + Nz * 0.12;
  if (glossy && rng() < 0.6) {
    const d = 2 * (rd[0] * Nx + rd[1] * Ny + rd[2] * Nz);
    nrd[0] = rd[0] - 2 * Nx * d;
    nrd[1] = rd[1] - 2 * Ny * d;
    nrd[2] = rd[2] - 2 * Nz * d;
    const sub = rgbPool[depth + 1];
    shade(scene, nro, nrd, rng, depth + 1, sub);
    const f = (0.05 + spec * 0.55) * NdV;
    out[0] = or + sub[0] * f;
    out[1] = og + sub[1] * f;
    out[2] = ob + sub[2] * f;
    return out;
  }
  cosineHemi(Nx, Ny, Nz, rng, nrd);
  const sub = rgbPool[depth + 1];
  shade(scene, nro, nrd, rng, depth + 1, sub);
  const k = metal ? Math.min(1, ar + ag + ob) * 0.8 : 0.82;
  out[0] = or + sub[0] * ar * k;
  out[1] = og + sub[1] * ag * k;
  out[2] = ob + sub[2] * ab * k;
  return out;
}

/* Cosine-weighted hemisphere: the pdf cancels the Lambert cosθ, so one sample = one unit of
 * radiance and a diffuse wall converges in a handful of samples instead of hundreds. */
function cosineHemi(Nx, Ny, Nz, rng, out) {
  const a = rng() * Math.PI * 2;
  const r1 = rng();
  const s = Math.sqrt(Math.max(0, 1 - r1));
  const ca = Math.cos(a) * s;
  const sa = Math.sin(a) * s;
  const hz0 = Math.abs(Nz) > 0.9 ? 0 : 1;
  const d0 = Nx * (hz0 ? 0 : 1) + Nz * hz0;
  let tx = (hz0 ? 0 : 1) - Nx * d0;
  let ty = -Ny * d0;
  let tz = hz0 - Nz * d0;
  const tl = Math.hypot(tx, ty, tz) || 1;
  tx /= tl;
  ty /= tl;
  tz /= tl;
  const bx = Ny * tz - Nz * ty;
  const by = Nz * tx - Nx * tz;
  const bz = Nx * ty - Ny * tx;
  out[0] = tx * ca + Nx * Math.sqrt(r1) + bx * sa;
  out[1] = ty * ca + Ny * Math.sqrt(r1) + by * sa;
  out[2] = tz * ca + Nz * Math.sqrt(r1) + bz * sa;
  return norm3(out);
}

/* One pixel of one sample, as linear radiance. The sub-pixel offset walks an R2 low-discrepancy
 * sequence across the sample index and keeps only a small random dither, so 64 samples spread over
 * the whole pixel square instead of clustering — that is what stops a 60 cm chant line crawling. */
export function samplePixel(scene, cam, ix, iy, w, h, sample, rng, out3) {
  const px = (ix + (sample * 0.7548776662 + rng() * 0.3) % 1) / w;
  const py = (iy + (sample * 0.5698402910 + rng() * 0.3) % 1) / h;
  const nx = (px * 2 - 1) * cam.aspect;
  const ny = 1 - py * 2;
  const rd = rdPool[0];
  rd[0] = cam.fwd[0] + cam.right[0] * nx * cam.tan + cam.up[0] * ny * cam.tan;
  rd[1] = cam.fwd[1] + cam.right[1] * nx * cam.tan + cam.up[1] * ny * cam.tan;
  rd[2] = cam.fwd[2] + cam.right[2] * nx * cam.tan + cam.up[2] * ny * cam.tan;
  norm3(rd);
  const c = shade(scene, cam.pos, rd, rng, 0, rgbPool[0]);
  out3[0] = c[0];
  out3[1] = c[1];
  out3[2] = c[2];
  return out3;
}

/* One full sweep of a row band for one sample, added into the linear accumulator. The band is the
 * unit the UI schedules, so a shop laptop paints as it goes instead of freezing on a big render. */
export function sampleBand(scene, cam, w, h, y0, y1, sample, rng, accum) {
  const c = rgbPool[0];
  for (let iy = y0; iy < y1; iy++) {
    for (let ix = 0; ix < w; ix++) {
      samplePixel(scene, cam, ix, iy, w, h, sample, rng, c);
      const o = (iy * w + ix) * 3;
      accum[o] += c[0];
      accum[o + 1] += c[1];
      accum[o + 2] += c[2];
    }
  }
  return accum;
}

/* Linear accumulator → screen pixels. Tone mapping happens here, once per paint, so averaging many
 * samples stays physically right and the preview never washes out as it refines. */
export function paintAccum(accum, w, h, data, exposure) {
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    const k = i * 3;
    data[o] = enc(tonemap(accum[k], exposure));
    data[o + 1] = enc(tonemap(accum[k + 1], exposure));
    data[o + 2] = enc(tonemap(accum[k + 2], exposure));
    data[o + 3] = 255;
  }
  return data;
}

