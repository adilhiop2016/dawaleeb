/* The progressive driver: turns trace.js into something a shop laptop can run while you keep
 * working. One sample per tick, a linear accumulator, and the canvas repainted from the current
 * average — so the picture appears as a blurry draft and sharpens, the way a render should, and a
 * long job never looks like a frozen tab.
 *
 * No worker, no WASM, no library: the project ships one HTML file to the atelier and it has to
 * render with the network off.
 */
import { prepare, sampleBand, paintAccum, denoise, bloom, mulberry32 } from './trace.js';
import { sceneOf, cameraFor, frameCam } from './scene.js';

/* Sized for the machine the atelier actually owns: the kernel costs about 7 µs per pixel-sample,
 * so a final frame is a few minutes of background work that paints itself while you keep quoting,
 * and a draft is a few seconds. More samples than these buy a cleaner noise floor, not a better
 * picture.
 *
 * `ultra` is the poster/print tier: 8.3 M pixels. At that size ten samples per pixel is already
 * 70 s of tracing per sweep, so instead of buying grain with another hundred samples the frame is
 * cleaned with the denoiser — same picture, seconds instead of an hour. `post` marks the tiers that
 * get the photographic finish (bloom, vignette, grain smoothing); the quick sizes stay the raw
 * technical image so a draft still shows exactly what the geometry is. */
export const RENDER_SIZES = {
  draft: { w: 420, h: 280, spp: 8, ar: 'مسودة', fr: 'Rapide', post: false },
  preview: { w: 640, h: 430, spp: 20, ar: 'معاينة', fr: 'Aperçu', post: false },
  final: { w: 960, h: 640, spp: 48, ar: 'صورة نهائية', fr: 'Image finale', post: true },
  ultra: { w: 3840, h: 2160, spp: 12, ar: '4K نهائية', fr: 'Image 4K', post: true },
};

export function createRender3d(opts = {}) {
  const self = {
    w: 0,
    h: 0,
    spp: 0,
    sample: 0,
    running: false,
    finished: false,
    scene: null,
    cam: null,
    accum: null,
    data: null,
    ctx: null,
    canvas: null,
    timer: 0,
    t0: 0,
    y: 0,
    lastPaint: 0,
    seed: opts.seed || 7,
    onProgress: opts.onProgress || null,
    onDone: opts.onDone || null,
    post: {},
  };

  self.build = (project, view, camOpts, sizeKey) => {
    const size = RENDER_SIZES[sizeKey] || RENDER_SIZES.preview;
    // the scene needs the eye side to know which wall of a drawn room the shot looks through
    const scene = sceneOf(project, { ...view, contents: view.contents !== false, az: camOpts.az });
    prepare(scene, {
      bounces: sizeKey === 'draft' ? 2 : 3,
      exposure: camOpts.exposure == null ? 1.05 : camOpts.exposure,
      bump: camOpts.bump == null ? 1 : camOpts.bump,
    });
    const cam = cameraFor(scene, { ...camOpts, ...frameCam(scene, view.frame), aspect: size.w / size.h });
    self.scene = scene;
    self.cam = cam;
    self.sizeKey = sizeKey;
    self.w = size.w;
    self.h = size.h;
    self.spp = size.spp;
    self.sample = 0;
    self.finished = false;
    self.t0 = 0;
    /* The tier, not the checkbox, decides whether a frame is a photograph. A draft is the "is the
     * geometry right" check and it carries eight samples per pixel: run a bright-pass over that and
     * every grain spike smears into its neighbours, and the fog that comes back looks like a broken
     * render rather than a fast one. So the switches can only ever turn a pass OFF — a مسودة stays
     * raw whatever the shop left ticked. */
    self.post = {
      bloom: size.post && camOpts.glow !== false,
      denoise: size.post && camOpts.smooth !== false,
      vignette: camOpts.vignette == null ? (size.post ? 0.16 : 0) : camOpts.vignette,
    };
    self.accum = new Float32Array(size.w * size.h * 3);
    self.y = 0;
    self.lastPaint = 0;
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

  /* A tick traces a slice of the current sample, then yields to the browser.
   *
   * The slice is measured in PIXELS, not in bands. A band was a fourteenth of the height, which at
   * 960 px is a few tens of milliseconds and at 3840 px is three full seconds — so the «16 ms» budget
   * was a lie on the 4K tier and the tab stopped answering clicks between two very long slices. One row
   * at 4K already costs ~20 ms, so the honest unit is the row, and the row count falls out of the
   * budget: about 190 pixel-samples per millisecond on the atelier machine. */
  self.tick = (budgetMs = 15) => {
    if (!self.accum || self.finished || self.sample >= self.spp) return false;
    if (!self.t0) self.t0 = Date.now();
    const t0 = Date.now();
    const w = self.w;
    const h = self.h;
    const band = Math.max(2, Math.round(h / 14));
    const step = Math.max(1, Math.min(band, Math.floor(Math.max(1, budgetMs * 190) / w)));
    do {
      if (self.y >= h) {
        self.y = 0;
        self.sample++;
        if (self.sample >= self.spp) {
          self.finish();
          return false;
        }
        self.paint();
      }
      const y0 = self.y;
      const y1 = Math.min(h, y0 + step);
      self.y = y1;
      sampleBand(self.scene, self.cam, w, h, y0, y1, self.sample, self.rng, self.accum);
      if (self.onProgress && self.sample * h + y1 > (self.lastPaint || 0) + band) {
        self.lastPaint = self.sample * h + y1;
        self.onProgress(Math.min(1, (self.sample + y1 / h) / self.spp), self.sample);
      }
    } while (Date.now() - t0 < budgetMs);
    return true;
  };

  /* The last sweep is not the last image. The frame is averaged in place, then the photographic
   * passes run on linear values: bloom first, because light spills onto the boards before a sensor
   * (or a denoiser) smooths anything, then the grain cleanup. Only the finished frame gets them —
   * a preview has to show the raw picture, cheaply, while the design is still being moved. */
  self.finish = () => {
    if (self.finished) return self;
    self.finished = true;
    self.running = false;
    clearTimeout(self.timer);
    const a = self.accum;
    const n = Math.max(1, self.sample);
    if (a && n > 1) for (let i = 0, m = a.length; i < m; i++) a[i] /= n;
    if (a && self.post.bloom) bloom(a, self.w, self.h, { strength: self.post.glow || 0.5 });
    if (a && self.post.denoise) denoise(a, self.w, self.h, { iters: self.w * self.h > 2000000 ? 3 : 2, strength: 1 });
    self.paint();
    if (self.onProgress) self.onProgress(1, self.spp);
    if (self.onDone) self.onDone(self);
    return self;
  };

  /* Rough time left, from the sweeps that actually completed. A 4K frame runs in minutes, and a bar
   * without a number is the moment a customer decides the computer has frozen. */
  self.eta = () => {
    if (!self.t0 || self.finished || !self.spp) return 0;
    const done = self.sample + Math.min(0.98, (self.y || 0) / self.h);
    if (done < 0.05) return 0;
    const el = (Date.now() - self.t0) / 1000;
    return Math.max(1, Math.round((el * (self.spp - done)) / done));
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
    if (!self.accum || self.running || self.finished) return self;
    self.running = true;
    if (!self.t0) self.t0 = Date.now();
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

  self.progress = () => (self.spp ? Math.min(1, (self.finished ? self.spp : self.sample) / self.spp) : 0);

  self.paint = () => {
    if (!self.ctx || !self.data || !self.accum) return self;
    // dividing while painting beats copying a 100 MB accumulator into a scratch frame first: at 4K
    // that copy is a second full image in RAM and traffic, for a divide the paint loop does anyway.
    const n = self.finished ? 1 : Math.max(1, self.sample || 1);
    paintAccum(self.accum, self.w, self.h, self.data.data, self.scene ? self.scene.exposure : 1, 1 / n, self.post.vignette || 0);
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
