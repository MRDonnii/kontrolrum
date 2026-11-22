// Browser check for phones and tablets (v1.23): at every viewport from an iPhone to a 1920 px screen, in Chromium
// and WebKit (iPhone/iPad Safari), the page never scrolls sideways, every place in the navigation can be reached with
// visible, touch-sized controls (sidebar, tablet rail, phone tab bar + "Menu"), search, settings and account are
// reachable, modals and the detail panel fit, inputs are >= 16 px (no iOS zoom) and the embedded app fills the screen.
// Starts a local Kontrolrum with the seed catalogue (no probes, no adapters, no Home Assistant) + the FAKE Spamfilter
// (embed + navLink). Never contacts the real network (only 127.0.0.1).
//   node tools/responsive-check.mjs [--browser=chromium|webkit] [--sizes=390x844,...] [--shots=/tmp/dir]
//   node tools/responsive-check.mjs --base=http://127.0.0.1:18470 --cookie='kr_session=…'   (an instance that runs already)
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
const SIZES = arg('sizes', '390x844,430x932,844x390,744x1133,768x1024,820x1180,1024x768,1024x1366,1180x820,1280x800,1440x900,1920x1080').split(',');
const shots = arg('shots', '');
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
const ok = (cond, msg) => { if (!cond || process.env.VERBOSE) console.log(`${cond ? '  ✔' : '  ✖'} ${msg}`); if (!cond) failures++; return cond; };

// ---------- the instance ----------
let base = arg('base', ''), cookie = arg('cookie', ''), child = null, fake = null, dataDir = null, log = '';
if (!base) {
  fake = await startFakeSpamfilter();
  const [PORT, P1, P2] = await freePorts(3);
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-responsive-'));
  // An example catalogue (names, groups, icons) without anything that would reach the network.
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/services-example.json'), 'utf8'))
    .filter((s) => s.id !== 'spamfilter')
    .map(({ adapter, apiUrl, probeUrl, ...s }) => ({ ...s, probe: 'none' }));
  seed.push({ id: 'spamfilter', name: 'Spamfilter', group: 'server', url: fake.url, apiUrl: fake.url, adapter: 'spamfilter', icon: 'spamfilter.png', embed: true, navLink: true, probe: 'none' });
  fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify(seed));
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: 'http://127.0.0.1:9' } }));
  fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ spamfilter: { loginUser: FAKE.user, loginPass: FAKE.pass, haToken: FAKE.token } }), { mode: 0o600 });
  child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', FRAME_ORIGINS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
  base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
  const r = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'hemmelig1', name: 'Admin Adminsen' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
}
const [cName, ...cRest] = cookie.split('=');
const host = new URL(base).hostname;

const launch = which === 'webkit'
  ? pw.webkit.launch({ ...(process.env.WEBKIT ? { executablePath: process.env.WEBKIT } : {}) })
  : pw.chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--no-sandbox'] });
const browser = await launch;

async function open(w, h, hash = '') {
  const touch = w < 1280;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce', ...(touch ? { hasTouch: true, deviceScaleFactor: 2, ...(which === 'chromium' ? { isMobile: true } : {}) } : {}) });
  await ctx.addCookies([{ name: cName, value: cRest.join('='), domain: host, path: '/' }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  await page.goto(`${base}/${hash}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#sideNav .nav-item').length > 1, null, { timeout: 15000 });
  await page.waitForTimeout(400);
  return { ctx, page, errors };
}
const noSideways = (page) => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
// The open menu (tablet rail button / phone "Menu" tab), if the navigation needs one at this width.
const openMenu = (page) => page.evaluate(() => { const b = [...document.querySelectorAll('#tabBar [data-navopen], #collapseBtn')].find((x) => x.offsetParent); if (b && !document.documentElement.classList.contains('nav-open') && innerWidth < 1280) { b.click(); return true; } return false; });
// A control the user can see and hit: on screen (after scrolling its list), not covered, >= 44 px on touch screens.
async function reachable(page, sel, touch) {
  const el = page.locator(sel).locator('visible=true').first();
  if (!(await el.count())) return { ok: false, why: 'not visible' };
  await el.scrollIntoViewIfNeeded().catch(() => {});
  const box = await el.boundingBox();
  if (!box) return { ok: false, why: 'no box' };
  const vp = page.viewportSize();
  const on = box.x >= -1 && box.y >= -1 && box.x + box.width <= vp.width + 1 && box.y + box.height <= vp.height + 1;
  const hit = await el.evaluate((n) => { const r = n.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (n === t || n.contains(t)); });
  const big = !touch || (box.height >= 43.5 && box.width >= 43.5);
  return { ok: on && hit && big, why: `${on ? '' : 'off screen '}${hit ? '' : 'covered '}${big ? '' : `small ${Math.round(box.width)}x${Math.round(box.height)}`}`.trim(), el };
}

try {
  for (const s of SIZES) {
    const [w, h] = s.split('x').map(Number);
    const touch = w < 1280;
    console.log(`\n${which} ${s}`);
    const { ctx, page, errors } = await open(w, h);
    // Every destination in the navigation (as the sidebar holds them), reached through what is on screen here.
    const dests = await page.evaluate(() => [...document.querySelectorAll('#sideNav .nav-item')].map((n) => ({ view: n.dataset.view, music: n.hasAttribute('data-music'), app: n.dataset.app, label: n.querySelector('.nav-label')?.textContent.trim() })));
    ok(dests.length >= 3, `the navigation holds ${dests.length} places`);
    for (const d of dests) {
      const sel = d.view ? `[data-view="${d.view}"].nav-item, [data-view="${d.view}"].tab-item` : d.app ? `[data-app="${d.app}"].nav-item, [data-app="${d.app}"].tab-item` : '[data-music].nav-item, [data-music].tab-item';
      let r = await reachable(page, sel, touch);
      let via = 'direct';
      if (!r.ok && await openMenu(page)) { await page.waitForTimeout(300); r = await reachable(page, sel, touch); via = 'menu'; }
      if (!ok(r.ok, `"${d.label}" reachable (${via}${r.ok ? '' : `: ${r.why}`})`)) { await page.keyboard.press('Escape'); continue; }
      await r.el.click();
      await page.waitForTimeout(350);
      const st = await page.evaluate(() => ({ hash: location.hash, modal: !document.querySelector('#modal').hidden, app: !!document.querySelector('#appFrame'), menu: document.documentElement.classList.contains('nav-open') }));
      const arrived = d.view ? (d.view === 'home' ? !/k=/.test(st.hash) : st.hash.includes(`k=${d.view}`)) : d.app ? st.app && st.hash === `#app/${d.app}` : st.modal;
      ok(arrived && !st.menu, `"${d.label}" opens (${st.hash || '/'}${st.menu ? ', menu still open' : ''})`);
      const ov = await noSideways(page);
      ok(ov.sw <= ov.w, `"${d.label}": no sideways scroll (${ov.sw}/${ov.w})`);
      if (d.app) {
        const box = await page.locator('#appView').boundingBox();
        if (touch) ok(box && Math.round(box.width) === w && Math.round(box.height) === h, `"${d.label}" fills the screen (${box && `${Math.round(box.width)}x${Math.round(box.height)}`})`);
        const frame = await page.locator('#appFrame').boundingBox();
        ok(frame && frame.height >= h - 80, `"${d.label}": the iframe gets the remaining height (${frame && Math.round(frame.height)} of ${h})`);
        const back = await reachable(page, touch ? '.app-back' : '.app-close', touch);
        ok(back.ok, `"${d.label}": ${touch ? 'Tilbage' : 'Luk'} reachable (${back.why})`);
        if (back.ok) { await back.el.click(); await page.waitForFunction(() => !document.querySelector('#appFrame'), null, { timeout: 5000 }).catch(() => {}); }
      }
      if (st.modal) await page.keyboard.press('Escape');
      if (d.view && d.view !== 'home' && shots) await page.screenshot({ path: `${shots}/${which}-${s}-${d.view}.png` });
    }
    // Home: no sideways scroll, nothing sticking out.
    await page.evaluate(() => { location.hash = ''; }); await page.waitForTimeout(400);
    const ov = await noSideways(page);
    ok(ov.sw <= ov.w, `overview: no sideways scroll (${ov.sw}/${ov.w})`);
    if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${which}-${s}-home.png` }); }
    // Search.
    const search = touch ? (w < 600 ? '#msearchBtn' : '.mbar-search') : '#search';
    const sr = await reachable(page, search, touch);
    if (ok(sr.ok, `search reachable (${sr.why})`)) {
      if (w < 600) await sr.el.click();
      const input = page.locator(touch ? '#msearch' : '#search');
      await input.fill('spam'); await page.waitForTimeout(400);
      ok(await page.locator('#listView').isVisible() && await page.locator('#groups .card').count() > 0, 'search shows results');
      if (touch) ok(await input.evaluate((n) => parseFloat(getComputedStyle(n).fontSize) >= 16), 'search field is >= 16 px (no iOS zoom)');
      await input.fill(''); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    }
    // Settings (and its forms) and the account.
    let st = await reachable(page, '#settingsBtn, #mSettingsBtn', touch);
    if (!st.ok && await openMenu(page)) { await page.waitForTimeout(300); st = await reachable(page, '#settingsBtn', touch); }
    if (ok(st.ok, `settings reachable (${st.why})`)) {
      await st.el.click(); await page.waitForTimeout(400);
      const m = await page.evaluate(() => { const p = document.querySelector('#modal:not([hidden]) .modal-panel'); if (!p) return null; const r = p.getBoundingClientRect(); return { sw: p.scrollWidth, cw: p.clientWidth, top: r.top, bottom: r.bottom, rows: new Set([...p.querySelectorAll('.tab')].map((t) => Math.round(t.getBoundingClientRect().top))).size }; });
      ok(m && m.sw <= m.cw, `settings: no sideways scroll in the panel (${m && `${m.sw}/${m.cw}`})`);
      ok(m && m.top >= 0 && m.bottom <= h + 1, 'settings: the panel fits on screen');
      ok(m && (!touch || m.rows === 1), `settings: the tabs are one row (${m?.rows})`);
      await page.locator('[data-tab=overview]').click(); await page.waitForTimeout(300);
      if (touch) ok(await page.evaluate(() => [...document.querySelectorAll('#modal .field input, #modal .field select')].every((n) => parseFloat(getComputedStyle(n).fontSize) >= 16)), 'settings: inputs >= 16 px');
      const m2 = await page.evaluate(() => { const p = document.querySelector('#modal .modal-panel'); return { sw: p.scrollWidth, cw: p.clientWidth }; });
      ok(m2.sw <= m2.cw, `settings → Overblik: no sideways scroll (${m2.sw}/${m2.cw})`);
      if (shots) await page.screenshot({ path: `${shots}/${which}-${s}-settings.png` });
      await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    }
    let ac = await reachable(page, '#userBtn, #mUserBtn', touch);
    if (!ac.ok && await openMenu(page)) { await page.waitForTimeout(300); ac = await reachable(page, '#userBtn', touch); }
    ok(ac.ok, `account reachable (${ac.why})`);
    if (ac.ok) { await ac.el.click(); await page.waitForTimeout(300); ok(await page.locator('#modal').isVisible(), 'account opens'); await page.keyboard.press('Escape'); }
    // Detail panel of the first card.
    await page.evaluate(() => { location.hash = '#k=server'; }); await page.waitForTimeout(400);
    const info = await reachable(page, '.card [data-info]', touch);
    if (ok(info.ok, `"Detaljer" reachable (${info.why})`)) {
      await info.el.click();
      await page.waitForFunction(() => { const p = document.querySelector('#drawer.open .drawer-panel'); return p && p.getBoundingClientRect().right <= innerWidth + 1; }, null, { timeout: 3000 }).catch(() => {});
      const d = await page.evaluate(() => { const p = document.querySelector('#drawer.open .drawer-panel'); if (!p) return null; const r = p.getBoundingClientRect(); return { sw: p.scrollWidth, cw: p.clientWidth, left: r.left, right: r.right }; });
      ok(d && d.sw <= d.cw && d.left >= 0 && d.right <= w + 1, `detail panel fits (${JSON.stringify(d)})`);
      const close = await reachable(page, '#drawer .close-x', touch);
      ok(close.ok, `detail panel: close reachable (${close.why})`);
    }
    ok(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
    await ctx.close();
  }
} catch (e) {
  failures++;
  console.error(e);
  if (log) console.error(log.slice(-3000));
} finally {
  await browser.close();
  if (child) { const gone = new Promise((r) => child.once('exit', r)); child.kill('SIGTERM'); await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]); }
  await fake?.close();
  if (dataDir) { try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the OS cleans tmp */ } }
}
console.log(failures ? `\n${failures} fejl` : '\nAlt i orden');
process.exit(failures ? 1 : 0);
