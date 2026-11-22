export function bytes(n) {
  if (n == null || isNaN(n)) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0; let v = Number(n);
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1).replace('.', ',')} ${u[i]}`;
}

export function dkDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('da-DK', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function num(n, digits = 0) {
  if (n == null || isNaN(n)) return '–';
  return Number(n).toLocaleString('da-DK', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function duration(sec) {
  if (sec == null || isNaN(sec)) return '';
  const h = Math.floor(sec / 3600); const m = Math.round((sec % 3600) / 60);
  return h ? `${h} t ${m} min` : `${m} min`;
}

// Read "a.b.0.c" style paths from an object.
export function pick(obj, path) {
  return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

// An API key as the owner pasted it: trimmed and without a leading "Bearer ".
export const cleanKey = (k) => String(k ?? '').trim().replace(/^Bearer\s+/i, '');
// The headers for another app's API key. The shared format (<app>_ + 43 characters, e.g. fd_, sf_, dth_) always goes as
// "Authorization: Bearer"; a key in the app's old format goes the way that app took it before (legacy), so a key that
// worked yesterday keeps working against both the old and the new version of the app.
export function keyHeaders(key, { prefixes = [], legacy = null } = {}) {
  const k = cleanKey(key);
  if (!legacy || prefixes.some((p) => k.startsWith(p))) return { Authorization: `Bearer ${k}` };
  return legacy(k);
}
