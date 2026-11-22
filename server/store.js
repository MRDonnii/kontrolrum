// JSON persistence in the data volume. Writes are atomic (tmp + rename).
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || '/data';

export function file(name) {
  return path.join(DATA_DIR, name);
}

export function load(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch {
    return structuredClone(fallback);
  }
}

export function save(name, data, mode = 0o644) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const target = file(name);
  const tmp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode });
  fs.renameSync(tmp, target);
  fs.chmodSync(target, mode);
}

export function exists(name) {
  return fs.existsSync(file(name));
}
