// Shared by the browser page and Node. WebCrypto only, no dependencies.
const wc = globalThis.crypto || (await import('node:crypto')).webcrypto;
const enc = new TextEncoder(), dec = new TextDecoder();

export const b64u = (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64u = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
const aesKey = (keyB64u, usage) => wc.subtle.importKey('raw', unb64u(keyB64u), 'AES-GCM', false, usage);

// Format: "v1." + base64url(12-byte IV | AES-256-GCM ciphertext+tag). Same as the relay.
export async function seal(keyB64u, obj) {
  const iv = wc.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await wc.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(keyB64u, ['encrypt']), enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return 'v1.' + b64u(out);
}
export async function open(keyB64u, body) {
  if (!body || !body.startsWith('v1.')) return null;
  try {
    const raw = unb64u(body.trim().slice(3));
    return JSON.parse(dec.decode(await wc.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await aesKey(keyB64u, ['decrypt']), raw.slice(12))));
  } catch { return null; }
}

// PIN wrapping for local storage: PBKDF2-SHA256 600k -> AES-256-GCM.
export const PBKDF2_ITERS = 600000;
async function pinKey(pin, salt, iters) {
  const base = await wc.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return wc.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iters }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function wrap(pin, secrets, iters = PBKDF2_ITERS) {
  const salt = wc.getRandomValues(new Uint8Array(16)), iv = wc.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await wc.subtle.encrypt({ name: 'AES-GCM', iv }, await pinKey(pin, salt, iters), enc.encode(JSON.stringify(secrets))));
  return { v: 1, it: iters, s: b64u(salt), iv: b64u(iv), ct: b64u(ct) };
}
export async function unwrap(pin, blob) {
  try {
    const pt = await wc.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(blob.iv) }, await pinKey(pin, unb64u(blob.s), blob.it), unb64u(blob.ct));
    return JSON.parse(dec.decode(pt));
  } catch { return null; }
}
