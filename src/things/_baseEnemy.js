import GameManager from "./GameManager.js";
import Bullet from "./bullet.js";
import { playSound } from "./soundUtils.js";
import { rollBossCard } from "./cardPickup.js";
import { grantRelicForFlag } from "./relics.js";
import { pulseAnchorsOnHit } from "../weapons/voltaicAnchor.js";
import { notifyWeaponHit } from "./synergyRuntime.js";
import { wavePerkHit } from "./wavePerkRuntime.js";
import {
    hasLineOfSight, onEnemyHit, isTelegraphing, drawClassicTelegraph,
    drawShieldArc, drawWeakRing, onWeakPointOpen, onCritHit,
    spawnAggroPop, spawnSpawnRing,
} from "./combatFeel.js";
import { playCombatCue } from "./combatAudio.js";

export default class BaseEnemy extends Phaser.Physics.Arcade.Sprite {
    constructor(scene, x, y, id = 'duck', health = 1) {
        super(scene, x, y, id);

        scene.add.existing(this);

        this.player = scene.player;

        // Normal tint, restored after the red hit-flash (see
        // restoreTint): tinted enemies set this to their color, plain
        // ones leave it undefined (restore = clear).
        this.persistentTint = undefined;

        // Part 2 — host-authoritative enemies. isRemote: this enemy is
        // a puppet driven by the host's state broadcasts (no AI, no
        // local damage, no projectile spawning). netId is the stable
        // spawn-point identity assigned by SpawnManager on every
        // spawn/activation; netType is the canonical lowercase type
        // string used on the wire (this.name keeps its legacy mixed
        // case — 'sunMan' — and is never sent).
        this.isRemote = false;
        this.netId = null;
        this.netType = null;
        this.maxHealth = health;
        this.health = health;
        this.canDamage = true;
        this.createdHealthBar = false;
        this.alive = true;
        this.hitRecover = undefined;
        this.velocityKnock = false;
        this.knockPower = 500;
        this.damage = 1;
        this.maxaccell = 300;
        this.staggerDR = 1.0;


        // Behavior config
        this.speed = 150;
        this.jumpPower = 550;
        this.stuckJumpCooldown = 1000; // ms cooldown between stuck jumps
        this.edgeLookaheadDistance = 10; // pixels to check for platform edges
        this.direction = 1; // -1 = left, 1 = right
        this.patrolDelay = 2000; // ms delay before turn after overrun
        this.lastTurnTime = 0;
        this.onPlatform = false;
        this.recentlyDamaged = false;
        this.jumpDelay = 4000;
        // Internal state
        this.state = 'idle';  // 'idle', 'walking', 'jumping', 'falling'
        this.hasJumpedFromStuck = false;
        this.lastJumpTime = 0;
        this.prevPos = new Phaser.Math.Vector2(x, y);
        this.targetPos = new Phaser.Math.Vector2(x, y);
        this.lerpDuration = 33;
        // Scratch vectors for currentSpeed(): it runs on every scene update
        // for every enemy, so allocating two fresh Vector2s per call per
        // enemy was steady per-frame GC churn (notable on phones). The
        // values produced are identical — only the object identity changes,
        // and nothing outside this method holds the old objects except
        // movementDirection, which locoAnims reads as plain x/y.
        this._speedCur = new Phaser.Math.Vector2(x, y);
        this._speedDelta = new Phaser.Math.Vector2();

        this.scene.events.on('update', this.currentSpeed, this)

    }

    init() { }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        this.sampleBestiaryFight();
        this.updateTelegraphRing(time);
        this.updateHealthBar();
        this.locoAnims();
        if (!this.stunned) this.staggerDR = Phaser.Math.Clamp(this.staggerDR + delta / 10000, 0, 1);
        // Remote puppet: the host owns the position — interpolate
        // toward its last broadcast target and run no AI at all (the
        // accelToPlayer line below, and every subclass's patrol/chase/
        // attack code after this super call, must not run). Subclasses
        // return early right after super.preUpdate too, so a puppet
        // never telegraphs, shoots, or locks an arena.
        if (this.isRemote) {
            this.lerpPosition(delta);
            return;
        }
        if (this.accelToPlayerSpeed) {
            // Homing targets the nearest live player, not just the
            // host — a bat over the non-host's head used to fly off
            // after the host instead (see nearestPlayer).
            const target = this.nearestPlayer();
            if (target) this.scene.physics.accelerateToObject(this, target, this.accelToPlayerSpeed, this.maxaccell, this.maxaccell);
        }


    }

    createHealthBar() {
        this.createdHealthBar = true;
        this.healthBarWidth = Phaser.Math.Clamp(this.maxHealth * 8, 16, 128);
        this.healthBar = this.scene.add.rectangle(this.x, this.y - this.displayHeight / 2 - 6, this.healthBarWidth, 6, 0xff0000, 1);
        this.healthBar.setOrigin(0.5);
    }

    updateHealthBar() {
        if (!this.healthBar) return;

        const percent = Phaser.Math.Clamp(this.health / this.maxHealth, 0, 1);
        this.healthBar.setScale(percent, 1);

        // Positioning
        this.healthBar.x = this.x;
        this.healthBar.y = this.y - this.displayHeight / 2 - 6;
    }

    // allowLifesteal=false for hits that must never heal: chain-shurikan
    // jumps and aura ticks (WeaponAuraZap / aura-spawned dark orbs). Only
    // direct weapon hits feed Lifesteal. projectile=true marks ranged
    // hits (thrown/projectile weapons + aura zap) — the Needler only
    // takes damage from those (see enemyNeedler). source is the weapon
    // key that landed the hit ('sword', 'voltaiccoil', 'zap', 'chain',
    // 'synergy', 'relic', ...; null for unattributed hits) — the Voltaic
    // Coil anchor pulse and the synergy/relic proc engine key off it.
    // Proc damage carries its own source so procs never chain procs.
    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        if (this.dead || !this.canDamage) return false;
        // Wave Draft Pick perks (Wave 2.0): crit roll + boss/
        // executioner multipliers on direct weapon hits. Inert
        // unless a wave run stamped scene.wavePerks; the arc
        // fires only after the hit applies/routes (below), so
        // a guarded hit never arcs for free. Boss subclasses
        // that gate in their own TakeDamage override never
        // reach here while shielded — same fairness as procs.
        const perkHit = wavePerkHit(this.scene, this, damage, source);
        damage = perkHit.damage;
        // Remote puppet (Part 2): never apply damage locally — route
        // the hit to the host and flash for responsiveness. The HP
        // change rides the host's next state broadcast. Returns true
        // so the weapon still plays its hit sound and chains like a
        // real hit. (Shield/intangible gates — Charger, Aegis, Wisp —
        // are judged by the host's copy, not the puppet's stale local
        // state, so those overrides route here instead of gating.)
        if (this.isRemote) {
            this.routeHitToHost(x, y, damage, stunDuration, projectile);
            // Lifesteal is local to the hitter: the routed hit heals
            // the host's enemy, but the HP comes back here, on the
            // client that landed it — otherwise a non-host with
            // Lifesteal never heals. Same boss-only + 250ms throttle
            // as the local path below.
            this.applyLifesteal(allowLifesteal);
            // Synergy/relic procs + anchor pulse are owner-local
            // like lifesteal: their damage routes to the host the
            // same way. Synergy first: Storm Barrage forces the
            // pulse, and the normal pulse then ICD-blocks instead
            // of double-pulsing.
            notifyWeaponHit(this.scene, this, source, false);
            pulseAnchorsOnHit(this.scene, this, source);
            // Crit feedback (Pillar 7): perkHit.arc exists only
            // when the wave-perk crit rolled — that arc IS the
            // crit signal, no new roll or damage change.
            if (perkHit.arc) onCritHit(this, damage);
            perkHit.arc?.();
            return true;
        }
        if (!this.createdHealthBar) this.createHealthBar();

        const ok = this.applyDamage(x, y, damage, stunDuration);

        if (ok) {
            this.applyLifesteal(allowLifesteal);
            notifyWeaponHit(this.scene, this, source, this.dead);
            if (!this.dead) pulseAnchorsOnHit(this.scene, this, source);
            if (perkHit.arc) onCritHit(this, damage);
            perkHit.arc?.();
        }

        return ok;

    }

    // Shard-shop Lifesteal line: landing a direct hit on a boss feeds
    // a little health back (+1 HP per hit per level). Bosses only
    // (name 'boss'/'boss2'/'boss3'/'miniboss') — regular enemies don't
    // trigger it. Capped at one heal per 250ms: without the cap,
    // Multishot + chain + aura ticks healed ~12 HP per throw and
    // bosses became unlosable, and every heal also fired an
    // updateHealth socket message. The throttle lives on the player
    // (one heal stream per player, not per enemy). The heal always
    // lands on THIS client's player — the hitter — whether the hit
    // was applied locally or routed to the host (see TakeDamage).
    applyLifesteal(allowLifesteal = true) {
        if (!allowLifesteal) return;
        const lvl = GameManager.upgrades?.shardShop?.lifesteal ?? 0;
        if (lvl <= 0) return;
        if (this.name !== 'boss' && this.name !== 'boss2' && this.name !== 'boss3' && this.name !== 'boss4'
            && this.name !== 'boss5' && this.name !== 'boss6' && this.name !== 'boss7' && this.name !== 'boss8'
            && this.name !== 'boss9' && this.name !== 'boss10' && this.name !== 'boss11' && this.name !== 'boss12' && this.name !== 'boss13' && this.name !== 'boss14' && this.name !== 'boss15' && this.name !== 'boss16' && this.name !== 'boss17' && this.name !== 'boss18' && this.name !== 'boss19' && this.name !== 'boss20' && this.name !== 'boss21' && this.name !== 'boss22' && this.name !== 'boss23' && this.name !== 'boss24' && this.name !== 'boss25' && this.name !== 'boss26' && this.name !== 'boss27' && this.name !== 'boss28' && this.name !== 'boss29' && this.name !== 'boss30' && this.name !== 'boss31' && this.name !== 'boss32' && this.name !== 'boss33' && this.name !== 'boss34' && this.name !== 'boss35' && this.name !== 'boss36' && this.name !== 'boss37' && this.name !== 'boss38' && this.name !== 'boss39' && this.name !== 'boss40' && this.name !== 'boss41' && this.name !== 'boss42' && this.name !== 'boss43' && this.name !== 'boss44' && this.name !== 'boss45'
            && this.name !== 'miniboss') return;
        const player = this.player;
        const now = this.scene?.time?.now ?? 0;
        if (!player) return;
        if (now - (player._lifestealLastHeal ?? -1e9) < 250) return;
        player._lifestealLastHeal = now;
        player.adjustHealth?.(lvl);
    }

    applyDamage(x, y, damage = 1, stunDuration = 300) {
        this.health -= damage;
        this.updateHealthBar();

        if (this.health <= 0) {
            onEnemyHit(this, damage, { killed: true });
            this.alive = false;
            if (!this.scene) return;
            this.scene?.time?.removeEvent(this.hitRecover);
            this.die(this.player);
        } else {

            if ((stunDuration > 0) && (this.staggerDR > .33)) {
                this.staggerDR /= 1.5;
                this.stunned = true;
                if (!this.prevVelocity) {
                    this.prevVelocity = this.body.velocity.clone();
                }
                this.setVelocity(x / 3, y / 3)
                this.setTint(0xff0000);
                this.scene?.time?.removeEvent(this.hitRecover);
                this.hitRecover = this.scene?.time?.addEvent({
                    delay: stunDuration * this.staggerDR,
                    callback: () => {
                        if (!this.dead) {
                            this.stunned = false;
                            this.setVelocity(this.prevVelocity.x, this.prevVelocity.y);
                            delete this.prevVelocity
                            this.restoreTint();
                        }
                    }
                });
            } else {
                this.setTint(0xff0000);
                this.scene?.time.delayedCall(100, () => {
                    this.restoreTint();
                })
            }

            onEnemyHit(this, damage);
            this.recentlyDamaged = true;
            if (this.recentlyDamagedTimer) this.scene?.time.removeEvent(this.recentlyDamagedTimer)
            this.recentlyDamagedTimer = this.scene.time.delayedCall(5000, () => {
                this.recentlyDamaged = false;
            })

        }

        return true;

    }

    die(player) {
        this.dead = true;
        player.updateMoney(this.maxHealth);
        this.emit('die', player);

        this.deactivate();

    }

    // Route a hit on a remote puppet to the host (Part 2): the host
    // validates and applies it, and the result rides the next state
    // broadcast. Local feedback is a red hit flash only — no HP
    // change, no knockback, no stun, no Lifesteal: the host owns all
    // of that. Damage is capped client-side as well as host-side.
    // No throttle: every path that reaches here is already discrete
    // per hit (melee rays guard with hitTargets, projectiles with
    // canHit, aura zaps fire on a timer), so a routed hit is one
    // small volatile packet.
    routeHitToHost(x, y, damage, stunDuration, projectile = false) {
        if (!this.createdHealthBar) this.createHealthBar();
        // Guest-side confirmation (flash/spark/tick) — the host
        // still owns HP/knockback/stun; see combatFeel.js.
        onEnemyHit(this, damage, { routed: true });
        // 0 damage routes only as a stun/knockback-only hit.
        if (!this.netId || !Number.isFinite(damage) || damage < 0) return;
        if (damage === 0 && !(stunDuration > 0)) return;
        this.scene?.network?.socket?.volatile.emit('enemyHitRequest', {
            netId: this.netId,
            damage: Math.min(damage, 50),
            kx: Number.isFinite(x) ? x : 0,
            ky: Number.isFinite(y) ? y : 0,
            stun: Number.isFinite(stunDuration) ? stunDuration : 300,
            // Ranged-hit marker: the host's Needler only takes
            // projectile damage, so the flag rides the routed hit.
            proj: projectile === true,
        });
    }

    // One enemy projectile, shared by every shooter (Part 2): the host
    // also emits the shot so non-hosts can spawn the same fireball
    // locally (real Bullet, can hurt the local player). Call AFTER the
    // bullet exists with its velocity set. Puppets never shoot, and
    // only the host emits — a client that just lost host status stops
    // mid-volley rather than double-firing with the new host.
    emitEnemyShot(bullet) {
        const net = this.scene?.network;
        if (!net || !net.socket || this.isRemote || !net.isHost()) return;
        // Active check: the mini-boss's trackShot() destroys the bullet
        // when its 36-shot cap is hit, and emit runs after it — a
        // destroyed bullet must never be emitted (its velocity is gone
        // and the receiver would spawn a shot the host doesn't have).
        if (!bullet?.active || !bullet?.body) return;
        net.socket.volatile.emit('enemyShotRequest', {
            kind: 'fireball',
            // Shooter type, so receivers can tell the Architect's
            // shots from everyone else's (pylon cover).
            src: this.netType ?? this.name,
            start: { x: Math.round(bullet.x), y: Math.round(bullet.y) },
            velocity: {
                x: Math.round(bullet.body.velocity.x),
                y: Math.round(bullet.body.velocity.y),
            },
        });
    }

    // The 'fireball' animation, created once per scene — every shooter
    // (turret, spitter, bomber, all three bosses) uses the same key,
    // frames, and frame rate, so it lives here instead of once per file.
    ensureFireballAnim() {
        if (!this.scene.anims.get('fireball')) {
            this.scene.anims.create({
                key: 'fireball',
                frames: this.scene.anims.generateFrameNumbers('fireballsheet', { start: 0, end: 2 }),
                frameRate: 8,
                repeat: -1,
            });
        }
    }

    // One fireball in softBulletGroup: anim, sprite, velocity, 4s
    // lifespan. Returns the bullet, or null when there is no bullet
    // group. Callers track it (boss caps) and emit it (multiplayer)
    // themselves, so the cap check and the emit keep their existing
    // order — in particular emitEnemyShot still runs after trackShot,
    // which skips destroyed (capped) bullets. The 4s destroy is the
    // only lifespan any shot gets now (trackShot no longer schedules
    // its own); the sweeper's old direct velocity.set(±speed, 0) is
    // the same shot through angle 0/180 — its y velocity is sin(π)·speed
    // ≈ 5e-14 instead of exactly 0, invisible in-game and rounded to 0
    // on the wire.
    spawnFireball(x, y, angleDeg, speed) {
        const sm = this.scene.spawnManager;
        if (!sm?.softBulletGroup) return null;
        this.ensureFireballAnim();
        const bullet = new Bullet(this.scene, x, y, 'fireballsheet');
        sm.softBulletGroup.add(bullet);
        bullet.play('fireball');
        bullet.shotSource = this.netType ?? this.name;
        this.scene.physics.velocityFromAngle(angleDeg, speed, bullet.body.velocity);
        this.scene.time.delayedCall(4000, () => {
            if (bullet.active) bullet.destroy();
        });
        return bullet;
    }

    // One aimed fireball at the nearest live player, emitted for
    // multiplayer — the turret/spitter/bomber shot shape (Day 81):
    // the only differences are bullet speed, a fixed angle (the bomber
    // drops straight down instead of aiming), and a spawn offset.
    // angleDeg null = aim at the player. Returns the bullet, or null
    // when nothing was fired.
    fireAimedShot(speed, angleDeg = null, yOff = 0) {
        if (this.isRemote) return null; // puppets never shoot (Part 2)
        if (!this.player) return null;
        let angle = angleDeg;
        if (angle === null) {
            const target = this.nearestPlayer() ?? this.player;
            angle = Phaser.Math.RadToDeg(Phaser.Math.Angle.Between(this.x, this.y, target.x, target.y));
        }
        const bullet = this.spawnFireball(this.x, this.y + yOff, angle, speed);
        // Part 2: the host also emits the shot so non-hosts spawn the
        // same fireball locally.
        if (bullet) this.emitEnemyShot(bullet);
        return bullet;
    }

    // Shared ranged-enemy shot gate (Day 81): when the cooldown is up
    // and the player is in range, telegraph then fire and re-arm. The
    // turret and the spitter share the field names (nextShot/fireRange/
    // fireRate) — only the shot itself differs, so it comes in as a
    // callback, with the spitter's plant-feet step as onTelegraph.
    tryRangedShot(fire, onTelegraph) {
        const now = this.scene.time.now;
        // LOS rule (combatFeel.js): no opening fire through a wall.
        if (now >= this.nextShot && this.distanceToPlayer() < this.fireRange
            && this.canSeePlayer()) {
            this.telegraphShot(fire, () => { this.nextShot = this.scene.time.now + this.fireRate; }, onTelegraph);
        }
    }

    // Shared single-shot telegraph for the turret family: flash yellow
    // for windUp ms, then fire and re-arm. The flash, the windingUp
    // flag, and the dead/inactive guard are the same in all three — only
    // the shot and the cooldown field differ, so those come in as
    // callbacks. onTelegraph is an optional extra step at flash time
    // (the spitter plants its feet the moment it flashes).
    // restoreTint() is the base hook: plain enemies clear, tinted ones
    // (Spitter/Bomber) restore their color.
    telegraphShot(fire, rearm, onTelegraph) {
        this.windingUp = true;
        this.setTint(0xfff176);
        onTelegraph?.();
        this.scene.time.delayedCall(this.windUp, () => {
            this.windingUp = false;
            this.restoreTint();
            if (this.dead || !this.active) return;
            fire();
            rearm?.();
        });
    }

    // Boss phase from HP fraction, without side effects (Part 2):
    // puppets need the phase tint + bar phase to track the host's HP,
    // but updatePhase() fires volleys and phase bursts — never call
    // that on a puppet. Default thresholds are the big bosses'
    // (0.66/0.33); the Bombardier calls syncRemotePhase(0.5, -1) for
    // its two phases.
    syncRemotePhase(mid = 0.66, low = 0.33) {
        if (this.phase === undefined) return;
        const frac = this.maxHealth ? this.health / this.maxHealth : 1;
        const ph = frac > mid ? 1 : frac > low ? 2 : 3;
        if (ph !== this.phase) {
            this.phase = ph;
            this.restoreTint();
        }
    }

    // Flip an enemy between AI-driven and puppet (Part 2). Going
    // remote stops everything that moves or shoots it: the homing
    // timer is removed, gravity is parked (the lerp owns the
    // position — a falling puppet would fight it), pending telegraph
    // generations are invalidated so a delayed volley can't fire,
    // and the lerp stretches to the ~83ms broadcast cadence. Waking
    // up restores gravity and re-arms the AI timers from a beat out
    // (patrol timers reset is acceptable — the position and HP carry
    // over, which is what matters), and re-starts homing for bats
    // and sunmen from their stored accel range.
    setRemote(remote) {
        if (this.isRemote === remote) return;
        this.isRemote = remote;
        const now = this.scene?.time?.now ?? 0;
        if (remote) {
            this._gravWas = this.body ? this.body.allowGravity : true;
            if (this.body) {
                this.body.allowGravity = false;
                this.body.setVelocity(0, 0);
            }
            this.accelToPlayerSpeed = 0;
            if (this.accelToPlayerTimer) {
                this.scene?.time?.removeEvent(this.accelToPlayerTimer);
                this.accelToPlayerTimer = null;
            }
            this.lerpDuration = 90;
            this.windingUp = false;
            if (this.volleyGen !== undefined) this.volleyGen++;
            if (this.gen !== undefined) this.gen++;
            this.lerpTimer = 0;
            this.prevPos.set(this.x, this.y);
            this.targetPos.set(this.x, this.y);
        } else {
            if (this.body && this._gravWas !== undefined) {
                this.body.allowGravity = this._gravWas;
            }
            this.lerpDuration = 33;
            if (this.nextShot !== undefined) this.nextShot = now + 1500;
            if (this.nextDrop !== undefined) this.nextDrop = now + 1500;
            if (this.nextAttack !== undefined) this.nextAttack = now + 3000;
            if (this.nextFireball !== undefined) this.nextFireball = now + 1500;
            if (this.nextCharge !== undefined) this.nextCharge = now + 1500;
            this.windingUp = false;
            if (this._accelMin !== undefined) this.accelToPlayer();
        }
    }

    lerpPosition(delta) {
        if (this.dead) return;

        this.lerpTimer += delta;

        const t = Phaser.Math.Clamp(this.lerpTimer / this.lerpDuration, 0, 1);
        const lerpedX = Phaser.Math.Linear(this.prevPos.x, this.targetPos.x, t);
        const lerpedY = Phaser.Math.Linear(this.prevPos.y, this.targetPos.y, t);

        this.x = lerpedX;
        this.y = lerpedY;
    }

    setLerpPosition(x, y) {
        if (x === 0 || y === 0) return;
        this.lerpTimer = 0;
        this.prevPos.set(this.x, this.y);
        this.targetPos.set(x, y);
        // The lerp owns the position now — a physics velocity would
        // fight it (and gravity is off for puppets), so stop the body.
        if (this.body) this.body.setVelocity(0, 0);
    }

    deactivate() {
        if (this._teleRing) {
            this._teleRing.destroy();
            this._teleRing = null;
        }
        this._prevTelegraphing = false;
        this._prevWeakOpen = undefined;
        this._teleGroundY = null;
        // Detach the update listener (registered in constructor) to avoid leaks.
        this.scene?.events.off('update', this.currentSpeed, this);
        if (this.healthBar) {
            this.healthBar.destroy();
            this.healthBar = null;
        }
        if (this.healthBarBg) {
            this.healthBarBg.destroy();
            this.healthBarBg = null;
        }
        this.createdHealthBar = false;
        // A dying boss always unseals its arena — the lock must never
        // outlive the fight (see lockBossArena).
        this.unlockBossArena();
        this.setActive(false);
        this.setVisible(false);
        // Body can already be gone if the pooled member was
        // destroyed with its group (scene teardown race) —
        // deactivate must never throw on the way out.
        this.body?.stop();
        if (this.body) this.body.enable = false;
        this.dead = true;
    }

    activate(x, y, health = 1) {
        this.setActive(true);
        this.setVisible(true);
        this.setPosition(x, y);
        this.setTint();
        this.body.enable = true;

        this.dead = false;
        this.stunned = false;
        this.isPooled = false;
        this.health = health;
        this.maxHealth = health;
        // A re-activated enemy starts a fresh network life: no stale
        // death broadcast, no stale rematch arming, and no lerp from
        // wherever the previous life ended.
        this._netDeathSent = false;
        this._netNoRewardDespawn = false;
        this._rematchArmed = false;
        // Pooled reuse starts un-owned; a module spawn stamps
        // _moduleOwned after activate (puzzlePieces). Also
        // restore any module shield wrapper (Divided Choir)
        // so this life is never gated by a stale closure.
        this._moduleOwned = false;
        if (this._moduleOrigTakeDamage) {
            this.TakeDamage = this._moduleOrigTakeDamage;
            this._moduleOrigTakeDamage = null;
        }
        // Bestiary per-life tracking (Pillar 5): a pooled reuse
        // is a new life — kill not yet counted, no fight clock,
        // no hit taken. The Arena may stamp the fight clock at
        // spawn (standard terms only); world bosses stamp it at
        // the intro card (tryBossIntro).
        this._bestiaryCounted = false;
        this._bestiaryFightStartAt = null;
        this._bestiaryRecordTime = true;
        this._bestiaryTookHit = false;
        this._bestiaryLastHealth = null;
        this.lerpTimer = 0;
        this.prevPos.set(x, y);
        this.targetPos.set(x, y);
        // Pillar 7 edge watches start clean each life: no stale
        // telegraph/weak/aggro edge from the pooled previous
        // life, no cached bomber floor from another spawn point.
        this._prevTelegraphing = false;
        this._prevWeakOpen = undefined;
        this._prevSeesPlayer = false;
        this._teleGroundY = null;
        // Spawn-in ring (non-boss): pooled/wave spawns announce
        // themselves instead of blinking in. Bosses have intro
        // cards; their activate paths skip this.
        if (!/^(boss|miniboss)/.test(this.netType ?? this.name ?? '')) {
            spawnSpawnRing(this.scene, x, y);
        }

        // Re-register the update listener (removed in deactivate()).
        this.scene.events.off('update', this.currentSpeed, this);
        this.scene.events.on('update', this.currentSpeed, this);

        return true;
    }

    playerCollide(player) {
        // Scalar knockback — no Vector2 allocation per hit. Same values
        // as the old normalize-then-scale: a zero-length direction stays
        // (0, 0), matching Phaser's Vector2.normalize guard.
        const dx = player.x - this.x;
        const dy = player.y - this.y;
        const len = Math.sqrt(dx * dx + dy * dy);
        const inv = len > 0 ? 1 / len : 0;
        const k = inv * this.knockPower;

        player.TakeDamage(dx * k, dy * k, this.damage);
    }

    // Body smaller than the sprite, horizontally centred and
    // BOTTOM-aligned to the sprite's opaque bottom edge
    // (contentBottom, in source px; defaults to the frame bottom).
    // Centring the body vertically left sprite feet hanging below
    // the body, so grounded enemies sank into the floor by
    // (frameH - bodyH) * scale / 2 — 117px for the Warden/Sentinel.
    scaleCollision(x, y, contentBottom = this.height) {
        this.body.setSize(x, y); // Smaller than sprite size
        this.body.setOffset(
            (this.width - x) / 2,
            contentBottom - y
        );
    }

    // Hook: clear the hit-flash tint. Enemies with a constant tint set
    // persistentTint (their normal color) and this restores it; enemies
    // whose tint varies (Boss phase colors) override this instead.
    // setTint(undefined) defaults to white (0xffffff) in Phaser, so a
    // plain enemy restores to clear exactly as before.
    restoreTint() {
        this.setTint(this.persistentTint);
    }

    // Shared preUpdate gate for AI-driven enemies (Day 82): dead,
    // stunned, and remote-puppet enemies all skip their AI the same
    // way — the seven subclasses used to repeat the two-line pair
    // `if (this.dead || this.stunned) return;` + `if (this.isRemote)
    // return;`. One predicate, same short-circuit order, same result.
    // (BaseEnemy.preUpdate already returns early on dead, but the
    // subclass keeps running after the super call, so the dead check
    // still belongs here.)
    aiBlocked() {
        return this.dead || this.stunned || this.isRemote;
    }

    // Patrol + face the walk direction (Day 82): patrol() sets flipX
    // itself when grounded, but returns early while airborne — so the
    // explicit flipX line after it is the only thing keeping facing
    // current mid-air (Day 81 finding). The three ground patrollers
    // (Splitter, Swarmer, Spitter) all ran the same two lines; one
    // helper keeps the order and the values identical.
    patrolAndFace(time) {
        this.patrol(time);
        this.flipX = this.direction > 0;
    }

    // Face the current facing direction (World 3 fix, 2026-12-01): the
    // Aegis and the Wisp both called this from preUpdate, but it was
    // never defined on BaseEnemy — the first frame threw
    // "this.faceSpriteDirection is not a function", killed the game
    // loop, and left World 3 stuck at the loader's "100%". Same flip
    // as patrolAndFace's second line; the fliers (Wisp) and the slow
    // turner (Aegis) call it directly instead of patrolling.
    faceSpriteDirection() {
        this.flipX = this.direction > 0;
    }

    currentSpeed(time, delta) {
        // Reuse the scratch vectors (see constructor): same math as before,
        // no per-frame allocation.
        const currentPos = this._speedCur.set(this.x, this.y);
        const deltaPos = this._speedDelta.copy(currentPos).subtract(this.prevPos);
        const dist = deltaPos.length();

        // Only update realSpeed if it actually moved
        if (dist > 0.01) {
            this.realSpeed = dist / (delta / 1000); // pixels per second
            this.prevPos.copy(currentPos);
            this.movementDirection = deltaPos;
        }
    }

    patrol(time) {
        if (this.stunned) return;
        const onGround = this.body.blocked.down || this.body.touching.down;
        if (!onGround) return;

        // Check tile ahead and below to avoid ledge
        const aheadX = this.x + this.direction * 44;
        const tile = this.scene.walls?.getTileAtWorldXY(aheadX, this.y + 64);
        const wallTile = this.scene.walls?.getTileAtWorldXY(aheadX, this.y + 32);

        if (!tile || tile.index === -1 || wallTile || this.body.blocked.left || this.body.blocked.right || this.body.touching.left || this.body.touching.right) {
            if ((time > this.lastJumpTime + this.jumpDelay) && this.seesPlayer && (this.body.blocked.down || this.body.touching.down)) {

                this.setVelocityY(-500)
                this.lastJumpTime = time;
            }
            else if (time > this.lastTurnTime + this.patrolDelay) {
                this.direction *= -1;
                this.lastTurnTime = time;
            }
        }

        this.setVelocityX(this.direction * this.speed);
        this.flipX = this.direction > 0;
    }

    // Hover drift shared by the bomber and the harrier (Day 81): drift
    // toward the nearest live player's x, hold altitude around baseY
    // with a sine bob, and face the player. The spring term keeps the
    // bob from wandering off over a long fight. Both fliers read their
    // own driftSpeed/baseY — the math is identical.
    hoverDrift(time) {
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
        this.flipX = target ? target.x < this.x : false;
    }

    chasePlayer(time) {
        if (this.stunned) return;
        const target = this.nearestPlayer();
        if (!target) return;
        const dx = target.x - this.x;
        const dy = target.y - this.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        // LOS rule: sight starts a chase; recent damage keeps it
        // going around a corner (memory), but walls break sight.
        if ((distance < 450 && Math.abs(dy) < 80 && this.canSeePlayer(target))
            || this.recentlyDamaged) {
            // Player is close and roughly same height
            this.seesPlayer = true;
            this.speed = 200;
            if (this.direction !== Math.sign(dx) && !this.justTurned) {
                this.justTurned = true;
                this.direction = Math.sign(dx);
                this.scene.time.delayedCall(Phaser.Math.Between(500, 1500), () => this.justTurned = false);
            }

        } else {
            this.speed = 60;
            this.seesPlayer = false;
        }
    }

    locoAnims() {
        if (!this.movementDirection) return;
        if (this.movementDirection.x > 0) {
            this.flipX = true;
        } else {
            this.flipX = false;
        }
    }

    accelToPlayer(min, max) {
        // The 1s timer below re-rolls the chase speed, but it calls this
        // method with no arguments — so the range has to be remembered here.
        // Before this, Between(undefined, undefined) was NaN after the first
        // timer fire, and preUpdate's `if (this.accelToPlayerSpeed)` gate
        // went falsy: bats and sunmen stopped homing ~1s after spawning.
        if (min !== undefined) {
            this._accelMin = min;
            this._accelMax = max;
        }
        if (!this.accelToPlayerTimer) {
            this.accelToPlayerTimer = this.scene.time.addEvent({
                delay: 1000,
                loop: true,
                callback: () => this.accelToPlayer()
            })
        }
        this.accelToPlayerSpeed = Phaser.Math.Between(this._accelMin, this._accelMax);
    }

    // Homing start shared by Bat/SunMan init(): only local enemies
    // chase — puppets are driven by the host, so their homing timer
    // never starts (and init() runs after setRemote, so the flag is
    // already correct when this is called).
    startHoming(min, max) {
        if (!this.isRemote) this.accelToPlayer(min, max);
    }

    // Distance to the nearest live player (see nearestPlayer) —
    // Infinity when nobody is around, so range gates (`< range`,
    // `> range`) stay false/true respectively instead of comparing
    // against undefined.
    distanceToPlayer() {
        const target = this.nearestPlayer();
        if (!target) return Infinity;

        const dx = target.x - this.x;
        const dy = target.y - this.y;

        return Math.sqrt(dx * dx + dy * dy); // Euclidean distance
    }

    // Clear sight to a player (default: nearest live) under the
    // LOS rule in combatFeel.js — solid `walls` tiles block, lava
    // and energy slabs do not. Attack initiation gates on this;
    // bosses are exempt (telegraphed arena constructs).
    canSeePlayer(target = this.nearestPlayer()) {
        if (!target) return false;
        return hasLineOfSight(this.scene, this.x, this.y, target.x, target.y);
    }

    // Nearest live player in this scene, for host-side AI targeting
    // (aim, facing, chase, range gates): the local player plus every
    // same-scene ghost player, by live position. Ghost x/y is the
    // lerped synced position from NetworkManager.otherPlayers — good
    // enough to aim at. A dead player is skipped (local `alive`,
    // ghost `health` 0): without that the AI camps a corpse at the
    // death spot while the other player is alive and fighting. Solo
    // play: just the local player. Returns a {x, y} (the Player or a
    // GhostPlayer) or null. No allocation: the ghost loop is a plain
    // for-in over a handful of entries.
    nearestPlayer() {
        let best = null;
        let bestD2 = Infinity;
        this.forEachLivePlayer((p) => {
            const dx = p.x - this.x;
            const dy = p.y - this.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < bestD2) { bestD2 = d2; best = p; }
        });
        return best;
    }

    // Visit every live player in this scene — the local player plus
    // each same-scene ghost — for host-side AI targeting (see
    // nearestPlayer / anyPlayerIn). One loop, same filters both used
    // to repeat: the local player counts unless dead (alive ===
    // false), a ghost counts only when its broadcast scene matches
    // this scene and its health is unknown or above 0. No allocation:
    // a plain for-in over a handful of entries, same as before.
    forEachLivePlayer(fn) {
        const local = this.player;
        if (local && local.alive !== false) fn(local);
        const others = this.scene?.network?.otherPlayers;
        if (!others) return;
        const key = this.scene?.scene?.key;
        for (const id in others) {
            const g = others[id];
            if (!g || g.myData?.scene !== key) continue;
            if (g.health !== undefined && g.health <= 0) continue;
            fn(g);
        }
    }

    // True when any live player in this scene (local or same-scene
    // ghost) is horizontally inside [x0, x1] and vertically inside
    // [y0, y1] (unbounded by default). Host-side AI uses it for arena
    // gates so a fight starts for whoever walks in, not just the
    // host's player (see Boss2.tickAttacks). Boss3 passes a Y band:
    // its arena tops a tower whose climb passes through the arena's
    // X span far below it, so X alone would start the fight (and seal
    // the door) from outside the room.
    anyPlayerIn(x0, x1, y0 = -Infinity, y1 = Infinity) {
        let found = false;
        this.forEachLivePlayer((p) => {
            if (p.x > x0 && p.x < x1 && p.y >= y0 && p.y <= y1) found = true;
        });
        return found;
    }

    // Boss rematch trigger: after a boss dies, watch for the player
    // leaving the arena (>900px away) and coming back (<600px), then
    // re-spawn the boss in hard mode via spawnFn. A 10s grace after
    // death keeps the trigger from firing while the player is still
    // collecting first-kill loot. The check lives on the scene clock,
    // so it dies with the scene on level exit — no cross-scene leaks —
    // and removes itself once fired. _rematchArmed (reset in
    // activate()) keeps a death + a host handoff from arming it twice.
    armRematchTrigger(x, y, spawnFn) {
        if (this._rematchArmed) return;
        this._rematchArmed = true;
        const scene = this.scene;
        if (!scene) return;
        const readyAt = scene.time.now + 10000;
        let armed = false;
        const check = scene.time.addEvent({
            delay: 500,
            loop: true,
            callback: () => {
                const p = scene.player;
                if (!p) return;
                const dx = p.x - x, dy = p.y - y;
                const d = Math.sqrt(dx * dx + dy * dy);
                if (!armed) {
                    if (d > 900 && scene.time.now >= readyAt) armed = true;
                    return;
                }
                if (d < 600) {
                    scene.time.removeEvent(check);
                    spawnFn();
                }
            },
        });
        scene.events.once('shutdown', () => scene.time.removeEvent(check));
    }

    // ---- Boss intro (shared by the three bosses) ----
    // A quick name card + an optional arena lock, so a boss fight feels
    // like an event instead of another enemy walking in. The card is
    // NON-blocking: it never freezes input or plays a cutscene — the
    // player can move and attack through it, so a phone player is
    // fighting within ~2s of it appearing. The lock (if any) is a set of
    // invisible static barriers over the arena's exits while the fight is
    // live; die()/deactivate() always remove them, so a lock can never
    // outlive its boss.
    //
    // tryBossIntro is called from a boss's preUpdate with the boss's own
    // trigger test (`inside`) — each boss knows its room; the helper only
    // owns the once-per-life gate and the card/lock themselves. Lock
    // rects are world-px {x, y, w, h}, derived by the caller from its
    // arena bounds so they track the tilemap.

    // Once per life: show the card and seal the exits. No-ops until the
    // player is inside the fight.
    // Bestiary fight tracking (Pillar 5): while a boss fight
    // clock runs, sample the LOCAL player's health each frame;
    // any drop marks the fight as hit (heals cannot un-mark
    // it). Runs on host and guest alike (preUpdate), so a
    // guest's no-hit badge judges their own player. Player.js
    // untouched — this is an observer, like the Arena
    // breakdown's damage wrapper.
    sampleBestiaryFight() {
        if (this._bestiaryFightStartAt == null) return;
        const hp = this.scene?.player?.health;
        if (!Number.isFinite(hp)) return;
        if (this._bestiaryLastHealth != null
            && hp < this._bestiaryLastHealth) {
            this._bestiaryTookHit = true;
        }
        this._bestiaryLastHealth = hp;
    }

    // Telegraph ground ring (Pillar 5 readability): a pulsing
    // ring under a winding-up non-boss enemy, so in a mixed
    // room the eye can pick WHO is about to attack even when
    // the yellow body flash is small on a phone or hidden
    // behind another enemy. Guests see it too — the wire syncs
    // the telegraph state (NetworkManager 'tele') and the
    // puppet's windingUp drives the same ring. Visual only:
    // no body, no damage, no AI change. Bosses are excluded —
    // their constructs are the telegraph.
    //
    // Pillar 7 extends the same per-frame pass (one Graphics
    // object, redrawn only while something shows):
    //   * classic danger shapes (aim line / charge lane / dive
    //     line / drop line) from drawClassicTelegraph,
    //   * the persistent frontal-shield arc (Aegis/Charger),
    //   * the gold weak ring while a Wisp is solid,
    //   * rising-edge cues: windup tick at telegraph start,
    //     weak-point ping when shieldDown/solid flips open,
    //     aggro "!" when a chaser locks on. shieldDown, solid,
    //     windingUp and direction all sync to guests, so the
    //     puppet edges fire on the guest too; seesPlayer is
    //     host AI state, so the aggro pop is host/solo only.
    // Cues only sound on screen (camera worldView + margin) so
    // a packed off-screen room never ticks/pings at the player.
    updateTelegraphRing(time) {
        const type = this.netType ?? this.name;
        const isBossType = /^(boss|miniboss)/.test(type ?? '');
        const telegraphing = this.active && !this.dead
            && !isBossType && isTelegraphing(this);

        // --- rising-edge watches (visual/audio only) ---
        if (this.active && !this.dead) {
            const onScreen = this.isOnScreen();
            if (telegraphing && !this._prevTelegraphing) {
                // Bomber drop line needs the floor once per
                // windup, not a per-frame tile scan. Host has
                // groundTop from its marker; guests scan here.
                if (type === 'bomber') {
                    this._teleGroundY = this.groundTop
                        ?? this.scanGroundBelow();
                }
                if (onScreen) playCombatCue(this.scene, 'windupTick');
            }
            // Weak-point window opened. boss12b (Decoy troupe
            // bodies) is excluded: their shieldDown means
            // "live", not vulnerable. First frame of a life
            // (prev undefined) never pings — spawn state is
            // not a window opening.
            const weakOpen = (this.shieldDown === true && type !== 'boss12b')
                || (type === 'wisp' && this.solid === true);
            if (weakOpen && this._prevWeakOpen === false && onScreen) {
                onWeakPointOpen(this);
            }
            this._prevWeakOpen = weakOpen;
            if (this.seesPlayer && !this._prevSeesPlayer && !this.isRemote) {
                spawnAggroPop(this);
            }
            this._prevSeesPlayer = !!this.seesPlayer;
        }
        this._prevTelegraphing = telegraphing;

        const shieldArc = this.active && !this.dead && !isBossType
            && (type === 'aegis'
                || (type === 'charger' && !this.shieldDown));
        const weakRing = this.active && !this.dead
            && type === 'wisp' && this.solid === true;
        if (!telegraphing && !shieldArc && !weakRing) {
            if (this._teleRing?.visible) this._teleRing.setVisible(false);
            return;
        }
        if (!this._teleRing) {
            this._teleRing = this.scene.add.graphics().setDepth(845);
        }
        const g = this._teleRing;
        g.clear();
        if (telegraphing) {
            const r = Math.max(30, (this.displayWidth || 48) * 0.62);
            const pulse = 1 + Math.sin(time / 70) * 0.12;
            const feetY = this.y + (this.displayHeight || 48) / 2 - 4;
            g.lineStyle(4, 0xfff176, 0.95);
            g.strokeEllipse(this.x, feetY, r * 2 * pulse, r * 0.62 * pulse);
            g.lineStyle(2, 0xffffff, 0.8);
            g.strokeEllipse(this.x, feetY, r * 1.55 * pulse, r * 0.48 * pulse);
            drawClassicTelegraph(g, this, time);
        }
        if (shieldArc) drawShieldArc(g, this, time);
        if (weakRing) drawWeakRing(g, this, time);
        g.setVisible(true);
    }

    // Camera-view test with a margin, for cue audibility.
    isOnScreen(margin = 120) {
        const view = this.scene?.cameras?.main?.worldView;
        if (!view) return true;
        return this.x > view.x - margin && this.x < view.right + margin
            && this.y > view.y - margin && this.y < view.bottom + margin;
    }

    // Floor top below this enemy (bomber drop line, guest side):
    // same walls scan the bomber's marker uses, run once per
    // windup. Null when no floor within 900px (over a pit) —
    // the line then falls back to a fixed drop length.
    scanGroundBelow() {
        const walls = this.scene?.walls;
        if (!walls) return null;
        for (let py = this.y; py < this.y + 900; py += 8) {
            const tile = walls.getTileAtWorldXY(this.x, py);
            if (tile && tile.index !== -1) return tile.pixelY;
        }
        return null;
    }

    tryBossIntro(name, subtitle, inside, lockRects = []) {
        if (this.introShown || this.dead || !this.active || !inside) return;
        this.introShown = true;
        // World-boss fastest/no-hit clock starts at the intro
        // (first entry into the arena). The Arena stamps its
        // own spawn clock first, so this never overwrites it.
        if (this._bestiaryFightStartAt == null) {
            this._bestiaryFightStartAt = performance.now();
            this._bestiaryLastHealth = this.scene?.player?.health ?? null;
        }
        this.showBossNameCard(name, subtitle);
        if (lockRects.length) this.lockBossArena(lockRects);
    }

    showBossNameCard(name, subtitle) {
        const scene = this.scene;
        if (!scene) return;
        const cx = scene.scale.width / 2;
        const cy = scene.scale.height * 0.3;
        // 32px name fits a 360px phone viewport (longest name, 'FLOWLINE
        // GUARDIAN', is ~310px at this size); subtitle smaller.
        const nameText = scene.add.text(cx, cy, name, {
            fontSize: '32px',
            color: '#ffffff',
            fontStyle: 'bold',
            stroke: '#000000',
            strokeThickness: 8,
        }).setOrigin(0.5).setScrollFactor(0).setDepth(2000);
        const subText = scene.add.text(cx, cy + 44, subtitle, {
            fontSize: '18px',
            color: '#ffcc66',
            fontStyle: 'bold',
            stroke: '#000000',
            strokeThickness: 5,
        }).setOrigin(0.5).setScrollFactor(0).setDepth(2000);
        // Fade out after a beat. If the scene restarts mid-fade (player
        // death), the texts die with it — no leak, no stale card on the
        // next life.
        scene.tweens.add({
            targets: [nameText, subText],
            alpha: 0,
            delay: 1400,
            duration: 600,
            onComplete: () => { nameText.destroy(); subText.destroy(); },
        });
    }

    // Seal the arena exits with visible energy walls: static barrier
    // zones (solid from the first frame, so the rise animation can
    // never be slipped through) plus a rising energy-barrier visual
    // over the exact same rect — nothing that blocks the player is
    // invisible. Only colliders with the player — bullets, the boss,
    // and pickups pass through untouched. Callers place the rects so
    // the player is never inside one when it appears (trigger a step
    // inside the room, barrier at the exit behind them).
    lockBossArena(rects) {
        const scene = this.scene;
        if (!scene || !scene.player || this._arenaLockZones) return;
        this._arenaLockZones = [];
        this._arenaLockColliders = [];
        this._arenaLockVisuals = [];
        const color = this.arenaWallColor ?? 0xff3355;
        BaseEnemy.ensureArenaWallTexture(scene);
        for (const r of rects) {
            const zone = scene.add.zone(r.x + r.w / 2, r.y + r.h / 2, r.w, r.h);
            scene.physics.add.existing(zone, true); // static body
            const col = scene.physics.add.collider(scene.player, zone);
            this._arenaLockZones.push(zone);
            this._arenaLockColliders.push(col);
            // Energy wall visual, anchored at the rect's base so it
            // rises/slams up into place over the solid zone.
            const wall = scene.add.tileSprite(
                r.x + r.w / 2, r.y + r.h, r.w, r.h, 'arenaWallEnergy');
            wall.setOrigin(0.5, 1).setTint(color).setAlpha(0.85)
                .setDepth(850);
            wall.scaleY = 0.02;
            scene.tweens.add({
                targets: wall, scaleY: 1, duration: 320,
                ease: 'Cubic.easeOut',
                onComplete: () => {
                    if (!wall.active) return;
                    scene.tweens.add({
                        targets: wall, alpha: 0.6, duration: 700,
                        yoyo: true, repeat: -1, ease: 'Sine.easeInOut',
                    });
                },
            });
            this._arenaLockVisuals.push(wall);
        }
        scene.cameras.main.shake(180, 0.004);
        playSound(scene, 'energysound', { detune: -600, volume: 0.8 });
    }

    // One shared 64x64 energy-barrier tile (diagonal stripes + bright
    // core), generated once per game — tinted per boss at lock time.
    static ensureArenaWallTexture(scene) {
        if (scene.textures.exists('arenaWallEnergy')) return;
        const g = scene.make.graphics({ x: 0, y: 0 }, false);
        g.fillStyle(0xffffff, 0.35);
        g.fillRect(0, 0, 64, 64);
        g.lineStyle(6, 0xffffff, 0.9);
        for (let i = -64; i < 128; i += 24) {
            g.lineBetween(i, 64, i + 64, 0);
        }
        g.lineStyle(3, 0xffffff, 1);
        g.strokeRect(1, 1, 62, 62);
        g.generateTexture('arenaWallEnergy', 64, 64);
        g.destroy();
    }

    unlockBossArena() {
        for (const c of this._arenaLockColliders ?? []) c?.destroy();
        for (const z of this._arenaLockZones ?? []) z?.destroy();
        this._arenaLockZones = null;
        this._arenaLockColliders = null;
        // Walls drop with a quick sink/fade; collision is already gone
        // above, so the animation never blocks the player.
        const visuals = this._arenaLockVisuals ?? [];
        this._arenaLockVisuals = null;
        const scene = this.scene;
        if (visuals.length && scene?.sys?.isActive()) {
            playSound(scene, 'energysound', { detune: 400, volume: 0.4 });
            for (const wall of visuals) {
                scene.tweens.killTweensOf(wall);
                scene.tweens.add({
                    targets: wall, scaleY: 0.02, alpha: 0, duration: 300,
                    ease: 'Cubic.easeIn',
                    onComplete: () => wall.destroy(),
                });
            }
        } else {
            for (const wall of visuals) wall?.destroy();
        }
    }

    // Nudge a loot drop point out of solid geometry. Probes the walls layer
    // (stone) and the walls2 layer (lava, fire damage) with the same
    // getTileAtWorldXY pattern used in snapToGround, walking the point up —
    // then sideways — until it sits in free air. Falls back to the
    // unnudged point: a pickup inside geometry is still better than no loot.
    // Shared by both bosses' first-kill loot (was Boss-only).
    nudgeDropPoint(x, y) {
        const walls = this.scene.walls;
        const lava = this.scene.walls2;
        if (!walls && !lava) return { x, y };
        const blocked = (px, py) => {
            if (walls) {
                const wt = walls.getTileAtWorldXY(px, py);
                if (wt && wt.index !== -1) return true;
            }
            if (lava) {
                const lt = lava.getTileAtWorldXY(px, py);
                if (lt && lt.index !== -1) return true;
            }
            return false;
        };
        if (!blocked(x, y)) return { x, y };
        // Walk upward in 32px steps — the drops are airborne pickups.
        let nx = x, ny = y;
        for (let i = 0; i < 12 && blocked(nx, ny); i++) ny -= 32;
        if (!blocked(nx, ny)) return { x: nx, y: ny };
        // Then sweep sideways at the original height.
        for (const dx of [64, -64, 128, -128, 192, -192]) {
            nx = x + dx;
            ny = y;
            if (!blocked(nx, ny)) return { x: nx, y: ny };
        }
        return { x, y };
    }

    // ---- Boss bounty, first-kill loot, and rematch (shared by the three bosses) ----
    // Boss, Boss2, and Miniboss all die the same way: a money bounty, a
    // one-time first-kill loot drop, and a hard-mode rematch trigger. The
    // only per-boss differences are the flag names, the first-kill amount,
    // the shard ids, the card type, and the respawn call — those arrive as
    // arguments, so the logic lives here once instead of three times.

    // Boss bounty: the full firstKillAmount only on the first kill of the
    // save (a one-time flag); a hard-mode rematch pays 100; any other
    // repeat kill pays a 50-money consolation. The flag is set before
    // player.updateMoney, and updateMoney calls GameManager.save(), so the
    // flag persists with the payout.
    payBossBounty(player, rewardFlag, firstKillAmount) {
        // Boss Arena practice/rush: no bounty, card, relic or flag
        // — the scene owns the reward policy (see BossArena.js).
        if (this.scene.bossArena) return;
        const reward = this.rematch ? 100 : (GameManager.flags[rewardFlag] ? 50 : firstKillAmount);
        // World-boss relic (relics.js): grant BEFORE the flag flips
        // — ownership is flag-derived, so after the flip the grant
        // would read as already-owned and skip the toast/auto-equip.
        // Editor play-test grants nothing, like the flag itself.
        const relic = this.scene.editorPlaytest ? null : grantRelicForFlag(rewardFlag);
        // Editor play-test: don't burn the one-time first-kill flag.
        if (!this.scene.editorPlaytest) GameManager.flags[rewardFlag] = true;
        player.updateMoney(reward);
        this.dropBossCard();
        if (relic) this.showRelicToast(relic);
    }

    // First-kill relic banner, same floating-label shape as Second
    // Wind. Tells the player where to manage it (pause > LOADOUT).
    showRelicToast(relic) {
        const label = this.scene.add.text(this.x, this.y - 120,
            `◆ RELIC: ${relic.name}\n${relic.desc} — pause menu > LOADOUT`, {
                fontSize: '24px', color: '#ffd76a', fontStyle: 'bold',
                align: 'center', stroke: '#000000', strokeThickness: 5,
            }).setOrigin(.5).setDepth(50);
        this.scene.tweens.add({
            targets: label, alpha: 0, y: this.y - 190,
            delay: 2600, duration: 800,
            onComplete: () => label.destroy(),
        });
    }

    // Random card on every boss kill (B7), per-client local drop so
    // each player gets their own. In addition to first-kill loot.
    dropBossCard() {
        const sm = this.scene.spawnManager;
        if (!sm) return;
        const p = this.nudgeDropPoint(this.x, this.y - 100);
        sm.spawnCard(p.x, p.y, null, rollBossCard(this.rematch));
    }

    // First-kill loot: two persistent shards plus one weapon card, dropped
    // near the arena. The shard ids are boss-specific so they persist via
    // GameManager.collectedItems without polluting the level's ◆ n/12
    // counter (each level counts only its own id prefix). Drop points are
    // nudged out of walls/lava via nudgeDropPoint above.
    //
    // The flag is set and saved only AFTER the spawns succeed: if the
    // spawnManager is missing, the flag stays unset and the loot is retried
    // on the next kill instead of being lost forever with a burned flag.
    dropFirstKillLoot(lootFlag, shardId1, shardId2, cardType) {
        if (this.scene.bossArena) return; // arena: no loot (above)
        // Editor play-test: loot still drops in-map, but the flag
        // below isn't set, so the real first kill still pays it.
        if (!this.scene.editorPlaytest && GameManager.flags[lootFlag]) return;
        const sm = this.scene.spawnManager;
        if (!sm) return;
        const mkShardObj = (id) => ({ properties: [{ name: 'id', type: 'string', value: id }] });
        // Clamp drops inside the arena: a boss dying against its west
        // wall dropped w3boss-1 at x-90, outside the wall in open air
        // where nudgeDropPoint (which only escapes solid tiles) left
        // it unreachable.
        const clampX = (x) => (this.arenaLeft && this.arenaRight)
            ? Math.max(this.arenaLeft + 48, Math.min(this.arenaRight - 48, x))
            : x;
        const p1 = this.nudgeDropPoint(clampX(this.x - 90), this.y - 60);
        const p2 = this.nudgeDropPoint(clampX(this.x + 90), this.y - 60);
        const p3 = this.nudgeDropPoint(clampX(this.x), this.y - 100);
        sm.spawnShard(p1.x, p1.y, mkShardObj(shardId1));
        sm.spawnShard(p2.x, p2.y, mkShardObj(shardId2));
        sm.spawnCard(p3.x, p3.y, {
            properties: [{ name: 'type', type: 'string', value: cardType }],
        });
        if (!this.scene.editorPlaytest) {
            GameManager.flags[lootFlag] = true;
            GameManager.save();
        }
    }

    // Rematch: leaving the arena and coming back re-spawns the boss in hard
    // mode (see armRematchTrigger). First-kill loot is flag-guarded, so a
    // rematch can never pay it twice. Host-only: a non-host's puppet death
    // must never re-spawn the boss locally — if that client later becomes
    // host, onHostChanged re-arms it.
    armBossRematch(spawnFn) {
        // Arena scene sequences its own spawns; no rematch trigger.
        if (this.scene.bossArena) return;
        // Module-owned bosses (spawnCoopModule): the module
        // owns retry/respawn — a rematch trigger would
        // respawn the boss outside the module's lock/state.
        if (this._moduleOwned
            || (typeof this.netId === 'string'
                && this.netId.startsWith('module:'))) return;
        if (this.scene.network?.isHost() !== false) {
            this.armRematchTrigger(this.homeX, this.homeY, spawnFn);
        }
    }

    // ---- Boss plumbing (shared by the three bosses) ----
    // The Flowline Guardian, the Iron Warden, and the Bombardier all run
    // the same three activate/preUpdate chores — only the bar label
    // differs, so it rides on bossBarLabel (set in each boss's
    // constructor, next to this.name).

    // Show the big HP bar only while a live player is within ~900px of
    // the boss. Guarded by barVisible so show/hide aren't called every
    // frame (showBossBar rebuilds the bar objects). showBossBar is
    // nearest-wins and reports whether this boss owns the bar now; retry
    // while close so a boss that lost the bar to a nearer one retakes it
    // when that fight ends or moves away.
    updateBossBarVisibility() {
        const ui = this.scene.player?.playerUI;
        if (!ui) return;
        const close = this.player && this.distanceToPlayer() < 900;
        if (close && (!this.barVisible || ui._boss !== this)) {
            this.barVisible = ui.showBossBar(this, this.bossBarLabel);
        } else if (!close && this.barVisible) {
            ui.hideBossBar(this);
            this.barVisible = false;
        }
    }

    // Home position: the first spawn point. Rematches always respawn and
    // center here — a boss used to respawn where it died, drifting a
    // little further from its arena every rematch.
    setHomePosition(x, y) {
        if (this.homeX === undefined) { this.homeX = x; this.homeY = y; }
    }

    // Rematch (hard mode) banner: a floating 'REMATCH' that fades after
    // a beat. Same text, size, color, and timing in all three fights.
    showRematchLabel(x, y) {
        const label = this.scene.add.text(x, y - 130, 'REMATCH', {
            fontSize: '28px',
            color: '#ff5555',
            fontStyle: 'bold',
            stroke: '#000000',
            strokeThickness: 5,
        }).setOrigin(.5);
        this.scene.tweens.add({
            targets: label,
            alpha: 0,
            delay: 1500,
            duration: 600,
            onComplete: () => label.destroy(),
        });
    }
}