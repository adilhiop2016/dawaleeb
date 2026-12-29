import { buildLayout, BACK_RECESS, cm, doorLeaves, doorSpan, doorSwing, drawerBox, drawerStack, fmt, fmtM, roomOf, rowBoard } from './geometry.js';
import { board, resolveMat, isGlass } from './materials.js';
import { rowProps, CLOTH } from './props.js';

const KX = -0.42;
const KY = -0.26;
export { fmt };

// Every figure is drawn in centimetre units and stretched to its container, so the scale it
// lands at on paper is the container width over the viewBox span — rounded to a draughting step.
const SCALE_STEPS = [2, 5, 10, 15, 20, 25, 30, 40, 50];
export function scaleOf(paperMm, spanCm) {
  if (!(paperMm > 0) || !(spanCm > 0)) return 20;
  const raw = (spanCm * 10) / paperMm;
  return SCALE_STEPS.reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a), SCALE_STEPS[0]);
}
export const vbSpan = (html) => vbBox(html).w;
export function vbBox(html) {
  const vb = (/viewBox="[-\d. ]+"/.exec(String(html)) || ['0 0 0 0'])[0].slice(9, -1).split(' ');
  return { w: Number(vb[2]) || 0, h: Number(vb[3]) || 0 };
}
// The band a figure paints on the sheet: width is the column, height follows the viewBox ratio.
export const paperBox = (html, paperMm) => {
  const b = vbBox(html);
  return { w: paperMm, h: b.w ? (paperMm * b.h) / b.w : 0 };
};
/* A figure is drawn in centimetre units, so the width its ink lands at belongs to the container, not to
 * the drawing: on a 430 px phone the 0.16-unit line of a back panel is a quarter of a device pixel, and
 * Chrome answers with a grey smear the shop reads as a missing line. The floor is therefore stated in the
 * only unit that decides visibility — device pixels — and converted back to user units for the zoom in
 * hand. Ink is only ever lifted to the floor, never thinned, and INK_MAX stops a collapsed container from
 * turning a perspective into a slab: on a screen with room to spare the floor falls below every declared
 * width and the drawing is untouched. */
export const MIN_INK_PX = 0.65;
export const INK_MAX = 1.2;
export function inkFloor(pxPerUnit, dpr = 1, minPx = MIN_INK_PX) {
  const dev = pxPerUnit * (dpr > 0 ? dpr : 1);
  return dev > 0 ? Math.min(INK_MAX, minPx / dev) : 0;
}
export function guardInk(html, floor) {
  const src = String(html);
  if (!(floor > 0)) return src;
  return src.replace(/stroke-width="(\d*\.?\d+)"/g, (m, v) => (Number(v) >= floor ? m : `stroke-width="${floor.toFixed(3)}"`));
}
/* U+00D7 is a bidi *neutral* sitting between two European numbers, so an Arabic paragraph reads «280×207»
 * as «207×280»: the same board turned on its side, and the shop reads that as a fact. Every dimension run
 * in painted HTML is therefore isolated with <bdi>, which changes layout and no character — textContent,
 * copy-paste and the assertions stay exactly what the app wrote. Tag interiors are skipped so a `title`
 * never grows markup, and SVG is skipped because its labels carry their own direction already.
 */
export function guardBidi(html) {
  const pin = (t) => t.replace(/(\d[\d.,]*(?:\s*×\s*\d[\d.,]*)+)/g, '<bdi>$1</bdi>');
  return String(html)
    .split(/(<svg\b[\s\S]*?<\/svg>)/g)
    .map((block, i) => {
      if (i % 2) return block;
      let tag = '';
      // A run already inside a <bdi> the author wrote is left alone, so the guard can be applied twice.
      return block.split(/(<[^>]*>)/g).map((part, k) => {
        if (k % 2) { tag = part; return part; }
        return tag === '<bdi>' ? part : pin(part);
      }).join('');
    })
    .join('');
}
// The prancha prints two coupes, so the hero row carries the perspective, a second cut strip and
// the cartouche: 150 + 38 + the rest of the band. A4 landscape less the 8 mm margins and the sheet
// padding is a 278 mm row. These are the paper widths each figure really prints at — one number
// drives the grid tracks, the scale caption and the tests, so a caption cannot lie.
export const SHEET_PAPER = { elev: 112, coupe: 38, plan: 175, axo: 150 };
// The same sheet on A3 landscape (420 mm less 10 mm margins and padding ≈ 400 mm band): every
// figure keeps its share of the row, only the row grows. Drawn bigger, never re-arranged.
export const SHEET_PAPER_A3 = { elev: 163, coupe: 55, plan: 254, axo: 218 };
export const paperFor = (size) => (size === 'a3' ? SHEET_PAPER_A3 : SHEET_PAPER);

// The hero row is the perspective, the coupes after A-A, and the cartouche. Its band is fixed, so a
// third coupe is paid for by the perspective: it falls back to the elevation track and the gaps
// tighten, and the cartouche keeps its width either way. The same numbers reach the stylesheet as
// custom properties, so the row, its caption and the budget test describe one layout.
export const heroTracks = (P, extra) => {
  const coupes = Math.min(2, Math.max(0, extra));
  return { coupes, axo: coupes > 1 ? P.elev : P.axo, gap: coupes > 1 ? 8 : 12 };
};

const pr = (x, y, z = 0) => [x + KX * z, -y + KY * z];
const pts = (arr) => arr.map(([a, b]) => `${a.toFixed(2)},${b.toFixed(2)}`).join(' ');
const rad = (d) => (d * Math.PI) / 180;

const LINE = 'stroke="#1d1d1f" stroke-width="0.28" fill="none" stroke-linecap="round"';
const THIN = 'stroke="#8a8a8e" stroke-width="0.16" fill="none"';
const DIM = 'stroke="#d0021b" stroke-width="0.2" fill="none"';
const TXT = 'font-family="system-ui,sans-serif" font-size="3.8" fill="#1d1d1f"';
const HALO = 'stroke="#fff" stroke-width="1.1" paint-order="stroke" stroke-linejoin="round"';
const rowLab = (t) => ({ shelf: 'رفّ · plateau', hanging: 'معلّقة · penderie', drawer: 'درج · tiroir', shoe: 'أحذية · casier', reserve: 'فوقاني · réserve' }[t]);
const DTXT = 'font-family="system-ui,sans-serif" font-size="3.4" fill="#d0021b" font-weight="600" stroke="#fff" stroke-width="0.9" paint-order="stroke"';
const FACE = 'fill="#ffffff" stroke="#1d1d1f" stroke-width="0.28"';
void LINE;
let gid = 0;

function svg(inner, vb, h) {
  return `<svg viewBox="${vb}" preserveAspectRatio="xMidYMid meet" style="width:100%;height:${h || 'auto'};display:block" direction="ltr">${inner}</svg>`;
}

function dimH(x0, x1, y, label, { above = true, off = 0 } = {}) {
  const yy = y + (above ? -off - 5 : off + 5);
  const tick = (x) => `<path d="M${x} ${yy - 1.6}L${x} ${yy + 1.6}" stroke="#d0021b" stroke-width="0.2"/>`;
  const mid = (x0 + x1) / 2;
  return `<path d="M${x0} ${yy}L${x1} ${yy}" ${DIM}/>${tick(x0)}${tick(x1)}
    <text x="${mid}" y="${yy - 1.2}" text-anchor="middle" ${DTXT}>${label}</text>`;
}

function dimV(x, y0, y1, label, { side = 'left', off = 0 } = {}) {
  const xx = x + (side === 'left' ? -off - 5 : off + 5);
  const tick = (y) => `<path d="M${xx - 1.6} ${y}L${xx + 1.6} ${y}" stroke="#d0021b" stroke-width="0.2"/>`;
  const mid = (y0 + y1) / 2;
  return `<path d="M${xx} ${y0}L${xx} ${y1}" ${DIM}/>${tick(y0)}${tick(y1)}
    <text x="${xx - 1.2}" y="${mid}" text-anchor="middle" transform="rotate(-90 ${xx - 1.2} ${mid})" ${DTXT}>${label}</text>`;
}

function hex2rgb(c) {
  const n = parseInt(String(c).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a, b, t) {
  const x = hex2rgb(a);
  const y = hex2rgb(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

const qualityOf = (opt) => (opt.quality === 'line' || opt.quality === 'real' || opt.quality === 'shaded' ? opt.quality : opt.shade ? 'shaded' : 'line');

// Skins are asked per material and per module, so the defs cannot be listed by hand:
// every skin built for the current render registers here and the view emits them all.
const skinDefs = new Map();
let defsUid = '';
function registerDefs(uid, key, defs) {
  if (defsUid !== uid) {
    skinDefs.clear();
    defsUid = uid;
  }
  skinDefs.set(key, defs);
}
const defsFor = (uid) => (defsUid === uid ? [...skinDefs.values()].join('') : '');

function skin(uid, key, opt) {
  const q = qualityOf(opt);
  const b = board(key);
  const L = b.look;
  const id = `${uid}-${key}`;
  if (q === 'line') {
    return { defs: '', front: '#ffffff', top: '#f7f6f3', side: '#eceae6', inner: '#fbfaf8', back: '#f2f1ee', ink: '#1d1d1f', edge: '#efece6', sheen: 0, quality: q, key };
  }
  const light = mix(L.base, '#ffffff', 0.16);
  const soft = mix(L.base, L.dark, 0.45);
  const deep = mix(L.base, L.dark, 0.75);
  const sideA = mix(L.dark, '#000000', 0.22);
  const sideB = mix(L.dark, '#ffffff', 0.22);
  let defs = `<linearGradient id="${id}F" x1="0" y1="0" x2="0.18" y2="1">
      <stop offset="0" stop-color="${light}"/><stop offset="0.5" stop-color="${L.base}"/><stop offset="1" stop-color="${soft}"/></linearGradient>
    <linearGradient id="${id}T" x1="0" y1="0" x2="0.7" y2="1">
      <stop offset="0" stop-color="${mix(L.base, '#ffffff', 0.22)}"/><stop offset="1" stop-color="${mix(L.base, L.dark, 0.4)}"/></linearGradient>
    <linearGradient id="${id}S" x1="0" y1="0" x2="1" y2="0.3">
      <stop offset="0" stop-color="${sideA}"/><stop offset="1" stop-color="${sideB}"/></linearGradient>
    <linearGradient id="${id}I" x1="0" y1="0" x2="0.25" y2="1">
      <stop offset="0" stop-color="${mix(L.base, '#000000', 0.42)}"/><stop offset="0.45" stop-color="${deep}"/><stop offset="1" stop-color="${soft}"/></linearGradient>`;
  const mir = L.kind === 'mirror';
  const glz = L.kind === 'glass';
  let paint = { front: `url(#${id}F)`, top: `url(#${id}T)`, side: `url(#${id}S)`, inner: `url(#${id}I)` };
  if (mir) {
    /* A mirrored face has no figure of its own: what it shows is the room. The one thing a flat silver
     * field cannot fake is the band of light a polished plate always carries across it, so the paint is
     * that band — bright at the top, the grazing green cast of float glass in the middle where the
     * reflection goes shallow, and the silvering darkening into the backing toward the far corner.
     * The gradient runs diagonally because a mirror streak aligned to the panel edges reads as a seam. */
    defs += `<linearGradient id="${id}M" x1="0.02" y1="0" x2="0.78" y2="1">
      <stop offset="0" stop-color="${mix(L.base, '#ffffff', 0.62)}"/><stop offset="0.26" stop-color="${L.base}"/>
      <stop offset="0.42" stop-color="${mix(L.vein, '#ffffff', 0.45)}"/><stop offset="0.5" stop-color="${L.base}"/>
      <stop offset="0.78" stop-color="${mix(L.base, L.dark, 0.5)}"/><stop offset="1" stop-color="${mix(L.base, L.dark, 0.82)}"/></linearGradient>`;
    paint.front = `url(#${id}M)`;
    // the back of a wardrobe is the one face a mirror is mounted for, and it reflects the interior;
    // only the plate glued to the wall keeps the dull backing tone.
    paint.inner = `url(#${id}M)`;
  }
  if (glz) {
    /* A pane on a drawing is not a colour, it is a reflection: what makes a shelf read as glass instead of
     * as a pale board is the streak crossing it and the green the arrêture gathers at the far corner. Unlike
     * the mirror it keeps the cabinet *behind* it, so only the front face takes the wash — the inner face
     * stays the shaded interior, because you look through a shelf, you do not line a cupboard with it. */
    defs += `<linearGradient id="${id}G" x1="0" y1="0" x2="0.92" y2="1">
      <stop offset="0" stop-color="${mix(L.base, '#ffffff', 0.62)}"/><stop offset="0.3" stop-color="${L.base}"/>
      <stop offset="0.46" stop-color="${mix(L.vein, '#ffffff', 0.5)}"/><stop offset="0.6" stop-color="${L.base}"/>
      <stop offset="1" stop-color="${mix(L.base, L.vein, 0.6)}"/></linearGradient>`;
    paint.front = `url(#${id}G)`;
  }
  if (q === 'real') {
    let h = 0;
    for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    /* Figured means *drawn with a figure*: only wood and stone get the turbulence filter, and the test is
     * written forward on purpose. Mirror and glass both carry `freq: '0 0'` because they have no direction
     * to follow, and a filter built from that string is an invalid `baseFrequency="0 0"` — the reason the
     * mirror had to be subtracted by hand the first time. */
    const wood = L.kind === 'wood' || L.kind === 'stone';
    const [r, gg, bl] = hex2rgb((wood ? L.vein || L.dark : mix(L.base, L.dark, 0.55))).map((v) => (v / 255).toFixed(3));
    const seed = ((L.seed || 11) + (h % 89)) % 9973;
    const [fx, fy] = (L.freq || '0.014 0.07').split(' ').map(Number);
    const noise = (sfx, bf, oct, sd, cut) => `<filter id="${id}${sfx}" x="-2%" y="-2%" width="104%" height="104%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="${bf}" numOctaves="${oct}" seed="${sd}" stitchTiles="stitch" result="n"/>
        <feColorMatrix in="n" type="matrix" values="0 0 0 0 ${r} 0 0 0 0 ${gg} 0 0 0 0 ${bl} ${cut}"/></filter>`;
    if (wood) {
      const pore = L.kind === 'stone' ? `${(fx * 3.4).toFixed(3)} ${(fy * 3.4).toFixed(3)}` : `${(fx * 1.7).toFixed(3)} ${(fy * 3.1).toFixed(3)}`;
      defs += noise('N', L.freq, L.oct, seed, '0.9 0.6 0.4 0 -0.62') + noise('M', pore, 2, seed + 31, '1.1 0.8 0.5 0 -0.95');
    } else if (mir) {
      // Silvered glass carries no figure, only the mottle of the metalised layer itself. Two octaves at
      // a slow frequency, held very low, so a big mirrored field stays a mirror and not brushed metal.
      defs += noise('N', '0.014 0.022', 2, seed, '0.4 0.5 0.55 0 -0.9') + noise('M', '1.3 1.1', 1, seed + 31, '0.5 0.6 0.65 0 -0.96');
    } else if (glz) {
      // Glass has no figure at all — the streak is the whole read — so the mottle is barely a modulation of
      // the wash. Anything stronger and a shelf starts looking like a frosted panel.
      defs += noise('N', '0.02 0.03', 2, seed, '0.3 0.34 0.32 0 -0.93') + noise('M', '1.1 0.9', 1, seed + 31, '0.4 0.44 0.43 0 -0.96');
    } else {
      // Melamine and lacquer have no grain, but a bare gradient reads as plastic:
      // a slow satin cloud plus a fine skin keeps large faces from looking printed.
      defs += noise('N', '0.03 0.055', 3, seed, '0.5 0.4 0.3 0 -0.66') + noise('M', '0.85 0.55', 1, seed + 31, '0.45 0.4 0.35 0 -0.7');
    }
    const grain = glz ? 0.025 : mir ? 0.05 : wood ? (L.kind === 'stone' ? 0.7 : 0.72) : 0.14;
    const pores = glz ? 0.04 : mir ? 0.03 : wood ? (L.kind === 'stone' ? 0.3 : 0.26) : 0.08;
    const tile = (tr, grad, pat) => `<pattern id="${id}${pat}" width="130" height="130" patternUnits="userSpaceOnUse" patternTransform="${tr}">
        <rect width="130" height="130" fill="url(#${id}${grad})"/>
        <rect width="130" height="130" filter="url(#${id}N)" opacity="${grain}"/>
        <rect width="130" height="130" filter="url(#${id}M)" opacity="${pores}"/></pattern>`;
    // A mirrored or glazed face is not rotated: the streak is the whole read, and turning it 90° puts it
    // against the light instead of across the plate.
    defs += tile(mir || glz ? 'rotate(2)' : 'rotate(90)', glz ? 'G' : mir ? 'M' : 'F', 'pf') + tile('rotate(4)', 'T', 'pt') + tile('rotate(83) skewY(-14)', 'S', 'ps');
    paint = { front: `url(#${id}pf)`, top: `url(#${id}pt)`, side: `url(#${id}ps)`, inner: mir ? `url(#${id}pf)` : `url(#${id}I)` };
  }
  registerDefs(uid, key, defs);
  return { defs, ...paint, back: glz ? mix(L.base, '#000000', q === 'real' ? 0.09 : 0.02) : mir ? mix(L.dark, '#000000', q === 'real' ? 0.2 : 0.04) : mix(L.base, '#000000', q === 'real' ? 0.3 : 0.14), ink: q === 'real' ? mix(L.dark, '#000000', 0.5) : '#1d1d1f', edge: L.edge || mix(L.base, L.dark, 0.35), sheen: L.sheen || 0, quality: q, key };
}

function groundDefs(uid) {
  return `<radialGradient id="${uid}gs" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#000000" stop-opacity="0.3"/><stop offset="1" stop-color="#000000" stop-opacity="0"/></radialGradient>
    <linearGradient id="${uid}ao" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#000000" stop-opacity="0.42"/><stop offset="0.55" stop-color="#000000" stop-opacity="0.06"/><stop offset="1" stop-color="#000000" stop-opacity="0"/></linearGradient>
    <linearGradient id="${uid}sh" x1="0" y1="0" x2="0.6" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>`;
}

const openOf = (m, g) => (g.doorType === 'hinged' ? Math.min(125, Math.max(0, Number(m.open) || 0)) : 0);

const blend = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function propFace(list, z) {
  if (!list.length) return '';
  let s = '';
  list.forEach((it) => {
    const tone = it.tone || '#8a8a8e';
    const dark = mix(tone, '#000000', 0.28);
    const light = mix(tone, '#ffffff', 0.25);
    if (it.kind === 'shirt' || it.kind === 'dress' || it.kind === 'trouser') {
      const w = it.wid / 2;
      const top = it.y - CLOTH.hangerDrop;
      const bot = top - it.len;
      const hook = pr(it.x, it.y, z);
      s += `<path d="M${hook[0]} ${hook[1]}c0,-1.6 2.6,-1.8 2.6,0.5" stroke="#6b6b70" stroke-width="0.5" fill="none"/>`;
      if (it.kind === 'trouser') {
        const wL = pr(it.x - w, top, z);
        const wR = pr(it.x + w, top, z);
        const cL = pr(it.x - w * 0.95, bot, z);
        const cM = pr(it.x - w * 0.12, bot + it.len * 0.16, z);
        const cM2 = pr(it.x + w * 0.12, bot + it.len * 0.16, z);
        const cR = pr(it.x + w * 0.95, bot, z);
        s += `<polygon points="${pts([wL, wR, cR, cM2, cM, cL])}" fill="${tone}" stroke="${dark}" stroke-width="0.22"/>`;
        s += `<path d="M${wL[0]} ${wL[1]}L${wR[0]} ${wR[1]}" stroke="${light}" stroke-width="0.7"/>`;
      } else {
        const flare = it.flare;
        const a = pr(it.x - w, top, z);
        const b = pr(it.x + w, top, z);
        const c = pr(it.x + w * flare, bot, z);
        const d = pr(it.x - w * flare, bot, z);
        const sl = pr(it.x - w * 1.2, top + 1.2, z);
        const sr = pr(it.x + w * 1.2, top + 1.2, z);
        const sl2 = pr(it.x - w * 0.86, top - it.len * 0.3, z);
        const sr2 = pr(it.x + w * 0.86, top - it.len * 0.3, z);
        s += `<polygon points="${pts([a, sl, sl2])}" fill="${light}" stroke="${dark}" stroke-width="0.18"/>`;
        s += `<polygon points="${pts([b, sr2, sr])}" fill="${mix(tone, '#000000', 0.18)}" stroke="${dark}" stroke-width="0.18"/>`;
        s += `<polygon points="${pts([a, b, c, d])}" fill="${tone}" stroke="${dark}" stroke-width="0.22"/>`;
        s += `<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" stroke="${light}" stroke-width="0.5"/>`;
      }
    } else if (it.kind === 'stack') {
      const lw = it.wid;
      for (let k = 0; k < it.layers; k++) {
        const y0 = it.y + k * CLOTH.foldPitch;
        const t2 = k % 2 ? it.tone2 || tone : tone;
        const a = pr(it.x - lw / 2, y0, z);
        const b2 = pr(it.x + lw / 2, y0, z);
        const c = pr(it.x + lw / 2, y0 + CLOTH.foldH, z);
        const d = pr(it.x - lw / 2, y0 + CLOTH.foldH, z);
        s += `<polygon points="${pts([a, b2, c, d])}" fill="${t2}" stroke="${mix(t2, '#000000', 0.25)}" stroke-width="0.2"/>`;
        s += `<polygon points="${pts([pr(it.x - lw / 2, y0 + CLOTH.foldH, z), pr(it.x - lw / 2, y0 + CLOTH.foldH, z - 7), pr(it.x + lw / 2, y0 + CLOTH.foldH, z - 7), c])}" fill="${mix(t2, '#000000', 0.2)}" stroke="none" opacity="0.55"/>`;
        s += `<path d="M${a[0] + 1} ${((a[1] + d[1]) / 2).toFixed(2)}h${(lw - 2).toFixed(2)}" stroke="${mix(t2, '#ffffff', 0.4)}" stroke-width="0.3"/>`;
      }
    } else if (it.kind === 'box' || it.kind === 'basket') {
      const w = it.wid / 2;
      const h = it.hei || it.wid * 0.62;
      const f = [pr(it.x - w, it.y, z), pr(it.x + w, it.y, z), pr(it.x + w, it.y + h, z), pr(it.x - w, it.y + h, z)];
      const bk = [pr(it.x - w, it.y, z - 9), pr(it.x + w, it.y, z - 9), pr(it.x + w, it.y + h, z - 9), pr(it.x - w, it.y + h, z - 9)];
      s += `<polygon points="${pts([f[3], f[2], bk[2], bk[3]])}" fill="${dark}" stroke="none" opacity="0.85"/>`;
      s += `<polygon points="${pts([f[1], f[2], bk[2], bk[1]])}" fill="${mix(tone, '#000000', 0.35)}" stroke="none" opacity="0.9"/>`;
      s += `<polygon points="${pts(f)}" fill="${tone}" stroke="${dark}" stroke-width="0.24"/>`;
      if (it.lid) s += `<polygon points="${pts([pr(it.x - w, it.y + h, z), pr(it.x + w, it.y + h, z), pr(it.x + w, it.y + h + 1.6, z + 1), pr(it.x - w, it.y + h + 1.6, z + 1)])}" fill="${light}" stroke="${dark}" stroke-width="0.18"/>`;
      if (it.kind === 'basket') s += `<path d="${[0.28, 0.52, 0.76].map((k) => `M${f[0][0]} ${(f[0][1] + (f[3][1] - f[0][1]) * k).toFixed(2)}L${f[1][0]} ${(f[1][1] + (f[2][1] - f[1][1]) * k).toFixed(2)}`).join('')}" stroke="${mix(tone, '#000000', 0.35)}" stroke-width="0.3"/>`;
    } else if (it.kind === 'roll') {
      const w = it.wid / 2;
      const h = it.hei || it.wid * 0.5;
      const f = [pr(it.x - w, it.y + h, z), pr(it.x + w, it.y + h, z), pr(it.x + w, it.y, z), pr(it.x - w, it.y, z)];
      const cap = [(f[1][0] + f[2][0]) / 2, (f[1][1] + f[2][1]) / 2];
      s += `<polygon points="${pts(f)}" fill="${tone}" stroke="${dark}" stroke-width="0.24"/>`;
      s += `<ellipse cx="${cap[0].toFixed(2)}" cy="${cap[1].toFixed(2)}" rx="${(h * 0.26).toFixed(2)}" ry="${(h / 2).toFixed(2)}" fill="${light}" stroke="${dark}" stroke-width="0.2"/>`;
      s += `<ellipse cx="${cap[0].toFixed(2)}" cy="${cap[1].toFixed(2)}" rx="${(h * 0.12).toFixed(2)}" ry="${(h / 6).toFixed(2)}" fill="none" stroke="${dark}" stroke-width="0.18"/>`;
      s += `<path d="M${f[0][0]} ${((f[0][1] + f[3][1]) / 2).toFixed(2)}L${cap[0]} ${cap[1]}" stroke="${mix(tone, '#000000', 0.22)}" stroke-width="0.22" fill="none"/>`;
    } else if (it.kind === 'shoe') {
      const w = it.wid / 2;
      for (const off of [-w * 0.52, w * 0.52]) {
        const a = pr(it.x + off - w * 0.42, it.y, z);
        const b2 = pr(it.x + off + w * 0.42, it.y, z);
        const c = pr(it.x + off + w * 0.3, it.y + 4.4, z);
        const d = pr(it.x + off - w * 0.2, it.y + 3.2, z);
        s += `<polygon points="${pts([a, b2, c, d])}" fill="${tone}" stroke="${dark}" stroke-width="0.2"/>`;
      }
    }
  });
  return s;
}

// One seeded list per row: the elevation, the perspective and the coupe all draw the clothes the
// same seed picked, so a section cannot show a garment the client was never shown.
function propsRow(p, g, m, r, opt) {
  const src = (p.modules.find((x) => x.id === m.id) || {}).rows || [];
  const raw = src.find((x) => x.id === r.id) || {};
  return rowProps(g, m, r, { seed: opt.seed || p.meta?.ref || 'dlo', fill: r.fill == null ? raw.fill : r.fill });
}

export function propsFor(p, g, m, opt) {
  if (!opt.contents) return [];
  const out = [];
  m.rows.forEach((r) => propsRow(p, g, m, r, opt).forEach((it) => out.push(it)));
  return out;
}

export function axo(p, opt = {}) {
  const { g, mods } = buildLayout(p);
  const showDoors = opt.doors && g.doorType !== 'none';
  const P = g.P;
  const zRoof = P * 0.55;
  const zOut = P + 20;
  const uid = 'g' + ++gid;
  const bodyKey = resolveMat(p, null, 'body');
  const backKey = resolveMat(p, null, 'back');
  const bs = skin(uid, bodyKey, opt);
  const ds = skin(uid, resolveMat(p, null, 'door'), opt);
  const bk = skin(uid, backKey, opt);
  const q = qualityOf(opt);
  let s = '';

  const box = (x0, x1, y0, y1) => {
    const f = [pr(x0, y1), pr(x1, y1), pr(x1, y0), pr(x0, y0)];
    const b = [pr(x0, y1, P), pr(x1, y1, P), pr(x1, y0, P), pr(x0, y0, P)];
    return (
      `<polygon points="${pts(b)}" fill="${bk.inner}" stroke="${bs.ink}" stroke-width="0.16"/>` +
      `<polygon points="${pts([f[0], f[1], b[1], b[0]])}" fill="${bs.top}" stroke="${bs.ink}" stroke-width="0.22"/>` +
      `<polygon points="${pts([f[0], f[3], b[3], b[0]])}" fill="${bs.side}" stroke="${bs.ink}" stroke-width="0.2"/>` +
      `<polygon points="${pts(f)}" fill="${bs.front}" stroke="${bs.ink}" stroke-width="0.28"/>`
    );
  };

  if (q === 'real') {
    const a = pr(g.L * 0.5, 0, P * 0.35);
    s += `<ellipse cx="${a[0]}" cy="${a[1] + 2}" rx="${g.L * 0.62}" ry="${P * 0.28}" fill="url(#${uid}gs)"/>`;
  }

  s += box(0, g.L, g.plinth, g.H);
  if (opt.base && g.plinth > 0) {
    const z0 = 5;
    s += `<polygon points="${pts([pr(0, g.plinth, z0), pr(g.L, g.plinth, z0), pr(g.L, 0, z0), pr(0, 0, z0)])}" fill="${bs.side}" stroke="${bs.ink}" stroke-width="0.22"/>`;
    s += `<polygon points="${pts([pr(0, g.plinth, z0), pr(0, g.plinth, P), pr(0, 0, P), pr(0, 0, z0)])}" fill="${bs.side}" stroke="${bs.ink}" stroke-width="0.2"/>`;
  }

  mods.forEach((m) => {
    const ms = skin(uid, resolveMat(p, p.modules.find((x) => x.id === m.id), 'body'), opt);
    s += `<polygon points="${pts([pr(m.x1, g.H), pr(m.x1 + cm(g.panel), g.H), pr(m.x1 + cm(g.panel), g.plinth), pr(m.x1, g.plinth)])}" fill="${ms.side}" stroke="${ms.ink}" stroke-width="0.2"/>`;
  });

  mods.forEach((m) => {
    const mod = p.modules.find((x) => x.id === m.id) || {};
    const doorMat = resolveMat(p, mod, 'door');
    const ms = skin(uid, doorMat, opt);
    const bms = skin(uid, resolveMat(p, mod, 'body'), opt);
    const open = openOf(mod, g);
    const revealed = !showDoors || open > 1;
    if (revealed) {
      const yTop = m.rows.length ? m.rows[0].y1 : g.H - cm(g.panel);
      const yBot = m.rows.length ? m.rows[m.rows.length - 1].y0 : g.plinth;
      s += `<polygon points="${pts([pr(m.x0, yTop, P), pr(m.x1, yTop, P), pr(m.x1, yBot, P), pr(m.x0, yBot, P)])}" fill="${bk.inner}" stroke="${bs.ink}" stroke-width="0.16"/>`;
    }
    const t = cm(g.panel);
    m.rows.forEach((r, i) => {
      if (i === 0) return;
      // A plateau is a slab seen from above: its top face spans the whole depth at one level,
      // and the only thing that makes it read as 18 mm of board is the chant band on the front edge.
      const rk = rowBoard(p, mod, r);
      const pane = isGlass(rk);
      const rs = pane ? skin(uid, rk, opt) : bms;
      const th = pane ? cm(board(rk).t) : t;
      const top = [pr(m.x0, r.y1, 0), pr(m.x1, r.y1, 0), pr(m.x1, r.y1, P), pr(m.x0, r.y1, P)];
      /* A pane is drawn *through*: the interior stays visible under the streak, because a shelf that hides
       * the back wall is a board, and the shop would cut the drawing and the quote differently. */
      s += `<polygon points="${pts(top)}" fill="${rs.top}"${pane ? ' fill-opacity="0.4"' : ''} stroke="${rs.ink}" stroke-width="${pane ? 0.16 : 0.2}"/>`;
      s += `<polygon points="${pts([pr(m.x0, r.y1, P), pr(m.x1, r.y1, P), pr(m.x1, r.y1, P - 1), pr(m.x0, r.y1, P - 1)])}" fill="${rs.ink}" opacity="${pane ? 0.07 : 0.16}"/>`;
      s += `<polygon points="${pts([pr(m.x0, r.y1, 0), pr(m.x1, r.y1, 0), pr(m.x1, r.y1 - th, 0), pr(m.x0, r.y1 - th, 0)])}" fill="${rs.edge}" stroke="${rs.ink}" stroke-width="0.18"/>`;
      s += `<polygon points="${pts([pr(m.x0, r.y1 - th, 0), pr(m.x1, r.y1 - th, 0), pr(m.x1, r.y1 - th, P - 1), pr(m.x0, r.y1 - th, P - 1)])}" fill="${rs.ink}" opacity="${pane ? 0.05 : 0.09}"/>`;
    });
    if (revealed && opt.contents) s += propFace(propsFor(p, g, m, opt), P - 9);
    m.rows.forEach((r) => {
      if (revealed && q === 'real') {
        s += `<polygon points="${pts([pr(m.x0, r.y1), pr(m.x1, r.y1), pr(m.x1, r.y0), pr(m.x0, r.y0)])}" fill="url(#${uid}ao)" opacity="${opt.contents ? 0.5 : 0.8}"/>`;
      }
      if (r.type === 'hanging') {
        const zy = r.y1 - 12;
        const a = pr(m.x0 + 4, zy, P - 8);
        const b = pr(m.x1 - 4, zy, P - 8);
        s += `<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" stroke="${ms.ink}" stroke-width="0.5" fill="none"/>`;
        if (!opt.contents) {
          for (let k = 0; k < 7; k++) {
            const f = k / 6;
            const cx = a[0] + (b[0] - a[0]) * f;
            const cy = a[1] + (b[1] - a[1]) * f;
            s += `<path d="M${cx} ${cy}c-1.2 1.6 1.2 2.4 0 4.4" ${THIN}/>`;
          }
        }
      }
      if (r.type === 'drawer') {
        drawerStack(r).forEach((f) => {
          const x0 = m.x0 + 1;
          const x1 = m.x1 - 1;
          const z = 1.6;
          s += `<polygon points="${pts([pr(x0 - 0.8, f.y1 + 0.8), pr(x1 + 0.8, f.y1 + 0.8), pr(x1 + 0.8, f.y0 - 0.8), pr(x0 - 0.8, f.y0 - 0.8)])}" fill="${bms.inner}"/>`;
          s += `<polygon points="${pts([pr(x0, f.y1, z), pr(x1, f.y1, z), pr(x1, f.y1), pr(x0, f.y1)])}" fill="${ms.edge}" stroke="${ms.ink}" stroke-width="0.14"/>`;
          s += `<polygon points="${pts([pr(x0, f.y1, z), pr(x1, f.y1, z), pr(x1, f.y0, z), pr(x0, f.y0, z)])}" fill="${ms.front}" stroke="${ms.ink}" stroke-width="0.26"/>`;
          const p0 = pr(x0, f.y1, z);
          const p1 = pr(x1, f.y1, z);
          const p2 = pr(x1, f.y0, z);
          const p3 = pr(x0, f.y0, z);
          if (q === 'real' && ms.sheen > 0.5) s += `<polygon points="${pts([p0, blend(p0, p1, 0.42), blend(p3, p2, 0.42), p3])}" fill="url(#${uid}sh)" opacity="0.4"/>`;
          if (q !== 'line') s += `<path d="M${p3[0]} ${p3[1]}L${p2[0]} ${p2[1]}" stroke="#ffffff" stroke-width="0.4" opacity="0.5"/>`;
          const a = pr(x0 + m.w * 0.3, f.y0 + f.h * 0.62, z + 1.1);
          const b = pr(x0 + m.w * 0.7, f.y0 + f.h * 0.62, z + 1.1);
          s += `<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" stroke="${q === 'line' ? ms.ink : '#5f666d'}" stroke-width="${q === 'line' ? 0.5 : 1.5}" stroke-linecap="round"/>`;
          if (q !== 'line') s += `<path d="M${a[0]} ${a[1] - 0.55}L${b[0]} ${b[1] - 0.55}" stroke="#d8dce0" stroke-width="0.5" stroke-linecap="round" opacity="0.85"/>`;
        });
      }
      if (r.type === 'shoe') {
        const y = r.y0 + 2;
        s += `<polygon points="${pts([pr(m.x0, y), pr(m.x1, y), pr(m.x1, y + 3, P * 0.5), pr(m.x0, y + 3, P * 0.5)])}" fill="${bms.top}" stroke="${bms.ink}" stroke-width="0.22"/>`;
      }
    });
    if (revealed && !showDoors && opt.labels) {
      m.rows.forEach((r) => {
        const [cx, cy] = pr(m.x0 + m.w / 2, (r.y0 + r.y1) / 2, 0);
        const lab = rowLab(r.type);
        // The drawing behind the label is clothes or a wood grain, so the ink gets a white halo
        // the way the dimension figures do; a bare dark word vanished into them.
        if (lab) s += `<text x="${cx}" y="${cy}" text-anchor="middle" ${TXT} ${opt.contents ? HALO : ''}>${lab}</text>`;
      });
    }
  });

  if (showDoors) {
    mods.forEach((m) => {
      const mod = p.modules.find((x) => x.id === m.id) || {};
      const ms = skin(uid, resolveMat(p, mod, 'door'), opt);
      const th = openOf(mod, g);
      doorLeaves(g, m).forEach((lf) => {
        const { yTop, yBot } = doorSpan(g);
        if (th < 1) {
          const zLeaf = lf.slide && !lf.track ? 3 : 0;
          const corners = [pr(lf.x0, yTop, zLeaf), pr(lf.x1, yTop, zLeaf), pr(lf.x1, yBot, zLeaf), pr(lf.x0, yBot, zLeaf)];
          // A line drawing leaves the leaf open with its diagonal cross, the way a shop plan does:
          // the carcass behind stays readable and the door is still unmistakable.
          s += `<polygon points="${pts(corners)}" fill="${q === 'line' ? 'none' : ms.front}" stroke="${ms.ink}" stroke-width="0.3"/>`;
          if (q === 'line') s += `<path d="M${corners[0][0]} ${corners[0][1]}L${corners[2][0]} ${corners[2][1]}M${corners[1][0]} ${corners[1][1]}L${corners[3][0]} ${corners[3][1]}" stroke="${ms.ink}" stroke-width="0.14" opacity="0.55"/>`;
          if (q === 'real' && ms.sheen > 0.5) s += `<polygon points="${pts([pr(lf.x0 + 1, yTop, zLeaf), pr(lf.x0 + lf.dw * 0.34, yTop, zLeaf), pr(lf.x0 + lf.dw * 0.18, yBot, zLeaf), pr(lf.x0 + 1, yBot, zLeaf)])}" fill="url(#${uid}sh)" opacity="0.45"/>`;
          const hx = lf.slide ? lf.handleX : lf.hingeLeft ? lf.x1 - 3 : lf.x0 + 3;
          const hp = pr(hx, yBot + (yTop - yBot) * 0.45, zLeaf);
          s += `<path d="M${hp[0]} ${hp[1]}v6" stroke="${ms.ink}" stroke-width="0.6"/>`;
        } else {
          const sw = doorSwing(lf, th);
          const t = board(resolveMat(p, mod, 'door')).t;
          const zOut = -2;
          const zIn = zOut - t * 0.3;
          const A = pr(lf.hx, yTop, zOut);
          const B = pr(sw.fx, yTop, sw.fz + zOut);
          const C = pr(sw.fx, yBot, sw.fz + zOut);
          const D = pr(lf.hx, yBot, zOut);
          const A2 = pr(lf.hx, yTop, zIn);
          const B2 = pr(sw.fx, yTop, sw.fz + zIn);
          const C2 = pr(sw.fx, yBot, sw.fz + zIn);
          if (Math.abs(sw.fx - lf.hx) > 2) s += `<polygon points="${pts([A2, B2, B, A])}" fill="${ms.top}" stroke="${ms.ink}" stroke-width="0.18"/>`;
          s += `<polygon points="${pts([A, B, C, D])}" fill="${th < 90 ? ms.front : ms.side}" stroke="${ms.ink}" stroke-width="0.3"/>`;
          if (q === 'real' && ms.sheen > 0.5) s += `<polygon points="${pts([A, blend(A, B, 0.3), blend(D, C, 0.3), D])}" fill="url(#${uid}sh)" opacity="0.38"/>`;
          s += `<polygon points="${pts([B, C, C2, B2])}" fill="${ms.edge}" stroke="${ms.ink}" stroke-width="0.18"/>`;
          s += `<path d="M${B[0]} ${B[1]}L${C[0]} ${C[1]}" stroke="${ms.ink}" stroke-width="0.8"/>`;
          const hy = yBot + (yTop - yBot) * 0.45;
          const hp = pr(lf.hx + (sw.fx - lf.hx) * 0.86, hy, zOut + sw.fz * 0.86);
          s += `<path d="M${hp[0]} ${hp[1]}v5" stroke="${ms.ink}" stroke-width="0.7"/>`;
        }
      });
    });
  } else if (opt.labels) {
    mods.forEach((m) =>
      m.rows.forEach((r) => {
        const [cx, cy] = pr(m.x0 + m.w / 2, (r.y0 + r.y1) / 2, 0);
        const lab = rowLab(r.type);
        if (lab) s += `<text x="${cx}" y="${cy}" text-anchor="middle" ${TXT} ${opt.contents ? HALO : ''}>${lab}</text>`;
      })
    );
  }

  mods.forEach((m) =>
    m.rows.forEach((r, j) => {
      s += `<polygon points="${pts([pr(m.x0, r.y0), pr(m.x1, r.y0), pr(m.x1, r.y1), pr(m.x0, r.y1)])}" fill="rgba(0,0,0,0)" data-sel="${m.idx}-${j}"/>`;
    })
  );

  if (opt.dims) {
    s += dimV(0, 0, -g.H, fmt(g.H), { side: 'left', off: P * 0.45 + 3 });
    const a = pr(g.L, g.H, 0);
    const b = pr(g.L, g.H, P);
    s += `<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" ${DIM}/><text x="${(a[0] + b[0]) / 2 + 5}" y="${(a[1] + b[1]) / 2}" ${DTXT}>${fmt(g.P)}</text>`;

    const o0 = pr(0, g.H, zOut);
    const o1 = pr(g.L, g.H, zOut);
    const r0 = pr(0, g.H, P);
    const r1p = pr(g.L, g.H, P);
    s += `<path d="M${r0[0]} ${r0[1]}L${o0[0]} ${o0[1]}M${r1p[0]} ${r1p[1]}L${o1[0]} ${o1[1]}" stroke="#d0021b" stroke-width="0.12" stroke-dasharray="1.6 1.3"/>`;
    s += `<path d="M${o0[0]} ${o0[1]}L${o1[0]} ${o1[1]}" ${DIM}/>`;
    s += `<path d="M${o0[0]} ${o0[1] - 1.6}v3.2M${o1[0]} ${o1[1] - 1.6}v3.2" stroke="#d0021b" stroke-width="0.2"/>`;
    s += `<text x="${(o0[0] + o1[0]) / 2}" y="${o0[1] - 2}" text-anchor="middle" ${DTXT}>${fmt(g.L)}</text>`;

    mods.forEach((m) => {
      const p0 = pr(m.x0, g.H, zRoof);
      const p1 = pr(m.x1, g.H, zRoof);
      const tick = (x) => {
        const u = pr(x, g.H, zRoof - 3);
        const v = pr(x, g.H, zRoof + 3);
        return `M${u[0]} ${u[1]}L${v[0]} ${v[1]}`;
      };
      s += `<path d="${tick(m.x0)}${tick(m.x1)}" stroke="#d0021b" stroke-width="0.2"/>`;
      s += `<path d="M${p0[0]} ${p0[1]}L${p1[0]} ${p1[1]}" ${DIM}/>`;
      s += `<text x="${(p0[0] + p1[0]) / 2}" y="${(p0[1] + p1[1]) / 2 - 1.8}" text-anchor="middle" ${DTXT}>${fmt(m.w)}</text>`;
    });
    // Each column's height rail hugs the upright on its own left edge: drawn at the column's
    // interior x it ran across the clothes of the column to its left. The ticks sit on the
    // divider, the figures just inside the column they measure.
    mods.forEach((m, k) => {
      const xr = k ? m.x0 + cm(g.panel) / 2 : KX * P - 5.5;
      m.rows.forEach((r) => {
        const a = pr(xr, r.y1);
        const b = pr(xr, r.y0);
        s += `<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" ${DIM}/>`;
        s += `<path d="M${a[0] - 1.1} ${a[1]}h2.2M${b[0] - 1.1} ${b[1]}h2.2" stroke="#d0021b" stroke-width="0.18"/>`;
        const mx = (a[0] + b[0]) / 2 + 2.6;
        const my = (a[1] + b[1]) / 2;
        s += `<text x="${mx}" y="${my}" text-anchor="middle" transform="rotate(-90 ${mx} ${my})" ${DTXT}>${fmt(r.h)}</text>`;
      });
    });
  }

  const xs = [pr(0, 0)[0], pr(g.L, 0)[0], pr(0, g.H)[0], pr(g.L + KX * P, g.H)[0], pr(0, g.H, zOut)[0]];
  const ys = [pr(0, 0)[1], pr(0, g.H)[1], pr(0, 0, P)[1], pr(0, g.H, zOut)[1]];
  let minX = Math.min(...xs) - 12;
  let maxX = Math.max(...xs) + 10;
  let minY = Math.min(...ys) - 9;
  let maxY = Math.max(...ys) + 10;
  if (showDoors) {
    mods.forEach((m) => {
      const th = openOf(p.modules.find((x) => x.id === m.id) || {}, g);
      if (th < 1) return;
      doorLeaves(g, m).forEach((lf) => {
        const sw = doorSwing(lf, th);
        [pr(lf.hx, g.H + 3, sw.fz), pr(sw.fx, g.H + 3, sw.fz), pr(sw.fx, g.plinth, sw.fz), pr(lf.hx, g.plinth, sw.fz)].forEach(([u, v]) => {
          minX = Math.min(minX, u - 2);
          maxX = Math.max(maxX, u + 2);
          minY = Math.min(minY, v - 2);
          maxY = Math.max(maxY, v + 2);
        });
      });
    });
  }
  const defs = `<defs>${defsFor(uid)}${q === 'real' ? groundDefs(uid) : ''}</defs>`;
  return svg(`${defs}${s}`, `${minX} ${minY} ${maxX - minX} ${maxY - minY}`);
}

function interiorFront(p, g, m, opt, uid, ms, ds) {
  let s = '';
  m.rows.forEach((r, i) => {
    if (i) s += `<rect x="${m.x0}" y="${-r.y1}" width="${m.w}" height="${cm(g.panel)}" fill="${ms.edge}" stroke="${ms.ink}" stroke-width="0.2"/>`;
    if (r.type === 'hanging') {
      s += `<path d="M${m.x0 + 6} ${-(r.y1 - 12)}H${m.x1 - 6}" stroke="${ms.ink}" stroke-width="0.7"/>`;
      if (!opt.contents) {
        const n = Math.max(4, Math.round(m.w / 9));
        for (let k = 0; k < n; k++) {
          const x = m.x0 + 8 + (k * (m.w - 16)) / (n - 1);
          s += `<path d="M${x} ${-(r.y1 - 12)}c-2 3 2 4 0 9" ${THIN}/>`;
        }
      }
    }
    if (r.type === 'drawer') {
      const q = qualityOf(opt);
      drawerStack(r).forEach((f) => {
        s += `<rect x="${m.x0 + 0.4}" y="${-f.y1 - 0.4}" width="${m.w - 0.8}" height="${f.h + 0.8}" fill="${ms.inner}" opacity="0.9"/>`;
        s += `<rect x="${m.x0 + 1}" y="${-f.y1}" width="${m.w - 2}" height="${f.h}" fill="${ds.front}" stroke="${ds.ink}" stroke-width="0.26"/>`;
        if (q !== 'line') s += `<path d="M${m.x0 + 1.4} ${-f.y1 + 0.7}H${m.x1 - 1.4}" stroke="#ffffff" stroke-width="0.5" opacity="0.45"/>`;
        const hy = -(f.y0 + f.h / 2);
        s += `<path d="M${m.x0 + m.w * 0.4} ${hy}h${m.w * 0.2}" stroke="${q === 'line' ? ds.ink : '#5f666d'}" stroke-width="${q === 'line' ? 0.6 : 1.4}" stroke-linecap="round"/>`;
        if (q !== 'line') s += `<path d="M${m.x0 + m.w * 0.4} ${hy - 0.55}h${m.w * 0.2}" stroke="#d8dce0" stroke-width="0.5" stroke-linecap="round" opacity="0.8"/>`;
      });
    }
    if (r.type === 'shoe') {
      const n = Math.max(3, Math.round(m.w / 22));
      for (let k = 0; k < n; k++) {
        const x = m.x0 + 4 + (k * (m.w - 8)) / n;
        s += `<path d="M${x} ${-(r.y0 + 2)}h${(m.w - 8) / n - 2}" stroke="${ms.ink}" stroke-width="0.4"/>`;
      }
    }
    if (opt.labels && !opt.doors) {
      const lab = { shelf: 'رفّ', hanging: 'معلّقة', drawer: 'درج', shoe: 'أحذية', reserve: 'فوقاني' }[r.type];
      s += `<text x="${m.x0 + m.w / 2}" y="${-(r.y0 + r.y1) / 2}" text-anchor="middle" ${TXT}>${lab}</text>`;
    }
  });
  if (opt.contents) s += propsFront(propsFor(p, g, m, opt));
  return s;
}

function propsFront(list) {
  let s = '';
  list.forEach((it) => {
    const tone = it.tone || '#8a8a8e';
    const dark = mix(tone, '#000000', 0.3);
    const light = mix(tone, '#ffffff', 0.22);
    if (it.kind === 'shirt' || it.kind === 'dress' || it.kind === 'trouser') {
      const w = it.wid / 2;
      const top = it.y - CLOTH.hangerDrop;
      const bot = top - it.len;
      s += `<path d="M${it.x} ${-it.y}v-2.6" stroke="#6b6b70" stroke-width="0.5" fill="none"/>`;
      if (it.kind === 'trouser') {
        s += `<polygon points="${pts([[it.x - w, -top], [it.x + w, -top], [it.x + w * 0.95, -bot], [it.x + w * 0.12, -(bot + it.len * 0.16)], [it.x - w * 0.12, -(bot + it.len * 0.16)], [it.x - w * 0.95, -bot]])}" fill="${tone}" stroke="${dark}" stroke-width="0.22"/>`;
        return;
      }
      const flare = it.flare;
      s += `<polygon points="${pts([[it.x - w * 1.2, -(top + 1)], [it.x - w * 0.86, -(top - it.len * 0.3)], [it.x - w * 0.86, -top]])}" fill="${light}" stroke="${dark}" stroke-width="0.18"/>`;
      s += `<polygon points="${pts([[it.x + w * 1.2, -(top + 1)], [it.x + w * 0.86, -(top - it.len * 0.3)], [it.x + w * 0.86, -top]])}" fill="${mix(tone, '#000000', 0.18)}" stroke="${dark}" stroke-width="0.18"/>`;
      s += `<polygon points="${pts([[it.x - w, -top], [it.x + w, -top], [it.x + w * flare, -bot], [it.x - w * flare, -bot]])}" fill="${tone}" stroke="${dark}" stroke-width="0.22"/>`;
    } else if (it.kind === 'stack') {
      for (let k = 0; k < it.layers; k++) {
        const t2 = k % 2 ? it.tone2 || tone : tone;
        s += `<rect x="${it.x - it.wid / 2}" y="${-(it.y + k * CLOTH.foldPitch + CLOTH.foldH)}" width="${it.wid}" height="${CLOTH.foldH}" fill="${t2}" stroke="${mix(t2, '#000000', 0.25)}" stroke-width="0.2"/>`;
      }
    } else if (it.kind === 'box' || it.kind === 'basket') {
      const h = it.hei || it.wid * 0.62;
      s += `<rect x="${it.x - it.wid / 2}" y="${-(it.y + h)}" width="${it.wid}" height="${h}" fill="${tone}" stroke="${dark}" stroke-width="0.24" rx="0.6"/>`;
      if (it.lid) s += `<rect x="${it.x - it.wid / 2}" y="${-(it.y + h + 1.6)}" width="${it.wid}" height="1.6" fill="${light}" stroke="${dark}" stroke-width="0.18"/>`;
    } else if (it.kind === 'roll') {
      const h = it.hei || it.wid * 0.6;
      s += `<ellipse cx="${it.x}" cy="${-(it.y + h / 2)}" rx="${it.wid / 2}" ry="${h / 2}" fill="${tone}" stroke="${dark}" stroke-width="0.24"/>`;
    } else if (it.kind === 'shoe') {
      const w = it.wid / 2;
      for (const off of [-w * 0.5, w * 0.5]) {
        s += `<polygon points="${pts([[it.x + off - w * 0.4, -it.y], [it.x + off + w * 0.4, -it.y], [it.x + off + w * 0.3, -(it.y + 4.2)], [it.x + off - w * 0.22, -(it.y + 3)]])}" fill="${tone}" stroke="${dark}" stroke-width="0.2"/>`;
      }
    }
  });
  return s;
}

export function front(p, opt = {}) {
  const { g, mods } = buildLayout(p);
  const withDoors = opt.doors && g.doorType !== 'none';
  const uid = 'g' + ++gid;
  const bs = skin(uid, resolveMat(p, null, 'body'), opt);
  const bk = skin(uid, resolveMat(p, null, 'back'), opt);
  let s = '';
  const X = (x) => x;
  const Y = (y) => -y;

  s += `<rect x="${X(0)}" y="${Y(g.H)}" width="${g.L}" height="${g.H - g.plinth}" fill="${bk.inner}" stroke="${bs.ink}" stroke-width="0.28"/>`;
  if (g.plinth > 0) s += `<rect x="${X(0)}" y="${Y(g.plinth)}" width="${g.L}" height="${g.plinth}" fill="${bs.side}" stroke="${bs.ink}" stroke-width="0.22"/>`;
  s += `<rect x="${X(0)}" y="${Y(g.H)}" width="${g.L}" height="${cm(g.panel)}" fill="${bs.edge}" stroke="${bs.ink}" stroke-width="0.2"/>`;
  s += `<rect x="${X(0)}" y="${Y(g.plinth + cm(g.panel))}" width="${g.L}" height="${cm(g.panel)}" fill="${bs.edge}" stroke="${bs.ink}" stroke-width="0.2"/>`;
  mods.forEach((m) => {
    s += `<rect x="${X(m.x1)}" y="${Y(g.H)}" width="${cm(g.panel)}" height="${g.H - g.plinth}" fill="${bs.side}" stroke="${bs.ink}" stroke-width="0.2"/>`;
  });

  mods.forEach((m) => {
    const mod = p.modules.find((x) => x.id === m.id) || {};
    const th = openOf(mod, g);
    const ms = skin(uid, resolveMat(p, mod, 'body'), opt);
    const ds = skin(uid, resolveMat(p, mod, 'door'), opt);
    const interior = !withDoors || th > 1 || qualityOf(opt) === 'line';
    if (interior) s += interiorFront(p, g, m, opt, uid, ms, ds);
    if (!withDoors) return;
    doorLeaves(g, m).forEach((lf) => {
      const span = doorSpan(g);
      const yTop = -span.yTop;
      const hh = span.h;
      if (th < 1) {
        const leafFill = qualityOf(opt) === 'line' ? 'none' : ds.front;
        s += `<rect x="${X(lf.x0)}" y="${yTop}" width="${lf.dw}" height="${hh}" fill="${leafFill}" stroke="${ds.ink}" stroke-width="0.3"/>`;
        if (qualityOf(opt) === 'line') s += `<path d="M${lf.x0} ${yTop}L${lf.x0 + lf.dw} ${yTop + hh}M${lf.x0 + lf.dw} ${yTop}L${lf.x0} ${yTop + hh}" stroke="${ds.ink}" stroke-width="0.14" opacity="0.5"/>`;
        const grip = lf.slide ? lf.handleX - 0.8 : lf.x1 - (lf.hingeLeft ? 6 : -4.4);
        s += `<rect x="${X(grip)}" y="${-(g.H * 0.55)}" width="1.6" height="10" fill="${ds.ink}"/>`;
      } else {
        const sw = doorSwing(lf, th);
        const rx = Math.min(lf.hx, sw.fx);
        const w2 = Math.max(0.6, Math.abs(sw.fx - lf.hx));
        s += `<rect x="${rx}" y="${yTop}" width="${w2}" height="${hh}" fill="${th > 90 ? ds.side : ds.front}" stroke="${ds.ink}" stroke-width="0.3"/>`;
        s += `<path d="M${lf.hx} ${yTop}L${sw.fx} ${yTop}M${lf.hx} ${yTop + hh}L${sw.fx} ${yTop + hh}" stroke="${ds.ink}" stroke-width="0.18" stroke-dasharray="2 1.6"/>`;
        s += `<rect x="${sw.fx - 0.8}" y="${-(g.H * 0.55)}" width="1.6" height="10" fill="${ds.ink}"/>`;
      }
    });
  });

  mods.forEach((m) =>
    m.rows.forEach((r, j) => {
      s += `<rect x="${m.x0}" y="${Y(r.y1)}" width="${m.w}" height="${r.h}" fill="rgba(0,0,0,0)" data-sel="${m.idx}-${j}"/>`;
    })
  );

  if (opt.dims) {
    // Two rails, never one: the column widths sit close to the carcass, the overall width clears
    // them. Drawn on the same line, the 240 cote lands on the plateau band and reads as a smudge.
    s += dimH(0, g.L, -g.H, fmt(g.L), { above: true, off: 8 });
    s += dimV(0, 0, -g.H, fmt(g.H), { side: 'left', off: 0 });
    mods.forEach((m) => {
      const y = -g.H - 5;
      s += `<path d="M${m.x0} ${y}H${m.x1}" ${DIM}/><text x="${(m.x0 + m.x1) / 2}" y="${y - 1.4}" text-anchor="middle" ${DTXT}>${fmt(m.outerW)}</text>`;
    });
    const m0 = mods[0];
    m0.rows.forEach((r) => {
      const x = g.L + 10;
      s += `<path d="M${x} ${Y(r.y1)}V${Y(r.y0)}" ${DIM}/><text x="${x + 1.6}" y="${Y((r.y0 + r.y1) / 2)}" ${DTXT}>${fmt(r.h)}</text>`;
    });
  }
  return svg(`${`<defs>${defsFor(uid)}</defs>`}${s}`, `${-16} ${-g.H - 20} ${g.L + 36} ${g.H + 34}`);
}

// One cut trace on the plan, signed the way the reference signs its CORTE: the dash-dot rail, thick
// caps where the saw enters and leaves, a chevron showing which way the section is looked at, and the
// letter once in a circle on a stem. Two bare letters repeated what the coupe title already says and
// read as a dimension, not as a section symbol.
const traceMark =
  (g, X, Y, sh = 0, back = 0) =>
  ({ at, letter }) => {
    const cut = Number(at);
    if (!Number.isFinite(cut) || cut <= 0 || cut >= g.L) return '';
    const l = String(letter || 'A');
    const x = X(cut);
    // `sh` lifts the chevrons clear of an open door's swing, `back` drops the letter clear of a wall.
    const y0 = Y(-7 - sh);
    const y1 = Y(g.P + 7 + back);
    const cy = Y(g.P + 13 + back);
    return (
      `<path d="M${x} ${y0}V${y1}" stroke="#d0021b" stroke-width="0.3" stroke-dasharray="7 2 1.5 2" fill="none"/>` +
      `<path d="M${x - 4} ${y0}H${x + 4}" stroke="#d0021b" stroke-width="0.7" fill="none"/>` +
      `<path d="M${x - 4} ${y1}H${x + 4}" stroke="#d0021b" stroke-width="0.7" fill="none"/>` +
      `<path d="M${x - 1.7} ${y0}L${x} ${Y(-3.4 - sh)}L${x + 1.7} ${y0}" fill="none" stroke="#d0021b" stroke-width="0.4"/>` +
      `<path d="M${x} ${y1}V${(cy - 3.4).toFixed(2)}" stroke="#d0021b" stroke-width="0.3" fill="none"/>` +
      `<circle cx="${x}" cy="${cy}" r="3.4" fill="#fff" stroke="#d0021b" stroke-width="0.35"/>` +
      `<text x="${x}" y="${(cy + 1.3).toFixed(2)}" text-anchor="middle" ${DTXT}>${l}</text>`
    );
  };

// The sheet letters its coupes in the order the shop numbered them, and the plan traces, the
// figure titles and the coupe fields all read this one list.
export const cutMarks = (sections) =>
  (sections || []).map((at, i) => ({ at: Number(at), letter: String.fromCharCode(65 + Math.min(i, 25)) }));

export function plan(p, opt = {}) {
  const { g, mods } = buildLayout(p);
  const uid = 'g' + ++gid;
  const bs = skin(uid, resolveMat(p, null, 'body'), opt);
  const ds = skin(uid, resolveMat(p, null, 'door'), opt);
  let s = '';
  const X = (x) => x;
  const Y = (z) => z;
  const bc = cm(g.back);
  const bk = skin(uid, resolveMat(p, null, 'back'), opt);
  const dk = skin(uid, resolveMat(p, null, 'drawer'), opt);
  s += `<rect x="${X(0)}" y="${Y(0)}" width="${g.L}" height="${g.P}" fill="${bs.top}" stroke="${bs.ink}" stroke-width="0.28"/>`;
  mods.forEach((m) => {
    s += `<rect x="${X(m.x1)}" y="${Y(0)}" width="${cm(g.panel)}" height="${g.P}" fill="${bs.side}" stroke="${bs.ink}" stroke-width="0.2"/>`;
  });
  // The fond is the last bc of the depth; every plateau stops BACK_RECESS before it.
  s += `<rect x="${X(0)}" y="${Y(g.P - bc)}" width="${g.L}" height="${bc}" fill="${bk.side}" stroke="${bs.ink}" stroke-width="0.18"/>`;
  s += `<path d="M0 ${g.P - BACK_RECESS}H${g.L}" stroke="#8a8a8e" stroke-width="0.2" stroke-dasharray="2 2"/>`;
  mods.forEach((m) => {
    const src = (p.modules.find((x) => x.id === m.id) || {}).rows || [];
    const depth = m.rows
      .filter((r) => r.type === 'drawer')
      .reduce((a, r) => Math.max(a, drawerBox(g, m, r, { sideT: board(resolveMat(p, null, 'drawer')).t }).depth), 0);
    if (depth) {
      s += `<rect x="${X(m.x0)}" y="${Y(0)}" width="${m.w}" height="${depth}" fill="${dk.inner}" stroke="${dk.ink}" stroke-width="0.22"/>`;
      s += `<path d="M${X(m.x0)} ${Y(depth)}H${X(m.x1)}" stroke="${dk.ink}" stroke-width="0.5"/>`;
      if (opt.labels) s += `<text x="${(m.x0 + m.x1) / 2}" y="${depth / 2}" text-anchor="middle" ${TXT}>درج ${fmt(depth)}</text>`;
    }
    if (src.some((r) => r.type === 'hanging')) {
      const z = g.P - 16;
      s += `<circle cx="${m.x0 + 4}" cy="${Y(z)}" r="1.2" fill="${bs.ink}"/><circle cx="${m.x1 - 4}" cy="${Y(z)}" r="1.2" fill="${bs.ink}"/>`;
      s += `<path d="M${X(m.x0 + 4)} ${Y(z)}H${X(m.x1 - 4)}" stroke="${bs.ink}" stroke-width="0.9"/>`;
    }
  });
  // The prancha names its coupes A-A and B-B, so the plan must show every trace it has a section
  // for, and the side each one looks at.
  // The leaves open out of the FRONT plane — the y = 0 edge of this figure, where the drawer bands
  // start — so their swing, the section chevrons and the overall cote all ride up that side together.
  // Drawn past the fond they would open the wardrobe through the wall it stands against.
  const withLeaves = opt.doors && g.doorType === 'hinged';
  let swing = '';
  const xs = [0, g.L];
  const ys = [0, g.P];
  if (withLeaves) {
    mods.forEach((m) => {
      const th = openOf(p.modules.find((x) => x.id === m.id) || {}, g);
      if (th < 1) return;
      doorLeaves(g, m).forEach((lf) => {
        const hx = lf.hingeLeft ? lf.x0 : lf.x1;
        const dir = lf.hingeLeft ? 1 : -1;
        const ang = Math.max(6, th);
        let arc = `M${hx + dir * lf.dw} 0`;
        for (let a = 10; a <= ang; a += 10) {
          const sw = doorSwing(lf, a);
          arc += `L${sw.fx.toFixed(2)} ${sw.fz.toFixed(2)}`;
        }
        swing += `<path d="${arc}" ${THIN} stroke-dasharray="3 2"/>`;
        const sw = doorSwing(lf, ang);
        swing += `<path d="M${hx} 0L${sw.fx.toFixed(2)} ${sw.fz.toFixed(2)}" fill="none" stroke="${ds.ink}" stroke-width="1.6" stroke-linecap="round"/>`;
        if (th > 1) swing += `<path d="M${hx + dir * lf.dw} 0L${hx} 0" stroke="#8a8a8e" stroke-width="0.2" stroke-dasharray="2 2"/>`;
        xs.push(sw.fx, hx);
        ys.push(sw.fz);
      });
    });
  }
  const leafReach = Math.max(0, ...ys.map((v) => -v));
  const sh = leafReach ? leafReach + 3.6 : 0;
  // A drawn room is context, not the subject: the walls are stubs broken off at the figure's edge, so
  // the carcass keeps the scale the shop reads its cotes at.
  const room = roomOf(p, g);
  const back = room ? 1.5 + room.wall : 0;
  if (room) {
    const wg = 1.5;
    const wy = g.P + wg;
    const wf = mix(bs.side, '#9a9aa2', 0.5);
    const stub = Math.min(room.D - wg, 58);
    const brk = (x, y) => `<path d="M${(x - 1.8).toFixed(2)} ${(y + 2.6).toFixed(2)}L${(x + 1.8).toFixed(2)} ${(y - 2.6).toFixed(2)}" stroke="${bs.ink}" stroke-width="0.3"/>`;
    if (room.poly) {
      /* A drawn ring cannot be fitted into rectangles: each leg is a quad of wall thickness turned
       * along its own normal, so a diagonal reads as plaster and not as a staircase. The legs on the
       * threshold are skipped — the sheet looks into the room from there, and closing it would hide the
       * carcass the cotes belong to. Only the band the typed flat already pays for is *kept inside* the
       * figure: a 6 m flat would otherwise shrink the wardrobe to a fingernail and change the scale
       * signed under it, so its walls run out of the frame and the ones they meet carry a break tick. */
      const legs = room.segs.filter((l) => !(Math.abs(l.z0 - room.zFront) < 1 && Math.abs(l.z1 - room.zFront) < 1));
      const half = room.wall / 2;
      const xLo = Math.max(room.x0 - half, -stub);
      const xHi = Math.min(room.x1 + half, g.L + stub);
      const zHi = Math.min(room.zBack + half, wy + room.wall);
      const zLo = Math.max(g.P - stub, room.zFront - half);
      const quad = (l) => {
        const dx = l.x1 - l.x0;
        const dz = l.z1 - l.z0;
        const len = Math.hypot(dx, dz) || 1;
        const nx = (-dz / len) * half;
        const nz = (dx / len) * half;
        return [[l.x0 + nx, l.z0 + nz], [l.x1 + nx, l.z1 + nz], [l.x1 - nx, l.z1 - nz], [l.x0 - nx, l.z0 - nz]]
          .map(([x, z]) => `${X(x).toFixed(2)} ${Y(z).toFixed(2)}`).join('L');
      };
      s += `<path d="${legs.map((l) => `M${quad(l)}Z`).join('')}" fill="${wf}" stroke="${bs.ink}" stroke-width="0.2"/>`;
      const loose = (x, z) => x < xLo - 0.5 || x > xHi + 0.5 || z > zHi + 0.5 || z < zLo - 0.5;
      legs.forEach((l) => {
        if (loose(l.x0, l.z0)) s += brk(l.x0, l.z0);
        if (loose(l.x1, l.z1)) s += brk(l.x1, l.z1);
      });
      xs.push(xLo, xHi);
      ys.push(zHi, zLo);
    } else {
      const xw0 = room.x0 - room.wall;
      const xw1 = Math.min(room.x1 + room.wall, g.L + 40);
      s += `<rect x="${X(xw0)}" y="${Y(wy)}" width="${(xw1 - xw0).toFixed(2)}" height="${room.wall}" fill="${wf}" stroke="${bs.ink}" stroke-width="0.2"/>`;
      s += brk(xw1 - 1, wy + room.wall / 2);
      s += `<rect x="${X(xw0)}" y="${Y(wy - stub)}" width="${room.wall}" height="${stub}" fill="${wf}" stroke="${bs.ink}" stroke-width="0.2"/>`;
      s += brk(xw0 + room.wall / 2, wy - stub + 1);
      if (room.x1 < g.L + 40) {
        s += `<rect x="${X(room.x1)}" y="${Y(wy - stub)}" width="${room.wall}" height="${stub + room.wall}" fill="${wf}" stroke="${bs.ink}" stroke-width="0.2"/>`;
        s += brk(room.x1 + room.wall / 2, wy - stub + 1);
      }
      xs.push(xw0);
      ys.push(wy + room.wall, wy - stub);
    }
    // The metres label keeps its old seat on a rectangular flat — the sheet is measured, not guessed —
    // and sits on the plaster band when the room was drawn by hand.
    const lx = room.poly ? room.x0 - room.wall / 2 : room.x0 - room.wall;
    const ly = room.poly ? room.zBack + room.wall / 2 : wy + room.wall;
    if (opt.labels) {
      s += `<text x="${X(lx + 1)}" y="${Y(ly + 5)}" ${DTXT}>${fmtM(room.L)} × ${fmtM(room.D)}</text>`;
      if (room.off > 3) s += `<text x="${X(room.x0 + room.off / 2)}" y="${Y(g.P - 2.5)}" text-anchor="middle" ${DTXT}>${fmt(room.off)}</text>`;
    }
  }
  if (opt.dims) {
    // The section caps sit above the plan edge, so the overall cote steps one rail back whenever the
    // sheet has traces — or whenever the leaves are open, since they own that band outright.
    s += dimH(0, g.L, 0, fmt(g.L), { above: true, off: ((opt.cuts || []).length ? 4 : 0) + sh });
    s += `<path d="M${g.L + 6} 0V${g.P}" ${DIM}/><text x="${g.L + 8}" y="${g.P / 2}" ${DTXT}>${fmt(g.P)}</text>`;
    mods.forEach((m) => (s += `<text x="${(m.x0 + m.x1) / 2}" y="${g.P - 6.5}" text-anchor="middle" ${DTXT}>${fmt(m.w)}</text>`));
    if (room) s += dimH(room.x0, g.L, g.P, fmt(room.off), { above: false, off: back + 6 });
  }
  const marker = (opt.cuts || []).map(traceMark(g, X, Y, sh, back)).join('');
  const xLo = Math.min(...xs) - 14;
  // Above the front edge the bands stack: the swing itself, then the chevrons lifted clear of it, then
  // the overall cote. ys already reaches to the swing tip, so only the two rails above it are added.
  const yLo = Math.min(...ys) - (marker ? 16 : 14) - (leafReach ? 7.6 : 0);
  return svg(
    `<defs>${defsFor(uid)}</defs>${s}${swing}${marker}`,
    `${xLo} ${yLo} ${Math.max(...xs) + 20 - xLo} ${Math.max(...ys) + 18 + back - yLo}`,
  );
}

/* The room as a shop draws it: a top view where the walls and the carcass are dragged, not typed. The
 * axis is the plan's (y = depth, the door face at y = 0, the fond below it) and the numbers come from
 * the same `roomOf`, so this figure, the printed PLANTA and the traced corner can never disagree. A
 * handle pulled through a wall simply stops: the clamp lives in `roomOf`, not here, so the project keeps
 * what was typed and every reader sees the flat that could actually exist. */
export function roomEditor(p) {
  const { g } = buildLayout(p);
  const room = roomOf(p, g);
  if (!room) return '';
  const w = room.wall;
  const half = w / 2;
  const zf = g.P - room.D;
  // The room is context, not the subject: at most a metre of floor in front of the carcass is drawn, or
  // the wardrobe shrinks to a sliver in an empty box. Where the flat goes deeper the threshold is broken
  // off, exactly as the plan breaks its wall stubs. A ring drawn by hand is shown whole — the corners
  // the shop placed are the work here, and roomOf() already stops the ring where the figure runs out.
  const zTop = room.poly
    ? Math.min(...room.poly.map((c) => c[1])) - 4
    : Math.max(zf, g.P - 110);
  const cut = !room.poly && zTop > zf + 0.5;
  const xL = room.x0 - w;
  const xR = room.x1 + w;
  const yB = room.zBack + w;
  const ink = '#1d1d1f';
  const brick = '#c3c2c4';
  const wallBand = (x, y, bw, bh, h) => `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" fill="${brick}" stroke="${ink}" stroke-width="0.2"${h ? ` data-h="${h}" style="cursor:${h === 'D' ? 'ns' : 'ew'}-resize" tabindex="0"` : ''}/>`;
  const legQuad = (l) => {
    const dx = l.x1 - l.x0;
    const dz = l.z1 - l.z0;
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * half;
    const nz = (dx / len) * half;
    return [[l.x0 + nx, l.z0 + nz], [l.x1 + nx, l.z1 + nz], [l.x1 - nx, l.z1 - nz], [l.x0 - nx, l.z0 - nz]]
      .map(([x, z]) => `${x.toFixed(2)} ${z.toFixed(2)}`).join('L');
  };
  let s = `<rect x="${xL.toFixed(2)}" y="${zTop.toFixed(2)}" width="${(xR - xL).toFixed(2)}" height="${(yB - zTop).toFixed(2)}" fill="#f7f7f8" stroke="${ink}" stroke-width="0.2"/>`;
  if (room.poly) {
    // Every leg is a band turned along its own normal, so a diagonal reads as plaster and not as steps.
    // The legs lying on the threshold stay unbuilt: the eye — and the camera — come from that side.
    const legs = room.segs.filter((l) => !(Math.abs(l.z0 - room.zFront) < 1 && Math.abs(l.z1 - room.zFront) < 1));
    s += `<path d="${legs.map((l) => `M${legQuad(l)}Z`).join('')}" fill="${brick}" stroke="${ink}" stroke-width="0.2"/>`;
  } else {
    s += wallBand(xL, room.zBack, xR - xL, w);
    s += wallBand(xL, zTop, w, yB - zTop);
    s += wallBand(room.x1, zTop, w, yB - zTop, 'L');
  }
  // the carcass is the thing being placed, so it carries the déport
  s += `<rect x="0" y="0" width="${g.L}" height="${g.P}" fill="#eae6e0" stroke="${ink}" stroke-width="0.3" data-h="off" style="cursor:ew-resize" tabindex="0"/>`;
  s += `<path d="M0 0H${g.L}" stroke="${ink}" stroke-width="1.1"/>`;
  s += `<text x="${g.L / 2}" y="${g.P / 2 + 1.4}" text-anchor="middle" ${TXT}>${fmt(g.L)} × ${fmt(g.P)}</text>`;
  // the threshold: how far into the room the flat reaches, and the handle that pulls it
  s += `<path d="M${xL.toFixed(2)} ${zTop.toFixed(2)}H${xR.toFixed(2)}" stroke="${ink}" stroke-width="0.3" stroke-dasharray="5 3"/>`;
  const mx = (room.x0 + room.x1) / 2;
  if (cut) {
    const brk = (x) => `<path class="brk" d="M${(x - 1.8).toFixed(2)} ${(zTop + 2.6).toFixed(2)}L${(x + 1.8).toFixed(2)} ${(zTop - 2.6).toFixed(2)}" stroke="${ink}" stroke-width="0.3"/>`;
    s += brk(xL + 16) + brk(xR - 16);
  }
  if (room.poly) {
    room.poly.forEach((c, i) => {
      s += `<circle cx="${c[0].toFixed(2)}" cy="${c[1].toFixed(2)}" r="2.8" fill="#fff" stroke="#d0021b" stroke-width="0.6" data-h="c${i}" style="cursor:move" tabindex="0"/>`;
    });
  } else {
    s += `<rect x="${(mx - 8).toFixed(2)}" y="${(zTop - 3.4).toFixed(2)}" width="16" height="6.8" rx="2" fill="#fff" stroke="#d0021b" stroke-width="0.5" data-h="D" style="cursor:ns-resize" tabindex="0"/>`;
    s += `<path d="M${mx - 3} ${zTop + 0.6}l3 -3l3 3" fill="none" stroke="#d0021b" stroke-width="0.5"/>`;
  }
  if (room.off > 8) {
    s += `<path d="M${room.x0.toFixed(2)} ${yB + 4}H0" ${DIM}/>`;
    s += `<text x="${(room.x0 / 2).toFixed(2)}" y="${yB + 2.4}" text-anchor="middle" ${DTXT}>${fmt(room.off)}</text>`;
  }
  s += `<text x="${mx.toFixed(2)}" y="${(zTop - 6).toFixed(2)}" text-anchor="middle" ${DTXT}>${fmtM(room.L)} × ${fmtM(room.D)} م</text>`;
  return svg(
    s,
    `${(xL - 9).toFixed(2)} ${(zTop - 12).toFixed(2)} ${(xR - xL + 18).toFixed(2)} ${(yB - zTop + 22).toFixed(2)}`,
    '150px',
  );
}

// What the saw actually meets, seen from the side: the garment hangs at the tube, the shoes lie along
// the casier, the folds stack from the back panel forward. Every profile stays inside the carcass — a
// sleeve through a side panel is a drawing lie, and the shop would cut the shelf short to fit it.
function sideProfile(it, g, pc, bc, X, Y, slot = 0) {
  const tone = it.tone || '#8a8a8e';
  const dark = mix(tone, '#000000', 0.28);
  const light = mix(tone, '#ffffff', 0.25);
  const front = pc + 1;
  const back = g.P - bc - 1;
  const span = back - front;
  if (span < 12) return '';
  if (it.kind === 'shirt' || it.kind === 'dress' || it.kind === 'trouser') {
    const dep = Math.min(it.kind === 'trouser' ? 17 : it.kind === 'dress' ? 30 : 24, span - 4);
    const cx = Math.max(front + dep / 2, Math.min(back - dep / 2, g.P - 16));
    const top = it.y;
    const bot = it.y - it.len;
    if (it.kind === 'trouser') {
      const fold = dep * 0.42;
      return [
        `<path d="M${cx} ${Y(top)}c0,-1.5 2.4,-1.7 2.4,0.4" stroke="#6b6b70" stroke-width="0.4" fill="none"/>`,
        `<polygon points="${pts([[cx - fold, Y(top)], [cx + fold, Y(top)], [cx + fold * 0.8, Y(bot)], [cx - fold * 0.8, Y(bot)]])}" fill="${tone}" stroke="${dark}" stroke-width="0.2"/>`,
        `<polygon points="${pts([[cx - fold, Y(top)], [cx + fold, Y(top)], [cx + fold * 0.72, Y(top - it.len * 0.86)], [cx - fold * 0.72, Y(top - it.len * 0.86)]])}" fill="${mix(tone, '#000000', 0.16)}" stroke="${dark}" stroke-width="0.2"/>`,
      ].join('');
    }
    const flare = it.kind === 'dress' ? 1.16 : 0.94;
    const hw = (dep * flare) / 2;
    return [
      `<path d="M${cx} ${Y(top)}c0,-1.5 2.4,-1.7 2.4,0.4" stroke="#6b6b70" stroke-width="0.4" fill="none"/>`,
      `<polygon points="${pts([[cx - dep / 2, Y(top)], [cx + dep / 2, Y(top)], [cx + hw, Y(bot)], [cx - hw, Y(bot)]])}" fill="${tone}" stroke="${dark}" stroke-width="0.22"/>`,
      `<path d="M${cx - dep / 2} ${Y(top)}L${cx + dep / 2} ${Y(top)}" stroke="${light}" stroke-width="0.5"/>`,
      `<path d="M${cx - dep * 0.18} ${Y(top - 1)}V${Y(bot + it.len * 0.12)}" stroke="${mix(tone, '#000000', 0.18)}" stroke-width="0.22" fill="none"/>`,
    ].join('');
  }
  if (it.kind === 'shoe') {
    const len = Math.min(27, span / 2 - 1);
    const x0 = front + 1 + slot * (len + 2);
    if (x0 + len > back) return '';
    const y0 = it.y;
    return [
      `<polygon points="${pts([[x0, Y(y0)], [x0 + len, Y(y0)], [x0 + len, Y(y0 + 3.4)], [x0 + len * 0.62, Y(y0 + 7.6)], [x0 + len * 0.3, Y(y0 + 8)], [x0, Y(y0 + 5.4)]])}" fill="${tone}" stroke="${dark}" stroke-width="0.2"/>`,
      `<path d="M${x0} ${Y(y0 + 1.6)}L${x0 + len} ${Y(y0 + 1.6)}" stroke="${light}" stroke-width="0.4"/>`,
    ].join('');
  }
  if (it.kind === 'stack') {
    const dep = Math.min(34, span - 4);
    const x0 = back - dep;
    let s = '';
    for (let k = 0; k < it.layers; k++) {
      const yb = it.y + k * CLOTH.foldPitch;
      const t2 = k % 2 ? it.tone2 || tone : tone;
      const inset = k % 2 ? 0.9 : 0;
      s += `<rect x="${X(x0 + inset)}" y="${Y(yb + CLOTH.foldH)}" width="${(dep - inset * 2).toFixed(2)}" height="${CLOTH.foldH}" rx="1.1" fill="${t2}" stroke="${mix(t2, '#000000', 0.25)}" stroke-width="0.18"/>`;
    }
    return s;
  }
  if (it.kind === 'roll') {
    const dia = Math.min(it.hei || 26, span - 4, (it.y === undefined ? 99 : it.y) + 99);
    const cx = back - dia / 2;
    const cy = it.y + dia / 2;
    return `<circle cx="${X(cx)}" cy="${Y(cy)}" r="${(dia / 2).toFixed(2)}" fill="${tone}" stroke="${dark}" stroke-width="0.2"/><circle cx="${X(cx)}" cy="${Y(cy)}" r="${(dia / 5).toFixed(2)}" fill="none" stroke="${mix(tone, '#000000', 0.22)}" stroke-width="0.2"/>`;
  }
  if (it.kind === 'box' || it.kind === 'basket') {
    const dep = Math.min(it.wid || 34, span - 4);
    const h = Math.min(it.hei || 22, dep * 0.8);
    const x0 = back - dep;
    const bars = it.kind === 'basket'
      ? `<path d="${[0.3, 0.62].map((k) => `M${X(x0)} ${Y(it.y + h * k)}H${X(x0 + dep)}`).join('')}" stroke="${mix(tone, '#000000', 0.3)}" stroke-width="0.24" fill="none"/>`
      : '';
    return `<rect x="${X(x0)}" y="${Y(it.y + h)}" width="${dep.toFixed(2)}" height="${h.toFixed(2)}" fill="${tone}" stroke="${dark}" stroke-width="0.22"/>${bars}${it.lid ? `<rect x="${X(x0 - 0.8)}" y="${Y(it.y + h + 1.6)}" width="${(dep + 1.6).toFixed(2)}" height="1.6" fill="${light}" stroke="${dark}" stroke-width="0.16"/>` : ''}`;
  }
  return '';
}

// The trace slices the row where the saw passes: the garment nearest the cut is the one the section
// shows, and the casier keeps its shoes lined up the way the depth allows them.
function nearest(list, offset) {
  let best = null;
  let d = Infinity;
  list.forEach((it) => {
    const dd = Math.abs(it.x - offset);
    if (dd < d) { d = dd; best = it; }
  });
  return best;
}

export function section(p, offset, opt = {}) {
  const { g, mods } = buildLayout(p);
  const uid = 'g' + ++gid;
  const bs = skin(uid, resolveMat(p, null, 'body'), opt);
  const bk = skin(uid, resolveMat(p, null, 'back'), opt);
  let s = '';
  const X = (z) => z;
  const Y = (y) => -y;
  // g.panel and g.back arrive in millimetres; the drawing runs in centimetres.
  const pc = cm(g.panel);
  const bc = cm(g.back);
  const m = mods.find((x) => offset >= x.x0 - pc && offset <= x.x1) || mods[0];
  s += `<rect x="${X(0)}" y="${Y(g.H)}" width="${g.P}" height="${g.H - g.plinth}" fill="${bs.inner}" stroke="${bs.ink}" stroke-width="0.28"/>`;
  s += `<rect x="${X(0)}" y="${Y(g.plinth)}" width="${g.P}" height="${g.plinth}" fill="${bs.side}" stroke="${bs.ink}" stroke-width="0.2"/>`;
  s += `<rect x="${X(g.P - bc)}" y="${Y(g.H)}" width="${bc}" height="${g.H - g.plinth}" fill="${bk.side}" stroke="${bs.ink}" stroke-width="0.18"/>`;
  m.rows.forEach((r, i) => {
    if (i) s += `<rect x="${X(0)}" y="${Y(r.y1)}" width="${g.P - bc}" height="${pc}" fill="${bs.edge}" stroke="${bs.ink}" stroke-width="0.2"/>`;
    const cy = Y((r.y0 + r.y1) / 2);
    if (opt.labels) {
      const lab = { shelf: 'رفّ', hanging: 'معلّقة', drawer: 'درج', shoe: 'أحذية', reserve: 'فوقاني' }[r.type];
      // With the contents drawn the middle of the compartment is a sleeve, so the label moves just
      // under the shelf above it — the way the reference signs each zone of its CORTE strip.
      const ly = opt.contents ? Y(r.y1 - 4.4) : cy;
      s += `<text x="${g.P / 2}" y="${ly}" text-anchor="middle" ${TXT} ${opt.contents ? HALO : ''}>${lab}</text>`;
    }
    if (r.type === 'hanging') s += `<circle cx="${X(g.P - 16)}" cy="${Y(r.y1 - 12)}" r="1.6" fill="${bs.ink}"/>`;
    if (r.type === 'drawer') {
      const box = drawerBox(g, m, r, { sideT: board(resolveMat(p, null, 'drawer')).t });
      drawerStack(r).forEach((f) => {
        const yBot = f.y0 + 1;
        const yTop = yBot + box.sideH;
        // the drawn box is as deep as the nomenclature bills it, so the slide length reads off the coupe
        s += `<path d="M${X(pc)} ${Y(yBot)}H${X(box.depth)}" ${THIN}/>`;
        s += `<path d="M${X(pc)} ${Y(yTop)}H${X(box.depth)}" ${THIN}/>`;
        s += `<rect x="${X(box.depth - pc)}" y="${Y(yTop)}" width="${pc}" height="${box.sideH}" fill="${bs.side}" stroke="${bs.ink}" stroke-width="0.18"/>`;
      });
    }
    if (opt.contents && r.type !== 'drawer') {
      const list = propsRow(p, g, m, r, opt);
      const near = nearest(list, offset);
      if (r.type === 'shoe') s += list.slice(0, 2).map((it, k) => sideProfile(it, g, pc, bc, X, Y, k)).join('');
      else if (near) s += sideProfile(near, g, pc, bc, X, Y);
    }
  });
  if (opt.dims) {
    s += dimV(0, 0, -g.H, fmt(g.H), { side: 'left', off: 0 });
    m.rows.forEach((r) => {
      const x = g.P + 6;
      s += `<path d="M${x} ${Y(r.y1)}V${Y(r.y0)}" ${DIM}/><text x="${x + 1.4}" y="${Y((r.y0 + r.y1) / 2)}" ${DTXT}>${fmt(r.h)}</text>`;
    });
    s += `<path d="M0 ${Y(-6)}H${g.P}" ${DIM}/><text x="${g.P / 2}" y="${Y(-10)}" text-anchor="middle" ${DTXT}>${fmt(g.P)}</text>`;
  }
  return svg(`<defs>${defsFor(uid)}</defs>${s}`, `${-16} ${-g.H - 12} ${g.P + 34} ${g.H + 26}`);
}
