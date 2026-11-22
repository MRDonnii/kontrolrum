// Servarr form login: old versions take rememberMe=on, Sonarr 4 only a boolean (400 otherwise).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { sessionCookies, loginState, forgetSession } from '../server/formlogin.js';

function fake(mode) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
      const f = new URLSearchParams(body); seen.push(f.get('rememberMe'));
      if (mode === 'bool' && f.get('rememberMe') !== 'true') { res.writeHead(400); return res.end('{"errors":{"rememberMe":["not valid"]}}'); }
      if (f.get('password') !== 'rigtig') { res.writeHead(302, { location: '/app/login?returnUrl=/app/&loginFailed=true' }); return res.end(); }
      res.writeHead(302, { location: '/app/', 'set-cookie': 'SonarrAuth=abc; path=/app; httponly' }); res.end();
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ seen, url: `http://127.0.0.1:${srv.address().port}/app/`, close: () => srv.close() })));
}

test('Sonarr 4: 400 on "on", then logged in with a boolean', async () => {
  const f = await fake('bool');
  const svc = { id: 'sonarr-t', adapter: 'sonarr', url: f.url };
  const c = await sessionCookies(svc, { loginUser: 'u', loginPass: 'rigtig' }, true);
  assert.deepEqual(c, ['SonarrAuth=abc']);
  assert.deepEqual(f.seen, ['on', 'true']);
  forgetSession(svc.id); f.close();
});

test('older versions: "on" is enough, and a wrong password says so', async () => {
  const f = await fake('old');
  const svc = { id: 'radarr-t', adapter: 'radarr', url: f.url };
  assert.deepEqual(await sessionCookies(svc, { loginUser: 'u', loginPass: 'rigtig' }, true), ['SonarrAuth=abc']);
  assert.deepEqual(f.seen, ['on']);
  forgetSession(svc.id);
  assert.deepEqual(await sessionCookies(svc, { loginUser: 'u', loginPass: 'forkert' }, true), []);
  assert.match(loginState(svc.id).error, /tjek brugernavn og adgangskode/);
  forgetSession(svc.id); f.close();
});
