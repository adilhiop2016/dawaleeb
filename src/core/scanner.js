/* The camera half of scanning a sticker.
 *
 * Two readers, one promise. The platform's `BarcodeDetector` is a native QR implementation: it error-corrects
 * better than anything written here, sees denser symbols, and costs the main thread nothing — so it is used
 * whenever the engine has one (Chrome on Android and desktop). Where it does not — Safari, Firefox, the WebView
 * of an old shop phone — `qrread.js` reads the frame instead: slower, versions 1–10 only, which is every label
 * this app prints, and offline like everything else in the atelier.
 *
 * `getUserMedia` is a permission the shop has to grant, and phones refuse it for reasons this file cannot see:
 * an insecure origin, another app holding the camera, or a worker who tapped «رفض». So every failure ends at the
 * same open door — the file input with `capture="environment"`, which asks nothing and is what the A4 measurement
 * already uses. A scanner that only works when the browser cooperates is a scanner that gets typed past.
 */
import { qrFromPixels } from './qrread.js';

const LIVE_BUDGET = 140; // ms per frame: a phone must stay responsive while the button is held
const STILL_BUDGET = 1400; // ms for one photograph, which is the honest path for a bad print
const FPS = 8;
const DETECT = typeof BarcodeDetector === 'function' ? ['qr_code'] : null;

export function scannerSupport() {
  const md = typeof navigator !== 'undefined' && navigator.mediaDevices;
  return {
    camera: !!(md && md.getUserMedia && md.enumerateDevices),
    detector: typeof BarcodeDetector === 'function',
  };
}

/* The frame, small enough to read and sharp enough to keep its modules. Nearest-neighbour scaling is the
 * default in a 2D canvas; it is what `qrread.js` is tuned for — a smoothed downscale merges two modules into
 * one grey run and the finder signature disappears. */
export function pixelsOf(source, max = 900, canvas) {
  const vw = source.videoWidth || source.naturalWidth || source.width;
  const vh = source.videoHeight || source.naturalHeight || source.height;
  if (!vw || !vh) return null;
  const k = Math.min(1, max / Math.max(vw, vh));
  const cv = canvas || document.createElement('canvas');
  cv.width = Math.max(1, Math.round(vw * k));
  cv.height = Math.max(1, Math.round(vh * k));
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(source, 0, 0, cv.width, cv.height);
  const data = cx.getImageData(0, 0, cv.width, cv.height);
  return { width: data.width, height: data.height, data: data.data };
}

/* A camera session. `onText` is called once per distinct code: the same sticker held in front of the lens for
 * three seconds is one scan, not twenty-four, because the workshop counts pieces and a double count sends a
 * door to the wrong wardrobe. */
export function createScanner(opts = {}) {
  const self = { running: false, stream: null, video: null, using: '', error: '' };
  let canvas = null;
  let raf = 0;
  let last = 0;
  let lastText = '';
  let lastAt = 0;
  let frames = 0;
  let detector = null;

  if (DETECT) {
    try {
      detector = new BarcodeDetector({ formats: ['qr_code'] });
    } catch (e) {
      void e;
      detector = null;
    }
  }

  function emit(text, via) {
    const t = String(text || '').trim();
    if (!t) return false;
    const now = Date.now();
    if (t === lastText && now - lastAt < 4000) return true;
    lastText = t;
    lastAt = now;
    if (opts.onText) opts.onText(t, via);
    return true;
  }

  function tick() {
    if (!self.running) return;
    raf = requestAnimationFrame(tick);
    const now = Date.now();
    if (now - last < 1000 / FPS) return;
    last = now;
    frames++;
    const v = self.video;
    if (!v || v.readyState < 2) return;
    if (detector) {
      detector.detect(v).then((codes) => {
        if (!self.running || !codes || !codes.length) return;
        emit(codes[0].rawValue, 'camera');
      }).catch(() => {
        // A detector that throws mid-session is a driver bug, not a reason to stop banding pieces.
        self.using = '';
        detector = null;
      });
      return;
    }
    /* The hand-rolled reader gets one cheap pass per frame — no corner search, a few milliseconds — and every
     * twelfth frame the expensive one, so a sticker held slightly askew still lands without the loop stalling. */
    const px = pixelsOf(v, 640, canvas || (canvas = document.createElement('canvas')));
    if (!px) return;
    const strong = frames % 12 === 0;
    const got = qrFromPixels(px, { refine: strong, budget: strong ? LIVE_BUDGET * 3 : LIVE_BUDGET });
    if (got) emit(got.text, 'camera');
  }

  self.start = async (videoEl) => {
    const sup = scannerSupport();
    if (!sup.camera) {
      self.error = 'nocamera';
      return false;
    }
    self.video = videoEl;
    try {
      self.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (e) {
      void e;
      self.error = 'denied';
      return false;
    }
    videoEl.srcObject = self.stream;
    try {
      await videoEl.play();
    } catch (e) {
      void e; // autoplay policy: the picture is there, the user taps it
    }
    self.using = detector ? 'detector' : 'qrread';
    self.running = true;
    frames = 0;
    raf = requestAnimationFrame(tick);
    return true;
  };

  /* One photograph, read properly: no FPS to respect, so the corner search runs and a tilted sticker on a
   * bench still comes back. Used by the file input and by anything that hands us an <img>. */
  self.fromSource = (source) => {
    const px = pixelsOf(source, 1100, canvas || (canvas = document.createElement('canvas')));
    if (!px) return null;
    const got = qrFromPixels(px, { budget: STILL_BUDGET });
    return got ? got.text : null;
  };

  self.fromFile = (file) => new Promise((resolve) => {
    if (!file || !/^image\//.test(file.type || '')) return resolve(null);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const text = self.fromSource(img);
      URL.revokeObjectURL(url);
      resolve(text);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });

  self.stop = () => {
    self.running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (self.stream) {
      self.stream.getTracks().forEach((t) => t.stop());
      self.stream = null;
    }
    if (self.video) self.video.srcObject = null;
    lastText = '';
    return self;
  };

  return self;
}
