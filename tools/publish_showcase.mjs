#!/usr/bin/env node
// Publish the showcase map ("The Long Way Through") as a community
// map. Usage: node tools/publish_showcase.mjs [baseUrl]
// Default base is Evan's live Render server. NOTE: the live server
// must already run the interaction-pieces build (spawnSwitch etc.
// in its allowlist) or publish 400s with "unknown object type" —
// push first, then run this. Storage may be the in-memory fallback
// until Evan's Supabase env vars are set, so the code can vanish
// on a server restart; re-running this mints a fresh code.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const base = process.argv[2]
  || 'https://webconduit-server-w2e3.onrender.com';
const mapPath = join(homedir(),
  'workspace/goals/conduit-game-overhaul/hidden_files/'
  + 'showcase-2026-12-04/showcase-map.json');
const map = JSON.parse(readFileSync(mapPath, 'utf8'));

const res = await fetch(`${base}/api/maps`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    title: 'The Long Way Through', author: 'Yodo', map,
  }),
});
const body = await res.json().catch(() => ({}));
console.log(res.status, body);
if (res.ok && body.code) {
  console.log(`share link: https://justanothertree.github.io/conduit/#map=${body.code}`);
}
