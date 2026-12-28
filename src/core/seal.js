/* A design that leaves the workshop should not have to trust the road it travelled on. The link goes through
 * WhatsApp, an email, sometimes a shared phone — and a plain share link carries the client's cotes, the
 * prices and the margins in clear text for as long as that chat exists.
 *
 * There is no server here (a hard rule of this app), so "cloud" cannot mean "uploaded somewhere safe": the
 * ciphertext itself is the transport. The fragment never reaches a server, the file is useless on its own,
 * and the only secret is the code word the workshop says out loud. AES-GCM gives both halves of that promise
 * at once — the tag is what tells us a code was wrong or a link was mangled, so nothing is decrypted "to see
 * if it worked" and no half-open project ever reaches the screen. */

const enc = new TextEncoder();
const dec = new TextDecoder();

export const PREFIX = 'k1';   // tells a sealed token from a plain share token at a glance
export const VER = 1;
export const ITER_IDX = 1;
export const ITERS = [100000, 210000, 600000]; // stored as one byte so a bump never orphans an old link
export const SALT_LEN = 16;
export const IV_LEN = 12;
export const TAG_LEN = 16;
export const MIN_CODE = 4;
export const QR_MAX = 2953;    // byte mode, version 40, level L — the same ceiling qr.js enforces
export const SECOND_Y = 3.15576e7;

export const haveCrypto = () => !!(
  globalThis.crypto && globalThis.crypto.subtle && typeof globalThis.crypto.getRandomValues === 'function'
);

/* NFKC is not decoration: it folds the forms a phone swaps in for the ones the workshop computer typed.
 * Arabic-Indic digits are the case that matters here — ICU leaves «٢٣٤» alone under NFKC, so the fold is
 * spelled out, otherwise the same code word typed on an Arabic keyboard would be a different key. Whitespace
 * is folded for the trailing space a touch keyboard adds. Anything stricter makes a code untypeable;
 * anything looser loses a job. */
export function normCode(code) {
  return String(code == null ? '' : code)
    .normalize('NFKC')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, ' ')
    .trim();
}

/* The alphabet the shop actually has on a phone: digits, letters, and the few separators people type between
 * them. Counting the full Unicode range would promise strength nobody can type. */
export function codeBits(code) {
  const c = normCode(code);
  if (!c) return 0;
  let n = 0;
  for (const ch of c) {
    if (/[a-z]/.test(ch)) n = Math.max(n, 26);
    else if (/[A-Z]/.test(ch)) n = Math.max(n, 26);
    else if (/[0-9٠-٩]/.test(ch)) n = Math.max(n, 10);
    else n = Math.max(n, 36);
  }
  if (!n) n = 12;
  return Math.round([...c].length * Math.log2(n));
}

/* One PBKDF2 round is the attacker's unit of work, so it has to be measured, not guessed: 210 000 iterations
 * cost a laptop one thing and a shop phone another. `ms` is that cost, and the answer is the honest mean
 * work of a full key search at that throughput. */
let derived = 0;
export async function deriveMs() {
  if (derived) return derived;
  if (!haveCrypto()) return 0;
  const t = performance.now ? performance.now() : Date.now();
  await deriveKey('dawaleeb-probe', new Uint8Array(SALT_LEN), ITERS[ITER_IDX]);
  const t2 = (performance.now ? performance.now() : Date.now()) - t;
  derived = t2 > 0 ? t2 : 1;
  return derived;
}

export function crackSeconds(bits, msPerDerive) {
  if (!(bits > 0) || !(msPerDerive > 0)) return 0;
  const guesses = bits > 1000 ? Infinity : Math.pow(2, bits - 1);
  return guesses / 1000 * msPerDerive;
}

function b64u(bytes) {
  let bin = '';
  const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) bin += String.fromCharCode(...bytes.subarray(i, i + STEP));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64u(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function zipBytes(bytes) {
  if (typeof CompressionStream !== 'function') return { zipped: false, bytes };
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return { zipped: true, bytes: new Uint8Array(await new Response(stream).arrayBuffer()) };
  } catch (e) {
    void e;
    return { zipped: false, bytes };
  }
}

async function unzipBytes(bytes) {
  if (typeof DecompressionStream !== 'function') return dec.decode(bytes);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return dec.decode(new Uint8Array(await new Response(stream).arrayBuffer()));
}

async function deriveKey(code, salt, iterations) {
  const base = await globalThis.crypto.subtle.importKey('raw', enc.encode(normCode(code)), 'PBKDF2', false, ['deriveKey']);
  return globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function sealProject(project, code) {
  const c = normCode(code);
  if (c.length < MIN_CODE) return { ok: false, reason: 'code', bits: codeBits(c) };
  if (!haveCrypto()) return { ok: false, reason: 'crypto' };
  const json = JSON.stringify(project);
  const packed = await zipBytes(enc.encode(json));
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_LEN));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LEN));
  const key = await deriveKey(c, salt, ITERS[ITER_IDX]);
  /* The gzip member has no room in the header for a "is this compressed" flag, and AES-GCM will happily
   * decrypt a byte that was never compressed: the plaintext carries its own marker, so an old build that had
   * no CompressionStream still opens on a new one, and vice versa. */
  const marker = packed.zipped ? 0x7a : 0x72;
  const pt = new Uint8Array(packed.bytes.length + 1);
  pt[0] = marker;
  pt.set(packed.bytes, 1);
  const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt));
  const head = 2 + SALT_LEN + IV_LEN;
  const body = new Uint8Array(head + ct.length);
  body[0] = VER;
  body[1] = ITER_IDX;
  body.set(salt, 2);
  body.set(iv, 2 + SALT_LEN);
  body.set(ct, head);
  return {
    ok: true,
    token: PREFIX + b64u(body),
    bytes: body.length,
    plain: json.length,
    zip: packed.bytes.length,
    zipped: packed.zipped,
    bits: codeBits(c),
    iters: ITERS[ITER_IDX],
  };
}

/* `reason` is the whole user experience of a failed open: «الرمز غالط» and «الرابط مكسور» need different
 * sentences, and a plain link pasted into the sealed field should be opened, not refused. */
export async function unsealProject(token, code) {
  const t = String(token || '').trim();
  if (!t) return { ok: false, reason: 'format' };
  if (t[0] === 'z' || t[0] === 'r') return { ok: false, reason: 'plain' };
  if (t.slice(0, PREFIX.length) !== PREFIX) return { ok: false, reason: 'format' };
  if (!haveCrypto()) return { ok: false, reason: 'crypto' };
  const c = normCode(code);
  if (c.length < MIN_CODE) return { ok: false, reason: 'code', bits: codeBits(c) };
  let body;
  try {
    body = unb64u(t.slice(PREFIX.length));
  } catch (e) {
    void e;
    return { ok: false, reason: 'format' };
  }
  const head = 2 + SALT_LEN + IV_LEN;
  if (body.length < head + TAG_LEN) return { ok: false, reason: 'format' };
  if (body[0] !== VER || !ITERS[body[1]]) return { ok: false, reason: 'version' };
  const salt = body.subarray(2, 2 + SALT_LEN);
  const iv = body.subarray(head - IV_LEN, head);
  const ct = body.subarray(head);
  let pt;
  try {
    const key = await deriveKey(c, salt, ITERS[body[1]]);
    pt = new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
  } catch (e) {
    void e;
    return { ok: false, reason: 'code' };
  }
  let data;
  try {
    if (pt[0] === 0x7a && typeof DecompressionStream !== 'function') return { ok: false, reason: 'zip' };
    const raw = pt[0] === 0x7a ? await unzipBytes(pt.subarray(1)) : dec.decode(pt.subarray(pt[0] === 0x72 ? 1 : 0));
    data = JSON.parse(raw);
  } catch (e) {
    void e;
    return { ok: false, reason: 'format' };
  }
  if (!data || !Array.isArray(data.modules) || !data.modules.length) return { ok: false, reason: 'format' };
  return { ok: true, project: data, bytes: body.length };
}

/* The file is the share that survives no-network: a USB stick, an email attachment, a chat where a 1 200
 * character URL got broken across two lines. It is text on purpose — it can be pasted back from anywhere. And
 * it names nothing: not the client, not the order, not the workshop. A header carrying «دولاب الصالون» would
 * undo the whole exercise, because the filename is already the shop's own business and the content is not. */
export function sealFile(token) {
  return [
    'DAWALEEB · PROJET SCELLÉ · مشروع مقفول',
    'content: AES-GCM ciphertext — the code word is not in this file, ask the atelier',
    'contenu : chiffré — le code n’est pas dans ce fichier, demandez-le à l’atelier',
    `v${VER}`,
    '',
    String(token || '').trim(),
    '',
  ].join('\n');
}

export function tokenFromFile(text) {
  const lines = String(text || '').split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].slice(0, PREFIX.length) === PREFIX) return lines[i];
  }
  const one = String(text || '').trim();
  return one.slice(0, PREFIX.length) === PREFIX ? one : '';
}
