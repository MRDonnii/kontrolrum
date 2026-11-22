// A fake Home Assistant for Styring (1.74.0): the registries (areas, entities), the states of test/fixtures/styring-home.js, the
// REST template endpoint for the two templates Styring and Forlad huset use (server/home.js STATE_TPL, extras.leave), and
// call_service – every call is recorded (ha.calls) and applied to the states, so the next GET /api/x/home shows it, the way the
// real HA would. ha.set(id, patch) changes a state from outside (a lamp switched at the wall). Only 127.0.0.1.
import http from 'node:http';
import { wsAccept, listen } from './fake-cams.js';
import { HOME, EXTRA } from './fixtures/styring-home.js';

export async function startFakeStyringHa(home = HOME, extra = EXTRA) {
  const areas = home.floors.flatMap((f) => f.areas);
  const states = new Map();        // id -> { s, a: attributes, area }
  for (const a of areas) {
    for (const e of a.entities) {
      const d = e.id.split('.')[0];
      const attrs = { friendly_name: e.name };
      if (d === 'light') {
        const modes = e.ct && e.col ? ['color_temp', 'hs'] : e.ct ? ['color_temp'] : e.col ? ['hs'] : e.dim ? ['brightness'] : ['onoff'];
        attrs.supported_color_modes = modes;
        if (e.s === 'on' && e.b != null) attrs.brightness = Math.round((e.b / 100) * 255);
        if (e.ct) { attrs.min_color_temp_kelvin = e.ct[0]; attrs.max_color_temp_kelvin = e.ct[1]; if (e.k) attrs.color_temp_kelvin = e.k; }
      }
      if (d === 'cover') { attrs.current_position = e.pos ?? null; attrs.supported_features = 15; }
      states.set(e.id, { s: e.s, a: attrs, area: a.id });
    }
  }
  for (const x of extra) states.set(x.id, { s: x.s, a: { friendly_name: x.name, device_class: x.dc }, area: x.area });
  const calls = []; const clients = new Set();
  const push = (id) => {
    const cur = states.get(id); if (!cur) return;
    for (const { c, sub } of clients) if (sub.id != null) c.send(JSON.stringify({ id: sub.id, type: 'event', event: { c: { [id]: { '+': { s: cur.s, a: cur.a } } } } }));
  };
  const apply = (domain, service, ids, data = {}) => {
    for (const id of ids) {
      const e = states.get(id); if (!e || e.s === 'unavailable') continue;   // like HA: a device that is gone does not answer
      if (['light', 'switch', 'fan'].includes(domain)) {
        if (service === 'toggle') e.s = e.s === 'on' ? 'off' : 'on';
        if (service === 'turn_on') e.s = 'on';
        if (service === 'turn_off') e.s = 'off';
        if (domain === 'light' && e.s === 'on' && data.brightness_pct != null) e.a.brightness = Math.round((data.brightness_pct / 100) * 255);
        if (domain === 'light' && e.s === 'on' && e.a.brightness == null && e.a.supported_color_modes?.[0] !== 'onoff') e.a.brightness = 255;
        if (data.color_temp_kelvin != null) e.a.color_temp_kelvin = data.color_temp_kelvin;
        if (data.hs_color) e.a.hs_color = data.hs_color;
        if (e.s === 'off') delete e.a.brightness;
      }
      if (domain === 'lock') e.s = service === 'lock' ? 'locked' : 'unlocked';
      if (domain === 'cover') {
        if (service === 'open_cover') { e.s = 'open'; e.a.current_position = 100; }
        if (service === 'close_cover') { e.s = 'closed'; e.a.current_position = 0; }
        if (service === 'set_cover_position') { e.a.current_position = data.position; e.s = data.position > 0 ? 'open' : 'closed'; }
      }
      if (domain === 'vacuum') e.s = service === 'start' ? 'cleaning' : 'returning';
      if (domain === 'media_player' && service === 'turn_off') e.s = 'off';
      push(id);
    }
  };
  // the two templates, answered from the states (the fake does not run Jinja)
  const template = (tpl) => {
    if (tpl.includes("'dim':")) {                       // server/home.js STATE_TPL
      const ids = JSON.parse(/for i in (\[[^\]]*\])/.exec(tpl)[1]);
      const out = {};
      for (const id of ids) {
        const e = states.get(id); if (!e) continue; const a = e.a; const modes = a.supported_color_modes || [];
        out[id] = { s: e.s, n: a.friendly_name, b: a.brightness ?? null, dim: modes.some((x) => x !== 'onoff'), pos: a.current_position ?? null, sf: a.supported_features || 0, dc: a.device_class || null, m: Array.isArray(a.entity_id) ? a.entity_id : null,
          ct: modes.includes('color_temp') ? [a.min_color_temp_kelvin, a.max_color_temp_kelvin] : null, col: modes.some((x) => ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(x)), k: a.color_temp_kelvin ?? null, hs: a.hs_color ?? null };
      }
      return out;
    }
    if (tpl.includes('ns.locks') && tpl.includes('states.media_player')) {   // server/extras.js leave()
      const name = (a) => areas.find((x) => x.id === a)?.name || null;
      const list = (pick) => [...states].filter(([id, e]) => pick(id, e)).map(([id, e]) => ({ id, name: e.a.friendly_name, area: name(e.area) }));
      return {
        open: list((id, e) => id.startsWith('binary_sensor.') && e.s === 'on' && ['door', 'window', 'garage_door', 'opening'].includes(e.a.device_class)).map((x) => ({ ...x, since: Math.floor(Date.now() / 1000) - 600 })),
        locks: list((id, e) => id.startsWith('lock.') && ['unlocked', 'open', 'opening', 'jammed', 'unlocking'].includes(e.s)),
        lights: list((id, e) => id.startsWith('light.') && e.s === 'on' && !e.a.entity_id && areas.find((x) => x.id === e.area)?.name !== 'Lys grupper'),
        covers: list((id, e) => id.startsWith('cover.') && ['open', 'opening'].includes(e.s) && ['garage', 'gate', 'door'].includes(e.a.device_class)),
        tvs: list((id, e) => id.startsWith('media_player.') && ['on', 'playing', 'paused'].includes(e.s) && e.a.device_class === 'tv'),
        alarm: null,
      };
    }
    return {};
  };
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url.startsWith('/api/template')) {
        let tpl = ''; try { tpl = JSON.parse(body).template || ''; } catch { /* empty */ }
        res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(JSON.stringify(template(tpl)));
      }
      res.writeHead(404); res.end();
    });
  });
  srv.on('upgrade', (req, socket) => {
    if (!req.url.startsWith('/api/websocket')) { socket.destroy(); return; }
    const sub = { id: null };
    const c = wsAccept(req, socket, (txt) => {
      let m; try { m = JSON.parse(txt); } catch { return; }
      const ok = (result = null) => c.send(JSON.stringify({ id: m.id, type: 'result', success: true, result }));
      if (m.type === 'auth') return c.send(JSON.stringify({ type: 'auth_ok', ha_version: '2026.11.0' }));
      if (m.type === 'ping') return c.send(JSON.stringify({ id: m.id, type: 'pong' }));
      if (m.type === 'get_states') return ok([...states].map(([id, e]) => ({ entity_id: id, state: e.s, attributes: e.a, last_changed: new Date().toISOString() })));
      if (m.type === 'config/floor_registry/list') return ok([]);
      if (m.type === 'config/area_registry/list') return ok(areas.map((a) => ({ area_id: a.id, name: a.name, floor_id: null })));
      if (m.type === 'config/device_registry/list') return ok([]);
      if (m.type === 'config/entity_registry/list_for_display') return ok({ entities: [...states].map(([id, e]) => ({ ei: id, ai: e.area })) });
      if (m.type === 'subscribe_entities') {
        sub.id = m.id; ok();
        const a = {}; for (const id of m.entity_ids || []) { const e = states.get(id); if (e) a[id] = { s: e.s, a: e.a }; }
        return c.send(JSON.stringify({ id: m.id, type: 'event', event: { a } }));
      }
      if (m.type === 'call_service') {
        const ids = [].concat(m.target?.entity_id || m.service_data?.entity_id || []);
        calls.push({ domain: m.domain, service: m.service, ids, data: m.service_data || {}, at: Date.now() });
        apply(m.domain, m.service, ids, m.service_data || {});
        return ok({ context: { id: 'x' } });
      }
      return ok();
    });
    if (!c) return;
    c.send(JSON.stringify({ type: 'auth_required', ha_version: '2026.11.0' }));
    const cl = { c, sub }; clients.add(cl); c.onclose = () => clients.delete(cl);
  });
  const port = await listen(srv);
  return {
    url: `http://127.0.0.1:${port}`, calls, states,
    set(id, patch) { const e = states.get(id); if (!e) return; if (patch.s != null) e.s = patch.s; Object.assign(e.a, patch.a || {}); push(id); },
    close: () => { for (const { c } of clients) c.close(); srv.close(); },
  };
}
