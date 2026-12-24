// A .zip without a library. The atelier backup has to open on a workshop machine that has no
// internet and no 7-Zip, so the archive is written with method 0 (stored): the container is real
// ZIP — local headers, central directory, CRC-32 — and the payload is the JSON itself.
// Deflate would save ~70 % of a few hundred kilobytes and buy nothing at this size.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function dosTime(d = new Date()) {
  const y = Math.max(1980, d.getFullYear());
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time: time & 0xffff, date: date & 0xffff };
}

// entries: [{ name, data }] with data a string or a Uint8Array.
export function zipStore(entries, now = new Date()) {
  const { time, date } = dosTime(now);
  const parts = [];
  const central = [];
  let offset = 0;
  const push = (u8) => { parts.push(u8); offset += u8.length; };
  const u16 = (n) => new Uint8Array([n & 0xff, (n >>> 8) & 0xff]);
  const u32 = (n) => new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
  const head = (...arrs) => {
    const all = arrs.map((a) => (typeof a === 'string' ? enc.encode(a) : a));
    const len = all.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(len);
    let p = 0;
    all.forEach((a) => { out.set(a, p); p += a.length; });
    return out;
  };

  (Array.isArray(entries) ? entries : []).forEach((e) => {
    const name = String((e && e.name) || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!name) return;
    const raw = typeof (e && e.data) === 'string' ? enc.encode(e.data) : e.data;
    if (!(raw instanceof Uint8Array)) return;
    const crc = crc32(raw);
    const nb = enc.encode(name);
    const local = head(
      u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(time), u16(date),
      u32(crc), u32(raw.length), u32(raw.length), u16(nb.length), u16(0), nb,
    );
    push(local);
    push(raw);
    central.push(head(
      u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(time), u16(date),
      u32(crc), u32(raw.length), u32(raw.length), u16(nb.length), u16(0), u16(0),
      u16(0), u16(0), u32(0), u32(offset - raw.length - local.length), nb,
    ));
  });

  const cdStart = offset;
  central.forEach(push);
  const cdSize = offset - cdStart;
  push(head(u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(cdSize), u32(cdStart), u16(0)));

  const out = new Uint8Array(offset);
  let p = 0;
  parts.forEach((a) => { out.set(a, p); p += a.length; });
  return out;
}

function readU16(b, i) { return b[i] | (b[i + 1] << 8); }
function readU32(b, i) { return ((b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0); }

// Reads the central directory, then each entry's local header to find the payload.
export function unzipStore(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length < 22) throw new Error('empty or truncated zip');
  let eocd = -1;
  const floor = Math.max(0, b.length - 22 - 65535);
  for (let i = b.length - 22; i >= floor; i--) {
    if (readU32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = readU16(b, eocd + 10);
  let p = readU32(b, eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (readU32(b, p) !== 0x02014b50) throw new Error('corrupt central directory');
    const method = readU16(b, p + 10);
    const crc = readU32(b, p + 16);
    const size = readU32(b, p + 20);
    const nameLen = readU16(b, p + 28);
    const extraLen = readU16(b, p + 30);
    const cmtLen = readU16(b, p + 32);
    const lho = readU32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + cmtLen;
    if (method !== 0) throw new Error(`${name}: compressed entries are not supported`);
    if (readU32(b, lho) !== 0x04034b50) throw new Error(`${name}: missing local header`);
    const lName = readU16(b, lho + 26);
    const lExtra = readU16(b, lho + 28);
    const start = lho + 30 + lName + lExtra;
    if (start + size > b.length) throw new Error(`${name}: truncated payload`);
    const data = b.subarray(start, start + size);
    if (crc32(data) !== crc) throw new Error(`${name}: CRC mismatch`);
    out.push({ name, data: Uint8Array.from(data), text: () => dec.decode(data) });
  }
  return out;
}

export function zipBlob(bytes) {
  return new Blob([bytes], { type: 'application/zip' });
}
