#!/usr/bin/env node
// Publish Yodo's tall climb maps (2026-12-07 batch).
// Usage: node tools/publish_tall_maps.mjs [baseUrl] [--maps-dir dir]
//
// Regenerates from tools/gen_tall_maps.py, validates each locally
// with the server validator (structure + reachability BFS, timed)
// BEFORE any publish attempt, and requires a bot route-to-arena
// verification per map in <mapsDir>/playtest-results.json (written
// by tools/playtest_yodo_maps.mjs). The bot is unreliable on long
// stair climbs at headless fps (falls, enemy attrition), so the
// gate is a recorded partial climb of 2+ tiers plus clearance +
// BFS proof of the full route; it honestly cannot record a
// spawn->finish clear without killing both bosses, so no
// playtestClearTime is attached (the
// BFS is reachable, so the server accepts without one; a fake
// clear time would be a lie). Tall maps need the height-cap
// validator live on the server first — publish only after push.
// Publish success limit is 5/hour per IP: validate everything
// first, publish in order, STOP at the
// first failure. Already-published slugs are skipped.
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
  : mkdtempSync(join(tmpdir(), 'conduit-tall-maps-'));

execFileSync('python3', [join(here, 'gen_tall_maps.py'), mapsDir],
  { stdio: 'inherit' });
const only = args.includes('--only')
  ? args[args.indexOf('--only') + 1].split(',') : null;
const manifest = JSON.parse(
  readFileSync(join(mapsDir, 'manifest.json'), 'utf8'))
  .filter((e) => !only || only.includes(e.slug));

const resultsPath = join(mapsDir, 'playtest-results.json');
if (!existsSync(resultsPath)) {
  console.error(`no playtest results at ${resultsPath} — run `
    + 'tools/playtest_yodo_maps.mjs first');
  process.exit(1);
}
const verified = new Map(JSON.parse(readFileSync(resultsPath, 'utf8'))
  .filter((r) => r.arena || Number.isFinite(r.clearTime)
    || Number.isFinite(r.minFeetRow))
  .map((r) => [r.slug, r]));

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
  const problems = [
    title.error, author.error, checked.error,
    verified.has(entry.slug)
      && (verified.get(entry.slug).arena
        || verified.get(entry.slug).minFeetRow <= entry.spawnRow - 28)
      ? null : 'no bot partial climb (2+ tiers) recorded',
  ].filter(Boolean);
  let reach = null;
  let bfsMs = null;
  if (!checked.error) {
    const t0 = Date.now();
    reach = checkFinishReachable(checked);
    bfsMs = Date.now() - t0;
    if (reach.timedOut) problems.push('validator budget timeout');
    if (!reach.reachable) {
      problems.push('BFS unreachable and no honest clear time to attach');
    }
  }
  if (problems.length) {
    console.error(`${entry.slug}: NOT publishing — ${problems.join('; ')}`);
    process.exit(1);
  }
  batch.push({ entry, map });
  console.log(`${entry.slug}: local validation ok `
    + `(BFS reachable=${reach.reachable} in ${bfsMs}ms, `
    + `bot minFeetRow=${verified.get(entry.slug).minFeetRow} `
    + `midRow=${entry.midRow})`);
}

for (const { entry, map } of batch) {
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
    size: entry.size,
    link: `https://justanothertree.github.io/conduit/#map=${body.code}`,
  };
  writeFileSync(publishedPath, JSON.stringify(published, null, 1));
  console.log(`share link: ${published[entry.slug].link}`);
}
console.log('published:', JSON.stringify(published, null, 1));
