import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 3 — the third World 1 stage: a tall tower climb ending in a
// vertical boss arena. Same scene recipe as World1/World2; the design
// lives in public/assets/tilemapWorld3.json (see tools/gen_world3.py).
// Base camp, a switchback tower climb, a wisp gallery, and the
// Sentinel's arena at the top, split into ~1-minute legs by 4
// checkpoints so a phone run takes ~4-5 minutes.
//
// Checkpoints: SpawnManager.spawnCheckpoint records the respawn point on
// GameManager.checkpoint (session-only). This scene's spawnPlayer override
// prefers the recorded checkpoint over the map's spawn point; fresh
// entries (Home portal, ?scene=) clear it, so a new run always starts at
// the base camp. Checkpoint 3 sits at the arena door — the quick-run
// checkpoint: from there the boss + dais is a ~1-2 minute leg, so a
// session can end in 5 minutes.
//
// New enemies: the Aegis (frontal shield, turns slowly — burst builds
// answer it), the Wisp (intangible, then solid and double-damage —
// cooldown builds answer it), and the Needler (unreachable ledges —
// ranged builds answer it). The boss is THE SENTINEL (enemyBoss3.js):
// a 700-HP clockwork guardian, 2 phases, skyfall rain + slam.
//
// Entry is Home's WORLD 3 portal, at the west end of the spawn plaza.
// The dais (finish line + Home return portal) sits at the arena's east
// end, raised 2 tiles above the floor and sealed by the boss's arena
// lock until the Sentinel dies — the player can't run past the boss to
// the finish.
//
// Shard progress feeds PlayerUI's counter/banner (shardTotal + the
// levelShardsFound() hook PlayerUI calls — it counts this level's 'w3-'
// ids); shard persistence itself lives in GameManager.collectedItems.
export default class World3 extends BaseGame {
    constructor() {
        super('World3');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world3Complete';
        this.shardBannerText = 'WORLD 3 COMPLETE!';
        // Time-trial ghost: the vault portal is the finish (see
        // setupReturnPortal) — the level's finish-line object sits
        // east of it on the dais and the portal's 140px box is reached
        // first.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 3200, 3840],
            tilemap: 'tilemapWorld3',
            music: 'music1',
        });
        // Home return portal on the dais (past the boss arena), so
        // players can get back without using the menu. The dais top is
        // y=832: centre y=722 puts the 140px box 40px above it, so
        // walking in on foot triggers it — same gap as the Home
        // portals and the World 1/2 vault portals.
        this.setupReturnPortal(2640, 722, 0xFF2D78, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World3') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w3ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w3-')
                && !id.startsWith('w3boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 3's ids.
    levelShardsFound() {
        return this.w3ShardsFound();
    }

}
