#!/usr/bin/env node
// Publish Yodo's five generated community maps.
// Usage: node tools/publish_yodo_maps.mjs [baseUrl] [--maps-dir dir]
//
// Regenerates the maps from tools/gen_yodo_maps.py, validates each
// locally with the server validator (structure + reachability BFS)
// BEFORE any publish attempt, and requires a clean playtest clear
// per map in <mapsDir>/playtest-results.json (written by
// tools/playtest_yodo_maps.mjs) — the clear time is attached as
// playtestClearTime. Publish success limit is 5/hour per IP and
// this batch is exactly five, so: validate everything first, then
// publish in order, and STOP at the first failure rather than
// burning attempts. Already-published slugs in
// <mapsDir>/published.json are skipped (dedupe would also catch an
// identical retry within 10 minutes).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateMapStructure, checkFinishReachable, validateShortString,
} from '../server/mapValidation.js';
import { saveMapToken, redacted } from './map_tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('http'))
  || 'https://webconduit-server-w2e3.onrender.com';
const mapsDir = args.includes('--maps-dir')
  ? args[args.indexOf('--maps-dir') + 1]
  : mkdtempSync(join(tmpdir(), 'conduit-yodo-maps-'));

execFileSync('python3', [join(here, 'gen_yodo_maps.py'), mapsDir],
  { stdio: 'inherit' });
const manifest = JSON.parse(
  readFileSync(join(mapsDir, 'manifest.json'), 'utf8'));

const resultsPath = join(mapsDir, 'playtest-results.json');
if (!existsSync(resultsPath)) {
  console.error(`no playtest results at ${resultsPath} — run `
    + 'tools/playtest_yodo_maps.mjs first');
  process.exit(1);
}
const clears = new Map(JSON.parse(readFileSync(resultsPath, 'utf8'))
  .filter((r) => Number.isFinite(r.clearTime))
  .map((r) => [r.slug, r.clearTime]));

const publishedPath = join(mapsDir, 'published.json');
const published = existsSync(publishedPath)
  ? JSON.parse(readFileSync(publishedPath, 'utf8')) : {};

// Validate everything before the first POST.
const batch = [];
for (const entry of manifest) {
  const map = JSON.parse(readFileSync(join(mapsDir, entry.file), 'utf8'));
  const title = validateShortString(entry.title, { label: 'title', max: 60 });
  const author = validateShortString(entry.author,
    { label: 'author', max: 24, required: false });
  const checked = validateMapStructure(map);
  const clearTime = clears.get(entry.slug);
  const problems = [
    title.error, author.error, checked.error,
    clearTime === undefined
      ? 'no playtest clear recorded' : null,
    clearTime !== undefined && !checked.error
      && clearTime < Math.max(1, (checked.routeTiles * 32) / 400)
      ? 'clear time implausible for route' : null,
  ].filter(Boolean);
  let reach = null;
  if (!checked.error) {
    reach = checkFinishReachable(checked);
    if (reach.timedOut) problems.push('validator budget timeout');
  }
  if (problems.length) {
    console.error(`${entry.slug}: NOT publishing — ${problems.join('; ')}`);
    process.exit(1);
  }
  batch.push({ entry, map, clearTime, reachable: reach.reachable });
  console.log(`${entry.slug}: local validation ok `
    + `(BFS reachable=${reach.reachable}, clear ${clearTime}s)`);
}

for (const { entry, map, clearTime } of batch) {
  if (published[entry.slug]?.code) {
    console.log(`${entry.slug}: already published `
      + `${published[entry.slug].code}, skipping`);
    continue;
  }
  const res = await fetch(`${base}/api/maps`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: entry.title, author: entry.author, map,
      playtestClearTime: clearTime,
    }),
  });
  const body = await res.json().catch(() => ({}));
  saveMapToken(body.code, body.deleteToken);
  console.log(entry.slug, res.status, redacted(body));
  if (!res.ok || !body.code) {
    console.error('stopping batch at first failure '
      + '(publish limit is 5/hour — do not retry blindly)');
    writeFileSync(publishedPath, JSON.stringify(published, null, 1));
    process.exit(1);
  }
  published[entry.slug] = {
    code: body.code, title: entry.title,
    difficulty: entry.difficulty, pitch: entry.pitch,
    clearTime,
    link: `https://justanothertree.github.io/conduit/#map=${body.code}`,
  };
  writeFileSync(publishedPath, JSON.stringify(published, null, 1));
  console.log(`share link: ${published[entry.slug].link}`);
}
console.log('all five published:', JSON.stringify(published, null, 1));
