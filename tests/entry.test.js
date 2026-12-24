import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The UI files touch document, so no test can import them — and a stray brace inside one of
// the many Arabic templates only shows up when vite builds. Parse them here instead: CI fails
// on the line that broke, not on a missing bundle.
const srcDir = fileURLToPath(new URL('../src', import.meta.url));
const jsFiles = ['main.js', ...readdirSync(`${srcDir}/core`).filter((f) => f.endsWith('.js')).map((f) => `core/${f}`)];

test('every browser source file parses on its own', () => {
  jsFiles.forEach((f) => {
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', `${srcDir}/${f}`], { stdio: 'pipe' }), `${f} has a syntax error`);
  });
});
