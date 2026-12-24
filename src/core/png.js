/* Handing the perspective over as a PNG, because the client asks for a picture on WhatsApp and a
 * .svg attachment answers with a white bubble on half the phones in the market.
 *
 * The views are drawn without `xmlns` and sized by CSS (`width:100%`), and an <img> refuses to
 * rasterise either of those — the canvas comes back blank rather than throwing. So the string is
 * repaired here: the viewBox is read, a pixel size is derived from it, and a clean opening tag is
 * emitted. Arabic captions survive because the payload is base64 of UTF-8 bytes, not `btoa(str)` of
 * characters above 0xff.
 */

// "viewBox="0 -240 300 260"" → { x, y, w, h }
export function svgBox(html) {
  const m = /viewBox="([-\d.eE ,]+)"/.exec(String(html));
  if (!m) return null;
  const n = m[1].trim().split(/[\s,]+/).map(Number);
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v))) return null;
  return { x: n[0], y: n[1], w: n[2], h: n[3] };
}

/* The drawing plus the attributes an <img> needs. `max` caps the long edge so a poster-sized axo
 * does not freeze a shop laptop on export. */
export function prepareSvg(html, { scale = 2, max = 4096 } = {}) {
  const vb = svgBox(html);
  if (!vb || vb.w <= 0 || vb.h <= 0) return null;
  let w = Math.round(vb.w * scale);
  let h = Math.round(vb.h * scale);
  const long = Math.max(w, h);
  if (long > max) {
    const k = max / long;
    w = Math.max(1, Math.round(w * k));
    h = Math.max(1, Math.round(h * k));
  }
  const src = String(html);
  const open = /<svg\b[^>]*>/.exec(src);
  if (!open) return null;
  const keep = (open[0].match(/(preserveAspectRatio|direction)="[^"]*"/g) || []).join(' ');
  const tag = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"`
    + ` viewBox="${vb.x} ${vb.y} ${vb.w} ${vb.h}" ${keep} style="display:block">`;
  return { html: tag + src.slice(open.index + open[0].length), w, h };
}

export function svgDataUrl(html) {
  const bytes = new TextEncoder().encode(html);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

export function svgToImage(html) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('le SVG n’a pas pu être rasterisé'));
    img.src = svgDataUrl(html);
  });
}

export async function pngFromSvg(html, { scale = 2, max = 4096, bg = '#ffffff' } = {}) {
  const prep = prepareSvg(html, { scale, max });
  if (!prep) throw new Error('aucun viewBox dans le SVG');
  const img = await svgToImage(prep.html);
  const canvas = document.createElement('canvas');
  canvas.width = prep.w;
  canvas.height = prep.h;
  const ctx = canvas.getContext('2d');
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, prep.w, prep.h);
  }
  ctx.drawImage(img, 0, 0, prep.w, prep.h);
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob a échoué'))), 'image/png');
  });
}

export function saveBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
