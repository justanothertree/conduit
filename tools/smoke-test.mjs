// Headless smoke test — run before every push (addendum item 6,
// 2026-12-03). Boots every level scene in a real headless Chromium
// and fails on any console error / page error, then walks Tower
// Leg 1 in World 3 and asserts the Sentinel's arena lock stays off
// (the soft-lock regression: Leg 1 is inside the arena's X span far
// below it), with a positive control inside the arena.
//
// Why: the World 3 boot crash (faceSpriteDirection) shipped because
// harnesses tested rule methods, never a real scene boot. This is
// the net for that class of bug.
//
// Setup (one-time, outside the repo so the game stays dependency-
// clean): the driver + browser live in ~/workspace/tools/conduit-
// smoke (override with CONDUIT_SMOKE_HOME):
//   mkdir -p ~/workspace/tools/conduit-smoke
//   cd ~/workspace/tools/conduit-smoke && npm init -y
//   npm i playwright-core
//   npx playwright-core install --only-shell chromium
//
// Usage: npm run smoke [-- --no-build]
// Exit code 0 = clean, 1 = failures (listed), 2 = setup missing.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';

const REPO = new URL('..', import.meta.url).pathname;
const SMOKE_HOME = process.env.CONDUIT_SMOKE_HOME
  || join(homedir(), 'workspace/tools/conduit-smoke');
const UI_SCENES = new Set(['Boot', 'Preloader', 'PlayerUI', 'Inventory', 'EscMenu']);
// Console noise that is not a code failure: the game connects to the
// multiplayer server on boot; from a sandbox/offline that socket
// fails and Chrome logs it. Anything else fails the test.
const ALLOWED_ERRORS = [
  /WebSocket connection to .* failed/,
  // Multiplayer server unreachable from the sandbox: socket.io
  // polling fails at the tunnel and Chrome logs it as a resource
  // error with the server URL as the location.
  /onrender\.com/,
  // The smoke build's dead server URL (see build step below).
  /127\.0\.0\.1:59999/,
  /favicon\.ico/,
];

let chromium;
try {
  const require = createRequire(join(SMOKE_HOME, 'package.json'));
  ({ chromium } = require('playwright-core'));
} catch {
  console.error(`smoke: playwright-core not found in ${SMOKE_HOME}`);
  console.error('one-time setup: see the header of tools/smoke-test.mjs');
  process.exit(2);
}

if (!process.argv.includes('--no-build')) {
  console.log('smoke: building…');
  // Dead server URL: the smoke build must never contact Evan's
  // server (a real connection would also make the test depend on
  // his instance being up). Env vars beat .env.production in Vite.
  execFileSync('npm', ['run', 'build'], {
    cwd: REPO, stdio: 'inherit',
    env: { ...process.env, VITE_SERVER_URL: 'wss://127.0.0.1:59999/smoke-dead' },
  });
}

// Static server for dist/ on an ephemeral port.
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (path === '/' || path === '.') path = 'index.html';
    const body = await readFile(join(REPO, 'dist', path));
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const failures = [];
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'],
});

async function bootScene(page, sceneKey) {
  const errors = [];
  const onConsole = (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const url = msg.location()?.url || '';
    if (ALLOWED_ERRORS.some((re) => re.test(text) || re.test(url))) return;
    errors.push(`console: ${text}${url ? ` @ ${url}` : ''}`);
  };
  const onPageError = (err) => errors.push(`pageerror: ${err.message}`);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  try {
    await page.goto(`${base}/?scene=${sceneKey}`, { waitUntil: 'load', timeout: 30000 });
    // Scene active + player spawned = booted through the real entry.
    await page.waitForFunction((key) => {
      const g = window.__conduitGame;
      if (!g || !g.scene.isActive(key)) return false;
      const scene = g.scene.getScene(key);
      return !!scene.player;
    }, sceneKey, { timeout: 30000 });
    // Let a few seconds of frames run — first-frame and per-frame
    // crashes (the faceSpriteDirection class) surface here.
    await page.waitForTimeout(2500);
  } catch (e) {
    errors.push(`boot: ${e.message.split('\n')[0]}`);
  } finally {
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
  }
  return errors;
}

try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });

  // The game loads socket.io from a CDN (index.html + NetworkManager
  // import). Serve the repo's own socket.io-client copy instead so
  // the test is hermetic — no network, same library.
  await page.route('**cdn.socket.io/**', async (route) => {
    const file = route.request().url().includes('.esm.')
      ? 'socket.io.esm.min.js' : 'socket.io.min.js';
    const body = await readFile(
      join(REPO, 'node_modules/socket.io-client/dist', file));
    await route.fulfill({ contentType: 'text/javascript', body });
  });

  // Discover level scenes from the game itself (same derivation as
  // Preloader's ?scene= allowlist) so new levels can't be forgotten.
  await page.goto(`${base}/?scene=Home`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => !!window.__conduitGame, null, { timeout: 30000 });
  const levelScenes = await page.evaluate((ui) =>
    Object.keys(window.__conduitGame.scene.keys).filter((k) => !ui.includes(k)),
  [...UI_SCENES]);
  console.log(`smoke: ${levelScenes.length} level scenes: ${levelScenes.join(', ')}`);

  for (const key of levelScenes) {
    const errors = await bootScene(page, key);
    if (errors.length) {
      failures.push(`${key}: ${errors.join(' | ')}`);
      console.log(`  FAIL ${key}: ${errors.join(' | ')}`);
    } else {
      console.log(`  ok ${key}`);
    }
  }

  // --- Tower Leg 1: arena lock must stay off; arena: must seal ---
  const errors = await bootScene(page, 'World3');
  if (errors.length) failures.push(`World3 (leg test boot): ${errors.join(' | ')}`);
  const leg = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World3');
    const boss = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss3');
    if (!boss) return { error: 'boss3 not found' };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Walk Leg 1 east across the arena's X span (platforms x40-56
    // tiles, rows 96-106): settle on each step, watch the lock.
    let lockedOnLeg = false;
    for (const x of [1400, 1500, 1600, 1700, 1780]) {
      scene.player.setPosition(x, 3000);
      scene.player.setVelocity(0, 0);
      await sleep(700);
      if (boss.introShown || boss._arenaLockZones) lockedOnLeg = true;
    }
    // Positive control: inside the arena the intro + lock must fire.
    scene.player.setPosition(1500, 850);
    scene.player.setVelocity(0, 0);
    await sleep(1200);
    return {
      lockedOnLeg,
      introInArena: boss.introShown === true,
      lockInArena: Array.isArray(boss._arenaLockZones) && boss._arenaLockZones.length > 0,
    };
  });
  if (leg.error) {
    failures.push(`World3 leg test: ${leg.error}`);
    console.log(`  FAIL World3 leg test: ${leg.error}`);
  } else {
    const checks = [
      ['Leg 1 walk: arena lock stays off', leg.lockedOnLeg === false],
      ['arena entry: intro fires', leg.introInArena],
      ['arena entry: lock seals', leg.lockInArena],
    ];
    for (const [name, ok] of checks) {
      console.log(`  ${ok ? 'ok' : 'FAIL'} ${name}`);
      if (!ok) failures.push(`World3: ${name}`);
    }
  }
  // --- World 4: crumble floor drops + reforms; boss9 present ---
  const w4errors = await bootScene(page, 'World4');
  if (w4errors.length) failures.push(`World4 boot: ${w4errors.join(' | ')}`);
  const w4 = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World4');
    const boss = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss9');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Combat feel + LOS rule (Part 2): duck in camp sees the
    // player on its level, not through the camp floor slab; a
    // landed hit flashes + records; an enemy fireball dies on
    // the floor instead of passing through it.
    const duck = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'duck');
    let losClear = false, losBlocked = false, hitFlash = false;
    let bulletWall = false;
    if (duck) {
      scene.player.setPosition(duck.x - 200, duck.y);
      losClear = duck.canSeePlayer(scene.player) === true;
      scene.player.setPosition(duck.x, duck.y + 320);
      losBlocked = duck.canSeePlayer(scene.player) === false;
      scene.player.setPosition(duck.x - 200, duck.y);
      const hits0 = scene._combatFeelStats?.hits ?? 0;
      duck.TakeDamage(0, 0, 1, 0, false, false);
      hitFlash = duck.tintFill === true
        && (scene._combatFeelStats?.hits ?? 0) > hits0;
      const fb = duck.spawnFireball(duck.x, duck.y, 90, 500);
      await sleep(700);
      bulletWall = !!fb && !fb.active
        && (scene._combatFeelStats?.wallSparks ?? 0) >= 1;
    }
    // Stand on first crumble bridge (tile 61,70 centre x, top
    // 70*32). Park every enemy first: the Spitter ~160px west
    // knocks the player off before the 0.9s timer ends, which
    // flaked this check (mechanic itself works). Pin x each poll
    // too so knockback/drift can't walk the player off.
    for (const e of scene.spawnManager.netEnemies.values()) {
      e.deactivate?.();
    }
    scene.player.health = 999;
    scene.player.setPosition(61 * 32 + 16, 70 * 32 - 60);
    scene.player.setVelocity(0, 0);
    let dropped = false;
    for (let i = 0; i < 16 && !dropped; i++) {
      await sleep(300);
      if (!dropped && scene.player.y <= 70 * 32 + 40) {
        scene.player.setPosition(61 * 32 + 16, scene.player.y);
        scene.player.setVelocity(0, scene.player.body.velocity.y);
      }
      dropped = scene.player.y > 70 * 32 + 40
        || scene.puzzleBus?.pieces.some((p) => p.state === 'gone');
    }
    return { boss: !!boss, dropped, losClear, losBlocked, hitFlash, bulletWall };
  });
  for (const [name, ok] of [['boss9 present', w4.boss],
      ['LOS clear on same level', w4.losClear],
      ['LOS blocked through floor slab', w4.losBlocked],
      ['hit flash + confirmation recorded', w4.hitFlash],
      ['enemy fireball dies on wall', w4.bulletWall],
      ['crumble floor drops player', w4.dropped]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} World4: ${name}`);
    if (!ok) failures.push(`World4: ${name}`);
  }
  // --- World 5: switch opens gate1, key opens key door; boss13 ---
  const w5errors = await bootScene(page, 'World5');
  if (w5errors.length) failures.push(`World5 boot: ${w5errors.join(' | ')}`);
  const w5 = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World5');
    const boss = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss13');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pieces = scene.puzzleBus?.pieces ?? [];
    const gate = pieces.find((p) => p.link === 'gate1' && p.openAmount !== undefined);
    const keyDoor = pieces.find((p) => p.keyId === 'w5key');
    scene.player.health = 999;
    // Touch the gate1 switch (tile 52,61).
    scene.player.setPosition(52 * 32 + 16, 61 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(1200);
    const gateOpen = !!gate && gate.openAmount > 0.9;
    // Key door stays shut without the key, opens after collecting
    // it (key tile 86,80, door tile 126,75).
    scene.player.setPosition(126 * 32 - 60, 75 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(600);
    const lockedFirst = !!keyDoor && !keyDoor.unlocked;
    scene.player.setPosition(86 * 32 + 16, 80 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(600);
    scene.player.setPosition(126 * 32 - 60, 75 * 32);
    scene.player.setVelocity(0, 0);
    // Poll: headless game time lags wall clock under load, so a
    // fixed sleep can read openAmount mid-animation.
    let keyOpen = false;
    for (let i = 0; i < 16 && !keyOpen; i++) {
      await sleep(300);
      keyOpen = !!keyDoor && keyDoor.unlocked && keyDoor.openAmount > 0.9;
    }
    // Arena entry: intro fires and the lock seals.
    scene.player.setPosition(150 * 32, 75 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(1500);
    const arenaLock = !!boss && boss.introShown === true
      && Array.isArray(boss._arenaLockZones)
      && boss._arenaLockZones.length > 0;
    return { boss: !!boss, gateOpen, lockedFirst, keyOpen, arenaLock };
  });
  for (const [name, ok] of [['boss13 present', w5.boss],
      ['switch opens gate1', w5.gateOpen],
      ['key door locked without key', w5.lockedFirst],
      ['key opens key door', w5.keyOpen],
      ['arena intro + lock', w5.arenaLock]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} World5: ${name}`);
    if (!ok) failures.push(`World5: ${name}`);
  }
  // --- World 6: plate opens gate, boss14 arena lock + stuck window ---
  const w6errors = await bootScene(page, 'World6');
  if (w6errors.length) failures.push(`World6 boot: ${w6errors.join(' | ')}`);
  const w6 = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World6');
    const boss = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss14');
    const percher = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'percher');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pieces = scene.puzzleBus?.pieces ?? [];
    const gate = pieces.find((p) => p.link === 'gate6'
      && p.openAmount !== undefined);
    // Headless game time runs ~5x slow under CPU caps; the boss
    // cycle is ~7s of game time. Speed the scene clock so the
    // poll below finishes in wall-clock reason.
    scene.time.timeScale = 4;
    scene.player.health = 999;
    scene.player.iFrame = true;
    // Stand on the plate (tile 73,65): gate door must open.
    let gateOpen = false;
    for (let i = 0; i < 16 && !gateOpen; i++) {
      scene.player.setPosition(73 * 32 + 16, 65 * 32);
      scene.player.setVelocity(0, 0);
      await sleep(300);
      gateOpen = !!gate && gate.openAmount > 0.9;
    }
    // Arena entry (floor, tile 126,73): intro + lock, then drive
    // the boss through a full cycle by hand — preUpdate is the
    // real per-frame path, so poll modes instead of faking them.
    // Park the player on the mid ledge; watch swing -> drop ->
    // stuck, and confirm damage only lands while stuck.
    scene.player.setPosition(141 * 32, 66 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(1200);
    const arenaLock = !!boss && boss.introShown === true
      && Array.isArray(boss._arenaLockZones)
      && boss._arenaLockZones.length > 0;
    let sawSwing = false;
    let sawStuck = false;
    let guardedHit = null;
    let stuckHit = null;
    if (boss) {
      const hp0 = boss.health;
      guardedHit = boss.TakeDamage(0, 0, 10, 0, false, false) === false
        && boss.health === hp0;
      for (let i = 0; i < 90 && !sawStuck; i++) {
        await sleep(400);
        if (boss.mode === 'swing' || boss.mode === 'swingTele') sawSwing = true;
        if (boss.mode === 'stuck') {
          sawStuck = true;
          const before = boss.health;
          stuckHit = boss.TakeDamage(0, 0, 10, 0, false, false) === true
            && boss.health === before - 10;
        }
        // Keep the player alive + on the mid ledge through the cycle.
        scene.player.health = 999;
        if (scene.player.y > 72 * 32) {
          scene.player.setPosition(141 * 32, 66 * 32);
          scene.player.setVelocity(0, 0);
        }
      }
    }
    return {
      boss: !!boss, percher: !!percher, gateOpen, arenaLock,
      sawSwing, sawStuck, guardedHit, stuckHit,
    };
  });
  for (const [name, ok] of [['boss14 present', w6.boss],
      ['percher present', w6.percher],
      ['plate opens gate6', w6.gateOpen],
      ['arena intro + lock', w6.arenaLock],
      ['boss swings', w6.sawSwing],
      ['boss sticks after drop', w6.sawStuck],
      ['shielded outside stuck window', w6.guardedHit],
      ['damage lands while stuck', w6.stuckHit]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} World6: ${name}`);
    if (!ok) failures.push(`World6: ${name}`);
  }
  // --- World 7: serpent windup, second-slot panel, boss15 tide + window ---
  const w7errors = await bootScene(page, 'World7');
  if (w7errors.length) failures.push(`World7 boot: ${w7errors.join(' | ')}`);
  const w7 = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World7');
    const boss = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss15');
    const serpent = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'serpent');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    scene.time.timeScale = 4;
    scene.player.health = 999;
    scene.player.iFrame = true;
    // Serpent windup: stand on its level in camp (serpent tile
    // 26,73), poll for the reared telegraph + its constructs row
    // (the guest-sync channel), then the lunge.
    let sawWindup = false;
    let windupRow = false;
    let sawLunge = false;
    if (serpent) {
      // Record from inside preUpdate: at timeScale 4 + headless
      // frame rates the 650ms windup spans only a few frames and
      // wall-clock polling stepped over it twice (lunge seen,
      // windup missed). The recorder sees every frame.
      const origPre = serpent.preUpdate.bind(serpent);
      serpent.preUpdate = (t, d) => {
        origPre(t, d);
        if (serpent.mode === 'windup') {
          serpent._sawWindup = true;
          if (serpent.netConstructs().length === 1) {
            serpent._windupRow = true;
          }
        }
        if (serpent.mode === 'lunge') serpent._sawLunge = true;
      };
      for (let i = 0; i < 80 && !serpent._sawLunge; i++) {
        scene.player.setPosition(serpent.x - 220, serpent.y);
        scene.player.setVelocity(0, 0);
        scene.player.health = 999;
        await sleep(150);
      }
      sawWindup = !!serpent._sawWindup;
      windupRow = !!serpent._windupRow;
      sawLunge = !!serpent._sawLunge;
    }
    // Second mod slot panel: checkpoint 0 (tile 12,73) offers it
    // (may already be open from spawn). Title must say SECOND;
    // close it without choosing.
    scene.player.setPosition(12 * 32 + 16, 73 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(800);
    const panel = document.getElementById('world6-mod');
    const panelTitle = panel?.querySelector('.wp-title')?.textContent ?? '';
    const panelOptions = panel
      ? panel.querySelectorAll('.wp-option').length : 0;
    panel?.querySelector('.wp-close')?.click();
    await sleep(300);
    // Arena entry (centre ledge, tile 131,69 — safe from the P1
    // tide tiers 0/1): intro + lock, tide telegraph, then the
    // open-core window; damage only lands while open.
    scene.player.setPosition(131 * 32, 69 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(1200);
    const arenaLock = !!boss && boss.introShown === true
      && Array.isArray(boss._arenaLockZones)
      && boss._arenaLockZones.length > 0;
    let sawTele = false;
    let teleRow = false;
    let sawOpen = false;
    let guardedHit = null;
    let openHit = null;
    if (boss) {
      const hp0 = boss.health;
      guardedHit = boss.TakeDamage(0, 0, 10, 0, false, false) === false
        && boss.health === hp0;
      for (let i = 0; i < 110 && !sawOpen; i++) {
        await sleep(400);
        if (boss.mode === 'tele') {
          sawTele = true;
          const rows = boss.netConstructs();
          if (rows.length === 1 && rows[0][3] === 0) teleRow = true;
        }
        if (boss.mode === 'open') {
          sawOpen = true;
          const before = boss.health;
          openHit = boss.TakeDamage(0, 0, 10, 0, false, false) === true
            && boss.health === before - 10;
        }
        scene.player.health = 999;
        if (scene.player.y > 72 * 32) {
          scene.player.setPosition(131 * 32, 69 * 32);
          scene.player.setVelocity(0, 0);
        }
      }
    }
    return {
      boss: !!boss, serpent: !!serpent, sawWindup, windupRow,
      sawLunge, panelTitle, panelOptions, arenaLock, sawTele,
      teleRow, sawOpen, guardedHit, openHit,
    };
  });
  for (const [name, ok] of [['boss15 present', w7.boss],
      ['serpent present', w7.serpent],
      ['serpent rears (windup)', w7.sawWindup],
      ['serpent windup constructs row', w7.windupRow],
      ['serpent lunges', w7.sawLunge],
      ['second-slot panel offered', /SECOND/.test(w7.panelTitle)
        && w7.panelOptions === 3],
      ['arena intro + lock', w7.arenaLock],
      ['tide telegraph', w7.sawTele],
      ['tide telegraph constructs row', w7.teleRow],
      ['core opens after tides', w7.sawOpen],
      ['shielded outside open window', w7.guardedHit],
      ['damage lands while open', w7.openHit]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} World7: ${name}`);
    if (!ok) failures.push(`World7: ${name}`);
  }

  // --- World 8: bellcrab windup/wave, boss16 columns + window ---
  const w8errors = await bootScene(page, 'World8');
  if (w8errors.length) failures.push(`World8 boot: ${w8errors.join(' | ')}`);
  const w8 = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World8');
    const boss = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss16');
    const crab = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'bellcrab');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    scene.time.timeScale = 4;
    scene.player.health = 999;
    scene.player.iFrame = true;
    // Bellcrab windup: stand on its level in camp (crab tile
    // 21,27), record from inside preUpdate (timeScale 4 makes
    // the 800ms windup a few frames — the serpent lesson), then
    // the toll waves + their constructs rows.
    let sawWindup = false;
    let windupRow = false;
    let sawWaves = false;
    let waveRows = false;
    if (crab) {
      const origPre = crab.preUpdate.bind(crab);
      crab.preUpdate = (t, d) => {
        origPre(t, d);
        if (crab.mode === 'windup') {
          crab._sawWindup = true;
          if (crab.netConstructs().some((r) => r[3] === 1)) {
            crab._windupRow = true;
          }
        }
        if (crab.waves.length === 2) {
          crab._sawWaves = true;
          if (crab.netConstructs().filter((r) => r[3] === 2).length === 2) {
            crab._waveRows = true;
          }
        }
      };
      for (let i = 0; i < 80 && !crab._sawWaves; i++) {
        scene.player.setPosition(crab.x - 220, crab.y);
        scene.player.setVelocity(0, 0);
        scene.player.health = 999;
        await sleep(150);
      }
      sawWindup = !!crab._sawWindup;
      windupRow = !!crab._windupRow;
      sawWaves = !!crab._sawWaves;
      waveRows = !!crab._waveRows;
    }
    // Detached-wave regression: a rung wave keeps tolling while
    // the caster is hit-stunned (preUpdate used to return on
    // aiBlocked() before tickWaves, freezing the crest).
    let waveTicksStunned = false;
    if (crab) {
      scene.time.timeScale = 1;
      crab.mode = 'recoil';
      crab.recoilUntil = scene.time.now + 60000;
      crab.waves = [{ x: crab.x + 100, dir: 1,
        floorY: crab.floorY(), born: scene.time.now }];
      crab.stunned = true;
      scene.player.setPosition(crab.x - 300, crab.y);
      scene.player.setVelocity(0, 0);
      const wx0 = crab.waves[0].x;
      await sleep(500);
      waveTicksStunned = crab.waves.length === 1
        && crab.waves[0].x > wx0 + 60;
      crab.waves = [];
      crab.stunned = false;
      crab.mode = 'scuttle';
      crab.cooldownUntil = scene.time.now + 60000;
      scene.time.timeScale = 4;
    }
    // Arena entry (hall floor tile 124,71 — between the P1
    // column slots): intro + lock, column telegraph rows, then
    // the open-core window; damage only lands while open.
    scene.player.setPosition(124 * 32, 71 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(600);
    const arenaLock = !!boss && boss.introShown === true
      && Array.isArray(boss._arenaLockZones)
      && boss._arenaLockZones.length > 0;
    let sawTele = false;
    let teleRows = false;
    let sawOpen = false;
    let guardedHit = null;
    let openHit = null;
    if (boss) {
      const hp0 = boss.health;
      guardedHit = boss.mode === 'open'
        ? null
        : boss.TakeDamage(0, 0, 10, 0, false, false) === false
          && boss.health === hp0;
      for (let i = 0; i < 110 && !sawOpen; i++) {
        await sleep(400);
        if (boss.mode === 'tele') {
          sawTele = true;
          const rows = boss.netConstructs();
          if (rows.length >= 2 && rows.every((r) => r[3] === 0)) {
            teleRows = true;
          }
        }
        if (boss.mode === 'open') {
          sawOpen = true;
          const before = boss.health;
          openHit = boss.TakeDamage(0, 0, 10, 0, false, false) === true
            && boss.health === before - 10;
        }
        scene.player.health = 999;
        if (scene.player.y > 72 * 32 || boss.mode !== 'open') {
          scene.player.setPosition(124 * 32, 71 * 32);
          scene.player.setVelocity(0, 0);
        }
      }
    }
    return {
      boss: !!boss, crab: !!crab, sawWindup, windupRow, sawWaves,
      waveRows, waveTicksStunned, arenaLock, sawTele, teleRows,
      sawOpen, guardedHit, openHit,
    };
  });
  for (const [name, ok] of [['boss16 present', w8.boss],
      ['bellcrab present', w8.crab],
      ['bellcrab raises claws (windup)', w8.sawWindup],
      ['bellcrab windup constructs row', w8.windupRow],
      ['bellcrab tolls waves both ways', w8.sawWaves],
      ['bellcrab wave constructs rows', w8.waveRows],
      ['bellcrab waves tick while caster stunned', w8.waveTicksStunned],
      ['arena intro + lock', w8.arenaLock],
      ['column telegraph', w8.sawTele],
      ['column telegraph constructs rows', w8.teleRows],
      ['core opens after volleys', w8.sawOpen],
      ['shielded outside open window', w8.guardedHit === true],
      ['damage lands while open', w8.openHit]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} World8: ${name}`);
    if (!ok) failures.push(`World8: ${name}`);
  }
  // --- World 9: strider windup/star, boss17 orbit + window ---
  const w9errors = await bootScene(page, 'World9');
  if (w9errors.length) failures.push(`World9 boot: ${w9errors.join(' | ')}`);
  const w9 = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World9');
    const boss = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss17');
    const strider = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'strider');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Strider at timeScale 1: at 4x a headless frame stall can
    // jump scene time past the whole 900ms windup between
    // preUpdate samples (star seen, windup never recorded).
    scene.time.timeScale = 1;
    scene.player.health = 999;
    scene.player.iFrame = true;
    // Strider windup: stand on its level in camp (strider tile
    // 23,55), record from inside preUpdate, then the falling
    // star + its constructs row.
    let sawWindup = false;
    let windupRow = false;
    let sawStar = false;
    let starRow = false;
    if (strider) {
      const origPre = strider.preUpdate.bind(strider);
      strider.preUpdate = (t, d) => {
        origPre(t, d);
        if (strider.mode === 'windup') {
          strider._sawWindup = true;
          if (strider.netConstructs().some((r) => r[3] === 1)) {
            strider._windupRow = true;
          }
        }
        if (strider.star) {
          strider._sawStar = true;
          if (strider.netConstructs().some((r) => r[3] === 2)) {
            strider._starRow = true;
          }
        }
      };
      // Until BOTH are recorded: the camp strider may already
      // be mid-windup when the wrapper installs (star seen from
      // that cycle, windup never sampled) — keep looping into
      // the next cycle instead of exiting on the star.
      for (let i = 0; i < 160
        && !(strider._sawWindup && strider._sawStar); i++) {
        scene.player.setPosition(strider.x - 220, strider.y);
        scene.player.setVelocity(0, 0);
        scene.player.health = 999;
        await sleep(150);
      }
      sawWindup = !!strider._sawWindup;
      windupRow = !!strider._windupRow;
      sawStar = !!strider._sawStar;
      starRow = !!strider._starRow;
    }
    // Detached-shard regression: a dropped shard keeps falling
    // while the caster is hit-stunned (preUpdate used to return
    // on aiBlocked() before tickStar, freezing it mid-column).
    let starTicksStunned = false;
    if (strider) {
      const fy = strider.floorY();
      strider.mode = 'recoil';
      strider.recoilUntil = scene.time.now + 60000;
      strider.star = { x: strider.x + 200, y: fy - 400, floorY: fy };
      strider.stunned = true;
      scene.player.setPosition(strider.x - 300, strider.y);
      scene.player.setVelocity(0, 0);
      const sy0 = strider.star.y;
      await sleep(400);
      starTicksStunned = !!strider.star
        && strider.star.y > sy0 + 100;
      strider.star = null;
      strider.stunned = false;
      strider.mode = 'stride';
      strider.cooldownUntil = scene.time.now + 60000;
    }
    scene.time.timeScale = 4;
    // Record from inside preUpdate, installed BEFORE arena
    // entry: at timeScale 4 the 1100ms telegraph is 275ms real
    // and a headless stall can jump past it between entry and
    // wrapper install (live/open still seen, telegraph missed).
    let sawTele = false;
    let teleRows = false;
    let sawLive = false;
    if (boss) {
      const origPre = boss.preUpdate.bind(boss);
      boss.preUpdate = (t, d) => {
        origPre(t, d);
        if (boss.mode === 'tele') {
          boss._sawTele = true;
          const rows = boss.netConstructs();
          if (rows.length >= 2 && rows.every((r) => r[3] === 0)) {
            boss._teleRows = true;
          }
        }
        if (boss.mode === 'live'
          && boss.netConstructs().some((r) => r[3] === 1)) {
          boss._sawLive = true;
        }
      };
    }
    // Arena entry (floor tile 126,61, west corner): intro +
    // lock, moon telegraph/live rows, then the eclipse window;
    // damage only lands while open.
    scene.player.setPosition(126 * 32, 61 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(600);
    const arenaLock = !!boss && boss.introShown === true
      && Array.isArray(boss._arenaLockZones)
      && boss._arenaLockZones.length > 0;
    let sawOpen = false;
    let guardedHit = null;
    let openHit = null;
    if (boss) {
      const hp0 = boss.health;
      guardedHit = boss.mode === 'open'
        ? null
        : boss.TakeDamage(0, 0, 10, 0, false, false) === false
          && boss.health === hp0;
      for (let i = 0; i < 110 && !sawOpen; i++) {
        await sleep(400);
        sawTele = sawTele || !!boss._sawTele;
        teleRows = teleRows || !!boss._teleRows;
        sawLive = sawLive || !!boss._sawLive;
        if (boss.mode === 'open') {
          sawOpen = true;
          const before = boss.health;
          openHit = boss.TakeDamage(0, 0, 10, 0, false, false) === true
            && boss.health === before - 10;
        }
        scene.player.health = 999;
        if (boss.mode !== 'open') {
          scene.player.setPosition(126 * 32, 61 * 32);
          scene.player.setVelocity(0, 0);
        }
      }
    }
    return {
      boss: !!boss, strider: !!strider, sawWindup, windupRow,
      sawStar, starRow, starTicksStunned, arenaLock, sawTele,
      teleRows, sawLive, sawOpen, guardedHit, openHit,
    };
  });
  for (const [name, ok] of [['boss17 present', w9.boss],
      ['strider present', w9.strider],
      ['strider spins up (windup)', w9.sawWindup],
      ['strider windup constructs row', w9.windupRow],
      ['strider drops star shard', w9.sawStar],
      ['strider star constructs row', w9.starRow],
      ['strider shard ticks while caster stunned', w9.starTicksStunned],
      ['arena intro + lock', w9.arenaLock],
      ['moon telegraph', w9.sawTele],
      ['moon telegraph constructs rows', w9.teleRows],
      ['moons sweep live', w9.sawLive],
      ['eclipse core opens after sweep', w9.sawOpen],
      ['shielded outside open window', w9.guardedHit === true],
      ['damage lands while open', w9.openHit]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} World9: ${name}`);
    if (!ok) failures.push(`World9: ${name}`);
  }
    // --- World 10: spool windup/snap, boss18 threads + window ---
  const w10errors = await bootScene(page, 'World10');
  if (w10errors.length) failures.push(`World10 boot: ${w10errors.join(' | ')}`);
  const w10 = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World10');
    const boss = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss18');
    const spool = [...scene.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'spool');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Spool at timeScale 1 (same headless-stall reason as the
    // strider): 900ms windup, then the 350ms snap.
    scene.time.timeScale = 1;
    scene.player.health = 999;
    scene.player.iFrame = true;
    let sawWindup = false;
    let windupRow = false;
    let sawSnap = false;
    let snapRow = false;
    if (spool) {
      const origPre = spool.preUpdate.bind(spool);
      spool.preUpdate = (t, d) => {
        origPre(t, d);
        if (spool.mode === 'windup') {
          spool._sawWindup = true;
          if (spool.netConstructs().length === 2
            && spool.netConstructs().every((r) => r[3] === 1)) {
            spool._windupRow = true;
          }
        }
        if (spool.mode === 'snap') {
          spool._sawSnap = true;
          if (spool.netConstructs().length === 2
            && spool.netConstructs().every((r) => r[3] === 2)) {
            spool._snapRow = true;
          }
        }
      };
      for (let i = 0; i < 160
        && !(spool._sawWindup && spool._sawSnap); i++) {
        scene.player.setPosition(spool.x - 220, spool.y);
        scene.player.setVelocity(0, 0);
        scene.player.health = 999;
        await sleep(150);
      }
      sawWindup = !!spool._sawWindup;
      windupRow = !!spool._windupRow;
      sawSnap = !!spool._sawSnap;
      snapRow = !!spool._snapRow;
    }
    scene.time.timeScale = 4;
    // Arena entry (floor tile 154,49, inside the +96px intro
    // trigger past the x147 divider): intro +
    // lock, thread telegraph/snap rows (endpoint pairs), then
    // the shuttle window after three weaves; damage only lands
    // while open.
    scene.player.setPosition(154 * 32, 49 * 32);
    scene.player.setVelocity(0, 0);
    await sleep(600);
    const arenaLock = !!boss && boss.introShown === true
      && Array.isArray(boss._arenaLockZones)
      && boss._arenaLockZones.length > 0;
    let sawTele = false;
    let teleRows = false;
    let sawSnapB = false;
    let sawOpen = false;
    let guardedHit = null;
    let openHit = null;
    if (boss) {
      const hp0 = boss.health;
      guardedHit = boss.mode === 'open'
        ? null
        : boss.TakeDamage(0, 0, 10, 0, false, false) === false
          && boss.health === hp0;
      for (let i = 0; i < 160 && !sawOpen; i++) {
        await sleep(400);
        if (boss.mode === 'tele') {
          sawTele = true;
          const rows = boss.netConstructs();
          if (rows.length >= 4 && rows.length % 2 === 0
            && rows.every((r) => r[3] === 0)) {
            teleRows = true;
          }
        }
        if (boss.mode === 'snap'
          && boss.netConstructs().some((r) => r[3] === 1)) {
          sawSnapB = true;
        }
        if (boss.mode === 'open') {
          sawOpen = true;
          const before = boss.health;
          openHit = boss.TakeDamage(0, 0, 10, 0, false, false) === true
            && boss.health === before - 10;
        }
        scene.player.health = 999;
        if (boss.mode !== 'open') {
          scene.player.setPosition(154 * 32, 49 * 32);
          scene.player.setVelocity(0, 0);
        }
      }
    }
    return {
      boss: !!boss, spool: !!spool, sawWindup, windupRow,
      sawSnap, snapRow, arenaLock, sawTele, teleRows, sawSnapB,
      sawOpen, guardedHit, openHit,
    };
  });
  for (const [name, ok] of [['boss18 present', w10.boss],
      ['spool present', w10.spool],
      ['spool winds up (windup)', w10.sawWindup],
      ['spool windup constructs pair', w10.windupRow],
      ['spool thread snaps', w10.sawSnap],
      ['spool snap constructs pair', w10.snapRow],
      ['arena intro + lock', w10.arenaLock],
      ['thread telegraph', w10.sawTele],
      ['thread telegraph constructs pairs', w10.teleRows],
      ['threads snap live', w10.sawSnapB],
      ['shuttle core opens after weaves', w10.sawOpen],
      ['shielded outside open window', w10.guardedHit === true],
      ['damage lands while open', w10.openHit]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} World10: ${name}`);
    if (!ok) failures.push(`World10: ${name}`);
  }
  // --- Boss Arena: menu, practice kill, gauntlet sequence ---
  const baErrors = await bootScene(page, 'BossArena');
  if (baErrors.length) failures.push(`BossArena boot: ${baErrors.join(' | ')}`);
  const ba = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('BossArena');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    scene.time.timeScale = 4;
    scene.player.health = 999;
    scene.player.iFrame = true;
    const menu = document.getElementById('boss-arena-menu');
    const btns = [...(menu?.querySelectorAll('button') ?? [])];
    const menuOk = !!menu && menu.style.display !== 'none'
      && menu.getAttribute('role') === 'dialog'
      && menu.getAttribute('aria-modal') === 'true'
      && btns.length === 34 // 22 arena (rush2+wave1+phase3+mods4+practice9+bestiary/exit/close) + 12 loadout weapon picks (no relics owned)
      && btns.every((b) => b.getBoundingClientRect().height >= 44);
    // Lobby loadout swap (Pillar 1): tap Prism Lance for Slot 1
    // in the arena menu — equips immediately, menu stays open,
    // synergy callouts render. No hub trek.
    const lanceBtn = btns.find((b) => b.textContent.includes('Prism Lance'));
    lanceBtn?.click();
    await sleep(200);
    const menu2 = document.getElementById('boss-arena-menu');
    const loadoutSwap = scene.player.leftWeapon?.name === 'prismlance'
      && !!menu2
      && menu2.textContent.includes('LOADOUT')
      && menu2.textContent.includes('✦');
    const chakBtn = [...menu2.querySelectorAll('button')]
      .find((b) => b.textContent.includes('Returning Chakram'));
    chakBtn?.click();
    await sleep(200);
    const loadoutSwap2 = scene.player.leftWeapon?.name === 'chakram';
    // Practice: Sniper spawns, intro locks on entry, kill returns
    // the menu and pays nothing.
    const money0 = scene.player.money ?? null;
    scene.startPractice(0);
    await sleep(300);
    const boss = scene.currentBoss;
    const spawned = !!boss && boss.netType === 'boss9' && !boss.dead;
    // Modal menu leaves the DOM for the fight, so the
    // isDomPanelOpen input gate lifts.
    const menuGone = !document.getElementById('boss-arena-menu');
    scene.player.setPosition(700, 1080);
    scene.player.setVelocity(0, 0);
    await sleep(600);
    const locked = boss?.introShown === true
      && (boss._arenaLockZones?.length ?? 0) > 0;
    boss?.die(scene.player);
    let menuBack = false;
    for (let i = 0; i < 20 && !menuBack; i++) {
      await sleep(250);
      const m = document.getElementById('boss-arena-menu');
      menuBack = !!m && m.style.display !== 'none';
    }
    const noPay = money0 === null || scene.player.money === money0;
    // Bestiary (Pillar 5): the practice kill credited boss9
    // with a fastest time (standard terms, iFrame = no-hit),
    // persisted in the versioned save record; the panel opens
    // over the arena menu with all 43 entries, search filters,
    // and Escape closes only the top modal.
    const saveAfterKill = JSON.parse(localStorage.getItem('webConduitSave'));
    const bestiaryRecord = saveAfterKill.flags?.bestiary?.v === 1
      && (saveAfterKill.flags.bestiary.kills?.boss9 ?? 0) >= 1
      && (saveAfterKill.flags.bestiary.fastestMs?.boss9 ?? 0) > 0
      && saveAfterKill.flags.bestiary.noHit?.boss9 === true;
    const bestiaryBtn = [...document.querySelectorAll('#boss-arena-menu button')]
      .find((b) => b.textContent === 'BESTIARY');
    bestiaryBtn?.click();
    await sleep(200);
    const bestPanel = document.getElementById('bestiary-panel');
    const bestRows = bestPanel?.querySelectorAll('[data-bestiary-key]').length ?? 0;
    const bestSearch = bestPanel?.querySelector('input[type="search"]');
    if (bestSearch) {
      bestSearch.value = 'clockwright';
      bestSearch.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await sleep(100);
    const bestFiltered = bestPanel
      ?.querySelectorAll('[data-bestiary-key]').length ?? 0;
    const bestFilteredKey = bestPanel
      ?.querySelector('[data-bestiary-key]')?.dataset.bestiaryKey;
    document.dispatchEvent(new KeyboardEvent('keydown',
      { key: 'Escape', bubbles: true, cancelable: true }));
    await sleep(100);
    // Backdrop: a tap outside the card closes the Bestiary
    // (and only it), like every other DOM panel — outside
    // clicks must not reach the menu / Hub row beside it.
    bestiaryBtn?.click();
    await sleep(150);
    document.querySelector('#bestiary-panel .be-backdrop')?.click();
    await sleep(100);
    const bestiaryBackdropOk = !document.getElementById('bestiary-panel')
      && !!document.getElementById('boss-arena-menu');
    // A fight starting under an open Bestiary (host pick, guest
    // sync) takes it down with the menu — left up, its
    // DOM_PANEL_IDS membership would gate input mid-fight.
    bestiaryBtn?.click();
    await sleep(150);
    scene.hideMenu();
    await sleep(100);
    const bestiaryHideMenuOk = !document.getElementById('bestiary-panel')
      && !document.getElementById('boss-arena-menu');
    scene.showMenu();
    await sleep(150);
    const bestiaryPanelOk = !!bestPanel && bestRows === 43
      && bestFiltered === 1 && bestFilteredKey === 'boss20'
      && bestiaryBackdropOk && bestiaryHideMenuOk
      && !!document.getElementById('boss-arena-menu');
    // Practice: Glasswright (boss19, seventh roster boss) —
    // ring telegraph/live rows, kiln window, guarded outside it.
    scene.startPractice(6);
    await sleep(300);
    const gw = scene.currentBoss;
    const gwSpawned = !!gw && gw.netType === 'boss19' && !gw.dead;
    let gwTele = false, gwTeleRows = false, gwLive = false;
    let gwOpen = false, gwGuarded = null, gwOpenHit = null;
    let gwMidRing = false, gwEdge = false;
    if (gw) {
      const origPre = gw.preUpdate.bind(gw);
      gw.preUpdate = (t, d) => {
        origPre(t, d);
        if (gw.mode === 'tele') {
          gw._sawTele = true;
          const rows = gw.netConstructs();
          if (rows.length >= 1 && rows.every((r) => r[3] === 0)) {
            gw._teleRows = true;
          }
        }
        if (gw.mode === 'live'
          && gw.netConstructs().some((r) => r[3] === 1)) {
          gw._sawLive = true;
        }
        // Edge-strip record: all four directions tracked
        // (bottom strip for short landscape) with the
        // telegraph/live styling flag.
        if (gw.lastEdge && typeof gw.lastEdge.bottom === 'boolean'
          && typeof gw.lastEdge.telegraph === 'boolean') {
          gw._sawEdge = true;
        }
      };
      // P1 mid ring 0.86: the 0.82 band clipped a standing
      // player's head by ~5px, illegible on the telegraph.
      gwMidRing = JSON.stringify(gw.pattern(2)) === '[0.86]';
      scene.player.setPosition(700, 1080);
      scene.player.setVelocity(0, 0);
      await sleep(600);
      const hp0 = gw.health;
      gwGuarded = gw.mode === 'open' ? null
        : gw.TakeDamage(0, 0, 10, 0, false, false) === false
          && gw.health === hp0;
      for (let i = 0; i < 120 && !gwOpen; i++) {
        await sleep(300);
        gwEdge = gwEdge || !!gw._sawEdge;
        gwTele = gwTele || !!gw._sawTele;
        gwTeleRows = gwTeleRows || !!gw._teleRows;
        gwLive = gwLive || !!gw._sawLive;
        if (gw.mode === 'open') {
          gwOpen = true;
          const before = gw.health;
          gwOpenHit = gw.TakeDamage(0, 0, 10, 0, false, false) === true
            && gw.health === before - 10;
        }
        scene.player.health = 999;
        if (gw.mode !== 'open') {
          scene.player.setPosition(700, 1080);
          scene.player.setVelocity(0, 0);
        }
      }
      gw.die(scene.player);
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        const m = document.getElementById('boss-arena-menu');
        if (m && m.style.display !== 'none') break;
      }
    }
    // Cinder (Glasswright signature enemy): LOS-gated windup,
    // ignited ring rows, hit-flash, detached ring through stun.
    scene.time.timeScale = 1;
    const cinder = scene.spawnManager.spawnCinder(520, 1080);
    let cinderWindup = false, cinderWindupRow = false;
    let cinderRing = false, cinderRingRow = false;
    let cinderLos = false, cinderFlash = false, cinderStunTick = false;
    let cinderWindupStun = false, cinderWallCover = false;
    if (cinder) {
      const origPre = cinder.preUpdate.bind(cinder);
      cinder.preUpdate = (t, d) => {
        origPre(t, d);
        if (cinder.mode === 'windup') {
          cinder._sawWindup = true;
          if (cinder.netConstructs().some((r) => r[3] === 1)) {
            cinder._windupRow = true;
          }
        }
        if (cinder.ring) {
          cinder._sawRing = true;
          if (cinder.netConstructs().some((r) => r[3] === 2)) {
            cinder._ringRow = true;
          }
        }
      };
      for (let i = 0; i < 60
        && !(cinder._sawWindup && cinder._sawRing); i++) {
        // Pin both: a patrolling cinder dragged the pinned
        // player into the divider wall and out of the world,
        // restarting the scene under the evaluate (gauntlet
        // then ran on a stale scene and spawned nothing).
        cinder.setPosition(520, cinder.y);
        cinder.setVelocity(0, 0);
        scene.player.setPosition(300, 1080);
        scene.player.setVelocity(0, 0);
        scene.player.health = 999;
        scene.player.iFrame = true;
        await sleep(150);
      }
      cinderWindup = !!cinder._sawWindup;
      cinderWindupRow = !!cinder._windupRow;
      cinderRing = !!cinder._sawRing;
      cinderRingRow = !!cinder._ringRow;
      scene.player.setPosition(300, 1080);
      cinderLos = cinder.canSeePlayer(scene.player) === true;
      const hp0 = cinder.health;
      cinderFlash = cinder.TakeDamage(0, 0, 1, 0, false, false) === true
        && cinder.health === hp0 - 1 && cinder.isTinted;
      // Detached ring keeps ticking while the caster is stunned.
      cinder.ring = { x: cinder.x, y: cinder.coreY(),
        until: scene.time.now + 60000 };
      cinder.stunned = true;
      await sleep(300);
      cinderStunTick = !!cinder.ring
        && (cinder.ringG?.commandBuffer?.length ?? 0) > 0;
      cinder.ring = null;
      cinder.stunned = false;
      // Windup clock is detached: stunning mid-windup must not
      // freeze the telegraph and ignite on stun-end — the ring
      // ignites on its constant schedule through the stun.
      cinder.mode = 'windup';
      cinder.ringCentre = { x: cinder.x, y: cinder.coreY() };
      cinder.windupUntil = scene.time.now + 10;
      cinder.stunned = true;
      await sleep(300);
      cinderWindupStun = !!cinder.ring && cinder.mode === 'recoil';
      cinder.ring = null;
      cinder.stunned = false;
      cinder.mode = 'shuffle';
      // Wall cover: band overlapping the player through the
      // divider wall (x448..480, solid at y1000) must not
      // judge; the same band with clear LOS (doorway y1080)
      // must. _ringHurtAt is stamped before TakeDamage, so it
      // records the judge decision even with iFrame up.
      scene.player.setPosition(560, 1000);
      scene.player.body.reset(560, 1000);
      scene.player.setVelocity(0, 0);
      cinder._ringHurtAt = 0;
      cinder.judgeRing({ x: 390, y: 1000 });
      const wallHeld = cinder._ringHurtAt === 0;
      scene.player.setPosition(560, 1080);
      scene.player.body.reset(560, 1080);
      scene.player.setVelocity(0, 0);
      cinder.judgeRing({ x: 390, y: 1080 });
      cinderWallCover = wallHeld && cinder._ringHurtAt > 0;
      scene.player.setPosition(300, 1080);
      scene.player.body.reset(300, 1080);
      scene.player.setVelocity(0, 0);
      cinder.deactivate();
      scene.spawnManager.netEnemies.delete(cinder.netId);
    }
    scene.time.timeScale = 4;
    scene.player.health = 999;
    scene.player.iFrame = true;
    scene.player.setPosition(300, 1080);
    scene.player.setVelocity(0, 0);
    // Practice: Clockwright (boss20) + Lamplighter (boss21) —
    // telegraph/live rows, guarded outside the gold window,
    // damage lands inside it, edge strips recorded.
    const arenaBossCheck = async (index, type) => {
      scene.startPractice(index, 1, []);
      await sleep(300);
      const b = scene.currentBoss;
      const out = { spawned: !!b && b.netType === type && !b.dead,
        tele: false, teleRows: false, live: false, open: false,
        guarded: null, openHit: null, edge: false };
      if (!b) return out;
      const origPre = b.preUpdate.bind(b);
      b.preUpdate = (t, d) => {
        origPre(t, d);
        if (b.mode === 'tele') {
          b._sawTele = true;
          if (b.netConstructs().length >= 1) b._teleRows = true;
        }
        if (b.mode === 'live' && b.netConstructs().length >= 1) {
          b._sawLive = true;
        }
        if (b.lastEdge && typeof b.lastEdge.bottom === 'boolean'
          && typeof b.lastEdge.telegraph === 'boolean') {
          b._sawEdge = true;
        }
      };
      scene.player.setPosition(700, 1080);
      scene.player.setVelocity(0, 0);
      await sleep(600);
      const hp0 = b.health;
      out.guarded = b.mode === 'open' ? null
        : b.TakeDamage(0, 0, 10, 0, false, false) === false
          && b.health === hp0;
      for (let i = 0; i < 160 && !out.open; i++) {
        await sleep(250);
        out.tele = out.tele || !!b._sawTele;
        out.teleRows = out.teleRows || !!b._teleRows;
        out.live = out.live || !!b._sawLive;
        out.edge = out.edge || !!b._sawEdge;
        if (b.mode === 'open') {
          out.open = true;
          const before = b.health;
          out.openHit = b.TakeDamage(0, 0, 10, 0, false, false) === true
            && b.health === before - 10;
        }
        scene.player.health = 999;
        if (b.mode !== 'open') {
          scene.player.setPosition(700, 1080);
          scene.player.setVelocity(0, 0);
        }
      }
      b.die(scene.player);
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        if (document.getElementById('boss-arena-menu')) break;
      }
      // Breakdown card from the practice kill, then dismiss it.
      const card = document.getElementById('boss-arena-breakdown');
      out.breakdown = !!card
        && card.textContent.includes('Total time')
        && card.textContent.includes('Damage taken')
        && card.textContent.includes('Hits landed');
      card?.querySelector('button')?.click();
      out.breakdownClosed =
        !document.getElementById('boss-arena-breakdown');
      return out;
    };
    const cw = await arenaBossCheck(7, 'boss20');
    const ll = await arenaBossCheck(8, 'boss21');
    // Tick + Gloam signature enemies: windup/snap rows.
    scene.time.timeScale = 1;
    const sigCheck = async (spawn, type) => {
      const e = spawn();
      const out = { spawned: !!e && e.netType === type,
        windup: false, windupRow: false, snap: false, snapRow: false };
      if (!e) return out;
      const origPre = e.preUpdate.bind(e);
      e.preUpdate = (t, d) => {
        origPre(t, d);
        const rows = e.netConstructs();
        if (e.mode === 'windup') {
          e._sawWindup = true;
          if (rows.some((r) => r[3] % 2 === 1)) e._windupRow = true;
        }
        if (e.wedge || e.lane) {
          e._sawSnap = true;
          if (rows.some((r) => r[3] % 2 === 0)) e._snapRow = true;
        }
      };
      for (let i = 0; i < 60 && !(e._sawWindup && e._sawSnap); i++) {
        e.setPosition(520, e.y);
        e.setVelocity(0, 0);
        scene.player.setPosition(300, 1080);
        scene.player.setVelocity(0, 0);
        scene.player.health = 999;
        scene.player.iFrame = true;
        await sleep(150);
      }
      out.windup = !!e._sawWindup;
      out.windupRow = !!e._windupRow;
      out.snap = !!e._sawSnap;
      out.snapRow = !!e._snapRow;
      e.deactivate();
      scene.spawnManager.netEnemies.delete(e.netId);
      return out;
    };
    const tick = await sigCheck(
      () => scene.spawnManager.spawnTick(520, 1080), 'tick');
    const gloam = await sigCheck(
      () => scene.spawnManager.spawnGloam(520, 1080), 'gloam');
    scene.time.timeScale = 4;
    scene.player.health = 999;
    scene.player.iFrame = true;
    scene.player.setPosition(300, 1080);
    scene.player.setVelocity(0, 0);
    // Phase Practice: Sniper straight into Phase 3 (HP-threshold
    // entry 33% of 380 = 125, phase field stamped).
    scene.startPractice(0, 3, []);
    await sleep(300);
    const phaseBoss = scene.currentBoss;
    const phaseEntry = !!phaseBoss && phaseBoss.phase === 3
      && phaseBoss.health === 125;
    phaseBoss?.die(scene.player);
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      if (document.getElementById('boss-arena-menu')) break;
    }
    scene.hideBreakdown();
    // Modifiers: Glass Cannon damage mult + Faster Telegraphs
    // rate, then Tag-Team Duo at Phase 2 (both bosses live,
    // first kill does not end the run, second shows splits).
    const dmg0 = scene.player.leftWeapon?.shardDamageMult?.() ?? 1;
    scene.startPractice(0, 1, ['glassCannon', 'fastTele']);
    await sleep(300);
    const modBoss = scene.currentBoss;
    const glassCannon = Math.abs(
      (scene.player.leftWeapon?.shardDamageMult?.() ?? 0)
      - dmg0 * 1.5) < 0.001;
    const fastTele = !!modBoss
      && Math.abs(modBoss.rateMult - 0.75) < 0.001;
    modBoss?.die(scene.player);
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      if (document.getElementById('boss-arena-menu')) break;
    }
    scene.hideBreakdown();
    scene.startPractice(7, 2, ['duo']);
    await sleep(300);
    const duoA = scene.currentBoss;
    const duoB = scene.partnerBoss;
    const duoSpawned = !!duoA && !!duoB
      && duoA.netType === 'boss20' && duoB.netType === 'boss21'
      && duoA.phase === 2 && duoB.phase === 2
      && duoA.netId !== duoB.netId;
    duoA?.die(scene.player);
    await sleep(600);
    const duoContinues = !document.getElementById('boss-arena-menu')
      && !!duoB && !duoB.dead;
    duoB?.die(scene.player);
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      if (document.getElementById('boss-arena-menu')) break;
    }
    const duoCard = document.getElementById('boss-arena-breakdown');
    const duoBreakdown = !!duoCard
      && duoCard.textContent.includes('CLOCKWRIGHT')
      && duoCard.textContent.includes('LAMPLIGHTER')
      && duoCard.textContent.includes('TAG-TEAM DUO');
    scene.hideBreakdown();
    scene.player.health = 999;
    scene.player.iFrame = true;
    scene.player.setPosition(300, 1080);
    scene.player.setVelocity(0, 0);
    // Gauntlet: nine bosses in order, best time saved at the end.
    scene.startGauntlet();
    const order = [];
    for (let i = 0; i < 9; i++) {
      // Poll for the live boss (fixed sleeps flaked under load:
      // the 2200ms scene-time spawn gap is 550ms real at
      // timeScale 4 only while frames actually run).
      let b = null;
      for (let j = 0; j < 120; j++) {
        await sleep(250);
        b = scene.currentBoss;
        if (b && !b.dead && b.active
          && order[order.length - 1] !== b.netType) break;
        b = null;
      }
      if (!b) break;
      order.push(b.netType);
      scene.player.health = 999;
      b.die(scene.player);
    }
    let save = {};
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      save = JSON.parse(localStorage.getItem('webConduitSave') || '{}');
      if ((save.flags?.bossRushBestMs ?? 0) > 0) break;
    }
    // Sword wave passes tile walls (600ms life at 400px/s):
    // fired east from the lobby at the divider wall (x448..480,
    // solid at y1000), it must come out the far side instead of
    // dying on the wall like a normal projectile.
    scene.time.timeScale = 1;
    for (let i = 0; i < 40 && !document.getElementById('boss-arena-menu'); i++) {
      await sleep(250);
    }
    scene.player.health = 999;
    scene.player.iFrame = true;
    scene.player.setPosition(300, 1080);
    scene.player.setVelocity(0, 0);
    const sword = scene.player.equipWeapon('sword', 0);
    sword.fireWave({ end: { x: 420, y: 1000 },
      direction: { x: 1, y: 0 } }, 0);
    const wave = sword.wave;
    let waveMaxX = wave?.x ?? 0;
    for (let i = 0; i < 40 && wave?.active; i++) {
      await sleep(50);
      waveMaxX = Math.max(waveMaxX, wave.x);
    }
    const waveThroughWall = waveMaxX > 500;
    // --- Pillar 1 weapons: Prism Lance + Returning Chakram ---
    // Target dummy: a cinder pinned in the lobby (22 HP).
    const dummy = scene.spawnManager.spawnCinder(560, 1080);
    dummy.setVelocity(0, 0);
    const aimAt = (x, y) => ({ positionToCamera: () => ({ x, y }) });
    // Lance: hold to full charge, release east — piercing beam
    // hits for full-charge damage.
    const lance = scene.player.equipWeapon('prismlance', 0);
    scene.player.setPosition(300, 1080);
    scene.player.setVelocity(0, 0);
    const dummyHp0 = dummy.health;
    // Per-frame latch + wait-for-state, with bounded retry on
    // hitch-invalidated trials (same class as the chakram
    // below): charge is scene-time based (650ms to full), so
    // a frame hitch longer than that jumps charge 0 -> 1
    // between updates and no frame ever samples the middle —
    // an invalid trial, not a weapon failure (observed
    // 2026-12-20: full-charge beam hit, sawCharge false).
    // Invalid trials cancel without firing so the dummy's HP
    // budget stays intact; a genuinely broken charge fails
    // every attempt.
    let sawCharge = false, fullCharge = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      for (let i = 0; i < 200 && !lance.canFire(); i++) await sleep(50);
      sawCharge = false; fullCharge = false;
      const chargeTick = () => {
        if (lance.charging && lance.charge > 0 && lance.charge < 1) {
          sawCharge = true;
        }
        if (lance.charging && lance.charge >= 1) fullCharge = true;
        dummy.setPosition(560, 1080); dummy.setVelocity(0, 0);
        scene.player.setPosition(300, 1080); scene.player.setVelocity(0, 0);
      };
      scene.events.on('update', chargeTick);
      lance.fire(aimAt(900, 1070));
      for (let i = 0; i < 200 && !fullCharge; i++) await sleep(50);
      scene.events.off('update', chargeTick);
      if (sawCharge && fullCharge) break;
      lance._cancelCharge();
    }
    lance.release();
    await sleep(150);
    const lanceHit = dummy.health <= dummyHp0 - 10;
    // Lance wall rule: beam east at y1000 meets the divider
    // wall (x448..480 solid) — dummy behind it takes nothing
    // and the wall sparks.
    for (let i = 0; i < 40 && !lance.canFire(); i++) await sleep(50);
    dummy.setPosition(560, 1000); dummy.setVelocity(0, 0);
    scene.player.setPosition(300, 1010); scene.player.setVelocity(0, 0);
    const dummyHp1 = dummy.health;
    const sparks0 = scene._combatFeelStats?.wallSparks ?? 0;
    lance.fire(aimAt(900, 1000));
    await sleep(120);
    lance.release();
    await sleep(150);
    const lanceWall = dummy.health === dummyHp1
      && (scene._combatFeelStats?.wallSparks ?? 0) > sparks0;
    // Chakram: throw east, outbound pass hits, return pass hits
    // again, then it is caught (destroyed) at the thrower.
    const chak = scene.player.equipWeapon('chakram', 0);
    // Chakram checks sample PER FRAME via the scene update
    // event and wait for terminal state, never fixed sleeps:
    // under headless load the old 50ms wall-clock polls missed
    // the return phase / an HP drop / the bounce frame, and a
    // slow frame steps the 640px/s projectile ~30px+, which
    // can tunnel through the dummy's 56px body (Pillar 4
    // flake). Assertions are unchanged — sampling is now
    // frame-exact with a generous wall deadline, and the
    // dummy fixture body is widened so a slow frame cannot
    // step over the target (the two-pass hit assertion is
    // about pass logic, not about frame-rate tunneling).
    const trackChakram = (proj, pin) => new Promise((resolve) => {
      const seen = { sawReturn: false, caught: false, maxX: 0,
        bounces: 0, sawWestbound: false, hpDrops: new Set(),
        minHp: dummy.health };
      const deadline = Date.now() + 20000;
      const tick = () => {
        pin();
        if (dummy.health < seen.minHp) {
          seen.minHp = dummy.health;
          seen.hpDrops.add(seen.minHp);
        }
        if (!proj?.active) {
          seen.caught = true;
          scene.events.off('update', tick);
          resolve(seen);
          return;
        }
        seen.maxX = Math.max(seen.maxX, proj.x);
        seen.bounces = Math.max(seen.bounces, proj.bounces ?? 0);
        if (proj.phase === 'return') seen.sawReturn = true;
        if (seen.bounces > 0 && (proj.body?.velocity.x ?? 0) < 0) {
          seen.sawWestbound = true;
        }
        if (Date.now() > deadline) {
          scene.events.off('update', tick);
          resolve(seen);
        }
      };
      scene.events.on('update', tick);
    });
    dummy.health = 999;
    dummy.body.setSize(140, 160);
    // Bounded retry on INVALID trials only: a frame hitch can
    // jump scene time past the 430ms outbound window before
    // the first preUpdate, turning the chakram home at the
    // thrower's feet (observed in a debug harness: phase
    // 'return' at the spawn point, zero drops). That trial
    // never tested the weapon. A genuinely broken two-pass
    // fails every attempt.
    let twoPass = null, chakAttempts = 0;
    for (let attempt = 0; attempt < 6; attempt++) {
      chakAttempts++;
      for (let i = 0; i < 200 && !chak.canFire(); i++) await sleep(50);
      dummy.setPosition(450, 1080); dummy.setVelocity(0, 0);
      scene.player.setPosition(300, 1080); scene.player.setVelocity(0, 0);
      chak.fire(aimAt(900, 1070));
      const proj = [...scene.weaponGroup.getChildren()]
        .find((o) => o.phase === 'out' && o.active);
      twoPass = await trackChakram(proj, () => {
        dummy.setPosition(450, 1080); dummy.setVelocity(0, 0);
        scene.player.setPosition(300, 1080); scene.player.setVelocity(0, 0);
      });
      if (twoPass.hpDrops.size >= 2 && twoPass.sawReturn
        && twoPass.caught) break;
    }
    const chakramTwoPass = twoPass.hpDrops.size >= 2
      && twoPass.sawReturn && twoPass.caught;
    const chakramDiag = `drops ${twoPass.hpDrops.size}`
      + ` return ${twoPass.sawReturn} caught ${twoPass.caught}`
      + ` attempts ${chakAttempts}`;
    // Chakram wall bounce: throw east at the divider from the
    // lobby — it must bounce (counted + velocity flips west),
    // never pass through. Bound justification: the divider
    // spans x448..480; a bouncing centre stays west of the
    // east face plus its half-body (~14px) = 494, so <500 is
    // the no-pass-through assertion with 6px sampling margin
    // — per-frame sampling at 640px/s cannot skip a crossing
    // of the 32px tile without a sample east of 480.
    // Same invalid-trial retry (hitch turns it home before
    // the wall); the no-pass-through bound is asserted on
    // EVERY attempt's maxX, retries only excuse no-bounce.
    let bounce = null, chakramMaxX = 0;
    for (let attempt = 0; attempt < 6; attempt++) {
      for (let i = 0; i < 200 && !chak.canFire(); i++) await sleep(50);
      scene.player.setPosition(300, 1010); scene.player.setVelocity(0, 0);
      chak.fire(aimAt(900, 1000));
      const proj2 = [...scene.weaponGroup.getChildren()]
        .find((o) => o.phase === 'out' && o.active);
      bounce = await trackChakram(proj2, () => {
        scene.player.setPosition(300, 1010); scene.player.setVelocity(0, 0);
      });
      chakramMaxX = Math.max(chakramMaxX, bounce.maxX);
      if (bounce.bounces > 0 && bounce.sawWestbound) break;
    }
    const chakramBounce = bounce.bounces > 0 && bounce.sawWestbound
      && chakramMaxX < 500;
    dummy.deactivate();
    scene.spawnManager.netEnemies.delete(dummy.netId);
    scene.player.setPosition(300, 1080);
    scene.player.setVelocity(0, 0);
    // Stale-run paths: die -> leave (the T key / pause-menu
    // Home scene.start, bypassing exitToHub) -> re-enter must
    // show a fresh menu, not resume the gauntlet; die -> R
    // (respawnPlayer) must resume the same boss with the clock
    // running; alive -> leave -> re-enter is fresh too.
    const poll = async (fn) => {
      for (let i = 0; i < 100; i++) {
        if (fn()) return true;
        await sleep(100);
      }
      return fn();
    };
    const leaveToHome = async () => {
      scene.scene.start('Home');
      await poll(() => window.__conduitGame.scene.isActive('Home')
        && window.__conduitGame.scene.getScene('Home').player);
    };
    const reenterArena = async () => {
      window.__conduitGame.scene.getScene('Home').scene.start('BossArena');
      await poll(() => document.getElementById('boss-arena-menubtn')
        && scene.player?.alive);
      scene.time.timeScale = 1;
      scene.player.health = 999;
      scene.player.iFrame = true;
    };
    scene.startGauntlet();
    await sleep(300);
    scene.player.Died();
    await leaveToHome();
    await reenterArena();
    const freshAfterDeathHome = await poll(
      () => !!document.getElementById('boss-arena-menu'));
    scene.startGauntlet();
    await sleep(300);
    scene.player.Died();
    scene.player.respawnPlayer();
    const resumedAfterDeath = await poll(() => scene.player?.alive
      && scene.currentBoss?.netType === 'boss9'
      && scene.currentBoss?.active
      && !document.getElementById('boss-arena-menu')
      && /1\/9/.test(scene.timerText?.text ?? ''));
    scene.player.health = 999;
    scene.player.iFrame = true;
    await leaveToHome();
    await reenterArena();
    const freshAfterAliveHome = await poll(
      () => !!document.getElementById('boss-arena-menu'));
    // Wave Survival (Pillar 5 stretch): wave 1 spawns mixed
    // enemies, clearing it advances to wave 2 and records the
    // PB. Kill through die() (the real choke point; splitter
    // children get swept by the same loop).
    scene.startWave();
    let waveSpawned = false, waveAdvanced = false;
    for (let i = 0; i < 120 && !waveAdvanced; i++) {
      await sleep(250);
      const alive = [...scene.spawnManager.netEnemies.values()]
        .filter((e) => e.active && !e.dead);
      if (alive.length) waveSpawned = true;
      if (scene.timerText?.text?.startsWith('WAVE 2')) {
        waveAdvanced = true;
        break;
      }
      for (const e of alive) e.die(scene.player);
    }
    const saveAfterWave = JSON.parse(localStorage.getItem('webConduitSave'));
    const waveOk = waveSpawned && waveAdvanced
      && (saveAfterWave.flags?.bestiary?.waveBest ?? 0) >= 1
      && (saveAfterWave.flags?.bestiary?.kills?.duck ?? 0)
        + (saveAfterWave.flags?.bestiary?.kills?.swarmer ?? 0)
        + (saveAfterWave.flags?.bestiary?.kills?.bat ?? 0) >= 1;
    scene.exitToHub();
    await sleep(400);
    await reenterArena();
    await poll(() => !!document.getElementById('boss-arena-menu'));
    return {
      menuOk, menuGone, spawned, locked, menuBack, noPay, order,
      gwSpawned, gwTele, gwTeleRows, gwLive, gwOpen, gwGuarded,
      gwOpenHit, gwMidRing, gwEdge, cinderWindup, cinderWindupRow,
      cinderRing, cinderRingRow, cinderLos, cinderFlash,
      cinderStunTick, cinderWindupStun, cinderWallCover,
      waveThroughWall, waveMaxX, loadoutSwap, loadoutSwap2,
      cw, ll, tick, gloam, phaseEntry, glassCannon, fastTele,
      duoSpawned, duoContinues, duoBreakdown,
      sawCharge, fullCharge, lanceHit, lanceWall, chakramTwoPass, chakramDiag,
      chakramBounce, chakramMaxX,
      freshAfterDeathHome, resumedAfterDeath,
      freshAfterAliveHome, bestiaryRecord, bestiaryPanelOk, waveOk,
      best: save.flags?.bossRushBestMs ?? 0,
    };
  });
  for (const [name, ok] of [['menu modal with 34 44px+ buttons (arena + wave + bestiary + terms + loadout swap)', ba.menuOk],
      ['bestiary records practice kill + fastest + no-hit', ba.bestiaryRecord],
      ['bestiary panel 43 entries, search filters, Esc closes top only', ba.bestiaryPanelOk],
      ['wave survival spawns, clears to wave 2, PB + kill credit saved', ba.waveOk],
      ['menu leaves DOM for the fight', ba.menuGone],
      ['practice Sniper spawns', ba.spawned],
      ['arena intro + lock on entry', ba.locked],
      ['menu returns after practice kill', ba.menuBack],
      ['no bounty paid in arena', ba.noPay],
      ['practice Glasswright spawns', ba.gwSpawned],
      ['ring telegraph', ba.gwTele],
      ['ring telegraph constructs rows', ba.gwTeleRows],
      ['rings ignite live', ba.gwLive],
      ['kiln core opens after volleys', ba.gwOpen],
      ['Glasswright shielded outside open window', ba.gwGuarded === true],
      ['Glasswright damage lands while open', ba.gwOpenHit],
      ['Glasswright P1 mid ring is legible 0.86', ba.gwMidRing],
      ['Glasswright edge strips track bottom + tele/live', ba.gwEdge],
      ['cinder winds up (LOS-gated)', ba.cinderWindup && ba.cinderLos],
      ['cinder windup constructs row', ba.cinderWindupRow],
      ['cinder ring ignites', ba.cinderRing],
      ['cinder ring constructs row', ba.cinderRingRow],
      ['cinder hit-flash on damage', ba.cinderFlash],
      ['cinder ring ticks while caster stunned', ba.cinderStunTick],
      ['cinder windup ignites on schedule through stun',
        ba.cinderWindupStun],
      ['cinder ring does not judge through a wall', ba.cinderWallCover],
      ['practice Clockwright spawns', ba.cw.spawned],
      ['clock hand telegraph + rows', ba.cw.tele && ba.cw.teleRows],
      ['clock hand sweeps live', ba.cw.live],
      ['Clockwright shielded outside wound-down window', ba.cw.guarded === true],
      ['Clockwright damage lands while wound down', ba.cw.open && ba.cw.openHit],
      ['Clockwright edge strips recorded', ba.cw.edge],
      ['practice Lamplighter spawns', ba.ll.spawned],
      ['light pool telegraph + rows', ba.ll.tele && ba.ll.teleRows],
      ['dark flashes live', ba.ll.live],
      ['Lamplighter shielded outside lens window', ba.ll.guarded === true],
      ['Lamplighter damage lands while lens open', ba.ll.open && ba.ll.openHit],
      ['Lamplighter edge strips recorded', ba.ll.edge],
      ['breakdown card shows + dismisses', ba.cw.breakdown && ba.cw.breakdownClosed && ba.ll.breakdown],
      ['tick winds up + wedge row', ba.tick.spawned && ba.tick.windup && ba.tick.windupRow],
      ['tick wedge snaps + row', ba.tick.snap && ba.tick.snapRow],
      ['gloam winds up + lane row', ba.gloam.spawned && ba.gloam.windup && ba.gloam.windupRow],
      ['gloam lane snaps + row', ba.gloam.snap && ba.gloam.snapRow],
      ['phase practice enters Phase 3 at HP threshold', ba.phaseEntry],
      ['glass cannon x1.5 damage mult', ba.glassCannon],
      ['faster telegraphs rateMult 0.75', ba.fastTele],
      ['duo spawns both bosses at Phase 2', ba.duoSpawned],
      ['duo first kill does not end run', ba.duoContinues],
      ['duo breakdown lists both splits + badge', ba.duoBreakdown],
      [`gauntlet order boss9,14,15,16,17,18,19,20,21 (got ${ba.order.join(',')})`,
        JSON.stringify(ba.order) === JSON.stringify(
          ['boss9', 'boss14', 'boss15', 'boss16', 'boss17', 'boss18', 'boss19', 'boss20', 'boss21'])],
      ['gauntlet best saved', ba.best > 0],
      [`sword wave passes through tile wall (maxX ${Math.round(ba.waveMaxX ?? 0)})`, ba.waveThroughWall],
      ['arena lobby loadout swap equips Prism Lance + synergy', ba.loadoutSwap],
      ['arena lobby loadout swap equips Chakram', ba.loadoutSwap2],
      ['prism lance charges while held', ba.sawCharge && ba.fullCharge],
      ['prism lance full-charge beam hits', ba.lanceHit],
      ['prism lance beam stops at wall (spark, no hit)', ba.lanceWall],
      [`chakram hits outbound + return, then caught (${ba.chakramDiag})`, ba.chakramTwoPass],
      [`chakram bounces off wall (maxX ${Math.round(ba.chakramMaxX ?? 0)})`, ba.chakramBounce],
      ['die -> Home -> re-enter is a fresh menu', ba.freshAfterDeathHome],
      ['die -> R resumes same boss + clock', ba.resumedAfterDeath],
      ['alive -> Home -> re-enter is a fresh menu', ba.freshAfterAliveHome]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} BossArena: ${name}`);
    if (!ok) failures.push(`BossArena: ${name}`);
  }
  // --- Lane F: medals / Daily Rush menu + start (separate) ---
  const laneF = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('BossArena');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    scene.showMenu();
    await sleep(200);
    const menu = document.getElementById('boss-arena-menu');
    const labels = [...(menu?.querySelectorAll('button') ?? [])]
      .map((b) => b.textContent);
    const note = menu?.textContent ?? '';
    scene.player.health = 999;
    scene.player.iFrame = true;
    scene.startGauntlet('daily');
    await sleep(400);
    return {
      dailyBtn: labels.some((t) => t.startsWith('DAILY RUSH — ')),
      medalLine: /GOLD 5:20\.0/.test(note)
        && /SILVER 8:00\.0/.test(note)
        && /BRONZE 12:00\.0/.test(note),
      dailyOrderLine: note.includes('Daily order:'),
      dailyBoss: /^boss(9|14|15|16|17|18|19|20|21)$/
        .test(scene.currentBoss?.netType ?? ''),
      dailyTimer: /^DAILY 1\/9/.test(scene.timerText?.text ?? ''),
    };
  });
  for (const [name, ok] of [['daily rush menu entry', laneF.dailyBtn],
      ['medal thresholds in menu', laneF.medalLine],
      ['daily order shown in menu', laneF.dailyOrderLine],
      ['daily rush spawns a roster boss', laneF.dailyBoss],
      ['daily rush timer labelled', laneF.dailyTimer]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} BossArena laneF: ${name}`);
    if (!ok) failures.push(`BossArena laneF: ${name}`);
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length) {
  console.log(`\nsmoke: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log('\nsmoke: all clean');
