/* The 3D scene behind the path tracer, built from the SAME layout the SVG views draw.
 *
 * views.js projects with pr(x,y,z) = [x − 0.42z, −y − 0.26z]: x is width, y is height from the
 * floor, z is depth going INTO the wardrobe (0 = front plane, g.P = back). A ray tracer wants a
 * right-handed room where +Z comes toward the eye, so every engine depth is negated here and the
 * camera never has to know about the draughting convention. Units stay centimetres.
 */
import { buildLayout, cm, doorLeaves, doorSpan, doorSwing, drawerStack } from './geometry.js';
import { board, resolveMat } from './materials.js';
import { propsFor } from './views.js';

const D2R = Math.PI / 180;
const r2 = (n) => Math.round(n * 100) / 100;

/* One primitive = one box, optionally turned about the vertical axis (a door leaf).
 * c = centre, e = half extents along its own axes, theta = yaw, aabb = world bounds.
 * The BVH only ever reads aabb, and the intersection only ever reads c/e/theta. */
export function obb(c, e, theta = 0, o = {}) {
  const ct = Math.abs(Math.cos(theta));
  const st = Math.abs(Math.sin(theta));
  const rx = e[0] * ct + e[2] * st;
  const rz = e[0] * st + e[2] * ct;
  const thin = e[0] <= e[1] && e[0] <= e[2] ? 0 : e[1] <= e[2] ? 1 : 2;
  return {
    c, e, theta, thin,
    aabb: [c[0] - rx, c[1] - e[1], c[2] - rz, c[0] + rx, c[1] + e[1], c[2] + rz],
    ...o,
  };
}

/* Box given in engine coordinates: x left→right, y floor→top, zA→zB front→back (zB is deeper). */
function prim(x0, x1, y0, y1, zA, zB, o = {}) {
  return obb([(x0 + x1) / 2, (y0 + y1) / 2, -(zA + zB) / 2], [Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, Math.abs(zB - zA) / 2], o.theta || 0, o);
}

/* A swung leaf: doorSwing already says where the free edge lands, so the tracer turns the same
 * numbers instead of inventing a second swing model that could disagree with the plan. The hinge
 * plane carries the inner face, so the thickness is offset along the leaf normal. */
function leafPrim(lf, th, yTop, yBot, td, matKey, zOut) {
  const hx = lf.hx;
  if (th < 1) return prim(lf.x0, lf.x1, yBot, yTop, zOut - td, zOut, { mat: matKey, grain: 'y', part: 'door' });
  const sw = doorSwing(lf, th);
  const ux = sw.fx - hx;
  const uz = -(sw.fz + zOut) + zOut;
  const len = Math.hypot(ux, uz) || lf.dw;
  const theta = Math.atan2(uz, ux);
  const half = len / 2;
  const c = [hx + Math.cos(theta) * half - Math.sin(theta) * (td / 2), (yTop + yBot) / 2,
    -zOut + Math.sin(theta) * half + Math.cos(theta) * (td / 2)];
  return obb(c, [half, (yTop - yBot) / 2, td / 2], theta, { mat: matKey, grain: 'y', part: 'door' });
}

function addCarcass(out, p, L) {
  const { g, mods, tc } = L;
  const bodyK = resolveMat(p, null, 'body');
  const backK = resolveMat(p, null, 'back');
  const bc = cm(g.back);
  const P = g.P;
  const yTop = g.H;
  const yBot = g.plinth;

  out.push(prim(0, tc, yBot, yTop, 0, P, { mat: bodyK, grain: 'y', part: 'side' }));
  out.push(prim(g.L - tc, g.L, yBot, yTop, 0, P, { mat: bodyK, grain: 'y', part: 'side' }));
  out.push(prim(0, g.L, yTop - tc, yTop, 0, P, { mat: bodyK, grain: 'x', part: 'top' }));
  out.push(prim(0, g.L, yBot, yBot + tc, 0, P - 1, { mat: bodyK, grain: 'x', part: 'bottom' }));
  out.push(prim(0, g.L, yBot, yTop, P - bc, P, { mat: backK, grain: 'y', part: 'back' }));
  if (yBot > 0) out.push(prim(2, g.L - 2, 0, yBot, 6, P, { mat: bodyK, grain: 'x', part: 'plinth', shade: 0.7 }));
  mods.slice(0, -1).forEach((m) =>
    out.push(prim(m.x1, m.x1 + tc, yBot, yTop, 0, P, { mat: bodyK, grain: 'y', part: 'upright' }))
  );
  mods.forEach((m) => {
    const mk = resolveMat(p, p.modules.find((x) => x.id === m.id) || {}, 'body');
    m.rows.forEach((r, i) => {
      if (i === 0) return;
      out.push(prim(m.x0, m.x1, r.y1 - tc, r.y1, 0, P - 1, { mat: mk, grain: 'x', part: 'shelf' }));
    });
  });
}

function addInteriors(out, p, L) {
  const { g, mods } = L;
  const P = g.P;
  const drawerK = resolveMat(p, null, 'drawer');
  const td = board(drawerK).t / 10;
  mods.forEach((m) => {
    const mod = p.modules.find((x) => x.id === m.id) || {};
    const mk = resolveMat(p, mod, 'body');
    m.rows.forEach((r) => {
      if (r.type === 'drawer') {
        drawerStack(r).forEach((f) => {
          out.push(prim(m.x0 + 1, m.x1 - 1, f.y0, f.y1, 0, td, { mat: mk, grain: 'y', part: 'front' }));
          // the shadow line above a front is what makes a bank of drawers read as separate boxes
          out.push(prim(m.x0 + 1, m.x1 - 1, f.y1, f.y1 + 0.6, 0.3, 1.6, { tone: '#2f3033', matte: 1, part: 'gap' }));
        });
      }
      if (r.type === 'hanging') {
        out.push(prim(m.x0 + 3, m.x1 - 3, r.y1 - 12, r.y1 - 11.2, P - 8, P - 6.2, { metal: 1, tone: '#9aa0a6', part: 'rail' }));
      }
    });
  });
}

function addDoors(out, p, L) {
  const { g, mods } = L;
  if (g.doorType === 'none') return;
  const { yTop, yBot } = doorSpan(g);
  mods.forEach((m) => {
    const mod = p.modules.find((x) => x.id === m.id) || {};
    const key = resolveMat(p, mod, 'door');
    const td = board(key).t / 10;
    const th = g.doorType === 'hinged' ? Math.min(125, Math.max(0, Number(mod.open) || 0)) : 0;
    doorLeaves(g, m).forEach((lf) => {
      const zOut = g.doorType === 'sliding' && lf.track ? 3 : 0;
      out.push(leafPrim(lf, th, yTop, yBot, td, key, zOut));
      const hy = yBot + (yTop - yBot) * 0.55;
      if (th < 1) {
        const gx = lf.slide ? lf.handleX : lf.hingeLeft ? lf.x1 - 3.6 : lf.x0 + 2;
        out.push(prim(gx, gx + 1.6, hy - 5, hy + 5, -td - 1.7, -td, { metal: 1, tone: '#c3c8cd', part: 'handle' }));
      } else {
        const sw = doorSwing(lf, th);
        const gx = lf.hx + (sw.fx - lf.hx) * 0.86;
        const gz = -sw.fz * 0.86;
        out.push(obb([gx, hy, gz - td / 2 - 1.4], [0.8, 5, 0.85], Math.atan2(-(sw.fz), sw.fx - lf.hx),
          { metal: 1, tone: '#c3c8cd', part: 'handle' }));
      }
    });
  });
}

/* Clothes come from propsFor, the same seeded list the axo paints, so a render never shows a
 * garment the drawing does not have. Each item is extruded to the depth it really occupies. */
function addProps(out, p, L, opt) {
  if (!opt.contents) return;
  const { g, mods } = L;
  const P = g.P;
  const near = P - 8;
  mods.forEach((m) => {
    propsFor(p, g, m, opt).forEach((it) => {
      const tone = it.tone || '#8a8a8e';
      if (it.kind === 'shirt' || it.kind === 'dress' || it.kind === 'trouser') {
        const w = it.wid / 2;
        const top = it.y - 3;
        out.push(prim(it.x - w, it.x + w, top - it.len, top, near - 19, near, { tone, matte: 1, soft: 1, part: 'cloth' }));
      } else if (it.kind === 'stack') {
        out.push(prim(it.x - it.wid / 2, it.x + it.wid / 2, it.y, it.y + it.layers * 5.2, near - 23, near, { tone, matte: 1, part: 'cloth' }));
      } else if (it.kind === 'box' || it.kind === 'basket') {
        const h = it.hei || it.wid * 0.62;
        out.push(prim(it.x - it.wid / 2, it.x + it.wid / 2, it.y, it.y + h, near - 27, near, { tone, matte: 0.85, part: 'box' }));
      } else if (it.kind === 'roll') {
        const h = it.hei || it.wid * 0.5;
        out.push(prim(it.x - it.wid / 2, it.x + it.wid / 2, it.y, it.y + h, near - 21, near, { tone, matte: 1, soft: 1, part: 'cloth' }));
      } else if (it.kind === 'shoe') {
        const w = it.wid / 2;
        out.push(prim(it.x - w * 0.92, it.x + w * 0.92, it.y, it.y + 8, near - 25, near - 5, { tone, matte: 1, part: 'shoe' }));
      }
    });
  });
}

/* `amb` is the sky term only — the bounce ray already carries the room light, so an ambient above
 * ~0.5 flattens every chant line into one grey sheet. Night keeps a low sky and lets the strip do
 * the work, which is what the client actually sees in the showroom. */
/* `power` is the irradiance the lamp delivers on the front faces (see `aim` below, which buys that
 * back into a physical rect power), and `amb` is the sky term only — the bounce ray already carries
 * the room light, so an ambient above ~0.3 flattens every chant line into one grey sheet. Night
 * keeps a low sky and lets the strip do the work, which is what the client sees in the showroom. */
export const LAMPS = {
  studio: { key: [1, 0.97, 0.92], sky: [0.86, 0.9, 1], power: 2.3, soft: 0.9, floor: '#bdb8af', wall: '#e4e2dd', amb: 0.2 },
  day: { key: [0.97, 0.99, 1.06], sky: [0.7, 0.82, 1], power: 2.6, soft: 1.3, floor: '#afa9a0', wall: '#ecebe6', amb: 0.26 },
  night: { key: [1, 0.8, 0.58], sky: [0.3, 0.38, 0.58], power: 1.1, soft: 0.7, floor: '#3f3c36', wall: '#514d47', amb: 0.08 },
};

export function sceneOf(p, opt = {}) {
  const L = buildLayout(p);
  const { g } = L;
  const P = g.P;
  const prims = [];
  addCarcass(prims, p, L);
  addInteriors(prims, p, L);
  addProps(prims, p, L, opt);
  addDoors(prims, p, L);

  const lamp = LAMPS[opt.lamp] || LAMPS.studio;
  /* A stage, not a model: the floor runs from under the socle toward the eye, the wall sits behind
   * the fond so the key has something to bounce off. Both stay in engine depths — a bigger z is a
   * deeper piece — so `back` really means "behind the carcass" here too. */
  const reach = Math.max(g.L, g.H) * 2.2;
  const back = P + 10;
  prims.push(prim(-reach, reach, -3, 0, -reach, back, { tone: lamp.floor, matte: 0.5, rough: 0.3, part: 'floor' }));
  prims.push(prim(-reach, reach, 0, g.H * 2.2, back, back + 4, { tone: lamp.wall, matte: 0.92, part: 'wall' }));

  const lights = [];
  /* A softbox that does not point at the furniture lights the ceiling and nothing else. Each rect is
   * aimed at the carcass, and its power is normalised by the distance and the area so `lux` means
   * what it says — irradiance on the front faces. Without that, a lamp three metres off reads as a
   * night light and the whole frame is carried by ambient, which is how a render ends up flat. */
  const aim = (c, hw, hh, at, color, lux, tag = 'subject') => {
    const f = norm([at[0] - c[0], at[1] - c[1], at[2] - c[2]]);
    const up = Math.abs(f[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(up, f));
    const v = cross(f, u);
    const d2 = (at[0] - c[0]) ** 2 + (at[1] - c[1]) ** 2 + (at[2] - c[2]) ** 2;
    const area = hw * hh;
    lights.push({
      kind: 'rect', c, color, lux, tag,
      u: [u[0] * hw, u[1] * hw, u[2] * hw], v: [v[0] * hh, v[1] * hh, v[2] * hh],
      power: (lux * (d2 + area * 0.5)) / area,
    });
  };
  const focus = [g.L * 0.5, g.H * 0.55, -P * 0.4];
  const s = 60 * lamp.soft;
  /* The softbox has to sit ABOVE the carcass. At eye height it grazes the front faces and leaves the
   * top plate and the wall behind it in the dark, which is the one thing that makes a path-traced
   * wardrobe look like a cut-out: a lit facade floating on a black ceiling. */
  aim([-g.L * 0.5 - 85, g.H * 1.24, P * 0.4 + 95], s * 1.15, s * 0.95, focus, lamp.key, lamp.power);
  if (opt.fill !== false) {
    aim([g.L * 0.5 + 110, g.H * 0.72, P * 0.3 + 80], s * 0.8, s * 0.8, focus, lamp.sky, lamp.power * 0.2);
  }
  /* A studio never lights the wall with the same lamp as the furniture. This is a ceiling panel thrown
   * at the fond from above the carcass: the broad pool behind the wardrobe is what tells the eye there
   * is a room there, and without it the top of the frame falls to black ambient. */
  aim([g.L * 0.5, g.H * 1.95, P * 0.45 + 70], g.L * 1.2, 90, [g.L * 0.5, g.H * 1.05, -(back + 2)], lamp.key, lamp.power * 0.3, 'wash');
  if (opt.strip) {
    L.mods.forEach((m) => {
      const mod = p.modules.find((x) => x.id === m.id) || {};
      const th = g.doorType === 'hinged' ? Math.min(125, Math.max(0, Number(mod.open) || 0)) : 0;
      if (th < 1) return;
      aim([(m.x0 + m.x1) / 2, g.H - 3.5, -(P - 12)], (m.x1 - m.x0) * 0.24, 2.6,
        [(m.x0 + m.x1) / 2, g.H * 0.3, -(P - 20)], [1, 0.87, 0.68], 1.5, 'strip');
    });
  }
  const b = bounds(prims);
  return {
    prims,
    lights,
    env: { sky: lamp.sky, ground: [0.14, 0.13, 0.12], amb: lamp.amb, dim: opt.lamp === 'night' ? 0.5 : 1 },
    bounds: b,
    target: [g.L / 2, g.H * 0.48, -(P * 0.35)],
    // Half the front diagonal: the framing then depends on the furniture, not on the room boxes.
    radius: 0.5 * Math.hypot(g.L, g.H),
    dims: { L: g.L, H: g.H, P: g.P, doorType: g.doorType, modules: L.mods.length, prims: prims.length, lights: lights.length },
  };
}

export function bounds(prims) {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (const b of prims) {
    x0 = Math.min(x0, b.aabb[0]);
    y0 = Math.min(y0, b.aabb[1]);
    z0 = Math.min(z0, b.aabb[2]);
    x1 = Math.max(x1, b.aabb[3]);
    y1 = Math.max(y1, b.aabb[4]);
    z1 = Math.max(z1, b.aabb[5]);
  }
  return [x0, y0, z0, x1, y1, z1];
}

export function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
export function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/* The default 3/4 view is the one the axo already paints — back edge to the left, top slightly
 * visible — so a render and a printed sheet describe the same object from a matching side.
 *
 * A 26° lens, framed from the distance that makes it: a wide lens thrown close puts the near door in
 * the viewer's face and the carcass behind it vanishes, which is the opposite of what a shop photo
 * needs. Here the furniture fills the frame without the perspective lying about its depth. */
export function cameraFor(scene, o = {}) {
  const az = (o.az == null ? 25 : o.az) * D2R;
  const el = (o.el == null ? 11 : o.el) * D2R;
  const fov = (o.fov == null ? 26 : o.fov) * D2R;
  const t = scene.target;
  const d = o.dist == null ? scene.radius * 3.9 : o.dist;
  const pos = [t[0] + d * Math.sin(az) * Math.cos(el), t[1] + d * Math.sin(el), t[2] + d * Math.cos(az) * Math.cos(el)];
  const fwd = norm([t[0] - pos[0], t[1] - pos[1], t[2] - pos[2]]);
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = cross(right, fwd);
  return { pos, fwd, right, up, tan: Math.tan(fov / 2), aspect: o.aspect || 1.4, az, el, dist: d };
}

export { prim, r2, D2R };
