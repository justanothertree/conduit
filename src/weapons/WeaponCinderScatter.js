import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import ScatterProjectile, { SCATTER } from './scatterProjectile.js';
import { ensureWeaponTextures } from './weaponTextures.js';

// Cinder Scatter — point-blank cone (Milestone 2). The verb
// none of the other nine has: walk INTO punish range and dump
// a 6-pellet cone; damage is positioning (all pellets at
// point blank, a couple at mid range, none past ~275px), the
// rhythm is a slow pump between dumps. Aim is a cone, so it
// is the most phone-friendly slot in the game — tap toward
// the pack, no precision needed. Pellets die on walls
// (scatterProjectile.js LOS rule).
//
// Provisional numbers: 6 pellets x 2 damage, 780ms cooldown,
// 32-degree cone. Point-blank sustained ~15.4 base DPS in the
// relic_balance model; half-cone ~7.7.
export default class WeaponCinderScatter extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, SCATTER.pelletDamage);
        ensureWeaponTextures(scene);
        this.name = 'cinderscatter';
        this.baseCooldown = 780;
        this.spamAdd = 70;
        this.knockStrength = 260;
        this.throwSoundId = 'clinksound';
        this.hitSoundId = 'clinksound';
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        // A: +2 pellets in the same cone. B: pellets pierce
        // one enemy. C: point-blank pellets deal +1.
        this.pelletOpts = {
            pellets: u.scatterUpgradeA ? SCATTER.pellets + 2
                : SCATTER.pellets,
            pierce: u.scatterUpgradeB ? 1 : 0,
            pointBlank: !!u.scatterUpgradeC,
        };
    }

    fire(pointer) {
        if (!this.canFire()) return;
        this.startCooldown();
        const { start, direction } = this.calculateShot(pointer, 1);
        const baseAngle = Math.atan2(direction.y, direction.x);
        const n = this.pelletOpts.pellets;
        const spread = SCATTER.spreadDeg * Math.PI / 180;
        const dirs = [];
        for (let i = 0; i < n; i++) {
            const t = n === 1 ? 0 : i / (n - 1) - 0.5;
            const a = baseAngle + t * spread;
            const dir = { x: Math.cos(a), y: Math.sin(a) };
            dirs.push(dir);
            const p = new ScatterProjectile(
                this.scene, start.x, start.y, this.player, this, {
                    damage: this.baseDamage,
                    centre: Math.abs(t) <= 0.2,
                    pierce: this.pelletOpts.pierce,
                    pointBlank: this.pelletOpts.pointBlank,
                });
            p.throwAt(dir);
        }
        // Guests fly visual-only pellets on the same cone.
        this.emitAttack('cinderscatter', { start, dirs }, true);
        this.playThrowSound();
    }
}
