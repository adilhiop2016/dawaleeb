/* Reading a QR symbol back off a photograph, with no library and no network.
 *
 * The atelier already writes its own codes (`qr.js`: byte mode, level L, ≤ 90 characters), so a sticker
 * that leaves this app can come back into it. This file is the mirror of that encoder: the module layout,
 * the format-strip positions, the zigzag order and the block split are reproduced from `qr.js` rather
 * than restated from the standard, so the two cannot drift apart and disagree about what a codeword is.
 *
 * What a photographed sticker actually costs is the front half. The paper is tilted, the light is one lamp
 * over a bench, and the code is 22 mm of a 62 × 40 label. Hence an adaptive binarisation (a local mean,
 * not a global threshold — a shadow across a sheet is not a module), the 1:1:3:1:1 run signature for the
 * three finder patterns, and a projective grid (the same four-point homography `photo.js` solves for an
 * offcut) sampled with a five-point majority vote per module. The format strip carries a BCH code, so it
 * doubles as an oracle: if the grid is misread, the 15 bits do not decode, and the caller tries the next
 * triple instead of trusting a plausible-looking string.
 *
 * Versions 1–10 only — that covers every label this app prints (a 90-character payload lands on version 4
 * or 5) and any short supplier code. A denser symbol needs the platform's reader, which `main.js` prefers
 * when the browser has one: `BarcodeDetector` corrects errors better than a hand-rolled decoder will, so
 * it is the fast path and this is the fallback that works on every engine, offline, from a file.
 */
import { solveH, applyH } from './photo.js';

/* ---- tables: [level][version], version 0 is padding, versions 1..10 ---- */
const TABLES = [
  { name: 'L', bits: 0b01, ecc: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18], blocks: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4] },
  { name: 'M', bits: 0b00, ecc: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26], blocks: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4] },
  { name: 'Q', bits: 0b11, ecc: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24], blocks: [-1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5] },
  { name: 'H', bits: 0b10, ecc: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28], blocks: [-1, 1, 1, 2, 4, 4, 4, 5, 5, 8, 8] },
];
const MAX_VER = 10;
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

function rawDataModules(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const na = Math.floor(ver / 7) + 2;
    r -= (25 * na - 10) * na - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}

function alignmentPositions(ver) {
  if (ver === 1) return [];
  const na = Math.floor(ver / 7) + 2;
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (na * 2 - 2)) * 2;
  const res = [6];
  for (let pos = ver * 4 + 10; res.length < na; pos -= step) res.splice(1, 0, pos);
  return res;
}

/* ---- GF(256) with the primitive polynomial 0x11d that qr.js multiplies in ---- */
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();
const gmul = (a, b) => (!a || !b ? 0 : EXP[LOG[a] + LOG[b]]);
const gdiv = (a, b) => (a === 0 ? 0 : EXP[(LOG[a] + 255 - LOG[b]) % 255]);
const gpow = (a, n) => (!a ? 0 : EXP[(LOG[a] * n) % 255]);
const atExp = (e) => EXP[((e % 255) + 255) % 255];

/* polynomials are kept power-ascending: p[i] is the coefficient of x^i */
function evalP(p, x) {
  let v = 0;
  for (let i = p.length - 1; i >= 0; i--) v = gmul(v, x) ^ p[i];
  return v;
}
/* message coefficients highest power first: msg[0] multiplies x^(n-1) */
function evalMsg(msg, x) {
  let v = 0;
  for (let i = 0; i < msg.length; i++) v = gmul(v, x) ^ msg[i];
  return v;
}
function mulP(a, b) {
  const r = new Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) r[i + j] ^= gmul(a[i], b[j]);
  return r;
}
function scaleP(a, k) {
  return a.map((v) => gmul(v, k));
}
function addP(a, b) {
  const r = new Array(Math.max(a.length, b.length)).fill(0);
  for (let i = 0; i < a.length; i++) r[i] ^= a[i];
  for (let i = 0; i < b.length; i++) r[i] ^= b[i];
  return r;
}

/* S_k = M(α^k) for k = 0..nsym-1: the encoder's rsDivisor() has its roots at α^0 upward, so a correct
 * codeword reads all-zero here. */
function syndromes(msg, nsym) {
  const out = new Array(nsym);
  for (let i = 0; i < nsym; i++) out[i] = evalMsg(msg, atExp(i));
  return out;
}

/* Berlekamp–Massey: Λ(x) = Π (1 − X_l x), ascending, Λ(0) = 1. */
function locator(syn, nsym) {
  let C = [1];
  let B = [1];
  let L = 0;
  let m = 1;
  let b = 1;
  for (let n = 0; n < nsym; n++) {
    let d = syn[n];
    for (let i = 1; i <= L; i++) d ^= gmul(C[i] || 0, syn[n - i]);
    if (d === 0) {
      m++;
      continue;
    }
    const T = C;
    // C += coef · x^m · B
    const shifted = new Array(m).fill(0).concat(scaleP(B, gdiv(d, b)));
    C = addP(C, shifted);
    if (2 * L <= n) {
      L = n + 1 - L;
      B = T;
      b = d;
      m = 1;
    } else m++;
  }
  return { C, L };
}

/* Chien search: Λ(α^−e) = 0 marks an error on the coefficient of x^e, i.e. at msg index n−1−e. */
function errorExponents(C, L, n) {
  const out = [];
  for (let e = 0; e < n; e++) if (evalP(C, atExp(-e)) === 0) out.push(e);
  return out.length === L ? out : null;
}

/* Forney, first consecutive root 0. With S(x) = Σ S_k x^k = Σ_l Y_l/(1 − X_l x), multiplying by Λ leaves
 * Ω(X_l^−1) = Y_l · Π_{m≠l}(1 − X_m/X_l) while Λ′(X_l^−1) = X_l · Π_{m≠l}(1 − X_m/X_l) — hence the X_l
 * factor below. */
function rsCorrect(msgIn, nsym) {
  const msg = msgIn.slice();
  const syn = syndromes(msg, nsym);
  if (syn.every((s) => !s)) return msg;
  const { C, L } = locator(syn, nsym);
  if (!L || 2 * L > nsym) return null;
  const n = msg.length;
  const exps = errorExponents(C, L, n);
  if (!exps) return null;
  const omega = mulP(syn, C).slice(0, nsym);
  const deriv = [];
  for (let i = 1; i < C.length; i++) deriv.push(i & 1 ? C[i] : 0);
  for (const e of exps) {
    const X = atExp(e);
    const Xi = atExp(-e);
    const den = evalP(deriv, Xi);
    if (!den) return null;
    msg[n - 1 - e] ^= gdiv(gmul(evalP(omega, Xi), X), den);
  }
  return syndromes(msg, nsym).every((s) => !s) ? msg : null;
}

/* ---- from pixels to a dark/light bitmap ---- */
function toGray(img) {
  const { width: w, height: h, data } = img;
  const g = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) {
    g[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  }
  return g;
}

/* Local mean by integral image, so one bench lamp does not turn a shaded half of the sheet into modules.
 * The window is a quarter of the short edge: bigger than any module on a sane capture, small enough to
 * follow a shadow. The bias only bites when the frame has real contrast. */
function binarize(g, w, h) {
  const stride = w + 1;
  const integ = new Float64Array((h + 1) * stride);
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += g[y * w + x];
      integ[(y + 1) * stride + (x + 1)] = integ[y * stride + (x + 1)] + row;
    }
  }
  let hi = 0;
  let lo = 255;
  for (let i = 0; i < g.length; i++) {
    if (g[i] > hi) hi = g[i];
    if (g[i] < lo) lo = g[i];
  }
  const bias = hi - lo > 90 ? 12 : 3;
  const r = Math.max(3, Math.round(Math.min(w, h) / 8));
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integ[(y1 + 1) * stride + (x1 + 1)] - integ[y0 * stride + (x1 + 1)] -
        integ[(y1 + 1) * stride + x0] + integ[y0 * stride + x0];
      dark[y * w + x] = g[y * w + x] < sum / area - bias ? 1 : 0;
    }
  }
  return dark;
}

const WANT = [1, 1, 3, 1, 1];
function signature(runs) {
  let total = 0;
  for (const r of runs) {
    if (!r || !r.n) return 0;
    total += r.n;
  }
  const m = total / 7;
  if (m < 0.75) return 0;
  /* A tight ±1 module is load-bearing, measured: loosening it for foreshortened codes — letting the outer
   * bars bleed into the centre block, which is what a strongly tilted label does — buries the three real
   * finders under so many timing-pattern candidates that no symbol gets read inside the time budget.
   * Strong perspective is the platform reader's job, and `main.js` uses it when the engine has one. */
  for (let i = 0; i < 5; i++) if (Math.abs(runs[i].n - WANT[i] * m) > m) return 0;
  return m;
}

/* Run-length slices of one scan line (or column), as {v, s, e}. */
function runSlices(get, n) {
  const out = [];
  let i = 0;
  while (i < n) {
    const v = get(i);
    let j = i + 1;
    while (j < n && get(j) === v) j++;
    out.push({ v, s: i, e: j, n: j - i });
    i = j;
  }
  return out;
}

function finderAt(runs, i) {
  const win = runs.slice(i, i + 5);
  if (win.length < 5) return null;
  if (win.some((r, k) => r.v !== (k % 2 === 0 ? 1 : 0))) return null;
  const m = signature(win);
  if (!m) return null;
  const mid = win[2];
  return { from: (mid.s + mid.e) / 2, module: m };
}

/* Three finder patterns, then merge the duplicates a rotated code produces along the same run.
 *
 * Detection is given the same deadline as decoding because it is the expensive half: on a frame with no
 * symbol in it, every speck of contrast is a timing pattern, and the horizontal scan spawns a full column
 * run-slice per hit. A busy 900 × 900 frame with no symbol in it spent 77 % of three seconds here before a
 * single grid was sampled, which is why `scanner.js` could promise 140 ms per live frame and deliver four
 * — the button was held, the phone froze, and the budget never applied. Rows are scanned top to bottom, so
 * an early return still hands back whatever the upper part of the frame proved; a real symbol spans dozens
 * of rows and is never the thing that gets cut off. */
function findFinders(dark, w, h, ctx) {
  const cands = [];
  for (let y = 0; y < h; y++) {
    if (ctx && !(y & 31) && Date.now() > ctx.deadline) break;
    const runs = runSlices((x) => dark[y * w + x], w);
    for (let i = 0; i + 5 <= runs.length; i++) {
      const hit = finderAt(runs, i);
      if (!hit) continue;
      // confirm the vertical signature through the same centre before believing it
      const col = runSlices((yy) => dark[yy * w + Math.round(hit.from)], h);
      let ci = -1;
      for (let k = 0; k < col.length; k++) if (col[k].v === 1 && y >= col[k].s && y < col[k].e) ci = k;
      if (ci < 2) continue;
      const vwin = col.slice(ci - 2, ci + 3);
      if (vwin.length < 5) continue;
      const vm = signature(vwin);
      if (!vm) continue;
      const centre = (vwin[2].s + vwin[2].e) / 2;
      cands.push({ x: hit.from, y: centre, module: (hit.module + vm) / 2, hits: 1 });
    }
  }
  return cluster(cands, ctx);
}

/* Every candidate is compared with every group it did not join, so a noisy frame makes this quadratic;
 * the deadline is what keeps that honest rather than the grouping, which stays exactly as it was. */
function cluster(cands, ctx) {
  const groups = [];
  for (const c of cands) {
    if (ctx && !(groups.length & 511) && Date.now() > ctx.deadline) break;
    let g = null;
    for (const q of groups) {
      if (Math.hypot(q.x / q.n - c.x, q.y / q.n - c.y) <= Math.max(2.5, c.module * 2)) {
        g = q;
        break;
      }
    }
    if (g) {
      g.x += c.x;
      g.y += c.y;
      g.m += c.module;
      g.n++;
    } else groups.push({ x: c.x, y: c.y, m: c.module, n: 1 });
  }
  return groups
    .map((g) => ({ x: g.x / g.n, y: g.y / g.n, module: g.m / g.n, hits: g.n }))
    .filter((g) => g.hits >= 2)
    .sort((a, b) => b.hits * b.module - a.hits * a.module);
}

/* The right angle of the three centres is the top-left of the symbol; the sign of the cross product names
 * the other two, and keeps naming them correctly under any rotation of the paper. */
function orderPatterns(pats, mirror) {
  if (pats.length < 3) return null;
  const three = pats.slice(0, 3);
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let ti = 0;
  let md = -1;
  for (let i = 0; i < 3; i++) {
    const dist = d(three[(i + 1) % 3], three[(i + 2) % 3]);
    if (dist > md) {
      md = dist;
      ti = i;
    }
  }
  const tl = three[ti];
  let tr = three[(ti + 1) % 3];
  let bl = three[(ti + 2) % 3];
  const cross = (tr.x - tl.x) * (bl.y - tl.y) - (bl.x - tl.x) * (tr.y - tl.y);
  if ((cross < 0) !== !!mirror) {
    const t = tr;
    tr = bl;
    bl = t;
  }
  return { tl, tr, bl };
}

/* ---- the module grid ---- */
function functionMap(ver) {
  const size = ver * 4 + 17;
  const fn = Array.from({ length: size }, () => new Uint8Array(size));
  const put = (x, y) => {
    if (x >= 0 && x < size && y >= 0 && y < size) fn[y][x] = 1;
  };
  for (let i = 0; i < size; i++) {
    put(6, i);
    put(i, 6);
  }
  [[3, 3], [size - 4, 3], [3, size - 4]].forEach(([cx, cy]) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) put(cx + dx, cy + dy);
  });
  const ap = alignmentPositions(ver);
  const na = ap.length;
  for (let i = 0; i < na; i++) {
    for (let j = 0; j < na; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) put(ap[i] + dx, ap[j] + dy);
    }
  }
  for (let i = 0; i < 9; i++) {
    put(8, i);
    put(i, 8);
  }
  for (let i = 0; i < 8; i++) {
    put(size - 1 - i, 8);
    put(8, size - 1 - i);
  }
  if (ver >= 7) {
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) put(size - 11 + j, i);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) put(i, size - 11 + j);
  }
  return fn;
}

function maskOn(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function applyTo(H, x, y) {
  return applyH(H, [x, y]);
}

const OFFS = [[0, 0], [-0.26, -0.26], [0.26, -0.26], [-0.26, 0.26], [0.26, 0.26]];

/* The centre plus four quarter-module offsets, voted: a blurred edge eats a module boundary, not the
 * middle of a module. −1 means the point left the frame. */
function sampleAt(dark, w, h, H, cx, cy) {
  let d = 0;
  let n = 0;
  for (const [ox, oy] of OFFS) {
    const p = applyTo(H, cx + ox, cy + oy);
    if (!p) return -1;
    const px = Math.round(p[0]);
    const py = Math.round(p[1]);
    if (px < 0 || py < 0 || px >= w || py >= h) return -1;
    d += dark[py * w + px];
    n++;
  }
  if (n < 3) return -1;
  return d * 2 > n ? 1 : 0;
}

function sampleGrid(dark, w, h, H, dim) {
  const m = new Int8Array(dim * dim).fill(-1);
  let missing = 0;
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      const v = sampleAt(dark, w, h, H, c + 0.5, r + 0.5);
      if (v < 0) {
        missing++;
        continue;
      }
      m[r * dim + c] = v;
    }
  }
  return { m, missing };
}

const FPOS_A = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
const formatBPos = (dim) =>
  [[dim - 1, 8], [dim - 2, 8], [dim - 3, 8], [dim - 4, 8], [dim - 5, 8], [dim - 6, 8], [dim - 7, 8], [dim - 8, 8],
   [8, dim - 7], [8, dim - 6], [8, dim - 5], [8, dim - 4], [8, dim - 3], [8, dim - 2], [8, dim - 1]];

function formatCodes() {
  const out = [];
  for (const lvl of TABLES) {
    for (let mask = 0; mask < 8; mask++) {
      const data = (lvl.bits << 3) | mask;
      let rem = data;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      out.push({ lvl, mask, bits: (((data << 10) | rem) ^ 0x5412) & 0x7fff });
    }
  }
  return out;
}
const FORMATS = formatCodes();

function hamming(a, b) {
  let x = (a ^ b) & 0x7fff;
  let n = 0;
  while (x) {
    n += x & 1;
    x >>>= 1;
  }
  return n;
}

/* Two copies of 15 bits, each carrying a BCH(15,5) code: the nearest valid word within three bit flips
 * is the level and the mask, and a grid that is off by half a module almost never lands on one. */
function pickFormat(va, vb, limit) {
  let best = null;
  for (const f of FORMATS) {
    let d = 99;
    if (va >= 0) d = Math.min(d, hamming(va, f.bits));
    if (vb >= 0) d = Math.min(d, hamming(vb, f.bits));
    if (!best || d < best.dist) best = { ...f, dist: d };
  }
  return best && best.dist <= limit ? best : null;
}

function readFormat(m, dim) {
  const pack = (pos) => {
    let v = 0;
    for (let i = 0; i < 15; i++) {
      const cell = m[pos[i][1] * dim + pos[i][0]];
      if (cell < 0) return -1;
      v |= cell << i;
    }
    return v;
  };
  return pickFormat(pack(FPOS_A), pack(formatBPos(dim)), 3);
}

/* Thirty samples where a full grid is three thousand. A grid that carries no valid format strip is not a
 * symbol, so the expensive pass only runs on candidates that already passed this one — which is what makes
 * trying several dimensions, several corner corrections and several triples affordable.
 *
 * The distance comes back even when it is too large to decode, because the corner search needs a number to
 * walk downhill on, not just a yes/no. */
function formatDistance(dark, w, h, H, dim) {
  const pack = (pos) => {
    let v = 0;
    for (let i = 0; i < 15; i++) {
      const cell = sampleAt(dark, w, h, H, pos[i][0] + 0.5, pos[i][1] + 0.5);
      if (cell < 0) return -1;
      v |= cell << i;
    }
    return v;
  };
  return pickFormat(pack(FPOS_A), pack(formatBPos(dim)), 99);
}

function formatGate(dark, w, h, H, dim, limit) {
  const best = formatDistance(dark, w, h, H, dim);
  return best && best.dist <= limit ? best : null;
}

function codewords(m, dim, ver, mask) {
  const fn = functionMap(ver);
  const size = dim;
  const total = Math.floor(rawDataModules(ver) / 8) * 8;
  const out = [];
  let acc = 0;
  let n = 0;
  let placed = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (fn[y][x]) continue;
        // a version leaves a few modules over: the encoder stops writing there, so reading them as data
        // would invent bits that were never placed
        if (placed >= total) continue;
        let v = m[y * size + x];
        if (v < 0) return null;
        if (maskOn(mask, x, y)) v ^= 1;
        acc = (acc << 1) | v;
        placed++;
        if (++n === 8) {
          out.push(acc);
          acc = 0;
          n = 0;
        }
      }
    }
  }
  return placed === total ? out : null;
}

function deinterleave(cw, ver, lvl) {
  const nb = lvl.blocks[ver];
  const eccLen = lvl.ecc[ver];
  const rawCw = Math.floor(rawDataModules(ver) / 8);
  const numShort = nb - (rawCw % nb);
  const shortLen = Math.floor(rawCw / nb);
  const blocks = [];
  for (let i = 0; i < nb; i++) {
    const dlen = shortLen - eccLen + (i < numShort ? 0 : 1);
    blocks.push({ dlen });
  }
  let k = 0;
  for (let i = 0; i <= shortLen - eccLen; i++) blocks.forEach((b) => { if (i < b.dlen) (b.dat || (b.dat = []))[i] = cw[k++]; });
  for (let i = 0; i < eccLen; i++) blocks.forEach((b) => (b.ecc || (b.ecc = []))[i] = cw[k++]);
  const data = [];
  for (const b of blocks) {
    const fixed = rsCorrect(b.dat.concat(b.ecc), eccLen);
    if (!fixed) return null;
    for (let i = 0; i < b.dlen; i++) data.push(fixed[i]);
  }
  return data;
}

/* mode → character-count bits, by version group (1–9, 10–26, 27–40) */
const COUNTS = { 0b0001: [10, 12, 14], 0b0010: [9, 11, 13], 0b0100: [8, 16, 16] };
function readStream(data, ver) {
  const group = ver <= 9 ? 0 : ver <= 26 ? 1 : 2;
  let p = 0;
  const cap = data.length * 8;
  const take = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      v = (v << 1) | ((data[p >> 3] >>> (7 - (p & 7))) & 1);
      p++;
    }
    return v;
  };
  let raw = '';
  while (p + 4 <= cap) {
    const mode = take(4);
    if (mode === 0) break;
    if (mode === 0b1001) {
      take(5);
      continue;
    }
    if (mode === 0b0111) {
      take(12);
      continue;
    }
    const table = COUNTS[mode];
    if (!table) return null;
    const n = take(table[group]);
    const need = mode === 0b0100 ? n * 8 : mode === 0b0001
      ? Math.floor(n / 3) * 10 + (n % 3 === 2 ? 7 : n % 3 === 1 ? 4 : 0)
      : Math.floor(n / 2) * 11 + (n % 2 ? 6 : 0);
    if (need > cap - p) return null;
    if (mode === 0b0100) {
      for (let i = 0; i < n && p + 8 <= cap; i++) raw += String.fromCharCode(take(8));
    } else if (mode === 0b0001) {
      for (let i = 0; i + 3 <= n; i += 3) raw += String(take(10)).padStart(3, '0');
      if (n % 3 === 2) raw += String(take(7)).padStart(2, '0');
      else if (n % 3 === 1) raw += String(take(4));
    } else {
      for (let i = 0; i + 2 <= n; i += 2) {
        const v = take(11);
        raw += ALNUM[Math.floor(v / 45)] + ALNUM[v % 45];
      }
      if (n % 2) raw += ALNUM[take(6)];
    }
  }
  return raw;
}

/* Byte mode carries UTF-8; a supplier label may hold an accent, so the byte string goes back through the
 * decoder before anyone reads it. */
function utf8(latin1) {
  if (!/[^\x00-\x7f]/.test(latin1)) return latin1;
  const bytes = Uint8Array.from(latin1, (ch) => ch.charCodeAt(0) & 0xff);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (e) {
    void e;
    return latin1;
  }
}

/* A format strip read off a warped grid can be a few bits wrong and the grid still be the right grid, so
 * the gate accepts up to five flips and lets Reed–Solomon be the real judge: a symbol that was not scanned
 * correctly has no way to produce codewords whose 26 syndromes all vanish. */
function decodeGrid(dark, w, h, H, ver) {
  const dim = ver * 4 + 17;
  const fmt = formatGate(dark, w, h, H, dim, 5);
  if (!fmt) return null;
  const g = sampleGrid(dark, w, h, H, dim);
  if (g.missing) return null;
  const cw = codewords(g.m, dim, ver, fmt.mask);
  if (!cw) return null;
  const data = deinterleave(cw, ver, fmt.lvl);
  if (!data) return null;
  const raw = readStream(data, ver);
  if (raw === null || !raw) return null;
  return { text: utf8(raw), ver, dim, ecc: fmt.lvl.name, mask: fmt.mask, dist: fmt.dist };
}

function gridTransform(tl, tr, bl, br, dim) {
  // module space → pixel space, which is the direction sampleGrid walks
  return solveH(
    [[3.5, 3.5], [dim - 3.5, 3.5], [3.5, dim - 3.5], [dim - 3.5, dim - 3.5]],
    [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y], [br.x, br.y]]
  );
}

/* A module size measured along a scan line is up to √2 too big on a 45° code and a few percent too big on a
 * soft edge, so it is never allowed to decide the dimension: every version 1–10 gets its seed grid scored by
 * thirty samples of format strip, and only the three best versions get the expensive corner search. The same
 * score decides which *trio* of finder patterns deserves anything at all, because a tilted code throws a
 * dozen timing-pattern candidates at the detector and a photograph would otherwise spend its whole budget on
 * the wrong three. The fourth corner is the other guess: the affine sum of the three that were measured,
 * wrong by exactly the perspective the paper carries. */
function seedGrids(dark, w, h, tl, tr, bl) {
  const seed = { x: tr.x + bl.x - tl.x, y: tr.y + bl.y - tl.y };
  const scored = [];
  for (let ver = 1; ver <= MAX_VER; ver++) {
    const dim = ver * 4 + 17;
    const H = gridTransform(tl, tr, bl, seed, dim);
    if (!H) continue;
    const f = formatDistance(dark, w, h, H, dim);
    scored.push({ ver, dim, H, dist: f ? f.dist : 99, seed });
  }
  scored.sort((a, b) => a.dist - b.dist || a.ver - b.ver);
  return scored;
}

function decodeTriple(dark, w, h, tl, tr, bl, ctx, scored) {
  const picks = ctx.refine === false ? scored : scored.slice(0, 3);
  for (const s of picks) {
    const first = decodeGrid(dark, w, h, s.H, s.ver);
    if (first) return first;
    if (ctx.refine === false) continue;
    const got = fit(dark, w, h, { tl, tr, bl, br: s.seed }, s.dim, s.ver, ctx);
    if (got) return got;
    if (Date.now() > ctx.deadline) return null;
  }
  return null;
}

/* A grid is only as good as its four corners, and perspective bends all of them, not just the unmeasured
 * fourth: the finder centres come from runs along a scan line, so a tilted label shifts each one a fraction
 * of a module in a different direction. The fourth corner is descended coarse to fine first, then each of
 * the three measured ones gets a finer pass, and the number being minimised is the format strip's Hamming
 * distance. Every position that reaches a plausible strip samples the full grid and asks Reed–Solomon, the
 * only judge that can say the text is the one that was printed. */
const KEYS = ['tl', 'tr', 'bl', 'br'];
const PASSES = [[3, [0.32, 0.13, 0.05]], [0, [0.16, 0.07, 0.03]], [1, [0.16, 0.07, 0.03]], [2, [0.16, 0.07, 0.03]]];

function gateAt(dark, w, h, c, dim) {
  const H = gridTransform(c.tl, c.tr, c.bl, c.br, dim);
  if (!H) return { dist: 99, H: null };
  const f = formatDistance(dark, w, h, H, dim);
  return { dist: f ? f.dist : 99, H };
}

function fit(dark, w, h, corners, dim, ver, ctx) {
  const span = Math.hypot(corners.br.x - corners.tl.x, corners.br.y - corners.tl.y) || 1;
  let c = corners;
  let g = gateAt(dark, w, h, c, dim);
  for (const [idx, ranges] of PASSES) {
    const key = KEYS[idx];
    for (const range of ranges) {
      if (Date.now() > ctx.deadline) return null;
      const step = (span * range) / 4;
      let best = { dist: g.dist, p: c[key], H: g.H };
      for (let i = -4; i <= 4; i++) {
        for (let j = -4; j <= 4; j++) {
          if (!i && !j) continue;
          const cand = { ...c, [key]: { x: c[key].x + i * step, y: c[key].y + j * step } };
          const gg = gateAt(dark, w, h, cand, dim);
          if (gg.dist < best.dist) best = { dist: gg.dist, p: cand[key], H: gg.H };
        }
      }
      c = { ...c, [key]: best.p };
      g = best;
      /* One full grid per pass, not per lattice position: the cheap strip test is what makes eighty-one
       * positions affordable, and sampling two thousand of them is what made a failure take half a minute. */
      if (g.H && g.dist <= 5) {
        const decoded = decodeGrid(dark, w, h, g.H, ver);
        if (decoded) return decoded;
      }
      if (!g.dist || Date.now() > ctx.deadline) break;
    }
  }
  return null;
}

/* The trios, cheapest-scored first. A wrong trio can still reach a small format distance — fifteen bits and
 * a BCH code give about one free pass per two hundred guesses — so this ordering is only there to spend the
 * time budget on the symbol that is probably there, never to decide that one is. */
function ranked(near, dark, w, h, ctx) {
  const out = [];
  for (const ord of near) {
    if (ctx && Date.now() > ctx.deadline) break;
    const scored = seedGrids(dark, w, h, ord.tl, ord.tr, ord.bl);
    out.push({ ord, scored, dist: scored.length ? scored[0].dist : 99 });
  }
  out.sort((a, b) => a.dist - b.dist);
  return out;
}

export function qrFromPixels(img, opts = {}) {
  if (!img || !img.width || !img.height || !img.data) return null;
  const w = img.width;
  const h = img.height;
  /* A budget, because this runs on a phone held over a bench: a photo that is too blurry to read must say
   * so in about a second rather than after half a minute of triples, versions and mirror attempts.
   * `refine: false` is the live-video setting — no corner search, so a frame costs a few milliseconds. */
  const ctx = {
    refine: opts.refine,
    mirror: opts.mirror,
    budget: opts.budget,
    deadline: Date.now() + (opts.budget || 1200),
  };
  const dark = binarize(toGray(img), w, h);
  const pats = findFinders(dark, w, h, ctx);
  if (pats.length < 3) return null;
  let best = null;
  const pool = pats.slice(0, 8);
  const near = [];
  for (let a = 0; a + 2 < pool.length; a++) {
    for (let b = a + 1; b + 1 < pool.length; b++) {
      for (let c = b + 1; c < pool.length; c++) {
        const trio = [pool[a], pool[b], pool[c]];
        const sizes = trio.map((p) => p.module);
        const avg = sizes.reduce((s, v) => s + v, 0) / 3;
        // one symbol has one module size, so a trio that mixes a timing-pattern candidate (always
        // measured a third off or more) is not a symbol; tilt is already absorbed by √2 of slack
        if (Math.max(...sizes) - Math.min(...sizes) > Math.max(1.2, avg * 0.45)) continue;
        const ord = orderPatterns(trio, false);
        if (!ord) continue;
        const dtr = Math.hypot(ord.tr.x - ord.tl.x, ord.tr.y - ord.tl.y);
        const dbl = Math.hypot(ord.bl.x - ord.tl.x, ord.bl.y - ord.tl.y);
        if (!dtr || !dbl) continue;
        // the three centres form a right angle with roughly equal legs — a cheap shape test that drops
        // most of the false clusters before any grid is sampled
        if (Math.max(dtr, dbl) / Math.min(dtr, dbl) > 2.2) continue;
        const cos = ((ord.tr.x - ord.tl.x) * (ord.bl.x - ord.tl.x) + (ord.tr.y - ord.tl.y) * (ord.bl.y - ord.tl.y)) / (dtr * dbl);
        if (Math.abs(cos) > 0.7) continue;
        near.push(ord);
      }
    }
  }
  for (const { ord, scored } of ranked(near, dark, w, h, ctx)) {
    if (Date.now() > ctx.deadline) break;
    let got = decodeTriple(dark, w, h, ord.tl, ord.tr, ord.bl, ctx, scored);
    if (!got && ctx.mirror !== false && Date.now() <= ctx.deadline) {
      const mir = orderPatterns([ord.tl, ord.tr, ord.bl], true);
      got = decodeTriple(dark, w, h, mir.tl, mir.tr, mir.bl, ctx, seedGrids(dark, w, h, mir.tl, mir.tr, mir.bl));
    }
    if (!got) continue;
    if (!best || got.dist < best.dist || got.ver < best.ver) best = got;
    if (!got.dist) return best;
  }
  return best;
}

/* Drawn for the tests and for nothing else: turning a matrix into pixels is what a scanner sees, and a
 * decoder that cannot read its own drawing has no business reading a photograph. */
export function pixelsFromMatrix(matrix, { scale = 4, border = 4, noise = 0 } = {}) {
  const dim = matrix.length;
  const n = (dim + border * 2) * scale;
  const data = new Uint8ClampedArray(n * n * 4).fill(255);
  const put = (x, y, v) => {
    const i = (y * n + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  };
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      if (!matrix[r][c]) continue;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) put((c + border) * scale + dx, (r + border) * scale + dy, 0);
    }
  }
  if (noise) {
    for (let i = 0; i < data.length; i += 4) {
      const jitter = ((i * 2654435761) % 255) % (noise * 2) - noise;
      data[i] = Math.max(0, Math.min(255, data[i] + jitter));
      data[i + 1] = data[i];
      data[i + 2] = data[i];
    }
  }
  return { width: n, height: n, data };
}

export const _internals = {
  binarize, toGray, findFinders, orderPatterns, functionMap, rawDataModules,
  syndromes, rsCorrect, readFormat, codewords, deinterleave, readStream,
  gridTransform, formatDistance, decodeGrid, sampleGrid,
};
