import { playHitSound } from "../things/soundUtils.js";
import { changeCollision } from "../myFunctions.js";
import WeaponProjectile from "./_baseWeaponProjectile.js";
import { spawnHitSpark, spawnWallSpark } from "../things/combatFeel.js";
import { ensureWeaponTextures } from "./weaponTextures.js";

// Cinder Scatter pellet (Milestone 2): one ember of a short,
// wide cone. WALL / LOS RULE: pellets die on solid tile walls
// with a spark (base projectile rule) — cover eats the cone,
// energy slabs do not stop them, matching every other shot.
// The cone is the aim: point-blank every pellet lands, at
// range the spread + short life shed most of the damage.
//
// Provisional numbers: 920px/s, 300ms life (~275px reach),
// 2 base damage per pellet. Only the two centre pellets carry
// the 'cinderscatter' proc source; outer pellets are
// 'scatterpellet' (loadoutSynergy NON_TRIGGER_SOURCES) so one
// cone cannot arm count relics six times in a single shot —
// the shared proc budget caps procs either way, this keeps
// the counters honest too.
export const SCATTER = {
    pellets: 6,          // provisional
    pelletDamage: 2,     // provisional
    spreadDeg: 32,       // provisional total cone
    speed: 920,          // provisional px/s
    lifeMs: 300,         // provisional
    pointBlankPx: 110,   // provisional, upgrade C range
};

export default class ScatterProjectile extends WeaponProjectile {
    constructor(scene, x, y, player, weapon, opts = {}) {
        ensureWeaponTextures(scene);
        super(scene, x, y, 'cinderpellet', player, weapon);
        this.baseDamage = opts.damage ?? SCATTER.pelletDamage;
        this.visualOnly = !!opts.visualOnly;
        this.destroyOnHit = true;
        this.hitSoundId = 'clinksound';
        this.centre = !!opts.centre;
        this.pierceLeft = opts.pierce ?? 0;   // upgrade B
        this.pointBlank = !!opts.pointBlank;  // upgrade C
        this._bornX = x;
        this._bornY = y;
        changeCollision(this, this.width / 1.6, this.height / 1.6);
        this.allowGravity = false;
        this.setScale(0.85);
        scene.time.delayedCall(SCATTER.lifeMs, () => this.destroy());
    }

    throwAt(direction) {
        this.setVelocity(direction.x * SCATTER.speed,
            direction.y * SCATTER.speed);
        this.setRotation(Math.atan2(direction.y, direction.x));
    }

    // Upgrade C: pellets that connect within pointBlankPx of
    // the muzzle deal +1 base. Read at hit time from travel
    // distance, so it is a positioning reward, not a stat bump.
    damage() {
        let base = this.baseDamage;
        if (this.pointBlank
            && Math.hypot(this.x - this._bornX,
                this.y - this._bornY) <= SCATTER.pointBlankPx) {
            base += 1;
        }
        const scale = this.damageScale ?? 1;
        const shardMult = this.weapon?.shardDamageMult?.() ?? 1;
        return base * scale * shardMult;
    }

    enemyHit(enemy, stunDuration = 300) {
        if (this.visualOnly) { this.destroy(); return; }
        if (!this.canHit(enemy)) return;
        const vx = this.body.velocity.x * 0.12;
        const vy = this.body.velocity.y * 0.12;
        if (enemy.TakeDamage(vx, vy, this.damage(), stunDuration,
            true, true,
            this.centre ? 'cinderscatter' : 'scatterpellet')) {
            playHitSound(this.scene, this.hitSoundId,
                { detune: 400 });
            spawnHitSpark(this.scene, enemy.x, enemy.y, 0xfb923c);
        }
        if (this.pierceLeft > 0) {
            this.pierceLeft--;
            return;
        }
        this.destroy();
    }

    bulletHit(target) {
        if (this.visualOnly) { this.destroy(); return; }
        super.bulletHit(target);
        this.destroy();
    }

    itemHit(item) {
        if (this.visualOnly) return;
        super.itemHit(item);
    }

    touchWall() {
        if (!this.active) return;
        if (!this.visualOnly) spawnWallSpark(this.scene, this.x, this.y);
        this.destroy();
    }

    platformHit() {
        // Energy slabs don't stop shots (LOS rule).
    }
}
