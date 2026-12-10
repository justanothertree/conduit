#!/usr/bin/env node
// Headless playtest clears for the generated Yodo maps.
// Usage: node tools/playtest_yodo_maps.mjs [mapsDir] [--only slug]
//        [--no-build] [--shots dir] [--climb]
// --climb (or a manifest entry with no route, e.g.
// tools/replacement-towers) plans a full tower route from the map
// geometry: every switchback tier, both boss fights, finish.
//
// Boots each map through the real editor-playtest route
// (?scene=EditorLevel#editor-play, map stashed like the editor
// does) in headless Chromium and drives the player with the actual
// control flags along the route in manifest.json: steering, jumps,
// platform rides, portal/fan traversals. A map only counts when
// the editor clear banner records a clean spawn->finish clear
// (the same signal beat-it-to-publish uses). Writes
// playtest-results.json into mapsDir; publish_yodo_maps.mjs
// attaches those clear times. Same driver setup as smoke-test.mjs
// (playwright-core in ~/workspace/tools/conduit-smoke).
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const SMOKE_HOME = process.env.CONDUIT_SMOKE_HOME
  || join(homedir(), 'workspace/tools/conduit-smoke');
const args = process.argv.slice(2);
const mapsDir = args.find((a) => !a.startsWith('--'))
  || join(REPO, 'tools/yodo-maps');
const only = args.includes('--only')
  ? args[args.indexOf('--only') + 1].split(',') : null;
const shotsDir = args.includes('--shots')
  ? args[args.indexOf('--shots') + 1] : null;

let chromium;
try {
  const require = createRequire(join(SMOKE_HOME, 'package.json'));
  ({ chromium } = require('playwright-core'));
} catch {
  console.error(`playtest: playwright-core not found in ${SMOKE_HOME}`);
  process.exit(2);
}

if (!args.includes('--no-build')) {
  console.log('playtest: building (dead server URL)…');
  execFileSync('npm', ['run', 'build'], {
    cwd: REPO, stdio: 'inherit',
    env: { ...process.env, VITE_SERVER_URL: 'wss://127.0.0.1:59999/smoke-dead' },
  });
}

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = normalize(decodeURIComponent(url.pathname))
      .replace(/^(\.\.[/\\])+/, '');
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

// In-page bot. Runs inside the game page; drives controls.*.isDown
// (the same flags keyboard input sets) and nothing else — no
// teleports, no velocity writes. Movement/physics are the game's.
async function botInPage(route) {
  const scene = window.__conduitGame.scene.getScene('EditorLevel');
  const p = scene.player;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const feet = () => p.body.bottom;
  const banner = () => document.getElementById('editor-clear-banner')
    ?.textContent || null;
  const pos = () => `${Math.round(p.x / 32)},${Math.round(feet() / 32)}`;
  // Highest point reached (smallest feet row): partial-climb
  // evidence for tall maps the bot cannot fully clear.
  let minFeetRow = Math.round(feet() / 32);
  const track = () => {
    minFeetRow = Math.min(minFeetRow, Math.round(feet() / 32));
  };
  function keys(l, r, j) {
    p.controls.left.isDown = l;
    p.controls.right.isDown = r;
    if (j !== undefined) p.controls.jump.isDown = j;
  }
  async function jump(maxPower = 420) {
    // Hold until the jump reaches full power: headless fps is low,
    // so a fixed wall-clock hold cuts the arc short (variable jump
    // height). A human holding Space does the same thing.
    p.controls.jump.isDown = true;
    const deadline = Date.now() + 1400;
    while (Date.now() < deadline) {
      await sleep(50);
      if (!p.isJumping || p.jumpPower >= maxPower) break;
    }
    await sleep(120);
    p.controls.jump.isDown = false;
  }
  const money = () => p.getMoney?.() ?? p.money ?? 0;
  let flapCount = 0; let wallJumps = 0; const fights = [];
  // Planned flap: fresh Up+Jump press near apex (existing physics:
  // one air jump per airtime, same power as ground jump).
  async function flap() {
    if (!p.canFlap) return false;
    p.controls.up.isDown = true;
    p.controls.jump.isDown = false;
    await sleep(70);
    p.controls.jump.isDown = true;
    flapCount++;
    const deadline = Date.now() + 900;
    while (Date.now() < deadline) {
      await sleep(50);
      if (!p.canFlap && (!p.isJumping || p.jumpPower >= 300)) break;
    }
    await sleep(80);
    p.controls.jump.isDown = false;
    p.controls.up.isDown = false;
    return true;
  }
  // Planned wall jump: while wall-running/sliding, pressing away
  // from the wall (or releasing jump) triggers the game's wallJump
  // state; steer back toward the target after the kick.
  async function wallJump(dir) {
    wallJumps++;
    p.controls.jump.isDown = false;
    keys(dir < 0, dir > 0, false);
    await sleep(280);
    keys(dir > 0, dir < 0, false);
    await sleep(220);
  }
  async function healUp(target = 20) {
    if (p.health >= target || money() <= 15) return;
    keys(false, false, false);
    p.controls.up.isDown = true;
    const deadline = Date.now() + 20000;
    let lastHealth = p.health;
    while (Date.now() < deadline && p.alive
      && p.health < Math.min(target, p.healthMax)
      && money() > 10) {
      await sleep(100);
      if (p.health < lastHealth) break; // taking fire: move, don't heal
      lastHealth = p.health;
    }
    p.controls.up.isDown = false;
  }
  async function goto(tx, ty, opts = {}) {
    const targetX = tx * 32 + 16;
    const deadline = Date.now() + (opts.timeout || 45000);
    let lastJump = 0;
    let jumpedAt = false;
    let stillSince = Date.now();
    let lastX = p.x;
    let belowSince = null;
    let recovering = false;
    const startDir = Math.sign(targetX - p.x) || 1;
    let lastPX = p.x; let lastPY = p.y;
    while (Date.now() < deadline) {
      track();
      window.__botProgress = { minFeetRow, pos: pos(), health: p.health,
        step: `goto ${tx},${ty}`, flapCount, wallJumps };
      if (banner()) { keys(false, false, false); return; }
      if (!p.alive) throw new Error(`died at ${pos()}`);
      // Portal teleport mid-goto: route has advanced past this step.
      if (Math.hypot(p.x - lastPX, p.y - lastPY) > 400) {
        keys(false, false, false); return;
      }
      lastPX = p.x; lastPY = p.y;
      const dx = targetX - p.x;
      const grounded = p.body.blocked.down || p.body.touching.down;
      if (opts.pass && Math.sign(dx) !== startDir && Math.abs(dx) > 4) {
        return; // crossed the trigger tile (fan/portal launch)
      }
      if (Math.abs(dx) < (opts.tol || 26)
        && (!ty || Math.abs(feet() - ty * 32) < 42)
        && (!ty || grounded || Math.abs(p.body.velocity.y) < 80)) {
        keys(false, false, false);
        return;
      }
      const now = Date.now();
      if (grounded && p.health <= 18 && money() > 25) {
        await healUp(25); continue;
      }
      // Planned flap: target well above, airborne, past apex.
      if (!grounded && ty && p.canFlap && now - lastJump > 500
        && ((opts.jumpAt === undefined && feet() > ty * 32 + 110
          && Math.abs(dx) < 170 && p.body.velocity.y > 120)
          || (opts.jumpAt !== undefined && feet() > ty * 32 + 40
            && p.body.velocity.y > 180))) {
        lastJump = now;
        keys(dx < -8, dx > 8);
        if (await flap()) continue;
      }
      // Planned wall jump: pressed to a wall, falling, target above.
      if (!grounded && ty && opts.jumpAt === undefined
        && feet() > ty * 32 + 96
        && (p.body.blocked.left || p.body.blocked.right)
        && p.body.velocity.y > 40 && now - lastJump > 700) {
        lastJump = now;
        await wallJump(p.body.blocked.left ? 1 : -1);
        continue;
      }
      // Landing-jump recovery: if the bot fell to the treads under
      // the target slab, climb back to the flight top (recoverX)
      // and retry instead of bonking under the slab for 90s.
      if (opts.recoverX !== undefined && ty && grounded
        && feet() > ty * 32 + 64) {
        if (belowSince === null) belowSince = now;
        if (now - belowSince > 2500) recovering = true;
      } else if (!ty || feet() <= ty * 32 + 32) {
        belowSince = null;
        if (recovering) { recovering = false; jumpedAt = false; }
      }
      if (recovering) {
        const rx = opts.recoverX * 32 + 16;
        keys(rx - p.x < -8, rx - p.x > 8);
        if (grounded && feet() > ty * 32 + 24
          && Math.abs(rx - p.x) < 280 && now - lastJump > 800) {
          lastJump = now;
          await jump(280); continue;
        }
        await sleep(50);
        continue;
      }
      // Landed under the target (e.g. under the bridge tread):
      // walk back to the jump line and re-arm instead of bonking.
      if (grounded && ty && feet() > ty * 32 + 48
        && opts.jumpAt !== undefined) {
        const backX = opts.jumpAt * 32;
        if (Math.abs(p.x - backX) > 8) {
          keys(backX - p.x < -8, backX - p.x > 8);
          await sleep(50);
          continue;
        }
        jumpedAt = false;
      }
      // Flickering laser ahead: wait for the off beat, then dash.
      const laserAhead = grounded && Object.values(scene.laserList || {})
        .some((l) => l.active && Math.abs(l.y - (feet() - 64)) < 160
          && (dx > 0 ? l.x - p.x > 0 && l.x - p.x < 70
            : p.x - l.x > 0 && p.x - l.x < 70));
      if (laserAhead) {
        keys(false, false, false);
        const waitUntil = Date.now() + 3200;
        while (Date.now() < waitUntil && Object.values(scene.laserList || {})
          .some((l) => l.active && Math.abs(l.x - p.x) < 90
            && Math.abs(l.y - (feet() - 64)) < 160)) await sleep(80);
        keys(dx < 0, dx > 0, false);
        p.controls.dash.isDown = true;
        await sleep(160);
        p.controls.dash.isDown = false;
        continue;
      }
      keys(dx < -8, dx > 8);
      if (opts.jumpAt !== undefined && !jumpedAt && grounded
        && !((dx < 0 && p.body.velocity.x > 60)
          || (dx > 0 && p.body.velocity.x < -60))
        && ((dx > 0 && p.x >= opts.jumpAt * 32)
          || (dx < 0 && p.x <= opts.jumpAt * 32))) {
        jumpedAt = true; lastJump = now;
        await jump(opts.jumpPower || 420); continue;
      }
      // Jump spike strips the route crosses: a human sees them,
      // the bot reads the same trap zones the game placed.
      const spikesAhead = grounded && (scene.puzzleBus?.pieces || [])
        .some((q) => q.zone && q.damage !== undefined
          && Math.abs(feet() - (q.zone.y + 12)) < 40
          && (dx > 0
            ? q.zone.x - q.zone.width / 2 - p.x > 0
              && q.zone.x - q.zone.width / 2 - p.x < 60
            : p.x - (q.zone.x + q.zone.width / 2) > 0
              && p.x - (q.zone.x + q.zone.width / 2) < 60));
      if (spikesAhead && now - lastJump > 800) {
        lastJump = now;
        keys(dx < 0, dx > 0, false);
        p.controls.dash.isDown = true;
        await jump(340);
        p.controls.dash.isDown = false;
        continue;
      }
      const blocked = grounded && Math.abs(dx) > 40
        && now - stillSince > 500;
      const needUp = ty && !opts.noNeedUp && grounded
        && feet() > ty * 32 + 24 && Math.abs(dx) < 280
        && opts.jumpAt === undefined;
      if ((blocked || needUp) && now - lastJump > 800) {
        lastJump = now;
        await jump(opts.jumpPower || 420); continue;
      }
      if (Math.abs(p.x - lastX) > 4) { lastX = p.x; stillSince = now; }
      // Knockback can throw the bot back before a jumpAt line:
      // re-arm so the retry jumps again instead of walking in.
      if (opts.jumpAt !== undefined && jumpedAt && grounded
        && ((dx > 0 && p.x < (opts.jumpAt - 2) * 32)
          || (dx < 0 && p.x > (opts.jumpAt + 2) * 32))) {
        jumpedAt = false;
      }
      await sleep(50);
    }
    throw new Error(`goto ${tx},${ty} timeout at ${pos()} `
      + `vx=${Math.round(p.body.velocity.x)} `
      + `vy=${Math.round(p.body.velocity.y)} `
      + `grounded=${p.body.blocked.down} health=${p.health}`);
  }
  async function portal(tx, ty) {
    // Steer into the portal; success is the teleport itself
    // (position jump), so the bot never walks back looking for it.
    const targetX = tx * 32 + 16;
    // Already teleported during the preceding goto (portal overlap
    // on the approach): the player is nowhere near this portal.
    if (Math.hypot(p.x - targetX, feet() - ty * 32) > 400) {
      keys(false, false, false); return;
    }
    const deadline = Date.now() + 60000;
    let lastX = p.x; let lastY = p.y; let lastJump = 0;
    while (Date.now() < deadline) {
      if (banner()) { keys(false, false, false); return; }
      if (!p.alive) throw new Error(`died at ${pos()}`);
      if (Math.abs(p.x - lastX) > 150 || Math.abs(p.y - lastY) > 150) {
        // Brake against exit momentum so the bot does not chain
        // straight into the next portal on the exit ledge.
        keys(false, false, false); return;
      }
      lastX = p.x; lastY = p.y;
      keys(targetX - p.x < -8, targetX - p.x > 8);
      // Portal on a ledge above: hop into it if we fell to the floor.
      const grounded = p.body.blocked.down || p.body.touching.down;
      if (grounded && ty * 32 + 16 < feet() - 80
        && Date.now() - lastJump > 900) {
        lastJump = Date.now();
        await jump(); continue;
      }
      await sleep(50);
    }
    throw new Error(`portal ${tx},${ty} timeout at ${pos()}`);
  }
  async function waitPlat(nearTx, mode, frac) {
    keys(false, false, false);
    const pieces = scene.puzzleBus?.pieces || [];
    const plat = pieces.find((q) => q.startX !== undefined && q.curX !== undefined
      && Math.abs(q.startX / 32 - nearTx) < 2);
    if (!plat) throw new Error(`no moving platform near x${nearTx}`);
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      if (banner()) return;
      if (!p.alive) throw new Error(`died at ${pos()}`);
      const f = Math.abs(plat.dx) > Math.abs(plat.dy)
        ? (plat.curX - plat.startX) / plat.dx
        : (plat.curTop - plat.startTop) / plat.dy;
      if (mode === 'low' ? f <= frac : f >= frac) return;
      await sleep(60);
    }
    throw new Error(`waitPlat ${nearTx} ${mode} timeout at ${pos()}`);
  }
  async function fight(bossName) {
    // Real fight through real inputs: touch-attack flag held
    // (auto-aim nearest enemy, same as phone ATK), keep ~220px
    // standoff, hop ground attacks, heal when low. No damage
    // writes, no teleports.
    if (document.attackButton) document.attackButton.isClicked = true;
    const t0 = Date.now();
    const deadline = t0 + 180000;
    let seen = null; let lastHop = 0; let lastHp = null;
    while (Date.now() < deadline) {
      track();
      if (!p.alive) throw new Error(`died fighting ${bossName} at ${pos()}`);
      const enemies = [...(scene.spawnManager?.netEnemies?.values() || [])];
      const boss = enemies.find((e) => e.name === bossName);
      if (boss && !boss.dead && boss.health > 0) {
        seen = boss; lastHp = boss.health;
      } else if (seen) {
        fights.push({ boss: bossName, secs: Math.round((Date.now() - t0) / 1000),
          playerHealth: p.health });
        keys(false, false, false);
        scene.input.activePointer.isDown = false;
        scene.input.activePointer.buttons = 0;
        await healUp(20);
        return;
      }
      if (!boss) { await sleep(100); continue; }
      // Mouse aim at the boss (touch auto-aim picks the nearest
      // enemy, which can be a mob under the arena floor): set the
      // active pointer like a human holding the mouse on target.
      const cam = scene.cameras.main;
      const ptr = scene.input.activePointer;
      ptr.x = boss.x - cam.scrollX; ptr.y = boss.y - cam.scrollY;
      // Tap fire: holding builds weapon spam cooldown.
      const firing = Date.now() % 320 < 150;
      ptr.isDown = firing; ptr.buttons = firing ? 1 : 0;
      if (document.attackButton) document.attackButton.isClicked = firing;
      const dx = boss.x - p.x;
      const grounded = p.body.blocked.down || p.body.touching.down;
      if (p.health <= 14 && money() > 25 && grounded) {
        p.controls.up.isDown = true;
      } else p.controls.up.isDown = false;
      window.__botProgress = { minFeetRow, pos: pos(), health: p.health,
        step: `fight ${bossName} hp${boss.health}`, flapCount, wallJumps };
      // Sniper: read the sweep gap like a human — high gap means
      // jump as the curtain closes, low gap means stay grounded.
      if (bossName === 'boss9') {
        const sw = (boss.sweeps || []).filter((w) => w.stage === 'live')
          .sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x))[0];
        if (sw && sw.kind === 'high' && grounded
          && Math.abs(sw.x - p.x) < 190
          && Math.sign(p.x - sw.x) === sw.dir) {
          keys(sw.dir < 0, sw.dir > 0);
          await jump(420);
          continue;
        }
        if (sw && sw.kind === 'low') keys(false, false);
        await sleep(50);
        continue;
      }
      // Duelist: read the drawn strike box — jump low strikes on
      // the white flash, walk out of tall ones.
      if (bossName === 'boss7' && boss.act?.box) {
        const box = boss.act.box;
        const inBox = p.x > box.x0 - 20 && p.x < box.x1 + 20;
        const msLeft = boss.act.until - scene.time.now;
        if (inBox && boss.act.stage === 'wind' && msLeft < 460) {
          if (box.high) {
            keys(p.x - box.x0 < box.x1 - p.x, p.x - box.x0 >= box.x1 - p.x);
          } else if (grounded) {
            keys(dx < 0, dx > 0);
            await jump(420);
            continue;
          }
          await sleep(50);
          continue;
        }
      }
      // Boss objective a human would read off the screen: the
      // Ritualist's gold next node (trip in order or it stays
      // shielded forever).
      let objective = null;
      if (bossName === 'boss6' && !boss.vulnerable && boss.nodes?.length) {
        objective = boss.nodes.find((n) => n.i === boss.sequence?.[boss.step]);
      }
      // Jump telegraphed floor fronts (Ritualist shockwaves) as
      // they close in — planned timing, existing jump only.
      const front = (boss.fronts || []).find((f) => !f.hit
        && Math.sign(p.x - f.x) === f.dir
        && Math.abs(p.x - f.x) < 110);
      if (front && grounded) {
        lastHop = Date.now();
        keys(objective ? objective.x < p.x : dx < 0,
          objective ? objective.x > p.x : dx > 0);
        await jump(340);
        continue;
      }
      if (objective) {
        const odx = objective.x - p.x;
        keys(odx < -14, odx > 14);
        if (grounded && objective.ledge && Math.abs(odx) < 90
          && feet() > objective.y + 40 && Date.now() - lastHop > 700) {
          lastHop = Date.now();
          await jump(380);
          continue;
        }
        await sleep(50);
        continue;
      }
      if (boss.shieldDown) {
        // Punish window: get in range and throw, no hopping.
        if (Math.abs(dx) > 170) keys(dx < 0, dx > 0);
        else keys(false, false);
        await sleep(50);
        continue;
      }
      // Standoff: back away when close, close in when far (touch
      // aim range 600, shurikan needs line of sight).
      if (Math.abs(dx) < 190) keys(dx > 0, dx < 0);
      else if (Math.abs(dx) > 330) keys(dx < 0, dx > 0);
      else if (bossName === 'boss8') {
        // Rememberer attacks where you were: never stand still.
        const dir = Math.floor(Date.now() / 1100) % 2 ? 1 : -1;
        keys(dir < 0, dir > 0);
      } else keys(false, false);
      if (grounded && Date.now() - lastHop > 1700
        && Math.abs(dx) < 420 && bossName !== 'boss9') {
        lastHop = Date.now();
        await jump(340);
        // Flap at apex sometimes to stay over ground hazards.
        if (p.canFlap && Math.random() < 0.5) await flap();
        continue;
      }
      await sleep(50);
    }
    throw new Error(`fight ${bossName} timeout at ${pos()} bossHp=${lastHp}`);
  }
  let arenaInfo = null;
  async function arena(bossName) {
    // Route-to-arena verification for boss maps: the bot drives the
    // real route in, then confirms the boss woke, showed its intro
    // and sealed the arena. It does not fake a boss kill, so no
    // clear banner is expected on these maps.
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (!p.alive) throw new Error(`died at ${pos()}`);
      const enemies = [...(scene.spawnManager?.netEnemies?.values() || [])];
      const boss = enemies.find((e) => e.name === bossName);
      if (boss?.introShown && boss._arenaLockZones?.length) {
        arenaInfo = {
          boss: bossName, health: boss.health,
          locks: boss._arenaLockZones.length,
        };
        keys(false, false, false);
        return;
      }
      keys(false, true, false);
      await sleep(140);
      keys(true, false, false);
      await sleep(40);
    }
    throw new Error(`arena ${bossName} intro/lock timeout at ${pos()}`);
  }
  async function chain(bossName) {
    // Portal-chain route: hold east continuously; exit momentum +
    // held key carries the bot through each alcove portal into
    // the next, ending in the boss arena. Stopping on a ledge
    // lets the 1s portal cooldown expire inside the exit
    // trigger (256px wide) and ping-pongs the bot back down.
    const deadline = Date.now() + 180000;
    let stuckX = p.x; let stuckY = p.y; let stuckSince = Date.now();
    while (Date.now() < deadline) {
      if (!p.alive) throw new Error(`died at ${pos()}`);
      track();
      if (Math.hypot(p.x - stuckX, p.y - stuckY) > 64) {
        stuckX = p.x; stuckY = p.y; stuckSince = Date.now();
      } else if (Date.now() - stuckSince > 4000) {
        // Wedged under a slab / against a divider: back west to
        // drop a tier and rejoin the chain.
        keys(true, false, false);
        p.controls.dash.isDown = false;
        await sleep(1200);
        stuckX = p.x; stuckY = p.y; stuckSince = Date.now();
        continue;
      }
      const enemies = [...(scene.spawnManager?.netEnemies?.values() || [])];
      const boss = enemies.find((e) => e.name === bossName);
      if (boss?.introShown && boss._arenaLockZones?.length) {
        arenaInfo = {
          boss: bossName, health: boss.health,
          locks: boss._arenaLockZones.length,
        };
        keys(false, false, false);
        p.controls.dash.isDown = false;
        return;
      }
      keys(false, true, false);
      p.controls.dash.isDown = true;
      await sleep(50);
    }
    p.controls.dash.isDown = false;
    throw new Error(`chain ${bossName} timeout at ${pos()}`);
  }
  const t0 = Date.now();
  let routeError = null;
  const stepLog = [];
  try {
  for (const step of route) {
    const [kind, a, b, c] = step;
    if (kind === 'goto') await goto(a, b, c || {});
    else if (kind === 'portal') await portal(a, b);
    else if (kind === 'waitPlat') await waitPlat(a, b, c);
    else if (kind === 'wait') await sleep(a);
    else if (kind === 'arena') await arena(a);
    else if (kind === 'attack') {
      if (document.attackButton) document.attackButton.isClicked = !!a;
      if (document.attackButton2) document.attackButton2.isClicked = !!a;
    } else if (kind === 'fight') await fight(a);
    else if (kind === 'chain') await chain(a);
    else throw new Error(`unknown step ${kind}`);
    stepLog.push(`${step[0]} ${step[1]},${step[2]} -> ${pos()} hp${p.health} money${money()}`);
    window.__botProgress = { minFeetRow, pos: pos(), health: p.health,
      step: stepLog.length, flapCount, wallJumps };
    if (banner() || arenaInfo) break;
  }
  } catch (e) {
    routeError = e.message;
  }
  track();
  keys(false, false, false);
  p.controls.up.isDown = false;
  if (document.attackButton) document.attackButton.isClicked = false;
  if (document.attackButton2) document.attackButton2.isClicked = false;
  scene.input.activePointer.isDown = false;
  scene.input.activePointer.buttons = 0;
  const deadline = Date.now() + 6000;
  while (!banner() && Date.now() < deadline) await sleep(100);
  return {
    banner: banner(),
    arena: arenaInfo,
    raceTime: scene.raceTime ?? null,
    health: p.health,
    alive: p.alive,
    endPos: pos(),
    minFeetRow, flapCount, wallJumps, fights,
    error: routeError, stepLog,
    wallMs: Date.now() - t0,
  };
}


// ---- Tower route planner (Item 8) ----
// Derives a top-to-bottom climb from map geometry alone: tier slabs
// are the near-full-width solid rows, flights alternate sides
// (switchback), bosses/finish come from the object layer. The bot
// still drives only real input flags in-page; this just plans
// where to go, like a human reading the tower.
function planTowerRoute(map) {
  const W = map.width; const H = map.height;
  const walls = map.layers.find((l) => l.name === 'walls')?.data || [];
  const tiers = [];
  for (let y = 10; y <= H - 5; y++) {
    let solid = 0;
    for (let x = 0; x < W; x++) if (walls[y * W + x]) solid++;
    if (solid >= W - 21) tiers.push(y);
  }
  tiers.sort((a, b) => b - a); // bottom -> top
  const objs = map.layers.filter((l) => l.type === 'objectgroup')
    .flatMap((l) => l.objects || []);
  const bosses = objs.filter((o) => /^spawnBoss\d*$/.test(o.name))
    .sort((a, b) => b.y - a.y)
    .map((o) => ({
      name: o.name.replace('spawnBoss', 'boss') || 'boss',
      row: Math.round(o.y / 32),
    }));
  const finish = objs.find((o) => o.name === 'spawnFinishLine');
  if (tiers.length < 3 || !finish) return null;
  const tierOf = (row) => tiers.reduce((best, y) =>
    (Math.abs(y - row) < Math.abs(best - row) ? y : best), tiers[0]);
  const mid = bosses[0] || null;
  const top = bosses.length > 1 ? bosses[bosses.length - 1] : null;
  const route = [['attack', 1]];
  for (let idx = 0; idx < tiers.length; idx++) {
    const y = tiers[idx];
    if (mid && y === tierOf(mid.row + 5)) {
      route.push(['goto', 30, y], ['fight', mid.name]);
    }
    if (idx === tiers.length - 1) {
      if (top && top !== mid) route.push(['goto', 40, y], ['fight', top.name]);
      route.push(['goto', Math.round(finish.x / 32), y,
        { tol: 40, timeout: 60000 }]);
      break;
    }
    const ny = tiers[idx + 1];
    if (idx % 2 === 0) {
      route.push(['goto', 48, y], ['goto', 53, y - 2, { jumpPower: 280 }],
        ['goto', 59, y - 6, { jumpPower: 280 }],
        ['goto', 65, y - 10, { jumpPower: 280 }], ['goto', 71, ny],
        ['goto', 64, ny - 2, { jumpAt: 70, tol: 20, recoverX: 71 }],
        ['goto', 54, ny, { jumpAt: 63, tol: 20, recoverX: 65 }]);
    } else {
      route.push(['goto', 32, y], ['goto', 25, y - 2, { jumpPower: 280 }],
        ['goto', 19, y - 6, { jumpPower: 280 }],
        ['goto', 13, y - 10, { jumpPower: 280 }], ['goto', 7, ny],
        ['goto', 13, ny - 2, { jumpAt: 8, tol: 20, recoverX: 7 }],
        ['goto', 22, ny, { jumpAt: 14, tol: 20, recoverX: 13 }]);
    }
  }
  return { route, tiers: tiers.length, spawnRow: tiers[0],
    topRow: tiers[tiers.length - 1] };
}

const manifest = JSON.parse(
  await readFile(join(mapsDir, 'manifest.json'), 'utf8'));
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required'],
});
const results = [];
let failures = 0;
try {
  for (const entry of manifest) {
    if (only && !only.includes(entry.slug)) continue;
    const mapJson = await readFile(join(mapsDir, entry.file), 'utf8');
    const context = await browser.newContext({
      viewport: { width: 800, height: 600 },
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**cdn.socket.io/**', async (route) => {
      const file = route.request().url().includes('.esm.')
        ? 'socket.io.esm.min.js' : 'socket.io.min.js';
      const body = await readFile(
        join(REPO, 'node_modules/socket.io-client/dist', file));
      await route.fulfill({ contentType: 'text/javascript', body });
    });
    await page.addInitScript((stash) => {
      localStorage.setItem('conduit-editor-playmap', stash);
    }, mapJson);
    const started = Date.now();
    try {
      await page.goto(`${base}/?scene=EditorLevel#editor-play`,
        { waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => {
        const g = window.__conduitGame;
        return g && g.scene.isActive('EditorLevel')
          && g.scene.getScene('EditorLevel').player;
      }, null, { timeout: 30000 });
      await page.waitForTimeout(800);
      let route = entry.route; let plan = null;
      if (args.includes('--climb') || !route) {
        plan = planTowerRoute(JSON.parse(mapJson));
        if (plan) route = plan.route;
      }
      const botPromise = page.evaluate(botInPage, route);
      const progressTimer = setInterval(async () => {
        try {
          const pr = await page.evaluate(() => window.__botProgress);
          if (pr) console.log(`  …${entry.slug} step ${pr.step} `
            + `pos ${pr.pos} highestRow ${pr.minFeetRow} hp ${pr.health} `
            + `flaps ${pr.flapCount} wallJumps ${pr.wallJumps}`);
        } catch { /* page busy/closed */ }
      }, 30000);
      let r;
      try { r = await botPromise; } finally { clearInterval(progressTimer); }
      const m = /Clear recorded: ([\d.]+)s/.exec(r.banner || '');
      if (!m && !r.arena) {
        // Partial climb: record how high the bot got, still a
        // failure for clear/arena purposes.
        failures++;
        results.push({
          slug: entry.slug, title: entry.title, clearTime: null,
          arena: null, health: r.health, endPos: r.endPos,
          minFeetRow: r.minFeetRow, plan: plan && { tiers: plan.tiers, spawnRow: plan.spawnRow, topRow: plan.topRow }, flapCount: r.flapCount, wallJumps: r.wallJumps, fights: r.fights, error: r.error || `no clean clear: ${r.banner}`,
          stepLog: r.stepLog,
          errors,
        });
        console.log(`PARTIAL ${entry.slug}: reached feet row `
          + `${r.minFeetRow}, ended ${r.endPos}, health ${r.health} `
          + `(${r.error || 'no clear'})`);
        if (r.stepLog) console.log('  ' + r.stepLog.join('\n  '));
        continue;
      }
      const clearTime = m ? Number(m[1]) : null;
      results.push({
        slug: entry.slug, title: entry.title, clearTime,
        arena: r.arena, health: r.health, endPos: r.endPos,
        minFeetRow: r.minFeetRow, plan: plan && { tiers: plan.tiers, spawnRow: plan.spawnRow, topRow: plan.topRow }, flapCount: r.flapCount, wallJumps: r.wallJumps, fights: r.fights, errors,
      });
      console.log(m
        ? `ok ${entry.slug}: clean clear ${clearTime}s `
          + `(health ${r.health}, ${Math.round((Date.now() - started) / 1000)}s wall)`
        : `ok ${entry.slug}: route to arena verified `
          + `(${r.arena.boss} intro, ${r.arena.locks} locks, health ${r.health}, `
          + `${Math.round((Date.now() - started) / 1000)}s wall)`);
      if (shotsDir) {
        await mkdir(shotsDir, { recursive: true });
        await page.screenshot({ path: join(shotsDir, `${entry.slug}-finish.png`) });
      }
    } catch (e) {
      failures++;
      console.log(`FAIL ${entry.slug}: ${e.message.split('\n')[0]}`);
      results.push({ slug: entry.slug, error: e.message, errors });
      if (shotsDir) {
        await mkdir(shotsDir, { recursive: true });
        await page.screenshot({ path: join(shotsDir, `${entry.slug}-fail.png`) })
          .catch(() => {});
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
// Merge with prior runs so --only runs accumulate clears.
let prior = [];
try {
  prior = JSON.parse(await readFile(
    join(mapsDir, 'playtest-results.json'), 'utf8'));
} catch { /* first run */ }
const merged = [...prior.filter(
  (r) => !results.some((n) => n.slug === r.slug)), ...results];
await writeFile(join(mapsDir, 'playtest-results.json'),
  JSON.stringify(merged, null, 1));
console.log(failures
  ? `playtest: ${failures} failure(s)`
  : `playtest: all ${results.length} maps verified`);
process.exit(failures ? 1 : 0);
