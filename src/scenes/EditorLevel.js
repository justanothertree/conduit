import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// Play-test scene for the level editor (#editor). It is only registered
// in the game config when the URL hash is #editor-play (see main.js),
// so the normal game — and the smoke test's scene discovery — never
// sees it. The editor stashes the map being edited in localStorage
// under PLAYMAP_KEY and navigates to ?scene=EditorLevel#editor-play;
// this scene feeds that JSON into Phaser's tilemap cache and boots it
// through the exact same setupLevel path as a shipped level, so what
// you play is what the game would do with the exported file.
//
// Death/respawn restarts the scene, which re-reads the stash — the map
// can't change mid-play, so that's identical every time. Checkpoints
// work like World 3's: touching one records GameManager.checkpoint and
// the spawnPlayer override below prefers it on restart.
export const PLAYMAP_KEY = 'conduit-editor-playmap';
const TILEMAP_KEY = 'editorLevelMap';

// A minimal valid map, used when the stash is missing/corrupt (e.g.
// someone opens ?scene=EditorLevel#editor-play directly): flat floor,
// one spawn. Better a boring room than a blank screen.
function fallbackMap() {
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
                    type: '', visible: true, width: 32,
                    x: 96, y: (height - 3) * 32,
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

function loadPlayMap() {
    try {
        const raw = localStorage.getItem(PLAYMAP_KEY);
        const map = raw && JSON.parse(raw);
        if (map && Array.isArray(map.layers)
            && Number.isFinite(map.width) && Number.isFinite(map.height)) {
            return map;
        }
    } catch { /* corrupt stash: fall through to the fallback room */ }
    return fallbackMap();
}

// Save fields an editor play-test must never change. Snapshot on
// first create, restored on shutdown: pickups/enemies mutate money
// and flags in memory even with save() suppressed, and an exit that
// doesn't reload the page would otherwise leak them into the real
// game. Module-level so a death-restart keeps the original snapshot.
let prePlaySnapshot = null;
const SNAPSHOT_FIELDS = ['power', 'upgrades', 'collectedItems', 'cards', 'bestRuns', 'flags'];

export default class EditorLevel extends BaseGame {
    constructor() {
        super('EditorLevel');
        // Checked at pickup/flag time (shard.js, cardPickup.js,
        // _baseEnemy.js, _spawnmanager.js): editor pickups behave
        // in-map but never persist.
        this.editorPlaytest = true;
    }

    create() {
        if (!prePlaySnapshot) {
            prePlaySnapshot = Object.fromEntries(SNAPSHOT_FIELDS.map(
                (f) => [f, JSON.parse(JSON.stringify(GameManager[f]))]));
        }
        GameManager.saveSuppressed = true;
        this.events.once('shutdown', () => {
            for (const f of SNAPSHOT_FIELDS) {
                GameManager[f] = JSON.parse(JSON.stringify(prePlaySnapshot[f]));
            }
            GameManager.saveSuppressed = false;
            GameManager.save();
        });
        const map = loadPlayMap();
        // Replace-not-stack: a scene restart re-runs create(), and the
        // cache would otherwise keep serving the first copy.
        if (this.cache.tilemap.exists(TILEMAP_KEY)) {
            this.cache.tilemap.remove(TILEMAP_KEY);
        }
        this.cache.tilemap.add(TILEMAP_KEY, {
            format: Phaser.Tilemaps.Formats.TILED_JSON,
            data: map,
        });
        this.setupLevel({
            world: [0, 0, map.width * 32, map.height * 32],
            tilemap: TILEMAP_KEY,
            music: 'music1',
        });
        // A map with no spawnPlayer object never flips playerSpawned,
        // which gates handleInput — the player would stand frozen at
        // the setupPlayer default. Drop them near the top-left instead.
        if (!this.playerSpawned) {
            GameManager.useLastLocation = false;
            this.spawnPlayer(96, 96);
        }
    }

    // Checkpoint-aware spawn, same shape as World3's: a checkpoint
    // recorded earlier in this play-test wins over the map spawn.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'EditorLevel') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }
}

// DOM "back to editor" button shown over the play-test. Plain DOM (not
// Phaser) so it stays tappable above the canvas and touch controls;
// 44px+ target, safe-area aware. Returning reloads into #editor,
// where the autosaved map is exactly as it was left.
export function installBackToEditorButton() {
    if (document.getElementById('editor-back-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'editor-back-btn';
    btn.type = 'button';
    btn.textContent = '← Editor';
    btn.style.cssText = [
        'position:fixed',
        'top:calc(env(safe-area-inset-top, 0px) + 10px)',
        'left:calc(env(safe-area-inset-left, 0px) + 10px)',
        'z-index:100000',
        'min-height:44px',
        'padding:10px 16px',
        'font:600 15px system-ui, sans-serif',
        'color:#fff',
        'background:rgba(20,20,32,.85)',
        'border:2px solid #66ffee',
        'border-radius:10px',
        'cursor:pointer',
        'touch-action:manipulation',
    ].join(';');
    btn.addEventListener('click', () => {
        window.location.href = window.location.pathname + '#editor';
    });
    document.body.appendChild(btn);
}
