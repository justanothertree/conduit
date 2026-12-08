import BaseGame from "./_basegame.js";

/// <reference path="../types/phaser.d.ts" />

// Tower climb level

export default class Level1 extends BaseGame {
    constructor() {
        super('Level1');
    }

    create() {
        this.setupLevel({
            sky: { sky2: false, sky3: false },
            world: [0, 0, 6400, 12800],
            player: [3200, 6200],
            tilemap: 'tilemap1',
            music: 'music2',
            afterSky: () => {
                this.sky2 = this.add.image(1000, 900, 'purplesky1').setScale(1.1).setScrollFactor(.15);
                this.sky3 = this.add.image(1200, 600, 'skybluestreaks').setScale(.8).setScrollFactor(.3);
            },
            beforeNet: () => this.enemyTimers(),
        });
    }

    makeClimbingPlatforms() {
        const length = 45;
        for (let i = 4; i < length; i++) {
            const yloc = i * 125;
            const xloc1 = Phaser.Math.Between(-1000, -250);
            const xloc2 = Phaser.Math.Between(-250, 250);
            const xloc3 = Phaser.Math.Between(250, 1000);
            const platform1 = this.walkableGroup.create(xloc1, yloc + Phaser.Math.Between(-20, 20), 'platform');
            const platform2 = this.walkableGroup.create(xloc2, yloc + Phaser.Math.Between(-20, 20), 'platform');
            const platform3 = this.walkableGroup.create(xloc3, yloc + Phaser.Math.Between(-20, 20), 'platform');

        }
    }

    lerp(start, end, t) {
        return start + (end - start) * t;
    }

    checkPlayerY() {
        if (!this.player) return;
        const y = this.player.y;
        const yd = Math.max(0, y / 12000);

        this.batTimer.delay = this.lerp(25, 3000, yd);
        this.sunManHealth = this.lerp(100, 3, yd);
        this.sunTimer.delay = this.lerp(250, 6000, yd);

        if (y > 11500) {
            this.doSpawnSunMan = false;
            return;
        } else {
            this.doSpawnSunMan = true;
        }
    }

    enemyTimers() {

        if (this.batTimer) { this.batTimer.remove(); this.batTimer = null; }
        if (this.sunTimer) { this.sunTimer.remove(); this.sunTimer = null; }

        // B4: host-only dynamic spawns. These timers used to fire on
        // every client at per-client random positions, so non-hosts
        // spawned local suns/bats the host never had (never synced,
        // never despawned) on top of the host's puppets. Now only
        // the level host spawns; non-hosts learn every mob from the
        // host's enemyState broadcast. On failover the new host's
        // timers simply start passing the gate. Alive caps keep the
        // crowd inside the 48-entry broadcast budget's reach.
        this.batTimer = this.time.addEvent({
            delay: 2000,
            callback: () => {
                if (this.network && !this.network.isHost()) return;
                if ((this.spawnManager.batGroup?.countActive(true) ?? 0) < 60) {
                    const { x, y } = this.getSpawnPos();
                    this.spawnManager.spawnBat(x, y);
                }
                this.checkPlayerY();
            },
            loop: true
        });

        this.sunTimer = this.time.addEvent({
            delay: 6000,
            callback: () => {
                if (this.network && !this.network.isHost()) return;
                if (!this.doSpawnSunMan) return;
                if ((this.spawnManager.sunmanGroup?.countActive(true) ?? 0) < 40) {
                    const { x, y } = this.getSpawnPos();
                    this.spawnManager.spawnSunMan(x, y, null, this.sunManHealth);
                }
                this.checkPlayerY();
            },
            loop: true
        });

        // enemyTimers runs on every Level1 create, but Phaser's
        // Systems.shutdown() only emits 'shutdown' — it never removes
        // listeners (only destroy() does), so a plain .on() would stack
        // one timer-cleanup handler per visit on the same scene instance.
        // .once() self-removes after firing, same replace-not-stack
        // convention as the other per-level listeners (Days 14/19/20).
        this.events.once('shutdown', () => {
            if (this.batTimer) { this.batTimer.remove(); this.batTimer = null; }
            if (this.sunTimer) { this.sunTimer.remove(); this.sunTimer = null; }
        });

    }

    getSpawnPos() {
        const left = this.bounds.left;
        const right = this.bounds.right;

        const spawnLeft = Phaser.Math.Between(0, 1) === 0;

        const x = spawnLeft
            ? left + Phaser.Math.Between(500, 1000)
            : right - Phaser.Math.Between(500, 1000);

        const y = this.player.y + Phaser.Math.Between(-650, -850)

        return { x, y, spawnLeft };
    }
}