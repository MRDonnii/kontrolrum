// Static files: an unchanged file answers 304 to its ETag, and text goes gzip-compressed (the whole /ny/ app was fetched again
// on every load before 1.98.2).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
let PORT = 0;
for (let i = 0; i < 50 && !PORT; i++) { const p = 20000 + Math.floor(Math.random() * 30000); if (await free(p) && await free(p + 1)) PORT = p; }
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-static-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), '[]');
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${PORT + 1}-${PORT + 1}`, EXTRA_PORTS: '' }, stdio: 'ignore' });
test.after(async () => {
  // wait until the server has really stopped (it may still be writing to DATA_DIR), then clean up
  const gone = child.exitCode !== null ? null : new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM'); await gone;
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }

const get = (p, headers = {}) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p, headers }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  }).on('error', reject);
});

test('an unchanged file answers 304 to its ETag, and a changed tag gets the file', async () => {
  const first = await get('/ny/');
  assert.equal(first.status, 200);
  assert.match(first.headers.etag, /^W\/"/);
  assert.equal(first.headers['cache-control'], 'no-cache');
  const again = await get('/ny/', { 'if-none-match': first.headers.etag });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);
  const other = await get('/ny/', { 'if-none-match': 'W/"forkert"' });
  assert.equal(other.status, 200);
});

test('text goes gzip-compressed to a browser that asks for it, and plain to one that does not', async () => {
  const plain = await get('/app.js');
  assert.equal(plain.headers['content-encoding'], undefined);
  const zipped = await get('/app.js', { 'accept-encoding': 'gzip, deflate, br' });
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(zipped.headers.vary, 'accept-encoding');
  assert.ok(zipped.body.length < plain.body.length / 2, `${zipped.body.length} of ${plain.body.length}`);
  assert.deepEqual(zlib.gunzipSync(zipped.body), plain.body);
  const cached = await get('/app.js', { 'accept-encoding': 'gzip' });
  assert.deepEqual(cached.body, zipped.body);
  const image = await get('/icon-192.png', { 'accept-encoding': 'gzip' });
  assert.equal(image.headers['content-encoding'], undefined);
});
