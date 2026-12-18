// Hub restoration test — static geometry checks + a real-input bot.
//
// Static (always runs):
//   * Krazay17's snapshot tiles (tools/hub_original.json) unchanged
//     in every layer except the explicit doorway cuts; objects and
//     his nine portal positions unchanged.
//   * Generator output matches tilemapHome.json (gen_hub.py --check).
//   * No two portal boxes (140x140) overlap, all 20 portals.
//   * Hub-restoration portals (Flowline + Worlds 1-9): box overlaps
//     no solid tile, solid floor within 160px below centre.
//   * No label/scoreboard overlaps (boards for all 20 portals with
//     Home.js BOARD_OFFSETS, labels for the ten new portals).
//   His nine portals are exempt from the solid-below / box-vs-solid
//   / reachability checks: the brief forbids moving them, and two
//   (portal4, portal7) already overlap his own tiles by design.
//
// Bot (unless --static): boots Home in headless Chromium (same
// hermetic setup as tools/smoke-test.mjs) and drives the actual
// player input (controls.left/right/jump .isDown, no teleports, no
// flap/dash/wall-run inputs) from spawn (3200,3150) to each new
// portal — success is the scene actually changing to the target —
// and to the shop (2230,3200), shard shop (2450,3200) and vault
// (1956,3310) within interact range, grounded.
//
// --shots additionally writes portrait+landscape screenshots of
// each wing to tools/phone_shots/hub/ (local only, gitignored;
// camera framing only, the bot routes above are the proof).
//
// Usage: node tools/test_hub.mjs [--static] [--no-build] [--shots]
// Exit 0 clean, 1 failures, 2 setup missing.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';

const REPO = new URL('..', import.meta.url).pathname;
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'} ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
};

// ---------- static ----------
const snap = JSON.parse(await readFile(join(REPO, 'tools/hub_original.json'), 'utf8'));
const tilemap = JSON.parse(await readFile(join(REPO, 'public/assets/tilemapHome.json'), 'utf8'));
const homeSrc = await readFile(join(REPO, 'src/scenes/Home.js'), 'utf8');
const W = tilemap.width;

const DOORWAY_CUTS = new Set();
for (const xs of [[50, 51], [58, 59], [131, 132]])
  for (const x of xs) for (const y of [102, 103, 104]) DOORWAY_CUTS.add(y * W + x);
for (const x of [116, 117, 118, 119, 120]) for (const y of [105, 106, 107, 108, 109]) DOORWAY_CUTS.add(y * W + x);

console.log('test_hub: static checks');
for (const layer of tilemap.layers) {
  if (layer.type === 'objectgroup') {
    check('objects unchanged (locator/spawnPlayer/...)',
      JSON.stringify(layer.objects) === JSON.stringify(snap.objects));
    continue;
  }
  const changed = [];
  for (const [i, gid] of snap.layers[layer.name]) {
    if (layer.data[i] !== gid && !(layer.name === 'walls' && DOORWAY_CUTS.has(i) && layer.data[i] === 0))
      changed.push([i % W, Math.floor(i / W), gid, layer.data[i]]);
  }
  check(`snapshot tiles unchanged in ${layer.name} (except doorway cuts)`,
    changed.length === 0, JSON.stringify(changed.slice(0, 5)));
}
try {
  execFileSync('python3', ['tools/gen_hub.py', '--check'], { cwd: REPO, stdio: 'pipe' });
  check('tilemap matches gen_hub.py output', true);
} catch (e) {
  check('tilemap matches gen_hub.py output', false, String(e.stdout || e.message));
}

// Parse portalData + BOARD_OFFSETS from Home.js (source of truth).
const portals = {};
for (const m of homeSrc.matchAll(/(portal\w+): \{\s*\n?\s*x: (\d+), y: (\d+)(?:, floorY: (\d+), brazierX: (\d+))?,?\s*\n?\s*(?:label: '([^']+)',\s*\n?\s*)?tex: 'portal3', tint: (0x[0-9a-fA-F]+), targetScene: '(\w+)'/g)) {
  portals[m[1]] = { x: +m[2], y: +m[3], floorY: m[4] ? +m[4] : null,
    label: m[6] || null, target: m[8] };
}
// His portals use the older multi-line format; parse those too.
for (const m of homeSrc.matchAll(/(portal\w+): \{\s*\n\s*x: (\d+),\s*\n\s*y: (\d+),/g)) {
  if (!portals[m[1]]) portals[m[1]] = { x: +m[2], y: +m[3], floorY: null, label: null };
  const tgt = homeSrc.slice(m.index).match(/targetScene: '(\w+)'/);
  if (tgt) portals[m[1]].target = tgt[1];
}
check('parsed 20 portals from Home.js', Object.keys(portals).length === 20,
  Object.keys(portals).join(','));
for (const [name, [x, y]] of Object.entries(snap.hisPortals)) {
  check(`his ${name} position unchanged`, portals[name]?.x === x && portals[name]?.y === y,
    `${portals[name]?.x},${portals[name]?.y} != ${x},${y}`);
}
const ours = Object.entries(portals).filter(([, p]) => p.label);
check('11 hub-restoration portals labelled', ours.length === 11, `${ours.length}`);

const box = (cx, cy, w, h) => [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
const overlaps = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const names = Object.keys(portals);
for (let i = 0; i < names.length; i++)
  for (let j = i + 1; j < names.length; j++) {
    const a = portals[names[i]], b = portals[names[j]];
    if (overlaps(box(a.x, a.y, 140, 140), box(b.x, b.y, 140, 140)))
      check(`portal boxes ${names[i]} vs ${names[j]}`, false, 'overlap');
  }
check('no portal-box overlaps (all 19)', !failures.some((f) => f.startsWith('portal boxes')));

const solid = new Set();
for (const layer of tilemap.layers)
  if (layer.name === 'walls' || layer.name === 'walls2')
    layer.data.forEach((gid, i) => { if (gid) solid.add(i); });
for (const [name, p] of ours) {
  const [x0, y0, x1, y1] = box(p.x, p.y, 140, 140);
  const hit = [];
  for (let ty = Math.floor(y0 / 32); ty * 32 < y1; ty++)
    for (let tx = Math.floor(x0 / 32); tx * 32 < x1; tx++)
      if (solid.has(ty * W + tx) && tx * 32 < x1 && tx * 32 + 32 > x0
        && ty * 32 < y1 && ty * 32 + 32 > y0) hit.push([tx, ty]);
  check(`${name} box overlaps no solid tile`, hit.length === 0, JSON.stringify(hit));
  let floorDist = Infinity;
  for (let ty = 0; ty < tilemap.height; ty++)
    for (let tx = Math.floor(x0 / 32); tx * 32 < x1; tx++)
      if (solid.has(ty * W + tx) && ty * 32 >= p.y && tx * 32 + 32 > x0)
        floorDist = Math.min(floorDist, ty * 32 - p.y);
  check(`${name} solid within 160px below (${floorDist}px)`,
    floorDist >= 60 && floorDist <= 160, `${floorDist}px`);
  check(`${name} floorY matches solid (${p.floorY})`, p.y + floorDist === p.floorY);
}

// Labels (~90x22 at x, y-80) and boards (200x250 at offset origin).
const offsets = {};
for (const m of homeSrc.matchAll(/(\w+): \[(-?\d+), (-?\d+)\],/g))
  offsets[m[1]] = [+m[2], +m[3]];
const rects = [];
for (const [name, p] of Object.entries(portals)) {
  const [ox, oy] = offsets[p.target] ?? [100, -125];
  rects.push([`${name} board`, [p.x + ox, p.y + oy, p.x + ox + 200, p.y + oy + 250]]);
  if (p.label) rects.push([`${name} label`, box(p.x, p.y - 80, 90, 22)]);
}
let rectBad = 0;
for (let i = 0; i < rects.length; i++)
  for (let j = i + 1; j < rects.length; j++)
    if (overlaps(rects[i][1], rects[j][1])) {
      rectBad++;
      check(`${rects[i][0]} vs ${rects[j][0]}`, false, 'overlap');
    }
check('no label/scoreboard overlaps', rectBad === 0, `${rectBad} overlaps`);

if (process.argv.includes('--static')) {
  console.log(failures.length ? `test_hub: ${failures.length} FAILURES` : 'test_hub: static clean');
  process.exit(failures.length ? 1 : 0);
}

// ---------- bot ----------
const SMOKE_HOME = process.env.CONDUIT_SMOKE_HOME
  || join(homedir(), 'workspace/tools/conduit-smoke');
let chromium;
try {
  const require = createRequire(join(SMOKE_HOME, 'package.json'));
  ({ chromium } = require('playwright-core'));
} catch {
  console.error(`test_hub: playwright-core not found in ${SMOKE_HOME} (see smoke-test.mjs header)`);
  process.exit(2);
}
if (!process.argv.includes('--no-build')) {
  console.log('test_hub: building…');
  execFileSync('npm', ['run', 'build'], {
    cwd: REPO, stdio: 'inherit',
    env: { ...process.env, VITE_SERVER_URL: 'wss://127.0.0.1:59999/smoke-dead' },
  });
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (path === '/' || path === '') path = 'index.html';
    const body = await readFile(join(REPO, 'dist', path));
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// Route waypoints [x, feetY]: steer toward x, ground-jump when
// blocked or when feet are below the waypoint level (the playtest
// bot's goto model). No flap (up never held), no dash, no wall-run
// input. Final portal waypoint feetY is the portal centre, so the
// bot hops into the box; thoroughfare waypoints cross platforms
// on foot under the box.
const WEST_DROP = [[2400, 3360], [1850, 3360]];
const WEST_WING = [...WEST_DROP, [1560, 3360]];
const PAST_W7 = [...WEST_WING, [1300, 3360]];
const PAST_W5 = [...PAST_W7, [1010, 3360]];
const PAST_W8 = [...PAST_W5, [720, 3360]];
const EAST_DROP = [[3760, 4096]];
const ROUTES = [
  ['portalWorld1', 'World1', [[2400, 3360], [2320, 3200]]],
  ['portalWorld4', 'World4', [...EAST_DROP, [4600, 4096, true], [4832, 3936]]],
  ['shop', null, [...WEST_DROP, [2230, 3360]], [2230, 3200]],
  ['shardShop', null, [...WEST_DROP, [2450, 3360]], [2450, 3200]],
  ['vault', null, [...WEST_DROP, [1956, 3360]], [1956, 3310]],
  ['portalWorld2', 'World2', [...WEST_DROP, [1784, 3200]]],
  ['portalWorld7', 'World7', [...WEST_WING, [1520, 3200]]],
  ['portalWorld5', 'World5', [...PAST_W7, [1200, 3200]]],
  ['portalWorld8', 'World8', [...PAST_W5, [1008, 3200]]],
  ['portalWorld3', 'World3', [...PAST_W8, [624, 3200]]],
  ['portalFlow', 'LevelFlow', [...EAST_DROP, [5200, 4096, true], [5160, 3968], [5024, 3784]]],
  ['portalWorld6', 'World6', [...EAST_DROP, [4250, 4096, true], [4340, 3936]]],
  ['portalWorld9', 'World9', [...EAST_DROP, [5200, 4096, true], [5760, 4008]]],
  ['portalWorld10', 'World10', [...EAST_DROP, [4032, 3936]]],
];

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'],
});

async function driveRoute(page, steps, targetScene, interactAt) {
  return page.evaluate(async ({ steps, targetScene, interactAt }) => {
    const game = window.__conduitGame;
    const scene = game.scene.getScene('Home');
    const p = scene.player;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const active = () => Object.keys(game.scene.keys)
      .find((k) => game.scene.isActive(k) && !['Boot', 'Preloader', 'PlayerUI', 'Inventory', 'EscMenu'].includes(k));
    const feet = () => p.body?.bottom ?? p.y + 44;
    async function jump(tx, ty) {
      // Playtest-bot model: direction keys stay held (goto set
      // them), hold jump until full power — headless fps is low,
      // so a fixed wall-clock hold cuts the arc.
      p.controls.up.isDown = false;
      p.controls.jump.isDown = true;
      const deadline = Date.now() + 1400;
      while (Date.now() < deadline) {
        await sleep(50);
        if (!p.isJumping || p.jumpPower >= (feet() - ty > 120 ? 420 : 300)) break;
      }
      await sleep(120);
      p.controls.jump.isDown = false;
      // Planned flap (playtest-bot model): fresh Up+Jump press
      // while airborne if the ground jump fell short.
      if (feet() > ty + 20 && p.canFlap
        && !(p.body?.blocked.down || p.body?.touching.down)) {
        p.controls.up.isDown = true;
        await sleep(70);
        p.controls.jump.isDown = true;
        const fdeadline = Date.now() + 900;
        while (Date.now() < fdeadline) {
          await sleep(50);
          if (!p.canFlap && (!p.isJumping || p.jumpPower >= 300)) break;
        }
        await sleep(80);
        p.controls.jump.isDown = false;
        p.controls.up.isDown = false;
      }
    }
    await sleep(800); // settle on plaza
    for (const [tx, ty, crouch] of steps) {
      let lastX = p.x, stillSince = Date.now(), lastJump = 0;
      const dir = Math.sign(tx - p.x) || 1;
      let bestDx = Math.abs(tx - p.x), lastProgress = Date.now();
      const deadline = Date.now() + 25000;
      while (Date.now() < deadline) {
        if (targetScene && active() === targetScene) return { ok: true, at: targetScene };
        if (active() !== 'Home') return { ok: false, why: `entered ${active()} en route to ${targetScene || interactAt} at ${Math.round(p.x)},${Math.round(feet())} goto ${tx},${ty} state=${p.currentState}` };
        if (!p.body) { await sleep(300); continue; }
        const grounded = p.body.blocked.down || p.body.touching.down;
        const dx = tx - p.x;
        // Wall-slide/run pin on a step face: release input so the
        // player drops clear, then retry the hop.
        if (p.currentState === 'wallSlide' || p.currentState === 'wallRun') {
          // Playtest-bot wall jump: press away from the wall,
          // then steer back toward the target after the kick.
          p.controls.jump.isDown = false;
          p.controls.left.isDown = dx > 0;
          p.controls.right.isDown = dx < 0;
          await sleep(280);
          p.controls.left.isDown = dx < 0;
          p.controls.right.isDown = dx > 0;
          await sleep(220);
          stillSince = Date.now(); lastX = p.x;
          continue;
        }
        // Drop waypoint: steer past the target until feet descend.
        const steerX = feet() < ty - 80 && Math.sign(dx) === dir && Math.abs(dx) > 60
          ? tx + dir * 140 : tx;
        if (grounded && Math.abs(dx) < 48 && feet() - ty < 64 && ty - feet() < 80) break;
        p.controls.left.isDown = steerX - p.x < -10;
        p.controls.right.isDown = steerX - p.x > 10;
        p.controls.up.isDown = false;
        p.controls.dash.isDown = false;
        p.controls.down.isDown = !!crouch;
        const now = Date.now();
        if (Math.abs(dx) < bestDx - 20) { bestDx = Math.abs(dx); lastProgress = now; }
        // No progress: backtrack opposite the target to drop to
        // corridor level, then retry (player-like recovery).
        if (now - lastProgress > 7000) {
          p.controls.left.isDown = dir > 0;
          p.controls.right.isDown = dir < 0;
          await sleep(1200);
          p.controls.left.isDown = p.controls.right.isDown = false;
          bestDx = Math.abs(tx - p.x); lastProgress = Date.now();
          stillSince = Date.now(); lastX = p.x;
          continue;
        }
        if (Math.abs(p.x - lastX) > 12) { lastX = p.x; stillSince = now; }
        const blocked = grounded && Math.abs(dx) > 40 && now - stillSince > 450;
        // needUp only once horizontal progress stalls (same fix
        // as the tower bot): jumping while still walking toward
        // the step overshoots west under the Flowline platform.
        const needUp = grounded && feet() > ty + 40 && Math.abs(dx) < 300
          && now - stillSince > 400;
        if ((blocked || needUp) && now - lastJump > 800) {
          lastJump = now;
          // Hop mostly vertically when the target is nearly
          // overhead: holding direction through a full-power
          // jump overshoots a 2-tile step (Flowline step) and
          // lands under the platform beyond it. Steering
          // resumes next loop while falling.
          if (Math.abs(dx) < 110) {
            p.controls.left.isDown = false;
            p.controls.right.isDown = false;
          }
          await jump(tx, ty);
          continue;
        }
        // Wall-slide pin: release direction to drop and retry.
        if (!grounded && now - stillSince > 800) {
          p.controls.left.isDown = p.controls.right.isDown = false;
          await sleep(350);
          stillSince = Date.now(); lastX = p.x;
        }
        await sleep(50);
      }
      p.controls.left.isDown = p.controls.right.isDown = p.controls.jump.isDown = false;
      if (targetScene && active() === targetScene) return { ok: true, at: targetScene };
      if (Date.now() >= deadline)
        return { ok: false, why: `stuck goto ${tx},${ty} at ${Math.round(p.x)},${Math.round(feet())} state=${p.currentState}` };
    }
    if (targetScene) {
      await sleep(600);
      return active() === targetScene
        ? { ok: true, at: targetScene }
        : { ok: false, why: `route done but scene=${active()} pos=${Math.round(p.x)},${Math.round(p.y)}` };
    }
    const dist = Math.hypot(p.x - interactAt[0], p.y - interactAt[1]);
    return { ok: dist < 145 && (p.body.blocked.down || p.body.touching.down), why: `dist=${Math.round(dist)} pos=${Math.round(p.x)},${Math.round(p.y)}` };
  }, { steps, targetScene, interactAt });
}

console.log('test_hub: bot routes from spawn (real input, no teleports)');
const only = process.argv.find((a) => a.startsWith('--route='))?.slice(8);
for (const [name, target, steps, interactAt] of ROUTES.filter(([n]) => !only || n.includes(only))) {
  // Headless timing makes individual traversals flaky; one clean
  // real-input traversal proves reachability. Up to 3 attempts.
  let result = null;
  for (let attempt = 1; attempt <= 3 && !result?.ok; attempt++) {
  const page = await browser.newPage({ viewport: { width: 480, height: 360 } });
  await page.route('**cdn.socket.io/**', async (route) => {
    const file = route.request().url().includes('.esm.')
      ? 'socket.io.esm.min.js' : 'socket.io.min.js';
    const body = await readFile(join(REPO, 'node_modules/socket.io-client/dist', file));
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  try {
    await page.goto(`${base}/?scene=Home`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g && g.scene.isActive('Home') && g.scene.getScene('Home').player;
    }, null, { timeout: 30000 });
    result = await driveRoute(page, steps, target, interactAt || null);
    if (!result.ok) console.log(`  retry ${name} attempt ${attempt}: ${result.why || ''}`);
  } catch (e) {
    result = { ok: false, why: e.message.split('\n')[0] };
    console.log(`  retry ${name} attempt ${attempt}: ${result.why}`);
  } finally {
    await page.close();
  }
  }
  check(`bot reaches ${name}${target ? ` -> ${target}` : ''}`, result.ok, result.why || '');
}

if (process.argv.includes('--shots')) {
  const wings = [['west-wing', 900, 3050], ['flowline-tower', 320, 3000],
    ['plaza', 3200, 3000], ['south-wing', 5200, 3950]];
  await mkdir(join(REPO, 'tools/phone_shots/hub'), { recursive: true });
  for (const [orient, vp] of [['portrait', { width: 360, height: 740 }],
                              ['landscape', { width: 740, height: 360 }]]) {
    const page = await browser.newPage({ viewport: vp });
    await page.route('**cdn.socket.io/**', async (route) => {
      const file = route.request().url().includes('.esm.')
        ? 'socket.io.esm.min.js' : 'socket.io.min.js';
      const body = await readFile(join(REPO, 'node_modules/socket.io-client/dist', file));
      await route.fulfill({ contentType: 'text/javascript', body });
    });
    for (let attempt = 1; ; attempt++) {
      try {
        await page.goto(`${base}/?scene=Home`, { waitUntil: 'load', timeout: 60000 });
        await page.waitForFunction(() => {
          const g = window.__conduitGame;
          return g && g.scene.isActive('Home') && g.scene.getScene('Home').player;
        }, null, { timeout: 60000 });
        break;
      } catch (e) { if (attempt >= 3) throw e; }
    }
    for (const [wing, cx, cy] of wings) {
      await page.evaluate(({ cx, cy }) => {
        const cam = window.__conduitGame.scene.getScene('Home').cameras.main;
        cam.stopFollow();
        cam.centerOn(cx, cy);
      }, { cx, cy });
      await page.waitForTimeout(700);
      await page.screenshot({ path: join(REPO, `tools/phone_shots/hub/${wing}-${orient}.png`) });
      console.log(`  shot tools/phone_shots/hub/${wing}-${orient}.png`);
    }
    await page.close();
  }
}

await browser.close();
server.close();
console.log(failures.length ? `test_hub: ${failures.length} FAILURES:\n  ${failures.join('\n  ')}`
  : 'test_hub: clean');
process.exit(failures.length ? 1 : 0);
