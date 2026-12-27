import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { SNARE, plantSnare, clearSnaresFor } from './snareBloom.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { firstWallHit } from '../things/combatFeel.js';

// Snare Bloom — planted territory (Milestone 2). Fire plants
// a seed at the aim point (clamped to 340px, truncated at the
// first wall — snareBloom.js has the full LOS rule); it arms
// in 500ms and blooms for 9 when an enemy crosses its ring.
// The rhythm is setup-then-fight: plant on charge lanes and
// doorways, work the other slot, replant as the fight moves.
// Touch aim is a tap at the ground you want to own.
//
// Provisional numbers: 700ms plant cooldown, max 3 snares.
export default class WeaponSnareBloom extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, SNARE.damage);
        ensureWeaponTextures(scene);
        this.name = 'snarebloom';
        this.baseCooldown = 700;
        this.spamAdd = 60;
        this.knockStrength = 300;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound';
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        // A: wider trigger + bloom. B: a fourth snare.
        // C: bloom stuns longer and hits +3 (bigger payoff,
        // same telegraph).
        this.snareOpts = {
            damage: u.snareUpgradeC ? SNARE.damage + 3
                : SNARE.damage,
            radius: u.snareUpgradeA ? 150 : SNARE.radius,
            triggerRadius: u.snareUpgradeA ? 115
                : SNARE.triggerRadius,
            maxSnares: u.snareUpgradeB ? 4 : SNARE.maxSnares,
        };
    }

    fire(pointer) {
        if (!this.canFire()) return;
        this.startCooldown();
        const { start, cursorPos } = this.calculateShot(pointer, 1);
        // Aim point clamped to plant range, then truncated at
        // the first wall so the seed never lands through cover.
        let dx = cursorPos.x - start.x;
        let dy = cursorPos.y - start.y;
        const len = Math.hypot(dx, dy);
        if (len > SNARE.plantRange) {
            dx *= SNARE.plantRange / len;
            dy *= SNARE.plantRange / len;
        }
        let x = start.x + dx;
        let y = start.y + dy;
        const wall = firstWallHit(this.scene, start.x, start.y, x, y);
        if (wall) { x = wall.x; y = wall.y; }
        plantSnare(this.scene, this, x, y, this.snareOpts);
        this.playThrowSound();
    }

    unequip() {
        clearSnaresFor(this.scene, this);
        this.destroy();
    }

    destroy() {
        clearSnaresFor(this.scene, this);
        super.destroy();
    }
}
