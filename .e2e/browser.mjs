/* Shared Chrome/CDP harness for the .e2e scripts.
 *
 * Extracted from smoke.mjs so the golden-screenshot runner drives the browser the same way the smoke
 * does — same flags, same page hooks (window.type/click/drag/print, __dl capture, service-worker
 * removal). Two harnesses that drift are two bug reports that disagree.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

export function pickChrome() {
  for (const bin of CHROME_CANDIDATES) {
    const probe = spawnSync(bin, ['--version'], { stdio: 'ignore', timeout: 15000 });
    if (!probe.error && probe.status === 0) return bin;
  }
  return null;
}

export async function waitCdp(port, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return;
    } catch (e) {
      void e;
    }
    await new Promise((s) => setTimeout(s, 250));
  }
  throw new Error('chrome never answered on ' + port);
}

export function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const cdp = {
      ws, seq: 0, pend: new Map(), errors: [], handlers: [],
      on(fn) { this.handlers.push(fn); },
      send(method, params = {}) {
        const id = ++this.seq;
        return new Promise((res, rej) => {
          this.pend.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      async evaluate(expression, awaitIt = false) {
        const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: awaitIt });
        if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
        return r.result.value;
      },
      async waitFor(fn, ms = 10000) {
        const src = typeof fn === 'function' ? fn.toString() : fn;
        // a function source has to be called, a plain expression must not
        const call = typeof fn === 'function' ? `(${src})()` : `(${src})`;
        const t0 = Date.now();
        for (;;) {
          const hit = await this.evaluate(`(function(){try{return ${call};}catch(e){return false}})()`, true);
          if (hit) return true;
          if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + src.slice(0, 70));
          await this.wait(150);
        }
      },
      wait(ms) { return new Promise((s) => setTimeout(s, ms)); },
      async downloads() {
        return this.evaluate(`(async function(){
          const out = [];
          for (const d of (window.__dl || [])) {
            let text = '(gone)';
            const b = await window.__dlRead(d);
            if (b) text = await b.text();
            out.push({ name: d.name, text });
          }
          return out;
        })()`, true);
      },
      async pngFile() {
        return this.evaluate(`(async function(){
          const d = (window.__dl || []).filter(x => /\\.png$/.test(x.name)).pop();
          const blob = await window.__dlRead(d);
          if (!blob) return null;
          const buf = new Uint8Array(await blob.arrayBuffer());
          // decoded from a URL of the harness's own making: the page's download URL may already be gone
          const url = URL.createObjectURL(blob);
          const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
          const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
          const g = c.getContext('2d'); g.drawImage(img, 0, 0);
          const px = g.getImageData(0, 0, c.width, c.height).data;
          let ink = 0;
          for (let i = 0; i < px.length; i += 4 * 37) {
            if (Math.abs(px[i] - 255) > 12 || Math.abs(px[i + 1] - 255) > 12 || Math.abs(px[i + 2] - 255) > 12) ink++;
          }
          URL.revokeObjectURL(url);
          return { name: d.name, w: img.naturalWidth, h: img.naturalHeight, ink,
                   magic: [...buf.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('') };
        })()`, true);
      },
      async installHooks() {
        await this.evaluate(`(async function(){
          // a file:// origin has no service worker and no cache to clear, and asking for either throws
          try {
            if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
            if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
          } catch (e) { void e; }
        })()`, true);
        await this.evaluate(`(function(){
          window.__dl = [];
          /* The app releases its object URLs four seconds after a download — that is the point of the
           * release, a 4K PNG parked in RAM is not. Asking Chrome for a URL that is already gone logs a
           * network error the page never made, so the harness reads by age and reports gone instead of
           * fetching a corpse. */
          window.__dlRead = async function (d) {
            if (!d) return null;
            if (String(d.url).indexOf('blob:') === 0 && Date.now() - (d.t || 0) > 3500) return null;
            try {
              const r = await fetch(d.url);
              return r.ok ? await r.blob() : null;
            } catch (e) { return null; }
          };
          const orig = HTMLAnchorElement.prototype.click;
          HTMLAnchorElement.prototype.click = function () {
            if (this.download) window.__dl.push({ name: this.download, url: this.href, t: Date.now() });
            return orig.apply(this, arguments);
          };
          window.type = function (el, value) {
            if (!el) throw new Error('no element to type into');
            el.focus();
            el.value = value;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };
          window.click = function (el) {
            if (!el) throw new Error('no element to click');
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          };
          // A pointer gesture, not a click: the room handles answer to pointerdown on the element and
          // to move/up on the window, which is what a dragged wall really is.
          window.drag = function (el, dx, dy) {
            if (!el) throw new Error('no element to drag');
            const r = el.getBoundingClientRect();
            const x0 = r.left + r.width / 2;
            const y0 = r.top + r.height / 2;
            const at = (t, tgt, x, y) => tgt.dispatchEvent(new PointerEvent(t, {
              bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, clientX: x, clientY: y,
            }));
            at('pointerdown', el, x0, y0);
            for (let i = 1; i <= 5; i++) at('pointermove', window, x0 + (dx * i) / 5, y0 + (dy * i) / 5);
            at('pointerup', window, x0 + dx, y0 + dy);
          };
          window.print = function () { window.__printed = (window.__printed || 0) + 1; };
        })()`);
      },
      /* A viewport screenshot that survives an occluded window: the capture races a deadline instead
       * of hanging the whole run when the page never composites. */
      async shot(params = {}, ms = 15000) {
        const race = await Promise.race([
          this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, ...params }),
          this.wait(ms).then(() => null),
        ]);
        return race && race.data ? Buffer.from(race.data, 'base64') : null;
      },
    };
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id && cdp.pend.has(msg.id)) {
        const { res, rej } = cdp.pend.get(msg.id);
        cdp.pend.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      } else if (msg.method) {
        cdp.handlers.forEach((fn) => fn(msg.method, msg.params));
      }
    });
    ws.addEventListener('error', reject);
    ws.addEventListener('open', () => resolve(cdp));
  });
}

/* One detached Chrome on its own throwaway profile, on its own ports — never the user's window. */
export async function openBrowser({ cdp: cdpPort, url, width = 1440, height = 900, dsf = 1, mobile = false }) {
  const chrome = pickChrome();
  if (!chrome) throw new Error('no Chrome/Chromium found (set CHROME_PATH)');
  const profile = mkdtempSync(join(tmpdir(), 'dlw-e2e-'));
  const proc = spawn(chrome, [
    '--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
    '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--hide-scrollbars', `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore' });
  await waitCdp(cdpPort);
  const page = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: 'PUT' })).json();
  const cdp = await connect(page.webSocketDebuggerUrl);
  cdp.on((method, p) => {
    if (method === 'Runtime.consoleAPICalled' && p.type === 'error') cdp.errors.push(p.args.map((a) => a.value ?? a.description).join(' '));
    if (method === 'Log.entryAdded' && p.entry.level === 'error' && !/favicon|manifest|Service-Worker|service worker/i.test(p.entry.text)) cdp.errors.push(p.entry.text);
  });
  for (const m of ['Runtime.enable', 'Log.enable', 'Page.enable', 'DOM.enable']) await cdp.send(m);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dsf, mobile });
  await cdp.send('Page.navigate', { url });
  return { cdp, proc, profile, close: () => { try { cdp.ws.close(); } catch (e) { void e; } proc.kill(); } };
}
