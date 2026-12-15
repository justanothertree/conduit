import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 8 — hand-built from scratch (160x88, tools/gen_world8.py):
// a U topology unlike W6/W7 — camp mesa high in the west,
// descending terraces (lava lower branch catches falls), pit
// floor with a timed-switch gate + lava hop + key door, then
// THE BELLWRIGHT (boss16) in a wide hall: resonance columns
// toll at marked slots, stand between them, hit the cracked
// core when the bell winches down; dais east at floor level.
// New enemy: the Bellcrab (floor shockwaves both ways — jump
// them). Loot: Bellwright Chime relic on first kill (relics.js,
// provisional). Weapon mods stay scoped to Worlds 6+7, so W8
// checkpoints offer no mod panel. No portals in-level. 12 w8
// shards, 4 checkpoints (last before the arena). Entry: Home
// WORLD 8 portal between the World 3 and World 5 portals. Boss
// drops random card + first-kill loot
// (payBossBounty/dropFirstKillLoot).
export default class World8 extends BaseGame {
    constructor() {
        super('World8');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world8Complete';
        this.shardBannerText = 'WORLD 8 COMPLETE!';
        // Time-trial ghost: the return portal is the finish (see
        // setupReturnPortal) — the finish-line object sits west of
        // it on the dais.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 5120, 2816],
            tilemap: 'tilemapWorld8',
            music: 'music1',
        });
        // Home return portal on dais (floor top y=2368, centre
        // 110 above).
        this.setupReturnPortal(4960, 2258, 0xfacc15, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World8') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w8ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w8-')
                && !id.startsWith('w8boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 8's ids.
    levelShardsFound() {
        return this.w8ShardsFound();
    }

}
