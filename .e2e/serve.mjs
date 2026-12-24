/* Static server for the built bundle, so the smoke test runs against what actually ships.
 * Relative asset paths (base: './') mean any prefix works, including the GitHub Pages one. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export function start({ root = 'dist', port = 4173 } = {}) {
  const ROOT = resolve(root);
  const server = createServer(async (req, res) => {
    let rel = '/index.html';
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch (e) {
      void e;
    }
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = join(ROOT, rel.replace(/^\/+/, ''));
    // ../ in a path must not read outside the build folder
    if (file !== ROOT && !file.startsWith(ROOT + sep)) {
      res.writeHead(403).end('no');
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch (e) {
      void e;
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('404 ' + rel);
    }
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done(server)));
}

if (process.argv[1] && resolve(process.argv[1]).endsWith('serve.mjs')) {
  start({ root: process.argv[2] || 'dist', port: Number(process.env.PORT || 4173) }).then((s) => {
    console.log(`serving ${resolve(process.argv[2] || 'dist')} on http://127.0.0.1:${s.address().port}/`);
  });
}
