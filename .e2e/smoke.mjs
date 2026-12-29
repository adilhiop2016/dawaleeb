/* End-to-end smoke: the built bundle served over http and driven by real headless Chrome.
 * The unit tests prove the maths; this proves the page a client opens still boots, recalculates,
 * nests a week, prints its own documents and exports pictures. Keep it a smoke, not a second suite. */
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.mjs';
import { openBrowser } from './browser.mjs';
import { stickerPng, sampleBoardPng } from './sticker.mjs';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const DIST = process.env.E2E_DIST || join(HERE, '..', 'dist');
const HTTP = Number(process.env.E2E_PORT || 4173);
const CDP = Number(process.env.E2E_CDP || 9223);
const NAME = 'دولاب التجربة';

const results = [];
const ok = (name, pass, info = '') => {
  results.push({ name, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${info ? `  — ${info}` : ''}`);
};

async function main() {
  const server = await start({ root: DIST, port: HTTP });
  const { cdp, close, profile } = await openBrowser({ cdp: CDP, url: `http://127.0.0.1:${HTTP}/`, width: 1440, height: 900 });

  try {
    await cdp.waitFor(() => document.querySelectorAll('.tab').length === 3 && document.querySelectorAll('svg path').length > 20);
    await cdp.installHooks();
    // The stubbed window.print never fires afterprint, so the print-* body classes have to be
    // cleared by hand between documents, otherwise the next measurement reads the previous sheet.
    const cleanPrint = () => cdp.evaluate(`(function(){
      [...document.body.classList].filter((c) => c.indexOf('print-') === 0).forEach((c) => document.body.classList.remove(c));
    })()`);

    const boot = await cdp.evaluate(`({
      tabs: document.querySelectorAll('.tab').length,
      cards: document.querySelectorAll('.card').length,
      paths: document.querySelectorAll('svg path, svg rect').length,
      title: document.title,
    })`);
    ok('the built bundle boots in a real browser', boot.tabs === 3 && boot.cards > 0 && boot.paths > 40,
      `${boot.title} · ${boot.cards} cards · ${boot.paths} shapes`);

    /* ---------- reactivity: the engine still drives the page ---------- */
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.nomen .foot'));
    const piecesNow = () => cdp.evaluate(`(function(){
      const row = [...document.querySelectorAll('.nomen .foot')].find(r => /مجموع|Total/.test(r.textContent));
      return row ? Number(row.querySelectorAll('.nn')[0].textContent.trim()) : 0;
    })()`);
    const before = await cdp.evaluate(`({
      caps: [...document.querySelectorAll('.sheet .fig .cap')].map(c => c.textContent.trim()),
    })`);
    const n0 = await piecesNow();
    await cdp.evaluate(`click(document.querySelector('[data-act="add-module"]'))`);
    await cdp.wait(300);
    const n1 = await piecesNow();
    ok('adding a column recalculates the nomenclature', n0 > 4 && n1 > n0, `${n0} → ${n1} pieces`);
    await cdp.evaluate(`click(document.querySelector('[data-act="del-module"][data-m="1"]'))`);
    await cdp.wait(300);

    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-bind="global.L"]'));
    await cdp.evaluate(`type(document.querySelector('[data-bind="global.L"]'), '280');
      type(document.querySelector('[data-bind="meta.name"]'), '${NAME}');`);
    await cdp.wait(250);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.sheet .mut'));
    const repainted = await cdp.evaluate(`({
      dims: document.querySelector('.sheet .mut').textContent,
      caps: [...document.querySelectorAll('.sheet .fig .cap')].map(c => c.textContent.trim()),
    })`);
    ok('a cote change repaints the prancha and its scales', /280/.test(repainted.dims)
      && repainted.caps.join('|') !== before.caps.join('|'), `${repainted.dims} · ${repainted.caps[0]}`);

    /* ---------- the room editor: dragging a wall is the same number the field holds ---------- */
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-bind="room.on"]'));
    await cdp.evaluate(`(function(){ const c = document.querySelector('[data-bind="room.on"]');
      c.checked = true; c.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await cdp.waitFor(() => !!document.querySelector('.roomedit [data-h="off"]'));
    const roomVal = (k) => cdp.evaluate(`Number(document.querySelector('[data-bind="room.${k}"]').value)`);
    const off0 = await roomVal('off');
    const l0 = await roomVal('L');
    await cdp.evaluate(`drag(document.querySelector('.roomedit [data-h="off"]'), 70, 0)`);
    await cdp.wait(150);
    const off1 = await roomVal('off');
    ok('dragging the wardrobe along the wall moves the déport', off1 > off0 + 8, `${off0} → ${off1} cm`);
    await cdp.evaluate(`drag(document.querySelector('.roomedit [data-h="L"]'), 90, 0)`);
    await cdp.wait(150);
    const l1 = await roomVal('L');
    ok('pulling the right wall widens the flat', l1 > l0 + 8, `${l0} → ${l1} cm`);
    await cdp.evaluate(`(function(){ const el = document.querySelector('.roomedit [data-h="off"]');
      el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft', shiftKey: true })); })()`);
    await cdp.wait(150);
    ok('the keyboard moves the same handle', (await roomVal('off')) === off1 - 10, `back to ${await roomVal('off')} cm`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.sheet .mut'));
    const sheetRoom = await cdp.evaluate(`(function(){
      const s = [...document.querySelectorAll('.sheet svg')].map(x => x.outerHTML).join('');
      return { metres: /\\d,\\d\\d × \\d,\\d\\d/.test(s), cote: s.indexOf('>${off1}') > -1 };
    })()`);
    ok('the printed plan carries the dragged room', sheetRoom.metres && sheetRoom.cote,
      `metres ${sheetRoom.metres} · déport ${sheetRoom.cote ? off1 : 'missing'}`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-bind="global.L"]'));
    // Leave the sheet as the rest of the smoke found it: the room is an opt-in, and switching it back off
    // is also the proof that nothing the drag wrote is sticky.
    await cdp.evaluate(`(function(){ const c = document.querySelector('[data-bind="room.on"]');
      c.checked = false; c.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await cdp.wait(200);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.sheet .mut'));
    const roomGone = await cdp.evaluate(`([...document.querySelectorAll('.sheet svg')].map(s => s.outerHTML).join('').indexOf('3,40') < 0)`);
    ok('switching the room off gives the old sheet back', roomGone);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-bind="global.L"]'));
    /* ---------- the traced room: a hand-drawn ring is a drawing decision, never a cut-list one ----------
     * The unit tests prove roomOf() widens the ring around the carcass; nothing here yet proved that the
     * button a shop actually presses exists, that the typed fields lock when they stop being true, and
     * that a diagonal wall does not leak NaN into the printed sheet. */
    await cdp.evaluate(`(function(){ const c = document.querySelector('[data-bind="room.on"]');
      c.checked = true; c.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="room-shape"]'));
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.nomen .foot'));
    const cutTyped = await piecesNow();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="room-shape"]'));
    await cdp.evaluate(`click(document.querySelector('[data-act="room-shape"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('.roomedit [data-h^="c"]').length >= 4);
    const traced = await cdp.evaluate(`({
      handles: document.querySelectorAll('.roomedit [data-h^="c"]').length,
      locked: ['L', 'D', 'off'].every((k) => document.querySelector('[data-bind="room.' + k + '"]').disabled),
    })`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.nomen .foot'));
    const planTraced = await cdp.evaluate(`(function(){
      const s = [...document.querySelectorAll('.sheet svg')].map((x) => x.outerHTML).join('');
      return { junk: /NaN|undefined/.test(s), metres: /\\d,\\d\\d × \\d,\\d\\d/.test(s) };
    })()`);
    ok('tracing the walls leaves the cut list alone and the plan clean',
      traced.handles === 4 && traced.locked && (await piecesNow()) === cutTyped && !planTraced.junk && planTraced.metres,
      `${traced.handles} sommets · ${cutTyped} pièces · fields locked ${traced.locked} · NaN ${planTraced.junk}`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.roomedit [data-h="c1"]'));
    const cornerAt = () => cdp.evaluate(`(function(){ const el = document.querySelector('.roomedit [data-h="c1"]');
      return [Number(el.getAttribute('cx')), Number(el.getAttribute('cy'))]; })()`);
    /* Two drags, because the bug was in the mapping and not in the handler: the figure fits its own
     * viewBox to the card, and the card is wider than the room, so Chrome letterboxes the sides. Reading
     * the pointer off `getBoundingClientRect` alone scaled X by the wrong factor AND ignored the pad —
     * a horizontal pull moved the corner by a centimetre while a purely vertical one slid it 90 cm. */
    const cA = await cornerAt();
    await cdp.evaluate(`drag(document.querySelector('.roomedit [data-h="c1"]'), -70, 0)`);
    await cdp.wait(200);
    const cB = await cornerAt();
    ok('a horizontal pull moves a corner sideways and nothing else',
      Math.abs(cB[0] - cA[0]) > 20 && Math.abs(cB[1] - cA[1]) < 2, `${cA} → ${cB}`);
    const cC = await cornerAt();
    await cdp.evaluate(`drag(document.querySelector('.roomedit [data-h="c1"]'), 0, -60)`);
    await cdp.wait(200);
    const cD = await cornerAt();
    ok('a vertical pull opens the depth without dragging the wall',
      Math.abs(cD[1] - cC[1]) > 20 && Math.abs(cD[0] - cC[0]) < 2, `${cC} → ${cD}`);
    await cdp.evaluate(`click(document.querySelector('[data-act="room-add"]'))`);
    await cdp.wait(150);
    const five = await cdp.evaluate(`document.querySelectorAll('.roomedit [data-h^="c"]').length`);
    await cdp.evaluate(`click(document.querySelector('[data-act="room-del"]'))`);
    await cdp.wait(150);
    const four = await cdp.evaluate(`document.querySelectorAll('.roomedit [data-h^="c"]').length`);
    ok('a sommet is added and removed without breaking the ring', five === 5 && four === 4, `${five} → ${four}`);
    await cdp.evaluate(`click(document.querySelector('[data-act="room-rect"]'))`);
    await cdp.waitFor(() => !document.querySelector('.roomedit [data-h^="c"]'));
    const backRect = await cdp.evaluate(`({
      handles: document.querySelectorAll('.roomedit [data-h^="c"]').length,
      free: !document.querySelector('[data-bind="room.L"]').disabled,
    })`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.nomen .foot'));
    const planRect = await cdp.evaluate(`(function(){
      const s = [...document.querySelectorAll('.sheet svg')].map((x) => x.outerHTML).join('');
      return /NaN|undefined/.test(s);
    })()`);
    ok('« Rectangle » returns the typed fields and the same pieces',
      backRect.handles === 0 && backRect.free && (await piecesNow()) === cutTyped && !planRect,
      `${backRect.handles} sommets · editable ${backRect.free}`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-bind="global.L"]'));
    // The close-up is a lens switch on the render card: it selects, it survives the settings file, it
    // goes back, and it must not quietly spin up a path tracer the shop did not press.
    const framed = await cdp.evaluate(`(function(){
      const b = document.querySelector('[data-act="rd-frame"][data-v="in"]');
      if (!b) return { found: false };
      const saved = () => (JSON.parse(localStorage.getItem('dawaleeb:settings') || '{}').rd || {}).frame;
      const on = (v) => document.querySelector('[data-act="rd-frame"][data-v="' + v + '"]').classList.contains('on');
      click(b);
      const inState = { on: on('in'), full: on('full'), saved: saved() };
      click(document.querySelector('[data-act="rd-frame"][data-v="full"]'));
      return {
        found: true, inState,
        back: on('full') && !on('in') && saved() === 'full',
        launched: !document.querySelector('#rdCanvas.off'),
      };
    })()`);
    ok('the interior framing selects, persists and reverses without launching a render',
      framed.found && framed.inState.on && !framed.inState.full && framed.inState.saved === 'in' && framed.back && !framed.launched,
      `found ${framed.found} · «in» ${framed.inState && framed.inState.on} · «full» still on ${framed.inState && framed.inState.full} · saved ${framed.inState && framed.inState.saved} · back ${framed.back} · tracer launched ${framed.launched}`);

    /* «تعزيز الدقة» continues a paused poster; it must never light up on a quick size, where the frame is
     * already finished and a press would only re-render it from zero. The ladder itself is checked from the
     * chip the card advertises, so a silent change of the 4K rung fails here too. */
    const sizeChip = () => cdp.evaluate(`(function(){
      const c = [...document.querySelectorAll('.chip')].find((x) => /×/.test(x.textContent));
      return c ? c.textContent : '';
    })()`);
    await cdp.evaluate(`click(document.querySelector('[data-act="rd-size"][data-v="draft"]'))`);
    // ScriptDuration is page-level, so it is the honest witness of which thread traced the light.
    await cdp.send('Performance.enable');
    const scriptMs = async () => {
      const m = await cdp.send('Performance.getMetrics');
      const f = (n) => (m.metrics.find((x) => x.name === n) || { value: 0 }).value;
      return f('ScriptDuration') * 1000;
    };
    const s0 = await scriptMs();
    const t0 = Date.now();
    await cdp.evaluate(`click(document.querySelector('[data-act="rd-run"]'))`);
    /* A cold «تصيير» used to paint a node the card had already thrown away: rdRun() attaches, its own
     * render() replaces that node, and because the re-attach waited for the first accumulator, every band
     * landed on a detached canvas. The chip counted up over a 300×150 sliver and the picture only appeared
     * when the tier finished — for a poster, minutes of believing the machine is drawing nothing. The honest
     * witness is the canvas carrying the tier's size while the frame is still being gathered. */
    const liveAt = await cdp.waitFor(() => document.querySelector('#rdCanvas').width === 420, 4000).catch(() => false);
    const live = await cdp.evaluate(`({
      w: document.querySelector('#rdCanvas').width, h: document.querySelector('#rdCanvas').height,
      stat: (document.querySelector('#rdStat') || {}).textContent,
    })`);
    ok('the pane shows the frame while the tracer is still gathering it', !!liveAt,
      `canvas ${live.w}×${live.h} under «${live.stat}»${liveAt ? '' : ' — attached only after ${(Date.now() - t0) / 1000}s'}`);
    await cdp.waitFor(() => /كمّل|Terminé/.test((document.querySelector('#rdStat') || {}).textContent || ''), 180000);
    const wall = Date.now() - t0;
    const script = await scriptMs() - s0;
    const quick = await cdp.evaluate(`({
      refine: !document.querySelector('[data-act="rd-refine"]').disabled,
      stat: (document.querySelector('#rdStat') || {}).textContent,
    })`);
    const draftChip = await sizeChip();
    await cdp.evaluate(`click(document.querySelector('[data-act="rd-size"][data-v="ultra"]'))`);
    await cdp.waitFor(() => /3840/.test((function(){const c=[...document.querySelectorAll('.chip')].find((x)=>/×/.test(x.textContent));return c?c.textContent:''})()), 8000);
    const posterChip = await sizeChip();
    const posterBtn = await cdp.evaluate(`!document.querySelector('[data-act="rd-refine"]').disabled`);
    await cdp.evaluate(`click(document.querySelector('[data-act="rd-size"][data-v="preview"]'))`);
    ok('«تعزيز الدقة» belongs to the poster tier alone',
      !quick.refine && !posterBtn && /3840×2160/.test(posterChip) && /420×280/.test(draftChip),
      `مسودة chip «${draftChip}» · 4K chip «${posterChip}» · enabled after a quick frame ${quick.refine} · with no frame ${posterBtn}`);

    /* The tracer runs in a worker now, and the promise that buys is a number: the page stays cheap while a
     * frame cooks, and the pane still receives the pixels. A مسودة traced on this thread would show its
     * whole wall time inside ScriptDuration; off-thread the page only pays for the card's DOM. The bound is
     * a ratio rather than a constant so that a slower laptop fails for the right reason. */
    await cdp.wait(400);
    const pane = await cdp.evaluate(`(function(){
      const c = document.getElementById('rdCanvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let lit = 0;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) {
        const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
        sum += l;
        if (l > 12) lit++;
      }
      return { w: c.width, h: c.height, lit: lit / (d.length / 4), mean: +(sum / (d.length / 4)).toFixed(1) };
    })()`);
    ok('the render runs off the main thread and still fills the pane',
      wall > 800 && script * 8 < wall && pane.w === 420 && pane.h === 280 && pane.lit > 0.5,
      `${(wall / 1000).toFixed(1)} s traced · ${(script / 1000).toFixed(2)} s of page script (${Math.round((100 * script) / wall)}%) · ${pane.w}×${pane.h} canvas ${(pane.lit * 100).toFixed(0)}% lit, mean ${pane.mean}`);

    /* The file is encoded by the thread that holds the pixels and downloaded by the page that holds the
     * document, so both halves are checked here: a worker that never answers would leave the button dead,
     * and a blob the page never revokes parks a 4K image in RAM for the rest of the session. */
    await cdp.evaluate(`click(document.querySelector('[data-act="rd-png"]'))`);
    const rdGone = await cdp.waitFor(() => (window.__dl || []).some((d) => /^dawaleeb-.*\.png$/.test(d.name)), 15000).catch(() => false);
    const rdPng = rdGone ? await cdp.pngFile() : null;
    ok('the worker hands its frame back as a PNG the page downloads',
      !!rdPng && rdPng.magic === '89504e47' && rdPng.w === 420 && rdPng.h === 280 && rdPng.ink > 200,
      rdPng ? `${rdPng.name} ${rdPng.w}×${rdPng.h} px · ${rdPng.ink} samples off white`
        : `no render PNG (dl=${(await cdp.evaluate(`(window.__dl||[]).map(d=>d.name)`)).join(',')})`);

    /* «إلغاء قابل عند تغيير المشهد»: a poster costs minutes, so the run is cut the moment a cote moves
     * instead of finishing a picture of a wardrobe nobody ordered. Two halves have to hold — the thread
     * stops sending frames, and the chip keeps saying the plan changed rather than letting the trailing
     * state message write a percentage back over it. */
    await cdp.evaluate(`click(document.querySelector('[data-act="rd-size"][data-v="preview"]'))`);
    await cdp.evaluate(`click(document.querySelector('[data-act="rd-run"]'))`);
    await cdp.waitFor(() => /تصيير…|Calcul…/.test((document.querySelector('#rdStat') || {}).textContent || ''), 20000);
    const frameHash = () => cdp.evaluate(`(function(){
      const c = document.getElementById('rdCanvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 997) h = ((h * 31) + d[i]) | 0;
      return h;
    })()`);
    const live0 = await frameHash();
    await cdp.wait(700);
    const moving = (await frameHash()) !== live0;
    await cdp.evaluate(`type(document.querySelector('[data-bind="global.L"]'), '250')`);
    await cdp.wait(900);
    const cut = await cdp.evaluate(`({
      stat: (document.querySelector('#rdStat') || {}).textContent,
      stopped: !!document.querySelector('[data-act="rd-stop"]').disabled,
    })`);
    const after0 = await frameHash();
    await cdp.wait(900);
    const frozen = (await frameHash()) === after0;
    await cdp.evaluate(`type(document.querySelector('[data-bind="global.L"]'), '280')`);
    await cdp.wait(200);
    ok('a cote change cancels the render in flight and says so',
      moving && cut.stopped && /تبدّل|modifié/.test(cut.stat) && frozen,
      `frames moving before ${moving} · stop released ${cut.stopped} · chip «${cut.stat}» · frames frozen after ${frozen}`);

    /* ---------- the order book ---------- */
    await cdp.evaluate(`click(document.querySelector('[data-act="save"]'))`);
    await cdp.wait(200);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="auto-ref"]'));
    await cdp.evaluate(`click(document.querySelector('[data-act="auto-ref"]'));
      type(document.querySelector('[data-bind="meta.client"]'), 'كريم بناني');`);
    await cdp.wait(200);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="save"]'));
    await cdp.evaluate(`click(document.querySelector('[data-act="save"]'))`);
    await cdp.wait(250);
    const book = await cdp.evaluate(`(function(){
      const idx = JSON.parse(localStorage.getItem('dawaleeb:index') || '[]');
      return idx.map(r => ({ name: r.name, ref: (r.data.meta || {}).ref || '' }));
    })()`);
    ok('saving writes the devis to the book with a reference',
      book.some((b) => b.name === NAME && /^DEV-\d{4}-\d{3}$/.test(b.ref)), JSON.stringify(book));

    /* ---------- the documents that go to the printer ---------- */
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="print-devis"]'));
    await cdp.evaluate(`click(document.querySelector('[data-act="print-devis"]'))`);
    await cdp.waitFor(() => (window.__printed || 0) > 0);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    const devis = await cdp.evaluate(`(function(){
      const shown = [...document.querySelectorAll('section .card')]
        .filter((c) => getComputedStyle(c).display !== 'none').map((c) => c.className);
      const d = document.querySelector('.card.devis');
      return { called: window.__printed, shown, total: d ? d.textContent.replace(/\\s+/g, ' ').slice(0, 1200) : '' };
    })()`);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'screen' });
    ok('only the devis card reaches the paper',
      devis.called > 0 && devis.shown.length === 1 && /devis/.test(devis.shown[0]) && /المجموع|Total/.test(devis.total),
      `${devis.shown.length} card(s) printed: ${devis.shown.join(',')}`);
    await cleanPrint();

    await cdp.evaluate(`click(document.querySelector('[data-act="week-run"]'))`);
    await cdp.waitFor(() => !!document.querySelector('table.week'));
    const week = await cdp.evaluate(`(function(){
      const foot = [...document.querySelectorAll('table.week tfoot td')].map(td => td.textContent.trim());
      return { mats: document.querySelectorAll('table.week tbody tr').length, sheets: Number(foot[2] || 0), alone: Number(foot[3] || 0) };
    })()`);
    ok('the weekly plan nests the book and saves boards', week.mats > 0 && week.sheets > 0 && week.sheets <= week.alone,
      `${week.sheets} plateaux vs ${week.alone} cut apart`);

    /* The bidi guard is measured on the layout, not on the markup: a range per digit has to march rightward
     * even though the paragraph itself runs the other way. */
    const weekOrder = await cdp.evaluate(`(function(){
      const cell = document.querySelector('table.week tbody td.n');
      const wrap = cell && cell.querySelector('bdi');
      const node = wrap && wrap.firstChild && wrap.firstChild.nodeType === 3 ? wrap.firstChild : null;
      if (!node) return { order: 'none', marked: false, txt: cell ? cell.textContent.trim() : '' };
      const t = node.nodeValue;
      const rg = document.createRange();
      let prev = -Infinity;
      let ok = true;
      for (let i = 0; i < t.length; i++) {
        if (!/[0-9]/.test(t[i])) continue;
        rg.setStart(node, i);
        rg.setEnd(node, i + 1);
        const x = rg.getBoundingClientRect().left;
        if (x < prev) ok = false;
        prev = x;
      }
      return { order: ok ? 'ltr' : 'swapped', marked: true, txt: t.trim() };
    })()`);
    ok('the week table reads its plate format left to right, not turned by the Arabic paragraph',
      weekOrder.order === 'ltr' && weekOrder.marked,
      `«${weekOrder.txt}» laid ${weekOrder.order} · bidi mark ${weekOrder.marked}`);

    /* One sweep, because a guard is only worth what it covers: every × run painted anywhere on the page is
     * measured, so a card added later without the guard fails here instead of shipping a turned cote. */
    const sweepTurned = () => cdp.evaluate(`(function(){
      const X = String.fromCharCode(215);
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let runs = 0;
      const bad = [];
      while (walk.nextNode()) {
        const t = walk.currentNode;
        if (!t.parentElement || t.parentElement.closest('svg')) continue;
        if (t.nodeValue.indexOf(X) < 0) continue;
        const parts = t.nodeValue.split(X);
        const xs = [];
        let at = 0;
        for (let k = 0; k < parts.length; k++) {
          const m = /[0-9][0-9.,]*/.exec(parts[k]);
          if (m) {
            const rg = document.createRange();
            rg.setStart(t, at + m.index);
            rg.setEnd(t, at + m.index + m[0].length);
            const b = rg.getBoundingClientRect();
            if (b.width > 0) xs.push({ s: m[0], left: b.left });
          }
          at += parts[k].length + 1;
        }
        if (xs.length < 2) continue;
        runs++;
        for (let k = 1; k < xs.length; k++) {
          if (xs[k].left < xs[k - 1].left) { bad.push(t.nodeValue.trim().slice(0, 34)); break; }
        }
      }
      return { runs: runs, bad: bad.length, sample: bad.slice(0, 2) };
    })()`, true);
    const onProd = await sweepTurned();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.nomen .foot'));
    const onSheet = await sweepTurned();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('table.week'));
    ok('no painted cote on the page reads backwards, devis sheet or nomenclature',
      onProd.bad === 0 && onSheet.bad === 0 && onProd.runs > 0 && onSheet.runs > 0,
      `${onProd.runs} run(s) on the devis page · ${onSheet.runs} on the nomenclature · ${onProd.bad + onSheet.bad} turned${onProd.sample.concat(onSheet.sample).length ? ' · ' + onProd.sample.concat(onSheet.sample).join(' // ') : ''}`);

    await cdp.evaluate(`click(document.querySelector('[data-act="week-print"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('#printWeek .bpi').length > 0);
    const slips = await cdp.evaluate(`({
      boards: document.querySelectorAll('#printWeek .bs').length,
      lines: document.querySelectorAll('#printWeek .bpi').length,
      dotted: [...document.querySelectorAll('#printWeek .bpi')].filter(s => /\\d\\.\\d/.test(s.textContent)).length,
    })`);
    await cleanPrint();
    ok('the bench slips list every piece of the week', slips.boards > 0 && slips.lines > 0 && slips.dotted === 0,
      `${slips.boards} plateaux · ${slips.lines} cotes, no dot decimals`);

    /* §4.10 — وضع الورشة. The wall screen is judged the way a saw operator reads it: one panel, drawn to
     * scale, no scrolling, and a tick that is still there tomorrow. */
    await cdp.evaluate(`click(document.querySelector('[data-act="bench-open"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.bench .benchsvg'));
    const wallscreen = await cdp.evaluate(`(function(){
      const svg = document.querySelector('.bench .benchsvg');
      const vb = svg.getAttribute('viewBox').split(/\\s+/).map(Number);
      const frame = svg.querySelector('rect');
      const pieces = [...svg.querySelectorAll('g > rect')].map((r) => ({
        x: +r.getAttribute('x'), y: +r.getAttribute('y'), w: +r.getAttribute('width'), h: +r.getAttribute('height'),
      }));
      const head = (document.querySelector('.bhead') || {}).textContent || '';
      // A cote that spills over its neighbour reads as the cote of the wrong part, so the wall is judged on
      // the boxes the browser really laid out, transform included.
      const labels = [...svg.querySelectorAll('g')].map((g) => {
        const r = g.querySelector('rect').getBoundingClientRect();
        const t = g.querySelector('text.blab');
        if (!t) return null;
        const b = t.getBoundingClientRect();
        return { out: b.left < r.left - 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 1, txt: t.textContent };
      }).filter(Boolean);
      // Bidi, measured the only way it can be: the digits have to march left to right even on an Arabic wall.
      const order = (el, x) => {
        if (!el || !el.firstChild) return 'none';
        const t = el.textContent;
        const rg = document.createRange();
        let prev = -Infinity;
        for (let i = 0; i < t.length; i++) {
          if (!/[0-9]/.test(t[i])) continue;
          rg.setStart(el.firstChild, i);
          rg.setEnd(el.firstChild, i + 1);
          const at = x ? x(el, i) : rg.getBoundingClientRect().left;
          if (at < prev) return 'swapped';
          prev = at;
        }
        return 'ltr';
      };
      const bdim = document.querySelector('.bdim bdi');
      let flat = 0;
      let flatOk = 0;
      svg.querySelectorAll('text.blab').forEach((el) => {
        if (el.getAttribute('transform')) return;
        flat += 1;
        if (order(el, (e, i) => e.getStartPositionOfChar(i).x) === 'ltr') flatOk += 1;
      });
      return {
        bidi: order(bdim),
        flat,
        flatOk,
        tiles: document.querySelectorAll('.btile').length,
        num: (document.querySelector('.bnum') || {}).textContent || '',
        spilled: labels.filter((l) => l.out).length,
        dots: labels.filter((l) => /\\d\\.\\d/.test(l.txt)).length,
        sample: (labels[0] || {}).txt || '',
        labelled: labels.length,
        vbW: vb[2], vbH: vb[3], frameW: +frame.getAttribute('width'), frameH: +frame.getAttribute('height'),
        head: head.replace(/\\s+/g, ' ').trim().slice(0, 46),
        inside: pieces.every((p) => p.x >= 0 && p.y >= 0 && p.x + p.w <= +frame.getAttribute('width') + 1e-6 && p.y + p.h <= +frame.getAttribute('height') + 1e-6),
        rects: pieces.length,
        jobs: document.querySelectorAll('.bleg .bjob').length,
        clock: (document.querySelector('#benchClock') || {}).textContent || '',
        scroll: document.documentElement.scrollHeight - window.innerHeight,
        dark: getComputedStyle(document.querySelector('.bench')).backgroundColor,
      };
    })()`);
    ok('the bench screen shows one panel at a time, drawn to scale, with nothing to scroll',
      wallscreen.rects > 0 && wallscreen.inside && wallscreen.tiles > 1 && /^1\//.test(wallscreen.num.replace(/\s/g, ''))
      && wallscreen.scroll <= 1 && wallscreen.frameW >= 100 && wallscreen.vbW > wallscreen.frameW
      && wallscreen.labelled === wallscreen.rects && wallscreen.spilled === 0,
      `${wallscreen.num} · ${wallscreen.frameW}×${wallscreen.frameH} cm in a ${Math.round(wallscreen.vbW)}×${Math.round(wallscreen.vbH)} view · ${wallscreen.rects} pièces (${wallscreen.labelled} labels, ${wallscreen.spilled} spilling) · ${wallscreen.tiles} tuiles · ${wallscreen.scroll} px of scroll · ${wallscreen.dark}`);
    ok('and it names the devis on the panel plus the hour for the bench', wallscreen.jobs > 0 && /^\d\d:\d\d$/.test(wallscreen.clock)
      && wallscreen.dots === 0,
      `${wallscreen.jobs} legend line(s) · horloge ${wallscreen.clock} · cote «${wallscreen.sample}» · ${wallscreen.head}`);
    ok('the cotes keep their order, because an Arabic paragraph would turn the panel around',
      wallscreen.bidi === 'ltr' && wallscreen.flat > 0 && wallscreen.flatOk === wallscreen.flat,
      `en-tête ${wallscreen.bidi} · ${wallscreen.flatOk}/${wallscreen.flat} label(s) laid left to right`);

    await cdp.evaluate(`click(document.querySelector('[data-act="bench-done"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('.btile.done').length === 1);
    const ticked = await cdp.evaluate(`({
      num: (document.querySelector('.bnum') || {}).textContent || '',
      done: document.querySelectorAll('.btile.done').length,
      prog: (document.querySelector('.bprog b') || {}).textContent || '',
    })`);
    ok('a tick marks the panel and the wall moves on to the next one nobody cut',
      ticked.done === 1 && /^2\//.test(ticked.num.replace(/\s/g, '')) && /^1\//.test(ticked.prog),
      `${ticked.prog} coupés · écran ${ticked.num.trim()}`);

    // The real question at a bench is whether the screen remembers over a night, so the page is reloaded.
    await cdp.send('Page.reload', { ignoreCache: true });
    await cdp.waitFor(() => document.querySelectorAll('.tab').length === 3 && document.querySelectorAll('svg path').length > 20);
    await cdp.installHooks();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="week-run"]'));
    await cdp.evaluate(`click(document.querySelector('[data-act="week-run"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="bench-open"]'));
    await cdp.evaluate(`click(document.querySelector('[data-act="bench-open"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.bench .btile.done'));
    const morning = await cdp.evaluate(`({
      done: document.querySelectorAll('.btile.done').length,
      num: (document.querySelector('.bnum') || {}).textContent || '',
      stored: (JSON.parse(localStorage.getItem('dawaleeb:bench') || '{}').done || {}),
    })`);
    ok('the ticks survive a reload of the same week, and the screen resumes where the saw stopped',
      morning.done === 1 && Object.keys(morning.stored).length === 1 && /^2\//.test(morning.num.replace(/\s/g, '')),
      `${morning.done} board ticked · resume ${morning.num.trim()} · stored ${Object.keys(morning.stored).length} key(s)`);

    await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    const back1 = await cdp.evaluate(`(document.querySelector('.bnum') || {}).textContent || ''`);
    await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))`);
    await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))`);
    const fwd3 = await cdp.evaluate(`(document.querySelector('.bnum') || {}).textContent || ''`);
    ok('the arrows follow the way the strip reads, right to left on an Arabic wall',
      /^1\//.test(back1.replace(/\s/g, '')) && /^3\//.test(fwd3.replace(/\s/g, '')),
      `→ ${back1.trim()} · ←← ${fwd3.trim()}`);

    await cdp.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await cdp.waitFor(() => !document.querySelector('.bench') && !!document.querySelector('header.top'));
    const out = await cdp.evaluate(`({
      bench: !!document.querySelector('.bench'),
      tabs: document.querySelectorAll('.tab').length,
      stored: !!localStorage.getItem('dawaleeb:bench'),
    })`);
    ok('Esc puts the app back and the week keeps its ticks for tomorrow',
      !out.bench && out.tabs === 3 && out.stored, `bench ${out.bench} · ${out.tabs} tabs · progress stored: ${out.stored}`);

    await cdp.evaluate(`click(document.querySelector('[data-act="labels-print"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('#printLabels .label').length > 0);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    const labels = await cdp.evaluate(`(function(){
      const l = document.querySelector('#printLabels .label');
      const r = l.getBoundingClientRect();
      const mm = (px) => Math.round(px / 96 * 25.4);
      return {
        n: document.querySelectorAll('#printLabels .label').length,
        qr: document.querySelectorAll('#printLabels .label .lq svg').length,
        w: mm(r.width), h: mm(r.height),
        page: getComputedStyle(document.querySelector('.labelsdoc')).page,
      };
    })()`);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'screen' });
    await cleanPrint();
    ok('stickers print 3 across at 62 × 40 mm with a QR each',
      labels.n > 0 && labels.qr === labels.n && Math.abs(labels.w - 62) <= 2 && Math.abs(labels.h - 40) <= 2,
      `${labels.n} stickers · ${labels.w}×${labels.h} mm · page ${labels.page}`);

    /* ---------- scanning the stickers back ---------- */
    // The CSV is the app's own list of payloads, so the smoke feeds the field what the printer printed
    // instead of inventing a code that happens to parse.
    await cdp.evaluate(`click(document.querySelector('[data-act="labels-csv"]'))`);
    await cdp.waitFor(() => (window.__dl || []).some((d) => /^etiquettes-.*\.csv$/.test(d.name)), 8000);    const csvText = await cdp.evaluate(`(async function(){
      const d = window.__dl.filter(x => /^etiquettes-.*\\.csv$/.test(x.name)).pop();
      const b = await window.__dlRead(d);
      return b ? await b.text() : '';
    })()`, true);
    const codes = (String(csvText).match(/DLW1\|[^\r\n"]+/g) || []);
    const scanStat = () => cdp.evaluate(`(function(){
      const card = [...document.querySelectorAll('.card')].find(c => /مسح|Scanner/.test(c.querySelector('h3') ? c.querySelector('h3').textContent : ''));
      if (!card) return null;
      const chip = card.querySelector('h3 .chip');
      const bar = card.querySelector('.scanbar i');
      return {
        counter: chip ? chip.textContent.trim() : '',
        pct: bar ? bar.getAttribute('style') : '',
        status: (card.querySelector('.chip[style*="color"]') || {}).textContent || '',
        camera: !!card.querySelector('[data-act="scan-cam"]'),
        field: !!card.querySelector('[data-act="scan-type"]'),
      };
    })()`);
    const sc0 = await scanStat();
    ok('the bench gets a scanner card with a camera, a photo input and a typed field',
      !!sc0 && sc0.field && /^0\/[1-9]/.test(sc0.counter), `${sc0 && sc0.counter} · camera ${sc0 && sc0.camera} · ${codes.length} printed codes`);
    if (codes.length) {
      await cdp.evaluate(`type(document.querySelector('[data-act="scan-type"]'), '${codes[0]}')`);
      await cdp.wait(250);
      const sc1 = await scanStat();
      ok('a typed or wedged code points the piece and moves the counter',
        /^1\/[1-9]/.test(sc1.counter) && /تأكّدت|confirmée/i.test(sc1.status), `${sc1.counter} · ${sc1.status.trim().slice(0, 70)}`);
      await cdp.evaluate(`type(document.querySelector('[data-act="scan-type"]'), 'https://example.com/not-ours')`);
      await cdp.wait(250);
      const sc2 = await scanStat();
      ok('a code from another system is refused and changes nothing',
        /^1\/[1-9]/.test(sc2.counter) && /étrang|ما ماشي من/i.test(sc2.status), `${sc2.counter} · ${sc2.status.trim().slice(0, 70)}`);
      await cdp.evaluate(`click(document.querySelector('[data-act="scan-clear"]'))`);
      await cdp.wait(250);
      const sc3 = await scanStat();
      ok('the count can be reset without touching the plan', /^0\/[1-9]/.test(sc3.counter), sc3.counter);
      /* The photograph, because that is what a shop actually does, and it is the only check that runs the
       * whole chain: <img> decode, canvas downscale, binarisation, finder patterns, corner search, ledger. */
      const shot = join(tmpdir(), 'dawaleeb-sticker.png');
      const made = stickerPng(shot, codes[0]);
      const doc = await cdp.send('DOM.getDocument');
      const hit = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '[data-act="scan-file"]' });
      let photographed = 'no file input';
      if (hit.nodeId) {
        await cdp.send('DOM.setFileInputFiles', { nodeId: hit.nodeId, files: [shot] });
        await cdp.wait(1800);
        const sc4 = await scanStat();
        photographed = `${sc4.counter} · ${sc4.status.trim().slice(0, 60)}`;
        ok('a photograph of the sticker reads in the browser and points the piece',
          /^1\/[1-9]/.test(sc4.counter) && /تأكّدت|confirmée/i.test(sc4.status),
          `${made.w}×${made.h} px, version ${made.ver}, turned 9° · ${photographed}`);
      } else {
        ok('a photograph of the sticker reads in the browser and points the piece', false, photographed);
      }
    } else {
      ok('a typed or wedged code points the piece and moves the counter', false, 'no DLW1 payload in the CSV');
      ok('a code from another system is refused and changes nothing', false, 'skipped');
      ok('the count can be reset without touching the plan', false, 'skipped');
    }

    /* ---------- the three-offer quote (A/B/C) ---------- */
    // The card computes on request, so the check asks the same button the shop presses and reads the table back.
    await cdp.evaluate(`click(document.querySelector('[data-act="scen-run"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('table.scen tbody tr').length === 3, 8000);
    const tiers = await cdp.evaluate(`(function(){
      const card = [...document.querySelectorAll('.card')].find(c => /فرضات|Trois offres/.test(c.querySelector('h3').textContent));
      const rows = [...card.querySelectorAll('table.scen tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent.trim()));
      const money = (t) => Number(String(t).replace(/[^\\d]/g, '')) || 0;
      return {
        keys: rows.map((r) => r[0].slice(0, 1)),
        prices: rows.map((r) => money(r[6])),
        deltas: rows.map((r) => r[7]),
        stale: /قديم|périmé/.test(card.textContent),
        text: card.textContent.replace(/\\s+/g, ' ').slice(0, 90),
      };
    })()`);
    ok('one plan prices three offers, cheapest to dearest, without a placeholder',
      tiers.keys.join('') === 'ABC' && tiers.prices[0] < tiers.prices[1] && tiers.prices[2] > tiers.prices[1]
        && !/undefined|NaN/.test(tiers.text) && /%/.test(tiers.deltas[2]),
      `${tiers.prices.join(' / ')} MAD · ${tiers.deltas[0]} … ${tiers.deltas[2]}`);

    await cdp.evaluate(`click(document.querySelector('[data-act="scen-print"]'))`);
    await cdp.waitFor(() => !!document.querySelector('#printScen .scendoc table'));
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    const sheet = await cdp.evaluate(`(function(){
      const doc = document.querySelector('#printScen .scendoc');
      const head = [...doc.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      const last = [...doc.querySelectorAll('tr.tot td')].map((td) => td.textContent.trim());
      return {
        cols: head.length, names: head.join(' | '), total: last.join(' | '),
        page: getComputedStyle(doc).page, appHidden: getComputedStyle(document.getElementById('app')).display,
      };
    })()`);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'screen' });
    await cleanPrint();
    ok('the client gets a portrait A4 sheet of the three offers and nothing else',
      sheet.cols === 4 && sheet.page === 'scen' && sheet.appHidden === 'none'
        && !/undefined|NaN/.test(sheet.total) && /MAD/.test(sheet.total),
      `${sheet.cols} colonnes · page ${sheet.page} · ${sheet.names.replace(/\s+/g, ' ')} · ${sheet.total.replace(/\s+/g, ' ').slice(0, 56)}`);

    // The bought boards are the honest proof: the cut list names the panel of every piece, and undo
    // has to give the shop's own selection back.
    const scCodes = () => cdp.evaluate(`(function(){
      const card = [...document.querySelectorAll('.card')].find(c => /لائحة القص|Débit/.test(c.querySelector('h3').textContent));
      return card ? [...card.querySelectorAll('tbody tr')].map((tr) => (tr.children[2] || {}).textContent.trim()) : [];
    })()`);
    const scBefore = await scCodes();
    await cdp.evaluate(`click(document.querySelector('[data-act="scen-apply"][data-v="A"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="scen-run"]'));
    const scAfter = await scCodes();
    const scGone = await cdp.evaluate(`(function(){
      const card = [...document.querySelectorAll('.card')].find(c => /فرضات|Trois offres/.test(c.querySelector('h3').textContent));
      return { recalc: /احسب الفرضات|Calculer les trois/.test(card.textContent), stale: /قديم|périmé/.test(card.textContent) };
    })()`);
    await cdp.evaluate(`click(document.querySelector('[data-act="undo"]'))`);
    await cdp.wait(400);
    const scBack = await scCodes();
    ok('applying an offer changes the panels bought, clears the stale sheet, and undo gives them back',
      scAfter.includes('AGG-18') && !scBefore.includes('AGG-18') && scGone.recalc && !scGone.stale
        && scBack.join('|') === scBefore.join('|'),
      `${scBefore.filter((c, i, a) => a.indexOf(c) === i).join(' ')} → ${scAfter.filter((c, i, a) => a.indexOf(c) === i).join(' ')} → ${scBack.filter((c, i, a) => a.indexOf(c) === i).join(' ')}`);

    /* The mirrored back plate is the board a dressing room gets in Marrakech, and it enters a project
     * through one field: it has to be offered for that role, appear on the supplier table, and be billed
     * as its own sheet — then leave the quote exactly as it was found. */
    const supplierCodes = () => cdp.evaluate(`(function(){
      const card = [...document.querySelectorAll('.card')].find((c) => /مقاس اللوح عند المورد|Format du plateau/.test(c.querySelector('h3').textContent));
      return card ? [...card.querySelectorAll('tbody tr td')].map((td) => td.textContent.trim().split(' ')[0]).filter((t) => /^[A-Z]/.test(t)) : [];
    })()`);
    const mirBefore = await supplierCodes();
    const backRow = () => cdp.evaluate(`(function(){
      const row = document.querySelectorAll('.matrole')[2];
      const on = row.querySelector('.sw-btn.on');
      return {
        keys: [...row.querySelectorAll('.sw-btn')].map((b) => b.dataset.v),
        on: on ? on.dataset.v : '',
        cur: row.querySelector('.matcur').textContent.trim(),
      };
    })()`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('.matrole').length === 4);
    const pick = await backRow();
    await cdp.evaluate(`click(document.querySelector('[data-act="mat"][data-role="back"][data-v="miro4"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('.matrole')[2].querySelector('.matcur').textContent.indexOf('ميروار') >= 0);
    const picked = await backRow();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.card'));
    const mirAfter = await supplierCodes();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('.matrole').length === 4);
    await cdp.evaluate(`click(document.querySelector('[data-act="mat"][data-role="back"][data-v="${pick.on}"]'))`);
    await cdp.wait(320);
    const restore = await backRow();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.card'));
    const mirBack = await supplierCodes();
    ok('a mirrored back plate is picked, billed as its own board, and gives the quote back',
      pick.keys.includes('miro4') && picked.on === 'miro4' && mirAfter.includes('MIR-4')
        && !mirBefore.includes('MIR-4') && restore.cur === pick.cur && mirBack.join('|') === mirBefore.join('|'),
      `${pick.keys.length} boards offered for the الظهر · ${mirBefore.join(' ')} → ${mirAfter.join(' ')} → ${mirBack.join(' ')}`);

    /* A pane is the other half of «زجاج»: the shop glazes ONE shelf, so the choice has to live on the row
     * and survive the whole pipeline — offered in the inspector, cut at 8 mm on the supplier table, and
     * given back without leaving a trace on the quote. */
    const rowMatSel = () => cdp.evaluate(`(function(){
      const s = [...document.querySelectorAll('select')].find((x) => /\\.rows\\.\\d+\\.mat$/.test(x.dataset.bind || ''));
      return s ? { opts: [...s.options].map((o) => o.value), on: s.value } : null;
    })()`);
    const setRowMat = (v) => cdp.evaluate(`(function(){
      const s = [...document.querySelectorAll('select')].find((x) => /\\.rows\\.\\d+\\.mat$/.test(x.dataset.bind || ''));
      if (!s) return false;
      s.value = ${JSON.stringify(v)};
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const selectShelfRow = () => cdp.evaluate(`(function(){
      const li = [...document.querySelectorAll('.card .rows li')].find((l) => {
        const s = l.querySelector('[data-bind$=".type"]');
        return s && s.value === 'shelf';
      });
      if (!li) return null;
      li.click();
      return 'col' + li.dataset.m + '/row' + li.dataset.r;
    })()`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('.rows li').length > 0);
    const glazedRow = await selectShelfRow();
    await cdp.waitFor(() => !!document.querySelector('select[data-bind$=".mat"]'), 4000).catch(() => false);
    const paneOffered = await rowMatSel();
    const glassed = await setRowMat('vitre8');
    await cdp.wait(360);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.card'));
    const paneCodes = await supplierCodes();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => document.querySelectorAll('.rows li').length > 0);
    await selectShelfRow();
    await cdp.waitFor(() => !!document.querySelector('select[data-bind$=".mat"]'), 4000).catch(() => false);
    await setRowMat('');
    await cdp.wait(360);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.card'));
    const paneUndo = await supplierCodes();
    ok('one shelf can be a pane: offered on the row, cut at 8 mm, and given back without a trace',
      !!glazedRow && !!paneOffered && paneOffered.opts.includes('vitre8') && glassed
        && paneCodes.includes('VTR-8') && !paneUndo.includes('VTR-8') && paneUndo.join('|') === mirBefore.join('|'),
      `row ${glazedRow} · ${paneOffered ? paneOffered.opts.join('/') : 'no row select'} · ${paneCodes.join(' ')} → ${paneUndo.join(' ')}`);

    /* ---------- the atelier's own material, from a photograph ----------
     * The library is the one feature whose whole point is that *nothing else in the app has to know about
     * it*: the board is merged into BOARDS, so the picker offers it and the code reaches the supplier table.
     * This runs the real chain — file input, <img> decode, canvas readback, the look analysis — on a
     * synthetic shot of a veined sample board under uneven lamp light. */
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('#matLib [data-act="mat-photo"]'), 6000).catch(() => false);
    await cdp.evaluate(`type(document.querySelector('#matLib input[data-k="fr"]'), 'Chene atelier')`);
    const boardShot = join(tmpdir(), 'dawaleeb-sample-board.png');
    const shotSize = sampleBoardPng(boardShot);
    const bdoc = await cdp.send('DOM.getDocument');
    const bhit = await cdp.send('DOM.querySelector', { nodeId: bdoc.root.nodeId, selector: '#matLib [data-act="mat-photo"]' });
    let fromPhoto = null;
    if (bhit.nodeId) {
      await cdp.send('DOM.setFileInputFiles', { nodeId: bhit.nodeId, files: [boardShot] });
      await cdp.wait(1800);
      fromPhoto = await cdp.evaluate(`(function(){
        const card = document.querySelector('#matLib');
        const sel = card.querySelector('select[data-k="kind"]');
        const note = card.querySelector('.matnew .mut');
        return {
          kind: sel ? sel.value : '',
          base: card.querySelector('input[data-k="base"]').value,
          note: note ? note.textContent.trim().slice(0, 90) : '',
          sw: (card.querySelector('#matPreview .sw') || {}).getAttribute ? card.querySelector('#matPreview .sw').getAttribute('style') : ''
        };
      })()`);
    }
    const readKind = !!fromPhoto && fromPhoto.kind === 'wood';
    await cdp.evaluate(`type(document.querySelector('#matLib input[data-k="mad"]'), '262')`);
    await cdp.evaluate(`type(document.querySelector('#matLib input[data-k="t"]'), '18')`);
    await cdp.evaluate(`click(document.querySelector('#matLib [data-act="mat-add"]'))`);
    await cdp.wait(600);
    const libNow = await cdp.evaluate(`(function(){
      const rows = [...document.querySelectorAll('#matLib tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' ').trim());
      const offered = [...document.querySelectorAll('[data-act="mat"]')].map(b => b.dataset.v).filter(v => v.startsWith('usr-'));
      let stored = [];
      try { stored = JSON.parse(localStorage.getItem('dawaleeb:mats:v1') || '[]'); } catch (e) { void e; }
      return { rows, offered, stored: stored.map(s => s.id + ':' + s.kind + ':' + s.code + ':' + s.mad + ':' + s.freq) };
    })()`);
    const rowTxt = libNow.rows[0] || '';
    ok('a photograph of a sample board becomes a material the whole app reads',
      readKind && /veines verticales|verticales/.test(fromPhoto ? fromPhoto.note : '')
        && libNow.rows.length === 1 && /CST-/.test(rowTxt) && /262/.test(rowTxt)
        && libNow.offered.length >= 1 && /^usr-/.test(libNow.stored[0] || '')
        && /wood/.test(libNow.stored[0] || '') && /:0\./.test(libNow.stored[0] || ''),
      `${shotSize.w}×${shotSize.h} px · kind ${fromPhoto ? fromPhoto.kind : 'no read'} ${fromPhoto ? fromPhoto.base : ''} · ${(fromPhoto || {}).note || ''} · ${libNow.stored[0] || 'nothing stored'} · offerts ${libNow.offered.join(',')}`);

    await cdp.evaluate(`click(document.querySelector('#matLib tbody [data-act="mat-del"]'))`);
    await cdp.wait(500);
    const cleared = await cdp.evaluate(`(function(){
      const rows = document.querySelectorAll('#matLib tbody tr').length;
      const offered = [...document.querySelectorAll('[data-act="mat"]')].filter(b => (b.dataset.v || '').startsWith('usr-')).length;
      let stored = 'x';
      try { stored = JSON.parse(localStorage.getItem('dawaleeb:mats:v1') || '[]').length; } catch (e) { void e; }
      return { rows, offered, stored };
    })()`);
    ok('removing the atelier board takes it out of the picker and off the disk',
      cleared.rows === 0 && cleared.offered === 0 && cleared.stored === 0, JSON.stringify(cleared));
    /* Back to the production tab, because the checks below belong to that screen and this one switched it. */
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="photo-file"]'), 6000).catch(() => false);

    /* ---------- the offcut measured from a photograph ----------
     * Same synthetic shot as tests/photo.test.js: world centimetres through a pinhole, then a lens that
     * bows every pixel outward by 1 + k·ρ² with k = 0.3. Only the taps reach the app — the JPEG merely has
     * to decode — so the expected answer is the truth the picture was made from: 60 × 45 cm. */
    const K = 0.3;
    const PROJ = { a: 6, b: -1.6, c: 200, d: 1.6, e: 6, f: 150, g: 0.0012, h: -0.0008 };
    const cmToPx = (X, Y) => {
      const w = PROJ.g * X + PROJ.h * Y + 1;
      return [(PROJ.a * X + PROJ.b * Y + PROJ.c) / w, (PROJ.d * X + PROJ.e * Y + PROJ.f) / w];
    };
    const bowPx = ([x, y]) => {
      const dx = x - 400;
      const dy = y - 300;
      const f = 1 + K * ((dx * dx + dy * dy) / (500 * 500));
      return [400 + dx * f, 300 + dy * f];
    };
    const shot = (X, Y) => bowPx(cmToPx(X, Y));
    const frac = (p) => [+(p[0] / 800).toFixed(5), +(p[1] / 600).toFixed(5)];
    const SHEET = [[0, 0], [29.7, 0], [29.7, 21], [0, 21]].map(([x, y]) => shot(x, y));
    // 60 × 45 rather than 60 × 40 so the same picture can also be read as a standing façade (mode `face`
    // refuses anything under 40 cm on the short edge, and the last check needs that mode to pass).
    const PIECE = [[34, 4], [94, 4], [94, 49], [34, 49]].map(([x, y]) => shot(x, y));
    const BOWMID = [[14.85, 0], [29.7, 10.5], [14.85, 21], [0, 10.5]].map(([x, y]) => shot(x, y));
    const measureCard = `(() => [...document.querySelectorAll('.photopanel')].find((p) => p.querySelector('[data-act="photo-sheet"]')))()`;
    await cdp.evaluate(`click(document.querySelector('[data-act="photo-open"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="photo-file"]'), 8000);
    const fed = await cdp.evaluate(`(async function(){
      const cv = document.createElement('canvas');
      cv.width = 800; cv.height = 600;
      const g = cv.getContext('2d');
      g.fillStyle = '#efe9df'; g.fillRect(0, 0, 800, 600);
      const ring = (pts, mids, fill, line) => {
        g.beginPath();
        g.moveTo(pts[0][0], pts[0][1]);
        for (let i = 0; i < 4; i++) {
          const a = pts[i], b = pts[(i + 1) % 4];
          if (mids) {
            const m = mids[i];
            g.quadraticCurveTo(2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2, b[0], b[1]);
          } else g.lineTo(b[0], b[1]);
        }
        g.closePath(); g.fillStyle = fill; g.fill(); g.strokeStyle = line; g.lineWidth = 3; g.stroke();
      };
      ring(${JSON.stringify(SHEET.map((p) => p.map((v) => +v.toFixed(1))))}, ${JSON.stringify(BOWMID.map((p) => p.map((v) => +v.toFixed(1))))}, '#ffffff', '#c8102e');
      ring(${JSON.stringify(PIECE.map((p) => p.map((v) => +v.toFixed(1))))}, null, '#d8c9a8', '#1c7c4a');
      const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.92));
      const dt = new DataTransfer();
      dt.items.add(new File([blob], 'chute.jpg', { type: 'image/jpeg' }));
      const inp = document.querySelector('[data-act="photo-file"]');
      inp.files = dt.files;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      return { bytes: blob.size, w: cv.width, h: cv.height };
    })()`, true);
    const gotPicture = await cdp.waitFor(() => !!document.querySelector('.photoimg img'), 8000).catch(() => false);
    const rig = await cdp.evaluate(`(function(){
      const p = ${measureCard};
      const opt = (sel) => [...p.querySelector(sel).options].map((o) => o.value);
      return {
        sheet: opt('[data-act="photo-sheet"]'), mode: opt('[data-act="photo-mode"]'),
        hint: (p.querySelector('.photohint') || {}).textContent || '',
      };
    })()`);
    ok('the measure panel names the sheet, asks how the piece stands, and takes a photograph',
      gotPicture && !!fed && fed.w === 800 && rig.sheet.join('/') === 'a4/a3/a2'
        && rig.mode.join('/') === 'flat/upright/face' && /0\/4/.test(rig.hint),
      `${fed ? fed.bytes : 0} octets · ${rig.sheet.join('/')} · ${rig.mode.join('/')} · ${rig.hint.replace(/\s+/g, ' ').trim().slice(0, 24)}`);
    const tap = (pt) => cdp.evaluate(`(function(){
      const host = document.querySelector('.photoimg');
      const b = host.querySelector('img').getBoundingClientRect();
      host.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: b.left + ${pt[0]} * b.width, clientY: b.top + ${pt[1]} * b.height }));
    })()`);
    const readOut = async () => {
      const raw = await cdp.evaluate(`(function(){
        const p = ${measureCard};
        const txt = (sel) => [...p.querySelectorAll(sel)].map((c) => c.textContent.replace(/\\s+/g, ' ').trim());
        return {
          hint: txt('.photohint')[0] || '',
          chips: txt('.chip[style*="color"]'),
          dots: [...p.querySelectorAll('.pdot')].map((s) => s.textContent).join(''),
          flip: !!p.querySelector('[data-act="photo-flip"]'),
          toStock: !!p.querySelector('[data-act="photo-add"]'),
          toProject: !!p.querySelector('[data-act="photo-project"]'),
        };
      })()`);
      const n = (raw.hint.match(/\d+,\d/g) || []).map((t) => Number(t.replace(',', '.')));
      /* The lens chip is the green one naming the correction; every other coloured chip is a refusal or a
       * warning, which is what a failing check has to print. */
      const isLens = (c) => /^lentille/.test(c) || /تصحيح العدسة/.test(c);
      const lens = raw.chips.filter(isLens).join(' / ');
      const err = raw.chips.filter((c) => !isLens(c)).join(' / ');
      return { hint: raw.hint, dots: raw.dots, lens, err, flip: raw.flip, toStock: raw.toStock, toProject: raw.toProject, w: n.length > 1 ? n[0] : -1, l: n.length > 1 ? n[1] : -1 };
    };
    for (const pt of SHEET.map(frac)) await tap(pt);
    for (const pt of PIECE.map(frac)) await tap(pt);
    await cdp.wait(300);
    const blind = await readOut();
    for (const pt of BOWMID.map(frac)) { await tap(pt); await cdp.wait(150); }
    await cdp.wait(300);
    const fixed = await readOut();
    ok('eight taps on the picture come back in centimetres, and the corners are enough to start',
      blind.w > 0 && blind.l > 0 && blind.flip && blind.toStock && !blind.toProject,
      `sans correction : ${blind.hint.slice(0, 40)} · points ${blind.dots}`);
    /* The picture was made from a 60 × 45 board, so that is the only answer worth printing. Four corners
     * cannot find it — a homography through four points absorbs the bow — and here they miss by 15 cm. */
    ok('tapping the bowed sheet edges finds the lens and lands the number on the truth',
      Math.abs(fixed.w - 60) <= 2 && Math.abs(fixed.l - 45) <= 2 && Math.abs(blind.w - 60) > 8
        && /lentille|تصحيح/.test(fixed.lens) && !fixed.err,
      `corrigée ${fixed.w}×${fixed.l} contre ${blind.w}×${blind.l} · points ${fixed.dots} · ${fixed.lens.slice(0, 30)} · ${fixed.err.slice(0, 30)}`);
    await cdp.evaluate(`click(document.querySelector('[data-act="photo-flip"]'))`);
    await cdp.wait(250);
    const swapped = await readOut();
    await cdp.evaluate(`click(document.querySelector('[data-act="photo-flip"]'))`);
    await cdp.wait(250);
    await cdp.evaluate(`type(document.querySelector('[data-act="photo-sheet"]'), 'a3')`);
    await cdp.wait(300);
    const onA3 = await readOut();
    await cdp.evaluate(`type(document.querySelector('[data-act="photo-sheet"]'), 'a4')`);
    await cdp.wait(300);
    const backA4 = await readOut();
    ok('the two recovered edges can be swapped and another sheet can carry the scale',
      swapped.w === fixed.l && swapped.l === fixed.w && Math.abs(onA3.w - fixed.w) > 10
        && Math.abs(backA4.w - fixed.w) < 0.1 && Math.abs(backA4.l - fixed.l) < 0.1,
      `⇄ ${swapped.w}×${swapped.l} · A3 ${onA3.w}×${onA3.l} · A4 ${backA4.w}×${backA4.l}`);
    /* A façade photographed where it stands belongs to a project, not to the offcut shelf. */
    await cdp.evaluate(`type(document.querySelector('[data-act="photo-mode"]'), 'face')`);
    await cdp.wait(300);
    const asFace = await readOut();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-bind="global.L"]'));
    const plan0 = await cdp.evaluate(`({
      L: document.querySelector('[data-bind="global.L"]').value,
      H: document.querySelector('[data-bind="global.H"]').value,
    })`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    const canBuild = await cdp.waitFor(() => !!document.querySelector('[data-act="photo-project"]'), 4000).catch(() => false);
    await cdp.evaluate(`click(document.querySelector('[data-act="photo-project"]'))`);
    await cdp.wait(300);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-bind="global.L"]'));
    const born = await cdp.evaluate(`({
      L: document.querySelector('[data-bind="global.L"]').value,
      H: document.querySelector('[data-bind="global.H"]').value,
      name: (document.querySelector('[data-bind="meta.name"]') || {}).value || '',
      mods: document.querySelectorAll('[data-act="del-module"]').length,
    })`);
    await cdp.evaluate(`click(document.querySelector('[data-act="undo"]'))`);
    await cdp.wait(500);
    const undone = await cdp.evaluate(`({
      L: document.querySelector('[data-bind="global.L"]').value,
      H: document.querySelector('[data-bind="global.H"]').value,
    })`);
    ok('a measured façade becomes a project with those cotes, and undo gives the previous screen back',
      canBuild && asFace.toProject && !asFace.toStock && Math.abs(Number(born.L) - asFace.w) <= 1
        && Math.abs(Number(born.H) - asFace.l) <= 1 && /مقاس بالصورة|mesurée en photo/.test(born.name)
        && born.mods === 1 && undone.L === plan0.L && undone.H === plan0.H,
      `plan ${plan0.L}×${plan0.H} → photo ${born.L}×${born.H} «${born.name.slice(0, 22)}» → retour ${undone.L}×${undone.H}`);
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="photo-cancel"]')).catch(() => void 0);
    await cdp.evaluate(`if (document.querySelector('[data-act="photo-cancel"]')) click(document.querySelector('[data-act="photo-cancel"]'))`);
    await cdp.wait(250);

    /* ---------- paper, pictures, spreadsheets ---------- */
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="paper"][data-v="a3"]'));
    await cdp.evaluate(`click(document.querySelector('[data-act="paper"][data-v="a3"]'))`);
    await cdp.waitFor(() => document.querySelector('[data-act="paper"][data-v="a3"]').classList.contains('on'));
    // printPage() is what puts print-a3 on the body; the stubbed window.print never fires afterprint
    const sent = await cdp.evaluate(`window.__printed || 0`);
    await cdp.evaluate(`click(document.querySelector('[data-act="print"]'))`);
    await cdp.waitFor(`(window.__printed || 0) > ${sent}`);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    const a3 = await cdp.evaluate(`({
      cls: document.body.className,
      page: getComputedStyle(document.querySelector('.sheet')).page,
      sheet: getComputedStyle(document.querySelector('.sheet')).display,
      toolbar: getComputedStyle(document.querySelector('.sheet .noprint')).display,
    })`);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'screen' });
    await cleanPrint();
    await cdp.evaluate(`click(document.querySelector('[data-act="paper"][data-v="a4"]'))`);
    await cdp.waitFor(() => document.querySelector('[data-act="paper"][data-v="a4"]').classList.contains('on'));
    ok('A3 is a named landscape page the print really uses',
      /print-a3/.test(a3.cls) && a3.page === 'a3sheet' && a3.sheet !== 'none' && a3.toolbar === 'none',
      `body="${a3.cls}" · sheet page=${a3.page}, prancha ${a3.sheet}, buttons ${a3.toolbar}`);

    await cdp.evaluate(`click(document.querySelector('[data-act="png-axo"]'))`);
    const pngGone = await cdp.waitFor(() => (window.__dl || []).some((d) => /-axo\.png$/.test(d.name)), 12000).catch(() => false);
    const png = pngGone ? await cdp.pngFile() : null;
    const pngDbg = await cdp.evaluate(`({ dl: (window.__dl || []).map((d) => d.name), note: (document.querySelector('.status') || {}).textContent || '' })`);
    ok('the perspective exports a real PNG drawing',
      !!png && png.magic === '89504e47' && png.ink > 200 && png.w > 300,
      png ? `${png.name} ${png.w}×${png.h} px, ${png.ink} ink samples` : `dl=${pngDbg.dl.join(',')} note=${pngDbg.note.slice(0, 90)}`);

    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="week-csv"]'));
    await cdp.evaluate(`click(document.querySelector('[data-act="week-csv"]'))`);
    await cdp.waitFor(() => (window.__dl || []).some((d) => /^coupe-semaine/.test(d.name)), 6000);
    const csv = await cdp.downloads();
    const weekCsv = csv.filter((c) => /^coupe-semaine/.test(c.name)).pop();
    const body = (weekCsv || {}).text || '';
    ok('the week exports a spreadsheet with totals', /TOTAL/.test(body) && body.split('\n').length > 3,
      `${body.split('\n').length} lines`);

    /* The saw and the drilling beam take a drawing, not a table — so what is checked here is the file the
     * machine opens: paired group codes, an EOF it can find, and the entity counts it will cut. */
    await cdp.evaluate(`click(document.querySelector('[data-act="dxf-sheet"]'))`);
    await cdp.waitFor(() => (window.__dl || []).some((d) => /^debit-.*\.dxf$/.test(d.name)), 6000);
    await cdp.evaluate(`click(document.querySelector('[data-act="dxf-parts"]'))`);
    await cdp.waitFor(() => (window.__dl || []).some((d) => /^percage-.*\.dxf$/.test(d.name)), 6000);
    const dxfs = (await cdp.downloads()).filter((d) => /\.dxf$/.test(d.name));
    const drawings = dxfs.map((d) => {
      const lines = d.text.replace(/\r\n$/, '').split('\r\n');
      const of = (t) => lines.filter((l, i) => l.trim() === '0' && lines[i + 1] === t).length;
      return {
        name: d.name, aligned: lines.length % 2 === 0, eof: lines[lines.length - 1] === 'EOF',
        ascii: !/[^\x20-\x7e]/.test(lines.join(' ')), poly: of('POLYLINE'), circle: of('CIRCLE'), text: of('TEXT'),
      };
    });
    ok('the saw and the beam each get a readable R12 drawing',
      drawings.length === 2 && drawings.every((s) => s.aligned && s.eof && s.ascii && s.poly > 10 && s.text > 1)
      && drawings[0].circle === 0 && drawings[1].circle > 20,
      drawings.map((s) => `${s.name}: ${s.poly} poly, ${s.circle} circles, ${s.text} labels, EOF=${s.eof}`).join(' · '));

    /* ---------- the phone ---------- */
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => !!document.querySelector('.wklist'));
    const phone = await cdp.evaluate(`({
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tiles: [...document.querySelectorAll('.wksum .wkb')].map(b => Math.round(b.getBoundingClientRect().width)),
    })`);
    ok('the week card fits a phone without sideways scroll', phone.over <= 0 && phone.tiles.every((w) => w > 60),
      `${phone.over} px overflow, tiles ${phone.tiles.join('/')}`);

    /* The perspective is drawn in centimetre units, so on a 430 px phone its hairlines land under a device
     * pixel and Chrome paints a film the shop reads as a missing line. Checked on the raster, not on the
     * attributes: the mounted figure is drawn twice at 3× its viewBox — as the app shows it, and with the
     * group of strokes that share the ink floor put back at the thinnest declared width. The guard has to
     * carry measurably more ink, leave no stroke below that group, and hand the phone a denser PNG than the
     * desktop got for the same drawing (DPR × 2). */
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="sheet"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-fig="axo"] svg'), 20000);
    const ink = await cdp.evaluate(`(async function(){
      const svg = document.querySelector('[data-fig="axo"] svg');
      const vb = svg.viewBox.baseVal;
      const r = svg.getBoundingClientRect();
      const px = Math.min(r.width / vb.width, r.height / vb.height);
      const w = [...svg.querySelectorAll('[stroke-width]')].map((e) => parseFloat(e.getAttribute('stroke-width')));
      const hist = {};
      w.forEach((v) => { hist[v] = (hist[v] || 0) + 1; });
      const mode = Object.entries(hist).sort((a, b) => b[1] - a[1])[0];
      const below = w.filter((v) => v < Number(mode[0]) - 1e-9).length;
      const raster = (thin) => new Promise((res) => {
        const c = svg.cloneNode(true);
        if (thin) [...c.querySelectorAll('[stroke-width]')].forEach((e) => {
          if (Math.abs(parseFloat(e.getAttribute('stroke-width')) - Number(mode[0])) < 1e-9) e.setAttribute('stroke-width', '0.12');
        });
        const size = Math.round(vb.width * 3);
        c.setAttribute('width', size);
        c.setAttribute('height', Math.round(vb.height * 3));
        const img = new Image();
        img.onload = () => {
          const cv = document.createElement('canvas');
          cv.width = size;
          cv.height = Math.round(vb.height * 3);
          const g = cv.getContext('2d');
          g.fillStyle = '#fff';
          g.fillRect(0, 0, cv.width, cv.height);
          g.drawImage(img, 0, 0, cv.width, cv.height);
          const d = g.getImageData(0, 0, cv.width, cv.height).data;
          let n = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 330) n++;
          res(n);
        };
        img.onerror = () => res(-1);
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(c));
      });
      const guarded = await raster(false);
      const bare = await raster(true);
      return { px: +px.toFixed(3), dpr: window.devicePixelRatio, vb: Math.round(vb.width), strokes: w.length, floor: Number(mode[0]), lifted: mode[1], below, guarded, bare };
    })()`, true);
    await cdp.evaluate(`click(document.querySelector('[data-act="png-axo"]'))`);
    await cdp.waitFor(() => (window.__dl || []).filter((d) => /-axo\.png$/.test(d.name)).length >= 2, 20000);
    const phonePng = await cdp.pngFile();
    // raster px per user unit ÷ CSS px per user unit = how many device pixels each drawing pixel got
    const inkPerCss = phonePng ? +(phonePng.w / ink.vb / ink.px).toFixed(2) : 0;
    ok('a phone still sees every line of the perspective',
      !!phonePng && ink.lifted > 20 && ink.below === 0 && ink.guarded > ink.bare * 1.05 && ink.bare > 0
      && inkPerCss >= ink.dpr * 2 * 0.9,
      phonePng
        ? `${ink.strokes} strokes at ${ink.px} px/unit · DPR ${ink.dpr}: ${ink.lifted} lifted to ${ink.floor}, ${ink.below} below it · ink ${ink.bare} → ${ink.guarded} · PNG ${phonePng.w}×${phonePng.h} = ${inkPerCss} px per CSS px`
        : `no second axo PNG (dl=${(await cdp.evaluate(`(window.__dl||[]).map(d=>d.name)`)).join(',')})`);

    /* ---------- persistence across a reload ---------- */
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.reload', { ignoreCache: true });
    await cdp.waitFor(() => document.querySelectorAll('.tab').length === 3);
    const back = await cdp.evaluate(`(function(){
      const idx = JSON.parse(localStorage.getItem('dawaleeb:index') || '[]');
      return { jobs: idx.length, cur: (idx[0] || {}).name || '' };
    })()`);
    ok('the order book survives a reload', back.jobs >= 1 && back.cur === NAME, JSON.stringify(back));

    /* ---------- the IndexedDB vault outlives localStorage ---------- */
    // A reload takes the harness helpers with it, and the checks below need `click`.
    await cdp.installHooks();
    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="prod"]'))`);
    await cdp.waitFor(() => [...document.querySelectorAll('.card h3')].some((h) => /الحفظ التلقائي|Sauvegarde automatique/.test(h.textContent)));
    await cdp.evaluate(`click(document.querySelector('[data-act="vault-keep"]'))`);
    const rungShown = await cdp.waitFor(() => {
      const card = [...document.querySelectorAll('.card')].find((c) => /الحفظ التلقائي|Sauvegarde automatique/.test((c.querySelector('h3') || {}).textContent || ''));
      return card && card.querySelectorAll('ul.rows li').length >= 1;
    }, 15000);
    const vaultDb = await cdp.evaluate(`(async function(){
      const card = [...document.querySelectorAll('.card')].find((c) => /الحفظ التلقائي|Sauvegarde automatique/.test((c.querySelector('h3') || {}).textContent || ''));
      const chip = (card.querySelector('.chip') || {}).textContent || '';
      const rows = [...card.querySelectorAll('ul.rows li')].map((li) => li.textContent.replace(/\\s+/g, ' ').trim());
      const idb = await new Promise((res) => {
        const r = indexedDB.open('dawaleeb', 1);
        r.onsuccess = () => res(r.result);
        r.onerror = () => res(null);
      });
      if (!idb) return { chip, rows, store: 'NO DATABASE' };
      const got = await new Promise((res) => {
        const q = idb.transaction('autosave', 'readonly').objectStore('autosave').getAll();
        q.onsuccess = () => res(q.result || []);
        q.onerror = () => res([]);
      });
      const live = got.find((x) => x.key === 'live');
      return { chip, rows, store: 'dawaleeb/autosave', keys: got.map((x) => x.key).length, live: live ? JSON.parse(live.json).global.L : null };
    })()`, true);
    ok('the card says the vault is the real IndexedDB and shows a rung',
      /IndexedDB/.test(vaultDb.chip) && !!rungShown && vaultDb.store === 'dawaleeb/autosave' && vaultDb.keys >= 2,
      `${vaultDb.chip.slice(0, 34)} · ${vaultDb.keys} row(s) · ${vaultDb.rows.length} rung(s) on the card`);

    await cdp.evaluate(`click(document.querySelector('[data-act="tab"][data-v="editor"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-bind="global.L"]'));
    const keepBefore = await cdp.evaluate(`document.querySelector('[data-bind="global.L"]').value`);
    await cdp.evaluate(`localStorage.clear()`);
    await cdp.send('Page.reload', { ignoreCache: true });
    const vaultBack = await cdp.waitFor(() => {
      const inp = document.querySelector('[data-bind="global.L"]');
      const st = document.querySelector('.status');
      return inp && st && /الخزينة|caisse/.test(st.textContent);
    }, 15000);
    const afterWipe = await cdp.evaluate(`(function(){
      const inp = document.querySelector('[data-bind="global.L"]');
      const st = document.querySelector('.status');
      return {
        L: inp ? inp.value : '',
        name: (document.querySelector('[data-bind="meta.name"]') || {}).value || '',
        status: st ? st.textContent.replace(/\\s+/g, ' ').trim() : '',
        slot: !!localStorage.getItem('dawaleeb:v1'),
      };
    })()`);
    ok('wiping localStorage and reopening brings the design back from the vault',
      !!vaultBack && afterWipe.L === keepBefore && afterWipe.name.length > 0 && afterWipe.slot,
      `L ${keepBefore} → ${afterWipe.L} · ${afterWipe.name} · ${afterWipe.status.slice(0, 52)}`);

    /* ---------- §4.7 the share that is useless without the word ---------- */
    // The vault check above reloaded the page, and a reload takes the harness helpers down with it.
    await cdp.installHooks();
    await cdp.evaluate(`click(document.querySelector('[data-act="seal-toggle"]'))`);
    await cdp.waitFor(() => !!document.querySelector('[data-act="seal-code"]'));
    const CODE = 'دار ٢٣٤';
    const seeded = await cdp.evaluate(`(function(){
      type(document.querySelector('[data-act="seal-code"]'), '${CODE}');
      return {
        L: document.querySelector('[data-bind="global.L"]').value,
        name: document.querySelector('[data-bind="meta.name"]').value,
      };
    })()`);
    await cdp.evaluate(`click(document.querySelector('[data-act="seal-file"]'))`);
    const fileGot = await cdp.waitFor(() => (window.__dl || []).some((d) => /\.dlws$/.test(d.name)), 25000).catch(() => false);
    const sealedFile = await cdp.evaluate(`(async function(){
      const d = (window.__dl || []).filter(x => /\.dlws$/.test(x.name)).pop();
      if (!d) return null;
      const b = await window.__dlRead(d);
      return b ? await b.text() : null;
    })()`, true);
    // The strength chip needs the page's own PBKDF2 cost, which is asked in the background the first time the
    // panel opens — so wait for the "instantan" placeholder to be replaced by a real span.
    await cdp.waitFor(() => {
      const el = document.querySelector('[data-act="seal-code"]');
      const card = el && el.closest('.card');
      const chip = card && card.querySelector('.chip');
      return !!(chip && !/لحظات|instantan/.test(chip.textContent));
    }, 20000).catch(() => false);
    const chipLine = await cdp.evaluate(`(function(){
      const card = document.querySelector('[data-act="seal-code"]').closest('.card');
      return [...card.querySelectorAll('.chip')].map((c) => c.textContent.replace(/\\s+/g, ' ').trim()).join(' | ');
    })()`);
    const token = String(sealedFile || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.slice(0, 2) === 'k1').pop() || '';
    ok('the sealed file is ciphertext that admits a code exists without saying which',
      !!fileGot && token.length > 200 && /PROJET SCELL/.test(sealedFile)
      && !/global|"modules"|L":/.test(sealedFile) && sealedFile.indexOf(CODE) < 0,
      `${String(sealedFile || '').length} chars of text, ${token.length} of them token · ${chipLine.slice(0, 60)}`);

    await cdp.evaluate(`click(document.querySelector('[data-act="seal-link"]'))`);
    const linkOk = await cdp.waitFor(() => {
      const inp = document.querySelector('.qrblock .qrurl');
      return !!inp && /#e=k1/.test(inp.value);
    }, 25000).catch(() => false);
    const linkCard = await cdp.evaluate(`(function(){ const i = document.querySelector('.qrblock .qrurl'); return i ? i.value : ''; })()`);
    const qrState = await cdp.evaluate(`(function(){
      const card = document.querySelector('.qrblock');
      return { svg: !!card.querySelector('.qrbox'), chips: [...card.querySelectorAll('.chip')].map((c) => c.textContent.replace(/\\s+/g, ' ').trim()) };
    })()`);
    ok('the sealed link is a fragment of ciphertext, and the QR answer is honest either way',
      linkOk && linkCard.indexOf('http://127.0.0.1:') === 0 && /#e=k1[A-Za-z0-9_-]+$/.test(linkCard)
      && linkCard.slice(4 + linkCard.indexOf('#e=')) !== token && (qrState.svg ? qrState.chips.join(' ').indexOf('2953') < 0 : /2953/.test(qrState.chips.join(' '))),
      `${linkCard.length} chars · QR ${qrState.svg ? 'rendered' : 'refused'} · ${qrState.chips.join(' / ').slice(0, 62)}`);

    // The other device: a fresh page carrying only the token, and a deliberately different job on the table.
    await cdp.evaluate(`(function(){
      type(document.querySelector('[data-bind="global.L"]'), '111');
      type(document.querySelector('[data-bind="meta.name"]'), 'chambre locale');
    })()`);
    await cdp.wait(400);
    await cdp.send('Page.navigate', { url: linkCard });
    const gateReady = await cdp.waitFor(() => document.querySelectorAll('.tab').length === 3 && !!document.querySelector('[data-act="seal-open"]'), 25000).catch(() => false);
    await cdp.installHooks();
    const gate = await cdp.evaluate(`(function(){
      const btn = document.querySelector('[data-act="seal-open"]');
      const card = btn ? btn.closest('.card') : null;
      return {
        hash: location.hash,
        L: (document.querySelector('[data-bind="global.L"]') || {}).value || '',
        text: card ? card.textContent.replace(/\\s+/g, ' ').trim() : '',
      };
    })()`);
    ok('a sealed link arrives as a question, not as a project',
      gateReady && gate.hash === '' && gate.L === '111' && /كلمة|code/i.test(gate.text),
      `hash «${gate.hash}» · screen still L ${gate.L} · ${gate.text.slice(0, 54)}`);

    const gateField = `document.querySelector('[data-act="seal-open"]').closest('.photopanel').querySelector('[data-act="seal-code"]')`;
    await cdp.evaluate(`type(${gateField}, 'khobzi 999')`);
    await cdp.evaluate(`click(document.querySelector('[data-act="seal-open"]'))`);
    const refused = await cdp.waitFor(() => {
      const st = document.querySelector('.status');
      return !!(st && /غالطة|faux/.test(st.textContent));
    }, 25000).catch(() => false);
    const afterWrong = await cdp.evaluate(`(function(){
      const st = document.querySelector('.status');
      return {
        msg: st ? st.textContent.replace(/\\s+/g, ' ').trim() : '',
        L: document.querySelector('[data-bind="global.L"]').value,
        name: document.querySelector('[data-bind="meta.name"]').value,
      };
    })()`);
    ok('a wrong word is refused as a wrong word, and the design on the table is untouched',
      refused && afterWrong.L === '111' && afterWrong.name === 'chambre locale',
      `${afterWrong.msg.slice(0, 52)} · L ${afterWrong.L}`);

    /* The other keyboard's digits, and the button never pressed: the word has to survive being typed as
     * «234» on a Latin layout, and Enter at the counter has to be enough to open it. */
    await cdp.evaluate(`type(${gateField}, 'دار 234')`);
    await cdp.evaluate(`${gateField}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    const cameBack = await cdp.waitFor(() => document.querySelector('[data-bind="global.L"]').value !== '111', 25000).catch(() => false);
    const opened = await cdp.evaluate(`(function(){
      return {
        L: document.querySelector('[data-bind="global.L"]').value,
        name: document.querySelector('[data-bind="meta.name"]').value,
        hash: location.hash,
        gone: !document.querySelector('[data-act="seal-open"]'),
      };
    })()`);
    ok('the same word on the other keyboard opens it, and Enter is enough',
      cameBack && opened.L === String(seeded.L) && opened.name === seeded.name && opened.hash === '' && opened.gone,
      `sealed L ${seeded.L} / ${seeded.name} came back as ${opened.L} / ${opened.name} · gate closed ${opened.gone}`);
    ok('no console error through the whole run', cdp.errors.length === 0, cdp.errors.slice(0, 3).join(' | '));
  } finally {
    close();
    server.close();
    try { rmSync(profile, { recursive: true, force: true }); } catch (e) { void e; }
    try { rmSync(join(tmpdir(), 'dawaleeb-sticker.png'), { force: true }); } catch (e) { void e; }
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error('SMOKE ERROR:', e.message);
  process.exitCode = 2;
});
