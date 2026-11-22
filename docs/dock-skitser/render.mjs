// Renders the dock as it is today ("foer") or one option (A|B|C) on every device, browser + app mode, dark + light.
//   node docs/dock-skitser/serve.mjs &         (the throw-away Kontrolrum)
//   node docs/dock-skitser/render.mjs <out-dir> foer|A|B|C [--sheet] [--only=15]
// Output: <out>/dock-<opt>-<device>-<browser|app>-<dark|light>.png (+ -ark.png with the overflow sheet open), and
// <out>/dock-<opt>-maal.json: the dock's measurements per shot (tabs, label cut-off, distance from the bottom edge).
import fs from 'node:fs';
import { launch, open, measure, DEVICES } from './harness.mjs';
const [out = '/tmp/dock', opt = 'foer'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
const themes = (process.argv.find((a) => a.startsWith('--themes='))?.slice(9) || 'dark,light').split(',');
const sheet = process.argv.includes('--sheet');
fs.mkdirSync(out, { recursive: true });
const variant = ['foer', 'ny', 'B'].includes(opt) ? null : (await import(`./${opt}.js`)).variant;   // B = the built 1.77 dock
const b = await launch();
const facts = {};
for (const [dev, d] of Object.entries(DEVICES)) {
  if (only ? !only.split(',').includes(d.key) : d.extra) continue;
  for (const mode of ['browser', 'app']) for (const theme of themes) {
    const { ctx, page, errors } = await open(b, dev, { mode, theme, variant });
    const name = `dock-${opt}-${d.key}-${mode}-${theme}`;
    await page.screenshot({ path: `${out}/${name}.png` });
    if (theme === themes[0]) facts[`${d.key}-${mode}`] = await measure(page);
    if (sheet && theme === themes[0]) {
      const more = variant?.more || '#tabBar [data-nav=mere]:not([hidden]), #tabBar .cg-tab-mere';
      const el = page.locator(more).locator('visible=true').first();
      if (await el.count()) { await el.click(); await page.waitForTimeout(700); await page.screenshot({ path: `${out}/${name}-ark.png` }); }
    }
    if (errors.length) console.log(name, 'ERR', errors.join(' | '));
    await ctx.close();
  }
}
fs.writeFileSync(`${out}/dock-${opt}-maal.json`, JSON.stringify(facts, null, 1));
await b.close();
console.log('ok', Object.keys(facts).length, 'devices×modes');
