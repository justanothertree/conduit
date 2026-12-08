#!/usr/bin/env node
// Headless playtest clears for the generated Yodo maps.
// Usage: node tools/playtest_yodo_maps.mjs [mapsDir] [--only slug]
//        [--no-build] [--shots dir]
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
  async function goto(tx, ty, opts = {}) {
    const targetX = tx * 32 + 16;
    const deadline = Date.now() + (opts.timeout || 90000);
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
        await jump(); continue;
      }
      const blocked = grounded && Math.abs(dx) > 40
        && now - stillSince > 500;
      const needUp = ty && !opts.noNeedUp && grounded
        && feet() > ty * 32 + 24 && Math.abs(dx) < 280;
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
    else if (kind === 'chain') await chain(a);
    else throw new Error(`unknown step ${kind}`);
    stepLog.push(`${step[0]} ${step[1]},${step[2]} -> ${pos()} hp${p.health}`);
    if (banner() || arenaInfo) break;
  }
  } catch (e) {
    routeError = e.message;
  }
  track();
  keys(false, false, false);
  const deadline = Date.now() + 6000;
  while (!banner() && Date.now() < deadline) await sleep(100);
  return {
    banner: banner(),
    arena: arenaInfo,
    raceTime: scene.raceTime ?? null,
    health: p.health,
    alive: p.alive,
    endPos: pos(),
    minFeetRow,
    error: routeError, stepLog,
    wallMs: Date.now() - t0,
  };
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
      const r = await page.evaluate(botInPage, entry.route);
      const m = /Clear recorded: ([\d.]+)s/.exec(r.banner || '');
      if (!m && !r.arena) {
        // Partial climb: record how high the bot got, still a
        // failure for clear/arena purposes.
        failures++;
        results.push({
          slug: entry.slug, title: entry.title, clearTime: null,
          arena: null, health: r.health, endPos: r.endPos,
          minFeetRow: r.minFeetRow, error: r.error || `no clean clear: ${r.banner}`,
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
        minFeetRow: r.minFeetRow, errors,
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
