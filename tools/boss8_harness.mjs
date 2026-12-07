// Boss8 two-client sync + defeat harness (local server filter).
// Usage: node tools/boss8_harness.mjs  (needs tools/big-maps generated)
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { extname, join, normalize, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(homedir(), 'workspace/tools/conduit-smoke/package.json'));
const { chromium } = require('playwright-core');
execFileSync('npm', ['run', 'build'], { cwd: REPO, stdio: 'inherit',
  env: { ...process.env, VITE_SERVER_URL: 'http://127.0.0.1:3456' } });
const gameServer = spawn('node', ['server/server.js'], { cwd: REPO,
  env: { ...process.env, PORT: '3456' }, stdio: ['ignore', 'pipe', 'pipe'] });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (path === '/' || path === '.') path = 'index.html';
    const body = await readFile(join(REPO, 'dist', path));
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('nf'); }
});
await new Promise((r) => server.listen(5173, '127.0.0.1', r));
const base = 'http://localhost:5173'; // server CORS allowlists this origin
const mapJson = await readFile(join(REPO, 'tools/big-maps/where-you-stood.json'), 'utf8');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
async function client(label) {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 480 } });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (/connect|existing|joined|host/i.test(m.text())) console.log(label, 'CONSOLE', m.text().slice(0, 160)); });
  page.on('pageerror', (e) => console.log(label, 'PAGEERROR', e.message));
  await page.route('**cdn.socket.io/**', async (route) => {
    const file = route.request().url().includes('.esm.') ? 'socket.io.esm.min.js' : 'socket.io.min.js';
    const body = await readFile(join(REPO, 'node_modules/socket.io-client/dist', file));
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  await page.addInitScript((stash) => localStorage.setItem('conduit-editor-playmap', stash), mapJson);
  await page.goto(`${base}/?scene=EditorLevel#editor-play`, { waitUntil: 'load', timeout: 30000 });
  await page.waitForFunction(() => {
    const g = window.__conduitGame;
    return g && g.scene.isActive('EditorLevel') && g.scene.getScene('EditorLevel').player;
  }, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  return { ctx, page, label };
}
const A = await client('A');
const B = await client('B');
await A.page.waitForTimeout(2000);
for (const c of [A, B]) console.log(c.label, 'NET', await c.page.evaluate(() => {
  const s = window.__conduitGame.scene.getScene('EditorLevel');
  const n = s.network;
  return { sceneKey: s.scene.key, netScene: n?.scene?.scene?.key, connected: n?.socket?.connected,
    id: n?.socket?.id, others: Object.keys(n?.otherPlayers || {}), isHost: n?.isHost?.() };
}));
for (const c of [A, B]) await c.page.evaluate(() => {
  const s = window.__conduitGame.scene.getScene('EditorLevel');
  s.player.setPosition(170 * 32, 57 * 32); s.player.setVelocity(0, 0);
});
const move = async (c, dir, ms) => c.page.evaluate(async ([d, t]) => {
  const p = window.__conduitGame.scene.getScene('EditorLevel').player;
  p.controls.left.isDown = d < 0; p.controls.right.isDown = d > 0;
  await new Promise((r) => setTimeout(r, t));
  p.controls.left.isDown = p.controls.right.isDown = false;
}, [dir, ms]);
async function bossState(c) {
  return c.page.evaluate(() => {
    const s = window.__conduitGame.scene.getScene('EditorLevel');
    const boss = [...(s.spawnManager?.netEnemies?.values() || [])].find((e) => e.name === 'boss8');
    if (!boss) return null;
    return { isRemote: boss.isRemote, intro: boss.introShown, mode: boss.mode,
      health: boss.health, dead: boss.dead, shieldDown: boss.shieldDown,
      orbs: boss.orbs?.length ?? 0, remoteOrbs: boss.remoteOrbs?.length ?? 0,
      locks: boss._arenaLockZones?.length ?? 0, volleys: boss.stats?.volleys ?? 0,
      body: [boss.body.width, boss.body.height] };
  });
}
let aState; let bState; let sawRemoteOrbs = false;
for (let i = 0; i < 40; i++) {
  aState = await bossState(A); bState = await bossState(B);
  if ((aState?.remoteOrbs || 0) > 0 || (bState?.remoteOrbs || 0) > 0) sawRemoteOrbs = true;
  if (sawRemoteOrbs && aState?.intro && bState?.intro) break;
  await move(A, i % 2 ? -1 : 1, 600);
}
console.log('A', aState); console.log('B', bState); console.log('sawRemoteOrbs', sawRemoteOrbs);
const host = aState && !aState.isRemote ? A : B;
const guest = host === A ? B : A;
await host.page.evaluate(() => {
  const s = window.__conduitGame.scene.getScene('EditorLevel');
  const boss = [...s.spawnManager.netEnemies.values()].find((e) => e.name === 'boss8');
  boss.mode = 'descend'; boss.modeUntil = s.time.now + 60000; boss.health = 5;
  boss.TakeDamage(100, 0, 10, 0);
});
await host.page.waitForTimeout(3000);
const hostAfter = await bossState(host);
const guestAfter = await bossState(guest);
console.log('host after kill', hostAfter);
console.log('guest after kill', guestAfter);
await browser.close(); server.close(); gameServer.kill();
const ok = sawRemoteOrbs && aState?.intro && bState?.intro && hostAfter?.dead && guestAfter?.dead;
console.log(ok ? 'BOSS8 HARNESS OK' : 'BOSS8 HARNESS INCOMPLETE');
process.exit(ok ? 0 : 1);
