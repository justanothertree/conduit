import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import ChakramProjectile from './chakramProjectile.js';
import { ensureWeaponTextures } from './weaponTextures.js';

// Returning Chakram — thrown arc, wall bounces, hits outbound
// and again on the return pass (Pillar 1). See
// chakramProjectile.js for the flight model and provisional
// numbers. Cooldown gates the throw rate; the chakram itself
// flies free (a second throw can overlap the first's return at
// high cooldown reduction, which is fine — spacing play).
export default class WeaponChakram extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, 5);
        ensureWeaponTextures(scene);
        this.name = 'chakram';
        this.baseCooldown = 520;
        this.spamAdd = 70;
        this.knockStrength = 450;
        this.throwSoundId = 'shurikanthrow';
        this.hitSoundId = 'clinksound';
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        this.maxBounces = 2 + (u.chakramUpgradeA ? 2 : 0);
        this.returnDamageMult = u.chakramUpgradeB ? 1.5 : 1;
        this.twin = !!u.chakramUpgradeC;
    }

    fire(pointer) {
        if (!this.canFire()) return;
        this.startCooldown();
        const { start, direction } = this.calculateShot(pointer, 1);
        // Curve sweeps across the thrower's front: bend away
        // from straight-down/up throws toward horizontal, and
        // mirror with aim side so left/right throws arc alike.
        const curveSign = direction.x >= 0 ? -1 : 1;
        const throws = [{ direction, curveSign }];
        if (this.twin) {
            // Upgrade C: a second chakram mirrored across the
            // aim line — wider coverage, same per-pass damage.
            const a = 22 * Math.PI / 180;
            const cos = Math.cos(a), sin = Math.sin(a);
            throws.push({
                direction: {
                    x: direction.x * cos - direction.y * sin,
                    y: direction.x * sin + direction.y * cos,
                },
                curveSign: -curveSign,
            });
        }
        for (const t of throws) {
            const p = new ChakramProjectile(
                this.scene, start.x, start.y, this.player, this, {
                    damage: this.baseDamage,
                    maxBounces: this.maxBounces,
                    returnDamageMult: this.returnDamageMult,
                    curveSign: t.curveSign,
                });
            p.throwAt(t.direction);
        }
        // Guests fly a visual-only copy of each throw (arc,
        // bounces and return included; it homes to the ghost).
        this.emitAttack('chakram', {
            start,
            throws: throws.map((t) => ({
                direction: t.direction, curveSign: t.curveSign,
            })),
            maxBounces: this.maxBounces,
        }, true);
        this.playThrowSound();
    }
}
