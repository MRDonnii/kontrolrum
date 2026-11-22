// Screenshot-harness: node tools/shot.mjs <url> <out-prefix> [WxH ...] [--click=selector] [--theme=light]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW_CORE || '/tmp/repo/frontend-v2/node_modules/playwright-core');
const args = process.argv.slice(2);
const [url, out] = args;
const sizes = args.filter((a) => /^\d+x\d+$/.test(a));
const click = args.find((a) => a.startsWith('--click='))?.slice(8);
const theme = args.find((a) => a.startsWith('--theme='))?.slice(8);
const full = args.includes('--full');
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const s of sizes.length ? sizes : ['1600x1000']) {
  const [w, h] = s.split('x').map(Number);
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  if (theme) await page.addInitScript((t) => localStorage.setItem('kr-theme', t), theme);
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  if (click) { await page.click(click); await page.waitForTimeout(900); }
  await page.screenshot({ path: `${out}-${s}.png`, fullPage: full });
  console.log(`${out}-${s}.png`, errors.length ? `ERRORS: ${errors.join(' | ')}` : 'no console errors');
  await page.close();
}
await browser.close();
