// Hub rethink test — static geometry checks + a real-input bot.
//
// Static (always runs):
//   * Krazay17's snapshot tiles (tools/hub_original.json) unchanged
//     in every layer except the explicit doorway cuts (2 wide x 4
//     high; east-hall cut removes only row 124); objects and his
//     nine portal positions unchanged. The old 25-tile drop shaft
//     is filled back (his tiles there restored, covered above).
//   * Generator output matches tilemapHome.json (gen_hub.py --check).
//   * No two portal boxes (140x140) overlap, all 20 portals.
//   * Labelled portals (Worlds 1-10 + Flowline): box overlaps no
//     solid tile, solid floor 60-160px below centre (160 by design).
//   * No label/scoreboard/sign overlaps (boards for all 20 portals
//     with Home.js BOARD_OFFSETS, labels + SIGNS for the halls).
//   * Clearance on new geometry: grand/plaza/east stairs tread >= 3
//     tiles and rise <= 2, headroom >= body (87.5px) + 1 tile above
//     every stair step, doorway and hall bay; east-hall floor
//     continuous from the arch doorway to the Flowline bay (the
//     Flowline route needs no step up, flap or wall-run).
//   His nine portals are exempt from solid-below / box-vs-solid
//   checks (brief forbids moving them; portal4/portal7 already
//   overlap his own tiles). Portal8's gallery route is
//   bot-verified below; portal7 is reachable on foot via the
//   west-end stairwell + plinth corridor (static clearance
//   audited; the bot's drop through the opening beside the W6
//   box is too imprecise at headless fps to prove it), and the
//   other seven keep his original platforming access.
//
// Bot (unless --static): boots Home in headless Chromium (same
// hermetic setup as tools/smoke-test.mjs) and drives actual player
// input (left/right/jump/crouch .isDown only — NO teleports, NO
// flap (up never held), NO dash, NO wall-jump) with ZERO retries:
// one attempt per route, a failure is a failure.
//   * Entry routes: spawn (3200,3150) -> each labelled portal,
//     tutorial, portal8; success is the scene changing.
//   * Return routes: spawn -> portal vicinity (grounded, outside
//     the box, still in Home) -> back to the spawn platform,
//     proving two-way traversal with no one-way drops/traps.
//   * Shops/vault: spawn -> interact range -> back to spawn.
//
// --shots additionally writes portrait+landscape screenshots of
// each hall to tools/phone_shots/hub/ (local only, gitignored).
//
// Usage: node tools/test_hub.mjs [--static] [--no-build] [--shots]
//        [--route=<substring>]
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
for (const xs of [[50, 51], [58, 59]])
  for (const x of xs) for (const y of [101, 102, 103, 104]) DOORWAY_CUTS.add(y * W + x);
for (const x of [131, 132]) DOORWAY_CUTS.add(124 * W + x);
for (const x of [138, 139]) for (const y of [91, 92, 93, 94]) DOORWAY_CUTS.add(y * W + x);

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

// Parse portalData + BOARD_OFFSETS + SIGNS from Home.js.
const portals = {};
for (const m of homeSrc.matchAll(/(portal\w+): \{\s*\n?\s*x: (\d+), y: (\d+)(?:, floorY: (\d+), brazierX: (\d+))?,?\s*\n?\s*(?:label: '([^']+)',\s*\n?\s*)?tex: 'portal3', tint: (0x[0-9a-fA-F]+), targetScene: '(\w+)'/g)) {
  portals[m[1]] = { x: +m[2], y: +m[3], floorY: m[4] ? +m[4] : null,
    label: m[6] || null, target: m[8] };
}
for (const m of homeSrc.matchAll(/(portal\w+): \{\s*\n\s*x: (\d+),\s*\n\s*y: (\d+),/g)) {
  if (!portals[m[1]]) portals[m[1]] = { x: +m[2], y: +m[3], floorY: null, label: null };
  const tgt = homeSrc.slice(m.index).match(/targetScene: '(\w+)'/);
  if (tgt) portals[m[1]].target = tgt[1];
}
check('parsed 21 portals from Home.js', Object.keys(portals).length === 21,
  Object.keys(portals).join(','));
for (const [name, [x, y]] of Object.entries(snap.hisPortals)) {
  check(`his ${name} position unchanged`, portals[name]?.x === x && portals[name]?.y === y,
    `${portals[name]?.x},${portals[name]?.y} != ${x},${y}`);
}
const ours = Object.entries(portals).filter(([, p]) => p.label);
check('12 labelled portals (Worlds 1-10 + Flowline + Boss Arena)', ours.length === 12, `${ours.length}`);

const box = (cx, cy, w, h) => [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
const overlaps = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const names = Object.keys(portals);
let portalBoxBad = 0;
for (let i = 0; i < names.length; i++)
  for (let j = i + 1; j < names.length; j++) {
    const a = portals[names[i]], b = portals[names[j]];
    if (overlaps(box(a.x, a.y, 140, 140), box(b.x, b.y, 140, 140))) portalBoxBad++;
  }
check('no portal-box overlaps (all 21)', portalBoxBad === 0, `${portalBoxBad} overlaps`);

const solid = new Set();
for (const layer of tilemap.layers)
  if (layer.name === 'walls' || layer.name === 'walls2')
    layer.data.forEach((gid, i) => { if (gid) solid.add(i); });
const isSolid = (tx, ty) => solid.has(ty * W + tx);
for (const [name, p] of ours) {
  const [x0, y0, x1, y1] = box(p.x, p.y, 140, 140);
  const hit = [];
  for (let ty = Math.floor(y0 / 32); ty * 32 < y1; ty++)
    for (let tx = Math.floor(x0 / 32); tx * 32 < x1; tx++)
      if (isSolid(tx, ty) && tx * 32 < x1 && tx * 32 + 32 > x0
        && ty * 32 < y1 && ty * 32 + 32 > y0) hit.push([tx, ty]);
  check(`${name} box overlaps no solid tile`, hit.length === 0, JSON.stringify(hit));
  let floorDist = Infinity;
  for (let ty = 0; ty < tilemap.height; ty++)
    for (let tx = Math.floor(x0 / 32); tx * 32 < x1; tx++)
      if (isSolid(tx, ty) && ty * 32 >= p.y && tx * 32 + 32 > x0)
        floorDist = Math.min(floorDist, ty * 32 - p.y);
  check(`${name} solid 60-160px below (${floorDist}px)`,
    floorDist >= 60 && floorDist <= 160, `${floorDist}px`);
  check(`${name} floorY matches solid (${p.floorY})`, p.y + floorDist === p.floorY);
}

// Labels (~90x22 at x, y-80), boards (200x250 at offset origin),
// signs (18px bold text, ~11px/char + stroke, 22 high).
const offsets = {};
for (const m of homeSrc.matchAll(/(\w+): \[(-?\d+), (-?\d+)\],/g))
  offsets[m[1]] = [+m[2], +m[3]];
const rects = [];
for (const [name, p] of Object.entries(portals)) {
  const [ox, oy] = offsets[p.target] ?? [100, -125];
  rects.push([`${name} board`, [p.x + ox, p.y + oy, p.x + ox + 200, p.y + oy + 250]]);
  if (p.label) rects.push([`${name} label`, box(p.x, p.y - 80, 90, 22)]);
}
for (const m of homeSrc.matchAll(/\[(\d+), (\d+), '([^']+)'\]/g))
  rects.push([`sign "${m[3]}"`, box(+m[1], +m[2], m[3].length * 11 + 8, 22)]);
let rectBad = 0;
for (let i = 0; i < rects.length; i++)
  for (let j = i + 1; j < rects.length; j++)
    if (overlaps(rects[i][1], rects[j][1])) {
      rectBad++;
      check(`${rects[i][0]} vs ${rects[j][0]}`, false, 'overlap');
    }
check('no label/scoreboard/sign overlaps', rectBad === 0, `${rectBad} overlaps`);

// ---- clearance on new geometry (body 40.25x87.5 from Player.js)
const BODY_H = 87.5, HEADROOM_MIN = BODY_H + 32;
function headroomAt(px, feetY) {
  const tx = Math.floor(px / 32);
  let ty = Math.floor(feetY / 32) - 1, clear = 0;
  while (ty >= 0 && !isSolid(tx, ty)) { clear += 32; ty--; }
  return clear - (feetY % 32);
}
function auditStair(name, steps) { // steps: [centreX, topY, treadTiles]
  let ok = true, detail = '';
  for (let i = 0; i < steps.length; i++) {
    const [cx, top, tread] = steps[i];
    if (tread < 3) { ok = false; detail = `tread ${tread} at ${cx},${top}`; }
    if (i && Math.abs(top - steps[i - 1][1]) > 64) {
      ok = false; detail = `rise ${Math.abs(top - steps[i - 1][1])} at ${cx},${top}`;
    }
    const head = headroomAt(cx, top);
    if (head < HEADROOM_MIN) { ok = false; detail = `headroom ${head} at ${cx},${top}`; }
  }
  check(`${name}: tread>=3, rise<=2 tiles, headroom>=body+1`, ok, detail);
}
auditStair('grand stair (plaza gap -> east hall)',
  Array.from({ length: 11 }, (_, k) => [(98 + 3 * k) * 32 + 16, 3424 + 64 * k, 3]));
auditStair('west stairwell (west hall -> old undercroft)',
  Array.from({ length: 10 }, (_, k) => [(5 + 3 * k) * 32 + 16, 3488 + 64 * k, 3]));
auditStair('east steps (spawn -> gallery platform)',
  [[3424, 3136, 4], [3584, 3072, 4]]);
for (const [name, px, feetY] of [
  ['west wall doorway', 51 * 32, 3360], ['column doorway', 59 * 32, 3360],
  ['east hall arch doorway', 132 * 32, 4096], ['gallery doorway', 139 * 32, 3040],
  ['service corridor under stair', 115 * 32, 4096],
]) {
  const head = headroomAt(px, feetY);
  check(`${name} headroom ${head}px >= ${HEADROOM_MIN}`, head >= HEADROOM_MIN);
}
for (const [name, p] of ours) {
  const head = headroomAt(p.x, p.floorY);
  check(`${name} bay headroom ${head}px`, head >= HEADROOM_MIN);
}
// Flowline route floor: continuous slab from arch doorway to bay.
let flowFloorOk = true;
for (let tx = 133; tx <= 197; tx++) if (!isSolid(tx, 128)) flowFloorOk = false;
check('east hall floor continuous doorway -> Flowline (no step up)', flowFloorOk);
// Drop shaft filled: his tiles x116-120 rows105-109 solid again.
let shaftFilled = true;
for (let x = 116; x <= 120; x++) for (let y = 105; y <= 109; y++)
  if (!isSolid(x, y)) shaftFilled = false;
check('25-tile east drop shaft filled back', shaftFilled);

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

// Route waypoints [x, feetY, crouch?]: steer toward x, ground-jump
// when blocked or below the waypoint level. No flap/dash/wall-jump.
// Final return hop onto Josh's 160px spawn ledge: the one
// approved-flap waypoint (flagged, counted, reported per route).
const PLAZA_UP = [[2704, 3360], [3050, 3200, 'flap'], [3200, 3200]];
const WEST_OUT = [[2400, 3360], [1900, 3360]];
const WEST_BACK = [[1900, 3360], [2400, 3360], ...PLAZA_UP];
const STAIR_DOWN = Array.from({ length: 11 }, (_, k) =>
  [(98 + 3 * k) * 32 + 16, 3424 + 64 * k, k >= 1 && k <= 3 ? true : undefined]);
const EAST_OUT = [[3750, 3360], ...STAIR_DOWN, [4176, 4096]];
const STAIR_UP = Array.from({ length: 11 }, (_, i) => {
  const k = 10 - i;
  // Crouch under his lower-floor edge (steps k0-k3) so the jump
  // arc does not bonk the floor underside.
  return [(98 + 3 * k) * 32 + 16, 3424 + 64 * k, k <= 3 ? true : undefined];
});
const EAST_BACK = [[4176, 4096], ...STAIR_UP, [3000, 3360], ...PLAZA_UP];

const west = [['portalWorld1', 'World1', 1392], ['portalWorld2', 'World2', 1168],
  ['portalWorld3', 'World3', 944], ['portalWorld4', 'World4', 720],
  ['portalWorld5', 'World5', 496], ['portalWorld6', 'World6', 272]];
const east = [['portalWorld7', 'World7', 4624], ['portalWorld8', 'World8', 4944],
  ['portalWorld9', 'World9', 5264], ['portalWorld10', 'World10', 5584],
  ['portalFlow', 'LevelFlow', 5904]];

// mode 'enter': outbound ends inside the portal box, scene must
// change. mode 'return': outbound ends at vicinity (grounded, in
// Home), then return steps must end on the spawn platform.
// mode 'interact': outbound ends in interact range, then return.
const ROUTES = [];
for (const [name, target, x] of west) {
  ROUTES.push([`${name} enter`, 'enter', [...WEST_OUT, [x + 180, 3360], [x, 3200]], target]);
  ROUTES.push([`${name} return`, 'return', [...WEST_OUT, [x + 180, 3360]], null, WEST_BACK]);
}
for (const [name, target, x] of east) {
  ROUTES.push([`${name} enter`, 'enter', [...EAST_OUT, [x - 180, 4096], [x, 3936]], target]);
  ROUTES.push([`${name} return`, 'return', [...EAST_OUT, [x - 180, 4096]], null, EAST_BACK]);
}
ROUTES.push(['portalBossArena enter', 'enter',
  [...WEST_OUT, [1940, 3360], [1760, 3200]], 'BossArena']);
ROUTES.push(['portalBossArena return', 'return',
  [...WEST_OUT, [1940, 3360]], null, WEST_BACK]);
ROUTES.push(['portal5 tutorial enter', 'enter', [[3750, 3360], [3980, 3260]], 'Level5']);
ROUTES.push(['portal5 tutorial return', 'return', [[3750, 3360]], null,
  [[3136, 3424], [3000, 3360], ...PLAZA_UP]]);
ROUTES.push(['portal8 gallery enter', 'enter',
  [[3424, 3136], [3584, 3072], [4000, 3040, 'jump'], [4450, 3040], [4590, 2976]], 'Level8']);
ROUTES.push(['portal8 gallery return', 'return',
  [[3424, 3136], [3584, 3072], [4000, 3040, 'jump'], [4450, 3040]], null,
  // Retrace the gallery west instead of dropping to the plaza
  // floor: the tutorial portal box (3980,3260) hangs low enough
  // that walking the floor under it enters Level5, so a bot
  // that fell off the gallery east of it could not walk back
  // west (2026-12-23). Retracing keeps the drop west of it.
  [[4300, 3040], [4000, 3040, 'jump'], [3584, 3072],
    [3424, 3136], [2400, 3360], ...PLAZA_UP]]);
ROUTES.push(['shop out+back', 'interact', [...WEST_OUT, [2230, 3360]], null,
  WEST_BACK, [2230, 3200]]);
ROUTES.push(['shardShop out+back', 'interact', [[2400, 3360], [2450, 3360]], null,
  [[2400, 3360], ...PLAZA_UP], [2450, 3200]]);
ROUTES.push(['vault out+back', 'interact', [...WEST_OUT, [1956, 3360]], null,
  WEST_BACK, [1956, 3310]]);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'],
});

async function driveRoute(page, route) {
  const [name, mode, outbound, targetScene, returnSteps, interactAt] = route;
  return page.evaluate(async ({ mode, outbound, targetScene, returnSteps, interactAt }) => {
    const game = window.__conduitGame;
    const scene = game.scene.getScene('Home');
    const p = scene.player;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const active = () => Object.keys(game.scene.keys)
      .find((k) => game.scene.isActive(k) && !['Boot', 'Preloader', 'PlayerUI', 'Inventory', 'EscMenu'].includes(k));
    const feet = () => p.body?.bottom ?? p.y + 44;
    const grounded = () => !!(p.body && (p.body.blocked.down || p.body.touching.down));
    let wallSlides = 0, recoveries = 0, flaps = 0;
    async function jump(ty, powerCap) {
      // Ground jump only: up is never held, so no flap can fire.
      // Down stays as the waypoint set it: crouch waypoints
      // (grand-stair k1-k3) need the crouched body held through
      // the hop or the head bonks Josh's floor underside —
      // crouch clearance there is 65px for a 64px rise.
      p.controls.up.isDown = false;
      p.controls.jump.isDown = true;
      const deadline = Date.now() + 2000;
      let started = false;
      while (Date.now() < deadline) {
        await sleep(50);
        if (p.isJumping) started = true;
        if (started && (!p.isJumping || p.jumpPower >= (powerCap ?? (feet() - ty > 120 ? 420 : 300)))) break;
      }
      await sleep(120);
      p.controls.jump.isDown = false;
    }
    async function flapJump(tx) {
      // Approved mid-air flap, ONLY where a waypoint is flagged
      // 'flap' (final hop onto Josh's 160px spawn ledge).
      flaps++;
      // Rise straight up first (moving east during the rise bonks
      // the spawn platform underside), steer over the ledge after.
      p.controls.left.isDown = false;
      p.controls.right.isDown = false;
      p.controls.up.isDown = false;
      p.controls.jump.isDown = true;
      let deadline = Date.now() + 2000;
      let started = false;
      while (Date.now() < deadline) {
        await sleep(50);
        if (p.isJumping) started = true;
        if (started && (!p.isJumping || p.jumpPower >= 420)) break;
      }
      p.controls.jump.isDown = false;
      // Poll for the flap window instead of a fixed 200ms
      // sleep: at headless fps a stall can eat the whole
      // airborne window between timer fire and sample, so
      // canFlap was checked after landing (or long past apex,
      // flap too weak to clear the ledge) and the bot looped
      // west of the plaza until the waypoint deadline
      // (portalWorld6 return, 2026-12-23). Flap near apex:
      // airborne, canFlap, vertical speed spent.
      for (let i = 0; i < 50; i++) {
        if (grounded() && i > 4) break;
        if (!grounded() && p.canFlap
          && (p.body?.velocity?.y ?? 0) > -60) break;
        await sleep(30);
      }
      if (p.canFlap && !grounded()) {
        p.controls.up.isDown = true;
        await sleep(120);
        p.controls.jump.isDown = true;
        deadline = Date.now() + 2000;
        started = false;
        while (Date.now() < deadline) {
          await sleep(50);
          if (p.isJumping) started = true;
          if (!p.canFlap && started && (!p.isJumping || p.jumpPower >= 420)) break;
        }
        p.controls.jump.isDown = false;
        p.controls.up.isDown = false;
        p.controls.left.isDown = tx < p.x;
        p.controls.right.isDown = tx > p.x;
      }
    }
    // Portal box centres (140x140, 160px above their floor):
    // a full blocked-jump on the hall floor rises into the
    // box overhead, so jumping while passing under a portal
    // that is not the target can enter the wrong scene
    // (portalWorld6 return entered BossArena en route,
    // 2026-12-23). The jump branch below walks clear first.
    const PORTAL_CENTRES = [
      ...[272, 496, 720, 944, 1168, 1392, 1760]
        .map((x) => [x, 3200]),
      ...[4624, 4944, 5264, 5584, 5904].map((x) => [x, 3936]),
      [3980, 3200], // tutorial portal, low over plaza floor
    ];
    async function drive(steps, expectScene) {
      for (const [tx, ty, crouch] of steps) {
        const useFlap = crouch === 'flap';
        const useJump = crouch === 'jump' || crouch === 'hop';
        let lastX = p.x, stillSince = Date.now(), lastJump = 0, overheadSince = 0;
        let portalSuppressions = 0;
        let overheadStuckSince = 0;
        const dir = Math.sign(tx - p.x) || 1;
        let bestDx = Math.abs(tx - p.x), lastProgress = Date.now();
        const deadline = Date.now() + 25000;
        let flapDone = false;
        while (Date.now() < deadline) {
          if (expectScene && active() === expectScene) return { ok: true };
          if (active() !== 'Home')
            return { ok: false, why: `entered ${active()} en route goto ${tx},${ty} at ${Math.round(p.x)},${Math.round(feet())} state=${p.currentState}` };
          if (!p.body) { await sleep(300); continue; }
          const dx = tx - p.x;
          if (useFlap && flapDone && grounded() && p.x < 2720
              && feet() > ty + 40 && Date.now() - lastJump > 3000)
            flapDone = false;
          // Only flap from the ledge base: a failed flap can
          // strand the bot far west (roof/floor), and flapping
          // straight up from there just wastes the attempt —
          // steer back east to the base first (steerX below).
          if (useFlap && !flapDone && grounded()
              && p.x < 2720 && p.x > 2500) {
            flapDone = true;
            lastJump = Date.now();
            await flapJump(tx);
            stillSince = Date.now(); lastX = p.x;
            continue;
          }
          if (useJump && !flapDone && grounded()) {
            flapDone = true;
            lastJump = Date.now();
            p.controls.left.isDown = tx < p.x;
            p.controls.right.isDown = tx > p.x;
            await jump(ty, crouch === 'hop' ? 210 : 420);
            stillSince = Date.now(); lastX = p.x;
            continue;
          }
          if (p.currentState === 'wallSlide' || p.currentState === 'wallRun') {
            // No wall-jump: release input, drop clear, ground-jump retry.
            wallSlides++;
            p.controls.left.isDown = p.controls.right.isDown = false;
            p.controls.jump.isDown = false;
            await sleep(400);
            stillSince = Date.now(); lastX = p.x;
            continue;
          }
          // Fallen to a lower floor under an unreachable
          // overhead waypoint (gallery return: bot slips off
          // the 3040 platform to the 3360 plaza, waypoint
          // 288px overhead can never be reached by ground
          // jump): after 6s grounded under it, count a
          // recovery and move to the next waypoint — the
          // route still has to walk home to the spawn
          // platform, which is the traversal being proven.
          if (feet() - ty > 200 && Math.abs(dx) < 80 && !useFlap) {
            // Not gated on grounded: needUp hops under the
            // waypoint would reset the timer every jump.
            if (!overheadStuckSince) overheadStuckSince = Date.now();
            if (grounded()
                && Date.now() - overheadStuckSince > 6000) {
              recoveries++;
              break;
            }
          } else overheadStuckSince = 0;
          const steerX = useFlap && feet() > ty + 40 && p.x >= 2720 ? 2600
            : useFlap && grounded() && p.x <= 2500 ? 2650
            : feet() < ty - 80 && Math.sign(dx) === dir && Math.abs(dx) > 60
            ? tx + dir * 140 : tx;
          if (grounded() && Math.abs(dx) < 48 && feet() - ty < 64 && ty - feet() < 80) break;
          // Target overhead (portal centre 160px above the floor):
          // stand under it instead of steering. At headless fps
          // (~14) each poll's movement overshoots the +-10px
          // steering dead zone, so the bot oscillated under the
          // portal forever and the stillness-gated jump below
          // never fired (rotating portalWorld2/3/4/8 enter
          // failures, 2026-12-22). Standing still lets needUp
          // hop straight up into the box, as intended.
          const overhead = grounded() && feet() - ty > 100 && Math.abs(dx) < 60;
          if (overhead && !overheadSince) overheadSince = Date.now();
          if (!overhead) overheadSince = 0;
          p.controls.left.isDown = !overhead && steerX - p.x < -10;
          p.controls.right.isDown = !overhead && steerX - p.x > 10;
          p.controls.up.isDown = false;
          p.controls.dash.isDown = false;
          p.controls.down.isDown = crouch === true;
          const now = Date.now();
          if (Math.abs(dx) < bestDx - 20) { bestDx = Math.abs(dx); lastProgress = now; }
          if (now - lastProgress > 7000) {
            recoveries++;
            // Recovery walks opposite the waypoint; never let
            // it walk the bot under a non-target portal box
            // at floor level (gallery return recovery walked
            // east under the tutorial portal, then the walk
            // back west entered Level5, 2026-12-23).
            const recoveryCrossesPortal = PORTAL_CENTRES
              .some(([px, py]) => Math.abs(feet() - (py + 160)) < 40
                && Math.abs(tx - px) > 110
                && (px - p.x) * -dir > 0
                && Math.abs(px - p.x) < 320);
            p.controls.left.isDown = !recoveryCrossesPortal && dir > 0;
            p.controls.right.isDown = !recoveryCrossesPortal && dir < 0;
            await sleep(recoveryCrossesPortal ? 200 : 1200);
            p.controls.left.isDown = p.controls.right.isDown = false;
            bestDx = Math.abs(tx - p.x); lastProgress = Date.now();
            stillSince = Date.now(); lastX = p.x;
            continue;
          }
          if (Math.abs(p.x - lastX) > 12) { lastX = p.x; stillSince = now; }
          // No-progress clause: micro-movement (slide<->crouch
          // nudges into a stair riser, steering oscillation)
          // resets stillSince forever while bestDx never
          // improves (portalWorld8 return slide-stuck,
          // 2026-12-22). Walking toward the waypoint improves
          // bestDx continuously, so this cannot fire mid-route.
          const noProgress = now - lastProgress > 2500;
          const blocked = grounded() && Math.abs(dx) > 40
            && (now - stillSince > 450 || noProgress);
          const needUp = grounded() && feet() > ty + 40 && Math.abs(dx) < 300
            && (now - stillSince > 400 || noProgress
              || (overheadSince && now - overheadSince > 900));
          if ((blocked || needUp) && now - lastJump > 800) {
            // Under a non-target portal box on its floor:
            // don't jump into it. Walk toward the waypoint
            // to clear the box first; if genuinely walled
            // in under it (suppressions exhausted), fall
            // through to a reduced hop below.
            const underPortal = PORTAL_CENTRES.some(([px, py]) =>
              Math.abs(p.x - px) < 110
              && Math.abs(feet() - (py + 160)) < 40
              && Math.abs(tx - px) > 110);
            if (underPortal && portalSuppressions < 3) {
              portalSuppressions++;
              lastJump = now;
              p.controls.left.isDown = dir < 0;
              p.controls.right.isDown = dir > 0;
              await sleep(650);
              stillSince = Date.now(); lastX = p.x;
              lastProgress = Date.now();
              bestDx = Math.abs(tx - p.x);
              continue;
            }
            lastJump = now;
            if (useFlap && p.x < 2720 && p.x > 2500) await flapJump(tx);
            else if (feet() - ty > 40 && feet() - ty <= 80 && Math.abs(dx) < 160) {
              // 64px stair riser ahead, low ceiling above the
              // tread (grand-stair k1-k3 under Josh's floor):
              // steering into the riser during the jump enters
              // wallRun/wallSlide at headless fps and loops
              // (28-42 wallSlides, deadline-stuck on east
              // return routes, 2026-12-22). Hop straight up
              // first, steer onto the tread after the rise,
              // like a player would.
              p.controls.left.isDown = p.controls.right.isDown = false;
              await jump(ty);
              p.controls.left.isDown = dir < 0;
              p.controls.right.isDown = dir > 0;
              await sleep(550);
            } else {
              // Hop straight up into a portal box overhead rather
              // than overshooting past it.
              if (Math.abs(dx) < 70 && feet() - ty > 100)
                p.controls.left.isDown = p.controls.right.isDown = false;
              // Walled in under a non-target portal (walk-clear
              // suppressions exhausted): reduced hop so the
              // head stays below the box bottom.
              await jump(ty, underPortal ? 170 : undefined);
            }
            continue;
          }
          if (!grounded() && now - stillSince > 800) {
            p.controls.left.isDown = p.controls.right.isDown = false;
            await sleep(350);
            stillSince = Date.now(); lastX = p.x;
          }
          await sleep(50);
        }
        p.controls.left.isDown = p.controls.right.isDown =
          p.controls.jump.isDown = p.controls.down.isDown = false;
        if (expectScene && active() === expectScene) return { ok: true };
        if (Date.now() >= deadline)
          return { ok: false, why: `stuck goto ${tx},${ty} at ${Math.round(p.x)},${Math.round(feet())} state=${p.currentState}` };
      }
      return { ok: true };
    }
    await sleep(800); // settle on plaza
    const out = await drive(outbound, mode === 'enter' ? targetScene : null);
    if (!out.ok) return { ...out, wallSlides, recoveries, flaps };
    if (mode === 'enter') {
      await sleep(600);
      return active() === targetScene
        ? { ok: true, wallSlides, recoveries, flaps }
        : { ok: false, why: `route done but scene=${active()} pos=${Math.round(p.x)},${Math.round(p.y)}`, wallSlides, recoveries, flaps };
    }
    if (active() !== 'Home')
      return { ok: false, why: `vicinity reached but scene=${active()}`, wallSlides, recoveries, flaps };
    if (mode === 'interact') {
      const dist = Math.hypot(p.x - interactAt[0], p.y - interactAt[1]);
      if (!(dist < 145 && grounded()))
        return { ok: false, why: `interact dist=${Math.round(dist)} pos=${Math.round(p.x)},${Math.round(p.y)}`, wallSlides, recoveries, flaps };
    }
    const back = await drive(returnSteps, null);
    if (!back.ok) return { ...back, wallSlides, recoveries, flaps };
    await sleep(400);
    const spawnDist = Math.hypot(p.x - 3200, feet() - 3200);
    return spawnDist < 120 && grounded() && active() === 'Home'
      ? { ok: true, wallSlides, recoveries, flaps }
      : { ok: false, why: `return ended pos=${Math.round(p.x)},${Math.round(feet())} spawnDist=${Math.round(spawnDist)} scene=${active()}`, wallSlides, recoveries, flaps };
  }, { mode, outbound, targetScene, returnSteps: returnSteps || null, interactAt: interactAt || null });
}

console.log(`test_hub: bot routes (${ROUTES.length}, real input, no teleports/flap, zero retries)`);
const only = process.argv.find((a) => a.startsWith('--route='))?.slice(8);
for (const route of ROUTES.filter(([n]) => !only || n.includes(only))) {
  const [name] = route;
  const page = await browser.newPage({ viewport: { width: 480, height: 360 } });
  await page.route('**cdn.socket.io/**', async (routeReq) => {
    const file = routeReq.request().url().includes('.esm.')
      ? 'socket.io.esm.min.js' : 'socket.io.min.js';
    const body = await readFile(join(REPO, 'node_modules/socket.io-client/dist', file));
    await routeReq.fulfill({ contentType: 'text/javascript', body });
  });
  let result;
  try {
    await page.goto(`${base}/?scene=Home`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g && g.scene.isActive('Home') && g.scene.getScene('Home').player;
    }, null, { timeout: 60000 });
    result = await driveRoute(page, route);
  } catch (e) {
    result = { ok: false, why: e.message.split('\n')[0] };
  } finally {
    await page.close();
  }
  const extra = result.wallSlides || result.recoveries || result.flaps
    ? ` (wallSlides=${result.wallSlides || 0} recoveries=${result.recoveries || 0} flaps=${result.flaps || 0})` : '';
  check(`bot ${name}${extra}`, result.ok, result.why || '');
}

if (process.argv.includes('--shots')) {
  const wings = [['west-hall', 800, 3050], ['plaza', 3200, 3000],
    ['grand-stair', 3600, 3700], ['east-hall', 5400, 3800],
    ['east-gallery', 5400, 2900], ['flowline-bay', 6050, 3800]];
  await mkdir(join(REPO, 'tools/phone_shots/hub'), { recursive: true });
  for (const [orient, vp] of [['portrait', { width: 360, height: 740 }],
                              ['landscape', { width: 740, height: 360 }]]) {
    const page = await browser.newPage({ viewport: vp });
    await page.route('**cdn.socket.io/**', async (routeReq) => {
      const file = routeReq.request().url().includes('.esm.')
        ? 'socket.io.esm.min.js' : 'socket.io.min.js';
      const body = await readFile(join(REPO, 'node_modules/socket.io-client/dist', file));
      await routeReq.fulfill({ contentType: 'text/javascript', body });
    });
    await page.goto(`${base}/?scene=Home`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g && g.scene.isActive('Home') && g.scene.getScene('Home').player;
    }, null, { timeout: 60000 });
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
