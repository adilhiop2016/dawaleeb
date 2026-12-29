/* Golden-screenshot gate for the development dossier.
 *
 * The dossier (Dawaleeb-screens/) is what a visual change is judged against, so the same screens are
 * re-captured from the built bundle and compared pixel by pixel: colour may move by at most one 8-bit
 * step and only on a bounded share of the frame. That is the plan's §5.3/§7.1 made mechanical — a
 * material or tone-mapping edit that shifts the axo is caught here, not in the atelier.
 *
 *   npm run golden              compare against .e2e/golden/baseline/
 *   npm run golden -- --update  re-seed the baseline after an intentional visual change
 *
 * Nothing here depends on the dev server: dist/ is served on its own ports, on a throwaway Chrome
 * profile, so the run is reproducible and never touches the window the user is looking at.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.mjs';
import { openBrowser } from './browser.mjs';
import { decodePng, diffPng } from './pngcmp.mjs';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const DIST = process.env.E2E_DIST || join(HERE, '..', 'dist');
const HTTP = Number(process.env.GOLDEN_PORT || 4174);
const CDP = Number(process.env.GOLDEN_CDP || 9224);
const GOLD = join(HERE, 'golden');
const UPDATE = process.argv.includes('--update');
const DESK = { width: 1440, height: 900, dsf: 1 };
const PHONE = { width: 430, height: 932, dsf: 2 };

/* id: what to open, what proves it is there, and how much of it is allowed to move.
 * `pre` types into fields, `acts` are clicked in order before the paper class goes on, and `cls` is added
 * by hand because withBodyClass() removes it again as soon as the stubbed window.print returns. */
const SCREENS = [
  { id: '01-editor', tab: 'editor', until: '[data-bind="global.L"]' },
  { id: '02-sheet', tab: 'sheet', until: '.nomen .foot' },
  { id: '03-prod', tab: 'prod', until: '[data-act="week-run"]' },
  { id: '04-print-devis', tab: 'prod', until: '[data-act="print-devis"]', acts: ['print-devis'], cls: 'print-devis', print: true },
  { id: '05-print-plancha', tab: 'sheet', until: '.sheet .fig', print: true },
  { id: '06-print-labels', tab: 'prod', until: '[data-act="labels-print"]', acts: ['labels-print'], print: true, wait: '#printLabels .label' },
  { id: '07-print-week', tab: 'prod', until: '[data-act="week-run"]', acts: ['week-all', 'week-run', 'week-print'], print: true },
  { id: '08-lang-fr', tab: 'editor', until: '[data-bind="global.L"]', lang: 'fr' },
  { id: '09-phone-editor', tab: 'editor', until: '[data-bind="global.L"]', lang: 'ar', phone: true, scroll: '.canvas svg' },
  { id: '10-phone-sheet', tab: 'sheet', until: '.nomen .foot', lang: 'ar', phone: true, scroll: '[data-fig="axo"]' },
  /* §4.10: the wall screen is a display, so it is judged as one — a frame of its own. The clock text
   * inside the bench is painted once at open time, so the document-wide freeze is not enough for it:
   * the node already on screen has to be set by hand. */
  {
    id: '11-bench-wall', tab: 'prod', until: '[data-act="week-run"]', lang: 'ar',
    acts: ['week-all', 'week-run', 'bench-open'], wait: '.bench .benchsvg',
    pin: `var bclk = document.getElementById('benchClock'); if (bclk) bclk.textContent = '15:00';`,
    after: `click(document.querySelector('[data-act="bench-close"]'))`,
  },
  /* §3: the mirrored back plate gets a frame of its own because nothing else in the dossier photographs a
   * material the atelier can now pick. It sits last on purpose: a frame that changed an earlier board would
   * have to be re-seeded, and the eleven that came before it are the shop's existing documents. */
  {
    id: '12-mirror-back', tab: 'editor', until: '[data-bind="global.L"]', lang: 'ar',
    pick: ['[data-act="mat"][data-role="back"][data-v="miro4"]', '[data-act="tab"][data-v="sheet"]'],
    wait: '.nomen .foot', scroll: '[data-fig="axo"]',
  },
];
/* Paper is measured, not photographed: an emulated viewport cannot show a @page size, so the A3 question
 * ("same layout, rescaled bands") is answered in millimetres on the live sheet instead of in pixels. */
const PAPER = [
  { v: 'a4', label: 'A4 portrait sheet' },
  { v: 'a3', label: 'A3 landscape sheet' },
];
/* An empty order book is a real state but a useless golden frame: weekCard() prints a "no devis saved"
 * note and there is no week/labels paper to photograph, so one devis is filed before the tour. */
const PREP = {
  name: 'دولاب الذهب 280',
  client: 'ورشة النموذج',
  phone: '0600000000',
  city: 'الدار البيضاء',
};
/* Anti-aliased text at two device pixels per CSS pixel is the one place a single step is normal, so the
 * phone frames get a wider share than the flat desktop sheets. */
const BUDGET = { default: { maxDelta: 1, maxFrac: 0.002 }, phone: { maxDelta: 2, maxFrac: 0.02 } };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(join(GOLD, 'baseline'), { recursive: true });
mkdirSync(join(GOLD, 'actual'), { recursive: true });

const server = await start({ root: DIST, port: HTTP });
const { cdp, close, profile } = await openBrowser({ cdp: CDP, url: 'about:blank', ...DESK });
cdp.on((method, p) => {
  if (method === 'Page.javascriptDialogOpening') cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  void p;
});

const cleanPrint = () => cdp.evaluate(`(function(){
  [...document.body.classList].filter((c) => c.indexOf('print-') === 0).forEach((c) => document.body.classList.remove(c));
})()`);

const rows = [];
let current = { ...DESK };
let langNow = 'ar';
try {
  /* The dossier is photographed on a frozen wall, and the freeze has to be in place before the app ever
   * runs: defaultProject() stamps meta.date at module load and the paper headers print that string, so a
   * pin installed after boot leaves the devis sheet on the real day. Two identical runs came out 35 px
   * apart across midnight because of one digit. The page is therefore opened on about:blank, the pin goes
   * in as a document script, and only then is the app navigated to — a reload instead would leave the
   * first boot's snapshot in the vault and every frame would carry a restore banner.
   *
   * Only the formatters are frozen. Date.now() keeps moving, because the undo debounce and the scenario
   * timing are measured with it. */
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(function(){
      Date.prototype.toISOString = function () { return '2026-12-28T15:00:00.000Z'; };
      Date.prototype.toTimeString = function () { return '15:00:00 GMT+0100'; };
      Date.prototype.toLocaleTimeString = function () { return '15:00'; };
    })()`,
  });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${HTTP}/` });
  await cdp.waitFor(() => document.querySelectorAll('.tab').length === 3 && document.querySelectorAll('svg path').length > 20, 15000);
  await cdp.installHooks();

  /* Deterministic project before anything is photographed: a fixed name, one saved devis, one client. */
  await cdp.evaluate(`type(document.querySelector('[data-bind="meta.name"]'), '${PREP.name}')`);
  await sleep(300);
  await cdp.evaluate(`click(document.querySelector('[data-act="save"]'))`);
  await sleep(300);
  await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
  await cdp.waitFor(() => !!document.querySelector('[data-act="week-run"]'), 12000);
  await cdp.evaluate(`type(document.querySelector('[data-bind="meta.client"]'), '${PREP.client}');
    type(document.querySelector('[data-bind="meta.clientPhone"]'), '${PREP.phone}');
    type(document.querySelector('[data-bind="meta.clientCity"]'), '${PREP.city}');`);
  await sleep(300);
  await cdp.evaluate(`click(document.querySelector('[data-act="save"]'))`);
  await sleep(300);

  for (const s of SCREENS) {
    const want = s.phone ? PHONE : DESK;
    if (want.width !== current.width || want.dsf !== current.dsf) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: want.width, height: want.height, deviceScaleFactor: want.dsf, mobile: !!s.phone });
      current = want;
      await sleep(250);
    }
    /* The header button is the only language switch and it is sticky for the rest of the run, so the
     * script tracks what the page is showing and clicks only when the frame wants the other one. */
    if (s.lang && s.lang !== langNow) {
      await cdp.evaluate(`click(document.querySelector('[data-act="lang"]'))`);
      langNow = s.lang;
      await sleep(250);
    }
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="${s.tab}"]'))`);
    await cdp.waitFor(`!!document.querySelector('${s.until}')`, 12000);
    await sleep(350);
    for (const act of s.acts || []) {
      await cdp.evaluate(`click(document.querySelector('[data-act="${act}"]'))`);
      await sleep(320);
    }
    /* `pick` is the same click for a control that is addressed by more than an action name — a material
     * swatch is [data-act="mat"] plus its role and its board, which no bare act can point at. */
    for (const sel of s.pick || []) {
      await cdp.evaluate(`click(document.querySelector('${sel}'))`);
      await sleep(320);
    }
    if (s.wait) await cdp.waitFor(`!!document.querySelector('${s.wait}')`, 12000);
    if (s.cls) await cdp.evaluate(`document.body.classList.add('${s.cls}')`);
    if (s.pin) await cdp.evaluate(s.pin);
    /* A phone frame that photographs the aside proves nothing about the drawings, and the drawings are what
     * a phone is worst at: scroll the figure the shop actually looks at into the viewport first. Every other
     * frame is pinned to the top, because a tab click that happens to scroll an anchor into view would
     * otherwise read as a material change in the diff. */
    const scrollY = await cdp.evaluate(`(function(){
      const el = ${s.scroll ? `document.querySelector('${s.scroll}')` : 'null'};
      if (el) el.scrollIntoView({ block: 'start' }); else document.scrollingElement.scrollTop = 0;
      return Math.round(document.scrollingElement.scrollTop);
    })()`, true);
    await sleep(300);
    await cdp.send('Emulation.setEmulatedMedia', { media: s.print ? 'print' : 'screen' });
    await sleep(200);
    const png = await cdp.shot();
    await cdp.send('Emulation.setEmulatedMedia', { media: 'screen' });
    await cleanPrint();
    /* The wall screen replaces the whole app, so it has to be put back before the paper geometry can click
     * a tab; a frame that left the page in another view would poison every later measurement. */
    if (s.after) {
      await cdp.evaluate(s.after).catch(() => void 0);
      await sleep(500);
    }
    if (!png) { rows.push({ id: s.id, pass: false, why: 'no screenshot (page never composited)' }); continue; }
    const file = join(GOLD, UPDATE ? 'baseline' : 'actual', s.id + '.png');
    writeFileSync(file, png);
    rows.push({ id: s.id, bytes: png.length, pass: true, file });
    console.log(`shot ${s.id} · ${(png.length / 1024) | 0} KB · scroll ${scrollY}`);
  }
  /* ---------- paper geometry, in millimetres ---------- */
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: DESK.width, height: DESK.height, deviceScaleFactor: 1, mobile: false });
  await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
  await cdp.waitFor(() => !!document.querySelector('.sheet .fig'), 12000);
  const geom = [];
  for (const p of PAPER) {
    await cdp.evaluate(`click(document.querySelector('[data-act="paper"][data-v="${p.v}"]'))`);
    await sleep(250);
    // printPage() is what puts print-a3 on the body; the stubbed window.print never fires afterprint,
    // so the class stays on and the sheet can be measured in the state the paper would see.
    await cdp.evaluate(`click(document.querySelector('[data-act="print"]'))`);
    await sleep(250);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    const m = await cdp.evaluate(`(function(){
      const mm = (px) => +(px / 96 * 25.4).toFixed(1);
      const s = document.querySelector('.sheet'), f = document.querySelector('.sheet .fig');
      const cs = getComputedStyle(s);
      return { v: '${p.v}', body: document.body.className, page: cs.page || cs.breakInside || '',
               sheetW: mm(s.getBoundingClientRect().width), figW: mm(f.getBoundingClientRect().width),
               figH: mm(f.getBoundingClientRect().height), overflow: document.documentElement.scrollWidth - innerWidth };
    })()`);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'screen' });
    await cleanPrint();
    geom.push(m);
    console.log(`paper ${p.v} · body="${m.body}" · page=${m.page} · sheet ${m.sheetW} mm · fig ${m.figW}×${m.figH} mm`);
  }
  /* The declared page boxes are what a printer obeys, and no screenshot can show them. */
  const pageRules = await cdp.evaluate(`(function(){
    const out = [];
    for (const sh of document.styleSheets) {
      let rules; try { rules = sh.cssRules; } catch (e) { continue; }
      const walk = (list) => { for (const r of list) {
        if (r.constructor && r.constructor.name === 'CSSPageRule') out.push({ name: r.name || '@', size: r.style.size || '', margin: r.style.margin || '' });
        if (r.cssRules) walk(r.cssRules);
      } };
      walk(rules);
    }
    return out;
  })()`);
  geom.push({ pageRules });
  console.log('@page ' + pageRules.map((r) => `${r.name}{${r.size || '—'}${r.margin ? ' m' + r.margin : ''}}`).join(' '));
  if (UPDATE) {
    writeFileSync(join(GOLD, 'actual', 'report.json'), JSON.stringify({ mode: "update", rows, geom }, null, 1));
    console.log(`\nbaseline seeded: ${rows.filter((r) => r.pass).length}/${SCREENS.length} frames in .e2e/golden/baseline/`);
  } else {
    let bad = 0;
    for (const r of rows) {
      if (!r.pass) { bad++; continue; }
      const base = join(GOLD, 'baseline', r.id + '.png');
      if (!existsSync(base)) { r.pass = false; r.why = 'no baseline — run `npm run golden -- --update`'; bad++; continue; }
      const budget = /phone/.test(r.id) ? BUDGET.phone : BUDGET.default;
      const d = diffPng(decodePng(readFileSync(base)), decodePng(readFileSync(r.file)), budget.maxDelta, budget.maxFrac);
      Object.assign(r, d, { limitDelta: budget.maxDelta, limitFrac: budget.maxFrac });
      if (!d.pass) bad++;
      console.log(`${d.pass ? 'SAME' : 'DIFF'}  ${r.id}  ${d.differing || 0} px (${((d.frac || 0) * 100).toFixed(3)}%) · max step ${d.maxDelta} vs ${budget.maxDelta} · share limit ${(budget.maxFrac * 100).toFixed(1)}%${d.why ? ' — ' + d.why : ''}`);
    }
    writeFileSync(join(GOLD, 'actual', 'report.json'), JSON.stringify({ mode: "compare", rows, geom }, null, 1));
    console.log(`\n${rows.length - bad}/${rows.length} golden frames match the dossier`);
    if (bad) process.exitCode = 1;
  }
} finally {
  close();
  server.close();
  try { rmSync(profile, { recursive: true, force: true }); } catch (e) { void e; }
}
