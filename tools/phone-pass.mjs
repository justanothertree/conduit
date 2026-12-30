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
      // Real server contract: DELETE answers a bare 204 (soft-hide).
      // Faking JSON here masked the client throwing on its own
      // successful delete (Day 126).
      if (route.request().method() === 'DELETE') {
        return route.fulfill({ status: 204, body: '' });
      }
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
    if (bestiaryRows !== 91) {
      fail(D, 'bestiary', `expected 91 entries, saw ${bestiaryRows}`);
    }
    // Search input >=16px or iOS Safari auto-zooms on focus.
    const bestSearchFont = await page.evaluate(() => {
      const el = document.querySelector(
        '#bestiary-panel input[type="search"]');
      return el ? parseFloat(getComputedStyle(el).fontSize) : 0;
    });
    if (bestSearchFont < 16) {
      fail(D, 'bestiary', `search font ${bestSearchFont}px < 16px (iOS zoom)`);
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
    // MOTION entry (screenshake/hit-flash level): real tap on
    // its rendered center must cycle Full -> Reduced and
    // persist; two more taps restore Full, then clear storage
    // so later surfaces see shipped defaults. Its hit area is
    // already size-audited with the other canvas items above.
    const motionTap = async () => {
      const pt = await page.evaluate(() => {
        const em = window.__conduitGame.scene.getScene('EscMenu');
        const s = em.menuPanel.scaleX;
        return {
          x: em.menuPanel.x + em.motionEntry.x * s,
          y: em.menuPanel.y + em.motionEntry.y * s,
          label: em.motionEntry.text,
        };
      });
      await page.touchscreen.tap(pt.x, pt.y);
      await page.waitForTimeout(250);
      return page.evaluate(() => ({
        label: window.__conduitGame.scene.getScene('EscMenu')
          .motionEntry.text,
        stored: localStorage.getItem('conduit-motion-settings'),
      }));
    };
    const motionStart = await page.evaluate(() =>
      window.__conduitGame.scene.getScene('EscMenu')
        .motionEntry.text);
    const motionAfterTap = await motionTap();
    if (motionStart !== 'MOTION: FULL'
      || motionAfterTap.label !== 'MOTION: REDUCED'
      || !motionAfterTap.stored?.includes('"level":"reduced"')) {
      fail(D, 'esc-menu-motion',
        `tap did not cycle+persist: ${motionStart} -> ${JSON.stringify(motionAfterTap)}`);
    }
    await motionTap(); // Reduced -> Off
    const motionRestored = await motionTap(); // Off -> Full
    if (motionRestored.label !== 'MOTION: FULL') {
      fail(D, 'esc-menu-motion',
        `cycle did not restore Full: ${JSON.stringify(motionRestored)}`);
    }
    await page.evaluate(() =>
      localStorage.removeItem('conduit-motion-settings'));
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
    // Author delete (fake TEST01 only, token seeded above): arm,
    // confirm, and the bare-204 success must read "Map removed."
    // with the token dropped — not an "unexpected response" error
    // stacked under a still-listed row (Day 126).
    await tap(page, '#community-maps .cm-row-delete');
    await tapText(page, '#community-maps .cm-row-delete',
      'Remove for everyone?');
    await page.waitForFunction(() => {
      const row = document.querySelector('#community-maps .cm-row');
      return row && row.textContent.includes('Map removed.');
    }, null, { timeout: 5000 })
      .catch(() => fail(D, 'community-delete',
        '204 delete did not show "Map removed."'));
    const tokenAfterDelete = await page.evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem('conduit-map-tokens')
          || '{}').TEST01 ?? null;
      } catch { return 'unparseable'; }
    });
    if (tokenAfterDelete !== null) {
      fail(D, 'community-delete',
        `delete token survived a successful delete: ${tokenAfterDelete}`);
    }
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
    if (dailyText.themeLines.length !== 6
        || !/Archetype:/.test(dailyText.themeLines[0])
        || !/Roster:/.test(dailyText.themeLines[1])
        || !/Mini-encounter:/.test(dailyText.themeLines[3])
        || !/Featured:/.test(dailyText.themeLines[4])
        || !/Optional finale:/.test(dailyText.themeLines[5])) {
      fail(D, 'daily-map',
        `theme lines missing/malformed: ${dailyText.themeLines}`);
    }
    // PB ghost toggle: in-panel only (no in-run HUD), 44px+,
    // persisted shared with the Boss Arena menu.
    const ghostToggle = await page.evaluate(() => {
      const btn = document.querySelector('#daily-map .cm-daily-ghost');
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      const before = btn.textContent;
      btn.click();
      const after = btn.textContent;
      const stored = JSON.parse(
        localStorage.getItem('conduit-pb-ghosts') || 'null');
      btn.click(); // restore
      return {
        height: r.height, before, after,
        enabledAfterTap: stored?.enabled,
        pressed: btn.getAttribute('aria-pressed'),
      };
    });
    if (!ghostToggle || ghostToggle.height < 44
      || !/PB ghost replay: (ON|OFF)/.test(ghostToggle.before)
      || ghostToggle.before === ghostToggle.after
      || typeof ghostToggle.enabledAfterTap !== 'boolean') {
      fail(D, 'daily-ghost-toggle',
        `bad toggle: ${JSON.stringify(ghostToggle)}`);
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
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (!r.width || cs.display === 'none'
          || cs.visibility === 'hidden') return null;
        return { left: r.left, right: r.right, top: r.top,
          bottom: r.bottom };
      };
      const overlaps = (a, b) => !!a && !!b
        && a.left < b.right && a.right > b.left
        && a.top < b.bottom && a.bottom > b.top;
      const chip = document.getElementById('daily-theme-hud');
      const r = chip?.getBoundingClientRect();
      const chipRect = rect('#daily-theme-hud');
      return { text: chip?.textContent || '',
        left: r?.left ?? -1, right: r?.right ?? -1,
        top: r?.top ?? -1, bottom: r?.bottom ?? -1,
        vw: window.innerWidth, vh: window.innerHeight,
        minimapOverlap: overlaps(chipRect, rect('#minimap')),
        pauseOverlap: overlaps(chipRect, rect('#tc-pause')) };
    });
    if (!/Mini:/.test(hud.text) || !/Featured:/.test(hud.text)
        || hud.left < 0 || hud.right > hud.vw + 1
        || hud.top < 0 || hud.bottom > hud.vh + 1) {
      fail(D, 'daily-hud', `theme HUD chip bad: ${JSON.stringify(hud)}`);
    }
    if (hud.minimapOverlap) {
      fail(D, 'daily-hud', 'theme HUD chip overlaps minimap');
    }
    if (hud.pauseOverlap) {
      fail(D, 'daily-hud', 'theme HUD chip overlaps touch pause');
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
    // Custom Gauntlet picker + Random 5 seed in the menu:
    // 12 pick buttons, seed shown, start button present.
    const customMenu = await page.evaluate(() => {
      const menu = document.getElementById('boss-arena-menu');
      return {
        picks: menu?.querySelectorAll('.arena-custom-pick')
          .length ?? 0,
        seedShown: /RANDOM 5 — SEED R5-\d{4}-\d{2}-\d{2}/
          .test(menu?.textContent ?? ''),
        start: !!document.getElementById('arena-custom-start'),
        overclocked: (menu?.textContent ?? '')
          .includes('OVERCLOCKED'),
        masteryMods: (menu?.textContent ?? '').includes('FAR DUO')
          && (menu?.textContent ?? '').includes('OVERCLOCKED+')
          && (menu?.textContent ?? '').includes('Mastery:'),
      };
    });
    if (customMenu.picks !== 33 || !customMenu.seedShown
        || !customMenu.start || !customMenu.overclocked
        || !customMenu.masteryMods) {
      fail(D, 'boss-arena-custom',
        `picker/seed/start/overclocked wrong: ${JSON.stringify(customMenu)}`);
    }
    // Post-fight breakdown card (Arena 2.0): twelve splits +
    // badges must fit/scroll at phone size, close >=44px and
    // actually dismiss (non-modal: menu stays underneath).
    await page.evaluate(() => {
      const scene = window.__conduitGame.scene.getScene('BossArena');
      scene.showBreakdown({
        title: 'BOSS RUSH · GLASS CANNON + TAG-TEAM DUO',
        totalMs: 321000,
        splits: ['SNIPER', 'COUNTERWEIGHT', 'FLOODWARDEN',
          'BELLWRIGHT', 'ORRERY', 'LOOMWEAVER', 'GLASSWRIGHT',
          'CLOCKWRIGHT', 'LAMPLIGHTER', 'TOLLKEEPER',
          'MIRRORWRIGHT', 'GATEWRIGHT', 'CHECKERBOARD KING',
          'MOONKEEPER', 'CAROUSELLE', 'FURNACE HEART', 'STARWEAVER', 'EXAMINER']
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
    // Wave Draft Pick modal (Wave 2.0): 3 cards >=44px, fits
    // 360-390px, next-wave preview; perk HUD chips in viewport.
    await page.evaluate(() => {
      const scene = window.__conduitGame.scene.getScene('BossArena');
      scene.wavePerks = { stormcrit: 2, aegiskill: 1 };
      scene.player._waveShield = 8;
      scene.refreshWavePerkHud();
      scene.showDraft(['stormcrit', 'runrelic_echobell', 'bossbuster'], 3, true);
    });
    await page.waitForTimeout(300);
    await audit(page, D, 'wave-draft', '#wave-draft-panel');
    await shot(page, D, '09c-wave-draft');
    const draftPhone = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(
        '#wave-draft-panel .wave-draft-card')];
      const hud = document.getElementById('wave-perk-hud');
      const hr = hud?.getBoundingClientRect();
      return {
        cards: cards.length,
        cardH: cards.map((c) => c.getBoundingClientRect().height),
        preview: document.getElementById('wave-draft-panel')
          ?.textContent.includes('MINI-BOSS WAVE')
          && document.getElementById('wave-draft-panel')
            .textContent.includes('run relic'),
        hudInView: !!hr && hr.left >= 0 && hr.top >= 0
          && hr.right <= window.innerWidth + 1
          && hud.textContent.includes('×2'),
      };
    });
    if (draftPhone.cards !== 3 || !draftPhone.preview
        || draftPhone.cardH.some((h) => h < 44)
        || !draftPhone.hudInView) {
      fail(D, 'wave-draft', `draft/HUD wrong: ${JSON.stringify(draftPhone)}`);
    }
    await page.evaluate(() => {
      const scene = window.__conduitGame.scene.getScene('BossArena');
      scene.hideDraft();
      scene.wavePerks = {};
      scene.player._waveShield = 0;
      scene.refreshWavePerkHud();
    });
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

    // Training dummy DPS HUD (lobby, menu closed): readable
    // readout + 44px RESET inside the viewport, overlapping no
    // HUD box (pause, minimap, Arena button, touch actions,
    // health bar). At max minimap scale in portrait the HUD
    // hides the minimap instead (duo-bars precedent) — either
    // way there must be no visible overlap.
    const dummyHudCheck = async (label) => {
      await page.waitForFunction(
        () => document.getElementById('training-dummy-hud')
          ?.style.display === 'block',
        null, { timeout: 10000 })
        .catch(() => fail(D, label, 'dummy HUD did not appear'));
      await page.waitForTimeout(400);
      const hud = await page.evaluate(() => {
        const el = document.getElementById('training-dummy-hud');
        if (!el) return { missing: true };
        const r = el.getBoundingClientRect();
        const rect = (sel) => {
          const n = document.querySelector(sel);
          if (!n) return null;
          const b = n.getBoundingClientRect();
          if (!b.width || getComputedStyle(n).display === 'none'
              || getComputedStyle(n).visibility === 'hidden') {
            return null;
          }
          return { left: b.left, right: b.right,
            top: b.top, bottom: b.bottom };
        };
        const boxes = {
          pause: rect('#tc-pause'), minimap: rect('#minimap'),
          arenaBtn: rect('#boss-arena-menubtn'),
          actions: rect('#tc-actions'),
          health: { left: 0, right: 300, top: 150, bottom: 175 },
        };
        const overlaps = Object.entries(boxes)
          .filter(([, b]) => b && r.left < b.right
            && r.right > b.left && r.top < b.bottom
            && r.bottom > b.top)
          .map(([name]) => name);
        const reset = document.getElementById(
          'training-dummy-reset')?.getBoundingClientRect();
        const scene = window.__conduitGame.scene
          .getScene('BossArena');
        return {
          text: el.textContent,
          left: r.left, right: r.right, top: r.top,
          bottom: r.bottom, width: r.width,
          resetW: reset?.width ?? 0, resetH: reset?.height ?? 0,
          vw: window.innerWidth, vh: window.innerHeight,
          overlaps,
          dummyVisible: !!scene.trainingDummy?.visible,
          dummyLabel: scene.trainingDummy?.label?.text ?? '',
        };
      });
      if (hud.missing || !hud.text.includes('TRAINING DUMMY')
          || !hud.text.includes('DPS')
          || hud.left < 0 || hud.right > hud.vw + 1
          || hud.top < 0 || hud.bottom > hud.vh + 1
          || hud.resetW < 43.5 || hud.resetH < 43.5
          || !hud.dummyVisible
          || hud.dummyLabel !== 'TRAINING DUMMY'
          || hud.overlaps.length) {
        fail(D, label,
          `dummy HUD wrong/overlapping: ${JSON.stringify(hud)}`);
      }
      await tap(page, '#training-dummy-reset');
      await page.waitForTimeout(200);
      const afterTap = await page.evaluate(() =>
        document.getElementById('training-dummy-hud')
          ?.textContent ?? '');
      if (!afterTap.includes('0.0 DPS')) {
        fail(D, label, `RESET tap did not clear: ${afterTap}`);
      }
      return hud;
    };
    await dummyHudCheck('training-dummy-hud');
    await shot(page, D, '09d2-training-dummy');

    // Stacked dual HP bars (Tag-Team Duo): two readable rows,
    // inside the viewport, overlapping no HUD box (pause,
    // minimap, Arena button, touch actions, score/FPS text,
    // health bar).
    const duoCheck = async (label) => {
      await page.evaluate(() => {
        const scene = window.__conduitGame.scene
          .getScene('BossArena');
        scene.player.health = 999;
        scene.player.iFrame = true;
        scene.startPractice(0, 1, ['duo']);
      });
      await page.waitForFunction(
        () => document.querySelectorAll(
          '#boss-arena-duo-bars .duo-bar-row').length === 2,
        null, { timeout: 10000 })
        .catch(() => fail(D, label, 'duo bars did not appear'));
      await page.waitForTimeout(600);
      const duo = await page.evaluate(() => {
        const el = document.getElementById('boss-arena-duo-bars');
        if (!el) return { missing: true };
        const r = el.getBoundingClientRect();
        const rect = (sel) => {
          const n = document.querySelector(sel);
          if (!n) return null;
          const b = n.getBoundingClientRect();
          if (!b.width || getComputedStyle(n).display === 'none'
              || getComputedStyle(n).visibility === 'hidden') {
            return null;
          }
          return { left: b.left, right: b.right,
            top: b.top, bottom: b.bottom };
        };
        const ui = window.__conduitGame.scene
          .getScene('PlayerUI');
        const boxes = {
          pause: rect('#tc-pause'), minimap: rect('#minimap'),
          arenaBtn: rect('#boss-arena-menubtn'),
          actions: rect('#tc-actions'),
          health: { left: 0, right: 300, top: 150, bottom: 175 },
        };
        for (const [name, t] of [['fps', ui?.fpsText],
          ['score', ui?.scoreText]]) {
          const b = t?.getBounds?.();
          if (b?.width) boxes[name] = { left: b.left,
            right: b.right, top: b.top, bottom: b.bottom };
        }
        const overlaps = Object.entries(boxes)
          .filter(([, b]) => b && r.left < b.right
            && r.right > b.left && r.top < b.bottom
            && r.bottom > b.top)
          .map(([name]) => name);
        return {
          rows: el.querySelectorAll('.duo-bar-row').length,
          text: el.textContent,
          left: r.left, right: r.right, top: r.top,
          bottom: r.bottom, width: r.width,
          vw: window.innerWidth, vh: window.innerHeight,
          overlaps,
        };
      });
      if (duo.missing || duo.rows !== 2
          || !duo.text.includes('SNIPER')
          || !duo.text.includes('COUNTERWEIGHT')
          || duo.left < 0 || duo.right > duo.vw + 1
          || duo.top < 0 || duo.bottom > duo.vh + 1
          || duo.width < 240 || duo.overlaps.length) {
        fail(D, label, `duo bars wrong/overlapping: ${JSON.stringify(duo)}`);
      }
      return duo;
    };
    await duoCheck('boss-arena-duo-bars');
    await shot(page, D, '09d-duo-bars');
    // Co-op encounter HUD (Milestone 3): role + objective +
    // timer readable inside the viewport at 360-390px, no
    // overlap with pause/minimap/Arena button; menu picks
    // are 44px+ (menu audit above covers tap targets).
    await page.evaluate(() => {
      const scene = window.__conduitGame.scene
        .getScene('BossArena');
      scene.currentBoss?.die(scene.player);
      scene.partnerBoss?.die(scene.player);
    });
    await page.waitForFunction(
      () => document.getElementById('boss-arena-menu'),
      null, { timeout: 15000 }).catch(() => {});
    const coopPicks = await page.evaluate(() => {
      const picks = [...document.querySelectorAll(
        '.arena-coop-pick')];
      return { count: picks.length,
        heights: picks.map(
          (b) => b.getBoundingClientRect().height) };
    });
    if (coopPicks.count !== 13
        || coopPicks.heights.some((h) => h < 43.5)) {
      fail(D, 'boss-arena-coop-picks',
        `coop picks wrong: ${JSON.stringify(coopPicks)}`);
    }
    await page.evaluate(() => {
      const scene = window.__conduitGame.scene
        .getScene('BossArena');
      scene.hideBreakdown();
      scene.player.health = 999;
      scene.player.iFrame = true;
      scene.startCoopEncounter(4); // Torch Relay, scaled (Milestone D HUD)
    });
    await page.waitForFunction(
      () => document.getElementById('coop-hud'),
      null, { timeout: 10000 })
      .catch(() => fail(D, 'boss-arena-coop-hud',
        'coop HUD did not appear'));
    await page.waitForTimeout(500);
    const coopHud = await page.evaluate(() => {
      const el = document.getElementById('coop-hud');
      if (!el) return { missing: true };
      const r = el.getBoundingClientRect();
      const rect = (sel) => {
        const n = document.querySelector(sel);
        if (!n) return null;
        const b = n.getBoundingClientRect();
        if (!b.width || getComputedStyle(n).display === 'none') {
          return null;
        }
        return { left: b.left, right: b.right,
          top: b.top, bottom: b.bottom };
      };
      const boxes = { pause: rect('#tc-pause'),
        minimap: rect('#minimap'),
        arenaBtn: rect('#boss-arena-menubtn'),
        actions: rect('#tc-actions') };
      const overlaps = Object.entries(boxes)
        .filter(([, b]) => b && r.left < b.right
          && r.right > b.left && r.top < b.bottom
          && r.bottom > b.top)
        .map(([name]) => name);
      return { text: el.textContent, left: r.left,
        right: r.right, top: r.top, bottom: r.bottom,
        width: r.width, vw: window.innerWidth,
        vh: window.innerHeight, overlaps,
        pointerEvents: getComputedStyle(el).pointerEvents };
    });
    if (coopHud.missing
        || !coopHud.text.includes('TORCH RELAY')
        || !coopHud.text.includes('WEST RUNNER')
        || !coopHud.text.includes('SCALED SOLO')
        || coopHud.left < 0 || coopHud.right > coopHud.vw + 1
        || coopHud.top < 0 || coopHud.bottom > coopHud.vh + 1
        || coopHud.width < 240 || coopHud.overlaps.length
        || coopHud.pointerEvents !== 'none') {
      fail(D, 'boss-arena-coop-hud',
        `coop HUD wrong/overlapping: ${JSON.stringify(coopHud)}`);
    }
    await shot(page, D, '09d2-coop-hud');
    // Signal Plates HUD (Milestone B): lit-side readout fits
    // the same phone slot, role + scaled terms readable.
    // End the Torch run first: startCoopEncounter refuses
    // while a run is live, so starting Signal over it left
    // the Torch HUD up (observed both orientations).
    await page.evaluate(() => {
      const scene = window.__conduitGame.scene
        .getScene('BossArena');
      scene.finishCoop(true);
    });
    await page.waitForFunction(
      () => document.getElementById('boss-arena-menu'),
      null, { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => {
      const scene = window.__conduitGame.scene
        .getScene('BossArena');
      scene.hideBreakdown();
      scene.player.health = 999;
      scene.player.iFrame = true;
      scene.startCoopEncounter(7); // Signal Plates, scaled
    });
    await page.waitForFunction(() => {
      const el = document.getElementById('coop-hud');
      return el && el.textContent.includes('SIGNAL PLATES');
    }, null, { timeout: 10000 })
      .catch(() => fail(D, 'boss-arena-signal-hud',
        'signal HUD did not appear'));
    await page.waitForTimeout(500);
    const signalHud = await page.evaluate(() => {
      const el = document.getElementById('coop-hud');
      if (!el) return { missing: true };
      const r = el.getBoundingClientRect();
      return { text: el.textContent, left: r.left,
        right: r.right, top: r.top, bottom: r.bottom,
        width: r.width, vw: window.innerWidth,
        vh: window.innerHeight };
    });
    if (signalHud.missing
        || !signalHud.text.includes('WEST SIGNAL')
        || !signalHud.text.includes('WEST LIT')
        || !signalHud.text.includes('SCALED SOLO')
        || signalHud.left < 0
        || signalHud.right > signalHud.vw + 1
        || signalHud.top < 0
        || signalHud.bottom > signalHud.vh + 1
        || signalHud.width < 240) {
      fail(D, 'boss-arena-signal-hud',
        `signal HUD wrong: ${JSON.stringify(signalHud)}`);
    }
    await shot(page, D, '09d3-signal-hud');

    // Max scales (touch 1.3, minimap 1.6): the fixed default-
    // scale slot was covered by the 78px pause button / 211px
    // minimap. Seed max settings and reload into the arena so
    // placeMenuBtn reads them as the active scales.
    await page.evaluate(() => {
      localStorage.setItem('conduitTouchSettings', JSON.stringify({
        size: 1.3, opacity: 0.75, leftHanded: false,
        minimap: true, minimapSize: 1.6,
      }));
    });
    await page.goto(`${base}/?scene=BossArena`,
      { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const g = window.__conduitGame;
      return g?.scene.isActive('BossArena')
        && g.scene.getScene('BossArena').player
        && document.getElementById('boss-arena-menu');
    }, null, { timeout: 30000 });
    await page.evaluate(() => {
      window.__conduitGame.scene.getScene('BossArena').hideMenu();
    });
    await page.waitForTimeout(400);
    const arenaBtnMax = await page.evaluate(() => {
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
        btn, pause: rect('#tc-pause'), minimap: rect('#minimap'),
        pauseOverlap: overlaps(btn, rect('#tc-pause')),
        minimapOverlap: overlaps(btn, rect('#minimap')),
        vw: window.innerWidth, vh: window.innerHeight,
      };
    });
    if (!arenaBtnMax.btn || arenaBtnMax.btn.width < 43.5
      || arenaBtnMax.btn.height < 43.5
      || arenaBtnMax.btn.left < 0
      || arenaBtnMax.btn.right > arenaBtnMax.vw + 1
      || arenaBtnMax.btn.bottom > arenaBtnMax.vh + 1) {
      fail(D, 'boss-arena-menubtn-max',
        `missing/<44px/offscreen at max scales: ${JSON.stringify(arenaBtnMax)}`);
    }
    if (arenaBtnMax.pauseOverlap) {
      fail(D, 'boss-arena-menubtn-max',
        `overlaps touch pause at max scales: ${JSON.stringify(arenaBtnMax)}`);
    }
    if (arenaBtnMax.minimapOverlap) {
      fail(D, 'boss-arena-menubtn-max',
        `overlaps minimap at max scales: ${JSON.stringify(arenaBtnMax)}`);
    }
    await dummyHudCheck('training-dummy-hud-max');
    await shot(page, D, '09c-arena-max-scales');
    await duoCheck('boss-arena-duo-bars-max');
    await shot(page, D, '09e-duo-bars-max');
    // --- Editor Studio + Milestone 4 (portrait + landscape) -----
    // Wire tool + studio row + flow HUD in the real #editor at
    // 360px: no page overflow, every studio control >=44px tall,
    // flow HUD wraps inside the viewport. (Generic audit() is not
    // used here: the editor's scrollable rows legitimately hold
    // off-screen buttons inside overflow-x:auto containers.)
    if (device.name === 'pixel-portrait'
        || device.name === 'pixel-landscape') {
      const P = (name, type, value) => ({ name, type, value });
      const studioMap = fakeMap();
      const objs = studioMap.layers.find((l) => l.name === 'objects').objects;
      objs.push(
        { height: 32, id: 2, name: 'spawnFinishLine', rotation: 0,
          type: '', visible: true, width: 32, x: 50 * 32, y: 27 * 32 },
        { height: 32, id: 3, name: 'spawnSwitch', rotation: 0, type: '',
          visible: true, width: 32, x: 10 * 32, y: 27 * 32,
          properties: [P('link', 'string', 'a')] },
        { height: 32, id: 4, name: 'spawnSpawner', rotation: 0, type: '',
          visible: true, width: 32, x: 16 * 32, y: 27 * 32,
          properties: [P('link', 'string', 'a'),
            P('enemy', 'string', 'duck'), P('count', 'int', 2)] },
        { height: 32, id: 6, name: 'spawnKite', rotation: 0,
          type: '', visible: true, width: 32, x: 24 * 32, y: 24 * 32 },
        { height: 32, id: 5, name: 'spawnEncounterZone', rotation: 0,
          type: '', visible: true, width: 32, x: 38 * 32, y: 22 * 32,
          properties: [P('link', 'string', 'ez'),
            P('width', 'int', 16), P('height', 'int', 10),
            P('waves', 'string', 'duck:2;tick:1')] },
      );
      await page.goto(`${base}/#editor`, { waitUntil: 'load' });
      await page.evaluate((m) => {
        localStorage.setItem('conduit-editor-map', JSON.stringify(m));
      }, studioMap);
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => window.__conduitEditor,
        null, { timeout: 15000 });
      await tapText(page, '[data-row="studio"] button', 'Flow');
      await page.waitForTimeout(400);
      // Milestone 4: templates row + telegraph preview row.
      await tapText(page, '[data-row="categories"] button', 'Enemies');
      await tapText(page, '.ed-obj-btn', 'Kite');
      await page.waitForTimeout(400);
      // Milestone A fix 11: short landscape collapses the
      // templates/telegraph rows behind a toggle (canvas
      // keeps its space); portrait shows rows, no toggle.
      // Expand before the row checks below.
      const collapse = await page.evaluate(() => {
        const toggle = document.querySelector(
          '.ed-collapse-toggle');
        const templates = document.querySelector(
          '[data-row="templates"]');
        return {
          toggleVisible: !!toggle
            && getComputedStyle(toggle).display !== 'none'
            && toggle.getBoundingClientRect().height >= 43.5,
          templatesHidden: getComputedStyle(templates)
            .display === 'none',
          expanded: toggle?.getAttribute('aria-expanded'),
        };
      });
      if (device.name === 'pixel-landscape') {
        if (!collapse.toggleVisible || !collapse.templatesHidden
          || collapse.expanded !== 'false') {
          fail(D, 'editor-collapse',
            `short landscape rows not collapsed: ${JSON.stringify(collapse)}`);
        }
        await tapText(page, '.ed-collapse-toggle', 'Templates');
        await page.waitForTimeout(300);
        const expanded = await page.evaluate(() => ({
          templatesHidden: getComputedStyle(document
            .querySelector('[data-row="templates"]'))
            .display === 'none',
          expanded: document.querySelector(
            '.ed-collapse-toggle')
            ?.getAttribute('aria-expanded'),
        }));
        if (expanded.templatesHidden
          || expanded.expanded !== 'true') {
          fail(D, 'editor-collapse',
            `toggle did not expand rows: ${JSON.stringify(expanded)}`);
        }
      } else if (collapse.toggleVisible
        || collapse.templatesHidden) {
        fail(D, 'editor-collapse',
          `portrait must show rows without toggle: ${JSON.stringify(collapse)}`);
      }
      const studio = await page.evaluate(() => {
        const rects = (sel) => [...document.querySelectorAll(sel)]
          .filter((el) => !el.hidden)
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { text: el.textContent.trim().slice(0, 24),
              w: r.width, h: r.height, left: r.left, right: r.right };
          });
        const flow = document.querySelector('[data-row="flow"]');
        const fr = flow.getBoundingClientRect();
        return {
          docScrollW: document.documentElement.scrollWidth,
          vw: window.innerWidth,
          studioControls: rects(
            '[data-row="studio"] button, [data-row="studio"] select'),
          wireBtn: rects('[data-row="tools"] button')
            .find((b) => b.text.includes('Wire')) ?? null,
          flowHidden: flow.hidden,
          flowText: flow.textContent,
          flowLeft: fr.left, flowRight: fr.right,
          state: window.__conduitEditor.state(),
          templateControls: rects('[data-row="templates"] button'),
          teleRow: (() => {
            const el = document.querySelector('[data-row="telegraph"]');
            const r = el.getBoundingClientRect();
            return { hidden: el.hidden, left: r.left, right: r.right,
              text: el.textContent.slice(0, 80) };
          })(),
          teleControls: rects(
            '[data-row="telegraph"] button, .ed-tele-scrub'),
          canvasH: document.querySelector('canvas.ed-map')
            .getBoundingClientRect().height,
          resumeBtn: rects('[data-act="play-resume"]')[0] ?? null,
        };
      });
      if (studio.docScrollW > studio.vw + 1) {
        fail(D, 'editor-studio',
          `document scrollWidth ${studio.docScrollW} > viewport ${studio.vw}`);
      }
      for (const c of studio.studioControls) {
        if (c.h < 43.5 || c.w < 43.5) {
          fail(D, 'editor-studio',
            `studio control <44px: "${c.text}" ${Math.round(c.w)}x${Math.round(c.h)}`);
        }
      }
      if (!studio.wireBtn || studio.wireBtn.h < 43.5) {
        fail(D, 'editor-studio',
          `Wire tool button missing/<44px: ${JSON.stringify(studio.wireBtn)}`);
      }
      if (studio.flowHidden || !studio.flowText.includes('plain-jump')
        || studio.flowLeft < 0 || studio.flowRight > studio.vw + 1) {
        fail(D, 'editor-studio',
          `flow HUD bad: hidden=${studio.flowHidden} `
          + `[${Math.round(studio.flowLeft)}..${Math.round(studio.flowRight)}] `
          + `vs vw ${studio.vw}, text="${studio.flowText.slice(0, 60)}"`);
      }
      if (!studio.state.wires?.some((w) => w.link === 'a'
        && w.targets.includes('spawnSpawner'))) {
        fail(D, 'editor-studio',
          `seeded wire not in editor state: ${JSON.stringify(studio.state.wires)}`);
      }
      for (const c of studio.templateControls) {
        if (c.h < 43.5 || c.w < 43.5) {
          fail(D, 'editor-templates',
            `template control <44px: "${c.text}" ${Math.round(c.w)}x${Math.round(c.h)}`);
        }
      }
      if (!studio.templateControls.some(
          (c) => c.text.includes('Encounter waves'))
        || !studio.templateControls.some(
          (c) => c.text.includes('Co-op: Twin Bells'))
        || !studio.templateControls.some(
          (c) => c.text.includes('Boss module: Harrow'))
        || !studio.templateControls.some(
          (c) => c.text.includes('Snap squad'))
        || !studio.templateControls.some(
          (c) => c.text.includes('Elite yard'))) {
        fail(D, 'editor-templates',
          'encounter/co-op/boss34-36/snap template buttons missing');
      }
      // Milestone E: one-row top bar, play controls visible
      // without scrolling, armed template detail as visible
      // text inside the viewport (not tooltip-only).
      const barCheck = await page.evaluate(() => {
        const rect = (sel) => {
          const r = document.querySelector(sel)
            .getBoundingClientRect();
          return { left: r.left, right: r.right, h: r.height };
        };
        return {
          barH: document.querySelector('.ed-bar')
            .getBoundingClientRect().height,
          play: rect('[data-act="play"]'),
          cursor: rect('[data-act="play-cursor"]'),
          resume: rect('[data-act="play-resume"]'),
          vw: window.innerWidth,
        };
      });
      if (barCheck.barH > 64
        || [barCheck.play, barCheck.cursor, barCheck.resume]
          .some((r) => r.left < 0 || r.right > barCheck.vw + 1
            || r.h < 43.5)) {
        fail(D, 'editor-playbar',
          `top bar not one-row/one-tap: ${JSON.stringify(barCheck)}`);
      }
      await tapText(page, '[data-row="templates"] button',
        'Boss module: Harrow');
      await page.waitForTimeout(300);
      const detail = await page.evaluate(() => {
        const el = document.querySelector(
          '[data-row="template-detail"]');
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { hidden: el.hidden, text: el.textContent,
          left: r.left, right: r.right, vw: window.innerWidth,
          clientH: el.clientHeight, scrollH: el.scrollHeight,
          overflowY: cs.overflowY, maxHeight: cs.maxHeight,
          armed: window.__conduitEditor.state().stampArmed };
      });
      if (detail.hidden || detail.armed !== 'boss-module-harrow'
        || !detail.text.includes('Harrow')
        || !detail.text.includes('wired exit')
        || detail.left < 0 || detail.right > detail.vw + 1) {
        fail(D, 'editor-template-detail',
          `visible template detail bad: ${JSON.stringify(detail).slice(0, 200)}`);
      }
      // Short landscape: detail is height-capped + scrolls
      // internally instead of starving the canvas.
      if (device.name === 'pixel-landscape'
        && (detail.overflowY !== 'auto'
          || detail.clientH > 121)) {
        fail(D, 'editor-template-detail-scroll',
          `landscape detail not capped/scrollable: ${JSON.stringify(detail)}`);
      }
      await tapText(page, '[data-row="templates"] button',
        'Boss module: Harrow');
      await page.waitForTimeout(200);
      if (studio.teleRow.hidden
        || studio.teleRow.left < 0
        || studio.teleRow.right > studio.vw + 1
        || !studio.teleRow.text.includes('Kite')) {
        fail(D, 'editor-telegraph',
          `telegraph row bad: ${JSON.stringify(studio.teleRow)} vs vw ${studio.vw}`);
      }
      for (const c of studio.teleControls) {
        if (c.h < 43.5) {
          fail(D, 'editor-telegraph',
            `telegraph control <44px tall: "${c.text}" ${Math.round(c.w)}x${Math.round(c.h)}`);
        }
      }
      if (studio.canvasH < 120) {
        fail(D, 'editor-canvas',
          `editor canvas collapsed: ${Math.round(studio.canvasH)}px`);
      }
      if (!studio.resumeBtn || studio.resumeBtn.h < 43.5) {
        fail(D, 'editor-resume',
          `Resume button missing/<44px: ${JSON.stringify(studio.resumeBtn)}`);
      }
      // Module placement dialog (one touch sheet, selects
      // 44px+, card inside the viewport and internally
      // scrollable in short landscape) at 360x740 + 740x360.
      // Clear any armed template first (the detail check's
      // disarm tap can miss in the scrollable templates row;
      // an armed stamp would place instead of opening the
      // module dialog).
      await page.keyboard.press('Escape');
      await tapText(page, '[data-row="categories"] button',
        'Puzzle');
      await tapText(page, '.ed-obj-btn', 'Encounter module');
      await page.waitForTimeout(300);
      // Palette taps scroll the page (short landscape: the
      // canvas ends up above the fold) — bring it back
      // before tapping a tile.
      await page.locator('canvas.ed-map').scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      const canvasBox = await page.locator('canvas.ed-map')
        .boundingBox();
      const tapDiag = await page.evaluate(([x, y]) => ({
        state: window.__conduitEditor.state(),
        atPoint: document.elementFromPoint(x, y)?.className,
      }), [canvasBox.x + canvasBox.width * 0.6,
        canvasBox.y + canvasBox.height * 0.45]);
      if (tapDiag.state.tool !== 'object'
        || tapDiag.state.objectType !== 'spawnCoopModule'
        || tapDiag.state.stampArmed) {
        fail(D, 'editor-module-dialog',
          `module not armed for placement: tool=${tapDiag.state.tool} type=${tapDiag.state.objectType} stamp=${tapDiag.state.stampArmed} at=${tapDiag.atPoint} box=${JSON.stringify(canvasBox)}`);
      }
      await page.touchscreen.tap(
        canvasBox.x + canvasBox.width * 0.6,
        canvasBox.y + canvasBox.height * 0.45);
      await page.waitForFunction(() =>
        !document.querySelector('.ed-module-modal').hidden,
      null, { timeout: 5000 }).catch(() =>
        fail(D, 'editor-module-dialog', 'dialog did not open'));
      await page.waitForTimeout(300);
      const modDialog = await page.evaluate(() => {
        const modal = document.querySelector('.ed-module-modal');
        const card = modal.querySelector('.ed-module-card');
        const r = card.getBoundingClientRect();
        const targets = [...modal.querySelectorAll(
          'select, input, button')]
          .filter((el) => !el.disabled)
          .map((el) => el.getBoundingClientRect().height);
        return {
          open: !modal.hidden,
          minTarget: Math.min(...targets),
          left: r.left, right: r.right, top: r.top,
          bottom: r.bottom, vw: window.innerWidth,
          vh: window.innerHeight,
          cardOverflowY: getComputedStyle(card).overflowY,
          bossDisabled: document.querySelector(
            '[data-mod="boss"]').disabled,
        };
      });
      if (!modDialog.open || modDialog.minTarget < 43.5
        || modDialog.left < -1
        || modDialog.right > modDialog.vw + 1
        || modDialog.top < -1
        || modDialog.bottom > modDialog.vh + 1
        || modDialog.cardOverflowY !== 'auto'
        || !modDialog.bossDisabled) {
        fail(D, 'editor-module-dialog',
          `dialog bad: ${JSON.stringify(modDialog)}`);
      }
      await shot(page, D, '10b-editor-module-dialog');
      if (modDialog.open) await page.evaluate(() => {
        const sel = document.querySelector('[data-mod="module"]');
        sel.value = 'boss';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        document.querySelector('[data-mod="boss"]').value
          = 'boss34';
        document.querySelector('[data-mod="link"]').value
          = 'mod1';
      });
      if (modDialog.open) {
        await tap(page, '[data-act="module-place"]');
        await page.waitForTimeout(300);
      }
      const placedModule = await page.evaluate(() => {
        const st = window.__conduitEditor.state();
        const o = st.map.layers.find((l) => l.name === 'objects')
          .objects.find((q) => q.name === 'spawnCoopModule');
        const prop = (n) => o?.properties
          ?.find((q) => q.name === n)?.value;
        return { found: !!o, module: prop('module'),
          boss: prop('boss'), link: prop('link'),
          dialogHidden: document.querySelector(
            '.ed-module-modal').hidden };
      });
      if (!placedModule.found || placedModule.module !== 'boss'
        || placedModule.boss !== 'boss34'
        || placedModule.link !== 'mod1'
        || !placedModule.dialogHidden) {
        fail(D, 'editor-module-dialog',
          `module not placed from dialog: ${JSON.stringify(placedModule)}`);
      }
      // Milestone C touch module editing at the same two
      // viewports: placed module is selected, edit row
      // controls are 44px+, W+ resizes, Edit reopens the
      // dialog prefilled and Save writes back in place.
      const editRow = await page.evaluate(() => {
        const el = document.querySelector(
          '[data-row="module-edit"]');
        if (!el) return { missing: true };
        const btns = [...el.querySelectorAll('button')];
        const r = el.getBoundingClientRect();
        return { hidden: el.hidden,
          labels: btns.map((b) => b.textContent),
          minTarget: Math.min(...btns.map(
            (b) => b.getBoundingClientRect().height)),
          left: r.left, right: r.right,
          vw: window.innerWidth };
      });
      if (editRow.missing || editRow.hidden
        || editRow.minTarget < 43.5
        || editRow.left < -1 || editRow.right > editRow.vw + 1
        || !editRow.labels.some((l) => l.includes('Edit module'))) {
        fail(D, 'editor-module-edit',
          `edit row bad: ${JSON.stringify(editRow)}`);
      } else {
        await tapText(page, '[data-row="module-edit"] button',
          'W+');
        await page.waitForTimeout(200);
        await tapText(page, '[data-row="module-edit"] button',
          'Edit module');
        await page.waitForFunction(() =>
          !document.querySelector('.ed-module-modal').hidden,
        null, { timeout: 5000 }).catch(() =>
          fail(D, 'editor-module-edit',
            'edit dialog did not open'));
        await page.waitForTimeout(300);
        const editDlg = await page.evaluate(() => {
          const card = document.querySelector('.ed-module-card');
          const r = card.getBoundingClientRect();
          return {
            title: document.querySelector(
              '[data-mod="title"]').textContent,
            width: document.querySelector(
              '[data-mod="width"]').value,
            link: document.querySelector(
              '[data-mod="link"]').value,
            left: r.left, right: r.right, top: r.top,
            bottom: r.bottom, vw: window.innerWidth,
            vh: window.innerHeight,
          };
        });
        if (!editDlg.title.includes('Edit')
          || editDlg.width !== '29' || editDlg.link !== 'mod1'
          || editDlg.left < -1 || editDlg.right > editDlg.vw + 1
          || editDlg.top < -1
          || editDlg.bottom > editDlg.vh + 1) {
          fail(D, 'editor-module-edit',
            `edit dialog bad: ${JSON.stringify(editDlg)}`);
        }
        await shot(page, D, '10d-editor-module-edit');
        await tap(page, '[data-act="module-place"]');
        await page.waitForTimeout(300);
        const afterEdit = await page.evaluate(() => {
          const st = window.__conduitEditor.state();
          const mods = st.map.layers
            .find((l) => l.name === 'objects').objects
            .filter((q) => q.name === 'spawnCoopModule');
          const prop = (n) => mods[0]?.properties
            ?.find((q) => q.name === n)?.value;
          return { count: mods.length, width: prop('width'),
            link: prop('link'),
            dialogHidden: document.querySelector(
              '.ed-module-modal').hidden };
        });
        if (afterEdit.count !== 1 || afterEdit.width !== 29
          || afterEdit.link !== 'mod1'
          || !afterEdit.dialogHidden) {
          fail(D, 'editor-module-edit',
            `module edit not saved in place: ${JSON.stringify(afterEdit)}`);
        }
      }
      await shot(page, D, '10-editor-studio');
    }
    // Finale draft panel at phone sizes (360x740 + 740x360):
    // procgen finale module clear opens the draft hand; cards
    // 44px+, panel inside the viewport (audit), pick lands.
    if (device.name === 'pixel-portrait'
        || device.name === 'pixel-landscape') {
      await page.goto(
        `${base}/?scene=ProceduralLevel&finale=smokefinale1`
        + '#proc=smokefinale1',
        { waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => {
        const sc = window.__conduitGame?.scene
          ?.getScene('ProceduralLevel');
        return !!sc?.player?.alive;
      }, null, { timeout: 30000 });
      await page.evaluate(async () => {
        const scene = window.__conduitGame.scene
          .getScene('ProceduralLevel');
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        scene.player.health = 999;
        scene.player.iFrame = true;
        const mod = scene.puzzleBus.pieces
          .find((pc) => pc.netKind === 'module' && pc.finale);
        if (!mod) return;
        scene.player.setPosition(mod.cx, mod.cy + 200);
        scene.player.setVelocity(0, 0);
        let boss = null;
        for (let i = 0; i < 60 && !boss; i++) {
          await sleep(100);
          boss = mod.state === 'active' ? mod.bossEnemy : null;
        }
        boss?.die?.();
        // Pick through any depth draft queued ahead of the
        // finale hand until the weapon card shows.
        for (let attempt = 0; attempt < 3; attempt++) {
          let panel = null;
          for (let i = 0; i < 40 && !panel; i++) {
            await sleep(100);
            panel = document.getElementById('proc-draft-panel');
          }
          if (!panel) return;
          const cards = [...panel.querySelectorAll(
            '.wave-draft-card')];
          if (cards.some((c) => (c.dataset.perkKey ?? '')
            .startsWith('runweapon_'))) return;
          cards[0]?.click();
          await sleep(400);
        }
      });
      await page.waitForSelector(
        '#proc-draft-panel .wave-draft-card', { timeout: 10000 })
        .catch(() => fail(D, 'finale-draft',
          'finale draft panel did not open'));
      await page.waitForTimeout(300);
      await audit(page, D, 'finale-draft', '#proc-draft-panel');
      const finaleDraft = await page.evaluate(() => {
        const panel = document.getElementById('proc-draft-panel');
        const cards = [...panel.querySelectorAll(
          '.wave-draft-card')];
        const r = panel.getBoundingClientRect();
        return {
          cards: cards.length,
          cardH: cards.map((c) =>
            c.getBoundingClientRect().height),
          weaponCard: cards.some((c) =>
            (c.dataset.perkKey ?? '').startsWith('runweapon_')),
          left: r.left, right: r.right, top: r.top,
          bottom: r.bottom, vw: window.innerWidth,
          vh: window.innerHeight,
        };
      });
      if (finaleDraft.cards !== 3 || !finaleDraft.weaponCard
        || finaleDraft.cardH.some((h) => h < 43.5)
        || finaleDraft.left < -1
        || finaleDraft.right > finaleDraft.vw + 1
        || finaleDraft.top < -1
        || finaleDraft.bottom > finaleDraft.vh + 1) {
        fail(D, 'finale-draft',
          `finale draft bad: ${JSON.stringify(finaleDraft)}`);
      }
      await shot(page, D, '10c-finale-draft');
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
