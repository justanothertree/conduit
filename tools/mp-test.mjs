// Headless two-client multiplayer test (item 1, 2026-12-09).
// Both clients run the real game in headless Chromium against a
// LOCAL game server (never Evan's): revive F-hold, sword PvP, dark-orb
// position sync, host-only Level1 bat/sun spawns, Swarm Conductor
// summons, Decoy bodies, boss HP sync for bosses 8-13, World 7
// boss15/serpent + boss16/bellcrab + boss17/strider constructs sync, and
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
      isHost: !!n?.isHost?.(), me: n?.socket?.id ?? null,
      eff: n?.getEffectiveHostId?.() ?? null };
  }, sceneKey);
  for (let i = 0; i < 180; i++) {
    // Parallel probes: sequential evaluates under load sample the
    // two elections seconds apart. Effective-host agreement, not
    // just one isHost: a guest still holding a failover host in
    // its own view drops the real host's snapshots even though
    // exactly one client calls itself host.
    const [a, b] = await Promise.all([probe(A), probe(B)]);
    if (a.connected && b.connected && a.others >= 1 && b.others >= 1
      && a.isHost !== b.isHost && a.eff && a.eff === b.eff
      && a.eff === (a.isHost ? a.me : b.me)) {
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


  // ---------- World 7 constructs: boss15 tide + serpent windup ----------
  // Both ride constructs rows; the guest puppet must receive them
  // (server CONSTRUCT_TYPES + client validation), or guests see a
  // boss with no tide line / a serpent that lunges untelegraphed.
  console.log('mp-test: boss15 + serpent constructs');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const p = window.__conduitGame.scene.getScene('EditorLevel').player;
      p.alive = true; p.downed = false; p.health = p.healthMax; p.iFrame = true;
    });
  }
  const w7spawn = await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.spawnBoss15(1200, 620);
    const serpent = s.spawnManager.spawnSerpent(1150, 780);
    return { bossId: boss?.netId, serpentId: serpent?.netId };
  });
  check('boss15 + serpent spawn on host', !!w7spawn.bossId && !!w7spawn.serpentId);
  const w7puppets = await waitFor(guest, ([b, se]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.netEnemies.get(b);
    const serpent = s.spawnManager.netEnemies.get(se);
    return !!boss?.isRemote && !!serpent?.isRemote;
  }, [w7spawn.bossId, w7spawn.serpentId], 8000);
  check('boss15 + serpent puppets appear on guest', w7puppets);
  // Host player on the serpent's level triggers its windup; the
  // boss intro (players in arena) starts tide telegraphs. Poll the
  // guest puppets for the constructs rows landing.
  await teleport(host, 900, 780);
  let guestTideRow = false;
  let guestWindup = false;
  for (let i = 0; i < 60 && !(guestTideRow && guestWindup); i++) {
    await sleep(300);
    const st = await ev(guest, 'EditorLevel', ([b, se]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(b);
      const serpent = s.spawnManager.netEnemies.get(se);
      return {
        tide: (boss?.remoteRows ?? []).some((r) => r[3] === 0 || r[3] === 1),
        windup: !!serpent?.remoteWindup,
      };
    }, [w7spawn.bossId, w7spawn.serpentId]);
    guestTideRow = guestTideRow || st.tide;
    guestWindup = guestWindup || st.windup;
    // Keep the host player in serpent range through the polls.
    await teleport(host, 900, 780);
  }
  check('boss15 tide constructs reach guest', guestTideRow);
  check('serpent windup constructs reach guest', guestWindup);

  // Guest telegraph hold: a constant constructs row (Floodwarden
  // telegraph/hold, serpent/percher windup on a still target) is
  // delta-synced ONCE; the next refresh is the ~1s full snapshot,
  // which is volatile. So one syncRemoteConstructs packet must
  // keep the guest telegraph drawn for the whole host window
  // (1150/650/700ms) — the old 900ms guest expiry dropped the
  // Floodwarden line ~250ms before the tide rose. Test puppets
  // under unique netIds the host never broadcasts, so no host
  // refresh can mask an early expiry; _netLastSeen is parked in
  // the future so the full-snapshot despawn sweep leaves them
  // alone for the sample. Drawn = the telegraph Graphics still
  // has commands (tickRemoteConstructs/preUpdate clear it on
  // expiry), sampled on postupdate in game time. Retried (after
  // a re-settle) when the sample is invalidated by a failover
  // flip — guest-turned-host wakes the puppets via setRemote,
  // clearing all three telegraphs at once — or a headless frame
  // stall jumping scene time past the window; a short expiry
  // margin is a real regression and is never retried away.
  let teleHold;
  for (let attempt = 0; attempt < 3; attempt++) {
  teleHold = await ev(guest, 'EditorLevel', async () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const sm = s.spawnManager;
    const boss = sm.spawnRemote('boss15', 1200, 620, 440, 'boss15:tele-hold-test');
    const serpent = sm.spawnRemote('serpent', 1150, 780, 20, 'serpent:tele-hold-test');
    const percher = sm.spawnRemote('percher', 1100, 560, 16, 'percher:tele-hold-test');
    const puppets = [boss, serpent, percher];
    for (const e of puppets) e._netLastSeen = s.time.now + 60000;
    boss.syncRemoteConstructs([[1200, 500, 200, 0]]);
    serpent.syncRemoteConstructs([[1300, 780, 64, 1]]);
    percher.syncRemoteConstructs([[1300, 780, 96, 1]]);
    const t0 = s.time.now;
    const margins = puppets.map((e) => Math.round(e.remoteTeleUntil - t0));
    const lastDrawn = { boss: -1, serpent: -1, percher: -1 };
    const drawn = (e) => (e.teleG?.commandBuffer?.length ?? 0) > 0;
    try {
      await new Promise((resolve) => {
        const wallStart = Date.now();
        const sample = () => {
          const elapsed = s.time.now - t0;
          // Clamp to each expiry: a sample past it that still
          // shows commands is a frame that has not cleared yet,
          // not evidence the telegraph held.
          if (elapsed <= margins[0]
            && (boss.tideG?.commandBuffer?.length ?? 0) > 0) {
            lastDrawn.boss = Math.round(elapsed);
          }
          if (elapsed <= margins[1] && serpent.remoteWindup
            && drawn(serpent)) {
            lastDrawn.serpent = Math.round(elapsed);
          }
          if (elapsed <= margins[2] && percher.remoteWindup
            && drawn(percher)) {
            lastDrawn.percher = Math.round(elapsed);
          }
          if (elapsed >= 1300 || Date.now() - wallStart > 8000) {
            s.events.off('postupdate', sample);
            resolve();
          }
        };
        s.events.on('postupdate', sample);
      });
    } finally {
      for (const e of puppets) {
        e.deactivate?.();
        sm.netEnemies.delete(e.netId);
      }
    }
    return { margins, lastDrawn };
  });
  if (teleHold.lastDrawn.boss >= 1150
    && teleHold.lastDrawn.serpent >= 650
    && teleHold.lastDrawn.percher >= 700) break;
  if (teleHold.margins[0] < 1400 || teleHold.margins[1] < 950
    || teleHold.margins[2] < 1000) break;
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  }
  check('guest Floodwarden telegraph held full 1150ms window on one sync',
    teleHold.margins[0] >= 1400 && teleHold.lastDrawn.boss >= 1150,
    `expiry +${teleHold.margins[0]}ms, last drawn +${teleHold.lastDrawn.boss}ms`);
  check('guest serpent telegraph held full 650ms windup on one sync',
    teleHold.margins[1] >= 950 && teleHold.lastDrawn.serpent >= 650,
    `expiry +${teleHold.margins[1]}ms, last drawn +${teleHold.lastDrawn.serpent}ms`);
  check('guest percher telegraph held full 700ms windup on one sync',
    teleHold.margins[2] >= 1000 && teleHold.lastDrawn.percher >= 700,
    `expiry +${teleHold.margins[2]}ms, last drawn +${teleHold.lastDrawn.percher}ms`);

  await ev(host, 'EditorLevel', ([b, se]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.spawnManager.netEnemies.get(b)?.deactivate?.();
    s.spawnManager.netEnemies.get(se)?.deactivate?.();
  }, [w7spawn.bossId, w7spawn.serpentId]);
  await sleep(1000);

  // ---------- World 8 constructs: boss16 columns + bellcrab ----------
  // Same channel as boss15/serpent: guest puppets must receive
  // the column rows and the crab windup row (server
  // CONSTRUCT_TYPES + client validation), or guests see columns
  // toll untelegraphed and waves from nowhere.
  console.log('mp-test: boss16 + bellcrab constructs');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const p = window.__conduitGame.scene.getScene('EditorLevel').player;
      p.alive = true; p.downed = false; p.health = p.healthMax; p.iFrame = true;
    });
  }
  const w8spawn = await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.spawnBoss16(1200, 620);
    const crab = s.spawnManager.spawnBellcrab(1150, 780);
    return { bossId: boss?.netId, crabId: crab?.netId };
  });
  check('boss16 + bellcrab spawn on host', !!w8spawn.bossId && !!w8spawn.crabId);
  const w8puppets = await waitFor(guest, ([b, cr]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.netEnemies.get(b);
    const crab = s.spawnManager.netEnemies.get(cr);
    return !!boss?.isRemote && !!crab?.isRemote;
  }, [w8spawn.bossId, w8spawn.crabId], 8000);
  check('boss16 + bellcrab puppets appear on guest', w8puppets);
  await teleport(host, 900, 780);
  let guestColumnRow = false;
  let guestCrabWindup = false;
  for (let i = 0; i < 60 && !(guestColumnRow && guestCrabWindup); i++) {
    await sleep(300);
    const st = await ev(guest, 'EditorLevel', ([b, cr]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(b);
      const crab = s.spawnManager.netEnemies.get(cr);
      return {
        columns: (boss?.remoteRows ?? []).some((r) => r[3] === 0 || r[3] === 1),
        windup: !!crab?.remoteWindup,
      };
    }, [w8spawn.bossId, w8spawn.crabId]);
    guestColumnRow = guestColumnRow || st.columns;
    guestCrabWindup = guestCrabWindup || st.windup;
    await teleport(host, 900, 780);
  }
  check('boss16 column constructs reach guest', guestColumnRow);
  check('bellcrab windup constructs reach guest', guestCrabWindup);

  // Guest telegraph hold (same reasoning as the boss15 block
  // above): one syncRemoteConstructs packet must keep the guest
  // column telegraph drawn for the whole 1150ms host window and
  // the crab windup for its 800ms. Unique netIds the host never
  // broadcasts, _netLastSeen parked past the despawn sweep.
  let w8Hold;
  for (let attempt = 0; attempt < 3; attempt++) {
  w8Hold = await ev(guest, 'EditorLevel', async () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const sm = s.spawnManager;
    const boss = sm.spawnRemote('boss16', 1200, 620, 460, 'boss16:tele-hold-test');
    const crab = sm.spawnRemote('bellcrab', 1150, 780, 24, 'bellcrab:tele-hold-test');
    const puppets = [boss, crab];
    for (const e of puppets) e._netLastSeen = s.time.now + 60000;
    boss.syncRemoteConstructs([[1100, 840, 96, 0], [1300, 840, 96, 0]]);
    crab.syncRemoteConstructs([[1150, 820, 64, 1]]);
    const t0 = s.time.now;
    const margins = puppets.map((e) => Math.round(e.remoteTeleUntil - t0));
    const lastDrawn = { boss: -1, crab: -1 };
    try {
      await new Promise((resolve) => {
        const wallStart = Date.now();
        const sample = () => {
          const elapsed = s.time.now - t0;
          if (elapsed <= margins[0]
            && (boss.colG?.commandBuffer?.length ?? 0) > 0) {
            lastDrawn.boss = Math.round(elapsed);
          }
          if (elapsed <= margins[1] && crab.remoteWindup
            && (crab.teleG?.commandBuffer?.length ?? 0) > 0) {
            lastDrawn.crab = Math.round(elapsed);
          }
          if (elapsed >= 1300 || Date.now() - wallStart > 8000) {
            s.events.off('postupdate', sample);
            resolve();
          }
        };
        s.events.on('postupdate', sample);
      });
    } finally {
      for (const e of puppets) {
        e.deactivate?.();
        sm.netEnemies.delete(e.netId);
      }
    }
    return { margins, lastDrawn };
  });
  if (w8Hold.lastDrawn.boss >= 1150 && w8Hold.lastDrawn.crab >= 800) break;
  if (w8Hold.margins[0] < 1400 || w8Hold.margins[1] < 1150) break;
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  }
  check('guest Bellwright telegraph held full 1150ms window on one sync',
    w8Hold.margins[0] >= 1400 && w8Hold.lastDrawn.boss >= 1150,
    `expiry +${w8Hold.margins[0]}ms, last drawn +${w8Hold.lastDrawn.boss}ms`);
  check('guest bellcrab telegraph held full 800ms windup on one sync',
    w8Hold.margins[1] >= 1150 && w8Hold.lastDrawn.crab >= 800,
    `expiry +${w8Hold.margins[1]}ms, last drawn +${w8Hold.lastDrawn.crab}ms`);

  await ev(host, 'EditorLevel', ([b, cr]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.spawnManager.netEnemies.get(b)?.deactivate?.();
    s.spawnManager.netEnemies.get(cr)?.deactivate?.();
  }, [w8spawn.bossId, w8spawn.crabId]);
  await sleep(1000);

  // ---------- World 9 constructs: boss17 moons + strider ----------
  // Same channel as boss16/bellcrab: guest puppets must receive
  // the moon rows and the strider windup row (server
  // CONSTRUCT_TYPES + client validation), or guests see moons
  // sweep untelegraphed and star shards from nowhere.
  console.log('mp-test: boss17 + strider constructs');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const p = window.__conduitGame.scene.getScene('EditorLevel').player;
      p.alive = true; p.downed = false; p.health = p.healthMax; p.iFrame = true;
    });
  }
  const w9spawn = await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.spawnBoss17(1200, 620);
    const strider = s.spawnManager.spawnStrider(1150, 780);
    return { bossId: boss?.netId, striderId: strider?.netId };
  });
  check('boss17 + strider spawn on host', !!w9spawn.bossId && !!w9spawn.striderId);
  const w9puppets = await waitFor(guest, ([b, st]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.netEnemies.get(b);
    const strider = s.spawnManager.netEnemies.get(st);
    return !!boss?.isRemote && !!strider?.isRemote;
  }, [w9spawn.bossId, w9spawn.striderId], 8000);
  check('boss17 + strider puppets appear on guest', w9puppets);
  await teleport(host, 900, 780);
  let guestMoonRow = false;
  let guestStriderWindup = false;
  for (let i = 0; i < 60 && !(guestMoonRow && guestStriderWindup); i++) {
    await sleep(300);
    const st = await ev(guest, 'EditorLevel', ([b, sd]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(b);
      const strider = s.spawnManager.netEnemies.get(sd);
      return {
        moons: (boss?.remoteRows ?? []).some((r) => r[3] === 0 || r[3] === 1),
        windup: !!strider?.remoteWindup,
      };
    }, [w9spawn.bossId, w9spawn.striderId]);
    guestMoonRow = guestMoonRow || st.moons;
    guestStriderWindup = guestStriderWindup || st.windup;
    await teleport(host, 900, 780);
  }
  check('boss17 moon constructs reach guest', guestMoonRow);
  check('strider windup constructs reach guest', guestStriderWindup);

  // Guest telegraph hold: one syncRemoteConstructs packet must
  // keep the guest moon telegraph drawn for the whole 1100ms
  // host window and the strider windup for its 900ms.
  let w9Hold;
  for (let attempt = 0; attempt < 3; attempt++) {
  w9Hold = await ev(guest, 'EditorLevel', async () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const sm = s.spawnManager;
    const boss = sm.spawnRemote('boss17', 1200, 620, 480, 'boss17:tele-hold-test');
    const strider = sm.spawnRemote('strider', 1150, 780, 26, 'strider:tele-hold-test');
    const puppets = [boss, strider];
    for (const e of puppets) e._netLastSeen = s.time.now + 60000;
    boss.syncRemoteConstructs([[1100, 620, 88, 0], [1300, 620, 88, 0]]);
    strider.syncRemoteConstructs([[1150, 820, 64, 1]]);
    const t0 = s.time.now;
    const margins = puppets.map((e) => Math.round(e.remoteTeleUntil - t0));
    const lastDrawn = { boss: -1, strider: -1 };
    try {
      await new Promise((resolve) => {
        const wallStart = Date.now();
        const sample = () => {
          const elapsed = s.time.now - t0;
          if (elapsed <= margins[0]
            && (boss.orbG?.commandBuffer?.length ?? 0) > 0) {
            lastDrawn.boss = Math.round(elapsed);
          }
          if (elapsed <= margins[1] && strider.remoteWindup
            && (strider.teleG?.commandBuffer?.length ?? 0) > 0) {
            lastDrawn.strider = Math.round(elapsed);
          }
          if (elapsed >= 1500 || Date.now() - wallStart > 8000) {
            s.events.off('postupdate', sample);
            resolve();
          }
        };
        s.events.on('postupdate', sample);
      });
    } finally {
      for (const e of puppets) {
        e.deactivate?.();
        sm.netEnemies.delete(e.netId);
      }
    }
    return { margins, lastDrawn };
  });
  if (w9Hold.lastDrawn.boss >= 1100 && w9Hold.lastDrawn.strider >= 900) break;
  if (w9Hold.margins[0] < 1500 || w9Hold.margins[1] < 1300) break;
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  }
  check('guest Orrery telegraph held full 1100ms window on one sync',
    w9Hold.margins[0] >= 1500 && w9Hold.lastDrawn.boss >= 1100,
    `expiry +${w9Hold.margins[0]}ms, last drawn +${w9Hold.lastDrawn.boss}ms`);
  check('guest strider telegraph held full 900ms windup on one sync',
    w9Hold.margins[1] >= 1300 && w9Hold.lastDrawn.strider >= 900,
    `expiry +${w9Hold.margins[1]}ms, last drawn +${w9Hold.lastDrawn.strider}ms`);

  await ev(host, 'EditorLevel', ([b, sd]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.spawnManager.netEnemies.get(b)?.deactivate?.();
    s.spawnManager.netEnemies.get(sd)?.deactivate?.();
  }, [w9spawn.bossId, w9spawn.striderId]);
  await sleep(1000);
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
  // Re-settle right before the timer checks: a failover flip
  // since the first settle would make the "guest" a dual host
  // whose timers legitimately spawn.
  ({ host, guest } = await settle(A, B, 'Level1'));
  const mobIds = (c) => ev(c, 'Level1', () => {
    const s = window.__conduitGame.scene.getScene('Level1');
    return [...s.spawnManager.netEnemies.values()]
      .filter((e) => (e.netType === 'bat' || e.netType === 'sunman') && e.active && !e.dead)
      .map((e) => ({ netId: e.netId, type: e.netType, isRemote: !!e.isRemote }));
  });
  // Local spawns only: host puppets arriving during the window
  // are remote and must not count as guest timer spawns.
  const guestBefore = (await mobIds(guest)).filter((m) => !m.isRemote);
  await ev(guest, 'Level1', () => {
    const s = window.__conduitGame.scene.getScene('Level1');
    s.doSpawnSunMan = true; s.sunManHealth = 3;
    s.batTimer.callback(); s.sunTimer.callback();
    s.batTimer.callback(); s.sunTimer.callback();
  });
  await sleep(1000);
  const guestAfterOwn = (await mobIds(guest)).filter((m) => !m.isRemote);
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
  // Re-settle before the door: a failover flip during the key
  // step makes the "guest" a dual host that unlocks locally and
  // never routes the unlock (observed host=false guest=true).
  // Both buses hold the key by now, so either role assignment
  // can drive the unlock.
  ({ host, guest } = await settle(A, B, 'World5'));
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
    // Re-pin at the door (same rationale as the key): unlock
    // re-sends while in the zone, so a stale-location reject
    // recovers instead of stranding the guest below the door.
    await ev(guest, 'World5', () => {
      const s = window.__conduitGame.scene.getScene('World5');
      s.player.setPosition(126 * 32 - 60, 75 * 32); s.player.setVelocity(0, 0);
    });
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
  // Host's own feet count as a hold too.
  await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.setPosition(1100, 760); s.player.setVelocity(0, 0);
  });
  let hostHeld = false;
  for (let i = 0; i < 20 && !hostHeld; i++) {
    await sleep(400);
    hostHeld = (await plateState(host)).on;
  }
  check('host standing on plate holds it', hostHeld);
  await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.setPosition(700, 780); s.player.setVelocity(0, 0);
  });
  let hostClosed = false;
  for (let i = 0; i < 20 && !hostClosed; i++) {
    await sleep(400);
    const st = await plateState(host);
    hostClosed = !st.on && !st.door;
  }
  check('host stepping off closes plate+door', hostClosed);

  // ---------- two guests, one plate: per-guest holds ----------
  // A third client joins; both guests stand on the plate, then
  // one steps off — the plate must stay held by the other (the
  // old single remoteUntil released it for everyone).
  console.log('mp-test: puzzle sync plate, two guests');
  const C = await client('C');
  await gotoScene(C, 'EditorLevel', '#editor-play');
  await ev(C, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const props = (link) => ({ properties: [
      { name: 'link', type: 'string', value: link }] });
    s.spawnManager.spawnPressurePlate(1100, 780, props('mptestplate'));
    s.spawnManager.spawnDoor(1300, 780, { properties: [
      { name: 'link', type: 'string', value: 'mptestplate' },
      { name: 'height', type: 'int', value: 4 }] });
    s.player.alive = true; s.player.health = 999; s.player.iFrame = true;
    s.player.setPosition(760, 780); s.player.setVelocity(0, 0);
  });
  const pin = (c, x, y) => ev(c, 'EditorLevel', ([px, py]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.alive = true; s.player.health = 999; s.player.iFrame = true;
    s.player.setPosition(px, py); s.player.setVelocity(0, 0);
  }, [x, y]);
  // Pin + read plate in one evaluate: half the roundtrips under
  // load, and the state is sampled right after the pin.
  const pinAndState = (c, x, y) => ev(c, 'EditorLevel', ([px, py]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.alive = true; s.player.health = 999; s.player.iFrame = true;
    s.player.setPosition(px, py); s.player.setVelocity(0, 0);
    const plate = s.puzzleBus?.pieces.find((q) => q.netKind === 'plate'
      && q.link === 'mptestplate');
    const door = s.puzzleBus?.pieces.find((q) => q.link === 'mptestplate'
      && q.openAmount !== undefined);
    return { on: !!plate?.on, door: (door?.openAmount ?? 0) > 0.9 };
  }, [x, y]);
  const pinStates = (positions) => Promise.all(
    [A, B, C].map((c, j) => pinAndState(c, positions[j][0], positions[j][1])));
  const rolePositions = (hostPos, g0Pos, g1Pos) => {
    const positions = [];
    positions[[A, B, C].indexOf(host3)] = hostPos;
    positions[[A, B, C].indexOf(guests3[0])] = g0Pos;
    positions[[A, B, C].indexOf(guests3[1])] = g1Pos;
    return positions;
  };
  // Roles can flip under headless load (failover); identify the
  // one host among the three instead of assuming A/B kept theirs.
  // C's page load starves the stamp host's broadcast: a >3s gap
  // failover-elects the next client, and by design both then
  // believe they are host for the 10s hold plus the retake
  // streak (2s steady, or 15s never-silent slow path). Under
  // sustained load the stamp host kept gapping >3s (observed
  // failoverAgo=144s, seenAgo=5219ms), resetting both retake
  // clocks forever — no settle window length fixes that while
  // three swiftshader renderers fight for CPU. So, after a short
  // awake grace, shed load: sleep the two non-stamp clients'
  // Phaser loops (their socket, ping, broadcast and election
  // watchdog timers still run; only rendering/sim pauses) so
  // the stamp host can broadcast steadily and the election
  // converges naturally. Then wake everyone and require the
  // single host to read the same, with effective-host agreement
  // across all three, on 3 consecutive AWAKE probes before the
  // plate phase. Probes run in parallel: sequential evaluates
  // under load sample the three elections seconds apart and can
  // manufacture a dual-host reading.
  let host3 = null; let guests3 = [];
  let settleDetail = 'no probe yet';
  {
    const deadline = Date.now() + 240000;
    let stableHost = null; let stableCount = 0; let polls = 0;
    let slept = false;
    let sleepAfter = Date.now() + 5000;
    const setLoop = (c, wake) => ev(c, 'EditorLevel', (w) => {
      const loop = window.__conduitGame.loop;
      if (w) loop.wake(); else loop.sleep();
    }, wake).catch(() => {});
    while (Date.now() < deadline && !host3) {
      polls++;
      const roles = await Promise.all([A, B, C].map((c) =>
        ev(c, 'EditorLevel', () => {
          const s = window.__conduitGame.scene.getScene('EditorLevel');
          const n = s.network;
          const short = (id) => (id ? String(id).slice(0, 4) : '-');
          return { connected: !!n?.socket?.connected,
            others: Object.keys(n?.otherPlayers || {}).length,
            isHost: !!n?.isHost?.(),
            stamp: short(n?.getHostId?.()),
            stampFull: n?.getHostId?.() ?? null,
            eff: short(n?.getEffectiveHostId?.()),
            effFull: n?.getEffectiveHostId?.() ?? null,
            me: short(n?.socket?.id), meFull: n?.socket?.id ?? null,
            seenAgo: n?._hostStateSeenAt ? Date.now() - n._hostStateSeenAt : null,
            failoverAgo: n?._failoverAt ? Date.now() - n._failoverAt : null };
        })));
      settleDetail = roles.map((r, j) => `${'ABC'[j]}[me=${r.me} stamp=${r.stamp}`
        + ` eff=${r.eff} host=${r.isHost ? 1 : 0} others=${r.others}`
        + ` seenAgo=${r.seenAgo ?? '-'} failoverAgo=${r.failoverAgo ?? '-'}]`)
        .join(' ') + (slept ? ' (guests asleep)' : '');
      const hosts = roles.filter((r) => r.isHost);
      // Effective-host agreement across all three, not just one
      // isHost: a guest whose own view still holds the failover
      // host drops the real host's plate snapshots (observed:
      // settle passed, third client's plate stayed off).
      const settled = roles.every((r) => r.connected && r.others >= 2)
        && hosts.length === 1
        && roles.every((r) => r.effFull && r.effFull === hosts[0].meFull);
      if (settled) {
        const idx = roles.findIndex((r) => r.isHost);
        if (stableHost === idx) stableCount++;
        else { stableHost = idx; stableCount = 1; }
        if (stableCount >= 3 && slept) {
          // Converged under load-shed; wake and re-prove awake.
          await Promise.all([A, B, C].map((c) => setLoop(c, true)));
          slept = false;
          stableHost = null; stableCount = 0;
          sleepAfter = Date.now() + 25000;
          console.log('mp-test: three-client election converged, guests woken');
        } else if (stableCount >= 3) {
          host3 = [A, B, C][idx];
          guests3 = [A, B, C].filter((_, j) => j !== idx);
          break;
        }
      } else {
        stableHost = null; stableCount = 0;
        if (!slept && Date.now() >= sleepAfter) {
          const stampIdx = roles.findIndex((r) => r.meFull
            && r.meFull === roles[0].stampFull);
          if (stampIdx >= 0) {
            await Promise.all([A, B, C]
              .filter((_, j) => j !== stampIdx)
              .map((c) => setLoop(c, false)));
            slept = true;
            console.log(`mp-test: three-client settle load-shed, `
              + `stamp host=${'ABC'[stampIdx]} awake, guests asleep`);
          } else {
            sleepAfter = Date.now() + 5000;
          }
        }
      }
      if (polls % 20 === 0) {
        console.log(`mp-test: three-client settle waiting (${polls} polls) ${settleDetail}`);
      }
      if (!slept && polls % 10 === 0) {
        await Promise.all([pin(A, 700, 780), pin(B, 760, 780), pin(C, 820, 780)]);
      }
      await sleep(500);
    }
    // Never leave a loop asleep for the plate phase / teardown.
    await Promise.all([A, B, C].map((c) => setLoop(c, true)));
  }
  check('three clients settle with one host', !!host3,
    host3 ? `host=${host3.label}` : `no single host: ${settleDetail}`);
  if (host3) {
    await Promise.all([pin(host3, 700, 780),
      pin(guests3[0], 1100, 760), pin(guests3[1], 1100, 760)]);
    // All three on + door open before the held phase, so it
    // starts converged (the held check itself stays majority-
    // every-sample, per its comment below).
    let bothOn = false;
    let bothDetail = '';
    for (let i = 0; i < 40 && !bothOn; i++) {
      await sleep(500);
      const states = await pinStates(
        rolePositions([700, 780], [1100, 760], [1100, 760]));
      bothDetail = `A/B/C on=${states.map((s) => s.on).join('/')}`
        + ` door=${states.map((s) => s.door).join('/')}`;
      bothOn = states.every((s) => s.on) && states.every((s) => s.door);
    }
    check('two guests on plate: host plate on', bothOn, bothDetail);
    // One guest steps off; the other keeps holding. Assert on a
    // majority of the three clients, not just host3: under
    // three-browser load the host election can failover-flip
    // mid-check, and a stale dual-host's local plate then reads
    // off while the effective host (and the guests applying its
    // snapshot) correctly read on. The old single-hold bug
    // turned the plate off on EVERY client, majority included.
    await pin(guests3[0], 760, 780);
    let held = true;
    let heldDetail = '';
    for (let i = 0; i < 10; i++) {
      await sleep(300);
      // Re-pin every role: holder on the plate, the stepped-off
      // guest and the host clear of it, so gravity/knockback
      // can't quietly change who is holding what mid-assert.
      const states = (await pinStates(
        rolePositions([700, 780], [760, 780], [1100, 760])))
        .map((s) => s.on);
      heldDetail = `A/B/C on=${states.join('/')}`;
      if (states.filter(Boolean).length < 2) held = false;
    }
    check('one guest stepping off keeps plate held by other guest', held,
      heldDetail);
    await pin(guests3[1], 760, 780);
    let allOff = false;
    let allOffDetail = '';
    for (let i = 0; i < 30 && !allOff; i++) {
      await sleep(400);
      const states = await pinStates(
        rolePositions([700, 780], [760, 780], [820, 780]));
      allOffDetail = `A/B/C on=${states.map((s) => s.on).join('/')}`
        + ` door=${states.map((s) => s.door).join('/')}`;
      allOff = states.every((s) => !s.on) && states.every((s) => !s.door);
    }
    check('last guest stepping off closes plate+door on host', allOff,
      allOffDetail);
  }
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
