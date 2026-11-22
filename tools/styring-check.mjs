// Browser check for Styring's three views (1.74.0): a local Kontrolrum (temp DATA_DIR) against the fake Home Assistant with
// the owner's rooms (test/fake-styring-ha.js; Varme comes from the fixture), in Chromium at 1920×1080, 1366×768, 1180×820
// (touch) and 390×844 (phone). For each view A/B/C: screenshots, then the structural rules (nothing sticky on touch, no slider
// on a switch, every thing once, touch targets), then the actions are clicked and the service calls are asserted at the fake
// HA (Styring, Forlad huset) or at /api/x/heat/set (Varme), and a state change in HA must patch the page in place.
//   node tools/styring-check.mjs [--out=<dir for screenshots>] [--views=A,B,C] [--browser=chromium|webkit] [--keep]
//   PW_CORE=<path to playwright-core>  CHROME=<chrome binary>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startFakeStyringHa } from '../test/fake-styring-ha.js';
import { HEAT } from '../test/fixtures/styring-home.js';

const require = createRequire(import.meta.url);
const PW = process.env.PW_CORE || [`${os.homedir()}/.local/share/pw-tools/node_modules/playwright-core`].find((p) => fs.existsSync(p)) || 'playwright-core';
const pw = require(PW);
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const OUT = arg('out', '');
const VIEWS = arg('views', 'A,B,C').split(',');
const which = arg('browser', 'chromium');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let i = 0; i < 50; i++) { const b = 20000 + Math.floor(Math.random() * 30000); const ports = Array.from({ length: n }, (_, k) => b + k); if ((await Promise.all(ports.map(free))).every(Boolean)) return ports; }
  throw new Error('Ingen ledige porte');
}
const SIZES = { desktop: [1920, 1080, false], laptop: [1366, 768, false], ipad: [1180, 820, true], iphone: [390, 844, true] };

// ---- the servers
const ha = await startFakeStyringHa();
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-styring-check-'));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
const BASE = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${BASE}/healthz`)).ok) break; } catch { /* starting */ } await sleep(100); }
const setup = await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'hemmelig1', name: 'Admin' }) });
const cookie = (setup.headers.get('set-cookie') || '').match(/kr_session=([^;]+)/)?.[1];
if (!cookie) throw new Error(`setup failed: ${setup.status} ${log}`);
const apiAs = (p, body, method = 'PUT') => fetch(`${BASE}${p}`, { method, headers: { 'content-type': 'application/json', cookie: `kr_session=${cookie}` }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
for (let i = 0; i < 100; i++) { const r = await fetch(`${BASE}/api/x/home`, { headers: { cookie: `kr_session=${cookie}` } }); if (r.ok) break; await sleep(150); }

// a browser Playwright downloaded earlier, when the installed playwright-core expects another build
const cache = `${os.homedir()}/.cache/ms-playwright`;
const findExe = (dir, rel) => { try { return fs.readdirSync(cache).filter((d) => d.startsWith(dir)).sort().reverse().map((d) => path.join(cache, d, rel)).find((f) => fs.existsSync(f)); } catch { return undefined; } };
const CHROME = process.env.CHROME || findExe('chromium_headless_shell-', 'chrome-headless-shell-linux64/chrome-headless-shell');
const WEBKIT = process.env.WEBKIT || findExe('webkit-', 'pw_run.sh');
const browser = await (which === 'webkit' ? pw.webkit.launch({ ...(WEBKIT ? { executablePath: WEBKIT } : {}) }) : pw.chromium.launch({ ...(CHROME ? { executablePath: CHROME } : {}), args: ['--no-sandbox'] }));
const fails = []; const passes = [];
const check = (ok, what) => { (ok ? passes : fails).push(what); if (!ok) console.log(`  FAIL ${what}`); };
const heatCalls = [];
let heat = JSON.parse(JSON.stringify(HEAT));

async function open(w, h, touch, { theme = 'light', app = false, reduced = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch && w < 800 && which !== 'webkit', deviceScaleFactor: 1, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await ctx.addCookies([{ name: 'kr_session', value: cookie, url: BASE }]);
  await ctx.addInitScript((t) => { localStorage.setItem('kr-design', 'ny'); localStorage.setItem('kr-theme', t); }, theme);
  await ctx.route('**/api/x/heat**', async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === '/api/x/heat/set') { heatCalls.push(JSON.parse(r.request().postData() || '{}')); return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: heat });
  });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await p.goto(`${BASE}/ny/${app ? '?kr_app=1' : ''}#k=styring`);
  await p.waitForSelector('#toolView .st-root:not(.is-loading)', { timeout: 15_000 });
  await p.waitForTimeout(700);
  return { ctx, p, errors };
}
const shot = async (p, name) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await p.screenshot({ path: path.join(OUT, `styring-ny-${name}.png`) }); } };
const callsSince = (n) => ha.calls.slice(n);
async function waitCall(n, pred, ms = 4000) { const t = Date.now(); while (Date.now() - t < ms) { const c = callsSince(n).find(pred); if (c) return c; await sleep(80); } return null; }
// open an A room (it may already be open by itself: a lit lamp, an unlocked door)
const openRoom = (p, id) => p.evaluate((id) => { const b = document.querySelector(`[data-st-act=room][data-room="${id}"]`); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); }, id).then(() => p.waitForTimeout(250));
async function confirmDialog(p, yes = true) {
  await p.waitForSelector('dialog.st-ask[open]', { timeout: 3000 });
  await p.click(`dialog.st-ask [value=${yes ? 'yes' : 'no'}]`);
}
// the structural rules of the analysis, measured in the page
async function rules(p, touch, label) {
  const r = await p.evaluate((touch) => {
    const box = document.getElementById('toolView'); const vis = (el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed';
    const sticky = [...box.querySelectorAll('*')].filter((el) => ['sticky', 'fixed'].includes(getComputedStyle(el).position) && vis(el)).map((el) => el.className);
    const sw = [...box.querySelectorAll('.st-sw')].filter(vis).map((el) => el.getBoundingClientRect());
    const overlap = [...box.querySelectorAll('input[type=range]')].filter(vis).some((el) => { const a = el.getBoundingClientRect(); return sw.some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom); });
    const small = [];
    if (touch) {
      for (const el of box.querySelectorAll('.st-sw,.st-ic,.st-ci,.st-tile-hit,.st-qt-hit,button.st-row-t,.st-more,.st-rh-t,.st-cback,.st-swatch')) {
        if (!vis(el)) continue; const b = el.getBoundingClientRect(); if (b.width && (b.width < 43.5 || b.height < 43.5)) small.push(`${el.className} ${Math.round(b.width)}×${Math.round(b.height)}`);
      }
      const tap = getComputedStyle(document.documentElement).getPropertyValue('--tap').trim();
      if (!(parseFloat(tap) >= 44)) small.push(`--tap ${tap}`);
    }
    const keys = [...box.querySelectorAll('[data-st-p^="r:"],[data-st-p^="t:"]')].filter((el) => !el.closest('.st-sheet')).map((el) => el.dataset.stP.replace(/^[rt]:(c:)?/, ''));
    const groupsAsRows = keys.filter((k) => /alt_lys|stuen_lys|spots_spisestue|alt_udelys|garage_alle|alle_lamper/.test(k));
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { sticky, overlap, small, dup: keys.length - new Set(keys).size, groupsAsRows, overflowX };
  }, touch);
  check(touch ? r.sticky.length === 0 : r.sticky.length <= 1, `${label}: nothing sticky in the page${touch ? '' : ' but the side sheet'} (${r.sticky.join(', ') || 'none'})`);
  check(!r.overlap, `${label}: no slider lies on a switch`);
  check(r.small.length === 0, `${label}: touch targets >= 44 px (${r.small.slice(0, 4).join('; ')})`);
  check(r.dup === 0, `${label}: every thing once (${r.dup} twice)`);
  check(r.groupsAsRows.length === 0, `${label}: light groups are not rows of their own (${r.groupsAsRows.join(', ')})`);
  check(!r.overflowX, `${label}: no sideways scroll`);
}

for (const V of VIEWS) {
  console.log(`view ${V}`);
  await apiAs('/api/me/prefs', { styringView: V });
  for (const [size, [w, h, touch]] of Object.entries(SIZES)) {
    const { ctx, p, errors } = await open(w, h, touch);
    check(await p.evaluate((v) => !!document.querySelector(`.st-root.st-v${v}`), V), `${V} ${size}: the saved view is shown`);
    await shot(p, `${V}-${size}`);
    await rules(p, touch, `${V} ${size}`);
    check(errors.length === 0, `${V} ${size}: no errors in the console (${errors.slice(0, 2).join(' | ')})`);
    await ctx.close();
  }
}

// ---------------------------------------------------------------------------------------------- actions, per view
async function actionsA() {
  const { ctx, p, errors } = await open(1920, 1080, false);
  await apiAs('/api/me/prefs', { styringView: 'A' }); await p.reload(); await p.waitForSelector('.st-root.st-vA');
  // patch in place: a lamp switched at the wall changes its row – the other rows and the page stay the same DOM nodes
  await p.evaluate(() => { window.__root = document.querySelector('.st-root'); window.__row = document.querySelector('[data-st-p="r:light.spisebord"]'); });
  ha.set('light.gang', { s: 'off', a: { brightness: null } });
  await p.waitForFunction(() => /Slukket/.test(document.querySelector('[data-st-p="r:light.gang"]')?.textContent || ''), null, { timeout: 15_000 }).catch(() => {});
  const same = await p.evaluate(() => ({ root: window.__root === document.querySelector('.st-root'), row: window.__row === document.querySelector('[data-st-p="r:light.spisebord"]'), gang: /Slukket/.test(document.querySelector('[data-st-p="r:light.gang"]')?.textContent || '') }));
  check(same.gang, 'A: a change in HA reaches its row');
  check(same.root && same.row, 'A: the page is patched in place (no full redraw, other rows untouched)');
  // a lamp's switch
  let n = ha.calls.length;
  await p.click('#st-rows-spisestue [data-st-act=tog][data-id="light.spisebord"]');
  check(!!await waitCall(n, (c) => c.domain === 'light' && c.service === 'toggle' && c.ids[0] === 'light.spisebord'), 'A: a lamp\'s switch → light.toggle');
  // the room's "Alle lys"
  n = ha.calls.length;
  await p.click('[data-st-act=all][data-room=spisestue]');
  check(!!await waitCall(n, (c) => c.domain === 'light' && ['turn_off', 'turn_on'].includes(c.service) && c.ids.length >= 4), 'A: a room\'s "Alle lys" → one call for its lamps');
  // a lock asks first: Cancel sends nothing, OK unlocks
  await openRoom(p, 'udelys');
  n = ha.calls.length;
  await p.click('[data-st-act=lock][data-id="lock.hoveddoren"]'); await confirmDialog(p, false); await sleep(500);
  check(callsSince(n).length === 0, 'A: a lock asks – Annuller sends nothing');
  await p.click('[data-st-act=lock][data-id="lock.hoveddoren"]'); await confirmDialog(p, true);
  check(!!await waitCall(n, (c) => c.domain === 'lock' && c.service === 'unlock'), 'A: a lock asks – Lås op → lock.unlock');
  // a fridge asks before it is switched off
  await openRoom(p, 'garagen');
  await p.click('[data-st-act=sheet][data-t="apps:garagen"]'); await p.waitForSelector('.st-sheet');
  n = ha.calls.length;
  await p.click('.st-sheet [data-st-act=tog][data-id="switch.koleskab_garagen"]'); await confirmDialog(p, true);
  check(!!await waitCall(n, (c) => c.domain === 'switch' && c.ids[0] === 'switch.koleskab_garagen'), 'A: an appliance that must not just stop asks first → switch.toggle');
  check(await p.evaluate(() => getComputedStyle(document.querySelector('.st-sheet')).position === 'sticky' && !document.querySelector('.st-scrim')), 'A desktop: the sheet stands beside the list, no scrim');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  check(!await p.$('.st-sheet'), 'A: Esc closes the sheet');
  // Stue's 42 scenes: browsable and searchable in the sheet
  await p.click('[data-st-act=sheet][data-t="room:stue"]'); await p.waitForSelector('.st-sheet [data-st-scq]');
  check(await p.evaluate(() => document.querySelectorAll('.st-sheet .st-chips:not(.st-qsc) > .st-sc').length >= 42), 'A: all 42 of Stue\'s scenes are in its sheet');
  await shot(p, 'A-detail-desktop');
  await p.fill('.st-sheet [data-st-scq]', 'jul');
  const vis = await p.evaluate(() => [...document.querySelectorAll('.st-sheet .st-sc')].filter((c) => !c.hidden && c.offsetParent).map((c) => c.dataset.name));
  check(vis.length === 1 && vis[0] === 'Jul', `A: the scene search finds Jul (${vis.join(', ')})`);
  n = ha.calls.length;
  await p.click('.st-sheet .st-sc:not([hidden])');
  check(!!await waitCall(n, (c) => c.domain === 'scene' && c.service === 'turn_on' && c.ids[0] === 'scene.stue_15'), 'A: a scene → scene.turn_on');
  await p.click('.st-sheet [data-st-act=close]');
  // a dimmer: brightness and colour temperature in its sheet
  await p.click('[data-st-act=sheet][data-t="e:light.gang"]'); await p.waitForSelector('.st-sheet [data-st-dim]');
  n = ha.calls.length;
  await p.$eval('.st-sheet [data-st-dim]', (el) => { el.value = '40'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  check(!!await waitCall(n, (c) => c.domain === 'light' && c.service === 'turn_on' && c.data.brightness_pct === 40), 'A: the brightness slider → light.turn_on brightness_pct 40');
  n = ha.calls.length;
  await p.click('.st-sheet [data-st-act=ctk][data-v="2700"]');
  check(!!await waitCall(n, (c) => c.data.color_temp_kelvin === 2700), 'A: "Varm" → light.turn_on color_temp_kelvin 2700');
  await p.click('.st-sheet [data-st-act=close]');
  await openRoom(p, 'stue');
  await p.click('[data-st-act=sheet][data-t="e:light.sofa_stuen"]'); await p.waitForSelector('.st-sheet .st-swatch');
  n = ha.calls.length;
  await p.click('.st-sheet .st-swatch[data-h="230"]');
  check(!!await waitCall(n, (c) => Array.isArray(c.data.hs_color) && c.data.hs_color[0] === 230), 'A: a colour → light.turn_on hs_color');
  await p.click('.st-sheet [data-st-act=close]');
  // a blind and a robot
  await openRoom(p, 'kontor');
  n = ha.calls.length;
  await p.click('[data-st-act=cover][data-id="cover.kontor_rullegardin"][data-op=close]');
  check(!!await waitCall(n, (c) => c.domain === 'cover' && c.service === 'close_cover'), 'A: a blind\'s ▼ → cover.close_cover');
  n = ha.calls.length;
  await p.click('[data-st-act=vac][data-id="vacuum.robot"][data-op=start]');
  check(!!await waitCall(n, (c) => c.domain === 'vacuum' && c.service === 'start'), 'A: a robot\'s Start → vacuum.start');
  // Klima: a thermostat's + and the ventilation's Pejs (asks)
  await p.click('[data-st-act=sheet][data-t=klima]'); await p.waitForSelector('.st-sheet [data-ht-step]');
  let hn = heatCalls.length;
  await p.click('.st-sheet [data-ht-step="climate.r0"][data-d="1"]'); await sleep(1200);
  check(heatCalls.slice(hn).some((c) => c.id === 'climate.r0' && c.op === 'temp' && c.value === 22.5), 'Klima: + → climate temp 22,5');
  hn = heatCalls.length;
  await p.click('.st-sheet [data-st-act=ht][data-id="select.hch5_pejs"][data-v="15 minutter"]'); await confirmDialog(p, true); await sleep(600);
  check(heatCalls.slice(hn).some((c) => c.id === 'select.hch5_pejs' && c.op === 'option' && c.value === '15 minutter'), 'Klima: Pejs asks, then select_option');
  await p.click('.st-sheet [data-st-act=close]');
  // Forlad huset: the open garage door is closed from the sheet
  await p.click('[data-st-act=sheet][data-t=leave]'); await p.waitForSelector('.st-sheet [data-pg-leave]', { timeout: 6000 });
  n = ha.calls.length;
  await p.click('.st-sheet [data-pg-leave=cover-close]');
  check(!!await waitCall(n, (c) => c.domain === 'cover' && c.ids[0] === 'cover.garageport'), 'Forlad huset: Luk → cover.close_cover on the garage door');
  await p.click('.st-sheet [data-st-act=close]');
  // Sluk alt asks
  n = ha.calls.length;
  await p.click('[data-st-act=alloff][data-room=""]'); await confirmDialog(p, true);
  check(!!await waitCall(n, (c) => c.domain === 'light' && c.service === 'turn_off' && c.ids.length > 10), 'A: "Sluk alt" asks, then turns every lamp off');
  // the search
  await p.fill('[data-st-q]', 'køleskab');
  const rooms = await p.evaluate(() => [...document.querySelectorAll('.st-room')].filter((s) => !s.hidden).map((s) => s.id));
  check(rooms.length === 1 && rooms[0] === 'st-room-garagen', `A: the search shows only the matching room (${rooms.join(', ')})`);
  await p.fill('[data-st-q]', '');
  // the switch in the head: saved on the server
  await p.click('[data-st-act=view][data-v=C]'); await p.waitForSelector('.st-root.st-vC');
  await sleep(300);
  check((await apiAs('/api/me', null, 'GET')).user?.prefs?.styringView === 'C', 'switcher: the choice is saved on the person (server prefs)');
  await p.reload(); await p.waitForSelector('#toolView .st-root:not(.is-loading)');
  check(await p.$('.st-root.st-vC') != null, 'switcher: remembered after a reload');
  // Indstillinger → Min konto has the same choice
  await p.evaluate(() => import('/app.js').then((m) => m.openModal('account')));
  await p.waitForSelector('#modalBody .st-pref', { timeout: 5000 }).catch(() => {});
  check(await p.$('#modalBody .st-pref') != null, 'Indstillinger → Min konto: Styring – visning');
  await p.click('#modalBody [data-st-pref=A]').catch(() => {}); await sleep(400);
  check((await apiAs('/api/me', null, 'GET')).user?.prefs?.styringView === 'A', 'Indstillinger: choosing Rum og grupper saves A');
  check(errors.length === 0, `A actions: no console errors (${errors.slice(0, 2).join(' | ')})`);
  await ctx.close();
}
async function actionsAPhone() {
  await apiAs('/api/me/prefs', { styringView: 'A' });
  const { ctx, p } = await open(390, 844, true);
  await p.click('[data-st-act=sheet][data-t="room:stue"]'); await p.waitForSelector('.st-sheet');
  const m = await p.evaluate(() => ({ fixed: getComputedStyle(document.querySelector('.st-sheet')).position, modal: document.querySelector('.st-sheet').getAttribute('aria-modal'), lock: document.documentElement.classList.contains('st-lock'), scrim: !!document.querySelector('.st-scrim') }));
  check(m.fixed === 'fixed' && m.modal === 'true' && m.lock && m.scrim, 'A phone: the sheet is a modal bottom sheet with a scrim and the page locked');
  for (let i = 0; i < 70; i++) await p.keyboard.press('Tab');
  check(await p.evaluate(() => !!document.activeElement.closest('.st-sheet')), 'A phone: the focus stays inside the sheet (trap)');
  await shot(p, 'A-detail-iphone');
  await p.click('.st-scrim', { position: { x: 20, y: 20 } });
  check(!await p.$('.st-sheet'), 'A phone: a tap on the scrim closes the sheet');
  await ctx.close();
}
async function actionsB() {
  await apiAs('/api/me/prefs', { styringView: 'B' });
  for (const [size, w, h, touch] of [['desktop', 1920, 1080, false], ['iphone', 390, 844, true]]) {
    const { ctx, p, errors } = await open(w, h, touch);
    let n = ha.calls.length;
    await p.click('.st-tile-hit[data-id="light.kontor"]');
    check(!!await waitCall(n, (c) => c.domain === 'light' && c.service === 'toggle' && c.ids[0] === 'light.kontor'), `B ${size}: a tile has one action → light.toggle`);
    await p.click('[data-st-p="t:light.sofa_stuen"] .st-more'); await p.waitForSelector('.st-sheet .st-swatch');
    check(await p.evaluate(() => getComputedStyle(document.querySelector('.st-sheet')).position === 'fixed' && !!document.querySelector('.st-scrim')), `B ${size}: ⋯ opens ONE modal panel`);
    await shot(p, `B-detail-${size}`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    check(!await p.$('.st-sheet'), `B ${size}: Esc closes the panel`);
    n = ha.calls.length;
    await p.click('.st-tile-hit[data-id="lock.hoveddoren"]'); await confirmDialog(p, true);
    check(!!await waitCall(n, (c) => c.domain === 'lock'), `B ${size}: a lock tile asks, then locks/unlocks`);
    // a quick scene
    n = ha.calls.length;
    const q = await p.$('.st-bquick [data-st-act=scene]');
    if (q) { await q.click(); check(!!await waitCall(n, (c) => c.domain === 'scene'), `B ${size}: a quick scene → scene.turn_on`); }
    // one room
    await p.selectOption('[data-st-broom]', 'stue'); await p.waitForTimeout(300);
    check(await p.evaluate(() => document.querySelectorAll('.st-broom').length === 1), `B ${size}: "Alle rum ▾" shows one room`);
    check(errors.length === 0, `B ${size} actions: no console errors (${errors.slice(0, 2).join(' | ')})`);
    await ctx.close();
  }
}
async function actionsC() {
  await apiAs('/api/me/prefs', { styringView: 'C' });
  {
    const { ctx, p, errors } = await open(1920, 1080, false);
    await p.click('[data-st-act=csel][data-v="r:spisestue"]'); await p.waitForSelector('.st-cpanel [data-st-dim]');
    await shot(p, 'C-detail-desktop');
    let n = ha.calls.length;
    await p.$eval('.st-cpanel [data-st-dim="light.spisebord"]', (el) => { el.value = '55'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
    check(!!await waitCall(n, (c) => c.data.brightness_pct === 55 && c.ids[0] === 'light.spisebord'), 'C: the separate brightness field → light.turn_on 55 %');
    n = ha.calls.length;
    await p.click('.st-cpanel [data-st-act=tog][data-id="light.gang"]');
    check(!!await waitCall(n, (c) => c.service === 'toggle' && c.ids[0] === 'light.gang'), 'C: its switch (beside, not under the slider) → light.toggle');
    await p.click('[data-st-act=csel][data-v="k:laas"]'); await p.waitForSelector('.st-cpanel [data-st-act=lock]');
    n = ha.calls.length;
    await p.click('.st-cpanel [data-st-act=lock][data-id="lock.bryggers_dor"]'); await confirmDialog(p, true);
    check(!!await waitCall(n, (c) => c.domain === 'lock' && c.ids[0] === 'lock.bryggers_dor'), 'C: Låse og døre → a lock asks, then lock.*');
    await p.click('[data-st-act=csel][data-v=scenes]'); await p.waitForSelector('.st-cpanel .st-sc');
    check(await p.evaluate(() => document.querySelectorAll('.st-cpanel .st-sc').length >= 100), 'C: Scener lists the scenes of every room');
    check(errors.length === 0, `C actions: no console errors (${errors.slice(0, 2).join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, p } = await open(390, 844, true);
    check(await p.evaluate(() => getComputedStyle(document.querySelector('.st-cpanel')).display === 'none'), 'C phone: the list is the first screen');
    await p.click('[data-st-act=csel][data-v="r:stue"]'); await p.waitForTimeout(300);
    check(await p.evaluate(() => getComputedStyle(document.querySelector('.st-cnav')).display === 'none' && getComputedStyle(document.querySelector('.st-cback')).display !== 'none'), 'C phone: a choice drills down with "‹ Styring"');
    await shot(p, 'C-detail-iphone');
    await p.click('[data-st-act=cback]'); await p.waitForTimeout(200);
    check(await p.evaluate(() => getComputedStyle(document.querySelector('.st-cnav')).display !== 'none'), 'C phone: ‹ Styring goes back');
    await ctx.close();
  }
}
async function extras() {
  await apiAs('/api/me/prefs', { styringView: 'A' });
  {   // the desktop app (full-bleed) and dark theme
    const { ctx, p } = await open(1920, 1080, false, { app: true, theme: 'dark' });
    const w = await p.evaluate(() => document.querySelector('.st-root').getBoundingClientRect().width);
    check(w > 1800, `desktop app mode: the page uses the full width (${Math.round(w)} px)`);
    await shot(p, 'A-app-dark-desktop');
    await ctx.close();
  }
  {   // prefers-reduced-motion
    const { ctx, p } = await open(390, 844, true, { reduced: true });
    await p.click('[data-st-act=sheet][data-t="room:stue"]'); await p.waitForSelector('.st-sheet');
    check(await p.evaluate(() => getComputedStyle(document.querySelector('.st-sheet')).animationName === 'none'), 'reduced motion: the sheet does not slide');
    await ctx.close();
  }
  {   // states: unavailable, loading (a command on its way), the error banner
    const { ctx, p } = await open(1366, 768, false);
    await p.route('**/api/x/home/set', async (r) => { await sleep(2500); return r.continue(); });
    await openRoom(p, 'kontor');
    await p.click('[data-st-act=tog][data-id="light.kontor_bord"]');
    await p.waitForTimeout(250);
    check(await p.evaluate(() => /Tænder…|Slukker…/.test(document.querySelector('[data-st-p="r:light.kontor_bord"]')?.textContent || '')), 'states: a command on its way shows "Tænder…" with a spinner');
    check(await p.evaluate(() => /Ikke tilgængelig/.test(document.querySelector('[data-st-p="r:light.kontor_reol"]')?.textContent || '')), 'states: unavailable in words');
    await shot(p, 'A-tilstande-laptop');
    await p.unroute('**/api/x/home/set');
    await p.route('**/api/x/home', (r) => r.fulfill({ status: 502, json: { error: 'Ikke forbundet til Home Assistant' } }));
    await p.evaluate(() => import('/app.js').then((m) => m.pgLoad('styring', '/api/x/home', 0, true)));
    await p.waitForSelector('.st-banner', { timeout: 5000 }).catch(() => {});
    check(await p.$('.st-banner') != null, 'states: a failed refresh shows the red banner with "Prøv igen"');
    check(await p.evaluate(() => [...document.querySelectorAll('#toolView .st-sw')].every((b) => b.disabled)), 'states: the buttons are off while the data is stale');
    await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(150);
    await shot(p, 'A-fejl-laptop');
    await ctx.close();
  }
}
try {
  await actionsA(); await actionsAPhone(); await actionsB(); await actionsC(); await extras();
} catch (e) { fails.push(`crashed: ${e.stack || e}`); console.log(e); }
await browser.close();
child.kill('SIGTERM'); ha.close();
if (!process.argv.includes('--keep')) fs.rmSync(dataDir, { recursive: true, force: true });
console.log(`\n${passes.length} passed, ${fails.length} failed`);
if (fails.length) { console.log(fails.map((f) => ` - ${f}`).join('\n')); process.exitCode = 1; }
