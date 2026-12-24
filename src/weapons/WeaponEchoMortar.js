import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import MortarShell, { MORTAR } from './mortarShell.js';
import { ensureWeaponTextures } from './weaponTextures.js';

// Echo Mortar — Lobbed Bomb (Pillar 2). Lob a shell in a gravity
// arc; it bounces readably, arms with a blink telegraph, then a
// shockwave ring (plus echo ring) hits behind cover. See
// mortarShell.js for the wall/LOS rule and provisional numbers.
// Cooldown 900ms: the rings are the damage, the shell is setup.
export default class WeaponEchoMortar extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, MORTAR.directDamage);
        ensureWeaponTextures(scene);
        this.name = 'echomortar';
        this.baseCooldown = 900;
        this.spamAdd = 90;
        this.knockStrength = 500;
        this.throwSoundId = 'shurikanthrow';
        this.hitSoundId = 'clinksound';
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        // A: wider ring. B: echo ring at full damage plus a
        // second echo. C: direct shell impact detonates
        // instantly at +50%.
        this.shellOpts = {
            radius: u.mortarUpgradeA ? 195 : MORTAR.radius,
            echoFull: !!u.mortarUpgradeB,
            directDetonate: !!u.mortarUpgradeC,
            maxBounces: MORTAR.maxBounces,
        };
    }

    fire(pointer) {
        if (!this.canFire()) return;
        this.startCooldown();
        const { start, direction } = this.calculateShot(pointer, 1);
        // Lob: aim speed plus a fixed up-bias so even a flat aim
        // arcs over cover; aiming up/down still shapes the arc.
        const velocity = {
            x: direction.x * 600,
            y: direction.y * 600 - 190,
        };
        const shell = new MortarShell(
            this.scene, start.x, start.y, this.player, this, {
                damage: this.baseDamage,
                ...this.shellOpts,
            });
        shell.lobAt(velocity);
        // Guests fly a visual-only shell (same arc/bounce/arm
        // telegraph); the boom packet draws the rings.
        this.emitAttack('echomortar', {
            start, velocity,
            maxBounces: this.shellOpts.maxBounces,
            radius: this.shellOpts.radius,
        }, true);
        this.playThrowSound();
    }
}
