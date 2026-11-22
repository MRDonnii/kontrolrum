// A fake Home Assistant (WebSocket API: auth, get_states, subscribe_entities) with UniFi Protect cameras, and a fake go2rtc
// (/api/streams, /api/frame.jpeg, /api/ws MSE) – for the camera tests and tools/cam-flicker-check.mjs. Only 127.0.0.1, no
// real network. The frames are whatever JPEGs the caller gives (frames()), the MSE "video" is a few bytes of nonsense
// (the browser check replaces MediaSource with a stand-in that counts the appends).
import http from 'node:http';
import crypto from 'node:crypto';

// ---------- a minimal WebSocket server (RFC 6455: text and binary frames, client masking, close) ----------
export function wsAccept(req, socket, onMessage) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return null; }
  const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`);
  const conn = {
    open: true,
    send(data) {
      if (!conn.open) return;
      const bin = Buffer.isBuffer(data); const body = bin ? data : Buffer.from(String(data));
      const n = body.length; let head;
      if (n < 126) head = Buffer.from([bin ? 0x82 : 0x81, n]);
      else if (n < 65536) { head = Buffer.alloc(4); head[0] = bin ? 0x82 : 0x81; head[1] = 126; head.writeUInt16BE(n, 2); }
      else { head = Buffer.alloc(10); head[0] = bin ? 0x82 : 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
      socket.write(Buffer.concat([head, body]));
    },
    close() { if (!conn.open) return; conn.open = false; try { socket.end(Buffer.from([0x88, 0])); } catch { /* gone */ } setTimeout(() => socket.destroy(), 50); },
    onclose: null,
  };
  let buf = Buffer.alloc(0);
  socket.on('data', (c) => {
    buf = Buffer.concat([buf, c]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 0x0f; let len = buf[1] & 0x7f; let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const masked = buf[1] & 0x80; const mask = masked ? buf.subarray(off, off + 4) : null; if (masked) off += 4;
      if (buf.length < off + len) return;
      const body = Buffer.from(buf.subarray(off, off + len)); buf = buf.subarray(off + len);
      if (mask) for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3];
      if (op === 8) { conn.close(); return; }
      if (op === 9) { socket.write(Buffer.from([0x8a, 0])); continue; }
      if (op === 1 || op === 2) onMessage(op === 1 ? body.toString() : body);
    }
  });
  const gone = () => { if (conn.open) conn.open = false; conn.onclose?.(); conn.onclose = null; };
  socket.on('close', gone); socket.on('error', gone);
  return conn;
}
export const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

// ---------- fake Home Assistant ----------
// cams: [{ base, name }]. ha.set(id, s) changes one state (a compressed "c" event, like HA's subscribe_entities).
// opts (the widget tests): extra { id: { s, a } } states; registry { areas, devices, entities, floors }; template(tpl) → the
// object /api/template answers (REST, JSON); onService(msg) → a state change { id: newState } or nothing. ha.calls = every
// call_service message.
export async function startFakeHa(cams, opts = {}) {
  const now = () => Date.now() / 1000;
  const states = new Map();
  for (const c of cams) {
    states.set(`camera.${c.base}_medium_resolution_channel`, { s: 'idle', a: { friendly_name: `${c.name} - Medium`, entity_picture: `/api/camera_proxy/camera.${c.base}_medium_resolution_channel?token=x` }, lc: now() });
    states.set(`camera.${c.base}_high_resolution_channel`, { s: 'idle', a: { friendly_name: `${c.name} - High` }, lc: now() });
    for (const k of ['motion', 'person_detected', 'vehicle_detected', 'animal_detected']) states.set(`binary_sensor.${c.base}_${k}`, { s: 'off', a: { friendly_name: `${c.name} ${k}` }, lc: now() - 3600 });
  }
  for (const [id, x] of Object.entries(opts.extra || {})) states.set(id, { s: x.s, a: x.a || {}, lc: now() });
  const clients = new Set();
  const calls = [];
  const srv = http.createServer((req, res) => {
    if (req.url === '/api/template' && req.method === 'POST' && opts.template) {
      let body = ''; req.on('data', (c) => { body += c; });
      req.on('end', () => {
        let tpl = ''; try { tpl = JSON.parse(body).template; } catch { /* bad */ }
        const out = opts.template(tpl, states);
        res.writeHead(200, { 'content-type': 'text/plain' }); res.end(typeof out === 'string' ? out : JSON.stringify(out ?? {}));
      });
      return;
    }
    // the HA snapshot fallback (camera_proxy): a tiny grey JPEG is not needed – 404 makes /api/cam answer 404 too
    res.writeHead(404); res.end();
  });
  const push = (id) => {
    const cur = states.get(id);
    for (const { c, sub } of clients) if (sub.id != null) c.send(JSON.stringify({ id: sub.id, type: 'event', event: { c: { [id]: { '+': { s: cur.s, lc: cur.lc } } } } }));
  };
  srv.on('upgrade', (req, socket) => {
    if (!req.url.startsWith('/api/websocket')) { socket.destroy(); return; }
    const sub = { id: null };
    const c = wsAccept(req, socket, (txt) => {
      let m; try { m = JSON.parse(txt); } catch { return; }
      const ok = (result = null) => c.send(JSON.stringify({ id: m.id, type: 'result', success: true, result }));
      if (m.type === 'auth') return c.send(JSON.stringify({ type: 'auth_ok', ha_version: '2026.11.0' }));
      if (m.type === 'ping') return c.send(JSON.stringify({ id: m.id, type: 'pong' }));
      if (m.type === 'get_states') return ok([...states].map(([id, s]) => ({ entity_id: id, state: s.s, attributes: s.a, last_changed: new Date(s.lc * 1000).toISOString() })));
      if (m.type === 'config/entity_registry/list_for_display') return ok({ entities: opts.registry?.entities || [] });
      if (opts.onWs) { const r = opts.onWs(m); if (r !== undefined) return ok(r); }
      if (m.type === 'config/area_registry/list') return ok(opts.registry?.areas || []);
      if (m.type === 'config/device_registry/list') return ok(opts.registry?.devices || []);
      if (m.type === 'config/floor_registry/list') return ok(opts.registry?.floors || []);
      if (m.type === 'call_service') {
        calls.push(m);
        const ch = opts.onService?.(m, states) || {};
        ok({ context: { id: 'x' } });
        for (const [id, s] of Object.entries(ch)) { const cur = states.get(id); if (cur) { cur.s = s; cur.lc = now(); push(id); } }
        return;
      }
      if (m.type === 'subscribe_entities') {
        sub.id = m.id; ok();
        const a = {}; for (const id of m.entity_ids || []) if (states.has(id)) a[id] = states.get(id);
        return c.send(JSON.stringify({ id: m.id, type: 'event', event: { a } }));
      }
      return ok();
    });
    if (!c) return;
    c.send(JSON.stringify({ type: 'auth_required', ha_version: '2026.11.0' }));
    const cl = { c, sub }; clients.add(cl); c.onclose = () => clients.delete(cl);
  });
  const port = await listen(srv);
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    set(id, s) {
      const cur = states.get(id); if (!cur) return;
      cur.s = s; cur.lc = now();
      for (const { c, sub } of clients) if (sub.id != null) c.send(JSON.stringify({ id: sub.id, type: 'event', event: { c: { [id]: { '+': { s, lc: cur.lc } } } } }));
    },
    close: () => { for (const { c } of clients) c.close(); srv.close(); },
  };
}

// ---------- fake go2rtc ----------
// frames: () => Buffer (a JPEG) per call. opts.frameDelay(src) -> ms before answering a frame (0 = at once; -1 = 500).
// opts.dropEvery: ms after which a live stream is closed by "go2rtc" (a Protect RTSPS hiccup), 0 = never.
// stall(): every open live stream stops sending but keeps its socket open (a silent, half-dead connection after sleep or a
// network change); stats.started[src] = the times (ms) a stream began sending media.
export async function startFakeGo2rtc(cams, frames, opts = {}) {
  const stats = { frames: 0, frameErrors: 0, ws: {}, wsOpen: {}, started: {} }; const conns = new Set();
  const names = {}; for (const c of cams) { names[c.base] = {}; names[`${c.base}_sub`] = {}; }
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/streams') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(names)); }
    if (u.pathname === '/api/frame.jpeg') {
      const src = u.searchParams.get('src') || '';
      if (!names[src]) { res.writeHead(404); return res.end(); }
      const d = opts.frameDelay?.(src) ?? 0;
      if (d < 0) { stats.frameErrors++; res.writeHead(500); return res.end(); }
      return setTimeout(() => { stats.frames++; res.writeHead(200, { 'content-type': 'image/jpeg' }); res.end(frames(src)); }, d);
    }
    // HLS like go2rtc: a master playlist with a relative address, then the media playlist and its segments
    if (u.pathname === '/api/stream.m3u8' && names[u.searchParams.get('src')]) { stats.hls = u.searchParams.get('src'); res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' }); return res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=192000\nhls/playlist.m3u8?id=abc\n'); }
    if (u.pathname === '/api/hls/playlist.m3u8' && u.searchParams.get('id') === 'abc') { res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' }); return res.end('#EXTM3U\n#EXT-X-MAP:URI="init.mp4?id=abc"\nsegment.m4s?id=abc&n=1\n'); }
    if (u.pathname === '/api/hls/segment.m4s' && u.searchParams.get('id') === 'abc') { res.writeHead(200, { 'content-type': 'video/iso.segment' }); return res.end(Buffer.from('segment')); }
    res.writeHead(404); res.end();
  });
  srv.on('upgrade', (req, socket) => {
    const u = new URL(req.url, 'http://x');
    const src = u.searchParams.get('src') || '';
    if (u.pathname !== '/api/ws' || !names[src]) { socket.destroy(); return; }
    let t = null; let drop = null;
    const c = wsAccept(req, socket, (txt) => {
      let m; try { m = JSON.parse(txt); } catch { return; }
      if (m.type !== 'mse' || t) return;
      c.send(JSON.stringify({ type: 'mse', value: 'video/mp4; codecs="avc1.640029"' }));
      (stats.started[src] ||= []).push(Date.now());
      let n = 0; t = setInterval(() => c.send(Buffer.from([0, 0, 0, 8, 0x6d, 0x6f, 0x6f, n++ & 0xff])), 200);
      c.stall = () => { clearInterval(t); clearTimeout(drop); };
      if (opts.dropEvery) drop = setTimeout(() => c.close(), opts.dropEvery);
    });
    if (!c) return;
    stats.ws[src] = (stats.ws[src] || 0) + 1; stats.wsOpen[src] = (stats.wsOpen[src] || 0) + 1; conns.add(c);
    c.onclose = () => { clearInterval(t); clearTimeout(drop); stats.wsOpen[src]--; conns.delete(c); };
  });
  const port = await listen(srv);
  // drop(): every live stream is closed at once (go2rtc lost the camera for a moment)
  return { url: `http://127.0.0.1:${port}`, stats, drop: () => { for (const c of [...conns]) c.close(); }, stall: () => { for (const c of conns) c.stall?.(); }, close: () => { for (const c of [...conns]) c.close(); srv.close(); } };
}
