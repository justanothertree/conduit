import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 7 — hand-built height route (160x88, tools/gen_world7.py):
// camp, serpent terraces, plate-gate island with a lower lava/key
// branch (timed switch), arena flats behind a key door, then THE
// FLOODWARDEN (boss15) in a tall vertical shaft arena with
// staggered ledges (mirrored vs World 6); dais at the top east.
// New enemy: the Coil Serpent. Loot: SECOND weapon-mod slot at
// each checkpoint (world6Mods.js slot 2 — two different mods
// active together in Worlds 6+7, never the same mod twice). No
// portals in-level. 12 w7 shards, 4 checkpoints (last at arena
// door). Entry: Home WORLD 7 portal on the plaza between the
// World 5 and World 2 portals. Boss drops random card +
// first-kill loot (payBossBounty/dropFirstKillLoot).
export default class World7 extends BaseGame {
    constructor() {
        super('World7');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world7Complete';
        this.shardBannerText = 'WORLD 7 COMPLETE!';
        // Time-trial ghost: the return portal is the finish (see
        // setupReturnPortal) — the finish-line object sits west of
        // it on the dais.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 5120, 2816],
            tilemap: 'tilemapWorld7',
            music: 'music1',
        });
        // Home return portal on dais (top y=1952, centre 110 above).
        this.setupReturnPortal(4960, 1842, 0x22d3ee, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World7') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w7ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w7-')
                && !id.startsWith('w7boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 7's ids.
    levelShardsFound() {
        return this.w7ShardsFound();
    }

}
