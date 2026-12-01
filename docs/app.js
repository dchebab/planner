import { open, seal, wrap, unwrap, b64u, unb64u } from './crypto.js';

const LS = 'dr.blob', TRIES = 'dr.tries', MAXTRIES = 10, IDLE_MS = 15 * 60e3;
const RELAY_REPO = 'dchebab/netsim-relay', RELAY_ISSUE = 1;
const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: (k) => { try { localStorage.removeItem(k); } catch {} } };
const app = document.getElementById('app');
let secrets = null, idleTimer = null, pendingSetup = null;

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const mount = (...n) => { app.replaceChildren(...n); };

// ---- setup fragment: read once, strip immediately ----
(function takeFragment() {
  const m = location.hash.match(/^#setup=([A-Za-z0-9_-]+)$/);
  if (!m) return;
  try { const o = JSON.parse(new TextDecoder().decode(unb64u(m[1]))); if (o.dataKey && o.relayKey) pendingSetup = { dataKey: o.dataKey, relayKey: o.relayKey }; } catch {}
  history.replaceState(null, '', location.pathname + location.search);
})();

// ---- screens ----
function setupScreen() {
  const pin = h('input', { class: 'field pin', type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, autocomplete: 'new-password', 'aria-label': 'Choose an 8-digit PIN' });
  const pin2 = h('input', { class: 'field pin', type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, autocomplete: 'new-password', 'aria-label': 'Repeat PIN' });
  const tok = h('input', { class: 'field', type: 'password', autocomplete: 'off', placeholder: pendingSetup?.token ? 'GitHub token (included)' : 'GitHub token (optional)', 'aria-label': 'GitHub token' });
  const msg = h('div', { class: 'status err' });
  const go = h('button', { class: 'btn primary', onclick: async () => {
    if (!/^\d{8}$/.test(pin.value)) return (msg.textContent = 'The PIN must be exactly 8 digits.');
    if (pin.value !== pin2.value) return (msg.textContent = 'The PINs do not match.');
    go.disabled = true; msg.textContent = '';
    const s = { ...pendingSetup, token: tok.value.trim() || pendingSetup.token || '' };
    ls.set(LS, JSON.stringify(await wrap(pin.value, s))); ls.set(TRIES, '0');
    pendingSetup = null; secrets = s; await showDash();
  } }, 'Save and continue');
  mount(h('div', { class: 'lock' }, h('div', { class: 'card' },
    h('div', { class: 'eyebrow' }, 'First time here'), h('h1', {}, 'Set up'),
    h('label', {}, 'Choose an 8-digit PIN'), pin, h('label', {}, 'Repeat the PIN'), pin2,
    h('label', {}, 'Token for the buttons (optional, can be left empty)'), tok,
    h('div', { class: 'fine' }, 'Everything is stored encrypted on this device only. Without the PIN it cannot be read.'), msg, go)));
}
function lockScreen(note) {
  const pin = h('input', { class: 'field pin', type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, autocomplete: 'current-password', 'aria-label': 'PIN' });
  const msg = h('div', { class: 'status err' }, note || '');
  const submit = async () => {
    const blob = JSON.parse(ls.get(LS) || 'null'); if (!blob) return location.reload();
    msg.textContent = ''; go.disabled = true;
    const s = await unwrap(pin.value, blob);
    if (s) { ls.set(TRIES, '0'); secrets = s; return showDash(); }
    const n = (+ls.get(TRIES) || 0) + 1; ls.set(TRIES, String(n));
    if (n >= MAXTRIES) { ls.del(LS); ls.del(TRIES); return lockScreen2gone(); }
    go.disabled = false; pin.value = ''; msg.textContent = `Wrong PIN. ${MAXTRIES - n} ${MAXTRIES - n === 1 ? 'try' : 'tries'} left before this device is wiped.`; pin.focus();
  };
  const go = h('button', { class: 'btn primary', onclick: submit }, 'Unlock');
  pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  mount(h('div', { class: 'lock' }, h('div', { class: 'card' }, h('h1', {}, 'Today'), pin, msg, go,
    h('button', { class: 'btn danger', onclick: () => { if (confirm('Remove the saved keys from this device?')) { ls.del(LS); ls.del(TRIES); location.reload(); } } }, 'Forget this device'))));
  pin.focus();
}
function lockScreen2gone() { mount(h('div', { class: 'lock' }, h('div', { class: 'card' }, h('h1', {}, 'Wiped'), h('div', { class: 'sub' }, 'Too many wrong PINs. The saved keys were removed from this device. Use the setup link again.')))); }
function noSetupScreen() { mount(h('div', { class: 'lock' }, h('div', { class: 'card' }, h('h1', {}, 'Today'), h('div', { class: 'sub' }, 'This device is not set up. Open the setup link first.')))); }

// ---- idle lock ----
function bumpIdle() { clearTimeout(idleTimer); if (secrets) idleTimer = setTimeout(lock, IDLE_MS); }
['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach((ev) => addEventListener(ev, bumpIdle, { passive: true }));
function lock() { secrets = null; clearTimeout(idleTimer); lockScreen('Locked.'); }
document.addEventListener('visibilitychange', () => { /* timer keeps running; also re-check on return */ });

// ---- render helpers ----
const TZ = 'America/Chicago';
const fmtDue = (iso) => { const d = new Date(iso); return d.toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
const ago = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60e3); return m < 1 ? 'just now' : m < 90 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const card = (cls, title, meta, ...body) => h('section', { class: 'card ' + cls }, h('h2', {}, h('span', {}, title), meta ? h('span', { class: 'meta' }, meta) : null), ...body);

async function showDash() {
  bumpIdle();
  mount(h('div', { class: 'lock' }, h('div', { class: 'card' }, h('div', { class: 'sub' }, 'Loading...'))));
  let data = null, err = '';
  try {
    if (!secrets.token) throw new Error('no token on this device (forget it and use the setup link again)');
    const r = await gh('GET', '/repos/dchebab/netsim-relay/issues/2');
    if (!r.ok) throw new Error('GitHub ' + r.status);
    data = await open(secrets.dataKey, (await r.json()).body || '');
    if (!data) err = 'Could not decrypt the data (keys changed? use the setup link again).';
  } catch (e) { err = 'Could not load the data: ' + e.message; }
  const header = h('header', {}, h('div', {}, h('div', { class: 'eyebrow' }, data ? `${data.weekday}, ${data.today}` : 'Today'), h('h1', {}, 'Today')),
    h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: showDash }, 'Refresh'), h('button', { class: 'btn', onclick: lock }, 'Lock'),
      h('button', { class: 'btn danger', onclick: () => { if (confirm('Remove the saved keys from this device?')) { ls.del(LS); ls.del(TRIES); secrets = null; location.reload(); } } }, 'Forget this device')));
  if (!data) return mount(h('div', {}, header, h('div', { class: 'grid' }, card('s12', 'Problem', '', h('div', { class: 'status err' }, err)), desktopCard())));
  const b = data.brief, dn = data.done;
  const grid = h('div', { class: 'grid' },
    card('s5', 'Now', 'updated ' + ago(data.generatedAt),
      h('div', { class: 'big' }, b.next || 'Nothing open'),
      h('div', { class: 'sub' }, `${b.openTodos} open to-dos, ${b.dueSoon} due within 2 days` + (b.missing ? `, ${b.missing} flagged missing` : '')),
      h('div', { class: 'stats' }, h('div', {}, h('b', {}, `${dn.today}/${dn.goal}`), 'done today'), h('div', {}, h('b', {}, dn.streak), 'day streak'), h('div', {}, h('b', {}, dn.last7.reduce((a, d) => a + d.n, 0)), 'this week'))),
    card('s7', 'To-dos', String(data.todos.length), data.todos.length ? h('ul', { class: 'list' }, data.todos.map((t) => h('li', {}, h('span', { class: 'grow' }, t.text), t.tag ? h('span', { class: 'tag' }, t.tag) : null))) : h('div', { class: 'empty' }, 'Nothing open.')),
    card('s7', 'Coming up', data.hiddenItems ? `${data.hiddenItems} extra found` : '', data.comingUp.length ? h('ul', { class: 'list' }, data.comingUp.map((x) => {
      const hot = x.flag || (x.due && new Date(x.due) - Date.now() < 864e5);
      return h('li', {}, h('span', { class: 'grow' }, h('div', {}, x.title), h('div', { class: 'due' }, x.course)), h('span', { class: 'due' + (hot ? ' hot' : '') }, x.flag ? 'Missing' : x.due ? fmtDue(x.due) : 'No date'));
    })) : h('div', { class: 'empty' }, 'Nothing coming up.')),
    card('s5', 'Grades', data.grades ? data.grades.term ? 'term ' + data.grades.term : '' : '', data.grades?.classes?.length ? data.grades.classes.map((c) => h('div', { class: 'grade' }, h('span', {}, c.name), h('b', {}, c.average == null || c.average === '' ? '-' : c.average + '%'))) : h('div', { class: 'empty' }, 'No grades yet.'),
      data.grades ? h('div', { class: 'warnbox' }, 'Synced ' + ago(data.grades.syncedAt) + '. Treat these as approximate.') : null),
    card('s6', 'Last 7 days', '', (() => { const mx = Math.max(dn.goal, ...dn.last7.map((d) => d.n)); return h('div', { class: 'bars' }, dn.last7.map((d) => { const i = h('i', { class: d.n ? '' : 'z' }); i.style.height = Math.max(3, (d.n / mx) * 62) + 'px'; return h('div', { class: 'bar' }, String(d.n), i, h('span', {}, new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'narrow', timeZone: 'UTC' }))); })); })()),
    card('s6', 'Done log', 'last 30 days', dn.recent.length ? h('ul', { class: 'list' }, dn.recent.slice(0, 25).map((d) => h('li', {}, h('span', { class: 'grow' }, d.text), h('span', { class: 'due' }, d.date.slice(5))))) : h('div', { class: 'empty' }, 'Nothing logged.')),
    desktopCard());
  mount(h('div', {}, header, grid));
}

// ---- Desktop buttons via encrypted relay ----
const ACTIONS = [['desktop-restart', 'Restart', 'Restarts the remote desktop session. It reconnects in about 20 seconds.'], ['desktop-safe', 'Safe mode', 'Switches the remote desktop to its minimal safe mode.'], ['desktop-fallback', 'Fallback', 'Switches the remote desktop to its fallback mode.']];
function desktopCard() {
  const status = h('div', { class: 'status' });
  const has = !!secrets?.token;
  const row = h('div', { class: 'btnrow' });
  const setStatus = (t, cls) => { status.className = 'status ' + (cls || ''); status.textContent = t; };
  for (const [name, label, desc] of ACTIONS) {
    const b = h('button', { class: 'btn', disabled: !has, title: desc }, label);
    b.addEventListener('click', () => {
      if (b.dataset.armed !== '1') { // two-step confirm
        row.querySelectorAll('button').forEach((x) => { x.dataset.armed = ''; x.textContent = x.dataset.label; x.classList.remove('danger'); });
        b.dataset.armed = '1'; b.textContent = 'Tap again to confirm'; b.classList.add('danger'); setStatus(desc);
        setTimeout(() => { if (b.dataset.armed === '1') { b.dataset.armed = ''; b.textContent = label; b.classList.remove('danger'); } }, 6000); return;
      }
      b.dataset.armed = ''; b.textContent = label; b.classList.remove('danger');
      row.querySelectorAll('button').forEach((x) => (x.disabled = true));
      runAction(name, setStatus).finally(() => row.querySelectorAll('button').forEach((x) => (x.disabled = !has)));
    });
    b.dataset.label = label; row.append(b);
  }
  return card('s12', 'Desktop', '', h('div', { class: 'sub' }, has ? 'Sends an encrypted request. Each button asks for a second tap.' : 'Disabled: no token is stored on this device. Forget this device and set it up again with a token to use these.'), row, status);
}
async function gh(method, path, body) {
  return fetch('https://api.github.com' + path, { method, cache: 'no-store', headers: { Authorization: 'Bearer ' + secrets.token, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
}
async function runAction(name, setStatus) {
  const id = b64u(crypto.getRandomValues(new Uint8Array(9)));
  const since = new Date(Date.now() - 30e3).toISOString();
  setStatus('Sending...');
  try {
    const r = await gh('POST', `/repos/${RELAY_REPO}/issues/${RELAY_ISSUE}/comments`, { body: await seal(secrets.relayKey, { from: 'browser', type: 'action', id, ts: Date.now(), data: { name } }) });
    if ([401, 403, 404].includes(r.status)) return setStatus(`GitHub rejected the token (${r.status}).`, 'err');
    if (!r.ok) return setStatus(`Send failed (${r.status}).`, 'err');
  } catch (e) { return setStatus('Send failed: ' + e.message, 'err'); }
  setStatus('Sent. Waiting for a reply...');
  const t0 = Date.now(); const seen = new Set();
  while (Date.now() - t0 < 90e3) {
    await new Promise((r) => setTimeout(r, 2000));
    if (!secrets) return;
    try {
      const r = await gh('GET', `/repos/${RELAY_REPO}/issues/${RELAY_ISSUE}/comments?since=${encodeURIComponent(since)}&per_page=100`);
      if (!r.ok) { setStatus(`Waiting (GitHub ${r.status})...`); continue; }
      for (const c of await r.json()) {
        if (seen.has(c.id)) continue; seen.add(c.id);
        const m = await open(secrets.relayKey, c.body);
        if (!m || m.from !== 'server' || m.re !== id) continue;
        if (m.type === 'action.started') setStatus('Started. Waiting for it to finish...');
        if (m.type === 'action.done') return m.data?.ok ? setStatus('Done.', 'ok') : setStatus('Failed' + (m.data?.error ? ': ' + m.data.error : '.'), 'err');
      }
    } catch (e) { setStatus('Waiting (' + e.message + ')...'); }
  }
  setStatus('No reply within 90 seconds. It may still have run; check again shortly.', 'err');
}

// ---- boot ----
if (pendingSetup) setupScreen();
else if (ls.get(LS)) lockScreen();
else noSetupScreen();
