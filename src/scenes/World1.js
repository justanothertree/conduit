import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// WORLD 1 — a combat-forward level. Same scene recipe as LevelFlow; the
// design lives in public/assets/tilemapWorld1.json (see
// tools/gen_world1.py). Turret alleys, a lava pit, a charger den, and the
// Iron Warden (Boss2) at the end, split into ~1-minute legs by 4
// checkpoints so a phone run takes ~3-5 minutes.
//
// Checkpoints: SpawnManager.spawnCheckpoint records the respawn point on
// GameManager.checkpoint (session-only). This scene's spawnPlayer override
// prefers the recorded checkpoint over the map's spawn point; fresh
// entries (Home portal, ?scene=) clear it, so a new run always starts at
// the breach.
//
// Shard progress feeds PlayerUI's counter/banner (shardTotal + the
// levelShardsFound() hook PlayerUI calls — it counts this level's 'w1-'
// ids); shard persistence itself lives in GameManager.collectedItems.
export default class World1 extends BaseGame {
    constructor() {
        super('World1');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'world1Complete';
        this.shardBannerText = 'WORLD 1 COMPLETE!';
        // Time-trial ghost: the vault portal is the finish (see
        // setupReturnPortal) — the level's finish-line object sits
        // 32px past it and the portal's 140px box is reached first.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 5376, 2560],
            tilemap: 'tilemapWorld1',
            music: 'music1',
        });
        // Home return portal in the vault (past the boss arena), so players
        // can get back without using the menu. The portal sits on the
        // vault floor (top y=2240): centre y=2130 puts the 140px box 40px
        // above the floor, so walking in on foot triggers it — same gap
        // as the Home portals. (It used to sit at y=2048, 122px above
        // the floor, which needed a jump to reach at all.)
        this.setupReturnPortal(4992, 2130, 0x7CFC00, true);
    }

    // Checkpoint-aware spawn: the setupTileMap dispatch falls back to this
    // scene method (SpawnManager has no spawnPlayer). A checkpoint recorded
    // earlier in this run takes precedence over the map's spawn point.
    spawnPlayer(x, y) {
        const cp = GameManager.checkpoint;
        if (cp && cp.scene === 'World1') {
            super.spawnPlayer(cp.x, cp.y);
        } else {
            super.spawnPlayer(x, y);
        }
    }

    w1ShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('w1-')
                && !id.startsWith('w1boss-')).length;
    }

    // PlayerUI's shard HUD calls this hook by name; count World 1's ids.
    levelShardsFound() {
        return this.w1ShardsFound();
    }

}
