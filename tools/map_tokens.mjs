// Save publish delete tokens to a gitignored local file (D1).
// Tokens are secrets: never printed, never committed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = join(dirname(fileURLToPath(import.meta.url)),
  '.map-delete-tokens.json');

export function saveMapToken(code, token) {
  if (!code || !token) return;
  let all = {};
  try { if (existsSync(file)) all = JSON.parse(readFileSync(file, 'utf8')); } catch { /* fresh */ }
  all[code] = token;
  writeFileSync(file, JSON.stringify(all, null, 1), { mode: 0o600 });
}

// Log-safe copy of a publish response (token stripped).
export function redacted(body) {
  if (!body || typeof body !== 'object') return body;
  const { deleteToken: _t, ...rest } = body;
  return rest;
}
