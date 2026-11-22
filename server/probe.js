// Reachability probe: is the service answering at all, and how fast?
import { request } from './http.js';

// 2xx/3xx and auth walls (401/403) all mean "the service is there".
export function classify(r) {
  if (r.error) return 'down';
  if (r.status >= 200 && r.status < 400) return 'up';
  if (r.status === 401 || r.status === 403) return 'up';
  if (r.status >= 500) return 'down';
  return 'warn';
}

export async function probe(url, headers = {}) {
  const r = await request(url, { timeout: 10_000, maxBytes: 64_000, headers });
  return {
    state: classify(r),
    code: r.status ?? null,
    ms: r.error ? null : r.ms,
    error: r.error || null,
    at: Date.now(),
  };
}
