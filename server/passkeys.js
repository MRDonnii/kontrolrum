// Passkeys (WebAuthn): log in with Face ID / Touch ID instead of a password. Only on HTTPS (the public name, e.g. kontrolrum.example.com) –
// browsers refuse WebAuthn on plain http. No dependencies: a minimal CBOR reader for the attestation, COSE keys turned
// into JWK, signatures checked with node:crypto. Keys live on the user in users.json ({ id, name, jwk, alg, counter }).
import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || ''), 'base64url');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest();
const CHALLENGE_TTL = 5 * 60_000;

// Minimal CBOR (RFC 8949) – enough for attestationObject and COSE keys: ints, byte/text strings, arrays, maps.
function cbor(buf) {
  let i = 0;
  const len = (info) => {
    if (info < 24) return info;
    if (info === 24) return buf[i++];
    if (info === 25) { const v = buf.readUInt16BE(i); i += 2; return v; }
    if (info === 26) { const v = buf.readUInt32BE(i); i += 4; return v; }
    if (info === 27) { const v = Number(buf.readBigUInt64BE(i)); i += 8; return v; }
    throw new Error('CBOR: længde ikke understøttet');
  };
  const item = () => {
    const b = buf[i++]; const major = b >> 5; const info = b & 31;
    if (major === 0) return len(info);
    if (major === 1) return -1 - len(info);
    if (major === 2) { const n = len(info); const v = buf.subarray(i, i + n); i += n; return v; }
    if (major === 3) { const n = len(info); const v = buf.subarray(i, i + n).toString('utf8'); i += n; return v; }
    if (major === 4) { const n = len(info); return Array.from({ length: n }, item); }
    if (major === 5) { const n = len(info); const m = new Map(); for (let k = 0; k < n; k++) m.set(item(), item()); return m; }
    if (major === 7) { if (info === 20) return false; if (info === 21) return true; if (info === 22) return null; }
    throw new Error('CBOR: type ikke understøttet');
  };
  const value = item();
  return { value, end: i };
}

// authenticatorData: rpIdHash(32) flags(1) counter(4) [attestedCredentialData]
function parseAuthData(ad) {
  const flags = ad[32];
  const out = { rpIdHash: ad.subarray(0, 32), up: !!(flags & 1), uv: !!(flags & 4), counter: ad.readUInt32BE(33) };
  if (flags & 64) {
    const credLen = ad.readUInt16BE(53);
    out.credId = ad.subarray(55, 55 + credLen);
    out.cose = cbor(ad.subarray(55 + credLen)).value;
  }
  return out;
}

// COSE key -> JWK (ES256 on P-256, or RS256).
function coseToJwk(m) {
  const kty = m.get(1); const alg = m.get(3);
  if (kty === 2 && alg === -7) return { alg, jwk: { kty: 'EC', crv: 'P-256', x: b64u(m.get(-2)), y: b64u(m.get(-3)) } };
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: b64u(m.get(-1)), e: b64u(m.get(-2)) } };
  throw new Error('Nøgletypen understøttes ikke');
}

export class Passkeys {
  // hosts(): the names Face ID may be used on (settings.passkeyHosts), e.g. ['kontrolrum.example.com'].
  constructor(auth, hosts = () => []) { this.auth = auth; this.hosts = hosts; this.challenges = new Map(); }

  // The page's own address, from the browser's Origin header (through the Cloudflare tunnel the Host header is not
  // reliably the public name). Only HTTPS names on the list are accepted. The key itself is bound to that name by the
  // phone, and the signed data is checked against it, so another site can't use it.
  rp(req) {
    let u = null;
    try { u = new URL(String(req.headers.origin || '')); } catch { /* no origin */ }
    if (!u || u.protocol !== 'https:' || !this.hosts().includes(u.hostname)) throw new Error(this.hosts()[0] ? `Face ID virker kun på https://${this.hosts()[0]}` : 'Face ID er ikke sat op – skriv Kontrolrums offentlige adresse under Indstillinger → Installation');
    return { id: u.hostname, origin: u.origin };
  }
  newChallenge(data) {
    const now = Date.now();
    for (const [k, v] of this.challenges) if (v.exp < now) this.challenges.delete(k);
    const c = b64u(crypto.randomBytes(32));
    this.challenges.set(c, { ...data, exp: now + CHALLENGE_TTL });
    return c;
  }
  takeChallenge(c, type) {
    const v = this.challenges.get(c); this.challenges.delete(c);
    if (!v || v.type !== type || v.exp < Date.now()) throw new Error('Forsøget er udløbet – prøv igen');
    return v;
  }
  checkClient(clientDataJSON, type, rp) {
    const raw = fromB64u(clientDataJSON);
    const cd = JSON.parse(raw.toString('utf8'));
    if (cd.type !== type) throw new Error('Forkert type');
    if (cd.origin !== rp.origin) throw new Error('Forkert adresse');
    return { cd, raw };
  }

  list(u) { return (u.passkeys || []).map((p) => ({ id: p.id, name: p.name, created: p.created, lastUsed: p.lastUsed || null })); }

  registerOptions(req, u) {
    const rp = this.rp(req);
    const challenge = this.newChallenge({ type: 'webauthn.create', userId: u.id, rp: rp.id });
    return {
      challenge, rp: { id: rp.id, name: 'Kontrolrum' },
      user: { id: b64u(Buffer.from(u.id)), name: u.username, displayName: u.name || u.username },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: (u.passkeys || []).map((p) => ({ type: 'public-key', id: p.id })),
      timeout: 120_000, attestation: 'none',
    };
  }

  register(req, u, body) {
    const rp = this.rp(req);
    const { cd } = this.checkClient(body.clientDataJSON, 'webauthn.create', rp);
    const ch = this.takeChallenge(cd.challenge, 'webauthn.create');
    if (ch.userId !== u.id || ch.rp !== rp.id) throw new Error('Forsøget hører til en anden bruger');
    const att = cbor(fromB64u(body.attestationObject)).value;
    const ad = parseAuthData(att.get('authData'));
    if (!ad.rpIdHash.equals(sha256(Buffer.from(rp.id)))) throw new Error('Forkert adresse');
    if (!ad.up || !ad.uv || !ad.credId) throw new Error('Face ID blev ikke bekræftet');
    const { alg, jwk } = coseToJwk(ad.cose);
    const id = b64u(ad.credId);
    if (this.auth.users.some((x) => (x.passkeys || []).some((p) => p.id === id))) throw new Error('Den nøgle er allerede gemt');
    const name = String(body.name || '').trim().slice(0, 40) || guessDevice(req.headers['user-agent']);
    u.passkeys = [...(u.passkeys || []), { id, name, alg, jwk, counter: ad.counter, rp: rp.id, created: Date.now() }];
    this.auth.saveUsers();
    return this.list(u);
  }

  loginOptions(req) {
    const rp = this.rp(req);
    return { challenge: this.newChallenge({ type: 'webauthn.get', rp: rp.id }), rpId: rp.id, userVerification: 'required', timeout: 120_000, allowCredentials: [] };
  }

  // Returns the user on a valid Face ID signature.
  login(req, body) {
    const rp = this.rp(req);
    const { cd, raw } = this.checkClient(body.clientDataJSON, 'webauthn.get', rp);
    const ch = this.takeChallenge(cd.challenge, 'webauthn.get');
    if (ch.rp !== rp.id) throw new Error('Forkert adresse');
    const u = this.auth.users.find((x) => (x.passkeys || []).some((p) => p.id === body.id));
    const key = u?.passkeys.find((p) => p.id === body.id);
    if (!u || !key) throw new Error('Ukendt nøgle – opret Face ID igen under Min konto');
    const adBuf = fromB64u(body.authenticatorData);
    const ad = parseAuthData(adBuf);
    if (!ad.rpIdHash.equals(sha256(Buffer.from(rp.id)))) throw new Error('Forkert adresse');
    if (!ad.up || !ad.uv) throw new Error('Face ID blev ikke bekræftet');
    const pub = crypto.createPublicKey({ key: key.jwk, format: 'jwk' });
    const data = Buffer.concat([adBuf, sha256(raw)]);
    const ok = key.alg === -257
      ? crypto.verify('sha256', data, { key: pub, padding: crypto.constants.RSA_PKCS1_PADDING }, fromB64u(body.signature))
      : crypto.verify('sha256', data, pub, fromB64u(body.signature));
    if (!ok) throw new Error('Signaturen passer ikke');
    // A counter that goes backwards means a cloned key; Apple's synced passkeys always send 0.
    if (ad.counter && key.counter && ad.counter <= key.counter) throw new Error('Nøglen ser kopieret ud – opret Face ID igen');
    key.counter = ad.counter; key.lastUsed = Date.now();
    this.auth.saveUsers();
    return u;
  }

  remove(u, id) {
    u.passkeys = (u.passkeys || []).filter((p) => p.id !== id);
    this.auth.saveUsers();
    return this.list(u);
  }
}

function guessDevice(ua = '') {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Enhed';
}
