/* The 3D scene behind the path tracer, built from the SAME layout the SVG views draw.
 *
 * views.js projects with pr(x,y,z) = [x − 0.42z, −y − 0.26z]: x is width, y is height from the
 * floor, z is depth going INTO the wardrobe (0 = front plane, g.P = back). A ray tracer wants a
 * right-handed room where +Z comes toward the eye, so every engine depth is negated here and the
 * camera never has to know about the draughting convention. Units stay centimetres.
 */
import { buildLayout, cm, doorLeaves, doorSpan, doorSwing, drawerStack, roomOf } from './geometry.js';
import { board, resolveMat } from './materials.js';
import { CLOTH } from './props.js';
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
 * garment the drawing does not have.
 *
 * A garment is not one box. The eye reads a wardrobe full of clothes from their silhouette — a
 * shoulder line, two sleeves hanging free, a hem that flares, folds that never stack squarely — and
 * a single slab in a flat tone is exactly why the old render looked like a model of a wardrobe
 * rather than a wardrobe with something in it. Each item is therefore extruded into its parts, and
 * every part is clamped inside the module it hangs in: a sleeve through a side panel is the same lie
 * the printed section already refuses to draw. */
const MIN_SLIVER = 0.45; // a wall thinner than this costs a ray and shows nothing

/* Keep a footprint inside the column. A garment wider than the space left between two uprights is
 * not moved aside — fabric presses against the panel, so it squashes. Returns the centre and the
 * half-width the column actually allows, which is never more than the requested one. */
function fitX(lim, cx, rx) {
  const x0 = Math.max(lim.x0, cx - rx);
  const x1 = Math.min(lim.x1, cx + rx);
  if (x1 - x0 < MIN_SLIVER * 2) return null;
  return [(x0 + x1) / 2, Math.min(rx, (x1 - x0) / 2)];
}

function clothPrim(out, id, lim, x0, x1, y0, y1, zA, zB, o = {}) {
  const { theta = 0, ...rest } = o;
  const fit = fitX(lim, (x0 + x1) / 2, Math.abs(x1 - x0) / 2);
  if (!fit) return out;
  const e = [fit[1], Math.abs(y1 - y0) / 2, Math.abs(zB - zA) / 2];
  if (e.some((v) => v < MIN_SLIVER)) return out;
  out.push(obb([fit[0], (y0 + y1) / 2, -(zA + zB) / 2], e, theta, { cloth: 1, matte: 1, part: 'cloth', prop: id, ...rest }));
  return out;
}

/* A yawed part: the fit has to follow the turned footprint, not the unturned one, or a flared hem
 * rotated 3° would quietly cross the upright it is supposed to hang clear of. `c` is WORLD space
 * here (negative depth), unlike clothPrim, because a yaw is meaningless without an axis to turn on. */
function clothBox(out, id, lim, c, e, theta = 0, o = {}) {
  const ct = Math.abs(Math.cos(theta));
  const st = Math.abs(Math.sin(theta));
  const sweep = e[0] * ct + e[2] * st; // how far the turned box reaches from its axis
  const fit = fitX(lim, c[0], sweep);
  if (!fit) return out;
  const squeeze = Math.min(1, fit[1] / sweep);
  out.push(obb([fit[0], c[1], c[2]], [e[0] * squeeze, e[1], e[2]], theta, { cloth: 1, matte: 1, part: 'cloth', prop: id, ...o }));
  return out;
}

function hangingPrim(out, id, it, lim, near) {
  const w = (it.span || it.wid) / 2;
  const top = it.y - CLOTH.hangerDrop;
  const bot = top - it.len;
  const d = Math.max(4, Math.min(it.depth || CLOTH.depth.shirt, near - 1));
  const yaw = it.yaw || 0;
  /* The whole garment slides along the depth with its place on the rail, but never out of the carcass.
   * A box turned about the vertical axis reaches further in depth than its own half-thickness — by up to
   * half a shoulder for a hanger leaned 10° — and the fond is where that extra reach lands. It is paid
   * for out of the stagger, because a garment that leans through the back panel is the same lie the
   * printed section already refuses to draw. */
  const lean = Math.abs(Math.sin(yaw + 0.06));
  const reach = d / 2 - 1.1 + w * 0.6 * lean + 1.5;
  const fa = Math.max(1 - (near - d), Math.min((lim.zMax || near) - near + d / 2 - reach, it.fan || 0));
  const zA = near - d + fa;
  const zB = near + fa;
  const zc = -(zA + zB) / 2;
  const tone = it.tone || '#8a8a8e';
  const fab = { fabric: it.fabric };
  // the hanger: a hook curled over the tube and two arms sloping to the shoulder points
  out.push(prim(it.x - 0.45, it.x + 0.45, top + 0.2, it.y + 1.9, near - 0.9, near + 1.5, { metal: 1, tone: '#b6bbc1', part: 'hanger', prop: id }));
  for (const sgn of [-1, 1]) {
    // The arm has to be thicker than a shirt's weave and wider than its shoulder: at print distance a
    // 1 cm hanger is two pixels and disappears, and a hanger hidden inside the cloth is a rail of
    // boards. Wood showing past the shoulder seam is what says these garments hang on something.
    clothBox(out, id, lim, [it.x + sgn * w * 0.44, top + 0.5, zc], [w * 0.56, 0.8, Math.min(1.1, d / 2)],
      sgn * 0.2 + yaw, { cloth: 0, tone: it.wood || '#c8a87f', matte: 0.55, part: 'hanger', prop: id });
  }
  if (it.kind === 'trouser') {
    // folded over the bar or clipped at the waist: a trouser is a waist band and two legs, and the
    // legs parting from each other is the whole difference between it and a rectangle.
    const hip = top - it.len * 0.18;
    clothPrim(out, id, lim, it.x - w, it.x + w, hip, top, zA, zB, { tone, ...fab, theta: yaw });
    for (const sgn of [-1, 1]) {
      clothBox(out, id, lim, [it.x + sgn * w * 0.5, (bot + hip) / 2, zc], [w * 0.44, (hip - bot) / 2, Math.min(d / 2, 3.4)], sgn * 0.025 + yaw, { tone, ...fab });
    }
    return out;
  }
  /* The outline is what the eye reads first. A garment hangs from the seams the hanger holds, so it is
   * narrow at the top, full across the chest, drawn in at the waist and away again at the hem; two
   * stacked rectangles — what this built before — read as packing, not as a shirt. The body is cut into
   * bands whose half-width follows one profile, and each band falls into the columns the fabric gives it
   * (`drape`), turned apart and set a centimetre proud or sunken, so the cloth presents creases that
   * catch the key light instead of one flat plane. */
  const prof = [[0, 0.72], [0.18, 1], [0.55, it.waist || 0.95], [1, it.flare || 1.03]];
  const shape = (t) => {
    let k = 1;
    while (k < prof.length - 1 && t > prof[k][0]) k += 1;
    const [ta, a] = prof[k - 1];
    const [tb, b] = prof[k];
    return a + (b - a) * Math.min(1, Math.max(0, (t - ta) / (tb - ta)));
  };
  const hz = Math.max(MIN_SLIVER, d / 2 - 1.1); // the fold relief stays inside the envelope clothPrim had
  const BANDS = 3;
  const cols = Math.max(3, Math.min(4, (it.drape || 2) + 1));
  for (let k = 0; k < BANDS; k++) {
    const tm = (k + 0.5) / BANDS;
    const hw = w * shape(tm);
    for (let j = 0; j < cols; j++) {
      const off = j - (cols - 1) / 2;
      // The creases run the length of the cloth, because that is how fabric falls from a hanger: the
      // columns differ in depth and in the light they take, the bands only in width. Stepping the bands
      // forward as well turns a shirt into panelling — a grid of boards, which is what this looked like.
      clothBox(out, id, lim, [it.x + off * (hw * 2 / cols) * 0.98, top - tm * it.len, zc + off * 1.1],
        [hw / cols, it.len / BANDS / 2 + 0.35, hz], yaw + off * 0.05 + k * 0.012,
        { tone, ...fab, shade: 1 - off * 0.06 });
    }
  }
  if (it.sleeve) {
    // The sleeve leaves the shoulder seam, not the widest point, and hangs a finger in front of the body
    // so it throws onto it. An arm glued flat against a torso is how a shop window mannequin looks.
    const sl = it.len * (it.kind === 'dress' ? 0.34 : 0.46);
    for (const sgn of [-1, 1]) {
      clothBox(out, id, lim, [it.x + sgn * (w * shape(0.1) - 1.1), top - sl / 2 + 0.7, zc + 1.1],
        [2.1, sl / 2, Math.min(d * 0.3, 3.2)], sgn * 0.16 + yaw, { tone, ...fab, shade: 0.9 });
    }
  }
  clothPrim(out, id, lim, it.x - w * 0.16, it.x + w * 0.16, top - 2, top + 0.9, zA + d * 0.2, zA + d * 0.8, { tone: it.tone2 || tone, ...fab, shade: 1.06 });
  return out;
}

function stackPrim(out, id, it, lim, near) {
  const w = it.wid / 2;
  const d = Math.max(6, Math.min(it.depth || 26, near - 1));
  const zA = near - d;
  const zc = -(zA + near) / 2;
  const inset = it.inset || 0.6;
  const tilt = it.tilt || 0;
  for (let k = 0; k < it.layers; k++) {
    const y0 = it.y + k * CLOTH.foldPitch;
    // no two folds land squarely on each other, and the pile drifts as it rises
    const lean = tilt * (k + 1) + (((k * 7919) % 7) - 3) * 0.004;
    const shrink = inset * (k % 2 ? 1 : 0.45) + k * 0.1;
    clothBox(out, id, lim, [it.x + lean * 22, y0 + CLOTH.foldH / 2, zc + lean * 9],
      [Math.max(MIN_SLIVER, w - shrink), CLOTH.foldH / 2, Math.max(MIN_SLIVER, d / 2 - shrink * 0.6)], lean,
      { tone: k % 2 ? (it.tone2 || it.tone) : (it.tone || '#8a8a8e'), fabric: it.fabric, shade: 1 - k * 0.012 });
  }
  return out;
}

/* A rolled blanket is a cylinder, and the tracer only knows boxes — so the roundness is bought with
 * chamfers: the depth narrows as the pile rises, which is what a silhouette reads as a curve. */
function rollPrim(out, id, it, lim, near) {
  const w = it.wid / 2;
  const h = it.hei || w;
  const d = Math.max(6, Math.min(it.depth || h, near - 1));
  const tone = it.tone || '#d9cbb6';
  const steps = [[0, h * 0.66, 0], [h * 0.66, h * 0.88, 0.16], [h * 0.88, h, 0.34]];
  steps.forEach(([y0, y1, cut]) => clothPrim(out, id, lim, it.x - w, it.x + w, it.y + y0, it.y + y1,
    near - d + d * cut, near - d * cut, { tone, fabric: it.fabric || 'wool', shade: 1 - cut * 0.35 }));
  return out;
}

function shoePrim(out, id, it, lim, near) {
  const w = it.wid / 2;
  const h = Math.min(it.h || 8, 9.5);
  const d = Math.max(8, Math.min(h * 2.8, near - 1));
  const tone = it.tone || '#2c2c30';
  for (const sgn of [-1, 1]) {
    const cx = it.x + sgn * w * 0.5;
    const hw = Math.min(w * 0.42, 5.5);
    clothPrim(out, id, lim, cx - hw, cx + hw, it.y, it.y + h * 0.26, near - d, near, { tone, shade: 0.62, fabric: null });
    // the toe is low and the instep high: one box of one height is a brick with a lace on it
    clothPrim(out, id, lim, cx - hw, cx + hw * (it.toe || 0.6), it.y + h * 0.26, it.y + h * 0.7, near - d + 1.2, near - 0.6, { tone, fabric: null });
    clothPrim(out, id, lim, cx - hw, cx + hw * 0.24, it.y + h * 0.26, it.y + h, near - d * 0.42, near, { tone, fabric: null, shade: 1.08 });
  }
  return out;
}

function cratePrim(out, id, it, lim, near) {
  const w = it.wid / 2;
  const h = it.hei || it.wid * 0.62;
  const d = Math.max(6, Math.min(it.depth || h * 1.15, near - 1));
  const basket = it.kind === 'basket';
  const tone = it.tone || '#b7a58a';
  out.push(prim(it.x - w, it.x + w, it.y, it.y + h, near - d, near,
    { tone, matte: 1, cloth: basket ? 1 : 0, fabric: basket ? 'wool' : null, part: basket ? 'cloth' : 'box', prop: id }));
  // a lid or a rim: the thin slab on top is the shadow line that says the box is open or closed
  const rim = basket ? 1.5 : 1.1;
  out.push(prim(it.x - w - (basket ? 0.5 : 0), it.x + w + (basket ? 0.5 : 0), it.y + h, it.y + h + rim,
    near - d - (basket ? 0.5 : 0), near + (basket ? 0.5 : 0),
    { tone, matte: 1, cloth: basket ? 1 : 0, fabric: basket ? 'wool' : null, shade: basket ? 1.1 : 0.78, part: basket ? 'cloth' : 'box', prop: id }));
  return out;
}

function addProps(out, p, L, opt) {
  if (!opt.contents) return;
  const { g, mods } = L;
  const P = g.P;
  const near = P - 8;
  let id = 0;
  mods.forEach((m) => {
    const lim = { x0: m.x0 + 0.6, x1: m.x1 - 0.6, zMax: P - 1 };
    propsFor(p, g, m, opt).forEach((it) => {
      const n = id++;
      if (it.kind === 'shirt' || it.kind === 'dress' || it.kind === 'trouser') hangingPrim(out, n, it, lim, near);
      else if (it.kind === 'stack') stackPrim(out, n, it, lim, near);
      else if (it.kind === 'roll') rollPrim(out, n, it, lim, near);
      else if (it.kind === 'shoe') shoePrim(out, n, it, lim, near);
      else if (it.kind === 'box' || it.kind === 'basket') cratePrim(out, n, it, lim, near);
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
  /* With a room drawn, the same stage becomes the flat the wardrobe will live in: the carcass keeps
   * its coordinates and the walls are placed around it — one mounting gap behind the fond, `off`
   * clear of the near wall. Only the two walls the eye is looking at are built; the wall the camera
   * stands behind would fill the frame with paint and put the whole room in shadow, which is why an
   * archviz shot always shows a corner and never a closed box. */
  const room = roomOf(p, g);
  const back = room ? room.zBack + 1.5 : P + 10;
  const wt = room ? room.wall : 4;
  const top = room ? room.H : g.H * 2.2;
  const rz1 = back + wt;
  const rx0 = room ? room.x0 - wt : -reach;
  const rx1 = room ? Math.max(room.x1, reach) : reach;
  const rz0 = room ? Math.min(back - room.D, -reach) : -reach;
  prims.push(prim(rx0, rx1, -3, 0, rz0, rz1, { tone: lamp.floor, matte: 0.5, rough: 0.3, part: 'floor' }));
  prims.push(prim(rx0, rx1, 0, top, back, rz1, { tone: lamp.wall, matte: 0.92, part: 'wall' }));
  const az = Number(opt.az == null ? 25 : opt.az);
  const side = room ? (az >= 0 ? [room.x0 - wt, room.x0] : [room.x1, room.x1 + wt]) : null;
  if (side) prims.push(prim(side[0], side[1], 0, top, rz0, rz1, { tone: lamp.wall, matte: 0.92, part: 'wall' }));
  // The ceiling closes the corner the eye is looking at. Without it the frame ends in a black band
  // above the plaster, which is the one thing that still says "model on a stage" rather than "room".
  if (room) prims.push(prim(room.x0 - wt, room.x1 + wt, top, top + wt, rz0, rz1, { tone: lamp.wall, matte: 0.95, part: 'wall' }));

  const lights = [];
  /* A softbox that does not point at the furniture lights the ceiling and nothing else. Each rect is
   * aimed at the carcass, and its power is normalised by the distance and the area so `lux` means
   * what it says — irradiance on the front faces. Without that, a lamp three metres off reads as a
   * night light and the whole frame is carried by ambient, which is how a render ends up flat.
   * With a room drawn the lamps also have to stay inside it: a softbox behind the plaster lights the
   * wall from the wrong side and the wardrobe renders as a silhouette in a box. */
  const inside = (c) => (room
    ? [Math.min(Math.max(c[0], room.x0 + 6), room.x1 - 6), Math.min(c[1], room.H - 6), Math.min(c[2], room.D - back - 6)]
    : c);
  const aim = (c0, hw, hh, at, color, lux, tag = 'subject') => {
    const c = inside(c0);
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
  // The close-up has to aim at the clothes, not at the box. Of the rails, the one carrying the most
  // hangers is the subject — and a tie goes to the column nearest the middle, because a rail hard against
  // a side panel frames an open door leaf as half the picture. aabb[5] is the end nearest the door face.
  const rails = prims.filter((q) => q.part === 'rail');
  const mid = g.L / 2;
  const rail = rails.length
    ? rails.reduce((a, c) => {
      const sa = a.aabb[3] - a.aabb[0];
      const sc = c.aabb[3] - c.aabb[0];
      const da = Math.abs((a.aabb[0] + a.aabb[3]) / 2 - mid);
      const dc = Math.abs((c.aabb[0] + c.aabb[3]) / 2 - mid);
      return sc > sa + 1 || (Math.abs(sc - sa) <= 1 && dc < da) ? c : a;
    })
    : null;
  return {
    prims,
    lights,
    env: { sky: lamp.sky, ground: [0.14, 0.13, 0.12], amb: lamp.amb, dim: opt.lamp === 'night' ? 0.5 : 1 },
    bounds: b,
    target: [g.L / 2, g.H * 0.48, -(P * 0.35)],
    focus: rail ? [(rail.aabb[0] + rail.aabb[3]) / 2, rail.aabb[1], rail.aabb[5]] : null,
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
  const t = o.target || scene.target;
  const d = o.dist == null ? scene.radius * 3.9 : o.dist;
  const pos = [t[0] + d * Math.sin(az) * Math.cos(el), t[1] + d * Math.sin(el), t[2] + d * Math.cos(az) * Math.cos(el)];
  const fwd = norm([t[0] - pos[0], t[1] - pos[1], t[2] - pos[2]]);
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = cross(right, fwd);
  return { pos, fwd, right, up, tan: Math.tan(fov / 2), aspect: o.aspect || 1.4, az, el, dist: d };
}

export { prim, r2, D2R };

/* The reference shots are interiors, not elevations: the lens steps in until the whole wardrobe no
 * longer fits. Aiming at the rail and dropping toward the hem — a garment hangs *below* its hanger —
 * keeps the close-up on the clothes, and scaling the distance off the same framing radius means a 120 cm
 * bureau and a 400 cm armoire get equally tight shots. Nothing here moves geometry: it is a camera. */
export function frameCam(scene, frame) {
  if (frame !== 'in') return {};
  const f = scene.focus;
  // Just under the rail, not a third of the wardrobe below it: the hangers are the clearest sign that
  // these are clothes on a rail rather than panels in a box, so the crop has to keep them in shot.
  const t = f ? [f[0], f[1] - scene.dims.H * 0.07, f[2] + scene.dims.P * 0.55] : scene.target;
  return { target: t, dist: scene.radius * 1.25, fov: 30 };
}
