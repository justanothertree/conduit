import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 10 — hand-built from scratch (184x76, tools/gen_world10.py):
// a braid topology unlike W6/W7/W8/W9 — upper camp, drop to the
// lower channel (key at its east end), staircase up to the upper
// gallery, drop to the lower channel again (timed gate, key
// door), then THE LOOMWEAVER (boss18) in a tall arena: dashed
// warp threads snap solid wall to wall, hit the shuttle core
// when it drops. New enemy: the Spool (dashed thread line
// snaps — step off the line). Loot: Loom Shuttle relic on first
// kill (relics.js, provisional). Weapon mods stay scoped to
// Worlds 6+7, so W10 checkpoints offer no mod panel. No portals
// in-level. 12 w10 shards, 4 checkpoints (last inside the arena
// doorway). Entry: Home WORLD 10 floor alcove in the south
// undercroft, west of World 6. Boss drops random card +
// first-kill loot (payBossBounty/dropFirstKillLoot).
export default class World10 extends BaseGame {
    constructor() {
        super('World10');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world10Complete';
        this.shardBannerText = 'WORLD 10 COMPLETE!';
        // Time-trial ghost: the return portal is the finish (see
        // setupReturnPortal) — the finish-line object sits west of
        // it on the dais.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 5888, 2432],
            tilemap: 'tilemapWorld10',
            music: 'music1',
        });
        // Home return portal on dais (floor top y=1664, centre
        // 110 above).
        this.setupReturnPortal(5744, 1554, 0xf472b6, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World10') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w10ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w10-')
                && !id.startsWith('w10boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 10's ids.
    levelShardsFound() {
        return this.w10ShardsFound();
    }

}
