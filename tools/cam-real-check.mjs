// Real-stream check of the cameras on Overblik (1.80.1): a local Kontrolrum (temp DATA_DIR) whose go2rtc service is the REAL
// go2rtc on the LAN (its open API: /api/streams, /api/frame.jpeg, /api/ws – no secrets involved), a fake Home Assistant that
// only names the cameras (no activity), and Chrome with its own H.264 MSE (no stand-in). Records, per rAF, every shown tile:
// blank (neither a live picture nor a loaded still), live -> still fallbacks (and whether the still was the stream's own last
// frame), and per /api/live socket who closed it and how long after its last data – a client close while data still flowed is
// a false stall. Prints JSON; exit 1 on any blank frame or visible jump.
//   CHROME=/usr/bin/google-chrome PW_CORE=<playwright-core> node tools/cam-real-check.mjs --g2=http://192.168.1.10:1984 \
//     [--cams=carport:Carport,bag_indgang:Bag indgang,...] [--fallback=carport] [--secs=1200] [--size=1920x1080] [--shot=x.png]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startFakeHa } from '../test/fake-cams.js';
const require = createRequire(import.meta.url);
const pw = require(process.env.PW_CORE || 'playwright-core');
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const G2 = arg('g2', ''); if (!G2) { console.error('--g2=<go2rtc url> mangler'); process.exit(2); }
const SECS = Number(arg('secs', '1200'));
// --kick=<s>: every <s> s the page's live sockets are closed as if the network dropped them (what the owner's Mac saw:
// its four small streams replaced about once a minute) – the tiles must still never blink
const KICK = Number(arg('kick', '0'));
// --window: the check runs in the cameras window (every tile live); halfway one camera is opened large
const WINDOW = process.argv.includes('--window');
const [VW, VH] = arg('size', '1920x1080').split('x').map(Number);
const CAMS = arg('cams', 'carport:Carport,bag_indgang:Bag indgang,baghaven:Baghaven,hoveddor:Hoveddør,forhaven:Forhaven').split(',').map((x) => { const [base, name] = x.split(':'); return { base, name: name || base }; });
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let i = 0; i < 50; i++) { const b = 20000 + Math.floor(Math.random() * 30000); const ports = Array.from({ length: n }, (_, k) => b + k); if ((await Promise.all(ports.map(free))).every(Boolean)) return ports; }
  throw new Error('Ingen ledige porte');
}

const ha = await startFakeHa(CAMS);
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-realcam-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'go2rtc', name: 'go2rtc', group: 'server', url: G2, adapter: 'go2rtc', probe: 'none' }]));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url }, overview: { camFallback: arg('fallback', CAMS[0].base) } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
let log = '';
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', FRAME_ORIGINS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
process.on('exit', () => child.kill());                             // never leave a test server behind
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await sleep(100); }
const r = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'hemmelig1', name: 'Admin Adminsen' }) });
const cookie = r.headers.get('set-cookie').split(';')[0]; const [cName, ...cRest] = cookie.split('=');

const which = arg('browser', 'chromium');
const browser = which === 'gtk' ? null : await pw.chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const pageScript = (KICK) => {
  const R = window.__rec = window.__camRec = { t0: 0, wasLive: {}, stillFrames: {}, blank: {}, fallbacks: [], jumps: 0, sockets: [], waiting: 0, errors: [], tiles: new Set(), frames: {} };
  addEventListener('error', (e) => { if (e.message) R.errors.push(String(e.message).slice(0, 160)); });
  const now = () => Math.round(performance.now() - R.t0);
  // every /api/live socket: who closed it, and how long after its last data
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(u, p) {
      super(u, p);
      if (!/\/api\/live\//.test(u)) return;
      const s = { cam: decodeURIComponent(u.split('/api/live/')[1]).split('?')[0], hd: /hd=1/.test(u), open: now(), last: 0, bytes: 0, by: null };
      R.sockets.push(s); this.__s = s; (R.live ||= new Set()).add(this);
      this.addEventListener('message', (e) => { s.last = now(); s.bytes += e.data?.byteLength || 0; });
      this.addEventListener('close', (e) => { R.live.delete(this); s.closed = now(); s.code = e.code; s.by ||= 'server'; s.sinceData = s.last ? s.closed - s.last : null; });
    }
    close(...a) {
      if (this.__s && !this.__s.by) {
        this.__s.by = 'client'; this.__s.sinceData = this.__s.last ? now() - this.__s.last : null;
        // who asked: the function names on the stack (liveStop, the watchdog's onStall, a failed addSourceBuffer …)
        this.__s.why = (new Error().stack || '').split('\n').slice(2, 7).map((l) => (/at (\S+)/.exec(l) || [])[1] || '?').filter((n) => !/^(https?|file):/.test(n)).join('<');
      }
      return super.close(...a);
    }
  };
  if (KICK) setInterval(() => { if (!R.t0) return; for (const w of [...(R.live || [])]) { if (w.__s.by) continue; w.__s.by = 'kick'; w.__s.sinceData = now() - w.__s.last; WS.prototype.close.call(w); } }, KICK * 1000);
  // a video that has decoded a frame keeps showing it, also for the moment it seeks to the live edge
  const hasFrame = (x) => x.videoWidth > 0 && (x.getVideoPlaybackQuality?.().totalVideoFrames || 0) > 0;
  const tileKey = (el) => el.closest('[data-tile]')?.dataset.tile || el.closest('[data-home-cam]')?.dataset.homeCam || (el.closest('#heroCam2') && 'TOP2') || (el.closest('#heroCam') && 'TOP') || null;
  addEventListener('DOMContentLoaded', () => {
    document.addEventListener('waiting', (e) => { if (R.t0 && e.target.tagName === 'VIDEO') R.waiting++; }, true);
    new MutationObserver((ms) => {
      if (!R.t0) return;
      for (const m of ms) {
        const v = m.target;
        if (v.tagName !== 'VIDEO' || !m.oldValue?.split(' ').includes('on') || v.classList.contains('on')) continue;
        const k = tileKey(v) || '?'; const hadFrame = hasFrame(v);
        // the still under it must be the stream's own last frame (a data: URL, just set) or the tile visibly jumps
        const tile = v.closest('.h-still,.hc-img,.ct-img'); const im = tile?.querySelector('img');
        const own = !!im && im.getAttribute('src')?.startsWith('data:');
        const other = [...(tile?.querySelectorAll('video.on') || [])].some((x) => x !== v && hasFrame(x));
        R.fallbacks.push({ t: now(), k, own, other, vids: [...(tile?.querySelectorAll('video') || [])].map((x) => ({ on: x.classList.contains('on'), rs: x.readyState, w: x.videoWidth, f: x.getVideoPlaybackQuality?.().totalVideoFrames || 0, self: x === v })) });
        if (k !== '?' && !own && !other && hadFrame) R.jumps++;   // (a video that never showed a frame takes nothing off the screen)
      }
    }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    const shown = (el) => el.isConnected && el.getClientRects().length && el.closest('[hidden]') == null;
    const tick = () => {
      if (R.t0) {
        for (const t of document.querySelectorAll('#modal:not([hidden]) [data-tile]:not(.nopic), #homeView .h-still[data-home-cam], #heroCam:not([hidden]), #heroCam2:not([hidden])')) {
          if (!document.querySelector('#modal').hidden && !t.closest('#modal')) continue;
          if (!shown(t)) continue;
          const k = tileKey(t); R.tiles.add(k);
          const live = [...t.querySelectorAll('video')].some((v) => v.classList.contains('on') && hasFrame(v) && getComputedStyle(v).opacity > 0.5);
          if (live) R.wasLive[k] = true; else if (R.wasLive[k]) R.stillFrames[k] = (R.stillFrames[k] || 0) + 1;   // live picture gone: the tile shows a still
          const im = t.querySelector('img'); const still = im && im.complete && im.naturalWidth > 0 && getComputedStyle(im).visibility !== 'hidden';
          if (!live && !still) R.blank[k] = (R.blank[k] || 0) + 1;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
};
const snap = { ok: 0, err: [] }; const frozen = {}; let rec; let win = null; const pageErrors = [];
const snapT = setInterval(async () => { for (const c of CAMS) { const a = Date.now(); try { const x = await fetch(`${base}/api/cam/${c.base}?b=${a}`, { headers: { cookie } }); await x.arrayBuffer(); if (x.ok) snap.ok++; else snap.err.push({ cam: c.base, status: x.status, ms: Date.now() - a }); } catch (e) { snap.err.push({ cam: c.base, e: String(e).slice(0, 40) }); } } }, 60_000);
if (which === 'gtk') {
  // WebKitGTK (ManagedMediaSource + GStreamer H.264, the WebKit path of Safari/WKWebView) offscreen: tools/cam-flicker-gtk.py
  const sf = path.join(dataDir, 'page.js'); fs.writeFileSync(sf, `(${pageScript})(${KICK});`);
  console.log(`real gtk ${G2} ${VW}×${VH}: ${SECS} s …`);
  const py = spawn('python3', [path.join(ROOT, 'tools/cam-flicker-gtk.py'), `${base}/ny/`, cookie, sf, String(SECS), '15', String(VW), String(VH)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; py.stdout.on('data', (c) => { out += c; }); py.stderr.on('data', (c) => { if (process.env.VERBOSE) process.stderr.write(c); });
  await new Promise((x) => py.once('exit', x));
  try { rec = JSON.parse(out.trim().split('\n').pop()); } catch { rec = { raw: out.slice(-400), blank: {}, fallbacks: [], sockets: [], errors: [] }; }
} else {
const ctx = await browser.newContext({ viewport: { width: VW, height: VH } });
await ctx.addCookies([{ name: cName, value: cRest.join('='), domain: '127.0.0.1', path: '/' }]);
await ctx.addInitScript(pageScript, KICK);
const page = await ctx.newPage();
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
await page.goto(`${base}/ny/`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelectorAll('#cgStills [data-home-cam]').length > 0, null, { timeout: 60000 });
await sleep(15000);                                                  // the streams start
if (WINDOW) { await page.evaluate(() => document.querySelector('#cgCamAll').click()); await page.waitForSelector('#modalBody [data-tile]'); await sleep(12000); }
await page.evaluate(() => { window.__rec.t0 = performance.now(); });
console.log(`real ${G2} ${VW}×${VH}: ${SECS} s …`);
// every 10 s: decoded frames per tile (a frozen tile decodes nothing)
let lastF = {};
const fT = setInterval(async () => {
  const f = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#homeView .h-still[data-home-cam], #heroCam')].map((t) => [t.dataset.homeCam || 'TOP', [...t.querySelectorAll('video')].reduce((n, v) => n + (v.getVideoPlaybackQuality?.().totalVideoFrames || 0), 0)])));
  for (const [k, n] of Object.entries(f)) { if (lastF[k] != null && n === lastF[k]) frozen[k] = (frozen[k] || 0) + 1; }
  lastF = f;
}, 10_000);
if (WINDOW) {
  const state = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#modalBody [data-tile]')].map((t) => { const r = t.getBoundingClientRect(); return [t.dataset.tile, { chip: t.querySelector('.ct-mode')?.textContent || '', on: r.top < innerHeight && r.bottom > 0 && r.width > 0, f: [...t.querySelectorAll('video')].reduce((n, v) => n + (v.getVideoPlaybackQuality?.().totalVideoFrames || 0), 0), el: t.querySelector('video')?.dataset.camlive ? 1 : 0 }]; })));
  await sleep(SECS * 500);
  const a = await state(); await sleep(5000); const b = await state();
  const mark = await page.evaluate(() => { const v = document.querySelector('#modalBody [data-camlive]'); v.__mark = 1; return v.dataset.camlive; });
  await page.evaluate(() => document.querySelector('#modalBody [data-tile]:not(.nopic) .ct-img').click());
  await sleep(SECS * 500 - 5000);
  win = { tiles: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, { chip: v.chip, onScreen: v.on, framesIn5s: v.f - a[k].f }])),
    gridKeptOnPick: await page.evaluate((m) => !!document.querySelector(`#modalBody [data-camlive="${m}"]`)?.__mark, mark),
    big: await page.evaluate(() => { const v = document.querySelector('#camBigVideo'); return { w: v?.videoWidth, frames: v?.getVideoPlaybackQuality?.().totalVideoFrames, dot: !document.querySelector('.cam-big .live-dot')?.hidden }; }) };
} else await sleep(SECS * 1000);
clearInterval(fT);
if (arg('shot', '')) await page.screenshot({ path: arg('shot', '') });
rec = await page.evaluate(() => ({ ...window.__rec, tiles: [...window.__rec.tiles] }));
}
clearInterval(snapT);
const socks = rec.sockets.filter((s) => s.open >= 0);                // opened during the recording (reconnects)
const closed = rec.sockets.filter((s) => s.closed != null && s.closed >= 0);
const res = {
  window: win, tiles: rec.tiles, blankFrames: rec.blank, framesOnStillAfterLive: rec.stillFrames, visibleJumps: rec.jumps, fallbacks: rec.fallbacks.length, fallbacksAt: rec.fallbacks.slice(0, 20).map(({ vids, ...f }) => f), jumpsAt: rec.fallbacks.filter((f) => f.k !== '?' && !f.own && !f.other && f.vids.find((x) => x.self)?.f > 0).slice(0, 10), klient: log.split('\n').filter((l) => l.includes('[klient]')).slice(-8),
  socketsOpened: socks.length, closes: closed.map((s) => ({ cam: s.cam + (s.hd ? ' hd' : ''), at: s.closed, by: s.by, why: s.why, code: s.code, sinceDataMs: s.sinceData, lifeS: Math.round((s.closed - s.open) / 1000) })),
  falseStalls: closed.filter((s) => s.by === 'client' && s.sinceData != null && s.sinceData < 2000).length,
  tenSecWindowsWithoutNewFrames: frozen, videoWaiting: rec.waiting, snapshots: snap, pageErrors: [...pageErrors, ...rec.errors].slice(0, 5),
};
console.log(JSON.stringify(res, null, 1));
await browser?.close(); ha.close();
await new Promise((x) => { child.once('exit', x); child.kill(); });
fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(Object.values(rec.blank).some(Boolean) || rec.jumps ? 1 : 0);
