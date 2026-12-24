import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, zipStore, unzipStore } from '../src/core/zip.js';

const enc = new TextEncoder();

test('crc32 matches the reference vector', () => {
  // The published check values of the ZIP/ADLER spec family.
  assert.equal(crc32(enc.encode('')), 0x00000000);
  assert.equal(crc32(enc.encode('123456789')), 0xcbf43926);
  assert.equal(crc32(enc.encode('The quick brown fox jumps over the lazy dog')), 0x414fa339);
});

test('a stored zip round-trips names, text and binary payloads', () => {
  const bytes = zipStore([
    { name: 'manifest.json', data: JSON.stringify({ app: 'dawaleeb', version: 1 }) },
    { name: 'data/dawaleeb:pool.json', data: JSON.stringify([{ mat: 'blanc18', w: 60, h: 40, qty: 2 }]) },
    { name: 'README.txt', data: 'دواليب — نسخة احتياطية' },
    { name: 'raw.bin', data: new Uint8Array([0, 1, 2, 253, 254, 255]) },
  ], new Date('2026-12-24T10:20:30Z'));
  const back = unzipStore(bytes);
  assert.deepEqual(back.map((e) => e.name), ['manifest.json', 'data/dawaleeb:pool.json', 'README.txt', 'raw.bin']);
  assert.deepEqual(JSON.parse(back[1].text()), [{ mat: 'blanc18', w: 60, h: 40, qty: 2 }]);
  assert.equal(back[2].text(), 'دواليب — نسخة احتياطية');
  assert.deepEqual([...back[3].data], [0, 1, 2, 253, 254, 255]);
});

test('the container is a real zip: signatures, UTF-8 flag and an end-of-central-directory', () => {
  const bytes = zipStore([{ name: 'a.txt', data: 'hello' }]);
  const u32 = (i) => bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24);
  const u16 = (i) => bytes[i] | (bytes[i + 1] << 8);
  assert.equal(u32(0) >>> 0, 0x04034b50, 'local file header');
  assert.equal(u16(6) & 0x0800, 0x0800, 'bit 11 marks UTF-8 names');
  assert.equal(u16(8), 0, 'method 0 = stored');
  let eocd = -1;
  for (let i = 0; i + 4 <= bytes.length; i++) if ((u32(i) >>> 0) === 0x06054b50) eocd = i;
  assert.ok(eocd > 0, 'end of central directory present');
  assert.equal(u16(eocd + 8), 1, 'one entry counted');
});

test('an empty archive still reads, and junk is refused instead of half-restored', () => {
  const empty = zipStore([]);
  assert.deepEqual(unzipStore(empty), []);
  assert.throws(() => unzipStore(new Uint8Array(4)), /empty or truncated/);
  assert.throws(() => unzipStore(new Uint8Array(64)), /not a zip/);
});

test('a flipped payload byte is caught by the CRC, not silently trusted', () => {
  const bytes = zipStore([{ name: 'a.txt', data: 'hello world' }]);
  const payload = 30 + 'a.txt'.length; // local header + name
  assert.equal(bytes[payload], 'h'.charCodeAt(0));
  bytes[payload] ^= 0xff;
  assert.throws(() => unzipStore(bytes), /CRC mismatch/);
});
