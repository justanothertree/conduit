#!/usr/bin/env node
// Headless playtest clears for the generated Yodo maps.
// Usage: node tools/playtest_yodo_maps.mjs [mapsDir] [--only slug]
//        [--no-build] [--shots dir] [--climb]
//        [--attempts N] [--jobs N] [--out file]
// --attempts retries a tower from spawn until it clears;
// --jobs runs towers concurrently; --out writes results there
// instead of merging into <mapsDir>/playtest-results.json.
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
const attempts = args.includes('--attempts')
  ? Math.max(1, Number(args[args.indexOf('--attempts') + 1]) || 1) : 1;
const jobs = args.includes('--jobs')
  ? Math.max(1, Number(args[args.indexOf('--jobs') + 1]) || 1) : 1;
const outFile = args.includes('--out')
  ? args[args.indexOf('--out') + 1] : null;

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
async function botInPage(spec) {
  const route = Array.isArray(spec) ? spec : spec.route;
  const tierRows = Array.isArray(spec) ? null : spec.tierRows;
  const stepTier = Array.isArray(spec) ? null : spec.stepTier;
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
    p.controls.up.isDown = false; // heal state caps velocity
    p.controls.jump.isDown = true;
    const deadline = Date.now() + 1400;
    while (Date.now() < deadline) {
      await sleep(50);
      climbFire();
      if (!p.isJumping || p.jumpPower >= maxPower) break;
    }
    await sleep(120);
    p.controls.jump.isDown = false;
  }
  const money = () => p.getMoney?.() ?? p.money ?? 0;
  const enemies = () => [...(scene.spawnManager?.netEnemies?.values() || [])]
    .filter((e) => e && !e.dead && e.health > 0);
  const nearestEnemy = (maxD = 1e9) => enemies()
    .map((e) => ({ e, d: Math.hypot(e.x - p.x, e.y - p.y) }))
    .filter((o) => o.d < maxD).sort((a, b) => a.d - b.d)[0]?.e || null;
  // Weapon spam model (read off _weaponbase): each shot adds
  // spamAdd to cooldownDelay, which decays 0.65/ms only while NOT
  // on cooldown and floors at baseCooldown. Firing the instant the
  // cooldown ends therefore ratchets the next cooldown up forever;
  // the DPS-optimal shot is fired only once the delay has decayed
  // back to its floor (shurikan: ~238ms/shot, 3 dmg). A human feels
  // this as tap-fire rhythm; the bot reads the same state.
  // Damage-cause log (read-only wrapper, calls through): which
  // hits actually kill climb attempts — enemy contact, spikes,
  // lasers — so failures report a cause, not just a position.
  const damageLog = [];
  const origTakeDamage = p.TakeDamage.bind(p);
  p.TakeDamage = (x, y, damage = 1, stun = 300, actor) => {
    const before = p.health;
    const r = origTakeDamage(x, y, damage, stun, actor);
    if (p.health < before) {
      const near = nearestEnemy(400);
      damageLog.push(`${pos()} hp${before}->${p.health} dmg${damage} `
        + `near=${near ? `${near.name}@${Math.round(Math.hypot(near.x - p.x, near.y - p.y))}` : '-'}`
        + `${actor ? ` actor=${actor.name || actor}` : ''}`);
      if (damageLog.length > 40) damageLog.shift();
    }
    return r;
  };
  const weaponReady = (w) => !!w && !w.cooldown
    && w.cooldownDelay <= w.baseCooldown + 12;
  // Climb fire: touch auto-aim (nearest enemy), gated on the spam
  // model so the bot never arrives at a boss with a ratcheted
  // cooldown. Sword (touch WHIP) only at melee range.
  function climbFire() {
    const near = nearestEnemy(540);
    if (document.attackButton) {
      document.attackButton.isClicked = !!near && weaponReady(p.leftWeapon);
    }
    if (document.attackButton2) {
      document.attackButton2.isClicked = !!near
        && Math.hypot(near.x - p.x, near.y - p.y) < 135
        && weaponReady(p.rightWeapon);
    }
  }
  function stopFire() {
    if (document.attackButton) document.attackButton.isClicked = false;
    if (document.attackButton2) document.attackButton2.isClicked = false;
    const ptr = scene.input.activePointer;
    ptr.isDown = false; ptr.buttons = 0;
  }
  // Mouse aim with projectile lead (shurikan speed 1000px/s), left
  // and/or right button (shurikan / sword) as real pointer state.
  function aimFire(target, left, right) {
    const cam = scene.cameras.main;
    const ptr = scene.input.activePointer;
    const vx = target.body?.velocity?.x || 0;
    const vy = target.body?.velocity?.y || 0;
    const lead = Math.min(0.45,
      Math.hypot(target.x - p.x, target.y - p.y) / 1000);
    ptr.x = target.x + vx * lead - cam.scrollX;
    ptr.y = target.y + vy * lead - cam.scrollY;
    ptr.buttons = (left ? 1 : 0) | (right ? 2 : 0);
    ptr.isDown = !!(left || right);
    if (document.attackButton) document.attackButton.isClicked = false;
    if (document.attackButton2) document.attackButton2.isClicked = false;
  }
  let lastDash = 0;
  async function dash(dir) {
    if (!p.canDash || Date.now() - lastDash < 500) return false;
    lastDash = Date.now();
    p.controls.up.isDown = false;
    keys(dir < 0, dir > 0, false);
    p.controls.dash.isDown = true;
    await sleep(130);
    p.controls.dash.isDown = false;
    return true;
  }
  let flapCount = 0; let wallJumps = 0; const fights = [];
  const killedBosses = new Set();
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
  async function healUp(target = p.healthMax) {
    // Top up before/after fights. Meditate (3s idle, then +1hp
    // per 500ms, free, no knockback/stun) when nothing is near;
    // W-heal (+1hp per 250ms, 1 money/hp, can move) otherwise.
    const deadline = Date.now() + 90000;
    let meditate = true;
    let lastHealth = p.health;
    let lastGain = Date.now();
    while (Date.now() < deadline && p.alive && p.health < target) {
      const grounded = p.body.blocked.down || p.body.touching.down;
      if (p.health < lastHealth) meditate = false; // taking fire
      if (p.health > lastHealth) lastGain = Date.now();
      lastHealth = p.health;
      // Stalled (meditate never starts / W-heal out of money):
      // switch mode once, then give up instead of burning 90s.
      if (Date.now() - lastGain > 25000) {
        if (meditate) { meditate = false; lastGain = Date.now(); }
        else break;
      }
      const threat = nearestEnemy(170);
      if (threat && grounded) {
        // Never stand and heal inside contact range: a wisp
        // walked into the bot at 16,65 on The Long Climb and
        // chained 10-damage contacts through the heal. Back
        // away while W-healing (heal works while moving).
        keys(threat.x > p.x, threat.x < p.x, false);
        p.controls.up.isDown = money() > 3;
        climbFire();
      } else if (meditate && grounded && !nearestEnemy(360)) {
        keys(false, false, false);
        p.controls.up.isDown = false;
        stopFire(); // firing resets the meditate timer
      } else if (money() > 3 && grounded) {
        keys(false, false, false);
        p.controls.up.isDown = true;
        climbFire();
      } else if (grounded) {
        keys(false, false, false);
        p.controls.up.isDown = false;
        stopFire();
      }
      await sleep(100);
    }
    p.controls.up.isDown = false;
  }
  async function goto(tx, ty, opts = {}) {
    const targetX = tx * 32 + 16;
    let deadline = Date.now() + (opts.timeout || 20000);
    let lastJump = 0;
    let jumpedAt = false;
    let stillSince = Date.now();
    let lastX = p.x;
    let belowSince = null;
    let engageMs = 0;
    let recovering = false;
    const startDir = Math.sign(targetX - p.x) || 1;
    let lastPX = p.x; let lastPY = p.y;
    while (Date.now() < deadline) {
      track();
      window.__botProgress = { minFeetRow, pos: pos(), health: p.health,
        step: `goto ${tx},${ty}`, flapCount, wallJumps };
      if (banner()) { keys(false, false, false); return; }
      if (!p.alive) throw new Error(`died at ${pos()}`);
      climbFire();
      // Fell a full tier below the target: abort now so the route
      // executor can re-climb from the tier we landed on, instead
      // of bonking under a slab until the goto timeout.
      if (tierRows && ty && feet() > ty * 32 + 13 * 32
        && (p.body.blocked.down || p.body.touching.down)) {
        throw new Error(`fell below goto ${tx},${ty} at ${pos()}`);
      }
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
      // Already well above the target (recovery rewind landed us
      // a tier up): route has advanced past this step.
      // Tower-only: on horizontal world routes being above a
      // waypoint means the bot is on a gallery over the route,
      // not past it — skipping there stranded World 10's bot.
      if (tierRows && ty && feet() < ty * 32 - 96 && grounded) {
        keys(false, false, false);
        return;
      }
      if (Math.abs(dx) < (opts.tol || 26)
        && (!ty || Math.abs(feet() - ty * 32) < 42)
        && (!ty || grounded || Math.abs(p.body.velocity.y) < 80)) {
        keys(false, false, false);
        return;
      }
      const now = Date.now();
      // Heal earlier when rich: projectile chains (5/hit) killed
      // the bot at 40,177 from hp14 before the old <=13 trigger.
      if (grounded && ((p.health <= 13 && money() > 25)
        || (p.health <= 17 && money() > 150))) {
        const h0 = Date.now();
        await healUp(22);
        deadline += Date.now() - h0; // healing is not goto failure
        continue;
      }
      // Climb combat: a same-level enemy inside 240px gets kited
      // and shot instead of walked into (contact knockback chains
      // into spikes/lasers were killing full-hp climbs). Bosses
      // excluded (fight() owns them); capped per goto so a
      // respawning mob cannot stall the route forever.
      const foe = grounded && opts.jumpAt === undefined
        ? enemies().filter((e) => !/^boss/.test(e.name || '')
          && Math.abs(e.y - p.y) < 120
          && Math.hypot(e.x - p.x, e.y - p.y) < 240)
          .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y)
            - Math.hypot(b.x - p.x, b.y - p.y))[0] : null;
      if (foe && engageMs < 9000) {
        const e0 = Date.now();
        const fdx = foe.x - p.x;
        aimFire(foe, weaponReady(p.leftWeapon),
          Math.abs(fdx) < 135 && weaponReady(p.rightWeapon));
        if (Math.abs(fdx) < 150) keys(fdx > 0, fdx < 0);
        else keys(false, false);
        if (Math.abs(fdx) < 95 && await dash(fdx > 0 ? -1 : 1)) {
          await sleep(50);
        } else if (Math.abs(fdx) < 85 && now - lastJump > 900) {
          lastJump = now;
          keys(fdx > 0, fdx < 0, false);
          await jump(360);
        } else await sleep(50);
        engageMs += Date.now() - e0;
        deadline += Date.now() - e0;
        continue;
      }
      // W-heal while walking (grounded only: heal caps velocity,
      // which would truncate a jump). 1 money/hp; coin/kill income
      // along a tier is ~15+, so this is nearly free insurance.
      // Money is the boss-fight heal fund: only burn it walking
      // when rich or nearly dead (meditate tops up free pre-boss).
      p.controls.up.isDown = grounded
        && ((p.health <= 15 && money() > 60) || p.health <= 8)
        && money() > 15
        && opts.jumpAt === undefined
        && (!ty || Math.abs(feet() - ty * 32) < 48);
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
      // needUp only once horizontal progress stalls: jumping
      // while still walking toward the target bonks the bot
      // into arena walls whose floor doorway it should walk
      // through first (Long Climb mid arena east wall — the
      // recovery loop after the first Duelist kill).
      const needUp = ty && !opts.noNeedUp && grounded
        && feet() > ty * 32 + 24 && Math.abs(dx) < 280
        && now - stillSince > 400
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
    // Real fight through real inputs only. DPS discipline is the
    // core fix vs the old bot: most tower bosses are only
    // vulnerable in shieldDown punish windows (1.4-6s), so the bot
    // NEVER fires into a shield (that ratchets weapon spam
    // cooldown), pre-positions where the boss will drop, then
    // hugs the window for sword + shurikan + aura. Always-
    // vulnerable bosses (Sentinel boss3, Architect boss4) get
    // continuous ready-gated fire from standoff. Survival:
    // telegraph reads per boss, dash i-frames, W-heal while
    // repositioning (1 money/hp), meditate top-up after.
    stopFire();
    // Recovery rewinds can replay a fight step whose boss is
    // already dead; waiting for it burned a full 600s timeout
    // on The Long Climb after a clean Duelist kill.
    if (killedBosses.has(bossName)) return;
    const t0 = Date.now();
    const deadline = t0 + 600000;
    let seen = null; let lastHp = null; let startHp = null;
    let windows = 0; let wasVuln = false; let lastHop = 0;
    let strafeDir = 1; let strafeUntil = 0;
    const alwaysVuln = bossName === 'boss3' || bossName === 'boss4';
    while (Date.now() < deadline) {
      track();
      if (!p.alive) {
        throw new Error(`died fighting ${bossName} at ${pos()} `
          + `bossHp=${lastHp}/${startHp} windows=${windows}`);
      }
      const boss = enemies().find((e) => e.name === bossName);
      if (boss) {
        if (!seen) startHp = boss.health;
        seen = boss; lastHp = boss.health;
      } else if (seen) {
        killedBosses.add(bossName);
        fights.push({ boss: bossName,
          secs: Math.round((Date.now() - t0) / 1000),
          windows, playerHealth: p.health, money: money() });
        keys(false, false, false);
        p.controls.up.isDown = false;
        stopFire();
        await healUp(p.healthMax);
        return;
      }
      if (!boss) {
        if (Date.now() - t0 > 60000) {
          throw new Error(`fight ${bossName} boss never appeared at ${pos()}`);
        }
        await sleep(100); continue;
      }
      const now = Date.now();
      const grounded = p.body.blocked.down || p.body.touching.down;
      const dx = boss.x - p.x;
      const distBoss = Math.hypot(dx, boss.y - p.y);
      // Decoy bodies are hittable in hold/dazed; Conductor mobs
      // must die to open the window. Everything else: shieldDown.
      const bodies = bossName === 'boss12'
        ? (boss.bodies || []).filter((b) => b.active && !b.dead) : [];
      const mobs = bossName === 'boss11' && boss.aliveSummoned
        ? boss.aliveSummoned() : [];
      const vuln = alwaysVuln || !!boss.shieldDown
        || (bossName === 'boss12' && bodies.length > 0
          && boss.mode !== 'scatter');
      if (vuln && !wasVuln) windows++;
      wasVuln = vuln;
      let target = boss;
      const add = !vuln ? enemies()
        .filter((e) => e !== boss && !/^boss/.test(e.name || '')
          && Math.hypot(e.x - p.x, e.y - p.y) < 420)
        .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y)
          - Math.hypot(b.x - p.x, b.y - p.y))[0] : null;
      if (add) target = add;
      if (mobs.length && !boss.shieldDown) {
        target = mobs.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y)
          - Math.hypot(b.x - p.x, b.y - p.y))[0];
      } else if (bodies.length && boss.mode !== 'dazed') {
        target = bodies.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y)
          - Math.hypot(b.x - p.x, b.y - p.y))[0];
      }
      const tDist = Math.hypot(target.x - p.x, target.y - p.y);
      const wantFire = (vuln || target !== boss) && tDist < 650;
      aimFire(target,
        wantFire && weaponReady(p.leftWeapon),
        wantFire && tDist < 140 && weaponReady(p.rightWeapon));
      // W-heal while grounded and not about to jump: +4hp/s.
      const healWanted = grounded && p.health < p.healthMax
        && money() > 6 && (p.health <= 14 || (p.health <= 21 && money() > 120));
      p.controls.up.isDown = healWanted;
      window.__botProgress = { minFeetRow, pos: pos(), health: p.health,
        step: `fight ${bossName} hp${Math.round(boss.health)}/${startHp} mode${boss.mode || ''} step${boss.step ?? ''} `
          + `w${windows} money${money()}`,
        flapCount, wallJumps };
      const moveToward = (x, dead = 14) => keys(x - p.x < -dead, x - p.x > dead);
      const standoff = (want) => {
        if (Math.abs(dx) < want - 40) keys(dx > 0, dx < 0);
        else if (Math.abs(dx) > want + 60) keys(dx < 0, dx > 0);
        else if (now > strafeUntil) {
          strafeDir = -strafeDir; strafeUntil = now + 1300;
          keys(strafeDir < 0, strafeDir > 0);
        }
      };

      // ---- per-boss telegraph dodges / objectives ----
      // Sniper (boss9): laser curtain gap. High gap = jump as it
      // closes; low gap = stay grounded. Only fires in pop-out.
      if (bossName === 'boss9' && !vuln) {
        const sw = (boss.sweeps || []).filter((w) => w.stage === 'live')
          .sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x))[0];
        if (sw && sw.kind === 'high' && grounded
          && Math.abs(sw.x - p.x) < 200
          && Math.sign(p.x - sw.x) === sw.dir) {
          keys(sw.dir < 0, sw.dir > 0);
          await jump(420);
          continue;
        }
        if (sw && sw.kind === 'low') { keys(false, false); }
        else standoff(240);
        await sleep(50);
        continue;
      }
      // Duelist (boss7): drawn strike box. Jump low, exit tall,
      // dash if caught late. Stay in string-trigger range so the
      // punish window actually comes.
      if (bossName === 'boss7' && boss.act?.box) {
        const box = boss.act.box;
        const inBox = p.x > box.x0 - 24 && p.x < box.x1 + 24;
        const msLeft = boss.act.until - scene.time.now;
        if (inBox && boss.act.stage === 'wind') {
          if (box.high) {
            // Exit tall/leap boxes the moment they draw (leap is
            // centred on the player, 240px wide): waiting for the
            // flash leaves no time to cross it. Prefer exiting
            // toward arena centre over the nearer wall.
            let exitDir = p.x - box.x0 < box.x1 - p.x ? -1 : 1;
            const lo = (boss.arenaLeft ?? 0) + 150;
            const hi = (boss.arenaRight ?? 1e9) - 150;
            if (exitDir < 0 && p.x < lo) exitDir = 1;
            if (exitDir > 0 && p.x > hi) exitDir = -1;
            if (msLeft < 340 && await dash(exitDir)) { await sleep(50); continue; }
            keys(exitDir < 0, exitDir > 0);
          } else if (grounded && msLeft < 400) {
            // Low strike: jump ON the white flash (last 420ms).
            // Jumping at 680ms lands back in the box for the hit
            // (that was the old bot's repeated 4dmg at the wall).
            keys(dx < 0, dx > 0);
            await jump(420);
            continue;
          } else if (!box.high) {
            keys(false, false); // hold position until the flash
          }
          await sleep(50);
          continue;
        }
      }
      // Ritualist (boss6): fronts (30px, 300-400px/s, 4dmg) are
      // its only attack. Hop early (200px) moving WITH the front,
      // never toward the node through it; fronts persist into the
      // punish window, so this runs even while vulnerable.
      if (bossName === 'boss6') {
        const front = (boss.fronts || []).find((fr) => !fr.hit
          && Math.sign(p.x - fr.x) === fr.dir
          && Math.abs(p.x - fr.x) < 205);
        if (front && grounded && now - lastHop > 650) {
          lastHop = now;
          keys(front.dir < 0, front.dir > 0);
          await jump(320);
          continue;
        }
      }
      if (bossName === 'boss6' && !vuln) {
        const node = boss.nodes?.find(
          (n) => n.i === boss.sequence?.[boss.step]);
        if (node) {
          const ndx = node.x - p.x;
          if (node.ledge && feet() > node.y + 40) {
            // Jump line beside the ledge, not under it (bonk).
            if (Math.abs(ndx) < 125 && grounded) {
              keys(ndx > 0, ndx < 0);
            } else {
              moveToward(node.x);
              if (grounded && Math.abs(ndx) < 190 && now - lastHop > 700) {
                lastHop = now;
                await jump(420);
                continue;
              }
            }
          } else moveToward(node.x);
          await sleep(50);
          continue;
        }
      }
      // Choreographer (boss5): hurdle wall = jump it as it
      // arrives; gate = stay grounded; keep off the edge spikes.
      if (bossName === 'boss5' && !vuln) {
        const wall = (boss.walls || []).filter((w) => w.active
          && w.state === 'slide')
          .sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x))[0];
        if (wall && wall.kind === 'hurdle' && grounded
          && Math.sign(p.x - wall.x) === wall.dir
          && Math.abs(wall.x - p.x) < 150) {
          keys(wall.dir < 0, wall.dir > 0);
          await jump(420);
          continue;
        }
        if (wall && wall.kind === 'gate'
          && Math.sign(p.x - wall.x) === wall.dir
          && Math.abs(wall.x - p.x) < 130) {
          // Stay grounded: the gate's floor gap passes over a
          // standing player; running with it risks the spikes.
          keys(false, false);
          await sleep(50);
          continue;
        }
        const lo = (boss.arenaLeft ?? p.x - 400) + 170;
        const hi = (boss.arenaRight ?? p.x + 400) - 170;
        if (p.x < lo) keys(false, true);
        else if (p.x > hi) keys(true, false);
        else standoff(230);
        await sleep(50);
        continue;
      }
      // Rememberer (boss8): echo orbs burst where you were.
      // Dash out of a soon-bursting orb; otherwise never stop.
      if (bossName === 'boss8' && !vuln) {
        const orb = (boss.orbs || []).find((o) => o.stage !== 'done'
          && Math.hypot(o.x - p.x, o.y - p.y) < (o.r || 84) + 26
          && o.startAt + o.teleMs - scene.time.now < 520
          && o.startAt + o.teleMs - scene.time.now > -100);
        if (orb) {
          const dir = p.x >= orb.x ? 1 : -1;
          if (await dash(dir)) { await sleep(50); continue; }
          keys(dir < 0, dir > 0);
          if (grounded) { await jump(380); continue; }
        }
        if (now > strafeUntil) {
          strafeDir = -strafeDir; strafeUntil = now + 1050;
        }
        // Strafe around the boss's column so the descend window
        // starts close, but keep moving through the volley.
        const anchor = boss.x + strafeDir * 190;
        moveToward(anchor, 30);
        await sleep(50);
        continue;
      }
      // Flip (boss10): step off the dive shadow; when flipped,
      // live on the ledges (lava floor); punish the daze.
      if (bossName === 'boss10' && !vuln) {
        if (boss.mode === 'mark' && Math.abs(p.x - boss.markX) < 110) {
          const dir = p.x >= boss.markX ? 1 : -1;
          if (!(await dash(dir))) keys(dir < 0, dir > 0);
          await sleep(50);
          continue;
        }
        if (boss.flipped) {
          const ledges = (boss.ledges || []).filter((l) => l.active);
          const onLedge = ledges.some((l) => Math.abs(feet() - l.by) < 26
            && p.x > l.bx - 10 && p.x < l.bx + l.bw + 10);
          if (!onLedge && ledges.length) {
            const ledge = ledges.sort((a, b) =>
              Math.abs(a.bx + a.bw / 2 - p.x)
              - Math.abs(b.bx + b.bw / 2 - p.x))[0];
            moveToward(ledge.bx + ledge.bw / 2, 10);
            if (grounded && Math.abs(ledge.bx + ledge.bw / 2 - p.x) < 150
              && feet() > ledge.by + 30 && now - lastHop > 650) {
              lastHop = now;
              await jump(420);
              continue;
            }
            await sleep(50);
            continue;
          }
          standoff(200);
          await sleep(50);
          continue;
        }
        standoff(230);
        await sleep(50);
        continue;
      }
      // Reshuffler (boss13): climb the slab route to the link
      // pad; dodge debris columns; punish while linked (boss is
      // dragged beside the pad, so stay on/near it).
      if (bossName === 'boss13' && !vuln && boss.route) {
        const debris = (boss.debris || []).find((d) => !d.hit
          && Math.abs(d.x - p.x) < 70
          && d.liveAt - scene.time.now < 650);
        if (debris) {
          const dir = p.x >= debris.x ? 1 : -1;
          if (!(await dash(dir))) keys(dir < 0, dir > 0);
          await sleep(50);
          continue;
        }
        const slabs = [...(boss.route.slabs || [])]
          .filter((sl) => sl.active && sl.state === 'solid')
          .sort((a, b) => b.by - a.by); // lowest first
        const pad = boss.route.pad;
        // Next waypoint: lowest slab whose top is still above
        // our feet and that we are not standing on; else pad.
        let wp = null;
        for (const sl of slabs) {
          const standing = Math.abs(feet() - sl.by) < 24
            && p.x > sl.bx - 12 && p.x < sl.bx + sl.bw + 12;
          if (!standing && feet() > sl.by + 20) { wp = sl; break; }
          if (standing) continue;
        }
        const wx = wp ? wp.bx + wp.bw / 2 : pad.x + pad.w / 2;
        const wy = wp ? wp.by : pad.y;
        moveToward(wx, 12);
        if (grounded && feet() > wy + 36
          && Math.abs(wx - p.x) < 170 && now - lastHop > 650) {
          lastHop = now;
          await jump(420);
          continue;
        }
        await sleep(50);
        continue;
      }
      // Swarm Conductor (boss11): kill the choir, dodge lane
      // sweeps (low=jump, high=stay low) and the converge ball.
      if (bossName === 'boss11' && !vuln) {
        const lane = (boss.groups || []).find((g) => g.kind === 'lane'
          && g.stage !== 'tele' && g.stage !== 'done');
        if (lane && Math.abs(lane.x - p.x) < 170
          && Math.sign(p.x - lane.x) === lane.dir) {
          if (lane.lane === 'low' && grounded) {
            keys(lane.dir < 0, lane.dir > 0);
            await jump(400);
            continue;
          }
          if (lane.lane === 'high') keys(false, false);
          await sleep(50);
          continue;
        }
        const ball = (boss.groups || []).find((g) => g.kind === 'ball'
          && g.liveAt - scene.time.now < 600
          && Math.abs(g.x - p.x) < 110);
        if (ball) {
          const dir = p.x >= ball.x ? 1 : -1;
          if (!(await dash(dir))) keys(dir < 0, dir > 0);
          await sleep(50);
          continue;
        }
        if (target !== boss) {
          const tdx = target.x - p.x;
          if (Math.abs(tdx) < 170) keys(tdx > 0, tdx < 0);
          else if (Math.abs(tdx) > 320) keys(tdx < 0, tdx > 0);
          else keys(false, false);
        } else standoff(260);
        await sleep(50);
        continue;
      }
      // Decoy (boss12): bodies deal contact damage — shoot from
      // ~210px, jump/dash the blink slash, hug only the daze.
      if (bossName === 'boss12' && boss.mode !== 'dazed') {
        if ((boss.mode === 'slash' || boss.mode === 'blink')
          && distBoss < 240) {
          if (grounded) { keys(dx > 0, dx < 0); await jump(400); continue; }
        }
        if (target !== boss) {
          const tdx = target.x - p.x;
          if (Math.abs(tdx) < 180) keys(tdx > 0, tdx < 0);
          else if (Math.abs(tdx) > 300) keys(tdx < 0, tdx > 0);
          else keys(false, false);
          // Hop low bodies sliding into us.
          if (grounded && Math.abs(tdx) < 120
            && Math.abs(target.y - p.y) < 70 && now - lastHop > 900) {
            lastHop = now;
            await jump(380);
            continue;
          }
        } else standoff(240);
        await sleep(50);
        continue;
      }
      // Architect (boss4): surge = be airborne/on pylon; pylon
      // glyphs = don't stand there; dive = sidestep/dash.
      if (bossName === 'boss4') {
        if (boss.surgeState === 1 && grounded) {
          const pylons = (boss.pylons || []).filter((py) => py.active);
          const py = pylons.sort((a, b) =>
            Math.abs(a.x - p.x) - Math.abs(b.x - p.x))[0];
          if (py && Math.abs(py.x - p.x) > 60) {
            moveToward(py.x, 16);
            await sleep(50);
            continue;
          }
          if (!py || Math.abs(py.x - p.x) <= 60) {
            // Jump + flap to ride out the 0.65s electrified floor.
            await jump(420);
            if (p.canFlap) await flap();
            continue;
          }
        }
        const glyph = (boss.pendingPylons || [])
          .find((g) => Math.abs(g.x - p.x) < 70);
        if (glyph && grounded) {
          keys(p.x >= glyph.x, p.x < glyph.x);
          await sleep(50);
          continue;
        }
        if ((boss.diving || boss.windingUp) && boss.phase >= 3
          && distBoss < 330) {
          const dir = p.x >= boss.x ? 1 : -1;
          if (boss.diving && await dash(dir)) { await sleep(50); continue; }
          keys(dir < 0, dir > 0);
          await sleep(50);
          continue;
        }
      }
      // Generic projectile dodge (Sentinel skyfall/bursts,
      // Architect arc volley): a shot heading at us inside
      // 180px -> dash sideways if very close, else jump if the
      // shot is low / strafe if it is falling on our column.
      const shots = boss.bossShots || [];
      const threat = shots.find((sh) => {
        if (!sh.active || !sh.body) return false;
        const sx = sh.x - p.x; const sy = sh.y - p.y;
        const d = Math.hypot(sx, sy);
        if (d > 190 || d < 1) return false;
        const vx = sh.body.velocity.x; const vy = sh.body.velocity.y;
        const sp = Math.hypot(vx, vy);
        if (sp < 60) return false;
        return (-sx * vx - sy * vy) / (d * sp) > 0.82;
      });
      if (threat && (!vuln || alwaysVuln)) {
        const dir = p.x >= threat.x ? 1 : -1;
        if (Math.hypot(threat.x - p.x, threat.y - p.y) < 105
          && await dash(dir)) { await sleep(50); continue; }
        if (grounded && threat.y > p.y - 30 && now - lastHop > 800) {
          lastHop = now;
          keys(dir < 0, dir > 0);
          await jump(360);
          continue;
        }
        keys(dir < 0, dir > 0);
        await sleep(50);
        continue;
      }

      // ---- default positioning ----
      if (alwaysVuln) {
        // Kite: contact bosses (Sentinel 10dmg) chase at ~140px/s
        // vs player 250 — hold 320-400px and shurikan, never hug.
        // (Previously the vuln branch below hugged at 185px and
        // the boss walked into the bot for repeated 10s.)
        if (Math.abs(dx) < 300) {
          keys(dx > 0, dx < 0);
          if (Math.abs(dx) < 190 && await dash(dx > 0 ? -1 : 1)) {
            await sleep(50); continue;
          }
        } else if (Math.abs(dx) > 430) keys(dx < 0, dx > 0);
        else if (now > strafeUntil) {
          strafeDir = -strafeDir; strafeUntil = now + 1100;
          keys(strafeDir < 0, strafeDir > 0);
        }
        if (grounded && boss.slamArmed && Math.abs(dx) < 300
          && now - lastHop > 900) {
          lastHop = now;
          keys(dx > 0, dx < 0);
          await jump(400);
          continue;
        }
      } else if (vuln) {
        // Punish: hug for sword range only when contact is free
        // (boss5/4/3 deal contact damage: shurikan from 185px).
        const hug = (boss.damage || 0) > 0 && !boss.exposed ? 185 : 95;
        if (Math.abs(dx) > hug + 25) moveToward(boss.x, 8);
        else if (Math.abs(dx) < hug - 45) keys(dx > 0, dx < 0);
        else keys(false, false);
        if (grounded && boss.y < p.y - 150 && Math.abs(dx) < 190
          && now - lastHop > 750) {
          lastHop = now;
          await jump(420);
          continue;
        }
      } else if (p.health <= 8 && money() > 5) {
        // Retreat-heal while shielded (no DPS lost).
        keys(dx > 0, dx < 0);
        p.controls.up.isDown = grounded;
      } else {
        // Shielded: pre-position near where the window opens.
        standoff(bossName === 'boss7' ? 205 : 240);
      }
      await sleep(50);
    }
    throw new Error(`fight ${bossName} timeout at ${pos()} `
      + `bossHp=${lastHp}/${startHp} windows=${windows}`);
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
  let recoveries = 0;
  try {
  for (let i = 0; i < route.length; i++) {
    const step = route[i];
    try {
      const [kind, a, b, c] = step;
      if (kind === 'goto') await goto(a, b, c || {});
      else if (kind === 'portal') await portal(a, b);
      else if (kind === 'waitPlat') await waitPlat(a, b, c);
      else if (kind === 'wait') await sleep(a);
      else if (kind === 'arena') await arena(a);
      else if (kind === 'heal') await healUp(p.healthMax);
      else if (kind === 'attack') {
        if (document.attackButton) document.attackButton.isClicked = !!a;
        if (document.attackButton2) document.attackButton2.isClicked = !!a;
      } else if (kind === 'fight') await fight(a);
      else if (kind === 'chain') await chain(a);
      else throw new Error(`unknown step ${kind}`);
    } catch (e) {
      // Tower recovery: a fall / goto timeout mid-climb rewinds
      // the route to the tier the bot actually landed on and
      // re-climbs, like a human would. Deaths and fight failures
      // are terminal for the attempt (clean clear is gone).
      const recoverable = tierRows && stepTier
        && /^(fell below|goto .* timeout|portal .* timeout)/.test(e.message)
        && p.alive && recoveries < 40;
      if (!recoverable) throw e;
      recoveries++;
      const feetRow = Math.round(feet() / 32);
      if (feetRow < tierRows[stepTier[i]] - 3) {
        stepLog.push(`recover#${recoveries} ${e.message} -> skip step `
          + `${i} (already above) at ${pos()} hp${p.health}`);
        keys(false, false, false);
        p.controls.up.isDown = false;
        continue;
      }
      // Tier we are standing on, else the tier below us (the
      // segment that climbs from there is the one to redo).
      let tierIdx = tierRows.findIndex((y) => Math.abs(y - feetRow) <= 3);
      if (tierIdx < 0) {
        tierIdx = 0;
        for (let t = 0; t < tierRows.length; t++) {
          if (tierRows[t] > feetRow) tierIdx = t;
        }
      }
      // Rewind to the first step of that tier's segment (never
      // forward past where we failed).
      let j = stepTier.findIndex((t) => t === tierIdx);
      if (j < 0 || j > i) j = Math.max(0, i - 7);
      stepLog.push(`recover#${recoveries} ${e.message} -> step ${j} `
        + `(tier ${tierIdx}) at ${pos()} hp${p.health}`);
      i = j - 1;
      keys(false, false, false);
      p.controls.up.isDown = false;
      await sleep(300);
      continue;
    }
    stepLog.push(`[${Math.round((Date.now()-t0)/1000)}s] ${step[0]} ${step[1]},${step[2]} -> ${pos()} hp${p.health} money${money()}`);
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
    minFeetRow, flapCount, wallJumps, fights, recoveries, damageLog,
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
  const stepTier = [0];
  const push = (idx, ...steps) => {
    for (const st of steps) { route.push(st); stepTier.push(idx); }
  };
  for (let idx = 0; idx < tiers.length; idx++) {
    const y = tiers[idx];
    if (mid && y === tierOf(mid.row + 5)) {
      // Top up (meditate/W-heal) before walking into the arena.
      push(idx, ['heal'], ['goto', 30, y], ['fight', mid.name]);
    }
    if (idx === tiers.length - 1) {
      if (top && top !== mid) {
        push(idx, ['heal'], ['goto', 40, y], ['fight', top.name]);
      }
      push(idx, ['goto', Math.round(finish.x / 32), y,
        { tol: 40, timeout: 60000 }]);
      break;
    }
    const ny = tiers[idx + 1];
    if (idx % 2 === 0) {
      push(idx, ['goto', 48, y], ['goto', 53, y - 2, { jumpPower: 280 }],
        ['goto', 59, y - 6, { jumpPower: 280 }],
        ['goto', 65, y - 10, { jumpPower: 280 }], ['goto', 71, ny],
        ['goto', 64, ny - 2, { jumpAt: 70, tol: 20, recoverX: 71 }],
        ['goto', 54, ny, { jumpAt: 63, tol: 20, recoverX: 65 }]);
    } else {
      push(idx, ['goto', 32, y], ['goto', 25, y - 2, { jumpPower: 280 }],
        ['goto', 19, y - 6, { jumpPower: 280 }],
        ['goto', 13, y - 10, { jumpPower: 280 }], ['goto', 7, ny],
        ['goto', 13, ny - 2, { jumpAt: 8, tol: 20, recoverX: 7 }],
        ['goto', 22, ny, { jumpAt: 14, tol: 20, recoverX: 13 }]);
    }
  }
  return { route, stepTier, tierRows: tiers, tiers: tiers.length,
    spawnRow: tiers[0], topRow: tiers[tiers.length - 1] };
}

const manifest = JSON.parse(
  await readFile(join(mapsDir, 'manifest.json'), 'utf8'));
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required'],
});

// One attempt at one map: fresh context (fresh save/money/health),
// real editor-playtest route, bot drives real input flags only.
async function runAttempt(entry, attemptNo) {
  const mapJson = await readFile(join(mapsDir, entry.file), 'utf8');
  const context = await browser.newContext({
    // Small viewport: bot reads game state, not pixels, and
    // swiftshader frame rate (game speed) scales with pixels.
    viewport: { width: 480, height: 360 },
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
    let spec = entry.route; let plan = null;
    if (args.includes('--climb') || !spec) {
      plan = planTowerRoute(JSON.parse(mapJson));
      if (plan) {
        spec = { route: plan.route, tierRows: plan.tierRows,
          stepTier: plan.stepTier };
      }
    }
    const botPromise = page.evaluate(botInPage, spec);
    const progressTimer = setInterval(async () => {
      try {
        const pr = await page.evaluate(() => window.__botProgress);
        if (pr) console.log(`  …${entry.slug}#${attemptNo} ${pr.step} `
          + `pos ${pr.pos} highestRow ${pr.minFeetRow} hp ${pr.health} `
          + `flaps ${pr.flapCount} wallJumps ${pr.wallJumps}`);
      } catch { /* page busy/closed */ }
    }, 30000);
    let r;
    try { r = await botPromise; } finally { clearInterval(progressTimer); }
    const m = /Clear recorded: ([\d.]+)s/.exec(r.banner || '');
    const wallSecs = Math.round((Date.now() - started) / 1000);
    const result = {
      slug: entry.slug, title: entry.title,
      clearTime: m ? Number(m[1]) : null,
      arena: r.arena, health: r.health, endPos: r.endPos,
      minFeetRow: r.minFeetRow,
      plan: plan && { tiers: plan.tiers, spawnRow: plan.spawnRow,
        topRow: plan.topRow },
      flapCount: r.flapCount, wallJumps: r.wallJumps,
      recoveries: r.recoveries, fights: r.fights, damageLog: r.damageLog,
      error: m || r.arena ? null : (r.error || `no clean clear: ${r.banner}`),
      stepLog: r.stepLog, errors, attempt: attemptNo, wallSecs,
    };
    if (shotsDir) {
      await mkdir(shotsDir, { recursive: true });
      await page.screenshot({
        path: join(shotsDir, `${entry.slug}-${m ? 'finish' : 'fail'}.png`),
      }).catch(() => {});
    }
    return result;
  } catch (e) {
    return { slug: entry.slug, title: entry.title, clearTime: null,
      error: e.message, errors, attempt: attemptNo,
      wallSecs: Math.round((Date.now() - started) / 1000) };
  } finally {
    await context.close();
  }
}

async function runEntry(entry) {
  const tries = [];
  for (let a = 1; a <= attempts; a++) {
    const r = await runAttempt(entry, a);
    tries.push(r);
    const fights = (r.fights || [])
      .map((f) => `${f.boss}:${f.secs}s/w${f.windows}`).join(' ');
    if (r.clearTime != null) {
      console.log(`CLEAR ${entry.slug}: ${r.clearTime}s in-game `
        + `(attempt ${a}/${attempts}, hp ${r.health}, `
        + `recoveries ${r.recoveries}, fights ${fights}, `
        + `${r.wallSecs}s wall)`);
      return { ...r, attemptsUsed: a, tries: tries.map(summarizeTry) };
    }
    if (r.arena) {
      console.log(`ARENA ${entry.slug}: ${r.arena.boss} intro, `
        + `${r.arena.locks} locks (hp ${r.health}, ${r.wallSecs}s wall)`);
      return { ...r, attemptsUsed: a, tries: tries.map(summarizeTry) };
    }
    console.log(`PARTIAL ${entry.slug} attempt ${a}/${attempts}: `
      + `highestRow ${r.minFeetRow} ended ${r.endPos} hp ${r.health} `
      + `recoveries ${r.recoveries} fights ${fights || '-'} `
      + `(${r.error}) ${r.wallSecs}s wall`);
    if (r.damageLog?.length) {
      console.log('  damage: ' + r.damageLog.slice(-8).join(' | '));
    }
    if (r.stepLog) console.log('  ' + r.stepLog.join('\n  '));
  }
  // Best try = highest climb (smallest feet row), else last.
  const best = [...tries].sort((x, y) =>
    (x.minFeetRow ?? 1e9) - (y.minFeetRow ?? 1e9))[0];
  return { ...best, attemptsUsed: attempts, tries: tries.map(summarizeTry) };
}
function summarizeTry(r) {
  return { attempt: r.attempt, clearTime: r.clearTime,
    minFeetRow: r.minFeetRow, endPos: r.endPos, health: r.health,
    recoveries: r.recoveries, fights: r.fights, error: r.error,
    damageTail: (r.damageLog || []).slice(-6),
    wallSecs: r.wallSecs };
}

const entries = manifest.filter((e) => !only || only.includes(e.slug));
const results = [];
try {
  // Simple job pool: --jobs towers at once (each its own context).
  let next = 0;
  await Promise.all(Array.from(
    { length: Math.min(jobs, entries.length) }, async () => {
      while (next < entries.length) {
        const entry = entries[next++];
        results.push(await runEntry(entry));
      }
    }));
} finally {
  await browser.close();
  server.close();
}
results.sort((a, b) => entries.findIndex((e) => e.slug === a.slug)
  - entries.findIndex((e) => e.slug === b.slug));
const failures = results.filter((r) => r.clearTime == null && !r.arena).length;
if (outFile) {
  await writeFile(outFile, JSON.stringify(results, null, 1));
} else {
  // Merge with prior runs so --only runs accumulate clears. A
  // prior clear is never overwritten by a later partial.
  let prior = [];
  try {
    prior = JSON.parse(await readFile(
      join(mapsDir, 'playtest-results.json'), 'utf8'));
  } catch { /* first run */ }
  const merged = [...prior];
  for (const r of results) {
    const i = merged.findIndex((x) => x.slug === r.slug);
    if (i < 0) merged.push(r);
    else if (r.clearTime != null || merged[i].clearTime == null) {
      merged[i] = r;
    }
  }
  await writeFile(join(mapsDir, 'playtest-results.json'),
    JSON.stringify(merged, null, 1));
}
console.log('--- tower-bot summary ---');
for (const r of results) {
  console.log(r.clearTime != null
    ? `CLEAR   ${r.slug} ${r.clearTime}s (attempt ${r.attemptsUsed})`
    : r.arena
      ? `ARENA   ${r.slug} ${r.arena.boss}`
      : `PARTIAL ${r.slug} highestRow ${r.minFeetRow} (${r.error})`);
}
console.log(failures
  ? `playtest: ${failures}/${results.length} not cleared`
  : `playtest: all ${results.length} maps verified`);
process.exit(failures ? 1 : 0);
