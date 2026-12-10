import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 5 — hand-built sprawling route (196x88, tools/gen_world5.py):
// camp, switch causeway with a lower lava/key branch and an upper
// shard branch, arena flats behind a key door, then THE RESHUFFLER
// (boss13) sealed arena and dais. Mechanic: switches + key doors.
// No portals in-level. 12 w5 shards, 4 checkpoints (last at arena
// door). Entry: Home WORLD 5 portal west of spawn. Boss drops
// random card (payBossBounty).
export default class World5 extends BaseGame {
    constructor() {
        super('World5');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world5Complete';
        this.shardBannerText = 'WORLD 5 COMPLETE!';
        // Time-trial ghost: the vault portal is the finish (see
        // setupReturnPortal) — the level's finish-line object sits
        // east of it on the dais and the portal's 140px box is reached
        // first.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 6272, 2816],
            tilemap: 'tilemapWorld5',
            music: 'music1',
        });
        // Home return portal on dais (top y=2368, centre 110 above).
        this.setupReturnPortal(5888, 2258, 0x2dd4bf, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World5') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w5ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w5-')
                && !id.startsWith('w5boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 5's ids.
    levelShardsFound() {
        return this.w5ShardsFound();
    }

}
