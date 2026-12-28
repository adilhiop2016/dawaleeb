/* The tracer, off the main thread.
 *
 * Everything here is the engine the atelier already ships — `createRender3d` on an OffscreenCanvas — so a
 * render cannot look different because it runs in a worker, and the pump stays the engine's own
 * MessageChannel loop (a worker task is never clamped, so leaving the tab costs the render nothing).
 * What the worker buys is that the editor keeps answering while a 4K is cooking. What it costs is a
 * protocol, and the protocol is this file's whole job: state is mirrored out (main.js reads `rd3.sample`,
 * not a message), frames leave as ImageBitmaps (a 4K repaint is otherwise a 33 MB base64 string), and the
 * PNG leaves as a Blob because `toDataURL` belongs to a canvas the page can see.
 *
 * Classic worker, no top-level await: Vite bundles it into one IIFE and `?worker&inline` hands it to the
 * page as a blob URL, which is the only worker form Chrome accepts from `file://` — the double-clicked
 * single file on a USB stick is a supported delivery, not a fallback.
 */
import { createRender3d } from './render3d.js';

let rd = null;
let canvas = null;
let hidden = false;
let lastState = 0;
let lastFrame = 0;

const post = (msg, transfer) => (transfer ? self.postMessage(msg, transfer) : self.postMessage(msg));

function sendState(force) {
  const now = Date.now();
  if (!rd) return;
  if (!force && now - lastState < 120) return;
  lastState = now;
  post({
    ev: 'state',
    running: rd.running,
    finished: rd.finished,
    ready: rd.ready,
    live: rd.live,
    sample: rd.sample,
    spp: rd.spp,
    base: rd.base,
    cap: rd.cap,
    w: rd.w,
    h: rd.h,
    hasFrame: !!rd.accum,
    pct: rd.progress(),
    eta: rd.eta(),
  });
}

/* A frame is a bitmap, not an encode: transferToImageBitmap hands the surface over and the worker keeps
 * the accumulator. A hidden page gets no frames at all — repainting something nobody sees is the one
 * piece of a background render that was ever waste. */
function sendFrame(force) {
  if (!rd || !rd.accum || !canvas || (hidden && !force)) return;
  const now = Date.now();
  if (!force && now - lastFrame < 260) return;
  lastFrame = now;
  rd.paint();
  let bm = null;
  try {
    bm = canvas.transferToImageBitmap();
  } catch (e) {
    void e;
  }
  if (bm) post({ ev: 'frame', sample: rd.sample, bitmap: bm }, [bm]);
}

function hooks() {
  rd.onProgress = () => {
    sendState(false);
    sendFrame(false);
  };
  rd.onReady = () => {
    sendState(true);
    sendFrame(true);
  };
  rd.onDone = () => {
    sendState(true);
    sendFrame(true);
  };
}

/* The pane rebuilds its canvas node on every keystroke and asks for a repaint each time. At 4K a repaint
 * is a full pass over the accumulator plus a 33 MB bitmap crossing the thread boundary, so the requests
 * fold into one on the next tick: the fresh canvas still gets its picture, the shop just does not get one
 * per character typed. */
let paintTimer = 0;
function requestFrame() {
  if (hidden || paintTimer) return;
  paintTimer = setTimeout(() => {
    paintTimer = 0;
    if (!hidden) sendFrame(true);
  }, 50);
}

function teardown() {
  clearTimeout(paintTimer);
  paintTimer = 0;
  if (rd) rd.dispose();
  rd = null;
  canvas = null;
}

self.onmessage = (e) => {
  const m = e.data || {};
  if (m.cmd === 'build') {
    teardown();
    rd = createRender3d({ seed: m.seed || 7 });
    rd.build(m.project, m.view, m.camOpts, m.sizeKey);
    canvas = new OffscreenCanvas(rd.w, rd.h);
    rd.attach(canvas);
    hooks();
    sendState(true);
    sendFrame(true);
    return;
  }
  /* These three answer to a page that has not rendered anything yet: the visibility flag has to be kept
   * from the first hide, and a PNG asked for with no frame must come back as a refusal rather than as
   * silence — a page that never hears back keeps its download slot held for the next press. */
  if (m.cmd === 'visible') {
    hidden = !m.on;
    if (m.on) sendFrame(true);
    return;
  }
  if (m.cmd === 'dispose') {
    teardown();
    return;
  }
  if (m.cmd === 'png') {
    const name = m.name || 'rendu.png';
    if (!canvas || !rd || !rd.accum) {
      post({ ev: 'png', ok: false, name });
      return;
    }
    rd.paint();
    canvas.convertToBlob({ type: 'image/png' }).then(
      (blob) => post({ ev: 'png', ok: true, name, blob }),
      () => post({ ev: 'png', ok: false, name })
    );
    return;
  }
  if (!rd) return;
  if (m.cmd === 'run' || m.cmd === 'extend' || m.cmd === 'finish' || m.cmd === 'stop' || m.cmd === 'hold') {
    if (m.cmd === 'run') rd.run();
    else if (m.cmd === 'extend') rd.extend(m.extra);
    else if (m.cmd === 'finish') rd.finish();
    else if (m.cmd === 'stop') rd.stop();
    else rd.hold();
    sendState(true);
    if (m.cmd !== 'run' && m.cmd !== 'extend') sendFrame(true);
    return;
  }
  if (m.cmd === 'paint') {
    requestFrame();
  }
};
