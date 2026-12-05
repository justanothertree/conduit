import BaseEnemy from "./_baseEnemy.js";

// WORLD 1's mini-boss: the Bombardier, an oversized bomber guarding the
// antechamber before the Iron Warden. The bomber area's gatekeeper —
// kill it to pass. Smaller and faster than the two big bosses (250 HP,
// two phases), but a real bullet-hell fight, not a big enemy: telegraphed
// bomb spreads plus aimed volleys, a boss HP bar, first-kill loot, and
// the same rematch mode as the big bosses.
//
// Reuses existing mechanics only: the bomber's hover (drift + sine bob +
// spring), the turret's aimed fireballs (Bullet + 'fireballsheet' +
// softBulletGroup, 4s lifespan, 36-bullet cap), the boss bar + rematch
// trigger + loot conventions from enemyBoss/enemyBoss2. No new weapon
// systems, no movement/physics retuning — the hover drift and bob are
// this enemy's own AI values, same class as the turret's fire rate.
export default class Miniboss extends BaseEnemy {
    static MAX_HEALTH = 250;

    constructor(scene, x, y, health = Miniboss.MAX_HEALTH) {
        super(scene, x, y, 'bombardier', health);

        this.name = 'miniboss';
        this.bossBarLabel = 'THE BOMBARDIER'; // BaseEnemy.updateBossBarVisibility
        this.damage = 4;          // contact damage (base playerCollide)
        this.driftSpeed = 60;     // px/s — slow hover toward the player
        this.dropRate = 3200;     // ms between attacks (phase 1)
        this.dropRateP2 = 2200;   // ms between attacks (phase 2)
        this.windUp = 400;        // ms telegraph flash before an attack
        this.dropRange = 800;     // px — only attacks when the player is near
        this.nextAttack = 0;
        this.attackKind = 0;      // rotates the pattern: P1 bombs/sweeper,
                                  // P2 bombs/fan/sweeper
        this.groundTop = 2240;    // antechamber floor top — scanned in activate()
        this.windingUp = false;
        this.baseY = y;           // hover anchor — set properly in activate()
        // Room gate: the antechamber interior is tiles 98-117 (px 3136-
        // 3776, see tools/gen_world1.py). Spawn sits on the room's center
        // tile (108), so ±320px from spawn is the room, centered.
        this.arenaWallColor = 0xffaa00; // energy wall tint
        this.arenaLeft = x - 320;
        this.arenaRight = x + 320;
        this.phase = 1;
        this.rematch = false;
        this.rateMult = 1;        // rematch: faster attacks (×0.7)
        this.shotSpeedMult = 1;   // rematch: faster bullets (×1.15)
        this.gen = 0;             // bumped in deactivate(): invalidates
                                  // pending telegraph completions
        this.shots = [];          // live bullets, capped at 36 like the bosses
        this.barVisible = false;
        // No base tint: the Bombardier art is already a distinct grey/orange
        // machine (a crimson tint would wash it out). Size + art + the
        // boss bar carry its identity against regular bombers.
        // NOTE: scaleCollision is NOT called here — this.body is null until
        // the sprite joins the physics world (Group.add). It's called in
        // activate() instead, like the Turret does.
    }

    activate(x, y, health = Miniboss.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        // Display size: the new sprite is 284x357 (content ~284x228,
        // transparent top/bottom), vs the old 49x41 bat at scale 1.5
        // (~74x62 on screen). Scale 0.3 puts the content at ~85x68 on
        // screen — the same on-screen presence as before. Hitbox math:
        // scaleCollision takes SOURCE px and the body displays at
        // source x scale, so (280, 240) -> 84x72 on screen, snug to the
        // visible body (the old 64x64 at 1.5x was a generous 96x96).
        this.setScale(0.3);
        this.scaleCollision(280, 240, 291); // opaque bottom; art hovers in frame // body exists now (in the physics world)
        this.body.allowGravity = false;
        this.setVelocity(0, 0);
        this.baseY = y;
        // Room gate (see constructor): spawn is the room's center tile,
        // so ±320px from spawn is the antechamber, centered — recomputed
        // here so rematch respawns (which reuse homeX/homeY) keep it.
        this.arenaLeft = x - 320;
        this.arenaRight = x + 320;
        // Floor level for the ground sweeper: scan the walls layer below
        // the spawn point (same pattern as Boss2.snapToGround). Falls back
        // to the antechamber floor top (row 70) if the scan finds nothing.
        this.groundTop = 2240;
        const walls = this.scene.walls;
        if (walls) {
            for (let py = y; py < y + 900; py += 8) {
                const tile = walls.getTileAtWorldXY(x, py);
                if (tile && tile.index !== -1) { this.groundTop = tile.pixelY; break; }
            }
        }
        // Rematch (hard mode): faster attacks and faster bullets. HP and
        // hover speeds are deliberately unchanged — the fight gets
        // denser, not tankier or quicker.
        this.rematch = rematch;
        this.rateMult = rematch ? 0.7 : 1;
        this.shotSpeedMult = rematch ? 1.15 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++; // invalidate any delayed telegraphs from a previous life
        this.phase = 1;
        this.shots = [];
        // A new life gets a fresh intro (the card + lock re-arm on
        // rematch respawns too); any lock left over from a previous life
        // is cleared first.
        this.introShown = false;
        this.unlockBossArena();
        // Opening pause: the first attack waits 3s — long enough to get
        // bearings or step out of the room — instead of bombing the
        // entry. Checkpoint 3 sits at tile 91 (x 2912), 320px west of
        // the room's trigger line, so a respawned player is outside
        // the room, not in it. (Respawn restarts the scene, so
        // activate() runs on every player respawn, first entry
        // included.)
        this.nextAttack = this.scene.time.now + 3000;
        this.attackKind = 0;
        this.windingUp = false;
        this.barVisible = false;
        return true;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            // Puppet: phase tint + boss bar track the host's HP (two
            // phases, so the 0.5 threshold); hover and attacks never
            // run. The name card + arena lock DO show:
            // when the local player first steps into the room where
            // the host's Bombardier is fighting, they get the intro
            // the host's player got — triggered by first sight of the
            // puppet boss, never by the local spawn. Display-only on
            // this client: the lock is a local mirror of the host's
            // lock (it seals only this player's exits), and
            // die()/deactivate() always remove it, so it can never
            // outlive the fight.
            this.syncRemotePhase(0.5, -1);
            this.updateBossBarVisibility();
            this.tryBossIntro('THE BOMBARDIER', 'BOSS OF THE ANTECHAMBER',
                this.player
                    && this.player.x > this.arenaLeft + 96
                    && this.player.x < this.arenaRight,
                [
                    { x: this.arenaLeft - 32, y: this.groundTop - 740, w: 32, h: 740 },
                    { x: this.arenaRight, y: this.groundTop - 740, w: 64, h: 740 },
                ]);
            return;
        }
        this.hover(time);
        this.tickAttacks();
        this.updateBossBarVisibility();
        // Intro: once the player steps into the room (a step past the
        // west entrance, so the lock barrier appears behind them, never
        // on top of them). The card names the fight plainly — the
        // Bombardier IS the antechamber boss, and the subtitle says so.
        // The lock seals both exits (west entrance + the doorway to the
        // Warden arena) until the boss dies.
        this.tryBossIntro('THE BOMBARDIER', 'BOSS OF THE ANTECHAMBER',
            this.player
                && this.player.x > this.arenaLeft + 96
                && this.player.x < this.arenaRight,
            [
                { x: this.arenaLeft - 32, y: this.groundTop - 740, w: 32, h: 740 },
                { x: this.arenaRight, y: this.groundTop - 740, w: 64, h: 740 },
            ]);
    }

    // Gentle hover, same math as the bomber: drift toward the nearest
    // live player's x at 60px/s, hold altitude around the spawn height
    // with a sine bob. Clamped to the antechamber so it can't drift
    // back into the den.
    hover(time) {
        const target = this.nearestPlayer();
        if (target) {
            const dx = target.x - this.x;
            if (Math.abs(dx) > 30) {
                this.setVelocityX(Math.sign(dx) * this.driftSpeed);
            } else {
                this.setVelocityX(0);
            }
        }
        const bob = Math.sin(time / 700) * 30;
        const spring = (this.baseY - this.y) * 2;
        this.setVelocityY(Phaser.Math.Clamp(spring + bob, -120, 120));
        if (this.x < this.arenaLeft) this.setVelocityX(Math.max(this.body.velocity.x, 0));
        if (this.x > this.arenaRight) this.setVelocityX(Math.min(this.body.velocity.x, 0));
        this.flipX = target ? target.x < this.x : false;
    }

    updatePhase() {
        const frac = this.health / this.maxHealth;
        this.phase = frac > 0.5 ? 1 : 2;
    }

    tickAttacks() {
        // Use scene.time.now (not the preUpdate `time` param, which is
        // game.loop.time) so the clock matches activate() and doesn't
        // cause instant frame-1 attacks or unpause bursts.
        const now = this.scene.time.now;
        this.updatePhase();
        if (this.windingUp || !this.player) return;
        if (this.distanceToPlayer() > this.dropRange) return;
        // Only attack while a player is inside the antechamber (the
        // room, spawn ±320px): checkpoint 3 is at tile 91 (x 2912),
        // 320px west of the trigger line, so a respawned player stands
        // outside the room and the fight, and walks in on their own
        // terms. Outside the room the fight disengages — the player
        // can retreat to the den and re-enter on their own terms.
        if (!this.anyPlayerIn(this.arenaLeft, this.arenaRight)) return;
        if (now < this.nextAttack) return;

        const rate = (this.phase === 2 ? this.dropRateP2 : this.dropRate) * this.rateMult;
        this.nextAttack = now + rate;
        // Rotating pattern, so no single dodge answers every attack:
        // phase 1 alternates aimed bombs with the ground sweeper, phase 2
        // adds the aimed fan into the rotation.
        const kinds = this.phase === 2
            ? ['bombs', 'fan', 'sweep']
            : ['bombs', 'sweep'];
        const kind = kinds[this.attackKind++ % kinds.length];
        if (kind === 'bombs') this.startBombSpread();
        else if (kind === 'fan') this.startFan();
        else this.startSweeper();
    }

    // Telegraph first (yellow flash, same convention as the turret and the
    // bosses), then attack. The generation check goes FIRST in the
    // callback: a stale telegraph from before a death/deactivate must not
    // fire — that attack belongs to a newer life now.
    telegraph(fire) {
        this.windingUp = true;
        this.setTint(0xfff176);
        const g = this.gen;
        this.scene.time.delayedCall(this.windUp, () => {
            if (g !== this.gen || this.dead || !this.active) return;
            this.windingUp = false;
            this.restoreTint();
            if (this.dead || !this.active) return;
            fire();
        });
    }

    startBombSpread() {
        this.telegraph(() => this.dropBombs());
    }

    startFan() {
        this.telegraph(() => this.fireFan());
    }

    startSweeper() {
        this.telegraph(() => this.fireSweeper());
    }

    // Three bombs at once — the spread centers on the nearest live
    // player's ACTUAL position (player.y is the body center, so a
    // crouched player's lower center pulls the bombs down onto them),
    // ±25° around the aim. The old fixed straight-down spread let a
    // crouched player sit in a corner the bombs never reached — the
    // cheese Yaya found. Same projectile setup as the bomber's drop
    // (Bullet + 'fireballsheet' + softBulletGroup, 4s lifespan).
    dropBombs() {
        if (this.isRemote) return; // puppets never shoot (Part 2)
        if (!this.player) return;
        const target = this.nearestPlayer() ?? this.player;
        const base = Phaser.Math.RadToDeg(
            Phaser.Math.Angle.Between(this.x, this.y, target.x, target.y));
        for (const off of [-25, 0, 25]) {
            const bomb = this.spawnFireball(this.x, this.y + 24, base + off, 380 * this.shotSpeedMult);
            if (!bomb) continue;
            this.trackShot(bomb);
            // Part 2: the host also emits each shot so non-hosts spawn
            // the same bomb locally.
            this.emitEnemyShot(bomb);
        }
    }

    // Phase 2: a 5-bullet aimed fan at the nearest live player, same
    // pattern as the turret's aimed shots. Narrow spread, dodgeable
    // gaps between shots. Aimed at the player's center, so it tracks
    // a crouched player too — the crouch doesn't shrink the target,
    // it moves it, and the fan follows.
    fireFan() {
        if (this.isRemote) return; // puppets never shoot (Part 2)
        if (!this.player) return;
        const target = this.nearestPlayer() ?? this.player;
        const base = Phaser.Math.Angle.Between(this.x, this.y, target.x, target.y);
        for (let i = -2; i <= 2; i++) {
            const angleDeg = Phaser.Math.RadToDeg(base) + i * 12;
            const bullet = this.spawnFireball(this.x, this.y, angleDeg, 450 * this.shotSpeedMult);
            if (!bullet) continue;
            this.trackShot(bullet);
            // Part 2: the host also emits each shot so non-hosts spawn
            // the same fireball locally.
            this.emitEnemyShot(bullet);
        }
    }

    // Ground-level threat — the other half of the anti-crouch-camp fix.
    // A fireball fired horizontally along the floor toward the player's
    // side at groundTop-24: it overlaps a crouched player's body (the
    // crouched hitbox runs to the floor), so crouching in a corner is no
    // longer safe — the dodge is a jump, not a crouch. softBulletGroup
    // has no gravity, so it holds its line; the 4s lifespan (trackShot)
    // clears it after it crosses the room. One shot, not a wall: the
    // player can jump it or dash through the gap behind it.
    fireSweeper() {
        if (this.isRemote) return; // puppets never shoot (Part 2)
        if (!this.player) return;
        const target = this.nearestPlayer() ?? this.player;
        const dir = Math.sign(target.x - this.x) || 1;
        const sweep = this.spawnFireball(this.x, this.groundTop - 24, dir > 0 ? 0 : 180, 380 * this.shotSpeedMult);
        if (!sweep) return;
        this.trackShot(sweep);
        // Part 2: the host also emits the shot so non-hosts spawn the
        // same sweeper locally.
        this.emitEnemyShot(sweep);
    }

    // 36-bullet cap, same as the big bosses: prune dead shots, then skip
    // firing while at the cap. The 4s lifespan comes from spawnFireball,
    // which is the only place the destroy timer is scheduled now.
    trackShot(bullet) {
        this.shots = this.shots.filter((b) => b.active);
        if (this.shots.length >= 36) {
            bullet.destroy();
            return;
        }
        this.shots.push(bullet);
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++; // invalidate any in-flight telegraphs
        this.dead = true;
        this.payBossBounty(player, 'minibossRewardPaid', 250);
        this.dropFirstKillLoot('minibossLootDropped', 'miniboss-1', 'miniboss-2', 'CardCrystal');
        this.armBossRematch(() => this.scene.spawnManager?.spawnMiniboss(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++; // invalidate any in-flight telegraphs
        this.barVisible = false;
        this.windingUp = false;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
