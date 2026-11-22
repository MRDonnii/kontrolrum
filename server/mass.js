// A direct connection to Music Assistant's WebSocket API (ws://<server>/ws), without Home Assistant in between:
// login with a long-lived token, the live players and queues from its events, every call time-limited, and a new
// connection with growing pauses when it is lost. Music Assistant runs its nightly image here, so nothing is assumed
// about fields beyond the few that are read, and a command it doesn't know is an ordinary error.
// The token is only ever sent in the login message on this connection; it is never logged or kept in an error text.
// The connection counts as alive while Music Assistant sends anything (it sends events all the time while music plays);
// only a silent connection is asked, and it is given up after two unanswered questions, so one slow answer from a busy
// Music Assistant no longer cuts every call in progress. Connects, losses and slow answers are logged (command names only).
// By Claude AI.
import { EventEmitter } from 'node:events';

// What the settings say about the connection.
export const STATUS_TEXT = {
  off: 'Ikke sat op – musikken går gennem Home Assistant',
  connecting: 'Forbinder …',
  connected: 'Forbundet direkte – musikken går uden om Home Assistant',
  refused: 'Tokenet blev afvist – musikken går gennem Home Assistant',
  unreachable: 'Kan ikke nå Music Assistant – musikken går gennem Home Assistant',
};

const isObjLike = (v) => v && typeof v === 'object' && !Array.isArray(v);
const fail = (message, status = 502) => Object.assign(new Error(message), { status });

export class MassClient extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.opts = { minDelay: 1000, maxDelay: 60_000, refusedDelay: 5 * 60_000, loginMs: 10_000, callMs: 15_000, pingMs: 30_000, pingWaitMs: 20_000, slowMs: 10_000, label: 'Music Assistant', ...opts };
    this.url = null; this.token = null;
    this.players = new Map(); this.queues = new Map();
    this.state = 'off'; // off | connecting | connected | refused | unreachable
    this.version = null; this.baseUrl = null; this.user = null; // the Music Assistant user the token belongs to (its name only)
    this.gen = 0; this.seq = 0; this.ws = null;
    this.pending = new Map(); this.delay = this.opts.minDelay;
    this.waiters = [];
    this.lastSeen = 0; this.missed = 0; this.lostAt = 0; this.lostReason = '';
  }

  get connected() { return this.state === 'connected'; }

  // For the administrator's settings; never holds the token.
  publicStatus() {
    return { state: this.state, text: STATUS_TEXT[this.state] || this.state, version: this.connected ? this.version : null };
  }

  // Connects with these settings; the same settings again change nothing.
  configure({ url, token }) {
    const clean = url ? String(url).replace(/\/+$/, '') : null;
    if (clean === this.url && (token || null) === this.token) return;
    this.url = clean; this.token = token || null;
    this.lostAt = 0;
    this.stop();
    if (this.url && this.token) { this.delay = this.opts.minDelay; this.open(); } else this.setState('off');
  }

  stop() {
    this.gen++;
    clearTimeout(this.retryTimer); clearTimeout(this.loginTimer); clearInterval(this.pingTimer);
    if (this.ws) { const ws = this.ws; this.ws = null; ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; try { ws.close(); } catch { /* gone */ } }
    this.rejectAll(fail('Forbindelsen til Music Assistant blev afbrudt', 503));
    this.players.clear(); this.queues.clear();
  }

  close() { this.url = null; this.token = null; this.stop(); this.setState('off'); }

  setState(state) {
    if (state === this.state) return;
    const was = this.state;
    this.state = state;
    this.logState(was, state);
    if (state !== 'connecting') for (const w of this.waiters.splice(0)) w();
    this.emit('state', state);
  }

  // One line per real change: a lost connection once (not every retry), and how long it was gone when it is back.
  logState(was, state) {
    if (state === 'connected') {
      const gone = this.lostAt ? ` efter ${Math.round((Date.now() - this.lostAt) / 1000)} s uden forbindelse` : '';
      console.log(`[${this.opts.label}] forbundet direkte${this.version ? ` (version ${this.version})` : ''}${gone}`);
      this.lostAt = 0;
    } else if (state === 'unreachable' && !this.lostAt) {
      this.lostAt = Date.now();
      console.log(was === 'connected' ? `[${this.opts.label}] forbindelsen blev tabt (${this.lostReason || 'lukket'}) – prøver igen`
        : `[${this.opts.label}] kan ikke nås – prøver igen`);
    }
  }

  // Resolves when the current connection attempt has ended one way or the other (or after ms).
  settled(ms = 5000) {
    if (this.state !== 'connecting') return Promise.resolve(this.state);
    return new Promise((resolve) => {
      const t = setTimeout(resolve, ms); t.unref?.();
      this.waiters.push(() => { clearTimeout(t); resolve(); });
    }).then(() => this.state);
  }

  rejectAll(err) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
  }

  open() {
    const gen = ++this.gen;
    this.setState('connecting');
    let ws;
    try { ws = new WebSocket(`${this.url.replace(/^http/i, 'ws')}/ws`); } catch { return this.lost(gen); }
    this.ws = ws;
    this.loginTimer = setTimeout(() => this.lost(gen), this.opts.loginMs); this.loginTimer.unref?.();
    ws.onopen = () => this.login(gen).catch(() => this.lost(gen, 'login mislykkedes'));
    ws.onmessage = (ev) => { if (gen === this.gen) { this.lastSeen = Date.now(); this.onMessage(ev.data); } };
    ws.onerror = () => {};
    ws.onclose = () => this.lost(gen, 'lukket af Music Assistant eller netværket');
  }

  async login(gen) {
    let res;
    try { res = await this.send('auth', { token: this.token }, this.opts.loginMs); } catch (e) {
      if (gen !== this.gen) return;
      if (e.maError) return this.refused(gen);
      throw e;
    }
    if (gen !== this.gen) return;
    if (res?.authenticated === false) return this.refused(gen);
    const u = isObjLike(res?.user) ? res.user : null;
    this.user = u ? String(u.display_name || u.username || '').slice(0, 80) || null : null;
    const [players, queues] = await Promise.all([this.send('players/all'), this.send('player_queues/all')]);
    if (gen !== this.gen) return;
    clearTimeout(this.loginTimer);
    this.players = new Map((Array.isArray(players) ? players : []).filter((p) => p?.player_id).map((p) => [p.player_id, p]));
    this.queues = new Map((Array.isArray(queues) ? queues : []).filter((q) => q?.queue_id).map((q) => [q.queue_id, q]));
    this.delay = this.opts.minDelay;
    clearInterval(this.pingTimer);
    // A connection that went silent without closing is found by asking for something small now and then.
    this.lastSeen = Date.now(); this.missed = 0;
    this.pingTimer = setInterval(() => this.ping(gen), this.opts.pingMs);
    this.pingTimer.unref?.();
    this.setState('connected');
    this.emit('change', { all: true });
  }

  // Only a silent connection is asked; any answer (an error too) proves it alive. Two unanswered questions in a row end it.
  ping(gen) {
    if (gen !== this.gen || this.pinging) return;
    if (Date.now() - this.lastSeen < this.opts.pingMs) { this.missed = 0; return; }
    this.pinging = true;
    this.send('info', {}, this.opts.pingWaitMs, { quiet: true })
      .then(() => { this.missed = 0; }, (e) => {
        if (gen !== this.gen) return;
        if (e.maError !== undefined) { this.missed = 0; return; }
        if (++this.missed >= 2) this.lost(gen, 'svarede ikke på to spørgsmål i træk');
      })
      .finally(() => { this.pinging = false; });
  }

  // The token was refused: asking again and again won't help, so wait long (a new token reconnects at once).
  refused(gen) {
    if (gen !== this.gen) return;
    this.drop();
    console.log(`[${this.opts.label}] tokenet blev afvist`);
    this.setState('refused');
    this.retryTimer = setTimeout(() => this.open(), this.opts.refusedDelay); this.retryTimer.unref?.();
  }

  lost(gen, reason = '') {
    if (gen !== this.gen) return;
    this.lostReason = reason;
    this.drop();
    this.setState('unreachable');
    const wait = Math.round(this.delay * (0.8 + Math.random() * 0.4));
    this.delay = Math.min(this.delay * 2, this.opts.maxDelay);
    this.retryTimer = setTimeout(() => this.open(), wait); this.retryTimer.unref?.();
  }

  drop() {
    this.gen++;
    clearTimeout(this.retryTimer); clearTimeout(this.loginTimer); clearInterval(this.pingTimer);
    if (this.ws) { const ws = this.ws; this.ws = null; ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; try { ws.close(); } catch { /* gone */ } }
    this.rejectAll(fail('Forbindelsen til Music Assistant blev afbrudt', 503));
    this.players.clear(); this.queues.clear();
  }

  send(command, args = {}, timeoutMs = this.opts.callMs, { quiet = false } = {}) {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return Promise.reject(fail('Ingen forbindelse til Music Assistant', 503));
    const id = `kr-${++this.seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (!quiet) console.warn(`${this.opts.label}: ${command} timed out after ${timeoutMs} ms`);
        reject(fail('Music Assistant svarede ikke i tide', 504));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer, parts: [], command, at: Date.now() });
      try { ws.send(JSON.stringify({ message_id: id, command, args })); } catch { clearTimeout(timer); this.pending.delete(id); reject(fail('Ingen forbindelse til Music Assistant', 503)); }
    });
  }

  // One command once logged in.
  call(command, args = {}, timeoutMs) {
    if (!this.connected) return Promise.reject(fail('Ingen forbindelse til Music Assistant', 503));
    return this.send(command, args, timeoutMs);
  }

  onMessage(raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.server_version && m.message_id === undefined) { this.version = m.server_version; this.baseUrl = m.base_url || null; return; }
    if (m.message_id !== undefined) return this.onResult(m);
    if (m.event) this.onEvent(m);
  }

  onResult(m) {
    const p = this.pending.get(m.message_id);
    if (!p) return;
    if (m.error_code !== undefined && m.error_code !== null) {
      clearTimeout(p.timer); this.pending.delete(m.message_id);
      const text = typeof m.details === 'string' ? m.details.slice(0, 200) : 'ukendt fejl';
      return p.reject(Object.assign(fail(`Music Assistant: ${text}`), { maError: m.error_code }));
    }
    // Long lists arrive in several parts.
    if (m.partial) { if (Array.isArray(m.result)) p.parts.push(...m.result); return; }
    clearTimeout(p.timer); this.pending.delete(m.message_id);
    const ms = Date.now() - p.at;
    if (ms >= this.opts.slowMs && p.command !== 'info') console.log(`[${this.opts.label}] ${p.command} tog ${(ms / 1000).toFixed(1)} s`);
    p.resolve(p.parts.length ? [...p.parts, ...(Array.isArray(m.result) ? m.result : [])] : m.result);
  }

  onEvent(m) {
    const d = m.data;
    switch (m.event) {
      case 'player_added': case 'player_updated': {
        const id = d?.player_id || m.object_id; if (!id || typeof d !== 'object') return;
        this.players.set(id, { ...(this.players.get(id) || {}), ...d });
        return this.emit('change', { player: id });
      }
      case 'player_removed': {
        const id = m.object_id || d?.player_id || (typeof d === 'string' ? d : null); if (!id) return;
        this.players.delete(id);
        return this.emit('change', { player: id });
      }
      case 'queue_added': case 'queue_updated': {
        const id = d?.queue_id || m.object_id; if (!id || typeof d !== 'object') return;
        this.queues.set(id, { ...(this.queues.get(id) || {}), ...d });
        return this.emit('change', { queue: id });
      }
      case 'queue_time_updated': {
        const q = this.queues.get(m.object_id);
        if (q && typeof d === 'number') { q.elapsed_time = d; q.elapsed_time_last_updated = Date.now() / 1000; }
        return;
      }
      case 'media_item_added': case 'media_item_updated': case 'media_item_deleted':
        return this.emit('library', { event: m.event, uri: typeof m.object_id === 'string' ? m.object_id : (isObjLike(d) ? d.uri : null) || null,
          type: isObjLike(d) ? d.media_type || null : null });
      default:
    }
  }
}
