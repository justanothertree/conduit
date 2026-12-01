import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 2 — the second World 1 stage. Same scene recipe as World1; the
// design lives in public/assets/tilemapWorld2.json (see
// tools/gen_world2.py). A glade, the harrier heights climb, a splitter
// nest, a lava run, and a mixed arena, split into ~1-minute legs by 4
// checkpoints so a phone run takes ~3-5 minutes.
//
// New enemies: the Splitter (bulky emerald duck, splits into two
// swarmers on death — cleave builds answer it) and the Harrier (cyan
// bat hovering out of melee reach, dives on a telegraph — ranged
// builds answer it while it hovers, melee catches the dive/recover).
// No new boss in this level — the mixed arena is the climax; if Yaya
// wants a boss here, that's the next batch.
//
// Entry is Home's WORLD 2 portal, next to WORLD 1's. A vault forward
// portal from World 1 was considered and skipped: World 1's Home
// portal sits on the vault walk-through, so a second portal behind it
// would be unreachable on foot — the vault would need redesigning
// first.
//
// Checkpoints: SpawnManager.spawnCheckpoint records the respawn point on
// GameManager.checkpoint (session-only). This scene's spawnPlayer override
// prefers the recorded checkpoint over the map's spawn point; fresh
// entries (Home portal, ?scene=) clear it, so a new run always starts at
// the glade.
//
// Shard progress feeds PlayerUI's counter/banner (shardTotal + the
// levelShardsFound() hook PlayerUI calls — it counts this level's 'w2-'
// ids); shard persistence itself lives in GameManager.collectedItems.
export default class World2 extends BaseGame {
    constructor() {
        super('World2');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world2Complete';
        this.shardBannerText = 'WORLD 2 COMPLETE!';
        // Time-trial ghost: the vault portal is the finish (see
        // setupReturnPortal) — the level's finish-line object sits
        // 96px past it and the portal's 140px box is reached first.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 4800, 2560],
            tilemap: 'tilemapWorld2',
            music: 'music1',
        });
        // Home return portal in the vault (past the mixed arena), so
        // players can get back without using the menu. The portal sits on
        // the vault floor (top y=2240): centre y=2130 puts the 140px box
        // 40px above the floor, so walking in on foot triggers it — same
        // gap as the Home portals and World 1's vault portal.
        this.setupReturnPortal(4384, 2130, 0x00BFFF, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World2') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w2ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w2-')
                && !id.startsWith('w2boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 2's ids.
    levelShardsFound() {
        return this.w2ShardsFound();
    }

}
