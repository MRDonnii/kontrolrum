// Shared harness for the dock mockups: opens /ny/ on the throw-away Kontrolrum (serve.mjs) as a named Playwright device,
// in "browser" (Safari: the device's own viewport, no insets – Safari's toolbar owns the bottom) or "app" mode (the iOS app
// 2.0, design C: full screen, ?kr_app=1, html.kr-native.kr-chrome-c.kr-iphone|kr-ipad, the safe areas emulated through
// --safe-t/-b/-l/-r, a drawn status bar + home indicator). Home Assistant is faked locally: /api/stream sends a connected
// status and a small state set (a speaker playing → the now-playing strip), /api/x/home + /api/x/heat are fixture.js.
// Every non-GET /api call is answered locally. Nothing leaves 127.0.0.1.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { HOME, HEAT } from './fixture.js';
const require = createRequire(process.env.PW_DIR || process.cwd() + '/');
export const pw = require('playwright-core');
export const { base, cookie } = JSON.parse(fs.readFileSync('/tmp/kr-dock-serve.json', 'utf8'));
// Devices by name (Playwright's own descriptors: viewport, scale, isMobile, touch, UA). "iPad Air" is not in Playwright:
// 'iPad (gen 11)' has the iPad Air 11" (M2/M3) size, 820×1180 pt. App mode = the whole screen in points + its insets.
export const DEVICES = {
  'iPhone SE (3rd gen)': { key: 'se', screen: [375, 667], safe: { t: 20, b: 0, l: 0, r: 0 }, island: false },
  'iPhone 15': { key: '15', screen: [393, 852], safe: { t: 59, b: 34, l: 0, r: 0 }, island: true },
  'iPhone 15 Pro Max': { key: 'promax', screen: [430, 932], safe: { t: 59, b: 34, l: 0, r: 0 }, island: true },
  'iPad Mini': { key: 'ipadmini', screen: [768, 1024], safe: { t: 24, b: 20, l: 0, r: 0 }, pad: true },
  'iPad (gen 11)': { key: 'ipadair', label: 'iPad Air', screen: [820, 1180], safe: { t: 24, b: 20, l: 0, r: 0 }, pad: true },
  'iPhone 15 landscape': { key: '15-liggende', screen: [852, 393], safe: { t: 0, b: 21, l: 59, r: 59 }, island: true, land: true },
  'iPhone SE (3rd gen) landscape': { key: 'se-liggende', screen: [667, 375], safe: { t: 0, b: 0, l: 0, r: 0 }, land: true, extra: true },
  'iPhone 15 Pro Max landscape': { key: 'promax-liggende', screen: [932, 430], safe: { t: 0, b: 21, l: 59, r: 59 }, island: true, land: true, extra: true },
  'iPad Mini landscape': { key: 'ipadmini-liggende', screen: [1024, 768], safe: { t: 24, b: 20, l: 0, r: 0 }, pad: true, extra: true },
  'iPad (gen 11) landscape': { key: 'ipadair-liggende', screen: [1180, 820], safe: { t: 24, b: 20, l: 0, r: 0 }, pad: true, extra: true },
};
const S = (s, a = {}) => ({ s, a, lc: Date.now() / 1000 });
const STATES = {
  'media_player.stue': S('playing', { friendly_name: 'Stue', media_title: 'Northern Lights', media_artist: 'Ólafur Arnalds', volume_level: 0.32, entity_picture: null }),
  'media_player.kokken': S('idle', { friendly_name: 'Køkken' }),
  'media_player.pc': S('paused', { friendly_name: 'Arbejds-PC' }),
  'weather.hjem': S('cloudy', { friendly_name: 'Hjem', temperature: 6.4, humidity: 88, wind_speed: 14 }),
  'person.anna': S('home', { friendly_name: 'Anna' }),
  'light.stue': S('on', { friendly_name: 'Stue', brightness: 180 }),
  'light.kokken': S('on', { friendly_name: 'Køkken', brightness: 255 }),
  'lock.hoveddor': S('locked', { friendly_name: 'Hoveddør' }),
};
const MA = ['media_player.stue', 'media_player.kokken', 'media_player.pc'];
const sse = () => [
  `event: ha-status\ndata: ${JSON.stringify({ connected: true, version: '2026.11.2' })}\n\n`,
  `event: ha-full\ndata: ${JSON.stringify({ states: STATES, links: [], cams: [], ma: MA })}\n\n`,
].join('') + ': hold\n\n'.repeat(1);

export async function launch() {
  return pw.chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--font-render-hinting=none'] });
}
// mode: 'browser' | 'app'
export async function open(browser, dev, { mode = 'browser', theme = 'dark', hash = '', variant = null, setup = null } = {}) {
  const d = DEVICES[dev];
  const desc = pw.devices[dev];
  const app = mode === 'app';
  const vp = app ? { width: d.screen[0], height: d.screen[1] } : desc.viewport;
  const ctx = await browser.newContext({ ...desc, viewport: vp, screen: { width: d.screen[0], height: d.screen[1] }, reducedMotion: 'reduce', bypassCSP: true });
  const [n, ...v] = cookie.split('=');
  await ctx.addCookies([{ name: n, value: v.join('='), domain: '127.0.0.1', path: '/' }]);
  await ctx.addInitScript(([t, app, safe, pad]) => {
    localStorage.setItem('kr-design', 'ny'); localStorage.setItem('kr-theme', t);
    if (!app) { document.cookie = 'kr_app=; path=/; max-age=0'; return; }
    window.__krDesktop = true; window.__krPlatform = 'ios';
    document.cookie = 'kr_app=1; path=/; max-age=31536000; SameSite=Lax';
    // what env(safe-area-inset-*) gives inside the app (Chromium has no notch): the same values, as the app's own CSS does
    const css = `html{--safe-t:${safe.t}px!important;--safe-b:${safe.b}px!important;--safe-l:${safe.l}px!important;--safe-r:${safe.r}px!important}`;
    const put = () => {
      const r = document.documentElement; if (!r) return;
      for (const c of ['kr-native', 'kr-chrome-c', pad ? 'kr-ipad' : 'kr-iphone']) if (!r.classList.contains(c)) r.classList.add(c);
      if (!document.getElementById('mkSafe') && (document.head || r)) { const st = document.createElement('style'); st.id = 'mkSafe'; st.textContent = css; (document.head || r).appendChild(st); }
    };
    put(); document.addEventListener('readystatechange', put); document.addEventListener('DOMContentLoaded', put);
    const mo = new MutationObserver(put); mo.observe(document, { childList: true }); setInterval(put, 300);
  }, [theme, app, d.safe, !!d.pad]);
  await ctx.route('**/api/**', (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() !== 'GET') return r.fulfill({ json: { ok: true } });
    if (u.pathname === '/api/stream') return r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: sse() });
    if (u.pathname === '/api/bootstrap') return (async () => {
      const res = await r.fetch(); const j = await res.json().catch(() => null); if (!j) return r.abort().catch(() => {});
      j.ha = { ...(j.ha || {}), status: { connected: true, version: '2026.11.2' }, states: STATES, links: [], cams: [], ma: MA, counts: j.ha?.counts || {} };
      return r.fulfill({ response: res, json: j });
    })().catch(() => {});
    if (u.pathname === '/api/x/home') return r.fulfill({ json: { ...HOME, at: Date.now() } });
    if (u.pathname === '/api/x/heat') return r.fulfill({ json: HEAT });
    return r.continue().catch(() => {});
  });
  if (setup) await setup(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  await page.goto(`${base}/ny/${app ? '?kr_app=1' : ''}${hash}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2600);
  if (variant) await page.evaluate(variant.inject, variant.arg);
  if (app) await page.evaluate(([safe, theme, island, land]) => drawDevice(safe, theme, island, land), [d.safe, theme, d.island, !!d.land]).catch(async () => {
    await page.addScriptTag({ content: DEVICE_JS }); await page.evaluate(([safe, theme, island, land]) => drawDevice(safe, theme, island, land), [d.safe, theme, d.island, !!d.land]);
  });
  await page.waitForTimeout(400);
  return { ctx, page, errors, d, vp };
}
// the device's own furniture over the page: status bar (time, island) and the home indicator – never part of Kontrolrum
const DEVICE_JS = `window.drawDevice = function (safe, theme, island, land) {
  var dark = document.documentElement.dataset.theme !== 'light';
  var c = dark ? '#fff' : '#000';
  // the iOS app's design C (kontrolrum-ios client.js + ChromeC.swift): the title hidden, a glass status pill in its place
  if (document.documentElement.classList.contains('kr-chrome-c')) {
    var st = document.createElement('style'); st.textContent = 'html.kr-chrome-c .cg-brand{visibility:hidden!important}'; document.head.appendChild(st);
    var br = document.querySelector('.cg-brand'); var bb = br && br.getBoundingClientRect();
    if (bb && bb.height) { var p = document.createElement('div');
      p.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;left:' + Math.max(8, bb.left - 4) + 'px;top:' + (bb.top + bb.height / 2 - 18) + 'px;height:36px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:999px;font:600 14px/1 Inter,sans-serif;color:' + c + ';background:' + (dark ? 'rgba(40,40,60,.55)' : 'rgba(255,255,255,.6)') + ';-webkit-backdrop-filter:blur(18px) saturate(1.6);backdrop-filter:blur(18px) saturate(1.6);border:1px solid ' + (dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.08)') + ';box-shadow:0 6px 18px -8px rgba(0,0,0,.45)';
      p.innerHTML = '<span style="width:8px;height:8px;border-radius:50%;background:#30d158"></span>Hjemme <span style="opacity:.6;font-weight:500">14 ms</span>'; document.body.appendChild(p); }
  }
  var o = document.createElement('div'); o.id = 'mkDevice';
  o.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;font:600 16px/1 -apple-system,Inter,sans-serif;color:' + c;
  var h = '';
  if (safe.t && !land) h += '<div style="position:absolute;top:0;left:0;right:0;height:' + safe.t + 'px;display:flex;align-items:center;justify-content:space-between;padding:' + (island ? '6px 34px 0 46px' : '0 16px') + '"><span>12.10</span>' + (island ? '<span style="position:absolute;left:50%;top:11px;width:124px;height:36px;margin-left:-62px;border-radius:20px;background:#000"></span>' : '') + '<span style="letter-spacing:2px;font-size:13px">▮▮▮ ◠ ▭</span></div>';
  if (safe.b) h += '<div style="position:absolute;left:50%;bottom:8px;width:' + (land ? 200 : (innerWidth > 700 ? 300 : 134)) + 'px;height:5px;margin-left:-' + (land ? 100 : (innerWidth > 700 ? 150 : 67)) + 'px;border-radius:3px;background:' + c + ';opacity:.9"></div>';
  o.innerHTML = h; document.body.appendChild(o);
};`;
export { DEVICE_JS };
// the dock's facts for the problem list
export const measure = (page) => page.evaluate(() => {
  const vis = (e) => e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none';
  const r = (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), b: Math.round(innerHeight - b.bottom) }; };
  // the text's real width against its box (scrollWidth rounds: "Overblik" lost two letters within its 1 px tolerance)
  const cutOff = (l) => { const g = document.createRange(); g.selectNodeContents(l); return g.getBoundingClientRect().width > l.getBoundingClientRect().width + 0.25 || getComputedStyle(l).textOverflow === 'ellipsis' && l.scrollWidth > l.clientWidth; };
  const tabs = [...document.querySelectorAll('#tabBar .cg-tab')].filter(vis);
  const strip = document.getElementById('cgNpStrip');
  const cs = getComputedStyle(document.documentElement);
  return {
    vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth,
    tabs: tabs.map((t) => { const l = t.querySelector('.cg-tab-l'); return { l: (l || t).textContent.trim() || t.getAttribute('aria-label'), ...r(t), cut: l ? cutOff(l) : false, fs: l ? getComputedStyle(l).fontSize : '' }; }),
    docks: [...document.querySelectorAll('#tabBar .cg-dock')].filter(vis).map(r),
    strip: vis(strip) ? r(strip) : null,
    tabsVar: cs.getPropertyValue('--tabs').trim(), dockB: cs.getPropertyValue('--dock-b').trim(), safeB: cs.getPropertyValue('--safe-b').trim(),
  };
});
