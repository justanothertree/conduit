// minimap.js — corner minimap HUD (Yaya, 2026-12-03).
//
// Drawn from the current level's Tiled collision layers (walls +
// walls2), cached once per level into an offscreen canvas; each
// frame only blits the cached image and stamps dots/icons. Shows
// the area around the player; tap/click or M toggles full-level
// view. Phone-first: safe-area aware, top-right below the pause
// button / race timer, semi-transparent, clear of touch controls
// (bottom) and the boss bar (top-center). Settings (show/hide,
// size) live in the same localStorage blob as touch settings and
// are exposed in the touch settings menu; M works on desktop too.
// No effect on movement or physics — read-only view of scene state.

import './minimap.css';
import GameManager from '../things/GameManager.js';
import { isDomPanelOpen } from './domPanels.js';
import { loadTouchSettings } from './TouchControls.js';

const VIEW_TILES = 44; // tiles across in follow view

let root = null;
let canvas = null;
let ctx = null;
let cache = null;      // offscreen canvas of the whole level
let cacheKey = null;   // scene key + map size it was built for
let icons = [];        // {x, y, kind, id} in tile coords
let fullView = false;
let started = false;

// Current on-screen footprint in CSS px, or null while hidden.
// playerUI reads this so the boss bar never slides under the minimap.
export function minimapBox() {
    if (!root || root.style.display === 'none') return null;
    const r = root.getBoundingClientRect();
    if (!r.width) return null;
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
}

// Hide while any menu/panel is open: DOM panels (inventory / shard
// shop / pick panel, via domPanels.js), the touch pause slide-out
// (#tc-menu.open), and the Phaser Esc menu (scene visibility, same
// check TouchControls uses). Otherwise the minimap sits over the
// pause menu and eats Heal/Interact/Inventory taps.
function menuOpen(scene) {
    if (isDomPanelOpen()) return true;
    if (document.querySelector('#tc-menu.open')) return true;
    const em = scene?.scene.get('EscMenu');
    return !!(em && (em.visible || em.scene.isVisible()));
}

function buildCache(scene) {
    const map = scene.tilemap;
    if (!map) return false;
    // Scene key + size is not a map identity: EditorLevel hosts every
    // community/editor map and ProceduralLevel every seed, so two
    // different maps with the same dimensions shared a stale cache
    // (walls and icons from the previous map). Include the map's own
    // identity where the scene carries one — community code, proc
    // seed, or editor fingerprint; fixed levels need none. Same map
    // across respawns keeps the same identity, so the cache still
    // survives restarts.
    const mapId = scene.communityMap?.code ?? scene.procSeed
        ?? scene.editorRun?.fingerprint ?? '';
    const key = `${scene.scene.key}:${mapId}:${map.width}x${map.height}`;
    if (cache && cacheKey === key) return true;
    const walls = map.getLayer('walls')?.data;
    const walls2 = map.getLayer('walls2')?.data;
    if (!walls) return false;
    cache = document.createElement('canvas');
    cache.width = map.width;
    cache.height = map.height;
    const c = cache.getContext('2d');
    c.fillStyle = 'rgba(10,12,24,0.85)';
    c.fillRect(0, 0, map.width, map.height);
    for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
            const t = walls[y]?.[x];
            const t2 = walls2?.[y]?.[x];
            if (t && t.index > 0) {
                c.fillStyle = '#8a94b8';
                c.fillRect(x, y, 1, 1);
            } else if (t2 && t2.index > 0) {
                c.fillStyle = '#c65a3a';
                c.fillRect(x, y, 1, 1);
            }
        }
    }
    icons = [];
    const objs = map.getObjectLayer('objects')?.objects || [];
    for (const o of objs) {
        // Map, not an object literal: a hostile map object named
        // "constructor" would resolve through the prototype chain.
        const kind = ICON_KINDS.get(o.name);
        if (!kind) continue;
        const idProp = o.properties?.find((p) => p.name === 'id');
        icons.push({ x: o.x / 32, y: o.y / 32, kind, id: idProp?.value });
    }
    cacheKey = key;
    return true;
}

const ICON_KINDS = new Map([
    ['spawnCheckpoint', 'checkpoint'],
    ['spawnShard', 'shard'],
    ['spawnPortal', 'portal'],
    ['spawnFinishLine', 'finish'],
    ['spawnBoss', 'boss'], ['spawnBoss2', 'boss'],
    ['spawnBoss3', 'boss'], ['spawnMiniboss', 'boss'],
    ['spawnBoss4', 'boss'], ['spawnBoss5', 'boss'],
    ['spawnBoss6', 'boss'], ['spawnBoss7', 'boss'], ['spawnBoss8', 'boss'],
    ['spawnBoss9', 'boss'], ['spawnBoss10', 'boss'], ['spawnBoss11', 'boss'], ['spawnBoss12', 'boss'], ['spawnBoss13', 'boss'], ['spawnBoss14', 'boss'], ['spawnBoss15', 'boss'], ['spawnBoss16', 'boss'], ['spawnBoss17', 'boss'], ['spawnBoss18', 'boss'], ['spawnBoss19', 'boss'],
    ['spawnBoss20', 'boss'], ['spawnBoss21', 'boss'],
    ['spawnBoss22', 'boss'], ['spawnBoss23', 'boss'], ['spawnBoss24', 'boss'], ['spawnBoss25', 'boss'], ['spawnBoss26', 'boss'], ['spawnBoss27', 'boss'], ['spawnBoss28', 'boss'], ['spawnBoss29', 'boss'], ['spawnBoss30', 'boss'],
    ['spawnBoss31', 'boss'], ['spawnBoss32', 'boss'], ['spawnBoss33', 'boss'],
    ['spawnBoss34', 'boss'], ['spawnBoss35', 'boss'], ['spawnBoss36', 'boss'],
    ['spawnBoss37', 'boss'], ['spawnBoss38', 'boss'], ['spawnBoss39', 'boss'], ['spawnBoss40', 'boss'], ['spawnBoss41', 'boss'], ['spawnBoss42', 'boss'], ['spawnBoss43', 'boss'], ['spawnBoss44', 'boss'], ['spawnBoss45', 'boss'],
    ['spawnPercher', 'enemy'], ['spawnSerpent', 'enemy'], ['spawnBellcrab', 'enemy'], ['spawnStrider', 'enemy'], ['spawnSpool', 'enemy'], ['spawnCinder', 'enemy'],
    ['spawnTick', 'enemy'], ['spawnGloam', 'enemy'],
    ['spawnClapper', 'enemy'], ['spawnMirrorling', 'enemy'], ['spawnLatch', 'enemy'],
    ['spawnKite', 'enemy'], ['spawnAnvil', 'enemy'], ['spawnMetronome', 'enemy'], ['spawnPrism', 'enemy'], ['spawnUrchin', 'enemy'],
    ['spawnGimbal', 'enemy'], ['spawnPlumb', 'enemy'], ['spawnTrestle', 'enemy'], ['spawnAbacus', 'enemy'],
    ['spawnPennant', 'enemy'], ['spawnSluice', 'enemy'], ['spawnTrowel', 'enemy'], ['spawnKiln', 'enemy'], ['spawnBellows', 'enemy'], ['spawnQuill', 'enemy'], ['spawnCistern', 'enemy'], ['spawnMoth', 'enemy'], ['spawnFunnel', 'enemy'], ['spawnSickle', 'enemy'], ['spawnBeacon', 'enemy'], ['spawnCart', 'enemy'],
]);

const ICON_STYLE = {
    checkpoint: ['#50dc78', 3],
    shard: ['#50dcf0', 2.5],
    portal: ['#c86bff', 3.5],
    finish: ['#ffffff', 4],
    boss: ['#ff5050', 4],
    enemy: ['#fbbf24', 2.5],
};

function draw() {
    const scene = document.activeGameScene;
    const settings = loadTouchSettings();
    const show = settings.minimap !== false && scene?.player
        && !menuOpen(scene) && buildCache(scene);
    root.style.display = show ? 'block' : 'none';
    if (!show) return;
    const map = scene.tilemap;
    // Follow view is square; full view preserves the map's aspect
    // ratio (non-square maps used to stretch) and is capped by vh
    // as well as vw so landscape full view stays on screen and
    // clear of the touch buttons (CSS centers it horizontally).
    let sizeW, sizeH;
    if (fullView) {
        const maxW = Math.min(window.innerWidth * 0.78, 420);
        const maxH = Math.min(window.innerHeight * 0.7, 420);
        const scale = Math.min(maxW / map.width, maxH / map.height);
        sizeW = Math.max(44, Math.round(map.width * scale));
        sizeH = Math.max(44, Math.round(map.height * scale));
    } else {
        sizeW = sizeH = Math.round(132 * (settings.minimapSize || 1));
        // Short landscape screens: the action-button cluster starts
        // ~206px off the bottom, so cap the square to fit between
        // the pause button and the cluster.
        if (window.innerHeight < 520) {
            sizeW = sizeH = Math.min(sizeW,
                Math.max(72, window.innerHeight - 294));
        }
    }
    if (canvas.width !== sizeW || canvas.height !== sizeH) {
        canvas.width = sizeW;
        canvas.height = sizeH;
        root.style.width = `${sizeW}px`;
        root.style.height = `${sizeH}px`;
    }
    let vx, vy, vw, vh;
    if (fullView) {
        vw = map.width; vh = map.height; vx = 0; vy = 0;
    } else {
        vw = VIEW_TILES; vh = VIEW_TILES;
        vx = scene.player.x / 32 - vw / 2;
        vy = scene.player.y / 32 - vh / 2;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, sizeW, sizeH);
    ctx.drawImage(cache, vx, vy, vw, vh, 0, 0, sizeW, sizeH);
    const sx = sizeW / vw;
    const sy = sizeH / vh;
    const collected = GameManager.collectedItems || [];
    for (const icon of icons) {
        if (icon.kind === 'shard' && collected.includes(icon.id)) continue;
        const [color, r] = ICON_STYLE[icon.kind];
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc((icon.x - vx) * sx, (icon.y - vy) * sy, r, 0, Math.PI * 2);
        ctx.fill();
    }
    // Other players (same scene only), then the local player on top.
    const others = scene.network?.otherPlayers || {};
    ctx.fillStyle = '#ffb84d';
    for (const id in others) {
        const g = others[id];
        if (!g || g.myData?.scene !== scene.scene.key) continue;
        ctx.beginPath();
        ctx.arc((g.x / 32 - vx) * sx, (g.y / 32 - vy) * sy, 3, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#222';
    ctx.beginPath();
    ctx.arc((scene.player.x / 32 - vx) * sx,
        (scene.player.y / 32 - vy) * sy, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
}

export function initMinimap() {
    if (started) return;
    started = true;
    root = document.createElement('div');
    root.id = 'minimap';
    // Tap/click toggles full view — expose that to screen readers.
    // (Keyboard path is M; the canvas itself is decorative pixels.)
    root.setAttribute('role', 'button');
    root.setAttribute('aria-label', 'Minimap, toggle full view');
    root.setAttribute('aria-pressed', 'false');
    canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    root.appendChild(canvas);
    document.body.appendChild(root);
    ctx = canvas.getContext('2d');
    const setFullView = (v) => {
        fullView = v;
        root.classList.toggle('full', fullView);
        root.setAttribute('aria-pressed', String(fullView));
    };
    const toggle = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setFullView(!fullView);
    };
    root.addEventListener('touchstart', toggle, { passive: false });
    root.addEventListener('mousedown', toggle);
    window.addEventListener('keydown', (e) => {
        if (e.code !== 'KeyM' || e.repeat) return;
        // The minimap hides behind a DOM panel; M must not toggle its
        // full view back there either.
        if (isDomPanelOpen()) return;
        // Typing in chat / the name box must not toggle the map.
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
            || el.tagName === 'SELECT' || el.isContentEditable)) return;
        setFullView(!fullView);
    });
    // ~10fps is plenty for a minimap and keeps it off the frame budget.
    setInterval(draw, 100);
}
