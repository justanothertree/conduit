// trainingDummy.js — the Boss Arena lobby training dummy: a
// visible, labelled, immovable target for live-testing weapons,
// synergies, and relics against the DPS meter (dpsMeter.js).
//
// Design constraints (all deliberate):
//   * It IS a BaseEnemy so every weapon path reaches it the
//     same way it reaches a boss — melee rays and aura zaps
//     iterate scene.attackableGroups, projectiles overlap the
//     weapon group, and BaseEnemy.TakeDamage runs the synergy /
//     relic proc engine (notifyWeaponHit), the Voltaic Coil
//     anchor pulse, and the wave-perk crit roll. Testing a
//     loadout on the dummy therefore exercises the real code,
//     not a parallel fake.
//   * It is NOT spawned through SpawnManager: no netId, no
//     netEnemies entry, no bestiary die hook, no enemy sync.
//     Each client builds its own in BossArena.create(), so it
//     is local-only by construction — a guest's hits never
//     route to the host (isRemote stays false and TakeDamage
//     never calls routeHitToHost), the host's dummy is
//     unaffected by guests, and nothing about it goes on the
//     wire. Weapon attack visuals still broadcast as usual;
//     only the dummy itself is silent.
//   * Nothing persistent can come out of hitting it: HP is
//     effectively infinite and refills, die() is a no-op (no
//     money, no 'die' emit, no deactivate), the name is not a
//     boss name (no Lifesteal), and BossArena only arms it
//     while no run/guestRun is live (scene.dummyLive), so a
//     mid-run detour to the lobby cannot farm synergy heals /
//     cooldown refunds or touch hits-landed, PBs, medals, or
//     milestones.
//   * It never blocks or hurts the player: no player collider
//     or overlap is registered for its group, damage is 0, and
//     playerCollide is a no-op even if a future group wiring
//     adds the overlap. The player walks straight through it;
//     the sprite + label are exactly where the hitbox is.
//   * Numbers are PROVISIONAL (flagged for Evan): HP pool,
//     body size, and meter presentation may all change after
//     a playtest. Player movement/physics are untouched.

import BaseEnemy from "./_baseEnemy.js";
import {
    createDpsMeter, recordDummyHit, resetDpsMeter, dpsSnapshot,
} from "./dpsMeter.js";

// Effectively infinite; refilled long before it could empty
// (see TakeDamage), so applyDamage's death branch is
// unreachable in practice and die() below is only a safeguard.
export const DUMMY_HP = 1000000;
export const DUMMY_TEXTURE = 'trainingDummy';

// Generated art, same pattern as weaponTextures.js / the boss
// textures: drawn once with Graphics, no new asset files. A
// straw dummy on a post — crossbar arms, sack head, painted
// target rings on the torso — so it reads as a practice target
// at phone size and never as an enemy.
export function ensureDummyTexture(scene) {
    if (!scene?.textures || !scene?.add) return;
    if (scene.textures.exists(DUMMY_TEXTURE)) return;
    const g = scene.add.graphics();
    const cx = 36;
    // Post + base.
    g.fillStyle(0x78350f, 1);
    g.fillRect(cx - 4, 30, 8, 70);
    g.fillRect(cx - 20, 98, 40, 6);
    // Crossbar arms with straw hands.
    g.fillRect(4, 34, 64, 7);
    g.fillStyle(0xfbbf24, 1);
    g.fillTriangle(0, 30, 10, 30, 5, 46);
    g.fillTriangle(62, 30, 72, 30, 67, 46);
    // Straw torso.
    g.fillStyle(0xd97706, 1);
    g.fillRect(cx - 17, 30, 34, 52);
    g.fillStyle(0xf59e0b, 1);
    g.fillRect(cx - 17, 30, 10, 52);
    g.fillRect(cx + 7, 30, 10, 52);
    // Belt.
    g.fillStyle(0x92400e, 1);
    g.fillRect(cx - 17, 74, 34, 7);
    // Target rings.
    g.fillStyle(0xffffff, 1);
    g.fillCircle(cx, 52, 14);
    g.fillStyle(0xdc2626, 1);
    g.fillCircle(cx, 52, 10);
    g.fillStyle(0xffffff, 1);
    g.fillCircle(cx, 52, 6);
    g.fillStyle(0xdc2626, 1);
    g.fillCircle(cx, 52, 3);
    // Sack head with stitched face.
    g.fillStyle(0xfde68a, 1);
    g.fillCircle(cx, 16, 14);
    g.fillStyle(0x92400e, 1);
    g.fillCircle(cx - 5, 13, 2);
    g.fillCircle(cx + 5, 13, 2);
    g.fillRect(cx - 6, 21, 12, 2);
    g.generateTexture(DUMMY_TEXTURE, 72, 104);
    g.destroy();
}

export default class TrainingDummy extends BaseEnemy {
    constructor(scene, x, y) {
        ensureDummyTexture(scene);
        super(scene, x, y, DUMMY_TEXTURE, DUMMY_HP);
        this.name = 'trainingDummy';
        this.netType = null;
        this.netId = null;
        this.isRemote = false;
        this.dead = false;
        this.alive = true;
        this.damage = 0; // contact damage: none, ever
        this.speed = 0;
        this.homeX = x;
        this.homeY = y;
        this.meter = createDpsMeter();
        this.setDepth(9); // behind the player (10), above tiles
        // Label sits above the head, in world space, so it is
        // readable before the player ever opens a menu. The
        // display list destroys it with the scene.
        this.label = scene.add.text(x, y - 74, 'TRAINING DUMMY', {
            fontSize: '17px', color: '#ffd76a', fontStyle: 'bold',
            stroke: '#000000', strokeThickness: 4,
        }).setOrigin(0.5).setDepth(11);
        this.subLabel = scene.add.text(x, y - 54,
            'hit me · DPS meter · no rewards', {
            fontSize: '13px', color: '#ffffff',
            stroke: '#000000', strokeThickness: 3,
        }).setOrigin(0.5).setDepth(11);
    }

    // Called by BossArena after Group.add creates the body
    // (the pooled-enemy pattern: the constructor has no body
    // yet). Body matches the visible torso/post, bottom-aligned
    // to the base so the feet sit on the lobby floor.
    init() {
        this.scaleCollision(48, 96, 104);
        if (this.body) {
            this.body.allowGravity = false;
            this.body.immovable = true;
            // Truly fixed: knockback/stun velocities from
            // applyDamage never integrate. Overlap checks
            // (projectiles) and getBounds (melee rays) are
            // unaffected by moves=false.
            this.body.moves = false;
        }
        this.setVelocity(0, 0);
        return this;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        // Belt and braces with body.moves=false: a hit flash
        // tint restores via BaseEnemy's timers, but position,
        // velocity, and stun state are pinned every frame so
        // the dummy can never drift, fall, or stay stunned.
        if (this.x !== this.homeX || this.y !== this.homeY) {
            this.setPosition(this.homeX, this.homeY);
        }
        this.stunned = false;
        if (this.body?.velocity?.x || this.body?.velocity?.y) {
            this.setVelocity(0, 0);
        }
    }

    // No health bar: the pool is infinite and the DPS HUD is
    // the readout. (BaseEnemy.TakeDamage calls createHealthBar
    // on first hit; updateHealthBar runs per frame.)
    createHealthBar() {
        this.createdHealthBar = true;
    }

    updateHealthBar() { }

    // Never pays, never emits, never deactivates. Unreachable
    // while the refill below runs; kept so no future HP change
    // can turn the dummy into a money/bestiary source.
    die() {
        this.health = this.maxHealth;
        this.dead = false;
        this.alive = true;
    }

    // Contact is harmless even if a future wiring overlaps the
    // player with this group (BossArena registers none).
    playerCollide() { }

    resetMeter() {
        resetDpsMeter(this.meter);
    }

    dps(now = this.scene?.time?.now ?? 0) {
        return dpsSnapshot(this.meter, now);
    }

    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        // Armed only in the lobby between runs (BossArena sets
        // scene.dummyLive from run/guestRun each frame). While
        // a fight is live the dummy is inert scenery: hits
        // return false, so no synergy heal/refund farming, no
        // hits-landed, nothing.
        if (this.scene?.dummyLive === false) return false;
        const healthBefore = this.health;
        // Crit signal: the wave-perk crit is the only crit in
        // the game and onCritHit counts it on the scene stats
        // (combatFeel.js). Diffing around the super call counts
        // exactly the crit this hit rolled, if any.
        const critsBefore = this.scene?._combatFeelStats?.crits ?? 0;
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (!ok) return ok;
        // Actual damage dealt, post crit/perk multipliers —
        // measured, not the incoming number, so the meter
        // shows what a boss would have taken.
        const dealt = Math.max(0, healthBefore - this.health);
        const crit = (this.scene?._combatFeelStats?.crits ?? 0)
            > critsBefore;
        recordDummyHit(this.meter, {
            damage: dealt,
            source,
            crit,
            now: this.scene?.time?.now ?? 0,
        });
        // Refill long before empty; the meter already recorded
        // the delta, so the refill is invisible to the readout.
        if (this.health < this.maxHealth / 2) {
            this.health = this.maxHealth;
        }
        this.dead = false;
        this.alive = true;
        return ok;
    }
}
