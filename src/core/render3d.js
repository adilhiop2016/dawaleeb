/* The progressive driver: turns trace.js into something a shop laptop can run while you keep
 * working. One sample per tick, a linear accumulator, and the canvas repainted from the current
 * average — so the picture appears as a blurry draft and sharpens, the way a render should, and a
 * long job never looks like a frozen tab.
 *
 * No worker, no WASM, no library: the project ships one HTML file to the atelier and it has to
 * render with the network off.
 */
import { prepare, sampleBand, paintAccum, denoise, bloom, mulberry32, createQmc } from './trace.js';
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
 * technical image so a draft still shows exactly what the geometry is.
 *
 * `edge` is the denoiser's luma window, and it is a colour distance, so it belongs to the tier's own
 * noise and not to the filter. 0.055 suits a 48-sample print; on a 12-sample poster it rejects nearly
 * every neighbour as an edge, which is what left the flat wall and floor visibly grainy.
 *
 * `live`/`max` belong to the poster rung alone. A 4K frame is the one the shop leaves running while it
 * keeps working, and a frame that stops at twelve samples and then has to be thrown away to get
 * twenty-four teaches the atelier to stop early. So the live tier pauses with its accumulator intact —
 * raw, unfiltered, still the exact sum of the light it has seen — and `extend()` adds another sweep on
 * top of it. `max` is the ceiling that keeps a forgotten tab from tracing until the laptop is hot. */
export const RENDER_SIZES = {
  draft: { w: 420, h: 280, spp: 8, ar: 'مسودة', fr: 'Rapide', post: false },
  preview: { w: 640, h: 430, spp: 20, ar: 'معاينة', fr: 'Aperçu', post: false },
  final: { w: 960, h: 640, spp: 48, ar: 'صورة نهائية', fr: 'Image finale', post: true },
  ultra: { w: 3840, h: 2160, spp: 12, ar: '4K نهائية', fr: 'Image 4K', post: true, edge: 0.2, live: true, max: 48 },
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
    onReady: opts.onReady || null,
    post: {},
    live: false,
    base: 0,
    cap: 0,
    ready: false,
    pausedAt: 0,
    qmc: null,
    counts: null,
    done: null,
    maxSamples: null,
    means: null,
    varSum: null,
    adaptive: null,
    gnormal: null,
    gdepth: null,
    galbedo: null,
    gscale: 0,
  };

  self.build = (project, view, camOpts, sizeKey) => {
    const size = RENDER_SIZES[sizeKey] || RENDER_SIZES.preview;
    // the scene needs the eye side to know which wall of a drawn room the shot looks through
    const scene = sceneOf(project, { ...view, contents: view.contents !== false, az: camOpts.az });
    prepare(scene, {
      bounces: sizeKey === 'draft' ? 2 : 3,
      exposure: camOpts.exposure == null ? 1.18 : camOpts.exposure,
      bump: camOpts.bump == null ? 1 : camOpts.bump,
    });
    const cam = cameraFor(scene, { ...camOpts, ...frameCam(scene, view.frame), aspect: size.w / size.h });
    self.scene = scene;
    self.cam = cam;
    self.sizeKey = sizeKey;
    self.w = size.w;
    self.h = size.h;
    self.spp = size.spp;
    self.base = size.spp;
    self.cap = Math.max(size.spp, size.max || size.spp);
    self.live = !!size.live;
    self.ready = false;
    self.pausedAt = 0;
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
      edge: size.edge == null ? 0.055 : size.edge,
    };
    self.accum = new Float32Array(size.w * size.h * 3);
    self.qmc = createQmc();
    /* Adaptive sampling is a post-tier luxury. A 4K frame needs the whole pixel budget for the image
     * itself; spending another 25 MB on variance books there would only make the tab swap. The final
     * 960×640 picture is the one the shop actually prints, and there the wall can stop early while a
     * chant edge or a rattan shadow keeps sampling until its own luma variance settles. */
    const pixels = size.w * size.h;
    const adaptive = size.post && pixels <= 1_000_000;
    self.counts = adaptive ? new Uint16Array(pixels) : null;
    self.done = adaptive ? new Uint8Array(pixels) : null;
    self.maxSamples = adaptive ? new Uint16Array(pixels).fill(size.spp) : null;
    self.means = adaptive ? new Float32Array(pixels) : null;
    self.varSum = adaptive ? new Float32Array(pixels) : null;
    self.adaptive = adaptive ? { minSamples: 12, threshold: 0.00012 } : null;
    /* The denoiser's G-buffer rides with the variance books: 17 MB at 960×640, 232 MB at 4K. The ultra
     * tier cannot carry a normal and a depth on top of a 100 MB accumulator without the tab swapping, but
     * it does get the one channel that decides whether a dark handle stays out of the pale board behind
     * it — the albedo, captured on a 2×2 grid, which is 25 MB instead of 99. A face is centimetres wide,
     * so a guide that coarse still answers "same face or not" correctly. */
    self.gnormal = adaptive ? new Float32Array(pixels * 3) : null;
    self.gdepth = adaptive ? new Float32Array(pixels) : null;
    self.gscale = adaptive ? 1 : size.w > 960 ? 2 : 0;
    const gcells = self.gscale ? Math.ceil(size.w / self.gscale) * Math.ceil(size.h / self.gscale) : 0;
    self.galbedo = adaptive ? new Float32Array(pixels * 3) : gcells ? new Float32Array(gcells * 3) : null;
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
          /* The poster tier hands the frame back *unfiltered* when its first target is met: bloom and
           * the denoiser are the last thing that touches a picture, so running them here would freeze
           * the accumulator and every further sample would have to start from zero. */
          if (self.live && self.spp < self.cap) self.hold();
          else self.finish();
          return false;
        }
        self.paint();
      }
      const y0 = self.y;
      const y1 = Math.min(h, y0 + step);
      self.y = y1;
      sampleBand(self.scene, self.cam, w, h, y0, y1, self.sample, self.rng, self.accum, {
        qmc: self.qmc,
        seed: self.seed,
        counts: self.counts,
        done: self.done,
        maxSamples: self.maxSamples,
        means: self.means,
        varSum: self.varSum,
        minSamples: self.adaptive ? self.adaptive.minSamples : 6,
        threshold: self.adaptive ? self.adaptive.threshold : 0,
        normal: self.gnormal,
        depth: self.gdepth,
        albedo: self.galbedo,
        albedoScale: self.gscale || 1,
      });
      if (self.onProgress && self.sample * h + y1 > (self.lastPaint || 0) + band) {
        self.lastPaint = self.sample * h + y1;
        self.onProgress(Math.min(1, (self.sample + y1 / h) / self.spp), self.sample);
      }
    } while (Date.now() - t0 < budgetMs);
    return true;
  };

  /* A live frame paused at its target: the pump stops, the machine goes back to the shop, and the
   * accumulator stays a raw sum, so the next press continues this image instead of starting another. */
  self.hold = () => {
    if (self.ready || self.finished) return self;
    self.running = false;
    clearTimeout(self.timer);
    self.pausedAt = Date.now();
    self.ready = true;
    self.paint();
    if (self.onProgress) self.onProgress(1, self.spp);
    if (self.onReady) self.onReady(self);
    return self;
  };

  /* «تعزيز الدقة» — more light on the same frame. Nothing is reallocated and no sample is discarded:
   * the target moves up and the pump resumes where it stopped, so a poster paused at twelve samples
   * reaches twenty-four in the time twenty-four costs, not in the time thirty-six would. */
  self.extend = (extra) => {
    if (!self.live || self.running || self.finished || !self.accum || self.spp >= self.cap) return false;
    self.spp = Math.min(self.cap, self.spp + Math.max(1, Math.round(extra || self.base)));
    /* The variance books retire a pixel by name: `done` is what `sampleBand` skips and `maxSamples` is
     * the per-pixel budget it was given. Both were written for the old target, so a frame that simply
     * raises its target would trace nothing — measured on a poster rung that fits the books, the whole
     * continued frame came back byte-identical. Clearing them lets a settled pixel be settled again,
     * on top of the statistics it already has. */
    if (self.maxSamples) self.maxSamples.fill(self.spp);
    if (self.done) self.done.fill(0);
    self.ready = false;
    self.run();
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
    self.ready = false;
    self.pausedAt = 0;
    clearTimeout(self.timer);
    const a = self.accum;
    const gn = self.gnormal;
    const ga = self.galbedo;
    const gd = self.gdepth;
    const vs = self.varSum;
    const gs = self.gscale > 1 ? self.gscale : 1;
    /* Same divisor as the colour, then back to a unit vector: the sums are of nearly parallel normals,
     * so the average only needs re-normalising to be a usable guide. */
    const avgG = (p, n) => {
      if (gn) {
        const o = p * 3;
        const x = gn[o] / n;
        const y = gn[o + 1] / n;
        const z = gn[o + 2] / n;
        const l = Math.hypot(x, y, z);
        if (l > 1e-6) {
          gn[o] = x / l;
          gn[o + 1] = y / l;
          gn[o + 2] = z / l;
        }
      }
      if (ga && gs === 1) {
        const o = p * 3;
        ga[o] /= n;
        ga[o + 1] /= n;
        ga[o + 2] /= n;
      }
      if (gd) gd[p] /= n;
    };
    if (a && self.counts) {
      for (let p = 0, m = a.length / 3; p < m; p++) {
        const n = Math.max(1, self.counts[p]);
        const o = p * 3;
        a[o] /= n;
        a[o + 1] /= n;
        a[o + 2] /= n;
        if (gn || gd || ga) avgG(p, n);
        /* Reuse the variance book as the denoiser's noise map: the uncertainty of a MEAN of n samples
         * is varSum / (n(n−1)), and the filter needs that, not the spread of a single sample. */
        if (vs) vs[p] = Math.sqrt(Math.max(0, vs[p]) / (n * Math.max(1, n - 1)));
        self.counts[p] = 1;
      }
    } else if (a) {
      const n = Math.max(1, self.sample);
      if (n > 1) {
        for (let i = 0, m = a.length; i < m; i++) a[i] /= n;
        if (gn || gd || ga) for (let p = 0, m = a.length / 3; p < m; p++) avgG(p, n);
      }
    }
    if (ga && gs > 1) {
      /* A coarse cell is the sum of gs² pixels over every sample, so it divides by the product. Every tier
       * size here is even, which is what makes that divisor exact rather than nearly right. */
      const d = Math.max(1, self.sample) * gs * gs;
      for (let i = 0, m = ga.length; i < m; i++) ga[i] /= d;
    }
    self.counts = null;
    if (a && self.post.bloom) bloom(a, self.w, self.h, { strength: self.post.glow || 0.5 });
    if (a && self.post.denoise) {
      /* The luma window is a colour distance, and a twelve-sample poster is noisier than a forty-eight
       * sample print: at the default 0.055 almost every neighbour of a 4K pixel is rejected as an edge,
       * which is why the same settings that clean the print leave a flat wall sparkling. Widening it is
       * only safe with the albedo guide present — measured on a four-pixel groove, 0.055 → 0.2 drops the
       * panel grain from 0.072 to 0.054 and moves the groove from 0.013 to 0.014, while the same widening
       * without a guide takes the groove to 0.056 and fills the line in. */
      denoise(a, self.w, self.h, {
        iters: 3, strength: 1, edge: self.post.edge, normal: gn, depth: gd,
        albedo: ga, albedoScale: gs, noise: vs,
      });
    }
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
    /* Time spent paused is not time spent tracing: without this the ETA of a resumed poster counts the
     * phone call as a slow render and tells the shop the machine needs another ten minutes. */
    if (self.t0 && self.pausedAt) self.t0 += Date.now() - self.pausedAt;
    self.pausedAt = 0;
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
    self.pausedAt = self.t0 ? Date.now() : 0;
    clearTimeout(self.timer);
    return self;
  };

  self.progress = () => (self.spp ? Math.min(1, (self.finished ? self.spp : self.sample) / self.spp) : 0);

  self.paint = () => {
    if (!self.ctx || !self.data || !self.accum) return self;
    // dividing while painting beats copying a 100 MB accumulator into a scratch frame first: at 4K
    // that copy is a second full image in RAM and traffic, for a divide the paint loop does anyway.
    const n = self.finished ? 1 : self.counts ? 1 : Math.max(1, self.sample || 1);
    paintAccum(self.accum, self.w, self.h, self.data.data, self.scene ? self.scene.exposure : 1, 1 / n, self.post.vignette || 0, self.counts);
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
    self.counts = null;
    self.done = null;
    self.maxSamples = null;
    self.means = null;
    self.varSum = null;
    self.gnormal = null;
    self.gdepth = null;
    self.galbedo = null;
    self.qmc = null;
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
  /* A live tier hands the frame back raw because a next press may still come. A still image has no next
   * press, so the averaging and the finish passes have to run here or the caller gets a sum of light. */
  if (!r.finished) r.finish();
  return r;
}
