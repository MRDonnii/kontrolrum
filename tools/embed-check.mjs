// Browser check for "Vis inde i Kontrolrum" (embed): a local Kontrolrum (temp data dir) + the FAKE Spamfilter
// (X-Frame-Options: DENY, CSP frame-ancestors 'none'), opened on both "localhost" and "127.0.0.1". Proves the
// Spamfilter renders logged in inside the iframe and fully works there: its JS fetch, a form POST (CSRF + Origin),
// session rotation, "Log ud" → quiet re-login, a PDF download, a target=_blank link (new tab), reload/deep link,
// back/close, and that a user without the right gets no panel. Never contacts the real network (only 127.0.0.1).
//   node tools/embed-check.mjs [--browser=chromium|webkit] [--shots=/tmp/embed]
//   PW_CORE=<path to playwright-core>  CHROME=<chrome binary> (chromium)  WEBKIT=<webkit binary> (webkit)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startFakeSpamfilter, FAKE } from '../test/fake-spamfilter.js';

const require = createRequire(import.meta.url);
const pw = require(process.env.PW_CORE || 'playwright-core');
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const which = arg('browser', 'chromium');
const shots = arg('shots', path.join(os.tmpdir(), 'kontrolrum-embed'));
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let i = 0; i < 50; i++) {
    const b = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, k) => b + k);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? '  ✔' : '  ✖'} ${msg}`); if (!cond) failures++; };

const fake = await startFakeSpamfilter();
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-embed-check-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([
  { id: 'spamfilter', name: 'Spamfilter', group: 'server', url: fake.url, apiUrl: fake.url, adapter: 'spamfilter', icon: 'spamfilter.png', embed: true, probe: 'none' },
]));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ spamfilter: { loginUser: FAKE.user, loginPass: FAKE.pass, haToken: FAKE.token } }), { mode: 0o600 });
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', FRAME_ORIGINS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
const post = (u, body, cookie) => fetch(`${base}${u}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const adminCookie = (await post('/api/auth/setup', { username: 'admin', password: 'hemmelig1', name: 'Admin' })).headers.get('set-cookie').split(';')[0];
await post('/api/users', { username: 'uden', password: 'hemmelig1', name: 'Uden', role: 'user', groups: ['server'], rights: { control: false, autologin: false } }, adminCookie);
const sfPort = (await (await fetch(`${base}/api/bootstrap`, { headers: { cookie: adminCookie } })).json()).services.find((x) => x.id === 'spamfilter').openPort;
fs.mkdirSync(shots, { recursive: true });

const launch = which === 'webkit'
  ? pw.webkit.launch({ ...(process.env.WEBKIT ? { executablePath: process.env.WEBKIT } : {}) })
  : pw.chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--no-sandbox'] });
const browser = await launch;

async function session(host, user, viewport) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, ...(viewport.width < 600 ? { isMobile: which !== 'webkit' ? true : undefined, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const r = await ctx.request.post(`http://${host}:${PORT}/api/auth/login`, { data: { username: user, password: 'hemmelig1', remember: true } });
  if (!r.ok()) throw new Error(`login ${user}@${host}: ${r.status()}`);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  if (process.env.DEBUG) page.on('console', (m) => console.log('   [console]', m.type(), m.text().slice(0, 70)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} (${m.location()?.url || '?'})`); });
  return { ctx, page, errors };
}
const appFrame = (page) => page.frames().find((f) => f.parentFrame() && /:\d+\//.test(f.url()) && !f.url().includes(`:${PORT}/`));

try {
  for (const host of ['localhost', '127.0.0.1']) {
    console.log(`\n${which} on http://${host}:${PORT}/`);
    const { ctx, page, errors } = await session(host, 'admin', { width: 1440, height: 900 });
    await page.goto(`http://${host}:${PORT}/`, { waitUntil: 'domcontentloaded' });
    const nav = page.locator('#sideNav a.nav-app[data-app="spamfilter"]');
    await nav.waitFor({ timeout: 10000 });
    ok(!(await nav.getAttribute('target')), 'the navigation entry does not open a new tab');
    await nav.click();
    await page.waitForSelector('#appFrame');
    ok(new URL(page.url()).hash === '#app/spamfilter', `deep link in the address (${new URL(page.url()).hash})`);
    ok(new URL(page.url()).host === `${host}:${PORT}`, 'the page itself stayed on Kontrolrum');
    const src = await page.locator('#appFrame').getAttribute('src');
    ok(new URL(src).hostname === host, `iframe on the page's own host: ${src}`);
    await page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
    let f = appFrame(page);
    ok(/kontrolrum/.test(await f.locator('#who').textContent()), 'the Spamfilter renders logged in inside the iframe');
    await f.locator('#stats').filter({ hasText: 'Spam i dag: 37' }).waitFor({ timeout: 5000 }).then(() => ok(true, "its own JS fetch works (#stats)"), () => ok(false, "its own JS fetch works (#stats)"));
    await page.screenshot({ path: `${shots}/${which}-${host}-desktop.png`, });

    // A form POST inside the iframe: CSRF token + Origin check pass, and the flash (in the rotated session) shows.
    await f.locator('input[name="threshold"]').fill('8.5');
    await Promise.all([f.waitForNavigation(), f.locator('#save').click()]);
    f = appFrame(page);
    ok(await f.locator('.flash', { hasText: 'Gemt: 8.5' }).count() === 1, 'form POST inside the iframe (CSRF + Origin), session rotation kept');
    const post0 = fake.state.posts.at(-1);
    ok(post0 && new URL(post0.origin).host === post0.host, 'the Spamfilter saw its own Origin');

    // target=_blank opens a new tab; the PDF downloads.
    const [popup] = await Promise.all([ctx.waitForEvent('page'), f.locator('#helpLink').click()]);
    // The new tab starts as about:blank; wait for its own address (a busy machine can be slower than domcontentloaded).
    await popup.waitForURL(/\/help$/, { timeout: 8000 }).catch(() => {});
    await popup.waitForLoadState('domcontentloaded');
    ok(/\/help$/.test(popup.url()) && (await popup.locator('#help').count()) === 1, `target=_blank opens a new tab (${popup.url()})`);
    await popup.close();
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), f.locator('#guide').click()]);
    ok(!!dl && /\.pdf$/.test(dl.suggestedFilename()), `PDF download from inside the iframe (${dl?.suggestedFilename() || 'none'})`);

    // "Log ud" in the Spamfilter: Kontrolrum logs in again quietly, still inside the iframe.
    const logins = fake.state.logins;
    await Promise.all([f.waitForNavigation(), f.locator('#logout').click()]);
    await page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
    ok(fake.state.logins === logins + 1, '"Log ud" → logged in again inside the iframe');
    ok(new URL(page.url()).host === `${host}:${PORT}`, 'no frame-busting: the top page never left Kontrolrum');

    // Reload keeps it open (deep link); "Genindlæs" reloads the app.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
    ok(true, 'reload with #app/spamfilter opens it again');
    await page.locator('[data-app-act="reload"]').click();
    await page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
    ok(true, '"Genindlæs" works');
    const newWin = await page.locator('.app-acts a[target="_blank"]').getAttribute('href');
    ok(newWin === src, '"Åbn i ny fane" opens the same address in a new tab');

    // Close: back to the page underneath.
    await page.locator('.app-close').click();
    await page.waitForFunction(() => !document.querySelector('#appFrame'));
    ok(!new URL(page.url()).hash.startsWith('#app/'), 'Luk: the address no longer points at the app');
    ok(await page.locator('#homeView').isVisible(), 'Luk: the overview is back');
    // Playwright's WebKit screenshot injects a <style> into every frame, which the app's own CSP (rightly) refuses.
    const real = errors.filter((x) => !(which === 'webkit' && /^Refused to apply a stylesheet/.test(x)));
    ok(real.length === 0, `no errors in the console${real.length ? `: ${real.join(' | ')}` : ''}`);
    await ctx.close();

    // The browser's own back button (fresh tab): first the app's own pages, then out of the app.
    {
      const b = await session(host, 'admin', { width: 1280, height: 800 });
      const back = async () => { await b.page.evaluate(() => history.back()); await b.page.waitForTimeout(600); };
      const inApp = () => b.page.locator('#appFrame').count();
      await b.page.goto(`http://${host}:${PORT}/`, { waitUntil: 'domcontentloaded' });
      await b.page.locator('#sideNav a.nav-app[data-app="spamfilter"]').click();
      await b.page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
      await back();
      ok(await inApp() === 0 && !b.page.url().includes('#app/'), 'browser back closes the app');
      await b.page.locator('#sideNav a.nav-app[data-app="spamfilter"]').click();
      await b.page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
      const fr = appFrame(b.page);
      await Promise.all([fr.waitForNavigation(), fr.locator('#save').click()]);
      await b.page.frameLocator('#appFrame').locator('.flash').waitFor({ timeout: 5000 });
      await back();
      ok(await inApp() === 1, 'browser back after a page inside the app: still in the app');
      await back();
      ok(await inApp() === 0, '…and back once more closes it');

      // "Luk" after pages inside the app and "Genindlæs": no dead steps left for the back button.
      await b.page.goto(`http://${host}:${PORT}/#k=server`, { waitUntil: 'domcontentloaded' });
      await b.page.goto(`http://${host}:${PORT}/#k=problems`, { waitUntil: 'domcontentloaded' });
      await b.page.waitForSelector('#sideNav a.nav-app[data-app="spamfilter"]');
      const len0 = await b.page.evaluate(() => history.length);
      await b.page.locator('#sideNav a.nav-app[data-app="spamfilter"]').click();
      await b.page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
      const fr2 = appFrame(b.page);
      await Promise.all([fr2.waitForNavigation(), fr2.locator('#save').click()]);
      await b.page.frameLocator('#appFrame').locator('.flash').waitFor({ timeout: 5000 });
      const lenR = await b.page.evaluate(() => history.length);
      await b.page.locator('[data-app-act="reload"]').click();
      await b.page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
      await b.page.waitForTimeout(300);
      ok(await b.page.evaluate(() => history.length) === lenR, '"Genindlæs" adds no history entry');
      await b.page.locator('.app-close').click();
      await b.page.waitForFunction(() => !document.querySelector('#appFrame'));
      await b.page.waitForTimeout(300);
      ok(new URL(b.page.url()).hash === '#k=problems', `Luk after pages inside the app: back where it came from (${new URL(b.page.url()).hash})`);
      ok(await b.page.evaluate(() => history.length) >= len0, 'history intact');
      await back();
      ok(new URL(b.page.url()).hash === '#k=server' && await inApp() === 0, `…and one browser back goes to the page before (${new URL(b.page.url()).hash})`);

      // Searching in the sidebar leaves the app, so the results are seen.
      await b.page.locator('#sideNav a.nav-app[data-app="spamfilter"]').click();
      await b.page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
      await b.page.locator('#search').fill('Spam');
      await b.page.waitForFunction(() => !document.querySelector('#appFrame'));
      await b.page.waitForTimeout(300);
      ok(await b.page.locator('#listView').isVisible() && !b.page.url().includes('#app/'), 'sidebar search closes the app and shows the results');
      ok(await b.page.locator('#search').inputValue() === 'Spam', '…and keeps what was typed');
      await b.ctx.close();
    }

    // Phone: full screen with "Tilbage".
    const m = await session(host, 'admin', { width: 390, height: 844 });
    await m.page.goto(`http://${host}:${PORT}/#app/spamfilter`, { waitUntil: 'domcontentloaded' });
    await m.page.frameLocator('#appFrame').locator('#who').waitFor({ timeout: 10000 });
    const box = await m.page.locator('#appView').boundingBox();
    ok(box && box.x === 0 && box.y === 0 && Math.round(box.width) === 390 && Math.round(box.height) === 844, `phone: the panel fills the screen (${JSON.stringify(box)})`);
    ok(await m.page.locator('.app-back').isVisible(), 'phone: "Tilbage" is shown');
    await m.page.screenshot({ path: `${shots}/${which}-${host}-phone.png`, });
    await m.page.locator('.app-back').click();
    await m.page.waitForFunction(() => !document.querySelector('#appFrame'));
    ok(true, 'phone: "Tilbage" closes it');
    await m.ctx.close();

    // A user without the right: no navigation entry, no panel, and the port refuses.
    const u = await session(host, 'uden', { width: 1440, height: 900 });
    await u.page.goto(`http://${host}:${PORT}/#app/spamfilter`, { waitUntil: 'domcontentloaded' });
    await u.page.waitForSelector('#sideNav .nav-item');
    await u.page.waitForTimeout(500);
    ok(await u.page.locator('#appFrame').count() === 0 && await u.page.locator('a.nav-app').count() === 0, 'without the right: no entry and no panel');
    const r = await u.ctx.request.get(`http://${host}:${sfPort}/`, { maxRedirects: 0 });
    ok(r.status() === 403, `without the right: the port refuses (${r.status()})`);
    await u.ctx.close();
  }
} catch (e) {
  failures++;
  console.error(e);
  console.error(log);
} finally {
  await browser.close();
  child.kill('SIGTERM');
  await fake.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} fejl` : `\nAlt i orden (skærmbilleder i ${shots})`);
process.exit(failures ? 1 : 0);
