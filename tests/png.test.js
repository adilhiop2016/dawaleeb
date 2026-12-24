import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject } from '../src/core/model.js';
import * as V from '../src/core/views.js';
import { svgBox, prepareSvg, svgDataUrl } from '../src/core/png.js';

test('the viewBox is read out of a drawing, negative origin included', () => {
  assert.deepEqual(svgBox('<svg viewBox="0 -240 300 260"></svg>'), { x: 0, y: -240, w: 300, h: 260 });
  assert.deepEqual(svgBox('<svg viewBox="2.5 3 40 20"></svg>'), { x: 2.5, y: 3, w: 40, h: 20 });
  assert.equal(svgBox('<svg></svg>'), null, 'no viewBox is not the same as a zero one');
  assert.equal(svgBox('<svg viewBox="1 2 3"></svg>'), null, 'a truncated list is refused');
  assert.equal(svgBox('<svg viewBox="a b c d"></svg>'), null, 'and so is junk');
});

test('a real axo drawing gains the namespace and a pixel size an <img> can load', () => {
  const p = defaultProject();
  const svg = V.axo(p, { doors: false });
  const vb = svgBox(svg);
  assert.ok(vb.w > 0 && vb.h > 0, 'the renderer signs a viewBox');
  assert.equal(/<svg[^>]*\swidth=/.test(svg), false, 'the app itself sizes by CSS');
  const prep = prepareSvg(svg, { scale: 2 });
  assert.match(prep.html, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, 'namespace first, or the image is blank');
  assert.equal(prep.w, Math.round(vb.w * 2));
  assert.equal(prep.h, Math.round(vb.h * 2));
  assert.equal((prep.html.match(/viewBox="/g) || []).length, 1, 'exactly one viewBox after the rewrite');
  assert.equal(/width:100%/.test(prep.html), false, 'the fluid CSS width would rasterise to nothing');
  assert.equal(prep.html.slice(prep.html.indexOf('>') + 1), svg.slice(svg.indexOf('>') + 1), 'the drawing is untouched');
  assert.equal(prep.html.includes('preserveAspectRatio'), svg.includes('preserveAspectRatio'), 'the fit mode carries over');
});

test('the export is capped so a poster axo does not eat the laptop', () => {
  const big = `<svg viewBox="0 0 4000 1000">${'x'.repeat(40)}</svg>`;
  const prep = prepareSvg(big, { scale: 2, max: 2000 });
  assert.equal(Math.max(prep.w, prep.h), 2000);
  assert.equal(prep.w / prep.h, 4, 'the aspect ratio survives the clamp');
  assert.equal(prepareSvg('<svg viewBox="0 0 0 10"></svg>'), null, 'a zero-width drawing has nothing to export');
  assert.equal(prepareSvg('no svg here'), null);
});

test('the data url carries UTF-8, so Arabic captions do not throw in btoa', () => {
  const html = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>ميلامين أبيض</text></svg>';
  const url = svgDataUrl(html);
  assert.match(url, /^data:image\/svg\+xml;base64,/);
  const back = Buffer.from(url.split(',')[1], 'base64').toString('utf8');
  assert.equal(back, html, 'the payload round-trips byte for byte');
});
