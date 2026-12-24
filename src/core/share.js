// A project can travel to another device inside the URL fragment (#p=…).
// The browser never sends the fragment to any server, so the link keeps the
// "nothing leaves this page" promise while still opening the same wardrobe
// on a phone or on the workshop computer.

const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64url(bytes) {
  let bin = '';
  const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) bin += String.fromCharCode(...bytes.subarray(i, i + STEP));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function through(bytes, compress) {
  const pack = compress ? new CompressionStream('gzip') : new DecompressionStream('gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(pack);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function packProject(project) {
  const bytes = enc.encode(JSON.stringify(project));
  if (typeof CompressionStream === 'function') {
    try {
      return 'z' + toB64url(await through(bytes, true));
    } catch (e) { void e; }
  }
  return 'r' + toB64url(bytes);
}

export async function unpackProject(token) {
  try {
    const mode = token[0];
    if (mode !== 'z' && mode !== 'r') return null;
    const body = fromB64url(token.slice(1));
    const bytes = mode === 'z' ? await through(body, false) : body;
    const data = JSON.parse(dec.decode(bytes));
    return data && Array.isArray(data.modules) && data.modules.length ? data : null;
  } catch (e) {
    void e;
    return null;
  }
}
