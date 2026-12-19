import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";
import {
    COMMUNITY_META_KEY, EDITOR_CLEAR_KEY, mapFingerprint,
    recordPlay, showFinishPanel,
} from "../domStuff/communityMaps.js";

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
// Cursor play-test start + ghost breadcrumb path, stashed by the
// editor (duplicated constants in editor.js, same convention as
// PLAYMAP_KEY). PLAYSTART is consumed on create: {x, y, fromCursor,
// fresh}. GHOST is written during the run: [[x,y]|null, ...] at
// 10Hz, null = death/teleport break, capped.
export const PLAYSTART_KEY = 'conduit-editor-playstart';
export const GHOST_KEY = 'conduit-editor-ghost';
const GHOST_CAP = 6000; // 10 minutes at 10Hz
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

// Community-map run state, module-level so a death-restart (scene
// restart) keeps the race clock running from the original spawn —
// standard race behavior. A fresh entry, Play again, or the Restart
// button clears it and the next create() starts a new run (and
// records a new play).
let communityRun = null;

// Editor playtest run for beat-it-to-publish, module-level so a
// death-restart (scene restart) keeps it: {fingerprint, clean,
// finished, started}. Clean means the finishing attempt spawned at
// spawnPlayer — respawning at a checkpoint breaks it, respawning
// at spawn (death before any checkpoint) starts a fresh attempt.
let editorRun = null;

// Ghost breadcrumb recording (editor mode only, never community):
// module-level so a death-restart keeps appending to the same test
// run, with a null break at the respawn teleport.
let ghostPoints = [];
let ghostLastSample = 0;
let ghostLastPersist = 0;
export function flushEditorGhost() { persistGhost(); }
function persistGhost() {
    try {
        localStorage.setItem(GHOST_KEY, JSON.stringify(ghostPoints));
    } catch { /* storage full/blocked: ghost is a nicety */ }
}
function consumePlayStart() {
    try {
        const raw = localStorage.getItem(PLAYSTART_KEY);
        localStorage.removeItem(PLAYSTART_KEY);
        const start = raw && JSON.parse(raw);
        if (start && typeof start === 'object') return start;
    } catch { /* corrupt stash: spawn start */ }
    return null;
}

function communityMeta() {
    const match = window.location.hash.match(/^#map=([A-Za-z0-9]+)$/);
    if (!match) return null;
    let meta = {};
    try {
        meta = JSON.parse(localStorage.getItem(COMMUNITY_META_KEY)) || {};
    } catch { /* meta is display-only; the code comes from the hash */ }
    return {
        code: match[1].toUpperCase(),
        title: meta.code === match[1].toUpperCase() ? (meta.title ?? '') : '',
        author: meta.code === match[1].toUpperCase() ? (meta.author ?? '') : '',
    };
}

export default class EditorLevel extends BaseGame {
    constructor() {
        super('EditorLevel');
        // Checked at pickup/flag time (shard.js, cardPickup.js,
        // _baseEnemy.js, _spawnmanager.js): editor pickups behave
        // in-map but never persist.
        this.editorPlaytest = true;
    }

    create() {
        // Community mode (#map=CODE): same scene, same editorPlaytest
        // non-persistence protections, plus race timing against the
        // per-map leaderboard. The map itself was stashed by main.js
        // (share-link fetch) or the browser panel before navigating.
        this.communityMap = communityMeta();
        let continuingRun = false;
        if (this.communityMap) {
            if (!communityRun || communityRun.code !== this.communityMap.code
                || communityRun.finished) {
                communityRun = {
                    code: this.communityMap.code,
                    startedAt: performance.now(),
                    finished: false,
                };
                recordPlay(this.communityMap.code).catch(() => {});
            } else {
                continuingRun = true;
            }
        }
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
        const playStart = this.communityMap ? null : consumePlayStart();
        if (playStart?.fresh) {
            // Fresh in-page entry (snap-back and re-test without a
            // reload): no stale checkpoint, no half-finished clear
            // attempt, ghost starts over.
            editorRun = null;
            GameManager.checkpoint = null;
            GameManager.useLastLocation = false;
            ghostPoints = [];
            persistGhost();
        }
        this._playStart = playStart;
        if (!this.communityMap) {
            const fingerprint = mapFingerprint(map);
            if (!editorRun || editorRun.fingerprint !== fingerprint
                || editorRun.finished) {
                editorRun = {
                    fingerprint, clean: true, finished: false, started: false,
                };
            }
            this.editorRun = editorRun;
        }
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
        // Cursor play-test: drop the player where the editor cursor
        // was. Never a clean publish attempt (clean spawn->finish
        // only), and the race clock restarts from here.
        if (playStart?.fromCursor
            && Number.isFinite(playStart.x) && Number.isFinite(playStart.y)
            && this.player) {
            if (editorRun) { editorRun.clean = false; editorRun.cursorStart = true; }
            this.player.setPosition(playStart.x, playStart.y);
            this.player.setVelocity?.(0, 0);
            GameManager.location.x = playStart.x;
            GameManager.location.y = playStart.y;
            this.cameras.main.centerOn(playStart.x, playStart.y);
            this.setupRaceTimer();
            ghostPoints.push(null);
        }
        // Persist the ghost on every shutdown (death restart, exit
        // snap-back, scene change) so the editor overlay is current
        // the moment it reappears.
        if (!this.communityMap) {
            this.events.once('shutdown', persistGhost);
        }
        // Death/respawn restarts the scene and setupRaceTimer zeroed
        // the clock; put back the elapsed run time so dying costs
        // time instead of resetting it.
        if (continuingRun && this.raceTimer) {
            this.raceTime = (performance.now() - communityRun.startedAt) / 1000;
            this.raceTimeText?.setText(this.raceTime.toFixed(2));
        }
    }

    update(time, delta) {
        super.update(time, delta);
        if (this.communityMap || !this.playerSpawned || !this.player?.active) return;
        if (time - ghostLastSample < 100) return;
        ghostLastSample = time;
        const { x, y } = this.player;
        const last = [...ghostPoints].reverse().find(Boolean);
        // Teleport/death-respawn jump: lift the pen.
        if (last && Math.hypot(x - last[0], y - last[1]) > 400) {
            ghostPoints.push(null);
        }
        ghostPoints.push([Math.round(x), Math.round(y)]);
        if (ghostPoints.length > GHOST_CAP) {
            ghostPoints.splice(0, ghostPoints.length - GHOST_CAP);
        }
        if (time - ghostLastPersist > 1000) {
            ghostLastPersist = time;
            persistGhost();
        }
    }

    // Finish line reached in community mode (finishLine.js routes
    // here instead of the JSONBin boards): submit + leaderboard.
    onCommunityFinish(time) {
        if (!this.communityMap || communityRun?.finished) return;
        if (communityRun) communityRun.finished = true;
        showFinishPanel({
            code: this.communityMap.code,
            title: this.communityMap.title,
            time,
            onPlayAgain: () => this.restartCommunityRun(),
        });
    }

    // Finish line reached in editor playtest (finishLine.js routes
    // here instead of the score boards): record the clear that
    // unlocks Publish, if the attempt was clean spawn->finish.
    onEditorPlaytestFinish(time) {
        if (!editorRun || editorRun.finished) return;
        editorRun.finished = true;
        const t = Math.round(Number(time) * 100) / 100;
        let message;
        if (editorRun.clean && Number.isFinite(t) && t > 0) {
            try {
                localStorage.setItem(EDITOR_CLEAR_KEY, JSON.stringify({
                    fingerprint: editorRun.fingerprint, time: t,
                    at: Date.now(),
                }));
            } catch { /* storage blocked: publish stays locked */ }
            message = `Clear recorded: ${t.toFixed(2)}s — Publish unlocked in the editor.`;
        } else {
            message = editorRun.cursorStart
                ? 'Finished from a cursor start — beat it from spawn '
                    + 'to unlock Publish.'
                : 'Finished, but that attempt respawned at a '
                    + 'checkpoint — beat it from spawn to unlock Publish.';
        }
        document.getElementById('editor-clear-banner')?.remove();
        const banner = document.createElement('div');
        banner.id = 'editor-clear-banner';
        banner.textContent = message;
        banner.style.cssText = [
            'position:fixed',
            'top:calc(env(safe-area-inset-top, 0px) + 62px)',
            'left:50%', 'transform:translateX(-50%)',
            'z-index:100000', 'max-width:92vw', 'box-sizing:border-box',
            'padding:10px 16px', 'text-align:center',
            'font:600 15px system-ui, sans-serif', 'color:#fff',
            'background:rgba(20,20,32,.9)',
            'border:2px solid #4ade80', 'border-radius:10px',
        ].join(';');
        document.body.appendChild(banner);
    }

    // Explicit restart (button / Play again): fresh clock, fresh
    // checkpoint, new play counted on the next create().
    restartCommunityRun() {
        communityRun = null;
        GameManager.checkpoint = null;
        GameManager.useLastLocation = false;
        this.scene.restart();
    }

    // Checkpoint-aware spawn, same shape as World3's: a checkpoint
    // recorded earlier in this play-test wins over the map spawn.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'EditorLevel') {
            // Checkpoint respawn: this attempt no longer counts as
            // a clean spawn->finish clear for publishing.
            if (editorRun && !this.communityMap) editorRun.clean = false;
            super.spawnPlayer(cp.x, cp.y);
        } else {
            if (editorRun && !this.communityMap) {
                // Fresh attempt from spawn (first entry, or death
                // before any checkpoint): clean again, clock reset
                // by setupRaceTimer on this spawn.
                editorRun.clean = true;
                editorRun.cursorStart = false;
                editorRun.started = true;
            }
            super.spawnPlayer(x, y);
        }
    }
}

// DOM corner buttons over the play-test / community run. Plain DOM
// (not Phaser) so they stay tappable above the canvas and touch
// controls; 44px+ targets, safe-area aware.
function cornerButton(id, label, top, onClick) {
    if (document.getElementById(id)) return;
    const btn = document.createElement('button');
    btn.id = id;
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = [
        'position:fixed',
        `top:calc(env(safe-area-inset-top, 0px) + ${top}px)`,
        'left:calc(env(safe-area-inset-left, 0px) + 10px)',
        'z-index:16', // below DOM panels (20): finish panel covers these, not vice versa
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
    btn.addEventListener('click', onClick);
    document.body.appendChild(btn);
}

// Returning: in-page play-tests snap back via onBack (main.js stops
// the scene, the editor DOM reappears with all state intact — no
// reload). The standalone #editor-play route reloads into #editor,
// where the autosaved map is exactly as it was left. P toggles
// back too (the editor's P started the test), except while typing.
let backToEditor = null;
export function installBackToEditorButton(onBack = null) {
    backToEditor = onBack;
    cornerButton('editor-back-btn', '\u2190 Editor (P)', 10, () => {
        if (backToEditor) backToEditor();
        else window.location.href = window.location.pathname + '#editor';
    });
    if (!installBackToEditorButton._keyWired) {
        installBackToEditorButton._keyWired = true;
        window.addEventListener('keydown', (e) => {
            if (e.code !== 'KeyP' || e.repeat) return;
            if (e.target.matches?.('input, select, textarea')) return;
            if (!document.getElementById('editor-back-btn')) return;
            if (backToEditor) backToEditor();
        });
    }
}
export function removeBackToEditorButton() {
    document.getElementById('editor-back-btn')?.remove();
    document.getElementById('editor-clear-banner')?.remove();
    backToEditor = null;
}

// Community run exits: Home (full reload, so the saved-area boot
// lands on Home) and Restart (fresh race clock — death/respawn
// keeps the clock, this resets it).
export function installCommunityMapButtons() {
    cornerButton('community-home-btn', '\u2190 Home', 10, () => {
        window.location.href = window.location.pathname;
    });
    cornerButton('community-restart-btn', 'Restart', 62, () => {
        document.activeGameScene?.restartCommunityRun?.();
    });
}
