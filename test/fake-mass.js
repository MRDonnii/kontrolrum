// A fake Music Assistant on 127.0.0.1: its WebSocket API (server info first, then the "auth" command, long lists in parts,
// events) and /info. calls = every command after login; logins = the tokens tried. users = more tokens, each a Music
// Assistant user of its own (token -> username); every command is also in byUser with the user it came from. By Claude AI.
import http from 'node:http';
import { wsAccept, listen } from './fake-cams.js';

// a 1x1 picture
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

export async function startFakeMass({ token = 'good-token', users = {}, players = [], queues = [], handlers = {} } = {}) {
  const calls = []; const logins = []; const conns = new Set(); const byUser = [];
  const fake = { token, users, players, queues, calls, byUser, logins, art: [], mute: false };
  const srv = http.createServer((req, res) => {
    if (req.url === '/info') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ server_version: '9.9.9', status: 'running', name: 'Fake', has_remote_access: false })); }
    if (req.url.startsWith('/imageproxy')) { fake.art.push(req.url); res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG); }
    res.writeHead(404); res.end();
  });
  srv.on('upgrade', (req, socket) => {
    if (req.url !== '/ws') return socket.destroy();
    let authed = false; let user = null;
    const c = wsAccept(req, socket, (txt) => {
      const m = JSON.parse(txt); const id = m.message_id;
      if (fake.mute) return;
      const reply = (result) => c.send(JSON.stringify({ message_id: id, result }));
      const error = (error_code, details) => c.send(JSON.stringify({ message_id: id, error_code, details }));
      if (m.command === 'auth') {
        logins.push(m.args?.token);
        user = m.args?.token === fake.token ? 'kontrolrum' : fake.users[m.args?.token] || null;
        if (!user) return error(21, 'Invalid or expired token');
        authed = true; return reply({ authenticated: true, user: { username: user } });
      }
      if (!authed) return error(20, 'Authentication required');
      if (m.command !== 'info') { calls.push({ command: m.command, args: m.args }); byUser.push({ command: m.command, args: m.args, user }); }
      if (handlers[m.command]) {
        // a handler may answer later (a promise), as a busy Music Assistant does
        const r = handlers[m.command](m.args, user);
        return r && typeof r.then === 'function' ? r.then((v) => { try { reply(v); } catch { /* connection gone */ } }) : reply(r);
      }
      if (m.command === 'info') return reply({ server_version: '9.9.9' });
      if (m.command === 'players/all' || m.command === 'player_queues/all') {
        const list = m.command === 'players/all' ? fake.players : fake.queues;
        if (list.length > 1) c.send(JSON.stringify({ message_id: id, result: list.slice(0, 1), partial: true }));
        return reply(list.length > 1 ? list.slice(1) : list);
      }
      if (/^(players\/cmd|player_queues)\//.test(m.command)) return reply(null);
      return error(12, `Invalid command: ${m.command}`);
    });
    if (!c) return;
    const entry = { c, socket }; conns.add(entry); c.onclose = () => conns.delete(entry);
    c.send(JSON.stringify({ server_id: 'fake', server_version: '9.9.9', schema_version: 120, base_url: fake.url }));
  });
  const port = await listen(srv);
  fake.url = `http://127.0.0.1:${port}`;
  fake.emit = (event, object_id, data) => { for (const { c } of conns) c.send(JSON.stringify({ event, object_id, data })); };
  fake.drop = () => { for (const { socket } of [...conns]) socket.destroy(); };
  fake.stop = () => new Promise((r) => { fake.drop(); srv.close(() => r()); });
  fake.start = () => new Promise((r) => srv.listen(port, '127.0.0.1', r));
  fake.close = () => { fake.drop(); srv.close(); };
  return fake;
}
