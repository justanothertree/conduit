// Headless two-client multiplayer test (item 1, 2026-12-09).
// Both clients run the real game in headless Chromium against a
// LOCAL game server (never Evan's): revive F-hold, sword PvP, dark-orb
// position sync, host-only Level1 bat/sun spawns, Swarm Conductor
// summons, Decoy bodies, boss HP sync for bosses 8-13, and
// co-op puzzle sync (guest switch/key/door + crumble stand).
//
// Setup mirrors tools/smoke-test.mjs (playwright-core lives in
// ~/workspace/tools/conduit-smoke, override CONDUIT_SMOKE_HOME).
// Usage: npm run mp-test [-- --no-build]
// Exit 0 = clean, 1 = failures, 2 = setup missing.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { extname, join, normalize, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const SMOKE_HOME = process.env.CONDUIT_SMOKE_HOME
  || join(homedir(), 'workspace/tools/conduit-smoke');
const GAME_PORT = 3457;
const WEB_PORT = 5173; // only localhost origin in server CORS allowlist

let chromium;
try {
  const require = createRequire(join(SMOKE_HOME, 'package.json'));
  ({ chromium } = require('playwright-core'));
} catch {
  console.error(`mp-test: playwright-core not found in ${SMOKE_HOME}`);
  process.exit(2);
}

if (!process.argv.includes('--no-build')) {
  console.log('mp-test: building…');
  execFileSync('npm', ['run', 'build'], {
    cwd: REPO, stdio: 'inherit',
    env: { ...process.env, VITE_SERVER_URL: `http://127.0.0.1:${GAME_PORT}` },
  });
}

const gameServer = spawn('node', ['server/server.js'], {
  cwd: REPO, env: { ...process.env, PORT: String(GAME_PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
gameServer.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { gameServer.kill(); process.exit(130); });
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.svg': 'image/svg+xml' };
const web = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (path === '/' || path === '.') path = 'index.html';
    const body = await readFile(join(REPO, 'dist', path));
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('nf'); }
});
await new Promise((r) => web.listen(WEB_PORT, '127.0.0.1', r));
const base = `http://localhost:${WEB_PORT}`;

// Arena map: boss9 test arena with its boss removed — bosses are
// spawned on the host only, one at a time, so the guest puppet
// path (spawnRemote + state broadcast) is what gets exercised.
const arena = JSON.parse(await readFile(join(REPO, 'tools/boss_arenas/boss9-sniper.json'), 'utf8'));
for (const layer of arena.layers) {
  if (layer.objects) layer.objects = layer.objects.filter((o) => !/^spawnBoss/.test(o.name));
}
const arenaJson = JSON.stringify(arena);

const failures = [];
const pageErrors = [];
function check(name, ok, detail = '') {
  console.log(`  ${ok ? 'ok' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One browser per client: two pages in one browser share a
// window, so one is always backgrounded — its timers/rAF throttle,
// its host broadcast goes silent, and the guest failover-elects
// itself (both clients think they're host).
const launchArgs = ['--use-gl=angle', '--use-angle=swiftshader',
  '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding'];
const browsers = [];

async function client(label) {
  const browser = await chromium.launch({ args: launchArgs });
  browsers.push(browser);
  const ctx = await browser.newContext({ viewport: { width: 360, height: 270 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${label}: ${e.message}`));
  await page.route('**cdn.socket.io/**', async (route) => {
    const file = route.request().url().includes('.esm.')
      ? 'socket.io.esm.min.js' : 'socket.io.min.js';
    const body = await readFile(join(REPO, 'node_modules/socket.io-client/dist', file));
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  await page.addInitScript((stash) => {
    localStorage.setItem('conduit-editor-playmap', stash);
    localStorage.removeItem('conduit-save');
  }, arenaJson);
  return { ctx, page, label };
}

async function gotoScene(c, sceneKey, hash = '') {
  await c.page.goto(`${base}/?scene=${sceneKey}${hash}`, { waitUntil: 'load', timeout: 30000 });
  await c.page.waitForFunction((key) => {
    const g = window.__conduitGame;
    return g && g.scene.isActive(key) && g.scene.getScene(key).player;
  }, sceneKey, { timeout: 30000 });
}

// Wait until both clients are connected, see each other, and
// exactly one is host. Returns {host, guest}.
async function settle(A, B, sceneKey) {
  const probe = (c) => c.page.evaluate((key) => {
    const s = window.__conduitGame.scene.getScene(key);
    const n = s.network;
    return { connected: !!n?.socket?.connected, others: Object.keys(n?.otherPlayers || {}).length,
      isHost: !!n?.isHost?.() };
  }, sceneKey);
  for (let i = 0; i < 180; i++) {
    const [a, b] = [await probe(A), await probe(B)];
    if (a.connected && b.connected && a.others >= 1 && b.others >= 1 && a.isHost !== b.isHost) {
      return a.isHost ? { host: A, guest: B } : { host: B, guest: A };
    }
    await sleep(500);
  }
  throw new Error(`clients did not settle in ${sceneKey}`);
}

const ev = (c, sceneKey, fn, arg) => c.page.evaluate(fn, arg);

// Poll a page-side predicate until true or timeout.
async function waitFor(c, fn, arg, timeout = 15000) {
  try {
    await c.page.waitForFunction(fn, arg, { timeout, polling: 200 });
    return true;
  } catch { return false; }
}

let A; let B;
try {
  A = await client('A'); B = await client('B');
  let host; let guest;
  if (!process.argv.includes('--level1-only')) {
  await gotoScene(A, 'EditorLevel', '#editor-play');
  await gotoScene(B, 'EditorLevel', '#editor-play');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  console.log(`mp-test: EditorLevel settled, host=${host.label}`);

  const teleport = (c, x, y) => ev(c, 'EditorLevel', ([px, py]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.setPosition(px, py); s.player.setVelocity(0, 0);
  }, [x, y]);

  // ---------- revive: A downed, B holds F ----------
  console.log('mp-test: revive');
  await teleport(A, 1100, 780); await teleport(B, 1180, 780);
  await sleep(1500); // ghost positions sync
  await ev(A, 'EditorLevel', () => {
    const p = window.__conduitGame.scene.getScene('EditorLevel').player;
    p.iFrame = false; p.hitCD = false; p._secondWindIFramesUntil = 0;
    p.TakeDamage(p.x, p.y, 9999, 0, null);
  });
  const downed = await waitFor(A, () =>
    window.__conduitGame.scene.getScene('EditorLevel').player.downed === true, null, 5000);
  check('fatal hit downs A (teammate present)', downed);
  const ghostDowned = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    return Object.values(s.network.otherPlayers).some((g) => g.isDowned);
  }, null, 5000);
  check('B sees A downed', ghostDowned);
  await B.page.bringToFront();
  await ev(B, 'EditorLevel', () => {
    window.__fKeys = 0;
    window.addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'f') window.__fKeys++; });
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.input.keyboard.on('keydown-F', () => { window.__fKeys += 100; });
    const origEmit = s.network.socket.emit.bind(s.network.socket);
    s.network.socket.emit = (...args) => {
      if (args[0] === 'reviveRequest') window.__reviveReq = args[1];
      return origEmit(...args);
    };
  });
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.network.socket.on('reviveUpdate', (d) => { window.__reviveUpd = d; });
  });
  await B.page.keyboard.down('f');
  // Hold until the 2.5s game-time hold completes (headless game
  // time can lag wall clock, so poll instead of a fixed sleep).
  await waitFor(B, () => !!window.__reviveReq, null, 20000);
  await B.page.keyboard.up('f');
  const revived = await waitFor(A, () => {
    const p = window.__conduitGame.scene.getScene('EditorLevel').player;
    return p.alive && !p.downed && p.health > 0;
  }, null, 5000);
  check('F-hold revives A at >0 HP', revived);

  // ---------- sword PvP: A swings, B takes the hit ----------
  // Evan reported the sword doesn't work in PvP. Real fire() ->
  // fireRayAttack -> GhostPlayer.TakeDamage -> pvpDamageRequest
  // -> server -> B's playerTakeDamage. Aura timers paused so a
  // zap can't be the thing that damaged B.
  console.log('mp-test: sword PvP');
  await teleport(A, 1100, 780); await teleport(B, 1160, 780);
  await sleep(1500); // ghost positions sync
  for (const c of [A, B]) {
    await ev(c, 'EditorLevel', () => {
      const p = window.__conduitGame.scene.getScene('EditorLevel').player;
      p.alive = true; p.downed = false; p.health = p.healthMax;
      p.iFrame = false; p.hitCD = false; p._secondWindIFramesUntil = 0;
      if (p.aura?.zapTimer) p.aura.zapTimer.paused = true;
    });
  }
  const bHealthBefore = await ev(B, 'EditorLevel', () =>
    window.__conduitGame.scene.getScene('EditorLevel').player.health);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.equipWeapon('sword', 0);
    // Aim at B's ghost (60px east); fake pointer only supplies
    // the world point calculateShot reads.
    const ghost = Object.values(s.network.otherPlayers)[0];
    w.fire({ positionToCamera: () => ({ x: ghost.x, y: ghost.y }) });
  });
  const swordHit = await waitFor(B, (before) =>
    window.__conduitGame.scene.getScene('EditorLevel').player.health < before,
  bHealthBefore, 5000);
  const bHealthAfter = await ev(B, 'EditorLevel', () =>
    window.__conduitGame.scene.getScene('EditorLevel').player.health);
  check('sword swing damages B in PvP', swordHit,
    `B health ${bHealthBefore} -> ${bHealthAfter}`);

  // ---------- black hole orb sync ----------
  console.log('mp-test: dark orb');
  await teleport(A, 900, 780); await teleport(B, 1500, 780);
  await sleep(1000);
  await A.page.mouse.move(600, 200);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.equipWeapon('darkorb', 0);
    w.fire(s.input.activePointer);
  });
  const orbSamples = [];
  for (let i = 0; i < 12; i++) {
    await sleep(200);
    const owner = await ev(A, 'EditorLevel', () => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const o = s.player.leftWeapon?.projectile;
      return o?.active ? { x: o.x, y: o.y, s: o.scaleX } : null;
    });
    const ghost = await ev(B, 'EditorLevel', () => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const g = Object.values(s.network.otherPlayers)[0];
      const o = g?._darkOrbFx;
      return o?.active ? { x: o.x, y: o.y, s: o.scaleX } : null;
    });
    if (owner && ghost) {
      orbSamples.push(Math.hypot(owner.x - ghost.x, owner.y - ghost.y));
    }
  }
  orbSamples.sort((x, y) => x - y);
  const median = orbSamples.length ? orbSamples[Math.floor(orbSamples.length / 2)] : Infinity;
  check('ghost orb tracks owner orb', orbSamples.length >= 3 && median < 140,
    `${orbSamples.length} samples, median ${Math.round(median)}px`);

  // ---------- bosses 8-13 HP sync (+ summons/bodies) ----------
  const OPEN_MODE = { 8: 'descend', 9: 'reset', 10: 'dazed', 11: 'expose', 12: 'dazed', 13: 'linked' };
  for (let n = 8; n <= 13; n++) {
    const type = `boss${n}`;
    console.log(`mp-test: ${type}`);
    // Re-settle: under headless CPU load the host broadcast can
    // gap >3s and failover legitimately flips authority; spawn
    // on whoever is host now rather than fighting the election.
    ({ host, guest } = await settle(A, B, 'EditorLevel'));
    await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
    // Keep both players alive through the sequence: a dead host
    // stops broadcasting and the guest failover-elects itself.
    for (const c of [host, guest]) {
      await ev(c, 'EditorLevel', () => {
        const p = window.__conduitGame.scene.getScene('EditorLevel').player;
        p.alive = true; p.downed = false; p.health = p.healthMax; p.iFrame = true;
      });
    }
    const spawned = await ev(host, 'EditorLevel', (t) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager[`spawn${t[0].toUpperCase()}${t.slice(1)}`](1200, 700);
      return boss ? { netId: boss.netId, health: boss.health } : null;
    }, type);
    check(`${type} spawns on host`, !!spawned);
    if (!spawned) continue;
    const puppet = await waitFor(guest, (netId) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const e = s.spawnManager.netEnemies.get(netId);
      return !!e && e.isRemote && e.active && !e.dead;
    }, spawned.netId, 8000);
    check(`${type} puppet appears on guest`, puppet);
    if (n === 11) {
      // Intro fires (players in arena) -> call -> real summons.
      const countSummons = (c) => ev(c, 'EditorLevel', (netId) => {
        const s = window.__conduitGame.scene.getScene('EditorLevel');
        return [...s.spawnManager.netEnemies.values()]
          .filter((e) => e.netId?.startsWith(`boss11mob:${netId}:`) && e.active && !e.dead).length;
      }, spawned.netId);
      let hostCount = 0; let guestCount = 0;
      for (let i = 0; i < 40 && (hostCount < 3 || guestCount !== hostCount); i++) {
        await sleep(500);
        hostCount = await countSummons(host);
        guestCount = await countSummons(guest);
      }
      check('Conductor summons sync (counts match)', hostCount >= 3 && guestCount === hostCount,
        `host ${hostCount}, guest ${guestCount}`);
    }
    if (n === 12) {
      const countBodies = (c) => ev(c, 'EditorLevel', () => {
        const s = window.__conduitGame.scene.getScene('EditorLevel');
        return [...s.spawnManager.netEnemies.values()]
          .filter((e) => e.netType === 'boss12b' && e.active && !e.dead).length;
      });
      let hostCount = 0; let guestCount = 0;
      for (let i = 0; i < 40 && (hostCount < 1 || guestCount !== hostCount); i++) {
        await sleep(500);
        hostCount = await countBodies(host);
        guestCount = await countBodies(guest);
      }
      check('Decoy bodies sync (counts match)', hostCount >= 1 && guestCount === hostCount,
        `host ${hostCount}, guest ${guestCount}`);
    }

    // Damage on host in its open mode; guest HP must match.
    const dmg = await ev(host, 'EditorLevel', ([netId, mode]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(netId);
      boss.mode = mode; boss.modeUntil = s.time.now + 60000;
      const before = boss.health;
      const ok = boss.TakeDamage(0, 0, 10, 0, false, false);
      return { ok, before, after: boss.health };
    }, [spawned.netId, OPEN_MODE[n]]);
    check(`${type} takes host damage in open mode`, dmg.ok && dmg.after === dmg.before - 10,
      `${dmg.before} -> ${dmg.after}`);
    // Guest HP must reach the post-damage value (aura zap may
    // legitimately take it lower on the host meanwhile).
    const hpSync = await waitFor(guest, ([netId, expected]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const hp = s.spawnManager.netEnemies.get(netId)?.health;
      return hp !== undefined && hp <= expected;
    }, [spawned.netId, dmg.after], 8000);
    check(`${type} HP syncs to guest`, hpSync, `expected ${dmg.after}`);

    // Kill it; guest must see death before the next boss spawns.
    await ev(host, 'EditorLevel', ([netId, mode]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(netId);
      boss.mode = mode; boss.modeUntil = s.time.now + 60000;
      boss.health = 5;
      boss.TakeDamage(0, 0, 10, 0, false, false);
    }, [spawned.netId, OPEN_MODE[n]]);
    const deathSync = await waitFor(guest, (netId) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const e = s.spawnManager.netEnemies.get(netId);
      return !e || e.dead || !e.active;
    }, spawned.netId, 8000);
    check(`${type} death syncs to guest`, deathSync);
    await sleep(1000);
  }

  }
  // ---------- Level1 host-only bat/sun spawns ----------
  // Note: Level1's 46 tilemap ducks nearly fill the 48-entry
  // broadcast cap, so only the first dynamic spawns reliably sync;
  // assert those, plus that guest timer callbacks spawn nothing.
  console.log('mp-test: Level1 host spawns');
  await gotoScene(A, 'Level1');
  await gotoScene(B, 'Level1');
  ({ host, guest } = await settle(A, B, 'Level1'));
  console.log(`mp-test: Level1 settled, host=${host.label}`);
  for (const c of [A, B]) {
    await ev(c, 'Level1', () => {
      const s = window.__conduitGame.scene.getScene('Level1');
      s.batTimer.paused = true; s.sunTimer.paused = true;
      s.player.setPosition(3200, 6000); s.player.setVelocity(0, 0);
      s.player.alive = true; s.player.health = s.player.healthMax; s.player.iFrame = true;
    });
  }
  await sleep(1000);
  const mobIds = (c) => ev(c, 'Level1', () => {
    const s = window.__conduitGame.scene.getScene('Level1');
    return [...s.spawnManager.netEnemies.values()]
      .filter((e) => (e.netType === 'bat' || e.netType === 'sunman') && e.active && !e.dead)
      .map((e) => ({ netId: e.netId, type: e.netType, isRemote: !!e.isRemote }));
  });
  const guestBefore = await mobIds(guest);
  await ev(guest, 'Level1', () => {
    const s = window.__conduitGame.scene.getScene('Level1');
    s.doSpawnSunMan = true; s.sunManHealth = 3;
    s.batTimer.callback(); s.sunTimer.callback();
    s.batTimer.callback(); s.sunTimer.callback();
  });
  await sleep(1000);
  const guestAfterOwn = await mobIds(guest);
  check('guest Level1 timers spawn nothing', guestAfterOwn.length === guestBefore.length,
    `before ${guestBefore.length}, after ${guestAfterOwn.length}`);
  await ev(host, 'Level1', () => {
    const s = window.__conduitGame.scene.getScene('Level1');
    s.checkPlayerY?.();
    s.batTimer.callback();
    s.doSpawnSunMan = true;
    s.sunTimer.callback();
  });
  await sleep(500);
  const hostMobs = await mobIds(host);
  check('host Level1 timers spawn bat+sun',
    hostMobs.some((m) => m.type === 'bat' && !m.isRemote)
    && hostMobs.some((m) => m.type === 'sunman' && !m.isRemote),
    JSON.stringify(hostMobs));
  let guestMobs = [];
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    guestMobs = await mobIds(guest);
    if (hostMobs.every((h) => guestMobs.some((g) => g.netId === h.netId && g.isRemote))) break;
  }
  check('Level1 bat/sun puppets sync to guest',
    hostMobs.length > 0 && hostMobs.every((h) => guestMobs.some((g) => g.netId === h.netId && g.isRemote)),
    `host ${JSON.stringify(hostMobs)} guest ${JSON.stringify(guestMobs)}`);
  // ---------- co-op puzzle sync: guest drives, host applies ----
  console.log('mp-test: puzzle sync World5');
  await gotoScene(A, 'World5');
  await gotoScene(B, 'World5');
  ({ host, guest } = await settle(A, B, 'World5'));
  for (const c of [host, guest]) {
    await ev(c, 'World5', () => {
      const s = window.__conduitGame.scene.getScene('World5');
      s.player.alive = true; s.player.health = 999; s.player.iFrame = true;
      s.player.setPosition(300, 2200); s.player.setVelocity(0, 0);
    });
  }
  const gateOpen = (c) => ev(c, 'World5', () => {
    const s = window.__conduitGame.scene.getScene('World5');
    const gate = s.puzzleBus?.pieces.find((q) => q.link === 'gate1'
      && q.openAmount !== undefined);
    return !!gate && gate.openAmount > 0.9;
  });
  // Guest touches the gate1 switch (tile 52,61).
  await ev(guest, 'World5', () => {
    const s = window.__conduitGame.scene.getScene('World5');
    s.player.setPosition(52 * 32 + 16, 61 * 32); s.player.setVelocity(0, 0);
  });
  let gateHost = false; let gateGuest = false;
  for (let i = 0; i < 30 && !(gateHost && gateGuest); i++) {
    await sleep(500); gateHost = await gateOpen(host); gateGuest = await gateOpen(guest);
  }
  check('guest switch opens gate on host+guest', gateHost && gateGuest,
    `host ${gateHost} guest ${gateGuest}`);
  // Guest collects the key (86,80), then unlocks the door (126,75).
  await ev(guest, 'World5', () => {
    const s = window.__conduitGame.scene.getScene('World5');
    s.player.setPosition(86 * 32 + 16, 80 * 32); s.player.setVelocity(0, 0);
  });
  const keyState = (c) => ev(c, 'World5', () => {
    const s = window.__conduitGame.scene.getScene('World5');
    const key = s.puzzleBus?.pieces.find((q) => q.netKind === 'key');
    return !!key?.collected;
  });
  let keyHost = false; let keyGuest = false;
  for (let i = 0; i < 30 && !(keyHost && keyGuest); i++) {
    // Re-pin the guest at the key: it falls past the 64px zone to
    // the floor below, and a single rejected collect (stale server
    // location vs the 150px check) would otherwise strand it.
    await ev(guest, 'World5', () => {
      const s = window.__conduitGame.scene.getScene('World5');
      s.player.setPosition(86 * 32 + 16, 80 * 32); s.player.setVelocity(0, 0);
    });
    await sleep(500); keyHost = await keyState(host); keyGuest = await keyState(guest);
  }
  check('guest key collect syncs host+guest', keyHost && keyGuest,
    `host ${keyHost} guest ${keyGuest}`);
  await ev(guest, 'World5', () => {
    const s = window.__conduitGame.scene.getScene('World5');
    s.player.setPosition(126 * 32 - 60, 75 * 32); s.player.setVelocity(0, 0);
  });
  const doorState = (c) => ev(c, 'World5', () => {
    const s = window.__conduitGame.scene.getScene('World5');
    const door = s.puzzleBus?.pieces.find((q) => q.keyId === 'w5key');
    return !!door?.unlocked;
  });
  let doorHost = false; let doorGuest = false;
  for (let i = 0; i < 30 && !(doorHost && doorGuest); i++) {
    await sleep(500); doorHost = await doorState(host); doorGuest = await doorState(guest);
  }
  check('guest key-door unlock syncs host+guest', doorHost && doorGuest,
    `host ${doorHost} guest ${doorGuest}`);

  console.log('mp-test: puzzle sync World4 crumble');
  await gotoScene(A, 'World4');
  await gotoScene(B, 'World4');
  ({ host, guest } = await settle(A, B, 'World4'));
  for (const c of [host, guest]) {
    await ev(c, 'World4', () => {
      const s = window.__conduitGame.scene.getScene('World4');
      for (const e of s.spawnManager.netEnemies.values()) e.deactivate?.();
      s.player.alive = true; s.player.health = 999; s.player.iFrame = true;
      s.player.setPosition(300, 2200); s.player.setVelocity(0, 0);
    });
  }
  const crumbleGone = (c) => ev(c, 'World4', () => {
    const s = window.__conduitGame.scene.getScene('World4');
    return !!s.puzzleBus?.pieces.some((q) => q.netKind === 'crumble'
      && q.state === 'gone');
  });
  let goneHost = false; let goneGuest = false;
  for (let i = 0; i < 40 && !(goneHost && goneGuest); i++) {
    // Keep the guest standing on the first bridge (61,70).
    await ev(guest, 'World4', () => {
      const s = window.__conduitGame.scene.getScene('World4');
      if (s.player.y <= 70 * 32 + 40) {
        s.player.setPosition(61 * 32 + 16, Math.min(s.player.y, 70 * 32 - 50));
        s.player.setVelocity(0, 0);
      }
    });
    await sleep(400);
    goneHost = await crumbleGone(host); goneGuest = await crumbleGone(guest);
  }
  check('guest crumble stand drops floor host+guest', goneHost && goneGuest,
    `host ${goneHost} guest ${goneGuest}`);

  // ---------- co-op pressure plate: guest press, host applies ----
  // No shipped world has a plate yet, so spawn plate+door directly
  // on both clients at the same coords (same netId) in EditorLevel.
  // Also pins the ~150px interact reject: a forged press emitted
  // from across the arena must not flip the host plate.
  console.log('mp-test: puzzle sync plate');
  await gotoScene(A, 'EditorLevel', '#editor-play');
  await gotoScene(B, 'EditorLevel', '#editor-play');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const props = (link) => ({ properties: [
        { name: 'link', type: 'string', value: link }] });
      s.spawnManager.spawnPressurePlate(1100, 780, props('mptestplate'));
      s.spawnManager.spawnDoor(1300, 780, { properties: [
        { name: 'link', type: 'string', value: 'mptestplate' },
        { name: 'height', type: 'int', value: 4 }] });
      s.player.alive = true; s.player.health = 999; s.player.iFrame = true;
      s.player.setPosition(700, 780); s.player.setVelocity(0, 0);
    });
  }
  const plateState = (c) => ev(c, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const plate = s.puzzleBus?.pieces.find((q) => q.netKind === 'plate'
      && q.link === 'mptestplate');
    const door = s.puzzleBus?.pieces.find((q) => q.link === 'mptestplate'
      && q.openAmount !== undefined);
    return { on: !!plate?.on, door: (door?.openAmount ?? 0) > 0.9 };
  });
  // Forged press from far away (guest at x700, plate at x1100):
  // server stamps the guest location, host must reject >150px.
  await sleep(1500); // guest location syncs to server
  await ev(guest, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const plate = s.puzzleBus.pieces.find((q) => q.netKind === 'plate'
      && q.link === 'mptestplate');
    s.network.socket.emit('puzzleInteractRequest',
      { id: plate.netId, kind: 'plate', action: 'press' });
  });
  await sleep(1200);
  const forged = await plateState(host);
  check('far forged plate press rejected on host', !forged.on,
    JSON.stringify(forged));
  // Guest stands on the plate: host plate on + door opens, and
  // stays on without flicker while the guest stands there.
  await ev(guest, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.setPosition(1100, 760); s.player.setVelocity(0, 0);
  });
  let plateHost = { on: false, door: false };
  let plateGuest = { on: false, door: false };
  for (let i = 0; i < 30 && !(plateHost.on && plateHost.door && plateGuest.on); i++) {
    await sleep(500);
    plateHost = await plateState(host); plateGuest = await plateState(guest);
  }
  check('guest plate press opens door host+guest',
    plateHost.on && plateHost.door && plateGuest.on,
    `host ${JSON.stringify(plateHost)} guest ${JSON.stringify(plateGuest)}`);
  let flicker = false;
  for (let i = 0; i < 8; i++) {
    await sleep(250);
    if (!(await plateState(host)).on) flicker = true;
  }
  check('host plate holds steady while guest stands (no flicker)', !flicker);
  // Guest steps off: plate + door close again.
  await ev(guest, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.setPosition(700, 780); s.player.setVelocity(0, 0);
  });
  let closed = false;
  for (let i = 0; i < 20 && !closed; i++) {
    await sleep(400);
    const st = await plateState(host);
    closed = !st.on && !st.door;
  }
  check('guest stepping off closes plate+door on host', closed);
} catch (e) {
  failures.push(`harness: ${e.message.split('\n')[0]}`);
  console.log(`  FAIL harness — ${e.message.split('\n')[0]}`);
} finally {
  if (pageErrors.length) {
    for (const e of pageErrors.slice(0, 10)) console.log(`  pageerror ${e}`);
    failures.push(`${pageErrors.length} page error(s)`);
  }
  for (const b of browsers) await b.close().catch(() => {});
  web.close();
  gameServer.kill();
}

if (failures.length) {
  console.log(`\nmp-test: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log('\nmp-test: all clean');
