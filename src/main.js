import { defaultProject, clone, hydrate, cleanStock, cleanPayments, PAY_MODES } from './core/model.js';
import { buildLayout, cutList, doorCount, drawerBox, composition, cutOffsets, nextCut, roomOf, SLIDE_LENGTHS, EDGE_TYPES, EDGE_LABELS, edgeTypeOf } from './core/geometry.js';
import { advisories } from './core/rules.js';
import { nestFor, nestSummary, harvestOffcuts, stockArea } from './core/nest.js';
import { quote, invoice, hardwareRows } from './core/price.js';
import * as V from './core/views.js';
import { t } from './core/i18n.js';
import { downloadCsv, printPage, printDevis, printLabels, printWeek, printScenario } from './core/export.js';
import { BOARDS, board, matPrice, resolveMat, SHEET_PRESETS, sheetOf, isGrained, isGlass, faceInk } from './core/materials.js';
import { KIT_KEY, readKit, writeKit, kitGap, kitDeduct } from './core/kit.js';
import {
  readClients, writeClients, upsertClient, clientStats, nextRef,
} from './core/clients.js';
import { collectBackup, readBackup, applyBackup, downloadBackup, pickBackup } from './core/backup.js';
import { createAutosave } from './core/autosave.js';
import { listProjects, saveProject, loadProject, duplicateProject, deleteProject, downloadJson, downloadText, pickJson, pickText } from './core/storage.js';
import { cncModel, toXml, toPointsCsv } from './core/cnc.js';
import { sheetsDxf, partsDxf } from './core/dxf.js';
import { packProject, unpackProject } from './core/share.js';
import { sealProject, unsealProject, sealFile, tokenFromFile, normCode, codeBits, crackSeconds, deriveMs, haveCrypto, MIN_CODE, SECOND_Y } from './core/seal.js';
import { POOL_KEY, readPool, writePool, mergeStock } from './core/pool.js';
import { qrSvg } from './core/qr.js';
import { weekPlan, weekCsv, weekSheets, cote } from './core/week.js';
import { benchBoards, benchSig, benchJobs, benchStats, benchBiggest, benchFit, benchLabel } from './core/bench.js';
import { labelRows, labelsCsv, labelSheetHtml, labelPages, LABELS_PER_PAGE } from './core/labels.js';
import { scanProgress, resolveScan, nextUnscanned, forgetScan, scanCsv, ledger, parseLabel } from './core/scan.js';
import { createScanner, scannerSupport } from './core/scanner.js';
import { SCENARIO_KEYS, compareScenarios, scenarioCsv, scenarioHtml, applyScenario } from './core/scenario.js';
import { pngFromSvg, prepareSvg, saveBlob } from './core/png.js';
import { RENDER_SIZES } from './core/render3d.js';
import { createRender } from './core/render-client.js';
// Vite bundles the tracer's worker into the page itself (?worker&inline → a blob URL), which is what keeps
// the single-file offline build off-thread: a separate worker file would not survive a double-clicked
// index.html, and Chrome only accepts classic blob workers from file://.
import RenderWorker from './core/render.worker?worker&inline';
import { A4, MODES, SHEET_SIZES, fitK, measureOffcut } from './core/photo.js';
import { readLibrary, writeLibrary, applyLibrary, reloadLibrary, unapply, libraryOf, makeBoard, missingMats, usedBy, hexColor, shade, KINDS, USER_KEYS, MAX_CUSTOM } from './core/library.js';
import { lookFromImage } from './core/swatch.js';

let currentId = null;

const KEY = 'dawaleeb:v1';
const SETTINGS_KEY = 'dawaleeb:settings';
let lang = 'ar';
let tab = 'editor';
let sel = { m: 0, r: 0 };
let margin = 25;
let dense = true;
let paper = 'a4';
let note = '';
let noteTimer = null;
let shareQr = null;
/* The sealed share. `sealCode` is the workshop's word, kept in memory only: it is never written to
 * localStorage, never put in the link, and never left in the field after a reload — the shop says it out loud
 * or sends it on another channel. `sealQr` is the last link this session produced, `sealAsk` the token that
 * arrived in the address bar waiting to be opened, and `sealCost` the one millisecond figure the strength
 * chip needs (measured once here, because a phone and a laptop are not the same attacker's budget). */
let sealCode = '';
let sealQr = null;
let sealAsk = null;
let sealCost = 0;
let sealPanel = false;
let photo = null;
/* The sticker scanner. The camera session cannot live in the HTML — every render() rebuilds #app, and a
 * `<video>` thrown away mid-stream keeps the hardware busy — so the node is created once and moved back into
 * the card after each rebuild. `scan.last` carries the verdict of the code that was just read, because a
 * workshop needs to know whether a beep meant «confirmed» or «that sticker is from another devis». */
let scan = null;
let scanVideo = null;
let scanReader = null;
// The rows the production tab just drew: what a scanned sticker is matched against, without re-running the
// nest on every beep.
let labelRowsNow = [];
// The weekly plan is a bench document, not a project: which devis are on the table is remembered
// between renders (null = the whole order book) and the last computed plan is kept so the CSV and
// the print describe exactly the table the shop is looking at.
let weekIds = null;
let weekOut = null;
// The A/B/C sheet is a client document: it is computed when the shop asks, and the numbers stay on
// screen with a «stale» mark until they are recomputed — a tier silently drifting away from the cotes
// currently on the table is how a good quote becomes an argument.
let scenOut = null;
/* The vault is the copy that outlives the browser. `dawaleeb:v1` paints the app before the first frame, but
 * it is one slot and it is the first thing a phone throws away when the disk fills, so the live design and a
 * short ladder of checkpoints also go to IndexedDB. The rows are read asynchronously, so the card draws
 * whatever was last fetched instead of waiting on the disk in the middle of a render. */
const vault = createAutosave();
let vaultRows = [];
let vaultInfo = null;
let vaultOffer = null;
let vaultWarned = false;
let bootedV1 = null;
let bootedStamp = '';
let kit = readKit();
let clients = readClients();
/* The atelier's own boards are shop-wide, like the hardware stock, and they have to be merged *before* the
 * project is restored: a saved design names its materials by key, and a key missing from `BOARDS` by the
 * first render would draw and price a different board than the invoice the shop wrote last week. What the
 * library cannot supply is reported by `missingMats()` in the card rather than left to fall back quietly. */
const libBoot = applyLibrary(readLibrary());
/* The «مادة جديدة» form is drafted here rather than in the inputs, because every `render()` rebuilds the
 * aside from HTML: a photo picked between two keystrokes would otherwise wipe the name being typed. */
let matDraft = null;

/* The renderer belongs to the machine, not to the wardrobe: the shop picks a framing once and keeps
 * it across projects. `rd3` holds the pixel accumulator, which survives the innerHTML rebuilds.
 * `dof` is the lens opening (clothes sharp, room soft), `glow` the light spill off an LED strip and
 * `smooth` the film-grain cleanup the 4K frame needs at ten samples — all three are finish choices,
 * not design choices, and none of them moves a board. */
let rd = { size: 'preview', lamp: 'studio', strip: true, az: 25, el: 11, frame: 'full', dof: true, glow: true, smooth: true };
let rd3 = null;

const TYPE_LABEL = {
  shelf: ['رفّ', 'Plateau'],
  hanging: ['معلّقة', 'Penderie'],
  drawer: ['درج', 'Tiroir'],
  shoe: ['رفّ أحذية', 'Casier'],
  reserve: ['فوقاني', 'Réserve'],
};

// How the atelier actually gets paid at the counter; the ledger prints on the devis so the
// "reste dû" the client signs for matches the cash box.
const PAY_LABEL = {
  especes: ['كاش', 'Espèces'],
  cheque: ['شيك', 'Chèque'],
  virement: ['تحويل', 'Virement'],
  carte: ['بطاقة', 'Carte'],
};

const PRESETS = {
  two: { label: ['دولاب 2 باب · 180', 'Armoire 2 portes · 180'], build: () => mk(180, 240, 60, [[90, 2, [['reserve', 45], ['hanging', 150], ['shelf', 30]]], [90, 2, [['reserve', 45], ['shelf', 34], ['drawer', 60, 3], ['shoe', 18]]]]) },
  three: { label: ['دولاب 3 باب · 240', 'Armoire 3 portes · 240'], build: () => mk(240, 240, 60, [[80, 1, [['reserve', 45], ['hanging', 165]]], [80, 1, [['reserve', 45], ['shelf', 34], ['drawer', 60, 3], ['shoe', 18]]], [80, 1, [['reserve', 45], ['shelf', 30], ['hanging', 120]]]]) },
  sliding: { label: ['باب جرّار · 300', 'Coulissant · 300'], build: () => { const p = mk(300, 250, 65, [[150, 2, [['reserve', 50], ['hanging', 150], ['shelf', 30]]], [150, 2, [['reserve', 50], ['shelf', 34], ['drawer', 66, 3], ['shoe', 20]]]]); p.global.doorType = 'sliding'; return p; } },
  corner: { label: ['زاوية · 260', 'Angle · 260'], build: () => mk(260, 250, 65, [[65, 1, [['reserve', 50], ['shelf', 34], ['shelf', 34], ['shelf', 34]]], [130, 2, [['reserve', 50], ['hanging', 150], ['shelf', 30]]], [65, 1, [['reserve', 50], ['drawer', 66, 4]]]]) },
  four: { label: ['4 أبواب · 320', '4 portes · 320'], build: () => mk(320, 250, 60, [[80, 1, [['reserve', 50], ['hanging', 160]]], [80, 1, [['reserve', 50], ['shelf', 34], ['drawer', 60, 3], ['shoe', 18]]], [80, 1, [['reserve', 50], ['hanging', 160]]], [80, 1, [['reserve', 50], ['shelf', 34], ['shelf', 34], ['shelf', 34]]]]) },
  kid: { label: ['دولاب طفل · 160', 'Armoire enfant · 160'], build: () => mk(160, 200, 55, [[80, 1, [['hanging', 110], ['shelf', 30], ['shelf', 30]]], [80, 1, [['drawer', 60, 4], ['shelf', 30]]]]) },
  kitchenLow: {
    label: ['كوزينة أرضية · 240', 'Cuisine basse · 240'],
    build: () => { const p = mk(240, 92, 60, [[80, 2, [['drawer', 41, 3]]], [80, 1, [['shelf', 41]]], [80, 2, [['drawer', 41, 2]]]]); p.global.plinth = 15; p.meta.name = lang === 'ar' ? 'عناصر كوزينة أرضية' : 'Élément de cuisine basse'; return p; },
  },
  kitchenHigh: {
    label: ['كوزينة معلّقة · 180', 'Cuisine haute · 180'],
    build: () => { const p = mk(180, 90, 35, [[90, 2, [['shelf', 18], ['shelf', 18]]], [90, 1, [['shelf', 54]]]]); p.global.plinth = 0; p.meta.name = lang === 'ar' ? 'عناصر كوزينة معلّقة' : 'Élément de cuisine haute'; return p; },
  },
  desk: {
    label: ['مكتب · 140', 'Bureau · 140'],
    build: () => { const p = mk(140, 75, 60, [[40, 1, [['drawer', 39, 2]]], [60, 1, [['shelf', 39]]], [40, 1, [['drawer', 39, 2]]]]); p.global.plinth = 0; p.global.doorType = 'none'; p.meta.name = lang === 'ar' ? 'مكتب' : 'Bureau'; return p; },
  },
  tv: {
    label: ['مائدة تلفاز · 180', 'Meuble TV · 180'],
    build: () => { const p = mk(180, 55, 42, [[60, 2, [['shelf', 19]]], [60, 1, [['drawer', 19, 2]]], [60, 2, [['shelf', 19]]]]); p.global.plinth = 0; p.meta.name = lang === 'ar' ? 'مائدة تلفاز' : 'Meuble TV'; return p; },
  },
};

function mk(L, H, P, mods) {
  const p = defaultProject();
  p.global.L = L;
  p.global.H = H;
  p.global.P = P;
  p.modules = mods.map(([w, doors, rows], i) => ({
    id: 'm' + (i + 1),
    w,
    doors,
    rows: rows.map(([type, h, qty], j) => ({ id: 'r' + i + '_' + j, type, h, qty: qty || 1 })),
  }));
  p.flexRow = p.modules[0].rows[1]?.id;
  return p;
}

let state = restore();

function restore() {
  try {
    // The two boot values are what the vault is weighed against later: the slot content and the moment it
    // was last written. Both have to be read before the first `persist()` overwrites the stamp.
    bootedStamp = vault.stamp();
    bootedV1 = localStorage.getItem(KEY);
    if (bootedV1) return hydrate(JSON.parse(bootedV1));
  } catch (e) { void e; }
  return defaultProject();
}
function persist() {
  let slot = true;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    // A full slot is not a reason to lose a design: the vault keeps taking it from here. The card reads
    // this flag instead of flashing — `persist()` runs inside `render()`, and a flash would re-enter it.
    slot = false;
    vaultWarned = true;
  }
  writePool(state.stock);
  vault.tick(state, { checkpoint: !slot });
}
// The offcut pool is the shop's, not the project's: switching or starting a project
// brings the pool along; an imported project adds its own offcuts to it.
function usePool(extra = null) {
  state.stock = writePool(extra ? mergeStock(readPool(), extra) : readPool());
}

// Language, margin and the dense drawing belong to the machine, not to one wardrobe: the backup
// carries them so a new PC opens with the habits of the atelier instead of the factory defaults.
function readSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (!raw) return;
    if (raw.lang === 'ar' || raw.lang === 'fr') lang = raw.lang;
    if (Number.isFinite(Number(raw.margin))) margin = Math.max(0, Math.min(200, Math.round(Number(raw.margin))));
    if (typeof raw.dense === 'boolean') dense = raw.dense;
    if (raw.paper === 'a3' || raw.paper === 'a4') paper = raw.paper;
    if (raw.rd && typeof raw.rd === 'object') {
      rd = { ...rd, ...raw.rd, az: Number(raw.rd.az), el: Number(raw.rd.el), frame: raw.rd.frame === 'in' ? 'in' : 'full' };
      if (!Number.isFinite(rd.az)) rd.az = 25;
      if (!Number.isFinite(rd.el)) rd.el = 11;
      // a settings blob from before the finish passes has these keys missing, not false
      for (const k of ['dof', 'glow', 'smooth']) rd[k] = raw.rd[k] !== false;
      if (!RENDER_SIZES[rd.size]) rd.size = 'preview';
    }
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  } catch (e) {
    void e;
  }
}
function writeSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ lang, margin, dense, paper, rd }));
  } catch (e) {
    void e;
  }
}
readSettings();
try {
  if (localStorage.getItem(POOL_KEY) == null) state.stock = writePool(state.stock);
  else state.stock = readPool();
} catch (e) { void e; }

let past = [];
let future = [];
let mark = { key: null, at: 0 };

function snapshot(key = '') {
  shareQr = null;
  sealQr = null;
  const now = Date.now();
  if (key && mark.key === key && now - mark.at < 800 && past.length) {
    mark.at = now;
    return;
  }
  past.push(JSON.stringify(state));
  if (past.length > 60) past.shift();
  mark = { key, at: now };
  future = [];
}
function clampSel() {
  if (!state.modules[sel.m]) sel = { m: 0, r: 0 };
  else if (!state.modules[sel.m].rows[sel.r]) sel = { m: sel.m, r: 0 };
}
function flash(text, ms = 7000) {
  note = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { note = ''; render(); }, ms);
  render();
}

/* A project arriving from outside — a plain link, a sealed packet, a file off a USB stick — takes the whole
 * table over: drawing, offcut shelf, and the undo history, which belongs to the visitor and must not let the
 * shop "undo" back into its own previous job by accident. Saved links/QR are dropped for the same reason: a
 * code on the screen has to describe the design on the screen. */
function adoptProject(data) {
  state = hydrate(data);
  usePool(state.stock);
  currentId = null;
  sel = { m: 0, r: 0 };
  past = [];
  future = [];
  shareQr = null;
  sealQr = null;
  mark = { key: null, at: 0 };
}

function undo() {
  if (!past.length) return;
  shareQr = null;
  sealQr = null;
  future.unshift(JSON.stringify(state));
  state = JSON.parse(past.pop());
  mark = { key: null, at: 0 };
  clampSel();
  render();
}
function redo() {
  if (!future.length) return;
  shareQr = null;
  sealQr = null;
  past.push(JSON.stringify(state));
  state = JSON.parse(future.shift());
  mark = { key: null, at: 0 };
  clampSel();
  render();
}

const assign = (path, value) => {
  const keys = path.split('.');
  let o = state;
  for (let i = 0; i < keys.length - 1; i++) {
    if (!o[keys[i]]) o[keys[i]] = {};
    o = o[keys[i]];
  }
  o[keys.at(-1)] = value;
};
const set = (path, value) => {
  snapshot(path);
  assign(path, value);
  render();
};
const get = (path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), state);
const L = (k) => t(k, lang);
const bi = (ar, fr) => (lang === 'ar' ? ar : fr);
const lbl = (type) => (lang === 'ar' ? TYPE_LABEL[type][0] : TYPE_LABEL[type][1]);
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const UNIT_KEYS = { edge: 'mad_ml', hinge: 'mad', hingeSoft: 'mad', hingeWide: 'mad', slideRail: 'mad_ml', slideRoller: 'mad', handle: 'mad', rail: 'mad', foot: 'mad', labor_m2: 'mad' };
const HINGE_OPTS = [
  ['std', ['35mm عادية', '35mm standard']],
  ['soft', ['35mm غلق هادئ', '35mm fermeture douce']],
  ['wide', ['زاوية 165°', 'Angle 165°']],
];
const unitKey = (k) => UNIT_KEYS[k] || 'mad_m2';

const MUTATING = new Set(['preset', 'reset', 'add-module', 'del-module', 'add-row', 'ins', 'del-row', 'up', 'down', 'flex', 'org', 'cut-add', 'cut-del', 'new', 'open', 'import-json', 'mat', 'quality', 'seed', 'open-all', 'close-all', 'animate', 'stock-add', 'stock-del', 'stock-clear', 'stock-harvest', 'photo-add', 'photo-project', 'sheet-reset', 'auto-ref', 'pay-add', 'pay-del', 'save-client', 'use-client', 'del-client', 'scan-clear', 'scan-forget', 'scen-apply']);

/* ---------- sub-pixel ink ----------
 * A figure is drawn in centimetre units and stretched to whatever box CSS gives it, so the width its ink
 * lands at is a property of the screen, not of the drawing. Measured on a 430×932 phone, the perspective
 * puts 146 of its 197 strokes under one device pixel and the thinnest at a seventh of one: Chrome answers
 * with a grey film, and the shop says «الخطوط مختافية». So every mounted figure is measured in the box it
 * really got and the strokes under the floor are lifted to it — never thinned, never guessed from CSS.
 * `axoInk()` is memoised on the measured box because the tracing drag repaints the canvas every frame. */
let inkMemo = { key: '', px: 0, floor: 0 };
function svgInk(svg) {
  const vb = svg && svg.viewBox && svg.viewBox.baseVal;
  const r = svg.getBoundingClientRect();
  if (!vb || !vb.width || !r.width || !r.height) return { px: 0, floor: 0 };
  // preserveAspectRatio="meet" (the default) fits the viewBox inside the box, so the smaller ratio wins.
  const px = Math.min(r.width / vb.width, r.height / vb.height);
  return { px, floor: V.inkFloor(px, window.devicePixelRatio || 1) };
}
function axoInk() {
  const svg = document.querySelector('#axoHost svg');
  if (!svg) return { px: 0, floor: 0 };
  const r = svg.getBoundingClientRect();
  const key = `${Math.round(r.width)}x${Math.round(r.height)}@${Math.round((window.devicePixelRatio || 1) * 100)}`;
  if (inkMemo.key !== key) {
    const m = svgInk(svg);
    inkMemo = { key, px: m.px, floor: m.floor };
  }
  return { px: inkMemo.px, floor: inkMemo.floor };
}
/* The prancha and the working canvas are drawn once per render, so their strokes are raised in place: the
   same SVG has to print and screen, and only the box the browser handed it knows which one is small. */
function liftInk(svg, floor) {
  if (!(floor > 0)) return;
  for (const el of svg.querySelectorAll('[stroke-width]')) {
    const w = parseFloat(el.getAttribute('stroke-width'));
    if (w > 0 && w < floor) el.setAttribute('stroke-width', floor.toFixed(3));
  }
}
function guardSheetInk() {
  for (const svg of document.querySelectorAll('.canvas svg, .sheet .fig svg')) liftInk(svg, svgInk(svg).floor);
}
let inkTimer = 0;
addEventListener('resize', () => {
  inkMemo = { key: '', px: 0, floor: 0 };
  clearTimeout(inkTimer);
  inkTimer = setTimeout(render, 250);
});

function render() {
  persist();
  /* A frame is only worth tracing while it shows the design that is on the table. A 4K costs minutes, so
   * the run is cut the moment a cote moves rather than finished and then thrown away: the shop keeps the
   * last honest picture with «التصميم تبدّل» beside it, and the laptop stops working for a wardrobe nobody
   * ordered. The signature is the same one the chip reads, so a tab switch or a language change — which
   * move no board — never cancels anything. */
  if (rd3 && rd3.running && rd3.sig && rd3.sig !== rdSig()) rd3.stop();
  const a = document.activeElement;
  const keep = a && a.dataset ? a.dataset.bind || a.dataset.act : null;
  const caret = a && typeof a.selectionStart === 'number' ? a.selectionStart : null;
  /* The bench screen replaces the app rather than floating over it: on a wall-mounted tablet the header, the
   * tabs and the aside are all things in the way of a panel drawing, and a screen the operator has to scroll
   * is a screen nobody reads with gloves on. */
  document.getElementById('app').innerHTML = V.guardBidi(bench && weekOut ? benchView() : `
    ${header()}
    <main class="${tab === 'prod' ? 'wide' : ''}">
      ${tab === 'prod' ? '' : aside()}
      <section>${tab === 'editor' ? editorTab() : tab === 'sheet' ? sheetTab() : prodTab()}</section>
    </main>`);
  if (keep) {
    const again = document.querySelector(`[data-bind="${keep}"]`) || document.querySelector(`[data-act="${keep}"]`);
    if (again) {
      again.focus();
      if (caret != null) { try { again.setSelectionRange(caret, caret); } catch (e) { void e; } }
    }
  }
  // Only the working canvas carries the selection: the prancha must print without the red marker.
  const hit = document.querySelector(`#axoHost [data-sel="${sel.m}-${sel.r}"]`);
  if (hit) {
    // An outline, not a wash: a tinted fill over the reserve row hid the linen behind it.
    const floor = axoInk().floor;
    hit.setAttribute('fill', 'rgba(208,2,27,.05)');
    hit.setAttribute('stroke', '#d0021b');
    hit.setAttribute('stroke-width', Math.max(0.55, floor).toFixed(3));
    hit.setAttribute('stroke-dasharray', '2 1.4');
  }
  guardSheetInk();
  if (tab === 'editor') attachRender();
  // The camera node has to be put back into the card the rebuild just replaced, and taken down when the shop
  // leaves the production tab — a stream nobody is looking at keeps the phone camera burning.
  mountScan();
}

function header() {
  return `<header class="top">
    <div class="logo">د</div>
    <div><strong>${L('app')}</strong><div class="mut">${lang === 'ar' ? "Concepteur d'armoires · débit & devis" : 'محرّر الدواليب · لائحة القص والتقدير'}</div></div>
    <nav class="tabs">
      ${['editor', 'sheet', 'prod'].map((k) => `<button class="tab" data-act="tab" data-v="${k}" aria-selected="${tab === k}">${k === 'editor' ? L('tab_editor') : k === 'sheet' ? L('tab_sheet') : L('tab_prod')}</button>`).join('')}
    </nav>
    <div class="spacer"></div>
    ${note ? `<span class="status">${esc(note)}</span>` : ''}
    <button class="btn" data-act="undo" ${past.length ? '' : 'disabled'} title="Ctrl+Z">↶</button>
    <button class="btn" data-act="redo" ${future.length ? '' : 'disabled'} title="Ctrl+Y">↷</button>
    <button class="btn" data-act="lang">${lang === 'ar' ? 'FR' : 'عربي'}</button>
    <button class="btn" data-act="csv">CSV</button>
    <button class="btn red" data-act="print">${L('print')}</button>
  </header>`;
}

/* The vault is only worth having if the app asks it a question at boot. Two answers matter: the localStorage
 * slot is empty (a phone reclaimed the disk, a private window, a cleared browser) and the vault still holds
 * the design — then it is taken without ceremony; or the vault was written after the slot, which means the
 * slot could not be written — then the copy is offered, because the screen may be holding a deliberate
 * change the shop would rather keep. */
async function vaultBoot() {
  try {
    const [res, info, rows] = await Promise.all([
      vault.recover(bootedV1, bootedStamp), vault.storage(), vault.checkpoints(),
    ]);
    vaultInfo = info;
    vaultRows = rows;
    const proj = res.found ? vault.read(res.rec) : null;
    if (res.found && res.take && proj) {
      state = hydrate(proj);
      currentId = null;
      render();
      flash(bi(`رجّعنا من الخزينة نسخة ${String(res.rec.at).slice(0, 10)} على ${res.rec.dims}`,
        `Version reprise de la caisse le ${String(res.rec.at).slice(0, 10)} · ${res.rec.dims}`), 14000);
    } else if (res.found && res.offer && proj) {
      vaultOffer = res.rec;
      render();
    } else {
      render();
    }
  } catch (e) { void e; }
}

async function vaultRefresh() {
  try {
    const [info, rows] = await Promise.all([vault.storage(), vault.checkpoints()]);
    vaultInfo = info;
    vaultRows = rows;
  } catch (e) { void e; }
  render();
}

function vaultStamp(iso) {
  const s = String(iso || '');
  return s.length > 16 ? `${s.slice(5, 10)} ${s.slice(11, 16)}` : s;
}

function vaultCard() {
  const AR = lang === 'ar';
  const info = vaultInfo;
  const mode = info ? info.mode : 'idb';
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} Mo` : `${Math.round((n || 0) / 1024)} ko`);
  const modeChip = mode === 'idb'
    ? bi('الخزينة: IndexedDB', 'Caisse : IndexedDB')
    : mode === 'local'
      ? bi('الخزينة مرفوضة — كنستعمل localStorage بوحده', 'Caisse refusée — localStorage seul')
      : bi('لا خزينة — المتصفح مانع التخزين', 'Aucune caisse — stockage refusé');
  const modeColor = mode === 'idb' ? '#1c7c54' : mode === 'local' ? '#a4562a' : '#b00020';
  return `<div class="card">
    <h3>${AR ? 'الحفظ التلقائي فالخزينة' : 'Sauvegarde automatique'}</h3>
    <div class="row" style="margin-top:4px">
      <span class="chip" style="color:${modeColor}">${modeChip}</span>
      <span class="chip">${AR ? `آخر حفظ ${vaultStamp(vault.stamp()) || '—'}` : `Dernière écriture ${vaultStamp(vault.stamp()) || '—'}`}</span>
      ${info && info.used != null ? `<span class="chip n">${kb(info.used)}${info.quota ? ` / ${kb(info.quota)}` : ''}</span>` : ''}
      ${info && info.persisted != null ? `<span class="chip" style="color:${info.persisted ? '#1c7c54' : '#a4562a'}">${info.persisted ? (AR ? 'محمية من الحذف' : 'Protégée de l’éviction') : (AR ? 'المتصفح يقدر يمسحها' : 'Le navigateur peut l’évincer')}</span>` : ''}
    </div>
    ${vaultWarned ? `<div class="wkwarn" style="margin-top:6px">${AR ? 'مشكل فـlocalStorage: النسخة كتمشي للخزينة وحدها.' : 'localStorage saturé : la caisse seule reçoit les copies.'}</div>` : ''}
    <p class="mut" style="margin:6px 0 0">${AR
      ? 'المتصفح كيمسح localStorage ملي كتعلا البلاصة ولا من بعد أيام بلا فتح التطبيق. الخزينة (IndexedDB) كتبقى، وكتحمل آخر نسخة حية + سُلّم نسخات قدام.'
      : 'localStorage peut être repris par le téléphone après quelques jours sans ouverture. La caisse IndexedDB garde la version en cours et les dernières copies.'}</p>
    ${vaultOffer ? `<div class="wkwarn" style="margin-top:8px">
      ${AR ? `الخزينة فيها نسخة أجدد (${vaultStamp(vaultOffer.at)} · ${vaultOffer.dims}) من اللي فالشاشة.` : `La caisse tient une version plus récente (${vaultStamp(vaultOffer.at)} · ${vaultOffer.dims}).`}
      <button class="mini" data-act="vault-load" data-v="${vault.LIVE_KEY}">${AR ? 'افتحها' : 'Ouvrir'}</button>
      <button class="mini" data-act="vault-ignore">${AR ? 'خليها' : 'Garder l’écran'}</button>
    </div>` : ''}
    <div class="row" style="margin-top:8px">
      <button class="btn" data-act="vault-keep">${AR ? 'خلي نسخة دابا فالسُلّم' : 'Copier l’état actuel'}</button>
      ${info && info.persisted === false ? `<button class="btn" data-act="vault-persist">${AR ? 'امنعه من الحذف' : 'Protéger de l’éviction'}</button>` : ''}
      <button class="btn" data-act="vault-clear">${AR ? 'مسخ السُلّم' : 'Vider la caisse'}</button>
    </div>
    ${vaultRows.length ? `<ul class="rows" style="margin-top:8px">
      ${vaultRows.map((r) => `<li>
        <button class="btn" data-act="vault-load" data-v="${r.key}" style="text-align:start"
          ${r.json ? '' : 'disabled'}>${vaultStamp(r.at)} · ${esc(r.name || '—')}<div class="chip">${esc(r.ref || '—')} · ${r.dims} · ${r.modules} ${AR ? 'عمود' : 'col.'}</div></button>
        <div class="row" style="gap:4px">
          <span class="chip n">${kb(r.bytes)}</span>
          <button class="mini" data-act="vault-forget" data-v="${r.key}">×</button>
        </div>
      </li>`).join('')}</ul>`
      : `<div class="chip" style="margin-top:8px">${AR ? 'السُلّم خاوي دابا.' : 'Aucune copie sur l’échelle.'}</div>`}
  </div>`;
}

/* Why a seal refused, in the two languages the shop reads. The distinction matters at the counter: «الكلمة
 * غالطة» sends the caller back to the word, «الرابط مكسّر» sends them back to the chat, and «نسخة أحدث»
 * means the app itself is behind. Merging them into one error is how a workshop loses an afternoon. */
function sealWhy(reason) {
  const AR = lang === 'ar';
  const map = {
    code: ['الكلمة غالطة ولا قصيرة — المشروع بقى مقفر.', 'Code faux ou trop court — le projet reste scellé.'],
    format: ['الرابط ولا الملف ناقص: نقطة من النص تبدلات.', 'Lien ou fichier incomplet : un caractère a été perdu.'],
    version: ['هذا مقفّر بنسخة أحدث من اللي عندك — حدّث التطبيق.', 'Paquet scellé par une version plus récente — mettez l’app à jour.'],
    crypto: ['هاد السياق مانع التشفير — حلّ التطبيق على https.', 'Contexte sans chiffrement — ouvrez l’app en https.'],
    zip: ['المتصفح مانع فك الضغط — جرّب جهازاً آخر.', 'Décompression refusée par ce navigateur — essayez un autre poste.'],
    plain: ['كان رابطاً عادياً، ماشي مقفراً.', 'C’était un lien ordinaire, pas un lien scellé.'],
  };
  const m = map[reason] || ['ما قدرناش نحلّو هذا المقفّل.', 'Ouverture impossible de ce paquet scellé.'];
  return bi(m[0], m[1]);
}

/* How long a full search of the code takes at the machine's own speed. The unit steps are the shop's units:
 * a number nobody can read at the counter is a number nobody believes. */
function sealSpan(seconds) {
  const AR = lang === 'ar';
  if (!(seconds > 0)) return AR ? 'لحظات' : 'instantané';
  if (seconds < 60) return AR ? `${Math.round(seconds)} ثانية` : `${Math.round(seconds)} s`;
  if (seconds < 3600) return AR ? `${Math.round(seconds / 60)} دقيقة` : `${Math.round(seconds / 60)} min`;
  if (seconds < 86400) return AR ? `${Math.round(seconds / 3600)} ساعة` : `${Math.round(seconds / 3600)} h`;
  const Y = SECOND_Y;
  if (seconds < 90 * Y) return AR ? `${Math.round(seconds / 86400)} يوم` : `${Math.round(seconds / 86400)} jours`;
  if (seconds < 1e4 * Y) return AR ? `${Math.round(seconds / Y)} سنة` : `${Math.round(seconds / Y)} ans`;
  if (seconds < 1e13 * Y) return AR ? `${Math.round(seconds / (100 * Y))} قرن` : `${Math.round(seconds / (100 * Y))} siècles`;
  return AR ? 'أطول من عمر الورشة' : 'plus vieux que l’atelier';
}

/* §4.7 — the share that does not have to trust the road it travelled on. The link carries ciphertext and the
 * workshop carries the word; neither is useful alone, which is what lets the same design go over WhatsApp,
 * by email, or on a USB stick to the bander. */
function sealCard() {
  const AR = lang === 'ar';
  const http = location.protocol.startsWith('http');
  const c = normCode(sealCode);
  const bits = codeBits(c);
  const cryptoOk = haveCrypto();
  // crackSeconds answers in seconds already; dividing again would sell a 4-digit word as doomed.
  const guess = sealCost ? crackSeconds(bits, sealCost) : 0;
  const strength = !cryptoOk
    ? `<span class="chip" style="color:#b00220">${AR ? 'التشفير مرفوض فهاد السياق — حلّ التطبيق على https' : 'Chiffrement refusé ici — ouvrez l’app en https'}</span>`
    : bits <= 0
      ? `<span class="chip">${AR ? `كتب كلمة السر ( ${MIN_CODE} خروف على الأقل)` : `Saisissez le code ( ${MIN_CODE} caractères min.)`}</span>`
      : `<span class="chip" style="color:${bits < 40 ? '#b00220' : bits < 60 ? '#a4562a' : '#1c7c54'}">${
        AR
          ? `قوة الكلمة: ${bits} بت · آلة كتكمّل كلشي فـ${sealSpan(guess)}`
          : `Force : ${bits} bits · recherche exhaustive en ${sealSpan(guess)}`}</span>`;
  return `<div class="card noprint">
    <h3>${AR ? 'مشاركة مقفّرة' : 'Partage scellé'}</h3>
    <p class="mut" style="margin:2px 0 6px">${AR
      ? 'الرابط ولا الملف كيمشيو بحال هما، ولكن مافيهمش شي حاجة تقرا: لا القياسات، لا الأثمنة، لا هووية الزبون. اللي عندو الكلمة وحدها كيقدر يفتح.'
      : 'Le lien et le fichier voyagent comme ils sont — sans rien révéler : ni cotes, ni prix, ni client. Seul le mot de l’atelier ouvre la copie.'}</p>
    <div class="row" style="align-items:flex-end">
      <label class="f" style="flex:1">${AR ? 'كلمة الورشة' : 'Code de l’atelier'}
        <input type="password" data-act="seal-code" value="${esc(sealCode)}" dir="auto" autocomplete="off" spellcheck="false" placeholder="${AR ? 'مثال: دار الزراري ٧' : 'ex. atelier-2026'}">
      </label>
      ${http ? `<button class="btn" data-act="seal-link" ${cryptoOk && bits > 0 ? '' : 'disabled'}>🔒 ${AR ? 'رابط مشفّر' : 'Lien scellé'}</button>` : ''}
      <button class="btn" data-act="seal-file" ${cryptoOk && bits > 0 ? '' : 'disabled'} title="${AR ? 'ملف تقدر تصيفطو ولا تحلّو فالجهاز الآخر' : 'Fichier à envoyer ou à ouvrir sur l’autre poste'}">${AR ? 'ملف ↓' : 'Fichier ↓'}</button>
      <button class="btn" data-act="seal-pick" title="${AR ? 'حلّ ملف مقفّر جاك' : 'Ouvrir un fichier scellé reçu'}">${AR ? '📂' : '📂'}</button>
    </div>
    <div class="row" style="margin-top:6px">${strength}</div>
    ${sealQr ? `<div class="qrblock" style="margin-top:8px">
      ${sealQr.svg
        ? `<div class="qrbox">${sealQr.svg}</div>`
        : `<div class="chip" style="color:#a4562a">${AR
          ? `الرابط المقفر أطول من رمز QR (${sealQr.chars} > 2953) — صيفطو كنص`
          : `Lien scellé plus long qu’un QR (${sealQr.chars} > 2953) — envoyez-le en texte`}</div>`}
      <input type="text" readonly dir="ltr" class="qrurl" value="${esc(sealQr.url)}" onclick="this.select()">
      <div class="row">
        <span class="chip n">${sealQr.chars} car.</span>
        <span class="chip" style="color:#1c7c54">${AR ? 'الكلمة ما داخلاتش فهاد الرابط' : 'Le code n’est pas dans ce lien'}</span>
      </div>
    </div>` : ''}
    ${sealAsk ? `<div class="photopanel" style="margin-top:8px">
      <div class="row">
        <strong>${AR ? 'مشروع وصل مقفّر' : 'Projet reçu scellé'}</strong>
        <span class="chip n">${sealAsk.token.length} car.</span>
      </div>
      <p class="mut" style="margin:0">${AR
        ? 'هذا الرابط/الملف ما كيقول والي وحدو. دخل الكلمة اللي عطاتك الورشة.'
        : 'Ce lien ne dit rien seul : entrez le code que l’atelier vous a donné.'}</p>
      <div class="row">
        <input type="password" data-act="seal-code" value="${esc(sealCode)}" dir="auto" autocomplete="off" spellcheck="false" style="flex:1" placeholder="${AR ? 'كلمة الورشة' : 'Code de l’atelier'}">
        <button class="btn red" data-act="seal-open" ${cryptoOk && bits >= MIN_CODE ? '' : 'disabled'}>${AR ? 'فتح' : 'Ouvrir'}</button>
        <button class="btn" data-act="seal-forget">${AR ? 'خليه' : 'Annuler'}</button>
      </div>
      ${!cryptoOk ? `<span class="chip" style="color:#b00220">${AR ? 'بلا تشفير ما كيناش حلّ' : 'Sans WebCrypto, rien à ouvrir ici'}</span>` : ''}
    </div>` : ''}
  </div>`;
}

function projectsCard() {
  const list = listProjects();
  const AR = lang === 'ar';
  return `<div class="card">
    <h3>${AR ? 'المشاريع المحفوظة' : 'Projets enregistrés'}</h3>
    <input type="text" data-bind="meta.name" value="${state.meta.name}" placeholder="${AR ? 'اسم المشروع' : 'Nom du projet'}">
    <div class="row" style="margin-top:8px">
      <button class="btn red" data-act="save">${AR ? 'حفظ' : 'Enregistrer'}</button>
      <button class="btn" data-act="new">${AR ? 'جديد' : 'Nouveau'}</button>
      <button class="btn" data-act="export-json">JSON ↓</button>
      <button class="btn" data-act="import-json">${AR ? 'استيراد' : 'Importer'}</button>
    </div>
    <div class="row" style="margin-top:8px">
      <button class="btn" data-act="backup-zip" title="${AR ? 'نسخة ZIP فيها المشاريع + الشوّالة + العتاد + الدفتر + الإعدادات' : 'ZIP unique : projets, chutes, ferrures, carnet, réglages'}">${AR ? 'نسخة احتياطية ZIP ↓' : 'Sauvegarde ZIP ↓'}</button>
      <button class="btn" data-act="restore-zip">${AR ? 'استرجاع من ZIP' : 'Restaurer un ZIP'}</button>
      <button class="btn" data-act="seal-toggle" aria-selected="${sealPanel || !!sealAsk}">🔒 ${AR ? 'مقفول' : 'Scellé'}</button>
    </div>
    ${location.protocol.startsWith('http') ? `<div class="row" style="margin-top:8px">
      <button class="btn" data-act="share-link">${AR ? 'نسخ رابط المشاركة' : 'Copier le lien de partage'}</button>
    </div>
    ${shareQr ? `<div class="qrblock">
      ${shareQr.svg
        ? `<div class="qrbox">${shareQr.svg}</div>`
        : `<div class="chip" style="color:#a4562a">${AR
          ? `الرابط أطول من رمز QR (الحدّ 2953 حرفًا) — انسخه والصقه في الجهاز الآخر`
          : `Lien plus long qu’un QR (max 2953 car.) — copiez-le et collez-le sur l’autre appareil`}</div>`}
      <input type="text" readonly dir="ltr" class="qrurl" value="${esc(shareQr.url)}" onclick="this.select()">
      ${shareQr.svg ? `<div class="chip">${AR ? 'صوّر الرمز بهاتفك، أو الصق الرابط في الجهاز الآخر' : 'Scannez le code avec le téléphone, ou collez le lien sur l’autre appareil'}</div>` : ''}
    </div>` : ''}` : ''}
    ${list.length ? `<ul class="rows" style="margin-top:8px">
      ${list.map((r) => `<li class="${r.id === currentId ? 'sel' : ''}">
        <button class="btn" data-act="open" data-v="${r.id}" style="text-align:start">${r.name}<div class="chip">${r.at.slice(0, 10)}</div></button>
        <div class="row" style="gap:4px">
          <button class="mini" data-act="dup" data-v="${r.id}">⧉</button>
          <button class="mini" data-act="del" data-v="${r.id}">×</button>
        </div>
        <span class="chip">${r.data.global.L}×${r.data.global.H}</span>
      </li>`).join('')}</ul>` : `<div class="chip" style="margin-top:8px">${AR ? 'لا مشروع محفوظ بعد.' : 'Aucun projet enregistré.'}</div>`}
  </div>`;
}

/* The room the carcass will stand in. Off by default: most quotes are for a shop fitting where the
 * walls are nobody's business, and a drawn room changes the render and the plan, never the cut list. */
function roomCard() {
  const r = state.room || {};
  const traced = Array.isArray(r.corners) && r.corners.length >= 3;
  const FIELDS = [['L', 'طول الجدار', 'Longueur du mur'], ['D', 'عمق الغرفة', 'Profondeur'],
    ['H', 'إرتفاع السقف', 'Hauteur sous plafond'], ['off', 'البعد عن الجدار', 'Déport au mur'],
    ['wall', 'سماكة الجدار', 'Épaisseur cloison']];
  return `<div class="card">
    <h3>${bi('الغرفة (سم)', 'La pièce (cm)')}</h3>
    <label class="f"><input type="checkbox" data-bind="room.on" ${r.on ? 'checked' : ''}>${bi('أرسم الغرفة حول الدولاب', 'Dessiner la pièce autour')}</label>
    ${r.on ? `<div class="roomedit" style="margin-top:8px">${V.roomEditor(state)}</div>
      <p class="mut" style="margin:2px 0 0">${traced
    ? bi('اسحب أي زاوية؛ الأسهم تحرّكها سنتيمتراً وShift عشرة، و«مستطيل» يرجعها أربعة جدران.',
      'Faites glisser un sommet ; les flèches le déplacent de 1 cm, Maj de 10 ; « Rectangle » revient aux quatre murs.')
    : bi('اسحب الدولاب أو الجدار الأيمن أو الحد الأمامي؛ الأسهم تحرّك سنتيمتراً وShift عشرة.',
      'Faites glisser l’armoire, le mur droit ou le seuil ; les flèches déplacent de 1 cm, Maj de 10.')}</p>
      <div class="row" style="margin-top:6px">
        ${traced
    ? `<button class="btn" data-act="room-add">＋ ${bi('زاوية', 'sommet')}</button>
              ${r.corners.length > 3 ? `<button class="btn" data-act="room-del">− ${bi('زاوية', 'sommet')}</button>` : ''}
              <button class="btn" data-act="room-rect">${bi('مستطيل', 'Rectangle')}</button>`
    : `<button class="btn red" data-act="room-shape">${bi('ارسم الجدران', 'Tracer les murs')}</button>`}
      </div>
      <div class="row" style="margin-top:8px">${FIELDS
    .map(([k, a, f]) => `<label class="f">${bi(a, f)}<input type="number" step="1" min="1" data-bind="room.${k}" value="${r[k]}"${traced && ['L', 'D', 'off'].includes(k) ? ' disabled' : ''}></label>`).join('')}</div>`
      : `<p class="mut" style="margin:6px 0 0">${bi('عند التشغيل: زاوية في التصور ثلاثي الأبعاد وجدار مرسوم في البلاطة.', 'Activée : un angle dans le rendu et un mur sur le plan.')}</p>`}
  </div>`;
}

function aside() {
  const g = state.global;
  return `<aside>
    ${projectsCard()}
    ${sealPanel || sealAsk ? sealCard() : ''}
    <div class="card">
      <h3>${lang === 'ar' ? 'القياسات العامة (سم)' : 'Dimensions (cm)'}</h3>
      <div class="row">
        ${[['L', 'width'], ['H', 'height'], ['P', 'depth'], ['plinth', 'plinth']]
          .map(([k, key]) => `<label class="f">${L(key)}<input type="number" step="1" min="1" data-bind="global.${k}" value="${g[k]}"></label>`).join('')}
      </div>
      <div class="row" style="margin-top:8px">
        <label class="f">${L('doors')}
          <select data-bind="global.doorType">
            ${[['hinged', 'hinged'], ['sliding', 'sliding'], ['none', 'none']].map(([v, k]) => `<option value="${v}" ${g.doorType === v ? 'selected' : ''}>${L(k)}</option>`).join('')}
          </select>
        </label>
        ${g.doorType === 'hinged' ? `<label class="f">${bi('نوع المفصلة', 'Charnières')}
          <select data-bind="global.hingeType">
            ${HINGE_OPTS.map(([v, lab]) => `<option value="${v}" ${g.hingeType === v ? 'selected' : ''}>${lang === 'ar' ? lab[0] : lab[1]}</option>`).join('')}
          </select>
        </label>` : ''}
        <span class="chip">${L('derived')}: ${g.panel} / ${g.back} mm</span>
      </div>
    </div>

    ${roomCard()}

    ${materialsCard()}

    ${libraryCard()}

    <div class="card">
      <h3>${lang === 'ar' ? 'النماذج الجاهزة' : 'Modèles types'}</h3>
      <div class="row">${Object.entries(PRESETS).map(([k, v]) => `<button class="btn" data-act="preset" data-v="${k}">${lang === 'ar' ? v.label[0] : v.label[1]}</button>`).join('')}</div>
    </div>

    ${state.modules.map((m, i) => moduleCard(m, i)).join('')}

    <div class="card">
      <button class="btn" data-act="add-module">+ ${lang === 'ar' ? 'وحدة جديدة' : 'Nouvelle colonne'}</button>
      <button class="btn" data-act="reset">${lang === 'ar' ? 'استرجاع الأصلي' : 'Réinitialiser'}</button>
    </div>
  </aside>`;
}

const MAT_ROLES = [
  ['body', 'mat_body', (b) => b.t >= 15 && b.t <= 19],
  ['door', 'mat_door', (b) => b.t >= 15 && b.t <= 19],
  ['back', 'mat_back', (b) => b.t <= 5],
  ['drawer', 'mat_drawer', (b) => b.t === 15 || b.t === 18],
];

function swatch(look) {
  const L = look;
  /* The shop picks a mirrored plate by the band crossing it, not by its colour: a flat pale chip reads as
   * white mélaminé at this size. Hard stops make the streak, and the grazing tint sits where a real
   * reflection of float glass goes green. */
  const bg = L.kind === 'mirror'
    ? `linear-gradient(118deg,#ffffff 0 9%,${L.base} 9% 33%,${L.vein} 33% 44%,${L.base} 44% 63%,${L.dark} 100%)`
    : L.kind === 'glass'
      /* A pane at counter size cannot be shown by colour — it is nearly white. What sells it as glass is a
       * hard highlight over a cool wash with the green of the arrêture in the low corner, and the chip is
       * kept pale so it never reads as another grey melamine. */
      ? `linear-gradient(122deg,#ffffff 0 14%,${L.base} 14% 40%,${L.vein} 40% 47%,${L.base} 47% 78%,${L.dark} 100%)`
      : L.kind === 'solid'
      ? `linear-gradient(150deg,${L.base},${L.dark})`
      : `repeating-linear-gradient(${L.kind === 'stone' ? '42deg' : '88deg'},${L.base} 0 4px,${L.vein} 4px 5px,${L.base} 5px 9px,${L.dark} 9px 10px)`;
  return `<span class="sw" style="background:${bg};border-color:${L.edge}"></span>`;
}

function materialsCard() {
  const A = lang === 'ar';
  return `<div class="card">
    <h3>${L('materials')}</h3>
    ${MAT_ROLES.map(([role, key, fit]) => {
      const cur = resolveMat(state, null, role);
      const opts = Object.entries(BOARDS).filter(([, b]) => fit(b));
      return `<div class="matrole">
        <div class="matlbl">${L(key)}<span class="chip">${board(cur).t} mm</span></div>
        <div class="swatches">
          ${opts.map(([k, b]) => `<button class="sw-btn ${k === cur ? 'on' : ''}" data-act="mat" data-role="${role}" data-v="${k}"
            title="${A ? b.ar : b.fr} · ${matPrice(state, k)} MAD/m²">${swatch(b.look)}<b>${b.t}</b></button>`).join('')}
        </div>
        <div class="mut matcur">${A ? board(cur).ar : board(cur).fr} · ${matPrice(state, cur)} MAD/m²</div>
      </div>`;
    }).join('')}
  </div>`;
}

const MAT_KIND_LBL = {
  solid: ['ميلامين / لاقه', 'Mélaminé / laqué'],
  wood: ['خشبي', 'Bois'],
  stone: ['حجر / خرسانة', 'Pierre'],
  mirror: ['ميروار', 'Miroir'],
  glass: ['زجاج', 'Verre'],
};

/* A look the preview chip can paint before the board exists: every colour goes through `hexColor`, because
 * these strings are being typed and land inside `style="background:…"`. */
function draftLook(d) {
  const kind = KINDS.includes(d.kind) ? d.kind : 'solid';
  const base = hexColor(d.base) || '#d8c7a4';
  return {
    kind,
    base,
    dark: hexColor(d.dark) || shade(base, -0.16),
    edge: hexColor(d.edge) || shade(base, kind === 'solid' ? -0.09 : 0.12),
    vein: hexColor(d.vein) || shade(base, kind === 'solid' ? -0.2 : -0.34),
    sheen: Number.isFinite(Number(d.sheen)) ? Number(d.sheen) : 0.3,
    freq: d.freq || '0 0',
    oct: d.oct || 1,
  };
}

/* مكتبة المواد · the shop's own boards, and the one place a photograph can become a material.
 * The catalogue in `materials.js` is what Morocco sells out of the box; a shop that buys a panel in a colour
 * we have never seen still has to quote it. `library.js` merges validated entries into the same object every
 * reader already consults, so this card only has to add and remove — the price, the cut list, the nesting,
 * the drawing and the tracer pick the new board up without being told. */
function libraryCard() {
  const AR = lang === 'ar';
  const rows = libraryOf().map((e) => ({ ...e, b: BOARDS[e.id] })).filter((e) => e.b);
  const missing = missingMats(state);
  const d = matDraft || {};
  const full = rows.length >= MAX_CUSTOM;
  return `<div class="card" id="matLib">
    <h3>${AR ? 'مكتبة المواد' : 'Matériaux de l’atelier'}</h3>
    <div class="mut" style="margin-bottom:8px">${AR
      ? 'المواد ديال الورشة، كيقراوهم جميع المشاريع ف هاد الجهاز: التقدير، اللائحة، التقيط، الرسم والتصيير. زيد وحدة جديدة، ولا صوّر لوح العينة.'
      : 'Les planches de l’atelier, partagées entre tous les projets de cet appareil : devis, débit, nesting, plan et rendu. Ajoutez-en une, ou photographiez un échantillon.'}</div>
    ${rows.length ? `<div class="scroll"><table>
      <thead><tr><th></th><th>${AR ? 'المادة' : 'Matière'}</th><th>${AR ? 'الكود' : 'Code'}</th><th class="n">${AR ? 'سمك' : 'Ép.'}</th><th class="n">MAD/m²</th><th class="n">${AR ? 'فالطلب' : 'Ici'}</th><th></th></tr></thead>
      <tbody>${rows.map((e) => {
        const use = usedBy(state, e.id);
        return `<tr>
          <td>${swatch(e.b.look)}</td>
          <td>${esc(AR ? e.b.ar : e.b.fr)}${e.photo ? `<span class="chip">${AR ? 'من صورة' : 'photo'}</span>` : ''}</td>
          <td class="mut">${esc(e.b.code)}</td>
          <td class="n">${e.b.t}</td>
          <td class="n">${e.b.mad}</td>
          <td class="n" ${use ? '' : 'style="opacity:.45"'}>${use || '—'}</td>
          <td><button class="mini" data-act="mat-del" data-v="${e.id}" title="${AR ? 'حيّد' : 'retirer'}">×</button></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : ''}
    ${missing.length ? `<div class="row" style="margin-top:8px"><span class="chip" style="color:#c0392b">⚠ ${AR
      ? `هاد المشروع كيسول ${missing.length} مادة ما موجوداش ف هاد الجهاز: ${missing.map((k) => esc(k)).join(' · ')}`
      : `${missing.length} matière(s) absente(s) de cet appareil : ${missing.map((k) => esc(k)).join(' · ')}`}</span>
      <button class="btn" data-act="mat-import">${AR ? 'استيراد المكتبة' : 'Importer la bibliothèque'}</button></div>` : ''}
    ${libBoot.rejected.length ? `<div class="mut" style="margin-top:6px;color:#c0392b">${AR
      ? `${libBoot.rejected.length} مادة مرفوضة ف هاد الجهاز: ${libBoot.rejected.map((r) => `${esc(r.name || '؟')} (${esc(r.err)})`).join(' · ')}`
      : `${libBoot.rejected.length} entrée(s) refusée(s) au démarrage : ${libBoot.rejected.map((r) => `${esc(r.name || '?')} (${esc(r.err)})`).join(' · ')}`}</div>` : ''}
    <div class="row noprint" style="margin-top:10px">
      <span class="chip">${AR ? `كاطالوغ ${Object.keys(BOARDS).length - USER_KEYS.size}` : `catalogue ${Object.keys(BOARDS).length - USER_KEYS.size}`}</span>
      <span class="chip">${AR ? `ديال الورشة ${rows.length}/${MAX_CUSTOM}` : `atelier ${rows.length}/${MAX_CUSTOM}`}</span>
      <button class="btn" data-act="mat-export">${AR ? 'تصدير JSON' : 'Exporter (JSON)'}</button>
      <button class="btn" data-act="mat-import">${AR ? 'استيراد JSON' : 'Importer (JSON)'}</button>
    </div>
    <div class="matnew" style="margin-top:10px;border-top:1px dashed var(--line);padding-top:10px">
      <div class="row" style="gap:6px">
        <label class="f">${AR ? 'الاسم بالعربية' : 'Nom (ar)'}<input type="text" maxlength="40" data-act="mat-field" data-k="ar" value="${esc(d.ar || '')}" dir="rtl"></label>
        <label class="f">${AR ? 'الاسم بالفرنسية' : 'Nom (fr)'}<input type="text" maxlength="40" data-act="mat-field" data-k="fr" value="${esc(d.fr || '')}"></label>
      </div>
      <div class="row" style="gap:6px">
        <label class="f">${AR ? 'النوع' : 'Type'}<select data-act="mat-field" data-k="kind">
          ${KINDS.map((k) => `<option value="${k}" ${(d.kind || 'solid') === k ? 'selected' : ''}>${AR ? MAT_KIND_LBL[k][0] : MAT_KIND_LBL[k][1]}</option>`).join('')}
        </select></label>
        <label class="f">${AR ? 'السمك mm' : 'Épaisseur'}<input type="number" min="2" max="40" data-act="mat-field" data-k="t" value="${d.t || 18}"></label>
        <label class="f">MAD/m²<input type="number" min="0" data-act="mat-field" data-k="mad" value="${d.mad || ''}"></label>
        <label class="f">${AR ? 'اللون' : 'Couleur'}<input type="color" data-act="mat-field" data-k="base" value="${hexColor(d.base) || '#d8c7a4'}"></label>
        <label class="f">${AR ? 'اللمعان' : 'Brillance'}<input type="range" min="0" max="100" data-act="mat-field" data-k="sheen" value="${Math.round((Number.isFinite(Number(d.sheen)) ? Number(d.sheen) : 0.3) * 100)}"></label>
      </div>
      <div class="row" style="gap:6px;align-items:center;margin-top:6px">
        <span class="sw-hold" id="matPreview">${swatch(draftLook(d))}</span>
        <label class="btn" style="cursor:pointer">${AR ? 'من صورة' : 'Depuis une photo'}
          <input type="file" accept="image/*" data-act="mat-photo" style="display:none"></label>
        ${full ? `<span class="chip" style="color:#c0392b">${AR ? `المكتبة كاملة (${MAX_CUSTOM})` : `bibliothèque pleine (${MAX_CUSTOM})`}</span>` : ''}
      </div>
      ${d.notes ? `<div class="mut" style="margin-top:6px">${d.notes.map((n) => `· ${esc(n)}`).join('<br>')}
        ${AR ? `— ثقة ${d.confidence}` : `— confiance ${d.confidence}`}</div>` : ''}
      <div class="row" style="margin-top:8px">
        <button class="btn" data-act="mat-add" ${full ? 'disabled' : ''}>${AR ? 'زيد فالمكتبة' : 'Ajouter à la bibliothèque'}</button>
        ${Object.keys(d).length ? `<button class="mini" data-act="mat-clear">${AR ? 'مسح' : 'effacer'}</button>` : ''}
      </div>
    </div>
  </div>`;
}

function pickMatFile(file) {
  if (!file || !/^image\//.test(file.type)) {
    flash(lang === 'ar' ? 'خاصك صورة، ماشي ملف آخر.' : 'Choisissez une image.');
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const out = lookFromImage(img);
    if (out.err) {
      flash(lang === 'ar' ? 'ما قدرنا قرو المادة من هاد الصورة.' : out.err);
      return;
    }
    /* The photo fills the *look* and nothing else: a picture cannot carry a price, a thickness or a sheet
     * format, and the kind stays editable, because a pale oak and a pale laqué under a window really do
     * photograph the same. */
    matDraft = { ...(matDraft || {}), kind: out.kind, ...out.look, notes: out.notes, confidence: out.confidence, photo: true };
    render();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    flash(lang === 'ar' ? 'هتالصورة ما تقراتش.' : 'Image illisible');
  };
  img.src = url;
}

function addMatDraft() {
  const AR = lang === 'ar';
  const d = matDraft || {};
  if (!String(d.ar || '').trim() && !String(d.fr || '').trim()) {
    flash(AR ? 'خاصك اسم المادة، بالعربية ولا بالفرنسية.' : 'Donnez un nom à la matière.');
    return;
  }
  const res = applyLibrary([d]);
  if (res.rejected.length) {
    flash(`${AR ? 'المادة مرفوضة: ' : 'Entrée refusée : '}${res.rejected[0].err}`);
    return;
  }
  const saved = writeLibrary(libraryOf());
  if (!saved.ok) flash(AR ? 'تسجلت فالمكتبة ديال هاد الجلسة، ولكن الحفظ فالمتصفح ما مشاش.' : 'Ajoutée pour cette session, mais l’enregistrement du navigateur a échoué.');
  else flash(AR ? `زيدات المادة: ${res.added[0]}` : `Matière ajoutée : ${res.added[0]}`);
  matDraft = null;
  render();
}

function removeMatBoard(key) {
  const AR = lang === 'ar';
  const use = usedBy(state, key);
  if (use) {
    flash(AR ? `هاد المادة مستعملة ${use} مرات ف هاد الطلب — بدّل المادة قبل ما تحيّدها.` : `Utilisée ${use} fois dans ce devis — remplacez-la avant de retirer la planche.`);
    return;
  }
  unapply(key);
  const saved = writeLibrary(libraryOf());
  flash(AR ? (saved.ok ? 'تحيّدت المادة.' : 'تحيّدت، ولكن الحفظ ما مشاش.') : saved.ok ? 'Planche retirée.' : 'Retirée pour cette session, sauvegarde impossible.');
  render();
}

async function importMatLibrary() {
  const AR = lang === 'ar';
  const data = await pickJson();
  const list = Array.isArray(data) ? data : data && Array.isArray(data.materials) ? data.materials : null;
  if (!list) {
    flash(AR ? 'الملف ما فيه شي لائحة مواد.' : 'Ce fichier ne contient pas de liste de matières.');
    return;
  }
  const res = reloadLibrary(list.slice(0, MAX_CUSTOM));
  const saved = writeLibrary(libraryOf());
  flash(AR
    ? `مكتبة: ${res.added.length} مادة، ${res.rejected.length} مرفوضة${saved.ok ? '' : ' (الحفظ ما مشاش)'}`
    : `Bibliothèque : ${res.added.length} planches, ${res.rejected.length} refusées${saved.ok ? '' : ' (sauvegarde impossible)'}`);
  render();
}

function moduleCard(m, i) {
  return `<div class="card">
    <h3>${lang === 'ar' ? 'الوحدة' : 'Colonne'} ${i + 1}
      <button class="mini" data-act="del-module" data-m="${i}" title="supprimer">×</button></h3>
    <div class="row">
      <label class="f">${lang === 'ar' ? 'العرض' : 'Largeur'}<input type="number" data-bind="modules.${i}.w" value="${m.w}"></label>
      <label class="f">${lang === 'ar' ? 'أبواب' : 'Portes'}<input type="number" min="${state.global.doorType === 'sliding' ? 2 : 1}" max="4" data-bind="modules.${i}.doors" value="${m.doors}"></label>
    </div>
    ${state.global.doorType === 'hinged' ? `<div class="row doorctl">
      <label class="f">${L('door_open')}<input type="range" min="0" max="110" step="5" data-bind="modules.${i}.open" value="${m.open || 0}"><span class="chip">${m.open || 0}°</span></label>
      ${m.doors === 1 ? `<label class="f">${L('hinge_side')}<select data-bind="modules.${i}.hingeSide">${[['left', 'left'], ['right', 'right']].map(([v, k]) => `<option value="${v}" ${(m.hingeSide || 'left') === v ? 'selected' : ''}>${L(k)}</option>`).join('')}</select></label>` : ''}
      <label class="f">${L('mat_door')}<select data-bind="modules.${i}.mat.door">
        <option value="">${lang === 'ar' ? 'كايلي (العام)' : 'Comme le global'}</option>
        ${Object.entries(BOARDS).filter(([, b]) => b.t >= 15 && b.t <= 19).map(([k, b]) => `<option value="${k}" ${m.mat && m.mat.door === k ? 'selected' : ''}>${lang === 'ar' ? b.ar : b.fr}</option>`).join('')}
      </select></label>
    </div>` : ''}
    <ul class="rows" style="margin-top:8px">
      ${m.rows.map((r, j) => rowLi(i, j, r)).join('')}
    </ul>
    <div class="row" style="margin-top:8px">
      ${Object.keys(TYPE_LABEL).map((ty) => `<button class="mini" data-act="add-row" data-m="${i}" data-v="${ty}" title="${lbl(ty)}">+${lbl(ty).split(' ')[0]}</button>`).join('')}
    </div>
  </div>`;
}

function rowLi(i, j, r) {
  const on = sel.m === i && sel.r === j;
  return `<li class="${on ? 'sel' : ''}" data-act="select" data-m="${i}" data-r="${j}">
    <div>
      <select data-bind="modules.${i}.rows.${j}.type" ${lang === 'ar' ? 'dir=rtl' : ''}>
        ${Object.keys(TYPE_LABEL).map((ty) => `<option value="${ty}" ${r.type === ty ? 'selected' : ''}>${lbl(ty)}</option>`).join('')}
      </select>
      <input type="number" style="width:64px" data-bind="modules.${i}.rows.${j}.h" value="${r.h}">
      ${r.type === 'drawer' ? `<input type="number" style="width:52px" min="1" max="6" data-bind="modules.${i}.rows.${j}.qty" value="${r.qty || 1}">` : ''}
      ${r.type !== 'drawer' && state.view.contents ? `<input type="range" class="fill" min="0" max="100" step="10" title="${L('fill')}" data-bind="modules.${i}.rows.${j}.fill" value="${Math.round((r.fill == null ? 1 : r.fill) * 100)}">` : ''}
    </div>
    <div class="row" style="gap:4px">
      <button class="mini" data-act="up" data-m="${i}" data-r="${j}">↑</button>
      <button class="mini" data-act="down" data-m="${i}" data-r="${j}">↓</button>
    </div>
    <button class="mini" data-act="del-row" data-m="${i}" data-r="${j}">×</button>
  </li>`;
}

function editorTab() {
  const v = state.view;
  return `<div class="canvas">
    <div class="toolbar noprint">
      ${['shelf', 'hanging', 'drawer', 'shoe', 'reserve'].map((ty) => `<button class="btn" data-act="ins" data-v="${ty}">+ ${lbl(ty)}</button>`).join('')}
    </div>
    <div id="axoHost">${V.axo(state, v)}</div>
    <div class="toggles noprint">
      <span class="seg">${[['line', 'q_line'], ['shaded', 'q_shaded'], ['real', 'q_real']]
        .map(([k, key]) => `<button class="mini ${v.quality === k ? 'on' : ''}" data-act="quality" data-v="${k}">${L(key)}</button>`).join('')}</span>
      ${[['base', 'base'], ['doors', 'show_doors'], ['contents', 'contents'], ['dims', 'dims'], ['labels', 'labels']]
        .map(([k, key]) => `<label><input type="checkbox" data-bind="view.${k}" ${v[k] ? 'checked' : ''}>${L(key)}</label>`).join('')}
      <span class="seg">
        <button class="mini" data-act="open-all">${L('open_all')}</button>
        <button class="mini" data-act="close-all">${L('close_all')}</button>
        <button class="mini" data-act="animate" data-v="90">▶ ${L('animate')}</button>
        <button class="mini" data-act="seed" title="${L('seed')}">🎲</button>
      </span>
      <span class="chip">${lang === 'ar' ? 'انقر على أي فراغ فالمحرّر لتعديله' : 'Cliquez un compartiment pour le modifier'}</span>
    </div>
  </div>
  ${selectedCard()}
  ${renderCard()}`;
}

/* What the tracer is allowed to see: the same numbers the cut list bills, nothing invented for the
 * picture. Anything that moves a board or a door makes the finished frame stale. */
function rdSig() {
  const g = state.global;
  const r = state.room || {};
  return [g.L, g.H, g.P, g.panel, g.back, g.plinth, g.doorType, g.hingeType, JSON.stringify(g.mat),
    `${r.on ? `${r.L}/${r.D}/${r.H}/${r.off}/${r.wall}` : 'no-room'}`,
    state.modules.map((m) => `${m.w}/${m.open}/${m.doors}/${JSON.stringify(m.mat || {})}/${m.rows.map((r) => `${r.type}:${r.h}:${r.qty || 1}:${r.depth || ''}:${r.mat || ''}`).join(',')}`).join(';')].join('|');
}

function renderCard() {
  const AR = lang === 'ar';
  const size = RENDER_SIZES[rd.size] || RENDER_SIZES.preview;
  const done = rd3 && rd3.sample >= size.spp;
  const stale = rd3 && rd3.sig && rd3.sig !== rdSig();
  const pct = rd3 ? Math.round(rd3.progress() * 100) : 0;
  /* Only the poster tier pauses with its samples intact, so only there does «تعزيز الدقة» have something
   * to continue: on the other sizes the frame is already finished and a press would just re-render it.
   * A poster stopped halfway is in the same case — its accumulator is still a raw sum, so the press adds
   * light to what the machine already gathered instead of throwing minutes away. */
  const canRefine = rd3 && rd3.live && !rd3.running && !rd3.finished && rd3.sample > 0 && rd3.spp < rd3.cap;
  return `<div class="card" style="margin-top:12px">
    <h3>${AR ? 'تصيير واقعي — تتبع مسار الضوء' : 'Rendu réaliste — tracé de lumière'}</h3>
    <div class="mut">${AR ? 'يعمل محلياً دون إنترنت · نفس التصميم دون أي تعديل' : 'Local, hors ligne · le même plan, sans aucune modification'}</div>
    <div class="row" style="margin-top:10px">
      <span class="seg">${Object.keys(RENDER_SIZES).map((k) => `<button class="mini ${rd.size === k ? 'on' : ''}" data-act="rd-size" data-v="${k}">${AR ? RENDER_SIZES[k].ar : RENDER_SIZES[k].fr}</button>`).join('')}</span>
      <label class="f">${AR ? 'الإضاءة' : 'Lumière'}<select data-act="rd-lamp">
        ${[['studio', 'أتيليه · Studio'], ['day', 'نهار · Jour'], ['night', 'ليلي · Nuit']]
          .map(([k, lab]) => `<option value="${k}" ${rd.lamp === k ? 'selected' : ''}>${AR ? lab.split(' · ')[0] : lab.split(' · ')[1]}</option>`).join('')}
      </select></label>
      <label class="f"><input type="checkbox" data-act="rd-strip" ${rd.strip ? 'checked' : ''}>${AR ? 'إضاءة داخلية' : 'Bandeaux LED'}</label>
      <span class="seg">${[['full', 'كامل · Entier'], ['in', 'داخل · Intérieur']]
        .map(([k, lab]) => `<button class="mini ${rd.frame === k ? 'on' : ''}" data-act="rd-frame" data-v="${k}" title="${AR ? 'تأطير الصورة' : 'Cadrage de l’image'}">${AR ? lab.split(' · ')[0] : lab.split(' · ')[1]}</button>`).join('')}</span>
    </div>
    <div class="row">
      <label class="f" title="${size.w >= 640 ? bi('ملابس واضحة والخلفية ناعمة، بحال تصوير أتيليه', 'Vêtements nets, fond doux, comme en studio') : bi('المسودة كتبقى خام: قرص الفلو كيصغّر من حدّة الصورة', 'La مسودة reste brute : le disque y fait deux pixels')}"><input type="checkbox" data-act="rd-dof" ${size.w >= 640 ? '' : 'disabled'} ${rd.dof ? 'checked' : ''}>${AR ? 'عمق ميداني' : 'Profondeur de champ'}</label>
      <label class="f" title="${size.post ? bi('انتشار ضوء الشرائط على الألواح', 'Le halo des bandeaux sur les panneaux') : bi('كيخدم على الصورة نهائية و4K فقط: المسودة والمعاينة خام', 'À partir de l’image finale : les tailles rapides restent brutes')}"><input type="checkbox" data-act="rd-glow" ${size.post ? '' : 'disabled'} ${rd.glow ? 'checked' : ''}>${AR ? 'توهّج' : 'Halo'}</label>
      <label class="f" title="${size.post ? bi('تنعيم الحبيبات الناتجة عن قلّة العيّنات', 'Lisse le grain dû au faible nombre d’échantillons') : bi('كيخدم على الصورة نهائية و4K فقط: المسودة والمعاينة خام', 'À partir de l’image finale : les tailles rapides restent brutes')}"><input type="checkbox" data-act="rd-smooth" ${size.post ? '' : 'disabled'} ${rd.smooth ? 'checked' : ''}>${AR ? 'تنعيم الحبيبات' : 'Dégrainage'}</label>
    </div>
    <div class="row">
      <label class="f">${AR ? 'الزاوية' : 'Azimut'}<input type="range" min="-52" max="52" step="1" value="${rd.az}" data-act="rd-az"></label>
      <label class="f">${AR ? 'العلوّ' : 'Hauteur'}<input type="range" min="3" max="40" step="1" value="${rd.el}" data-act="rd-el"></label>
      <span class="chip">${AR ? `${size.w}×${size.h} · ${size.spp} عيّنات/بكسل` : `${size.w}×${size.h} · ${size.spp} éch./px`}</span>
    </div>
    <div class="row" style="margin-top:4px">
      <button class="btn red" data-act="rd-run">${AR ? 'تصيير' : 'Lancer'}</button>
      <button class="btn" data-act="rd-stop" ${rd3 && rd3.running ? '' : 'disabled'}>${AR ? 'إيقاف' : 'Arrêter'}</button>
      <button class="btn" data-act="rd-refine" ${canRefine ? '' : 'disabled'} title="${bi('كيكمل العينات على نفس الصورة، بلا إعادة حساب', 'Poursuit les échantillons sur la même image, sans recalculer')}">${AR ? 'تعزيز الدقة' : 'Affiner'}</button>
      <button class="btn" data-act="rd-png" ${rd3 && rd3.sample ? '' : 'disabled'}>PNG ↓</button>
      <span class="chip" id="rdStat">${rdStatText(pct, done, stale)}</span>
    </div>
    <div class="rdwrap"><canvas id="rdCanvas" ${rd3 ? '' : 'class="off"'}></canvas>${rd3 ? '' : `<div class="rdhint">${AR ? 'مافيه صورة بعد — اختار المقاس واضغط «تصيير»' : 'Aucune image — choisissez la taille, puis Lancez'}</div>`}</div>
  </div>`;
}

function rdStatText(pct, done, stale) {
  const AR = lang === 'ar';
  if (!rd3) return AR ? 'ما تصيّر بعد — اضغط «تصيير»' : 'Aucun rendu — lancez le calcul';
  if (stale) return AR ? 'التصميم تبدّل — أعد التصيير' : 'Plan modifié — relancez le rendu';
  // running first: a resumed poster is past its tier target but still tracing, and «Terminé» over a
  // moving bar is the kind of lie that makes a shop press the button again and lose the samples.
  if (rd3.running) return rdRunText(rd3.progress());
  if (rd3.ready) {
    return AR
      ? `جاهز · ${rd3.sample} عيّنات/بكسل — «تعزيز الدقة» كيكمّل`
      : `Net · ${rd3.sample} éch./px — « Affiner » poursuit le calcul`;
  }
  if (done) {
    const sz = RENDER_SIZES[rd.size] || RENDER_SIZES.preview;
    return AR ? `كمّل · ${sz.w}×${sz.h}` : `Terminé · ${sz.w}×${sz.h}`;
  }
  return AR ? `موقوف · ${pct}%` : `Arrêté · ${pct}%`;
}

// render() rebuilds the whole pane, so the canvas node is always a fresh one: hand it back to the
// driver and repaint the accumulator it already holds.
function attachRender() {
  const canvas = document.getElementById('rdCanvas');
  if (!canvas) return;
  if (rd3) {
    /* The node is remembered whether or not a frame exists yet. Waiting for `accum` here is what made a
     * cold «تصيير» invisible: rdRun() attaches, then its own render() throws that node away, so the
     * worker drew every band onto a detached canvas and the pane stayed a 300×150 sliver showing a live
     * percentage — until some unrelated press rendered the card again. A poster is minutes of that. */
    rd3.attach(canvas);
    if (rd3.accum) rd3.paint();
  }
  const bar = document.getElementById('rdStat');
  if (bar && rd3 && rd3.running) rd3.onProgress = rdProgress;
}

function rdProgress(frac) {
  const el = document.getElementById('rdStat');
  if (!el) return;
  /* A run cancelled by a scene change still sends its last state, and that message arrives after the card
   * has said «التصميم تبدّل». Overwriting it with a percentage would advertise work that is no longer
   * happening, so the staleness the cancel was based on is kept in the chip too. */
  const stale = rd3 && rd3.sig && rd3.sig !== rdSig();
  el.textContent = stale ? rdStatText(Math.round(frac * 100), false, true) : rdRunText(frac);
}

/* A 4K frame runs in minutes, so the chip carries the time left as well as the percentage — the
 * number is what tells a shop the machine is working rather than stuck. */
function rdRunText(frac) {
  const AR = lang === 'ar';
  const pct = Math.round(frac * 100);
  const left = rd3 && rd3.eta ? rd3.eta() : 0;
  if (!left) return AR ? `تصيير… ${pct}%` : `Calcul… ${pct}%`;
  const mm = Math.floor(left / 60);
  const time = mm >= 1 ? `${mm}min ${String(left % 60).padStart(2, '0')}s` : `${left}s`;
  return AR ? `تصيير… ${pct}% · باقي ${time}` : `Calcul… ${pct}% · reste ${time}`;
}

/* The worker keeps tracing while the tab is in the background — that is what it is for — but it stops
 * shipping frames to a page nobody is looking at, and paints one the moment the page is back. */
document.addEventListener('visibilitychange', () => {
  if (rd3) rd3.visible(!document.hidden);
});

function rdRun() {
  const size = RENDER_SIZES[rd.size] || RENDER_SIZES.preview;
  if (!rd3) {
    rd3 = createRender({
      WorkerCtor: RenderWorker,
      seed: 7,
      onProgress: rdProgress,
      onDone: () => { const b = document.querySelector('[data-act="rd-stop"]'); if (b) b.disabled = true; render(); },
      // the poster pauses here with its accumulator raw; the pane redraws so «تعزيز الدقة» appears
      onReady: () => render(),
    });
  }
  rd3.stop();
  // The draft is the "is the geometry right" check, so it stays a pinhole: at 420 px the bokeh disc
  // is two pixels wide and reads as fuzz, not as depth. From preview up the lens is opened, and the
  // aperture itself scales with the working distance in cameraFor().
  const sharp = size.w < 640;
  rd3.build(state, { ...state.view, doors: true, contents: state.view.contents !== false, lamp: rd.lamp, strip: rd.strip, frame: rd.frame },
    { az: rd.az, el: rd.el, dof: rd.dof && !sharp ? 0.6 : 0, glow: rd.glow, smooth: rd.smooth }, rd.size);
  rd3.sig = rdSig();
  rd3.attach(document.getElementById('rdCanvas'));
  rd3.run();
  render();
}

function selectedCard() {
  const m = state.modules[sel.m];
  if (!m) return '';
  const r = m.rows[sel.r];
  if (!r) return '';
  const AR = lang === 'ar';
  let drawerCtl = '';
  if (r.type === 'drawer') {
    const L = buildLayout(state);
    const lm = L.mods[sel.m];
    const lr = lm && lm.rows[sel.r];
    const box = lr && drawerBox(L.g, lm, lr, { sideT: board(resolveMat(state, null, 'drawer')).t });
    drawerCtl = `
      <label class="f">${AR ? 'عمق الدرج' : 'Profondeur tiroir'}<input type="number" step="1" min="10" placeholder="${AR ? 'آلي' : 'auto'}" data-bind="modules.${sel.m}.rows.${sel.r}.depth" value="${Number(r.depth) || ''}"></label>
      <label class="f">${AR ? 'قاع الدرج' : 'Fond de tiroir'}<select data-bind="modules.${sel.m}.rows.${sel.r}.bottom">
        <option value="back" ${box && !box.solid ? 'selected' : ''}>${AR ? 'ظهر 3mm فمسار' : 'Fond 3 mm rainuré'}</option>
        <option value="panel" ${box && box.solid ? 'selected' : ''}>${AR ? 'لوح 15mm' : 'Panneau 15 mm'}</option>
      </select></label>
      ${box ? `<div class="mut" style="margin-top:6px">${AR
        ? `اللي غادي يتقصّص: واجهة ${box.fw}×${box.fh} · جوانب ${box.depth}×${box.sideH} · قاع ${box.bottomW}×${box.bottomD} (${box.solid ? 'لوح 15mm' : 'ظهر 3mm'}) — السكة بـ ${box.depth} سم.`
        : `Débit : façade ${box.fw}×${box.fh} · côtés ${box.depth}×${box.sideH} · fond ${box.bottomW}×${box.bottomD} (${box.solid ? 'panneau 15 mm' : 'MDF 3 mm'}) — glisse de ${box.depth} cm.`}</div>` : ''}`;
  }
  /* A shelf can be a pane. The choice belongs to the row and not to a material role because a wardrobe is
   * never glazed through — the shop keeps quoting the carcass in melamine and adds «رف زجاجي 8 mm» to one
   * column — and because an 8 mm board answers no role's thickness filter. Empty means "same board as the
   * module", which is what every row built before this option existed carries. */
  let rowMatCtl = '';
  if (r.type === 'shelf' || r.type === 'shoe') {
    const glasses = Object.entries(BOARDS).filter(([k]) => isGlass(k));
    if (glasses.length) {
      const cur = BOARDS[r.mat] ? r.mat : '';
      rowMatCtl = `
      <label class="f">${AR ? 'لوح الرفّ' : 'Plateau de la rangée'}<select data-bind="modules.${sel.m}.rows.${sel.r}.mat">
        <option value="" ${!cur ? 'selected' : ''}>${AR ? 'كمّل الوحدة' : 'Comme la colonne'}</option>
        ${glasses.map(([k, b]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${AR ? b.ar : b.fr}</option>`).join('')}
      </select></label>
      ${cur ? `<div class="mut" style="margin-top:4px">${AR
        ? `الرفّ كيتقصّص ${board(cur).t} mm، بلا حافة PVC ولا ثقاب دبابيز — التصقيل داخل فالثمن.`
        : `Débité en ${board(cur).t} mm, sans chant PVC ni perçage — poli compris dans le prix.`}</div>` : ''}`;
    }
  }
  return `<div class="card" style="margin-top:12px">
    <h3>${AR ? 'العنصر المحدّد' : 'Élément sélectionné'} — ${lbl(r.type)} (${AR ? 'الوحدة' : 'Col.'} ${sel.m + 1})</h3>
    <div class="row">
      <label class="f">${AR ? 'النوع' : 'Type'}<select data-bind="modules.${sel.m}.rows.${sel.r}.type">${Object.keys(TYPE_LABEL).map((ty) => `<option value="${ty}" ${r.type === ty ? 'selected' : ''}>${lbl(ty)}</option>`).join('')}</select></label>
      <label class="f">${AR ? 'الارتفاع' : 'Hauteur'}<input type="number" data-bind="modules.${sel.m}.rows.${sel.r}.h" value="${r.h}"></label>
      ${r.type === 'drawer' ? `<label class="f">${AR ? 'العدد' : 'Quantité'}<input type="number" min="1" max="6" data-bind="modules.${sel.m}.rows.${sel.r}.qty" value="${r.qty || 1}"></label>` : ''}
      ${rowMatCtl}
      ${drawerCtl}
      <label class="f"><input type="radio" name="flex" data-act="flex" data-m="${sel.m}" data-r="${sel.r}" ${state.flexRow === r.id ? 'checked' : ''}>${AR ? 'عنصر مرن (يمتص الفرق)' : 'Élément flexible'}</label>
    </div>
  </div>`;
}

function sheetTab() {
  const v = state.view;
  const g = state.global;
  // The reference prancha draws the elevation twice — with and without leaves — and signs every
  // view with the scale it prints at. V.SHEET_PAPER is the same band the grid gives each figure.
  const PAPER = V.paperFor(paper);
  const fig = (title, html, mm, tag) =>
    `<div class="fig"${tag ? ` data-fig="${tag}"` : ''}><h4>${title}</h4>${html}<div class="cap">${bi('مقياس', 'Échelle')} 1:${V.scaleOf(mm, V.vbSpan(html))}</div></div>`;
  const frontDoors = V.front(state, { ...v, doors: g.doorType !== 'none' });
  const frontBare = V.front(state, { ...v, doors: false });
  // A-A and B-B: the plan letters every trace the sheet cuts, and each coupe is drawn through it.
  const cuts = V.cutMarks(state.sections);
  const coupes = cuts.map((c) => ({ ...c, svg: V.section(state, c.at, v) }));
  const planView = V.plan(state, { ...v, cuts });
  const axoView = V.axo(state, { ...v, doors: false });
  // One quote for the whole sheet: nesting twelve strategies twice would show as a stall on print.
  // The same plan feeds the advisories, so the sheet and its warnings describe one cutting job.
  const { panels } = cutList(state);
  const plan = nestFor(state, panels, { stock: state.stock });
  const q = quote(state, margin, { plan });
  const avis = advisories(state, { plan });
  const coupeFig = (c) => fig(`${bi('قطع', 'Coupe')} ${c.letter}-${c.letter} · ${c.at} ${bi('سم', 'cm')}`, c.svg, PAPER.coupe);
  // The reference prancha lets the shop letter a third coupe with a « + »: one per column, because
  // two traces through one column draw the same section twice. B and C ride the perspective row the
  // way the reference rides its second CORTE, so a three-coupe sheet stays on three pages instead of
  // spending a fourth on one band; only a fourth coupe falls to its own band.
  const hero = V.heroTracks(PAPER, coupes.length - 1);
  const heroCoupes = coupes.slice(1, 1 + hero.coupes);
  const stripCoupes = coupes.slice(1 + hero.coupes);
  const axoTrack = hero.axo;
  const moreCut = nextCut(state, state.sections);
  const cutCtl = coupes
    .map(
      (c, i) =>
        `<span class="cutctl"><span class="cutname">${bi('مقطع', 'Coupe')} <b>${c.letter}</b></span><input type="number" step="5" value="${c.at}" data-bind="sections.${i}">${coupes.length > 1 ? `<button class="mini x" data-act="cut-del" data-i="${i}" title="${lang === 'ar' ? 'احذف هذا المقطع' : 'Supprimer cette coupe'}">×</button>` : ''}</span>`,
    )
    .join('');
  return `<div class="sheet" style="--elev:${PAPER.elev}mm;--coupe:${PAPER.coupe}mm;--plan:${PAPER.plan}mm;--axo:${axoTrack}mm;--herogap:${hero.gap}px">
    <div class="row" style="justify-content:space-between;margin-bottom:10px">
      <div><strong>${esc(state.meta.name)}</strong> <span class="mut">${g.L}×${g.H}×${g.P} cm</span></div>
      <div class="row noprint">
        ${cutCtl}
        <button class="mini" data-act="cut-add" ${moreCut === null ? 'disabled' : ''} title="${moreCut === null ? bi('كل أعمدة الدولاب مقطوعة', 'toutes les colonnes sont coupées') : `${bi('أضف مقطعا', 'ajouter une coupe')} ${String.fromCharCode(65 + coupes.length)}`}">+</button>
        <span class="seg" title="${lang === 'ar' ? 'ورق الطباعة' : 'Papier d’impression'}">${['a4', 'a3']
          .map((k) => `<button class="mini ${paper === k ? 'on' : ''}" data-act="paper" data-v="${k}">${k.toUpperCase()}</button>`).join('')}</span>
        <button class="btn" data-act="png-axo" title="${lang === 'ar' ? 'صوّر المنظور PNG للواتساب' : 'Enregistrer la perspective en PNG'}">PNG ↓</button>
        <button class="btn" data-act="org">${lang === 'ar' ? 'ترتيب تلقائي' : 'Organiser'}</button>
      </div>
    </div>
    <div class="figrow ortho">
      ${fig(bi('الواجهة بأبواب', 'Vue avec portes'), frontDoors, PAPER.elev)}
      ${fig(bi('الواجهة بلا أبواب', 'Vue sans portes'), frontBare, PAPER.elev)}
      ${coupeFig(coupes[0])}
    </div>
    <div class="figrow mid">
      ${fig(`${bi('مسقط أفقي', 'Plan')} · ${V.fmt(g.P)} ${bi('سم', 'cm')}`, planView, PAPER.plan)}
      <div class="sidecol">
        <div class="fig">
          <h4>${L('warnings')}</h4>
          ${avis.length ? avis.map((a) => `<div class="avis ${a.level === 'info' ? 'info' : ''}">${lang === 'ar' ? a.ar : a.fr}</div>`).join('') : `<div class="mut">${lang === 'ar' ? 'لا تنبيهات — التصميم سليم.' : 'Aucune alerte — projet conforme.'}</div>`}
        </div>
        ${nomenBlock(q)}
      </div>
    </div>
    <div class="figrow hero${coupes[1] ? (hero.coupes > 1 ? ' trio' : '') : ' solo'}">
      ${fig(bi('منظور', 'Perspective'), axoView, axoTrack, 'axo')}
      ${heroCoupes.map(coupeFig).join('')}
      ${titleBlock(q)}
    </div>
    ${stripCoupes.length ? `<div class="figrow strips">${stripCoupes.map(coupeFig).join('')}</div>` : ''}
  </div>`;
}

function titleBlock(q) {
  const c = composition(state);
  const dt = {
    hinged: bi('باب مفصلي', 'porte battante'),
    sliding: bi('باب جرّار', 'porte coulissante'),
    none: bi('بدون باب', 'sans porte'),
  }[c.doorType];
  const dims = `${V.fmt(c.dims.L)} × ${V.fmt(c.dims.P)} × ${V.fmt(c.dims.H)} cm`;
  const comp = [c.leaves ? `${c.leaves} ${dt}` : dt, ...c.rows.map((r) => `${r.qty} ${bi(...(TYPE_LABEL[r.type] || [r.type, r.type]))}`)].join(' · ');
  return `<div class="fig tblock">
    <div><div class="mut">${lang === 'ar' ? 'المشروع' : 'Projet'}</div><strong>${state.meta.name}</strong></div>
    <div><div class="mut">${lang === 'ar' ? 'الزبون' : 'Client'}</div>${esc(state.meta.client) || '—'}</div>
    <div><div class="mut">${bi('القياسات', 'Mesures')}</div><strong>${dims}</strong>${c.dims.plinth ? ` · ${bi('قاعدة', 'socle')} ${V.fmt(c.dims.plinth)}` : ''}</div>
    <div><div class="mut">${lang === 'ar' ? 'المرجع' : 'Réf.'}</div>${esc(state.meta.ref) || '—'}</div>
    <div class="wide"><div class="mut">${bi('التركيب', 'Composition')}</div>${comp}</div>
    <div><div class="mut">${lang === 'ar' ? 'التاريخ' : 'Date'}</div>${state.meta.date}</div>
    <div><div class="mut">${lang === 'ar' ? 'عدد القطع' : 'Pièces'}</div>${q.stats.pieces}</div>
    <div><div class="mut">${lang === 'ar' ? 'السطح' : 'Surface'}</div>${V.fmt(q.stats.m2)} m²</div>
    <div><div class="mut">${lang === 'ar' ? 'الحافة' : 'Chants'}</div>${V.fmt(q.stats.ml)} ml</div>
    <div><div class="mut">${lang === 'ar' ? 'الثمن' : 'Total'}</div>${q.price} MAD</div>
  </div>`;
}

// The reference prancha signs itself with a nomenclature block: whoever opens the sheet at the saw
// reads the material, its thickness and what it costs in plateaux, without switching tabs. Same
// quote object the devis bills, so the two can never disagree.
function nomenBlock(q) {
  const line = (cls, cells) => `<div class="nrow ${cls}">${cells}</div>`;
  // The catalogue name already carries its thickness; the bold column says it once, for the saw.
  const bare = (s) => String(s).replace(/\s*\d+(?:[.,]\d+)?\s*mm\s*$/i, '').trim();
  const body = q.boards
    .map((b) =>
      line('', [
        `<span class="nt">${b.t}<i>mm</i></span>`,
        `<span class="nl">${esc(bare(lang === 'ar' ? b.ar : b.fr))}<i>${b.code}</i></span>`,
        `<span class="nn">${b.count} ${bi('قطعة', 'pc')}</span>`,
        `<span class="nn">${V.fmt(b.m2)} m²</span>`,
        `<span class="nn">${esc(b.qty)}</span>`,
      ].join('')))
    .join('');
  const foot = [
    line('foot', `<span class="nl">${bi('الحافة', 'Chants PVC')}</span><span class="nn">${V.fmt(q.stats.ml)} ml</span>`),
    line('foot', `<span class="nl">${bi('مجموع القطع', 'Total pièces')}</span><span class="nn">${q.stats.pieces}</span><span class="nn">${V.fmt(q.stats.m2)} m²</span>`),
  ].join('');
  return `<div class="fig nomen">
    <h4>${bi('لائحة المواد', 'Nomenclature')}<span class="mut">${bi('حسب اللوح', 'par panneau')}</span></h4>
    ${body}${foot}
  </div>`;
}

function devisCard() {
  const q = quote(state, margin);
  const iv = invoice(q, {
    tvaPct: Number(state.meta.tva) || 0,
    acomptePct: Number(state.meta.acompte) || 0,
    payments: state.meta.payments,
  });
  const m = state.meta;
  const A = (ar, fr) => (lang === 'ar' ? ar : fr);
  const next = nextRef(listProjects(), Number(String(m.date || '').slice(0, 4)) || new Date().getFullYear());
  const dt = { hinged: A('مفصلي', 'battant'), sliding: A('جرّار', 'coulissant'), none: A('بدون باب', 'sans porte') }[state.global.doorType];
  const sum = state.modules
    .map((mo, i) => `${A('وحدة', 'Col.')} ${i + 1}: ${V.fmt(mo.w)}×${V.fmt(state.global.H)} · ${doorCount(state.global, mo)} ${A('باب', 'porte')}`)
    .join(' · ');
  const hwPcs = q.hardware.reduce((s, h) => s + (h.unitLabel === 'ml' ? 0 : h.qty), 0);
  const hwMl = q.hardware.reduce((s, h) => s + (h.unitLabel === 'ml' ? h.qty : 0), 0);
  return `<div class="card devis">
    <div class="dhead">
      <div class="col">
        <div class="brand">${m.shop || A('محلّكم', 'Votre atelier')}</div>
        <input type="text" placeholder="${A('اسم المحل', 'Nom de l’atelier')}" data-bind="meta.shop" value="${esc(m.shop)}">
        <input type="text" placeholder="${A('الهاتف', 'Téléphone')}" data-bind="meta.phone" value="${esc(m.phone)}">
        <input type="text" placeholder="${A('المدينة', 'Ville')}" data-bind="meta.city" value="${esc(m.city)}">
      </div>
      <div class="col">
        <div class="dline"><span>${A('تقدير رقم', 'Devis n°')}</span><input type="text" data-bind="meta.ref" value="${esc(m.ref)}">
          <button class="mini wide noprint" data-act="auto-ref" data-v="${next}" title="${A('ترقيم أوتوماتيكي حسب المحفوظ', 'Numéro suivant selon les devis enregistrés')}">${next}</button></div>
        <div class="dline"><span>${A('التاريخ', 'Date')}</span><input type="date" data-bind="meta.date" value="${esc(m.date)}"></div>
        <div class="dline"><span>${A('الصلاحية', 'Validité')}</span><input type="number" style="width:56px" data-bind="meta.validity" value="${esc(m.validity)}"> ${A('يوم', 'jours')}</div>
      </div>
    </div>
    <div class="dline clrow"><span>${A('الزبون', 'Client')}</span><input class="cl-name" type="text" data-bind="meta.client" value="${esc(m.client)}" list="dlo-clients"
      placeholder="${A('اسم الزبون', 'Nom du client')}">
      <input class="cl-tel" type="text" data-bind="meta.clientPhone" value="${esc(m.clientPhone)}" placeholder="${A('هاتف الزبون', 'Téléphone client')}">
      <input class="cl-city" type="text" data-bind="meta.clientCity" value="${esc(m.clientCity)}" placeholder="${A('المدينة', 'Ville')}">
      <button class="mini wide noprint" data-act="save-client">${A('+ سجّل في الدفتر', '+ Au carnet')}</button></div>
    <datalist id="dlo-clients">${clients.map((c) => `<option value="${esc(c.name)}">${esc([c.phone, c.city].filter(Boolean).join(' · '))}</option>`).join('')}</datalist>
    <div class="dline"><span>${A('المشروع', 'Projet')}</span><input type="text" data-bind="meta.name" value="${esc(m.name)}"></div>
    <div class="mut" style="margin-bottom:8px">${A('الأبعاد', 'Cote')} ${V.fmt(state.global.L)}×${V.fmt(state.global.H)}×${V.fmt(state.global.P)} cm · ${dt} · ${sum}</div>
    <table>
      <thead><tr><th>${A('البند', 'Désignation')}</th><th class="n">${A('الكمية', 'Qté')}</th><th class="n">MAD</th></tr></thead>
      <tbody>
        ${q.boards.map((b) => `<tr><td>${lang === 'ar' ? b.ar : b.fr}</td><td class="n">${b.qty}</td><td class="n">${b.total}</td></tr>`).join('')}
        ${q.edge.lines.map((e) => `<tr><td>${lang === 'ar' ? e.ar : e.fr}</td><td class="n">${V.fmt(e.ml)} ml</td><td class="n">${e.total}</td></tr>`).join('')}
        <tr><td>${A('تجهيزات', 'Quincaillerie')}</td><td class="n">${hwPcs} ${A('قطعة', 'pc')}${hwMl ? ` + ${hwMl} ml` : ''}</td><td class="n">${q.hardware.reduce((s, h) => s + h.total, 0)}</td></tr>
        <tr><td>${A('صناعة وتركيب', 'Fabrication et pose')}</td><td class="n">${q.stats.m2} m²</td><td class="n">${q.labor.total}</td></tr>
      </tbody>
    </table>
    <div class="payblk">
      <div class="row" style="margin:0 0 4px">
        <strong>${A('المدفوعات', 'Paiements')}</strong>
        <button class="mini noprint" data-act="pay-add" title="${A('إضافة دفعة', 'Ajouter un versement')}">+</button>
        ${iv.recorded ? `<span class="chip">${A('مسجّل: ', 'Enregistré : ')}${iv.paid} MAD</span>` : ''}
      </div>
      ${(m.payments || []).length === 0
        ? `<div class="mut">${A('ماكا حتى دفعة مسجّلة.زيد «+» باش تحسب الباقي على قد ما توصل.', 'Aucun versement enregistré. Cliquez sur « + » pour suivre les acomptes au réel.')}</div>`
        : `<div class="scroll"><table class="paytab">
          <thead><tr><th>${A('التاريخ', 'Date')}</th><th>${A('الوسيلة', 'Mode')}</th><th class="n">${A('المبلغ', 'Montant')}</th><th>${A('ملاحظة', 'Référence')}</th><th class="noprint"></th></tr></thead>
          <tbody>${m.payments.map((p, i) => `<tr>
            <td><input type="date" data-bind="meta.payments.${i}.at" value="${esc(p.at)}"></td>
            <td><select data-bind="meta.payments.${i}.mode">${PAY_MODES.map((k) => `<option value="${k}" ${p.mode === k ? 'selected' : ''}>${bi(PAY_LABEL[k][0], PAY_LABEL[k][1])}</option>`).join('')}</select></td>
            <td class="n"><input type="number" style="width:78px" data-bind="meta.payments.${i}.amount" value="${Number(p.amount) || 0}"></td>
            <td><input type="text" data-bind="meta.payments.${i}.note" value="${esc(p.note)}" placeholder="${A('شيك رقم · تحويل', 'n° chèque · virement')}"></td>
            <td class="noprint"><button class="mini" data-act="pay-del" data-v="${i}" title="${A('حذف الدفعة', 'Supprimer')}">×</button></td>
          </tr>`).join('')}</tbody>
        </table></div>`}
    </div>
    <div class="dtot">
      <div>${A('المجموع (قبل الضريبة)', 'Total HT')}<strong>${iv.ht}</strong></div>
      <div><input type="number" style="width:48px;border:none" data-bind="meta.tva" value="${esc(m.tva)}">% TVA<strong>${iv.tva}</strong></div>
      <div class="hi">${A('المجموع النهائي', 'Total TTC')}<strong>${iv.ttc}</strong></div>
      <div><input type="number" style="width:48px;border:none" data-bind="meta.acompte" value="${esc(m.acompte)}">% ${A('دفعة', 'acompte')}<strong>${iv.acompte}</strong></div>
      ${iv.recorded ? `<div>${A('مدفوع', 'Déjà versé')}<strong>${iv.paid}</strong></div>` : ''}
      <div class="hi2">${A('الباقي', 'Reste à payer')}<strong>${iv.reste}</strong></div>
    </div>
    <div style="margin-top:10px"><span class="mut">${A('ملاحظات للزبون', 'Conditions particulières')}</span>
      <textarea data-bind="meta.notes" placeholder="${A('مثال: التسليم في 15 يومًا، التركيب داخل الدار البيضاء.', 'Ex. livraison 15 jours, pose sur Casablanca.')}">${esc(m.notes)}</textarea></div>
    <div class="dsign">
      <div>${A('توقيع الحرفي', 'Cachet et signature de l’atelier')}</div>
      <div>${A('توقيع الزبون (موافق)', 'Bon pour accord — le client')}</div>
    </div>
    <div class="row noprint" style="margin-top:10px">
      <button class="btn red" data-act="print-devis">${A('طباعة/حفظ التقدير PDF', 'Imprimer / PDF le devis')}</button>
      <button class="btn" data-act="save">${A('سجّل التقدير', 'Enregistrer le devis')}</button>
      <span class="chip">${A('البطاقة وحدها تخرج في الطباعة.', 'Seule cette fiche sort à l’impression.')}</span>
    </div>
  </div>`;
}

// The book is counted off the saved projects, so a name typed on a devis becomes "3 jobs, last
// DEV-2026-011" at the counter without repricing anything.
function clientsCard() {
  const AR = lang === 'ar';
  const A = (ar, fr) => (AR ? ar : fr);
  const list = clients.map((c) => ({ ...c }));
  clientStats(list, listProjects());
  return `<div class="card">
    <h3>${A('دفتر الزبناء', 'Carnet clients')}<span class="chip">${list.length}</span></h3>
    ${list.length ? `<div class="scroll"><table class="booktab">
      <thead><tr><th>${A('الاسم', 'Nom')}</th><th>${A('الهاتف', 'Téléphone')}</th><th>${A('المدينة', 'Ville')}</th><th>${A('الخدمات', 'Chantiers')}</th><th></th></tr></thead>
      <tbody>${list.map((c, i) => `<tr>
        <td><input type="text" data-act="cl-field" data-v="${i}" data-k="name" value="${esc(c.name)}"></td>
        <td><input type="text" style="width:118px" dir="ltr" data-act="cl-field" data-v="${i}" data-k="phone" value="${esc(c.phone)}"></td>
        <td><input type="text" style="width:96px" data-act="cl-field" data-v="${i}" data-k="city" value="${esc(c.city)}"></td>
        <td>${c.jobs ? `<span class="chip">${c.jobs} ${A('مشروع', 'devis')}${c.lastRef ? ` · ${esc(c.lastRef)}` : ''}</span>` : `<span class="mut">${A('جديد', 'Nouveau')}</span>`}</td>
        <td class="row" style="gap:4px">
          <button class="mini" data-act="use-client" data-v="${i}" title="${A('استعمل هاد الزبون فتقدير الحالي', 'Reprendre ce client sur ce devis')}">↩</button>
          <button class="mini" data-act="del-client" data-v="${i}" title="${A('حذف من الدفتر', 'Retirer du carnet')}">×</button>
        </td>
      </tr>`).join('')}</tbody>
    </table></div>` : `<div class="mut">${A('الدفتر خاوي.سجّل الزبون من التقدير بـ«+ سجّل في الدفتر».', 'Le carnet est vide. Enregistrez un client depuis le devis avec « + Au carnet ».')}</div>`}
    <div class="row" style="margin-top:8px">
      <button class="btn" data-act="cl-add">+ ${A('زبون', 'Client')}</button>
      <span class="chip">${A('الدفتر جا فالجهاز وحده، وكيخرج مع نسخة ZIP.', 'Le carnet vit sur cet appareil et part dans la sauvegarde ZIP.')}</span>
    </div>
  </div>`;
}

// The order book, narrowed to what the shop ticked. `weekIds === null` means the whole book.
function weekPicked() {
  const list = listProjects();
  return weekIds ? list.filter((r) => weekIds.includes(r.id)) : list;
}

/* Week on the saw. The figures sit behind a button on purpose: a plan costs one nesting run per
 * devis plus one for the batch — nothing for three jobs, a stall for thirty typed mid-keystroke.
 * The last run stays on screen (greyed when the tick-list moves) so the CSV and the print can only
 * ever describe the table the shop is looking at. */
function weekCard() {
  const A = bi;
  const list = listProjects();
  if (!list.length) {
    return `<div class="card">
      <h3>${A('قص الأسبوع', 'Coupe de la semaine')}</h3>
      <div class="mut">${A('ماكاين حتى مشروع محفوظ. سجّل التقديرات (DEV…) ومن بعد اختار اللي كيتقصو فالأسبوع وحّد.',
        'Aucun projet enregistré. Enregistrez les devis (DEV…), puis cochez ceux de la semaine.')}</div>
    </div>`;
  }
  const ids = weekPicked().map((r) => r.id);
  const stale = !weekOut || weekOut.ids.join('|') !== ids.join('|');
  return `<div class="card">
    <h3>${A('قص الأسبوع', 'Coupe de la semaine')}<span class="chip">${ids.length}/${list.length} ${A('تقدير', 'devis')}</span></h3>
    <div class="wklist">
      ${list.map((r) => {
        const m = (r.data && r.data.meta) || {};
        const on = ids.includes(r.id);
        return `<label class="wkjob${on ? ' on' : ''}">
          <input type="checkbox" data-act="week-toggle" data-v="${r.id}" ${on ? 'checked' : ''}>
          <b>${esc(m.ref || r.name)}</b>
          <span class="mut">${esc(m.client || (on ? '' : r.name))}</span>
          <span class="chip">${r.at.slice(5, 10)}</span>
        </label>`;
      }).join('')}
    </div>
    <div class="row" style="margin-top:8px">
      <button class="mini wide" data-act="week-all">${A('كلشي', 'Tout')}</button>
      <button class="mini wide" data-act="week-none">${A('حتى واحد', 'Aucun')}</button>
      <button class="btn red" data-act="week-run">${A('حسب الأسبوع', 'Calculer')}</button>
      ${weekOut ? `<button class="btn" data-act="week-csv">CSV ↓</button>
      <button class="btn" data-act="week-print">${A('طباعة الورشة', 'Imprimer')}</button>
      <button class="btn" data-act="bench-open" title="${A('شاشة كبيرة على الجدار فوق المنشار', 'Grand écran au mur, au-dessus de la scie')}">🖥 ${A('وضع الورشة', 'Écran d’atelier')}</button>` : ''}
    </div>
    ${!ids.length ? `<div class="mut" style="margin-top:8px">${A('اختار الأقل على تقدير واحد.', 'Cochez au moins un devis.')}</div>`
      : weekOut && stale ? `<div class="chip wkoold" style="margin-top:8px">${A('هاد الأرقام ديال اختيار قديم — عاود حسب.', 'Chiffres périmés : relancez le calcul.')}</div>${weekBody(weekOut.plan, true)}`
        : weekOut ? weekBody(weekOut.plan, false) : ''}
  </div>`;
}

function weekBody(w, dim) {
  const A = bi;
  const t = w.totals;
  const boards = weekSheets(w);
  const good = t.saved > 0;
  return `<div class="wksum${dim ? ' dim' : ''}">
    <div class="wkb"><b>${t.sheets}</b><span>${A('لوح للأسبوع', 'plateaux')}</span></div>
    <div class="wkb"><b>${t.alone}</b><span>${A('لوحدان', 'par job seul')}</span></div>
    <div class="wkb${good ? ' good' : ''}"><b>${t.saved > 0 ? '−' : t.saved < 0 ? '+' : ''}${Math.abs(t.saved)}</b><span>${A('لوح موفّر', 'plateaux évités')}</span></div>
    <div class="wkb${good ? ' good' : ''}"><b>${t.savedMad > 0 ? '' : '−'}${Math.abs(t.savedMad)}</b><span>MAD</span></div>
  </div>
  <div class="scroll"><table class="week">
    <thead><tr><th>${A('المادة', 'Matière')}</th><th>${A('القيس', 'Format')}</th><th class="n">${A('لوح', 'Plaq.')}</th><th class="n">${A('لوحد', 'Seul')}</th><th class="n">${A('موفر', 'Écart')}</th><th class="n">${A('قطع', 'Pièces')}</th><th class="n">${A('تقديرات', 'Jobs')}</th><th class="n">${A('عمّر', 'Rempl.')}</th><th class="n">${A('برّا', 'Hors')}</th></tr></thead>
    <tbody>${w.mats.map((m) => `<tr>
      <td><span class="tagdot" style="background:${board(m.mat).look.base};border-color:${board(m.mat).look.dark}"></span>${esc(m.code)} <span class="mut">${m.t} mm</span></td>
      <td class="n">${m.sheetW}×${m.sheetH}${m.mixed ? ` <span class="chip wkwarn" title="${A('التقديرات ماشي على قس واحد', 'Formats divergents entre devis')}">${A('مختالفة', 'mixte')}</span>` : ''}</td>
      <td class="n">${m.sheets}</td><td class="n">${m.alone}</td>
      <td class="n${m.saved > 0 ? ' good' : ''}">${m.saved > 0 ? `−${m.saved}` : m.saved < 0 ? `+${-m.saved}` : '·'}</td>
      <td class="n">${m.pieces}</td><td class="n">${m.jobs}</td><td class="n">${m.fill}%</td>
      <td class="n${m.overflow.length ? ' bad' : ''}">${m.overflow.length || ''}</td>
    </tr>`).join('')}</tbody>
    <tfoot><tr><td>${A('المجموع', 'Total')}</td><td class="n">${w.grain ? A('مع العرق', 'fil suivi') : A('بلا عرق', 'libre')}</td>
      <td class="n total">${t.sheets}</td><td class="n">${t.alone}</td>
      <td class="n total${good ? ' good' : ''}">${good ? `−${t.saved}` : t.saved < 0 ? `+${-t.saved}` : '·'}</td>
      <td class="n">${t.pieces}</td><td class="n">${t.jobs}</td><td class="n"></td>
      <td class="n${t.overflow ? ' bad' : ''}">${t.overflow || ''}</td></tr></tfoot>
  </table></div>
  <div class="wkboards">
    ${boards.slice(0, 12).map((b) => `<div class="wkbd">
      <div class="wkbh">${A('لوح', 'Plaq.')} ${b.sheet} · ${esc(b.code)}${b.fromRem ? ` · ${A('رفضة', 'chute')}` : ''} <span class="chip">${b.fill}%</span></div>
      <div class="wkps">${b.pieces.slice(0, 14).map((p) => `<span class="wkpu${/⚠/.test(p) ? ' warn' : ''}">${esc(p)}</span>`).join('')}${b.pieces.length > 14 ? `<span class="wkpu more">+${b.pieces.length - 14}</span>` : ''}</div>
    </div>`).join('')}
    ${boards.length > 12 ? `<div class="mut">${A(`و${boards.length - 12} لوح خرين — الطباعة كتخرجهم كلهم.`, `Encore ${boards.length - 12} plateau(x) — la feuille imprimée les liste tous.`)}</div>` : ''}
  </div>
  <div class="chip" style="margin-top:8px">${A('الأسبوع كيحسب الألواح الجديدة وحدها: الرّفضة اللي فالجهاز ماكتقسمش على التقديرات.',
    'La semaine ne compte que les plateaux neufs : le stock de chutes n’est pas partagé entre devis.')}</div>`;
}

/* §4.10 — وضع الورشة: the week on the wall above the saw.
 *
 * A printed board list is a planning document; a bench screen is a *following* one. So this screen shows one
 * panel at a time, drawn to scale in centimetres, big enough to read through sawdust, and remembers which
 * panels are already cut. The ticks are keyed to the plan signature and not to the date: re-run the bench on
 * a week that changed and the old ✓ are dropped rather than pointing at pieces that no longer exist.
 *
 * Nothing here re-packs a board — `benchBoards()` reads the plan `weekPlan()` already made, so the wall and
 * the paper can never disagree about what is on plateau 3.
 */
const BENCH_KEY = 'dawaleeb:bench';
const BENCH_PAL = ['#f2b705', '#3aa76d', '#4a90d9', '#e0715f', '#9b6dd6', '#2fbfbf', '#d6760b', '#7a9c2e'];
let bench = null;
let benchTimer = null;

function benchLoad() {
  try { return JSON.parse(localStorage.getItem(BENCH_KEY)) || null; } catch { return null; }
}

function benchSave() {
  if (!bench) return;
  try { localStorage.setItem(BENCH_KEY, JSON.stringify({ sig: bench.sig, done: bench.done })); } catch (e) { void e; }
}

// The hour is painted with the screen, not only by the timer: a tick re-renders the wall, and a clock that
// resets to `--:--` every time the operator touches a panel is a wall screen that lies for ten seconds.
const benchTime = () => new Date().toTimeString().slice(0, 5);

function benchClock() {
  const el = document.getElementById('benchClock');
  if (el) el.textContent = benchTime();
}

function benchBoardsNow() {
  return benchBoards(weekOut && weekOut.plan);
}

function benchStart() {
  if (!weekOut) {
    flash(bi('حسب الأسبوع أولاً.', 'Lancez d’abord le calcul de la semaine.'));
    return;
  }
  const boards = benchBoardsNow();
  if (!boards.length) {
    flash(bi('لا لوح فالأسبوع.', 'Aucun plateau cette semaine.'));
    return;
  }
  const sig = benchSig(weekOut.plan);
  const saved = benchLoad();
  const done = saved && saved.sig === sig ? saved.done || {} : {};
  const at = boards.findIndex((x) => !done[x.key]);
  bench = { sig, done, i: at < 0 ? 0 : at };
  render();
  benchClock();
  if (!benchTimer) benchTimer = setInterval(benchClock, 10000);
  if (saved && saved.sig !== sig) {
    flash(bi('الأسبوع تبدّل — محيت النقط اللي كانو معلّمين.', 'La semaine a changé : les coches repartent à zéro.'), 9000);
  }
}

function benchStop() {
  bench = null;
  if (benchTimer) { clearInterval(benchTimer); benchTimer = null; }
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => void 0);
  render();
}

function benchGo(d) {
  if (!bench) return;
  const n = benchBoardsNow().length;
  bench.i = Math.max(0, Math.min(n - 1, bench.i + d));
  render();
}

function benchJump(i) {
  if (!bench) return;
  bench.i = Math.max(0, Math.min(benchBoardsNow().length - 1, i));
  render();
}

/* ✓ is the whole gesture of a bench screen: tick the panel and the wall moves to the next one nobody cut. */
function benchToggle() {
  if (!bench) return;
  const boards = benchBoardsNow();
  const b = boards[Math.min(bench.i, boards.length - 1)];
  if (!b) return;
  if (bench.done[b.key]) {
    delete bench.done[b.key];
  } else {
    bench.done[b.key] = 1;
    const next = boards.findIndex((x) => !bench.done[x.key]);
    if (next >= 0) bench.i = next;
  }
  benchSave();
  render();
}

function benchFull() {
  const el = document.querySelector('.bench');
  if (!el) return;
  if (document.fullscreenElement) {
    if (document.exitFullscreen) document.exitFullscreen().catch(() => void 0);
    return;
  }
  const p = el.requestFullscreen && el.requestFullscreen();
  if (p && p.catch) {
    p.catch(() => flash(bi('المتصفح رفض ملء الشاشة — استعمل F11.', 'Plein écran refusé par le navigateur — faites F11.')));
  }
}

/* Drawn in centimetres, so the panel keeps its real proportions and the operator recognises the layout before
 * reading a number. A job badge is drawn only where it fits: a circle over a 12 cm part hides the part. */
function benchSvg(b) {
  const fs = benchFit(b);
  const jobs = benchJobs(b);
  const no = new Map(jobs.map((r, i) => [r.tag, i + 1]));
  const badge = (pc) => {
    const n = no.get(pc.job);
    const r = fs * 0.8;
    if (!n || Math.min(pc.w, pc.h) < r * 3) return '';
    const cx = pc.x + r * 1.4;
    const cy = pc.y + r * 1.4;
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${BENCH_PAL[(n - 1) % BENCH_PAL.length]}" stroke="#101014" stroke-width="0.3"/>`
      + `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" font-size="${(r * 1.3).toFixed(2)}" font-weight="700" fill="#101014">${n}</text>`;
  };
  const cells = b.pieces.map((pc) => {
    const lab = benchLabel(pc, { size: fs });
    const cx = pc.x + pc.w / 2;
    const cy = pc.y + pc.h / 2;
    // direction:ltr because the wall speaks Arabic: without it the bidi run moves the piece number to the
    // end of the line, and «236,4 .1» reads like a cote that ends in a decimal.
    const txt = lab ? `<text class="blab" x="${cx}" y="${cy}"${lab.turn ? ` transform="rotate(${lab.turn} ${cx} ${cy})"` : ''} text-anchor="middle" dominant-baseline="central" font-size="${lab.size.toFixed(2)}" font-weight="600" fill="${b.ink}" stroke="rgba(255,255,255,.7)" stroke-width="${(lab.size * 0.14).toFixed(2)}" style="paint-order:stroke;direction:ltr;unicode-bidi:isolate">${lab.text}</text>` : '';
    return `<g>
      <rect x="${pc.x}" y="${pc.y}" width="${pc.w}" height="${pc.h}" fill="${b.base}" stroke="${pc.broke ? '#ff6b6b' : '#0c0d10'}" stroke-width="${pc.broke ? 0.9 : 0.4}"${pc.broke ? ' stroke-dasharray="3 2"' : ''}/>
      ${badge(pc)}
      ${txt}
    </g>`;
  }).join('');
  const pad = Math.max(9, fs * 2);
  return `<svg class="benchsvg" viewBox="${-pad} ${-pad} ${b.W + pad * 2} ${b.H + pad * 2}" preserveAspectRatio="xMidYMid meet" role="img">
    <rect x="0" y="0" width="${b.W}" height="${b.H}" fill="#22242b" stroke="#8d93a1" stroke-width="0.7"/>
    ${veinMark(b.grainAxis, b.W, b.H)}${cells}
  </svg>`;
}

/* Two bidi guards on one screen, because two layers can get it wrong: render() pins every HTML dimension
 * group with V.guardBidi («280×207» in an RTL paragraph lays out as «207×280» — the panel turned on its
 * side, read as a fact), and the SVG labels carry direction:ltr because markup cannot be injected there. */
function benchView() {
  const A = bi;
  const plan = weekOut.plan;
  const boards = benchBoardsNow();
  const st = benchStats(boards, bench.done);
  const b = boards[Math.min(bench.i, boards.length - 1)];
  const done = !!bench.done[b.key];
  const jobs = benchJobs(b);
  const big = benchBiggest(b);
  const turned = b.pieces.filter((pc) => pc.broke).length;
  return `<div class="bench">
    <div class="benchbar">
      <div class="btitle">${A('وضع الورشة', 'Écran d’atelier')}<span class="bsub">${esc(state.meta.shop || 'Atelier')} · ${plan.totals.jobs} ${A('تقديرات', 'devis')} · ${plan.totals.sheets} ${A('لوح', 'plateaux')}${plan.totals.saved > 0 ? ` · −${plan.totals.saved} ${A('موفّر', 'évités')}` : ''}</span></div>
      <div class="bprog"><b>${st.cut}/${st.total}</b><span>${A('لوح مقصوص', 'coupés')}</span></div>
      <div class="bprog"><b>${st.piecesCut}/${st.pieces}</b><span>${A('قطع', 'pièces')}</span></div>
      ${st.left ? `<div class="bprog left"><b>${st.left}</b><span>${A('باقي', 'restants')}</span></div>`
        : `<div class="bprog fin">${A('الأسبوع كمل', 'Semaine terminée')}</div>`}
      <div class="bspacer"></div>
      <div class="bclock" id="benchClock">${benchTime()}</div>
      <button class="bbtn" data-act="bench-full" title="${A('ملء الشاشة (F)', 'Plein écran (F)')}">⛶</button>
      <button class="bbtn" data-act="bench-close" title="Esc">✕</button>
    </div>
    <div class="benchmain">
      <div class="benchboard">
        <div class="bhead">
          <span class="bnum">${b.n}<i>/${st.total}</i></span>
          <span class="bmat">${esc(b.code)}<i>${b.t} mm</i></span>
          <span class="bdim">${b.W}×${b.H} ${A('سم', 'cm')}</span>
          ${b.rem ? `<span class="btag">${A('رفضة', 'chute')}</span>` : ''}
          <span class="btag">${b.fill}%</span>
          <span class="btag">${b.pieces.length} ${A('قطع', 'pièces')}</span>
          ${done ? `<span class="btag ok">✓ ${A('مقصوص', 'coupé')}</span>` : ''}
        </div>
        ${benchSvg(b)}
        <div class="bleg">
          ${jobs.map((r, i) => `<span class="bjob"><i style="background:${BENCH_PAL[i % BENCH_PAL.length]}"></i>${esc(r.tag)} <b>${r.n}</b></span>`).join('')}
          ${big ? `<span class="bjob">${A('أكبر قطعة', 'plus grande pièce')} <b>${cote(big.w)}×${cote(big.h)}${big.rot ? ' ↻' : ''}</b></span>` : ''}
          ${turned ? `<span class="bjob warn">↻ ${turned} ${A('قطع ضد العرق', 'contre le fil')}</span>` : ''}
        </div>
      </div>
      <div class="benchside">
        <div class="bsidet">${A('الألواح', 'Les plateaux')}</div>
        <div class="btiles">${boards.map((x, i) => `<button class="btile${bench.done[x.key] ? ' done' : ''}${i === bench.i ? ' cur' : ''}" data-act="bench-jump" data-v="${i}">
          <b>${x.sheet}</b><span>${esc(String(x.code).split('-')[0])}</span><i>${x.fill}%</i></button>`).join('')}</div>
        <div class="bmatlist">${st.mats.map((m) => `<div class="bmatrow"><span>${esc(m.code)}</span><b>${m.cut}/${m.total}</b><i>${m.pieces}</i></div>`).join('')}</div>
        ${plan.totals.overflow ? `<div class="bover">⚠ ${plan.totals.overflow} ${A('قطعة برّا القيس — ماكتقصاش من اللوح.', 'pièce(s) plus grande(s) que le plateau — hors plan.')}</div>` : ''}
        <div class="bhint">${A('الأسهم تقّل، Enter كتعلّم اللوح، Esc كتخرج.', 'Flèches : naviguer · Entrée : cocher · Échap : sortir.')}</div>
      </div>
    </div>
    <div class="benchfoot">
      <button class="bbtn nav" data-act="bench-prev">◀</button>
      <button class="bbtn ${done ? 'warnb' : 'okb'}" data-act="bench-done">${done ? A('رجّعها مقصوصة', 'Enlever le ✓') : `✓ ${A('مقصوص', 'Coupé')}`}</button>
      <button class="bbtn nav" data-act="bench-next">▶</button>
      <div class="bspacer"></div>
      <button class="bbtn" data-act="bench-clear">${A('محو التقدّم', 'Repartir à zéro')}</button>
    </div>
  </div>`;
}

/* One label per physical piece, in the order the saw will meet them. */
function labelsCard(rows) {
  const A = bi;
  const pages = labelPages(rows.length);
  const off = rows.filter((r) => !r.sheet).length;
  const broken = rows.filter((r) => r.broke).length;
  const noQr = rows.filter((r) => !r.qr).length;
  return `<div class="card">
    <h3>${A('أستيك القطع · رمز QR', 'Étiquettes pièces · QR')}<span class="chip">${rows.length}</span></h3>
    <div class="row" style="flex-wrap:wrap;gap:5px">
      <span class="chip"><bdi>${pages} × A4</bdi> · ${LABELS_PER_PAGE}/page</span>
      ${off ? `<span class="chip wkwarn">${off} ${A('برّا من اللوح', 'hors plan')}</span>` : ''}
      ${broken ? `<span class="chip wkwarn" title="${A('قطعة مقلّبة ضد عرق اللوح', 'pièce tournées contre le fil')}">${broken} ⚠</span>` : ''}
      ${noQr ? `<span class="chip wkwarn">${A('رمز طويل بزاف', 'QR trop long')}</span>` : ''}
    </div>
    ${rows.length ? `<div class="scroll" style="margin-top:8px"><table class="lbltab">
      <thead><tr><th>#</th><th>${A('القطعة', 'Pièce')}</th><th class="n">${A('القيس', 'Cote')}</th><th>${A('مادة', 'Mat.')}</th><th class="n">${A('لوح', 'Plaq.')}</th><th class="n">${A('من', 'sur')}</th></tr></thead>
      <tbody>${rows.slice(0, 9).map((r) => `<tr>
        <td>${r.id}</td><td>${esc(A(r.ar, r.fr))}${r.rot ? ' ↻' : ''}</td>
        <td class="n">${Math.round(r.w)}×${Math.round(r.h)}×${r.t}</td><td>${esc(r.code)}</td>
        <td class="n">${r.sheet || '—'}</td><td class="n">${r.n}/${r.of}</td>
      </tr>`).join('')}</tbody>
    </table></div>${rows.length > 9 ? `<div class="mut" style="margin-top:4px">${A(`و${rows.length - 9} قطعة — الطباعة كتخرجهم كلهم.`, `Encore ${rows.length - 9} étiquette(s) sur la feuille imprimée.`)}</div>` : ''}`
      : `<div class="mut">${A('لا قطعة للتقصير — قصّ التصميم أولاً.', 'Aucune pièce à étiqueter — lancez d’abord le débit.')}</div>`}
    <div class="row" style="margin-top:8px">
      <button class="btn red" data-act="labels-print" ${rows.length ? '' : 'disabled'}>${A('طباعة الألواح', 'Imprimer la planche')}</button>
      <button class="btn" data-act="labels-csv" ${rows.length ? '' : 'disabled'}>CSV ↓</button>
      <span class="chip">${A('62×40 مم — لصّق على ضهر القطعة.', '62 × 40 mm — collez au dos de la pièce.')}</span>
    </div>
  </div>`;
}

/* What a read sticker can mean, in the words the bench needs. Six of these are the same beep on the phone and
 * a different sentence on the wall: «ok» and «again» are progress, the rest are a problem someone has to see. */
const SCAN_MSG = {
  ok: ['تأكّدت', 'Pièce confirmée'],
  again: ['معّد قبل هاد الأستيك', 'Déjà scannée'],
  seen: ['قراين الأستيك', 'Lue'],
  foreign: ['هاد الرمز ما ماشي من دواليب — ما حسبناوش', 'Code étranger : ce n’est pas une étiquette دواليب'],
  'other-job': ['هاد الأستيك ديال تدفّق آخر', 'Étiquette d’un autre devis'],
  unknown: ['الرمز ديالنا ولكن ما كاينش ف هاد اللائحة — عاود قراو ولا صحّحو يدويًا', 'Étiquette valide, pièce inconnue dans ce débit'],
  invalid: ['الرمز ناقص ولا مخدّش', 'Code tronqué ou illisible'],
};

const SCAN_BY = {
  camera: ['كاميرا', 'caméra'],
  photo: ['صورة', 'photo'],
  qr: ['QR', 'QR'],
  clavier: ['بندقية', 'douchette'],
  manuel: ['يدوي', 'à la main'],
};
const scanBy = (k) => bi((SCAN_BY[k] || ['', ''])[0], (SCAN_BY[k] || [k, k])[1]);

function scanStatus() {
  if (!scan || !scan.last) return '';
  const A = bi;
  const last = scan.last;
  const txt = SCAN_MSG[last.status] || SCAN_MSG.invalid;
  const good = last.status === 'ok' || last.status === 'again';
  const which = last.row
    ? ` · ${esc(A(last.row.ar || last.row.kind, last.row.fr || last.row.kind))} ${Math.round(last.row.w)}×${Math.round(last.row.h)} · ${last.row.n}/${last.row.of}`
    : last.parsed ? ` · ${esc(String(last.parsed.raw || last.parsed.ref).slice(0, 44))}`
      : last.raw ? ` · ${esc(String(last.raw).slice(0, 44))}` : '';
  const hour = new Date(last.at).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'ar-MA', { hour: '2-digit', minute: '2-digit' });
  return `<div class="chip" style="margin-top:6px;color:${good ? '#1c7c4a' : '#a4562a'}">${esc(A(txt[0], txt[1]))}${which} <span class="mut">${esc(hour)} · ${esc(scanBy(last.by))}</span></div>`;
}

/* Counting pieces by scanning them, so the bander and the mounter answer the same question — «شحال راها
 * معّدات؟» — without anyone going back to the office. The camera is the fast path and a scan gun is just a
 * keyboard, so the field is always there: a torn sticker, a printer that missed a row, or a phone whose
 * camera another app is holding all end in the same box. */
function scanCard(rows) {
  const A = bi;
  const prog = scanProgress(state.meta, rows);
  const open = !!(scan && scan.open);
  const next = nextUnscanned(state.meta, rows);
  const sup = scannerSupport();
  const seen = Object.values(ledger(state.meta)).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 5);
  return `<div class="card">
    <h3>${A('مسح أستيك القطع', 'Scanner les étiquettes')}<span class="chip">${prog.done}/${prog.total}</span>${prog.extra ? `<span class="chip wkwarn" title="${A('رموز تقراو وما كاينينش ف هاد التدفّق', 'codes lus mais absents de ce débit')}">${prog.extra} ⚠</span>` : ''}</h3>
    <div class="scanbar" role="img" aria-label="${prog.pct}%"><i style="width:${prog.pct}%"></i></div>
    <div class="mut" style="margin-top:6px">${A(
      'صوّر الأستيك ولا وجّهو للكاميرا: كل قطعة كيتحسب وحدة، والرمز كيتقرا بلا أنترنت وبلا تطبيق خارجي.',
      'Photographiez l’étiquette ou visez-la avec la caméra : chaque pièce compte une fois, lecture hors ligne, sans application externe.'
    )}</div>
    ${rows.length ? `<div class="row" style="margin-top:8px;flex-wrap:wrap;gap:6px">
      ${sup.camera ? `<button class="btn ${open ? '' : 'red'}" data-act="scan-cam">${open ? A('سدّ الكاميرا', 'Couper la caméra') : A('الكاميرا', 'Caméra')}</button>` : ''}
      <label class="f">${A('صورة للأستيك', 'Photo de l’étiquette')}<input type="file" accept="image/*" capture="environment" data-act="scan-file"></label>
      <label class="f">${A('رمز / بندقية', 'Code / douchette')}<input type="text" data-act="scan-type" placeholder="DLW1|…" autocomplete="off" autocapitalize="characters" style="min-width:190px"></label>
      ${next ? `<button class="btn" data-act="scan-next" title="${A('القطعة الجاية ف اللائحة — زدْها يدويًا إلا تخرّب الأستيك', 'Prochaine pièce du plan — à valider à la main si l’étiquette est illisible')}">+ ${A('يدوي', 'Manuel')}</button>` : ''}
      ${prog.done ? `<button class="btn" data-act="scan-clear">${A('صفّر العدّاد', 'Réinitialiser le comptage')}</button>` : ''}
      <button class="btn" data-act="csv-scan">CSV ↓</button>
    </div>` : `<div class="mut">${A('لا قطعة للمسح — قصّ التدفّق أولاً.', 'Aucune pièce à scanner — lancez d’abord le débit.')}</div>`}
    ${open ? `<div class="photopanel">
      <div class="matlbl">${A('وجّه الكاميرا للأستيك وقرّب شوية: القطعة كتتزاد بوحدها بلا ما تنقر.', 'Visez l’étiquette et approchez-vous : la validation se fait seule, sans toucher l’écran.')}</div>
      <div class="scanbox" id="scanbox"></div>
      <div class="chip">${esc(scan && scan.reader
        ? (scan.reader === 'detector' ? A('قارئ النظام', 'lecteur du système') : A('قارئ دواليب', 'lecteur de دواليب'))
        : A('الكاميرا مفتوحة', 'caméra ouverte'))}${scan && scan.cam && scan.cam !== 'live' ? ` · ${esc(scan.cam)}` : ''}</div>
    </div>` : ''}
    ${scanStatus()}
    ${next && !open ? `<div class="chip" style="margin-top:6px">${A('القطعة الجاية', 'Prochaine pièce')} · ${esc(A(next.ar || next.kind, next.fr || next.kind))} ${Math.round(next.w)}×${Math.round(next.h)} · ${next.n}/${next.of} · ${A('لوح', 'pl.')}${next.sheet || '—'}</div>` : ''}
    ${prog.complete ? `<div class="chip" style="margin-top:6px;color:#1c7c4a">${A('كملتي اللائحة — تقدر تطبع الشهادة.', 'Plan entièrement scanné — le compte-rendu est prêt.')}</div>` : ''}
    ${seen.length ? `<div class="scroll" style="margin-top:8px"><table class="lbltab">
      <thead><tr><th>${A('القطعة', 'Pièce')}</th><th>${A('من', 'Par')}</th><th class="n">${A('مرات', 'Fois')}</th><th>${A('الوقت', 'Heure')}</th><th></th></tr></thead>
      <tbody>${seen.map((e) => {
        const p = parseLabelOf(e.raw);
        return `<tr><td>${esc(p ? `${p.kind} ${p.w}×${p.h} · ${p.n}/${p.of}` : String(e.raw || '').slice(0, 30))}</td>
          <td>${esc(scanBy(e.by || 'qr'))}</td><td class="n">${e.n || 1}</td><td class="n">${esc(new Date(e.at).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'ar-MA', { hour: '2-digit', minute: '2-digit' }))}</td>
          <td><button class="btn sm" data-act="scan-forget" data-v="${esc(e.raw || '')}" title="${A('حيد هاد المعدّ', 'Annuler ce pointage')}">×</button></td></tr>`;
      }).join('')}</tbody>
    </table></div>` : ''}
  </div>`;
}

const parseLabelOf = (raw) => {
  const p = parseLabel(String(raw || ''));
  return p && p.ok ? p : null;
};

function mountScan() {
  const box = document.getElementById('scanbox');
  if (!box) {
    if (scan && scan.open) stopScan(true);
    return;
  }
  if (scan && scan.open && scanVideo && scanVideo.parentNode !== box) box.appendChild(scanVideo);
}

function stopScan(quiet) {
  if (scanReader) scanReader.stop();
  scan = scan ? { open: false, last: scan.last, cam: '', reader: '' } : null;
  if (scanVideo) {
    if (scanVideo.srcObject) scanVideo.srcObject = null;
    scanVideo.remove();
  }
  if (!quiet) render();
}

async function startScan() {
  scan = scan || { open: true, last: null };
  scan.open = true;
  if (!scanVideo) {
    scanVideo = document.createElement('video');
    scanVideo.playsInline = true;
    scanVideo.muted = true;
    scanVideo.setAttribute('playsinline', '');
    scanVideo.setAttribute('muted', '');
  }
  mountScan();
  scanReader = scanReader || createScanner({ onText: (text, via) => takeScan(text, via) });
  const ok = await scanReader.start(scanVideo);
  scan.reader = ok ? scanReader.using : '';
  scan.cam = ok ? 'live' : (scanReader.error === 'denied' ? (lang === 'ar' ? 'الكاميرا مرفوضة' : 'accès refusé') : (lang === 'ar' ? 'ما لقيناش كاميرا' : 'aucune caméra'));
  render();
}

/* One read code, one verdict, one render. Duplicated stickers are counted but never double-pointed, and a
 * failure leaves the ledger exactly as it was — a misread must not be able to complete a plan. */
function takeScan(text, by) {
  const res = resolveScan(state.meta, labelRowsNow, text, { by: by || 'qr' });
  scan = scan || { open: false };
  scan.last = { at: new Date().toISOString(), by: by || 'qr', status: res.status, row: res.row || null, parsed: res.parsed || null, raw: res.raw || (res.parsed && res.parsed.raw) || String(text || '') };
  if (res.status === 'foreign' || res.status === 'invalid') flash(bi(SCAN_MSG[res.status][0], SCAN_MSG[res.status][1]));
  else render();
}

/* A photograph of the sticker: the path that asks no permission, and the one that reads a bad print properly
 * — a still frame gets the full corner search, where a live frame only gets the cheap pass. */
function readSticker(file, el) {
  if (!file) return;
  scanReader = scanReader || createScanner({ onText: (text, via) => takeScan(text, via) });
  flash(bi('كنقراو الأستيك…', 'Lecture de l’étiquette…'), 9000);
  scanReader.fromFile(file).then((text) => {
    if (el) el.value = '';
    if (!text) {
      flash(bi('ما قدرناش نقراو الأستيك — قرّب الكاميرا ولا زيد الرمز يدويًا.', 'Étiquette illisible — rapprochez-vous ou saisissez le code.'));
      return;
    }
    takeScan(text, 'photo');
  });
}

/* Bench documents that exist to be printed and nothing else: the sticker sheet and the weekly board
 * list. They mount beside #app, stay hidden on screen, and their body class lets the print sheet keep
 * only the one being printed — so either can be fired from any tab without disturbing the editor. */
function printDoc(id, html) {
  let host = document.getElementById(id);
  if (!host) {
    host = document.createElement('div');
    host.id = id;
    host.className = 'printdoc';
    document.body.appendChild(host);
  }
  // The paper is where a swapped cote gets glued to a wardrobe, so the print hosts are guarded too.
  host.innerHTML = V.guardBidi(html);
  return host;
}

const slug = (s, fb) => String(s || fb || 'dawaleeb').replace(/[^\w.+-]+/g, '-').replace(/^-+|-+$/g, '') || 'dawaleeb';

// Same plan the prod tab is showing, rebuilt for the handler: clicking print has to describe the
// boards on screen, and the label rows are cheap enough to recompute rather than cache.
function currentPlan() {
  const { panels } = cutList(state);
  return nestFor(state, panels, { stock: state.stock });
}

async function exportAxoPng() {
  const raw = V.axo(state, { ...state.view, doors: false });
  /* The picture a client sees is opened on a phone, so it is exported the way a phone reads it: the same
   * ink floor the figure needed on this screen, and a raster sized from the device rather than a fixed 2×
   * that a 430 px handset undersamples. `max` in prepareSvg still caps the long edge for old laptops. */
  const shown = document.querySelector('[data-fig="axo"] svg') || document.querySelector('#axoHost svg');
  const m = shown ? svgInk(shown) : { px: 0, floor: 0 };
  const html = V.guardInk(raw, m.floor);
  const scale = Math.max(2, Math.min(10, Math.round((m.px || 2) * (window.devicePixelRatio || 1) * 2)));
  const prep = prepareSvg(html, { scale });
  if (!prep) {
    flash(bi('المنظور ماخرجش قياس — جرّب ترتيب تلقائي.', 'La perspective n’a pas de cadre — relancez Organiser.'));
    return;
  }
  try {
    const blob = await pngFromSvg(html, { scale });
    saveBlob(blob, `${slug(state.meta.ref || state.meta.name, 'armoire')}-axo.png`);
    flash(bi(`صورة PNG: ${prep.w}×${prep.h} بكسل · ${Math.round(blob.size / 1024)} ك.ب`,
      `PNG : ${prep.w}×${prep.h} px · ${Math.round(blob.size / 1024)} ko`));
  } catch (e) {
    flash(bi(`ما قدرناش نصدّرو الصورة: ${e.message}`, `Rasterisation impossible : ${e.message}`), 12000);
  }
}

function weekRun() {
  const picked = weekPicked();
  if (!picked.length) {
    flash(bi('اختار على الأقل تقدير واحد.', 'Cochez au moins un devis.'));
    return;
  }
  weekOut = { ids: picked.map((r) => r.id), plan: weekPlan(picked, null, { grain: state.global.grain !== false }) };
  const t = weekOut.plan.totals;
  flash(bi(`الأسبوع: ${t.sheets} لوح بدل ${t.alone} — ${t.saved > 0 ? `توفير ${t.saved} لوح ≈ ${t.savedMad} MAD` : t.saved < 0 ? `زيد ${-t.saved} لوح` : 'نفس العدد'}${t.overflow ? ` · ${t.overflow} قطعة برّا القيس` : ''}`,
    `Semaine : ${t.sheets} plateaux contre ${t.alone} — ${t.saved > 0 ? `${t.saved} évités ≈ ${t.savedMad} MAD` : t.saved < 0 ? `${-t.saved} en plus` : 'égal'}${t.overflow ? ` · ${t.overflow} hors-format` : ''}`), 12000);
}

function weekPrint() {
  if (!weekOut) return;
  const w = weekOut.plan;
  const boards = weekSheets(w);
  const date = state.meta.date || new Date().toISOString().slice(0, 10);
  printDoc('printWeek', `<div class="wkdoc">
    <div class="dochead">
      <div><h4>${bi('قص الأسبوع', 'Coupe de la semaine')}</h4>
        <div class="docmeta">${esc(state.meta.shop || 'Atelier')} · ${w.totals.jobs} ${bi('تقدير', 'devis')} · ${w.totals.sheets} ${bi('لوح', 'plateaux')} · ${w.totals.pieces} ${bi('قطعة', 'pièces')}</div></div>
      <div class="docmeta" style="text-align:end">${date}<br>${bi('الورق', 'Papier')} ${paper.toUpperCase()} · ${w.grain ? bi('مع العرق', 'fil suivi') : bi('العرق حر', 'fil libre')}</div>
    </div>
    <table><thead><tr><th>${bi('المادة', 'Matière')}</th><th>${bi('القيس', 'Format')}</th><th class="n">${bi('لوح', 'Plaq.')}</th><th class="n">${bi('لوحدان', 'Seul')}</th><th class="n">${bi('موفر', 'Écart')}</th><th class="n">MAD</th><th class="n">${bi('قطع', 'Pièces')}</th><th class="n">${bi('تقديرات', 'Jobs')}</th><th class="n">${bi('عمّر', 'Rempl.')}</th></tr></thead>
      <tbody>${w.mats.map((m) => `<tr><td>${esc(m.name || m.code)} (${esc(m.code)} · ${m.t} mm)</td><td class="n">${m.sheetW}×${m.sheetH}${m.mixed ? ' *' : ''}</td>
        <td class="n">${m.sheets}</td><td class="n">${m.alone}</td><td class="n">${m.saved > 0 ? `-${m.saved}` : m.saved || ''}</td><td class="n">${m.savedMad || ''}</td>
        <td class="n">${m.pieces}</td><td class="n">${m.jobs}</td><td class="n">${m.fill}%</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>${bi('المجموع', 'Total')}</td><td></td><td class="n">${w.totals.sheets}</td><td class="n">${w.totals.alone}</td>
        <td class="n">${w.totals.saved > 0 ? `-${w.totals.saved}` : w.totals.saved || ''}</td><td class="n">${w.totals.savedMad || ''}</td>
        <td class="n">${w.totals.pieces}</td><td class="n">${w.totals.jobs}</td><td></td></tr></tfoot>
    </table>
    ${w.mats.some((m) => m.mixed) ? `<div class="foot">${bi('* التقديرات ماشي على قيس اللوح وحّد — تحقق من القطع اللي خرجت برّا.', '* Devis sur des formats différents — vérifiez les pièces hors-format.')}</div>` : ''}
    ${w.totals.overflow ? `<div class="foot">${bi(`⚠ ${w.totals.overflow} قطعة أكبر من اللوح: تقسيم أو لصق، ماكتقصاش من اللوح.`, `⚠ ${w.totals.overflow} pièce(s) plus grande(s) que le plateau : à débiter ou coller.`)}</div>` : ''}
    <div class="pagebreak"></div>
    <h4 class="docsub">${bi('لائحة الألواح', 'Plan de découpe par plateau')}</h4>
    ${boards.map((b) => `<div class="bs"><div class="bsh">${bi('لوح', 'Plq.')} ${b.sheet} · ${esc(b.code)}${b.fromRem ? ` · ${bi('رفضة', 'chute')}` : ''} · ${b.fill}%</div>
      <div class="bpl">${b.pieces.map((p, k) => `<span class="bpi">${k + 1}. ${esc(p)}</span>`).join('')}</div></div>`).join('')}
    <div class="foot">${bi('العدد كيحسب الألواح الجديدة وحدها: رفضة الجهاز ماكتقسمش على التقديرات.', 'Seuls les plateaux neufs sont comptés : les chutes de l’atelier ne sont pas partagées entre devis.')}</div>
  </div>`);
  printWeek({ paper });
}

function labelsPrint() {
  const rows = labelRows(state.meta, currentPlan(), { lang });
  if (!rows.length) {
    flash(bi('لا قطعة للتقصير.', 'Aucune pièce à étiqueter.'));
    return;
  }
  const ref = state.meta.ref || state.meta.name;
  printDoc('printLabels', `<div class="labelsdoc">
    <div class="dochead"><div><h4>${esc(ref)} · ${esc(state.meta.client || '')}</h4>
      <div class="docmeta">${rows.length} ${bi('قطعة', 'pièces')} · <bdi>${labelPages(rows.length)} × A4</bdi> · <bdi>${LABELS_PER_PAGE}/page</bdi></div></div>
      <div class="docmeta" style="text-align:end">${state.meta.date || ''}<br>${bi('<bdi>62 × 40</bdi> مم', '<bdi>62 × 40 mm</bdi>')}</div></div>
    ${labelSheetHtml(rows, { lang })}
  </div>`);
  printLabels();
}

/* The three offers price the same drawing: only the grade of what is bought moves. The signature is the
 * whole shape of the money question — cotes, panels, bands, prices, margin — so a tier left on screen
 * after the shop widened the wardrobe by 40 cm is labelled stale instead of quietly staying right. */
function scenSig() {
  const g = state.global;
  return [rdSig(), state.meta.ref || '', state.meta.name || '', g.buySheets !== false, g.hingeType,
    JSON.stringify(g.mat), JSON.stringify(state.edgeTypes || {}), JSON.stringify(state.matPrices || {}),
    JSON.stringify(state.materials || {}), JSON.stringify(state.stock || []), margin].join('#');
}

function scenRun(n) {
  const t0 = Date.now();
  scenOut = { sig: scenSig(), rows: compareScenarios(state, margin, { plan: n }), ms: Date.now() - t0 };
  return scenOut;
}

function scenPrint() {
  const out = scenOut && scenOut.sig === scenSig() ? scenOut : scenRun(currentPlan());
  const rows = out.rows;
  const ref = state.meta.ref || state.meta.name;
  printDoc('printScen', `<div class="scendoc">
    <div class="dochead"><div><h4>${esc(ref)} · ${esc(state.meta.client || '')}</h4>
      <div class="docmeta">${rows.map((r) => `${r.key} · ${bi(r.ar, r.fr)}`).join(' — ')}</div></div>
      <div class="docmeta" style="text-align:end">${state.meta.date || ''}<br>${bi('نفس التصميم، ثلاث فرضات', 'Même plan, trois niveaux')}</div></div>
    ${scenarioHtml(rows, {
      lang,
      foot: bi('الثمن ماشي عليه غير مدة الصلاحية اللي فوق، وما كيشملش التركيب فالدّار إلا تنقال. كل فرضة هي نفس التصميم بنفس القياس: اللي كيتبدّل هو اللوح، الحاف، والمفصلة.',
        `Prix valable ${Number(state.meta.validity) || 15} jours, pose non comprise sauf mention. Chaque niveau reprend le même plan aux mêmes cotes : seul le matériel change — panneau, chant et charnière.`),
    })}
  </div>`);
  printScenario();
}

const SLOT_AR = { body: 'الجناب والألواح', door: 'الأبواب', drawer: 'الدراريج', back: 'الظهر' };

function scenCard(n) {
  const A = bi;
  const have = !!scenOut;
  const stale = have && scenOut.sig !== scenSig();
  const rows = have ? scenOut.rows : null;
  const band = (r) => (r.band ? `${EDGE_LABELS[r.band.door].short} / ${EDGE_LABELS[r.band.panel].short}` : '—');
  const hinge = { std: A('مفصلة عادية', 'charnière standard'), soft: A('غلق هادئ', 'fermeture douce'), wide: A('زاوية 165°', 'angle 165°') };
  return `<div class="card">
    <h3>${A('ثلاث فرضات للثمن (A/B/C)', 'Trois offres de prix (A/B/C)')}
      ${rows ? `<span class="chip">${Math.min(...rows.map((r) => r.price))} – ${Math.max(...rows.map((r) => r.price))} MAD</span>` : ''}
      ${stale ? `<span class="chip wkwarn">${A('الحساب قديم', 'calcul périmé')}</span>` : ''}</h3>
    <div class="mut" style="margin-bottom:8px">${A(
      'نفس التصميم، نفس القياس: كتنقّل غير درجة اللوح، سُمك الحاف، المفصلة، والهامش. B هي لي فرضتيه، A أرخص لوح فكل سماكة، C أغلاه — والألواح لي ما كاينش ما يبدّل ف سماكتها كيبقاو بحالهم.',
      'Le même plan, aux mêmes cotes : seul le grade bouge — panneau, chant, charnière et marge. B est votre configuration, A prend le panneau le moins cher à chaque épaisseur, C le plus cher ; un panneau sans équivalent dans son épaisseur reste tel quel.'
    )}</div>
    <div class="row" style="margin-bottom:6px">
      <button class="btn ${have ? '' : 'red'}" data-act="scen-run">${have ? A('أعد الحساب', 'Recalculer') : A('احسب الفرضات', 'Calculer les trois offres')}</button>
      ${rows ? `<button class="btn" data-act="scen-print">${A('طباعة للزبون', 'Imprimer pour le client')}</button>
        <button class="btn" data-act="scen-csv">CSV ↓</button>` : ''}
      ${have ? `<span class="chip">${scenOut.ms} ms · ${rows.length} × ${A('تقدير', 'devis')}</span>` : ''}
    </div>
    ${rows ? `<div class="scroll"><table class="scen">
      <thead><tr><th>${A('الفرضة', 'Offre')}</th><th>${A('الألواح', 'Panneaux')}</th><th class="n">${A('الحاف', 'Chant')}</th>
        <th>${A('المفصلة', 'Charnière')}</th><th class="n">MAD</th><th class="n">${A('هامش', 'Marge')}</th>
        <th class="n">${A('الثمن', 'Prix client')}</th><th class="n">${A('الفرق', 'Écart')}</th><th class="n">MAD/m²</th><th></th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><b>${r.key}</b> ${A(r.ar, r.fr)}<div class="mut" style="font-size:10px">${A(r.hint.ar, r.hint.fr)}</div></td>
        <td>${r.boards.map((b) => `${A(b.ar, b.fr)} <span class="mut">×${b.sheets}</span>`).join('<br>')}</td>
        <td class="n">${band(r)}</td>
        <td>${hinge[r.hinge] || r.hinge}</td>
        <td class="n">${r.cost}</td>
        <td class="n">${r.margin}%</td>
        <td class="n total">${r.price}</td>
        <td class="n" style="color:${r.delta < 0 ? '#1c7c4a' : r.delta > 0 ? '#a4562a' : 'inherit'}">${r.delta ? `${r.delta > 0 ? '+' : '−'}${Math.abs(r.delta)} (${r.pct > 0 ? '+' : ''}${r.pct}%)` : '—'}</td>
        <td class="n">${r.perM2}</td>
        <td><button class="mini" data-act="scen-apply" data-v="${r.key}" ${r.key === 'B' ? 'disabled' : ''} title="${A('بدّل ألواح وقطع التصميم بهاد الفرضة', 'Appliquer ce niveau au projet')}">${A('اعتمد', 'Appliquer')}</button></td>
      </tr>`).join('')}</tbody>
    </table></div>` : ''}
    ${rows && rows.some((r) => r.kept.length) ? `<div class="mut" style="margin-top:6px">${A('بلا تبديل: ', 'Sans substitut : ')}${rows.filter((r) => r.key !== 'B').map((r) => `${r.key} ${r.kept.map((k) => `${A(SLOT_AR[k.slot], k.slot)} ${k.t}mm`).join(', ')}`).join(' · ')}</div>` : ''}
    ${rows && stale ? `<div class="chip wkwarn" style="margin-top:6px">${A('بدّلتِ التصميم ولا الأسعار بعد الحساب — نقر «أعد الحساب» قبل ما تعطي هاد الورقة.', 'Le projet ou les prix ont bougé après ce calcul — recalculez avant de remettre cette feuille.')}</div>` : ''}
  </div>`;
}

function prodTab() {
  const { panels } = cutList(state);
  const n = nestFor(state, panels, { stock: state.stock });
  const lrows = labelRows(state.meta, n, { lang });
  labelRowsNow = lrows;
  const q = quote(state, margin, { plan: n });
  const sum = nestSummary(n);
  const nextDev = nextRef(listProjects(), Number(String(state.meta.date || '').slice(0, 4)) || new Date().getFullYear());
  return `<div>
    <div class="card">
      <h3>${L('cutlist')} — ${q.stats.pieces} ${lang === 'ar' ? 'قطعة' : 'pièces'} · ${q.stats.m2} m² · ${q.stats.ml} ml</h3>
      <div class="scroll"><table>
        <thead><tr><th>#</th><th>${lang === 'ar' ? 'الاسم' : 'Désignation'}</th><th>${lang === 'ar' ? 'مادة' : 'Mat.'}</th><th class="n">L</th><th class="n">l</th><th class="n">e</th><th class="n">×${lang === 'ar' ? 'عدد' : 'Qté'}</th><th class="n">m²</th><th class="n">ml</th><th class="n">⌀32</th></tr></thead>
        <tbody>${panels.map((pv, i) => `<tr>
          <td>${i + 1}</td><td>${lang === 'ar' ? pv.ar : pv.fr}</td>
          <td><span class="tagdot" style="background:${board(pv.mat).look.base};border-color:${board(pv.mat).look.dark}"></span>${board(pv.mat).code}</td>
          <td class="n">${pv.w}</td><td class="n">${pv.h}</td><td class="n">${pv.t}</td>
          <td class="n">${pv.qty}</td><td class="n">${pv.m2}</td><td class="n">${pv.ml}</td><td class="n">${pv.holes || 0}</td></tr>`).join('')}</tbody>
      </table></div>
      <div class="row noprint" style="margin-top:10px">
        <button class="btn" data-act="csv">CSV ${lang === 'ar' ? 'لائحة' : 'débit'}</button>
        <button class="btn red" data-act="cnc-xml">CNC XML ↓</button>
        <button class="btn" data-act="cnc-pts">CSV ${lang === 'ar' ? 'نقاط الثقب' : 'points de perçage'}</button>
        <button class="btn" data-act="dxf-sheet">DXF ${lang === 'ar' ? 'القص' : 'débit'}</button>
        <button class="btn" data-act="dxf-parts">DXF ${lang === 'ar' ? 'الثقب' : 'perçage'}</button>
        <label class="f"><input type="checkbox" data-act="dense" ${dense ? 'checked' : ''}>${lang === 'ar' ? 'صفوف كل 32mm' : 'Rangs tous les 32 mm'}</label>
        <span class="chip">⌀5 / ⌀35×13 / ⌀10 · ${lang === 'ar' ? 'الأصل = الزاوية الأمامية اليسرى للوجه' : 'origine = angle avant-gauche, face recto'}</span>
      </div>
    </div>

    ${sheetsCard(n)}

    <div class="card">
      <h3>${L('nesting')}</h3>
      <div class="row">${sum.map((s) => `<span class="chip">${s.code} (${s.t}mm · ${s.sheetW}×${s.sheetH}) → <strong>${s.sheets}</strong> ${lang === 'ar' ? 'لوح' : 'plateaux'} · ${lang === 'ar' ? 'الملء' : 'remplissage'} ${s.avgFill}% · ${L('waste')} ${s.waste}%${s.rems ? ` · ♻ ${s.reuseM2} m²` : ''}${s.overflow ? ` · ⚠ ${s.overflow} ${lang === 'ar' ? 'قطع خارجة' : 'hors-format'}` : ''}</span>`).join('')}</div>
      ${Object.values(n).some((v) => v.turns) ? `<div class="row"><span class="chip" style="color:#a4562a">⚠ ${lang === 'ar'
        ? `${Object.values(n).reduce((s, v) => s + v.turns, 0)} قطعة اضطررنا نديرها عرض العرق (انظر الأحمر فاللوح)`
        : `${Object.values(n).reduce((s, v) => s + v.turns, 0)} pièce(s) posée(s) contre le fil (voir les traits rouges)`}</span></div>` : ''}
      <div class="nest">${Object.entries(n).map(([mk, v]) => v.rems.map((sh) => nestSvg(mk, v, sh, 0, 'rem')).join('') + v.sheets.map((sh, i) => nestSvg(mk, v, sh, i)).join('')).join('')}</div>
    </div>

    ${stockCard(n)}

    ${edgeCard(q, panels)}

    <div class="card">
      <h3>${L('quote')}</h3>
      <div class="row" style="margin-bottom:6px">
        <label class="f"><input type="checkbox" data-bind="global.buySheets" ${state.global.buySheets !== false ? 'checked' : ''}>${lang === 'ar' ? 'حساب الألواح كاملة (عدد الألواح فالقص)' : 'Facturer le plateau entier (feuilles débitées)'}</label>
        ${q.bySheet && q.wasteM2 ? `<span class="chip">${lang === 'ar' ? 'فضلات' : 'chutes'} ${q.wasteM2} m²</span>` : ''}
        ${q.reuseM2 ? `<span class="chip">♻ ${lang === 'ar'
          ? `${q.reuseM2} m² من الرفوض · وفّر ${q.savedSheets} ${q.savedSheets === 1 ? 'لوح' : 'ألواح'} · −${q.savedMAD} MAD`
          : `${q.reuseM2} m² pris sur stock · ${q.savedSheets === 1 ? 'plateau évité' : 'plateaux évités'} · −${q.savedMAD} MAD`}</span>` : ''}
      </div>
      <div class="scroll"><table>
        <thead><tr><th>${lang === 'ar' ? 'البند' : 'Désignation'}</th><th class="n">${lang === 'ar' ? 'الكمية' : 'Qté'}</th><th class="n">MAD/${lang === 'ar' ? 'وحدة' : 'u'}</th><th class="n">Total</th></tr></thead>
        <tbody>
          ${q.boards.map((b) => `<tr><td>${lang === 'ar' ? b.ar : b.fr}</td><td class="n">${b.qty}${b.reuseM2 ? ` <span class="mut" dir="ltr">♻ ${b.reuseM2} m²</span>` : ''}</td><td class="n">${b.unit}</td><td class="n">${b.total}</td></tr>`).join('')}
          ${q.edge.lines.map((e) => `<tr><td>${lang === 'ar' ? e.ar : e.fr}</td><td class="n">${V.fmt(e.ml)} ml</td><td class="n">${e.unit}</td><td class="n">${e.total}</td></tr>`).join('')}
          ${q.hardware.map((h) => `<tr><td>${lang === 'ar' ? h.ar : h.fr}</td><td class="n">${h.qty}${h.unitLabel === 'ml' ? ' ml' : ''}</td><td class="n">${h.unit}</td><td class="n">${h.total}</td></tr>`).join('')}
          <tr><td>${lang === 'ar' ? q.labor.ar : q.labor.fr}</td><td class="n">${q.labor.qty}</td><td class="n">${q.labor.unit}</td><td class="n">${q.labor.total}</td></tr>
        </tbody>
        <tfoot>
          <tr><td>${lang === 'ar' ? 'الكلفة' : 'Coût matière'}</td><td></td><td></td><td class="n">${q.cost} MAD</td></tr>
          <tr><td><input type="number" style="width:60px" data-act="margin" value="${margin}"> % ${lang === 'ar' ? 'ربح' : 'marge'}</td><td></td><td></td><td class="n">${q.margin} MAD</td></tr>
          <tr><td class="total">${L('total')} ${lang === 'ar' ? 'للزبون' : 'client'}</td><td></td><td></td><td class="n total">${q.price} MAD</td></tr>
        </tfoot>
      </table></div>
      <div class="row noprint" style="margin-top:10px">
        <input class="w" type="text" placeholder="${lang === 'ar' ? 'اسم الزبون' : 'Client'}" data-bind="meta.client" value="${state.meta.client}">
        <input class="w" type="text" placeholder="${lang === 'ar' ? 'المرجع' : 'Référence'}" data-bind="meta.ref" value="${state.meta.ref}">
        <button class="mini wide" data-act="auto-ref" data-v="${nextDev}" title="${lang === 'ar' ? 'الترقيم التالي' : 'Numéro suivant'}">${nextDev}</button>
        <button class="btn" data-act="print">${lang === 'ar' ? 'طباعة كل الصفحات' : 'Imprimer la planche complète'}</button>
      </div>
    </div>

    <div class="card">
      <h3>${lang === 'ar' ? 'الأسعار (MAD)' : 'Prix (MAD)'}</h3>
      <div class="matlbl">${lang === 'ar' ? 'الألواح (MAD/m²)' : 'Panneaux (MAD/m²)'}</div>
      <div class="row">
        ${Object.entries(BOARDS).map(([k, b]) => `<label class="f price">${swatch(b.look)}<span>${b.code}</span><input type="number" style="width:64px" data-act="matprice" data-v="${k}" value="${matPrice(state, k)}"></label>`).join('')}
      </div>
      <div class="matlbl" style="margin-top:10px">${lang === 'ar' ? 'العتاد والتجهيز' : 'Ferrures et façonnage'}</div>
      <div class="row">
        ${[['edge', 'حافة ml'], ['hinge', 'مفصلة عادية'], ['hingeSoft', 'مفصلة غلق هادئ'], ['hingeWide', 'مفصلة 165°'], ['slideRail', 'سكة جرار م'], ['slideRoller', 'عجلات جرار'], ['handle', 'مقبض'], ['rail', 'أنبوب'], ['foot', 'رجل'], ['labor_m2', 'يد العمل م²']]
          .map(([k, name]) => { const u = unitKey(k); return `<label class="f">${name}<input type="number" data-bind="materials.${k}.${u}" value="${state.materials[k][u]}"></label>`; }).join('')}
      </div>
      <div class="matlbl" style="margin-top:10px">${lang === 'ar' ? 'سكة الدرج حسب الطول (MAD للزوج)' : 'Glisse selon longueur (MAD la paire)'}</div>
      <div class="row">
        ${SLIDE_LENGTHS.map((len) => `<label class="f">${len} cm<input type="number" style="width:64px" data-bind="materials.slide.mad.${len}" value="${state.materials.slide.mad[len] ?? ''}"></label>`).join('')}
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn" data-act="csv-hw">${lang === 'ar' ? 'لائحة العتاد للشراء (CSV)' : 'Liste ferrures à acheter (CSV)'}</button>
        <span class="chip">${q.hardware.reduce((s, h) => s + h.qty, 0)} ${lang === 'ar' ? 'قطعة عتاد' : 'articles'} · ${q.hardware.reduce((s, h) => s + h.total, 0) + q.edge.total + q.labor.total} MAD</span>
      </div>
    </div>
    ${scenCard(n)}
    ${kitCard(q)}
    ${devisCard()}
    ${clientsCard()}
    ${weekCard()}
    ${labelsCard(lrows)}
    ${scanCard(lrows)}
    ${vaultCard()}
  </div>`;
}

function stockCard(n) {
  const AR = lang === 'ar';
  const st = Array.isArray(state.stock) ? state.stock : [];
  const reused = Object.values(n).reduce((s, v) => s + v.reuseM2, 0);
  return `<div class="card">
    <h3>${AR ? 'مخزون الرفوض' : 'Stock de chutes'}</h3>
    <div class="mut" style="margin-bottom:8px">${AR
      ? 'مكتبة الرفوض مشتركة بين جميع المشاريع فهاد الجهاز: شيّب الرفوض اللي كاينين فالورشة، وكل قطعة كتتعمر قبل ما يتحل لوح جديد، بنفس المادة والسمك. '
      : 'La bibliothèque de chutes est commune à tous les projets de cet appareil : déclarez les chutes de l’atelier, une pièce se débite dans une chute avant d’ouvrir un plateau, à matière et épaisseur identiques. '}<strong>${AR ? 'الباقي من التصنيع' : 'Reste après découpe'}: ${st.reduce((s, r) => s + r.qty, 0)} ${AR ? 'رفضة' : 'chutes'} · ${stockArea(st)} m²</strong></div>
    ${st.length ? `<div class="scroll"><table>
      <thead><tr><th>${AR ? 'المادة' : 'Matière'}</th><th class="n">L</th><th class="n">l</th><th class="n">×${AR ? 'عدد' : 'Qté'}</th><th></th></tr></thead>
      <tbody>${st.map((r, i) => `<tr>
        <td><select style="min-width:118px" data-bind="stock.${i}.mat">${Object.entries(BOARDS).map(([k, b]) => `<option value="${k}" ${k === r.mat ? 'selected' : ''}>${b.code}</option>`).join('')}</select></td>
        <td class="n"><input type="number" style="width:70px" data-bind="stock.${i}.w" value="${r.w}"></td>
        <td class="n"><input type="number" style="width:70px" data-bind="stock.${i}.h" value="${r.h}"></td>
        <td class="n"><input type="number" style="width:56px" min="1" max="99" data-bind="stock.${i}.qty" value="${r.qty}"></td>
        <td><button class="btn" data-act="stock-del" data-v="${i}" title="${AR ? 'حذف' : 'Retirer'}">×</button></td>
      </tr>`).join('')}</tbody>
    </table></div>` : ''}
    <div class="row noprint" style="margin-top:10px">
      <button class="btn" data-act="stock-add">${AR ? '+ رفضة' : '+ Chute'}</button>
      <button class="btn" data-act="photo-open">📷 ${AR ? 'قياس بالصورة' : 'Mesurer en photo'}</button>
      <button class="btn" data-act="stock-harvest">${AR ? 'حجز فضلات هاد القص' : 'Réserver les chutes du débit'}</button>
      ${st.length ? `<button class="btn" data-act="stock-clear">${AR ? 'تفريغ المخزون' : 'Vider le stock'}</button>` : ''}
      ${reused ? `<span class="chip">♻ ${AR ? `تعمّرنا ${reused} m² من الرفوض` : `${reused} m² pris sur les chutes`}</span>` : ''}
      ${AR ? '<span class="chip">الحافة PVC كتخلص على القطعة حتى ولو من الرفض</span>' : '<span class="chip">Le chant reste facturé sur une pièce reprise en chute</span>'}
    </div>
    ${photoPanel()}
  </div>`;
}

// The sheet a supplier actually delivers decides the waste, so the atelier states the format
// per board instead of trusting one global 280 × 207. Only the materials this job cuts are listed.
function sheetsCard(n) {
  const AR = lang === 'ar';
  const mats = Object.keys(n);
  const over = state.matSheets || {};
  return `<div class="card">
    <h3>${AR ? 'مقاس اللوح عند المورد' : 'Format du plateau fournisseur'}</h3>
    <div class="row" style="margin-bottom:8px">
      <label class="f"><input type="checkbox" data-bind="global.grain" ${state.global.grain !== false ? 'checked' : ''}>${AR ? 'احترام عرق الخشب (Sens du fil)' : 'Respecter le sens du fil'}</label>
      <span class="chip">${AR
        ? 'الباب عرقه فالفوق-تحت، الرفّ فالعرض: المحوّل كيتختار أحسن اتجاه للوح'
        : 'Porte fil vertical, plateau fil horizontal : le plan choisit le sens qui coûte moins'}</span>
    </div>
    <div class="scroll"><table>
      <thead><tr><th>${AR ? 'المادة' : 'Matière'}</th><th>${AR ? 'النموذج' : 'Format'}</th><th class="n">L</th><th class="n">l</th><th class="n">m²</th><th></th></tr></thead>
      <tbody>${mats.map((mk) => {
        const b = board(mk);
        const cur = sheetOf(mk, over);
        const preset = SHEET_PRESETS.findIndex((s) => s.W === cur.W && s.H === cur.H);
        return `<tr>
          <td><span class="tagdot" style="background:${b.look.base};border-color:${b.look.dark}"></span>${b.code}${isGrained(mk) ? ' · 🪵' : ''}</td>
          <td><select data-act="sheet-preset" data-v="${mk}">
            ${SHEET_PRESETS.map((s, i) => `<option value="${i}" ${i === preset ? 'selected' : ''}>${AR ? s.ar : s.fr}</option>`).join('')}
            ${preset < 0 ? `<option value="-1" selected>${AR ? 'مقاس خاص' : 'Format libre'}</option>` : ''}
          </select></td>
          <td class="n"><input type="number" style="width:70px" min="30" data-bind="matSheets.${mk}.W" value="${cur.W}"></td>
          <td class="n"><input type="number" style="width:70px" min="30" data-bind="matSheets.${mk}.H" value="${cur.H}"></td>
          <td class="n">${V.fmt((cur.W * cur.H) / 10000)}</td>
          <td>${over[mk] ? `<button class="btn" data-act="sheet-reset" data-v="${mk}">${AR ? 'استرجاع' : 'Réinitialiser'}</button>` : `<span class="mut">${AR ? 'القياسي' : 'standard'}</span>`}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
  </div>`;
}

// Which PVC band goes on which piece: the ml are already known from the cut list, and each
// band has its own price, so the choice is visible where it changes the invoice.
function edgeCard(q, panels) {
  const AR = lang === 'ar';
  const stats = q.stats;
  const kinds = Object.keys(stats.mlByKind || {});
  // The cut list already names every piece in both languages; the table borrows those names
  // instead of keeping a second list that falls behind when a new part is added.
  const names = Object.fromEntries(panels.map((pv) => [pv.kind, { ar: pv.ar, fr: pv.fr }]));
  const M = state.materials.edge;
  const priceOf = (ty) => Number(M[EDGE_LABELS[ty].price]) || 0;
  return `<div class="card">
    <h3>${AR ? 'الأحزمة PVC (Chants)' : 'Chants PVC'}</h3>
    <div class="row" style="margin-bottom:8px">
      ${EDGE_TYPES.map((ty) => `<label class="f">${AR ? EDGE_LABELS[ty].ar : EDGE_LABELS[ty].fr}<input type="number" style="width:64px" data-bind="materials.edge.${EDGE_LABELS[ty].price}" value="${M[EDGE_LABELS[ty].price] ?? ''}"></label>`).join('')}
      <span class="chip">${V.fmt(stats.ml)} ml · ${AR ? 'مجموع' : 'total'}</span>
    </div>
    ${kinds.length ? `<div class="scroll"><table>
      <thead><tr><th>${AR ? 'القطعة' : 'Pièce'}</th><th class="n">ml</th><th>${AR ? 'الحزام' : 'Chant'}</th><th class="n">MAD/ml</th><th class="n">Total</th></tr></thead>
      <tbody>${kinds.map((k) => {
        const ty = edgeTypeOf(state, k);
        const ml = stats.mlByKind[k];
        const lab = names[k] || { ar: k, fr: k };
        return `<tr>
          <td>${AR ? lab.ar : lab.fr}</td>
          <td class="n">${ml}</td>
          <td><select data-bind="edgeTypes.${k}" title="${AR ? EDGE_LABELS[ty].ar : EDGE_LABELS[ty].fr}">${EDGE_TYPES.map((ty2) => `<option value="${ty2}" ${ty === ty2 ? 'selected' : ''}>${EDGE_LABELS[ty2].short}</option>`).join('')}</select></td>
          <td class="n">${priceOf(ty)}</td>
          <td class="n">${Math.round(ml * priceOf(ty))}</td>
        </tr>`;
      }).join('')}</tbody>
      <tfoot><tr><td>${AR ? 'الحافة كاملة' : 'Chants'}</td><td class="n">${stats.ml}</td><td></td><td></td><td class="n">${q.edge.total}</td></tr></tfoot>
    </table></div>` : ''}
  </div>`;
}

// The ferrure shelf: what the quote consumes against what the shop already owns.
function kitCard(q) {
  const AR = lang === 'ar';
  const gap = kitGap(q, kit);
  const short = gap.filter((r) => r.gap > 0);
  return `<div class="card">
    <h3>${AR ? 'مخزون العتاد' : 'Stock de ferrures'}</h3>
    <div class="mut" style="margin-bottom:8px">${AR
      ? 'العتاد اللي الورشة شراّتو قبل، مشترك بين جميع المشاريع فهاد الجهاز: التقدير كيقارن الحاجة بالمخزون، وكتنقصو غير من بعد ما تسلم الطلب.'
      : 'Ce que l’atelier possède déjà, partagé entre tous les projets de cet appareil : le devis compare le besoin au stock, et on ne le déduit qu’à la livraison.'}</div>
    ${gap.length ? `<div class="scroll"><table>
      <thead><tr><th>${AR ? 'البند' : 'Article'}</th><th class="n">${AR ? 'الحاجة' : 'Besoin'}</th><th class="n">${AR ? 'المخزون' : 'Stock'}</th><th class="n">${AR ? 'ناقص' : 'À acheter'}</th></tr></thead>
      <tbody>${gap.map((r) => `<tr>
        <td>${AR ? r.ar : r.fr}</td>
        <td class="n">${r.need}${r.unit === 'ml' ? ' ml' : ''}</td>
        <td class="n"><input type="number" style="width:64px" min="0" data-act="kit-set" data-v="${r.key}" value="${r.have}"></td>
        <td class="n" ${r.gap ? 'style="color:#c0392b;font-weight:700"' : ''}>${r.gap || '✓'}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : ''}
    <div class="row noprint" style="margin-top:10px">
      ${short.length ? `<span class="chip" style="color:#c0392b">⚠ ${AR
        ? `ناقص ${short.reduce((s, r) => s + r.gap, 0)} قطعة ف ${short.length} ${AR ? 'أنواع' : 'articles'}`
        : `${short.reduce((s, r) => s + r.gap, 0)} pièces à acheter sur ${short.length} articles`}</span>`
        : `<span class="chip" style="color:var(--ok)">${AR ? 'كل العتاد موجود فالمخزون' : 'Stock suffisant pour ce devis'}</span>`}
      ${Object.keys(kit).length ? `<button class="btn" data-act="kit-deduct">${AR ? 'خصم هاد الطلب من المخزون' : 'Déduire ce devis du stock'}</button>` : ''}
      ${gap.length ? `<button class="btn" data-act="csv-kit">${AR ? 'لائحة الناقص (CSV)' : 'Manquants (CSV)'}</button>` : ''}
    </div>
  </div>`;
}

const PHOTO_ERR = {
  points: ['خاصك 4 نقاط لكل واحد', 'Il faut 4 coins pour chaque feuille'],
  crossed: ['النقاط تقاطعات — نقق بترتيب', 'Les coins se croisent — marquez-les dans l’ordre'],
  tiny: ['المنطقة صغيرة بزاف ف الصورة', 'Zone trop petite dans l’image'],
  flat: ['النقاط كلها ف سطر واحد', 'Les points sont alignés'],
  shape: ['الشكل ما طلعش مستطيل — عاود النقاط', 'Le quadrilatère ne est pas rectangle — reprenez les coins'],
};

/* «المقاس خارج المعقول» has to say which «concret» it means: 300 cm is a board on the flat, a leaning door
 * is refused at 320, and a wardrobe façade is refused below 40 because nobody builds a 40 cm armoire. */
function photoError(r) {
  const AR = lang === 'ar';
  if (r.reason === 'range') {
    const m = MODES[r.mode] || MODES.flat;
    return AR ? `${m.a.ar} × ${m.b.ar}: ${m.min} حتى ${m.max} سم` : `${m.a.fr} × ${m.b.fr} : ${m.min} à ${m.max} cm`;
  }
  const t = PHOTO_ERR[r.reason] || [r.reason, r.reason];
  return t[AR ? 0 : 1];
}

function photoHint(p) {
  const AR = lang === 'ar';
  const sheet = SHEET_SIZES[p.sheet] || SHEET_SIZES.a4;
  if (p.stage === 'ref') return AR ? `نقاط ${sheet.fr.split('·')[0].trim()}: ${p.ref.length}/4` : `coins de la feuille ${sheet.fr.split('·')[0].trim()} : ${p.ref.length}/4`;
  if (p.stage === 'cut') return AR ? `نقاط الرفضة: ${p.cut.length}/4` : `coins de la chute : ${p.cut.length}/4`;
  if (p.res && p.res.ok) {
    const m = MODES[p.res.mode] || MODES.flat;
    const label = AR ? `${m.a.ar} ${V.fmt(p.w)} × ${m.b.ar} ${V.fmt(p.l)} سم` : `${m.a.fr} ${V.fmt(p.w)} × ${m.b.fr} ${V.fmt(p.l)} cm`;
    return p.fit ? `${label} · ${AR ? `تصحيح العدسة ${p.fit.px} px` : `lentille ${p.fit.px} px`}` : label;
  }
  return AR ? 'النقاط ما كافيوش — مسح ونقّق من جديد' : 'coins insuffisants — effacez et reprenez';
}

/* The bow taps come last and are optional: a homography through four corners absorbs any quad, so the only
 * way the shop can show a bent lens is a finger on the edge itself. Tapping it is worth ~1 cm on a phone
 * wide-angle, and the chip says what the correction moved. */
function photoPanel() {
  if (!photo) return '';
  const AR = lang === 'ar';
  const dots = [
    ...photo.ref.map((p, i) => [p, '#c8102e', i + 1]),
    ...photo.cut.map((p, i) => [p, '#1c7c4a', i + 1]),
    ...photo.mids.map((p, i) => [p, '#2a5db0', '↷' + (i + 1)]),
  ];
  const mode = MODES[photo.mode] || MODES.flat;
  const into = mode.into;
  return `<div class="photopanel noprint">
    <div class="matlbl">${AR
      ? `حطّ ورقة ${into === 'project' ? 'A4 حدا الواجهة' : 'حدا الرفضة'} وصوّرهم، ثم نقّط 4 زوايا الورقة و4 زوايا الرفضة.`
      : `Posez une feuille ${into === 'project' ? 'A4 contre la façade' : 'A4 contre la chute'}, photographiez, puis marquez les 4 coins de la feuille et les 4 coins de la chute.`}</div>
    <div class="row">
      <label class="f">${AR ? 'الورقة' : 'Feuille'}<select data-act="photo-sheet">
        ${Object.entries(SHEET_SIZES).map(([k, s]) => `<option value="${k}" ${k === photo.sheet ? 'selected' : ''}>${AR ? s.ar : s.fr}</option>`).join('')}
      </select></label>
      <label class="f">${AR ? 'الوضعية' : 'Position'}<select data-act="photo-mode">
        ${Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${k === photo.mode ? 'selected' : ''}>${AR ? m.ar : m.fr}</option>`).join('')}
      </select></label>
    </div>
    ${photo.src ? `<div class="photoimg" data-act="photo-pt"><img src="${photo.src}" alt="">
      ${dots.map(([p, c, i]) => `<span class="pdot" style="left:${p[0] * 100}%;top:${p[1] * 100}%;background:${c}">${i}</span>`).join('')}</div>
      <div class="chip photohint">${photoHint(photo)}</div>`
      : `<label class="f">${AR ? 'صورة من الكاميرا أو الملف' : 'Photo de la caméra ou du fichier'}<input type="file" accept="image/*" capture="environment" data-act="photo-file"></label>`}
    ${photo.src && photo.stage === 'done' ? `<div class="mut">${AR
      ? 'إلا بان ليك حاف ديال الورقة مقوّس ف الصورة، نقّط وسط الحاف — التصحيح كيعطي سنتيمترات.'
      : 'Si un bord de la feuille paraît courbé, tapez son milieu : la correction vaut des centimètres.'}</div>` : ''}
    ${photo.err ? `<div class="chip" style="color:#a4562a">${esc(photo.err)}</div>` : ''}
    ${photo.mids.length && !photo.fit ? `<div class="chip" style="color:#a4562a">${AR
      ? 'النقطة ما بيناتش تشوّه واضح — حسبنا بلا تصحيح'
      : 'Aucune courbure lisible sur cette pointe — mesure sans correction'}</div>` : ''}
    ${photo.res && photo.res.ok && photo.res.bow ? `<div class="row">
      <span class="chip" style="color:#1c7c54">${AR ? `تصحيح العدسة: ${photo.res.bow}/100 · ${photo.fit ? photo.fit.px : 0} px` : `lentille corrigée : ${photo.res.bow}/100 · ${photo.fit ? photo.fit.px : 0} px`}</span>
      <button class="mini ${photo.fix ? 'on' : ''}" data-act="photo-fix">${AR ? photo.fix ? 'مصحّح' : 'بلا تصحيح' : photo.fix ? 'Corrigée' : 'Sans correction'}</button>
    </div>` : ''}
    ${photo.res && photo.res.ok && photo.res.lowConf ? `<div class="chip" style="color:#a4562a">${AR
      ? `ورقة ${photo.sheet.toUpperCase()} صغيرة ف الصورة — القياس تقريبي، صحّح الأرقام يدويًا ولا قرّب الكاميرا.`
      : `Feuille ${photo.sheet.toUpperCase()} trop petite dans le cadre : mesure approximative — corrigez les chiffres ou rapprochez-vous.`}</div>` : ''}
    ${photo.res && photo.res.ok ? `<div class="row" style="margin-top:6px">
      <label class="f">${AR ? mode.a.ar : mode.a.fr}<input type="number" style="width:70px" data-act="photo-dim" data-k="w" value="${photo.w}"></label>
      <label class="f">${AR ? mode.b.ar : mode.b.fr}<input type="number" style="width:70px" data-act="photo-dim" data-k="l" value="${photo.l}"></label>
      <button class="mini" data-act="photo-flip" title="${AR ? 'بدّل الطول والعرض' : 'Permuter les deux bords'}">⇄</button>
      <label class="f">${AR ? 'المادة' : 'Matière'}<select data-act="photo-mat">${Object.entries(BOARDS).map(([k, b]) => `<option value="${k}" ${k === photo.mat ? 'selected' : ''}>${b.code}</option>`).join('')}</select></label>
      ${into === 'project'
        ? `<button class="btn red" data-act="photo-project">${AR ? '↦ مشروع جديد' : '↦ Nouveau projet'}</button>`
        : `<button class="btn red" data-act="photo-add">${AR ? '+ للمخزون' : '+ Au stock'}</button>`}
    </div>` : ''}
    <div class="row" style="margin-top:6px">
      ${photo.src ? `<button class="btn" data-act="photo-pts">${AR ? 'مسح النقاط' : 'Effacer les points'}</button>` : ''}
      <button class="btn" data-act="photo-cancel">${AR ? 'إغلاق' : 'Fermer'}</button>
    </div>
  </div>`;
}

// The sheet is drawn the way it lies on the table, so the fil gets an arrow outside the
// clamping margin and a piece laid against it keeps a red dashed outline the operator can refuse.
// A sheet with no declared axis (solid board, or the rule switched off) has nothing to point at.
function veinMark(axis, W, H) {
  const c = '#8a6a3a';
  // A sheet is drawn ~1 px per cm, so the rule has to survive at 0.9 stroke and 2-unit heads.
  if (axis === 'w') {
    const y = -1.7;
    return `<g stroke="${c}" fill="${c}" stroke-width="0.9"><path d="M5 ${y}H${W - 5}" fill="none"/>`
      + `<path d="M3.4 ${y}L7.6 ${y - 2}L7.6 ${y + 2}Z" stroke="none"/><path d="M${W - 3.4} ${y}L${W - 7.6} ${y - 2}L${W - 7.6} ${y + 2}Z" stroke="none"/></g>`;
  }
  if (axis !== 'h') return '';
  const x = -1.7;
  return `<g stroke="${c}" fill="${c}" stroke-width="0.9"><path d="M${x} 5V${H - 5}" fill="none"/>`
    + `<path d="M${x} 3.4L${x - 2} 7.6L${x + 2} 7.6Z" stroke="none"/><path d="M${x} ${H - 3.4}L${x - 2} ${H - 7.6}L${x + 2} ${H - 7.6}Z" stroke="none"/></g>`;
}

function nestSvg(mk, v, sh, i, kind) {
  const rem = kind === 'rem' || !!sh.rem;
  const W = rem ? sh.w : v.sheetW;
  const H = rem ? sh.h : v.sheetH;
  const look = board(v.mat || mk).look;
  const cells = sh.pieces
    .map((pc) => `<rect x="${pc.x}" y="${pc.y}" width="${pc.w}" height="${pc.h}" fill="${look.base}" stroke="${pc.broke ? '#d0021b' : look.dark}" stroke-width="${pc.broke ? 1.4 : 0.7}"${pc.broke ? ' stroke-dasharray="4 2"' : ''}/>
      <text x="${pc.x + pc.w / 2}" y="${pc.y + pc.h / 2}" text-anchor="middle" font-size="5" fill="${pc.broke ? '#d0021b' : faceInk(look)}">${pc.broke ? '↻ ' : ''}${pc.w}×${pc.h}</text>`)
    .join('');
  const free = sh.free.map((f) => `<rect x="${f.x}" y="${f.y}" width="${f.w}" height="${f.h}" fill="#f7f7f7" stroke="#bbb" stroke-dasharray="3 3" stroke-width="0.5"/>`).join('');
  const frame = rem ? `<rect x="0" y="0" width="${W}" height="${H}" fill="none" stroke="#8a6a3a" stroke-width="0.9"/>` : '';
  const vein = rem ? '' : veinMark(v.grainAxis, W, H);
  return `<div class="fig"><h4>${v.code || mk} — ${rem
    ? `${lang === 'ar' ? 'رفضة' : 'chute'} ${sh.w}×${sh.h}`
    : `${lang === 'ar' ? 'لوح' : 'pl.'} ${i + 1}`} <span>${sh.fill}%</span></h4>
    <svg viewBox="-4.4 -4.4 ${W + 8.8} ${H + 8.8}" style="width:100%;display:block">${frame}${vein}${free}${cells}</svg></div>`;
}

document.getElementById('app').addEventListener('click', async (e) => {
  const hit = e.target.closest('[data-sel]');
  if (hit) {
    const [a, b] = hit.dataset.sel.split('-').map(Number);
    sel = { m: a, r: b };
    render();
    return;
  }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const i = Number(el.dataset.m);
  const j = Number(el.dataset.r);
  const v = el.dataset.v;
  if (MUTATING.has(act)) snapshot();
  if (act === 'tab') { tab = v; render(); }
  else if (act === 'undo') undo();
  else if (act === 'redo') redo();
  else if (act === 'lang') { lang = lang === 'ar' ? 'fr' : 'ar'; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; writeSettings(); render(); }
  else if (act === 'print') printPage({ paper });
  else if (act === 'print-devis') printDevis();
  else if (act === 'paper') { paper = v === 'a3' ? 'a3' : 'a4'; writeSettings(); render(); }
  else if (act === 'png-axo') await exportAxoPng();
  else if (act === 'rd-run') rdRun();
  else if (act === 'rd-stop') { if (rd3) rd3.stop(); render(); }
  else if (act === 'rd-refine') { if (rd3) rd3.extend(rd3.base); render(); }
  else if (act === 'rd-size') { rd.size = v; writeSettings(); render(); }
  else if (act === 'rd-frame') {
    // Like the camera sliders: the framing is a lens decision, so the picture stays valid and is only
    // marked stale — the shop presses «تصيير» again when it likes the crop.
    rd.frame = v;
    writeSettings();
    render();
    const st = document.getElementById('rdStat');
    if (st && rd3) st.textContent = lang === 'ar' ? 'التأطير تبدّل — أعد التصيير' : 'Cadrage modifié — relancez le rendu';
  }
  else if (act === 'rd-png') {
    /* A poster paused mid-progression is still a raw sum of light — no bloom, no dégrainage. Exporting
     * is the moment the photographic passes run, so the file carries the same finish as a «نهائية». A
     * frame that is still tracing is left alone: the shop wants the picture, not its run cancelled. */
    if (rd3 && rd3.live && !rd3.running && !rd3.finished) rd3.finish();
    if (rd3) rd3.download(`dawaleeb-${slug(state.meta.ref || state.meta.name, 'rendu')}.png`);
  }
  else if (act === 'room-shape') {
    // The four typed walls become four corners, so the first click changes nothing about the room — it
    // only hands its outline to the pointer.
    const room = roomOf(state, buildLayout(state).g);
    if (room) {
      snapshot('room-shape');
      state.room = { ...state.room, corners: [[room.x0, room.zBack], [room.x1, room.zBack], [room.x1, room.zFront], [room.x0, room.zFront]] };
      persist();
      render();
      paintCanvas();
    }
  }
  else if (act === 'room-add') {
    /* A shop pressing «＋ زاوية» wants an alcove, not a point sitting on the wall it came from, so the
     * new corner is dropped on the longest leg and pushed out from the middle of the ring. */
    const room = roomOf(state, buildLayout(state).g);
    if (room && room.poly) {
      snapshot('room-add');
      const pts = room.poly.map((c) => [...c]);
      const cx = pts.reduce((a, c) => a + c[0], 0) / pts.length;
      const cz = pts.reduce((a, c) => a + c[1], 0) / pts.length;
      let li = 0;
      let ll = -1;
      pts.forEach((c, i) => {
        const n = pts[(i + 1) % pts.length];
        const l = Math.hypot(n[0] - c[0], n[1] - c[1]);
        if (l > ll) { ll = l; li = i; }
      });
      const a = pts[li];
      const b = pts[(li + 1) % pts.length];
      const mx = (a[0] + b[0]) / 2;
      const mz = (a[1] + b[1]) / 2;
      const dx = mx - cx;
      const dz = mz - cz;
      const len = Math.hypot(dx, dz) || 1;
      pts.splice(li + 1, 0, [Math.round(mx + (dx / len) * 30), Math.round(mz + (dz / len) * 30)]);
      state.room = { ...state.room, corners: pts };
      persist();
      render();
      paintCanvas();
    }
  }
  else if (act === 'room-del') {
    const room = roomOf(state, buildLayout(state).g);
    if (room && room.poly && room.poly.length > 3) {
      snapshot('room-del');
      state.room = { ...state.room, corners: room.poly.slice(0, -1) };
      persist();
      render();
      paintCanvas();
    }
  }
  else if (act === 'room-rect') {
    snapshot('room-rect');
    state.room = { ...state.room, corners: null };
    persist();
    render();
    paintCanvas();
  }
  else if (act === 'week-toggle') {
    const cur = weekPicked().map((r) => r.id);
    weekIds = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    render();
  } else if (act === 'week-all') { weekIds = null; render(); }
  else if (act === 'week-none') { weekIds = []; render(); }
  else if (act === 'week-run') weekRun();
  else if (act === 'week-csv') {
    if (weekOut) downloadCsv(weekCsv(weekOut.plan), `coupe-semaine-${new Date().toISOString().slice(0, 10)}.csv`);
  } else if (act === 'week-print') weekPrint();
  else if (act === 'bench-open') benchStart();
  else if (act === 'bench-close') benchStop();
  else if (act === 'bench-prev') benchGo(-1);
  else if (act === 'bench-next') benchGo(1);
  else if (act === 'bench-jump') benchJump(Number(v));
  else if (act === 'bench-done') benchToggle();
  else if (act === 'bench-full') benchFull();
  else if (act === 'bench-clear') {
    bench = { ...bench, done: {} };
    benchSave();
    render();
  }
  else if (act === 'labels-print') labelsPrint();
  else if (act === 'labels-csv') {
    const rows = labelRows(state.meta, currentPlan(), { lang });
    if (rows.length) downloadCsv(labelsCsv(rows), `etiquettes-${slug(state.meta.ref || state.meta.name, 'pieces')}.csv`);
  }
  else if (act === 'csv-scan') {
    const rows = labelRowsNow.length ? labelRowsNow : labelRows(state.meta, currentPlan(), { lang });
    downloadCsv(scanCsv(state.meta, rows), `pointage-${slug(state.meta.ref || state.meta.name, 'pieces')}.csv`);
  }
  else if (act === 'scen-run') {
    const out = scenRun(currentPlan());
    const r = out.rows;
    flash(bi(`الفرضات: ${r[0].price} / ${r[1].price} / ${r[2].price} MAD (${out.ms} ms)`,
      `Offres : ${r[0].price} / ${r[1].price} / ${r[2].price} MAD (${out.ms} ms)`), 9000);
    render();
  }
  else if (act === 'scen-print') scenPrint();
  else if (act === 'scen-csv') {
    const out = scenOut && scenOut.sig === scenSig() ? scenOut : scenRun(currentPlan());
    downloadCsv(scenarioCsv(out.rows), `offres-${slug(state.meta.ref || state.meta.name, 'armoire')}.csv`);
    render();
  }
  else if (act === 'scen-apply') {
    /* Applying a tier is an ordinary edit of the same project — undo brings the old panels back — but the
     * computed sheet described the project before it, so it goes with it. */
    const before = JSON.stringify(state.global.mat);
    state = hydrate(applyScenario(state, v));
    scenOut = null;
    if (JSON.stringify(state.global.mat) === before) {
      flash(bi(`فرضة ${v} ما عندهاش شي تبديل على هاد السماكات — التصميم بقى كيفما هو.`, `L'offre ${v} n'a aucun substitut à ces épaisseurs — projet inchangé.`));
    } else {
      const g = state.global;
      flash(bi(`طبّقتْ فرضة ${v}: ${board(g.mat.body).code} · ${board(g.mat.door).code} · حاف ${Object.values(state.edgeTypes)[0] / 10 || '—'}mm — تحقق من الثمن قبل الطباعة.`,
        `Offre ${v} appliquée : ${board(g.mat.body).code} · ${board(g.mat.door).code} — vérifiez le prix avant d'imprimer.`), 9000);
    }
    persist();
    render();
  }
  else if (act === 'csv') exportCsv();
  else if (act === 'vault-keep') {
    const r = await vault.flush(state, { checkpoint: true });
    await vaultRefresh();
    flash(r.checkpoint
      ? bi('نسخة دابا فالسُلّم.', 'Copie ajoutée à l’échelle.')
      : bi('التصميم ما تبدّلش من آخر نسخة — ما كاين داعي لنسخة أخرى.', 'Rien n’a bougé depuis la dernière copie.'));
  }
  else if (act === 'vault-load') {
    const all = await vault.rows();
    const rec = all.find((x) => x.key === v);
    const proj = rec ? vault.read(rec) : null;
    if (!proj) flash(bi('هاد النسخة مقروحةش — متخزّنة ناقصة.', 'Copie illisible ou incomplète.'));
    else {
      snapshot('vault');
      state = hydrate(proj);
      currentId = null;
      vaultOffer = null;
      sel = { m: Math.min(sel.m, state.modules.length - 1), r: 0 };
      persist();
      render();
      flash(bi(`فتحتْ نسخة ${vaultStamp(rec.at)} على ${rec.dims} — رجّع «تراجع» باش ترجع للشاشة اللي قبلها.`,
        `Version du ${vaultStamp(rec.at)} ouverte — Ctrl+Z pour revenir à l’écran précédent.`), 12000);
    }
  }
  else if (act === 'vault-forget') { await vault.forget(v); await vaultRefresh(); }
  else if (act === 'vault-ignore') { vaultOffer = null; render(); }
  else if (act === 'vault-persist') {
    const ok = await vault.askPersist();
    await vaultRefresh();
    flash(ok
      ? bi('الخزينة صارت محمية من الحذف.', 'Stockage protégé de l’éviction.')
      : bi('المتصفح رفض الحماية — غادي يبقى مسموح إلا بعد ما تسدّ التطبيق.', 'Le navigateur refuse la protection pour l’instant.'));
  }
  else if (act === 'vault-clear') {
    const n = await vault.clearAll();
    vaultOffer = null;
    await vaultRefresh();
    flash(bi(`مسحتْ ${n} نسخة من الخزينة — النسخ المحفوظة فـ«مشاريعك» ما تلّتاش.`, `${n} copie(s) effacée(s) de la caisse — vos projets enregistrés sont intacts.`));
  }
  else if (act === 'csv-hw') downloadCsv(hardwareRows(state), `ferrures-${state.meta.ref || 'armoire'}.csv`);
  else if (act === 'preset') { state = PRESETS[v].build(); sel = { m: 0, r: 0 }; usePool(); render(); }
  else if (act === 'reset') { state = defaultProject(); usePool(); render(); }
  else if (act === 'select') { sel = { m: i, r: j }; render(); }
  else if (act === 'ins' || act === 'add-row') { insertRow(Number.isNaN(i) ? sel.m : i, v); }
  else if (act === 'del-row') { state.modules[i].rows.splice(j, 1); render(); }
  else if (act === 'up' || act === 'down') {
    const rows = state.modules[i].rows;
    const k = act === 'up' ? j - 1 : j + 1;
    if (k >= 0 && k < rows.length) [rows[j], rows[k]] = [rows[k], rows[j]];
    render();
  } else if (act === 'add-module') {    state.modules.push({ id: 'm' + (state.modules.length + 1), w: 60, doors: 1, open: 0, hingeSide: 'left', mat: {}, rows: [{ id: 'rn' + Date.now(), type: 'shelf', h: 200, fill: 1 }] });
    render();
  } else if (act === 'del-module' && state.modules.length > 1) { state.modules.splice(i, 1); render(); }
  else if (act === 'stock-add') { state.stock.push({ mat: state.global.mat.body, w: 120, h: 60, qty: 1 }); render(); }
  else if (act === 'stock-del') { state.stock.splice(Number(v), 1); render(); }
  else if (act === 'stock-clear') { state.stock = []; render(); }
  else if (act === 'stock-harvest') {
    state.stock = cleanStock(harvestOffcuts(nestFor(state, cutList(state).panels, { stock: state.stock })));
    render();
  }
  else if (act === 'sheet-reset') {
    delete state.matSheets[v];
    render();
  }
  else if (act === 'kit-deduct') {
    kit = writeKit(kitDeduct(kit, quote(state, margin)));
    flash(bi('خصمنا العتاد من المخزون', 'Stock mis à jour après déduction'));
    render();
  }
  else if (act === 'csv-kit') {
    const rows = [['Article', 'Désignation', 'Désignation AR', 'Unité', 'Besoin', 'Stock', 'À acheter']];
    kitGap(quote(state, margin), kit).filter((r) => r.gap > 0).forEach((r) => rows.push([r.key, r.fr, r.ar, r.unit, r.need, r.have, r.gap]));
    downloadCsv(rows, `manquants-${state.meta.ref || 'armoire'}.csv`);
  }
  else if (act === 'photo-open') { photo = { src: '', stage: 'ref', cut: [], ref: [], mids: [], fit: null, frame: null, res: null, err: '', w: 0, l: 0, sheet: 'a4', mode: 'flat', fix: true, flip: false, mat: state.global.mat.body }; render(); }
  else if (act === 'photo-cancel') { photo = null; render(); }
  else if (act === 'photo-pts') { photo.ref = []; photo.cut = []; photo.mids = []; photo.fit = null; photo.stage = 'ref'; photo.res = null; photo.err = ''; render(); }
  else if (act === 'photo-pt') { tapPhoto(el, e); }
  else if (act === 'photo-fix') { photo.fix = !photo.fix; photoMeasure(); render(); }
  else if (act === 'photo-flip') { photo.flip = !photo.flip; photoMeasure(); render(); }
  else if (act === 'photo-project') {
    const r = photo.res;
    if (!r || !r.ok) flash(bi('القياس ما وصلش — صحّح النقاط أولاً.', 'Mesure incomplète — reprenez les points.'));
    else {
      // A façade photographed on the wardrobe it stands in is the birth of a project, not a line on the
      // offcut shelf: the shop starts from the cotes it just measured instead of the default armoire.
      const w = Math.round(Number(photo.w) || 0);
      const h = Math.round(Number(photo.l) || 0);
      const next = defaultProject();
      next.meta.name = lang === 'ar' ? `دولاب مقاس بالصورة ${w}×${h}` : `Armoire mesurée en photo ${w}×${h}`;
      next.global.L = w;
      next.global.H = h;
      next.modules = [next.modules[0]];
      const one = next.modules[0];
      one.w = w;
      one.doors = w > 70 ? 2 : 1;
      const inner = Math.max(60, h - next.global.plinth);
      const sum = one.rows.reduce((s, row) => s + row.h, 0) || 1;
      one.rows = one.rows.map((row) => ({ ...row, h: Math.round((row.h * inner) / sum) }));
      state = next;
      currentId = null;
      sel = { m: 0, r: 0 };
      usePool();
      photo = null;
      render();
      flash(bi(`بدأتْ مشروع ${w} × ${h} سم من الصورة — العمق والصفيحة مازال ديال الافتراضي، بدّلهم ف«القياسات».`,
        `Projet ouvert sur la mesure ${w} × ${h} cm — profondeur et panneaux restent aux valeurs par défaut.`), 10000);
    }
  }
  else if (act === 'photo-add') {
    const w = Math.round(Number(photo.w) || 0);
    const l = Math.round(Number(photo.l) || 0);
    if (Math.min(w, l) < 10) flash(bi('الرفضة خاصها جنب 10 سم على الأقل', 'Une chute fait au moins 10 cm de côté'));
    else {
      state.stock = cleanStock([...state.stock, { mat: photo.mat, w, h: l, qty: 1 }]);
      photo = null;
      render();
    }
  }
  else if (act === 'scan-cam') { if (scan && scan.open) stopScan(false); else { startScan(); render(); } }
  else if (act === 'scan-next') {
    const r = nextUnscanned(state.meta, labelRowsNow);
    if (!r) flash(bi('كملتي اللائحة كاملة.', 'Plan déjà entièrement scanné.'));
    else takeScan(r.payload, 'manuel');
  }
  else if (act === 'scan-clear') {
    snapshot('scan');
    state.meta.scans = {};
    if (scan) scan.last = null;
    render();
  }
  else if (act === 'scan-forget') {
    if (!forgetScan(state.meta, v)) flash(bi('هاد المعدّ ما بقاش موجود.', 'Ce pointage n’existe plus.'));
    render();
  }
  else if (act === 'flex') { state.flexRow = state.modules[i].rows[j].id; render(); }
  else if (act === 'mat') { setMat(el.dataset.role, v); }
  else if (act === 'mat-add') { addMatDraft(); }
  else if (act === 'mat-del') { removeMatBoard(v); }
  else if (act === 'mat-clear') { matDraft = null; render(); }
  else if (act === 'mat-export') { downloadJson(libraryOf(), 'dawaleeb-materiaux.json'); }
  else if (act === 'mat-import') { await importMatLibrary(); }
  else if (act === 'quality') { snapshot('quality'); state.view.quality = v; render(); }
  else if (act === 'seed') { snapshot('seed'); state.view.seed = 'dlo-' + Math.random().toString(36).slice(2, 7); render(); }
  else if (act === 'open-all') { tweenDoors(90); }
  else if (act === 'close-all') { tweenDoors(0); }
  else if (act === 'animate') { tweenDoors(Number(v) || 90); }
  else if (act === 'org') { state.sections = cutOffsets(state); render(); }
  else if (act === 'cut-add') {
    const at = nextCut(state, state.sections);
    if (at) state.sections = [...state.sections, at];
    render();
  } else if (act === 'cut-del') {
    const kept = state.sections.filter((_, i) => i !== Number(el.dataset.i));
    state.sections = kept.length ? kept : cutOffsets(state);
    render();
  }
  else if (act === 'dense') { dense = el.checked; writeSettings(); render(); }
  else if (act === 'save') {
    currentId = saveProject(currentId, state);
    const res = upsertClient(state.meta, clients);
    if (res.client) clients = writeClients(res.list);
    // An explicit save is a finished thought: it earns a rung on the ladder even if the last one is recent.
    vault.flush(state, { checkpoint: true }).then((r) => { if (r.checkpoint) vaultRefresh(); });
    render();
  }
  else if (act === 'new') { state = defaultProject(); currentId = null; sel = { m: 0, r: 0 }; usePool(); render(); }
  else if (act === 'open') { const d = loadProject(v); if (d) { state = hydrate(d); currentId = v; sel = { m: 0, r: 0 }; usePool(); render(); } }
  else if (act === 'dup') { currentId = duplicateProject(v); state = hydrate(loadProject(currentId)); usePool(); render(); }
  else if (act === 'del') {
    if (window.confirm(lang === 'ar' ? 'حذف هذا المشروع المحفوظ؟' : 'Supprimer ce projet enregistré ?')) {
      deleteProject(v);
      if (currentId === v) currentId = null;
      render();
    }
  } else if (act === 'auto-ref') {
    // DEV-YYYY-NNN from what is already on file; the button shows the number before it is used.
    set('meta.ref', v);
  } else if (act === 'pay-add') {
    const list = Array.isArray(state.meta.payments) ? state.meta.payments.slice() : [];
    list.push({ id: `pay${list.length + 1}`, at: new Date().toISOString().slice(0, 10), amount: 0, mode: 'especes', note: '' });
    set('meta.payments', list);
  } else if (act === 'pay-del') {
    const list = (Array.isArray(state.meta.payments) ? state.meta.payments : []).filter((p, k) => k !== Number(v));
    set('meta.payments', list);
  } else if (act === 'save-client') {
    const res = upsertClient(state.meta, clients);
    if (!res.client) flash(lang === 'ar' ? 'كتب اسم الزبون أولاً.' : 'Écrivez d’abord le nom du client.');
    else {
      clients = writeClients(res.list);
      flash(lang === 'ar'
        ? `${res.added ? 'زبون جديد' : 'محدّث'}: ${res.client.name} — ${clients.length} زبون فالدفتر${res.samePhone ? ` · ⚠ نفس هاتف «${res.samePhone}»` : ''}`
        : `${res.added ? 'Nouveau client' : 'Fiche mise à jour'} : ${res.client.name} — ${clients.length} au carnet${res.samePhone ? ` · ⚠ même numéro que « ${res.samePhone} »` : ''}`);
    }
  } else if (act === 'use-client') {
    const c = clients[Number(v)];
    if (c) {
      state.meta = { ...state.meta, client: c.name, clientPhone: c.phone, clientCity: c.city };
      render();
    }
  } else if (act === 'del-client') {
    const c = clients[Number(v)];
    if (c && window.confirm(lang === 'ar' ? `حذف «${c.name}» من الدفتر؟` : `Retirer « ${c.name} » du carnet ?`)) {
      clients = writeClients(clients.filter((x, k) => k !== Number(v)));
      render();
    }
  } else if (act === 'cl-add') {
    const name = window.prompt(lang === 'ar' ? 'اسم الزبون' : 'Nom du client', '');
    if (name && name.trim()) {
      clients = writeClients(upsertClient({ client: name }, clients).list);
      render();
    }
  } else if (act === 'backup-zip') {
    const { bytes, manifest } = collectBackup();
    downloadBackup(bytes, `dawaleeb-sauvegarde-${manifest.at.slice(0, 10)}.zip`);
    flash(lang === 'ar'
      ? `نسخة ZIP: ${manifest.counts.projects} مشروع · ${manifest.counts.clients} زبون · ${manifest.counts.offcuts} رفضة (${bytes.length} بايت)`
      : `Sauvegarde ZIP : ${manifest.counts.projects} projet(s), ${manifest.counts.clients} client(s), ${manifest.counts.offcuts} chute(s) — ${bytes.length} octets`);
  } else if (act === 'restore-zip') {
    const picked = await pickBackup();
    if (!picked) return;
    try {
      const bk = readBackup(picked.bytes);
      const AR = lang === 'ar';
      const msg = AR
        ? `استرجاع ${bk.manifest.keys.length} مفاتيح (${bk.manifest.counts.projects || 0} مشروع، ${bk.manifest.counts.clients || 0} زبون)؟ غادي يبدّل كل شيء فهاد الجهاز.`
        : `Restaurer ${bk.manifest.keys.length} clés (${bk.manifest.counts.projects || 0} projets, ${bk.manifest.counts.clients || 0} clients) ? Tout cet appareil sera remplacé.`;
      if (!window.confirm(msg)) return;
      const res = applyBackup(bk);
      // The reload has to be the next thing that happens: render() would persist the OLD in-memory
      // project over the file we just restored. The note waits in sessionStorage for the new boot.
      try {
        sessionStorage.setItem('dawaleeb:restored', JSON.stringify({ keys: res.written.length, at: bk.manifest.at }));
      } catch (e) { void e; }
      location.reload();
    } catch (err) {
      flash(lang === 'ar' ? `ما قدرناش نقراو الملف: ${err.message}` : `Lecture impossible : ${err.message}`, 12000);
    }
  } else if (act === 'export-json') downloadJson(state, `${state.meta.ref || 'dawaleeb'}.json`);
  else if (act === 'share-link') {
    // The project rides in the URL fragment, which browsers never send to a server.
    const token = await packProject(state);
    const url = `${location.origin + location.pathname}#p=${token}`;
    shareQr = { url, svg: qrSvg(url) };
    let copied = false;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch (err) { void err; }
    if (copied) flash(bi(`الرابط منسوخ (${url.length} حرفًا)${shareQr.svg ? ' — أو صوّر رمز QR' : ''}`, `Lien copié (${url.length} caractères)${shareQr.svg ? ' — ou scannez le QR' : ''}`));
    else { window.prompt(bi('انسخ هذا الرابط وافتحه في الجهاز الآخر', "Copiez ce lien et ouvrez-le sur l'autre appareil"), url); render(); }
  } else if (act === 'import-json') {
    const d = await pickJson();
    if (d && d.modules) { const h = hydrate(d); usePool(h.stock); state = h; currentId = null; render(); }
  } else if (act === 'seal-toggle') {
    sealPanel = !sealPanel;
    // The strength chip needs the machine's own PBKDF2 cost, and that is a 200 ms question — asked once, in
    // the background, the first time the shop shows an interest. Nothing blocks on it.
    if (sealPanel && !sealCost && haveCrypto()) deriveMs().then((ms) => { sealCost = ms; render(); }).catch(() => {});
    render();
  } else if (act === 'seal-link') {
    const r = await sealProject(state, sealCode);
    if (!r.ok) flash(sealWhy(r.reason));
    else {
      const url = `${location.origin + location.pathname}#e=${r.token}`;
      sealQr = { url, svg: qrSvg(url), chars: url.length };
      flash(bi(
        `رابط مقفّر منسوخ (${r.bytes} أوكت مشفّرة، ${url.length} حرفًا)${sealQr.svg ? ' — ولا QR' : ' — طويل على QR، صيفطو كنص'}`,
        `Lien scellé copié (${r.bytes} octets chiffrés, ${url.length} car.)${sealQr.svg ? ' — QR inclus' : ' — trop long pour un QR'}`,
      ));
    }
  } else if (act === 'seal-file') {
    const r = await sealProject(state, sealCode);
    if (!r.ok) flash(sealWhy(r.reason));
    else {
      const name = `${state.meta.ref || state.meta.name || 'dawaleeb'}.dlws`;
      downloadText(sealFile(r.token), name, 'text/plain;charset=utf-8;');
      flash(bi(`ملف مقفّر ${r.bytes} أوكت: ${name} — الكلمة كتقولها نتا، ما كتبداوش فالملف`,
        `Fichier scellé de ${r.bytes} octets : ${name} — le code se dit, jamais dans le fichier`));
    }
  } else if (act === 'seal-pick') {
    const txt = await pickText();
    const token = tokenFromFile(txt || '');
    if (!token) {
      if (txt !== null) flash(bi('ما لقيناش ملف مقفّر فهاد النص', 'Aucun paquet scellé dans ce fichier'), 9000);
    } else {
      sealAsk = { token };
      sealPanel = true;
      if (tab === 'prod') tab = 'editor';
      render();
      flash(bi('مشروع مقفّر — دخل كلمة الورشة باش تحلّو', 'Paquet scellé — saisissez le code de l’atelier'));
    }
  } else if (act === 'seal-open') {
    if (!sealAsk) render();
    else {
      const r = await unsealProject(sealAsk.token, sealCode);
      if (r.reason === 'plain') {
        const d = await unpackProject(sealAsk.token);
        if (d) { adoptProject(d); sealAsk = null; flash(bi('كان رابطاً عاديًا، حلتو', 'C’était un lien ordinaire — ouvert')); }
        else flash(bi('الرابط مكسّر', 'Lien illisible'), 9000);
      } else if (!r.ok) {
        flash(sealWhy(r.reason), 12000);
      } else {
        adoptProject(r.project);
        sealAsk = null;
        sealPanel = false;
        flash(bi('تحلّ المشروع المقفّر — ضغط «حفظ» باش يبقى عندك', 'Projet scellé ouvert — « Enregistrer » pour le garder'), 12000);
      }
      render();
    }
  } else if (act === 'seal-forget') {
    sealAsk = null;
    render();
  } else if (act === 'cnc-xml') {
    const m = cncModel(state, { dense });
    downloadText(toXml(m), `cnc-${state.meta.ref || 'armoire'}.xml`, 'application/xml');
  } else if (act === 'cnc-pts') {
    const m = cncModel(state, { dense });
    downloadText(toPointsCsv(m), `points-${state.meta.ref || 'armoire'}.csv`, 'text/csv;charset=utf-8;');
  } else if (act === 'dxf-sheet') {
    downloadText(sheetsDxf(currentPlan(), { ref: state.meta.ref }), `debit-${state.meta.ref || 'armoire'}.dxf`, 'application/dxf');
  } else if (act === 'dxf-parts') {
    downloadText(partsDxf(cncModel(state, { dense }), { ref: state.meta.ref }), `percage-${state.meta.ref || 'armoire'}.dxf`, 'application/dxf');
  }
});

document.getElementById('app').addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.bind) {
    const path = el.dataset.bind;
    if (/\.open$/.test(path)) {
      snapshot(path);
      assign(path, Number(el.value));
      const chip = el.parentElement.querySelector('.chip');
      if (chip) chip.textContent = `${el.value}°`;
      paintCanvas();
      // the swing is part of the picture, and this path skips a full rebuild, so the render chip has
      // to be retold here or a dragged door leaves a photo of a wardrobe that no longer exists
      const rs = document.getElementById('rdStat');
      if (rs && rd3) {
        const sz = RENDER_SIZES[rd.size] || RENDER_SIZES.preview;
        rs.textContent = rdStatText(Math.round(rd3.progress() * 100), rd3.sample >= sz.spp, rd3.sig !== rdSig());
      }
      persist();
      return;
    }
    let val = el.type === 'checkbox' ? el.checked : el.type === 'number' || el.type === 'range' ? Number(el.value) : el.value;
    if (path.endsWith('.fill')) val = Number(el.value) / 100;
    set(path, val);
  } else if (el.dataset.act === 'margin') {
    margin = Number(el.value) || 0;
    writeSettings();
    render();
  } else if (el.dataset.act === 'mat-field') {
    /* The draft lives in a variable, not in the DOM, and the preview chip is patched in place: a full
     * render here would rebuild the aside under the finger and drop the caret out of the name being typed,
     * which is the same reason `matprice` below only persists. */
    const k = el.dataset.k;
    let val = el.type === 'number' || el.type === 'range' ? Number(el.value) : el.value;
    if (k === 'sheen') val = val / 100;
    matDraft = { ...(matDraft || {}), [k]: val };
    const hold = document.getElementById('matPreview');
    if (hold) hold.innerHTML = swatch(draftLook(matDraft));
  } else if (el.dataset.act === 'matprice') {
    snapshot('matprice');
    state.matPrices[el.dataset.v] = Number(el.value) || 0;
    persist();
  } else if (el.dataset.act === 'dense') {
    dense = el.checked;
    writeSettings();
    render();
  } else if (el.dataset.act === 'seal-code') {
    // Never a full render while the shop is typing a secret: the field would be rebuilt under the finger and
    // the strength chip is the only thing that needs to move.
    sealCode = el.value;
    const chip = el.closest('.card').querySelector('.chip');
    const c = normCode(sealCode);
    const bits = codeBits(c);
    if (chip) {
      chip.textContent = !haveCrypto()
        ? (lang === 'ar' ? 'التشفير مرفوض فهاد السياق — حلّ على https' : 'Chiffrement refusé ici — ouvrez l’app en https')
        : bits <= 0
          ? (lang === 'ar' ? `كتب كلمة السر (${MIN_CODE} خروف على الأقل)` : `Saisissez le code (${MIN_CODE} caractères min.)`)
          : lang === 'ar'
            ? `قوة الكلمة: ${bits} بت · آلة كتكمّل كلشي فـ${sealSpan(sealCost ? crackSeconds(bits, sealCost) : 0)}`
            : `Force : ${bits} bits · recherche exhaustive en ${sealSpan(sealCost ? crackSeconds(bits, sealCost) : 0)}`;
      chip.style.color = bits < 40 ? '#b00220' : bits < 60 ? '#a4562a' : '#1c7c54';
    }
    for (const b of el.closest('.row').querySelectorAll('button[data-act="seal-link"],button[data-act="seal-file"]')) {
      b.disabled = !(haveCrypto() && bits > 0);
    }
    for (const b of document.querySelectorAll('button[data-act="seal-open"]')) b.disabled = !(haveCrypto() && bits >= MIN_CODE);
  } else if (el.dataset.act === 'photo-dim') {
    photo[el.dataset.k] = Number(el.value) || 0;
  } else if (el.dataset.act === 'rd-az' || el.dataset.act === 'rd-el') {
    rd[el.dataset.act === 'rd-az' ? 'az' : 'el'] = Number(el.value) || 0;
    // The framing is cheap to move and expensive to re-trace, so the sliders only mark the frame
    // stale; the shop presses «تصيير» again when it likes the angle.
    const st = document.getElementById('rdStat');
    if (st) st.textContent = lang === 'ar' ? 'الزاوية تبدّلت — أعد التصيير' : 'Cadre modifié — relancez le rendu';
    writeSettings();
  }
});

/* Dragging the room. The figure and the number fields are the same three values, so a pull writes the
 * project and repaints only the figure — a full render() would replace the element under the pointer and
 * end the gesture on the first move. roomOf() does the clamping, so pulling a wall through the carcass
 * just stops the drawing where a flat stops being a flat. */
let rdrag = null;
/* The client point in the figure's own user units. Doing it by hand off `getBoundingClientRect` is wrong
 * here: the room is drawn at its real aspect and the card is not, so Chrome fits the viewBox by height
 * and letterboxes the sides — the scale is then the vertical one on BOTH axes, plus a left pad. A corner
 * dragged with the pad ignored lands ~90 cm away from the cursor, and a purely vertical drag moves X.
 * `getScreenCTM` already knows the preserveAspectRatio answer, so ask it instead of recomputing it. */
const roomPoint = (svgEl, ev) => {
  const m = svgEl.getScreenCTM();
  if (!m) return [0, 0];
  const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
  return [p.x, p.y];
};
function roomEditPaint() {
  const host = document.querySelector('.roomedit');
  if (!host) return;
  host.innerHTML = V.guardBidi(V.roomEditor(state));
  // Once the flat is traced, the ring decides what the room is: the fields show the box that exists,
  // not the numbers that were typed before the first corner was pulled.
  const room = roomOf(state, buildLayout(state).g);
  ['L', 'D', 'H', 'off', 'wall'].forEach((k) => {
    const i = document.querySelector(`[data-bind="room.${k}"]`);
    if (i) i.value = room && room.poly ? Math.round(room[k]) : state.room[k];
  });
}
const cornerOf = (h) => (/^c\d+$/.test(h) ? Number(h.slice(1)) : -1);
function roomNudge(handle, d, axis = 0) {
  const i = cornerOf(handle);
  if (i >= 0 && !(state.room.corners || [])[i]) return;
  snapshot('room-nudge');
  if (i >= 0) {
    const pts = state.room.corners.map((c) => [Number(c[0]) || 0, Number(c[1]) || 0]);
    pts[i][axis] = Math.round(pts[i][axis] + d);
    state.room = { ...state.room, corners: pts };
  } else {
    state.room[handle] = Math.round(Number(state.room[handle]) + d);
  }
  persist();
  roomEditPaint();
  paintCanvas();
}
document.getElementById('app').addEventListener('pointerdown', (e) => {
  const el = e.target.closest && e.target.closest('[data-h]');
  if (!el || !el.closest('.roomedit')) return;
  const p0 = roomPoint(el.ownerSVGElement, e);
  rdrag = {
    h: el.dataset.h,
    x: p0[0],
    y: p0[1],
    from: { ...state.room, corners: (state.room.corners || []).map((c) => [...c]) },
  };
  snapshot('room-drag');
  e.preventDefault();
});
window.addEventListener('pointermove', (e) => {
  if (!rdrag) return;
  const svgEl = document.querySelector('.roomedit svg');
  if (!svgEl) return;
  const p = roomPoint(svgEl, e);
  const r = { ...rdrag.from, corners: (rdrag.from.corners || []).map((c) => [...c]) };
  const i = cornerOf(rdrag.h);
  if (i >= 0) {
    if (r.corners[i]) r.corners[i] = [Math.round(p[0]), Math.round(p[1])];
  } else {
    if (rdrag.h === 'off') r.off += p[0] - rdrag.x;
    if (rdrag.h === 'L') r.L += p[0] - rdrag.x;
    if (rdrag.h === 'D') r.D -= p[1] - rdrag.y;
    ['off', 'L', 'D'].forEach((k) => { if (r[k] != null) r[k] = Math.round(r[k]); });
  }
  state.room = r;
  roomEditPaint();
});
window.addEventListener('pointerup', () => {
  if (!rdrag) return;
  rdrag = null;
  persist();
  paintCanvas();
});

// The same handles, for a keyboard: the figure is ltr, so « right » is the physical right whatever the
// interface language, and the threshold reads upward because the fond is drawn below the front face.
// A traced corner moves on both axes, and up means toward the door face for the same reason.
document.addEventListener('keydown', (e) => {
  const el = e.target.closest && e.target.closest('.roomedit [data-h]');
  if (!el) return;
  const step = e.shiftKey ? 10 : 1;
  const h = el.dataset.h;
  const traced = cornerOf(h) >= 0;
  let d = 0;
  let axis = 0;
  if (e.key === 'ArrowRight') d = step;
  else if (e.key === 'ArrowLeft') d = -step;
  else if (e.key === 'ArrowUp') { d = h === 'D' ? step : traced ? -step : 0; axis = 1; }
  else if (e.key === 'ArrowDown') { d = h === 'D' ? -step : traced ? step : 0; axis = 1; }
  if (!d) return;
  e.preventDefault();
  roomNudge(h, d, axis);
});

/* On the wall there is no mouse: the bench is driven by arrows, Enter and Esc. And in RTL the board strip
 * reads right-to-left, so the arrow that means «next» is the one pointing the way the strip runs. Enter and
 * Space are skipped while a button has focus — the button already answers them, and answering twice would
 * tick a panel then un-tick the one the screen just moved to. */
document.addEventListener('keydown', (e) => {
  if (!bench) return;
  const k = e.key;
  const onBtn = e.target && e.target.tagName === 'BUTTON';
  if (k === 'Escape') { e.preventDefault(); benchStop(); return; }
  if (k === 'f' || k === 'F') { e.preventDefault(); benchFull(); return; }
  if (!onBtn && (k === 'Enter' || k === ' ')) { e.preventDefault(); benchToggle(); return; }
  const rtl = document.documentElement.dir === 'rtl';
  if (k === (rtl ? 'ArrowLeft' : 'ArrowRight')) { e.preventDefault(); benchGo(1); }
  else if (k === (rtl ? 'ArrowRight' : 'ArrowLeft')) { e.preventDefault(); benchGo(-1); }
});

/* Enter is how a code word gets typed at a counter, and a seal field that swallows Enter and makes the shop
 * hunt for a button is a field nobody uses. Which button depends on where the person is standing: opening an
 * arrived packet, or sealing what is on the screen. */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const el = e.target.closest && e.target.closest('[data-act="seal-code"]');
  if (!el) return;
  e.preventDefault();
  const card = el.closest('.card');
  const target = sealAsk && card && card.querySelector('button[data-act="seal-open"]')
    || (card && card.querySelector('button[data-act="seal-link"]'))
    || (card && card.querySelector('button[data-act="seal-file"]'));
  if (target && !target.disabled) target.click();
});

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
  } else if (k === 'y') {
    e.preventDefault();
    redo();
  }
});

document.getElementById('app').addEventListener('change', (e) => {
  const el = e.target;
  if (el.tagName === 'SELECT' && el.dataset.bind) {
    set(el.dataset.bind, el.value);
  } else if (el.dataset.act === 'photo-file') {
    readPhoto(el.files && el.files[0]);
  } else if (el.dataset.act === 'scan-file') {
    readSticker(el.files && el.files[0], el);
  } else if (el.dataset.act === 'scan-type') {
    // A scan gun is a keyboard: the wedge ends with Enter, and a typed code is a scan like any other.
    const text = String(el.value || '').trim();
    el.value = '';
    if (text) takeScan(text, 'clavier');
  } else if (el.dataset.act === 'photo-mat') {
    photo.mat = el.value;
  } else if (el.dataset.act === 'photo-sheet' || el.dataset.act === 'photo-mode') {
    // Both change what the centimetres *are*, so the picture is read again rather than the number edited.
    photo[el.dataset.act === 'photo-sheet' ? 'sheet' : 'mode'] = el.value;
    photoMeasure();
    render();
  } else if (el.dataset.act === 'mat-photo') {
    pickMatFile(el.files && el.files[0]);
    el.value = '';
  } else if (el.dataset.act === 'sheet-preset') {
    const preset = SHEET_PRESETS[Number(el.value)];
    if (preset) set(`matSheets.${el.dataset.v}`, { W: preset.W, H: preset.H });
  } else if (el.dataset.act === 'rd-lamp') {
    rd.lamp = el.value;
    writeSettings();
    render();
  } else if (el.dataset.act === 'rd-strip') {
    rd.strip = el.checked;
    writeSettings();
    render();
  } else if (el.dataset.act === 'rd-dof' || el.dataset.act === 'rd-glow' || el.dataset.act === 'rd-smooth') {
    // The three photographic switches are applied when a frame is built, so a running render keeps
    // the look it started with and only the next one changes.
    rd[el.dataset.act.slice(3)] = el.checked;
    writeSettings();
    render();
    const st = document.getElementById('rdStat');
    if (st && rd3) st.textContent = lang === 'ar' ? 'العوامل تبدّلت — أعد التصيير' : 'Réglages modifiés — relancez le rendu';
  } else if (el.dataset.act === 'kit-set') {
    kit = writeKit({ ...kit, [el.dataset.v]: Number(el.value) || 0 });
    render();
  } else if (el.dataset.act === 'cl-field') {
    // The book sorts and dedupes on write, so the list shown is re-read from what was kept.
    const i = Number(el.dataset.v);
    clients = writeClients(clients.map((c, k) => (k === i ? { ...c, [el.dataset.k]: el.value } : c)));
    render();
  }
});

function readPhoto(file) {
  if (!file || !/^image\//.test(file.type)) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * k));
    cv.height = Math.max(1, Math.round(img.naturalHeight * k));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    URL.revokeObjectURL(url);
    if (!photo) return;
    photo.src = cv.toDataURL('image/jpeg', 0.82);
    photo.ref = [];
    photo.cut = [];
    photo.mids = [];
    photo.fit = null;
    photo.frame = [cv.width, cv.height];
    photo.res = null;
    photo.err = '';
    photo.stage = 'ref';
    render();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    flash(bi('ما قدرنا قراو هتالصورة', 'Image illisible'));
  };
  img.src = url;
}

/* One place turns taps into centimetres, so a chip and a finger cannot disagree: the sheet the shop chose,
 * the way the piece is standing, the bow read off any edge taps, and whether the two recovered edges are
 * swapped. `photo.fit` is what the lens correction found, null when nothing on the picture shows a bow. */
function photoMeasure() {
  if (!photo) return;
  const [W, H] = photo.frame || [0, 0];
  const px = (list) => list.map(([x, y]) => [x * W, y * H]);
  const sheet = SHEET_SIZES[photo.sheet] || A4;
  const ref = px(photo.ref);
  const mids = px(photo.mids);
  photo.fit = photo.fix && mids.length ? fitK(ref, mids, [W, H], sheet) : null;
  photo.res = measureOffcut(ref, px(photo.cut), sheet, [W, H], {
    k: photo.fit ? photo.fit.k : 0,
    mode: photo.mode,
    flip: photo.flip,
  });
  photo.w = photo.res.w || 0;
  photo.l = photo.res.l || 0;
  photo.err = photo.res.ok ? '' : photoError(photo.res);
}

// Taps are stored as fractions of the picture so a re-render or a rotated phone keeps the
// same points; the measure gets them back in the pixels the encoder used.
function tapPhoto(host, ev) {
  if (!photo || !photo.src) return;
  const img = host.querySelector('img');
  if (!img) return;
  const b = img.getBoundingClientRect();
  if (!b.width || !b.height) return;
  const fx = (ev.clientX - b.left) / b.width;
  const fy = (ev.clientY - b.top) / b.height;
  if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return;
  const need = photo.stage === 'ref' ? photo.ref : photo.stage === 'cut' ? photo.cut : photo.mids;
  if (need.length >= 4) return;
  need.push([fx, fy]);
  if (photo.stage === 'done') {
    // A tap after the four corners is a bow tap: rare, worth a full re-read of the panel.
    photoMeasure();
    render();
    return;
  }
  const cut = photo.stage === 'cut';
  if (need.length === 4 && cut) {
    photo.stage = 'done';
    photoMeasure();
    render();
    return;
  }
  if (need.length === 4) photo.stage = 'cut';
  // Light update: a full render() would re-decode the picture on every finger tap.
  const dot = document.createElement('span');
  dot.className = 'pdot';
  dot.style.left = `${fx * 100}%`;
  dot.style.top = `${fy * 100}%`;
  dot.style.background = cut ? '#1c7c4a' : '#c8102e';
  dot.textContent = String(need.length);
  host.appendChild(dot);
  const chip = host.parentElement.querySelector('.photohint');
  if (chip) chip.textContent = photoHint(photo);
}

function setMat(role, key) {
  if (!BOARDS[key]) return;
  snapshot('mat-' + role);
  state.global.mat[role] = key;
  if (role === 'body') state.global.panel = board(key).t;
  if (role === 'back') state.global.back = board(key).t;
  render();
}

let anim = null;
function paintCanvas() {
  const host = document.getElementById('axoHost');
  // The guard runs on the string, not on the DOM: a drag repaints this canvas every frame and an attribute
  // walk would read a layout that has not changed since the last measure.
  if (host) host.innerHTML = V.guardInk(V.axo(state, state.view), axoInk().floor);
}
function tweenDoors(target) {
  if (anim) cancelAnimationFrame(anim);
  snapshot('doors');
  const from = state.modules.map((m) => Number(m.open) || 0);
  const t0 = performance.now();
  const dur = 900;
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    state.modules.forEach((m, i) => { m.open = Math.round(from[i] + (target - from[i]) * e); });
    paintCanvas();
    if (k < 1) anim = requestAnimationFrame(step);
    else { anim = null; render(); }
  };
  anim = requestAnimationFrame(step);
}

function insertRow(mi, type) {
  const m = state.modules[Number.isNaN(mi) ? sel.m : mi] || state.modules[0];
  m.rows.splice(sel.r + 1, 0, { id: 'r' + Math.random().toString(36).slice(2, 7), type, h: type === 'drawer' ? 60 : 30, qty: 1 });
  render();
}

function exportCsv() {
  const { panels } = cutList(state);
  const rows = [['Ref', 'Désignation', 'FR', 'Matière', 'Longueur', 'Largeur', 'Ep', 'Qty', 'm2', 'ml', 'Perçages']];
  panels.forEach((pv, i) => rows.push([String(i + 1).padStart(3, '0'), pv.ar, pv.fr, board(pv.mat).code, pv.w, pv.h, pv.t, pv.qty, pv.m2, pv.ml, pv.holes || 0]));
  downloadCsv(rows, `debit-${state.meta.ref || 'armoire'}.csv`);
}

render();

/* Closing the tab is exactly when the copy matters and the debounced write has not run: `pagehide` (and a
 * phone putting the page to sleep) flushes the vault and forces a rung onto the ladder, so the next opening
 * has a version older than this session. */
addEventListener('pagehide', () => { try { vault.flush(state, { checkpoint: true }); } catch (e) { void e; } });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { try { vault.flush(state, { checkpoint: true }); } catch (e) { void e; } }
});
vaultBoot();

// A restore rewrites the stores under the running app, so the reload carries the message for itself.
try {
  const flag = sessionStorage.getItem('dawaleeb:restored');
  if (flag) {
    sessionStorage.removeItem('dawaleeb:restored');
    const f = JSON.parse(flag) || {};
    flash(lang === 'ar'
      ? `تمّ استرجاع نسخة ${String(f.at || '').slice(0, 10)} — ${f.keys} مفاتيح`
      : `Sauvegarde du ${String(f.at || '').slice(0, 10)} restaurée — ${f.keys} clés`, 12000);
  }
} catch (e) { void e; }

async function adoptLink() {
  // A sealed arrival (#e=) cannot be opened here: the code that unlocks it is not in the address bar and never
  // will be. The token is held in memory, the bar is cleaned so a shoulder-surfer and the browser history get
  // nothing, and the card asks for the word.
  const sealed = /^#e=(.+)$/.exec(location.hash);
  if (sealed) {
    sealAsk = { token: sealed[1] };
    sealPanel = true;
    tab = 'editor';
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch (e) {
      void e;
      location.hash = '';
    }
    if (!haveCrypto()) flash(bi('الرابط مقفر ولكن هاد السياق مانع التشفير', 'Lien scellé, mais ce contexte refuse le chiffrement'), 14000);
    else flash(bi('وصل مشروع مقفّر — دخل كلمة الورشة', 'Projet scellé reçu — saisissez le code de l’atelier'), 14000);
    render();
    return;
  }
  const m = /^#p=(.+)$/.exec(location.hash);
  if (!m) return;
  const data = await unpackProject(m[1]);
  try {
    history.replaceState(null, '', location.pathname + location.search);
  } catch (e) {
    void e;
    location.hash = '';
  }
  if (!data) {
    flash(bi('رابط المشاركة غير صالح', 'Lien de partage invalide'));
    return;
  }
  adoptProject(data);
  flash(bi('فُتح المشروع من الرابط — اضغط «حفظ» ليَبقى في مشاريعك', 'Projet ouvert depuis le lien — « Enregistrer » pour le garder'));
}
window.addEventListener('hashchange', adoptLink);
adoptLink();

if (import.meta.env?.PROD && location.protocol.startsWith('http') && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch(() => {});
}
