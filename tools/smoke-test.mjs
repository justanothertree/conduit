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

  // --- Coin bounce settle (green-egg glitch regression) ---
  // Coins bounced at .99 restitution with no settle threshold, so
  // they strobed floor-to-spawn-height forever. Now bounce decays
  // (.62) and Coin rests once the rebound is small: after a few
  // scene-seconds, settled coins must sit still with bounce 0.
  const coinErrors = await bootScene(page, 'World1');
  if (coinErrors.length) failures.push(`World1 (coin boot): ${coinErrors.join(' | ')}`);
  const coinSettle = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World1');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const gravityCoins = () => scene.children.list.filter(
      (c) => c.texture?.key === 'coin' && c.body?.allowGravity && c.tintTopLeft === 0xffffff);
    // Wait up to 8 scene-seconds (wall-capped) for bounces to decay.
    const t0 = scene.time.now;
    const wall0 = Date.now();
    while (scene.time.now - t0 < 8000 && Date.now() - wall0 < 30000) await sleep(200);
    const coins = gravityCoins();
    const settled = coins.filter((c) => c.settled);
    const track = settled.map((c) => ({ c, ys: [] }));
    const fn = () => track.forEach((t) => t.ys.push(t.c.y));
    scene.events.on('postupdate', fn);
    const t1 = scene.time.now;
    while (scene.time.now - t1 < 1500 && Date.now() - wall0 < 45000) await sleep(100);
    scene.events.off('postupdate', fn);
    const maxRange = track.reduce(
      (m, t) => Math.max(m, Math.max(...t.ys) - Math.min(...t.ys)), 0);
    return {
      total: coins.length,
      settled: settled.length,
      maxBounce: Math.max(...coins.map((c) => c.body.bounce.y)),
      settledBounceZero: settled.every((c) => c.body.bounce.y === 0),
      maxRange: +maxRange.toFixed(2),
    };
  });
  const coinOk = coinSettle.settled >= 5 && coinSettle.maxBounce <= 0.62
    && coinSettle.settledBounceZero && coinSettle.maxRange < 2;
  console.log(`  ${coinOk ? 'ok' : 'FAIL'} coin bounce settles (settled ${coinSettle.settled}/${coinSettle.total}, maxBounce ${coinSettle.maxBounce}, settledRange ${coinSettle.maxRange}px)`);
  if (!coinOk) failures.push(`coin settle: ${JSON.stringify(coinSettle)}`);

  // --- Settled coin hit: spin must restart, then re-settle ---
  // Settle stop()s the spin tween and Phaser removes it;
  // restart() on the removed tween does not revive it (verified
  // live: angle frozen, isPlaying false). Coin.hit now recreates
  // the tween from the current angle. Knock a settled coin
  // straight up: it must spin again (angle advances, tween
  // playing) and re-settle upright with bounce 0.
  const coinRespin = await page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World1');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const coin = scene.children.list.find(
      (c) => c.texture?.key === 'coin' && c.settled && c.active);
    if (!coin) return { error: 'no settled coin' };
    // Park the player far away so the coin can't be picked up
    // mid-probe.
    scene.player.setPosition(coin.x + 2000, coin.y - 500);
    scene.player.setVelocity(0, 0);
    const angle0 = coin.angle;
    coin.hit(scene.player, 1, { x: 0, y: -1500 });
    const playingAfterHit = coin.spinTween?.isPlaying() === true;
    // Poll the spin instead of one fixed 900ms wall sample:
    // under headless load scene time lags wall time (same
    // effect the upright poll below already handles), so a
    // single sample can read angle unchanged (spunDeg 0 with
    // playingAfterHit/resettled/upright all green) even
    // though the coin spins and re-settles. Track the largest
    // excursion from the rest angle until it re-settles; the
    // upright rest angle is a multiple of 360, so the final
    // angle alone can't prove the spin happened.
    let maxSpunDeg = 0;
    const sampleSpin = () => {
      maxSpunDeg = Math.max(maxSpunDeg,
        Math.abs(coin.angle - angle0));
    };
    for (let i = 0; i < 30 && maxSpunDeg <= 30; i++) {
      await sleep(200);
      sampleSpin();
    }
    const t0 = scene.time.now;
    while (!coin.settled && scene.time.now - t0 < 8000) {
      await sleep(200);
      sampleSpin();
    }
    const spunDeg = maxSpunDeg;
    // Upright tween is 180ms of scene time; under headless
    // load scene time lags wall time, so poll for upright
    // (observed upright=false at a fixed 400ms wall sample
    // with every other settle signal green).
    let uprightErr = 180;
    for (let i = 0; i < 50; i++) {
      uprightErr = ((coin.angle % 360) + 540) % 360 - 180;
      if (Math.abs(uprightErr) < 2) break;
      await sleep(100);
    }
    return {
      playingAfterHit,
      spunDeg: +spunDeg.toFixed(1),
      resettled: coin.settled === true && coin.active,
      bounceZero: coin.body.bounce.y === 0,
      spinStopped: coin.spinTween?.isPlaying() === false,
      upright: Math.abs(uprightErr) < 2,
    };
  });
  const coinRespinOk = !coinRespin.error
    && coinRespin.playingAfterHit
    // Spin direction depends on which side the hit lands /
    // sample timing (observed -162.6deg on a clean re-spin):
    // assert spin magnitude, not sign.
    && Math.abs(coinRespin.spunDeg) > 30
    && coinRespin.resettled && coinRespin.bounceZero
    && coinRespin.spinStopped && coinRespin.upright;
  console.log(`  ${coinRespinOk ? 'ok' : 'FAIL'} settled coin hit re-spins + re-settles (${JSON.stringify(coinRespin)})`);
  if (!coinRespinOk) failures.push(`coin respin: ${JSON.stringify(coinRespin)}`);

  // --- MOTION setting: cycle, persistence, shake/flash gating ---
  // Esc-menu entry cycles Full -> Reduced -> Off -> Full and
  // persists versioned localStorage; reduced scales camera
  // shake intensity x0.35 and suppresses camera flash, off
  // suppresses both, full is the shipped passthrough. Reload
  // proves persistence; prefers-reduced-motion with no stored
  // choice defaults Reduced, and a stored Full overrides it.
  // Ends restored to Full with no stored key so later checks
  // (World4 hit-flash) see shipped defaults.
  const motionProbe = async () => page.evaluate(async () => {
    const scene = window.__conduitGame.scene.getScene('World1');
    const esc = window.__conduitGame.scene.getScene('EscMenu');
    const cam = scene.cameras.main;
    const stored = () => {
      try {
        return JSON.parse(localStorage.getItem(
          'conduit-motion-settings') || 'null');
      } catch { return 'corrupt'; }
    };
    const snap = () => ({
      label: esc.motionEntry?.text ?? null,
      stored: stored(),
    });
    const shakeSnap = () => {
      cam.shakeEffect.reset();
      cam.shake(300, 0.01, true);
      const out = {
        running: cam.shakeEffect.isRunning,
        intensity: +cam.shakeEffect.intensity.x.toFixed(5),
      };
      cam.shakeEffect.reset();
      return out;
    };
    const flashSnap = () => {
      cam.flashEffect.reset();
      cam.flash(300, 255, 255, 255, true);
      const running = cam.flashEffect.isRunning;
      cam.flashEffect.reset();
      return running;
    };
    const start = snap();
    esc.motionEntry.emit('pointerdown');
    const after1 = { ...snap(), shake: shakeSnap(), flash: flashSnap() };
    esc.motionEntry.emit('pointerdown');
    const after2 = { ...snap(), shake: shakeSnap(), flash: flashSnap() };
    esc.motionEntry.emit('pointerdown');
    const after3 = { ...snap(), shake: shakeSnap(), flash: flashSnap() };
    return { start, after1, after2, after3 };
  });
  const motion1 = await motionProbe();
  const motionCycleOk = motion1.start.label === 'MOTION: FULL'
    && motion1.after1.label === 'MOTION: REDUCED'
    && motion1.after1.stored?.v === 1
    && motion1.after1.stored?.level === 'reduced'
    && motion1.after1.shake.running
    && Math.abs(motion1.after1.shake.intensity - 0.0035) < 0.0001
    && motion1.after1.flash === false
    && motion1.after2.label === 'MOTION: OFF'
    && motion1.after2.stored?.level === 'off'
    && motion1.after2.shake.running === false
    && motion1.after2.flash === false
    && motion1.after3.label === 'MOTION: FULL'
    && motion1.after3.stored?.level === 'full'
    && motion1.after3.shake.running
    && Math.abs(motion1.after3.shake.intensity - 0.01) < 0.0001
    && motion1.after3.flash === true;
  console.log(`  ${motionCycleOk ? 'ok' : 'FAIL'} MOTION cycle scales/suppresses shake+flash, persists (${JSON.stringify(motion1)})`);
  if (!motionCycleOk) failures.push(`motion cycle: ${JSON.stringify(motion1)}`);
  // Persistence + OS default: store Reduced, reload -> Reduced;
  // clear storage + emulate reduced-motion, reload -> Reduced
  // default; cycle to Full (stored), reload under the same OS
  // pref -> Full override wins. Restore no-pref + clear after.
  await page.evaluate(() => {
    const esc = window.__conduitGame.scene.getScene('EscMenu');
    esc.motionEntry.emit('pointerdown'); // Full -> Reduced (stored)
  });
  await bootScene(page, 'World1');
  const motionPersisted = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EscMenu')
      .motionEntry?.text ?? null);
  await page.evaluate(() =>
    localStorage.removeItem('conduit-motion-settings'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await bootScene(page, 'World1');
  const motionOsDefault = await page.evaluate(() => {
    const esc = window.__conduitGame.scene.getScene('EscMenu');
    const label = esc.motionEntry?.text ?? null;
    esc.motionEntry.emit('pointerdown'); // Reduced -> Off
    esc.motionEntry.emit('pointerdown'); // Off -> Full (stored)
    return label;
  });
  await bootScene(page, 'World1');
  const motionOverride = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EscMenu')
      .motionEntry?.text ?? null);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() =>
    localStorage.removeItem('conduit-motion-settings'));
  const motionPersistOk = motionPersisted === 'MOTION: REDUCED'
    && motionOsDefault === 'MOTION: REDUCED'
    && motionOverride === 'MOTION: FULL';
  console.log(`  ${motionPersistOk ? 'ok' : 'FAIL'} MOTION persists across reload, OS-reduced defaults Reduced, stored Full overrides (persisted ${motionPersisted}, osDefault ${motionOsDefault}, override ${motionOverride})`);
  if (!motionPersistOk) {
    failures.push(`motion persistence: ${motionPersisted}/${motionOsDefault}/${motionOverride}`);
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
    let hitFlashReducedOff = false;
    let bulletWall = false;
    // Pillar 7 combat juice: telegraph ring + windup tick,
    // weak-window ping, crit snap (forced stormcrit stacks).
    let teleRing = false, windupTick = false, weakPing = false;
    let critSnap = false;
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
      // MOTION reduced suppresses the white hit-flash (hit still
      // records); cycle back to Full + clear storage after.
      await sleep(120); // flash timer (45ms) restores tint
      const esc = window.__conduitGame.scene.getScene('EscMenu');
      esc.motionEntry.emit('pointerdown'); // Full -> Reduced
      duck.health = duck.maxHealth;
      const hits1 = scene._combatFeelStats?.hits ?? 0;
      duck.TakeDamage(0, 0, 1, 0, false, false);
      hitFlashReducedOff = duck.tintFill !== true
        && (scene._combatFeelStats?.hits ?? 0) > hits1
        && esc.motionEntry.text === 'MOTION: REDUCED';
      esc.motionEntry.emit('pointerdown'); // Reduced -> Off
      esc.motionEntry.emit('pointerdown'); // Off -> Full
      localStorage.removeItem('conduit-motion-settings');
      const fb = duck.spawnFireball(duck.x, duck.y, 90, 500);
      await sleep(700);
      bulletWall = !!fb && !fb.active
        && (scene._combatFeelStats?.wallSparks ?? 0) >= 1;
      duck.windingUp = true;
      await sleep(300);
      teleRing = duck._teleRing?.visible === true;
      windupTick = (scene._combatAudioStats?.played?.windupTick ?? 0) >= 1;
      duck.windingUp = false;
      duck.shieldDown = true;
      await sleep(300);
      weakPing = (scene._combatAudioStats?.played?.weakPing ?? 0) >= 1
        && (scene._combatFeelStats?.weakWindows ?? 0) >= 1;
      duck.shieldDown = false;
      await sleep(120);
      // Crits only exist as the wave-perk stormcrit roll
      // (max 3 stacks = 36%), and perks gate on bossArena —
      // stamp both, then hit until the roll lands (40 hits at
      // 36% misses with p~2e-8), healing the duck between.
      scene.bossArena = true;
      scene.wavePerks = { stormcrit: 3 };
      for (let i = 0; i < 40
          && (scene._combatFeelStats?.crits ?? 0) < 1; i++) {
        duck.health = duck.maxHealth;
        duck.TakeDamage(0, 0, 1, 0, false, false, 'sword');
      }
      critSnap = (scene._combatAudioStats?.played?.critSnap ?? 0) >= 1
        && (scene._combatFeelStats?.crits ?? 0) >= 1;
      scene.wavePerks = {};
      scene.bossArena = false;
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
    return { boss: !!boss, dropped, losClear, losBlocked, hitFlash, hitFlashReducedOff, bulletWall, teleRing, windupTick, weakPing, critSnap };
  });
  for (const [name, ok] of [['boss9 present', w4.boss],
      ['LOS clear on same level', w4.losClear],
      ['LOS blocked through floor slab', w4.losBlocked],
      ['hit flash + confirmation recorded', w4.hitFlash],
      ['MOTION reduced suppresses hit-flash, hit still records', w4.hitFlashReducedOff],
      ['enemy fireball dies on wall', w4.bulletWall],
      ['telegraph ring shows while winding up', w4.teleRing],
      ['windup tick cue fired', w4.windupTick],
      ['weak-window ping fired', w4.weakPing],
      ['crit snap fired on forced crit', w4.critSnap],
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
      // Record tele from inside preUpdate: 400ms polls can step
      // over the whole telegraph at headless frame rates.
      const origPre = boss.preUpdate.bind(boss);
      boss.preUpdate = (tt, dd) => {
        origPre(tt, dd);
        if (boss.mode === 'tele') {
          sawTele = true;
          const rows = boss.netConstructs();
          if (rows.length === 1 && rows[0][3] === 0) teleRow = true;
        }
      };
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
      // Record tele/snap in preUpdate (same hardening as the
      // spool above): at timeScale 4 the snap window is
      // shorter than the 400ms poll below, so polling alone
      // can miss it entirely under headless load (observed
      // Milestone D run: 'threads snap live' FAIL while
      // tele/open/damage all passed).
      const origBossPre = boss.preUpdate.bind(boss);
      boss.preUpdate = (t, d) => {
        origBossPre(t, d);
        if (boss.mode === 'tele') {
          boss._sawTele = true;
          const rows = boss.netConstructs();
          if (rows.length >= 4 && rows.length % 2 === 0
            && rows.every((r) => r[3] === 0)) {
            boss._teleRows = true;
          }
        }
        if (boss.mode === 'snap'
          && boss.netConstructs().some((r) => r[3] === 1)) {
          boss._sawSnapB = true;
        }
      };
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
      // Poll, don't fixed-sleep: under shared-CPU load 500ms of
      // wall time can be a handful of frames (fixture hardening
      // 2026-12-26; assertion unchanged).
      for (let i = 0; i < 60 && !waveTicksStunned; i++) {
        await sleep(50);
        waveTicksStunned = crab.waves.length === 1
          && crab.waves[0].x > wx0 + 60;
      }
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
      // Poll, don't fixed-sleep: under headless load the 400ms
      // timer can fire late while frames keep running, by
      // which time the shard has landed and nulled itself
      // (ticked fine, sampled gone), or a stall can starve
      // the window to <4 frames (delta capped 50ms, so <100px
      // of fall is possible). Track the furthest fall seen;
      // a genuinely frozen shard never moves and still fails.
      let starMaxY = sy0;
      for (let i = 0; i < 60 && starMaxY <= sy0 + 100; i++) {
        await sleep(50);
        if (strider.star) {
          starMaxY = Math.max(starMaxY, strider.star.y);
        } else {
          // Landed (only tickStar nulls it in this fixture):
          // it fell the full column while stunned.
          starMaxY = fy;
        }
      }
      starTicksStunned = starMaxY > sy0 + 100;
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
      sawTele = sawTele || !!boss._sawTele;
      teleRows = teleRows || !!boss._teleRows;
      sawSnapB = sawSnapB || !!boss._sawSnapB;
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
    const masteryModsLocked = !!menu
      && menu.textContent.includes('FAR DUO')
      && menu.textContent.includes('OVERCLOCKED+');
    const menuOk = !!menu && menu.style.display !== 'none'
      && menu.getAttribute('role') === 'dialog'
      && menu.getAttribute('aria-modal') === 'true'
      && btns.length === 135 // 99 arena (rush/daily/random5/wave4+coop13+phase3+mods6 incl. mastery-gated+custom picker33+clear/start2+practice33+bestiary/training-dummy/pb-ghost-toggle/exit/close) + 36 loadout weapon picks (18 weapons x2 slots; no relics owned; solo = no ready-up section)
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
    // PB ghost toggle (arena menu): persisted off/on, then a
    // seeded 60s Sniper-practice ghost for the playback /
    // PB-replace checks below.
    document.getElementById('arena-pb-ghost-toggle')?.click();
    await sleep(150);
    const ghostToggleOff = JSON.parse(
      localStorage.getItem('conduit-pb-ghosts'))?.enabled === false
      && document.getElementById('arena-pb-ghost-toggle')
        ?.textContent.includes('OFF');
    document.getElementById('arena-pb-ghost-toggle')?.click();
    await sleep(150);
    const ghostToggleOn = JSON.parse(
      localStorage.getItem('conduit-pb-ghosts'))?.enabled === true
      && document.getElementById('arena-pb-ghost-toggle')
        ?.textContent.includes('ON');
    localStorage.setItem('conduit-pb-ghosts', JSON.stringify({
      v: 1, enabled: true,
      ghosts: {
        'arena:practice:boss9:p1:standard': {
          timeMs: 60000, savedAt: 1,
          x: Array.from({ length: 600 }, (_, i) => 300 + i * 2),
          y: Array.from({ length: 600 }, () => 1080),
          f: '0'.repeat(600),
        },
      },
    }));
    const pbGhostKeyOk = scene.pbGhostKeyForSpec({
      mode: 'practice', order: [0], phase: 1, mods: [],
    }) === 'arena:practice:boss9:p1:standard'
      && scene.pbGhostKeyForSpec({
        mode: 'gauntlet', variant: 'standard', order: [], mods: [],
      }) === 'arena:rush:standard'
      && scene.pbGhostKeyForSpec({
        mode: 'gauntlet', variant: 'daily',
        dateKey: '2026-12-24', mods: [],
      }) === 'arena:daily:2026-12-24:standard'
      && scene.pbGhostKeyForSpec({ mode: 'wave' }) === null;
    // Training dummy / DPS meter (lobby east corner): visible,
    // labelled, local-only (no netId, not in netEnemies), takes
    // a real sword hit + proc/crit hits, HUD readout updates,
    // RESET clears it, and none of it touches money, PBs,
    // mod-bests, or the bestiary.
    const td = scene.trainingDummy;
    const dummyPresent = !!td && td.visible && !td.dead
      && td.x === 400 && td.label?.text === 'TRAINING DUMMY'
      && td.netId === null && td.isRemote === false
      && ![...scene.spawnManager.netEnemies.values()].includes(td)
      && scene.dummyLive === true;
    scene.hideMenu();
    // Poll for the HUD (fixed 300ms flaked under headless load;
    // assertion below unchanged).
    let dummyHud = null;
    for (let i = 0; i < 20; i++) {
      await sleep(150);
      dummyHud = document.getElementById('training-dummy-hud');
      if (dummyHud && dummyHud.style.display !== 'none') break;
    }
    const dummyHudShown = !!dummyHud
      && dummyHud.style.display !== 'none'
      && dummyHud.textContent.includes('TRAINING DUMMY')
      && dummyHud.textContent.includes('DPS')
      && document.getElementById('training-dummy-reset')
        ?.getBoundingClientRect().height >= 44;
    const dummySword = scene.player.equipWeapon('sword', 0);
    scene.player.setPosition(320, 1080);
    scene.player.setVelocity(0, 0);
    // Snapshot AFTER the equip (equipWeapon saves the loadout):
    // from here, dummy hits must not write the save at all.
    const saveBeforeDummy = localStorage.getItem('webConduitSave');
    const moneyBeforeDummy = scene.player.money;
    dummySword.fire({ positionToCamera: () => ({ x: 400, y: 1070 }) });
    await sleep(300);
    const afterSword = td.dps();
    // bySource, not lastSource: the aura zap may tick the
    // dummy in the same window and legitimately be last.
    const dummySwordHit = afterSword.hits >= 1
      && afterSword.total > 0 && afterSword.dpsWindow > 0
      && (afterSword.bySource.sword ?? 0) > 0;
    // Proc-source hit counts as a proc; stormcrit stacks
    // (fixture only — perks are inert in the real lobby, and
    // sanitize caps them at 3 = 36% crit) prove the crit
    // counter reads the wave-perk crit signal. Bounded loop:
    // 40 hits at 36% makes a no-crit run ~2e-8, not a flake.
    td.TakeDamage(0, 0, 3, 150, false, true, 'synergy');
    scene.wavePerks = { stormcrit: 3 };
    for (let i = 0; i < 40 && td.dps().crits < 1; i++) {
      td.TakeDamage(0, 0, 10, 150, true, true, 'sword');
    }
    scene.wavePerks = {};
    await sleep(300);
    const afterProcs = td.dps();
    const dummyProcCrit = afterProcs.procs >= 1
      && afterProcs.crits >= 1
      && (afterProcs.bySource.synergy ?? 0) >= 3
      && afterProcs.total > afterSword.total;
    const dummyHudUpdated = dummyHud.textContent.includes('total')
      && dummyHud.textContent.includes('crits 1')
      && dummyHud.textContent.includes('procs');
    const dummyNoPollution = scene.player.money === moneyBeforeDummy
      && localStorage.getItem('webConduitSave') === saveBeforeDummy;
    document.getElementById('training-dummy-reset')?.click();
    await sleep(200);
    const afterReset = td.dps();
    const dummyReset = afterReset.total === 0
      && afterReset.hits === 0 && afterReset.dpsWindow === 0
      && dummyHud.textContent.includes('0.0 DPS');
    const dummyDiag = `hits ${afterProcs.hits}`
      + ` total ${afterProcs.total.toFixed(1)}`
      + ` dps ${afterProcs.dpsWindow.toFixed(1)}`
      + ` crits ${afterProcs.crits} procs ${afterProcs.procs}`;
    // Restore the loadout the lobby-swap checks left behind:
    // later fixtures (perk boss-buster, synergy) are calibrated
    // against chakram in slot 1, not the dummy-test sword.
    scene.player.equipWeapon('chakram', 0);
    scene.showMenu();
    await sleep(200);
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
    // PB ghost playback: seeded shadow is up, translucent,
    // labelled, and visual-only (no body, no netId, not in
    // netEnemies — it cannot collide/block/damage).
    const pbGhostObj = () => scene.children.list
      .find((o) => o.pbGhost === true);
    const pbGhost0 = pbGhostObj();
    const pbGhostX0 = pbGhost0?.x ?? null;
    const pbGhostVisualOnly = !!pbGhost0
      && !pbGhost0.body
      && pbGhost0.netId === undefined
      && ![...scene.spawnManager.netEnemies.values()]
        .includes(pbGhost0)
      && pbGhost0.sprite?.alpha < 1
      && (pbGhost0.label?.text ?? '').startsWith('PB ');
    const pbGhostVisualDiag = `body ${pbGhost0?.body} netId `
      + `${pbGhost0?.netId} alpha ${pbGhost0?.sprite?.alpha} `
      + `label ${pbGhost0?.label?.text}`;
    // Training dummy is inert while a run is live: no damage,
    // no meter movement, HUD hidden (no mid-run proc farming).
    await sleep(200);
    const dummyInertInRun = scene.dummyLive === false
      && td.dead === true && td.body?.enable === false
      && td.TakeDamage(0, 0, 10, 150, true, true, 'sword') === false
      && td.dps().total === 0
      && document.getElementById('training-dummy-hud')
        ?.style.display === 'none';
    scene.player.setPosition(700, 1080);
    scene.player.setVelocity(0, 0);
    await sleep(600);
    const locked = boss?.introShown === true
      && (boss._arenaLockZones?.length ?? 0) > 0;
    const pbGhostMoved = pbGhostX0 !== null
      && (pbGhostObj()?.x ?? 0) > pbGhostX0 + 5;
    boss?.die(scene.player);
    let menuBack = false;
    for (let i = 0; i < 20 && !menuBack; i++) {
      await sleep(250);
      const m = document.getElementById('boss-arena-menu');
      menuBack = !!m && m.style.display !== 'none';
    }
    const noPay = money0 === null || scene.player.money === money0;
    // PB ghost record: the kill beat the (first) PB, so the
    // seeded 60s ghost was replaced by this run's recording.
    const pbGhostStored1 = JSON.parse(
      localStorage.getItem('conduit-pb-ghosts'))
      ?.ghosts?.['arena:practice:boss9:p1:standard'];
    const pbGhostRecorded = !!pbGhostStored1
      && pbGhostStored1.timeMs > 0 && pbGhostStored1.timeMs < 60000
      && pbGhostStored1.x.length >= 5
      && pbGhostStored1.x.length === pbGhostStored1.y.length
      && pbGhostStored1.f.length === pbGhostStored1.x.length;
    // Run over: the dummy re-arms for lobby testing.
    await sleep(300);
    const dummyRearmed = scene.dummyLive === true
      && td.dead === false && td.body?.enable === true;
    // Bestiary (Pillar 5): the practice kill credited boss9
    // with a fastest time (standard terms, iFrame = no-hit),
    // persisted in the versioned save record; the panel opens
    // over the arena menu with all 43 entries, search filters,
    // and Escape closes only the top modal. (77 entries)
    const saveAfterKill = JSON.parse(localStorage.getItem('webConduitSave'));
    const bestiaryRecord = saveAfterKill.flags?.bestiary?.v === 2
      && (saveAfterKill.flags.bestiary.kills?.boss9 ?? 0) >= 1
      && (saveAfterKill.flags.bestiary.fastestMs?.boss9 ?? 0) > 0
      && saveAfterKill.flags.bestiary.noHit?.boss9 === true;
    const bestiaryBtn = [...document.querySelectorAll('#boss-arena-menu button')]
      .find((b) => b.textContent === 'BESTIARY');
    // Poll, don't fixed-sleep: under headless load a 100-200ms
    // wall sleep can sample before the panel/search/close
    // lands (observed FAIL with no sub-condition named). The
    // assertions below are unchanged; only the waiting and
    // the failure diag are new.
    const waitFor = async (fn) => {
      for (let i = 0; i < 50; i++) {
        if (fn()) return true;
        await sleep(100);
      }
      return fn();
    };
    bestiaryBtn?.click();
    await waitFor(() => document.getElementById('bestiary-panel'));
    const bestPanel = document.getElementById('bestiary-panel');
    const bestRows = bestPanel?.querySelectorAll('[data-bestiary-key]').length ?? 0;
    const bestSearch = bestPanel?.querySelector('input[type="search"]');
    if (bestSearch) {
      bestSearch.value = 'clockwright';
      bestSearch.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await waitFor(() => (bestPanel
      ?.querySelectorAll('[data-bestiary-key]').length ?? 0) === 1);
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
    await waitFor(() => document
      .querySelector('#bestiary-panel .be-backdrop'));
    document.querySelector('#bestiary-panel .be-backdrop')?.click();
    await waitFor(() => !document.getElementById('bestiary-panel'));
    const bestiaryBackdropOk = !document.getElementById('bestiary-panel')
      && !!document.getElementById('boss-arena-menu');
    // A fight starting under an open Bestiary (host pick, guest
    // sync) takes it down with the menu — left up, its
    // DOM_PANEL_IDS membership would gate input mid-fight.
    bestiaryBtn?.click();
    await waitFor(() => document.getElementById('bestiary-panel'));
    scene.hideMenu();
    await waitFor(() => !document.getElementById('bestiary-panel')
      && !document.getElementById('boss-arena-menu'));
    const bestiaryHideMenuOk = !document.getElementById('bestiary-panel')
      && !document.getElementById('boss-arena-menu');
    scene.showMenu();
    await waitFor(() => document.getElementById('boss-arena-menu'));
    const bestiaryPanelOk = !!bestPanel && bestRows === 91
      && bestFiltered === 1 && bestFilteredKey === 'boss20'
      && bestiaryBackdropOk && bestiaryHideMenuOk
      && !!document.getElementById('boss-arena-menu')
      // Mastery: boss9 Bronze after the practice kill unlocks
      // its weakness callout; header shows mastery counts.
      && bestPanel.textContent.includes('Mastery')
      && bestPanel.textContent.includes('Weakness:');
    const bestiaryDiag = JSON.stringify({
      panel: !!bestPanel, rows: bestRows,
      filtered: bestFiltered, filteredKey: bestFilteredKey,
      backdropOk: bestiaryBackdropOk, hideMenuOk: bestiaryHideMenuOk,
      menuBack: !!document.getElementById('boss-arena-menu'),
      mastery: !!bestPanel?.textContent.includes('Mastery'),
      weakness: !!bestPanel?.textContent.includes('Weakness:'),
    });
    // PB ghost PB-only replace: a slower Sniper clear races
    // the stored shadow but must not overwrite it; mid-run
    // (partial) the store is untouched too.
    scene.startPractice(0);
    await sleep(300);
    const pbGhostReplay = !!pbGhostObj();
    const pbGhostMidRunUnchanged = JSON.parse(
      localStorage.getItem('conduit-pb-ghosts'))
      ?.ghosts?.['arena:practice:boss9:p1:standard']?.timeMs
      === pbGhostStored1?.timeMs;
    // Outlast the stored PB (first clear ran ~3.8s under
    // smoke load) so this clear is genuinely slower.
    await sleep((pbGhostStored1?.timeMs ?? 2000) + 600);
    scene.currentBoss?.die(scene.player);
    for (let i = 0; i < 20
      && !document.getElementById('boss-arena-menu'); i++) {
      await sleep(250);
    }
    const pbGhostSlowerKept = JSON.parse(
      localStorage.getItem('conduit-pb-ghosts'))
      ?.ghosts?.['arena:practice:boss9:p1:standard']?.timeMs
      === pbGhostStored1?.timeMs;
    // Corruption guard: garbage in the ghost store degrades
    // to defaults (on) and the toggle rewrites a valid
    // versioned record instead of throwing.
    localStorage.setItem('conduit-pb-ghosts', '{corrupt');
    scene.showMenu();
    await sleep(150);
    document.getElementById('arena-pb-ghost-toggle')?.click();
    await sleep(150);
    const pbGhostCorruptGuard = (() => {
      try {
        const parsed = JSON.parse(
          localStorage.getItem('conduit-pb-ghosts'));
        return parsed?.v === 1 && parsed?.enabled === false;
      } catch { return false; }
    })();
    document.getElementById('arena-pb-ghost-toggle')?.click();
    await sleep(150);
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
        guarded: null, openHit: null, edge: false, noPush: false };
      if (!b) return out;
      // Milestone A fix 1: rect bosses 31-36 playerCollide
      // must not set player velocity (older bosses keep
      // their legacy push; only cg/ar/pm/ha/si/aw assert).
      scene.player.setVelocity(0, 0);
      b.playerCollide?.(scene.player);
      out.noPush = scene.player.body.velocity.x === 0;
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
    // Practice: Tollkeeper (boss22) + Mirrorwright (boss23) +
    // Gatewright (boss24) — same arenaBossCheck contract.
    const tk = await arenaBossCheck(9, 'boss22');
    const mw = await arenaBossCheck(10, 'boss23');
    const gw2 = await arenaBossCheck(11, 'boss24');
    const ck = await arenaBossCheck(12, 'boss25');
    const mk = await arenaBossCheck(13, 'boss26');
    const ca = await arenaBossCheck(14, 'boss27');
    const fh = await arenaBossCheck(15, 'boss28');
    const sw = await arenaBossCheck(16, 'boss29');
    const ex = await arenaBossCheck(17, 'boss30');
    const cg = await arenaBossCheck(18, 'boss31');
    const ar = await arenaBossCheck(19, 'boss32');
    const pm = await arenaBossCheck(20, 'boss33');
    const ha = await arenaBossCheck(21, 'boss34');
    const si = await arenaBossCheck(22, 'boss35');
    const aw = await arenaBossCheck(23, 'boss36');
    const ts = await arenaBossCheck(24, 'boss37');
    const cb = await arenaBossCheck(25, 'boss38');
    const au = await arenaBossCheck(26, 'boss39');
    const sd = await arenaBossCheck(27, 'boss40');
    const tg = await arenaBossCheck(28, 'boss41');
    const fd = await arenaBossCheck(29, 'boss42');
    const md = await arenaBossCheck(30, 'boss43');
    const gh = await arenaBossCheck(31, 'boss44');
    const ob = await arenaBossCheck(32, 'boss45');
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
        if (e.wedge || e.lane || e.snap) {
          e._sawSnap = true;
          if (rows.some((r) => r[3] % 2 === 0)) e._snapRow = true;
        }
      };
      // 90 polls (was 60): scene-time cooldown+windup+snap can
      // starve past 9s real under headless load (kite flake
      // 2026-12-26); assertions unchanged.
      for (let i = 0; i < 90 && !(e._sawWindup && e._sawSnap); i++) {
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
    // Clapper + Mirrorling + Latch signature enemies.
    const clapper = await sigCheck(
      () => scene.spawnManager.spawnClapper(520, 1080), 'clapper');
    const mirrorling = await sigCheck(
      () => scene.spawnManager.spawnMirrorling(520, 1080), 'mirrorling');
    const latch = await sigCheck(
      () => scene.spawnManager.spawnLatch(520, 1080), 'latch');
    const kite = await sigCheck(
      () => scene.spawnManager.spawnKite(520, 1040), 'kite');
    const anvil = await sigCheck(
      () => scene.spawnManager.spawnAnvil(520, 1080), 'anvil');
    const metronome = await sigCheck(
      () => scene.spawnManager.spawnMetronome(520, 1080), 'metronome');
    const prism = await sigCheck(
      () => scene.spawnManager.spawnPrism(520, 1080), 'prism');
    const urchin = await sigCheck(
      () => scene.spawnManager.spawnUrchin(520, 1080), 'urchin');
    const gimbal = await sigCheck(
      () => scene.spawnManager.spawnGimbal(520, 1040), 'gimbal');
    const plumb = await sigCheck(
      () => scene.spawnManager.spawnPlumb(520, 1080), 'plumb');
    const trestle = await sigCheck(
      () => scene.spawnManager.spawnTrestle(520, 1080), 'trestle');
    const abacus = await sigCheck(
      () => scene.spawnManager.spawnAbacus(520, 1080), 'abacus');
    const pennant = await sigCheck(
      () => scene.spawnManager.spawnPennant(520, 1040), 'pennant');
    const sluice = await sigCheck(
      () => scene.spawnManager.spawnSluice(520, 1080), 'sluice');
    const trowel = await sigCheck(
      () => scene.spawnManager.spawnTrowel(520, 1080), 'trowel');
    const kiln = await sigCheck(
      () => scene.spawnManager.spawnKiln(520, 1080), 'kiln');
    const bellows = await sigCheck(
      () => scene.spawnManager.spawnBellows(520, 1040), 'bellows');
    const quill = await sigCheck(
      () => scene.spawnManager.spawnQuill(520, 1040), 'quill');
    const cistern = await sigCheck(
      () => scene.spawnManager.spawnCistern(520, 1080), 'cistern');
    const moth = await sigCheck(
      () => scene.spawnManager.spawnMoth(520, 1040), 'moth');
    const funnel = await sigCheck(
      () => scene.spawnManager.spawnFunnel(520, 1040), 'funnel');
    const sickle = await sigCheck(
      () => scene.spawnManager.spawnSickle(520, 1040), 'sickle');
    const beacon = await sigCheck(
      () => scene.spawnManager.spawnBeacon(520, 1040), 'beacon');
    const cart = await sigCheck(
      () => scene.spawnManager.spawnCart(520, 1080), 'cart');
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
    // Modifiers: Glass Cannon damage mult + Overclocked rate
    // (legacy fastTele key alias), then Tag-Team Duo at Phase 2
    // (both bosses live,
    // first kill does not end the run, second shows splits).
    const dmg0 = scene.player.leftWeapon?.shardDamageMult?.() ?? 1;
    scene.startPractice(0, 1, ['glassCannon', 'fastTele']);
    await sleep(300);
    const modBoss = scene.currentBoss;
    const glassCannon = Math.abs(
      (scene.player.leftWeapon?.shardDamageMult?.() ?? 0)
      - dmg0 * 1.5) < 0.001;
    const overclocked = !!modBoss
      && Math.abs(modBoss.rateMult - 0.75) < 0.001;
    modBoss?.die(scene.player);
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      if (document.getElementById('boss-arena-menu')) break;
    }
    const ocCard = document.getElementById('boss-arena-breakdown');
    const ocSave = JSON.parse(localStorage.getItem('webConduitSave'));
    const ocKeys = Object.keys(
      ocSave.flags?.bossArenaModBests ?? {});
    // Legacy PB key migration: plant a fastTele key, migrate,
    // it must merge into the overclocked key and disappear.
    scene.recordModBest('practice:boss9:p1:fastTele', 1234);
    scene.migrateOverclockedBests();
    const ocSave2 = JSON.parse(localStorage.getItem('webConduitSave'));
    const ocKeys2 = Object.keys(
      ocSave2.flags?.bossArenaModBests ?? {});
    const overclockedRename = !!ocCard
      && ocCard.textContent.includes('OVERCLOCKED')
      && !ocCard.textContent.includes('FASTER TELEGRAPHS')
      && ocKeys.some((k) => k.includes('overclocked'))
      && !ocKeys.some((k) => k.includes('fastTele'))
      && ocKeys2.includes('practice:boss9:p1:overclocked')
      && !ocKeys2.some((k) => k.includes('fastTele'))
      && [...document.querySelectorAll('#boss-arena-menu button')]
        .some((b) => b.textContent.includes('OVERCLOCKED'));
    scene.hideBreakdown();
    scene.startPractice(7, 2, ['duo']);
    await sleep(300);
    const duoA = scene.currentBoss;
    const duoB = scene.partnerBoss;
    const duoSpawned = !!duoA && !!duoB
      && duoA.netType === 'boss20' && duoB.netType === 'boss21'
      && duoA.phase === 2 && duoB.phase === 2
      && duoA.netId !== duoB.netId;
    // Stacked dual HP bars: two labelled rows, single canvas
    // bar suppressed while both bosses live.
    await sleep(400);
    const duoBarsEl = document.getElementById('boss-arena-duo-bars');
    const duoRows = [...(duoBarsEl?.querySelectorAll(
      '.duo-bar-row') ?? [])];
    const duoUi = window.__conduitGame.scene.getScene('PlayerUI');
    const duoBars = !!duoBarsEl && duoRows.length === 2
      && duoRows[0].textContent.includes('CLOCKWRIGHT')
      && duoRows[1].textContent.includes('LAMPLIGHTER')
      && duoRows.every((r) => r.querySelector('.duo-bar-fill'))
      && duoUi.duoBarsActive === true && !duoUi._boss;
    duoA?.die(scene.player);
    await sleep(600);
    const duoContinues = !document.getElementById('boss-arena-menu')
      && !!duoB && !duoB.dead;
    const duoBarsGone = !document.getElementById(
      'boss-arena-duo-bars') && duoUi.duoBarsActive === false;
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
    // Custom Gauntlet builder: pick 3 via the DOM picker, launch,
    // kill in playlist order, per-signature PB + medal saved.
    const pickBtn = (label) => [...document.querySelectorAll(
      '#boss-arena-menu .arena-custom-pick')]
      .find((b) => b.textContent.includes(label));
    pickBtn('THE SNIPER')?.click(); await sleep(150);
    pickBtn('THE COUNTERWEIGHT')?.click(); await sleep(150);
    pickBtn('THE FLOODWARDEN')?.click(); await sleep(150);
    const customLine = document.getElementById(
      'arena-custom-line')?.textContent ?? '';
    const customStart = document.getElementById('arena-custom-start');
    const customPicker = customLine.includes('SNIPER')
      && customLine.includes('Medals (HP-scaled')
      && !!customStart
      && customStart.textContent.includes('(3/3-5)');
    customStart?.click();
    const customOrder = [];
    for (let i = 0; i < 3; i++) {
      let b = null;
      for (let j = 0; j < 120; j++) {
        await sleep(250);
        b = scene.currentBoss;
        if (b && !b.dead && b.active
          && customOrder[customOrder.length - 1] !== b.netType) break;
        b = null;
      }
      if (!b) break;
      customOrder.push(b.netType);
      scene.player.health = 999;
      b.die(scene.player);
    }
    for (let i = 0; i < 40
      && !document.getElementById('boss-arena-menu'); i++) {
      await sleep(250);
    }
    const customCard = document.getElementById(
      'boss-arena-breakdown');
    const customSave = JSON.parse(
      localStorage.getItem('webConduitSave'));
    const customPb = customSave.flags?.bossArenaModBests?.[
      'custom:boss9-boss14-boss15:standard'];
    const customGauntlet = customPicker
      && JSON.stringify(customOrder)
        === JSON.stringify(['boss9', 'boss14', 'boss15'])
      && !!customCard
      && customCard.textContent.includes('CUSTOM GAUNTLET (3)')
      && !!customPb && customPb.ms > 0 && customPb.medal === 'gold';
    scene.hideBreakdown();
    // Seeded Random 5: deterministic order, seed shown in menu,
    // daily/seed PB saved on clear.
    const r5a = scene.randomFiveOrder('2026-12-22');
    const r5b = scene.randomFiveOrder('2026-12-22');
    const menuText = document.getElementById(
      'boss-arena-menu')?.textContent ?? '';
    const randomBtn = [...document.querySelectorAll(
      '#boss-arena-menu button')]
      .find((b) => b.textContent.includes('RANDOM 5 — SEED R5-'));
    const randomSeedShown = !!randomBtn
      && menuText.includes('Random 5 seed R5-')
      && JSON.stringify(r5a) === JSON.stringify(r5b)
      && new Set(r5a).size === 5;
    randomBtn?.click();
    const randomOrderSeen = [];
    for (let i = 0; i < 5; i++) {
      let b = null;
      for (let j = 0; j < 120; j++) {
        await sleep(250);
        b = scene.currentBoss;
        if (b && !b.dead && b.active
          && randomOrderSeen[randomOrderSeen.length - 1]
            !== b.netType) break;
        b = null;
      }
      if (!b) break;
      randomOrderSeen.push(b.netType);
      scene.player.health = 999;
      b.die(scene.player);
    }
    for (let i = 0; i < 40
      && !document.getElementById('boss-arena-menu'); i++) {
      await sleep(250);
    }
    const todayKey2 = new Date().toISOString().slice(0, 10);
    const randomSave = JSON.parse(
      localStorage.getItem('webConduitSave'));
    const randomPb = randomSave.flags?.bossArenaModBests?.[
      `random5:${todayKey2}:standard`];
    const randomCard = document.getElementById(
      'boss-arena-breakdown');
    const randomFive = randomSeedShown
      && randomOrderSeen.length === 5
      && new Set(randomOrderSeen).size === 5
      && !!randomCard
      && randomCard.textContent.includes('RANDOM 5 — R5-')
      && !!randomPb && randomPb.ms > 0;
    scene.hideBreakdown();
    scene.player.health = 999;
    scene.player.iFrame = true;
    scene.player.setPosition(300, 1080);
    scene.player.setVelocity(0, 0);
    // Gauntlet: thirty-three bosses in order, best saved.
    scene.startGauntlet();
    const order = [];
    for (let i = 0; i < 33; i++) {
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
    let lanceRayWidth = null, lanceHit = false;
    // Whole-trial bounded retry: a hitch can also leave charge
    // short of full at release (beam hits at tap width) even
    // when a middle charge frame was sampled — same invalid
    // trial class (observed 2026-12-22: hit ok, width not 22).
    // A genuinely broken full-charge width fails every attempt.
    for (let trial = 0; trial < 3; trial++) {
      dummy.health = 999;
      const trialHp0 = dummy.health;
      for (let attempt = 0; attempt < 6; attempt++) {
        for (let i = 0; i < 200 && !lance.canFire(); i++) {
          await sleep(50);
        }
        sawCharge = false; fullCharge = false;
        const chargeTick = () => {
          if (lance.charging && lance.charge > 0
            && lance.charge < 1) {
            sawCharge = true;
          }
          if (lance.charging && lance.charge >= 1) {
            fullCharge = true;
          }
          dummy.setPosition(560, 1080); dummy.setVelocity(0, 0);
          scene.player.setPosition(300, 1080);
          scene.player.setVelocity(0, 0);
        };
        scene.events.on('update', chargeTick);
        lance.fire(aimAt(900, 1070));
        for (let i = 0; i < 200 && !fullCharge; i++) {
          await sleep(50);
        }
        scene.events.off('update', chargeTick);
        if (sawCharge && fullCharge) break;
        lance._cancelCharge();
      }
      // Full-charge ray width: release() must aim before
      // _endCharge() zeroes charge, or the beam fires at the
      // 14px tap width instead of 22px.
      lanceRayWidth = null;
      const origFireRay = lance.fireRayAttack.bind(lance);
      lance.fireRayAttack = (aim) => {
        lanceRayWidth = aim?.rayThickness ?? null;
        return origFireRay(aim);
      };
      lance.release();
      lance.fireRayAttack = origFireRay;
      await sleep(150);
      lanceHit = dummy.health <= trialHp0 - 10;
      if (sawCharge && fullCharge && lanceHit
        && lanceRayWidth === 22) break;
    }
    const lanceFullWidth = lanceRayWidth === 22;
    // Lance wall rule: beam east at y1000 meets the divider
    // wall (x448..480 solid) — dummy behind it takes nothing
    // and the wall sparks.
    for (let i = 0; i < 200 && !lance.canFire(); i++) await sleep(50);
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
        minHp: dummy.health, maxJump: 0, lastX: null,
        tunneled: false };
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
        // Frame-to-frame jump: a stall step larger than the
        // 32px divider tile can tunnel the projectile through
        // it in one physics step (observed maxX 689/754 under
        // CPU starvation, vs 432 on a clean run) — that trial
        // never tested the bounce and is invalid for the
        // no-pass-through bound below.
        if (seen.lastX !== null) {
          seen.maxJump = Math.max(seen.maxJump,
            Math.abs(proj.x - seen.lastX));
          // A single sampled step that jumps clean over the
          // whole divider tile (448..480) tunneled in one
          // physics step and never overlapped the wall.
          if (seen.lastX < 448 && proj.x > 480) {
            seen.tunneled = true;
          }
        }
        seen.lastX = proj.x;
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
    // the wall, maxX ~300). A trial is also invalid when a
    // sampled step jumps clean over the divider tile: at
    // 640px/s a headless hitch steps the body further than
    // the 32px tile in one physics step, so it can tunnel
    // without ever overlapping the wall (observed maxX 669
    // after a clean 450 run) — that trial never tested the
    // bounce.
    // Valid trials (reached the wall zone and no sampled
    // step jumped clean over the 448..480 tile) still
    // assert maxX < 500 with no weakening; a genuine
    // pass-through at normal steps samples inside/east of
    // the tile gradually and fails that bound. (An earlier
    // maxJump<=24 validity cut invalidated every trial:
    // hitches anywhere in the flight exceed 24px.)
    let bounce = null, validBounce = null, chakramMaxX = 0;
    for (let attempt = 0; attempt < 14; attempt++) {
      for (let i = 0; i < 200 && !chak.canFire(); i++) await sleep(50);
      scene.player.setPosition(300, 1010); scene.player.setVelocity(0, 0);
      chak.fire(aimAt(900, 1000));
      const proj2 = [...scene.weaponGroup.getChildren()]
        .find((o) => o.phase === 'out' && o.active);
      bounce = await trackChakram(proj2, () => {
        scene.player.setPosition(300, 1010); scene.player.setVelocity(0, 0);
      });
      if (!bounce.tunneled && bounce.maxX > 400) {
        validBounce = bounce;
        chakramMaxX = Math.max(chakramMaxX, bounce.maxX);
        if (bounce.bounces > 0 && bounce.sawWestbound) break;
      }
    }
    const chakramBounce = !!validBounce
      && validBounce.bounces > 0 && validBounce.sawWestbound
      && chakramMaxX < 500;
    // --- Pillar 2: Voltaic Coil anchor / arc / pulse / LOS ---
    const dummy2 = scene.spawnManager.spawnCinder(560, 1080);
    dummy2.health = 999;
    dummy2.body.setSize(140, 160);
    const coil = scene.player.equipWeapon('voltaiccoil', 0);
    // Pins east of the divider + west ledge (x576..736): the
    // training dummy now stands in the lobby line of fire from
    // x300 and would take the bolt first (that is its job in
    // the real lobby), and a chakram thrown under the ledge
    // grazes its underside and bounces west.
    const pinCoil = () => {
      dummy.setPosition(870, 1080); dummy.setVelocity(0, 0);
      dummy2.setPosition(980, 1080); dummy2.setVelocity(0, 0);
      scene.player.setPosition(760, 1080); scene.player.setVelocity(0, 0);
    };
    const pinTick = () => pinCoil();
    scene.events.on('update', pinTick);
    // Bounded retry on hitch-invalidated trials (same class as
    // lance/chakram above; observed 2026-12-23: plant true,
    // arc false, pulse fine). The anchor lives 4s of scene
    // time and arcs every 700ms, but tickAnchors checks expiry
    // before the arc tick: a multi-second frame stall under
    // headless CPU starvation jumps scene time past expiry
    // with no update in between, so the anchor expires having
    // fired zero arcs — an invalid trial, not an arc failure.
    // A bolt planting on dummy2 instead of dummy (arc then
    // chews dummy, never dummy2) is likewise invalid. Retries
    // only excuse those; a genuinely broken plant/arc fails
    // every attempt and the assertion below still fires.
    let coilPlant = false, coilArc = false, coilAttempts = 0;
    let coilHostOk = false;
    for (let attempt = 0; attempt < 4
      && !(coilPlant && coilArc); attempt++) {
      coilAttempts++;
      // Clear any leftover anchor so this trial's plant/arc
      // are attributable to this bolt alone.
      for (const a of scene._voltaicAnchors?.values() ?? []) {
        a.expiresAt = scene.time.now - 1;
      }
      for (let i = 0; i < 40
        && (scene._voltaicAnchors?.size ?? 0) > 0; i++) {
        await sleep(50);
      }
      for (let i = 0; i < 40 && !coil.canFire(); i++) {
        await sleep(50);
      }
      const dummyHpC0 = dummy.health;
      const dummy2HpC0 = dummy2.health;
      coil.fire(aimAt(900, 1070));
      coilPlant = false;
      for (let i = 0; i < 60 && !coilPlant; i++) {
        await sleep(50);
        coilPlant = (scene._voltaicAnchors?.size ?? 0) >= 1
          && dummy.health < dummyHpC0;
      }
      if (!coilPlant) continue;
      const anchor = [...(scene._voltaicAnchors?.values()
        ?? [])][0];
      coilHostOk = anchor?.enemy === dummy;
      if (!coilHostOk) continue;
      // Arc tick (700ms) chews the nearby pack mate. Break
      // early if the anchor vanishes first (stall-expired
      // trial) so the retry starts immediately.
      coilArc = false;
      for (let i = 0; i < 60 && !coilArc; i++) {
        await sleep(50);
        coilArc = dummy2.health < dummy2HpC0;
        if (!coilArc
          && (scene._voltaicAnchors?.size ?? 0) === 0) break;
      }
    }
    // Pulse: the OTHER slot (sword) striking the anchored dummy
    // deals sword damage + pulse shock in the same swing.
    const sword2 = scene.player.equipWeapon('sword', 1);
    scene.events.off('update', pinTick);
    const pinPulse = () => {
      dummy.setPosition(870, 1080); dummy.setVelocity(0, 0);
      dummy2.setPosition(980, 1080); dummy2.setVelocity(0, 0);
      scene.player.setPosition(820, 1080); scene.player.setVelocity(0, 0);
    };
    scene.events.on('update', pinPulse);
    await sleep(700); // pulse ICD / arc settle
    // Anchor may expire under headless load (4s game-time while
    // polls crawl) during the settle: replant immediately before
    // the swing if gone or about to expire, so the pulse target
    // is guaranteed anchored. Fresh anchor = fresh pulse ICD.
    const anchorStale = () => {
      const a = [...(scene._voltaicAnchors?.values() ?? [])][0];
      return !a || a.expiresAt - scene.time.now < 1500;
    };
    if (anchorStale()) {
      for (const a of scene._voltaicAnchors?.values() ?? []) {
        a.expiresAt = scene.time.now - 1;
      }
      await sleep(200);
      for (let i = 0; i < 40 && !coil.canFire(); i++) await sleep(50);
      coil.fire(aimAt(900, 1070));
      for (let i = 0; i < 120
        && (scene._voltaicAnchors?.size ?? 0) === 0; i++) {
        await sleep(50);
      }
    }
    // Pin the anchor live + pulse-ready for the swing: at
    // timeScale 4 its 4s life is ~1s real, and a slow frame
    // can expire it between the stale check and sword contact
    // (drop = sword only). Assertion below is unchanged.
    for (const a of scene._voltaicAnchors?.values() ?? []) {
      a.expiresAt = scene.time.now + 10000;
      a.lastPulseAt = 0;
    }
    const hpBeforePulse = dummy.health;
    const expectPulse = sword2.damage() + 3 * coil.damage() / 4;
    sword2.fire(aimAt(900, 1070));
    // Poll for the pulse: a fixed 400ms window misses it when
    // headless frames crawl (sword landed, pulse still queued).
    for (let i = 0; i < 40
        && hpBeforePulse - dummy.health < expectPulse - 0.01; i++) {
      await sleep(100);
    }
    const coilPulse = hpBeforePulse - dummy.health
      >= expectPulse - 0.01;
    const coilDiag = `plant ${coilPlant} arc ${coilArc}`
      + ` hostOk ${coilHostOk} attempts ${coilAttempts}`
      + ` pulseDrop ${(hpBeforePulse - dummy.health).toFixed(1)}`
      + ` expect ${expectPulse.toFixed(1)}`;
    scene.events.off('update', pinPulse);
    // Arc LOS: anchor west of the divider, pack mate east behind
    // the wall within arc range — arcs must not cheat through.
    // Expire the pulse-test anchor first: its arc tick can land
    // during the reposition frame and dirty the HP baseline.
    for (const a of scene._voltaicAnchors?.values() ?? []) {
      a.expiresAt = scene.time.now - 1;
    }
    for (let i = 0; i < 40
      && (scene._voltaicAnchors?.size ?? 0) > 0; i++) await sleep(50);
    for (let i = 0; i < 40 && !coil.canFire(); i++) await sleep(50);
    const pinLos = () => {
      dummy.setPosition(420, 1000); dummy.setVelocity(0, 0);
      dummy2.setPosition(560, 1000); dummy2.setVelocity(0, 0);
      scene.player.setPosition(300, 1010); scene.player.setVelocity(0, 0);
    };
    scene.events.on('update', pinLos);
    await sleep(250); // positions settle before baseline
    const dummy2HpLos = dummy2.health;
    // Bolt flight lags wall-clock under swiftshader: retry the
    // plant (bounded), then give it an arc tick, before
    // asserting. The assertion is dummy2 untouched across a
    // planted anchor's arc tick(s) — anchor may expire before
    // the assert under load, that does not invalidate it.
    let losPlanted = false;
    for (let attempt = 0; attempt < 4 && !losPlanted; attempt++) {
      for (let i = 0; i < 40 && !coil.canFire(); i++) await sleep(50);
      coil.fire(aimAt(900, 1000));
      for (let i = 0; i < 120 && !losPlanted; i++) {
        await sleep(50);
        losPlanted = (scene._voltaicAnchors?.size ?? 0) >= 1;
      }
    }
    await sleep(1000); // at least one arc tick
    const coilWallLos = losPlanted
      && dummy2.health === dummy2HpLos;
    const coilLosDiag = `dummy2 ${dummy2HpLos}->${dummy2.health}`
      + ` anchors ${scene._voltaicAnchors?.size ?? 0}`
      + ` host ${[...(scene._voltaicAnchors?.values() ?? [])]
        .map((a) => `${Math.round(a.enemy.x)},${Math.round(a.enemy.y)}`)
        .join(';')}`;
    // Expiry: shorten the live anchor's timer (the 4s duration
    // itself is pinned in relic_balance/unit checks) and watch
    // the registry empty itself.
    for (const a of scene._voltaicAnchors?.values() ?? []) {
      a.expiresAt = scene.time.now + 150;
    }
    let coilExpire = false;
    for (let i = 0; i < 40 && !coilExpire; i++) {
      await sleep(50);
      coilExpire = (scene._voltaicAnchors?.size ?? 0) === 0;
    }
    scene.events.off('update', pinLos);
    dummy2.deactivate();
    scene.spawnManager.netEnemies.delete(dummy2.netId);
    // --- Pillar 2: Echo Mortar bounce / arm / ring / echo ---
    const mortar = scene.player.equipWeapon('echomortar', 0);
    dummy.health = 999;
    let sawBounce = false, sawArmed = false, mortarDrops = new Set();
    let minHpM = dummy.health;
    let mortarPinX = null;
    const pinMortar = () => {
      scene.player.setPosition(300, 1080); scene.player.setVelocity(0, 0);
      const shell = [...scene.weaponGroup.getChildren()]
        .find((o) => o.active && 'bounces' in o && 'armed' in o);
      if (shell) mortarPinX = shell.x;
      // Keep the dummy pinned at the detonation point after
      // the shell dies: by design only stationary targets eat
      // both rings (mortarShell header), and knockback + cinder
      // AI otherwise walk it out of the +550ms echo ring under
      // headless load (observed 2026-12-26: ring 1, echo 0).
      if (mortarPinX != null) {
        dummy.setPosition(mortarPinX, 1080);
        dummy.setVelocity(0, 0);
      }
      // Record drops per frame, not per 50ms poll: at
      // timeScale 4 the ring and echo (+550ms game) can both
      // land inside one poll window and merge into one drop.
      if (dummy.health < minHpM) {
        minHpM = dummy.health;
        mortarDrops.add(Math.round(minHpM * 10));
      }
    };
    scene.events.on('update', pinMortar);
    // Count ring vs echo hits by damage source: at timeScale 4
    // under headless load one frame can span the +550ms echo
    // delay, merging both health drops into one recorded drop
    // (observed 2026-12-26: bounce/armed true, drops 1). Source
    // counting is timing-proof and strictly stronger.
    const mortarHits = { ring: 0, echo: 0 };
    const dummyTakeDamage = dummy.TakeDamage.bind(dummy);
    dummy.TakeDamage = (...args) => {
      const ok = dummyTakeDamage(...args);
      if (ok && args[6] === 'echomortar') mortarHits.ring++;
      if (ok && args[6] === 'echoring') mortarHits.echo++;
      return ok;
    };
    const hpMortar0 = dummy.health;
    mortar.fire(aimAt(900, 1070));
    const shell1 = [...scene.weaponGroup.getChildren()]
      .find((o) => o.active && 'bounces' in o && 'armed' in o);
    // Wait for bounce + arm, then detonate directly: at
    // headless game-speed the shell's fuse/arm/echo timers
    // (scene time) can outlast any fixed real-time window
    // (observed 2026-12-26: armed shell still undetonated
    // after 15s real, ring hit was the direct hit only).
    // Bounce/arm are asserted from the real flight; the
    // detonation call only skips the remaining fuse wait.
    for (let i = 0; i < 600; i++) {
      await sleep(50);
      if (shell1?.bounces >= 1) sawBounce = true;
      if (shell1?.armed) sawArmed = true;
      if (sawBounce && sawArmed) break;
    }
    if (shell1?.active) {
      // Detonate at the dummy: armed can happen high on the
      // arc, far outside the 150px ring from the pinned dummy.
      mortarPinX = dummy.x;
      shell1.setPosition(dummy.x, dummy.y);
      shell1.setVelocity(0, 0);
      shell1._detonate(1);
    }
    for (let i = 0; i < 300; i++) {
      await sleep(50);
      if (dummy.health < minHpM) {
        minHpM = dummy.health;
        mortarDrops.add(Math.round(minHpM * 10));
      }
      if (mortarHits.ring >= 1 && mortarHits.echo >= 1
        && !shell1?.active) break;
    }
    const mortarRing = sawBounce && sawArmed
      && mortarHits.ring >= 1 && mortarHits.echo >= 1
      && dummy.health < hpMortar0;
    const mortarDiag = `bounce ${sawBounce} armed ${sawArmed}`
      + ` drops ${mortarDrops.size}`
      + ` ring ${mortarHits.ring} echo ${mortarHits.echo}`;
    dummy.TakeDamage = dummyTakeDamage;
    scene.events.off('update', pinMortar);
    // Ring behind cover: fixture shell armed west of the divider
    // (x448..480 solid at y1000), dummy east of it within ring
    // radius — the shockwave must hit through the wall (its
    // documented identity), unlike the coil arcs above.
    for (let i = 0; i < 40 && !mortar.canFire(); i++) await sleep(50);
    const pinCover = () => {
      dummy.setPosition(560, 1000); dummy.setVelocity(0, 0);
      scene.player.setPosition(300, 1010); scene.player.setVelocity(0, 0);
    };
    scene.events.on('update', pinCover);
    mortar.fire(aimAt(900, 1000));
    const shell2 = [...scene.weaponGroup.getChildren()]
      .find((o) => o.active && 'bounces' in o && 'armed' in o);
    if (shell2) {
      shell2.setPosition(420, 1000);
      shell2.setVelocity(0, 0);
      shell2.allowGravity = false;
      shell2._arm();
    }
    const hpCover0 = dummy.health;
    let mortarCover = false;
    for (let i = 0; i < 60 && !mortarCover; i++) {
      await sleep(50);
      mortarCover = dummy.health < hpCover0;
    }
    scene.events.off('update', pinCover);
    // --- Pillar 2: real synergy proc + HUD badge ---
    // Tesla Loop (coil+chakram): coil hit, then chakram hit on
    // the same dummy arcs to the pack mate; badge flashes.
    const dummy3 = scene.spawnManager.spawnCinder(560, 1080);
    dummy3.health = 999;
    dummy3.body.setSize(140, 160);
    dummy.health = 999;
    const coil2 = scene.player.equipWeapon('voltaiccoil', 0);
    const chak2 = scene.player.equipWeapon('chakram', 1);
    const pinSyn = () => {
      dummy.setPosition(870, 1080); dummy.setVelocity(0, 0);
      dummy3.setPosition(980, 1080); dummy3.setVelocity(0, 0);
      scene.player.setPosition(760, 1080); scene.player.setVelocity(0, 0);
    };
    scene.events.on('update', pinSyn);
    // Bounded retry on hitch-invalidated trials (same class as
    // the lance/chakram fixtures): the coil->chakram proc
    // window is scene-time based, so a frame stall between the
    // two fixed-sleep shots can jump past it and no proc can
    // fire — an invalid trial, not a synergy failure (observed
    // 2026-12-22: badge live, proc undefined). A genuinely
    // broken proc fails every attempt.
    let synergyProc = false;
    for (let attempt = 0; attempt < 3 && !synergyProc; attempt++) {
      await sleep(3200); // clear the shared proc budget
      for (let i = 0; i < 100
        && !(coil2.canFire() && chak2.canFire()); i++) {
        await sleep(50);
      }
      scene._lastSynergyProc = null;
      dummy3.health = 999;
      const dummy3Hp0 = dummy3.health;
      coil2.fire(aimAt(900, 1070));
      await sleep(500);
      chak2.fire(aimAt(900, 1070));
      for (let i = 0; i < 60 && !synergyProc; i++) {
        await sleep(50);
        synergyProc = scene._lastSynergyProc?.id === 'teslaloop'
          && dummy3.health < dummy3Hp0;
      }
    }
    const uiScene = window.__conduitGame.scene.getScene('PlayerUI');
    const badgeText = uiScene?.synergyBadge?.text ?? '';
    const synergyBadge = badgeText.includes('Tesla Loop');
    const synergyDiag = `proc ${scene._lastSynergyProc?.id}`
      + ` badge "${badgeText}"`;
    scene.events.off('update', pinSyn);
    dummy3.deactivate();
    scene.spawnManager.netEnemies.delete(dummy3.netId);
    // Trigger-relic milestone grant (provisional sourcing):
    // wave-5 flag grants Galvanic Heart into the save.
    scene.grantMilestoneRelic('arenaWave5');
    const saveRelic = JSON.parse(localStorage.getItem('webConduitSave'));
    const milestoneRelic = saveRelic.flags?.arenaWave5 === true
      && (saveRelic.upgrades?.relics?.owned ?? [])
        .includes('galvanicheart');
    // --- Milestone 2: Cinder Scatter cone + Snare Bloom ---
    const dummy4 = scene.spawnManager.spawnCinder(560, 1080);
    dummy4.health = 999;
    dummy4.body.setSize(140, 160);
    const scatter = scene.player.equipWeapon('cinderscatter', 0);
    const snareW = scene.player.equipWeapon('snarebloom', 1);
    const pinScatter = () => {
      dummy4.setPosition(870, 1080); dummy4.setVelocity(0, 0);
      scene.player.setPosition(760, 1080);
      scene.player.setVelocity(0, 0);
    };
    scene.events.on('update', pinScatter);
    // Bounded retry on hitch-invalidated trials (same class as
    // the synergy fixture): a frame stall can step pellets
    // past the pinned dummy so only part of the cone lands
    // (observed 2026-12-26: 6 pellets, drop 5.005). A broken
    // cone fails every attempt.
    let pellets = 0;
    let scatterDrop = 0;
    for (let attempt = 0; attempt < 3 && scatterDrop < 6; attempt++) {
      for (let i = 0; i < 100 && !scatter.canFire(); i++) {
        await sleep(50);
      }
      dummy4.health = 999;
      const hpScatter0 = dummy4.health;
      scatter.fire(aimAt(900, 1070));
      pellets = [...scene.weaponGroup.getChildren()]
        .filter((o) => o.active && 'centre' in o).length;
      scatterDrop = 0;
      for (let i = 0; i < 60 && scatterDrop < 6; i++) {
        await sleep(50);
        scatterDrop = hpScatter0 - dummy4.health;
      }
    }
    // Point-blank cone: several pellets land (centre pair at
    // minimum), far more than a single 2-damage pellet.
    const scatterCone = pellets >= 6 && scatterDrop >= 6;
    // Snare: plant at the dummy's feet; arm + trigger +
    // telegraph + bloom damages it and consumes the snare.
    for (let i = 0; i < 40 && !snareW.canFire(); i++) {
      await sleep(50);
    }
    const hpSnare0 = dummy4.health;
    snareW.fire(aimAt(870, 1080));
    const snarePlanted = (scene._snareBlooms?.size ?? 0) >= 1;
    let snareBloom = false;
    for (let i = 0; i < 120 && !snareBloom; i++) {
      await sleep(50);
      snareBloom = dummy4.health < hpSnare0
        && (scene._snareBlooms?.size ?? 0) === 0;
    }
    const scatterDiag = `pellets ${pellets} drop ${scatterDrop}`
      + ` planted ${snarePlanted} bloom ${snareBloom}`;
    // --- Milestone D: Gale Fan channel + Moon Halo orbit ---
    const gale = scene.player.equipWeapon('galefan', 0);
    const halo = scene.player.equipWeapon('moonhalo', 1);
    dummy4.health = 999;
    const hpGale0 = dummy4.health;
    gale.fire(aimAt(900, 1070));
    let galeDrop = 0;
    for (let i = 0; i < 60 && galeDrop < 3; i++) {
      await sleep(50);
      galeDrop = hpGale0 - dummy4.health;
    }
    const galeChannel = gale.channelling && gale.heat > 0
      && galeDrop >= 3;
    gale.release();
    const galeReleased = !gale.channelling;
    // Halo: tap launches (edge-triggered), moons orbit and
    // contact the pinned dummy on the ring; recast toggles
    // the ring wide after the recast lock.
    for (let i = 0; i < 40 && !halo.canFire(); i++) {
      await sleep(50);
    }
    dummy4.health = 999;
    const hpHalo0 = dummy4.health;
    halo.fire(aimAt(900, 1070));
    halo.release();
    let haloDrop = 0;
    for (let i = 0; i < 60 && haloDrop < 4; i++) {
      await sleep(50);
      haloDrop = hpHalo0 - dummy4.health;
    }
    // Milestone C rebalance: contact 5 -> 4 damage.
    const haloOrbit = halo.active && halo.moons === 2
      && haloDrop >= 4;
    for (let i = 0; i < 120 && !halo.wide; i++) {
      if (halo.canFire()) {
        halo.fire(aimAt(900, 1070));
        halo.release();
      }
      await sleep(100);
    }
    const haloToggle = halo.active && halo.wide
      && halo.radius === halo.radiusFar;
    const galeHaloDiag = `gale ${galeChannel}/${galeReleased}`
      + ` drop ${galeDrop} heat ${Math.round(gale.heat)}`
      + ` halo ${haloOrbit}/${haloToggle} drop ${haloDrop}`;
    // --- Milestone C: Lantern Sentry plant + Starling locks ---
    // Retire the synergy dummy first: it shares dummy4's pin
    // spot, and the sentry/starling auto-target would pick
    // it instead of the measured dummy (observed: bolts
    // fired, dummy4 untouched).
    dummy.deactivate();
    scene.spawnManager.netEnemies.delete(dummy.netId);
    const sentry = scene.player.equipWeapon('lanternsentry', 0);
    const starling = scene.player.equipWeapon('starlingvolley', 1);
    dummy4.health = 999;
    const hpSentry0 = dummy4.health;
    sentry.fire(aimAt(840, 1070));
    sentry.release();
    let sentryDrop = 0;
    for (let i = 0; i < 80 && sentryDrop < 4; i++) {
      await sleep(50);
      sentryDrop = hpSentry0 - dummy4.health;
    }
    const sentryPlant = sentry.active && sentry.shotsFired >= 1
      && sentryDrop >= 4;
    // Starling: hold paints lock marks on the pinned dummy
    // (stacking), release launches homing shards into it.
    for (let i = 0; i < 40 && !starling.canFire(); i++) {
      await sleep(50);
    }
    dummy4.health = 999;
    const hpStar0 = dummy4.health;
    starling.fire(aimAt(900, 1070));
    let starMarks = 0;
    for (let i = 0; i < 60 && starMarks < 2; i++) {
      await sleep(50);
      starMarks = Math.max(starMarks, starling.marks.length);
    }
    starling.release();
    let starDrop = 0;
    for (let i = 0; i < 80 && starDrop < 6; i++) {
      await sleep(50);
      starDrop = hpStar0 - dummy4.health;
    }
    const starlingVolley = starMarks >= 2
      && starling.locksPainted >= 2 && starDrop >= 6;
    // Dec 29: Chime Bell ring + Spool Thread tether on dummy4.
    dummy4.health = 999;
    scene.player.setPosition(700, 1080);
    scene.player.setVelocity(0, 0);
    const chime = scene.player.equipWeapon('chimebell', 0);
    const spool = scene.player.equipWeapon('spoolthread', 1);
    const hpChime0 = dummy4.health;
    chime.fire(aimAt(840, 1070)); chime.release();
    let chimeDrop = 0;
    for (let i = 0; i < 60 && chimeDrop < 6; i++) {
      await sleep(50);
      chimeDrop = hpChime0 - dummy4.health;
    }
    const chimeRing = chime.ringsFired >= 1 && chimeDrop >= 6;
    dummy4.health = 999;
    const hpSpool0 = dummy4.health;
    spool.fire(aimAt(840, 1070));
    let spoolDrop = 0;
    for (let i = 0; i < 80 && spool.ticksDealt < 2; i++) {
      await sleep(50);
      spoolDrop = hpSpool0 - dummy4.health;
    }
    spool.release();
    const spoolThread = spool.ticksDealt >= 2 && spoolDrop >= 4
      && !spool.threading;
    const chimeSpoolDiag = `chime ${chimeRing} drop ${chimeDrop}`
      + ` spool ${spoolThread} ticks ${spool.ticksDealt}`
      + ` drop ${spoolDrop}`;
    // Dec 30: Static Net zone + Echo Lance double strike.
    dummy4.health = 999;
    scene.player.setPosition(760, 1080);
    scene.player.setVelocity(0, 0);
    const net = scene.player.equipWeapon('staticnet', 0);
    const echoW = scene.player.equipWeapon('echolance', 1);
    const hpNet0 = dummy4.health;
    net.fire(aimAt(840, 1070)); net.release();
    let netDrop = 0;
    for (let i = 0; i < 80 && net.ticksDealt < 2; i++) {
      await sleep(50);
      netDrop = hpNet0 - dummy4.health;
    }
    const staticNet = net.active && net.ticksDealt >= 2
      && netDrop >= 6;
    net._expire('expired');
    dummy4.health = 999;
    const hpLance0 = dummy4.health;
    echoW.fire(aimAt(900, 1070)); echoW.release();
    let lanceDrop = 0;
    for (let i = 0; i < 80 && echoW.strikesDealt < 2; i++) {
      await sleep(50);
      lanceDrop = hpLance0 - dummy4.health;
    }
    const echoLance = echoW.strikesDealt >= 2 && lanceDrop >= 12;
    const netLanceDiag = `net ${staticNet} ticks ${net.ticksDealt}`
      + ` drop ${netDrop} lance ${echoLance}`
      + ` strikes ${echoW.strikesDealt} drop ${lanceDrop}`;
    const sentryStarDiag = `sentry ${sentryPlant}`
      + ` shots ${sentry.shotsFired} drop ${sentryDrop}`
      + ` starling ${starlingVolley} marks ${starMarks}`
      + ` painted ${starling.locksPainted} drop ${starDrop}`;
    scene.events.off('update', pinScatter);
    dummy4.deactivate();
    scene.spawnManager.netEnemies.delete(dummy4.netId);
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
      && /1\/33/.test(scene.timerText?.text ?? ''));
    scene.player.health = 999;
    scene.player.iFrame = true;
    await leaveToHome();
    await reenterArena();
    const freshAfterAliveHome = await poll(
      () => !!document.getElementById('boss-arena-menu'));
    // Wave Survival 2.0: wave 1 spawns mixed enemies, clearing
    // it opens the 3-card Draft Pick; picking a perk advances
    // to wave 2, records the PB + draft counter, and shows the
    // perk HUD. Kill through die() (the real choke point;
    // splitter children get swept by the same loop). Select a
    // modifier in the lobby first: wave runs standard terms,
    // and the death-restart create() must not leak the lobby
    // selection back in (arenaModifiers mirrors selectedMods).
    const modBtn = [...document.querySelectorAll('#boss-arena-menu button')]
      .find((b) => b.textContent.includes('GLASS CANNON'));
    if (modBtn && !modBtn.textContent.includes('●')) modBtn.click();
    await sleep(150);
    const modsSelected = scene.arenaModifiers.includes('glassCannon');
    scene.startWave();
    const waveModsClear = scene.arenaModifiers.length === 0;
    await sleep(300);
    scene.player.Died();
    scene.player.respawnPlayer();
    const waveResumed = await poll(() => scene.player?.alive
      && scene.timerText?.text?.startsWith('WAVE 1'));
    const waveModsClearAfterDeath = scene.arenaModifiers.length === 0;
    scene.player.health = 999;
    scene.player.iFrame = true;
    let waveSpawned = false, waveAdvanced = false;
    let draftSeen = false, draftCards = 0;
    let draftRelicCard = false;
    for (let i = 0; i < 120 && !waveAdvanced; i++) {
      await sleep(250);
      const alive = [...scene.spawnManager.netEnemies.values()]
        .filter((e) => e.active && !e.dead);
      if (alive.length) waveSpawned = true;
      if (scene.timerText?.text?.startsWith('WAVE 2')
        && alive.length) {
        waveAdvanced = true;
        break;
      }
      const cards = [...document.querySelectorAll(
        '#wave-draft-panel .wave-draft-card')];
      if (cards.length) {
        draftSeen = true;
        draftCards = cards.length;
        // Mixed hand (Milestone 2): exactly one run-relic
        // card rides with the perks; pick a perk here so the
        // perk-HUD assertions below stay about perks.
        if (cards.some((c) => (c.dataset.perkKey ?? '')
            .startsWith('runrelic_'))) draftRelicCard = true;
        const perkCard = cards.find((c) => !(c.dataset.perkKey
            ?? '').startsWith('runrelic_')
            && !(c.dataset.perkKey ?? '').startsWith('draft_'));
        (perkCard ?? cards[0]).click();
        continue;
      }
      for (const e of alive) e.die(scene.player);
    }
    const saveAfterWave = JSON.parse(localStorage.getItem('webConduitSave'));
    const perkHud = document.getElementById('wave-perk-hud');
    const draftOk = draftSeen && draftCards === 3
      && !!perkHud && perkHud.textContent.includes('×1')
      && Object.keys(scene.wavePerks ?? {}).length >= 1
      && (saveAfterWave.flags?.bestiary?.waveDrafts ?? 0) >= 1
      && scene.arenaModifiers.length === 0;
    const waveOk = modsSelected && waveModsClear && waveResumed
      && waveModsClearAfterDeath && waveSpawned && waveAdvanced
      && (saveAfterWave.flags?.bestiary?.waveBest ?? 0) >= 1
      && (saveAfterWave.flags?.bestiary?.kills?.duck ?? 0)
        + (saveAfterWave.flags?.bestiary?.kills?.swarmer ?? 0)
        + (saveAfterWave.flags?.bestiary?.kills?.bat ?? 0) >= 1;
    // Perk effects (direct scene.wavePerks stamp): shield-on-
    // kill grants, shield absorbs, boss-buster multiplies vs
    // the mini-boss, decoy turret pulse damages in radius.
    scene.wavePerks = { aegiskill: 2, bossbuster: 2,
      decoypulse: 1, overdrive: 1 };
    scene.player._waveShield = 0;
    const wave2Alive = [...scene.spawnManager.netEnemies.values()]
      .filter((e) => e.active && !e.dead);
    wave2Alive[0]?.die(scene.player);
    const shieldOnKill = (scene.player._waveShield ?? 0) >= 8;
    scene.player.health = 50;
    scene.player.iFrame = false;
    scene.player.hitCD = false;
    scene.player.TakeDamage(0, 0, 5, 0);
    const shieldAbsorb = scene.player.health === 50
      && (scene.player._waveShield ?? 0) === 3;
    const absorbDiag = `hp ${scene.player.health}`
      + ` shield ${scene.player._waveShield ?? 0}`;
    scene.player.health = 999;
    scene.player.iFrame = true;
    const mini = scene.spawnManager.spawnMiniboss(1024, 800);
    const miniHp0 = mini?.health ?? 0;
    mini?.TakeDamage(0, 0, 10, 0, false, true, 'sword');
    const bossBuster = !!mini && miniHp0 - mini.health === 13;
    mini?.die(scene.player);
    scene.anchorTurret();
    const turretDuck = scene.spawnManager.spawnDuck(
      scene.player.x + 60, scene.player.y);
    turretDuck?.off?.('die');
    const duckHp0 = turretDuck?.health ?? 0;
    if (scene._turret) scene._turret.nextAt = performance.now() - 1;
    scene.tickWaveTurret();
    const turretPulse = !!turretDuck
      && (turretDuck.dead || turretDuck.health < duckHp0);
    turretDuck?.die?.(scene.player);
    const perkEffects = shieldOnKill && shieldAbsorb
      && bossBuster && turretPulse;
    const perkDiag = `shieldKill ${shieldOnKill}`
      + ` absorb ${shieldAbsorb} ${absorbDiag}`
      + ` buster ${bossBuster}`
      + ` miniDrop ${mini ? (miniHp0 - mini.health) : 'none'}`
      + ` turret ${turretPulse}`
      + ` duckHp ${duckHp0}->${turretDuck?.health ?? 'none'}`;
    // Cadence: wave 3 is the mini-boss wave (real spawn through
    // the draft flow), waveBossDefs pins boss/duo shapes.
    const cadenceDefs = scene.waveBossDefs(3)[0]?.key === 'miniboss'
      && scene.waveBossDefs(5).length === 1
      && scene.waveBossDefs(10).length === 2;
    let minibossWave = false;
    for (let i = 0; i < 160 && !minibossWave; i++) {
      await sleep(250);
      const alive = [...scene.spawnManager.netEnemies.values()]
        .filter((e) => e.active && !e.dead);
      if (scene.timerText?.text?.startsWith('WAVE 3')
        && alive.some((e) => e.netType === 'miniboss')) {
        minibossWave = true;
        break;
      }
      const cards = [...document.querySelectorAll(
        '#wave-draft-panel .wave-draft-card')];
      if (cards.length) { cards[0].click(); continue; }
      for (const e of alive) e.die(scene.player);
    }
    // Death expiry: perks picked so far clear on host death,
    // wave retries perkless (HUD gone).
    scene.player.Died();
    scene.player.respawnPlayer();
    const perksExpired = await poll(() => scene.player?.alive
      && Object.keys(scene.wavePerks ?? {}).length === 0
      && (scene.runRelics ?? []).length === 0
      && !document.getElementById('wave-perk-hud'));
    scene.exitToHub();
    await sleep(400);
    await reenterArena();
    await poll(() => !!document.getElementById('boss-arena-menu'));
    // Esc closes the Arena menu WITHOUT restoring focus to the
    // Arena button — a refocused button eats the next Space
    // (jump) as a press and reopens the menu. Open via the
    // focused button (the keyboard path), Esc, then Space must
    // jump and the menu must stay closed.
    // Drain delayed showMenu timers (death/finish paths queue
    // 1200/1600ms menu reopens): under load one can land mid-
    // test and reopen the menu after Escape, which reads as a
    // focus steal but is a stale timer (diag 2026-12-26:
    // opened/closedNoFocus true, menu back at the end).
    // Fixture hardening: hide until it stays hidden 4s
    // (2s was not enough under Milestone D load: a stale
    // reopen landed after the jump, menu focused, while
    // opened/closedNoFocus/jump all passed).
    for (let i = 0; i < 60; i++) {
      scene.hideMenu();
      await sleep(500);
      if (!document.getElementById('boss-arena-menu')) {
        await sleep(4000);
        if (!document.getElementById('boss-arena-menu')) break;
      }
    }
    const arenaBtn = document.getElementById('boss-arena-menubtn');
    arenaBtn?.focus();
    arenaBtn?.click();
    // Poll, don't fixed-sleep (fixture hardening 2026-12-26:
    // menu open/close + jump are frame-driven and shared-CPU
    // load can starve 200ms windows; assertions unchanged).
    const escOpened = await poll(
      () => !!document.getElementById('boss-arena-menu'), 3000);
    document.dispatchEvent(new KeyboardEvent('keydown',
      { key: 'Escape', bubbles: true, cancelable: true }));
    const escClosedNoFocus = await poll(
      () => !document.getElementById('boss-arena-menu')
        && document.activeElement !== arenaBtn, 3000);
    scene.player.setPosition(300, 1080);
    scene.player.setVelocity(0, 0);
    // Settle = actually grounded, not a fixed sleep; Space is
    // retried bounded times because a single synthetic keydown
    // can land between starved frames before the body grounds
    // (fixture hardening 2026-12-26; assertions unchanged —
    // a refocused Arena button would reopen the menu on every
    // attempt and still fail).
    await poll(() => scene.player.body?.blocked?.down);
    const jumpY0 = scene.player.y;
    let jumpMinY = jumpY0;
    for (let attempt = 0; attempt < 3
        && jumpMinY >= jumpY0 - 20; attempt++) {
      window.dispatchEvent(new KeyboardEvent('keydown',
        { key: ' ', code: 'Space', keyCode: 32, which: 32,
          bubbles: true, cancelable: true }));
      for (let i = 0; i < 40 && jumpMinY >= jumpY0 - 20; i++) {
        await sleep(50);
        jumpMinY = Math.min(jumpMinY, scene.player.y);
      }
      window.dispatchEvent(new KeyboardEvent('keyup',
        { key: ' ', code: 'Space', keyCode: 32, which: 32,
          bubbles: true, cancelable: true }));
      await poll(() => scene.player.body?.blocked?.down);
    }
    const escSpaceJumps = escOpened && escClosedNoFocus
      && jumpMinY < jumpY0 - 20
      && !document.getElementById('boss-arena-menu');
    const escDiag = `opened ${escOpened} closedNoFocus `
      + `${escClosedNoFocus} jump ${Math.round(jumpY0 - jumpMinY)} `
      + `menu ${!!document.getElementById('boss-arena-menu')} `
      + `focus ${document.activeElement?.id || document.activeElement?.tagName}`;

    // Co-op encounters solo fallback (Milestone 3): every
    // encounter launches scaled solo, HUD shows role/objective,
    // and each scaled objective can actually finish.
    scene.time.timeScale = 4;
    scene.player.health = 999;
    scene.player.iFrame = true;
    const coopMenuBack = async () => {
      for (let i = 0; i < 24; i++) {
        await sleep(250);
        if (document.getElementById('boss-arena-menu')) break;
      }
      scene.hideBreakdown();
      scene.player.health = 999;
      scene.player.iFrame = true;
      scene.player.setPosition(300, 1080);
      scene.player.setVelocity(0, 0);
      return !!document.getElementById('boss-arena-menu');
    };
    // Poll for the HUD head instead of a fixed sleep: under
    // headless load the syncCoopHud frame can land after a
    // 400ms capture, leaving the previous encounter's text
    // (observed signal/vault false with done/PB true). Same
    // assertions below; only the waiting is hardened.
    const waitCoopHud = async (name) => {
      let hud = '';
      for (let i = 0; i < 40; i++) {
        hud = document.getElementById('coop-hud')
          ?.textContent ?? '';
        if (hud.includes(name)) break;
        await sleep(250);
      }
      return hud;
    };
    const killCoopType = (type) => {
      const e = [...scene.spawnManager.netEnemies.values()]
        .find((x) => x.netType === type && x.active && !x.dead);
      e?.die(scene.player);
      return !!e;
    };
    // Twin Bells scaled: one bell at a time, two rounds.
    scene.startCoopEncounter(0);
    await sleep(500);
    const twinHud = document.getElementById('coop-hud')
      ?.textContent ?? '';
    const twinState0 = scene.coopState();
    const twinScaled = !!twinState0 && twinState0.scaled
      && twinState0.targets.filter((t) => t.alive).length === 1
      && twinState0.targets.some((t) => t.pending)
      && twinHud.includes('TWIN BELLS')
      && twinHud.includes('WEST BELL')
      && twinHud.includes('SCALED SOLO');
    let twinRounds = false;
    for (let round = 0; round < 2; round++) {
      killCoopType('clapper');
      await sleep(700);
      killCoopType('clapper');
      await sleep(700);
      if (round === 0) {
        twinRounds = scene.coopState()?.round === 2;
      }
    }
    const twinCard = document.getElementById(
      'boss-arena-breakdown')?.textContent ?? '';
    const twinDone = twinCard.includes('TWIN BELLS')
      && twinCard.includes('SCALED SOLO');
    const twinMenu = await coopMenuBack();
    const twinPb = JSON.parse(
      localStorage.getItem('webConduitSave'))
      .flags?.bossArenaModBests?.['coop:twinBells:scaled']?.ms > 0;
    // Crossfire Plates scaled: latch west, hold east, charge.
    scene.startCoopEncounter(1);
    await sleep(400);
    scene.player.setPosition(640, 970);
    scene.player.setVelocity(0, 0);
    await sleep(1200);
    const plateWest = scene.coopState()?.plates[0];
    const plateLatched = !!plateWest
      && (plateWest.occupied || plateWest.latchedMs > 0)
      && scene.coopState().charge > 0;
    let plateBoth = false;
    for (let i = 0; i < 24 && !plateBoth; i++) {
      scene.player.setPosition(1376, 970);
      scene.player.setVelocity(0, 0);
      await sleep(250);
      plateBoth = scene.coopState()?.charge > 2;
    }
    if (scene.coopState()) scene.coopState().charge = 99.9;
    await sleep(900);
    const platesDone = (document.getElementById(
      'boss-arena-breakdown')?.textContent ?? '')
      .includes('CROSSFIRE PLATES');
    const platesMenu = await coopMenuBack();
    // Lantern Escort scaled: ring moves it, goal finishes.
    scene.startCoopEncounter(2);
    await sleep(400);
    const lanternX0 = scene.coopState()?.lantern?.x ?? 0;
    let lanternMoved = false;
    for (let i = 0; i < 24 && !lanternMoved; i++) {
      const lx = scene.coopState()?.lantern?.x ?? lanternX0;
      scene.player.setPosition(lx, 1080);
      scene.player.setVelocity(0, 0);
      await sleep(250);
      lanternMoved = (scene.coopState()?.lantern?.x ?? 0)
        > lanternX0 + 5;
    }
    if (scene.coopState()?.lantern) {
      scene.coopState().lantern.x = 1445;
      scene.player.setPosition(1445, 1080);
      scene.player.setVelocity(0, 0);
    }
    let lanternDone = false;
    for (let i = 0; i < 16 && !lanternDone; i++) {
      await sleep(250);
      lanternDone = (document.getElementById(
        'boss-arena-breakdown')?.textContent ?? '')
        .includes('LANTERN ESCORT');
    }
    const lanternMenu = await coopMenuBack();
    // Divided Choir scaled: shield blocks, conduit drops it.
    scene.startCoopEncounter(3);
    await sleep(600);
    const choirBoss = scene.currentBoss;
    const choirHp0 = choirBoss?.health ?? 0;
    const choirShielded = !!choirBoss
      && scene.coopState()?.shielded === true
      && choirBoss.TakeDamage(0, 0, 10, 0, false, false) === false
      && choirBoss.health === choirHp0;
    killCoopType('prism');
    await sleep(800);
    const choirOpen = scene.coopState()?.shielded === false
      && choirBoss.TakeDamage(0, 0, 10, 0, false, false) === true;
    // Milestone A fix 2: respawning the encounter entities
    // (death-restart/adoption path) resets TakeDamage in
    // spawnArenaBoss — the shield wrapper must be re-applied
    // on the respawned boss, not lost to a stale flag.
    scene.spawnCoopEntities();
    await sleep(400);
    const choirBoss2 = scene.currentBoss;
    const choirHp2 = choirBoss2?.health ?? 0;
    // Conduits are already dead, so the state machine keeps
    // the shield down; stamp it up synchronously with the
    // hit so only the re-wrapped gate can block it.
    if (scene.coopState()) scene.coopState().shielded = true;
    const choirShieldRewrapped = !!choirBoss2
      && choirBoss2.TakeDamage(0, 0, 10, 0, false, false) === false
      && choirBoss2.health === choirHp2;
    if (scene.coopState()) scene.coopState().shielded = false;
    choirBoss2?.die(scene.player);
    await sleep(900);
    const choirDone = (document.getElementById(
      'boss-arena-breakdown')?.textContent ?? '')
      .includes('DIVIDED CHOIR');
    const choirMenu = await coopMenuBack();
    // Milestone A fix 3: host-migration adoption overlay
    // copies bossAlive/bossHpFrac (a dead/nearly-dead Choir
    // boss must not respawn at full HP for the adopter).
    scene.startCoopEncounter(3);
    await sleep(500);
    const adoptSnap = {
      ...scene.coopState(),
      bossAlive: false, bossHpFrac: 0.25,
      targets: scene.coopState().targets.map((t) => ({ ...t })),
      roles: { ...scene.coopState().roles },
    };
    scene.overlayCoopSnapshot(adoptSnap);
    const choirAdoptCopies = scene.coopState()?.bossAlive === false
      && scene.coopState()?.bossHpFrac === 0.25;
    // Direct overlay mid-run is artificial (real adoption
    // respawns from it, so no boss exists to overwrite
    // bossAlive on the next tick): kill the live boss to
    // finish the encounter cleanly for the laneF checks.
    scene.currentBoss?.die(scene.player);
    await sleep(900);
    const adoptMenu = await coopMenuBack();
    // Torch Relay scaled: pick up west, deliver east x3.
    scene.startCoopEncounter(4);
    await sleep(400);
    const relayHud = document.getElementById('coop-hud')
      ?.textContent ?? '';
    let relayDone = false;
    for (let leg = 0; leg < 3 && !relayDone; leg++) {
      const st = scene.coopState();
      if (!st?.relay) break;
      const fromX = st.relay.from === 'west' ? 640 : 1376;
      const toX = st.relay.to === 'west' ? 640 : 1376;
      scene.player.setPosition(fromX, 970);
      scene.player.setVelocity(0, 0);
      await sleep(700);
      scene.player.setPosition(toX, 970);
      scene.player.setVelocity(0, 0);
      await sleep(700);
      relayDone = (document.getElementById(
        'boss-arena-breakdown')?.textContent ?? '')
        .includes('TORCH RELAY');
    }
    const relayScaled = relayHud.includes('TORCH RELAY')
      && relayHud.includes('WEST RUNNER')
      && relayHud.includes('SCALED SOLO');
    const relayMenu = await coopMenuBack();
    const relayPb = JSON.parse(
      localStorage.getItem('webConduitSave'))
      .flags?.bossArenaModBests?.['coop:torchRelay:scaled']?.ms > 0;
    // Ward Siege scaled: stand in the ring, charge climbs.
    scene.startCoopEncounter(5);
    await sleep(400);
    const wardHud = document.getElementById('coop-hud')
      ?.textContent ?? '';
    let wardCharge = 0;
    for (let i = 0; i < 24 && wardCharge <= 0; i++) {
      const w = scene.coopState()?.lantern;
      if (w) {
        scene.player.setPosition(w.x, 1080);
        scene.player.setVelocity(0, 0);
      }
      await sleep(250);
      wardCharge = scene.coopState()?.charge ?? 0;
    }
    if (scene.coopState()) scene.coopState().charge = 99.9;
    // Poll for the finish card (fixed 900ms starved under
    // load in a Milestone D run: charge proven, card late).
    let wardDone = false;
    for (let i = 0; i < 40 && !wardDone; i++) {
      await sleep(500);
      const st2 = scene.coopState();
      if (st2?.lantern) {
        scene.player.setPosition(st2.lantern.x, 1080);
        scene.player.setVelocity(0, 0);
        st2.charge = Math.max(st2.charge ?? 0, 99.9);
      }
      wardDone = (document.getElementById(
        'boss-arena-breakdown')?.textContent ?? '')
        .includes('WARD SIEGE');
    }
    const wardScaled = wardHud.includes('WARD SIEGE')
      && wardHud.includes('WARDEN')
      && wardHud.includes('SCALED SOLO')
      && wardCharge > 0;
    const wardMenu = await coopMenuBack();
    // Mirror Hunt scaled: one lit mirror, swap wakes other.
    scene.startCoopEncounter(6);
    await sleep(500);
    const mirrorHud = document.getElementById('coop-hud')
      ?.textContent ?? '';
    const mirrorState0 = scene.coopState();
    const mirrorScaled = !!mirrorState0
      && mirrorState0.scaled
      && mirrorState0.targets.filter((t) => t.alive).length === 1
      && mirrorHud.includes('MIRROR HUNT')
      && mirrorHud.includes('WEST HUNTER');
    if (scene.coopState()) scene.coopState().windowMs = 50;
    let mirrorSwapped = false;
    for (let i = 0; i < 24 && !mirrorSwapped; i++) {
      await sleep(250);
      const st = scene.coopState();
      mirrorSwapped = !!st
        && st.targets.find((t) => t.slot === 'east')?.alive
        && st.targets.find((t) => t.slot === 'west')?.pending;
    }
    // Finish: kill lit, then the woken other, both rounds.
    for (let round = 0; round < 2; round++) {
      killCoopType('mirrorling');
      await sleep(700);
      killCoopType('mirrorling');
      await sleep(700);
    }
    const mirrorDone = (document.getElementById(
      'boss-arena-breakdown')?.textContent ?? '')
      .includes('MIRROR HUNT');
    const mirrorMenu = await coopMenuBack();
    // Signal Plates scaled: lit west charges, swap to east.
    scene.startCoopEncounter(7);
    const signalHud = await waitCoopHud('SIGNAL PLATES');
    scene.player.setPosition(640, 970);
    scene.player.setVelocity(0, 0);
    let signalCharge = 0;
    for (let i = 0; i < 24 && signalCharge <= 0; i++) {
      scene.player.setPosition(640, 970);
      scene.player.setVelocity(0, 0);
      await sleep(250);
      signalCharge = scene.coopState()?.charge ?? 0;
    }
    if (scene.coopState()) scene.coopState().windowMs = 50;
    let signalSwapped = false;
    for (let i = 0; i < 24 && !signalSwapped; i++) {
      await sleep(250);
      signalSwapped = scene.coopState()?.lit === 'east';
    }
    if (scene.coopState()) scene.coopState().charge = 99.9;
    let signalDone = false;
    for (let i = 0; i < 40 && !signalDone; i++) {
      await sleep(500);
      const st2 = scene.coopState();
      if (st2) {
        scene.player.setPosition(1376, 970);
        scene.player.setVelocity(0, 0);
        st2.charge = Math.max(st2.charge ?? 0, 99.9);
      }
      signalDone = (document.getElementById(
        'boss-arena-breakdown')?.textContent ?? '')
        .includes('SIGNAL PLATES');
    }
    const signalScaled = signalHud.includes('SIGNAL PLATES')
      && signalHud.includes('WEST SIGNAL')
      && signalHud.includes('SCALED SOLO')
      && signalCharge > 0 && signalSwapped;
    const signalMenu = await coopMenuBack();
    const signalPb = JSON.parse(
      localStorage.getItem('webConduitSave'))
      .flags?.bossArenaModBests?.['coop:signalPlates:scaled']?.ms > 0;
    // Vault Relay scaled: pick up west, deliver east x3.
    scene.startCoopEncounter(8);
    const vaultHud = await waitCoopHud('VAULT RELAY');
    let vaultDone = false;
    for (let leg = 0; leg < 3 && !vaultDone; leg++) {
      const st = scene.coopState();
      if (!st?.relay) break;
      const fromX = st.relay.from === 'west' ? 640 : 1376;
      const toX = st.relay.to === 'west' ? 640 : 1376;
      scene.player.setPosition(fromX, 970);
      scene.player.setVelocity(0, 0);
      await sleep(700);
      scene.player.setPosition(toX, 970);
      scene.player.setVelocity(0, 0);
      await sleep(700);
      vaultDone = (document.getElementById(
        'boss-arena-breakdown')?.textContent ?? '')
        .includes('VAULT RELAY');
    }
    const vaultScaled = vaultHud.includes('VAULT RELAY')
      && vaultHud.includes('WEST VAULT')
      && vaultHud.includes('SCALED SOLO');
    const vaultMenu = await coopMenuBack();
    const vaultPb = JSON.parse(
      localStorage.getItem('webConduitSave'))
      .flags?.bossArenaModBests?.['coop:vaultRelay:scaled']?.ms > 0;
    // Seesaw Plates scaled: lit west charges, swap to east.
    scene.startCoopEncounter(9);
    const seesawHud = await waitCoopHud('SEESAW PLATES');
    scene.player.setPosition(640, 970);
    scene.player.setVelocity(0, 0);
    let seesawCharge = 0;
    for (let i = 0; i < 24 && seesawCharge <= 0; i++) {
      scene.player.setPosition(640, 970);
      scene.player.setVelocity(0, 0);
      await sleep(250);
      seesawCharge = scene.coopState()?.charge ?? 0;
    }
    if (scene.coopState()) {
      scene.coopState().windowMs = 50;
      scene.coopState().charge = 99.9;
    }
    let seesawDone = false;
    for (let i = 0; i < 40 && !seesawDone; i++) {
      await sleep(500);
      const st3 = scene.coopState();
      if (st3) {
        const litX = st3.lit === 'west' ? 640 : 1376;
        scene.player.setPosition(litX, 970);
        scene.player.setVelocity(0, 0);
        st3.charge = Math.max(st3.charge ?? 0, 99.9);
      }
      seesawDone = (document.getElementById(
        'boss-arena-breakdown')?.textContent ?? '')
        .includes('SEESAW PLATES');
    }
    const seesawScaled = seesawHud.includes('SEESAW PLATES')
      && seesawHud.includes('SCALED SOLO') && seesawCharge > 0;
    const seesawMenu = await coopMenuBack();
    // Ember Relay scaled: pick up west, deliver east x3.
    scene.startCoopEncounter(10);
    const emberHud = await waitCoopHud('EMBER RELAY');
    let emberDone = false;
    for (let leg = 0; leg < 3 && !emberDone; leg++) {
      const st = scene.coopState();
      if (!st?.relay) break;
      const fromX = st.relay.from === 'west' ? 640 : 1376;
      const toX = st.relay.to === 'west' ? 640 : 1376;
      scene.player.setPosition(fromX, 970);
      scene.player.setVelocity(0, 0);
      await sleep(700);
      scene.player.setPosition(toX, 970);
      scene.player.setVelocity(0, 0);
      await sleep(700);
      emberDone = (document.getElementById(
        'boss-arena-breakdown')?.textContent ?? '')
        .includes('EMBER RELAY');
    }
    const emberScaled = emberHud.includes('EMBER RELAY')
      && emberHud.includes('SCALED SOLO');
    const emberMenu = await coopMenuBack();
    // Beacon Plates scaled: lit west charges, decay off it.
    scene.startCoopEncounter(11);
    const beaconHud = await waitCoopHud('BEACON PLATES');
    scene.player.setPosition(640, 970);
    scene.player.setVelocity(0, 0);
    let beaconCharge = 0;
    for (let i = 0; i < 24 && beaconCharge <= 0; i++) {
      scene.player.setPosition(640, 970);
      scene.player.setVelocity(0, 0);
      await sleep(250);
      beaconCharge = scene.coopState()?.charge ?? 0;
    }
    if (scene.coopState()) {
      scene.coopState().charge = 50;
      // Clear the solo latch grace so decay is what we measure.
      for (const pl of scene.coopState().plates ?? []) {
        pl.latchedMs = 0;
      }
    }
    scene.player.setPosition(1000, 970);
    scene.player.setVelocity(0, 0);
    await sleep(1200);
    const beaconDecay = (scene.coopState()?.charge ?? 50) < 50;
    if (scene.coopState()) {
      scene.coopState().windowMs = 50;
      scene.coopState().charge = 99.9;
    }
    let beaconDone = false;
    for (let i = 0; i < 40 && !beaconDone; i++) {
      await sleep(500);
      const st4 = scene.coopState();
      if (st4) {
        const litX = st4.lit === 'west' ? 640 : 1376;
        scene.player.setPosition(litX, 970);
        scene.player.setVelocity(0, 0);
        st4.charge = Math.max(st4.charge ?? 0, 99.9);
      }
      beaconDone = (document.getElementById(
        'boss-arena-breakdown')?.textContent ?? '')
        .includes('BEACON PLATES');
    }
    const beaconScaled = beaconHud.includes('BEACON PLATES')
      && beaconHud.includes('SCALED SOLO') && beaconCharge > 0
      && beaconDecay;
    const beaconMenu = await coopMenuBack();
    // Shadow Relay scaled: pick up west, deliver east x3.
    scene.startCoopEncounter(12);
    const shadowHud = await waitCoopHud('SHADOW RELAY');
    let shadowDone = false;
    for (let leg = 0; leg < 3 && !shadowDone; leg++) {
      const st = scene.coopState();
      if (!st?.relay) break;
      const fromX = st.relay.from === 'west' ? 640 : 1376;
      const toX = st.relay.to === 'west' ? 640 : 1376;
      scene.player.setPosition(fromX, 970);
      scene.player.setVelocity(0, 0);
      await sleep(700);
      scene.player.setPosition(toX, 970);
      scene.player.setVelocity(0, 0);
      await sleep(700);
      shadowDone = (document.getElementById(
        'boss-arena-breakdown')?.textContent ?? '')
        .includes('SHADOW RELAY');
    }
    const shadowScaled = shadowHud.includes('SHADOW RELAY')
      && shadowHud.includes('SCALED SOLO');
    const shadowMenu = await coopMenuBack();
    const coopSolo = twinScaled && twinRounds && twinDone
      && twinMenu && twinPb && plateLatched && plateBoth
      && platesDone && platesMenu && lanternMoved
      && lanternDone && lanternMenu && choirShielded
      && choirOpen && choirShieldRewrapped && choirDone
      && choirMenu && choirAdoptCopies && adoptMenu
      && relayScaled && relayDone && relayMenu && relayPb
      && wardScaled && wardDone && wardMenu
      && mirrorScaled && mirrorSwapped && mirrorDone
      && mirrorMenu && signalScaled && signalDone
      && signalMenu && signalPb && vaultScaled && vaultDone
      && vaultMenu && vaultPb && seesawScaled && seesawDone
      && seesawMenu && emberScaled && emberDone && emberMenu
      && beaconScaled && beaconDone && beaconMenu
      && shadowScaled && shadowDone && shadowMenu;
    const coopDiag = `twin ${twinScaled}/${twinRounds}/`
      + `${twinDone}/${twinPb} plates ${plateLatched}/`
      + `${plateBoth}/${platesDone} lantern ${lanternMoved}/`
      + `${lanternDone} choir ${choirShielded}/${choirOpen}/`
      + `${choirShieldRewrapped}/${choirDone} `
      + `adopt ${choirAdoptCopies} relay ${relayScaled}/`
      + `${relayDone}/${relayPb} ward ${wardScaled}/${wardDone} `
      + `mirror ${mirrorScaled}/${mirrorSwapped}/${mirrorDone} `
      + `signal ${signalScaled}/${signalDone}/${signalPb} `
      + `vault ${vaultScaled}/${vaultDone}/${vaultPb} `
      + `menus ${twinMenu}/`
      + `${platesMenu}/${lanternMenu}/${choirMenu}/${adoptMenu}/`
      + `${relayMenu}/${wardMenu}/${mirrorMenu}/`
      + `${signalMenu}/${vaultMenu} seesaw ${seesawScaled}/`
      + `${seesawDone}/${seesawMenu} ember ${emberScaled}/`
      + `${emberDone}/${emberMenu} beacon ${beaconScaled}/`
      + `${beaconDone}/${beaconMenu} shadow ${shadowScaled}/`
      + `${shadowDone}/${shadowMenu}`;
    // Banner: the longest rush-clear line wraps/shrinks inside
    // the viewport instead of clipping both edges.
    const bannerObj = scene.banner(
      'DAILY RUSH CLEAR 5:20.0 — GOLD MEDAL — NEW BEST', 24);
    const bannerFits = !!bannerObj
      && bannerObj.width <= scene.scale.width - 20;
    bannerObj?.destroy();
    return {
      menuOk, menuGone, spawned, locked, menuBack, noPay, order,
      gwSpawned, gwTele, gwTeleRows, gwLive, gwOpen, gwGuarded,
      gwOpenHit, gwMidRing, gwEdge, cinderWindup, cinderWindupRow,
      cinderRing, cinderRingRow, cinderLos, cinderFlash,
      cinderStunTick, cinderWindupStun, cinderWallCover,
      waveThroughWall, waveMaxX, loadoutSwap, loadoutSwap2,
      dummyPresent, dummyHudShown, dummySwordHit, dummyProcCrit,
      dummyHudUpdated, dummyNoPollution, dummyReset,
      dummyInertInRun, dummyRearmed, dummyDiag,
      ghostToggleOff, ghostToggleOn, pbGhostKeyOk,
      pbGhostVisualOnly, pbGhostMoved, pbGhostRecorded,
      pbGhostReplay, pbGhostMidRunUnchanged, pbGhostSlowerKept,
      pbGhostCorruptGuard,
      pbGhostVisualDiag,
      pbGhostDiag: `stored ${pbGhostStored1?.timeMs}ms`
        + ` ${pbGhostStored1?.x?.length} samples`,
      cw, ll, tk, mw, gw2, ck, mk, ca, fh, sw, ex, cg, ar, pm, ha, si, aw, ts, cb, au, sd, tg, fd, md, gh, ob, tick, gloam, clapper, mirrorling, latch, kite, anvil, metronome, prism, urchin, gimbal, plumb, trestle, abacus, pennant, sluice, trowel, kiln, bellows, quill, cistern, moth, funnel, sickle, beacon, cart,
      phaseEntry, glassCannon, overclocked, overclockedRename,
      duoSpawned, duoContinues, duoBreakdown, duoBars, duoBarsGone,
      customGauntlet, randomFive,
      sawCharge, fullCharge, lanceHit, lanceFullWidth, lanceWall,
      chakramTwoPass, chakramDiag, escSpaceJumps, escDiag, bannerFits,
      coopSolo, coopDiag,
      chakramBounce, chakramMaxX,
      coilPlant, coilArc, coilPulse, coilWallLos, coilExpire, coilDiag, coilLosDiag,
      mortarRing, mortarCover, mortarDiag,
      synergyProc, synergyBadge, synergyDiag, milestoneRelic,
      scatterCone, snareBloom, scatterDiag, draftRelicCard,
      galeChannel, galeReleased, haloOrbit, haloToggle,
      galeHaloDiag, sentryPlant, starlingVolley, sentryStarDiag,
      chimeRing, spoolThread, chimeSpoolDiag,
      staticNet, echoLance, netLanceDiag,
      freshAfterDeathHome, resumedAfterDeath,
      freshAfterAliveHome, bestiaryRecord, bestiaryPanelOk, bestiaryDiag, waveOk,
      draftOk, perkEffects, perkDiag, cadenceDefs, minibossWave, perksExpired,
      masteryModsLocked,
      best: save.flags?.bossRushBestMs ?? 0,
    };
  });
  for (const [name, ok] of [['menu modal with 123 44px+ buttons (arena + random5 + custom builder + wave + coop encounters + bestiary + terms incl. mastery mods + loadout swap + pb-ghost toggle, solo no ready-up)', ba.menuOk],
      ['pb ghost toggle persists off/on in arena menu', ba.ghostToggleOff && ba.ghostToggleOn],
      ['pb ghost keys mirror PB keys (practice/rush/daily, wave none)', ba.pbGhostKeyOk],
      [`pb ghost playback visual-only (no body/netId, translucent, PB label; ${ba.pbGhostVisualDiag})`, ba.pbGhostVisualOnly],
      ['pb ghost playback moves with run clock', ba.pbGhostMoved],
      [`pb ghost recorded on PB clear, replaces seeded ghost (${ba.pbGhostDiag})`, ba.pbGhostRecorded],
      ['pb ghost replays stored PB on next run', ba.pbGhostReplay],
      ['pb ghost store untouched mid-run (partial)', ba.pbGhostMidRunUnchanged],
      ['pb ghost slower clear never overwrites', ba.pbGhostSlowerKept],
      ['pb ghost corrupt store degrades + toggle rewrites valid record', ba.pbGhostCorruptGuard],
      ['bestiary records practice kill + fastest + no-hit', ba.bestiaryRecord],
      [`bestiary panel 91 entries, search filters, Esc closes top only (${ba.bestiaryDiag})`, ba.bestiaryPanelOk],
      ['wave survival: no modifier leak (incl. death restart), spawns, clears to wave 2, PB + kill credit saved', ba.waveOk],
      ['draft pick: 3 cards between waves, perk HUD + draft counter, modifier-free', ba.draftOk],
      [`perk effects: shield-on-kill/absorb, boss-buster x1.3, turret pulse (${ba.perkDiag})`, ba.perkEffects],
      ['wave cadence defs: miniboss 3rd, boss 5th, duo 10th', ba.cadenceDefs],
      ['wave 3 spawns mini-boss through draft flow', ba.minibossWave],
      ['draft perks expire on host death, HUD clears', ba.perksExpired],
      ['mastery-gated mods shown locked in lobby', ba.masteryModsLocked],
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
      ['practice Tollkeeper spawns', ba.tk.spawned],
      ['arc telegraph + rows', ba.tk.tele && ba.tk.teleRows],
      ['arcs toll live', ba.tk.live],
      ['Tollkeeper shielded outside bell window', ba.tk.guarded === true],
      ['Tollkeeper damage lands while bell open', ba.tk.open && ba.tk.openHit],
      ['Tollkeeper edge strips recorded', ba.tk.edge],
      ['practice Mirrorwright spawns', ba.mw.spawned],
      ['slash telegraph + rows', ba.mw.tele && ba.mw.teleRows],
      ['slash + echo strike live', ba.mw.live],
      ['Mirrorwright shielded outside mirror window', ba.mw.guarded === true],
      ['Mirrorwright damage lands while mirror open', ba.mw.open && ba.mw.openHit],
      ['Mirrorwright edge strips recorded', ba.mw.edge],
      ['practice Gatewright spawns', ba.gw2.spawned],
      ['gate band telegraph + rows', ba.gw2.tele && ba.gw2.teleRows],
      ['gate bands drop live', ba.gw2.live],
      ['Gatewright shielded outside raised window', ba.gw2.guarded === true],
      ['Gatewright damage lands while gate raised', ba.gw2.open && ba.gw2.openHit],
      ['Gatewright edge strips recorded', ba.gw2.edge],
      ['practice Checkerboard King spawns', ba.ck.spawned],
      ['Checkerboard King telegraph + rows', ba.ck.tele && ba.ck.teleRows],
      ['Checkerboard King hazard goes live', ba.ck.live],
      ['Checkerboard King shielded outside gold window', ba.ck.guarded === true],
      ['Checkerboard King damage lands in gold window', ba.ck.open && ba.ck.openHit],
      ['Checkerboard King edge strips recorded', ba.ck.edge],
      ['practice Moonkeeper spawns', ba.mk.spawned],
      ['Moonkeeper telegraph + rows', ba.mk.tele && ba.mk.teleRows],
      ['Moonkeeper hazard goes live', ba.mk.live],
      ['Moonkeeper shielded outside gold window', ba.mk.guarded === true],
      ['Moonkeeper damage lands in gold window', ba.mk.open && ba.mk.openHit],
      ['Moonkeeper edge strips recorded', ba.mk.edge],
      ['practice Carouselle spawns', ba.ca.spawned],
      ['Carouselle telegraph + rows', ba.ca.tele && ba.ca.teleRows],
      ['Carouselle hazard goes live', ba.ca.live],
      ['Carouselle shielded outside gold window', ba.ca.guarded === true],
      ['Carouselle damage lands in gold window', ba.ca.open && ba.ca.openHit],
      ['Carouselle edge strips recorded', ba.ca.edge],
      ['practice Furnace Heart spawns', ba.fh.spawned],
      ['Furnace Heart telegraph + rows', ba.fh.tele && ba.fh.teleRows],
      ['Furnace Heart hazard goes live', ba.fh.live],
      ['Furnace Heart shielded outside gold window', ba.fh.guarded === true],
      ['Furnace Heart damage lands in gold window', ba.fh.open && ba.fh.openHit],
      ['Furnace Heart edge strips recorded', ba.fh.edge],
      ['practice Starweaver spawns', ba.sw.spawned],
      ['Starweaver telegraph + rows', ba.sw.tele && ba.sw.teleRows],
      ['Starweaver hazard goes live', ba.sw.live],
      ['Starweaver shielded outside gold window', ba.sw.guarded === true],
      ['Starweaver damage lands in gold window', ba.sw.open && ba.sw.openHit],
      ['Starweaver edge strips recorded', ba.sw.edge],
      ['practice Examiner spawns', ba.ex.spawned],
      ['Examiner telegraph + rows', ba.ex.tele && ba.ex.teleRows],
      ['Examiner hazard goes live', ba.ex.live],
      ['Examiner shielded outside gold window', ba.ex.guarded === true],
      ['Examiner damage lands in gold window', ba.ex.open && ba.ex.openHit],
      ['Examiner edge strips recorded', ba.ex.edge],
      ['clapper winds up + arc row', ba.clapper.spawned && ba.clapper.windup && ba.clapper.windupRow],
      ['clapper arc snaps + row', ba.clapper.snap && ba.clapper.snapRow],
      ['mirrorling winds up + column row', ba.mirrorling.spawned && ba.mirrorling.windup && ba.mirrorling.windupRow],
      ['mirrorling column snaps + row', ba.mirrorling.snap && ba.mirrorling.snapRow],
      ['latch winds up + bar row', ba.latch.spawned && ba.latch.windup && ba.latch.windupRow],
      ['latch bar snaps + row', ba.latch.snap && ba.latch.snapRow],
      ['practice Cartographer spawns', ba.cg.spawned],
      ['Cartographer meridian telegraph + rows', ba.cg.tele && ba.cg.teleRows],
      ['Cartographer columns go live', ba.cg.live],
      ['Cartographer shielded outside gold window', ba.cg.guarded === true],
      ['Cartographer damage lands in gold window', ba.cg.open && ba.cg.openHit],
      ['Cartographer edge strips recorded', ba.cg.edge],
      ['practice Archivist spawns', ba.ar.spawned],
      ['Archivist shelf telegraph + rows', ba.ar.tele && ba.ar.teleRows],
      ['Archivist shelf goes live', ba.ar.live],
      ['Archivist shielded outside gold window', ba.ar.guarded === true],
      ['Archivist damage lands in gold window', ba.ar.open && ba.ar.openHit],
      ['Archivist edge strips recorded', ba.ar.edge],
      ['practice Prismarch spawns', ba.pm.spawned],
      ['Prismarch diamond telegraph + rows', ba.pm.tele && ba.pm.teleRows],
      ['Prismarch diamonds go live', ba.pm.live],
      ['Prismarch shielded outside gold window', ba.pm.guarded === true],
      ['Prismarch damage lands in gold window', ba.pm.open && ba.pm.openHit],
      ['Prismarch edge strips recorded', ba.pm.edge],
      ['practice Harrow spawns', ba.ha.spawned],
      ['Harrow furrow telegraph + rows', ba.ha.tele && ba.ha.teleRows],
      ['Harrow furrows go live', ba.ha.live],
      ['Harrow shielded outside gold window', ba.ha.guarded === true],
      ['Harrow damage lands in gold window', ba.ha.open && ba.ha.openHit],
      ['Harrow edge strips recorded', ba.ha.edge],
      ['practice Sievewright spawns', ba.si.spawned],
      ['Sievewright lattice telegraph + rows', ba.si.tele && ba.si.teleRows],
      ['Sievewright lattice goes live', ba.si.live],
      ['Sievewright shielded outside gold window', ba.si.guarded === true],
      ['Sievewright damage lands in gold window', ba.si.open && ba.si.openHit],
      ['Sievewright edge strips recorded', ba.si.edge],
      ['practice Anchorwright spawns', ba.aw.spawned],
      ['Anchorwright disc telegraph + rows', ba.aw.tele && ba.aw.teleRows],
      ['Anchorwright discs go live', ba.aw.live],
      ['Anchorwright shielded outside gold window', ba.aw.guarded === true],
      ['Anchorwright damage lands in gold window', ba.aw.open && ba.aw.openHit],
      ['Anchorwright edge strips recorded', ba.aw.edge],
      ['practice Turnstile spawns', ba.ts.spawned],
      ['Turnstile cross telegraph + rows', ba.ts.tele && ba.ts.teleRows],
      ['Turnstile blocks go live', ba.ts.live],
      ['Turnstile shielded outside gold window', ba.ts.guarded === true],
      ['Turnstile damage lands in gold window', ba.ts.open && ba.ts.openHit],
      ['Turnstile edge strips recorded', ba.ts.edge],
      ['practice Combwright spawns', ba.cb.spawned],
      ['Combwright teeth telegraph + rows', ba.cb.tele && ba.cb.teleRows],
      ['Combwright teeth go live', ba.cb.live],
      ['Combwright shielded outside gold window', ba.cb.guarded === true],
      ['Combwright damage lands in gold window', ba.cb.open && ba.cb.openHit],
      ['Combwright edge strips recorded', ba.cb.edge],
      ['practice Aureole spawns', ba.au.spawned],
      ['Aureole halo telegraph + rows', ba.au.tele && ba.au.teleRows],
      ['Aureole halo goes live', ba.au.live],
      ['Aureole shielded outside gold window', ba.au.guarded === true],
      ['Aureole damage lands in gold window', ba.au.open && ba.au.openHit],
      ['Aureole edge strips recorded', ba.au.edge],
      ['practice Sundial spawns', ba.sd.spawned],
      ['Sundial shadow telegraph + rows', ba.sd.tele && ba.sd.teleRows],
      ['Sundial shadows go live', ba.sd.live],
      ['Sundial shielded outside gold window', ba.sd.guarded === true],
      ['Sundial damage lands in gold window', ba.sd.open && ba.sd.openHit],
      ['practice Tidegate spawns', ba.tg.spawned],
      ['Tidegate tide telegraph + rows', ba.tg.tele && ba.tg.teleRows],
      ['Tidegate bands go live', ba.tg.live],
      ['Tidegate damage lands in gold window', ba.tg.open && ba.tg.openHit],
      ['practice Foundry spawns', ba.fd.spawned],
      ['Foundry pool telegraph + rows', ba.fd.tele && ba.fd.teleRows],
      ['Foundry pools go live', ba.fd.live],
      ['Foundry damage lands in gold window', ba.fd.open && ba.fd.openHit],
      ['practice Meridian spawns', ba.md.spawned],
      ['Meridian wall telegraph + rows', ba.md.tele && ba.md.teleRows],
      ['Meridian walls go live', ba.md.live],
      ['Meridian damage lands in gold window', ba.md.open && ba.md.openHit],
      ['practice Greenhouse spawns', ba.gh.spawned],
      ['Greenhouse vine telegraph + rows', ba.gh.tele && ba.gh.teleRows],
      ['Greenhouse vines go live', ba.gh.live],
      ['Greenhouse damage lands in gold window', ba.gh.open && ba.gh.openHit],
      ['practice Observatory spawns', ba.ob.spawned],
      ['Observatory step telegraph + rows', ba.ob.tele && ba.ob.teleRows],
      ['Observatory steps go live', ba.ob.live],
      ['Observatory damage lands in gold window', ba.ob.open && ba.ob.openHit],
      ['rect bosses 31-45 playerCollide sets no player velocity', ba.cg.noPush && ba.ar.noPush && ba.pm.noPush && ba.ha.noPush && ba.si.noPush && ba.aw.noPush && ba.ts.noPush && ba.cb.noPush && ba.au.noPush && ba.sd.noPush && ba.tg.noPush && ba.fd.noPush && ba.md.noPush && ba.gh.noPush && ba.ob.noPush],
      ['kite winds up + cross row', ba.kite.spawned && ba.kite.windup && ba.kite.windupRow],
      ['kite cross snaps + row', ba.kite.snap && ba.kite.snapRow],
      ['anvil winds up + drop row', ba.anvil.spawned && ba.anvil.windup && ba.anvil.windupRow],
      ['anvil drop snaps + row', ba.anvil.snap && ba.anvil.snapRow],
      ['metronome winds up + column row', ba.metronome.spawned && ba.metronome.windup && ba.metronome.windupRow],
      ['metronome column snaps + row', ba.metronome.snap && ba.metronome.snapRow],
      ['prism winds up + beam row', ba.prism.spawned && ba.prism.windup && ba.prism.windupRow],
      ['prism beam snaps + row', ba.prism.snap && ba.prism.snapRow],
      ['urchin winds up + beds row', ba.urchin.spawned && ba.urchin.windup && ba.urchin.windupRow],
      ['urchin beds snap + row', ba.urchin.snap && ba.urchin.snapRow],
      ['gimbal winds up + brackets row', ba.gimbal.spawned && ba.gimbal.windup && ba.gimbal.windupRow],
      ['gimbal brackets snap + row', ba.gimbal.snap && ba.gimbal.snapRow],
      ['plumb winds up + column row', ba.plumb.spawned && ba.plumb.windup && ba.plumb.windupRow],
      ['plumb column snaps + row', ba.plumb.snap && ba.plumb.snapRow],
      ['trestle winds up + frame row', ba.trestle.spawned && ba.trestle.windup && ba.trestle.windupRow],
      ['trestle frame snaps + row', ba.trestle.snap && ba.trestle.snapRow],
      ['abacus winds up + beads row', ba.abacus.spawned && ba.abacus.windup && ba.abacus.windupRow],
      ['abacus beads snap + row', ba.abacus.snap && ba.abacus.snapRow],
      ['pennant winds up + streamer row', ba.pennant.spawned && ba.pennant.windup && ba.pennant.windupRow],
      ['pennant streamer snaps + row', ba.pennant.snap && ba.pennant.snapRow],
      ['sluice winds up + gate row', ba.sluice.spawned && ba.sluice.windup && ba.sluice.windupRow],
      ['sluice gate snaps + row', ba.sluice.snap && ba.sluice.snapRow],
      ['trowel winds up + blade row', ba.trowel.spawned && ba.trowel.windup && ba.trowel.windupRow],
      ['trowel blade snaps + row', ba.trowel.snap && ba.trowel.snapRow],
      ['kiln winds up + shelves row', ba.kiln.spawned && ba.kiln.windup && ba.kiln.windupRow],
      ['kiln shelves snap + row', ba.kiln.snap && ba.kiln.snapRow],
      ['bellows winds up + cone row', ba.bellows.spawned && ba.bellows.windup && ba.bellows.windupRow],
      ['bellows cone snaps + row', ba.bellows.snap && ba.bellows.snapRow],
      ['quill winds up + dart row', ba.quill.spawned && ba.quill.windup && ba.quill.windupRow],
      ['quill dart snaps + row', ba.quill.snap && ba.quill.snapRow],
      ['cistern winds up + rain row', ba.cistern.spawned && ba.cistern.windup && ba.cistern.windupRow],
      ['cistern rain snaps + row', ba.cistern.snap && ba.cistern.snapRow],
      ['moth winds up + wing row', ba.moth.spawned && ba.moth.windup && ba.moth.windupRow],
      ['moth wings snap + row', ba.moth.snap && ba.moth.snapRow],
      ['funnel winds up + draft row', ba.funnel.spawned && ba.funnel.windup && ba.funnel.windupRow],
      ['funnel draft snaps + row', ba.funnel.snap && ba.funnel.snapRow],
      ['sickle winds up + blade row', ba.sickle.spawned && ba.sickle.windup && ba.sickle.windupRow],
      ['sickle blade snaps + row', ba.sickle.snap && ba.sickle.snapRow],
      ['beacon winds up + cross row', ba.beacon.spawned && ba.beacon.windup && ba.beacon.windupRow],
      ['beacon cross snaps + row', ba.beacon.snap && ba.beacon.snapRow],
      ['cart winds up + wall row', ba.cart.spawned && ba.cart.windup && ba.cart.windupRow],
      ['cart wall snaps + row', ba.cart.snap && ba.cart.snapRow],
      ['phase practice enters Phase 3 at HP threshold', ba.phaseEntry],
      ['glass cannon x1.5 damage mult', ba.glassCannon],
      ['overclocked rateMult 0.75 (legacy fastTele alias)', ba.overclocked],
      ['overclocked rename: UI/badge/PB keys migrated, no FASTER TELEGRAPHS', ba.overclockedRename],
      ['duo spawns both bosses at Phase 2', ba.duoSpawned],
      ['duo first kill does not end run', ba.duoContinues],
      ['duo breakdown lists both splits + badge', ba.duoBreakdown],
      ['duo stacked dual HP bars, single bar suppressed', ba.duoBars],
      ['duo bars clear when one boss falls', ba.duoBarsGone],
      ['custom gauntlet picker launch + playlist PB/medal', ba.customGauntlet],
      ['random 5 seeded order shown + daily/seed PB', ba.randomFive],
      [`gauntlet order boss9,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42 (got ${ba.order.join(',')})`,
        JSON.stringify(ba.order) === JSON.stringify(
          ['boss9', 'boss14', 'boss15', 'boss16', 'boss17', 'boss18', 'boss19', 'boss20', 'boss21', 'boss22', 'boss23', 'boss24', 'boss25', 'boss26', 'boss27', 'boss28', 'boss29', 'boss30', 'boss31', 'boss32', 'boss33', 'boss34', 'boss35', 'boss36', 'boss37', 'boss38', 'boss39', 'boss40', 'boss41', 'boss42', 'boss43', 'boss44', 'boss45'])],
      ['gauntlet best saved', ba.best > 0],
      [`sword wave passes through tile wall (maxX ${Math.round(ba.waveMaxX ?? 0)})`, ba.waveThroughWall],
      ['arena lobby loadout swap equips Prism Lance + synergy', ba.loadoutSwap],
      ['arena lobby loadout swap equips Chakram', ba.loadoutSwap2],
      ['training dummy present, labelled, local-only in lobby', ba.dummyPresent],
      ['training dummy DPS HUD shows with 44px RESET', ba.dummyHudShown],
      [`training dummy takes a real sword hit, DPS > 0 (${ba.dummyDiag})`, ba.dummySwordHit],
      ['training dummy counts proc + crit hits', ba.dummyProcCrit],
      ['training dummy HUD readout updates', ba.dummyHudUpdated],
      ['training dummy hits never touch money/save/PBs', ba.dummyNoPollution],
      ['training dummy RESET clears the meter', ba.dummyReset],
      ['training dummy inert + HUD hidden during a run, re-arms after', ba.dummyInertInRun && ba.dummyRearmed],
      ['prism lance charges while held', ba.sawCharge && ba.fullCharge],
      ['prism lance full-charge beam hits', ba.lanceHit],
      ['prism lance full-charge ray is 22px wide', ba.lanceFullWidth],
      [`arena Esc closes without focus steal, Space jumps (${ba.escDiag})`, ba.escSpaceJumps],
      ['long arena banner fits viewport', ba.bannerFits],
      [`coop encounters scaled-solo fallback all finish (${ba.coopDiag})`, ba.coopSolo],
      ['prism lance beam stops at wall (spark, no hit)', ba.lanceWall],
      [`chakram hits outbound + return, then caught (${ba.chakramDiag})`, ba.chakramTwoPass],
      [`chakram bounces off wall (maxX ${Math.round(ba.chakramMaxX ?? 0)})`, ba.chakramBounce],
      [`voltaic coil plants anchor + arcs to pack (${ba.coilDiag})`, ba.coilPlant && ba.coilArc],
      ['voltaic coil pulse on other-slot hit', ba.coilPulse],
      [`voltaic coil arcs do not cheat through walls (LOS) (${ba.coilLosDiag})`, ba.coilWallLos],
      ['voltaic coil anchor expires cleanly', ba.coilExpire],
      [`echo mortar bounces, arms, ring + echo hit (${ba.mortarDiag})`, ba.mortarRing],
      ['echo mortar ring hits behind cover (wall)', ba.mortarCover],
      [`synergy proc fires + arcs (${ba.synergyDiag})`, ba.synergyProc],
      ['synergy HUD badge shows pair/proc name', ba.synergyBadge],
      [`cinder scatter cone lands multiple pellets (${ba.scatterDiag})`, ba.scatterCone],
      ['snare bloom plants, triggers, blooms, consumes', ba.snareBloom],
      [`gale fan channels cone + heat, release vents (${ba.galeHaloDiag})`, ba.galeChannel && ba.galeReleased],
      ['moon halo orbits, contacts, recast toggles ring wide', ba.haloOrbit && ba.haloToggle],
      [`lantern sentry plants + bolts dummy (${ba.sentryStarDiag})`, ba.sentryPlant],
      ['starling volley paints locks, release shards hit', ba.starlingVolley],
      [`chime bell ring expands + hits (${ba.chimeSpoolDiag})`, ba.chimeRing],
      ['spool thread tethers + ticks, release ends it', ba.spoolThread],
      [`static net zone ticks (${ba.netLanceDiag})`, ba.staticNet],
      ['echo lance strikes twice', ba.echoLance],
      ['wave draft hand includes a run-relic card', ba.draftRelicCard],
      ['arena milestone grants trigger relic (wave 5)', ba.milestoneRelic],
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
    let menu = null;
    for (let i = 0; i < 24 && !menu; i++) {
      await sleep(250);
      menu = document.getElementById('boss-arena-menu');
      if (menu && !menu.textContent.includes('DAILY RUSH')) {
        menu = null;
      }
    }
    const labels = [...(menu?.querySelectorAll('button') ?? [])]
      .map((b) => b.textContent);
    const note = menu?.textContent ?? '';
    scene.player.health = 999;
    scene.player.iFrame = true;
    scene.startGauntlet('daily');
    for (let i = 0; i < 24 && !scene.currentBoss; i++) {
      await sleep(250);
    }
    await sleep(200);
    return {
      dailyBtn: labels.some((t) => t.startsWith('DAILY RUSH — ')),
      medalLine: /GOLD 27:12\.2/.test(note)
        && /SILVER 40:41\.6/.test(note)
        && /BRONZE 61:09\.1/.test(note),
      dailyOrderLine: note.includes('Daily order:'),
      dailyBoss: /^boss(9|14|15|16|17|18|19|20|21|22|23|24|25|26|27|28|29|30|31|32|33|34|35|36|37|38|39|40|41|42)$/
        .test(scene.currentBoss?.netType ?? ''),
      dailyTimer: /^DAILY 1\/33/.test(scene.timerText?.text ?? ''),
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
  // --- Milestone 2: procgen run-relic draft + Daily exclusion ---
  // Ordinary proc seed: crossing the 38% depth milestone opens
  // the pick-1-of-3 panel; picking a relic card grants a
  // run-scoped relic + HUD chip, panel closes. Daily seed:
  // same depth, no panel ever (leaderboard map, excluded).
  for (const [seed, expectDraft] of [['smokedraft1', true],
      ['daily-2026-12-26', false]]) {
    // Distinct query per seed: a hash-only change would not
    // reload the page, leaving the previous proc scene live.
    await page.goto(`${base}/?scene=ProceduralLevel&draft=${seed}#proc=${seed}`,
      { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const s = window.__conduitGame?.scene
        ?.getScene('ProceduralLevel');
      return !!s?.player?.alive;
    }, null, { timeout: 30000 });
    const proc = await page.evaluate(async (expect) => {
      const scene = window.__conduitGame.scene
        .getScene('ProceduralLevel');
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      scene.player.health = 999;
      scene.player.iFrame = true;
      const worldH = scene.physics.world.bounds.height;
      // Pin deep (past the first milestone, before the second:
      // world height now includes the finale annex below the
      // route, so 0.42 of world sits between the 38%/72%
      // route-depth milestones for every archetype) so
      // gravity/enemies cannot move the trial out of the zone.
      const pin = () => {
        scene.player.setPosition(200, worldH * 0.42);
        scene.player.setVelocity(0, 0);
      };
      scene.events.on('update', pin);
      let panel = null;
      for (let i = 0; i < 60 && !panel; i++) {
        await sleep(100);
        panel = document.getElementById('proc-draft-panel');
      }
      let picked = false;
      let reopenedAfterRestart = false;
      let hudRestoredAfterRestart = false;
      if (panel && expect) {
        // Milestone A fix 4: claim on pick, not panel-open.
        // Restart (death path) with the hand unpicked: the
        // panel must reopen, not be burned.
        scene.events.off('update', pin);
        // Real death path: respawnPlayer sets the explicit
        // draft-restart marker (Dec 30 fix 2).
        scene.player.respawnPlayer();
        panel = null;
        for (let i = 0; i < 60 && !panel; i++) {
          await sleep(100);
          if (scene.player?.alive) {
            panel = document.getElementById('proc-draft-panel');
          }
        }
        reopenedAfterRestart = !!panel;
        scene.player.health = 999;
        scene.player.iFrame = true;
        const cards = panel
          ? [...panel.querySelectorAll('.wave-draft-card')] : [];
        const relicCard = cards.find((c) => (c.dataset.perkKey
          ?? '').startsWith('runrelic_'));
        (relicCard ?? cards[0])?.click();
        await sleep(300);
        picked = (scene.runRelics ?? []).length === 1
          && !document.getElementById('proc-draft-panel')
          && !!document.getElementById('proc-draft-hud');
        // Pick claimed the point: another restart restores
        // the relic HUD chip and does not reopen the panel.
        scene.player.respawnPlayer();
        for (let i = 0; i < 60; i++) {
          await sleep(100);
          if (scene.player?.alive
            && document.getElementById('proc-draft-hud')) break;
        }
        await sleep(300);
        hudRestoredAfterRestart =
          !!document.getElementById('proc-draft-hud')
          && !document.getElementById('proc-draft-panel')
          && (scene.runRelics ?? []).length === 1;
      } else {
        scene.events.off('update', pin);
      }
      return {
        panelSeen: !!panel,
        cards: panel
          ? panel.querySelectorAll('.wave-draft-card').length : 0,
        picked, reopenedAfterRestart, hudRestoredAfterRestart,
        runRelics: scene.runRelics ?? [],
        daily: !!scene.dailyMap,
      };
    }, expectDraft);
    const ok = expectDraft
      ? proc.panelSeen && proc.cards === 3 && proc.picked
        && proc.reopenedAfterRestart
        && proc.hudRestoredAfterRestart
      : proc.daily && !proc.panelSeen
        && proc.runRelics.length === 0;
    console.log(`  ${ok ? 'ok' : 'FAIL'} procgen draft ${seed}: `
      + JSON.stringify(proc));
    if (!ok) failures.push(`procgen draft ${seed}: `
      + JSON.stringify(proc));
  }
  // --- Milestone B: finale module draft + custom module play ---
  // Finale: teleport into the annex boss module, kill the boss,
  // pick the run-weapon card; it carries across a death-restart
  // (run-scoped) and never lands in the save. Daily: same clear,
  // no draft panel (excluded, relics inert).
  for (const [seed, expectDraft] of [['smokefinale1', true],
      ['daily-2026-12-26', false]]) {
    await page.goto(
      `${base}/?scene=ProceduralLevel&finale=${seed}#proc=${seed}`,
      { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const sc = window.__conduitGame?.scene
        ?.getScene('ProceduralLevel');
      return !!sc?.player?.alive;
    }, null, { timeout: 30000 });
    const fin = await page.evaluate(async (expect) => {
      const scene = window.__conduitGame.scene
        .getScene('ProceduralLevel');
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      scene.player.health = 999;
      scene.player.iFrame = true;
      const mod = scene.puzzleBus.pieces
        .find((pc) => pc.netKind === 'module' && pc.finale);
      if (!mod) return { noModule: true };
      scene.player.setPosition(mod.cx, mod.cy + 200);
      scene.player.setVelocity(0, 0);
      let boss = null;
      for (let i = 0; i < 60 && !boss; i++) {
        await sleep(100);
        boss = mod.state === 'active' ? mod.bossEnemy : null;
      }
      const started = mod.state === 'active' && !!boss?.active;
      const locked = mod.locked;
      boss?.die?.();
      let panel = null;
      for (let i = 0; i < 40 && !panel; i++) {
        await sleep(100);
        panel = document.getElementById('proc-draft-panel');
      }
      const cleared = mod.state === 'cleared' && !mod.locked;
      let pickedWeapon = null;
      let carried = false;
      let saveClean = false;
      if (panel && expect) {
        // Teleporting into the annex crosses depth milestones,
        // so a depth-draft panel may be queued ahead of the
        // finale hand: pick through it (finale stays pending
        // and opens next) until the weapon card appears.
        for (let attempt = 0; attempt < 3 && !pickedWeapon;
            attempt++) {
          const cards = [...document
            .querySelectorAll('#proc-draft-panel .wave-draft-card')];
          const weaponCard = cards.find((c) => (c.dataset.perkKey
            ?? '').startsWith('runweapon_'));
          if (weaponCard) {
            pickedWeapon = weaponCard.dataset.perkKey;
            weaponCard.click();
          } else {
            cards[0]?.click();
          }
          await sleep(400);
        }
        const runWeapon = scene.runWeapon;
        // Real death/R path sets the explicit restart marker
        // (Dec 30 fix 2); a bare scene.restart() is a leave.
        scene.player.respawnPlayer();
        for (let i = 0; i < 60; i++) {
          await sleep(100);
          if (scene.player?.alive
            && document.getElementById('proc-draft-hud')) break;
        }
        await sleep(300);
        carried = !!runWeapon && scene.runWeapon === runWeapon
          && (document.getElementById('proc-draft-hud')
            ?.textContent ?? '').includes('\u2694');
        try {
          const save = JSON.parse(
            localStorage.getItem('webConduitSave'));
          saveClean = save?.weapons?.right !== runWeapon;
        } catch { saveClean = false; }
      }
      return {
        started, locked, cleared,
        panelSeen: !!panel,
        cards: panel
          ? panel.querySelectorAll('.wave-draft-card').length : 0,
        pickedWeapon, carried, saveClean,
        daily: !!scene.dailyMap,
      };
    }, expectDraft);
    const ok = expectDraft
      ? fin.started && fin.locked && fin.cleared
        && fin.panelSeen && fin.cards === 3
        && !!fin.pickedWeapon && fin.carried && fin.saveClean
      : fin.daily && fin.started && fin.cleared && !fin.panelSeen;
    console.log(`  ${ok ? 'ok' : 'FAIL'} finale module ${seed}: `
      + JSON.stringify(fin));
    if (!ok) failures.push(`finale module ${seed}: `
      + JSON.stringify(fin));
  }
  // Custom map module: stash a twin-bells module + wired door
  // map, play it in EditorLevel, clear both rounds solo.
  {
    const W = 60, H = 30;
    const blank = () => new Array(W * H).fill(0);
    const walls = blank();
    for (let x = 0; x < W; x++) walls[(H - 2) * W + x] = 157;
    const layer = (id, name, data) => ({
      data, height: H, id, name, opacity: 1, type: 'tilelayer',
      visible: true, width: W, x: 0, y: 0,
    });
    const P = (name, type, value) => ({ name, type, value });
    const O = (id, name, tx, ty, props = null) => {
      const o = { height: 32, id, name, rotation: 0, type: '',
        visible: true, width: 32, x: tx * 32, y: ty * 32 };
      if (props) o.properties = props;
      return o;
    };
    const moduleMap = {
      compressionlevel: -1, height: H, infinite: false,
      nextlayerid: 6, nextobjectid: 6, orientation: 'orthogonal',
      renderorder: 'right-down', tiledversion: '1.10.2',
      tileheight: 32, tilewidth: 32, type: 'map', version: '1.10',
      width: W,
      layers: [
        layer(1, 'layer1', blank()),
        layer(2, 'layer2', blank()),
        { draworder: 'topdown', id: 3, name: 'objects', opacity: 1,
          type: 'objectgroup', visible: true, x: 0, y: 0,
          objects: [
            O(1, 'spawnPlayer', 2, 27),
            O(2, 'spawnFinishLine', 56, 27),
            O(3, 'spawnCoopModule', 30, 22, [
              P('module', 'string', 'twinBells'),
              P('link', 'string', 'mod'),
              P('width', 'int', 28), P('height', 'int', 12)]),
            O(4, 'spawnDoor', 47, 27, [
              P('link', 'string', 'mod'),
              P('height', 'int', 4)]),
          ] },
        layer(4, 'walls', walls),
        layer(5, 'walls2', blank()),
      ],
      tilesets: [{
        columns: 30, firstgid: 1, image: 'tilesheet.png',
        imageheight: 960, imagewidth: 960, margin: 0,
        name: 'tilesheet', spacing: 0, tilecount: 900,
        tileheight: 32, tilewidth: 32,
      }],
    };
    await page.evaluate((map) => {
      localStorage.setItem('conduit-editor-playmap',
        JSON.stringify(map));
      localStorage.removeItem('conduit-editor-playstart');
    }, moduleMap);
    await page.goto(`${base}/?scene=EditorLevel#editor-play`,
      { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const sc = window.__conduitGame?.scene
        ?.getScene('EditorLevel');
      return !!sc?.player?.alive;
    }, null, { timeout: 30000 });
    const play = await page.evaluate(async () => {
      const scene = window.__conduitGame.scene
        .getScene('EditorLevel');
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      scene.player.health = 999;
      scene.player.iFrame = true;
      const mod = scene.puzzleBus.pieces
        .find((pc) => pc.netKind === 'module');
      const door = scene.puzzleBus.pieces
        .find((pc) => pc.netKind === 'door');
      if (!mod) return { noModule: true };
      scene.player.setPosition(mod.cx, mod.cy + 120);
      scene.player.setVelocity(0, 0);
      for (let i = 0; i < 60 && mod.state !== 'active'; i++) {
        await sleep(100);
      }
      const started = mod.state === 'active'
        && mod.coopState?.scaled === true && mod.locked;
      // Banner draw is throttled and a start flash wins
      // briefly: poll for the live objective banner.
      let banner = '';
      for (let i = 0; i < 40; i++) {
        banner = mod.banner?.text ?? '';
        if (banner.includes('SCALED SOLO')) break;
        await sleep(100);
      }
      // Kill bells through both rounds (solo sequence).
      for (let round = 0; round < 8
          && mod.state === 'active'; round++) {
        for (const slot of ['west', 'east']) {
          const e = mod.targetEnemies[slot];
          if (e?.active) e.die(scene.player);
          await sleep(250);
        }
      }
      await sleep(300);
      return {
        started,
        banner: banner.includes('TWIN BELLS')
          && banner.includes('SCALED SOLO'),
        cleared: mod.state === 'cleared' && !mod.locked,
        doorOpen: door?.wantOpen === true,
      };
    });
    const ok = play.started && play.banner && play.cleared
      && play.doorOpen;
    console.log(`  ${ok ? 'ok' : 'FAIL'} custom twin-bells module: `
      + JSON.stringify(play));
    if (!ok) failures.push('custom twin-bells module: '
      + JSON.stringify(play));
  }
  // --- Milestone 4: editor boot + playtest loop ---
  // #editor boots without the game, templates/telegraph rows
  // exist, Play enters EditorLevel in-page, P snaps back with
  // the editor state intact (full loop in test_editor.mjs).
  await page.goto(`${base}/#editor`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => window.__conduitEditor,
    null, { timeout: 30000 });
  const edBoot = await page.evaluate(() => ({
    templates: [...document.querySelectorAll(
      '[data-row="templates"] button')].map((b) => b.textContent),
    hasTelegraphRow: !!document.querySelector('[data-row="telegraph"]'),
    hasResume: !!document.querySelector('[data-act="play-resume"]'),
    canvasH: document.querySelector('canvas.ed-map')
      .getBoundingClientRect().height,
  }));
  for (const [name, ok] of [
      ['editor boots with template row (encounter + co-op)',
        edBoot.templates.some((t) => t.includes('Encounter waves'))
        && edBoot.templates.some((t) => t.includes('Co-op: Twin Bells'))],
      ['editor telegraph row + Resume button present',
        edBoot.hasTelegraphRow && edBoot.hasResume],
      ['editor canvas not collapsed', edBoot.canvasH >= 120]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} Editor: ${name}`);
    if (!ok) failures.push(`Editor: ${name}`);
  }
  await page.evaluate(() => { window.__noReload = 'alive'; });
  await page.locator('[data-act="play"]').click();
  await page.waitForFunction(() => {
    const g = window.__conduitGame;
    return g?.scene.isActive('EditorLevel')
      && g.scene.getScene('EditorLevel').playerSpawned;
  }, null, { timeout: 30000 });
  await page.keyboard.press('p');
  await page.waitForFunction(() =>
    document.getElementById('conduit-editor').style.display !== 'none'
    && !window.__conduitEditor.state().playing, null, { timeout: 10000 });
  const edLoop = await page.evaluate(() => ({
    noReload: window.__noReload === 'alive',
    ghost: window.__conduitEditor.state().ghost,
  }));
  for (const [name, ok] of [
      ['editor playtest loop snaps back without reload', edLoop.noReload],
      ['editor ghost recorded from smoke playtest', edLoop.ghost > 0]]) {
    console.log(`  ${ok ? 'ok' : 'FAIL'} Editor: ${name}`);
    if (!ok) failures.push(`Editor: ${name}`);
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
