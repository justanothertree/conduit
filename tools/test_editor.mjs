// Editor play-test loop tests (Part 3): palette completeness vs
// the spawn registry, inline validation messages, and the full
// in-page loop in headless Chromium at 360px portrait — search,
// place, play from cursor, ghost recording, P snap-back with
// map/camera/palette/undo preserved, play from spawn, race-mode
// restrictions. Hermetic like smoke: builds with a dead server URL.
//
// Usage: node tools/test_editor.mjs [--no-build]
// Exit 0 = clean, 1 = failures, 2 = setup missing.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';

const REPO = new URL('..', import.meta.url).pathname;
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log(`  ok ${msg}`); };

// ---------- static palette/registry audit ----------
console.log('palette vs registry:');
const editorSrc = readFileSync(join(REPO, 'src/domStuff/editor.js'), 'utf8');
const baseSrc = readFileSync(join(REPO, 'src/scenes/_basegame.js'), 'utf8');
const serverSrc = readFileSync(join(REPO, 'server/mapValidation.js'), 'utf8');

const paletteBlock = editorSrc.match(/const OBJECT_TYPES = \[([\s\S]*?)\n\];/)[1];
const palette = [...paletteBlock.matchAll(
  /\['(spawn[A-Za-z0-9]+)', '([^']+)', '[^']+', '([^']+)'/g)]
  .map((m) => ({ name: m[1], label: m[2], tag: m[3] }));
const paletteNames = palette.map((p) => p.name);
ok(new Set(paletteNames).size === paletteNames.length, 'palette names unique');
ok(new Set(palette.map((p) => p.tag)).size === palette.length,
  'palette marker tags unique (no ST/SP collisions)');

const allowlist = (src) => new Set(
  [...src.match(/SPAWN_ALLOWLIST = new Set\(\[([\s\S]*?)\]\)/)[1]
    .matchAll(/'(spawn[A-Za-z0-9]+)'/g)].map((m) => m[1]));
const clientAllow = allowlist(baseSrc);
const serverAllow = allowlist(serverSrc);
for (const name of clientAllow) {
  ok(paletteNames.includes(name), `${name} placeable in palette`);
}
for (const name of paletteNames) {
  ok(clientAllow.has(name) && serverAllow.has(name),
    `${name} in client+server registries`);
}
for (const label of ['Bellcrab', 'Strider', 'Spool', 'Cinder', 'Glasswright', 'Loomweaver',
  'Floodwarden', 'Bellwright', 'Orrery', 'Counterweight', 'Sniper',
  'Sunman']) {
  ok(palette.some((p) => p.label === label), `${label} browsable by label`);
}

const catBlock = editorSrc.match(/const OBJECT_CATEGORIES = \[([\s\S]*?)\n\];/)[1];
const categories = {};
for (const m of catBlock.matchAll(/\['(\w+)', \[([\s\S]*?)\]\]/g)) {
  categories[m[1]] = [...m[2].matchAll(/'(spawn[A-Za-z0-9]+)'/g)].map((x) => x[1]);
}
const categorised = Object.values(categories).flat();
ok(categorised.length === paletteNames.length
  && new Set(categorised).size === paletteNames.length
  && paletteNames.every((n) => categorised.includes(n)),
  'every palette object in exactly one category');

const enemySet = new Set(
  [...editorSrc.match(/ENEMY_SPAWN_NAMES = new Set\(\[([\s\S]*?)\]\)/)[1]
    .matchAll(/'(spawn[A-Za-z0-9]+)'/g)].map((m) => m[1]));
const enemyPalette = [...categories.Enemies, ...categories.Bosses].sort();
assert.deepEqual(enemyPalette, [...enemySet].sort());
passed++; console.log('  ok race ban set == Enemies+Bosses palette');
ok(enemySet.has('spawnBoss15'), 'Floodwarden (spawnBoss15) banned in race maps');

// Start clearance wiring: cursor and spawn starts in EditorLevel
// must go through the clearance helper (the browser loop below
// drives both embedded cases end to end).
const editorLevelSrc = readFileSync(
  join(REPO, 'src/scenes/EditorLevel.js'), 'utf8');
ok(/export function findClearEditorStart/.test(editorLevelSrc)
  && (editorLevelSrc.match(/_clearEditorStart\(/g) ?? []).length >= 3,
  'cursor + spawn starts clearance-checked in EditorLevel');

// ---------- browser loop ----------
const SMOKE_HOME = process.env.CONDUIT_SMOKE_HOME
  || join(homedir(), 'workspace/tools/conduit-smoke');
let chromium;
try {
  const require = createRequire(join(SMOKE_HOME, 'package.json'));
  ({ chromium } = require('playwright-core'));
} catch {
  console.error(`test_editor: playwright-core not found in ${SMOKE_HOME}`);
  process.exit(2);
}
if (!process.argv.includes('--no-build')) {
  console.log('test_editor: building…');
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
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (path === '/' || path === '.') path = 'index.html';
    const body = await readFile(join(REPO, 'dist', path));
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

function seedMap(objects, mode = null) {
  const width = 60, height = 30;
  const blank = () => new Array(width * height).fill(0);
  const walls = blank();
  for (let x = 0; x < width; x++) walls[(height - 2) * width + x] = 157;
  const layer = (id, name, data) => ({
    data, height, id, name, opacity: 1, type: 'tilelayer',
    visible: true, width, x: 0, y: 0,
  });
  const map = {
    compressionlevel: -1, height, infinite: false, nextlayerid: 6,
    nextobjectid: 99, orientation: 'orthogonal', renderorder: 'right-down',
    tiledversion: '1.10.2', tileheight: 32, tilewidth: 32,
    type: 'map', version: '1.10', width,
    layers: [
      layer(1, 'layer1', blank()), layer(2, 'layer2', blank()),
      {
        draworder: 'topdown', id: 3, name: 'objects', opacity: 1,
        type: 'objectgroup', visible: true, x: 0, y: 0, objects,
      },
      layer(4, 'walls', walls), layer(5, 'walls2', blank()),
    ],
    tilesets: [{
      columns: 30, firstgid: 1, image: 'tilesheet.png',
      imageheight: 960, imagewidth: 960, margin: 0, name: 'tilesheet',
      spacing: 0, tilecount: 900, tileheight: 32, tilewidth: 32,
    }],
  };
  if (mode) map.properties = [{ name: 'mode', type: 'string', value: mode }];
  return map;
}
const obj = (id, name, x, y) => ({
  height: 32, id, name, rotation: 0, type: '', visible: true, width: 32, x, y,
});
const SPAWN = obj(1, 'spawnPlayer', 160, 27 * 32);
const FINISH = obj(2, 'spawnFinishLine', 50 * 32, 27 * 32);

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader',
    '--autoplay-policy=no-user-gesture-required'],
});
const failures = [];
try {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true,
  });
  const page = await ctx.newPage();
  // Hermetic socket.io (same intercept as smoke): the CDN copy is
  // unreachable from the sandbox and the main bundle imports it.
  await page.route('**cdn.socket.io/**', async (route) => {
    const file = route.request().url().includes('.esm.')
      ? 'socket.io.esm.min.js' : 'socket.io.min.js';
    const body = await readFile(
      join(REPO, 'node_modules/socket.io-client/dist', file));
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack || e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/WebSocket|ERR_CONNECTION_REFUSED|onrender|127\.0\.0\.1:59999|favicon/.test(t)) return;
    errors.push(t);
  });

  async function openEditor(map) {
    await page.goto(`${base}/#editor`, { waitUntil: 'load' });
    await page.evaluate((m) => {
      localStorage.setItem('conduit-editor-map', JSON.stringify(m));
      localStorage.removeItem('conduit-editor-ghost');
    }, map);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__conduitEditor, null, { timeout: 15000 });
  }
  const state = () => page.evaluate(() => window.__conduitEditor.state());

  console.log('validation messages:');
  await openEditor(seedMap([]));
  let st = await state();
  ok(st.validation.some((v) => v.includes('No spawn')), 'no-spawn error inline');
  ok(st.validation.some((v) => v.includes('No finish')), 'no-finish warning inline');
  await openEditor(seedMap([SPAWN, FINISH,
    obj(3, 'spawnBoss15', 600, 27 * 32)], 'race'));
  st = await state();
  ok(st.validation.some((v) => v.includes('Race map') && v.includes('Floodwarden')),
    'race + Floodwarden error names the boss');
  await openEditor(seedMap([obj(1, 'spawnPlayer', 160, 28 * 32 + 16), FINISH,
    obj(3, 'spawnPortal', 400, 800),
    { ...obj(4, 'spawnDoor', 500, 800),
      properties: [{ name: 'link', type: 'string', value: 'a' }] }]));
  st = await state();
  ok(st.validation.some((v) => v.includes('Spawn is inside a wall')),
    'spawn-in-wall error inline');
  ok(st.validation.some((v) => v.includes('odd')), 'unpaired portal warning inline');
  ok(st.validation.some((v) => v.includes('no switch')), 'unlinked door warning inline');

  console.log('phone UI + search + place:');
  await openEditor(seedMap([SPAWN, FINISH]));
  st = await state();
  ok(st.validation.some((v) => v.includes('No issues')), 'clean map shows ✓');
  const playBox = await page.locator('[data-act="play"]').boundingBox();
  const cursorBox = await page.locator('[data-act="play-cursor"]').boundingBox();
  ok(playBox && playBox.height >= 44 && playBox.x + playBox.width <= 360,
    'Play reachable 44px+ at 360px');
  ok(cursorBox && cursorBox.height >= 44 && cursorBox.x + cursorBox.width <= 360,
    'Cursor play reachable 44px+ at 360px');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= 360),
    'no horizontal overflow at 360px');

  await page.locator('.ed-search').fill('bell');
  const bellVisible = await page.evaluate(() => [...document.querySelectorAll('.ed-obj-btn')]
    .filter((b) => !b.hidden).map((b) => b.textContent));
  ok(bellVisible.some((t) => t.includes('Bellcrab'))
    && bellVisible.some((t) => t.includes('Bellwright'))
    && !bellVisible.some((t) => t.includes('Duck')),
    `search "bell" crosses categories (${bellVisible.length} hits)`);
  await page.locator('.ed-search').fill('');
  await page.locator('[data-row="categories"] button', { hasText: 'Enemies' }).click();
  await page.locator('.ed-obj-btn', { hasText: 'Bellcrab' }).click();
  const canvasBox = await page.locator('canvas.ed-map').boundingBox();
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.7,
    canvasBox.y + canvasBox.height * 0.55);
  st = await state();
  ok(st.map.layers.find((l) => l.name === 'objects').objects
    .some((o) => o.name === 'spawnBellcrab'), 'Bellcrab placed from palette');
  ok(st.undo === 1, 'placement on undo stack');

  console.log('play from cursor -> ghost -> snap-back:');
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.75,
    canvasBox.y + canvasBox.height * 0.4);
  const before = await state();
  await page.evaluate(() => { window.__noReload = 'alive'; });
  await page.keyboard.press('Shift+P');
  await page.waitForFunction(() => {
    const g = window.__conduitGame;
    return g?.scene.isActive('EditorLevel')
      && g.scene.getScene('EditorLevel').playerSpawned;
  }, null, { timeout: 30000 });
  ok(await page.evaluate(() => window.__noReload) === 'alive',
    'entered play-test with zero page reload');
  ok((await page.evaluate(() => location.hash)) === '#editor',
    'hash stays #editor during test');
  const startX = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EditorLevel').player.x);
  ok(startX > SPAWN.x + 100, `cursor start right of spawn (x=${Math.round(startX)})`);
  await page.keyboard.down('d');
  await page.waitForTimeout(900);
  await page.keyboard.up('d');
  const movedX = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EditorLevel').player.x);
  ok(movedX > startX + 40, `player moved in test (${Math.round(startX)}->${Math.round(movedX)})`);
  await page.keyboard.press('p');
  await page.waitForFunction(() =>
    document.getElementById('conduit-editor').style.display !== 'none'
    && !window.__conduitEditor.state().playing, null, { timeout: 10000 });
  const after = await state();
  ok(after.ghost > 5, `ghost recorded (${after.ghost} pts)`);
  ok(JSON.stringify(after.map) === JSON.stringify(before.map), 'map preserved');
  ok(JSON.stringify(after.cam) === JSON.stringify(before.cam), 'camera preserved');
  ok(after.tool === before.tool && after.objectType === before.objectType
    && after.activeCategory === before.activeCategory, 'palette/tool preserved');
  ok(after.undo === before.undo && after.redo === before.redo, 'undo stack preserved');
  ok(await page.evaluate(() => window.__noReload) === 'alive',
    'snap-back with zero page reload');

  await page.keyboard.press('Control+z');
  st = await state();
  ok(!st.map.layers.find((l) => l.name === 'objects').objects
    .some((o) => o.name === 'spawnBellcrab'), 'undo still works after snap-back');
  await page.keyboard.press('Control+Shift+z');
  st = await state();
  ok(st.map.layers.find((l) => l.name === 'objects').objects
    .some((o) => o.name === 'spawnBellcrab'), 'redo still works after snap-back');

  console.log('play from spawn + button snap-back + race:');
  await page.locator('[data-act="play"]').click();
  await page.waitForFunction(() => {
    const g = window.__conduitGame;
    return g?.scene.isActive('EditorLevel')
      && g.scene.getScene('EditorLevel').playerSpawned;
  }, null, { timeout: 30000 });
  const spawnX = await page.evaluate(() =>
    window.__conduitGame.scene.getScene('EditorLevel').player.x);
  ok(Math.abs(spawnX - SPAWN.x) < 80, `spawn start (x=${Math.round(spawnX)})`);
  await page.locator('#editor-back-btn').click();
  await page.waitForFunction(() =>
    !window.__conduitEditor.state().playing, null, { timeout: 10000 });
  ok(true, 'back button snaps back');

  await page.locator('[data-row="categories"] select[aria-label="Map mode"]')
    .selectOption('race');
  await page.waitForTimeout(300);
  st = await state();
  ok(st.validation.some((v) => v.includes('Race map') && v.includes('Bellcrab')),
    'race mode flags placed Bellcrab inline');
  await page.locator('.ed-search').fill('bell');
  const raceBell = await page.evaluate(() => [...document.querySelectorAll('.ed-obj-btn')]
    .filter((b) => !b.hidden).length);
  ok(raceBell === 0, 'race search hides enemies/bosses');
  await page.locator('.ed-search').fill('');
  await page.locator('[data-row="categories"] select[aria-label="Map mode"]')
    .selectOption('adventure');

  // Cursor/spawn starts inside solid tiles: nudged to the nearest
  // clear spot (here: up onto the block), never spawned embedded.
  // Driven through the standalone #editor-play route with the same
  // localStorage stash the editor writes, so the start point is
  // exact instead of mouse/camera dependent. Block: cols 8-24,
  // rows 22-27 (x 256-800, y 704-896) on the seed floor.
  console.log('embedded cursor/spawn starts -> nudged clear:');
  const paintBlock = (map) => {
    const wallsLayer = map.layers.find((l) => l.name === 'walls');
    for (let y = 22; y <= 27; y++) {
      for (let x = 8; x <= 24; x++) wallsLayer.data[y * 60 + x] = 157;
    }
    return map;
  };
  const stashAndBoot = async (map, start, reload) => {
    await page.evaluate(({ m, s }) => {
      localStorage.setItem('conduit-editor-playmap', JSON.stringify(m));
      localStorage.setItem('conduit-editor-playstart', JSON.stringify(s));
      localStorage.removeItem('conduit-editor-ghost');
    }, { m: map, s: start });
    if (reload) await page.reload({ waitUntil: 'load' });
    else {
      await page.goto(`${base}/?scene=EditorLevel#editor-play`,
        { waitUntil: 'load' });
    }
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g?.scene.isActive('EditorLevel')
        && g.scene.getScene('EditorLevel').playerSpawned;
    }, null, { timeout: 30000 });
    await page.waitForTimeout(700); // fall + settle on the block
    return page.evaluate(() => {
      const s = window.__conduitGame.scene.getScene('EditorLevel');
      return {
        x: s.player.x, y: s.player.y,
        bodyBottom: s.player.body.bottom,
        banner: document.getElementById('editor-clear-banner')
          ?.textContent ?? '',
      };
    });
  };
  let pos = await stashAndBoot(paintBlock(seedMap([SPAWN, FINISH])),
    { x: 528, y: 816, fromCursor: true, fresh: true, at: Date.now() },
    false);
  ok(Math.abs(pos.x - 528) < 4 && pos.y < 704 && pos.bodyBottom <= 706,
    `cursor-in-solid nudged above block (x=${Math.round(pos.x)}, `
    + `y=${Math.round(pos.y)})`);
  ok(pos.banner.includes('Cursor spot was inside solid'),
    'cursor nudge banner shown');
  pos = await stashAndBoot(
    paintBlock(seedMap([obj(1, 'spawnPlayer', 528, 816), FINISH])),
    { fromCursor: false, fresh: true, at: Date.now() }, true);
  ok(Math.abs(pos.x - 528) < 4 && pos.y < 704 && pos.bodyBottom <= 706,
    `spawn-in-solid nudged above block (x=${Math.round(pos.x)}, `
    + `y=${Math.round(pos.y)})`);
  ok(pos.banner.includes('Spawn was inside solid'),
    'spawn nudge banner shown');

  ok(errors.length === 0, `no page errors (${errors.join('; ') || 'clean'})`);
} catch (e) {
  failures.push(e.message);
  console.error(e);
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(`\ntest_editor: ${failures.length} failure(s), ${passed} passed`);
  process.exit(1);
}
console.log(`\n${passed} editor tests passed`);
