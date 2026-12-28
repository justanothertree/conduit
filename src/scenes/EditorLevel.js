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
// fresh}. GHOST is written during the run: [[x,y]|null|['d',x,y],
// ...] at 10Hz, null = pen lift (teleport/respawn/cursor start),
// ['d',x,y] = explicit death marker at the last sampled spot
// before a death restart, capped.
export const PLAYSTART_KEY = 'conduit-editor-playstart';
export const GHOST_KEY = 'conduit-editor-ghost';
// Last editor play-test death spot, for the editor's
// "resume where died" start (Milestone 4). Written on death
// in editor mode only; community runs never touch it.
export const RESUME_KEY = 'conduit-editor-resume';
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
// Milestone E: snap-back records where the test was left, so
// the editor's ▶ Resume re-enters at that spot after an edit
// (not only after a death). Editor mode only — community
// runs never write the resume spot. Called by main.js while
// the scene is still active, before it stops the scene.
export function flushEditorResumeSpot() {
    const scene = document.activeGameScene;
    if (!scene || scene.communityMap || !scene.editorPlaytest
        || !scene.player?.active) return;
    try {
        localStorage.setItem(RESUME_KEY, JSON.stringify({
            x: Math.round(scene.player.x),
            y: Math.round(scene.player.y),
            at: Date.now(),
        }));
    } catch { /* resume is a nicety */ }
}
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

// --- Play-test start clearance ---
// A cursor start is the hovered tile's centre, which can be inside
// a wall/lava tile (or close enough that the body overlaps one —
// the body is ~2.7 tiles tall, so even the tile above a floor
// embeds the feet). Spawning embedded leaves physics to pop the
// player out unpredictably, so starts are checked against the
// solid layers (walls + walls2, the two that collide) and nudged
// to the nearest clear spot. Pure (map JSON in, point out) so the
// rule is testable without Phaser; the scene passes the live body
// dimensions, the constants below are the standing body as of
// Player.js (115x250 at scale 0.35, offset 70,0 in a 256px frame
// with origin 0.5: body left = x - 20.3, top = y - 44.8). This
// only chooses where a test run starts — movement/physics are
// untouched.
const EDITOR_TILE = 32;
export const EDITOR_PLAYER_BODY = {
    width: 40.25, height: 87.5, dx: -20.3, dy: -44.8,
};

export function editorStartBlocked(map, x, y,
    body = EDITOR_PLAYER_BODY) {
    if (!map || !Number.isFinite(x) || !Number.isFinite(y)) return true;
    const layers = (map.layers ?? [])
        .filter((l) => l.name === 'walls' || l.name === 'walls2')
        .map((l) => l.data)
        .filter(Array.isArray);
    if (!layers.length) return false;
    const left = x + body.dx;
    const top = y + body.dy;
    // Epsilon: a body edge exactly on a tile boundary does not
    // overlap the next tile (same convention as map_clearance.py).
    const tx0 = Math.floor(left / EDITOR_TILE);
    const tx1 = Math.floor((left + body.width - 0.01) / EDITOR_TILE);
    const ty0 = Math.floor(top / EDITOR_TILE);
    const ty1 = Math.floor((top + body.height - 0.01) / EDITOR_TILE);
    for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
            // Editor clearance convention: open sky above the map,
            // solid beyond the sides/bottom (world bounds).
            if (ty < 0) continue;
            if (tx < 0 || tx >= map.width || ty >= map.height) return true;
            const i = ty * map.width + tx;
            if (layers.some((data) => data[i])) return true;
        }
    }
    return false;
}

// Nearest clear start to (x, y), searching outward in half-tile
// steps (a full-tile step can skip a pocket the body fits in);
// ties prefer up, then sideways, over down — popping out of a
// floor onto its surface beats dropping through it into a cave.
// Returns {x, y, nudged} (the exact point when already clear), or
// null when nothing within maxTiles is clear: the caller refuses
// the start rather than spawning embedded.
export function findClearEditorStart(map, x, y,
    body = EDITOR_PLAYER_BODY, maxTiles = 10) {
    if (!editorStartBlocked(map, x, y, body)) {
        return { x, y, nudged: false };
    }
    const step = EDITOR_TILE / 2;
    const maxStep = Math.round((maxTiles * EDITOR_TILE) / step);
    const offsets = [];
    for (let sy = -maxStep; sy <= maxStep; sy++) {
        for (let sx = -maxStep; sx <= maxStep; sx++) {
            if (!sx && !sy) continue;
            offsets.push([sx * step, sy * step]);
        }
    }
    offsets.sort((a, b) => Math.hypot(...a) - Math.hypot(...b)
        || a[1] - b[1] || Math.abs(a[0]) - Math.abs(b[0]) || a[0] - b[0]);
    for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        // The nudged centre stays inside the map (the body may
        // still overhang the open sky): without this, a start
        // buried in a solid mass "escapes" above the map instead
        // of refusing.
        if (nx < 0 || ny < 0 || nx >= map.width * EDITOR_TILE
            || ny >= map.height * EDITOR_TILE) continue;
        if (!editorStartBlocked(map, nx, ny, body)) {
            return { x: nx, y: ny, nudged: true };
        }
    }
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
        } else if (!this.communityMap && ghostPoints.length) {
            // A create() with a live ghost and no fresh entry is a
            // death (or manual) restart: mark where the run died
            // so the editor's ghost comparison can highlight it,
            // then lift the pen for the respawn.
            const last = [...ghostPoints].reverse()
                .find((pt) => Array.isArray(pt) && pt[0] !== 'd');
            const tail = ghostPoints[ghostPoints.length - 1];
            if (last && tail !== null && !(Array.isArray(tail)
                && tail[0] === 'd')) {
                ghostPoints.push(['d', last[0], last[1]], null);
                persistGhost();
            }
        }
        this._playStart = playStart;
        // Kept for start-clearance checks (spawn dispatch inside
        // setupLevel, cursor start below).
        this._editorMap = map;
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
        // only), and the race clock restarts from here. The cursor
        // tile can be solid (or near enough that the body overlaps
        // a solid tile): nudge to the nearest clear spot, and if
        // there is none nearby refuse the cursor start and stay at
        // spawn — never spawn embedded in a tile.
        if (playStart?.fromCursor
            && Number.isFinite(playStart.x) && Number.isFinite(playStart.y)
            && this.player) {
            if (editorRun) { editorRun.clean = false; editorRun.cursorStart = true; }
            const start = this._clearEditorStart(playStart.x, playStart.y);
            if (!start) {
                this._showEditorBanner(
                    'Cursor spot is inside solid tiles with no clear '
                    + 'spot nearby — started at spawn instead. Pick a '
                    + 'clear spot for a cursor test.',
                    '#f87171', 5000);
            } else {
                this.player.setPosition(start.x, start.y);
                this.player.setVelocity?.(0, 0);
                GameManager.location.x = start.x;
                GameManager.location.y = start.y;
                this.cameras.main.centerOn(start.x, start.y);
                if (start.nudged) {
                    this._showEditorBanner(
                        'Cursor spot was inside solid tiles — moved '
                        + 'to the nearest clear spot.',
                        '#fbbf24', 4000);
                }
            }
            this.setupRaceTimer();
            ghostPoints.push(null);
        }
        // Persist the ghost on every shutdown (death restart, exit
        // snap-back, scene change) so the editor overlay is current
        // the moment it reappears.
        if (!this.communityMap) {
            this.events.once('shutdown', persistGhost);
            this.events.once('shutdown', removeDeathOverlay);
            // Death offers retry / resume-here / return without
            // losing edits (the editor closure never left memory;
            // the map stash is untouched by dying). Player is
            // rebuilt per create(), so hook this instance.
            this.player?.once?.('playerdied', () => this._onEditorDeath());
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

    // Clearance-checked editor start (see findClearEditorStart):
    // live body dimensions when the player exists, so the check
    // tracks Player.js instead of the fallback constants.
    // Community maps are untouched — a published map's spawn is
    // the author's, broken or not, and every runner must get the
    // same start.
    _clearEditorStart(x, y, maxTiles = 10) {
        if (this.communityMap || !this._editorMap) {
            return { x, y, nudged: false };
        }
        const p = this.player;
        const body = p?.body ? {
            width: p.body.width,
            height: p.body.height,
            dx: p.scaleX * (p.body.offset.x - p.displayOriginX),
            dy: p.scaleY * (p.body.offset.y - p.displayOriginY),
        } : EDITOR_PLAYER_BODY;
        return findClearEditorStart(this._editorMap, x, y, body, maxTiles);
    }

    // One transient banner at a time (finish messages included);
    // a timed banner only removes itself, never a newer message.
    _showEditorBanner(message, border = '#4ade80', timeoutMs = 0) {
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
            `border:2px solid ${border}`, 'border-radius:10px',
        ].join(';');
        document.body.appendChild(banner);
        if (timeoutMs > 0) {
            setTimeout(() => {
                if (banner.isConnected
                    && banner.textContent === message) banner.remove();
            }, timeoutMs);
        }
    }

    // Editor play-test death: record the resume spot and offer
    // touch-first choices. Retry = the R respawn (checkpoint /
    // spawn, clean-attempt rules unchanged). Resume here =
    // restart at the death spot (cursor-start rules: never a
    // clean publish attempt). Return = snap back to the exact
    // edit state (selection/camera/undo intact in the editor).
    _onEditorDeath() {
        if (this.communityMap || !this.player) return;
        const spot = {
            x: Math.round(this.player.x),
            y: Math.round(this.player.y),
            at: Date.now(),
        };
        try {
            localStorage.setItem(RESUME_KEY, JSON.stringify(spot));
        } catch { /* resume is a nicety */ }
        showDeathOverlay({
            onRetry: () => {
                removeDeathOverlay();
                this.player?.respawnPlayer?.();
            },
            onResume: () => {
                removeDeathOverlay();
                try {
                    localStorage.setItem(PLAYSTART_KEY, JSON.stringify({
                        x: spot.x, y: spot.y,
                        fromCursor: true, fresh: false, resume: true,
                        at: Date.now(),
                    }));
                } catch { /* fall through to plain respawn */ }
                // respawnPlayer resets health + restarts the
                // scene; create() consumes the play-start above
                // and drops the player back at the death spot
                // (clearance-nudged, never embedded).
                this.player?.respawnPlayer?.();
            },
            onReturn: () => {
                removeDeathOverlay();
                if (backToEditor) backToEditor();
                else window.location.href =
                    window.location.pathname + '#editor';
            },
        });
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
        this._showEditorBanner(message);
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
    // Editor spawns get the same clearance check as cursor starts
    // (the editor's inline validation flags "Spawn is inside a
    // wall", but Play still runs): nudge to the nearest clear
    // spot — wider search than the cursor's, a buried spawn has
    // no better start to fall back to — and say so. A nudged
    // spawn still counts as the clean spawn start. Checkpoints
    // record a live player position, so they are clear by
    // construction and the check is a no-op for them.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        const atCheckpoint = cp && cp.scene === 'EditorLevel';
        if (atCheckpoint) {
            // Checkpoint respawn: this attempt no longer counts as
            // a clean spawn->finish clear for publishing.
            if (editorRun && !this.communityMap) editorRun.clean = false;
        } else if (editorRun && !this.communityMap) {
            // Fresh attempt from spawn (first entry, or death
            // before any checkpoint): clean again, clock reset
            // by setupRaceTimer on this spawn. Drop any stale
            // banner from the previous attempt (e.g. the cursor-
            // start warning) — it describes a start this clean
            // run did not make. A nudged/buried spawn below
            // shows its own fresh banner after this.
            document.getElementById('editor-clear-banner')?.remove();
            editorRun.clean = true;
            editorRun.cursorStart = false;
            editorRun.started = true;
        }
        const want = atCheckpoint ? cp : { x, y };
        const start = this._clearEditorStart(want.x, want.y, 25);
        if (!start) {
            // No clear spot within 25 tiles: the map around the
            // spawn is solid. Keep the authored point (there is
            // nowhere better) but name the problem instead of
            // silently embedding the player.
            this._showEditorBanner(
                'Spawn is buried in solid tiles with no clear spot '
                + 'nearby — move the spawn marker in the editor.',
                '#f87171', 5000);
            super.spawnPlayer(want.x, want.y);
            return;
        }
        if (start.nudged && !atCheckpoint) {
            this._showEditorBanner(
                'Spawn was inside solid tiles — moved to the '
                + 'nearest clear spot. Move the spawn marker to '
                + 'fix it for good.',
                '#fbbf24', 4000);
        }
        super.spawnPlayer(start.x, start.y);
    }
}

// Death overlay (editor play-test only): bottom-centre DOM
// card, 44px+ touch buttons, safe-area aware. Text is fixed
// strings via textContent — no user text enters it.
function removeDeathOverlay() {
    document.getElementById('editor-death-overlay')?.remove();
}
function showDeathOverlay({ onRetry, onResume, onReturn }) {
    removeDeathOverlay();
    const card = document.createElement('div');
    card.id = 'editor-death-overlay';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'You died in play-test');
    card.style.cssText = [
        'position:fixed',
        'left:50%', 'transform:translateX(-50%)',
        'bottom:calc(env(safe-area-inset-bottom, 0px) + 14px)',
        'z-index:100003',
        'width:min(430px, 94vw)', 'box-sizing:border-box',
        'padding:12px',
        'background:rgba(20,20,32,.94)',
        'border:2px solid #f87171', 'border-radius:12px',
        'color:#fff', 'font:600 15px system-ui, sans-serif',
        'text-align:center',
    ].join(';');
    const title = document.createElement('div');
    title.textContent = 'You died — your edits are safe in the editor.';
    title.style.cssText = 'margin-bottom:10px';
    card.appendChild(title);
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    const mk = (label, fn, primary = false) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'conduit-inline-btn';
        btn.textContent = label;
        btn.style.cssText = [
            'flex:1 1 110px', 'min-height:48px',
            'padding:10px 12px',
            'font:700 15px system-ui, sans-serif',
            'color:#fff',
            `background:${primary ? '#166534' : '#2a2a3d'}`,
            `border:2px solid ${primary ? '#4ade80' : '#66ffee'}`,
            'border-radius:10px', 'cursor:pointer',
            'touch-action:manipulation',
        ].join(';');
        btn.addEventListener('click', fn);
        row.appendChild(btn);
        return btn;
    };
    mk('↻ Retry (R)', onRetry, true);
    mk('▶ Resume here', onResume);
    mk('← Editor (P)', onReturn);
    card.appendChild(row);
    document.body.appendChild(card);
}

// DOM corner buttons over the play-test / community run. Plain DOM
// (not Phaser) so they stay tappable above the canvas and touch
// controls; 44px+ targets, safe-area aware.
function cornerButton(id, label, top, onClick) {
    if (document.getElementById(id)) return;
    const btn = document.createElement('button');
    btn.id = id;
    btn.type = 'button';
    btn.className = 'conduit-inline-btn';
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
            if (e.ctrlKey || e.metaKey) return; // Ctrl+P = Print
            if (e.target.matches?.('input, select, textarea')) return;
            if (!document.getElementById('editor-back-btn')) return;
            if (backToEditor) backToEditor();
        });
    }
}
export function removeBackToEditorButton() {
    removeDeathOverlay();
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
