// Starts a throw-away Kontrolrum (temp DATA_DIR, the seed catalogue without probes/adapters, no Home Assistant) for the
// dock mockups. Writes {base, cookie} to /tmp/kr-dock-serve.json and keeps running until killed. Never leaves 127.0.0.1.
//   node docs/dock-skitser/serve.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// KR_ROOT: another checkout, e.g. the code before the redesign for the "foer" shots
const ROOT = process.env.KR_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 18000 + Math.floor(Math.random() * 1000);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kr-dock-'));
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'seed/services.json'), 'utf8'))
  .map(({ adapter, apiUrl, probeUrl, ...s }) => ({ ...s, probe: 'none' }));
// one pinned app (navLink), as at home: FleetDeck "PC" beside the words
seed.push({ id: 'fleetdeck', name: 'FleetDeck', navLabel: 'PC', group: 'server', url: 'http://127.0.0.1:9/', icon: 'fleetdeck.svg', navLink: true, embed: true, probe: 'none' });
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify(seed));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: 'http://127.0.0.1:9' } }));
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${PORT + 1}-${PORT + 2}`, EXTRA_PORTS: '', FRAME_ORIGINS: '' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
const r = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'anna', password: 'hemmelig1', name: 'Anna Hansen' }) });
const cookie = r.headers.get('set-cookie').split(';')[0];
fs.writeFileSync('/tmp/kr-dock-serve.json', JSON.stringify({ base, cookie, dataDir }));
console.log(base);
const stop = () => { child.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
setInterval(() => {}, 1 << 30);
