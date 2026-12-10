import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 4 — hand-built sprawling route (176x88, tools/gen_world4.py):
// camp, crumble causeway with upper + lower branches, arena flats
// with an upper branch, then THE SNIPER (boss9) sealed arena and
// dais. New mechanic: timed crumbling floors. No portals in-level.
// 12 w4 shards, 4 checkpoints (last at arena door). Entry: Home
// WORLD 4 portal east of spawn. Boss drops random card (payBossBounty).
export default class World4 extends BaseGame {
    constructor() {
        super('World4');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world4Complete';
        this.shardBannerText = 'WORLD 4 COMPLETE!';
        // Time-trial ghost: the vault portal is the finish (see
        // setupReturnPortal) — the level's finish-line object sits
        // east of it on the dais and the portal's 140px box is reached
        // first.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 5632, 2816],
            tilemap: 'tilemapWorld4',
            music: 'music1',
        });
        // Home return portal on dais (top y=2368, centre 110 above).
        this.setupReturnPortal(5312, 2258, 0xF59E0B, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World4') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w4ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w4-')
                && !id.startsWith('w4boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 4's ids.
    levelShardsFound() {
        return this.w4ShardsFound();
    }

}
