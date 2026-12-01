// PIN gate, data decryption and encrypted edits for the GitHub-hosted copy of the dashboard.
import { open, seal, wrap, unwrap, b64u, unb64u } from './crypto.js';

const LS = 'dr.blob', TRIES = 'dr.tries', MAXTRIES = 10, IDLE_MS = 15 * 60e3;
const REPO = 'dchebab/netsim-relay', RELAY_ISSUE = 1, DATA_ISSUE = 2;
const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: (k) => { try { localStorage.removeItem(k); } catch {} } };
const gate = window.__gate;
let secrets = null, pendingSetup = null, fresh = null, idleTimer = null;

// ---- setup link: read once, strip from the address bar ----
const m = location.hash.match(/^#setup=([A-Za-z0-9_-]+)$/);
if (m) {
  try { const o = JSON.parse(new TextDecoder().decode(unb64u(m[1]))); if (o.dataKey && o.relayKey) pendingSetup = { dataKey: o.dataKey, relayKey: o.relayKey, token: o.token || '' }; } catch {}
  history.replaceState(null, '', location.pathname + location.search);
}

// ---- overlay ----
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v); }
  e.append(...kids.filter((k) => k != null));
  return e;
}
const overlay = el('div', { id: 'gate' });
document.body.append(overlay);
document.documentElement.classList.add('gate-locked');
function show(...kids) { overlay.replaceChildren(el('div', { class: 'gate-card' }, ...kids)); document.documentElement.classList.add('gate-locked'); }
const pinInput = (label, auto) => el('input', { class: 'gate-pin', type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '8', autocomplete: auto, 'aria-label': label, placeholder: '8-digit PIN' });

function setupScreen() {
  const a = pinInput('Choose an 8-digit PIN', 'new-password'), b = pinInput('Repeat the PIN', 'new-password');
  const msg = el('div', { class: 'gate-err' });
  const go = el('button', { class: 'gate-btn', onclick: async () => {
    if (!/^\d{8}$/.test(a.value)) return (msg.textContent = 'The PIN must be exactly 8 digits.');
    if (a.value !== b.value) return (msg.textContent = 'The PINs do not match.');
    go.disabled = true;
    ls.set(LS, JSON.stringify(await wrap(a.value, pendingSetup))); ls.set(TRIES, '0');
    start(pendingSetup); pendingSetup = null;
  } }, 'Save');
  show(el('h1', {}, 'Set up this device'), el('p', {}, 'Choose a PIN. You will enter it each time you open this page.'), a, b, msg, go);
  a.focus();
}
function lockScreen(note) {
  const pin = pinInput('PIN', 'current-password');
  const msg = el('div', { class: 'gate-err' }, note || '');
  const submit = async () => {
    const blob = JSON.parse(ls.get(LS) || 'null'); if (!blob) return location.reload();
    go.disabled = true; msg.textContent = '';
    const s = await unwrap(pin.value, blob);
    if (s) { ls.set(TRIES, '0'); return start(s); }
    const n = (+ls.get(TRIES) || 0) + 1; ls.set(TRIES, String(n));
    if (n >= MAXTRIES) { ls.del(LS); ls.del(TRIES); return show(el('h1', {}, 'Wiped'), el('p', {}, 'Too many wrong PINs, so the saved keys were removed. Use the setup link again.')); }
    go.disabled = false; pin.value = ''; pin.focus();
    msg.textContent = `Wrong PIN. ${MAXTRIES - n} ${MAXTRIES - n === 1 ? 'try' : 'tries'} left.`;
  };
  const go = el('button', { class: 'gate-btn', onclick: submit }, 'Unlock');
  pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  pin.addEventListener('input', () => { if (pin.value.length === 8) submit(); });
  show(el('h1', {}, 'Today'), pin, msg, go, el('button', { class: 'gate-link', onclick: () => { if (confirm('Remove the saved keys from this device?')) { ls.del(LS); ls.del(TRIES); location.reload(); } } }, 'Forget this device'));
  pin.focus();
}

function start(s) {
  secrets = s;
  document.documentElement.classList.remove('gate-locked');
  overlay.replaceChildren();
  bumpIdle();
  gate.unlock();
}
function lock() { secrets = null; location.reload(); }
function bumpIdle() { clearTimeout(idleTimer); if (secrets) idleTimer = setTimeout(lock, IDLE_MS); }
['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach((ev) => addEventListener(ev, bumpIdle, { passive: true }));

// ---- GitHub ----
function gh(method, path, body) {
  if (!secrets?.token) return Promise.reject(new Error('no token on this device; open the setup link again'));
  return fetch('https://api.github.com' + path, { method, cache: 'no-store', headers: { Authorization: 'Bearer ' + secrets.token, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
}
async function gunzipJSON(b64) {
  const stream = new Blob([unb64u(b64.replace(/\+/g, '-').replace(/\//g, '_'))]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}
gate.getData = async () => {
  if (fresh) { const d = fresh; fresh = null; return d; }
  const r = await gh('GET', `/repos/${REPO}/issues/${DATA_ISSUE}`);
  if (!r.ok) throw new Error('GitHub ' + r.status);
  const o = await open(secrets.dataKey, (await r.json()).body || '');
  if (!o?.gz) throw new Error('could not decrypt (open the setup link again)');
  return gunzipJSON(o.gz);
};

// Send one encrypted request through the relay and wait for the matching reply.
async function relay(type, data, onStatus = () => {}, timeoutMs = 60e3) {
  const id = b64u(crypto.getRandomValues(new Uint8Array(9)));
  const since = new Date(Date.now() - 30e3).toISOString();
  const r = await gh('POST', `/repos/${REPO}/issues/${RELAY_ISSUE}/comments`, { body: await seal(secrets.relayKey, { from: 'browser', type, id, ts: Date.now(), data }) });
  if (!r.ok) throw new Error(`GitHub rejected the request (${r.status})`);
  onStatus('sent');
  const t0 = Date.now(), seen = new Set();
  while (Date.now() - t0 < timeoutMs) {
    await new Promise((res) => setTimeout(res, 1500));
    const q = await gh('GET', `/repos/${REPO}/issues/${RELAY_ISSUE}/comments?since=${encodeURIComponent(since)}&per_page=100`);
    if (!q.ok) continue;
    for (const c of await q.json()) {
      if (seen.has(c.id)) continue; seen.add(c.id);
      const msg = await open(secrets.relayKey, c.body);
      if (!msg || msg.from !== 'server' || msg.re !== id) continue;
      if (msg.type === 'action.started') { onStatus('started'); continue; }
      return msg;
    }
  }
  throw new Error('no reply from the server yet; it may still go through');
}
gate.send = async (url, body) => {
  const msg = await relay('api', { url, body });
  if (msg.data?.gz) { try { fresh = await gunzipJSON(msg.data.gz); } catch {} }
  return { status: msg.data?.status || 502, json: msg.data?.json || {} };
};

// ---- Desktop sheet ----
const ACTIONS = [['desktop-restart', 'Restart', 'Restarts the remote desktop session. Reconnect after about 20 seconds.'], ['desktop-safe', 'Safe mode', 'Undoes the tweaks and restarts.'], ['desktop-fallback', 'Fallback', 'Switches to the slow stock agent. Last resort.']];
function desktopSheet() {
  const status = el('div', { class: 'gate-note' }, 'Each button asks for a second tap.');
  const row = el('div', { class: 'gate-row' });
  for (const [name, label, desc] of ACTIONS) {
    const b = el('button', { class: 'gate-btn ghost' }, label);
    b.addEventListener('click', async () => {
      if (b.dataset.armed !== '1') {
        row.querySelectorAll('button').forEach((x) => { x.dataset.armed = ''; x.textContent = x.dataset.label; x.classList.remove('armed'); });
        b.dataset.armed = '1'; b.textContent = 'Tap to confirm'; b.classList.add('armed'); status.textContent = desc; return;
      }
      row.querySelectorAll('button').forEach((x) => (x.disabled = true));
      status.textContent = 'Sending...';
      try {
        const msg = await relay('action', { name }, (s) => (status.textContent = s === 'started' ? 'Started, waiting for it to finish...' : 'Sent, waiting for the server...'), 90e3);
        status.textContent = msg.data?.ok ? 'Done.' : 'Failed' + (msg.data?.error ? ': ' + msg.data.error : '.');
      } catch (e) { status.textContent = e.message; }
      row.querySelectorAll('button').forEach((x) => { x.disabled = false; x.dataset.armed = ''; x.textContent = x.dataset.label; x.classList.remove('armed'); });
    });
    b.dataset.label = label; row.append(b);
  }
  show(el('h1', {}, 'Desktop'), row, status, el('button', { class: 'gate-link', onclick: () => { document.documentElement.classList.remove('gate-locked'); overlay.replaceChildren(); } }, 'Close'));
}
document.getElementById('gate-desktop')?.addEventListener('click', () => { if (secrets) desktopSheet(); });
document.getElementById('gate-lock')?.addEventListener('click', lock);

// ---- boot ----
if (pendingSetup) setupScreen();
else if (ls.get(LS)) lockScreen();
else show(el('h1', {}, 'Today'), el('p', {}, 'This device is not set up. Open the setup link first.'));
