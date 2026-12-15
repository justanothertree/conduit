import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";
import { generateProcMap, dailyDateFromSeed } from "../things/procgen.js";
import { showDailyFinishPanel } from "../domStuff/communityMaps.js";

// Procedural run scene (#proc=SEED, Part 19 D3 C5). The map is
// derived from the seed alone, so every client builds the
// identical map; mob netIds follow tile positions, so host sync
// works with no extra messages. Registered only on the #proc
// route (main.js), like EditorLevel. Pickups never persist
// (editorPlaytest protections).
//
// Daily Map (item 6): a seed of the form daily-YYYY-MM-DD is that
// UTC day's map — identical for every player — and its finish
// goes to the daily best-times board (finishLine routes here via
// this.dailyMap). Ordinary proc seeds keep the old behavior:
// depth/time per seed, no board.
const TILEMAP_KEY = 'proceduralLevelMap';
let preRunSnapshot = null;
const SNAPSHOT_FIELDS = ['power', 'upgrades', 'collectedItems', 'cards', 'bestRuns', 'flags'];

// Daily run state, module-level so a death-restart (scene restart)
// keeps the race clock running from the original spawn — dying
// costs time instead of resetting it, same as community runs
// (EditorLevel.communityRun). A fresh entry, Play again, or the
// Restart button clears it and the next create() starts a new run.
let dailyRun = null;

export function procSeedFromHash(hash = window.location.hash) {
    const match = hash.match(/^#proc=([A-Za-z0-9_-]{1,32})$/);
    return match ? match[1] : null;
}

export default class ProceduralLevel extends BaseGame {
    constructor() {
        super('ProceduralLevel');
        this.editorPlaytest = true;
    }

    create() {
        const seed = procSeedFromHash() ?? 'daily';
        this.procSeed = seed;
        const dailyDate = dailyDateFromSeed(seed);
        this.dailyMap = dailyDate ? { date: dailyDate, seed } : null;
        let continuingRun = false;
        if (this.dailyMap) {
            if (!dailyRun || dailyRun.seed !== seed || dailyRun.finished) {
                dailyRun = {
                    seed, startedAt: performance.now(), finished: false,
                };
            } else {
                continuingRun = true;
            }
        }
        if (!preRunSnapshot) {
            preRunSnapshot = Object.fromEntries(SNAPSHOT_FIELDS.map(
                (f) => [f, JSON.parse(JSON.stringify(GameManager[f]))]));
        }
        GameManager.saveSuppressed = true;
        this.events.once('shutdown', () => {
            for (const f of SNAPSHOT_FIELDS) {
                GameManager[f] = JSON.parse(JSON.stringify(preRunSnapshot[f]));
            }
            GameManager.saveSuppressed = false;
            GameManager.save();
        });
        const map = generateProcMap(seed);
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
        if (!this.playerSpawned) {
            GameManager.useLastLocation = false;
            this.spawnPlayer(96, 96);
        }
        // Death/respawn restarts the scene and setupRaceTimer zeroed
        // the clock; put back the elapsed daily-run time.
        if (continuingRun && this.raceTimer) {
            this.raceTime = (performance.now() - dailyRun.startedAt) / 1000;
            this.raceTimeText?.setText(this.raceTime.toFixed(2));
        }
    }

    // Finish line reached on the Daily Map (finishLine.js routes
    // here instead of the score boards): local best + shared board.
    onDailyFinish(time) {
        if (!this.dailyMap || dailyRun?.finished) return;
        if (dailyRun) dailyRun.finished = true;
        showDailyFinishPanel({
            date: this.dailyMap.date,
            time,
            onPlayAgain: () => this.restartDailyRun(),
        });
    }

    // Explicit restart (button / Play again): fresh clock, fresh
    // checkpoint. Replaying today's map is unlimited — the board
    // keeps each player's best.
    restartDailyRun() {
        dailyRun = null;
        GameManager.checkpoint = null;
        GameManager.useLastLocation = false;
        this.scene.restart();
    }

    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'ProceduralLevel') {
            super.spawnPlayer(cp.x, cp.y);
            return;
        }
        super.spawnPlayer(x, y);
    }
}

// Daily-run exits, same shape as EditorLevel's community buttons:
// plain DOM so they stay tappable above the canvas and touch
// controls; 44px+ targets, safe-area aware. Home is a full reload
// (saved-area boot lands on Home); Restart starts a fresh clock —
// death/respawn keeps the clock, this resets it.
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
        'z-index:16', // below DOM panels (20): finish panel covers these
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

export function installDailyMapButtons() {
    cornerButton('daily-home-btn', '\u2190 Home', 10, () => {
        window.location.href = window.location.pathname;
    });
    cornerButton('daily-restart-btn', 'Restart', 62, () => {
        document.activeGameScene?.restartDailyRun?.();
    });
}
