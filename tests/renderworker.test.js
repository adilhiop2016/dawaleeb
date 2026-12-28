/* The worker is a second copy of the same engine, so the only new thing to hold under test is the
 * protocol between them. These tests drive both ends with a fake worker and a stubbed OffscreenCanvas:
 * what must never break is that `main.js` can keep reading `rd3.sample` and `rd3.running` as plain
 * fields, that a frame arrives as a *property* (an ImageBitmap listed only in the transfer array is
 * undefined at the other end — the bug that left the pane a black 300×150 box), that a page which
 * cannot give the app a worker still renders, and that a worker which dies mid-render is replaced
 * rather than leaving the button dead.
 *
 * Nothing here traces light for a living: the maths belongs to render3d.test.js. The frames are faked
 * on purpose — a protocol test that costs eight seconds of path tracing is a protocol test nobody runs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clone, defaultProject } from '../src/core/model.js';
import { RENDER_SIZES, createRender3d } from '../src/core/render3d.js';
import { createRender } from '../src/core/render-client.js';

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const project = () => clone(defaultProject());
const view = { contents: true, doors: true, lamp: 'studio', strip: true, frame: 'full' };
const cam = { az: 20, el: 12 };

/* ---- the client, against a worker we control --------------------------------------------- */

function fakeWorker() {
  const w = {
    cmds: [],
    onmessage: null,
    onerror: null,
    terminated: 0,
    postMessage(msg) { w.cmds.push(msg); },
    terminate() { w.terminated++; },
    emit(data) { if (w.onmessage) w.onmessage({ data }); },
  };
  return w;
}

const stateMsg = (over = {}) => ({
  ev: 'state', running: true, finished: false, ready: false, live: false,
  sample: 0, spp: RENDER_SIZES.draft.spp, base: RENDER_SIZES.draft.spp, cap: RENDER_SIZES.draft.spp,
  w: RENDER_SIZES.draft.w, h: RENDER_SIZES.draft.h, hasFrame: true, pct: 0, eta: 0, ...over,
});

const stubCanvas = () => {
  const put = [];
  const drawn = [];
  return {
    width: 300, height: 150, put, drawn,
    getContext: () => ({
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img) => put.push(img),
      drawImage: (bm) => drawn.push(bm),
    }),
  };
};

test('the pane reads a worker render as plain fields, not as promises', () => {
  const w = fakeWorker();
  const seen = [];
  const rd = createRender({ WorkerCtor: function Ctor() { return w; }, seed: 7, onProgress: (p) => seen.push(p) });
  assert.equal(w.terminated, 0);
  assert.equal(rd.running, false, 'nothing is running before a build');

  rd.build(project(), view, cam, 'draft');
  const build = w.cmds[0];
  assert.equal(build.cmd, 'build');
  assert.equal(build.sizeKey, 'draft');
  assert.equal(build.seed, 7);
  assert.ok(build.project && build.view && build.camOpts, 'the scene travels as data the worker can read');
  assert.equal(rd.w, 0, 'the client knows no geometry until the worker says so — that is the whole point');

  w.emit(stateMsg({ sample: 2, pct: 0.25, eta: 41 }));
  assert.equal(rd.w, RENDER_SIZES.draft.w);
  assert.equal(rd.h, RENDER_SIZES.draft.h);
  assert.equal(rd.spp, RENDER_SIZES.draft.spp);
  assert.equal(rd.sample, 2);
  assert.equal(rd.running, true);
  assert.ok(rd.accum, 'a worker with a frame gives the card something to attach to');
  assert.equal(rd.progress(), 0.25);
  assert.equal(rd.eta(), 41, 'the countdown comes from the thread that is doing the work');
  assert.ok(seen.length >= 1, 'progress reaches the chip');

  // the same percentage twice must not double-fire the callbacks the card rebuilds on
  const before = seen.length;
  w.emit(stateMsg({ sample: 2, pct: 0.25, eta: 41 }));
  assert.equal(seen.length, before, 'an unchanged state message is not progress');

  let done = 0;
  let ready = 0;
  const rd2 = createRender({ WorkerCtor: function C2() { return w; }, onDone: () => { done++; }, onReady: () => { ready++; } });
  rd2.build(project(), view, cam, 'ultra');
  w.emit(stateMsg({ live: true, ready: true, running: false }));
  assert.equal(ready, 1, '«جاهز» wakes the card once');
  assert.equal(rd2.live, true, 'and the poster tier is the one that pauses raw');
  w.emit(stateMsg({ live: true, ready: true, running: false }));
  assert.equal(ready, 1, 'a repeat of the same ready state is not a new one');
  w.emit(stateMsg({ live: true, running: false, finished: true, ready: false }));
  assert.equal(done, 1, '«كمّل» wakes it once too');
  w.emit(stateMsg({ live: true, running: false, finished: true, ready: false }));
  assert.equal(done, 1);
  rd.dispose();
  rd2.dispose();
});

/* The frame is the only message carrying a real object, and it is the one an earlier version of this
 * protocol got wrong: `postMessage({}, [bitmap])` transfers a handle the worker no longer owns and hands
 * the page `undefined`. So the assertion is on the payload, not on the call. */
test('a frame arrives as a bitmap the canvas is sized to, then is closed', () => {
  const w = fakeWorker();
  const rd = createRender({ WorkerCtor: function C() { return w; } });
  const c = stubCanvas();
  rd.attach(c);
  let closed = 0;
  const bm = { width: 640, height: 430, close() { closed++; } };
  w.emit({ ev: 'frame', sample: 5, bitmap: bm });
  assert.equal(c.width, 640, 'the backing store follows the accumulator, not the CSS box');
  assert.equal(c.height, 430);
  assert.equal(c.drawn.length, 1, 'the bitmap itself was painted');
  assert.equal(c.drawn[0], bm);
  assert.equal(closed, 1, 'a transferred bitmap that is never closed leaks one image per repaint');
  assert.equal(rd.sample, 5);
  // a frame that lands while the tab is on «لوحات» has no canvas to paint into
  rd.attach(null);
  w.emit({ ev: 'frame', sample: 6, bitmap: { width: 1, height: 1, close() { closed++; } } });
  assert.equal(closed, 2, 'the bitmap is still released when nothing can show it');
  rd.dispose();
});

test('the buttons speak the commands the worker understands', () => {
  const w = fakeWorker();
  const rd = createRender({ WorkerCtor: function C() { return w; } });
  rd.run();
  rd.hold();
  rd.extend(12);
  rd.finish();
  rd.paint();
  rd.visible(false);
  rd.visible(true);
  rd.stop();
  const cmds = w.cmds.map((m) => m.cmd);
  assert.deepEqual(cmds, ['run', 'hold', 'extend', 'finish', 'paint', 'visible', 'visible', 'stop']);
  assert.equal(w.cmds[2].extra, 12, '«تعزيز الدقة» carries how many samples to add');
  assert.deepEqual([w.cmds[5].on, w.cmds[6].on], [false, true], 'the page says whether anybody is watching');
  assert.equal(rd.running, false, 'a stop is not a request the worker can refuse');
  rd.dispose();
  assert.equal(w.cmds[w.cmds.length - 1].cmd, 'dispose');
  assert.equal(w.terminated, 1);
  assert.equal(rd.worker, null);
});

/* The PNG is written where the document is: the worker only produces bytes, so the anchor, the object URL
 * and the revoke all belong to the page. A blob never released is a 4K image parked in RAM. */
test('a worker PNG is handed back as a file the page downloads and releases', () => {
  const w = fakeWorker();
  const rd = createRender({ WorkerCtor: function C() { return w; } });
  const anchors = [];
  const urls = [];
  const timers = [];
  const realDoc = globalThis.document;
  const realUrl = globalThis.URL;
  const realSet = globalThis.setTimeout;
  globalThis.document = {
    createElement() {
      const a = { click() { a.clicked = true; anchors.push(a); } };
      return a;
    },
  };
  globalThis.URL = { createObjectURL: (b) => { urls.push(b); return `blob:${urls.length}`; }, revokeObjectURL: (u) => urls.push(`revoked:${u}`) };
  globalThis.setTimeout = (fn) => { timers.push(fn); return 0; };
  try {
    const blob = { size: 4096, type: 'image/png' };
    const got = rd.download('dawaleeb-rendu.png');
    assert.equal(got, true, 'the card can rely on the file being written');
    assert.deepEqual(w.cmds[0], { cmd: 'png', name: 'dawaleeb-rendu.png' });
    w.emit({ ev: 'png', ok: true, name: 'dawaleeb-rendu.png', blob });
    assert.equal(anchors.length, 1);
    assert.equal(anchors[0].download, 'dawaleeb-rendu.png');
    assert.equal(anchors[0].href, 'blob:1');
    assert.equal(anchors[0].clicked, true, 'an anchor nobody clicks is a file that never downloads');
    assert.equal(timers.length, 1, 'and the URL is scheduled for release');
    timers[0]();
    assert.deepEqual(urls, [blob, 'revoked:blob:1']);
    // a worker that cannot encode must leave the page alone rather than click an empty href
    rd.download('x.png');
    w.emit({ ev: 'png', ok: false, name: 'x.png' });
    assert.equal(anchors.length, 1, 'a failed encode downloads nothing');
    assert.equal(rd.pendingPng, null, 'and the slot is cleared so the next press is not answered by this one');
  } finally {
    globalThis.document = realDoc;
    globalThis.URL = realUrl;
    globalThis.setTimeout = realSet;
  }
  rd.dispose();
});

/* ---- and when the page cannot give the app a worker --------------------------------------- */

test('a page without a worker still renders, in this thread', async () => {
  const rd = createRender({ WorkerCtor: function Blocked() { throw new Error('Worker is disabled'); }, seed: 7 });
  assert.equal(rd.worker, null, 'the failure is swallowed, not surfaced as a dead button');
  rd.build(project(), view, cam, 'draft');
  assert.equal(rd.w, RENDER_SIZES.draft.w, 'the size is known the moment the build returns');
  assert.equal(rd.spp, RENDER_SIZES.draft.spp);
  assert.ok(rd.accum instanceof Float32Array);
  assert.equal(rd.accum.length, rd.w * rd.h * 3);
  const c = stubCanvas();
  rd.attach(c);
  assert.equal(c.width, rd.w);
  assert.equal(c.put.length, 1, 'attaching paints what exists so a rebuilt card is not blank');
  /* Node starves timers while a MessageChannel pump is feeding itself, so the poll cannot live in the
   * test loop: the engine is asked to halt itself from inside its own progress callback. The guard is
   * unref'd so a dead fallback costs the assertion, not twenty seconds of the suite. */
  let hit = 0;
  await new Promise((res) => {
    const done = () => { rd.stop(); res(); };
    rd.onProgress = (f) => { if (f >= 0.04) { hit = f; done(); } };
    const guard = setTimeout(done, 20000);
    if (guard.unref) guard.unref();
    rd.run();
  });
  assert.ok(hit >= 0.04, 'the fallback path really traces — it never reached 4% in twenty seconds');
  let lit = 0;
  for (let i = 0; i < rd.accum.length; i += 911) if (rd.accum[i] > 0) lit++;
  assert.ok(lit > 20, 'and the light it traced is in the accumulator the pane reads');
  rd.dispose();
  assert.equal(rd.accum, null);
});

/* A worker that dies — a WebView that kills it for memory, an OOM in the tracer — must not take the
 * renderer with it. The next press has to run somewhere. */
test('a worker that dies mid-render is replaced by this thread', () => {
  const w = fakeWorker();
  const rd = createRender({ WorkerCtor: function C() { return w; } });
  rd.build(project(), view, cam, 'preview');
  w.emit(stateMsg({ w: 640, h: 430, sample: 3, pct: 0.4 }));
  assert.equal(rd.w, 640);
  w.onerror();
  assert.equal(w.terminated, 1, 'the corpse is reaped');
  assert.equal(rd.worker, null);
  const cmds = w.cmds.length;
  rd.build(project(), view, cam, 'draft');
  assert.equal(w.cmds.length, cmds, 'nothing is posted to a thread that is gone');
  assert.equal(rd.w, RENDER_SIZES.draft.w, 'and the next render runs in-process, as it always did');
  assert.ok(rd.accum instanceof Float32Array);
  rd.dispose();
});

/* ---- the worker end ---------------------------------------------------------------------- */

/* Stubbed just enough to be real: the context counts repaints and transferToImageBitmap hands back an
 * object the test can recognise inside the message. The engine underneath is the shipped one, so the
 * protocol is exercised against the code the atelier actually runs.
 *
 * One module, one evaluation: `self.onmessage` and the worker's own `rd`/`canvas` are module state, so
 * every worker assertion lives in the single test below, in the order the shop would produce it. */
function installWorkerEnv() {
  const posted = [];
  const canvases = [];
  class FakeOffscreen {
    constructor(w, h) {
      this.width = w;
      this.height = h;
      this.bitmaps = 0;
      this.painted = 0;
      canvases.push(this);
    }
    getContext() {
      const host = this;
      return {
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: () => { host.painted++; },
      };
    }
    transferToImageBitmap() { this.bitmaps++; return { id: `bm${this.bitmaps}`, width: this.width, height: this.height, close() {} }; }
    convertToBlob() { return Promise.resolve({ kind: 'png', size: 1234 }); }
  }
  const realSelf = globalThis.self;
  const realOff = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = FakeOffscreen;
  const target = { postMessage: (msg, transfer) => posted.push({ msg, transfer }) };
  globalThis.self = target;
  return {
    posted,
    canvases,
    send(data) { target.onmessage({ data }); },
    frames: () => posted.filter((p) => p.msg.ev === 'frame').length,
    last: (ev) => [...posted].reverse().find((p) => p.msg.ev === ev),
    restore() {
      globalThis.self = realSelf;
      globalThis.OffscreenCanvas = realOff;
    },
  };
}

test('the worker mirrors state out, folds repaints, and stops painting a hidden page', async () => {
  const env = installWorkerEnv();
  try {
    await import('../src/core/render.worker.js');

    // PNG before anything is rendered: the button must be refused, not left waiting for an answer
    env.send({ cmd: 'png', name: 'ghost.png' });
    await nap(40);
    const ghost = env.last('png');
    assert.ok(ghost, 'the page is answered either way');
    assert.equal(ghost.msg.ok, false);
    assert.equal(ghost.msg.name, 'ghost.png');

    env.send({ cmd: 'build', project: project(), view, camOpts: cam, sizeKey: 'draft', seed: 7 });
    const st = env.last('state');
    assert.ok(st, 'a build answers immediately so the card can size its canvas');
    assert.equal(st.msg.w, RENDER_SIZES.draft.w);
    assert.equal(st.msg.spp, RENDER_SIZES.draft.spp);
    assert.equal(st.msg.hasFrame, true);
    assert.ok(Number.isFinite(st.msg.pct) && Number.isFinite(st.msg.eta), 'the chip needs both numbers');
    const fr = env.last('frame');
    assert.ok(fr, 'the first frame is sent without waiting for a sample');
    assert.ok(fr.msg.bitmap, 'the bitmap is in the payload — a transfer list alone delivers undefined');
    assert.ok(fr.transfer && fr.transfer.indexOf(fr.msg.bitmap) >= 0, 'and it is transferred, not cloned');
    assert.equal(env.canvases.length, 1);
    assert.equal(env.canvases[0].painted, 2, 'the build painted the empty accumulator and the frame repainted it');

    // three repaint requests, one bitmap: the pane rebuilds its canvas node on every keystroke
    const n0 = env.frames();
    env.send({ cmd: 'paint' });
    env.send({ cmd: 'paint' });
    env.send({ cmd: 'paint' });
    await nap(140);
    assert.equal(env.frames(), n0 + 1, `three requests must cost one 4K bitmap, saw ${env.frames() - n0}`);

    // a page nobody is looking at gets no pictures; the state keeps coming so the chip still moves
    env.send({ cmd: 'visible', on: false });
    const n1 = env.frames();
    env.send({ cmd: 'paint' });
    await nap(140);
    assert.equal(env.frames(), n1, 'no frames while the tab is hidden');
    env.send({ cmd: 'visible', on: true });
    assert.equal(env.frames(), n1 + 1, 'and one the moment the page is back');

    env.send({ cmd: 'png', name: 'a.png' });
    await nap(60);
    const got = env.last('png');
    assert.equal(got.msg.ok, true);
    assert.equal(got.msg.name, 'a.png');
    assert.equal(got.msg.blob.kind, 'png', 'the worker encodes, the page downloads');

    env.send({ cmd: 'dispose' });
    const before = env.posted.length;
    env.send({ cmd: 'paint' });
    env.send({ cmd: 'run' });
    await nap(80);
    assert.equal(env.posted.length, before, 'a disposed worker answers nothing');
  } finally {
    env.restore();
  }
});

test('the engine behind the worker is the engine the atelier already ships', async () => {
  // the worker must not grow its own copy of the ladder or of the driver
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/core/render.worker.js', import.meta.url), 'utf8');
  assert.match(src, /from '\.\/render3d\.js'/, 'the worker hosts the shipped driver');
  assert.doesNotMatch(src, /RENDER_SIZES\s*=/, 'the tier table stays in one file');
  assert.doesNotMatch(src, /setInterval/, 'the pump stays the engine’s MessageChannel loop, never clamped');
  const r = createRender3d({ seed: 7 });
  r.build(project(), view, cam, 'draft');
  assert.equal(r.w, RENDER_SIZES.draft.w, 'and that driver is the one a page without a worker runs');
  r.dispose();
});
