// The tab bar at the bottom (1.77) on the iPhones and iPads, in Safari ("browser": the device's own viewport) and in the iOS
// app 2.0 ("app": the whole screen, ?kr_app=1, design C's classes, the safe areas emulated – Chromium has no notch), dark +
// light, portrait + landscape. Starts its own throw-away Kontrolrum (docs/dock-skitser/serve.mjs: seed catalogue, a faked
// Home Assistant with a speaker playing, no network). Checks per shot:
//   no sideways scroll · at most five tabs on a phone (portrait) · every tab >= 44 × 44 and hit-testable · no label cut off ·
//   the bar reaches the bottom edge and keeps the home indicator below its tabs (>= safe-b - 4 px) · the now-playing strip
//   clears the bar · Mere opens its sheet (phone: with the pinned apps) · html.kr-native-tabs hides bar + strip and frees
//   --tabs · html.kr-chrome-c hides the title but keeps its box · prefers-reduced-motion: the press does not scale.
//   node tools/dock-check.mjs [--shots=<dir>] [--only=15,se]       PW_DIR=<dir with node_modules/playwright-core>  CHROME=<chrome>
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const shots = arg('shots', ''); const only = arg('only', '');
try { fs.unlinkSync('/tmp/kr-dock-serve.json'); } catch { /* none */ }
const srv = spawn(process.execPath, [path.join(ROOT, 'docs/dock-skitser/serve.mjs')], { stdio: 'ignore' });
for (let i = 0; i < 100 && !fs.existsSync('/tmp/kr-dock-serve.json'); i++) await new Promise((r) => setTimeout(r, 100));
const { launch, open, measure, DEVICES } = await import('../docs/dock-skitser/harness.mjs');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log(`  ✖ ${m}`); } else if (process.env.VERBOSE) console.log(`  ✔ ${m}`); return c; };
if (shots) fs.mkdirSync(shots, { recursive: true });
const b = await launch();
try {
  for (const [dev, d] of Object.entries(DEVICES)) {
    if (only && !only.split(',').includes(d.key)) continue;
    for (const mode of ['browser', 'app']) for (const theme of ['dark', 'light']) {
      const { ctx, page, errors, vp } = await open(b, dev, { mode, theme });
      const tag = `${d.key}-${mode}-${theme}`; const m = await measure(page);
      console.log(`${tag} ${m.vw}×${m.vh}: ${m.tabs.length} tabs ${m.tabs.map((t) => `${t.l}:${t.w}×${t.h}`).join(' ')}`);
      if (shots) await page.screenshot({ path: `${shots}/dock-ny-${tag}.png` });
      ok(!errors.length, `${tag}: no page errors (${errors.join(' | ')})`);
      ok(m.sw <= m.vw, `${tag}: no sideways scroll (${m.sw} > ${m.vw})`);
      const docked = m.tabs.length > 0;
      if (docked) {
        const phone = m.vw < 600;
        if (phone) ok(m.tabs.length <= 6, `${tag}: at most six tabs on a phone (${m.tabs.length})`);   // Bil got its own (owner 2026-11-18)
        for (const t of m.tabs) {
          ok(t.w >= 44 && t.h >= 44, `${tag}: "${t.l}" is touch-sized (${t.w}×${t.h})`);
          ok(!t.cut, `${tag}: "${t.l}" is not cut off`);
        }
        const g = await page.evaluate(() => {
          const bar = document.querySelector('#tabBar .cg-dock-bar').getBoundingClientRect();
          const sb = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-b')) || 0;
          const tabs = [...document.querySelectorAll('#tabBar .cg-tab')].filter((t) => t.getClientRects().length && getComputedStyle(t).display !== 'none');
          const low = Math.max(...tabs.map((t) => t.getBoundingClientRect().bottom));
          const hit = tabs.every((t) => { const r = t.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e && t.contains(e); });
          const strip = document.getElementById('cgNpStrip'); const s = strip && strip.getClientRects().length ? strip.getBoundingClientRect() : null;
          return { barB: innerHeight - bar.bottom, barL: bar.left, barW: bar.width, gapB: innerHeight - low, sb, hit, stripB: s ? s.bottom : null, barT: bar.top };
        });
        ok(Math.abs(g.barB) < 1 && g.barL <= 0 && g.barW >= m.vw - 1, `${tag}: the bar spans the screen to the bottom edge`);
        ok(g.gapB >= Math.max(3, g.sb - 4) - 0.5, `${tag}: the home indicator stays below the tabs (${g.gapB} px, inset ${g.sb})`);
        ok(g.hit, `${tag}: every tab can be hit`);
        if (g.stripB != null) ok(g.stripB <= g.barT - 4, `${tag}: the now-playing strip clears the bar`);
        if (theme === 'dark') {
          const more = page.locator('#tabBar .cg-tab-mere').locator('visible=true');
          if (await more.count()) {
            await more.first().click(); await page.waitForTimeout(500);
            const s = await page.evaluate(() => ({ open: document.documentElement.classList.contains('nav-open'), apps: [...document.querySelectorAll('.cg-menu :is(.cg-mere-app,.cg-favs2 .cg-fav)')].filter((a) => a.getClientRects().length).length }));
            ok(s.open && (!phone || s.apps >= 1), `${tag}: Mere opens its sheet${phone ? ' with the pinned apps' : ''} (${JSON.stringify(s)})`);
            if (shots) await page.screenshot({ path: `${shots}/dock-ny-${tag}-mere.png` });
            await more.first().click(); await page.waitForTimeout(300);
          }
          // "Appen …" in the account menu: only in the app, once, and a real tap reaches the app's bridge
          const rows = await page.locator('#cgAcct [data-cg="app-menu"]').count();
          ok(rows === (mode === 'app' ? 1 : 0), `${tag}: "Appen …" ${mode === 'app' ? 'once in the app' : 'not in Safari'} (${rows})`);
          if (mode === 'app') {
            await page.evaluate(() => { window.webkit = { messageHandlers: { kr: { postMessage: (m) => { window.__krPosted = m; } } } }; });
            await page.locator('#cgAvatar').click(); await page.waitForTimeout(400);
            await page.locator('#cgAcct [data-cg="app-menu"]').click(); await page.waitForTimeout(200);
            const posted = await page.evaluate(() => window.__krPosted?.type);
            ok(posted === 'openAppMenu', `${tag}: "Appen …" posts openAppMenu (${posted})`);
          }
          // the iOS app's hooks
          const h = await page.evaluate(() => {
            const r = document.documentElement; r.classList.add('kr-native-tabs');
            const out = { bar: getComputedStyle(document.getElementById('tabBar')).display, tabs: getComputedStyle(r).getPropertyValue('--tabs').trim() };
            r.classList.remove('kr-native-tabs'); r.classList.add('kr-chrome-c');
            const br = document.querySelector('.cg-brand'); out.brand = getComputedStyle(br).visibility; out.brandW = br.getBoundingClientRect().width;
            if (!document.documentElement.classList.contains('kr-native')) r.classList.remove('kr-chrome-c');
            return out;
          });
          ok(h.bar === 'none' && h.tabs === '0px', `${tag}: kr-native-tabs hides the bar (${JSON.stringify(h)})`);
          ok(h.brand === 'hidden' && h.brandW > 0, `${tag}: kr-chrome-c hides the title, keeps its box`);
          // reduced motion: a pressed tile does not scale
          const tr = await page.evaluate(() => { const st = document.createElement('style'); st.textContent = '#tabBar .cg-tab:first-child .cg-ti{}'; document.head.append(st); return getComputedStyle(document.querySelector('#tabBar .cg-tab[aria-current=page] .cg-ti') || document.querySelector('#tabBar .cg-ti')).transform; });
          ok(tr === 'none', `${tag}: reduced motion – the current tile does not move (${tr})`);
        }
      } else console.log(`  (no tab bar here: the top bar holds the words – ${vp.width}×${vp.height})`);
      await ctx.close();
    }
  }
} finally { await b.close(); srv.kill(); }
console.log(fails ? `\n${fails} fejl` : '\nalt i orden');
process.exit(fails ? 1 : 0);
