import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";
import { generateProcMap } from "../things/procgen.js";

// Procedural run scene (#proc=SEED, Part 19 D3 C5). The map is
// derived from the seed alone, so every client builds the
// identical map; mob netIds follow tile positions, so host sync
// works with no extra messages. Registered only on the #proc
// route (main.js), like EditorLevel. Pickups never persist
// (editorPlaytest protections), runs are for depth/time per
// seed, not leaderboards.
const TILEMAP_KEY = 'proceduralLevelMap';
let preRunSnapshot = null;
const SNAPSHOT_FIELDS = ['power', 'upgrades', 'collectedItems', 'cards', 'bestRuns', 'flags'];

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
