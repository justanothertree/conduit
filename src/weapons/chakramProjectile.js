import { playHitSound, playSound } from "../things/soundUtils.js";
import { changeCollision } from "../myFunctions.js";
import WeaponProjectile from "./_baseWeaponProjectile.js";
import { spawnHitSpark, spawnWallSpark } from "../things/combatFeel.js";
import { ensureWeaponTextures } from "./weaponTextures.js";

// Returning Chakram projectile (Pillar 1): thrown in a curving
// arc, bounces off walls, then steers back to the thrower and
// hits again on the return pass. Spacing is the skill: stand so
// the outbound arc and the return line both cross the pack.
//
// Provisional numbers (Yaya/Evan to tune): 640px/s out, curve
// 1.1 rad/s, outbound 430ms (~275px of arc), return 720px/s,
// 5 base damage per pass. Two clean passes on one target over
// the ~0.9s round trip is ~11 DPS before scaling; multi-target
// lines are where it beats the shurikan's chain.
//
// Wall rule: bounce (like the shurikan, its identity) with a
// spark, capped — after the bounce cap it turns for home instead
// of rattling in a corner. It never passes through a wall:
// tile collision + customBounce, same as ShurikanProjectile.
const OUT_SPEED = 640;
const RETURN_SPEED = 720;
const CURVE_RAD_S = 1.1;
const OUTBOUND_MS = 430;
const LIFE_MS = 2600;

export default class ChakramProjectile extends WeaponProjectile {
    constructor(scene, x, y, player, weapon, opts = {}) {
        ensureWeaponTextures(scene);
        super(scene, x, y, 'chakram', player, weapon);
        this.baseDamage = opts.damage ?? 5;
        this.maxBounces = opts.maxBounces ?? 2;
        this.returnDamageMult = opts.returnDamageMult ?? 1;
        this.visualOnly = !!opts.visualOnly;
        this.destroyOnHit = false;
        this.hitSoundId = 'clinksound';
        this.phase = 'out'; // out -> return -> caught
        this.bounces = 0;
        // Curve side: bend toward the aim's left/right by throw
        // direction sign so the arc always sweeps across the
        // thrower's front instead of into the floor behind them.
        this.curveSign = opts.curveSign ?? 1;
        this._bornAt = scene.time.now;
        changeCollision(this, this.width / 1.7, this.height / 1.7);
        this.setBounce(0.9);
        this.allowGravity = false;
        this.setScale(0.85);
        scene.tweens.add({
            targets: this, angle: 360, duration: 260,
            repeat: -1, ease: 'Linear',
        });
        // Hard life cap: a chakram that never comes home (thrower
        // teleported/died, wedged bounce) still cleans up.
        scene.time.delayedCall(LIFE_MS, () => this.destroy());
    }

    throwAt(direction) {
        this.setVelocity(direction.x * OUT_SPEED,
            direction.y * OUT_SPEED);
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (!this.active || !this.body) return;
        const dt = Math.min(delta, 50) / 1000;
        const v = this.body.velocity;
        if (this.phase === 'out') {
            // Curve: rotate the velocity vector at a fixed rate,
            // speed preserved — a thrown arc, not homing.
            const a = this.curveSign * CURVE_RAD_S * dt;
            const cos = Math.cos(a), sin = Math.sin(a);
            this.setVelocity(v.x * cos - v.y * sin,
                v.x * sin + v.y * cos);
            if (time - this._bornAt >= OUTBOUND_MS) this._turnHome();
        } else if (this.phase === 'return') {
            const owner = this.player;
            if (!owner?.active) { this.destroy(); return; }
            const dx = owner.x - this.x;
            const dy = (owner.y - 10) - this.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 38) {
                // Caught: catch tick + spark, no damage, slot frees.
                if (!this.visualOnly) {
                    playSound(this.scene, 'clinksound2',
                        { volume: 0.3, detune: 400 });
                    spawnHitSpark(this.scene, this.x, this.y, 0xfbbf24);
                }
                this.phase = 'caught';
                this.destroy();
                return;
            }
            // Steer home with a limited turn rate so the return
            // is a readable sweep, not a teleporting homing dart.
            const want = Math.atan2(dy, dx);
            const have = Math.atan2(v.y, v.x);
            let diff = want - have;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const turn = Phaser.Math.Clamp(diff, -6 * dt, 6 * dt);
            const na = have + turn;
            this.setVelocity(Math.cos(na) * RETURN_SPEED,
                Math.sin(na) * RETURN_SPEED);
        }
    }

    _turnHome() {
        if (this.phase !== 'out') return;
        this.phase = 'return';
        // Return pass is a fresh pass: targets hit outbound can
        // be hit again coming back (the two-pass identity).
        this.hitTargets = [];
        if (!this.visualOnly) {
            playSound(this.scene, 'clinksound',
                { volume: 0.25, detune: 600 });
        }
    }

    enemyHit(enemy, stunDuration = 300) {
        // Ghost copy: display only, never damages (same rule as
        // the ghost shurikan). It still flies the full arc/return
        // so guests see both passes.
        if (this.visualOnly) return;
        if (!this.canHit(enemy)) return;
        const vx = this.body.velocity.x * 0.12;
        const vy = this.body.velocity.y * 0.12;
        const dmg = this.damage()
            * (this.phase === 'return' ? this.returnDamageMult : 1);
        // Lifesteal: direct weapon hit, throttled in TakeDamage.
        if (enemy.TakeDamage(vx, vy, dmg, stunDuration, true, true, 'chakram')) {
            playHitSound(this.scene, this.hitSoundId,
                { detune: this.phase === 'return' ? 500 : 0 });
            spawnHitSpark(this.scene, enemy.x, enemy.y, 0xfbbf24);
        }
        // Passes through enemies (multi-target line); canHit
        // dedupes per pass, hitTargets clears on the turn home.
    }

    bulletHit(target) {
        if (this.visualOnly) return;
        super.bulletHit(target);
    }

    itemHit(item) {
        if (this.visualOnly) return;
        super.itemHit(item);
    }

    touchWall() {
        if (!this.active) return;
        this.bounces++;
        if (!this.visualOnly) spawnWallSpark(this.scene, this.x, this.y);
        if (this.bounces > this.maxBounces && this.phase === 'out') {
            // Bounce budget spent: turn for home rather than
            // rattling. Still bounce this once so it leaves the
            // wall face before steering.
            this.customBounce();
            this._turnHome();
            return;
        }
        this.customBounce();
        // Bounce preserves the throw speed (customBounce flips
        // components; arcade separation may have eaten some).
        const v = this.body?.velocity;
        if (v) {
            const speed = Math.hypot(v.x, v.y);
            const want = this.phase === 'return'
                ? RETURN_SPEED : OUT_SPEED;
            if (speed > 1 && Math.abs(speed - want) > 1) {
                this.setVelocity(v.x / speed * want,
                    v.y / speed * want);
            }
        }
    }

    platformHit() {
        // Energy slabs don't stop it (LOS rule: walkableGroup
        // blocks bodies, not shots) — same as the shurikan.
    }
}
