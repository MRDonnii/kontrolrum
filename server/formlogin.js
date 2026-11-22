// Form-based auto-login: Kontrolrum logs in on the app's own login page, keeps the session cookie server-side
// and adds it to every proxied request. Used by apps that have a login page instead of a browser login box.
import crypto from 'node:crypto';
import { request } from './http.js';

const SERVARR = ['sonarr', 'radarr', 'lidarr', 'prowlarr', 'readarr'];

// The login methods an admin can choose for a service (the edit panel's "Login-metode"); '' = derived from the adapter.
export const LOGIN_TYPES = ['basic', 'servarr', 'tautulli', 'seerr', 'spamfilter', 'fleetdeck', 'dantherm', 'warden', 'none'];

// Which login method a service uses: explicit loginType, else derived from its adapter.
export function loginType(svc) {
  if (svc.loginType === 'winstyring') return 'fleetdeck'; // FleetDeck's old name (until 2026-11)
  if (svc.loginType) return svc.loginType;
  if (svc.adapter === 'fleetdeck' || svc.adapter === 'winstyring') return 'fleetdeck';
  if (SERVARR.includes(svc.adapter)) return 'servarr';
  if (svc.adapter === 'tautulli') return 'tautulli';
  if (svc.adapter === 'overseerr' || svc.adapter === 'jellyseerr') return 'seerr';
  if (svc.adapter === 'spamfilter') return 'spamfilter';
  // Apps that keep their login in the browser (token in local storage) can't be logged in by a proxy.
  if (['jellyfin', 'ombi', 'plex', 'immich', 'homeassistant', 'glances', 'ollama', 'go2rtc', 'musicassistant', 'adguardbuddy', 'github', 'octoprint'].includes(svc.adapter)) return 'none';
  return 'basic';
}

// Apps with their own login that Kontrolrum can't drive (token in the browser's local storage, OAuth), but that remember
// it on this address once you have logged in: the app bar says "Log ind én gang – huskes herefter" instead of nothing.
// rememberLogin: true/false on a service overrides this list.
const REMEMBERS = ['jellyfin', 'ombi', 'plex', 'immich', 'ha', 'homeassistant', 'octoprint', 'unifi', 'unraid', 'kuma', 'protect', 'z2m', 'esphome'];
export const remembersLogin = (svc) => (typeof svc.rememberLogin === 'boolean' ? svc.rememberLogin : REMEMBERS.includes(svc.adapter));

export function appBase(svc) {
  const u = new URL(svc.apiUrl || svc.url);
  let p = u.pathname;
  if (!p.endsWith('/') && !/\.[a-z0-9]+$/i.test(p)) p += '/';
  p = p.replace(/[^/]*$/, '');
  return { origin: u.origin, path: p };
}

function cookiesFrom(res) {
  return [].concat(res.headers?.['set-cookie'] || []).map((c) => c.split(';')[0]).filter((c) => /=./.test(c));
}

// Set-Cookie headers → "name=value" pairs, without cookies the app is deleting (empty, Max-Age=0 or expired).
export function liveCookies(setCookie) {
  return [].concat(setCookie || []).filter((c) => {
    if (/;\s*max-age=\s*(0|-\d+)\s*(;|$)/i.test(c)) return false;
    const exp = c.match(/;\s*expires=([^;]+)/i);
    return !(exp && Date.parse(exp[1]) < Date.now());
  }).map((c) => c.split(';')[0].trim()).filter((c) => /^[^=]+=./.test(c));
}

// Later cookies replace earlier ones with the same name.
function mergeJar(...lists) {
  const map = new Map();
  for (const c of lists.flat()) map.set(c.split('=')[0], c);
  return [...map.values()];
}

// The value of a hidden form field in an HTML page (attribute order as the Spamfilter renders it, or reversed).
function hiddenField(html, name) {
  const re = new RegExp(`<input[^>]*name="${name}"[^>]*value="([^"]*)"|<input[^>]*value="([^"]*)"[^>]*name="${name}"`, 'i');
  const m = String(html || '').match(re);
  const v = m ? (m[1] ?? m[2]) : null;
  return v == null ? null : v.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function fleetdeckSession(r) {
  if (r.json?.mustEnroll) throw new Error('FleetDeck kræver, at brugeren sætter totrinsbekræftelse op – brug en SSO-nøgle eller en bruger uden kravet');
  const c = cookiesFrom(r);
  if (!c.length) throw new Error('FleetDeck sendte ingen session');
  return c;
}

// The signed assertion for Kontrolrum SSO (docs/sso-oversigt.md), the same for every app that implements it (FleetDeck,
// Spamfilter): who to log in as (sub), which app it is for (aud), valid for 60 seconds, a one-time nonce, hex
// HMAC-SHA256 with the shared key from the app's Indstillinger → Kontrolrum (the shown hex text as UTF-8).
export function ssoAssertion(secret, sub, aud, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const a = { v: 1, aud: String(aud), sub: String(sub || ''), iat, exp: iat + 60, nonce: crypto.randomBytes(16).toString('hex') };
  a.sig = crypto.createHmac('sha256', String(secret)).update(assertionText(a)).digest('hex');
  return a;
}
export const assertionText = (a) => ['kontrolrum-sso', a.v, a.aud, a.sub, a.iat, a.exp, a.nonce].join('\n');

// A login the app itself refused (wrong password, its lockout) is not tried again for a long while: Dantherm and Kiosk Warden
// lock an address out after 5 misses in 5 minutes, and that address is Kontrolrum's – every user of the app behind it.
// Saving a new login in "Automatisk login" tries at once (forgetSession).
export const REJECTED_RETRY_MS = 15 * 60_000;
const refused = (msg) => Object.assign(new Error(msg), { retryMs: REJECTED_RETRY_MS });
// Both hash the password slowly on purpose, and the Dantherm Pi is a Raspberry Pi 3 that is also running the ventilation.
const SLOW_LOGIN_MS = 20_000;

// Dantherm and Kiosk Warden with an SSO key (creds.ssoSecret, made in the app itself): why the app said no, in words. A
// refusal is not retried for a while, because the app counts every attempt against Kontrolrum's address (10 per 5 minutes).
function ssoRefusal(app, r, user) {
  if (r.status === 429) return refused(`${app} har midlertidigt spærret login fra Kontrolrum efter for mange forsøg`);
  if (r.status === 404) return refused(`${app} afviste Kontrolrum-SSO – tjek Kontrolrums IP-adresse i ${app}`);
  if (r.status === 403) return refused(`Login fra Kontrolrum er slået fra i ${app}`);
  if (r.status === 401 && r.json?.error === 'unknown_user') return refused(`${app}-brugeren "${user}" må ikke logges ind fra Kontrolrum – sæt fluebenet i ${app}`);
  if (r.status === 401) return refused(`${app} afviste SSO-nøglen${r.json?.error ? ` (${r.json.error})` : ''} – lav en ny i ${app}`);
  return new Error(`Uventet svar fra ${app} (HTTP ${r.status})`);
}

const RECIPES = {
  async servarr(b, creds) {
    const post = (rememberMe) => request(`${b.origin}${b.path}login?returnUrl=${encodeURIComponent(b.path)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: creds.loginUser, password: creds.loginPass, rememberMe }).toString(),
    });
    // Older versions read the checkbox as "on"; Sonarr 4 only takes a real boolean and answers 400 to "on".
    let r = await post('on');
    if (r.status === 400) r = await post('true');
    if (r.error) throw new Error(r.error);
    const loc = r.headers.location || '';
    if (r.status === 302 && /loginFailed/i.test(loc)) throw new Error('Login afvist – tjek brugernavn og adgangskode');
    if (r.status !== 302) throw new Error(`Login afvist (HTTP ${r.status})`);
    return cookiesFrom(r);
  },
  async tautulli(b, creds) {
    const r = await request(`${b.origin}${b.path}auth/signin`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: creds.loginUser, password: creds.loginPass, remember_me: '1' }).toString(),
    });
    if (r.error) throw new Error(r.error);
    if (!r.ok || r.json?.status !== 'success') throw new Error('Login afvist');
    return cookiesFrom(r);
  },
  // FleetDeck (the owner's PC and image deployment app, ASP.NET): a JSON login that answers with a session cookie.
  // X-Fleetdeck: 1 is its CSRF header: 3.22+ only lets a login without it through when no Origin is sent, so it is always sent.
  // A user with two-step login gets {twoFactor: "code"} and no session – a proxy can't type the code, so that is said in
  // words (use the SSO key instead, see docs/sso-oversigt.md). With an SSO key (creds.ssoSecret) Kontrolrum signs a short
  // assertion for the user instead of sending a password (POST api/auth/kontrolrum); a FleetDeck without that endpoint
  // (404/405) falls back to the password when there is one.
  // 429 = its own lockout after too many attempts – said in words, and not retried at once (RETRY_AFTER_FAIL_MS).
  async fleetdeck(b, creds) {
    if (creds.ssoSecret) {
      const r = await request(`${b.origin}${b.path}api/auth/kontrolrum`, { method: 'POST', headers: { 'x-fleetdeck': '1' }, body: ssoAssertion(creds.ssoSecret, creds.loginUser, 'fleetdeck') });
      if (r.error) throw new Error(r.error);
      if (r.ok) return fleetdeckSession(r);
      if (!((r.status === 404 || r.status === 405) && creds.loginPass)) {
        if (r.status === 429) throw new Error('FleetDeck har låst login efter for mange forsøg – prøver igen senere');
        throw new Error(r.status === 404 || r.status === 405 ? 'FleetDeck kender ikke Kontrolrum-SSO endnu – gem en adgangskode eller opdatér FleetDeck'
          : r.status === 401 || r.status === 403 ? `FleetDeck afviste SSO-nøglen${r.json?.error ? ` (${r.json.error})` : ''} – lav en ny under Indstillinger → Kontrolrum` : `HTTP ${r.status}`);
      }
    }
    const r = await request(`${b.origin}${b.path}api/auth/login`, { method: 'POST', headers: { 'x-fleetdeck': '1' }, body: { username: creds.loginUser, password: creds.loginPass } });
    if (r.error) throw new Error(r.error);
    if (r.status === 429) throw new Error('FleetDeck har låst login efter for mange forsøg – prøver igen senere');
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 || r.status === 400 ? 'Login afvist – tjek brugernavn og adgangskode' : `HTTP ${r.status}`);
    if (r.json?.twoFactor) throw new Error('FleetDeck-brugeren har totrinsbekræftelse – brug en SSO-nøgle fra FleetDeck (Indstillinger → Kontrolrum) eller en bruger uden');
    return fleetdeckSession(r);
  },
  // The owner's Dantherm HCH5 web UI (a Pi, e.g. 192.168.1.12:8080): a JSON login with "Husk mig" (a fixed 30 days). The answer holds the
  // session's CSRF token; the app's own scripts fetch theirs from api/auth/status, which is the same one. 429 = its lockout.
  // With an SSO key (Dantherm 1.7+: the page /kontrolrum-sso) Kontrolrum signs a short assertion instead (POST
  // api/auth/kontrolrum, aud "dantherm"). A version without SSO answers 401 login_required, and 404 = Kontrolrum's address is
  // not set there: then the password is used, if one is stored.
  async dantherm(b, creds) {
    const session = async (r) => {
      const cookies = liveCookies(r.headers['set-cookie']);
      if (!cookies.length) throw new Error('Dantherm sendte ingen session');
      let csrf = r.json?.csrf;
      if (!csrf) csrf = (await request(`${b.origin}${b.path}api/auth/status`, { headers: { cookie: cookies.join('; ') } })).json?.csrf;
      return { cookies, csrf };
    };
    if (creds.ssoSecret) {
      const r = await request(`${b.origin}${b.path}api/auth/kontrolrum`, { method: 'POST', timeout: SLOW_LOGIN_MS, body: ssoAssertion(creds.ssoSecret, creds.loginUser, 'dantherm') });
      if (r.error) throw new Error(r.error);
      if (r.ok) return session(r);
      const noSso = r.status === 401 && r.json?.login_required;
      if (!((noSso || r.status === 404) && creds.loginPass)) throw noSso ? refused('Dantherm kender ikke SSO-nøglen endnu – opdatér Dantherm til 1.7') : ssoRefusal('Dantherm', r, creds.loginUser);
    }
    const r = await request(`${b.origin}${b.path}api/auth/login`, { method: 'POST', timeout: SLOW_LOGIN_MS, body: { username: creds.loginUser, password: creds.loginPass, remember: true } });
    if (r.error) throw new Error(r.error);
    if (r.status === 429) throw refused('Dantherm har spærret login efter for mange forsøg – prøver igen senere');
    if (r.status === 401 || r.status === 403) throw refused('Login afvist – tjek brugernavn og adgangskode');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return session(r);
  },
  // Kiosk Warden (the wall screen's web UI, e.g. 192.168.1.11:8080): a plain form (no CSRF on the login itself) with "Husk mig i
  // 30 dage"; success = a redirect with warden_session, a wrong password = its login page again (401). Its CSRF token
  // is derived from the session and only shown in the pages (<meta name="warden-csrf">).
  // With an SSO key (Indstillinger → Login fra Kontrolrum) Kontrolrum signs a short assertion instead (POST login/kontrolrum,
  // aud "kioskwarden"). A version without SSO redirects to its login page, and 404 = Kontrolrum's address is not set there:
  // then the password is used, if one is stored.
  async warden(b, creds) {
    const session = async (cookies) => {
      const page = await request(`${b.origin}${b.path}`, { headers: { cookie: cookies.join('; '), accept: 'text/html' } });
      return { cookies, csrf: String(page.text || '').match(/<meta name="warden-csrf" content="([^"]*)"/)?.[1] };
    };
    if (creds.ssoSecret) {
      const sso = await request(`${b.origin}${b.path}login/kontrolrum`, { method: 'POST', timeout: SLOW_LOGIN_MS, body: ssoAssertion(creds.ssoSecret, creds.loginUser, 'kioskwarden') });
      if (sso.error) throw new Error(sso.error);
      if (sso.ok) {
        const cookies = liveCookies(sso.headers['set-cookie']);
        if (!cookies.length) throw new Error('Kiosk Warden sendte ingen session');
        return session(cookies);
      }
      const noSso = sso.status >= 300 && sso.status < 400;
      if (!((noSso || sso.status === 404) && creds.loginPass)) throw noSso ? refused('Kiosk Warden kender ikke SSO-nøglen endnu – opdatér Kiosk Warden') : ssoRefusal('Kiosk Warden', sso, creds.loginUser);
    }
    const r = await request(`${b.origin}${b.path}login`, {
      method: 'POST',
      timeout: SLOW_LOGIN_MS,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
      body: new URLSearchParams({ username: creds.loginUser, password: creds.loginPass, remember: 'true', next: '/' }).toString(),
    });
    if (r.error) throw new Error(r.error);
    if (r.status === 429) throw refused('Kiosk Warden har spærret login efter for mange forsøg – prøver igen senere');
    if (r.status === 401 || r.status === 200) throw refused('Login afvist – tjek brugernavn og adgangskode');
    const cookies = liveCookies(r.headers['set-cookie']);
    if (r.status < 300 || r.status >= 400 || !cookies.length) throw new Error(`Uventet svar fra Kiosk Warden (HTTP ${r.status})`);
    return session(cookies);
  },
  async seerr(b, creds) {
    const r = await request(`${b.origin}${b.path}api/v1/auth/local`, { method: 'POST', body: { email: creds.loginUser, password: creds.loginPass } });
    if (r.error) throw new Error(r.error);
    if (!r.ok) throw new Error(r.status === 403 || r.status === 401 ? 'Login afvist' : `HTTP ${r.status}`);
    return cookiesFrom(r);
  },
  // The owner's Spamfilter (Flask): the login form carries a session-bound CSRF token, so fetch the page first
  // (pre-session cookie + token), then post it with "Husk mig". No Origin/Referer is sent: the Spamfilter only
  // rejects an explicit cross-origin one. Success = a redirect that is neither the login page nor the 2FA step.
  // With an SSO key (creds.ssoSecret, Spamfilter 2.9+: Indstillinger → Kontrolrum) Kontrolrum signs a short assertion
  // instead (POST login/kontrolrum, aud "spamfilter"). That session also works when Kontrolrum is opened through the
  // tunnel for a "Kun lokalt" user – Spamfilter binds it to Kontrolrum's IP. Spamfilter answers 404 when the call does
  // not come from the IP set there (or the version has no SSO); then the password is used, if one is stored.
  async spamfilter(b, creds) {
    if (creds.ssoSecret) {
      const r = await request(`${b.origin}${b.path}login/kontrolrum`, { method: 'POST', body: ssoAssertion(creds.ssoSecret, creds.loginUser, 'spamfilter') });
      if (r.error) throw new Error(r.error);
      if (r.ok) {
        const c = liveCookies(r.headers['set-cookie']);
        if (!c.length) throw new Error('Spamfilteret gav ingen sessions-cookie');
        return c;
      }
      if (!(r.status === 404 && creds.loginPass)) {
        if (r.status === 429) throw new Error('Spamfilteret har midlertidigt spærret login fra Kontrolrum efter for mange forsøg');
        throw new Error(r.status === 404 ? 'Spamfilteret afviste Kontrolrum-SSO – tjek Kontrolrums IP-adresse under Indstillinger → Kontrolrum (kræver Spamfilter 2.9)'
          : r.status === 403 ? 'Login fra Kontrolrum er slået fra i Spamfilteret (Indstillinger → Kontrolrum)'
            : r.status === 401 && r.json?.error === 'unknown_user' ? `Spamfilter-brugeren "${creds.loginUser}" må ikke logges ind fra Kontrolrum – sæt fluebenet under Brugere`
              : r.status === 401 ? `Spamfilteret afviste SSO-nøglen${r.json?.error ? ` (${r.json.error})` : ''} – lav en ny under Indstillinger → Kontrolrum`
                : `Uventet svar fra Spamfilteret (HTTP ${r.status})`);
      }
    }
    const page = await request(`${b.origin}${b.path}login`, { headers: { accept: 'text/html' } });
    if (page.error) throw new Error(page.error);
    if (page.status !== 200) throw new Error(`Login-siden svarede HTTP ${page.status}`);
    const csrf = hiddenField(page.text, 'csrf');
    if (!csrf) throw new Error('Fandt ikke Spamfilterens login-formular');
    const pre = liveCookies(page.headers['set-cookie']);
    const r = await request(`${b.origin}${b.path}login?next=${encodeURIComponent(b.path)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html', ...(pre.length ? { cookie: pre.join('; ') } : {}) },
      body: new URLSearchParams({ csrf, username: creds.loginUser, password: creds.loginPass, remember: '1' }).toString(),
    });
    if (r.error) throw new Error(r.error);
    if (r.status === 429) throw new Error('Spamfilteret har midlertidigt spærret login efter for mange forsøg');
    if (r.status === 400) throw new Error('Login afvist (CSRF-tjek) – prøv igen');
    if (r.status === 401) throw new Error('Login afvist – tjek brugernavn og adgangskode');
    if (r.status < 300 || r.status >= 400 || !r.headers.location) throw new Error(`Uventet svar fra Spamfilteret (HTTP ${r.status})`);
    const to = new URL(r.headers.location, `${b.origin}${b.path}`).pathname;
    if (/\/login\/2fa$/.test(to) || /\/me\/2fa\/setup$/.test(to)) throw new Error('Spamfilter-brugeren kræver to-trins-login – brug en bruger uden');
    if (/\/login$/.test(to)) throw new Error('Login afvist');
    const cookies = mergeJar(pre, liveCookies(r.headers['set-cookie']));
    if (!cookies.length) throw new Error('Spamfilteret gav ingen sessions-cookie');
    return cookies;
  },
};

// Does this upstream response mean "your session is gone"? path = the upstream request path (with query).
export function looksLoggedOut(type, status, location = '', path = '') {
  if (type === 'servarr') return (status === 302 || status === 307) && /\/login(\?|$)/.test(location) || status === 401;
  if (type === 'tautulli') return (status === 302 || status === 303 || status === 307) && /auth\/(login|logout)/.test(location);
  if (type === 'seerr') return status === 401 || ((status === 302 || status === 307) && /\/login/.test(location));
  if (type === 'fleetdeck') return status === 401;
  if (type === 'dantherm' || type === 'warden') {
    if (status === 401) return true;
    if (status < 300 || status >= 400) return false;
    try { return /\/login$/.test(new URL(location || '', 'http://x/').pathname); } catch { return false; }
  }
  if (type === 'spamfilter') {
    const isLogin = (u) => { try { return /\/login$/.test(new URL(u || '', 'http://x/').pathname); } catch { return false; } };
    if (status === 401) return true;
    if (status >= 300 && status < 400) return isLogin(location);
    // Its own login page shown (after "Log ud", or a bookmark): logged out here, so log in and ask again.
    return status === 200 && isLogin(path);
  }
  return false;
}

const jars = new Map(); // jarKey -> { cookies: [..], at, pending }
// Which held session a login uses (1.104.0): with Kontrolrum-SSO every Kontrolrum user has a session of their own in the app
// (creds.sessionFor = the Kontrolrum user's id, set by the server's loginFor), so two people never share one – each is logged
// in as their own app user when the admin has linked one. A password login stays one shared session per app, as before.
const SEP = '\u0000';
export const jarKey = (svcOrId, creds) => {
  const id = typeof svcOrId === 'string' ? svcOrId : svcOrId.id;
  return creds?.sessionFor ? `${id}${SEP}${creds.sessionFor}` : id;
};
const keysOf = (svcId) => [...jars.keys()].filter((k) => k === svcId || k.startsWith(`${svcId}${SEP}`));
// A failed login is not tried again for a while (apps lock out after a few attempts; every proxied asset would retry).
export const RETRY_AFTER_FAIL_MS = 30_000;
// Apps that renew their session cookie as you use them (Flask signed sessions): the proxy keeps the newest one.
const ROTATING = new Set(['spamfilter']);
// Session cookies that stay on the server only. The app runs on the same host as Kontrolrum and cookies ignore ports,
// so a copy in the browser would also log the user straight into the app (bypassing Kontrolrum's rights) and replace
// the owner's own login there. The proxy strips them from responses and never forwards the browser's own copy.
const SERVER_ONLY = { spamfilter: ['spamfilter_session'], dantherm: ['dantherm_session'], warden: ['warden_session'] };

// Names of the cookies the proxy must keep away from the browser (null = none): the fixed ones + whatever the jar holds.
export function heldCookieNames(svc, creds = null) {
  const fixed = SERVER_ONLY[loginType(svc)];
  if (!fixed) return null;
  const names = new Set(fixed);
  for (const c of jars.get(jarKey(svc, creds))?.cookies || []) names.add(c.split('=')[0]);
  return names;
}

// force: log in again. sentWith (optional, with force): the cookies the failed request carried – if the session has
// changed since (another request already logged in again), that newer session is used instead of a new login.
export async function sessionCookies(svc, creds, force = false, sentWith = null) {
  const type = loginType(svc);
  if (type === 'basic' || !RECIPES[type]) return [];
  const key = jarKey(svc, creds);
  const j = jars.get(key);
  if (!force && j?.cookies?.length) return j.cookies;
  if (force && sentWith && !j?.pending && j?.cookies?.length && j.cookies !== sentWith) return j.cookies;
  // A session that was fresh and still refused (sessionRefused): logging in again won't help (e.g. an app that only
  // lets this user in from the home network, asked through the tunnel), so no new login for a while – no login storm.
  if (force && j?.refusedAt && j.cookies?.length && sentWith && j.cookies === sentWith && Date.now() - j.refusedAt < RETRY_AFTER_FAIL_MS) return j.cookies;
  if (j?.pending) return j.pending;
  if (j?.error && Date.now() - j.at < (j.retryMs || RETRY_AFTER_FAIL_MS)) return [];
  const pending = RECIPES[type](appBase(svc), creds)
    .then((got) => {
      const { cookies, csrf = null } = Array.isArray(got) ? { cookies: got } : got;
      jars.set(key, { cookies, csrf, at: Date.now(), error: null });
      return cookies;
    })
    .catch((e) => { console.log(`[login] ${svc.name || svc.id}: login fejlede – ${e.message}`); jars.set(key, { cookies: [], at: Date.now(), error: e.message, retryMs: e.retryMs }); return []; });
  jars.set(key, { ...(j || {}), pending });
  return pending;
}

// How the login went: the session of sessionFor (a Kontrolrum user's id) when there is one, else the shared one, else the
// newest of the service's per-user sessions (the admin's "Automatisk login" shows whether the app lets Kontrolrum in).
export function loginState(svcId, sessionFor = null) {
  const j = (sessionFor && jars.get(jarKey(svcId, { sessionFor }))) || jars.get(svcId)
    || keysOf(svcId).map((k) => jars.get(k)).sort((x, y) => (y.at || 0) - (x.at || 0))[0];
  return j ? { ok: !!j.cookies?.length, error: j.error || null, at: j.at } : null;
}

// Only that Kontrolrum user's own session, no fallback (an admin's own link is shown apart from "Automatisk login").
export function ownLoginState(svcId, sessionFor) {
  const j = sessionFor && jars.get(jarKey(svcId, { sessionFor }));
  return j ? { ok: !!j.cookies?.length, error: j.error || null, at: j.at } : null;
}

// Without sessionFor: every session held for the service (its login, address or method changed). With it: that user's only.
export function forgetSession(svcId, sessionFor = null) {
  if (sessionFor) { jars.delete(jarKey(svcId, { sessionFor })); return; }
  for (const k of keysOf(svcId)) jars.delete(k);
}

// The Kontrolrum users that hold a session of their own in this app (warmSessions keeps them warm or drops them).
export const sessionUsers = (svcId) => keysOf(svcId).filter((k) => k !== svcId).map((k) => k.slice(svcId.length + 1));

// The CSRF token of the session the server holds (Dantherm, Kiosk Warden). key = jarKey(svc, creds), or the service id.
export const sessionCsrf = (key) => jars.get(key)?.csrf || null;

// A new login means a new CSRF token, but a page that is already open keeps sending the old one, and Dantherm's app never
// asks again: every button would fail until the page is reloaded. The proxy holds the session, so it puts the current
// token in where the page sent one. Only for the app's own page (ownPage: the browser's Origin is this very address): all
// Kontrolrum's ports share a host, so another app's page is same-site and must still be stopped by the app's CSRF check.
export function freshCsrf(type, token, ownPage, headers, path, body) {
  if (!token || !ownPage) return { path, body };
  if (type === 'dantherm' && headers['x-csrf-token']) headers['x-csrf-token'] = token;
  if (type !== 'warden') return { path, body };
  if (headers['x-warden-csrf']) headers['x-warden-csrf'] = token;
  const value = encodeURIComponent(token);
  const url = path.replace(/([?&]csrf=)[^&#]*/, (m, k) => k + value);
  if (!body?.length || !/urlencoded/i.test(headers['content-type'] || '')) return { path: url, body };
  const text = body.toString('utf8');
  if (!/(^|&)csrf_token=/.test(text)) return { path: url, body };
  const out = Buffer.from(text.replace(/(^|&)csrf_token=[^&]*/, (m, k) => `${k}csrf_token=${value}`));
  headers['content-length'] = String(out.length);
  return { path: url, body: out };
}

// "Log ud", an old bookmark or a page that expired lands on the app's own login page. While Kontrolrum holds a session the
// visitor goes back into the app instead (a dead session is renewed on the way): where to, or null to show the page.
export function pastLoginPage(type, method, url) {
  if ((type !== 'dantherm' && type !== 'warden') || method !== 'GET') return null;
  let u;
  try { u = new URL(url, 'http://x'); } catch { return null; }
  if (u.pathname !== '/login') return null;
  const next = u.searchParams.get('next') || '/';
  return /^\/(?![/\\])/.test(next) && !/^\/login(\?|$)/.test(next) ? next : '/';
}

// Did the app just refuse a brand-new session? Then the login page is shown after all (no redirect loop).
export function recentlyRefused(key) {
  const at = jars.get(key)?.refusedAt;
  return !!at && Date.now() - at < RETRY_AFTER_FAIL_MS;
}

// "Automatisk login fejler" also says it when nothing is stored yet, for the apps that are opened through their recipe.
export const needsStoredLogin = (svc) => ['dantherm', 'warden'].includes(loginType(svc));

// The proxy logged in again and the app still answered "logged out" to the new session: remember it (see above).
export function sessionRefused(svc, sentWith, creds = null) {
  const j = jars.get(jarKey(svc, creds));
  if (j && !j.pending && j.cookies?.length && j.cookies === sentWith) j.refusedAt = Date.now();
}

// Keep the held session warm (user 2026-11-16: "altid logget ind på både FleetDeck og Spamfilter"; every form login since
// 1.66.0): a request that is
// not a plain GET can't be retried after a fresh login, so an expired session would show the app's login page. Every
// few minutes the server asks the app "am I logged in?" with the session it holds and logs in again when it isn't.
// The probe is a cheap read that needs a login: FleetDeck's /api/auth/me (401 when out), Spamfilter's start page
// (redirect to /login when out; it also renews Spamfilter's rotating session).
// Servarr and Tautulli: their start page (a redirect to the login page when out); Seerr: api/v1/auth/me (401 when out).
const CHECK_PATH = { fleetdeck: 'api/auth/me', spamfilter: '', seerr: 'api/v1/auth/me', servarr: '', tautulli: '', dantherm: '', warden: '' };
const CHECK_JSON = new Set(['fleetdeck', 'seerr']);
export const keepsWarm = (svc) => loginType(svc) in CHECK_PATH;
export async function checkSession(svc, creds) {
  const type = loginType(svc);
  if (!(type in CHECK_PATH)) return null;
  const cookies = await sessionCookies(svc, creds);
  if (!cookies.length) return false;
  const b = appBase(svc);
  const path = `${b.path}${CHECK_PATH[type]}`;
  const r = await request(`${b.origin}${path}`, { headers: { cookie: cookies.join('; '), accept: CHECK_JSON.has(type) ? 'application/json' : 'text/html' } });
  if (r.error) return null; // the app is down – the probe says so elsewhere; the session is kept
  keepCookies(svc, cookies, r.headers['set-cookie'], creds); // the jar it was sent from: a person's own or the shared one
  if (!looksLoggedOut(type, r.status, r.headers.location, path)) return true;
  return (await sessionCookies(svc, creds, true, cookies)).length > 0;
}

// The app answered a proxied request with new cookies: keep them, but only when that request was sent with the
// session we still hold (a late answer to an older session must not replace a newer login). Deletions are ignored,
// so "Log ud" in the app doesn't leave Kontrolrum without a session; the next request simply logs in again.
export function keepCookies(svc, sentWith, setCookie, creds = null) {
  if (!ROTATING.has(loginType(svc))) return;
  const key = jarKey(svc, creds);
  const j = jars.get(key);
  if (!j || j.pending || !j.cookies?.length || j.cookies !== sentWith) return;
  const fresh = liveCookies(setCookie);
  if (!fresh.length) return;
  const cookies = mergeJar(j.cookies, fresh);
  if (cookies.join('; ') !== j.cookies.join('; ')) jars.set(key, { ...j, cookies });
}
