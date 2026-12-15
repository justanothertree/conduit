import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 9 — hand-built from scratch (160x88, tools/gen_world9.py):
// a ridge topology unlike W6/W7/W8 — west camp, descending
// terraces to a valley floor (timed-switch gate, key behind it),
// a solid staircase ridge to a peak, descent to THE ORRERY
// (boss17) in a tall arena: moons sweep a telegraphed elliptical
// orbit, hit the eclipse core when the sphere sinks. New enemy:
// the Astrolabe Strider (marked column, falling star shard —
// sidestep). Loot: Orrery Ring relic on first kill (relics.js,
// provisional). Weapon mods stay scoped to Worlds 6+7, so W9
// checkpoints offer no mod panel. No portals in-level. 12 w9
// shards, 4 checkpoints (last inside the arena doorway). Entry:
// Home WORLD 9 portal east of World 6 on the lower floor. Boss
// drops random card + first-kill loot
// (payBossBounty/dropFirstKillLoot).
export default class World9 extends BaseGame {
    constructor() {
        super('World9');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world9Complete';
        this.shardBannerText = 'WORLD 9 COMPLETE!';
        // Time-trial ghost: the return portal is the finish (see
        // setupReturnPortal) — the finish-line object sits west of
        // it on the dais.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 5120, 2816],
            tilemap: 'tilemapWorld9',
            music: 'music1',
        });
        // Home return portal on dais (floor top y=2048, centre
        // 110 above).
        this.setupReturnPortal(4990, 1938, 0xe2e8f0, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World9') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w9ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w9-')
                && !id.startsWith('w9boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 9's ids.
    levelShardsFound() {
        return this.w9ShardsFound();
    }

}
