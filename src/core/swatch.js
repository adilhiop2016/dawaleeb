/* استيراد مادة من صورة · a look measured off a photograph.
 *
 * The shop's real workflow is a picture: a customer sends a photo of a door panel, or the atelier
 * photographs a sample board at the supplier. `photo.js` already measures *geometry* out of images (a
 * homography, an offcut); this is the other half — which colour is the face, is there a figure, does that
 * figure run in one direction, and how glossy is the surface.
 *
 * Pure and deterministic: RGBA pixels in, a `look` shaped exactly like the ones in `materials.js` out, and
 * the same photo always gives the same answer. No library, no worker, no network — the app still ships as
 * one HTML file that has to work in a workshop where the phone is offline.
 *
 * What it deliberately does not claim is the price, the thickness or the sheet format: those are commercial
 * facts a photograph cannot carry, so the interface asks for them and only the *look* arrives pre-filled.
 * A photo also cannot see a mirror's silvering or a pane's transparency — both are behaviours, not colours —
 * so neither is ever inferred here.
 */
import { shade } from './library.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const hex = (r, g, b) => `#${[r, g, b].map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('')}`;
const luma = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** Box-average onto a fixed grid, so a 4000 × 3000 phone shot and a 300 × 200 crop agree. */
export function downscale(data, w, h, gw = 64, gh = 64) {
  const px = new Float32Array(gw * gh * 3);
  const cnt = new Float32Array(gw * gh);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / h));
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 128) continue; // transparent is not a colour and not evidence
      const gx = Math.min(gw - 1, Math.floor((x * gw) / w));
      const p = (gy * gw + gx) * 3;
      px[p] += data[i];
      px[p + 1] += data[i + 1];
      px[p + 2] += data[i + 2];
      cnt[gy * gw + gx]++;
    }
  }
  /* A supplier's sample PNG is usually a die-cut swatch on a transparent ground. Averaging those cells to
   * black and letting them into the palette would sell a dark board that nobody photographed, so the empty
   * cells are marked and every reader below skips them instead of inventing a colour for them. */
  const mask = new Uint8Array(gw * gh);
  let filled = false;
  for (let p = 0, m = gw * gh; p < m; p++) {
    const n = cnt[p];
    if (!n) continue;
    mask[p] = 1;
    filled = true;
    px[p * 3] /= n;
    px[p * 3 + 1] /= n;
    px[p * 3 + 2] /= n;
  }
  return { px, mask, w: gw, h: gh, filled };
}

/** Dominant colours, 4 bits per channel, neighbours merged: a grain must not read as six separate paints. */
export function palette(img, keep = 4) {
  const bins = new Map();
  for (let p = 0, m = img.w * img.h; p < m; p++) {
    if (img.mask && !img.mask[p]) continue;
    const r = img.px[p * 3];
    const g = img.px[p * 3 + 1];
    const b = img.px[p * 3 + 2];
    const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const e = bins.get(k);
    if (e) {
      e.n++;
      e.r += r;
      e.g += g;
      e.b += b;
    } else bins.set(k, { n: 1, r, g, b });
  }
  const ranked = Array.from(bins.values())
    .sort((a, b) => b.n - a.n)
    .slice(0, keep * 4)
    .map((e) => ({ n: e.n, r: e.r / e.n, g: e.g / e.n, b: e.b / e.n }));
  const out = [];
  for (const e of ranked) {
    const near = out.find((o) => Math.abs(o.r - e.r) + Math.abs(o.g - e.g) + Math.abs(o.b - e.b) < 26);
    if (near) {
      const n = near.n + e.n;
      near.r = (near.r * near.n + e.r * e.n) / n;
      near.g = (near.g * near.n + e.g * e.n) / n;
      near.b = (near.b * near.n + e.b * e.n) / n;
      near.n = n;
    } else out.push({ ...e });
  }
  const total = out.reduce((s, e) => s + e.n, 0) || 1;
  return out
    .sort((a, b) => b.n - a.n)
    .slice(0, keep)
    .map((e) => ({ n: e.n, r: e.r, g: e.g, b: e.b, share: e.n / total, hex: hex(e.r, e.g, e.b), L: luma(e.r, e.g, e.b) }));
}

/** Gradient energy per axis, contrast, and the mean stripe period along the dominant axis. */
export function structure(img) {
  const { px, w, h, mask } = img;
  const L = new Float32Array(w * h).fill(NaN); // NaN = "this cell was not photographed"
  for (let p = 0, m = w * h; p < m; p++) {
    if (mask && !mask[p]) continue;
    L[p] = luma(px[p * 3], px[p * 3 + 1], px[p * 3 + 2]);
  }
  let gx = 0;
  let gy = 0;
  let nx = 0;
  let sum = 0;
  let nsum = 0;
  for (let p = 0, m = w * h; p < m; p++) {
    if (Number.isFinite(L[p])) {
      sum += L[p];
      nsum++;
    }
  }
  const mean = nsum ? sum / nsum : 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!Number.isFinite(L[i])) continue;
      if (Number.isFinite(L[i - 1]) && Number.isFinite(L[i + 1])) {
        gx += Math.abs(L[i - 1] - L[i + 1]);
        nx++;
      }
      if (Number.isFinite(L[i - w]) && Number.isFinite(L[i + w])) gy += Math.abs(L[i - w] - L[i + w]);
    }
  }
  const n = Math.max(1, nx);
  let varr = 0;
  for (let p = 0, m = w * h; p < m; p++) {
    if (!Number.isFinite(L[p])) continue;
    const d = L[p] - mean;
    varr += d * d;
  }
  /* Zero crossings of the luma count the figure lines: twenty fine veins in 64 px is a different
   * `baseFrequency` from three wide bands, and the built-in oaks live near a 10 px period on this grid. */
  const alongX = gx >= gy;
  const rows = alongX ? h : w;
  const cols = alongX ? w : h;
  let cross = 0;
  let cells = 0;
  for (let a = 0; a < rows; a++) {
    let prev = 0;
    for (let b = 1; b < cols; b++) {
      const i = alongX ? a * w + b : b * w + a;
      if (!Number.isFinite(L[i])) continue;
      const d = L[i] - mean;
      if ((d > 0) !== (prev > 0)) cross++;
      prev = d;
      cells++;
    }
  }
  return {
    gx: gx / n,
    gy: gy / n,
    sd: Math.sqrt(varr / Math.max(1, nsum)),
    alongX,
    period: cells ? clamp((2 * cells) / Math.max(1, cross), 1, 64) : 10,
  };
}

/**
 * Pixels → `{ look, kind, palette, confidence, notes }`.
 * `kind` is a *suggestion the shop confirms*: a pale oak under raking light and a pale lacquer under a
 * window are nearer each other in pixels than either is to what a board-cutter would call it.
 */
export function lookFromPixels(data, w, h, opts = {}) {
  const grid = opts.grid || 64;
  const img = downscale(data, w, h, grid, grid);
  if (!img.filled) return { err: 'la photo na pas de pixels visibles' };
  const pal = palette(img, 4);
  const st = structure(img);
  const base = pal[0];
  const ratio = Math.max(st.gx, st.gy) / Math.max(1e-6, Math.min(st.gx, st.gy));
  const figured = st.sd > 0.035 && ratio > 1.6;
  const speckled = st.sd > 0.05 && ratio <= 1.6;
  /* Gloss is read from the highlight cluster before anything else: a laqué panel throws a bright colour
   * group at the top of the luma range, a matte mélaminé simply does not have one. */
  const hi = pal.filter((p) => p.L > base.L + 0.16).reduce((s, p) => s + p.share, 0);
  const sheen = clamp(0.16 + hi * 2.4 + (base.L > 0.72 ? 0.1 : 0), 0.12, 0.95);
  const darkCluster = pal.slice(1).find((p) => p.L < base.L - 0.06) || pal[pal.length - 1] || base;
  const kind = figured ? 'wood' : speckled ? 'stone' : 'solid';
  const f = clamp(0.021 * (10 / Math.max(2, st.period)), 0.006, 0.05);
  const look = {
    kind,
    base: base.hex,
    dark: shade(base.hex, -0.16),
    edge: base.L > 0.55 ? shade(base.hex, -0.09) : shade(base.hex, 0.12),
    vein: kind === 'solid' ? shade(base.hex, -0.2) : darkCluster.hex,
    sheen: +sheen.toFixed(2),
    freq: kind === 'wood' ? `${f.toFixed(3)} 0.13` : kind === 'stone' ? '0.09 0.07' : '0 0',
    oct: kind === 'wood' ? 5 : kind === 'stone' ? 3 : 1,
    seed: 3 + Math.round((base.r * 7 + base.g * 13 + base.b * 29) % 89),
  };
  return {
    look,
    kind,
    palette: pal.map((p) => p.hex),
    period: +st.period.toFixed(1),
    contrast: +st.sd.toFixed(4),
    confidence: +clamp(0.35 + st.sd * 2 + (figured || speckled ? 0.25 : 0.1), 0.2, 0.95).toFixed(2),
    notes: [
      // `alongX` means the luma changes as you move across the sample, so the lines themselves stand up.
      figured ? (st.alongX ? 'veines verticales' : 'veines horizontales') : speckled ? 'sans direction, face mouchetée' : 'face plate',
      `écart ${st.sd.toFixed(3)} · direction ${ratio.toFixed(2)}×`,
      `période ${st.period.toFixed(1)} px`,
    ],
  };
}

/** Same answer from a loaded image element, capped so a phone shot stays interactive. */
export function lookFromImage(el, opts = {}) {
  const max = opts.max || 320;
  const w0 = el.naturalWidth || el.width || 0;
  const h0 = el.naturalHeight || el.height || 0;
  if (!w0 || !h0) return { err: "l'image n'est pas chargée" };
  const cv = typeof document === 'undefined' ? null : document.createElement('canvas');
  if (!cv || !cv.getContext) return { err: 'pas de canvas ici' };
  const k = Math.min(1, max / Math.max(w0, h0));
  cv.width = Math.max(2, Math.round(w0 * k));
  cv.height = Math.max(2, Math.round(h0 * k));
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(el, 0, 0, cv.width, cv.height);
  /* The centre 60 %, because a sample board is photographed with a hand in frame, a table edge behind it
   * and often the photographer's own shadow across one corner. All of those are real pixels and none of
   * them is the material. */
  const sx = Math.round(cv.width * 0.2);
  const sy = Math.round(cv.height * 0.2);
  const sw = Math.max(2, Math.round(cv.width * 0.6));
  const sh = Math.max(2, Math.round(cv.height * 0.6));
  const d = cx.getImageData(sx, sy, sw, sh);
  return lookFromPixels(d.data, sw, sh, opts);
}
