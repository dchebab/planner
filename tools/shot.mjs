// End-to-end check of the GitHub page served locally (real GitHub API + relay). Screenshots + one test edit.
import { chromium } from '/home/ubuntu/basket-mp/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
const OUT = process.argv[2] || '/tmp/claude-1001/shots';
const EDIT = process.argv.includes('--edit');
fs.mkdirSync(OUT, { recursive: true });
const link = fs.readFileSync(process.env.HOME + '/.config/dash-remote/setup-link.txt', 'utf8').trim();
const frag = link.slice(link.indexOf('#'));
const exe = fs.readdirSync('/opt/ms-playwright').filter(d => d.startsWith('chromium-')).map(d => `/opt/ms-playwright/${d}/chrome-linux/chrome`)[0];
const b = await chromium.launch({ executablePath: exe });
for (const [name, w, h] of [['desktop', 1440, 900], ['phone', 390, 844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: 'light' });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.route('http://127.0.0.1:8791/**', r => { let f = new URL(r.request().url()).pathname.replace(/^\/planner\/?/, '') || 'index.html'; const fp = '/home/ubuntu/dash-remote/docs/' + f; r.fulfill({ path: fs.existsSync(fp) ? fp : '/home/ubuntu/dash-remote/docs/index.html' }); });
  await p.goto('http://127.0.0.1:8791/planner/' + frag); await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/gh-${name}-setup.png` });
  const pins = p.locator('.gate-pin'); await pins.nth(0).fill('12345678'); await pins.nth(1).fill('12345678');
  await p.locator('.gate-btn').click(); await p.waitForTimeout(5000);
  await p.screenshot({ path: `${OUT}/gh-${name}.png`, fullPage: true });
  console.log(name, 'todos rendered:', await p.locator('#todos .item').count(), 'errors:', JSON.stringify(errs.slice(0, 5)));
  if (EDIT && name === 'desktop') {
    const t0 = Date.now();
    await p.fill('#todo-in', 'relay test (delete me)'); await p.press('#todo-in', 'Enter');
    await p.waitForFunction(() => [...document.querySelectorAll('#todos .item')].some(li => li.textContent.includes('relay test')), null, { timeout: 60000 });
    console.log('add round-trip ms', Date.now() - t0);
    const li = p.locator('#todos .item', { hasText: 'relay test' });
    const t1 = Date.now(); await li.locator('.del').click({ force: true });
    await p.waitForFunction(() => ![...document.querySelectorAll('#todos .item')].some(li => li.textContent.includes('relay test')), null, { timeout: 60000 });
    console.log('delete round-trip ms', Date.now() - t1);
  }
  await ctx.close();
}
await b.close();
