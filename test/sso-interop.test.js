// Interop: Kontrolrum's real recipes and ssoAssertion against locally running copies of the real apps (temporary folders,
// loopback only, no hardware). Skipped unless the sources are given:
//   DANTHERM_SRC=<dantherm-hch5-control> WARDEN_SRC=<kiosk-warden> node --test test/sso-interop.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { sessionCookies, forgetSession, loginState, ssoAssertion } from '../server/formlogin.js';

const { DANTHERM_SRC, WARDEN_SRC } = process.env;
const USER = 'kontrolrum';

const DANTHERM_LAUNCH = `
import os, sys
from pathlib import Path
src, folder = sys.argv[1], Path(sys.argv[2])
sys.path.insert(0, src + "/gateway")
from controller_dashboard_server import ControllerDashboardHttpServer
class Runtime:
    def snapshot(self): return {"enabled": True}
    def weather_snapshot(self): return {}
server = ControllerDashboardHttpServer("127.0.0.1", 0, {}, "Interop", None, web_root=Path(src) / "gateway/webui",
                                       history_path=folder / "history.sqlite3", controller_runtime=Runtime())
server.auth.save("${USER}", "long-interop-password", True)
server.start()
print(server.server.server_address[1], flush=True)
sys.stdin.read()
os._exit(0)
`;

const WARDEN_LAUNCH = `
import os, sys
src = sys.argv[1]
sys.path.insert(0, src + "/webui")
import server
os.makedirs(server.KIOSK_DIR, exist_ok=True)
with open(server.CONF_PATH, "w", encoding="utf-8") as handle:
    handle.write('WEBUI_USERNAME="${USER}"\\nWEBUI_PASSWORD_HASH="%s"\\n' % server.hash_password("long-interop-password"))
httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
print(httpd.server_address[1], flush=True)
httpd.serve_forever()
`;

function launch(code, args, env) {
  const child = spawn('python3', ['-c', code, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let errors = '';
  child.stderr.on('data', (c) => { errors += c; });
  return new Promise((resolve, reject) => {
    child.stdout.once('data', (c) => resolve({ child, port: Number(String(c).trim()) }));
    child.once('exit', (code2) => reject(new Error(`The app stopped (${code2}): ${errors.slice(-400)}`)));
  });
}

function call(port, method, url, { body, cookie, localAddress } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : undefined;
    const req = http.request({ host: '127.0.0.1', port, method, path: url, localAddress,
      headers: { ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...(cookie ? { cookie } : {}) } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* a page */ } resolve({ status: res.statusCode, text, json }); });
    });
    req.on('error', reject);
    req.end(data);
  });
}

function pair(cli, env) {
  const done = spawnSync('python3', [cli, 'kontrolrum-sso', USER, '--peer', '127.0.0.1'], { env, encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /^[0-9a-f]{64}$/, 'stdout holds only the key');
  return done.stdout;
}

async function checkApp({ type, aud, loginPath, port, key, isLoggedIn }) {
  const svc = { id: `interop-${type}`, name: type, url: `http://127.0.0.1:${port}/`, loginType: type };
  const cookies = await sessionCookies(svc, { loginUser: USER, ssoSecret: key }, true);
  assert.equal(cookies.length, 1, loginState(svc.id)?.error || 'no session');
  assert.equal(loginState(svc.id).ok, true);
  const cookie = cookies[0];
  assert.equal(await isLoggedIn({ cookie }), true, 'the session works from Kontrolrum');
  assert.equal(await isLoggedIn({ cookie, localAddress: '127.0.0.2' }), false, 'a copied cookie does not work from elsewhere');

  const once = ssoAssertion(key, USER, aud);
  assert.equal((await call(port, 'POST', loginPath, { body: once })).status, 200);
  const replay = await call(port, 'POST', loginPath, { body: once });
  assert.deepEqual([replay.status, replay.json?.error], [401, 'replay']);
  const wrongKey = await call(port, 'POST', loginPath, { body: ssoAssertion('e'.repeat(64), USER, aud) });
  assert.deepEqual([wrongKey.status, wrongKey.json?.error], [401, 'bad_signature']);
  const wrongApp = await call(port, 'POST', loginPath, { body: ssoAssertion(key, USER, 'spamfilter') });
  assert.deepEqual([wrongApp.status, wrongApp.json?.error], [401, 'bad_audience']);
  const stranger = await call(port, 'POST', loginPath, { body: ssoAssertion(key, USER, aud), localAddress: '127.0.0.2' });
  assert.equal(stranger.status, 404);
  forgetSession(svc.id);
}

test('Dantherm: the real recipe logs in to a running copy of the app', { skip: !DANTHERM_SRC }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kr-interop-dantherm-'));
  const env = { ...process.env, DANTHERM_WEBUI_AUTH_FILE: path.join(folder, 'webui-auth.json') };
  const { child, port } = await launch(DANTHERM_LAUNCH, [DANTHERM_SRC, folder], env);
  t.after(() => { child.removeAllListeners('exit'); child.kill('SIGKILL'); fs.rmSync(folder, { recursive: true, force: true }); });
  const key = pair(path.join(DANTHERM_SRC, 'gateway/kontrolrum_sso.py'), env);
  await checkApp({ type: 'dantherm', aud: 'dantherm', loginPath: '/api/auth/kontrolrum', port, key,
    isLoggedIn: async (o) => (await call(port, 'GET', '/api/auth/status', o)).json?.authenticated === true });
});

test('Kiosk Warden: the real recipe logs in to a running copy of the app', { skip: !WARDEN_SRC }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kr-interop-warden-'));
  const env = { ...process.env, HOME: home };
  const { child, port } = await launch(WARDEN_LAUNCH, [WARDEN_SRC], env);
  t.after(() => { child.removeAllListeners('exit'); child.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true }); });
  const key = pair(path.join(WARDEN_SRC, 'webui/kontrolrum_sso.py'), env);
  await checkApp({ type: 'warden', aud: 'kioskwarden', loginPath: '/login/kontrolrum', port, key,
    isLoggedIn: async (o) => { const r = await call(port, 'GET', '/settings', o); return r.status === 200 && r.text.includes('warden-csrf'); } });
});
