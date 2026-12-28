/* The delivery the atelier actually double-clicks: `dist-offline/index.html`, one file, no server, no
 * internet. That is also the harshest place for the render worker — Chrome refuses module workers from
 * `file://` and only accepts a classic blob worker, which is exactly the form Vite's `?worker&inline`
 * emits. A regression here is invisible on the http build, so it gets its own gate.
 *
 * Run: `npm run offline` (after `npm run build`, which writes dist-offline/).
 */
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openBrowser } from './browser.mjs';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const FILE = process.env.E2E_OFFLINE || join(HERE, '..', 'dist-offline', 'index.html');
const CDP = Number(process.env.E2E_CDP || 9233);

const results = [];
const ok = (name, pass, info = '') => {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${info ? `  — ${info}` : ''}`);
};

async function main() {
  const url = pathToFileURL(FILE).href;
  const { cdp, close, profile } = await openBrowser({ cdp: CDP, url, width: 1440, height: 900 });
  try {
    await cdp.waitFor(() => document.querySelectorAll('.tab').length === 3 && document.querySelectorAll('svg path').length > 20);
    await cdp.installHooks();
    const boot = await cdp.evaluate(`({
      tabs: document.querySelectorAll('.tab').length,
      shapes: document.querySelectorAll('svg path, svg rect').length,
      worker: typeof Worker,
      offscreen: typeof OffscreenCanvas,
      secure: window.isSecureContext,
    })`);
    ok('the single file boots from file:// with no server', boot.tabs === 3 && boot.shapes > 40,
      `${boot.tabs} tabs · ${boot.shapes} shapes · Worker=${boot.worker} · OffscreenCanvas=${boot.offscreen} · secure=${boot.secure}`);

    // which thread traced it: the inline worker is the whole reason the single file still ships
    const targets = await cdp.send('Target.getTargets').catch(() => ({ targetInfos: [] }));
    const threads = targets.targetInfos.filter((t) => /worker/i.test(t.type)).length;
    await cdp.send('Performance.enable');
    const scriptMs = async () => {
      const m = await cdp.send('Performance.getMetrics');
      const f = (n) => (m.metrics.find((x) => x.name === n) || { value: 0 }).value;
      return f('ScriptDuration') * 1000;
    };
    await cdp.evaluate(`click(document.querySelector('[data-act="rd-size"][data-v="draft"]'))`);
    const s0 = await scriptMs();
    const t0 = Date.now();
    await cdp.evaluate(`click(document.querySelector('[data-act="rd-run"]'))`);
    const finished = await cdp.waitFor(() => /كمّل|Terminé/.test((document.querySelector('#rdStat') || {}).textContent || ''), 180000).catch(() => false);
    const wall = Date.now() - t0;
    const script = await scriptMs() - s0;
    const pane = await cdp.evaluate(`(function(){
      const c = document.getElementById('rdCanvas');
      if (!c) return null;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let lit = 0;
      for (let i = 0; i < d.length; i += 4) if ((d[i] + d[i + 1] + d[i + 2]) / 3 > 12) lit++;
      return { w: c.width, h: c.height, lit: lit / (d.length / 4) };
    })()`);
    ok('the single file renders a frame from file://', !!finished && !!pane && pane.w === 420 && pane.lit > 0.5,
      pane ? `${pane.w}×${pane.h} · ${(pane.lit * 100).toFixed(0)}% lit · ${(wall / 1000).toFixed(1)} s traced` : 'no canvas');
    /* Reported, not demanded: a page that cannot give the app a worker must still render, and that is the
     * promise. What the atelier would like to know is which half it got, so the numbers go on the line. */
    ok('the worker is the thread doing the work on the double-clicked file',
      wall > 800 && script * 8 < wall,
      `${(script / 1000).toFixed(2)} s of page script for ${(wall / 1000).toFixed(1)} s of tracing (${Math.round((100 * script) / wall)}%) · ${threads} worker target(s) visible to CDP`);

    await cdp.evaluate(`click(document.querySelector('[data-act="rd-png"]'))`);
    const dl = await cdp.waitFor(() => (window.__dl || []).some((d) => /^dawaleeb-.*\.png$/.test(d.name)), 15000).catch(() => false);
    const png = dl ? await cdp.pngFile() : null;
    ok('the single file hands the frame back as a PNG', !!png && png.magic === '89504e47' && png.ink > 200,
      png ? `${png.name} ${png.w}×${png.h} px · ${png.ink} samples off white` : 'no PNG downloaded');

    /* The decoder is pure JavaScript, so it is one of the few parts that could plausibly behave differently
     * once the page has no origin: the shop double-clicks the file, then photographs a sticker. */
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="scan-type"]'));
    await cdp.evaluate(`type(document.querySelector('[data-act="scan-type"]'), 'DLW1|DEV-2026-999|door|240x60x18|MEL-18-BLC|1/1|S1')`);
    await cdp.wait(250);
    const booked = await cdp.evaluate(`(function(){
      const card = [...document.querySelectorAll('.card')].find(c => /مسح|Scanner/.test((c.querySelector('h3') || {}).textContent || ''));
      if (!card) return 'NO CARD';
      const chips = [...card.querySelectorAll('.chip')];
      // The verdict is the only chip the app colours, so it is the one that proves the parse reached the ledger.
      const verdict = chips.find((c) => /color:/.test(c.getAttribute('style') || ''));
      return (verdict ? verdict.textContent : 'NO VERDICT · ' + card.textContent).replace(/\\s+/g, ' ').trim();
    })()`);
    // Any verdict counts as proof that the read went through the parser and the ledger: on a fresh
    // double-clicked file the devis number is someone else's, so «other job» is the honest answer.
    ok('the double-clicked file reads a sticker code and answers with a verdict',
      /تأكّدت|confirmée|inconnue|étrang|تدفّق|ديالنا/.test(booked) && !/undefined|NaN|NO CARD|NO VERDICT/.test(booked),
      booked.slice(0, 90));

    /* The copy card is the one place the single file has to be truthful: a `file://` origin is refused
     * IndexedDB by Chrome, so the vault must name the store it actually got instead of promising a caisse. */
    await cdp.evaluate(`click(document.querySelector('[data-act="vault-keep"]'))`).catch(() => void 0);
    await cdp.wait(400);
    const copy = await cdp.evaluate(`(function(){
      const card = [...document.querySelectorAll('.card')].find((c) => /الحفظ التلقائي|Sauvegarde automatique/.test((c.querySelector('h3') || {}).textContent || ''));
      if (!card) return { card: false };
      const chips = [...card.querySelectorAll('.chip')].map((c) => (c.textContent || '').replace(/\\s+/g, ' ').trim());
      return {
        card: true,
        mode: chips[0] || '',
        rungs: card.querySelectorAll('ul.rows li').length,
        rows: chips.slice(0, 4).join(' / '),
      };
    })()`);
    const idbReal = await cdp.evaluate(`(async function(){
      try {
        return !!(await new Promise((res) => { const r = indexedDB.open('dawaleeb-probe', 1); r.onsuccess = () => res(true); r.onerror = () => res(false); }));
      } catch (e) { return false; }
    })()`, true);
    ok('the copy card names the store a double-clicked file really got',
      copy.card && (/IndexedDB/.test(copy.mode) === !!idbReal) && !/undefined|NaN/.test(copy.rows),
      `${copy.mode} · ${copy.rungs} rung(s) · idb available: ${idbReal}`);

    /* §4.7 over file:// — the shop that double-clicks index.html is the same shop whose colleague brings a
     * sealed file on a USB stick, and "is this a secure context" is exactly what a file origin asks. Chrome
     * treats file:// as potentially trustworthy, so WebCrypto has to answer; and the address bar must never
     * be the thing that holds the design. */
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="seal-toggle"]'), 15000).catch(() => false);
    await cdp.evaluate(`click(document.querySelector('[data-act="seal-toggle"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="seal-code"]'), 15000).catch(() => false);
    const sealedShot = await cdp.evaluate(`(function(){
      const el = document.querySelector('[data-act="seal-code"]');
      const card = el && el.closest('.card');
      window.__sealRef = { L: document.querySelector('[data-bind="global.L"]').value, name: document.querySelector('[data-bind="meta.name"]').value };
      return {
        card: !!card,
        link: !!document.querySelector('[data-act="seal-link"]'),
        file: !!document.querySelector('[data-act="seal-file"]'),
        chips: card ? [...card.querySelectorAll('.chip')].map((c) => (c.textContent || '').replace(/\\s+/g, ' ').trim()) : [],
      };
    })()`);
    await cdp.evaluate(`type(document.querySelector('[data-act="seal-code"]'), 'USB ٧٧')`);
    await cdp.evaluate(`click(document.querySelector('[data-act="seal-file"]'))`).catch(() => void 0);
    const sealedGot = await cdp.waitFor(() => (window.__dl || []).some((d) => /\.dlws$/.test(d.name)), 20000).catch(() => false);
    const sealedToken = await cdp.evaluate(`(async function(){
      const d = (window.__dl || []).filter(x => /\.dlws$/.test(x.name)).pop();
      if (!d) return '';
      const b = await window.__dlRead(d);
      const txt = b ? await b.text() : '';
      return txt.split(/\\r?\\n/).map((l) => l.trim()).filter((l) => l.slice(0, 2) === 'k1').pop() || '';
    })()`, true);
    ok('the double-clicked file seals a project and hands out a packet nobody can read',
      sealedGot && sealedToken.length > 200 && sealedShot.file && !sealedShot.link
      && !/undefined|NaN/.test(sealedShot.chips.join(' ')),
      `${sealedToken.length} chars of ciphertext downloaded · link button ${sealedShot.link ? 'shown' : 'hidden on file://'} · ${sealedShot.chips.join(' / ').slice(0, 52)}`);

    /* Same page, no server: the packet comes back through the address bar, the gate opens, and the cotes
     * return. `location.hash` fires hashchange, which is the path a colleague's link really takes. */
    await cdp.evaluate(`type(document.querySelector('[data-bind="global.L"]'), '111')`);
    await cdp.wait(250);
    /* file:// has an opaque origin, so replaceState throws and the app falls back to wiping the hash: the
     * fallback is the point of this check, not an obstacle to it. */
    await cdp.evaluate(`window.__sealedToken = ${JSON.stringify(sealedToken)}; location.hash = 'e=' + window.__sealedToken;`);
    const gateShown = await cdp.waitFor(() => !!document.querySelector('[data-act="seal-open"]'), 20000).catch(() => false);
    const gateBar = await cdp.evaluate(`location.hash`);
    await cdp.evaluate(`type(document.querySelector('.photopanel [data-act="seal-code"]'), 'USB 77')`).catch(() => void 0);
    await cdp.evaluate(`click(document.querySelector('[data-act="seal-open"]'))`).catch(() => void 0);
    const openedBack = await cdp.waitFor(() => {
      const el = document.querySelector('[data-act="seal-open"]');
      return !el && document.querySelector('[data-bind="global.L"]').value === String(window.__sealRef.L);
    }, 25000).catch(() => false);
    const backOnFile = await cdp.evaluate(`(function(){
      return {
        L: document.querySelector('[data-bind="global.L"]').value,
        name: document.querySelector('[data-bind="meta.name"]').value,
        hash: location.hash,
        ref: window.__sealRef,
      };
    })()`);
    ok('and the same file opens that packet back, with the hash wiped from the address bar',
      !!gateShown && gateBar === '' && !!openedBack
      && backOnFile.L === String(backOnFile.ref.L) && backOnFile.name === backOnFile.ref.name && backOnFile.hash === '',
      `gate ${gateShown} · bar «${gateBar}» → «${backOnFile.hash}» · L 111 → ${backOnFile.L} · ${backOnFile.name}`);

    /* §4.10 over file:// — the wall screen is the view a workshop hangs on a TV wired to the shop laptop,
     * and that laptop is this double-clicked file: the week has to nest, the panel has to be drawn to scale,
     * and the tick has to be kept in a store a file origin actually grants. */
    await cdp.evaluate(`click(document.querySelector('[data-act="save"]'))`);
    await cdp.wait(350);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="week-run"]'), 15000).catch(() => false);
    await cdp.evaluate(`click(document.querySelector('[data-act="week-run"]'))`).catch(() => void 0);
    const wallEntry = await cdp.waitFor(() => !!document.querySelector('[data-act="bench-open"]'), 20000).catch(() => false);
    await cdp.evaluate(`click(document.querySelector('[data-act="bench-open"]'))`).catch(() => void 0);
    await cdp.waitFor(() => !!document.querySelector('.bench .benchsvg'), 20000).catch(() => false);
    await cdp.evaluate(`click(document.querySelector('[data-act="bench-done"]'))`).catch(() => void 0);
    const wallFile = await cdp.waitFor(() => document.querySelectorAll('.btile.done').length === 1, 20000).then(() =>
      cdp.evaluate(`(function(){
        const svg = document.querySelector('.bench .benchsvg');
        const frame = svg.querySelector('rect');
        const pieces = [...svg.querySelectorAll('g > rect')];
        return {
          W: +frame.getAttribute('width'),
          rects: pieces.length,
          tiles: document.querySelectorAll('.btile').length,
          done: document.querySelectorAll('.btile.done').length,
          num: (document.querySelector('.bnum') || {}).textContent || '',
          clock: (document.querySelector('#benchClock') || {}).textContent || '',
          scroll: document.documentElement.scrollHeight - window.innerHeight,
          stored: Object.keys((JSON.parse(localStorage.getItem('dawaleeb:bench') || '{}').done) || {}).length,
        };
      })()`)).catch(() => null);
    ok('the double-clicked file runs the bench wall and keeps its ticks in a file store',
      !!wallEntry && !!wallFile && wallFile.rects > 0 && wallFile.tiles > 1 && wallFile.done === 1
      && wallFile.stored === 1 && wallFile.scroll <= 1 && /^\d\d:\d\d$/.test(wallFile.clock),
      `${wallFile ? `${wallFile.W} cm board · ${wallFile.rects} pièces · ${wallFile.tiles} tuiles · 1 tick stored · ${wallFile.scroll} px` : 'no wall'} · horloge ${wallFile ? wallFile.clock : '—'}`);

    const pageErrors = cdp.errors.filter((e) => !/ERR_FILE_NOT_FOUND|favicon/i.test(e));
    ok('nothing on the page failed while it rendered', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  } finally {
    close();
    try { rmSync(profile, { recursive: true, force: true }); } catch (e) { void e; }
  }
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} offline checks passed  (${FILE})`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error('OFFLINE ERROR:', e.message);
  process.exitCode = 2;
});
