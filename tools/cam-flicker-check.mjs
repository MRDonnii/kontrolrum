// Browser check for the cameras on Overblik (v1.71): the small live cameras and the top camera must never blink – no blank
// tile, no live picture falling back to a still, no stream restarted – while the stills refresh, activity comes and goes,
// the top camera rotates and go2rtc drops the streams for a moment. Starts a local Kontrolrum with a FAKE Home Assistant
// (6 Protect cameras) and a FAKE go2rtc (changing JPEG frames, MSE over /api/ws); MediaSource is replaced by a stand-in in
// the page (no H.264 in the test browsers), so "live" = the page's own video element got its 'playing'. Only 127.0.0.1.
//   node tools/cam-flicker-check.mjs [--browser=chromium|webkit|gtk] [--secs=150] [--page=/ny/|/] [--size=1920x1080] [--shot=/tmp/x.png]
//   --stall (1.75.0, the live watchdog): go2rtc goes silent but keeps every socket open (sleep/wake, a network change; the
//   server's own idle timeout is set out of reach), once on its own and once followed by a resume ('online'). Every stream that
//   was open must reconnect within its deadline, without a blank frame and without leaving the silent sockets open; exit 1 if not.
//   PW_CORE=<path to playwright-core>  CHROME=<chrome binary>  WEBKIT=<webkit binary>
//   gtk = the system WebKitGTK (the Linux desktop app's engine) via python3-gi, offscreen: tools/cam-flicker-gtk.py
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startFakeHa, startFakeGo2rtc } from '../test/fake-cams.js';
const require = createRequire(import.meta.url);
const pw = require(process.env.PW_CORE || 'playwright-core');
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const which = arg('browser', 'chromium');
const STALL = process.argv.includes('--stall');
const SECS = Number(arg('secs', STALL ? '60' : '150'));
const PAGE = arg('page', '/ny/');
const [VW, VH] = arg('size', '1920x1080').split('x').map(Number);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let i = 0; i < 50; i++) {
    const b = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, k) => b + k);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

const CAMS = [['indgang', 'Indgang'], ['hoveddor', 'Hoveddør'], ['have', 'Have'], ['carport', 'Carport'], ['terrasse', 'Terrasse'], ['gavl', 'Gavl']].map(([base, name]) => ({ base, name }));
const browser = await (which === 'webkit'
  ? pw.webkit.launch({ ...(process.env.WEBKIT ? { executablePath: process.env.WEBKIT } : {}) })
  : pw.chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--no-sandbox'] }));

// JPEG frames with contrast (the page leaves flat "offline" frames out), drawn by the browser itself: 12 per camera.
const gen = await (await browser.newContext()).newPage();
const frameSet = {};
for (const [i, c] of CAMS.entries()) {
  frameSet[c.base] = (await gen.evaluate(([seed]) => {
    const out = [];
    for (let k = 0; k < 12; k++) {
      const cv = document.createElement('canvas'); cv.width = 320; cv.height = 180; const x = cv.getContext('2d');
      x.fillStyle = `hsl(${seed * 50 % 360} 40% 45%)`; x.fillRect(0, 0, 320, 180);
      for (let j = 0; j < 14; j++) { x.fillStyle = `hsl(${(seed * 70 + j * 37 + k * 11) % 360} 70% ${20 + (j * 13) % 60}%)`; x.fillRect((j * 47 + k * 9) % 300, (j * 29) % 160, 40, 30); }
      x.fillStyle = '#fff'; x.font = '20px sans-serif'; x.fillText(`${seed}:${k}`, 10, 170);
      out.push(cv.toDataURL('image/jpeg', 0.8).split(',')[1]);
    }
    return out;
  }, [i])).map((b) => Buffer.from(b, 'base64'));
}
await gen.context().close();
const served = {};
const frames = (src) => { const b = src.replace(/_sub$/, ''); served[b] = (served[b] || 0) + 1; return frameSet[b][served[b] % 12]; };

const ha = await startFakeHa(CAMS);
const g2 = await startFakeGo2rtc(CAMS, frames, { frameDelay: () => 150 + Math.random() * 500 });
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-camcheck-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'go2rtc', name: 'go2rtc', group: 'server', url: g2.url, adapter: 'go2rtc', probe: 'none' }]));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url }, overview: { camFallback: 'indgang', camFallback2: 'hoveddor' } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
let log = '';
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', FRAME_ORIGINS: '', ...(STALL ? { LIVE_IDLE_MS: '600000' } : {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
process.on('exit', () => child.kill());                             // never leave a test server behind
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await sleep(100); }
const r = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'hemmelig1', name: 'Admin Adminsen' }) });
const [cName, ...cRest] = r.headers.get('set-cookie').split(';')[0].split('=');

// MediaSource stand-in + the recorder (runs before the page's own scripts)
const pageScript = () => {
  const RMS = window.ManagedMediaSource || window.MediaSource;
  window.__camCaps = { managedMediaSource: !!window.ManagedMediaSource, mediaSource: !!window.MediaSource, imgDecode: typeof Image.prototype.decode === 'function',
    h264: !!RMS && ['avc1.640029', 'avc1.42E01E'].some((c) => { try { return RMS.isTypeSupported(`video/mp4; codecs="${c}"`); } catch { return false; } }), ua: navigator.userAgent.slice(-60) };
  class SB extends EventTarget {
    constructor(v) { super(); this.v = v; this.updating = false; this.mode = 'segments'; this.buffered = { length: 0, start: () => 0, end: () => 0 }; }
    appendBuffer() {
      this.updating = true;
      setTimeout(() => { this.updating = false; this.dispatchEvent(new Event('updateend')); if (this.v && !this.v.__playing && this.v.__so) { this.v.__playing = true; this.v.dispatchEvent(new Event('playing')); } }, 5);
    }
    remove() {}
  }
  class MS extends EventTarget { static isTypeSupported(t) { return /avc1/.test(t); } addSourceBuffer() { return new SB(this.v); } }
  window.ManagedMediaSource = MS; window.MediaSource = MS;
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
    configurable: true, get() { return this.__so || null; },
    set(v) { this.__so = v; this.__playing = false; if (v instanceof MS) { v.v = this; setTimeout(() => v.dispatchEvent(new Event('sourceopen')), 10); } },
  });
  HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  // the stand-in has no real frames: its 'playing' stands for the first painted frame too (1.80.1 waits for that)
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (cb) { if (this.__playing) setTimeout(() => cb(performance.now(), {}), 30); else this.addEventListener('playing', () => cb(performance.now(), {}), { once: true }); return 1; };
  // … and a video that plays counts as having decoded frames (the swap waits for that)
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get() { return this.__playing ? 4 : 0; } });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get() { return this.__playing ? 640 : 0; } });
  HTMLVideoElement.prototype.getVideoPlaybackQuality = function () { return { totalVideoFrames: this.__playing ? Math.floor(performance.now() / 40) : 0 }; };
  HTMLMediaElement.prototype.load = function () {};
  // ---- the recorder: what a person would see blink ----
  const R = window.__camRec = { t0: 0, blank: {}, liveOff: [], imgGone: 0, videoGone: 0, srcSwaps: 0, srcSwapNotReady: 0, errors: 0, tiles: new Set(), jsErrors: [] };
  addEventListener('error', (e) => { if (e.message) R.jsErrors.push(String(e.message).slice(0, 160)); });
  const tileKey = (el) => el.closest('[data-home-cam]')?.dataset.homeCam || el.closest('#heroCam2') && 'TOP2' || el.closest('#heroCam') && 'TOP' || null;
  const camArea = (n) => n.nodeType === 1 && (n.matches?.('img,video') || n.querySelector?.('img,video'));
  addEventListener('DOMContentLoaded', () => {
    new MutationObserver((ms) => {
      if (!R.t0) return;
      const gone = new Set();
      for (const m of ms) {
        if (m.type === 'attributes' && m.attributeName === 'class' && m.target.tagName === 'VIDEO' && m.oldValue?.split(' ').includes('on') && !m.target.classList.contains('on')) {
          R.liveOff.push({ t: Math.round(performance.now() - R.t0), k: tileKey(m.target) || '?' });
        }
        if (m.type === 'attributes' && m.attributeName === 'src' && m.target.tagName === 'IMG' && tileKey(m.target)) {
          R.srcSwaps++;
          // the new picture must be ready to paint at once (decoded/cached), else the tile shows nothing for a moment
          const im = m.target; if (!(im.complete && im.naturalWidth)) R.srcSwapNotReady++;
        }
        if (m.type === 'childList') for (const n of m.removedNodes) if (camArea(n)) for (const e of n.matches('img,video') ? [n] : n.querySelectorAll('img,video')) gone.add(e);
      }
      queueMicrotask(() => { for (const e of gone) if (!e.isConnected) { if (e.tagName === 'IMG') R.imgGone++; else R.videoGone++; } });
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'src'], attributeOldValue: true });
    document.addEventListener('error', (e) => { if (e.target?.tagName === 'IMG' && tileKey(e.target)) R.errors++; }, true);
    // every frame: a shown tile with neither a live picture nor a loaded still is blank
    const shown = (el) => el.isConnected && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && el.closest('[hidden]') == null;
    const tick = () => {
      if (R.t0) {
        for (const t of document.querySelectorAll('#homeView .h-still[data-home-cam], #heroCam:not([hidden]), #heroCam2:not([hidden])')) {
          if (!shown(t)) continue;
          const k = tileKey(t); R.tiles.add(k);
          const v = t.querySelector('video'); const im = t.querySelector('img');
          const live = v && v.classList.contains('on') && getComputedStyle(v).opacity > 0.9;
          const still = im && im.complete && im.naturalWidth > 0 && getComputedStyle(im).visibility !== 'hidden';
          if (!live && !still) R.blank[k] = (R.blank[k] || 0) + 1;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
};
const ws0 = {};                                        // go2rtc's connect counts when the recording starts
const t0 = Date.now() + 8000; const at = (s) => sleep(Math.max(0, t0 + s * 1000 - Date.now()));
const plan = [
  [15, () => ha.set('binary_sensor.have_person_detected', 'on')],
  [17, () => ha.set('binary_sensor.have_motion', 'on')],
  [35, () => ha.set('binary_sensor.terrasse_animal_detected', 'on')],
  [50, () => { ha.set('binary_sensor.have_person_detected', 'off'); ha.set('binary_sensor.have_motion', 'off'); }],
  [65, () => ha.set('binary_sensor.terrasse_animal_detected', 'off')],
  [Math.min(100, SECS - 20), () => g2.drop()],
];
// --stall: silent at 5 s (the watchdog: 10 s without media, then a quick retry -> deadline 18 s); silent again at 32 s and a
// resume ('online') a second later (4 s without media after it -> deadline 9 s after the resume). Not in gtk: no page access.
let page = null; const stalls = [];
const stallAt = (s, deadline, resume) => [s, async () => {
  const open = Object.entries(g2.stats.wsOpen).filter(([, n]) => n > 0).map(([k]) => k);
  const S = { at: Date.now(), open, deadline, resume: resume && which !== 'gtk' }; stalls.push(S); g2.stall();
  if (S.resume) { await sleep(1000); S.resumedAt = Date.now(); await page.evaluate(() => dispatchEvent(new Event('online'))); }
}];
if (STALL) plan.splice(0, plan.length, stallAt(5, 18_000, false), stallAt(32, 9_000, true));
const runPlan = async () => { await at(0); Object.assign(ws0, g2.stats.ws); for (const [s, f] of plan) if (s < SECS) { await at(s); f(); } await at(SECS); };
let rec; const errors = [];
console.log(`${which} ${VW}×${VH} ${PAGE}: ${SECS} s …`);
if (which === 'gtk') {
  // WebKitGTK (the Linux desktop app's engine) in an offscreen window: tools/cam-flicker-gtk.py
  const sf = path.join(dataDir, 'page.js'); fs.writeFileSync(sf, `(${pageScript})();`);
  const py = spawn('python3', [path.join(ROOT, 'tools/cam-flicker-gtk.py'), base + PAGE, `${cName}=${cRest.join('=')}`, sf, String(SECS), '8', String(VW), String(VH)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; py.stdout.on('data', (c) => { out += c; }); py.stderr.on('data', (c) => { if (process.env.VERBOSE) process.stderr.write(c); });
  await Promise.all([runPlan(), new Promise((r) => py.once('exit', r))]);
  try { rec = JSON.parse(out.trim().split('\n').pop()); } catch { rec = { raw: out.slice(-500) }; }
} else {
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH } });
  await ctx.addCookies([{ name: cName, value: cRest.join('='), domain: '127.0.0.1', path: '/' }]);
  await ctx.addInitScript(pageScript);
  page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'warning' && /\[(ny|live)\]/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  await page.goto(base + PAGE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#cgStills [data-home-cam], #heroCam:not([hidden])').length > 0, null, { timeout: 30000 });
  await at(0);                                         // the first stills and streams settle
  await page.evaluate(() => { window.__camRec.t0 = performance.now(); });
  await runPlan();
  if (arg('shot', '')) await page.screenshot({ path: arg('shot', '') });
  rec = await page.evaluate(() => { const R = window.__camRec; return { ...R, tiles: [...R.tiles], caps: window.__camCaps }; });
}
if (!rec?.liveOff) { console.log('Ingen måling:', JSON.stringify(rec).slice(0, 400)); rec = { liveOff: [], ...rec }; }
const stallRes = stalls.map((S) => {
  const from = S.resumedAt || S.at;
  const back = Object.fromEntries(S.open.map((k) => { const t = (g2.stats.started[k] || []).find((x) => x > S.at); return [k, t ? t - from : null]; }));
  return { resume: !!S.resumedAt, deadlineMs: S.deadline, open: S.open.length, recoveredMs: back, ok: S.open.length > 0 && Object.values(back).every((ms) => ms != null && ms <= S.deadline) };
});
const restarts = Object.fromEntries(Object.entries(g2.stats.ws).map(([k, v]) => [k, v - (ws0[k] || 0)]).filter(([, v]) => v));
console.log(JSON.stringify({
  tiles: rec.tiles, blankFrames: rec.blank, liveFellBack: rec.liveOff.length, liveFellBackAt: rec.liveOff.slice(0, 12),
  imgReplaced: rec.imgGone, videoReplaced: rec.videoGone, imgSrcSwaps: rec.srcSwaps, imgSrcSwapsNotReady: rec.srcSwapNotReady, imgErrors: rec.errors,
  streamConnects: restarts, streamConnectsAll: g2.stats.ws, ...(STALL ? { stalls: stallRes, socketsOpen: g2.stats.wsOpen } : {}), pageErrors: [...errors, ...(rec.jsErrors || [])].slice(0, 5), caps: rec.caps,
}, null, 1));
await browser.close(); ha.close(); g2.close();
await new Promise((r) => { child.once('exit', r); child.kill(); });
fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
if (/Error|error/.test(log) && process.env.VERBOSE) console.log(log.slice(-2000));
if (STALL) {
  const blank = Object.values(rec.blank || {}).reduce((a, b) => a + b, 0);
  const leaked = Object.entries(g2.stats.wsOpen).filter(([, n]) => n > 1);
  const bad = [...stallRes.filter((x) => !x.ok).map((x) => `${x.resume ? 'resume' : 'silent'}: not back within ${x.deadlineMs} ms`),
    ...(blank ? [`${blank} blank frames`] : []), ...(leaked.length ? [`silent sockets left open: ${leaked.map(([k]) => k)}`] : []),
    ...(errors.length || rec.jsErrors?.length ? ['page errors'] : [])];
  console.log(bad.length ? `FEJL: ${bad.join('; ')}` : 'OK: every silent stream reconnected in time, no blank frame');
  process.exitCode = bad.length ? 1 : 0;
}
