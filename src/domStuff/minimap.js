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

const SETTINGS_KEY = 'conduitTouchSettings';
const VIEW_TILES = 44; // tiles across in follow view

function loadSettings() {
    try {
        return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    } catch {
        return {};
    }
}

let root = null;
let canvas = null;
let ctx = null;
let cache = null;      // offscreen canvas of the whole level
let cacheKey = null;   // scene key + map size it was built for
let icons = [];        // {x, y, kind, id} in tile coords
let fullView = false;
let started = false;

function buildCache(scene) {
    const map = scene.tilemap;
    if (!map) return false;
    const key = `${scene.scene.key}:${map.width}x${map.height}`;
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
        const kind = {
            spawnCheckpoint: 'checkpoint',
            spawnShard: 'shard',
            spawnPortal: 'portal',
            spawnFinishLine: 'finish',
            spawnBoss: 'boss', spawnBoss2: 'boss',
            spawnBoss3: 'boss', spawnMiniboss: 'boss',
        }[o.name];
        if (!kind) continue;
        const idProp = o.properties?.find((p) => p.name === 'id');
        icons.push({ x: o.x / 32, y: o.y / 32, kind, id: idProp?.value });
    }
    cacheKey = key;
    return true;
}

const ICON_STYLE = {
    checkpoint: ['#50dc78', 3],
    shard: ['#50dcf0', 2.5],
    portal: ['#c86bff', 3.5],
    finish: ['#ffffff', 4],
    boss: ['#ff5050', 4],
};

function draw() {
    const scene = document.activeGameScene;
    const settings = loadSettings();
    const show = settings.minimap !== false && scene?.player && buildCache(scene);
    root.style.display = show ? 'block' : 'none';
    if (!show) return;
    const size = Math.round(132 * (settings.minimapSize || 1));
    if (canvas.width !== size) {
        canvas.width = size;
        canvas.height = size;
        root.style.width = `${size}px`;
        root.style.height = `${size}px`;
    }
    const map = scene.tilemap;
    let vx, vy, vw, vh;
    if (fullView) {
        vw = map.width; vh = map.height; vx = 0; vy = 0;
    } else {
        vw = VIEW_TILES; vh = VIEW_TILES;
        vx = scene.player.x / 32 - vw / 2;
        vy = scene.player.y / 32 - vh / 2;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(cache, vx, vy, vw, vh, 0, 0, size, size);
    const sx = size / vw;
    const sy = size / vh;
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
    canvas = document.createElement('canvas');
    root.appendChild(canvas);
    document.body.appendChild(root);
    ctx = canvas.getContext('2d');
    const toggle = (e) => {
        e.preventDefault();
        e.stopPropagation();
        fullView = !fullView;
        root.classList.toggle('full', fullView);
    };
    root.addEventListener('touchstart', toggle, { passive: false });
    root.addEventListener('mousedown', toggle);
    window.addEventListener('keydown', (e) => {
        if (e.code === 'KeyM' && !e.repeat) {
            fullView = !fullView;
            root.classList.toggle('full', fullView);
        }
    });
    // ~10fps is plenty for a minimap and keeps it off the frame budget.
    setInterval(draw, 100);
}
