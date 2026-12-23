const TONES = [
  '#b8503c', '#3d5a7c', '#6d8058', '#b99742', '#7b5a86', '#c7bfae',
  '#31313a', '#9b4f5c', '#487e85', '#d9cbb4', '#8b6a4a', '#5d6b7a',
  '#a33f4f', '#2f6f57', '#6b6f74', '#c98b52',
];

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

export function rowProps(g, m, r, opt = {}) {
  const rnd = rng(`${opt.seed || 'dlo'}|${m.id}|${r.id}`);
  const ratio = clamp(opt.fill == null ? 1 : Number(opt.fill), 0, 1);
  if (ratio <= 0.02) return [];
  const w = m.w;
  const h = r.h;
  const out = [];

  if (r.type === 'hanging') {
    const railY = r.y1 - 12;
    const n = clamp(Math.floor((w * ratio) / 11), 2, 12);
    const step = (w - 12) / n;
    for (let i = 0; i < n; i++) {
      const kind = h < 95 ? 'shirt' : rnd() < 0.34 ? 'dress' : rnd() < 0.62 ? 'shirt' : 'trouser';
      const maxLen = h - 26;
      const len = kind === 'trouser' ? Math.min(maxLen, h * 0.72) : kind === 'dress' ? Math.min(maxLen, h * 0.86) : Math.min(maxLen, 58 + rnd() * 22);
      out.push({
        kind, x: m.x0 + 6 + step * (i + 0.5) + (rnd() - 0.5) * step * 0.18,
        y: railY, len, wid: clamp(step * 0.92, 8, 16),
        tone: pick(rnd, TONES), tone2: pick(rnd, TONES),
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
      });
    }
    return out;
  }

  const n = clamp(Math.floor((w * ratio) / 34), 1, 4);
  const step = (w - 6) / n;
  for (let i = 0; i < n; i++) {
    const layers = clamp(Math.floor(((h - 6) / 5.5) * (0.55 + rnd() * 0.45)), 1, 7);
    if (rnd() < 0.22 && n <= 2) {
      out.push({
        kind: 'basket', x: m.x0 + 3 + step * (i + 0.5), y: baseY, wid: Math.min(step - 6, w / n - 8),
        hei: Math.min(h - 6, step * 0.7), tone: pick(rnd, ['#b7a58a', '#8e7f68', '#c9bda6']),
      });
    } else {
      out.push({
        kind: 'stack', x: m.x0 + 3 + step * (i + 0.5), y: baseY, wid: Math.min(step - 8, w / n - 10),
        layers, tone: pick(rnd, TONES), tone2: pick(rnd, TONES), fold: 0.5 + rnd() * 0.4,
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
