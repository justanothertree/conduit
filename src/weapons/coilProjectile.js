import { playHitSound } from "../things/soundUtils.js";
import { changeCollision } from "../myFunctions.js";
import WeaponProjectile from "./_baseWeaponProjectile.js";
import { spawnHitSpark, spawnWallSpark } from "../things/combatFeel.js";
import { ensureWeaponTextures } from "./weaponTextures.js";
import { plantAnchor } from "./voltaicAnchor.js";

// Voltaic Coil bolt (Pillar 2): a fast straight bolt whose job
// is planting the anchor (voltaicAnchor.js), not raw damage.
// Provisional numbers: 820px/s, 4 base damage, 900ms life
// (~740px reach). Wall rule: the bolt dies on solid walls with
// a spark (base projectile rule) — you cannot plant an anchor
// through a wall; the anchor's arcs then obey their own LOS
// rule from the anchored enemy. Energy slabs do not stop it,
// matching every other shot.
const SPEED = 820;
const LIFE_MS = 900;

export default class CoilProjectile extends WeaponProjectile {
    constructor(scene, x, y, player, weapon, opts = {}) {
        ensureWeaponTextures(scene);
        super(scene, x, y, 'coilbolt', player, weapon);
        this.baseDamage = opts.damage ?? 4;
        this.visualOnly = !!opts.visualOnly;
        this.destroyOnHit = true;
        this.hitSoundId = 'energysound';
        this.anchorOpts = opts.anchorOpts ?? {};
        changeCollision(this, this.width / 1.6, this.height / 1.6);
        this.allowGravity = false;
        this.setScale(0.8);
        scene.time.delayedCall(LIFE_MS, () => this.destroy());
    }

    throwAt(direction) {
        this.setVelocity(direction.x * SPEED, direction.y * SPEED);
        this.setRotation(Math.atan2(direction.y, direction.x));
    }

    enemyHit(enemy, stunDuration = 300) {
        // Ghost copy: display only, never damages or plants (the
        // owner's voltaicAnchor packet draws the real anchor).
        if (this.visualOnly) { this.destroy(); return; }
        if (!this.canHit(enemy)) return;
        const vx = this.body.velocity.x * 0.1;
        const vy = this.body.velocity.y * 0.1;
        if (enemy.TakeDamage(vx, vy, this.damage(), stunDuration,
            true, true, 'voltaiccoil')) {
            playHitSound(this.scene, this.hitSoundId, { detune: 700 });
            spawnHitSpark(this.scene, enemy.x, enemy.y, 0x67e8f9);
            // Plant even if the bolt killed: plantAnchor refuses
            // a dead host, so a killing bolt simply doesn't plant.
            plantAnchor(this.scene, this.weapon, enemy, this.anchorOpts);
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
