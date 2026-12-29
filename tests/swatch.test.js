/* استيراد مادة من صورة · the photo kernel.
 *
 * These tests hold one promise: a picture of a sample board arrives as a *valid, sane* look, and the same
 * picture never arrives differently. Everything here is synthetic and deterministic — a flat face, boards
 * with vertical veins, boards with horizontal veins, a speckled stone, a gloss panel — so the assertions are
 * about the measurement, not about a JPEG. What is deliberately not asserted is the classification of the
 * ambiguous ones: a photo of a pale oak and a photo of a pale lacquer under a window can genuinely agree in
 * pixels, which is why the interface asks the shop to confirm the kind rather than trusting a number. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookFromPixels, downscale, palette, structure } from '../src/core/swatch.js';
import { BOARDS } from '../src/core/materials.js';
import { makeBoard, applyLibrary, reloadLibrary, writeLibrary, libraryOf } from '../src/core/library.js';

const tile = (w, h, fn, alpha = 255) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = fn(x, y);
      const i = (y * w + x) * 4;
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      d[i + 3] = alpha;
    }
  }
  return { d, w, h };
};
const chan = (hx, i) => parseInt(hx.slice(i, i + 2), 16);
const OAK = [216, 180, 130];
const VEIN = [140, 95, 55];

test('une face peinte rentre comme solide, sans figure', () => {
  const t = tile(64, 64, () => [224, 122, 74]);
  const out = lookFromPixels(t.d, t.w, t.h);
  assert.equal(out.err, undefined);
  assert.equal(out.kind, 'solid');
  assert.ok(Math.abs(chan(out.look.base, 1) - 224) <= 4, `base ${out.look.base}`);
  assert.equal(out.look.freq, '0 0', 'a solid must not carry a grain frequency');
  assert.equal(out.look.oct, 1);
  assert.ok(out.look.sheen <= 0.3, `matte sheen ${out.look.sheen}`);
  assert.match(out.notes[0], /plate/);
});

test('des veines verticales donnent du bois, et la période mesurée', () => {
  const t = tile(64, 64, (x) => (x % 8 < 1 ? VEIN : OAK));
  const out = lookFromPixels(t.d, t.w, t.h);
  assert.equal(out.kind, 'wood');
  assert.match(out.notes[0], /verticales/, out.notes.join(' | '));
  assert.ok(out.period > 6 && out.period < 11, `period ${out.period}`);
  const [fx, fy] = out.look.freq.split(' ').map(Number);
  assert.ok(fx > 0 && fx <= 0.05 && fy > 0, out.look.freq);
  assert.equal(out.look.oct, 5);
  assert.ok(chan(out.look.vein, 3) < chan(out.look.base, 3), 'the vein has to be the darker cluster');
  assert.ok(out.confidence > 0.5);
});

test('des veines horizontales changent la note, pas le kind', () => {
  const t = tile(64, 64, (x, y) => (y % 8 < 1 ? VEIN : OAK));
  const out = lookFromPixels(t.d, t.w, t.h);
  assert.equal(out.kind, 'wood');
  assert.match(out.notes[0], /horizontales/, out.notes.join(' | '));
});

test('un grain fin monte plus haut en fréquence qu’un grain large', () => {
  const fine = lookFromPixels(...argsOf(tile(64, 64, (x) => (x % 6 < 1 ? VEIN : OAK))));
  const wide = lookFromPixels(...argsOf(tile(64, 64, (x) => (x % 24 < 1 ? VEIN : OAK))));
  const f = (o) => Number(o.look.freq.split(' ')[0]);
  assert.ok(f(fine) > f(wide), `${f(fine)} should beat ${f(wide)}`);
  assert.ok(fine.period < wide.period);
});
const argsOf = (t) => [t.d, t.w, t.h];

test('un mouchetis sans direction devient une pierre', () => {
  const rnd = (x, y) => {
    let h = (x * 374761393 + y * 668265263) >>> 0;
    h = (h ^ (h >>> 13)) * 1274126177 >>> 0;
    return (h % 100) / 99;
  };
  const t = tile(64, 64, (x, y) => {
    const v = 90 + rnd(x, y) * 140;
    return [v, v * 0.99, v * 0.96];
  });
  const out = lookFromPixels(t.d, t.w, t.h);
  assert.equal(out.kind, 'stone', out.notes.join(' | '));
  assert.equal(out.look.freq, '0.09 0.07');
  assert.equal(out.look.oct, 3);
  assert.ok(out.confidence > 0.5);
});

test('une brillance se lit sur le lacaque', () => {
  const matte = lookFromPixels(...argsOf(tile(64, 64, () => [120, 120, 120])));
  const gloss = lookFromPixels(...argsOf(tile(64, 64, (x, y) => (x > 20 && x < 45 && y > 20 && y < 45 ? [250, 250, 250] : [120, 120, 120]))));
  assert.ok(matte.look.sheen < 0.3, `matte ${matte.look.sheen}`);
  assert.ok(gloss.look.sheen > 0.45, `gloss ${gloss.look.sheen}`);
  assert.ok(gloss.look.sheen > matte.look.sheen + 0.2);
});

test('un miroir ne s’invente jamais depuis une photo', () => {
  const ramp = tile(64, 64, (x) => [x * 4, x * 4, x * 4]);
  const out = lookFromPixels(ramp.d, ramp.w, ramp.h);
  assert.ok(out.kind === 'solid' || out.kind === 'stone' || out.kind === 'wood', out.kind);
  assert.ok(!['mirror', 'glass'].includes(out.kind), 'silvering and transparency are behaviours, not colours');
});

test('une photo transparente n’est pas une matière', () => {
  const t = tile(32, 32, () => [200, 30, 30], 0);
  const out = lookFromPixels(t.d, t.w, t.h);
  assert.match(out.err || '', /pixels/);
  assert.equal(out.look, undefined);
});

test('la même photo donne la même réponse, à n’importe quelle taille', () => {
  const at = (size) => tile(size, size, (x, y) => (Math.floor((x * 64) / size) % 8 < 1 ? VEIN : OAK));
  const a = lookFromPixels(...argsOf(at(64)));
  const b = lookFromPixels(...argsOf(at(64)));
  const c = lookFromPixels(...argsOf(at(256)));
  assert.equal(JSON.stringify(a.look), JSON.stringify(b.look), 'determinism: no randomness in the kernel');
  assert.equal(c.kind, a.kind);
  assert.equal(c.look.base, a.look.base);
  assert.ok(Math.abs(c.period - a.period) < 2, `${a.period} vs ${c.period}`);
});

test('une face partiellement transparente ignore les pixels vides', () => {
  const w = 64;
  const h = 64;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const transparent = x < 32;
      d[i] = transparent ? 0 : 224;
      d[i + 1] = transparent ? 250 : 122;
      d[i + 2] = transparent ? 0 : 74;
      d[i + 3] = transparent ? 0 : 255;
    }
  }
  const img = downscale(d, w, h);
  assert.equal(img.filled, true);
  const pal = palette(img, 2);
  assert.ok(Math.abs(chan(pal[0].hex, 1) - 224) <= 6, `the lime half must not drag the face colour: ${pal[0].hex}`);
  const out = lookFromPixels(d, w, h);
  assert.equal(out.kind, 'solid');
});

test('le grain mesuré traverse makeBoard jusqu’à BOARDS', () => {
  const t = tile(64, 64, (x) => (x % 8 < 1 ? VEIN : OAK));
  const out = lookFromPixels(t.d, t.w, t.h);
  const raw = { ...out.look, fr: 'Chene photo', ar: 'بلوط صورة', mad: 260, t: 18 };
  const made = makeBoard(raw, new Set());
  assert.equal(made.err, undefined, made.err);
  assert.equal(made.board.look.kind, 'wood');
  assert.equal(made.board.look.freq, out.look.freq, 'keeping the measured period is the whole point');
  assert.equal(made.board.look.oct, out.look.oct);
  assert.equal(made.board.look.vein, out.look.vein);
  const applied = applyLibrary([raw]);
  assert.equal(applied.rejected.length, 0, JSON.stringify(applied.rejected));
  const saved = writeLibrary(libraryOf());
  assert.equal(saved.ok, true);
  assert.equal(saved.kept, 1);
  try {
    assert.equal(libraryOf().length, 1);
    const st = structure(downscale(t.d, t.w, t.h));
    assert.equal(st.alongX, true, 'the veins above run vertically, so the luma changes across x');
    assert.deepEqual(BOARDS[applied.added[0]].look, made.board.look);
    /* The export file is the whole point of a shop-wide library: a second machine must get the same board,
     * grain period included, so the round trip has to be lossless rather than merely readable. */
    reloadLibrary(saved.list);
    assert.equal(libraryOf().length, 1);
    assert.deepEqual(BOARDS[libraryOf()[0].id].look, made.board.look, JSON.stringify(libraryOf()[0]));
  } finally {
    reloadLibrary([]);
  }
  assert.equal(libraryOf().length, 0);
});
