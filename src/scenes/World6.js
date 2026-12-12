import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 6 — hand-built height route (160x88, tools/gen_world6.py):
// camp, Percher terraces, plate-gate island with a lower lava/key
// branch (timed switch), arena flats behind a key door, then THE
// COUNTERWEIGHT (boss14) in a tall vertical shaft arena with
// staggered ledges; dais at the top east. New enemy: the Percher.
// Loot: weapon-mod choice at each checkpoint (world6Mods.js) —
// one active mod, taking another replaces it. No portals in-level.
// 12 w6 shards, 4 checkpoints (last at arena door). Entry: Home
// WORLD 6 portal east of spawn, below the plaza. Boss drops
// random card + first-kill loot (payBossBounty/dropFirstKillLoot).
export default class World6 extends BaseGame {
    constructor() {
        super('World6');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world6Complete';
        this.shardBannerText = 'WORLD 6 COMPLETE!';
        // Time-trial ghost: the return portal is the finish (see
        // setupReturnPortal) — the finish-line object sits west of
        // it on the dais.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 5120, 2816],
            tilemap: 'tilemapWorld6',
            music: 'music1',
        });
        // Home return portal on dais (top y=1952, centre 110 above).
        this.setupReturnPortal(4960, 1842, 0xa78bfa, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World6') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w6ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w6-')
                && !id.startsWith('w6boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 6's ids.
    levelShardsFound() {
        return this.w6ShardsFound();
    }

}
