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
        this.shardBannerText = 'WORLD 2 COMPLETE!';
        // Time-trial ghost: the vault portal is the finish (see
        // setupReturnPortal) — the level's finish-line object sits
        // 96px past it and the portal's 140px box is reached first.
        this.trialEnabled = true;
    }

    create() {
        this.setupSky();
        this.setupWorld(0, 0, 4800, 2560);
        this.setupPlayer();
        this.setupGroups();
        this.setupTileMap('tilemapWorld2');
        this.setupCollisions();
        this.setupMusic('music1');
        this.setupNet();
        this.setupReturnPortal();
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

    // Home return portal in the vault (past the mixed arena), so players can
    // get back without using the menu.
    //
    // The portal sits on the vault floor (top y=2240): centre y=2130 puts
    // the 140px box 40px above the floor, so walking in on foot triggers
    // it — same gap as the Home portals and World 1's vault portal.
    setupReturnPortal() {
        // ALWAYS build a fresh group: Phaser destroys the old one on scene
        // shutdown, so reusing it across a restart (death -> respawnPlayer
        // -> scene.restart, or leaving and coming back) hands .create() a
        // group whose scene is undefined, and the sprite constructor throws
        // "Cannot read properties of undefined (reading 'sys')" — Josh's
        // 2026-11-14 crash, reproduced headless. Every other per-run group
        // (weaponGroup, walkableGroup, spawn groups) is rebuilt in
        // setupGroups on every create(); portals are no different.
        this.portals = this.physics.add.staticGroup();
        const portal = this.portals.create(4384, 2130, 'portal3')
            .setScale(.2)
            .play('portal3')
            .setTint(0x00BFFF);
        portal.targetScene = 'Home';
        this.shrinkCollision(portal, 140, 140);

        // One-shot guard, same as Home's portals: the overlap fires every
        // physics step while the player stands in it, and each firing
        // queues stop + start — without the flag a double overlap could
        // boot two scenes at once (the Home portal freeze, 2026-11-14).
        // Reset on every scene entry (setupReturnPortal runs in create()).
        this._portalTransitioning = false;
        this.physics.add.overlap(this.player, this.portals, (player, p) => {
            if (this._portalTransitioning) return;
            if (p.targetScene && this.scene.key !== p.targetScene) {
                this._portalTransitioning = true;
                // The vault portal is this level's finish: record the run
                // before leaving. Idempotent with the finish line (whichever
                // fires first wins; the second is a no-op).
                this.onTrialFinish?.(this.raceTime);
                GameManager.useLastLocation = false;
                GameManager.save();
                this.scene.start(p.targetScene);
            }
        });

        this.add.text(4384, 2050, 'HOME', {
            fontSize: '18px',
            color: '#00BFFF',
            fontStyle: 'bold',
        }).setOrigin(.5);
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

    // Called by Shard pickups (via scene.onShardCollected?.()). The counter
    // and banner live in PlayerUI now; the reward behavior mirrors
    // World 1's (one-time 500-money completion bonus).
    //
    // NOTE: flags.world2Complete persists through the save now
    // (GameManager's flags sanitizer keeps all three completion
    // flags), so the 500 bonus pays once ever — a reload used to
    // reset the flag and re-pay it.
    onShardCollected() {
        this.playerUI?.updateShardHud?.();
        const found = this.w2ShardsFound();
        if (found >= this.shardTotal && !GameManager.flags.world2Complete) {
            GameManager.flags.world2Complete = true;
            GameManager.power.money += 500;
            GameManager.save();
            this.playerUI?.showShardBanner?.();
            const cam = this.cameras.main;
            for (let i = 0; i < 5; i++) {
                this.spawnManager.spawnCard(
                    cam.scrollX + cam.width / 2 + (Math.random() * 240 - 120),
                    cam.scrollY + cam.height / 2 - 120);
            }
        }
    }
}
