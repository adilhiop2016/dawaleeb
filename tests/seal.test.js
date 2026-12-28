import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProject, clone, hydrate } from '../src/core/model.js';
import { packProject } from '../src/core/share.js';
import {
  sealProject, unsealProject, sealFile, tokenFromFile, normCode, codeBits, crackSeconds,
  haveCrypto, deriveMs, PREFIX, ITERS, MIN_CODE, QR_MAX, SECOND_Y,
} from '../src/core/seal.js';

const sample = () => {
  const p = clone(defaultProject());
  p.meta.name = 'دولاب الصالون';
  p.meta.client = 'سمير بناني';
  p.meta.ref = 'DEV-24';
  p.global.L = 300;
  p.modules[1].rows[2].qty = 4;
  p.stock = [{ mat: '18', w: 60, h: 40, qty: 3 }, { mat: 'chene18', w: 120, h: 30, qty: 2 }];
  return p;
};

const raw = (token) => Buffer.from(token.slice(PREFIX.length).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const bake = (bytes) => PREFIX + Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

test('a sealed project comes back whole, and only with its code', async () => {
  assert.ok(haveCrypto(), 'node and every modern browser ship WebCrypto');
  const p = sample();
  const sealed = await sealProject(p, 'dit-el-khobzi 7');
  assert.ok(sealed.ok, 'the seal succeeded');
  assert.match(sealed.token, /^k1[A-Za-z0-9_-]+$/, 'the token is safe inside a URL fragment');
  const open = await unsealProject(sealed.token, 'dit-el-khobzi 7');
  assert.ok(open.ok, 'and it opens');
  assert.deepEqual(hydrate(open.project), hydrate(p));
  assert.equal(await (await unsealProject(sealed.token, 'dit-el-khobz 7')).ok, false, 'one letter off is a closed door');
});

test('the wrong code is refused as a wrong code, never as a broken link', async () => {
  const sealed = await sealProject(sample(), 'atelier-2026');
  const bad = await unsealProject(sealed.token, 'atelier-2027');
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'code', 'the shop has to be told to check the word, not the connection');
  assert.equal(bad.project, undefined, 'nothing half-open is handed out');
  // a byte of the ciphertext corrupted: still an authentication failure, not garbage
  const b = raw(sealed.token);
  b[b.length - 5] ^= 0x01;
  const hurt = await unsealProject(bake(b), 'atelier-2026');
  assert.equal(hurt.ok, false);
  assert.equal(hurt.reason, 'code', 'a mangled link cannot decrypt into a wrong project');
});

test('a truncated or malformed token is a format problem, and a plain link is named as plain', async () => {
  const sealed = await sealProject(sample(), 'atelier-2026');
  assert.equal((await unsealProject(sealed.token.slice(0, 40), 'atelier-2026')).reason, 'format');
  assert.equal((await unsealProject('k1??????', 'atelier-2026')).reason, 'format');
  assert.equal((await unsealProject('', 'atelier-2026')).reason, 'format');
  const plain = await packProject(sample());
  const asPlain = await unsealProject(plain, 'atelier-2026');
  assert.equal(asPlain.reason, 'plain', 'so the UI can open it instead of blaming the code');
});

test('a future format is refused instead of silently mis-read', async () => {
  const sealed = await sealProject(sample(), 'atelier-2026');
  const b = raw(sealed.token);
  b[0] = 9;
  assert.equal((await unsealProject(bake(b), 'atelier-2026')).reason, 'version');
  const c = raw(sealed.token);
  c[1] = 7;
  assert.equal((await unsealProject(bake(c), 'atelier-2026')).reason, 'version');
  assert.ok(ITERS[1] >= 200000, `the work factor is ${ITERS[1]} iterations, not a hundred`);
});

test('two seals of one project are different bytes and the same design', async () => {
  const p = sample();
  const a = await sealProject(p, 'bois-et-verre');
  const b = await sealProject(p, 'bois-et-verre');
  assert.notEqual(a.token, b.token, 'a fresh salt and IV every time');
  assert.ok((await unsealProject(a.token, 'bois-et-verre')).ok);
  assert.ok((await unsealProject(b.token, 'bois-et-verre')).ok);
  assert.ok(!a.token.includes('salon') && !a.token.includes('300'), 'the cotes are not merely encoded, they are gone');
});

test('the code is the part a phone types wrong, so spacing and keyboard digits are folded', async () => {
  assert.equal(normCode('  دار  ١٢  '), 'دار 12', 'the digits a phone offers are the digits the shop typed');
  assert.equal(normCode('khobzi۱۲'), 'khobzi12');
  const sealed = await sealProject(sample(), 'khobzi 234');
  assert.ok((await unsealProject(sealed.token, 'khobzi 234 ')).ok, 'a trailing space from a touch keyboard');
  const arabic = await sealProject(sample(), 'دار 234');
  assert.ok((await unsealProject(arabic.token, 'دار ٢٣٤')).ok, 'Arabic-Indic digits are the same digits');
  assert.equal(crackSeconds(codeBits('1234'), 200) < crackSeconds(codeBits('khobzi 234'), 200), true,
    'a 4-digit code is guessable, a real word is not — the meter has to show that');
});

test('the strength meter counts what a phone can type, and the derive is measured not imagined', async () => {
  assert.equal(codeBits(''), 0);
  assert.ok(codeBits('1234') <= 14 && codeBits('1234') >= 13, `four digits ≈ 13 bits, got ${codeBits('1234')}`);
  assert.ok(codeBits('dit el khobzi') > 55, `a shop phrase is worth ${codeBits('dit el khobzi')} bits`);
  assert.ok(MIN_CODE >= 4);
  const ms = await deriveMs();
  assert.ok(ms > 0, `the machine spent ${ms} ms on one PBKDF2 round`);
  assert.equal(await deriveMs(), ms, 'the same figure all session, so the chip does not flicker');
  assert.equal(crackSeconds(0, ms), 0, 'no code, no pretend number');
  assert.ok(crackSeconds(13, 200) > 60 && crackSeconds(13, 200) < 3600,
    `thirteen bits at 200 ms a round is ${Math.round(crackSeconds(13, 200))} s — the answer is seconds, not milliseconds`);
  assert.equal(crackSeconds(80, 200) / SECOND_Y > 1e12, true, 'and an 80-bit phrase is out of reach');
});

test('the sealed token still fits the QR the bander can scan', async () => {
  const sealed = await sealProject(sample(), 'dev-24-atelier');
  const url = `https://adilhiop2016.github.io/dawaleeb/index.html#e=${sealed.token}`;
  assert.ok(sealed.zipped, 'the project is compressed before it is encrypted');
  assert.ok(sealed.bytes > 30 + 16, 'header, salt, IV and tag are really there');
  assert.ok(url.length <= QR_MAX, `a full wardrobe seals into ${url.length} of ${QR_MAX} characters`);
  assert.ok(sealed.plain > sealed.zip, `JSON ${sealed.plain} → ${sealed.zip} before the ciphertext`);
  assert.ok(sealed.zip < sealed.plain * 0.75, 'the catalog material block is what gzip buys back');
});

test('the sealed file says a code exists, and names nobody', async () => {
  const sealed = await sealProject(sample(), 'atelier-cabinet');
  const txt = sealFile(sealed.token);
  assert.match(txt, /PROJET SCELL/);
  assert.ok(!/atelier-cabinet/.test(txt), 'the word is never written in the file');
  assert.ok(!/الصالون|بناني|DEV-24/.test(txt), 'and neither is the job it came from');
  assert.equal(tokenFromFile(txt), sealed.token, 'and the token comes back out of it');
  assert.equal(tokenFromFile(`  ${sealed.token}  \n`), sealed.token, 'a bare pasted token works too');
  assert.equal(tokenFromFile('just some json'), '', 'junk is refused rather than guessed at');
  const open = await unsealProject(tokenFromFile(txt), 'atelier-cabinet');
  assert.ok(open.ok, 'the file opens the same design');
});
