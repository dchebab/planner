import fs from 'node:fs';
import assert from 'node:assert/strict';
import { webcrypto as wc } from 'node:crypto';
import { seal, open as pageOpen, wrap, unwrap } from './docs/crypto.js';

const HOME = process.env.HOME;
const dataKey = fs.readFileSync(`${HOME}/.config/dash-remote/data.key`, 'utf8').trim();
const relayKey = fs.readFileSync(`${HOME}/.config/netsim-relay/key`, 'utf8').trim();

// 1. data.enc decrypts and has the expected shape
const d = await pageOpen(dataKey, (await (await fetch('https://api.github.com/repos/dchebab/netsim-relay/issues/2',{headers:{Authorization:'Bearer '+fs.readFileSync(process.env.HOME+'/.config/dash-remote/token','utf8').trim(),'User-Agent':'t'}})).json()).body);
assert(d, 'data.enc decrypts');
assert.equal(d.v, 1);
for (const k of ['generatedAt', 'today', 'weekday', 'brief', 'todos', 'done', 'comingUp', 'grades', 'hiddenItems']) assert(k in d, 'has ' + k);
assert(Array.isArray(d.todos) && Array.isArray(d.comingUp));
assert(Array.isArray(d.done.last7) && d.done.last7.length === 7);
assert(typeof d.done.streak === 'number' && typeof d.done.today === 'number');
assert.equal(await pageOpen(relayKey, (await (await fetch('https://api.github.com/repos/dchebab/netsim-relay/issues/2',{headers:{Authorization:'Bearer '+fs.readFileSync(process.env.HOME+'/.config/dash-remote/token','utf8').trim(),'User-Agent':'t'}})).json()).body), null, 'wrong key rejected');

// 2. relay.mjs open() (copied verbatim) opens a message sealed by the page's seal()
const b64 = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const key = await wc.subtle.importKey('raw', b64(relayKey), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function relayOpen(body) {
  if (!body || !body.startsWith('v1.')) return null;
  try { const raw = b64(body.slice(3)); return JSON.parse(new TextDecoder().decode(await wc.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12)))); }
  catch { return null; }
}
const msg = { from: 'browser', type: 'action', id: 'abc', ts: Date.now(), data: { name: 'desktop-restart' } };
assert.deepEqual(await relayOpen(await seal(relayKey, msg)), msg, 'relay opens page-sealed message');
// and the reverse: relay-style seal opened by the page
const iv = wc.getRandomValues(new Uint8Array(12));
const ct = new Uint8Array(await wc.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify({ from: 'server', re: 'abc' }))));
const o = new Uint8Array(12 + ct.length); o.set(iv); o.set(ct, 12);
assert.deepEqual(await pageOpen(relayKey, 'v1.' + Buffer.from(o).toString('base64url')), { from: 'server', re: 'abc' });

// 3. PIN wrap/unwrap (full 600k iterations)
const s = { dataKey, relayKey, token: 'x' };
const blob = await wrap('12345678', s);
assert.equal(blob.it, 600000);
assert.deepEqual(await unwrap('12345678', blob), s);
assert.equal(await unwrap('12345679', blob), null);
console.log('all tests passed');
