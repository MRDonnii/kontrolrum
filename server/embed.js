// Apps shown inside Kontrolrum (the "embed" field): the app runs on its own auto-login port and is framed by
// Kontrolrum's page on the SAME host (kontrolrum.local → kontrolrum.local:8488, 192.168.1.10:8470 → 192.168.1.10:8488).
// Same host = same site, so the Kontrolrum login cookie (SameSite=Lax, host-only, cookies ignore ports) is sent to the
// port inside the iframe – also on iPhones, where cross-site iframes get no cookies.
// The app's own "never frame me" (X-Frame-Options, CSP frame-ancestors) is replaced by exactly Kontrolrum's origins
// on that host; every other directive of its CSP is kept.

// Kontrolrum's own addresses come from the local setup (settings.embed.frameOrigins, Indstillinger → Installation) –
// nothing of a particular network is built in. FRAME_ORIGINS (comma-separated, e.g. "http://kontrolrum.local,http://192.168.1.20:8470") adds more.
export const DEFAULT_FRAME_ORIGINS = [];

// "scheme://host[:port]" for each valid http(s) entry (paths dropped, default ports removed), without duplicates.
export function parseOrigins(list) {
  const out = new Set();
  for (const raw of [].concat(list || []).flatMap((x) => String(x).split(','))) {
    const s = raw.trim();
    if (!s) continue;
    try { const u = new URL(s); if (/^https?:$/.test(u.protocol) && u.hostname) out.add(u.origin); } catch { /* ignored */ }
  }
  return [...out];
}

// The hostname a request was sent to (no port, lower case), or null for anything that isn't a plain host.
export function requestHostname(hostHeader) {
  const h = String(hostHeader || '').trim();
  if (!h || /[\s,;'"/\\@]/.test(h)) return null;
  try { const u = new URL(`http://${h}`); return u.hostname || null; } catch { return null; }
}

// Which pages may frame an app on the port this request came to: the configured Kontrolrum origins on the same
// hostname, plus Kontrolrum's own main port there (the main port is Kontrolrum on every host that reaches the
// auto-login ports). Empty = unknown host: nothing is changed and the app's own "don't frame me" stays.
export function frameAncestors(hostHeader, { origins = DEFAULT_FRAME_ORIGINS, port } = {}) {
  const host = requestHostname(hostHeader);
  if (!host) return [];
  const out = parseOrigins(origins).filter((o) => new URL(o).hostname === host);
  if (port) out.push(...parseOrigins(`http://${host}:${port}`));
  return [...new Set(out)];
}

// One CSP header value (possibly several policies joined by ","): frame-ancestors replaced (or added), the rest kept.
export function setFrameAncestors(csp, ancestors, add = true) {
  const fa = `frame-ancestors ${ancestors.join(' ')}`;
  return String(csp).split(',').map((policy) => {
    const dirs = policy.split(';').map((d) => d.trim()).filter(Boolean);
    let found = false;
    const kept = dirs.map((d) => {
      if (!/^frame-ancestors(\s|$)/i.test(d)) return d;
      if (found) return null;
      found = true;
      return fa;
    }).filter(Boolean);
    if (!found && add) kept.push(fa);
    return kept.join('; ');
  }).join(', ');
}

// Response headers (lower-case keys, as Node gives them) → framable by `ancestors` only. Without ancestors nothing
// changes. A CSP the proxy keeps gets its frame-ancestors replaced; without one, a CSP with only frame-ancestors is set.
// An app that lets its own pages frame each other (X-Frame-Options SAMEORIGIN or frame-ancestors 'self' – Home
// Assistant shows add-ons such as Zigbee2MQTT through ingress in its own iframe) keeps that: 'self' is added, or
// the inner frame is refused ("192.168.1.10 nægtede at oprette forbindelse"). An app that framed nothing stays so.
export function selfFraming(headers) {
  if (/sameorigin/i.test([].concat(headers['x-frame-options'] ?? []).join(','))) return true;
  return [].concat(headers['content-security-policy'] ?? []).some((v) => String(v).split(/[;,]/)
    .some((d) => /^\s*frame-ancestors\s/i.test(d) && /'self'/i.test(d)));
}

export function allowFraming(headers, ancestors) {
  if (!ancestors?.length) return headers;
  if (selfFraming(headers) && !ancestors.includes("'self'")) ancestors = ["'self'", ...ancestors];
  delete headers['x-frame-options'];
  const csp = headers['content-security-policy'];
  headers['content-security-policy'] = csp == null
    ? `frame-ancestors ${ancestors.join(' ')}`
    : [].concat(csp).map((v) => setFrameAncestors(v, ancestors));
  if (Array.isArray(headers['content-security-policy']) && headers['content-security-policy'].length === 1) headers['content-security-policy'] = headers['content-security-policy'][0];
  const ro = headers['content-security-policy-report-only'];
  if (ro != null) headers['content-security-policy-report-only'] = [].concat(ro).map((v) => setFrameAncestors(v, ancestors, false));
  return headers;
}
