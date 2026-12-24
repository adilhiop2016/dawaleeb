/* The progressive driver: turns trace.js into something a shop laptop can run while you keep
 * working. One sample per tick, a linear accumulator, and the canvas repainted from the current
 * average — so the picture appears as a blurry draft and sharpens, the way a render should, and a
 * long job never looks like a frozen tab.
 *
 * No worker, no WASM, no library: the project ships one HTML file to the atelier and it has to
 * render with the network off.
 */
import { prepare, sampleBand, paintAccum, mulberry32 } from './trace.js';
import { sceneOf, cameraFor, frameCam } from './scene.js';

/* Sized for the machine the atelier actually owns: the kernel costs about 7 µs per pixel-sample,
 * so a final frame is a few minutes of background work that paints itself while you keep quoting,
 * and a draft is a few seconds. More samples than these buy a cleaner noise floor, not a better
 * picture. */
export const RENDER_SIZES = {
  draft: { w: 420, h: 280, spp: 8, ar: 'مسودة', fr: 'Rapide' },
  preview: { w: 640, h: 430, spp: 20, ar: 'معاينة', fr: 'Aperçu' },
  final: { w: 960, h: 640, spp: 48, ar: 'صورة نهائية', fr: 'Image finale' },
};

export function createRender3d(opts = {}) {
  const self = {
    w: 0,
    h: 0,
    spp: 0,
    sample: 0,
    running: false,
    scene: null,
    cam: null,
    accum: null,
    data: null,
    ctx: null,
    canvas: null,
    timer: 0,
    seed: opts.seed || 7,
    onProgress: opts.onProgress || null,
    onDone: opts.onDone || null,
  };

  self.build = (project, view, camOpts, sizeKey) => {
    const size = RENDER_SIZES[sizeKey] || RENDER_SIZES.preview;
    // the scene needs the eye side to know which wall of a drawn room the shot looks through
    const scene = sceneOf(project, { ...view, contents: view.contents !== false, az: camOpts.az });
    prepare(scene, { bounces: sizeKey === 'draft' ? 2 : 3, exposure: camOpts.exposure == null ? 1.05 : camOpts.exposure });
    const cam = cameraFor(scene, { ...camOpts, ...frameCam(scene, view.frame), aspect: size.w / size.h });
    self.scene = scene;
    self.cam = cam;
    self.w = size.w;
    self.h = size.h;
    self.spp = size.spp;
    self.sample = 0;
    self.accum = new Float32Array(size.w * size.h * 3);
    self.rows = 0;
    self.rng = mulberry32(self.seed);
    return self;
  };

  self.attach = (canvas) => {
    if (!canvas || !self.w) return self;
    canvas.width = self.w;
    canvas.height = self.h;
    self.canvas = canvas;
    self.ctx = canvas.getContext('2d', { alpha: false });
    self.data = self.ctx.createImageData(self.w, self.h);
    self.paint();
    return self;
  };

  // A tick renders a slice of the current sample, then yields to the browser.
  self.tick = (budgetMs = 15) => {
    if (!self.accum || self.sample >= self.spp) return false;
    const t0 = Date.now();
    const w = self.w;
    const h = self.h;
    do {
      const band = Math.max(2, Math.round(h / 14));
      // y0 is read AFTER the wrap: computing it first and then resetting rows asks sampleBand for the
      // impossible range 434..31, which silently skips the top band on every pass but the first.
      if (self.rows * band >= h) {
        self.rows = 0;
        self.sample++;
        self.paint();
        if (self.sample >= self.spp) {
          self.running = false;
          if (self.onProgress) self.onProgress(1, self.spp);
          if (self.onDone) self.onDone(self);
          return false;
        }
      }
      const y0 = self.rows * band;
      const y1 = Math.min(h, (self.rows + 1) * band);
      self.rows++;
      sampleBand(self.scene, self.cam, w, h, y0, y1, self.sample, self.rng, self.accum);
      if (self.onProgress && self.rows % 3 === 0) self.onProgress(Math.min(1, (self.sample + y1 / h) / self.spp), self.sample);
    } while (Date.now() - t0 < budgetMs);
    return true;
  };

  /* The pump, not a timer. Chrome clamps setTimeout to one call per second the moment the tab goes
   * into the background, which turns a two-minute render into an afternoon one, and an atelier that
   * starts a render then answers a phone call is exactly that case. A MessageChannel task is not
   * clamped, and finishing each task keeps the page able to paint and take clicks.
   *
   * While the tab is hidden the UI does not need protecting, so the slice grows and the render uses
   * the idle core instead of idling. */
  let chan = null;
  const pump = () => {
    if (chan) chan.port2.postMessage(0);
    else self.timer = setTimeout(step, 0);
  };
  function step() {
    if (!self.running) return;
    const hidden = typeof document !== 'undefined' && document.hidden;
    if (!self.tick(hidden ? 140 : 16)) return;
    pump();
  }

  self.run = () => {
    if (!self.accum || self.running) return self;
    self.running = true;
    if (!chan && typeof MessageChannel !== 'undefined') {
      chan = new MessageChannel();
      chan.port1.onmessage = step;
    }
    pump();
    return self;
  };

  self.stop = () => {
    self.running = false;
    clearTimeout(self.timer);
    return self;
  };

  self.progress = () => (self.spp ? Math.min(1, self.sample / self.spp) : 0);

  self.paint = () => {
    if (!self.ctx || !self.data) return self;
    const n = Math.max(1, self.sample || 1);
    const a = self.accum;
    // divide by the sample count at paint time so the accumulator keeps full precision
    // the scratch buffer has to follow a size change: a short one leaves the lower rows NaN → black
    const want = a.length;
    const tmp = self.tmp && self.tmp.length === want ? self.tmp : (self.tmp = new Float32Array(want));
    for (let i = 0; i < want; i++) tmp[i] = a[i] / n;
    paintAccum(tmp, self.w, self.h, self.data.data, self.scene ? self.scene.exposure : 1);
    self.ctx.putImageData(self.data, 0, 0);
    return self;
  };

  self.png = () => (self.canvas ? self.canvas.toDataURL('image/png') : '');

  self.download = (name) => {
    if (!self.canvas) return false;
    const a = document.createElement('a');
    a.href = self.canvas.toDataURL('image/png');
    a.download = name;
    a.click();
    setTimeout(() => {
      if (a.href.startsWith('blob:')) URL.revokeObjectURL(a.href);
    }, 4000);
    return true;
  };

  self.dispose = () => {
    self.stop();
    if (chan) {
      chan.port1.onmessage = null;
      chan.port1.close();
      chan.port2.close();
      chan = null;
    }
    self.accum = null;
    self.data = null;
    self.ctx = null;
    self.canvas = null;
    return self;
  };

  return self;
}

/* A still frame for print/PNG paths that must not wait on the animation loop. */
export function renderStill(project, view, camOpts, sizeKey = 'preview', spp = null) {
  const r = createRender3d({});
  r.build(project, view, camOpts, sizeKey);
  if (spp) r.spp = Math.min(spp, r.spp);
  while (r.tick(60000)) {
    if (r.sample >= r.spp) break;
  }
  return r;
}
