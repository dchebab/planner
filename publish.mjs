#!/usr/bin/env node
// Gathers dashboard data, encrypts it, and stores it as the body of a private GitHub issue (DATA_ISSUE). `--setup-link` writes the one-time setup URL to a file.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { seal, b64u } from './docs/crypto.js';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const REPO = 'planner'; // placeholder: GitHub Pages repo name
const HOME = process.env.HOME;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = process.env.DASH_DATA || '/home/ubuntu/dashboard/data';
const CFG = path.join(HOME, '.config/dash-remote');
const DATA_KEY = path.join(CFG, 'data.key');
const RELAY_KEY = path.join(HOME, '.config/netsim-relay/key');
const DATA_REPO = 'dchebab/netsim-relay', DATA_ISSUE = 2; // private repo; the page reads the issue body with the stored token
const TOKEN_FILE = path.join(CFG, 'token');
const TZ = 'America/Chicago';

const rj = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(SRC, f), 'utf8')); } catch { return d; } };
function dataKey() {
  fs.mkdirSync(CFG, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(DATA_KEY)) fs.writeFileSync(DATA_KEY, b64u(randomBytes(32)) + '\n', { mode: 0o600 });
  fs.chmodSync(DATA_KEY, 0o600);
  return fs.readFileSync(DATA_KEY, 'utf8').trim();
}
const ymd = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
const shift = (s, n) => ymd(new Date(new Date(s + 'T12:00:00Z').getTime() + n * 864e5));

function gather() {
  const st = rj('state.json', { todos: [], done: [], settings: {}, progress: {} });
  const cv = rj('canvas.json', null), hu = rj('headsup.json', null), gr = rj('grades.json', null);
  const now = Date.now(), today = ymd(now), dis = st.settings?.dismissed || {};
  const cnt = {}; for (const d of st.done || []) cnt[d.date] = (cnt[d.date] || 0) + 1;
  let streak = 0, day = cnt[today] ? today : shift(today, -1);
  while (cnt[day]) { streak++; day = shift(day, -1); }
  const last7 = [...Array(7)].map((_, i) => { const d = shift(today, i - 6); return { date: d, n: cnt[d] || 0 }; });
  const cutoff = shift(today, -30);
  const up = [];
  for (const a of cv?.assignments || []) {
    if (a.submitted || !a.due || dis[a.id]) continue;
    const t = new Date(a.due).getTime();
    if (a.missing || a.gradedZero) up.push({ course: a.course, title: a.name, due: a.due, flag: 'missing' });
    else if (t > now && t - now < 21 * 864e5) up.push({ course: a.course, title: a.name, due: a.due });
  }
  for (const x of cv?.planner || []) {
    const t = new Date(x.due).getTime();
    if (!x.done && x.due && t > now - 864e5 && t - now < 14 * 864e5) up.push({ course: x.course, title: x.name, due: x.due });
  }
  for (const i of hu?.items || []) up.push({ course: i.course, title: i.title, due: i.due || null, found: true });
  const seen = new Set(), comingUp = up.filter((x) => { const k = x.course + '|' + x.title.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.flag ? 0 : 1) - (b.flag ? 0 : 1) || (a.due || '9').localeCompare(b.due || '9')).slice(0, 60);
  const openTodos = (st.todos || []).filter((t) => !t.done).map((t) => ({ text: t.text, tag: t.tag || '' }));
  const doneToday = (st.done || []).filter((d) => d.date === today);
  return {
    v: 1,
    generatedAt: new Date().toISOString(),
    today,
    weekday: new Date().toLocaleDateString('en-US', { timeZone: TZ, weekday: 'long' }),
    brief: { openTodos: openTodos.length, dueSoon: comingUp.filter((x) => x.due && new Date(x.due) - now < 2 * 864e5).length, missing: comingUp.filter((x) => x.flag).length, next: openTodos[0]?.text || null },
    todos: openTodos,
    done: { today: doneToday.length, goal: Math.max(1, +st.settings?.goal || 3), streak, last7, recent: (st.done || []).filter((d) => d.date >= cutoff).map((d) => ({ date: d.date, text: d.text, tag: d.tag || '' })) },
    comingUp,
    grades: gr ? { syncedAt: gr.syncedAt, term: gr.term, classes: (gr.classes || []).map((c) => ({ name: c.name, average: c.average })) } : null,
    hiddenItems: hu ? (hu.items || []).length : 0,
  };
}

if (process.argv.includes('--setup-link')) {
  const link = `https://dchebab.github.io/${REPO}/#setup=` + b64u(new TextEncoder().encode(JSON.stringify({ dataKey: dataKey(), relayKey: fs.readFileSync(RELAY_KEY, 'utf8').trim(), token: (() => { try { return fs.readFileSync(path.join(path.dirname(DATA_KEY), 'token'), 'utf8').trim(); } catch { return ''; } })() })));
  const f = path.join(CFG, 'setup-link.txt');
  fs.writeFileSync(f, link + '\n', { mode: 0o600 }); fs.chmodSync(f, 0o600);
  console.log('setup link written to', f);
} else {
  // The live dashboard's own /api/data, gzipped, so the page can render with the same UI.
  const r0 = await fetch('http://127.0.0.1:4360/api/data').catch(() => null);
  if (!r0?.ok) { console.error('dashboard not reachable'); process.exit(1); }
  const raw = await r0.text();
  const data = { v: 2, at: new Date().toISOString(), gz: gzipSync(Buffer.from(raw)).toString('base64') };
  const hash = createHash('sha256').update(raw).digest('hex');
  const HASHF = path.join(path.dirname(DATA_KEY), 'last.sha256');
  const STAMP = path.join(CFG, 'last.pushed');
  const stale = !fs.existsSync(HASHF) || fs.readFileSync(HASHF, 'utf8').trim() !== hash || !fs.existsSync(STAMP) || Date.now() - fs.statSync(STAMP).mtimeMs > 3600e3;
  if (!stale && !process.argv.includes('--force')) { console.log('unchanged'); }
  else {
    const body = await seal(dataKey(), data);
    const r = await fetch(`https://api.github.com/repos/${DATA_REPO}/issues/${DATA_ISSUE}`, { method: 'PATCH', headers: { Authorization: 'Bearer ' + fs.readFileSync(TOKEN_FILE, 'utf8').trim(), Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'planner-publish' }, body: JSON.stringify({ body }) });
    if (!r.ok) { console.error('upload failed', r.status); process.exit(1); }
    fs.writeFileSync(HASHF, hash + '\n', { mode: 0o600 }); fs.writeFileSync(STAMP, '');
    console.log('uploaded', body.length, 'bytes');
  }
}
