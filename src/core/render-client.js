/* One renderer, two homes.
 *
 * `createRender()` is what main.js drives, and it speaks the same surface whether the tracer lives in a
 * worker or in this thread: the pane reads `rd3.sample`, `rd3.running`, `rd3.accum` as plain fields, so
 * the worker's messages are mirrored onto the object instead of being awaited anywhere. The in-process
 * path is not a compatibility shim — it is the engine as it has always run, kept because a worker can
 * legitimately be unavailable (an old WebView, a page where `Worker` is blocked) and a shop must still be
 * able to press تصيير.
 *
 * The worker constructor arrives from the caller (`main.js` imports Vite's `?worker&inline` wrapper) so
 * this module stays free of bundler syntax and testable in node with a fake worker. Without a
 * constructor — or when it throws — the tracer runs in this thread, which is how it always did: a shop
 * must still be able to press تصيير when the page cannot give it a worker.
 */
import { createRender3d } from './render3d.js';

const FIELDS = ['running', 'finished', 'ready', 'live', 'sample', 'spp', 'base', 'cap', 'w', 'h'];

export function createRender(opts = {}) {
  const self = {
    worker: null,
    sig: '',
    canvas: null,
    bitmap: null,
    pendingPng: null,
    onProgress: opts.onProgress || null,
    w: 0,
    h: 0,
    sample: 0,
    spp: 0,
    base: 0,
    cap: 0,
    running: false,
    finished: false,
    ready: false,
    live: false,
    accum: null,
  };

  let local = null;
  let pct = 0;
  let eta = 0;
  const cmd = (msg) => {
    if (self.worker) self.worker.postMessage(msg);
  };

  function startLocal() {
    local = createRender3d({
      seed: opts.seed || 7,
      onProgress: (f, s) => {
        pct = f;
        self.sample = s;
        if (self.onProgress) self.onProgress(f);
      },
      onDone: () => {
        self.running = local.running;
        self.finished = local.finished;
        self.ready = local.ready;
        if (opts.onDone) opts.onDone(self);
      },
      onReady: () => {
        self.running = local.running;
        self.finished = local.finished;
        self.ready = local.ready;
        if (opts.onReady) opts.onReady(self);
      },
    });
    copy();
  }

  function copy() {
    if (!local) return;
    FIELDS.forEach((k) => {
      self[k] = local[k];
    });
    self.accum = local.accum;
    pct = local.progress();
    eta = local.eta();
  }

  if (typeof opts.WorkerCtor === 'function') {
    try {
      const w = new opts.WorkerCtor();
      w.onmessage = (e) => {
        const m = e.data || {};
        if (m.ev === 'state') {
          const was = { running: self.running, ready: self.ready, finished: self.finished, pct };
          FIELDS.forEach((k) => {
            self[k] = m[k];
          });
          self.accum = m.hasFrame ? 1 : null;
          pct = m.pct;
          eta = m.eta;
          if (self.onProgress && (pct !== was.pct || self.running !== was.running)) self.onProgress(pct);
          if (self.finished && !was.finished && opts.onDone) opts.onDone(self);
          if (self.ready && !was.ready && opts.onReady) opts.onReady(self);
          return;
        }
        if (m.ev === 'frame') {
          self.sample = m.sample;
          self.draw(m.bitmap);
          m.bitmap.close();
          return;
        }
        if (m.ev === 'png') {
          const done = self.pendingPng;
          self.pendingPng = null;
          if (done) done(m.ok ? m.blob : null, m.name);
          return;
        }
      };
      w.onerror = () => {
        // A worker that dies mid-render must not take the renderer with it: the next build runs in-thread.
        self.worker = null;
        try {
          w.terminate();
        } catch (err) {
          void err;
        }
        if (!local) startLocal();
      };
      self.worker = w;
    } catch (e) {
      void e;
      self.worker = null;
    }
  }
  if (!self.worker) startLocal();

  self.build = (project, view, camOpts, sizeKey) => {
    if (self.worker) {
      cmd({ cmd: 'build', project, view, camOpts, sizeKey, seed: opts.seed || 7 });
      return self;
    }
    local.build(project, view, camOpts, sizeKey);
    copy();
    return self;
  };

  /* The pane's canvas is rebuilt by every render(), so this only remembers the node: the pixels arrive as
   * bitmaps and are drawn at the accumulator's own size, never at the CSS size. */
  self.attach = (canvas) => {
    self.canvas = canvas || null;
    if (!self.worker && local) local.attach(canvas);
    return self;
  };

  self.paint = () => {
    if (self.worker) {
      cmd({ cmd: 'paint' });
      return self;
    }
    local.paint();
    return self;
  };

  self.run = () => {
    if (self.worker) cmd({ cmd: 'run' });
    else local.run();
    copy();
    return self;
  };
  self.stop = () => {
    if (self.worker) cmd({ cmd: 'stop' });
    else local.stop();
    copy();
    /* Stopping is not a request the worker can refuse — the pump is already halted when the message is
     * posted — so the pane drops «إيقاف» on this tick instead of for one frame after it. */
    self.running = false;
    return self;
  };
  self.hold = () => {
    if (self.worker) cmd({ cmd: 'hold' });
    else local.hold();
    copy();
    return self;
  };
  self.extend = (extra) => {
    if (self.worker) cmd({ cmd: 'extend', extra });
    else local.extend(extra);
    copy();
    return self;
  };
  self.finish = () => {
    if (self.worker) cmd({ cmd: 'finish' });
    else local.finish();
    copy();
    return self;
  };
  self.progress = () => pct;
  self.eta = () => eta;

  self.draw = (bm) => {
    const c = self.canvas;
    if (!c || !bm || !bm.width) return self;
    if (c.width !== bm.width || c.height !== bm.height) {
      c.width = bm.width;
      c.height = bm.height;
    }
    const x = c.getContext('2d', { alpha: false });
    x.drawImage(bm, 0, 0);
    return self;
  };

  /* The file is written where a document exists: the worker only produces the PNG bytes, the page owns the
   * anchor and the object URL. */
  self.download = (name) => {
    if (self.worker) {
      self.pendingPng = (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      };
      cmd({ cmd: 'png', name });
      return true;
    }
    return local.download(name);
  };

  self.visible = (on) => {
    if (self.worker) cmd({ cmd: 'visible', on: !!on });
    return self;
  };

  self.dispose = () => {
    if (self.worker) {
      cmd({ cmd: 'dispose' });
      self.worker.terminate();
      self.worker = null;
    }
    if (local) {
      local.dispose();
      local = null;
    }
    self.accum = null;
    return self;
  };

  return self;
}
