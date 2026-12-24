import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import CoilProjectile from './coilProjectile.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { COIL, clearAnchorsFor } from './voltaicAnchor.js';

// Voltaic Coil — Arc Tether (Pillar 2). Fire a bolt; on hit it
// plants a lightning-rod anchor on that enemy (voltaicAnchor.js
// for the arc/pulse model and the LOS rule). The coil is a
// setup weapon: its own bolt damage is modest, the payoff is
// arcs chewing the pack and the other slot pulsing the anchor.
//
// Provisional numbers: 4 bolt damage, 480ms cooldown. Sustained
// single-target with the other slot pulsing on ICD is modelled
// in tools/relic_balance.mjs.
export default class WeaponVoltaicCoil extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, COIL.boltDamage);
        ensureWeaponTextures(scene);
        this.name = 'voltaiccoil';
        this.baseCooldown = 480;
        this.spamAdd = 60;
        this.knockStrength = 350;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'energysound';
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        // A: longer anchor + wider arc reach. B: arcs jump to a
        // third target. C: two anchors at once (two packs, or
        // boss + adds).
        this.anchorOpts = {
            anchorMs: u.coilUpgradeA ? 6000 : COIL.anchorMs,
            arcRange: u.coilUpgradeA ? 280 : COIL.arcRange,
            arcTargets: u.coilUpgradeB ? 3 : COIL.arcTargets,
            maxAnchors: u.coilUpgradeC ? 2 : 1,
        };
    }

    fire(pointer) {
        if (!this.canFire()) return;
        this.startCooldown();
        const { start, direction } = this.calculateShot(pointer, 1);
        const p = new CoilProjectile(
            this.scene, start.x, start.y, this.player, this, {
                damage: this.baseDamage,
                anchorOpts: this.anchorOpts,
            });
        p.throwAt(direction);
        // Guests fly a visual-only bolt; the anchor/arc/pulse/
        // expire packets draw the rest as it happens.
        this.emitAttack('voltaiccoil', { start, direction }, true);
        this.playThrowSound();
    }

    // Unequip clears live anchors (with expire packets) instead
    // of leaving a rod ticking under a weapon nobody holds.
    unequip() {
        clearAnchorsFor(this.scene, this);
        this.destroy();
    }

    destroy() {
        clearAnchorsFor(this.scene, this);
        super.destroy();
    }
}
