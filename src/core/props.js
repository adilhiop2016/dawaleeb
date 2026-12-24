const TONES = [
  '#b8503c', '#3d5a7c', '#6d8058', '#b99742', '#7b5a86', '#c7bfae',
  '#31313a', '#9b4f5c', '#487e85', '#d9cbb4', '#8b6a4a', '#5d6b7a',
  '#a33f4f', '#2f6f57', '#6b6f74', '#c98b52',
];

// Hangers are wood or velvet, never the colour of the garment they carry.
const WOODS = ['#c8a87f', '#b08e68', '#8f7050', '#d9c3a2'];

/* One set of measurements for the clothes. The axo paints them, the section slices them and the
 * tracer extrudes them, so a fold that is 4.6 cm in the drawing cannot be 5 cm in the render —
 * the same reason the boards and the cut list share one thickness. */
export const CLOTH = {
  foldH: 4.6, // one folded garment, as drawn and as printed
  foldPitch: 5.2, // the gap a fold leaves above it
  hangerDrop: 3, // the rail tube to the shoulder line
  maxLayers: 6, // a stack taller than this is not visible from the front anyway
  depth: { shirt: 17, dress: 15, trouser: 9 },
};

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < String(str || '').length; i++) {
    h ^= String(str).charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rng(seedStr) {
  let a = hash(seedStr);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length) % arr.length];

/* Move a tone toward white (k > 0) or black (k < 0) without changing its hue, so a rail can hold ten
 * garments that read as one wardrobe of clothes instead of a bag of unrelated colours. */
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const target = k < 0 ? 0 : 255;
  const a = Math.min(1, Math.abs(k));
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((c) => Math.round(c + (target - c) * a).toString(16).padStart(2, '0')).join('');
}

export function rowProps(g, m, r, opt = {}) {
  const rnd = rng(`${opt.seed || 'dlo'}|${m.id}|${r.id}`);
  const ratio = clamp(opt.fill == null ? 1 : Number(opt.fill), 0, 1);
  if (ratio <= 0.02) return [];
  const w = m.w;
  const h = r.h;
  const out = [];

  if (r.type === 'hanging') {
    const railY = r.y1 - 12;
    // A hanger carries 40+ cm of shoulder on a rail whose hooks sit ~13 cm apart, so the row overlaps
    // by design. The overlap only reads as garments while neighbours differ: two identical tones side
    // by side merge into one flat curtain, which is what the reference photos never show.
    const n = clamp(Math.floor((w * ratio) / 13), 2, 10);
    const step = (w - 12) / n;
    let ti = Math.floor(rnd() * TONES.length);
    for (let i = 0; i < n; i++) {
      const kind = h < 95 ? 'shirt' : rnd() < 0.34 ? 'dress' : rnd() < 0.62 ? 'shirt' : 'trouser';
      ti = (ti + 1 + Math.floor(rnd() * 3)) % TONES.length;
      const tone = TONES[ti];
      const maxLen = h - 26;
      const len = kind === 'trouser' ? Math.min(maxLen, h * 0.72) : kind === 'dress' ? Math.min(maxLen, h * 0.86) : Math.min(maxLen, 58 + rnd() * 22);
      out.push({
        kind, x: m.x0 + 6 + step * (i + 0.5) + (rnd() - 0.5) * step * 0.18,
        y: railY, len, wid: clamp(step * 0.92, 8, 16),
        // The collar and the facing are the same cloth cut on the bias, so they are the garment tone
        // lifted — not another garment's colour.
        tone, tone2: shade(tone, 0.3),
        // What the garment is made of decides how the light leaves it, and how many panels the
        // drape falls into: a silk dress folds in three places, a shirt mostly in two.
        fabric: kind === 'trouser' ? pick(rnd, ['denim', 'wool'])
          : kind === 'dress' ? pick(rnd, ['silk', 'knit', 'cotton'])
            : pick(rnd, ['cotton', 'knit', 'linen']),
        sleeve: kind === 'trouser' ? 0 : kind === 'dress' ? (rnd() < 0.45 ? 1 : 0) : 1,
        drape: kind === 'dress' ? 3 : 2,
        waist: kind === 'dress' ? 0.84 + rnd() * 0.1 : 0.93 + rnd() * 0.07,
        flare: kind === 'dress' ? 1.3 + rnd() * 0.25 : kind === 'trouser' ? 0.96 + rnd() * 0.06 : 1.02 + rnd() * 0.05,
        // A rail is a row of hangers turned a little every which way, and that turn is what gives each
        // garment its own light: it decides whether the camera sees the face of the cloth or its edge.
        // Perfectly parallel hangers merge into one flat sheet however well each one is modelled.
        yaw: (rnd() - 0.5) * 0.3,
        wood: pick(rnd, WOODS),
        depth: CLOTH.depth[kind],
        // The rail holds a hook every ~13 cm, but a shoulder is 40+ cm: the garments overlap, and a
        // packed rail bulges in depth as the fabric pushes its neighbours aside. `wid` stays the
        // schematic width the elevation draws one garment with — `span` is what the hanger carries.
        span: clamp(step * 3.6, 26, kind === 'trouser' ? 34 : 46),
        // A packed rail alternates which way the shoulders face and sinks a little deeper with every
        // hanger. That stagger is what throws a shadow onto the neighbour and lets the eye count the
        // pieces; coplanar hangers merge into one curtain however well each one is modelled.
        fan: (i % 2 ? 7 : -5) + (i - (n - 1) / 2) * 0.7,

      });
    }
    return out;
  }

  if (r.type === 'drawer') return [];

  const baseY = r.y0 + 1.5;

  if (r.type === 'shoe') {
    const n = clamp(Math.floor((w * ratio) / 24), 1, 5);
    const step = (w - 6) / n;
    for (let i = 0; i < n; i++) {
      out.push({
        kind: 'shoe', x: m.x0 + 3 + step * (i + 0.5), y: baseY, wid: Math.min(step - 4, 22),
        // Where the upper stops and the toe begins: a shoe is not a brick of one height.
        toe: 0.5 + rnd() * 0.22, h: 7 + rnd() * 4,
        tone: rnd() < 0.45 ? pick(rnd, ['#2c2c30', '#5a3a28', '#8b8b8f']) : pick(rnd, TONES),
      });
    }
    return out;
  }

  if (r.type === 'reserve') {
    const n = clamp(Math.floor((w * ratio) / 40), 1, 3);
    const step = (w - 8) / n;
    for (let i = 0; i < n; i++) {
      const boxH = Math.min(h - 6, step * (0.5 + rnd() * 0.28));
      const kind = rnd() < 0.42 ? 'roll' : 'box';
      out.push({
        kind, x: m.x0 + 4 + step * (i + 0.5), y: baseY, wid: Math.min(step - 6, w / n - 6), hei: boxH,
        tone: kind === 'roll' ? pick(rnd, ['#d9cbb6', '#c4b7a0', '#b7a68d']) : pick(rnd, TONES),
        lid: rnd() < 0.6,
        fabric: kind === 'roll' ? 'wool' : null,
        depth: kind === 'roll' ? Math.min(boxH, 26) : Math.min(30, boxH * 1.1),
      });
    }
    return out;
  }

  const n = clamp(Math.floor((w * ratio) / 34), 1, 4);
  const step = (w - 6) / n;
  for (let i = 0; i < n; i++) {
    const layers = clamp(Math.floor(((h - 6) / CLOTH.foldPitch) * (0.55 + rnd() * 0.45)), 1, CLOTH.maxLayers);
    if (rnd() < 0.22 && n <= 2) {
      out.push({
        kind: 'basket', x: m.x0 + 3 + step * (i + 0.5), y: baseY, wid: Math.min(step - 6, w / n - 8),
        hei: Math.min(h - 6, step * 0.7), tone: pick(rnd, ['#b7a58a', '#8e7f68', '#c9bda6']),
        depth: Math.min(30, step * 0.8),
      });
    } else {
      out.push({
        kind: 'stack', x: m.x0 + 3 + step * (i + 0.5), y: baseY, wid: Math.min(step - 8, w / n - 10),
        layers, tone: pick(rnd, TONES), tone2: pick(rnd, TONES), fold: 0.5 + rnd() * 0.4,
        fabric: pick(rnd, ['knit', 'cotton', 'wool', 'linen']),
        depth: Math.min(34, Math.max(18, step * 0.9)),
        // Nobody stacks a pile perfectly: each fold lands a little off, and the pile leans with it.
        tilt: (rnd() - 0.5) * 0.03,
        inset: 0.4 + rnd() * 0.9,
      });
    }
  }
  return out;
}

export function moduleProps(g, m, opt = {}) {
  const items = [];
  (m.rows || []).forEach((r) => rowProps(g, m, r, opt).forEach((it) => items.push(it)));
  return items;
}
