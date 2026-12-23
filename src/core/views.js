import { buildLayout } from './geometry.js';

const KX = -0.42;
const KY = -0.26;
export const fmt = (n) => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');

const pr = (x, y, z = 0) => [x + KX * z, -y + KY * z];
const pts = (arr) => arr.map(([a, b]) => `${a.toFixed(2)},${b.toFixed(2)}`).join(' ');

const LINE = 'stroke="#1d1d1f" stroke-width="0.28" fill="none" stroke-linecap="round"';
const THIN = 'stroke="#8a8a8e" stroke-width="0.16" fill="none"';
const DIM = 'stroke="#d0021b" stroke-width="0.2" fill="none"';
const TXT = 'font-family="system-ui,sans-serif" font-size="3.8" fill="#1d1d1f"';
const DTXT = 'font-family="system-ui,sans-serif" font-size="3.4" fill="#d0021b" font-weight="600"';
const FACE = 'fill="#ffffff" stroke="#1d1d1f" stroke-width="0.28"';
const SHELF = 'fill="#f2efe9" stroke="#1d1d1f" stroke-width="0.22"';
let gid = 0;
void LINE;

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

export function axo(p, opt = {}) {
  const { g, mods } = buildLayout(p);
  const showDoors = opt.doors && g.doorType !== 'none';
  const P = g.P;
  const zRoof = P * 0.55;
  const zOut = P + 20;
  const uid = 'g' + ++gid;
  const sh = opt.shade
    ? {
        front: `url(#${uid}f)`,
        top: `url(#${uid}t)`,
        side: `url(#${uid}s)`,
        inner: `url(#${uid}i)`,
        defs: `<linearGradient id="${uid}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e3c9a0"/><stop offset="1" stop-color="#cfae7f"/></linearGradient>
          <linearGradient id="${uid}t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f2e0bd"/><stop offset="1" stop-color="#e0c69b"/></linearGradient>
          <linearGradient id="${uid}s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#b28c5b"/><stop offset="1" stop-color="#c9a878"/></linearGradient>
          <linearGradient id="${uid}i" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbf7ef"/><stop offset="1" stop-color="#efe6d6"/></linearGradient>`,
      }
    : { front: '#ffffff', top: '#f2efe9', side: '#e9e6e0', inner: '#fbfaf8', defs: '' };
  let s = '';

  const box = (x0, x1, y0, y1) => {
    const f = [pr(x0, y1), pr(x1, y1), pr(x1, y0), pr(x0, y0)];
    const b = [pr(x0, y1, P), pr(x1, y1, P), pr(x1, y0, P), pr(x0, y0, P)];
    return (
      `<polygon points="${pts(b)}" fill="${sh.inner}" stroke="#c9c9cd" stroke-width="0.18"/>` +
      `<polygon points="${pts([f[0], f[1], b[1], b[0]])}" fill="${sh.top}" stroke="#1d1d1f" stroke-width="0.22"/>` +
      `<polygon points="${pts([f[0], f[3], b[3], b[0]])}" fill="${sh.side}" stroke="#1d1d1f" stroke-width="0.2"/>` +
      `<polygon points="${pts(f)}" fill="${sh.front}" stroke="#1d1d1f" stroke-width="0.28"/>`
    );
  };

  s += box(0, g.L, g.plinth, g.H);
  if (opt.base && g.plinth > 0) {
    const z0 = 5;
    s += `<polygon points="${pts([pr(0, g.plinth, z0), pr(g.L, g.plinth, z0), pr(g.L, 0, z0), pr(0, 0, z0)])}" fill="${sh.side}" stroke="#1d1d1f" stroke-width="0.22"/>`;
    s += `<polygon points="${pts([pr(0, g.plinth, z0), pr(0, g.plinth, P), pr(0, 0, P), pr(0, 0, z0)])}" fill="${sh.side}" stroke="#1d1d1f" stroke-width="0.2"/>`;
  }

  mods.forEach((m) => {
    s += `<polygon points="${pts([pr(m.x1, g.H), pr(m.x1 + g.panel, g.H), pr(m.x1 + g.panel, g.plinth), pr(m.x1, g.plinth)])}" fill="${sh.side}" stroke="#1d1d1f" stroke-width="0.2"/>`;
  });

  mods.forEach((m) => {
    m.rows.forEach((r, i) => {
      if (i === 0) return;
      const t = g.panel;
      s += `<polygon points="${pts([pr(m.x0, r.y1), pr(m.x1, r.y1), pr(m.x1, r.y1 - t, P), pr(m.x0, r.y1 - t, P)])}" fill="${sh.top}" stroke="#1d1d1f" stroke-width="0.22"/>`;
    });
    m.rows.forEach((r) => {
      if (r.type === 'hanging') {
        const zy = r.y1 - 12;
        const a = pr(m.x0 + 4, zy, P - 8);
        const b = pr(m.x1 - 4, zy, P - 8);
        s += `<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" stroke="#1d1d1f" stroke-width="0.5" fill="none"/>`;
        for (let k = 0; k < 7; k++) {
          const f = k / 6;
          const cx = a[0] + (b[0] - a[0]) * f;
          const cy = a[1] + (b[1] - a[1]) * f;
          s += `<path d="M${cx} ${cy}c-1.2 1.6 1.2 2.4 0 4.4" ${THIN}/>`;
        }
      }
      if (r.type === 'drawer') {
        const q = r.qty || 1;
        for (let k = 0; k < q; k++) {
          const yTop = r.y1 - k * (r.h + g.panel);
          const yBot = yTop - r.h;
          s += `<polygon points="${pts([pr(m.x0 + 1, yTop), pr(m.x1 - 1, yTop), pr(m.x1 - 1, yBot), pr(m.x0 + 1, yBot)])}" fill="${sh.inner}" stroke="#1d1d1f" stroke-width="0.22"/>`;
          s += `<path d="M${pr(m.x0 + m.w * 0.35, yBot + r.h * 0.55)[0]} ${pr(m.x0 + m.w * 0.35, yBot + r.h * 0.55)[1]}h${m.w * 0.3}" stroke="#1d1d1f" stroke-width="0.4"/>`;
        }
      }
      if (r.type === 'shoe') {
        const y = r.y0 + 2;
        s += `<polygon points="${pts([pr(m.x0, y), pr(m.x1, y), pr(m.x1, y + 3, P * 0.5), pr(m.x0, y + 3, P * 0.5)])}" fill="${sh.top}" stroke="#1d1d1f" stroke-width="0.22"/>`;
      }
    });
  });

  if (showDoors) {
    mods.forEach((m) => {
      const n = Math.max(1, m.doors || 1);
      const dw = (m.outerW + 6 - 3 * (n - 1)) / n;
      for (let k = 0; k < n; k++) {
        const x0 = m.x0 - g.panel / 2 - 3 + k * (dw + 3);
        const x1 = x0 + dw;
        s += `<polygon points="${pts([pr(x0, g.H + 3), pr(x1, g.H + 3), pr(x1, g.plinth), pr(x0, g.plinth)])}" fill="${sh.front}" stroke="#1d1d1f" stroke-width="0.3"/>`;
        s += `<path d="M${pr(x1 - 3, g.H * 0.55)[0]} ${pr(x1 - 3, g.H * 0.55)[1]}v6" stroke="#1d1d1f" stroke-width="0.6"/>`;
      }
    });
  } else if (opt.labels) {
    mods.forEach((m) =>
      m.rows.forEach((r) => {
        const [cx, cy] = pr(m.x0 + m.w / 2, (r.y0 + r.y1) / 2, 0);
        const lab = { shelf: 'رفّ · plateau', hanging: 'معلّقة · penderie', drawer: 'درج · tiroir', shoe: 'أحذية · casier', reserve: 'فوقاني · réserve' }[r.type];
        if (lab) s += `<text x="${cx}" y="${cy}" text-anchor="middle" ${TXT}>${lab}</text>`;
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
    const m0 = mods[0];
    m0.rows.forEach((r) => {
      const [cx, cy] = pr(m0.x0 + 5, (r.y0 + r.y1) / 2);
      s += `<path d="M${cx - 2} ${-r.y1}V${-r.y0}" ${DIM}/><text x="${cx + 1.4}" y="${cy}" ${DTXT}>${fmt(r.h)}</text>`;
    });
  }

  const xs = [pr(0, 0)[0], pr(g.L, 0)[0], pr(0, g.H)[0], pr(g.L + KX * P, g.H)[0], pr(0, g.H, zOut)[0]];
  const ys = [pr(0, 0)[1], pr(0, g.H)[1], pr(0, 0, P)[1], pr(0, g.H, zOut)[1]];
  const minX = Math.min(...xs) - 12;
  const maxX = Math.max(...xs) + 10;
  const minY = Math.min(...ys) - 9;
  const maxY = Math.max(...ys) + 10;
  return svg(`<defs>${sh.defs}</defs>${s}`, `${minX} ${minY} ${maxX - minX} ${maxY - minY}`);
}

export function front(p, opt = {}) {
  const { g, mods } = buildLayout(p);
  const withDoors = opt.doors && g.doorType !== 'none';
  let s = '';
  const X = (x) => x;
  const Y = (y) => -y;

  s += `<rect x="${X(0)}" y="${Y(g.H)}" width="${g.L}" height="${g.H - g.plinth}" ${FACE}/>`;
  if (g.plinth > 0) s += `<rect x="${X(0)}" y="${Y(g.plinth)}" width="${g.L}" height="${g.plinth}" fill="#e9e6e0" stroke="#1d1d1f" stroke-width="0.22"/>`;
  s += `<rect x="${X(0)}" y="${Y(g.H)}" width="${g.L}" height="${g.panel}" fill="#dcd8d2" stroke="#1d1d1f" stroke-width="0.2"/>`;
  s += `<rect x="${X(0)}" y="${Y(g.plinth + g.panel)}" width="${g.L}" height="${g.panel}" fill="#dcd8d2" stroke="#1d1d1f" stroke-width="0.2"/>`;
  mods.forEach((m) => {
    s += `<rect x="${X(m.x1)}" y="${Y(g.H)}" width="${g.panel}" height="${g.H - g.plinth}" fill="#dcd8d2" stroke="#1d1d1f" stroke-width="0.2"/>`;
  });

  if (withDoors) {
    mods.forEach((m) => {
      const n = Math.max(1, m.doors || 1);
      const dw = (m.outerW + 6 - 3 * (n - 1)) / n;
      for (let k = 0; k < n; k++) {
        const x0 = m.x0 - g.panel / 2 - 3 + k * (dw + 3);
        s += `<rect x="${X(x0)}" y="${Y(g.H + 3)}" width="${dw}" height="${g.H - g.plinth + 3}" fill="#ffffff" stroke="#1d1d1f" stroke-width="0.3"/>`;
        s += `<rect x="${X(x0 + dw - 6)}" y="${Y(g.H * 0.55)}" width="1.6" height="10" fill="#1d1d1f"/>`;
      }
    });
  } else {
    mods.forEach((m) =>
      m.rows.forEach((r, i) => {
        if (i) s += `<rect x="${X(m.x0)}" y="${Y(r.y1)}" width="${m.w}" height="${g.panel}" fill="#e9e6e0" stroke="#1d1d1f" stroke-width="0.2"/>`;
        const cy = Y((r.y0 + r.y1) / 2);
        if (r.type === 'hanging') {
          s += `<path d="M${m.x0 + 6} ${Y(r.y1 - 12)}H${m.x1 - 6}" stroke="#1d1d1f" stroke-width="0.7"/>`;
          const n = Math.max(4, Math.round(m.w / 9));
          for (let k = 0; k < n; k++) {
            const x = m.x0 + 8 + (k * (m.w - 16)) / (n - 1);
            s += `<path d="M${x} ${Y(r.y1 - 12)}c-2 3 2 4 0 9" ${THIN}/>`;
          }
        }
        if (r.type === 'drawer') {
          const q = r.qty || 1;
          for (let k = 0; k < q; k++) {
            const yt = r.y1 - k * (r.h + g.panel);
            s += `<rect x="${X(m.x0 + 1)}" y="${Y(yt)}" width="${m.w - 2}" height="${r.h}" fill="#f7f5f1" stroke="#1d1d1f" stroke-width="0.24"/>`;
            s += `<path d="M${m.x0 + m.w * 0.4} ${Y(yt - r.h / 2)}h${m.w * 0.2}" stroke="#1d1d1f" stroke-width="0.6"/>`;
          }
        }
        if (r.type === 'shoe') {
          const n = Math.max(3, Math.round(m.w / 22));
          for (let k = 0; k < n; k++) {
            const x = m.x0 + 4 + (k * (m.w - 8)) / n;
            s += `<path d="M${x} ${Y(r.y0 + 2)}h${(m.w - 8) / n - 2}" stroke="#1d1d1f" stroke-width="0.4"/>`;
          }
        }
        if (opt.labels) {
          const lab = { shelf: 'رفّ', hanging: 'معلّقة', drawer: 'درج', shoe: 'أحذية', reserve: 'فوقاني' }[r.type];
          s += `<text x="${m.x0 + m.w / 2}" y="${cy}" text-anchor="middle" ${TXT}>${lab}</text>`;
        }
      })
    );
  }

  mods.forEach((m) =>
    m.rows.forEach((r, j) => {
      s += `<rect x="${m.x0}" y="${Y(r.y1)}" width="${m.w}" height="${r.h}" fill="rgba(0,0,0,0)" data-sel="${m.idx}-${j}"/>`;
    })
  );

  if (opt.dims) {
    s += dimH(0, g.L, -g.H, fmt(g.L), { above: false, off: 0 });
    s += dimV(0, 0, -g.H, fmt(g.H), { side: 'left', off: 0 });
    mods.forEach((m) => {
      const y = -g.H - 10;
      s += `<path d="M${m.x0} ${y}H${m.x1}" ${DIM}/><text x="${(m.x0 + m.x1) / 2}" y="${y - 1.4}" text-anchor="middle" ${DTXT}>${fmt(m.outerW)}</text>`;
    });
    const m0 = mods[0];
    m0.rows.forEach((r) => {
      const x = g.L + 10;
      s += `<path d="M${x} ${Y(r.y1)}V${Y(r.y0)}" ${DIM}/><text x="${x + 1.6}" y="${Y((r.y0 + r.y1) / 2)}" ${DTXT}>${fmt(r.h)}</text>`;
    });
  }
  return svg(s, `${-16} ${-g.H - 20} ${g.L + 36} ${g.H + 34}`);
}

export function plan(p, opt = {}) {
  const { g, mods } = buildLayout(p);
  let s = '';
  const X = (x) => x;
  const Y = (z) => z;
  s += `<rect x="${X(0)}" y="${Y(0)}" width="${g.L}" height="${g.P}" ${FACE}/>`;
  mods.forEach((m) => {
    s += `<rect x="${X(m.x1)}" y="${Y(0)}" width="${g.panel}" height="${g.P}" fill="#dcd8d2" stroke="#1d1d1f" stroke-width="0.2"/>`;
  });
  s += `<path d="M0 ${g.P - 10}H${g.L}" stroke="#8a8a8e" stroke-width="0.2" stroke-dasharray="2 2"/>`;
  if (opt.dims) {
    s += dimH(0, g.L, -g.P, fmt(g.L), { above: true, off: 0 });
    s += `<path d="M${g.L + 6} 0V${g.P}" ${DIM}/><text x="${g.L + 8}" y="${g.P / 2}" ${DTXT}>${fmt(g.P)}</text>`;
    mods.forEach((m) => (s += `<text x="${(m.x0 + m.x1) / 2}" y="${g.P / 2}" text-anchor="middle" ${DTXT}>${fmt(m.w)}</text>`));
  }
  if (opt.doors && g.doorType === 'hinged') {
    mods.forEach((m) => {
      const n = Math.max(1, m.doors || 1);
      const dw = (m.outerW + 6 - 3 * (n - 1)) / n;
      for (let k = 0; k < n; k++) {
        const x0 = m.x0 - g.panel / 2 - 3 + k * (dw + 3);
        const hinge = k === 0 ? x0 : x0 + dw;
        const dir = k === 0 ? 1 : -1;
        s += `<path d="M${hinge} ${g.P} a${dw} ${dw} 0 0 ${dir > 0 ? 1 : 0} ${dir * dw} 0" ${THIN} stroke-dasharray="3 2"/>`;
        s += `<path d="M${hinge} ${g.P}l${dir * dw} 0" stroke="#1d1d1f" stroke-width="0.3"/>`;
      }
    });
  }
  return svg(s, `${-14} ${-14} ${g.L + 34} ${g.P + 26}`);
}

export function section(p, offset, opt = {}) {
  const { g, mods } = buildLayout(p);
  const m = mods.find((x) => offset >= x.x0 - g.panel && offset <= x.x1) || mods[0];
  let s = '';
  const X = (z) => z;
  const Y = (y) => -y;
  s += `<rect x="${X(0)}" y="${Y(g.H)}" width="${g.P}" height="${g.H - g.plinth}" ${FACE}/>`;
  s += `<rect x="${X(0)}" y="${Y(g.plinth)}" width="${g.P}" height="${g.plinth}" fill="#e9e6e0" stroke="#1d1d1f" stroke-width="0.2"/>`;
  s += `<rect x="${X(g.P - g.back)}" y="${Y(g.H)}" width="${g.back}" height="${g.H - g.plinth}" fill="#c9c9cd" stroke="#1d1d1f" stroke-width="0.18"/>`;
  m.rows.forEach((r, i) => {
    if (i) s += `<rect x="${X(0)}" y="${Y(r.y1)}" width="${g.P - g.back}" height="${g.panel}" fill="#dcd8d2" stroke="#1d1d1f" stroke-width="0.2"/>`;
    const cy = Y((r.y0 + r.y1) / 2);
    if (opt.labels) {
      const lab = { shelf: 'رفّ', hanging: 'معلّقة', drawer: 'درج', shoe: 'أحذية', reserve: 'فوقاني' }[r.type];
      s += `<text x="${g.P / 2}" y="${cy}" text-anchor="middle" ${TXT}>${lab}</text>`;
    }
    if (r.type === 'hanging') s += `<circle cx="${X(g.P - 16)}" cy="${Y(r.y1 - 12)}" r="1.6" fill="#1d1d1f"/>`;
    if (r.type === 'drawer') {
      const q = r.qty || 1;
      for (let k = 0; k < q; k++) {
        const yt = r.y1 - k * (r.h + g.panel);
        s += `<path d="M${X(2)} ${Y(yt - 2)}H${X(g.P - g.back - 2)}" ${THIN}/>`;
      }
    }
  });
  if (opt.dims) {
    s += dimV(0, 0, -g.H, fmt(g.H), { side: 'left', off: 0 });
    const m0 = m.rows[0];
    m.rows.forEach((r) => {
      const x = g.P + 6;
      s += `<path d="M${x} ${Y(r.y1)}V${Y(r.y0)}" ${DIM}/><text x="${x + 1.4}" y="${Y((r.y0 + r.y1) / 2)}" ${DTXT}>${fmt(r.h)}</text>`;
    });
    s += `<path d="M0 ${Y(-6)}H${g.P}" ${DIM}/><text x="${g.P / 2}" y="${Y(-10)}" text-anchor="middle" ${DTXT}>${fmt(g.P)}</text>`;
    void m0;
  }
  return svg(s, `${-16} ${-g.H - 12} ${g.P + 34} ${g.H + 26}`);
}
