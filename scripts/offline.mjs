// Turns dist/ into a double-clickable dist-offline/index.html.
// Chrome refuses external module/CSS fetches from a file:// page (origin "null"),
// so the whole app has to live inside one HTML document.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'dist');
const out = join(root, 'dist-offline');

const html = readFileSync(join(src, 'index.html'), 'utf8');
let page = html;

const inlineScript = page.match(/<script[^>]*\bsrc="\.?\/?(assets\/[^"]+\.js)"[^>]*>\s*<\/script>/);
if (!inlineScript) throw new Error('build: no module <script src="assets/…"> found in dist/index.html');
const js = readFileSync(join(src, inlineScript[1]), 'utf8').replace(/<\/script/gi, '<\\/script');

const inlineStyle = page.match(/<link[^>]*\bhref="\.?\/?(assets\/[^"]+\.css)"[^>]*>/);
if (!inlineStyle) throw new Error('build: no stylesheet <link href="assets/…"> found in dist/index.html');
const css = readFileSync(join(src, inlineStyle[1]), 'utf8').replace(/<\/style/gi, '<\\/style');

page = page
  // Replacement strings go through $&/$1 expansion, and minified code contains `$&&`
  // comparisons — a function replacement keeps the asset bytes verbatim.
  .replace(inlineScript[0], () => `<script type="module">\n${js}\n</script>`)
  .replace(inlineStyle[0], () => `<style>\n${css}\n</style>`)
  // a manifest and a service worker both need an http(s) origin; keep the file clean
  .replace(/<link[^>]*rel="manifest"[^>]*>\s*/g, '')
  .replace(/<link[^>]*apple-touch-icon[^>]*>\s*/g, '');

if ((page.match(/<\/script/gi) || []).length !== 1) throw new Error('offline: an inlined asset closed its <script> early');
if ((page.match(/<\/style/gi) || []).length !== 1) throw new Error('offline: an inlined asset closed its <style> early');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'index.html'), page);
cpSync(join(src, 'icons'), join(out, 'icons'), { recursive: true });

const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
console.log(`dist-offline/index.html  ${kb(Buffer.byteLength(page))}  (js ${kb(js.length)} + css ${kb(css.length)} inlined)`);
console.log('double-click index.html — no server, no internet needed.');
