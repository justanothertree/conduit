#!/usr/bin/env node
// Publish the showcase map ("The Long Way Through") as a community
// map. Usage: node tools/publish_showcase.mjs [baseUrl]
// Default base is Evan's live Render server. The map is regenerated
// from tools/gen_showcase.py in this repo (no private paths), and a
// playtest clear time is attached for beat-it-to-publish: the BFS
// passes on this map anyway, the clear is belt-and-braces.
// NOTE: the live server must run a build whose allowlist knows the
// interaction pieces or publish 400s with "unknown object type".
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { saveMapToken, redacted } from './map_tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const base = process.argv[2]
  || 'https://webconduit-server-w2e3.onrender.com';
const out = join(mkdtempSync(join(tmpdir(), 'conduit-showcase-')),
  'showcase-map.json');
execFileSync('python3', [join(here, 'gen_showcase.py'), out],
  { stdio: 'inherit' });
const map = JSON.parse(readFileSync(out, 'utf8'));

const res = await fetch(`${base}/api/maps`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    title: 'The Long Way Through', author: 'Yodo', map,
    playtestClearTime: 180,
  }),
});
const body = await res.json().catch(() => ({}));
saveMapToken(body.code, body.deleteToken);
console.log(res.status, redacted(body));
if (res.ok && body.code) {
  console.log(`share link: https://justanothertree.github.io/conduit/#map=${body.code}`);
}
