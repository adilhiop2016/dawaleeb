/* DXF R12 for the machines in the back of the shop.
 *
 * A saw and a drilling beam speak millimetres and read a drawing, not a table: the CSV is for the
 * purchase order, the XML is for the CAM that already knows the project, and this is the file that
 * opens in anything from a 1998 router to a modern optimiser. R12 is the oldest dialect still universally
 * accepted, so the writer stays inside it — POLYLINE / VERTEX / CIRCLE / TEXT and a layer table, nothing
 * introduced after 1997, no binary tags, no UTF-8.
 *
 * Two drawings, because the two machines want two different things:
 *   `sheetsDxf()` — the nesting plan, every board where it sits on its plate, for the saw;
 *   `partsDxf()`  — one part after another at its own origin, with its drill circles, for the beam.
 */
import { DRILL } from './cnc.js';

const MM = 10; // the plan is carried in centimetres, a machine reads millimetres
const SHEET_GAP = 80; // mm of air between two plates stacked in the same drawing
const PART_GAP = 120; // mm between two parts laid out for the drilling beam
const TEXT_H = 14; // label height in mm: legible on a printed plan, small enough to fit a chant

// Old controllers key actions off the layer name, so the name carries the tool and the diameter, and
// nothing in it can break a parser: ASCII, no spaces, 31 characters like the format allows.
const layer = (s) => (String(s).replace(/[^A-Za-z0-9$._-]/g, '_').slice(0, 31) || '0');
// A TEXT entity with a newline inside it corrupts the file, and Arabic labels cannot survive an ASCII
// controller — the drawing keeps the reference and the dimension, the paper keeps the names.
const ascii = (s) => String(s).replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
const num = (v) => {
  const n = Math.round(Number(v) * 1000) / 1000;
  return Object.is(n, -0) ? '0' : String(n);
};

// A DXF group is a right-aligned code on one line and its value on the next. CRLF is what the format
// has always shipped and what every reader accepts; LF alone breaks a few old ones.
const g = (code, value) => `${String(code).padStart(3, ' ')}\r\n${value}\r\n`;
const xy = (x, y) => g(10, num(x)) + g(20, num(y));

const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

function polyline(points, name, closed = true) {
  let out = g(0, 'POLYLINE') + g(8, name) + (closed ? g(70, 1) : '') + g(66, 1);
  points.forEach(([x, y]) => {
    out += g(0, 'VERTEX') + g(8, name) + xy(x, y);
  });
  return out + g(0, 'SEQEND') + g(8, name);
}

const circle = (x, y, dia, name) => g(0, 'CIRCLE') + g(8, name) + xy(x, y) + g(40, num(dia / 2));
const text = (x, y, s, name, h = TEXT_H) => g(0, 'TEXT') + g(8, name) + xy(x, y) + g(40, num(h)) + g(1, ascii(s));

/* An arrow along the vein: two boards cut from the same plate at 90° to each other come out of the press
 * with different grain, so the saw operator is shown which way the piece must be turned. */
function grainArrow(cx, cy, len, up, name) {
  const half = len / 2;
  const tip = half;
  const barbs = half - Math.min(24, len * 0.18);
  const wide = Math.min(14, len * 0.1);
  const seg = (a, b) => polyline([a, b], name, false);
  return up
    ? seg([cx, cy - half], [cx, cy + half]) + seg([cx, cy + half], [cx - wide, cy + barbs]) + seg([cx, cy + half], [cx + wide, cy + barbs])
    : seg([cx - half, cy], [cx + half, cy]) + seg([cx + half, cy], [cx - barbs, cy - wide]) + seg([cx + half, cy], [cx - barbs, cy + wide]);
}

const PALETTE = [1, 3, 5, 6, 2, 4, 30, 90, 130, 210];

/* The layer table is written from the layers the entities actually use: a drawing that declares a layer
 * nothing sits on makes some readers offer an empty filter, and one that uses an undeclared layer makes
 * others invent a name the shop cannot find in its own template. */
function drawing(used, entities) {
  // A table of layers nobody draws on makes some readers offer an empty filter, so the list is read back
  // off the entities themselves — and layer 0 is always declared, even though nothing sits on it.
  const body = entities.join('');
  const on = new Set(['0']);
  const scan = /\r\n  8\r\n([^\r\n]*)/g;
  let m = scan.exec(body);
  while (m) {
    on.add(m[1]);
    m = scan.exec(body);
  }
  const names = [...on];
  const colour = (n) => (n === '0' || used[n] == null ? 7 : used[n]);
  let out = g(0, 'SECTION') + g(2, 'TABLES') + g(0, 'TABLE') + g(2, 'LAYER') + g(70, names.length);
  names.forEach((n) => {
    out += g(0, 'LAYER') + g(2, n) + g(70, 0) + g(62, colour(n)) + g(6, 'CONTINUOUS');
  });
  out += g(0, 'ENDTAB') + g(0, 'ENDSEC');
  out += g(0, 'SECTION') + g(2, 'ENTITIES') + body + g(0, 'ENDSEC') + g(0, 'EOF');
  return out;
}

/* ---------- the saw: the plates as they lie on the table ---------- */
export function sheetsDxf(plan, opts = {}) {
  const stamp = opts.stamp || new Date().toISOString().slice(0, 10);
  const ref = opts.ref ? `${ascii(opts.ref)} · ` : '';
  const used = { [layer('NOTES')]: 7, [layer('PLATE')]: 7, [layer('GRAIN')]: 3 };
  const entities = [text(0, -SHEET_GAP, `DAWALEEB R12 · mm · ${ref}${stamp} · orig=coin haut-gauche, y vers le bas`, 'NOTES', TEXT_H)];
  let y0 = 0;
  let colour = 0;
  Object.values(plan || {}).forEach((group) => {
    const matName = layer(group.code || group.mat);
    if (!used[matName]) {
      colour = (colour + 1) % PALETTE.length;
      used[matName] = PALETTE[colour];
    }
    const sheets = [...(group.sheets || []), ...(group.rems || [])];
    sheets.forEach((sheet, si) => {
      // An offcut has no clamping margin, so its outline is the whole remnant; a plate is drawn with
      // the 20 mm the clamps take, which is what the saw is allowed to cut inside.
      const sw = (sheet.rem ? sheet.w : group.sheetW) * MM;
      const sh = (sheet.rem ? sheet.h : group.sheetH) * MM;
      const border = sheet.rem ? '' : polyline(rect(0, 0, group.sheetW * MM, group.sheetH * MM), 'PLATE');
      entities.push(
        border +
          polyline(rect(0, y0, sw, sh), matName) +
          text(0, y0 - TEXT_H - 2, `${matName} ${group.t}mm · ${Math.round(sw)} x ${Math.round(sh)} mm · ${sheet.rem ? 'CHUTE' : `PLATEAU ${si + 1}`}`, matName)
      );
      sheet.pieces.forEach((pc, pi) => {
        const x = pc.x * MM;
        const y = y0 + pc.y * MM;
        const w = pc.w * MM;
        const h = pc.h * MM;
        entities.push(polyline(rect(x, y, w, h), matName));
        entities.push(text(x + 3, y + Math.min(h - 4, TEXT_H + 2), `${pi + 1} · ${Math.round(w)}x${Math.round(h)}x${group.t}`, matName, Math.min(TEXT_H, Math.max(8, h * 0.35))));
        if (pc.grain) {
          const up = pc.grain === 'h' ? !pc.rot : !!pc.rot;
          entities.push(grainArrow(x + w / 2, y + h / 2, Math.min(w, h) * 0.6, up, 'GRAIN'));
        }
      });
      y0 += sh + SHEET_GAP;
    });
  });
  return drawing(used, entities);
}

/* ---------- the beam: one part at a time, at its own origin ---------- */
export function partsDxf(model, opts = {}) {
  const stamp = opts.stamp || new Date().toISOString().slice(0, 10);
  const ref = opts.ref ? `${ascii(opts.ref)} · ` : '';
  const tools = {};
  (model.tools || DRILL.tools).forEach((t) => {
    tools[t.num] = t;
  });
  const used = { [layer('NOTES')]: 7, [layer('OUTLINE')]: 7, [layer('LABELS')]: 7 };
  const entities = [text(0, -PART_GAP, `DAWALEEB R12 · mm · ${ref}${stamp} · orig=angle avant-gauche face recto`, 'NOTES', TEXT_H)];
  let x0 = 0;
  (model.pieces || []).forEach((pc) => {
    const len = pc.len;
    const wid = pc.wid;
    const face = layer(`T${pc.t}MM`);
    if (!used[face]) used[face] = 7;
    entities.push(polyline(rect(x0, 0, len, wid), face));
    entities.push(text(x0 + 3, wid + 4, `${pc.id} · ${pc.label} · ${Math.round(len)}x${Math.round(wid)}x${pc.t}`, 'LABELS'));
    (pc.holes || []).forEach((hole) => {
      const tool = tools[hole.tool] || { dia: 5, num: hole.tool };
      const name = layer(`TOOL${tool.num}_D${String(tool.dia).replace('.', ',')}`);
      if (!used[name]) used[name] = 3;
      entities.push(circle(x0 + hole.x, hole.y, tool.dia, name));
    });
    x0 += len + PART_GAP;
  });
  return drawing(used, entities);
}
