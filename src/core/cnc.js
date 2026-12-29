import { cutList, doorHinges } from './geometry.js';
import { board, isGlass } from './materials.js';

const MM = 10;
export const DRILL = {
  pinFromEdge: 37,
  pinPitch: 32,
  pinFirst: 64,
  pinDia: 5,
  cupDia: 35,
  cupDepth: 13,
  cupFromDoorEdge: 22.5,
  cupFromSideEdge: 12,
  cupFirst: 100,
  tools: [
    { num: 1, dia: 5, depth: 0, type: 'through', label: '⌀5 traversant (chevilles)' },
    { num: 2, dia: 35, depth: 13, type: 'blind', label: '⌀35 fraisage charnière' },
    { num: 3, dia: 10, depth: 0, type: 'through', label: '⌀10 poignée' },
  ],
};

const VERTICAL = ['side', 'upright'];
const HORIZONTAL = ['shelf', 'top', 'bottom', 'shoe'];

function cupPositions(lenMm) {
  const n = doorHinges(lenMm / 10);
  const a = DRILL.cupFirst;
  const b = lenMm - DRILL.cupFirst;
  if (n <= 2) return [a, b];
  return Array.from({ length: n }, (_, k) => Math.round(a + ((b - a) * k) / (n - 1)));
}

function pinRows(len) {
  const rows = [];
  for (let x = DRILL.pinFirst; x <= len - DRILL.pinFirst + 0.01; x += DRILL.pinPitch) rows.push(Math.round(x));
  return rows;
}

export function panelHoles(item, opts = {}) {
  const full = opts.dense !== false;
  const L = item.w * MM;
  const W = item.h * MM;
  const holes = [];
  const push = (x, y, tool, face = 'recto') => holes.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, tool, face });

  if (VERTICAL.includes(item.kind)) {
    const ys = [DRILL.pinFromEdge, W - DRILL.pinFromEdge];
    if (full) pinRows(L).forEach((x) => ys.forEach((y) => push(x, y, 1)));
    else [DRILL.pinFirst, L / 2, L - DRILL.pinFirst].forEach((x) => ys.forEach((y) => push(x, y, 1)));
    cupPositions(L).forEach((d) => push(d, DRILL.cupFromSideEdge, 2));
  } else if (HORIZONTAL.includes(item.kind) && !isGlass(item.mat)) {
    /* A glass plateau is cut and polished, never bored: the four ⌀5 pin holes a melamine shelf gets would
     * start a crack at the first loaded sweater, and a saw hitting one of them shatters the pane. The
     * piece reaches the CNC file as an outline only, which is what a glazier's nesting sheet looks like. */
    [DRILL.pinFromEdge, L - DRILL.pinFromEdge].forEach((x) =>
      [DRILL.pinFromEdge, W - DRILL.pinFromEdge].forEach((y) => push(x, y, 1))
    );
  } else if (item.kind === 'door') {
    const side = item.doorIdx % 2 === 1 ? L - DRILL.cupFromDoorEdge : DRILL.cupFromDoorEdge;
    cupPositions(W).forEach((d) => push(side, d, 2));
    const other = L - side;
    push(other, W / 2 - 16, 3);
    push(other, W / 2 + 16, 3);
  }
  return holes;
}

export function cncModel(p, opts = {}) {
  const { panels } = cutList(p);
  const pieces = [];
  let n = 0;
  panels.forEach((item) => {
    for (let i = 0; i < item.qty; i++) {
      n += 1;
      const one = { ...item, qty: 1, doorIdx: i };
      pieces.push({
        id: String(n).padStart(3, '0'),
        kind: item.kind,
        label: `${item.fr} · ${item.ar}`,
        t: item.t,
        mat: item.mat || 'blanc18',
        matCode: board(item.mat).code,
        len: Math.round(item.w * MM),
        wid: Math.round(item.h * MM),
        edges: item.edges || {},
        holes: panelHoles(one, opts),
      });
    }
  });
  return { tools: DRILL.tools, pieces, generated: new Date().toISOString() };
}

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

export function toXml(m) {
  const tools = m.tools.map((t) => `    <tool number="${t.num}" diameter="${t.dia}" depth="${t.depth}" type="${t.type}"/>`).join('\n');
  const body = m.pieces
    .map((pc) => {
      const chants = Object.entries(pc.edges)
        .filter(([, v]) => v)
        .map(([k]) => `      <edge side="${k}" material="PVC 2mm"/>`)
        .join('\n');
      const perc = pc.holes.map((h) => `      <hole x="${h.x}" y="${h.y}" tool="${h.tool}" face="${h.face}"/>`).join('\n');
      return `    <part id="${pc.id}" label="${esc(pc.label)}" material="${esc(pc.matCode)}" material-name="${esc(board(pc.mat).fr)}" thickness="${pc.t}" length="${pc.len}" width="${pc.wid}">\n${[chants, perc].filter(Boolean).join('\n')}\n    </part>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${m.generated} · unités mm · origine = angle avant-gauche de la face recto -->\n<project unit="mm" parts="${m.pieces.length}">\n  <tools>\n${tools}\n  </tools>\n  <parts>\n${body}\n  </parts>\n</project>\n`;
}

export function toPointsCsv(m) {
  const rows = [['Piece', 'X_mm', 'Y_mm', 'Outil', 'Dia', 'Profondeur', 'Face']];
  m.pieces.forEach((pc) => pc.holes.forEach((h) => {
    const t = m.tools.find((x) => x.num === h.tool);
    rows.push([pc.id, h.x, h.y, h.tool, t.dia, t.depth || 'traversant', h.face]);
  }));
  return rows.map((r) => r.join(';')).join('\r\n');
}
