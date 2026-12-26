/* PNG decode + pixel diff for the golden-screenshot gate, with no dependency.
 *
 * Chrome writes screenshots with adaptive per-row filtering and no alpha channel, so a decoder that
 * assumes filter 0 (fine for the files this repo encodes itself) silently reconstructs garbage here.
 * Every filter is un-applied per the PNG spec, and colorType 0/2/4/6 all land in one RGBA buffer.
 */
import zlib from 'node:zlib';

export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let off = 8, w = 0, h = 0, ct = 0, depth = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ct = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (interlace) throw new Error('interlaced PNG unsupported');
  if (depth !== 8) throw new Error('bit depth ' + depth + ' unsupported');
  const bpp = { 0: 1, 4: 2, 2: 3, 6: 4 }[ct];
  if (!bpp) throw new Error('colorType ' + ct + ' unsupported');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const out = Buffer.alloc(w * h * 4);
  const zero = Buffer.alloc(stride);
  let prev = zero;
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)];
    const cur = Buffer.from(raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride));
    if (ft > 4) throw new Error('filter ' + ft + ' at row ' + y);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = cur[x];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
      }
      cur[x] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, s = x * bpp;
      if (ct === 6) { out[i] = cur[s]; out[i + 1] = cur[s + 1]; out[i + 2] = cur[s + 2]; out[i + 3] = cur[s + 3]; }
      else if (ct === 2) { out[i] = cur[s]; out[i + 1] = cur[s + 1]; out[i + 2] = cur[s + 2]; out[i + 3] = 255; }
      else if (ct === 4) { out[i] = out[i + 1] = out[i + 2] = cur[s]; out[i + 3] = cur[s + 1]; }
      else { out[i] = out[i + 1] = out[i + 2] = cur[s]; out[i + 3] = 255; }
    }
    prev = cur;
  }
  return { w, h, px: out };
}

/* The gate the plan asks for: colour may move by at most one 8-bit step, and only on a bounded share of
 * the picture — a mean alone hides a single blown seam, a max alone hides a page of dust. */
export function diffPng(a, b, maxDelta = 1, maxFrac = 0.005) {
  if (a.w !== b.w || a.h !== b.h) return { pass: false, why: `size ${a.w}×${a.h} vs ${b.w}×${b.h}` };
  let differing = 0, maxd = 0, sumd = 0, worst = -1;
  const n = a.w * a.h;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    let d = 0;
    for (let c = 0; c < 4; c++) { const e = Math.abs(a.px[o + c] - b.px[o + c]); if (e > d) d = e; }
    if (d) { differing++; sumd += d; if (d > maxd) { maxd = d; worst = i; } }
  }
  const frac = differing / n;
  return {
    pass: maxd <= maxDelta && frac <= maxFrac,
    pixels: n, differing, frac: +frac.toFixed(5), maxDelta: maxd,
    meanDeltaOnDiffering: differing ? +(sumd / differing).toFixed(2) : 0,
    worstAt: worst >= 0 ? [(worst % a.w), Math.floor(worst / a.w)] : null,
  };
}
