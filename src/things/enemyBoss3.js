import BaseEnemy from "./_baseEnemy.js";

// WORLD 3's boss — the Sentinel, holding the tall vertical arena at
// the top of the tower.
//
// Distinct from the Flowline boss (aimed spreads, spirals, rings) and
// the Iron Warden (sweep rows, burst+ring, pinwheel+slam): the Sentinel
// is a clockwork guardian whose fight is vertical —
//   Phase 1 (> 50%): "skyfall" — 3 waves of fireball columns falling
//     from the arena ceiling, each wave with a 2-wide gap that SHIFTS
//     per wave, so the player must keep moving between safe columns
//     (the tall arena gives the columns ~560px to fall, so the gaps
//     stay readable); alternates with a fast 3-round aimed burst.
//   Phase 2 (<= 50%): faster skyfall (shorter wave interval, faster
//     drops) alternating with "slam" — a telegraphed leap at the
//     player that fires two ground-hugging shockwaves on landing plus
//     a delayed aimed burst at the landing spot.
// Phase transitions are a 1.2s OVERLOAD: the Sentinel stops, flashes
// white, and is a free-hit window — a breather beat instead of a
// shockwave (same convention as the Warden).
//
// Phone readability: every volley is telegraphed (yellow flash, same
// convention as the turret/Warden), every pattern leaves a dodgeable
// gap, concurrent projectiles are capped at ~36 like the other bosses.
//
// The arena lock seals TWO exits while the fight is live: the entry
// doorway behind the player AND the dais approach at the arena's east
// end — the finish line and Home portal sit on the dais, so the
// player can't run past the boss to finish. Both barriers drop on
// die()/deactivate().
//
// Every attack reuses existing mechanics: contact damage via the base
// playerCollide, fireballs via the same Bullet/'fireballsheet'/
// softBulletGroup pattern as the Warden (4s lifespan so they clean
// up), and the base enemy's setVelocityY jump for the slam. No new
// weapon systems, no movement/physics retuning — phase speeds
// (140/200) and the leap velocity are enemy AI values, same class as
// the Warden's.
//
// Per-run set piece: spawnBoss3 never re-registers for respawn. The big
// HP bar lives in PlayerUI; the boss shows it on activate and hides it
// on death/deactivate. Delayed volleys are generation-guarded so a stale
// wind-up from before a death/deactivate can never fire.
export default class Boss3 extends BaseEnemy {
    static MAX_HEALTH = 700;
    static MAX_SHOTS = 36; // concurrent boss projectiles — phone-friendly cap

    constructor(scene, x, y, health = Boss3.MAX_HEALTH) {
        super(scene, x, y, 'sentinel', health);
        this.name = 'boss3';
        this.bossBarLabel = 'THE SENTINEL'; // BaseEnemy.updateBossBarVisibility

        this.setScale(.8);
        // No base tint: the Sentinel art is already a distinct dark-steel
        // / gold / cyan guardian (a tint would wash its core out). Phase
        // 2 still applies an orange tint via restoreTint; phase 1 is
        // untinted.

        this.damage = 10;
        this.speed = 140;
        this.phase = 1;
        this.fireRate = 2600;
        this.nextFireball = 0;
        this.volleyKind = 0;    // alternates the two patterns in each phase
        this.windingUp = false; // telegraph in progress — no new volley yet
        this.overloading = false; // phase-transition breather — no attacks, free hits
        this.slamArmed = false; // slam leap in flight — fire waves on landing
        this.awake = false;     // dormant until any player enters the arena
        this.wasAirborne = false;
        this.gen = 0;           // generation guard for delayed volleys
        this.bossShots = [];    // own projectile refs, for the MAX_SHOTS cap
        this.lastHop = 0;       // step-up hop cooldown (patrol)
        this._wedgeX = null;    // anti-wedge watchdog sample
        this._wedgeFrames = 0;
        this.arenaWallColor = 0xff2d78; // energy wall tint
        this.arenaLeft = 0;     // computed in activate() from the walls layer
        this.arenaRight = 0;
        this.groundTop = 0;
        // Rematch mode: after the first kill, re-fights are hard mode —
        // faster volley cadence (rateMult) and faster bullets
        // (shotSpeedMult). HP and patrol speeds are unchanged, and the
        // 36-bullet cap still applies. Set in activate().
        this.rematch = false;
        this.rateMult = 1;
        this.shotSpeedMult = 1;
        // NOTE: scaleCollision is NOT called here — this.body is null until
        // the sprite joins the physics world (Group.add). It's called in
        // activate() instead, like Bat/Duck/Sunman do in init().
    }

    // Pure phase rule, factored out for the harness: 2 phases, the split
    // at half health. updatePhase() below owns the side effects.
    static phaseFor(frac) {
        return frac > 0.5 ? 1 : 2;
    }

    // Pure arena Y-band rule, factored out for the harness: a player
    // counts as "in the arena" only within this band around the arena
    // floor. The tower climb passes through the arena's X span far
    // below it (Leg 1 sits inside [arenaLeft, arenaRight] ~2200px
    // under the floor), so the X-only intro/attack gates sealed the
    // arena door from outside and soft-locked the run, and the boss
    // could shoot into the Wisp Gallery (Gemini audit, 2026-12-03).
    // The band top (groundTop - 680) sits just under the arena
    // ceiling; the bottom (groundTop + 16) is the floor itself, so
    // standing on the antechamber floor (2 tiles below the arena
    // floor) does not count — only actually entering the room does.
    static inArenaYBand(py, groundTop) {
        return !!groundTop && py >= groundTop - 680 && py <= groundTop + 16;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            // Puppet: phase tint + boss bar track the host's HP; the
            // slam landing, patrol and volleys never run. The name card
            // + arena lock DO show: when the local player first steps
            // into the arena where the host's Sentinel is fighting,
            // they get the intro the host's player got — triggered by
            // first sight of the puppet boss, never by the local spawn.
            // Display-only on this client: the lock is a local mirror
            // of the host's lock (it seals only this player's exits),
            // and die()/deactivate() always remove it, so it can never
            // outlive the fight.
            this.syncRemotePhase(0.5, -1);
            this.updateBossBarVisibility();
            this.tryBossIntro('THE SENTINEL', 'WARDEN OF WORLD 3',
                this.player && this.arenaLeft && this.arenaRight
                    && this.player.x > this.arenaLeft + 96
                    && this.player.x < this.arenaRight
                    && Boss3.inArenaYBand(this.player.y, this.groundTop),
                this.introLockRects());
            return;
        }
        const onGround = this.body?.blocked.down || this.body?.touching.down;
        // Slam landing: the leap was telegraphed; the shockwaves fire the
        // moment the boss touches down again.
        if (this.slamArmed && onGround && this.wasAirborne) {
            this.slamArmed = false;
            this.fireGroundWaves();
        }
        this.wasAirborne = !onGround;
        if (this.overloading) {
            this.setVelocityX(0);
            this.updateBossBarVisibility();
            return;
        }
        this.facePlayer();
        this.clampToArena();    // bounce/turn at the arena walls
        // Wake on ANY player in the arena, not just the host's own
        // intro: with a non-host alone inside, the host's Sentinel
        // used to stay dormant (no attacks, no phase change) while
        // routed hits chewed it down. Same rule Boss2's tickAttacks
        // describes. Once awake it stays awake; the first volley
        // gets the same 1.8s beat as the intro path.
        if (!this.awake && this.arenaLeft && this.arenaRight
            && this.anyPlayerIn(this.arenaLeft + 96, this.arenaRight,
                this.groundTop - 680, this.groundTop + 16)) {
            this.awake = true;
            this.nextFireball = Math.max(this.nextFireball,
                this.scene.time.now + 1800);
        }
        // Dormant until awake: no patrol, no attacks while every
        // player is still climbing the tower below (the X-only
        // gates used to start the fight from Leg 1 — see inArenaYBand).
        if (this.awake) {
            this.patrol(time);  // inherited ground patrol (uses phase speed)
            this.tickAttacks();
        } else {
            this.setVelocityX(0);
        }
        this.updateBossBarVisibility();
        // Intro: once the player steps into the arena (a step past the
        // doorway, so the lock barriers appear behind them, never on top
        // of them). The lock seals the ground doorway AND the dais
        // approach — the fight is a commitment until the Sentinel dies,
        // not a room the player can stroll out of (or run past).
        const wasIntro = this.introShown;
        this.tryBossIntro('THE SENTINEL', 'WARDEN OF WORLD 3',
            this.player && this.arenaLeft && this.arenaRight
                && this.player.x > this.arenaLeft + 96
                && this.player.x < this.arenaRight
                && Boss3.inArenaYBand(this.player.y, this.groundTop),
            this.introLockRects());
        if (!wasIntro && this.introShown) {
            // A beat after the name card before the first volley:
            // nextFireball was armed at activate(), which may be
            // minutes before the player finishes the climb.
            this.nextFireball = Math.max(this.nextFireball,
                this.scene.time.now + 1800);
        }
    }

    // The arena lock, derived from the computed arena bounds: the entry
    // doorway behind the player (same shape as the Warden's) plus the
    // dais approach at the arena's east end — the dais face sits 256px
    // west of the arena's right wall, so the barrier seals it from the
    // ceiling to the floor. Pure function of the bounds, so the puppet
    // branch and the host branch seal the same room.
    introLockRects() {
        if (!this.arenaLeft || !this.arenaRight || !this.groundTop) return [];
        return [
            { x: this.arenaLeft - 64, y: this.groundTop - 740, w: 64, h: 740 },
            { x: this.arenaRight - 256 - 32, y: this.groundTop - 640, w: 32, h: 640 },
        ];
    }

    facePlayer() {
        const target = this.nearestPlayer();
        if (!target) return;
        const dx = target.x - this.x;
        if (Math.abs(dx) > 40) this.direction = Math.sign(dx);
        this.flipX = this.direction > 0;
    }

    clampToArena() {
        if (this.arenaLeft && this.x < this.arenaLeft + 48) {
            this.direction = 1;
        } else if (this.arenaRight && this.x > this.arenaRight - 48) {
            this.direction = -1;
        }
    }

    // Patrol override: BaseEnemy.patrol probes tiles relative to the
    // sprite CENTRE (y+32/y+64), which for this 286px-tall sprite is
    // ~80-110px above the floor — it always read "ledge/wall", and
    // facePlayer flipped direction back every frame, so the Sentinel
    // just pushed into geometry (the dais face, platform edges) and
    // wedged there. This version probes at FEET level and hops over
    // low geometry (the 2-tile dais, steps) like a platformer boss,
    // walks off platform edges back to the arena floor, and has an
    // anti-wedge watchdog: grounded, trying to move, but x barely
    // changed for 45 frames -> hop toward the arena centre. Summoned
    // arena walls are player-only colliders, so the boss still
    // passes through its own walls exactly as before.
    patrol(time) {
        if (this.stunned || !this.body) return;
        const onGround = this.body.blocked.down || this.body.touching.down;
        if (!onGround) return; // airborne: keep leap/hop momentum
        const dir = this.direction || 1;
        const feet = this.body.bottom;
        // Probe well ahead so the hop starts before contact: hopping
        // at the wall face just bonks it and falls back.
        const aheadX = this.x + dir * (this.body.halfWidth + 44);
        const wallAhead = this.solidAt(aheadX, feet - 16)
            || this.solidAt(aheadX, feet - 48);
        const blocked = dir > 0
            ? (this.body.blocked.right || this.body.touching.right)
            : (this.body.blocked.left || this.body.touching.left);
        if ((wallAhead || blocked) && time > this.lastHop + 700) {
            this.lastHop = time;
            this.setVelocity(dir * this.speed * 1.5, -460);
            this._wedgeX = null;
            this._wedgeFrames = 0;
            return;
        }
        // Anti-wedge watchdog (corners, platform undersides, knockback
        // into a step): grounded and trying to move, but x has not
        // changed for 45 consecutive frames -> hop toward the arena
        // centre. Frame-counted, not timed: at low fps a time window
        // fires while the boss is legitimately still moving.
        if (this._wedgeX !== null && Math.abs(this.x - this._wedgeX) < 0.05) {
            this._wedgeFrames++;
            if (this._wedgeFrames > 45 && time > this.lastHop + 700) {
                const centre = (this.arenaLeft + this.arenaRight) / 2;
                const escape = centre && Math.abs(centre - this.x) > 40
                    ? Math.sign(centre - this.x) : dir;
                this.lastHop = time;
                this.setVelocity(escape * this.speed, -460);
                this._wedgeX = null;
                this._wedgeFrames = 0;
                return;
            }
        } else {
            this._wedgeFrames = 0;
        }
        this._wedgeX = this.x;
        this.setVelocityX(dir * this.speed);
        this.flipX = dir > 0;
    }

    solidAt(x, y) {
        for (const layer of [this.scene.walls, this.scene.walls2]) {
            const tile = layer?.getTileAtWorldXY(x, y);
            if (tile && tile.index !== -1) return true;
        }
        return false;
    }

    activate(x, y, health = Boss3.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setScale(.8);
        // Body well under the 357px frame (56 source px = ~45px on
        // screen): the old 64px body wedged on the dais face and
        // platform edges. Feet stay on the opaque bottom (356).
        this.scaleCollision(56, 56, 356); // body exists now (in the physics world)
        // Rematch (hard mode): faster volleys and faster bullets. HP and
        // patrol speeds are deliberately unchanged — the fight gets
        // denser, not tankier or quicker on foot.
        this.rematch = rematch;
        this.rateMult = rematch ? 0.7 : 1;
        this.shotSpeedMult = rematch ? 1.15 : 1;
        if (rematch) this.showRematchLabel(x, y);
        // Spawn fix (same class as the Flowline boss): snap onto solid
        // ground below the spawn point and derive the arena bounds from the
        // walls layer, so no tilemap edits are needed.
        this.snapToGround(x, y);
        this.gen++; // invalidate any delayed volleys from a previous life
        this.phase = 1;
        // A new life gets a fresh intro (the card + lock re-arm on
        // rematch respawns too); any lock left over from a previous life
        // is cleared first.
        this.introShown = false;
        this.awake = false; // wakes on any player entering the arena
        this.unlockBossArena();
        this.fireRate = 2600 * this.rateMult;
        this.speed = 140;
        this.volleyKind = 0;
        this.windingUp = false;
        this.overloading = false;
        this.slamArmed = false;
        this.bossShots = [];
        this.nextFireball = this.scene.time.now + 1800; // a beat before it starts
        this.barVisible = false;
        return true;
    }

    snapToGround(sx, sy) {
        const walls = this.scene.walls;
        let groundTop = null;
        if (walls) {
            for (let py = sy; py < sy + 900; py += 8) {
                const tile = walls.getTileAtWorldXY(sx, py);
                if (tile && tile.index !== -1) {
                    groundTop = tile.pixelY;
                    break;
                }
            }
        }
        if (groundTop === null) {
            this.setPosition(2048, 754); // mid-arena, just above the floor
            this.setVelocity(0, 0);
            this.groundTop = 896;
            this.arenaLeft = 1312;
            this.arenaRight = 2816;
            return;
        }
        // Feet rest on the floor: body bottom = opaque bottom
        // (356/357 of the frame), centre sits that far above ground.
        this.setPosition(sx, groundTop - (356 * this.scaleY - this.displayHeight / 2) - 2);
        this.setVelocity(0, 0);
        this.groundTop = groundTop;
        this.computeArenaBounds(sx, groundTop);
    }

    computeArenaBounds(sx, groundTop) {
        const walls = this.scene.walls;
        // Probe 5 tiles above the floor: the arena's left wall has a
        // 4-high ground doorway (rows 24-27 are open), so probing at
        // walking height would scan straight out into the antechamber.
        const probeY = groundTop - 160;
        const tileSize = 32;
        let left = sx - 480;
        let right = sx + 480;
        if (walls) {
            for (let px = sx; px > sx - 900; px -= tileSize) {
                const tile = walls.getTileAtWorldXY(px, probeY);
                if (tile && tile.index !== -1) { left = tile.pixelX + tileSize; break; }
            }
            for (let px = sx; px < sx + 900; px += tileSize) {
                const tile = walls.getTileAtWorldXY(px, probeY);
                if (tile && tile.index !== -1) { right = tile.pixelX; break; }
            }
        }
        this.arenaLeft = left;
        this.arenaRight = right;
    }

    updatePhase() {
        const frac = this.health / this.maxHealth;
        const phase = Boss3.phaseFor(frac);
        if (phase === this.phase) return;
        this.phase = phase;
        this.fireRate = 2200 * this.rateMult;
        this.speed = 200;
        this.startOverload();
    }

    // Phase-transition breather: the Sentinel stops for 1.2s, flashes
    // white, and takes free hits — a readable "phase changed" beat that
    // is NOT another shockwave ring (the Flowline boss already does that).
    startOverload() {
        if (this.dead) return;
        const g = this.gen;
        this.overloading = true;
        this.windingUp = false;
        this.setTint(0xffffff);
        this.setVelocity(0, 0);
        const now = this.scene.time.now;
        this.nextFireball = Math.max(this.nextFireball, now + 2200);
        this.scene.time.delayedCall(1200, () => {
            if (g !== this.gen || this.dead || !this.active) return;
            this.overloading = false;
            this.restoreTint();
        });
    }

    // After BaseEnemy's hit-flash clears the tint, restore the phase color.
    // Phase 1 is untinted — the Sentinel art carries its own identity.
    restoreTint() {
        if (this.overloading) return; // don't cut the white overload flash short
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(0xff8800);
    }

    tickAttacks() {
        if (this.dead || this.stunned || this.overloading || !this.player) return;
        // The fight starts when ANY player steps into the arena — the
        // gate only decides whether the room is occupied (see Boss2's
        // tickAttacks for why the intro gate must not decide this).
        // The Y band keeps the tower climb below (inside the arena's
        // X span) from counting as occupancy.
        if (!this.anyPlayerIn(this.arenaLeft, this.arenaRight,
            this.groundTop - 680, this.groundTop + 16)) return;
        // Use scene.time.now (not the preUpdate `time` param, which is
        // game.loop.time) so the clock matches activate() and doesn't cause
        // instant frame-1 fireballs or unpause bursts.
        const now = this.scene.time.now;
        this.updatePhase();
        // updatePhase may have started an overload this frame — don't
        // begin a volley into the breather beat.
        if (this.overloading) return;
        if (now >= this.nextFireball && !this.windingUp && this.distanceToPlayer() < 900) {
            this.nextFireball = now + this.fireRate;
            this.startVolley();
        }
    }

    // Telegraph first (yellow flash, same convention as the turret and the
    // Warden), then fire. Each phase alternates two volleys so the fight
    // reads as bullet-hell rather than one repeated shot: phase 1 swaps
    // skyfall with a fast aimed burst, phase 2 swaps faster skyfall with
    // the slam.
    startVolley() {
        let fire;
        if (this.phase === 1) {
            fire = this.volleyKind % 2 === 0
                ? () => this.startSkyfall(false)
                : () => this.startAimedBurst();
        } else {
            fire = this.volleyKind % 2 === 0
                ? () => this.startSkyfall(true)
                : () => this.startSlam();
        }
        this.volleyKind++;
        this.windingUp = true;
        this.setTint(0xfff176);
        const g = this.gen;
        this.scene.time.delayedCall(600, () => {
            // The generation check goes FIRST: a stale wind-up from before
            // a death/deactivate (or a phase change that started an
            // overload mid-windup) must not clear `windingUp` or restore
            // the tint — that state belongs to the newer volley now.
            if (g !== this.gen || this.overloading || this.dead || !this.active || !this.player) return;
            this.windingUp = false;
            this.restoreTint();
            fire();
        });
    }

    // Skyfall: 3 waves of fireball columns falling from the arena
    // ceiling. Each wave spans the arena with a 2-wide gap that SHIFTS
    // per wave — the player must keep moving between safe columns. The
    // tall arena gives the columns ~560px to fall, so the gaps stay
    // readable; dodgeable by construction: two adjacent columns are
    // always empty in every wave. Phase 2 falls faster with a shorter
    // wave interval.
    startSkyfall(fast) {
        const g = this.gen;
        const left = (this.arenaLeft || this.x - 300) + 40;
        const right = (this.arenaRight || this.x + 300) - 40;
        const cols = 7;
        // Columns start just below the arena ceiling so they read as
        // falling from above, not from the boss.
        const y = (this.groundTop || this.y + 40) - 560;
        const interval = fast ? 500 : 750;
        const speed = fast ? 420 : 340;
        for (let r = 0; r < 3; r++) {
            const gap = 1 + r * 2; // gap columns shift: 1-2, 3-4, 5-6
            this.scene.time.delayedCall(r * interval, () => {
                if (g !== this.gen || this.dead || !this.active) return;
                for (let i = 0; i < cols; i++) {
                    if (i === gap || i === gap + 1) continue;
                    const bx = left + (i / (cols - 1)) * (right - left);
                    this.scene.time.delayedCall(i * 90, () => {
                        if (g !== this.gen || this.dead || !this.active) return;
                        this.fireBulletAt(bx, y, 90, speed);
                    });
                }
            });
        }
    }

    // Aimed burst: a fast 3-round aimed burst at the nearest live player
    // — the skyfall makes the player move, the burst makes them move NOW.
    startAimedBurst() {
        const g = this.gen;
        const target = this.nearestPlayer() ?? this.player;
        const aimed = Phaser.Math.RadToDeg(
            Phaser.Math.Angle.Between(this.x, this.y, target.x, target.y));
        for (let i = 0; i < 3; i++) {
            this.scene.time.delayedCall(i * 180, () => {
                if (g !== this.gen || this.dead || !this.active || !this.player) return;
                this.fireBullet(aimed + (i - 1) * 8, 520);
            });
        }
    }

    // Phase 2 alternate: telegraphed leap at the player; on landing, two
    // ground-hugging shockwaves roll left and right (jump to dodge). The
    // leap itself is the second half of the telegraph — the yellow flash
    // is the warning. Leaps at the nearest live player.
    startSlam() {
        const target = this.nearestPlayer() ?? this.player;
        if (!target || this.dead) return;
        const dx = target.x - this.x;
        this.slamArmed = true;
        this.wasAirborne = false;
        this.setVelocity(Math.sign(dx) * 480, -520);
    }

    fireGroundWaves() {
        const g = this.gen;
        const y = (this.groundTop || this.y + 40) - 24;
        for (const dir of [0, 180]) {
            for (let i = 0; i < 5; i++) {
                this.scene.time.delayedCall(i * 100, () => {
                    if (g !== this.gen || this.dead || !this.active) return;
                    this.fireBulletAt(this.x, y, dir, 400);
                });
            }
        }
        // Second beat: once the waves have rolled out, a short yellow
        // flash (the same telegraph convention) warns a 3-shot aimed
        // burst at the player's landing spot — the player just jumped
        // the waves and is coming down, so the burst pressures the
        // landing instead of letting the slam end in a breather.
        this.scene.time.delayedCall(700, () => {
            if (g !== this.gen || this.dead || !this.active) return;
            this.setTint(0xfff176);
        });
        this.scene.time.delayedCall(900, () => {
            if (g !== this.gen || this.dead || !this.active || !this.player) return;
            // Don't cut a new volley's wind-up flash short: if one is in
            // progress, its own completion restores the tint.
            if (!this.windingUp) this.restoreTint();
            const target = this.nearestPlayer() ?? this.player;
            const aimed = Phaser.Math.RadToDeg(
                Phaser.Math.Angle.Between(this.x, this.y, target.x, target.y));
            for (let i = 0; i < 3; i++) {
                this.scene.time.delayedCall(i * 150, () => {
                    if (g !== this.gen || this.dead || !this.active) return;
                    this.fireBullet(aimed + (i - 1) * 8, 520);
                });
            }
        });
    }

    pruneShots() {
        this.bossShots = this.bossShots.filter((b) => b && b.active);
    }

    // One fireball — same projectile setup as the turret's aimed shots and
    // the Warden (Bullet + 'fireballsheet' + softBulletGroup, 4s
    // lifespan so shots can't fly forever). Skipped when the
    // concurrent-projectile cap is hit.
    fireBullet(angleDeg, speed = 450) {
        this.fireBulletAt(this.x, this.y, angleDeg, speed);
    }

    fireBulletAt(bx, by, angleDeg, speed) {
        if (this.isRemote) return; // puppets never shoot (Part 2)
        this.pruneShots();
        if (this.bossShots.length >= Boss3.MAX_SHOTS) return;
        // Rematch mode fires faster bullets (shotSpeedMult); the cap is unchanged.
        const bullet = this.spawnFireball(bx, by, angleDeg, speed * this.shotSpeedMult);
        if (!bullet) return;
        this.bossShots.push(bullet);
        // Part 2: the host also emits the shot so non-hosts spawn the
        // same fireball locally. Every Sentinel pattern funnels through
        // here (skyfall, bursts, slam waves), so one emit covers them
        // all. The 36-bullet cap stays host-side.
        this.emitEnemyShot(bullet);
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++; // invalidate any in-flight delayed volleys
        this.dead = true;
        this.payBossBounty(player, 'boss3RewardPaid', 500);
        this.dropFirstKillLoot('boss3LootDropped', 'w3boss-1', 'w3boss-2', 'CardScythe');
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss3(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++; // invalidate any in-flight delayed volleys
        this.barVisible = false;
        this.windingUp = false;
        this.overloading = false;
        this.slamArmed = false;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
