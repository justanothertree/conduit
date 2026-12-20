// Phone pass — mobile-emulation UI audit (item 2, 2026-12-09).
//
// Boots Home in headless Chromium with touch emulation at three
// phone viewports (Pixel portrait 360x740, Pixel landscape 740x360,
// small iPhone 375x667) and walks every phone surface: touch
// controls + pause slide-out, inventory, shard shop, Esc menu,
// community-maps browser + finish panel, and the card grid
// (tap-to-consume / hold-to-lock). Each panel is screenshotted to
// tools/phone_shots/<device>/ (LOCAL ONLY, gitignored — the
// snapshot push route is text-only, PNGs cannot land) and audited:
//   - no horizontal overflow (document or any visible element)
//   - every visible tap target >= 44px in both dimensions
//     (checkbox/range inputs count their <label> row, which is the
//     real tap target; Esc-menu canvas entries count their padded
//     hit area at the rendered panel scale)
//   - panels fit the viewport, scroll internally when taller than
//     it, and close by tapping their close button / backdrop
//   - nothing stuck: panels actually leave the DOM, the card hold
//     actually locks, a card tap actually consumes
//
// Hermetic like tools/smoke-test.mjs: builds with a dead server URL
// (never contacts the live server) and intercepts that dead host to
// serve fake community-map API responses locally, so the browser /
// finish panels render populated without any network. The socket.io
// CDN script is served from node_modules, same as smoke.
//
// What emulation cannot prove: real safe-area insets (env() is 0 in
// Chromium emulation — notch/home-bar clearance is by construction
// in the CSS, not measured here), real finger feel / multi-touch,
// iOS Safari quirks, and the on-screen keyboard shrinking the
// viewport. Those still need a real-device pass.
//
// Usage: npm run phone-pass [-- --no-build]
// Exit code 0 = clean, 1 = failures (listed), 2 = setup missing.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';

const REPO = new URL('..', import.meta.url).pathname;
const SMOKE_HOME = process.env.CONDUIT_SMOKE_HOME
  || join(homedir(), 'workspace/tools/conduit-smoke');
const SHOTS = join(REPO, 'tools/phone_shots');

const DEVICES = [
  { name: 'pixel-portrait', width: 360, height: 740 },
  { name: 'pixel-landscape', width: 740, height: 360 },
  { name: 'iphone-small', width: 375, height: 667 },
];

const ALLOWED_ERRORS = [
  /WebSocket connection to .* failed/,
  /onrender\.com/,
  /127\.0\.0\.1:59999/,
  /favicon\.ico/,
];

let chromium;
try {
  const require = createRequire(join(SMOKE_HOME, 'package.json'));
  ({ chromium } = require('playwright-core'));
} catch {
  console.error(`phone-pass: playwright-core not found in ${SMOKE_HOME}`);
  console.error('one-time setup: see the header of tools/smoke-test.mjs');
  process.exit(2);
}

if (!process.argv.includes('--no-build')) {
  console.log('phone-pass: building…');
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
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// Fake community-map API payloads, served by intercepting the dead
// server host. TEST01 is "owned" (seeded delete token) so the row
// Delete button renders; titles are long to stress ellipsis/wrap.
const FAKE_MAPS = [
  { code: 'TEST01', title: 'A Very Long Community Map Title That Should Ellipsize Nicely', author: 'PhonePass', plays: 1234, created_at: '2026-12-01T00:00:00Z', mode: 'race' },
  { code: 'TEST02', title: 'Boss Tower', author: 'SomeoneElse', plays: 42, created_at: '2026-12-02T00:00:00Z', mode: 'boss' },
  { code: 'TEST03', title: 'Chill Climb', author: 'Yaya', plays: 7, created_at: '2026-12-03T00:00:00Z' },
];
const FAKE_TIMES = {
  times: Array.from({ length: 12 }, (_, i) => ({
    name: `Runner${i + 1}`, time: 61.5 + i * 3.25,
  })),
};
// Minimal valid Tiled map (same shape as EditorLevel's fallback) so
// the #map=TEST01 route boots and the finish panel can be shown.
function fakeMap() {
  const width = 60, height = 30;
  const blank = () => new Array(width * height).fill(0);
  const walls = blank();
  for (let x = 0; x < width; x++) walls[(height - 2) * width + x] = 157;
  const layer = (id, name, data) => ({
    data, height, id, name, opacity: 1, type: 'tilelayer',
    visible: true, width, x: 0, y: 0,
  });
  return {
    compressionlevel: -1, height, infinite: false, nextlayerid: 6,
    nextobjectid: 2, orientation: 'orthogonal', renderorder: 'right-down',
    tiledversion: '1.10.2', tileheight: 32, tilewidth: 32,
    type: 'map', version: '1.10', width,
    layers: [
      layer(1, 'layer1', blank()),
      layer(2, 'layer2', blank()),
      {
        draworder: 'topdown', id: 3, name: 'objects', opacity: 1,
        type: 'objectgroup', visible: true, x: 0, y: 0,
        objects: [{
          height: 32, id: 1, name: 'spawnPlayer', rotation: 0,
          type: '', visible: true, width: 32, x: 96, y: (height - 3) * 32,
        }],
      },
      layer(4, 'walls', walls),
      layer(5, 'walls2', blank()),
    ],
    tilesets: [{
      columns: 30, firstgid: 1, image: 'tilesheet.png',
      imageheight: 960, imagewidth: 960, margin: 0,
      name: 'tilesheet', spacing: 0, tilecount: 900,
      tileheight: 32, tilewidth: 32,
    }],
  };
}

const failures = [];
const metrics = {};
const fail = (device, label, msg) => {
  failures.push(`${device} ${label}: ${msg}`);
  console.log(`  FAIL ${device} ${label}: ${msg}`);
};

// In-page audit: horizontal overflow + tap-target sizes within a
// scope (null = whole document, viewport-intersecting targets only).
const AUDIT_FN = (scopeSel) => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const scope = scopeSel ? document.querySelector(scopeSel) : document.body;
  if (!scope) return { missing: scopeSel };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return null;
    return r;
  };
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : '';
    const cls = typeof el.className === 'string' && el.className
      ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
    const text = (el.textContent || el.getAttribute?.('aria-label') || '')
      .trim().slice(0, 24);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`;
  };
  // Horizontal overflow: any visible element sticking past either
  // edge. The closed slide-out menu lives off-screen by design.
  const overflow = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('#tc-menu:not(.open)')) continue;
    const r = visible(el);
    if (!r) continue;
    if (r.right > vw + 1 || r.left < -1) {
      // Skip ancestors of an already-reported element (same culprit).
      if (overflow.some((o) => o.el.contains(el))) continue;
      overflow.push({ el, desc: describe(el), left: Math.round(r.left), right: Math.round(r.right) });
      if (overflow.length >= 12) break;
    }
  }
  // Tap targets.
  const small = [];
  const sel = 'button, [role="button"], input, select, textarea, a[href]';
  for (const el of scope.querySelectorAll(sel)) {
    if (el.closest('#tc-menu:not(.open)')) continue;
    if (el.closest('#kb-section')) continue; // hidden on touch
    let r = visible(el);
    if (!r) continue;
    if (!scopeSel && (r.bottom < 0 || r.top > vh)) continue; // below fold
    // Checkbox/range: the wrapping label row is the tap target.
    if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'range')) {
      const label = el.closest('label');
      if (label) r = label.getBoundingClientRect();
    }
    if (r.width < 43.5 || r.height < 43.5) {
      small.push({
        desc: describe(el),
        w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10,
      });
    }
  }
  const panelEl = scopeSel ? scope.querySelector(
    '.inv-panel, .ss-panel, .cm-panel') : null;
  const panel = panelEl ? (() => {
    const r = panelEl.getBoundingClientRect();
    const cs = getComputedStyle(panelEl);
    const body = panelEl.querySelector('.cm-body');
    return {
      left: Math.round(r.left), right: Math.round(r.right),
      top: Math.round(r.top), bottom: Math.round(r.bottom),
      scrollable: panelEl.scrollHeight > panelEl.clientHeight + 1
        ? cs.overflowY : 'fits',
      bodyScrollable: body && body.scrollHeight > body.clientHeight + 1
        ? getComputedStyle(body).overflowY : 'fits',
    };
  })() : null;
  return {
    vw, vh,
    docScrollW: document.documentElement.scrollWidth,
    overflow: overflow.map(({ desc, left, right }) => ({ desc, left, right })),
    small, panel,
  };
};

async function audit(page, device, label, scopeSel = null) {
  const m = await page.evaluate(AUDIT_FN, scopeSel);
  (metrics[device] ??= {})[label] = m;
  if (m.missing) { fail(device, label, `scope ${m.missing} not found`); return m; }
  if (m.docScrollW > m.vw + 1) {
    fail(device, label, `document scrollWidth ${m.docScrollW} > viewport ${m.vw}`);
  }
  for (const o of m.overflow) {
    fail(device, label, `horizontal overflow: ${o.desc} [${o.left}..${o.right}] vs vw ${m.vw}`);
  }
  for (const s of m.small) {
    fail(device, label, `tap target <44px: ${s.desc} ${s.w}x${s.h}`);
  }
  if (m.panel) {
    const p = m.panel;
    if (p.left < -1 || p.right > m.vw + 1 || p.top < -1 || p.bottom > m.vh + 1) {
      fail(device, label, `panel clipped: [${p.left}..${p.right}]x[${p.top}..${p.bottom}] vs ${m.vw}x${m.vh}`);
    }
    if (p.scrollable !== 'fits' && p.scrollable !== 'auto' && p.scrollable !== 'scroll') {
      fail(device, label, `panel content taller than panel but overflow-y=${p.scrollable}`);
    }
    if (p.bodyScrollable !== 'fits' && p.bodyScrollable !== 'auto' && p.bodyScrollable !== 'scroll') {
      fail(device, label, `panel body taller than panel but overflow-y=${p.bodyScrollable}`);
    }
  }
  return m;
}

async function shot(page, device, name) {
  const dir = join(SHOTS, device);
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

// Tap an element's center with a real touch tap (not .click()).
async function tap(page, selector) {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded();
  const box = await loc.boundingBox();
  if (!box) throw new Error(`tap: no box for ${selector}`);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function tapText(page, selector, text) {
  const loc = page.locator(selector, { hasText: text }).first();
  await loc.scrollIntoViewIfNeeded();
  const box = await loc.boundingBox();
  if (!box) throw new Error(`tapText: no box for ${selector} "${text}"`);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'],
});

const only = process.env.PHONE_PASS_ONLY;
for (const device of DEVICES.filter((d) => !only || d.name === only)) {
  console.log(`phone-pass: ${device.name} ${device.width}x${device.height}`);
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 '
      + '(KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
  });
  // Seed a save with cards + money, and a delete token for TEST01.
  await context.addInitScript(() => {
    const cards = Array.from({ length: 12 }, (_, i) => ({
      src: 'assets/CardSapling.png', title: 'Sapling',
      money: 10 + i, locked: i === 11,
    }));
    localStorage.setItem('webConduitSave', JSON.stringify({
      name: { text: 'PhonePass', color: '#ffffff' },
      area: 'Home',
      power: { money: 5000, spent: 0, auraLevel: 1, vault: 0 },
      cards,
      useLastLocation: false,
    }));
    localStorage.setItem('conduit-map-tokens', JSON.stringify({ TEST01: 'seeded' }));
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const url = msg.location()?.url || '';
    if (ALLOWED_ERRORS.some((re) => re.test(text) || re.test(url))) return;
    fail(device.name, 'console', `${text}${url ? ` @ ${url}` : ''}`);
  });
  page.on('pageerror', (err) => fail(device.name, 'pageerror', err.message));
  await page.route('**cdn.socket.io/**', async (route) => {
    const file = route.request().url().includes('.esm.')
      ? 'socket.io.esm.min.js' : 'socket.io.min.js';
    const body = await readFile(
      join(REPO, 'node_modules/socket.io-client/dist', file));
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  // Dead-server host: fake the community API, abort everything else
  // (socket.io polling) so nothing leaves the sandbox.
  await page.route('**127.0.0.1:59999/**', async (route) => {
    const url = new URL(route.request().url());
    const json = (obj) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify(obj),
    });
    if (url.pathname === '/api/maps' && route.request().method() === 'GET') {
      return json({ maps: FAKE_MAPS });
    }
    if (url.pathname === '/api/daily' && route.request().method() === 'GET') {
      const date = url.searchParams.get('date')
        || new Date().toISOString().slice(0, 10);
      return json({
        date, seed: `daily-${date}`,
        nextAt: new Date(Date.now() + 3600_000).toISOString(),
        now: new Date().toISOString(), times: FAKE_TIMES.times,
      });
    }
    if (url.pathname === '/api/daily/times') return json({ ok: true });
    if (/^\/api\/maps\/[A-Z0-9]+\/times$/.test(url.pathname)) {
      return route.request().method() === 'GET'
        ? json(FAKE_TIMES) : json({ ok: true });
    }
    if (/^\/api\/maps\/[A-Z0-9]+$/.test(url.pathname)) {
      return json({
        code: 'TEST01', title: FAKE_MAPS[0].title,
        author: 'PhonePass', map: fakeMap(),
      });
    }
    if (/^\/api\/maps\/[A-Z0-9]+\/play$/.test(url.pathname)) return json({ ok: true });
    return route.abort();
  });

  const D = device.name;
  try {
    await page.goto(`${base}/?scene=Home`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g?.scene.isActive('Home')
        && g.scene.getScene('Home').player
        && document.getElementById('touch-controls')
        && document.getElementById('home-map-buttons');
    }, null, { timeout: 30000 });
    await page.waitForTimeout(800);

    // --- Home + touch controls -------------------------------------
    await audit(page, D, 'home');
    await shot(page, D, '01-home-touch');

    // --- Bestiary (Hub entry, Pillar 5) -----------------------------
    await tap(page, '#home-bestiary-btn');
    await page.waitForSelector('#bestiary-panel', { timeout: 5000 });
    await page.waitForTimeout(300);
    const bestiaryRows = await page.evaluate(() =>
      document.querySelectorAll('#bestiary-panel [data-bestiary-key]').length);
    if (bestiaryRows !== 43) {
      fail(D, 'bestiary', `expected 43 entries, saw ${bestiaryRows}`);
    }
    await audit(page, D, 'bestiary', '#bestiary-panel');
    await shot(page, D, '01b-bestiary');
    await page.evaluate(() => {
      const list = document.getElementById('bestiary-list');
      if (list) list.scrollTop = list.scrollHeight;
    });
    await page.waitForTimeout(200);
    await shot(page, D, '01c-bestiary-scrolled');
    await tapText(page, '#bestiary-panel button', 'CLOSE');
    await page.waitForFunction(
      () => !document.getElementById('bestiary-panel'), null, { timeout: 5000 })
      .catch(() => fail(D, 'bestiary', 'close button did not close the panel'));

    // --- Pause slide-out -------------------------------------------
    await tap(page, '#tc-pause');
    await page.waitForSelector('#tc-menu.open', { timeout: 5000 });
    // Slide transition (180ms nominal): wait for it to actually
    // settle inside the viewport — under headless load a fixed
    // 300ms sampled it mid-slide ([183..399] vs vw 360).
    await page.waitForFunction(() => {
      const m = document.getElementById('tc-menu');
      if (!m) return false;
      const r = m.getBoundingClientRect();
      return r.right <= window.innerWidth + 1 && r.left >= -1;
    }, null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(100);
    await audit(page, D, 'touch-menu', '#tc-menu');
    await shot(page, D, '02-touch-menu');

    // --- Inventory (via the touch menu, the real phone path) -------
    await tapText(page, '.tc-menu-btn', 'Inventory');
    await page.waitForSelector('#inventory-panel .inv-panel', { timeout: 5000 });
    await page.waitForTimeout(300);
    await audit(page, D, 'inventory', '#inventory-panel');
    await shot(page, D, '03-inventory');
    await page.evaluate(() => {
      const p = document.querySelector('#inventory-panel .inv-panel');
      p.scrollTop = p.scrollHeight;
    });
    await page.waitForTimeout(200);
    await shot(page, D, '03b-inventory-scrolled');
    await tap(page, '#inventory-panel .inv-close');
    await page.waitForFunction(
      () => !document.getElementById('inventory-panel'), null, { timeout: 5000 })
      .catch(() => fail(D, 'inventory', 'close button did not close the panel'));

    // --- Shard shop (interactable entry point) ----------------------
    await page.evaluate(() => {
      const home = window.__conduitGame.scene.getScene('Home');
      home.shardShop.interact(home.player);
    });
    await page.waitForSelector('#shard-shop .ss-panel', { timeout: 5000 });
    await page.waitForTimeout(300);
    await audit(page, D, 'shard-shop', '#shard-shop');
    await shot(page, D, '04-shard-shop');
    await page.evaluate(() => {
      const p = document.querySelector('#shard-shop .ss-panel');
      p.scrollTop = p.scrollHeight;
    });
    await page.waitForTimeout(200);
    await shot(page, D, '04b-shard-shop-scrolled');
    await tap(page, '#shard-shop .ss-close');
    await page.waitForFunction(
      () => !document.getElementById('shard-shop'), null, { timeout: 5000 })
      .catch(() => fail(D, 'shard-shop', 'close button did not close the panel'));

    // --- Esc menu (via touch menu Settings) -------------------------
    await tap(page, '#tc-pause');
    await page.waitForSelector('#tc-menu.open', { timeout: 5000 });
    await page.waitForTimeout(300);
    await tapText(page, '.tc-menu-btn', 'Settings');
    await page.waitForFunction(() => {
      const em = window.__conduitGame.scene.getScene('EscMenu');
      return em.visible && document.getElementById('nameInput');
    }, null, { timeout: 5000 });
    await page.waitForTimeout(400);
    // Canvas panel: measure each interactive child's padded hit area
    // at the rendered scale, plus the DOM name/color inputs.
    const esc = await page.evaluate(() => {
      const em = window.__conduitGame.scene.getScene('EscMenu');
      const s = em.menuPanel.scaleX;
      const items = [];
      for (const obj of em.menuPanel.list) {
        if (!obj.input?.enabled || !obj.input.hitArea) continue;
        const ha = obj.input.hitArea;
        const w = (ha.width ?? ha.right - ha.left) * s;
        const h = (ha.height ?? ha.bottom - ha.top) * s;
        items.push({
          label: obj.text?.split('\n')[0] || obj.name || obj.type,
          w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10,
        });
      }
      const dom = ['nameInput', 'nameColor'].map((id) => {
        const el = document.getElementById(id);
        if (!el) return { label: id, w: 0, h: 0 };
        const r = el.getBoundingClientRect();
        return { label: id, w: Math.round(r.width), h: Math.round(r.height) };
      });
      return {
        scale: s, x: em.menuPanel.x, y: em.menuPanel.y, items, dom,
        vw: window.innerWidth, vh: window.innerHeight,
      };
    });
    (metrics[D] ??= {}).esc = esc;
    for (const it of [...esc.items, ...esc.dom]) {
      if (it.w < 43.5 || it.h < 43.5) {
        fail(D, 'esc-menu', `tap target <44px: "${it.label}" ${it.w}x${it.h} (panel scale ${esc.scale.toFixed(2)})`);
      }
    }
    await audit(page, D, 'esc-menu-dom');
    await shot(page, D, '05-esc-menu');
    // Close the way a phone user does: pause slide-out -> Settings.
    await tap(page, '#tc-pause');
    await page.waitForSelector('#tc-menu.open', { timeout: 5000 });
    await page.waitForTimeout(300);
    await tapText(page, '.tc-menu-btn', 'Settings');
    await page.waitForFunction(() => {
      const em = window.__conduitGame.scene.getScene('EscMenu');
      return !em.visible && !document.getElementById('nameInput');
    }, null, { timeout: 5000 })
      .catch(() => fail(D, 'esc-menu', 'Settings toggle did not close the Esc menu'));

    // --- Community maps browser -------------------------------------
    await tapText(page, '.cm-home-btn', 'Community Maps');
    await page.waitForSelector('#community-maps .cm-row', { timeout: 5000 });
    await page.waitForTimeout(300);
    await audit(page, D, 'community-maps', '#community-maps');
    await shot(page, D, '06-community-maps');
    await tap(page, '#community-maps .cm-row-times');
    await page.waitForSelector('#community-maps .cm-time-row', { timeout: 5000 });
    await page.waitForTimeout(200);
    await audit(page, D, 'community-times', '#community-maps');
    await shot(page, D, '06b-community-times');
    // Backdrop tap closes (top-left corner, clear of the panel).
    await page.touchscreen.tap(6, 6);
    await page.waitForFunction(
      () => !document.getElementById('community-maps'), null, { timeout: 5000 })
      .catch(() => fail(D, 'community-maps', 'backdrop tap did not close the panel'));

    // --- Daily Map panel (countdown + board + Play) -----------------
    await tapText(page, '.cm-home-btn', 'Daily Map');
    await page.waitForSelector('#daily-map .cm-time-row', { timeout: 5000 });
    await page.waitForTimeout(300);
    const dailyText = await page.evaluate(() => ({
      countdown: document.querySelector('#daily-map .cm-daily-countdown')
        ?.textContent || '',
      play: document.querySelector('#daily-map .cm-daily-play')
        ?.textContent || '',
      themeLines: [...document.querySelectorAll(
        '#daily-map .cm-daily-theme-line')]
        .map((n) => n.textContent),
    }));
    if (!/New map in \d+:\d{2}:\d{2} \(UTC\)/.test(dailyText.countdown)) {
      fail(D, 'daily-map', `countdown missing/malformed: "${dailyText.countdown}"`);
    }
    if (!dailyText.play) fail(D, 'daily-map', 'Play button missing');
    // Pillar 4: theme/mutators announced on the Daily card.
    if (dailyText.themeLines.length !== 4
        || !/Roster:/.test(dailyText.themeLines[0])
        || !/Mini-encounter:/.test(dailyText.themeLines[2])
        || !/Featured:/.test(dailyText.themeLines[3])) {
      fail(D, 'daily-map',
        `theme lines missing/malformed: ${dailyText.themeLines}`);
    }
    await audit(page, D, 'daily-map', '#daily-map');
    await shot(page, D, '06c-daily-map');
    await tap(page, '#daily-map .cm-close');
    await page.waitForFunction(
      () => !document.getElementById('daily-map'), null, { timeout: 5000 })
      .catch(() => fail(D, 'daily-map', 'close button did not close the panel'));

    // --- Card grid: hold to lock, tap to consume --------------------
    await page.evaluate(() => {
      document.getElementById('icon-section').scrollIntoView();
    });
    await page.waitForTimeout(500);
    (metrics[D] ??= {})['card-scroll'] = await page.evaluate(() => ({
      scrollY: document.scrollingElement?.scrollTop,
      bodyTop: document.body.scrollTop,
      htmlTop: document.documentElement.scrollTop,
      scrollingTag: document.scrollingElement?.tagName,
      iconTop: document.getElementById('icon-section')
        .getBoundingClientRect().top, innerHeight: window.innerHeight,
      bodyClass: document.body.className,
      touchVisibility: getComputedStyle(
        document.getElementById('touch-controls')).visibility,
    }));
    await audit(page, D, 'card-grid', '#icon-section');
    await shot(page, D, '07-card-grid');
    const cardCount = await page.locator('#icon-grid .card').count();
    if (cardCount < 2) {
      fail(D, 'card-grid', `expected seeded cards, found ${cardCount}`);
    } else {
      // Hold the first card >800ms via CDP touch events.
      const box = await page.locator('#icon-grid .card').first().boundingBox();
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }],
      });
      await page.waitForTimeout(1000);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd', touchPoints: [],
      });
      await page.waitForTimeout(200);
      const locked = await page.evaluate(() =>
        document.querySelector('#icon-grid .card')
          ?.getAttribute('aria-label')?.includes('locked'));
      if (!locked) fail(D, 'card-grid', 'hold-to-lock did not lock the first card');
      await shot(page, D, '07b-card-locked');
      // Tap the second card: it should consume (count drops by one).
      const box2 = await page.locator('#icon-grid .card').nth(1).boundingBox();
      await page.touchscreen.tap(box2.x + box2.width / 2, box2.y + box2.height / 2);
      await page.waitForTimeout(300);
      const after = await page.locator('#icon-grid .card').count();
      if (after !== cardCount - 1) {
        fail(D, 'card-grid', `tap-to-consume: count ${cardCount} -> ${after}`);
      }
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);

    // --- Community finish panel (real #map= route, fake API) --------
    await page.goto(`${base}/?scene=EditorLevel#map=TEST01`,
      { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g?.scene.isActive('EditorLevel')
        && g.scene.getScene('EditorLevel').player;
    }, null, { timeout: 30000 });
    await page.evaluate(() => {
      window.__conduitGame.scene.getScene('EditorLevel')
        .onCommunityFinish(83.45);
    });
    await page.waitForSelector('#community-finish .cm-panel', { timeout: 5000 });
    await page.waitForTimeout(600); // auto-submit + board refresh
    await audit(page, D, 'community-finish', '#community-finish');
    await shot(page, D, '08-community-finish');
    await tap(page, '#community-finish .cm-close');
    await page.waitForFunction(
      () => !document.getElementById('community-finish'), null, { timeout: 5000 })
      .catch(() => fail(D, 'community-finish', 'close button did not close the panel'));

    // --- Daily finish panel (real #proc=daily-YYYY-MM-DD route) -----
    const todayUtc = new Date().toISOString().slice(0, 10);
    await page.goto(`${base}/#proc=daily-${todayUtc}`,
      { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      const scene = g?.scene.getScene('ProceduralLevel');
      return g?.scene.isActive('ProceduralLevel') && scene?.player
        && scene.dailyMap
        && document.getElementById('daily-home-btn')
        && document.getElementById('daily-restart-btn')
        && document.getElementById('daily-theme-hud');
    }, null, { timeout: 30000 });
    // Pillar 4 HUD chip: theme announced in-run, inside viewport.
    const hud = await page.evaluate(() => {
      const chip = document.getElementById('daily-theme-hud');
      const r = chip?.getBoundingClientRect();
      return { text: chip?.textContent || '',
        left: r?.left ?? -1, right: r?.right ?? -1,
        vw: window.innerWidth };
    });
    if (!/Mini:/.test(hud.text) || !/Featured:/.test(hud.text)
        || hud.left < 0 || hud.right > hud.vw + 1) {
      fail(D, 'daily-hud', `theme HUD chip bad: ${JSON.stringify(hud)}`);
    }
    await page.evaluate(() => {
      window.__conduitGame.scene.getScene('ProceduralLevel')
        .onDailyFinish(83.45);
    });
    await page.waitForSelector('#community-finish .cm-panel', { timeout: 5000 });
    await page.waitForTimeout(600); // auto-submit + board refresh
    const dailyFinish = await page.evaluate(() => ({
      title: document.querySelector('#community-finish .cm-finish-map')
        ?.textContent || '',
      extra: document.querySelector('#community-finish .cm-daily-best')
        ?.textContent || '',
      rows: document.querySelectorAll('#community-finish .cm-time-row').length,
    }));
    if (!dailyFinish.title.includes('Daily Map')) {
      fail(D, 'daily-finish', `title wrong: "${dailyFinish.title}"`);
    }
    if (!/best today/.test(dailyFinish.extra)
        || !/new map in/.test(dailyFinish.extra)) {
      fail(D, 'daily-finish', `best/countdown line wrong: "${dailyFinish.extra}"`);
    }
    if (!dailyFinish.rows) fail(D, 'daily-finish', 'board rows missing');
    await audit(page, D, 'daily-finish', '#community-finish');
    await shot(page, D, '08b-daily-finish');
    await tap(page, '#community-finish .cm-close');
    await page.waitForFunction(
      () => !document.getElementById('community-finish'), null, { timeout: 5000 })
      .catch(() => fail(D, 'daily-finish', 'close button did not close the panel'));
    // --- Boss Arena menu (Part 2) ----------------------------------
    await page.goto(`${base}/?scene=BossArena`,
      { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g?.scene.isActive('BossArena')
        && g.scene.getScene('BossArena').player
        && document.getElementById('boss-arena-menu');
    }, null, { timeout: 30000 });
    await page.waitForTimeout(400);
    await audit(page, D, 'boss-arena-menu', '#boss-arena-menu');
    await shot(page, D, '09-boss-arena-menu');
    // Post-fight breakdown card (Arena 2.0): nine splits +
    // badges must fit/scroll at phone size, close >=44px and
    // actually dismiss (non-modal: menu stays underneath).
    await page.evaluate(() => {
      const scene = window.__conduitGame.scene.getScene('BossArena');
      scene.showBreakdown({
        title: 'BOSS RUSH · GLASS CANNON + TAG-TEAM DUO',
        totalMs: 321000,
        splits: ['SNIPER', 'COUNTERWEIGHT', 'FLOODWARDEN',
          'BELLWRIGHT', 'ORRERY', 'LOOMWEAVER', 'GLASSWRIGHT',
          'CLOCKWRIGHT', 'LAMPLIGHTER']
          .map((label) => ({ label, ms: 35000 })),
        damageTaken: 0, hitsLanded: 123,
        medal: { key: 'gold', label: 'GOLD' }, isBest: true,
        badges: ['GLASS CANNON', 'TAG-TEAM DUO'],
      });
    });
    await page.waitForTimeout(300);
    await audit(page, D, 'boss-arena-breakdown', '#boss-arena-breakdown');
    await shot(page, D, '09b-boss-arena-breakdown');
    await tap(page, '#boss-arena-breakdown button');
    await page.waitForFunction(
      () => !document.getElementById('boss-arena-breakdown'),
      null, { timeout: 5000 })
      .catch(() => fail(D, 'boss-arena-breakdown',
        'close button did not dismiss the card'));
    // Arena button vs the other fixed HUD: it used to sit in
    // the touch pause button's top-right slot and cover it.
    // Close the menu first (the minimap hides behind panels)
    // and check the button clears pause + minimap at >=44px.
    await page.evaluate(() => {
      window.__conduitGame.scene.getScene('BossArena').hideMenu();
    });
    await page.waitForTimeout(400);
    const arenaBtn = await page.evaluate(() => {
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (!r.width || cs.display === 'none'
          || cs.visibility === 'hidden') return null;
        return { left: r.left, right: r.right, top: r.top,
          bottom: r.bottom, width: r.width, height: r.height };
      };
      const overlaps = (a, b) => !!a && !!b
        && a.left < b.right && a.right > b.left
        && a.top < b.bottom && a.bottom > b.top;
      const btn = rect('#boss-arena-menubtn');
      return {
        btn,
        pauseOverlap: overlaps(btn, rect('#tc-pause')),
        minimapOverlap: overlaps(btn, rect('#minimap')),
      };
    });
    if (!arenaBtn.btn || arenaBtn.btn.width < 43.5
      || arenaBtn.btn.height < 43.5) {
      fail(D, 'boss-arena-menubtn',
        `missing or <44px: ${JSON.stringify(arenaBtn.btn)}`);
    }
    if (arenaBtn.pauseOverlap) {
      fail(D, 'boss-arena-menubtn', 'overlaps touch pause button');
    }
    if (arenaBtn.minimapOverlap) {
      fail(D, 'boss-arena-menubtn', 'overlaps minimap');
    }
  } catch (e) {
    fail(D, 'flow', e.message.split('\n')[0]);
    await shot(page, D, '99-failure-state').catch(() => {});
  } finally {
    await context.close();
  }
}

await browser.close();
server.close();
await mkdir(SHOTS, { recursive: true });
await writeFile(join(SHOTS, 'metrics.json'),
  JSON.stringify({ devices: DEVICES, metrics, failures }, null, 2));

if (failures.length) {
  console.log(`phone-pass: ${failures.length} failure(s)`);
  for (const f of failures) console.log(`  ${f}`);
  process.exit(1);
}
console.log('phone-pass: clean — all panels fit, targets >=44px, '
  + `screenshots in tools/phone_shots/ (local only, gitignored)`);
