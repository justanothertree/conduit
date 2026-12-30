// Headless two-client multiplayer test (item 1, 2026-12-09).
// Both clients run the real game in headless Chromium against a
// LOCAL game server (never Evan's): revive F-hold, sword PvP, dark-orb
// position sync, host-only Level1 bat/sun spawns, Swarm Conductor
// summons, Decoy bodies, boss HP sync for bosses 8-13, World 7
// boss15/serpent + boss16/bellcrab + boss17/strider + boss18/spool
// + boss19/cinder, boss20/tick, boss21/gloam, boss22/clapper,
// boss23/mirrorling, boss24/latch constructs sync, and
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
// Milestone B: a twin-bells encounter module + wired door in
// the far east of the arena map (clear of every earlier
// teleport) for the custom-map module guest-parity section.
{
  const objs = arena.layers.find((l) => l.objects).objects;
  const P = (name, type, value) => ({ name, type, value });
  objs.push({
    height: 32, id: 9001, name: 'spawnCoopModule', rotation: 0,
    type: '', visible: true, width: 32, x: 61 * 32, y: 23 * 32,
    properties: [
      P('module', 'string', 'twinBells'),
      P('link', 'string', 'mpmod'),
      P('width', 'int', 20), P('height', 'int', 10)],
  }, {
    height: 32, id: 9002, name: 'spawnDoor', rotation: 0,
    type: '', visible: true, width: 32, x: 70 * 32, y: 27 * 32,
    properties: [
      P('link', 'string', 'mpmod'), P('height', 'int', 4)],
  });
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

// Poll a page-side predicate until true or timeout. Windows
// are generous (20s): they only cost time on the failure
// path, and under headless load spikes the host broadcast
// can starve for seconds while sync itself is fine — a
// short window flakes on starvation, not on the assertion.
async function waitFor(c, fn, arg, timeout = 20000) {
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
  for (let i = 0; i < 16; i++) {
    await sleep(200);
    // Parallel probes (settle precedent): the orb moves 200px/s,
    // so sequential evaluates under load sample it hundreds of
    // ms apart and invent ~100px of apparent tracking error
    // (observed median 148px vs the 140px bound).
    const [owner, ghost] = await Promise.all([
      ev(A, 'EditorLevel', () => {
        const s = window.__conduitGame.scene.getScene('EditorLevel');
        const o = s.player.leftWeapon?.projectile;
        return o?.active ? { x: o.x, y: o.y, s: o.scaleX } : null;
      }),
      ev(B, 'EditorLevel', () => {
        const s = window.__conduitGame.scene.getScene('EditorLevel');
        const g = Object.values(s.network.otherPlayers)[0];
        const o = g?._darkOrbFx;
        return o?.active ? { x: o.x, y: o.y, s: o.scaleX } : null;
      }),
    ]);
    if (owner && ghost) {
      orbSamples.push(Math.hypot(owner.x - ghost.x, owner.y - ghost.y));
    }
  }
  orbSamples.sort((x, y) => x - y);
  const median = orbSamples.length ? orbSamples[Math.floor(orbSamples.length / 2)] : Infinity;
  check('ghost orb tracks owner orb', orbSamples.length >= 3 && median < 140,
    `${orbSamples.length} samples, median ${Math.round(median)}px`);

  // ---------- Pillar 1 weapons: guest sees charge/beam/chakram ----------
  console.log('mp-test: prism lance + chakram guest visibility');
  await teleport(A, 900, 780); await teleport(B, 1500, 780);
  await sleep(1000);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.equipWeapon('prismlance', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 600, y: s.player.y - 10 }) });
  });
  const guestCharge = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return (g?._prismChargeSeen?.c ?? 0) > 0;
  }, null, 20000);
  check('guest sees prism lance charge', guestCharge);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.leftWeapon?.release();
  });
  const guestBeam = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return (g?._prismBeamSeen?.beams ?? 0) >= 1;
  }, null, 20000);
  check('guest sees prism lance beam', guestBeam);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.equipWeapon('chakram', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 600, y: s.player.y - 10 }) });
  });
  const guestChakram = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._chakramSeen
      && s.weaponGroup.getChildren()
        .some((o) => o.visualOnly && o.active
          && (o.phase === 'out' || o.phase === 'return'));
  }, null, 20000);
  check('guest sees returning chakram flight', guestChakram);
  const guestChakramReturn = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    return s.weaponGroup.getChildren()
      .some((o) => o.visualOnly && o.phase === 'return');
  }, null, 20000);
  check('guest chakram turns for home (return pass)', guestChakramReturn);

  // ---------- Pillar 2: voltaic coil guest visibility ----------
  // A plants an anchor on a spawned cinder; B must see the bolt,
  // the anchor marker, an arc tick, a pulse (A's other slot hits
  // the anchored cinder), and the expiry as separate events.
  console.log('mp-test: voltaic coil anchor/arc/pulse/expire');
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const c1 = s.spawnManager.spawnCinder(s.player.x + 150, s.player.y);
    c1.health = 9999; c1.body.setSize(140, 160);
    const c2 = s.spawnManager.spawnCinder(s.player.x + 260, s.player.y);
    c2.health = 9999; c2.body.setSize(140, 160);
    s._mpCoilDummies = [c1, c2];
    const pin = () => {
      c1.setPosition(s.player.x + 150, s.player.y); c1.setVelocity(0, 0);
      c2.setPosition(s.player.x + 260, s.player.y); c2.setVelocity(0, 0);
    };
    s._mpCoilPin = pin;
    s.events.on('update', pin);
    const w = s.player.equipWeapon('voltaiccoil', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 600, y: s.player.y - 10 }) });
  });
  const guestCoilBolt = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._coilSeen;
  }, null, 20000);
  check('guest sees voltaic coil bolt', guestCoilBolt);
  // Bolt flight lags under swiftshader and a wall/ledge can eat
  // a throw: retry the plant (bounded) until A holds an anchor.
  let ownerAnchor = false;
  for (let attempt = 0; attempt < 4 && !ownerAnchor; attempt++) {
    ownerAnchor = await waitFor(A, () => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      return (s._voltaicAnchors?.size ?? 0) >= 1;
    }, null, 6000);
    if (!ownerAnchor) {
      await ev(A, 'EditorLevel', () => {
        const s = window.__conduitGame.scene.getScene('EditorLevel');
        const w = s.player.leftWeapon;
        if (w?.canFire()) {
          w.fire({ positionToCamera: () => ({ x: s.player.x + 600, y: s.player.y - 10 }) });
        }
      });
    }
  }
  const coilDiag = await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const [c1, c2] = s._mpCoilDummies ?? [];
    return `anchors ${s._voltaicAnchors?.size ?? 0}`
      + ` c1 ${c1?.health} c2 ${c2?.health}`
      + ` player ${Math.round(s.player.x)},${Math.round(s.player.y)}`
      + ` c1pos ${Math.round(c1?.x)},${Math.round(c1?.y)}`;
  });
  const guestAnchor = ownerAnchor && await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._coilAnchorSeen && (g._coilAnchors?.size ?? 0) >= 1;
  }, null, 20000);
  check('guest sees coil anchor marker', guestAnchor, coilDiag);
  const guestArc = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return (g?._coilArcSeen?.targets ?? 0) >= 1;
  }, null, 20000);
  check('guest sees coil arc to pack mate', guestArc);
  // Pulse: A's sword slot strikes the anchored cinder.
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const [c1] = s._mpCoilDummies;
    c1.TakeDamage(0, 0, 1, 0, false, true, 'sword');
  });
  const guestPulse = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._coilPulseSeen;
  }, null, 20000);
  check('guest sees coil pulse', guestPulse);
  // Expiry split: shorten A's anchor; B gets voltaicExpire.
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    for (const a of s._voltaicAnchors?.values() ?? []) {
      a.expiresAt = s.time.now + 150;
    }
  });
  const guestExpire = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._coilExpireSeen && (g._coilAnchors?.size ?? 0) === 0;
  }, null, 20000);
  check('guest sees coil anchor expiry', guestExpire);

  // ---------- Pillar 2: echo mortar guest visibility ----------
  console.log('mp-test: echo mortar shell/boom');
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.equipWeapon('echomortar', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 600, y: s.player.y - 10 }) });
  });
  const guestShell = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._mortarSeen;
  }, null, 20000);
  check('guest sees echo mortar shell', guestShell);
  const guestBoom = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return (g?._mortarBoomSeen?.rings ?? 0) >= 2;
  }, null, 12000);
  check('guest sees echo mortar detonation rings', guestBoom);
  // ---------- Milestone 2: scatter cone + snare guest sync ----------
  console.log('mp-test: cinder scatter / snare bloom');
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.equipWeapon('cinderscatter', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 600, y: s.player.y - 10 }) });
  });
  const guestScatter = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return (g?._scatterSeen?.pellets ?? 0) >= 6;
  }, null, 20000);
  check('guest sees cinder scatter cone', guestScatter);
  // Snare: A plants at its own feet with a pinned cinder in
  // the ring; B must see the plant, then the bloom packet.
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const c = s.spawnManager.spawnCinder(s.player.x + 40, s.player.y);
    c.health = 9999; c.body.setSize(140, 160);
    s._mpSnareDummy = c;
    const pin = () => {
      c.setPosition(s.player.x + 40, s.player.y);
      c.setVelocity(0, 0);
    };
    s._mpSnarePin = pin;
    s.events.on('update', pin);
    const w = s.player.equipWeapon('snarebloom', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 40, y: s.player.y - 10 }) });
  });
  const guestSnare = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._snareSeen && (g._snareBlooms?.size ?? 0) >= 1;
  }, null, 20000);
  check('guest sees snare bloom plant', guestSnare);
  const guestSnareBloom = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._snareBloomSeen
      && (g._snareBlooms?.size ?? 0) === 0;
  }, null, 20000);
  check('guest sees snare bloom detonation', guestSnareBloom);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    if (s._mpSnarePin) s.events.off('update', s._mpSnarePin);
    if (s._mpSnareDummy) {
      s._mpSnareDummy.deactivate();
      s.spawnManager.netEnemies.delete(s._mpSnareDummy.netId);
    }
    s._mpSnareDummy = null; s._mpSnarePin = null;
  });
  // ---------- Milestone D: gale fan + moon halo sync ----------
  console.log('mp-test: gale fan / moon halo');
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.equipWeapon('galefan', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 600, y: s.player.y - 10 }) });
  });
  const guestGale = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._galeSeen && !!g._galeFx;
  }, null, 20000);
  check('guest sees gale fan cone stream', guestGale);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.player.leftWeapon?.release?.();
    const w = s.player.equipWeapon('moonhalo', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 600, y: s.player.y - 10 }) });
    w.release();
  });
  const guestHalo = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return (g?._haloSeen?.moons ?? 0) >= 2 && !!g._haloFx;
  }, null, 20000);
  check('guest sees moon halo orbit', guestHalo);
  // Fix 9: sender normalizes angle to [0, 2π) — a halo that
  // has orbited past the server's ±100 clamp still tracks.
  // Record the angle as RECEIVED (the ghost fx then orbits
  // it forward locally, so polling fx.angle races the tick).
  await ev(B, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    window.__haloAngles = [];
    const orig = g.ghostMoonHalo.bind(g);
    g.ghostMoonHalo = (data) => {
      window.__haloAngles.push(data.angle);
      return orig(data);
    };
  });
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.leftWeapon;
    w.angle = Math.PI * 2 * 20 + 1.25;
    w.expiresAt = s.time.now + 60000;
    w._emitState();
  });
  const haloAngle = await waitFor(B, () =>
    (window.__haloAngles ?? []).some((a) =>
      Number.isFinite(a) && a >= 0 && a < Math.PI * 2
      && Math.abs(a - 1.25) < 0.01), null, 10000);
  check('moon halo angle sent normalized [0, 2π)', haloAngle);
  const guestGaleEnd = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._galeEndSeen && !g._galeFx;
  }, null, 12000);
  check('guest gale cone ends on release', guestGaleEnd);
  // ---------- Milestone C: lantern sentry + starling sync ----
  console.log('mp-test: lantern sentry / starling volley');
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const c = s.spawnManager.spawnCinder(s.player.x + 120, s.player.y);
    c.health = 9999; c.body.setSize(140, 160);
    s._mpSentryDummy = c;
    const pin = () => {
      c.setPosition(s.player.x + 120, s.player.y);
      c.setVelocity(0, 0);
    };
    s._mpSentryPin = pin;
    s.events.on('update', pin);
    const w = s.player.equipWeapon('lanternsentry', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 60, y: s.player.y - 10 }) });
    w.release();
  });
  const guestSentry = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._sentrySeen && !!g._sentryFx;
  }, null, 20000);
  check('guest sees lantern sentry plant', guestSentry);
  const guestSentryShot = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._sentryShotSeen;
  }, null, 20000);
  check('guest sees lantern sentry bolt', guestSentryShot);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.equipWeapon('starlingvolley', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 120, y: s.player.y - 10 }) });
    s._mpStarling = w;
  });
  const guestStarling = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return (g?._starlingSeen?.marks ?? 0) >= 1;
  }, null, 20000);
  check('guest sees starling lock marks', guestStarling);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s._mpStarling?.release();
  });
  const guestVolley = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return (g?._starlingVolleySeen?.shards ?? 0) >= 1;
  }, null, 20000);
  check('guest sees starling volley shards', guestVolley);
  // Dec 29: chime bell + spool thread sync.
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const w = s.player.equipWeapon('chimebell', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 60, y: s.player.y - 10 }) });
    w.release();
  });
  const guestChime = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._chimeSeen;
  }, null, 20000);
  check('guest sees chime bell ring', guestChime);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const c = s.spawnManager.spawnCinder(s.player.x + 120, s.player.y);
    c.health = 9999;
    s._mpSpoolDummy = c;
    const w = s.player.equipWeapon('spoolthread', 0);
    w.fire({ positionToCamera: () => ({ x: s.player.x + 120, y: s.player.y - 10 }) });
    s._mpSpool = w;
  });
  const guestSpool = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return !!g?._spoolSeen;
  }, null, 20000);
  check('guest sees spool thread', guestSpool);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s._mpSpool?.release();
    if (s._mpSpoolDummy) {
      s._mpSpoolDummy.deactivate();
      s.spawnManager.netEnemies.delete(s._mpSpoolDummy.netId);
    }
  });
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    if (s._mpSentryPin) s.events.off('update', s._mpSentryPin);
    if (s._mpSentryDummy) {
      s._mpSentryDummy.deactivate();
      s.spawnManager.netEnemies.delete(s._mpSentryDummy.netId);
    }
    s._mpSentryDummy = null; s._mpSentryPin = null;
    s._mpStarling = null;
  });
  // Milestone A fix 10: forged new-weapon attack payloads
  // are validated/clamped by the server and remote snares
  // are capped per ghost. A spams 8 snare plants with
  // absurd radius/position; B must hold at most 4, clamped.
  console.log('mp-test: forged attack payload clamps');
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    for (let i = 0; i < 8; i++) {
      s.network.socket.emit('attackRequest', {
        kind: 'snarebloom', snareId: 9000 + i,
        x: 999999, y: -999999, radius: 99999,
        triggerRadius: 99999, junk: 'x'.repeat(5000),
      });
    }
    // Bad expire reason: server drops it, snares stay.
    s.network.socket.emit('attackRequest', {
      kind: 'snarebloomExpire', snareId: 9007, reason: 'evil',
    });
  });
  const forgedCapped = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return g?._snareSeen?.id === 9007
      && (g._snareBlooms?.size ?? 99) <= 4
      && [...(g._snareBlooms?.values() ?? [])]
        .every((e) => e.radius <= 260 && e.x <= 20000);
  }, null, 20000);
  check('forged snare packets clamped + capped per ghost',
    forgedCapped);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    for (let i = 0; i < 8; i++) {
      s.network.socket.emit('attackRequest', {
        kind: 'snarebloomExpire', snareId: 9000 + i,
        reason: 'expired',
      });
    }
  });
  // Forged Gale/Halo payloads: server clamps range/heat/
  // radius/moons/duration; bad halo expire reason dropped.
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.network.socket.emit('attackRequest', {
      kind: 'galefan', start: { x: 999999, y: 0 },
      direction: { x: 99999, y: 0 }, heat: 99999,
      range: 99999, halfAngle: 99, junk: 'x'.repeat(5000),
    });
    s.network.socket.emit('attackRequest', {
      kind: 'moonhalo', haloId: 9100, angle: 99999,
      radius: 99999, moons: 99, durMs: 999999,
    });
    s.network.socket.emit('attackRequest', {
      kind: 'moonhaloExpire', haloId: 9100, reason: 'evil',
    });
  });
  const forgedGaleHalo = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return g?._galeSeen?.heat <= 100
      && g?._haloSeen?.id === 9100
      && g._haloSeen.radius <= 260
      && g._haloSeen.moons <= 4
      && !!g._haloFx;
  }, null, 20000);
  check('forged gale/halo packets clamped by server',
    forgedGaleHalo);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.network.socket.emit('attackRequest', {
      kind: 'moonhaloExpire', haloId: 9100, reason: 'expired',
    });
    s.network.socket.emit('attackRequest', {
      kind: 'galefanEnd', overheated: false,
    });
  });
  // Forged Sentry/Starling payloads: server clamps position/
  // radius/duration and caps marks/shards at 5; bad sentry
  // expire reason dropped.
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.network.socket.emit('attackRequest', {
      kind: 'lanternsentry', sentryId: 9200,
      x: 999999, y: -999999, radius: 99999, durMs: 999999,
      junk: 'x'.repeat(5000),
    });
    s.network.socket.emit('attackRequest', {
      kind: 'lanternsentryExpire', sentryId: 9200,
      reason: 'evil',
    });
    const pts = Array.from({ length: 9 }, (_, i) => ({
      x: 999999 - i, y: -999999 }));
    s.network.socket.emit('attackRequest', {
      kind: 'starlingLock', marks: pts, junk: 'x'.repeat(5000),
    });
    s.network.socket.emit('attackRequest', {
      kind: 'starlingVolley',
      shards: pts.map((to) => ({ from: { x: 999999, y: 0 }, to })),
    });
  });
  const forgedSentryStarling = await waitFor(B, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const g = Object.values(s.network.otherPlayers)[0];
    return g?._sentrySeen?.id === 9200
      && g._sentrySeen.radius <= 520
      && !!g._sentryFx
      && (g._starlingSeen?.marks ?? 99) <= 5
      && (g._starlingVolleySeen?.shards ?? 99) <= 5;
  }, null, 20000);
  check('forged sentry/starling packets clamped by server',
    forgedSentryStarling);
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.network.socket.emit('attackRequest', {
      kind: 'lanternsentryExpire', sentryId: 9200,
      reason: 'expired',
    });
  });
  // Fix 10: server caps module snapshot rows at 4/packet;
  // other puzzle rows keep their limit. Host forges a state
  // packet with 10 module rows + 10 switch rows; the guest
  // must receive <=4 module rows and all 10 switches.
  console.log('mp-test: module snapshot packet cap');
  {
    const aHost = await ev(A, 'EditorLevel', () =>
      window.__conduitGame.scene.getScene('EditorLevel')
        .network.isHost());
    const capHost = aHost ? A : B;
    const capGuest = aHost ? B : A;
    await ev(capGuest, 'EditorLevel', () => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      window.__capRows = null;
      s.network.socket.on('enemyStateUpdate', (d) => {
        const rows = d?.puzzle ?? [];
        if (rows.some((r) => r.id === 'switch:777:0')) {
          window.__capRows = rows;
        }
      });
    });
    let capSeen = false;
    for (let i = 0; i < 8 && !capSeen; i++) {
      await ev(capHost, 'EditorLevel', () => {
        const s = window.__conduitGame.scene.getScene('EditorLevel');
        const puzzle = [];
        for (let k = 0; k < 10; k++) {
          puzzle.push({ id: `module:${700 + k}:0`, kind: 'module',
            state: 1, m: { key: 'twinBells' } });
        }
        for (let k = 0; k < 10; k++) {
          puzzle.push({ id: `switch:${777 + k}:0`, kind: 'switch',
            state: 1 });
        }
        s.network.socket.emit('enemyStateRequest', {
          sceneKey: 'EditorLevel', enemies: [], puzzle,
        });
      });
      capSeen = await waitFor(capGuest, () =>
        !!window.__capRows, null, 3000);
    }
    const capRows = await ev(capGuest, 'EditorLevel', () =>
      window.__capRows);
    check('module rows capped at 4/packet, switches keep limit',
      capSeen
        && capRows.filter((r) => r.kind === 'module').length <= 4
        && capRows.filter((r) => r.kind === 'switch').length === 10,
      JSON.stringify(capRows?.map((r) => r.kind)));
  }
  await ev(A, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    if (s._mpCoilPin) s.events.off('update', s._mpCoilPin);
    for (const c of s._mpCoilDummies ?? []) {
      c.deactivate();
      s.spawnManager.netEnemies.delete(c.netId);
    }
    s._mpCoilDummies = null; s._mpCoilPin = null;
  });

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
    }, spawned.netId, 20000);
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
    }, [spawned.netId, dmg.after], 20000);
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
    }, spawned.netId, 20000);
    check(`${type} death syncs to guest`, deathSync);
    await sleep(1000);
  }


  // ---------- Guest telegraph mirror (Pillar 5) ----------
  // The turret family's yellow windup was host-local: guests
  // saw no warning before the shot. The 'tele' wire boolean
  // must mirror windingUp onto the guest puppet (flash + ring).
  console.log('mp-test: turret telegraph guest mirror');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const p = window.__conduitGame.scene.getScene('EditorLevel').player;
      p.alive = true; p.downed = false; p.health = p.healthMax; p.iFrame = true;
    });
  }
  // Latch in-page: the windup is 350ms, test polling is 200ms.
  await ev(guest, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    window.__sawGuestTele = false;
    const tick = () => {
      for (const e of s.spawnManager.netEnemies.values()) {
        if (e.netType === 'turret' && e.isRemote && e.windingUp) {
          window.__sawGuestTele = true;
        }
      }
    };
    s.events.on('update', tick);
    window.__guestTeleTick = tick;
  });
  const turretSpawn = await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const t = s.spawnManager.spawnTurret(1200, 700);
    return t ? { netId: t.netId } : null;
  });
  check('turret spawns on host', !!turretSpawn);
  // Poll with periodic re-pin: under load the host can drift
  // out of turret range/LOS (or the election flip) and the
  // windup simply never happens inside a fixed window.
  let guestTele = false;
  for (let i = 0; i < 10 && !guestTele; i++) {
    guestTele = await waitFor(guest,
      () => window.__sawGuestTele === true, null, 2500);
    if (!guestTele) {
      await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
    }
  }
  check('guest sees turret telegraph (tele wire mirror)', guestTele);
  await ev(host, 'EditorLevel', (netId) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.spawnManager.netEnemies.get(netId)?.die(s.player);
  }, turretSpawn?.netId);
  await sleep(1000);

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
  }, [w7spawn.bossId, w7spawn.serpentId], 20000);
  check('boss15 + serpent puppets appear on guest', w7puppets);
  // Host player on the serpent's level triggers its windup; the
  // boss intro (players in arena) starts tide telegraphs. Poll the
  // guest puppets for the constructs rows landing.
  await teleport(host, 900, 780);
  let guestTideRow = false;
  let guestWindup = false;
  for (let i = 0; i < 120 && !(guestTideRow && guestWindup); i++) {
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
  }, [w8spawn.bossId, w8spawn.crabId], 20000);
  check('boss16 + bellcrab puppets appear on guest', w8puppets);
  await teleport(host, 900, 780);
  let guestColumnRow = false;
  let guestCrabWindup = false;
  for (let i = 0; i < 120 && !(guestColumnRow && guestCrabWindup); i++) {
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
    let prevSample = null;
    try {
      await new Promise((resolve) => {
        const wallStart = Date.now();
        const sample = () => {
          const elapsed = s.time.now - t0;
          const bossDrawn = elapsed <= margins[0]
            && (boss.colG?.commandBuffer?.length ?? 0) > 0;
          const crabDrawn = elapsed <= margins[1] && crab.remoteWindup
            && (crab.teleG?.commandBuffer?.length ?? 0) > 0;
          if (bossDrawn) lastDrawn.boss = Math.round(elapsed);
          if (crabDrawn) lastDrawn.crab = Math.round(elapsed);
          // Frame-step straddle (load flake 2026-12-27: last
          // drawn +1117ms, expiry +1500ms): one postupdate step
          // jumped scene time past the whole window, so no
          // sample could observe the telegraph at/after 1150ms.
          // Drawn at the previous sample + correct expiry
          // margin (asserted below) + a gap covering the mark
          // proves it held; no sample showed it clear early.
          if (prevSample?.bossDrawn && prevSample.elapsed < 1150
            && elapsed >= 1150) {
            lastDrawn.boss = Math.max(lastDrawn.boss, 1150);
          }
          if (prevSample?.crabDrawn && prevSample.elapsed < 800
            && elapsed >= 800) {
            lastDrawn.crab = Math.max(lastDrawn.crab, 800);
          }
          prevSample = { elapsed, bossDrawn, crabDrawn };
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
  }, [w9spawn.bossId, w9spawn.striderId], 20000);
  check('boss17 + strider puppets appear on guest', w9puppets);
  await teleport(host, 900, 780);
  let guestMoonRow = false;
  let guestStriderWindup = false;
  for (let i = 0; i < 120 && !(guestMoonRow && guestStriderWindup); i++) {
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
    // Orbit-centre regression: park the puppet at floor height
    // (eclipse/roar pose) — the dashed orbit must stay centred
    // on the arena centre, not sink with the sprite.
    boss.setPosition(boss.centreX(), boss.groundTop - 92);
    boss.prevPos.set(boss.x, boss.y);
    boss.targetPos.set(boss.x, boss.y);
    boss.drawOrbs([{ x: 1100, y: 620 }, { x: 1300, y: 620 }], true);
    boss._orbitCentreOk = !!boss.lastOrbitCentre
      && Math.abs(boss.lastOrbitCentre.x - boss.centreX()) < 1
      && Math.abs(boss.lastOrbitCentre.y - boss.centreY()) < 1
      && Math.abs(boss.lastOrbitCentre.y - boss.y) > 50;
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
    return { margins, lastDrawn, orbitCentreOk: !!boss._orbitCentreOk };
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
  check('guest Orrery orbit centred on arena, not floor-parked puppet',
    w9Hold.orbitCentreOk);

  await ev(host, 'EditorLevel', ([b, sd]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.spawnManager.netEnemies.get(b)?.deactivate?.();
    s.spawnManager.netEnemies.get(sd)?.deactivate?.();
  }, [w9spawn.bossId, w9spawn.striderId]);
  await sleep(1000);

  // ---------- World 10 constructs: boss18 threads + spool ----------
  // Same channel: guest puppets must receive the thread endpoint
  // pairs and the spool thread pair, or guests get snapped by
  // invisible threads.
  console.log('mp-test: boss18 + spool constructs');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const p = window.__conduitGame.scene.getScene('EditorLevel').player;
      p.alive = true; p.downed = false; p.health = p.healthMax; p.iFrame = true;
    });
  }
  const w10spawn = await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.spawnBoss18(1200, 620);
    const spool = s.spawnManager.spawnSpool(1150, 780);
    return { bossId: boss?.netId, spoolId: spool?.netId };
  });
  check('boss18 + spool spawn on host', !!w10spawn.bossId && !!w10spawn.spoolId);
  const w10puppets = await waitFor(guest, ([b, sp]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.netEnemies.get(b);
    const spool = s.spawnManager.netEnemies.get(sp);
    return !!boss?.isRemote && !!spool?.isRemote;
  }, [w10spawn.bossId, w10spawn.spoolId], 20000);
  check('boss18 + spool puppets appear on guest', w10puppets);
  await teleport(host, 900, 780);
  let guestThreadRow = false;
  let guestSpoolThread = false;
  for (let i = 0; i < 120 && !(guestThreadRow && guestSpoolThread); i++) {
    await sleep(300);
    const st = await ev(guest, 'EditorLevel', ([b, sp]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(b);
      const spool = s.spawnManager.netEnemies.get(sp);
      return {
        threads: (boss?.remoteRows ?? []).length >= 4,
        spool: !!spool?.remoteThread,
      };
    }, [w10spawn.bossId, w10spawn.spoolId]);
    guestThreadRow = guestThreadRow || st.threads;
    guestSpoolThread = guestSpoolThread || st.spool;
    await teleport(host, 900, 780);
  }
  check('boss18 thread constructs reach guest', guestThreadRow);
  check('spool thread constructs reach guest', guestSpoolThread);

  // Guest expiry split: one telegraph sync holds the full
  // 1100ms (boss18) / 900ms (spool) window; live snap rows
  // expire at duration+200ms (700 / 550), not the telegraph
  // expiry, so a dropped end packet leaves no phantom thread.
  const w10Expiry = await ev(guest, 'EditorLevel', async () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const sm = s.spawnManager;
    const boss = sm.spawnRemote('boss18', 1200, 620, 500, 'boss18:expiry-test');
    const spool = sm.spawnRemote('spool', 1150, 780, 24, 'spool:expiry-test');
    const puppets = [boss, spool];
    for (const e of puppets) e._netLastSeen = s.time.now + 60000;
    s.player.health = 999; s.player.iFrame = true;
    const pair = (state) => [[1000, 500, 64, state], [1400, 800, 64, state],
      [1000, 800, 64, state], [1400, 500, 64, state]];
    try {
      boss.syncRemoteConstructs(pair(0));
      spool.syncRemoteConstructs([[1150, 780, 64, 1], [900, 780, 64, 1]]);
      const t0 = s.time.now;
      const teleMargins = [Math.round(boss.remoteTeleUntil - t0),
        Math.round(spool.remoteTeleUntil - t0)];
      boss.syncRemoteConstructs(pair(1));
      spool.syncRemoteConstructs([[1150, 780, 64, 2], [900, 780, 64, 2]]);
      const liveMargins = [Math.round(boss.remoteLiveUntil - s.time.now),
        Math.round(spool.remoteLiveUntil - s.time.now)];
      // Identical refresh must not extend live expiry.
      const liveUntil0 = boss.remoteLiveUntil;
      boss.syncRemoteConstructs(pair(1));
      const refreshHeld = boss.remoteLiveUntil === liveUntil0;
      return { teleMargins, liveMargins, refreshHeld };
    } finally {
      for (const e of puppets) {
        e.deactivate?.();
        sm.netEnemies.delete(e.netId);
      }
    }
  });
  check('guest boss18 telegraph expiry covers 1100ms window',
    w10Expiry.teleMargins[0] >= 1500, `+${w10Expiry.teleMargins[0]}ms`);
  check('guest spool telegraph expiry covers 900ms windup',
    w10Expiry.teleMargins[1] >= 1300, `+${w10Expiry.teleMargins[1]}ms`);
  check('guest boss18 live expiry is snap+200 (700ms), not telegraph',
    w10Expiry.liveMargins[0] >= 600 && w10Expiry.liveMargins[0] <= 800,
    `+${w10Expiry.liveMargins[0]}ms`);
  check('guest spool live expiry is snap+200 (550ms), not telegraph',
    w10Expiry.liveMargins[1] >= 450 && w10Expiry.liveMargins[1] <= 650,
    `+${w10Expiry.liveMargins[1]}ms`);
  check('identical live refresh does not extend boss18 expiry',
    w10Expiry.refreshHeld);

  await ev(host, 'EditorLevel', ([b, sp]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.spawnManager.netEnemies.get(b)?.deactivate?.();
    s.spawnManager.netEnemies.get(sp)?.deactivate?.();
  }, [w10spawn.bossId, w10spawn.spoolId]);
  await sleep(1000);

  // ---------- Glasswright constructs: boss19 rings + cinder ----------
  // Same channel: guest puppets must receive the ring rows and
  // the cinder ring row, or guests get ignited by invisible
  // bands. Ring rows carry their centre explicitly.
  console.log('mp-test: boss19 + cinder constructs');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const p = window.__conduitGame.scene.getScene('EditorLevel').player;
      p.alive = true; p.downed = false; p.health = p.healthMax; p.iFrame = true;
    });
  }
  const w11spawn = await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.spawnBoss19(1200, 620);
    const cinder = s.spawnManager.spawnCinder(1150, 780);
    return { bossId: boss?.netId, cinderId: cinder?.netId };
  });
  check('boss19 + cinder spawn on host', !!w11spawn.bossId && !!w11spawn.cinderId);
  const w11puppets = await waitFor(guest, ([b, ci]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.netEnemies.get(b);
    const cinder = s.spawnManager.netEnemies.get(ci);
    return !!boss?.isRemote && !!cinder?.isRemote;
  }, [w11spawn.bossId, w11spawn.cinderId], 45000);
  // 45s: puppet broadcast starved under swiftshader load in
  // Milestone E run 2 (passed run 1); extra wait only costs
  // on the failure path, assertion unchanged.
  check('boss19 + cinder puppets appear on guest', w11puppets);
  await teleport(host, 900, 780);
  let guestRingRow = false;
  let guestCinderRing = false;
  // 240 polls: the cinder ring cycle can starve under
  // headless load (observed Milestone D run 3 FAIL after
  // passing run 1); extra polls only cost on failure path.
  for (let i = 0; i < 240 && !(guestRingRow && guestCinderRing); i++) {
    await sleep(300);
    const st = await ev(guest, 'EditorLevel', ([b, ci]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(b);
      const cinder = s.spawnManager.netEnemies.get(ci);
      return {
        rings: (boss?.remoteRows ?? []).length >= 1,
        cinder: !!cinder?.remoteRing,
      };
    }, [w11spawn.bossId, w11spawn.cinderId]);
    guestRingRow = guestRingRow || st.rings;
    guestCinderRing = guestCinderRing || st.cinder;
    await teleport(host, 900, 780);
  }
  check('boss19 ring constructs reach guest', guestRingRow);
  check('cinder ring constructs reach guest', guestCinderRing);

  // Guest expiry split + explicit ring centre: one telegraph
  // sync holds the full 1100ms (boss19) / 850ms (cinder)
  // window; live rows expire at duration+200ms (800 / 650),
  // not the telegraph expiry; and the guest ring is centred on
  // the row centre, not the floor-parked puppet sprite.
  const w11Expiry = await ev(guest, 'EditorLevel', async () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const sm = s.spawnManager;
    const boss = sm.spawnRemote('boss19', 1200, 620, 520, 'boss19:expiry-test');
    const cinder = sm.spawnRemote('cinder', 1150, 780, 22, 'cinder:expiry-test');
    const puppets = [boss, cinder];
    for (const e of puppets) e._netLastSeen = s.time.now + 60000;
    s.player.health = 999; s.player.iFrame = true;
    try {
      boss.setPosition(boss.centreX(), boss.groundTop - 92);
      boss.prevPos.set(boss.x, boss.y);
      boss.targetPos.set(boss.x, boss.y);
      boss.syncRemoteConstructs([[1200, 620, 297, 0]]);
      boss.tickRemoteConstructs();
      // Edge strips record all four directions (bottom for
      // short landscape) and whether they are telegraph-styled.
      const edgeTeleOk = !!boss.lastEdge
        && typeof boss.lastEdge.bottom === 'boolean'
        && boss.lastEdge.telegraph === true;
      const centreOk = !!boss.lastRingCentre
        && boss.lastRingCentre.x === 1200
        && boss.lastRingCentre.y === 620
        && Math.abs(boss.lastRingCentre.y - boss.y) > 50;
      cinder.syncRemoteConstructs([[1150, 780, 340, 1]]);
      const t0 = s.time.now;
      const teleMargins = [Math.round(boss.remoteTeleUntil - t0),
        Math.round(cinder.remoteTeleUntil - t0)];
      boss.syncRemoteConstructs([[1200, 620, 297, 1]]);
      cinder.syncRemoteConstructs([[1150, 780, 340, 2]]);
      const liveMargins = [Math.round(boss.remoteLiveUntil - s.time.now),
        Math.round(cinder.remoteLiveUntil - s.time.now)];
      const liveUntil0 = boss.remoteLiveUntil;
      boss.syncRemoteConstructs([[1200, 620, 297, 1]]);
      const refreshHeld = boss.remoteLiveUntil === liveUntil0;
      boss.tickRemoteConstructs();
      const edgeLiveOk = !!boss.lastEdge
        && boss.lastEdge.telegraph === false;
      // Guest cinder judge with clear LOS: band centred on the
      // player stamps the hurt clock (wall-cover case is in
      // smoke, against the arena divider).
      cinder._ringHurtAt = 0;
      cinder.judgeRing({ x: s.player.x - 170, y: s.player.y });
      const cinderJudgeOk = cinder._ringHurtAt > 0;
      return { teleMargins, liveMargins, refreshHeld, centreOk,
        edgeTeleOk, edgeLiveOk, cinderJudgeOk };
    } finally {
      for (const e of puppets) {
        e.deactivate?.();
        sm.netEnemies.delete(e.netId);
      }
    }
  });
  check('guest boss19 telegraph expiry covers 1100ms window',
    w11Expiry.teleMargins[0] >= 1500, `+${w11Expiry.teleMargins[0]}ms`);
  check('guest cinder telegraph expiry covers 850ms windup',
    w11Expiry.teleMargins[1] >= 1300, `+${w11Expiry.teleMargins[1]}ms`);
  check('guest boss19 live expiry is live+200 (800ms), not telegraph',
    w11Expiry.liveMargins[0] >= 700 && w11Expiry.liveMargins[0] <= 900,
    `+${w11Expiry.liveMargins[0]}ms`);
  check('guest cinder live expiry is ignite+200 (650ms), not telegraph',
    w11Expiry.liveMargins[1] >= 550 && w11Expiry.liveMargins[1] <= 750,
    `+${w11Expiry.liveMargins[1]}ms`);
  check('identical live refresh does not extend boss19 expiry',
    w11Expiry.refreshHeld);
  check('guest Glasswright ring centred on row centre, not puppet',
    w11Expiry.centreOk);
  check('guest Glasswright edge strips track bottom, tele vs live',
    w11Expiry.edgeTeleOk && w11Expiry.edgeLiveOk);
  check('guest cinder ring judges with clear LOS',
    w11Expiry.cinderJudgeOk);

  await ev(host, 'EditorLevel', ([b, ci]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.spawnManager.netEnemies.get(b)?.deactivate?.();
    s.spawnManager.netEnemies.get(ci)?.deactivate?.();
  }, [w11spawn.bossId, w11spawn.cinderId]);
  await sleep(1000);

  // ---------- Clockwright + Lamplighter constructs ----------
  // boss20 hand rows (state bits tele/live, dir, two hands) +
  // tick wedge rows; boss21 pool rows + gloam lane rows. Guests
  // must receive every telegraph or they get hit by invisible
  // hazards; expiry splits tele (long) vs live (duration+200 /
  // refresh-gap for the moving hand).
  console.log('mp-test: boss20 + tick constructs');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const p = window.__conduitGame.scene.getScene('EditorLevel').player;
      p.alive = true; p.downed = false; p.health = p.healthMax; p.iFrame = true;
    });
  }
  const w12spawn = await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.spawnBoss20(1200, 620);
    const tick = s.spawnManager.spawnTick(1150, 780);
    return { bossId: boss?.netId, tickId: tick?.netId };
  });
  check('boss20 + tick spawn on host', !!w12spawn.bossId && !!w12spawn.tickId);
  const w12puppets = await waitFor(guest, ([b, ti]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.netEnemies.get(b);
    const tick = s.spawnManager.netEnemies.get(ti);
    return !!boss?.isRemote && !!tick?.isRemote;
  }, [w12spawn.bossId, w12spawn.tickId], 20000);
  check('boss20 + tick puppets appear on guest', w12puppets);
  await teleport(host, 900, 780);
  let guestHandRow = false;
  let guestTickRow = false;
  for (let i = 0; i < 120 && !(guestHandRow && guestTickRow); i++) {
    await sleep(300);
    const st = await ev(guest, 'EditorLevel', ([b, ti]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(b);
      const tick = s.spawnManager.netEnemies.get(ti);
      return {
        hand: (boss?.remoteRows ?? []).length >= 1,
        tick: !!tick?.remoteWedge,
      };
    }, [w12spawn.bossId, w12spawn.tickId]);
    guestHandRow = guestHandRow || st.hand;
    guestTickRow = guestTickRow || st.tick;
    await teleport(host, 900, 780);
  }
  check('boss20 hand constructs reach guest', guestHandRow);
  check('tick wedge constructs reach guest', guestTickRow);
  const w12Expiry = await ev(guest, 'EditorLevel', async () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const sm = s.spawnManager;
    const boss = sm.spawnRemote('boss20', 1200, 620, 540, 'boss20:expiry-test');
    const tick = sm.spawnRemote('tick', 1150, 780, 24, 'tick:expiry-test');
    const puppets = [boss, tick];
    for (const e of puppets) e._netLastSeen = s.time.now + 60000;
    s.player.health = 999; s.player.iFrame = true;
    try {
      boss.syncRemoteConstructs([[1200, 620, 122, 0]]);
      boss.tickRemoteConstructs();
      const edgeTeleOk = !!boss.lastEdge
        && typeof boss.lastEdge.bottom === 'boolean'
        && boss.lastEdge.telegraph === true;
      const centreOk = !!boss.lastHandCentre
        && boss.lastHandCentre.x === 1200
        && boss.lastHandCentre.y === 620;
      tick.syncRemoteConstructs([[1150, 780, 190, 1]]);
      const t0 = s.time.now;
      const teleMargins = [Math.round(boss.remoteTeleUntil - t0),
        Math.round(tick.remoteTeleUntil - t0)];
      boss.syncRemoteConstructs([[1200, 620, 122, 1]]);
      tick.syncRemoteConstructs([[1150, 780, 190, 2]]);
      const liveMargins = [Math.round(boss.remoteLiveUntil - s.time.now),
        Math.round(tick.remoteLiveUntil - s.time.now)];
      const liveUntil0 = boss.remoteLiveUntil;
      boss.syncRemoteConstructs([[1200, 620, 122, 1]]);
      const refreshHeld = boss.remoteLiveUntil === liveUntil0;
      boss.tickRemoteConstructs();
      const edgeLiveOk = !!boss.lastEdge
        && boss.lastEdge.telegraph === false;
      return { teleMargins, liveMargins, refreshHeld, centreOk,
        edgeTeleOk, edgeLiveOk };
    } finally {
      for (const e of puppets) {
        e.deactivate?.();
        sm.netEnemies.delete(e.netId);
      }
    }
  });
  check('guest boss20 telegraph expiry covers 1100ms window',
    w12Expiry.teleMargins[0] >= 1500, `+${w12Expiry.teleMargins[0]}ms`);
  check('guest tick telegraph expiry covers 850ms windup',
    w12Expiry.teleMargins[1] >= 1300, `+${w12Expiry.teleMargins[1]}ms`);
  check('guest boss20 live expiry is 500ms refresh-gap, not telegraph',
    w12Expiry.liveMargins[0] >= 400 && w12Expiry.liveMargins[0] <= 600,
    `+${w12Expiry.liveMargins[0]}ms`);
  check('guest tick live expiry is snap+200 (620ms), not telegraph',
    w12Expiry.liveMargins[1] >= 520 && w12Expiry.liveMargins[1] <= 720,
    `+${w12Expiry.liveMargins[1]}ms`);
  check('identical live refresh does not extend boss20 expiry',
    w12Expiry.refreshHeld);
  check('guest Clockwright hand centred on row centre',
    w12Expiry.centreOk);
  check('guest Clockwright edge strips track bottom, tele vs live',
    w12Expiry.edgeTeleOk && w12Expiry.edgeLiveOk);
  await ev(host, 'EditorLevel', ([b, ti]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.spawnManager.netEnemies.get(b)?.deactivate?.();
    s.spawnManager.netEnemies.get(ti)?.deactivate?.();
  }, [w12spawn.bossId, w12spawn.tickId]);
  await sleep(1000);

  console.log('mp-test: boss21 + gloam constructs');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const p = window.__conduitGame.scene.getScene('EditorLevel').player;
      p.alive = true; p.downed = false; p.health = p.healthMax; p.iFrame = true;
    });
  }
  const w13spawn = await ev(host, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.spawnBoss21(1200, 620);
    const gloam = s.spawnManager.spawnGloam(1150, 780);
    return { bossId: boss?.netId, gloamId: gloam?.netId };
  });
  check('boss21 + gloam spawn on host', !!w13spawn.bossId && !!w13spawn.gloamId);
  const w13puppets = await waitFor(guest, ([b, gl]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = s.spawnManager.netEnemies.get(b);
    const gloam = s.spawnManager.netEnemies.get(gl);
    return !!boss?.isRemote && !!gloam?.isRemote;
  }, [w13spawn.bossId, w13spawn.gloamId], 20000);
  check('boss21 + gloam puppets appear on guest', w13puppets);
  await teleport(host, 900, 780);
  let guestPoolRow = false;
  let guestGloamRow = false;
  for (let i = 0; i < 120 && !(guestPoolRow && guestGloamRow); i++) {
    await sleep(300);
    const st = await ev(guest, 'EditorLevel', ([b, gl]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(b);
      const gloam = s.spawnManager.netEnemies.get(gl);
      return {
        pools: (boss?.remoteRows ?? []).length >= 1,
        gloam: !!gloam?.remoteLane,
      };
    }, [w13spawn.bossId, w13spawn.gloamId]);
    guestPoolRow = guestPoolRow || st.pools;
    guestGloamRow = guestGloamRow || st.gloam;
    await teleport(host, 900, 780);
  }
  check('boss21 pool constructs reach guest', guestPoolRow);
  check('gloam lane constructs reach guest', guestGloamRow);
  const w13Expiry = await ev(guest, 'EditorLevel', async () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const sm = s.spawnManager;
    const boss = sm.spawnRemote('boss21', 1200, 620, 560, 'boss21:expiry-test');
    const gloam = sm.spawnRemote('gloam', 1150, 780, 20, 'gloam:expiry-test');
    const puppets = [boss, gloam];
    for (const e of puppets) e._netLastSeen = s.time.now + 60000;
    s.player.health = 999; s.player.iFrame = true;
    try {
      boss.syncRemoteConstructs([[1200, 840, 150, 0]]);
      boss.tickRemoteConstructs();
      const edgeTeleOk = !!boss.lastEdge
        && typeof boss.lastEdge.bottom === 'boolean'
        && boss.lastEdge.telegraph === true;
      const floorOk = boss.lastPoolFloor === 840;
      gloam.syncRemoteConstructs([[1300, 840, 340, 1]]);
      const t0 = s.time.now;
      const teleMargins = [Math.round(boss.remoteTeleUntil - t0),
        Math.round(gloam.remoteTeleUntil - t0)];
      boss.syncRemoteConstructs([[1200, 840, 150, 1]]);
      gloam.syncRemoteConstructs([[1300, 840, 340, 2]]);
      const liveMargins = [Math.round(boss.remoteLiveUntil - s.time.now),
        Math.round(gloam.remoteLiveUntil - s.time.now)];
      const liveUntil0 = boss.remoteLiveUntil;
      boss.syncRemoteConstructs([[1200, 840, 150, 1]]);
      const refreshHeld = boss.remoteLiveUntil === liveUntil0;
      boss.tickRemoteConstructs();
      const edgeLiveOk = !!boss.lastEdge
        && boss.lastEdge.telegraph === false;
      return { teleMargins, liveMargins, refreshHeld, floorOk,
        edgeTeleOk, edgeLiveOk };
    } finally {
      for (const e of puppets) {
        e.deactivate?.();
        sm.netEnemies.delete(e.netId);
      }
    }
  });
  check('guest boss21 telegraph expiry covers 1700ms window',
    w13Expiry.teleMargins[0] >= 2000, `+${w13Expiry.teleMargins[0]}ms`);
  check('guest gloam telegraph expiry covers 800ms windup',
    w13Expiry.teleMargins[1] >= 1250, `+${w13Expiry.teleMargins[1]}ms`);
  check('guest boss21 live expiry is live+200 (750ms), not telegraph',
    w13Expiry.liveMargins[0] >= 650 && w13Expiry.liveMargins[0] <= 850,
    `+${w13Expiry.liveMargins[0]}ms`);
  check('guest gloam live expiry is snap+200 (650ms), not telegraph',
    w13Expiry.liveMargins[1] >= 550 && w13Expiry.liveMargins[1] <= 750,
    `+${w13Expiry.liveMargins[1]}ms`);
  check('identical live refresh does not extend boss21 expiry',
    w13Expiry.refreshHeld);
  check('guest Lamplighter pool floor from row', w13Expiry.floorOk);
  check('guest Lamplighter edge strips track bottom, tele vs live',
    w13Expiry.edgeTeleOk && w13Expiry.edgeLiveOk);
  await ev(host, 'EditorLevel', ([b, gl]) => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    s.spawnManager.netEnemies.get(b)?.deactivate?.();
    s.spawnManager.netEnemies.get(gl)?.deactivate?.();
  }, [w13spawn.bossId, w13spawn.gloamId]);
  await sleep(1000);

  // ---------- Tollkeeper/Mirrorwright/Gatewright constructs ----
  // boss22 arc rows + clapper arc rows, boss23 slash/echo rows
  // + mirrorling column rows, boss24 gate rows + latch bar
  // rows. Same contract as boss19-21 above: guests receive
  // every telegraph, expiry splits tele (long) vs live
  // (duration+200 from first sight, refresh does not extend),
  // edge strips track tele vs live, and the guest judges its
  // own player against the live row.
  const m2Pairs = [
    { boss: 'boss22', bossMethod: 'spawnBoss22', bossHp: 540,
      enemy: 'clapper', enemyMethod: 'spawnClapper', enemyHp: 24,
      bossTele: [1200, 620, 128, 0], bossLive: [1200, 620, 128, 1],
      enemyTele: [1150, 780, 150, 1], enemyLive: [1150, 780, 150, 2],
      bossTeleMin: 1550, bossLiveMs: 800,
      enemyTeleMin: 1300, enemyLiveMs: 650,
      centre: [1200, 620], judgeAt: 'arc', enemyJudgeAt: [1300, 780] },
    { boss: 'boss23', bossMethod: 'spawnBoss23', bossHp: 560,
      enemy: 'mirrorling', enemyMethod: 'spawnMirrorling', enemyHp: 22,
      bossTele: [1200, 620, 128, 0], bossLive: [1200, 620, 128, 1],
      enemyTele: [1300, 840, 245, 1], enemyLive: [1300, 840, 245, 2],
      bossTeleMin: 1500, bossLiveMs: 700,
      enemyTeleMin: 1250, enemyLiveMs: 600,
      centre: [1200, 620], judgeAt: [1200, 620],
      enemyJudgeAt: [1300, 800] },
    { boss: 'boss24', bossMethod: 'spawnBoss24', bossHp: 580,
      enemy: 'latch', enemyMethod: 'spawnLatch', enemyHp: 24,
      bossTele: [1200, 700, 130, 0], bossLive: [1200, 700, 130, 1],
      enemyTele: [1150, 700, 320, 1], enemyLive: [1150, 700, 320, 2],
      bossTeleMin: 1550, bossLiveMs: 800,
      enemyTeleMin: 1250, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: [900, 700],
      enemyJudgeAt: [1150, 740] },
    { boss: 'boss25', bossMethod: 'spawnBoss25', bossHp: 560,
      enemy: 'latch', enemyMethod: 'spawnLatch', enemyHp: 24,
      bossTele: [1200, 700, 192, 0], bossLive: [1200, 700, 192, 1],
      enemyTele: [1150, 700, 320, 1], enemyLive: [1150, 700, 320, 2],
      bossTeleMin: 1550, bossLiveMs: 800,
      enemyTeleMin: 1250, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: [1200, 700],
      enemyJudgeAt: [1150, 740] },
    { boss: 'boss26', bossMethod: 'spawnBoss26', bossHp: 580,
      enemy: 'latch', enemyMethod: 'spawnLatch', enemyHp: 24,
      bossTele: [1200, 620, 96, 0], bossLive: [1200, 620, 96, 1],
      enemyTele: [1150, 700, 320, 1], enemyLive: [1150, 700, 320, 2],
      bossTeleMin: 1550, bossLiveMs: 900,
      enemyTeleMin: 1250, enemyLiveMs: 650,
      centre: [1200, 620], judgeAt: 'moon',
      enemyJudgeAt: [1150, 740] },
    { boss: 'boss27', bossMethod: 'spawnBoss27', bossHp: 600,
      enemy: 'latch', enemyMethod: 'spawnLatch', enemyHp: 24,
      bossTele: [[1200, 620, 122, 0], [1201, 620, 502, 0]],
      bossLive: [[1200, 620, 122, 1], [1201, 620, 502, 1]],
      enemyTele: [1150, 700, 320, 1], enemyLive: [1150, 700, 320, 2],
      bossTeleMin: 1550, bossLiveMs: 700,
      enemyTeleMin: 1250, enemyLiveMs: 650,
      centre: [1200, 620], judgeAt: 'ring',
      enemyJudgeAt: [1150, 740] },
    { boss: 'boss28', bossMethod: 'spawnBoss28', bossHp: 620,
      enemy: 'latch', enemyMethod: 'spawnLatch', enemyHp: 24,
      bossTele: [1100, 700, 400, 0], bossLive: [1100, 700, 400, 1],
      enemyTele: [1150, 700, 320, 1], enemyLive: [1150, 700, 320, 2],
      bossTeleMin: 1500, bossLiveMs: 1000,
      enemyTeleMin: 1250, enemyLiveMs: 650,
      centre: [1100, 700], judgeAt: [1100, 700],
      enemyJudgeAt: [1150, 740] },
    { boss: 'boss29', bossMethod: 'spawnBoss29', bossHp: 640,
      enemy: 'latch', enemyMethod: 'spawnLatch', enemyHp: 24,
      bossTele: [1200, 620, 128, 0], bossLive: [1200, 620, 128, 1],
      enemyTele: [1150, 700, 320, 1], enemyLive: [1150, 700, 320, 2],
      bossTeleMin: 1550, bossLiveMs: 1050,
      enemyTeleMin: 1250, enemyLiveMs: 650,
      centre: [1200, 620], judgeAt: [1200, 620],
      enemyJudgeAt: [1150, 740] },
    { boss: 'boss30', bossMethod: 'spawnBoss30', bossHp: 660,
      enemy: 'latch', enemyMethod: 'spawnLatch', enemyHp: 24,
      bossTele: [1200, 700, 112, 0], bossLive: [1200, 700, 112, 1],
      enemyTele: [1150, 700, 320, 1], enemyLive: [1150, 700, 320, 2],
      bossTeleMin: 2800, bossLiveMs: 1150,
      enemyTeleMin: 1250, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: [1200, 700],
      enemyJudgeAt: [1150, 740] },
    { boss: 'boss31', bossMethod: 'spawnBoss31', bossHp: 680,
      enemy: 'kite', enemyMethod: 'spawnKite', enemyHp: 20,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1900, bossLiveMs: 850,
      enemyTeleMin: 1300, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: [1200, 700],
      enemyJudgeAt: [1150, 700] },
    { boss: 'boss32', bossMethod: 'spawnBoss32', bossHp: 700,
      enemy: 'anvil', enemyMethod: 'spawnAnvil', enemyHp: 36,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1750, bossLiveMs: 800,
      enemyTeleMin: 1400, enemyLiveMs: 700,
      centre: [1200, 700], judgeAt: [1200, 660],
      enemyJudgeAt: [1310, 740] },
    { boss: 'boss33', bossMethod: 'spawnBoss33', bossHp: 720,
      enemy: 'urchin', enemyMethod: 'spawnUrchin', enemyHp: 28,
      bossTele: [1200, 700, 80, 0], bossLive: [1200, 700, 80, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1800, bossLiveMs: 850,
      enemyTeleMin: 1300, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: [1200, 585],
      enemyJudgeAt: [1300, 740] },
    { boss: 'boss34', bossMethod: 'spawnBoss34', bossHp: 740,
      enemy: 'gimbal', enemyMethod: 'spawnGimbal', enemyHp: 22,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1400, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: 'furrow',
      enemyJudgeAt: [1268, 818] },
    { boss: 'boss35', bossMethod: 'spawnBoss35', bossHp: 760,
      enemy: 'plumb', enemyMethod: 'spawnPlumb', enemyHp: 24,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1800, bossLiveMs: 850,
      enemyTeleMin: 1350, enemyLiveMs: 700,
      centre: [1200, 700], judgeAt: 'lattice',
      enemyJudgeAt: [1150, 460] },
    { boss: 'boss36', bossMethod: 'spawnBoss36', bossHp: 780,
      enemy: 'trestle', enemyMethod: 'spawnTrestle', enemyHp: 34,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 900,
      enemyTeleMin: 1450, enemyLiveMs: 700,
      centre: [1200, 700], judgeAt: 'disc',
      enemyJudgeAt: [1300, 720] },
    { boss: 'boss34', bossMethod: 'spawnBoss34', bossHp: 740,
      enemy: 'abacus', enemyMethod: 'spawnAbacus', enemyHp: 26,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1400, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: 'furrow',
      enemyJudgeAt: [1262, 720] },
    { boss: 'boss37', bossMethod: 'spawnBoss37', bossHp: 800,
      enemy: 'pennant', enemyMethod: 'spawnPennant', enemyHp: 20,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1300, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1150, 604] },
    { boss: 'boss38', bossMethod: 'spawnBoss38', bossHp: 820,
      enemy: 'sluice', enemyMethod: 'spawnSluice', enemyHp: 26,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1800, bossLiveMs: 850,
      enemyTeleMin: 1350, enemyLiveMs: 700,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1250, 720] },
    { boss: 'boss39', bossMethod: 'spawnBoss39', bossHp: 840,
      enemy: 'trowel', enemyMethod: 'spawnTrowel', enemyHp: 24,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 900,
      enemyTeleMin: 1300, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: 'halo',
      enemyJudgeAt: [1050, 726] },
    { boss: 'boss40', bossMethod: 'spawnBoss40', bossHp: 860,
      enemy: 'bellows', enemyMethod: 'spawnBellows', enemyHp: 22,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1300, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1300, 720] },
    { boss: 'boss41', bossMethod: 'spawnBoss41', bossHp: 880,
      enemy: 'quill', enemyMethod: 'spawnQuill', enemyHp: 18,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1900, bossLiveMs: 900,
      enemyTeleMin: 1250, enemyLiveMs: 600,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1300, 642] },
    { boss: 'boss42', bossMethod: 'spawnBoss42', bossHp: 900,
      enemy: 'cistern', enemyMethod: 'spawnCistern', enemyHp: 40,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1400, enemyLiveMs: 700,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1300, 720] },
    { boss: 'boss40', bossMethod: 'spawnBoss40', bossHp: 860,
      enemy: 'moth', enemyMethod: 'spawnMoth', enemyHp: 20,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1300, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1150, 720] },
    { boss: 'boss43', bossMethod: 'spawnBoss43', bossHp: 920,
      enemy: 'funnel', enemyMethod: 'spawnFunnel', enemyHp: 20,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1300, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1380, 600] },
    { boss: 'boss44', bossMethod: 'spawnBoss44', bossHp: 940,
      enemy: 'sickle', enemyMethod: 'spawnSickle', enemyHp: 24,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1250, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1300, 720] },
    { boss: 'boss45', bossMethod: 'spawnBoss45', bossHp: 960,
      enemy: 'beacon', enemyMethod: 'spawnBeacon', enemyHp: 26,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1350, enemyLiveMs: 650,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1150, 720] },
    { boss: 'boss43', bossMethod: 'spawnBoss43', bossHp: 920,
      enemy: 'cart', enemyMethod: 'spawnCart', enemyHp: 40,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1400, enemyLiveMs: 700,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1300, 720] },
    { boss: 'boss37', bossMethod: 'spawnBoss37', bossHp: 800,
      enemy: 'kiln', enemyMethod: 'spawnKiln', enemyHp: 38,
      bossTele: [1200, 700, 64, 0], bossLive: [1200, 700, 64, 1],
      enemyTele: [1150, 700, 336, 1], enemyLive: [1150, 700, 336, 2],
      bossTeleMin: 1850, bossLiveMs: 850,
      enemyTeleMin: 1400, enemyLiveMs: 700,
      centre: [1200, 700], judgeAt: 'rect0',
      enemyJudgeAt: [1300, 727] },
  ];
  for (const cfg of m2Pairs) {
    console.log(`mp-test: ${cfg.boss} + ${cfg.enemy} constructs`);
    ({ host, guest } = await settle(A, B, 'EditorLevel'));
    await teleport(host, 1100, 780); await teleport(guest, 1300, 780);
    for (const c of [host, guest]) {
      await ev(c, 'EditorLevel', () => {
        const p = window.__conduitGame.scene.getScene('EditorLevel').player;
        p.alive = true; p.downed = false; p.health = p.healthMax;
        p.iFrame = true;
      });
    }
    const spawn = await ev(host, 'EditorLevel', ([bm, em]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager[bm](1200, 620);
      const enemy = s.spawnManager[em](1150, 780);
      return { bossId: boss?.netId, enemyId: enemy?.netId };
    }, [cfg.bossMethod, cfg.enemyMethod]);
    check(`${cfg.boss} + ${cfg.enemy} spawn on host`,
      !!spawn.bossId && !!spawn.enemyId);
    // 20s, not 8s: under headless load the host broadcast can
    // starve past 8s while constructs still land right after
    // (observed 2026-12-22 boss24: puppets check timed out,
    // constructs/expiry all passed) — a hitch-invalidated
    // window, not a sync failure.
    const puppets = await waitFor(guest, ([b, e]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const boss = s.spawnManager.netEnemies.get(b);
      const enemy = s.spawnManager.netEnemies.get(e);
      return !!boss?.isRemote && !!enemy?.isRemote;
    }, [spawn.bossId, spawn.enemyId], 20000);
    check(`${cfg.boss} + ${cfg.enemy} puppets appear on guest`, puppets);
    await teleport(host, 900, 780);
    let guestBossRow = false;
    let guestEnemyRow = false;
    for (let i = 0; i < 120 && !(guestBossRow && guestEnemyRow); i++) {
      await sleep(300);
      const st = await ev(guest, 'EditorLevel', ([b, e]) => {
        const s = window.__conduitGame.scene.getScene('EditorLevel');
        const boss = s.spawnManager.netEnemies.get(b);
        const enemy = s.spawnManager.netEnemies.get(e);
        return {
          boss: (boss?.remoteRows ?? []).length >= 1,
          enemy: !!enemy?.remoteHazard,
        };
      }, [spawn.bossId, spawn.enemyId]);
      guestBossRow = guestBossRow || st.boss;
      guestEnemyRow = guestEnemyRow || st.enemy;
      await teleport(host, 900, 780);
    }
    check(`${cfg.boss} constructs reach guest`, guestBossRow);
    check(`${cfg.enemy} constructs reach guest`, guestEnemyRow);
    const expiry = await ev(guest, 'EditorLevel', async (c) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      const sm = s.spawnManager;
      const boss = sm.spawnRemote(c.boss, 1200, 620, c.bossHp,
        `${c.boss}:expiry-test`);
      const enemy = sm.spawnRemote(c.enemy, 1150, 780, c.enemyHp,
        `${c.enemy}:expiry-test`);
      const puppets2 = [boss, enemy];
      for (const e of puppets2) e._netLastSeen = s.time.now + 60000;
      s.player.health = 999; s.player.iFrame = true;
      try {
        const teleRows = Array.isArray(c.bossTele[0])
          ? c.bossTele : [c.bossTele];
        const liveRows = Array.isArray(c.bossLive[0])
          ? c.bossLive : [c.bossLive];
        boss.syncRemoteConstructs(teleRows);
        boss.tickRemoteConstructs();
        const edgeTeleOk = !!boss.lastEdge
          && typeof boss.lastEdge.bottom === 'boolean'
          && boss.lastEdge.telegraph === true;
        const centreOk = !!boss.lastHazardCentre
          && boss.lastHazardCentre.x === c.centre[0]
          && boss.lastHazardCentre.y === c.centre[1];
        enemy.syncRemoteConstructs([c.enemyTele]);
        const t0 = s.time.now;
        const teleMargins = [Math.round(boss.remoteTeleUntil - t0),
          Math.round(enemy.remoteTeleUntil - t0)];
        boss.syncRemoteConstructs(liveRows);
        enemy.syncRemoteConstructs([c.enemyLive]);
        const liveMargins = [
          Math.round(boss.remoteLiveUntil - s.time.now),
          Math.round(enemy.remoteLiveUntil - s.time.now)];
        const liveUntil0 = boss.remoteLiveUntil;
        boss.syncRemoteConstructs(liveRows);
        const refreshHeld = boss.remoteLiveUntil === liveUntil0;
        boss.tickRemoteConstructs();
        const edgeLiveOk = !!boss.lastEdge
          && boss.lastEdge.telegraph === false;
        // Guest judges its own player against the live rows.
        const judgeAt = c.judgeAt === 'arc'
          ? (() => { const pt = boss.arcPoints(
              { cx: 1200, cy: 620, code: 0 })[10];
              return [pt.x, pt.y]; })()
          : c.judgeAt === 'moon'
          ? (() => { const pt = boss.arcPoints(
              boss.hazardFromRow(liveRows[0]))[10];
              return [pt.x, pt.y]; })()
          : c.judgeAt === 'ring'
          ? (() => { const pt = boss.ringPoints(
              boss.hazardFromRow(liveRows[0]))[10];
              return [pt.x, pt.y]; })()
          : c.judgeAt === 'furrow'
          ? (() => { const f = boss.furrows(
              boss.hazardFromRow(liveRows[0]))[1];
              return [f.cx, f.ground - 40]; })()
          : c.judgeAt === 'lattice'
          ? (() => { const r = boss.rectsFor(
              boss.hazardFromRow(liveRows[0]))[1];
              return [(r.x0 + r.x1) / 2, 660]; })()
          : c.judgeAt === 'disc'
          ? (() => { const d = boss.discs(
              boss.hazardFromRow(liveRows[0]))[0];
              return [d.cx, d.cy]; })()
          : c.judgeAt === 'rect0'
          ? (() => { const r = boss.rectsFor(
              boss.hazardFromRow(liveRows[0]))[0];
              return [(r.x0 + r.x1) / 2,
                Math.min(660, (r.y0 + r.y1) / 2)]; })()
          : c.judgeAt === 'halo'
          ? (() => { const r = boss.rings(
              boss.hazardFromRow(liveRows[0]))[0];
              return [r.cx + (r.rIn + r.rOut) / 2, r.cy]; })()
          : c.judgeAt;
        s.player.setPosition(judgeAt[0], judgeAt[1]);
        s.player.body.reset(judgeAt[0], judgeAt[1]);
        s.player.setVelocity(0, 0);
        boss._hurtAt = {};
        boss.judgeHazards([boss.hazardFromRow(liveRows[0])]);
        const bossJudgeOk = Object.values(boss._hurtAt)
          .some((v) => v > 0);
        s.player.setPosition(c.enemyJudgeAt[0], c.enemyJudgeAt[1]);
        s.player.body.reset(c.enemyJudgeAt[0], c.enemyJudgeAt[1]);
        s.player.setVelocity(0, 0);
        enemy._hazardHurtAt = 0;
        enemy.judgeHazard(enemy.remoteHazard);
        const enemyJudgeOk = enemy._hazardHurtAt > 0;
        return { teleMargins, liveMargins, refreshHeld, centreOk,
          edgeTeleOk, edgeLiveOk, bossJudgeOk, enemyJudgeOk };
      } finally {
        for (const e of puppets2) {
          e.deactivate?.();
          sm.netEnemies.delete(e.netId);
        }
      }
    }, cfg);
    // Lower bounds carry 150-250ms frame-step slack: scene
    // time advances in ~83ms+ headless steps, so a frame
    // ticking between sync and margin capture shrinks the
    // margin; upper bounds pin live-vs-telegraph as before.
    check(`guest ${cfg.boss} telegraph expiry covers tele window`,
      expiry.teleMargins[0] >= cfg.bossTeleMin - 150,
      `+${expiry.teleMargins[0]}ms`);
    check(`guest ${cfg.enemy} telegraph expiry covers windup`,
      expiry.teleMargins[1] >= cfg.enemyTeleMin - 150,
      `+${expiry.teleMargins[1]}ms`);
    check(`guest ${cfg.boss} live expiry is live+200, not telegraph`,
      expiry.liveMargins[0] >= cfg.bossLiveMs - 250
        && expiry.liveMargins[0] <= cfg.bossLiveMs + 100,
      `+${expiry.liveMargins[0]}ms`);
    check(`guest ${cfg.enemy} live expiry is snap+200, not telegraph`,
      expiry.liveMargins[1] >= cfg.enemyLiveMs - 250
        && expiry.liveMargins[1] <= cfg.enemyLiveMs + 100,
      `+${expiry.liveMargins[1]}ms`);
    check(`identical live refresh does not extend ${cfg.boss} expiry`,
      expiry.refreshHeld);
    check(`guest ${cfg.boss} hazard centred on row, not puppet`,
      expiry.centreOk);
    check(`guest ${cfg.boss} edge strips track bottom, tele vs live`,
      expiry.edgeTeleOk && expiry.edgeLiveOk);
    check(`guest ${cfg.boss} live row judges own player`,
      expiry.bossJudgeOk);
    check(`guest ${cfg.enemy} live row judges own player`,
      expiry.enemyJudgeOk);
    await ev(host, 'EditorLevel', ([b, e]) => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      s.spawnManager.netEnemies.get(b)?.deactivate?.();
      s.spawnManager.netEnemies.get(e)?.deactivate?.();
    }, [spawn.bossId, spawn.enemyId]);
    await sleep(1000);
  }

  // Guest live-row expiry (boss15/16/17): the long telegraph
  // expiry must NOT apply to live (damaging) rows — a dropped
  // end packet used to keep judging phantom damage until the
  // 1500/1600ms telegraph expiry (refreshed by every ~1s full
  // snapshot). Live expiry is the row's constant duration +
  // ~200ms from FIRST sight (boss15 hold 1150+200, boss16 live
  // 900+200; boss17 moons move/refresh every broadcast, so a
  // 500ms refresh-gap budget), and an identical snapshot
  // refresh must not extend it. Same puppet/retry shape as the
  // telegraph-hold blocks above.
  let liveExpiry;
  for (let attempt = 0; attempt < 3; attempt++) {
  liveExpiry = await ev(guest, 'EditorLevel', async () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const sm = s.spawnManager;
    const b15 = sm.spawnRemote('boss15', 1200, 620, 440, 'boss15:live-expiry-test');
    const b16 = sm.spawnRemote('boss16', 1200, 620, 460, 'boss16:live-expiry-test');
    const b17 = sm.spawnRemote('boss17', 1200, 620, 480, 'boss17:live-expiry-test');
    const puppets = [b15, b16, b17];
    for (const e of puppets) e._netLastSeen = s.time.now + 60000;
    s.player.health = 999; s.player.iFrame = true;
    const liveRows = [
      [[1200, 500, 200, 1]],
      [[1100, 840, 96, 1], [1300, 840, 96, 1]],
      [[1100, 620, 88, 1], [1300, 620, 88, 1]],
    ];
    puppets.forEach((e, i) => e.syncRemoteConstructs(liveRows[i]));
    const t0 = s.time.now;
    const liveMargins = puppets.map(
      (e) => Math.round(e.remoteLiveUntil - t0));
    // Identical refresh (the ~1s full snapshot) must not extend
    // live expiry past first sight + duration + margin.
    await new Promise((r) => setTimeout(r, 300));
    puppets.forEach((e, i) => e.syncRemoteConstructs(liveRows[i]));
    const refreshedMargins = puppets.map(
      (e) => Math.round(e.remoteLiveUntil - t0));
    // Telegraph rows keep the long expiry on the same puppets.
    puppets.forEach((e, i) => e.syncRemoteConstructs(
      liveRows[i].map((r) => [r[0], r[1], r[2], 0])));
    const teleMargins = puppets.map(
      (e) => Math.round(e.remoteTeleUntil - s.time.now));
    // Back to live rows, then wait past every live expiry with
    // no further packets (the dropped end packet): all three
    // hazards must stop drawing (and therefore judging).
    puppets.forEach((e, i) => e.syncRemoteConstructs(liveRows[i]));
    const gfx = [b15.tideG, b16.colG, b17.orbG];
    let clearedAt = -1;
    try {
      await new Promise((resolve) => {
        const wallStart = Date.now();
        const sample = () => {
          const elapsed = s.time.now - t0;
          const drawn = [b15.tideG, b16.colG, b17.orbG]
            .some((g) => (g?.commandBuffer?.length ?? 0) > 0);
          if (!drawn && elapsed > 400 && clearedAt < 0) {
            clearedAt = Math.round(elapsed);
          }
          if (elapsed >= 4000 || Date.now() - wallStart > 14000) {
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
    return { liveMargins, refreshedMargins, teleMargins, clearedAt,
      gfxSeen: gfx.map((g) => !!g) };
  });
  const marginsOk = liveExpiry.liveMargins[0] >= 1100
    && liveExpiry.liveMargins[0] <= 1450
    && liveExpiry.liveMargins[1] >= 850
    && liveExpiry.liveMargins[1] <= 1200
    && liveExpiry.liveMargins[2] >= 300
    && liveExpiry.liveMargins[2] <= 650;
  if (marginsOk && liveExpiry.clearedAt > 0
    && liveExpiry.clearedAt <= 6000) break;
  if (!marginsOk) break; // wrong expiry is a regression, not a flake
  // clearedAt past the bound with correct margins is a headless
  // frame stall jumping scene time between samples — retry.
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  }
  check('guest live rows expire at duration+~200ms (boss15/16/17)',
    liveExpiry.liveMargins[0] >= 1100 && liveExpiry.liveMargins[0] <= 1450
    && liveExpiry.liveMargins[1] >= 850 && liveExpiry.liveMargins[1] <= 1200
    && liveExpiry.liveMargins[2] >= 300 && liveExpiry.liveMargins[2] <= 650,
    `live expiry +${liveExpiry.liveMargins.join('/')}ms`);
  check('identical snapshot refresh does not extend live expiry',
    liveExpiry.refreshedMargins.every(
      (m, i) => Math.abs(m - liveExpiry.liveMargins[i]) <= 50),
    `before +${liveExpiry.liveMargins.join('/')}ms, after refresh +${liveExpiry.refreshedMargins.join('/')}ms`);
  check('guest telegraph rows keep long expiry (boss15/16/17)',
    liveExpiry.teleMargins[0] >= 1400
    && liveExpiry.teleMargins[1] >= 1400
    && liveExpiry.teleMargins[2] >= 1500,
    `tele expiry +${liveExpiry.teleMargins.join('/')}ms`);
  // Bound is expiry (+~1650ms worst case) plus headless frame-
  // stall slack: a stall jumps scene time between samples, so
  // the first cleared sample can land well past the expiry
  // (observed +3817ms, and never-cleared -1 across retries
  // under heavier load, Milestone D run; the
  // margins above pin the actual expiry, this only proves the
  // hazards do clear with no end packet).
  check('dropped end packet: live hazards clear by live expiry',
    liveExpiry.clearedAt > 400 && liveExpiry.clearedAt <= 6000,
    `cleared at +${liveExpiry.clearedAt}ms`);
  }
  // ---------- Boss Arena: host picks, guest puppets ----------
  console.log('mp-test: BossArena host pick + guest puppet');
  await gotoScene(A, 'BossArena');
  await gotoScene(B, 'BossArena');
  ({ host, guest } = await settle(A, B, 'BossArena'));
  console.log(`mp-test: BossArena settled, host=${host.label}`);
  const guestCanPick = await ev(guest, 'BossArena', () =>
    window.__conduitGame.scene.getScene('BossArena').canPick());
  check('arena guest cannot pick (host picks)', guestCanPick === false);
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.player.health = 999; s.player.iFrame = true;
    s.startPractice(2); // Floodwarden: tide constructs sync
    s.player.setPosition(700, 1080); s.player.setVelocity(0, 0);
  });
  await ev(guest, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.player.health = 999; s.player.iFrame = true;
    s.player.setPosition(760, 1080); s.player.setVelocity(0, 0);
  });
  const arenaPuppet = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    return [...s.spawnManager.netEnemies.values()].some(
      (e) => e.netType === 'boss15' && e.isRemote && e.active && !e.dead);
  }, null, 15000);
  check('arena boss puppets on guest', arenaPuppet);
  const arenaTele = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const b = [...s.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss15');
    return !!b && (b.remoteRows?.length ?? 0) > 0;
  }, null, 20000);
  check('arena guest receives telegraph constructs', arenaTele);
  const guestMenuHidden = await ev(guest, 'BossArena', () =>
    !document.getElementById('boss-arena-menu')); // modal: absent while closed
  check('arena guest menu hides when fight starts', guestMenuHidden);
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.currentBoss?.die(s.player);
  });
  const arenaDeathSync = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const b = [...s.spawnManager.netEnemies.values()]
      .find((e) => e.netType === 'boss15');
    return !b || b.dead || !b.active;
  }, null, 15000);
  check('arena boss death syncs to guest', arenaDeathSync);

  // Guest breakdown sync: host's practice card (splits + host
  // stats) lands on the guest, who records its own local PB.
  const guestBreakdown = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card && card.textContent.includes('FLOODWARDEN')
      && card.textContent.includes('Total time')
      && card.textContent.includes('Host damage taken');
  }, null, 15000);
  check('arena guest sees host breakdown card', guestBreakdown);
  const guestPracticePb = await ev(guest, 'BossArena', () => {
    const save = JSON.parse(
      localStorage.getItem('webConduitSave') || '{}');
    return save.flags?.bossArenaModBests?.[
      'practice:boss15:p1:standard']?.ms ?? 0;
  });
  check('arena guest records local practice PB from breakdown',
    guestPracticePb > 0, `pb ${guestPracticePb}`);
  // Guest PB ghost: breakdown finish() saves the guest's own
  // recording on the PB (the redundant cancel() before finish
  // was removed — finish alone must still save).
  const guestPbGhost = await ev(guest, 'BossArena', () => {
    const store = JSON.parse(
      localStorage.getItem('conduit-pb-ghosts') || '{}');
    const entry = Object.entries(store.ghosts ?? {})
      .find(([k]) => k.startsWith('arena:practice:boss15:'));
    return entry
      ? { key: entry[0], timeMs: entry[1].timeMs,
          samples: entry[1].x?.length ?? 0 }
      : null;
  });
  // samples >= 3, not more: the scripted kill can land ~600ms
  // after launch (observed 590ms/6 samples), and the save
  // existing at all is the proof finish() ran.
  check('arena guest PB ghost saves from breakdown finish',
    !!guestPbGhost && guestPbGhost.timeMs > 0
      && guestPbGhost.samples >= 3,
    JSON.stringify(guestPbGhost));
  const menusBack = async () => {
    const h = await waitFor(host, () =>
      !!document.getElementById('boss-arena-menu'), null, 20000);
    const g = await waitFor(guest, () =>
      !!document.getElementById('boss-arena-menu'), null, 20000);
    for (const c of [host, guest]) {
      // A scene restart (death/re-entry) can leave player
      // undefined for a frame after the menu DOM returns;
      // wait for it instead of crashing the harness
      // (observed Milestone D run at co-op section entry).
      await waitFor(c, () => {
        const s = window.__conduitGame.scene
          .getScene('BossArena');
        return !!s.player?.body;
      }, null, 20000);
      await ev(c, 'BossArena', () => {
        const s = window.__conduitGame.scene.getScene('BossArena');
        if (!s.player) return;
        s.player.health = 999; s.player.iFrame = true;
        s.player.setPosition(300, 1080);
        s.player.setVelocity(0, 0);
        s.hideBreakdown();
      });
    }
    if (!(h && g)) {
      for (const [name, c] of [['host', host], ['guest', guest]]) {
        const diag = await ev(c, 'BossArena', () => ({
          menu: !!document.getElementById('boss-arena-menu'),
          menubtn: !!document.getElementById('boss-arena-menubtn'),
          draft: !!document.getElementById('wave-draft-panel'),
          coopHud: document.getElementById('coop-hud')
            ?.textContent ?? null,
          ready: document.getElementById('arena-ready-status')
            ?.textContent ?? null,
          player: !!window.__conduitGame.scene
            .getScene('BossArena').player?.body,
        })).catch((e) => String(e));
        console.log(`mp-test: menusBack diag ${name}`,
          JSON.stringify(diag));
      }
    }
    return h && g;
  };
  check('arena menus return on host+guest', await menusBack());
  const clickBtn = (c, text) => ev(c, 'BossArena', (t) => {
    const b = [...document.querySelectorAll(
      '#boss-arena-menu button')]
      .find((x) => x.textContent.includes(t));
    b?.click();
    return !!b;
  }, text);
  const readyStatus = (c) => ev(c, 'BossArena', () =>
    document.getElementById('arena-ready-status')
      ?.textContent ?? '');
  // Ready-up timeout: host picks Rush, guest never readies,
  // pending expires and clears on both sides, nothing launches.
  await ev(host, 'BossArena', () => {
    window.__conduitGame.scene.getScene('BossArena')
      .readyTimeoutMs = 30000;
  });
  await clickBtn(host, 'BOSS RUSH — ALL THIRTY-THREE');
  const pendingSeen = await waitFor(guest, () =>
    (document.getElementById('arena-ready-status')
      ?.textContent ?? '').includes('Pending: BOSS RUSH'),
    null, 25000);
  check('ready-up pending launch syncs to guest', pendingSeen,
    await readyStatus(guest));
  const hostStatus = await readyStatus(host);
  check('ready-up indicator shows host ready, guest not',
    hostStatus.includes('HOST ● READY')
      && hostStatus.includes('GUEST ○'), hostStatus);
  const pendingTimedOut = await waitFor(guest, () =>
    !(document.getElementById('arena-ready-status')
      ?.textContent ?? '').includes('Pending:'), null, 45000);
  const noLaunchOnTimeout = await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.readyTimeoutMs = 60000;
    return !s.currentBoss || s.currentBoss.dead;
  });
  check('ready-up pending times out, nothing launches',
    pendingTimedOut && noLaunchOnTimeout);
  // Ready-up cancel: host cancels a fresh pending launch.
  await clickBtn(host, 'BOSS RUSH — ALL THIRTY-THREE');
  await waitFor(guest, () =>
    (document.getElementById('arena-ready-status')
      ?.textContent ?? '').includes('Pending:'), null, 10000);
  await clickBtn(host, 'CANCEL PENDING LAUNCH');
  const pendingCancelled = await waitFor(guest, () =>
    !(document.getElementById('arena-ready-status')
      ?.textContent ?? '').includes('Pending:'), null, 10000);
  check('ready-up host cancel clears guest pending',
    pendingCancelled);
  // Ready-up Duo launch: host pick gates, guest ready launches,
  // both bosses puppet + stacked duo bars on the guest.
  await ev(host, 'BossArena', () => {
    window.__conduitGame.scene.getScene('BossArena')
      .startPractice(7, 1, ['duo']);
  });
  const duoPending = await waitFor(guest, () =>
    (document.getElementById('arena-ready-status')
      ?.textContent ?? '').includes('CLOCKWRIGHT'), null, 10000);
  const duoNotLaunched = await ev(guest, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    return ![...s.spawnManager.netEnemies.values()].some(
      (e) => (e.netType === 'boss20' || e.netType === 'boss21')
        && e.active && !e.dead);
  });
  check('duo launch waits for guest ready-up',
    duoPending && duoNotLaunched);
  await ev(guest, 'BossArena', () =>
    document.getElementById('arena-ready-btn')?.click());
  const duoPuppets = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const live = [...s.spawnManager.netEnemies.values()]
      .filter((e) => e.isRemote && e.active && !e.dead)
      .map((e) => e.netType);
    return live.includes('boss20') && live.includes('boss21');
  }, null, 20000);
  check('ready-up launches duo, both bosses puppet on guest',
    duoPuppets);
  const guestDuoBars = await waitFor(guest, () =>
    document.querySelectorAll(
      '#boss-arena-duo-bars .duo-bar-row').length === 2,
    null, 10000);
  check('guest stacked duo HP bars show both bosses',
    guestDuoBars);
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.currentBoss?.die(s.player);
    s.partnerBoss?.die(s.player);
  });
  const guestDuoCard = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card && card.textContent.includes('TAG-TEAM DUO')
      && card.textContent.includes('CLOCKWRIGHT')
      && card.textContent.includes('LAMPLIGHTER');
  }, null, 15000);
  check('guest duo breakdown lists both splits', guestDuoCard);
  check('arena menus return after duo', await menusBack());
  // Custom Gauntlet: host playlist picks sync live, ready-up
  // launches, guest mirrors order + records playlist PB.
  for (const label of ['THE SNIPER', 'THE COUNTERWEIGHT',
    'THE FLOODWARDEN']) {
    await ev(host, 'BossArena', (t) => {
      [...document.querySelectorAll(
        '#boss-arena-menu .arena-custom-pick')]
        .find((b) => b.textContent.includes(t))?.click();
    }, label);
    await sleep(300);
  }
  const playlistSynced = await waitFor(guest, () =>
    (document.getElementById('arena-custom-line')
      ?.textContent ?? '').includes('SNIPER'), null, 10000);
  check('host custom playlist picks sync to guest',
    playlistSynced);
  await ev(host, 'BossArena', () =>
    document.getElementById('arena-custom-start')?.click());
  await waitFor(guest, () =>
    (document.getElementById('arena-ready-status')
      ?.textContent ?? '').includes('CUSTOM GAUNTLET'),
    null, 10000);
  await ev(guest, 'BossArena', () =>
    document.getElementById('arena-ready-btn')?.click());
  const customMirror = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    return [...s.spawnManager.netEnemies.values()].some(
      (e) => e.netType === 'boss9' && e.isRemote
        && e.active && !e.dead);
  }, null, 20000);
  check('ready-up launches custom gauntlet on guest',
    customMirror);
  // Fix 6: guest encounter id carries the current boss
  // index (mortar echoes from boss N must not land on
  // boss N+1). Capture on boss 1, re-check on boss 2.
  const guestEnc0 = await ev(guest, 'BossArena', () =>
    window.__conduitGame.scene.getScene('BossArena')
      .arenaEncounterId());
  for (let i = 0; i < 3; i++) {
    if (i === 1) {
      const guestEnc1 = await waitFor(guest, () => {
        const s = window.__conduitGame.scene.getScene('BossArena');
        return [...s.spawnManager.netEnemies.values()].some(
          (e) => e.netType === 'boss14' && e.active && !e.dead)
          && /:gauntlet:1:/.test(s.arenaEncounterId() ?? '');
      }, null, 20000);
      check('guest encounter id advances with boss index',
        guestEnc1 && /:gauntlet:0:/.test(guestEnc0 ?? ''),
        `enc0=${guestEnc0}`);
    }
    const killed = await waitFor(host, (prev) => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      const b = s.currentBoss;
      if (!b || b.dead || !b.active || b.netType === prev) {
        return false;
      }
      window.__lastCustomBoss = b.netType;
      s.player.health = 999;
      b.die(s.player);
      return true;
    }, i === 0 ? '' : ['boss9', 'boss14'][i - 1], 20000);
    if (!killed) break;
  }
  const guestCustomCard = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card
      && card.textContent.includes('CUSTOM GAUNTLET (3)')
      && card.textContent.includes('SNIPER')
      && card.textContent.includes('FLOODWARDEN');
  }, null, 20000);
  check('guest custom gauntlet breakdown syncs splits',
    guestCustomCard);
  const guestCustomPb = await ev(guest, 'BossArena', () => {
    const save = JSON.parse(
      localStorage.getItem('webConduitSave') || '{}');
    return save.flags?.bossArenaModBests?.[
      'custom:boss9-boss14-boss15:standard']?.ms ?? 0;
  });
  check('guest records custom playlist PB', guestCustomPb > 0,
    `pb ${guestCustomPb}`);
  check('arena menus return after custom gauntlet',
    await menusBack());
  // Wave best sync: host wave clear card + best land on guest.
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.startWave();
  });
  await sleep(800);
  // Record the guest card in-page before clearing: the card
  // auto-hides / is replaced by the draft hand within seconds,
  // and under shared-CPU load the 200ms waitFor poll can miss
  // the whole window (fixture hardening 2026-12-26; the
  // assertion — guest saw the synced card — is unchanged).
  await ev(guest, 'BossArena', () => {
    window.__waveCardSeen = '';
    const record = () => {
      const card = document.getElementById('boss-arena-breakdown');
      if (card?.textContent.includes('WAVE 1 CLEAR')) {
        window.__waveCardSeen = card.textContent;
      }
    };
    window.__waveCardTimer = setInterval(record, 50);
    record();
  });
  await ev(host, 'BossArena', () => {
    window.__conduitGame.scene.getScene('BossArena')
      .onWaveCleared();
  });
  const guestWaveCard = await waitFor(guest, () => {
    const seen = window.__waveCardSeen ?? '';
    const card = document.getElementById('boss-arena-breakdown');
    const text = seen || card?.textContent || '';
    return text.includes('WAVE 1 CLEAR')
      && text.includes('Your wave best')
      && text.includes('Host wave best');
  }, null, 20000);
  await ev(guest, 'BossArena', () => {
    clearInterval(window.__waveCardTimer);
  });
  check('guest wave breakdown + wave bests sync', guestWaveCard);
  const guestWaveBest = await ev(guest, 'BossArena', () => {
    const save = JSON.parse(
      localStorage.getItem('webConduitSave') || '{}');
    return save.flags?.bestiary?.waveBest ?? 0;
  });
  check('guest records wave best', guestWaveBest >= 1,
    `waveBest ${guestWaveBest}`);
  // Draft Pick sync: guest sees the host's 3-card hand
  // read-only; the host pick applies party-wide on the guest
  // (counts + HUD), draft closes both sides.
  const guestDraft = await waitFor(guest, () => {
    const cards = [...document.querySelectorAll(
      '#wave-draft-panel .wave-draft-card')];
    return cards.length === 3 && cards.every((c) => c.disabled)
      && cards.some((c) => (c.dataset.perkKey ?? '')
        .startsWith('runrelic_'))
      && document.getElementById('wave-draft-panel')
        .textContent.includes('Host is picking');
  }, null, 15000);
  check('guest sees host draft hand read-only (incl. relic card)',
    guestDraft);
  // Host picks the run-relic card: party-wide run relic sync
  // (Milestone 2) — guest gains the same run relic + HUD chip.
  const hostPicked = await ev(host, 'BossArena', () => {
    const cards = [...document.querySelectorAll(
      '#wave-draft-panel .wave-draft-card')];
    const card = cards.find((c) => (c.dataset.perkKey ?? '')
      .startsWith('runrelic_')) ?? cards[0];
    const key = card?.dataset.perkKey ?? null;
    card?.click();
    return key;
  });
  const guestPerks = await waitFor(guest, (key) => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const relic = key?.startsWith('runrelic_')
      ? key.slice('runrelic_'.length) : null;
    return !document.getElementById('wave-draft-panel')
      && (relic
        ? (s.runRelics ?? []).includes(relic)
        : (s.wavePerks?.[key] ?? 0) >= 1)
      && !!document.getElementById('wave-perk-hud');
  }, hostPicked, 15000);
  check('host draft pick syncs party-wide to guest', guestPerks,
    `picked ${hostPicked}`);

  // ---------- Co-op encounters: split roles, guest parity ----
  // Each encounter: ready-up gate, role split in HUD, host
  // state snapshot parity on the guest (targets/window/charge/
  // lantern/shield), success card + co-op PB on the guest.
  // Crossfire Plates also covers the timeout/fail path; Twin
  // Bells covers the together-window expiry (bell re-rings).
  console.log('mp-test: co-op encounters');
  await gotoScene(A, 'BossArena');
  await gotoScene(B, 'BossArena');
  ({ host, guest } = await settle(A, B, 'BossArena'));
  check('arena menus return before co-op', await menusBack());
  for (const c of [host, guest]) {
    await ev(c, 'BossArena', () => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      s.time.timeScale = 3;
      s.player.health = 999; s.player.iFrame = true;
    });
  }
  const coopHud = (c) => ev(c, 'BossArena', () =>
    document.getElementById('coop-hud')?.textContent ?? '');
  const startCoop = async (key, name) => {
    await ev(host, 'BossArena', (k) =>
      document.getElementById(`arena-coop-${k}`)?.click(), key);
    const pending = await waitFor(guest, (n) =>
      (document.getElementById('arena-ready-status')
        ?.textContent ?? '').includes(n), name, 15000);
    const notLaunched = !(await coopHud(guest)).includes(name);
    await ev(guest, 'BossArena', () =>
      document.getElementById('arena-ready-btn')?.click());
    const guestHud = await waitFor(guest, (n) =>
      (document.getElementById('coop-hud')?.textContent ?? '')
        .includes(n), name, 15000);
    const hostHud = await waitFor(host, (n) =>
      (document.getElementById('coop-hud')?.textContent ?? '')
        .includes(n), name, 15000);
    return { pending, notLaunched, guestHud, hostHud,
      hostText: await coopHud(host),
      guestText: await coopHud(guest) };
  };
  const killHostType = (type, count = 1) => ev(host,
    'BossArena', ([t, n]) => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      const live = [...s.spawnManager.netEnemies.values()]
        .filter((e) => e.netType === t && e.active && !e.dead)
        .sort((a, b) => a.x - b.x);
      live.slice(0, n).forEach((e) => e.die(s.player));
      return live.length;
    }, [type, count]);
  const guestCoop = () => ev(guest, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st ? JSON.parse(JSON.stringify(st)) : null;
  });
  // Twin Bells: split targets + together-window.
  const twinStart = await startCoop('twinBells', 'TWIN BELLS');
  check('twin bells ready-up gates, roles split host/guest',
    twinStart.pending && twinStart.notLaunched
      && twinStart.hostHud && twinStart.guestHud
      && twinStart.hostText.includes('YOU: WEST BELL')
      && twinStart.guestText.includes('YOU: EAST BELL'),
    `${twinStart.hostText} | ${twinStart.guestText}`);
  const twinPuppets = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    return [...s.spawnManager.netEnemies.values()]
      .filter((e) => e.netType === 'clapper' && e.isRemote
        && e.active && !e.dead).length >= 2;
  }, null, 15000);
  const twinSnap = await guestCoop();
  check('twin bells targets puppet + snapshot parity on guest',
    twinPuppets && twinSnap?.targets?.filter((t) => t.alive)
      .length === 2 && twinSnap.scaled === false,
    JSON.stringify(twinSnap?.targets));
  await killHostType('clapper', 1); // west bell
  // 40s: snapshot sync starved under swiftshader load in
  // Milestone E run 2 (passed run 1); assertion unchanged.
  const twinWindow = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st?.windowMs != null
      && st.objective.includes('ONE BELL DOWN');
  }, null, 40000);
  check('twin bells together-window syncs to guest', twinWindow);
  // Shorten the remaining window on the host: the 10s window
  // is ticked with dt capped at 250ms/frame, so at headless
  // frame rates it can outlast the 25s wait (observed
  // 2026-12-26). Expiry/re-ring path is what is asserted.
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    if (s.coopState()) s.coopState().windowMs = 300;
  });
  const twinRering = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st?.windowMs == null
      && st.targets.filter((t) => t.alive).length === 2;
  }, null, 25000);
  check('twin bells window expiry re-rings bell (guest parity)',
    twinRering);
  await killHostType('clapper', 2);
  const twinRound2 = await waitFor(guest, () =>
    (document.getElementById('coop-hud')?.textContent ?? '')
      .includes('YOU: WEST BELL'), null, 15000);
  check('twin bells round 2 swaps roles', twinRound2,
    await coopHud(guest));
  // Round-2 bells respawn asynchronously; killing before
  // they exist leaves the encounter running (observed
  // Milestone D run 4: no card/PB). Wait for both bells,
  // then kill, retrying until the card lands.
  await waitFor(host, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    return [...s.spawnManager.netEnemies.values()]
      .filter((e) => e.netType === 'clapper' && e.active
        && !e.dead).length >= 2;
  }, null, 20000);
  for (let i = 0; i < 6; i++) {
    await killHostType('clapper', 2);
    await sleep(900);
    const done = await ev(guest, 'BossArena', () =>
      (document.getElementById('boss-arena-breakdown')
        ?.textContent ?? '').includes('TWIN BELLS'));
    if (done) break;
  }
  const twinCard = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card && card.textContent.includes('TWIN BELLS');
  }, null, 15000);
  const twinPb = await ev(guest, 'BossArena', () => JSON.parse(
    localStorage.getItem('webConduitSave') || '{}')
    .flags?.bossArenaModBests?.['coop:twinBells:coop']?.ms ?? 0);
  check('twin bells success card + co-op PB on guest',
    twinCard && twinPb > 0, `pb ${twinPb}`);
  const guestRelic = await ev(guest, 'BossArena', () => {
    const save = JSON.parse(
      localStorage.getItem('webConduitSave') || '{}');
    return save.flags?.arenaCoopClear === true
      && (save.upgrades?.relics?.owned ?? [])
        .includes('haloreliquary');
  });
  check('co-op clear grants Halo Reliquary to guest too',
    guestRelic);
  check('arena menus return after twin bells',
    await menusBack());
  // Crossfire Plates: simultaneous plates, then timeout fail.
  const platesStart = await startCoop(
    'crossfirePlates', 'CROSSFIRE PLATES');
  check('crossfire plates roles split host/guest',
    platesStart.hostText.includes('YOU: WEST PLATE')
      && platesStart.guestText.includes('YOU: EAST PLATE'),
    `${platesStart.hostText} | ${platesStart.guestText}`);
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.player.setPosition(640, 970); s.player.setVelocity(0, 0);
  });
  await ev(guest, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.player.setPosition(1376, 970); s.player.setVelocity(0, 0);
  });
  const platesCharge = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st?.charge > 3
      && st.plates.every((p) => p.occupied);
  }, null, 20000);
  check('crossfire both plates held charges (guest parity)',
    platesCharge, JSON.stringify((await guestCoop())?.plates));
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    if (s.coopState()) s.coopState().timerMs = 200;
  });
  const platesFailGuest = await waitFor(guest, () =>
    !document.getElementById('coop-hud'), null, 60000);
  check('crossfire timeout fails encounter on guest',
    platesFailGuest);
  check('arena menus return after plates timeout',
    await menusBack());
  // Lantern Escort: escort ring moves it, guard role split.
  const lanternStart = await startCoop(
    'lanternEscort', 'LANTERN ESCORT');
  check('lantern escort/guard roles split',
    lanternStart.hostText.includes('YOU: ESCORT')
      && lanternStart.guestText.includes('YOU: GUARD'),
    `${lanternStart.hostText} | ${lanternStart.guestText}`);
  const lanternX0 = (await guestCoop())?.lantern?.x ?? 0;
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.player.setPosition(620, 1080); s.player.setVelocity(0, 0);
  });
  const lanternMoved = await waitFor(guest, (x0) => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st?.lantern?.moving && st.lantern.x > x0 + 10;
  }, lanternX0, 20000);
  check('lantern moves in escort ring (guest parity)',
    lanternMoved, `x0 ${lanternX0}`);
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    if (s.coopState()?.lantern) s.coopState().lantern.x = 1440;
    s.player.setPosition(1440, 1080); s.player.setVelocity(0, 0);
  });
  const lanternCard = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card && card.textContent.includes('LANTERN ESCORT');
  }, null, 15000);
  check('lantern escort success card on guest', lanternCard);
  check('arena menus return after lantern', await menusBack());
  // Divided Choir: conduits split, shield drops, converge.
  const choirStart = await startCoop(
    'dividedChoir', 'DIVIDED CHOIR');
  check('divided choir conduit roles split',
    choirStart.hostText.includes('YOU: WEST CONDUIT')
      && choirStart.guestText.includes('YOU: EAST CONDUIT'),
    `${choirStart.hostText} | ${choirStart.guestText}`);
  const choirShieldGuest = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    return s.coopState()?.shielded === true
      && [...s.spawnManager.netEnemies.values()].some(
        (e) => e.netType === 'miniboss' && e.isRemote
          && e.active && !e.dead);
  }, null, 15000);
  check('choir shielded + boss puppets on guest',
    choirShieldGuest);
  await sleep(800);
  await killHostType('prism', 2);
  const choirOpenGuest = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st?.shielded === false && st.windowMs != null;
  }, null, 15000);
  check('choir shield-down window syncs to guest',
    choirOpenGuest);
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.currentBoss?.die(s.player);
  });
  const choirCard = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card && card.textContent.includes('DIVIDED CHOIR');
  }, null, 15000);
  const choirPb = await ev(guest, 'BossArena', () => JSON.parse(
    localStorage.getItem('webConduitSave') || '{}')
    .flags?.bossArenaModBests?.['coop:dividedChoir:coop']?.ms
    ?? 0);
  check('divided choir success card + co-op PB on guest',
    choirCard && choirPb > 0, `pb ${choirPb}`);
  check('arena menus return after choir', await menusBack());
  // Torch Relay: carrier-only delivery, alternating runners.
  const relayStart = await startCoop(
    'torchRelay', 'TORCH RELAY');
  check('torch relay runner roles split host/guest',
    relayStart.pending && relayStart.notLaunched
      && relayStart.hostText.includes('YOU: WEST RUNNER')
      && relayStart.guestText.includes('YOU: EAST RUNNER'),
    `${relayStart.hostText} | ${relayStart.guestText}`);
  const relayLeg = async (carrier, fromX, toX, want) => {
    // Partner waits centre: runners alternate legs, and a
    // partner camping the pickup plate must not steal it.
    const partner = carrier === host ? guest : host;
    await ev(partner, 'BossArena', () => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      s.player.setPosition(1008, 970); s.player.setVelocity(0, 0);
    });
    await sleep(700);
    await ev(carrier, 'BossArena', (x) => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      s.player.setPosition(x, 970); s.player.setVelocity(0, 0);
    }, fromX);
    await waitFor(guest, () => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      return s.coopState()?.relay?.carrying === true;
    }, null, 15000);
    await ev(carrier, 'BossArena', (x) => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      s.player.setPosition(x, 970); s.player.setVelocity(0, 0);
    }, toX);
    return waitFor(guest, (n) => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      return (s.coopState()?.relay?.deliveries ?? 0) >= n
        || !!document.getElementById('boss-arena-breakdown');
    }, want, 15000);
  };
  const relay1 = await relayLeg(host, 640, 1376, 1);
  const relay2 = await relayLeg(guest, 1376, 640, 2);
  const relay3 = await relayLeg(host, 640, 1376, 3);
  const relay4 = await relayLeg(guest, 1376, 640, 4);
  const relayCard = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card && card.textContent.includes('TORCH RELAY');
  }, null, 15000);
  const relayPb = await ev(guest, 'BossArena', () => JSON.parse(
    localStorage.getItem('webConduitSave') || '{}')
    .flags?.bossArenaModBests?.['coop:torchRelay:coop']?.ms
    ?? 0);
  check('torch relay deliveries + card + co-op PB on guest',
    relay1 && relay2 && relay3 && relay4 && relayCard
      && relayPb > 0, `pb ${relayPb}`);
  check('arena menus return after relay', await menusBack());
  // Ward Siege: warden ring charges, hunter role split.
  const wardStart = await startCoop('wardSiege', 'WARD SIEGE');
  check('ward siege warden/hunter roles split',
    wardStart.hostText.includes('YOU: WARDEN')
      && wardStart.guestText.includes('YOU: HUNTER'),
    `${wardStart.hostText} | ${wardStart.guestText}`);
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const w = s.coopState()?.lantern;
    if (w) {
      s.player.setPosition(w.x, 1080);
      s.player.setVelocity(0, 0);
    }
  });
  const wardCharge = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st?.charge > 2 && st.lantern?.moving === true;
  }, null, 20000);
  check('ward charges in warden ring (guest parity)',
    wardCharge, JSON.stringify((await guestCoop())?.lantern));
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    if (s.coopState()) s.coopState().charge = 99.9;
  });
  const wardCard = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card && card.textContent.includes('WARD SIEGE');
  }, null, 15000);
  const wardPb = await ev(guest, 'BossArena', () => JSON.parse(
    localStorage.getItem('webConduitSave') || '{}')
    .flags?.bossArenaModBests?.['coop:wardSiege:coop']?.ms
    ?? 0);
  check('ward siege success card + co-op PB on guest',
    wardCard && wardPb > 0, `pb ${wardPb}`);
  check('arena menus return after ward', await menusBack());
  // Mirror Hunt: one lit mirror, swap syncs, both rounds.
  const mirrorStart = await startCoop(
    'mirrorHunt', 'MIRROR HUNT');
  check('mirror hunt hunter roles split',
    mirrorStart.hostText.includes('YOU: WEST HUNTER')
      && mirrorStart.guestText.includes('YOU: EAST HUNTER'),
    `${mirrorStart.hostText} | ${mirrorStart.guestText}`);
  const mirrorSnap0 = await guestCoop();
  check('mirror hunt one lit target in guest snapshot',
    mirrorSnap0?.targets?.filter((t) => t.alive).length === 1
      && mirrorSnap0.scaled === false,
    JSON.stringify(mirrorSnap0?.targets));
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    if (s.coopState()) s.coopState().windowMs = 300;
  });
  const mirrorSwap = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st?.targets?.find((t) => t.slot === 'east')?.alive
      && st.targets.find((t) => t.slot === 'west')?.pending;
  }, null, 20000);
  check('mirror hunt swap syncs to guest', mirrorSwap);
  // Kill until the card lands (bounded): under headless load
  // the next lit target can spawn after a fixed sleep, so a
  // fixed kill count flakes on spawn timing, not the card.
  let mirrorCard = false;
  for (let k = 0; k < 10 && !mirrorCard; k++) {
    await killHostType('mirrorling', 1);
    mirrorCard = await waitFor(guest, () => {
      const card = document.getElementById('boss-arena-breakdown');
      return !!card && card.textContent.includes('MIRROR HUNT');
    }, null, 4000);
  }
  const mirrorPb = await ev(guest, 'BossArena', () => JSON.parse(
    localStorage.getItem('webConduitSave') || '{}')
    .flags?.bossArenaModBests?.['coop:mirrorHunt:coop']?.ms
    ?? 0);
  check('mirror hunt success card + co-op PB on guest',
    mirrorCard && mirrorPb > 0, `pb ${mirrorPb}`);
  check('arena menus return after mirror', await menusBack());
  // Signal Plates: lit west charges, swap syncs, east holds.
  const signalStart = await startCoop(
    'signalPlates', 'SIGNAL PLATES');
  check('signal plates roles split host/guest',
    signalStart.pending && signalStart.notLaunched
      && signalStart.hostText.includes('YOU: WEST SIGNAL')
      && signalStart.guestText.includes('YOU: EAST SIGNAL'),
    `${signalStart.hostText} | ${signalStart.guestText}`);
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.player.setPosition(640, 970); s.player.setVelocity(0, 0);
  });
  const signalCharge = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st?.lit === 'west' && st.charge > 2;
  }, null, 20000);
  check('signal lit plate charges (guest parity)', signalCharge);
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    if (s.coopState()) s.coopState().windowMs = 300;
  });
  const signalSwap = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    const st = s.coopState();
    return st?.lit === 'east'
      && st.plates?.find((pl) => pl.role === 'east')
        ?.label.includes('LIT');
  }, null, 20000);
  check('signal swap + lit label sync to guest', signalSwap);
  await ev(guest, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    s.player.setPosition(1376, 970); s.player.setVelocity(0, 0);
  });
  await ev(host, 'BossArena', () => {
    const s = window.__conduitGame.scene.getScene('BossArena');
    if (s.coopState()) s.coopState().charge = 99.9;
  });
  const signalCard = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card && card.textContent.includes('SIGNAL PLATES');
  }, null, 20000);
  const signalPb = await ev(guest, 'BossArena', () => JSON.parse(
    localStorage.getItem('webConduitSave') || '{}')
    .flags?.bossArenaModBests?.['coop:signalPlates:coop']?.ms
    ?? 0);
  check('signal plates success card + co-op PB on guest',
    signalCard && signalPb > 0, `pb ${signalPb}`);
  check('arena menus return after signal', await menusBack());
  // Vault Relay: delivery needs the partner receiving.
  const vaultStart = await startCoop('vaultRelay', 'VAULT RELAY');
  check('vault relay roles split host/guest',
    vaultStart.pending && vaultStart.notLaunched
      && vaultStart.hostText.includes('YOU: WEST VAULT')
      && vaultStart.guestText.includes('YOU: EAST VAULT'),
    `${vaultStart.hostText} | ${vaultStart.guestText}`);
  const vaultLeg = async (carrier, receiver, fromX, toX, want) => {
    await ev(receiver, 'BossArena', (x) => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      s.player.setPosition(x, 970); s.player.setVelocity(0, 0);
    }, toX);
    await sleep(700);
    await ev(carrier, 'BossArena', (x) => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      s.player.setPosition(x, 970); s.player.setVelocity(0, 0);
    }, fromX);
    await waitFor(guest, () => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      return s.coopState()?.relay?.carrying === true;
    }, null, 15000);
    await ev(carrier, 'BossArena', (x) => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      s.player.setPosition(x, 970); s.player.setVelocity(0, 0);
    }, toX);
    return waitFor(guest, (n) => {
      const s = window.__conduitGame.scene.getScene('BossArena');
      return (s.coopState()?.relay?.deliveries ?? 0) >= n
        || !!document.getElementById('boss-arena-breakdown');
    }, want, 15000);
  };
  const vault1 = await vaultLeg(host, guest, 640, 1376, 1);
  const vault2 = await vaultLeg(guest, host, 1376, 640, 2);
  const vault3 = await vaultLeg(host, guest, 640, 1376, 3);
  const vault4 = await vaultLeg(guest, host, 1376, 640, 4);
  const vaultCard = await waitFor(guest, () => {
    const card = document.getElementById('boss-arena-breakdown');
    return !!card && card.textContent.includes('VAULT RELAY');
  }, null, 15000);
  const vaultPb = await ev(guest, 'BossArena', () => JSON.parse(
    localStorage.getItem('webConduitSave') || '{}')
    .flags?.bossArenaModBests?.['coop:vaultRelay:coop']?.ms
    ?? 0);
  check('vault relay receiver deliveries + card + PB on guest',
    vault1 && vault2 && vault3 && vault4 && vaultCard
      && vaultPb > 0, `pb ${vaultPb}`);
  check('arena menus return after vault', await menusBack());

  // ---------- Milestone B: module in a custom map ----------
  // Guest walks into the twin-bells module (host outside):
  // host starts it split-role, guest gets snapshot parity
  // (objective/roles/banner), locked gates and clapper
  // puppets; clearing both rounds syncs cleared + door open
  // + unlocked to the guest.
  console.log('mp-test: custom-map module parity');
  await gotoScene(A, 'EditorLevel', '#editor-play');
  await gotoScene(B, 'EditorLevel', '#editor-play');
  ({ host, guest } = await settle(A, B, 'EditorLevel'));
  for (const c of [host, guest]) {
    await ev(c, 'EditorLevel', () => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      s.player.health = 999; s.player.iFrame = true;
    });
  }
  const moduleState = (c) => ev(c, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const mod = s.puzzleBus.pieces
      .find((pc) => pc.netKind === 'module');
    const door = s.puzzleBus.pieces
      .find((pc) => pc.netKind === 'door');
    if (!mod) return null;
    return {
      state: mod.state, locked: mod.locked,
      scaled: mod.coopState?.scaled ?? mod.guestSnap?.scaled,
      objective: mod.coopState?.objective
        ?? mod.guestSnap?.objective ?? '',
      role: mod.coopState?.roles?.host
        ?? mod.guestSnap?.roles?.guest ?? '',
      banner: mod.banner?.text ?? '',
      doorOpen: door?.wantOpen === true,
      puppets: [...s.spawnManager.netEnemies.values()]
        .filter((e) => e.netType === 'clapper' && e.isRemote
          && e.active && !e.dead).length,
    };
  });
  await ev(guest, 'EditorLevel', () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const mod = s.puzzleBus.pieces
      .find((pc) => pc.netKind === 'module');
    s.player.setPosition(mod.cx, mod.cy + 100);
    s.player.setVelocity(0, 0);
  });
  const guestActive = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const mod = s.puzzleBus.pieces
      .find((pc) => pc.netKind === 'module');
    return mod?.state === 'active' && mod.locked
      && (mod.guestSnap?.objective ?? '').length > 0
      // Banner redraw can lag the snapshot by a tick;
      // waiting only for objective races it (observed
      // Milestone D run 4: idle banner on guest).
      && (mod.banner?.text ?? '').includes('YOU:');
  }, null, 20000);
  const guestMod = await moduleState(guest);
  const hostMod = await moduleState(host);
  check('module guest-entry starts split-role on host',
    hostMod?.state === 'active' && hostMod.scaled === false
      && hostMod.role === 'west',
    JSON.stringify(hostMod));
  // Roles must be complementary with the same objective on
  // both screens. (Not pinned to east/west per client: a
  // host-election flip under load legitimately swaps which
  // client is authority mid-section — observed — and the
  // module adopts scaled/split on the new authority.)
  check('module guest parity: objective/role/banner/gates',
    guestActive && guestMod?.state === 'active'
      && guestMod.locked
      && guestMod.role !== hostMod?.role
      && ['east', 'west'].includes(guestMod.role)
      && guestMod.objective === hostMod?.objective
      && guestMod.banner.includes('YOU:'),
    JSON.stringify(guestMod));
  const guestPuppets = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    return [...s.spawnManager.netEnemies.values()]
      .filter((e) => e.netType === 'clapper' && e.isRemote
        && e.active && !e.dead).length >= 2;
  }, null, 20000);
  check('module bell puppets on guest', guestPuppets);
  // Kill bells on whichever client is currently authority
  // (election flips adopt the module on the new host and
  // respawn the bells there): loop until both screens clear.
  for (let round = 0; round < 8; round++) {
    const states = await Promise.all([host, guest]
      .map((c) => moduleState(c)));
    if (states.every((st) => st?.state === 'cleared')) break;
    for (const c of [host, guest]) {
      await ev(c, 'EditorLevel', () => {
        const s = window.__conduitGame.scene.getScene('EditorLevel');
        const mod = s.puzzleBus.pieces
          .find((pc) => pc.netKind === 'module');
        if (!mod?.coopState || mod.state !== 'active') return;
        for (const slot of ['west', 'east']) {
          const e = mod.targetEnemies[slot];
          if (e?.active && !e.dead) e.die(s.player);
        }
      });
    }
    await sleep(1200);
  }
  const guestCleared = await waitFor(guest, () => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const mod = s.puzzleBus.pieces
      .find((pc) => pc.netKind === 'module');
    const door = s.puzzleBus.pieces
      .find((pc) => pc.netKind === 'door');
    return mod?.state === 'cleared' && !mod.locked
      && door?.wantOpen === true;
  }, null, 20000);
  check('module clear + door + unlock sync to guest',
    guestCleared, JSON.stringify(await moduleState(guest)));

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
  // Retry once if the election flipped mid-window (the "guest"
  // became host, whose timers legitimately spawn); a failure
  // with stable roles is a real regression and stands.
  let guestTimerOk = false;
  let guestTimerDetail = '';
  for (let attempt = 0; attempt < 2 && !guestTimerOk; attempt++) {
    if (attempt > 0) ({ host, guest } = await settle(A, B, 'Level1'));
    const guestBefore = (await mobIds(guest)).filter((m) => !m.isRemote);
    await ev(guest, 'Level1', () => {
      const s = window.__conduitGame.scene.getScene('Level1');
      s.doSpawnSunMan = true; s.sunManHealth = 3;
      s.batTimer.callback(); s.sunTimer.callback();
      s.batTimer.callback(); s.sunTimer.callback();
    });
    await sleep(1000);
    const guestAfterOwn = (await mobIds(guest)).filter((m) => !m.isRemote);
    guestTimerOk = guestAfterOwn.length === guestBefore.length;
    guestTimerDetail = `before ${guestBefore.length}, after ${guestAfterOwn.length}`;
    if (!guestTimerOk) {
      const stillGuest = await ev(guest, 'Level1', () =>
        !window.__conduitGame.scene.getScene('Level1').network.isHost());
      if (stillGuest) break;
      guestTimerDetail += ' (election flipped, retrying)';
    }
  }
  check('guest Level1 timers spawn nothing', guestTimerOk, guestTimerDetail);
  await ev(host, 'Level1', () => {
    const s = window.__conduitGame.scene.getScene('Level1');
    s.checkPlayerY?.();
    s.batTimer.callback();
    s.doSpawnSunMan = true;
    s.sunTimer.callback();
  });
  // Poll, not a fixed sleep: spawn callbacks land on scene
  // time, which lags wall clock under headless load.
  let hostMobs = [];
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    hostMobs = await mobIds(host);
    if (hostMobs.some((m) => m.type === 'bat' && !m.isRemote)
      && hostMobs.some((m) => m.type === 'sunman' && !m.isRemote)) break;
  }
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
  // Two attempts with a re-settle between: a failover flip
  // mid-window makes the "guest" a dual host that collects
  // locally and never routes it (observed host=false
  // guest=true under load); the retry drives whichever
  // client is guest now. A stable-role failure still fails.
  let keyHost = false; let keyGuest = false;
  for (let attempt = 0; attempt < 3 && !(keyHost && keyGuest); attempt++) {
    if (attempt > 0) ({ host, guest } = await settle(A, B, 'World5'));
  for (let i = 0; i < 40 && !(keyHost && keyGuest); i++) {
    // Re-pin the guest at the key: it falls past the 64px zone to
    // the floor below, and a single rejected collect (stale server
    // location vs the 150px check) would otherwise strand it.
    await ev(guest, 'World5', () => {
      const s = window.__conduitGame.scene.getScene('World5');
      s.player.setPosition(86 * 32 + 16, 80 * 32); s.player.setVelocity(0, 0);
    });
    await sleep(500); keyHost = await keyState(host); keyGuest = await keyState(guest);
  }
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
  for (let attempt = 0; attempt < 2 && !(doorHost && doorGuest); attempt++) {
    if (attempt > 0) ({ host, guest } = await settle(A, B, 'World5'));
  for (let i = 0; i < 40 && !(doorHost && doorGuest); i++) {
    // Re-pin at the door (same rationale as the key): unlock
    // re-sends while in the zone, so a stale-location reject
    // recovers instead of stranding the guest below the door.
    await ev(guest, 'World5', () => {
      const s = window.__conduitGame.scene.getScene('World5');
      s.player.setPosition(126 * 32 - 60, 75 * 32); s.player.setVelocity(0, 0);
    });
    await sleep(500); doorHost = await doorState(host); doorGuest = await doorState(guest);
  }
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
  for (let i = 0; i < 120 && !(goneHost && goneGuest); i++) {
    // Keep the guest standing on the first bridge (61,70).
    // Re-pin from below too: if the guest slips past the
    // bridge before the crumble triggers, the old guard left
    // it stranded on the floor for the whole window.
    await ev(guest, 'World4', () => {
      const s = window.__conduitGame.scene.getScene('World4');
      s.player.setPosition(61 * 32 + 16,
        Math.min(Math.max(s.player.y, 70 * 32 - 120), 70 * 32 - 50));
      s.player.setVelocity(0, 0);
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
    await sleep(600); // let the step-off transition settle
    // Majority of samples, not every sample: under three-browser
    // load the election can failover-flip for a sample or two
    // (observed on=false/true/false with the plate correctly
    // held), while the old single-hold bug read off on every
    // client in every sample. Sample until 7 majority-on
    // samples land (cap 20): a flip lasting a few seconds
    // (observed 5/10) no longer fails a correctly held plate,
    // and the bug still scores 0.
    let heldSamples = 0;
    let heldTotal = 0;
    let heldDetail = '';
    for (let i = 0; i < 20 && heldSamples < 7; i++) {
      heldTotal++;
      await sleep(300);
      // Re-pin every role: holder on the plate, the stepped-off
      // guest and the host clear of it, so gravity/knockback
      // can't quietly change who is holding what mid-assert.
      const states = (await pinStates(
        rolePositions([700, 780], [760, 780], [1100, 760])))
        .map((s) => s.on);
      heldDetail = `A/B/C on=${states.join('/')}`;
      if (states.filter(Boolean).length >= 2) heldSamples++;
    }
    check('one guest stepping off keeps plate held by other guest',
      heldSamples >= 7, `${heldDetail} heldSamples=${heldSamples}/${heldTotal}`);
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
