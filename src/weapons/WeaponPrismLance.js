import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { firstWallHit, spawnHitSpark, spawnWallSpark }
    from '../things/combatFeel.js';
import { playSound } from '../things/soundUtils.js';

// Prism Lance — precision charge/pierce beam (Pillar 1).
//
// Hold to charge, release to fire: fire() is called every frame
// the button is held (Player.preUpdate) and release() on pointer
// up / touch-button up, so the charge rides the existing input
// with no Player.js change. A tap is a weak lance; a full charge
// is a heavy piercing beam — the reward is lining the shot up
// during a boss punish window, not spam. Provisional numbers
// (Yaya/Evan to tune): 650ms to full, tap 4 / full 14 base
// damage, 720px range, 420ms cooldown. DPS at full cycle
// (charge+cooldown) ~13 single-target before scaling — under the
// sword's close-range rate, paid for with range + pierce.
//
// LOS rule (combatFeel.js): the beam truncates at the first solid
// wall and sparks there; fireRayAttack also drops targets whose
// centre is behind a wall. Nothing here touches movement: no
// recoil, no slow while charging (charging while moving is the
// positioning game).
const CHARGE_MS = 650;        // provisional
const CHARGE_MS_FAST = 420;   // upgrade A
const FULL_HOLD_MS = 900;     // full-charge grace before auto-fire
const RANGE = 720;
const TAP_DAMAGE = 4;
const FULL_DAMAGE = 14;

export default class WeaponPrismLance extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, TAP_DAMAGE);
        ensureWeaponTextures(scene);
        this.name = 'prismlance';
        this.baseCooldown = 420;
        this.spamAdd = 60;
        // Precision tool: light knockback so a punish-window beam
        // doesn't shove the target out of the next shot's line.
        this.knockStrength = 350;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound2';
        this.charging = false;
        this.charge = 0; // 0..1, read by smoke/mp tests + UI meter
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        this.chargeMs = u.prismUpgradeA ? CHARGE_MS_FAST : CHARGE_MS;
        this.fullDamage = FULL_DAMAGE + (u.prismUpgradeB ? 4 : 0);
        this.refracts = !!u.prismUpgradeC;
    }

    fire(pointer) {
        if (this.charging) {
            this._pointer = pointer;
            return;
        }
        if (!this.canFire()) return;
        this.charging = true;
        this.charge = 0;
        this._pointer = pointer;
        this._chargeStart = this.scene.time.now;
        this._fullAt = null;
        this._cuedHalf = false;
        this._cuedFull = false;
        this._lastEmit = 0;
        // A stun mid-charge cancels the shot (same hook DarkOrb
        // uses to detonate): no beam from a stunned player.
        this.player.off('playerstunned', this._stunReleaseHandler);
        this._stunReleaseHandler = () => this._cancelCharge();
        this.player.on('playerstunned', this._stunReleaseHandler);
        playSound(this.scene, 'clinksound', { volume: 0.3, detune: -400 });
        this._drawCharge();
        this._emitCharge(true);
    }

    update(delta) {
        super.update(delta);
        if (!this.charging) return;
        const now = this.scene.time.now;
        this.charge = Phaser.Math.Clamp(
            (now - this._chargeStart) / this.chargeMs, 0, 1);
        // The HUD cooldown overlay doubles as the charge meter:
        // it fills as the charge builds and clears at full
        // (playerUI.cooldownRed treats >0.95 as ready/clear).
        this.cdProgress = this.charge;
        if (this.charge >= 0.5 && !this._cuedHalf) {
            this._cuedHalf = true;
            playSound(this.scene, 'clinksound2',
                { volume: 0.35, detune: 200 });
        }
        if (this.charge >= 1 && !this._cuedFull) {
            this._cuedFull = true;
            this._fullAt = now;
            // The full-charge cue: bright tick + spark burst at
            // the muzzle, so release timing is readable eyes-up.
            playSound(this.scene, 'energysound',
                { volume: 0.5, detune: 700 });
            const { start, direction } = this._aim();
            spawnHitSpark(this.scene,
                start.x + direction.x * 34, start.y + direction.y * 34,
                0xe879f9, true);
            this._emitCharge(true);
        }
        this._drawCharge();
        this._emitCharge(false);
        // Holding a full charge forever would stall the punish
        // game (and stream charge packets); auto-fire after a
        // grace window. Provisional.
        if (this._fullAt && now - this._fullAt >= FULL_HOLD_MS) {
            this.release();
        }
    }

    _aim() {
        return this.calculateShot(this._pointer, RANGE,
            this.charge >= 1 ? 22 : 14);
    }

    // Charge visual: aim thread (wall-truncated, so the player
    // sees exactly where the beam will stop), a growing prism
    // diamond at the muzzle, and a ring that closes as charge
    // builds. Cyan -> magenta -> white at full.
    _drawCharge() {
        const g = this._chargeGfx ??= this.scene.add.graphics()
            .setDepth(102);
        const { start, end, direction } = this._aim();
        const wall = firstWallHit(this.scene,
            start.x, start.y, end.x, end.y);
        const tip = wall ?? end;
        const c = this.charge;
        const color = c >= 1 ? 0xffffff : c >= 0.5 ? 0xe879f9 : 0x22d3ee;
        g.clear();
        g.lineStyle(2, color, 0.25 + 0.45 * c);
        g.lineBetween(start.x, start.y, tip.x, tip.y);
        const mx = start.x + direction.x * 34;
        const my = start.y + direction.y * 34;
        const r = 6 + 14 * c;
        g.fillStyle(color, 0.85);
        g.fillTriangle(mx, my - r, mx - r * 0.6, my, mx + r * 0.6, my);
        g.fillTriangle(mx, my + r, mx - r * 0.6, my, mx + r * 0.6, my);
        g.lineStyle(3, color, 0.9);
        g.strokeCircle(mx, my, r + 10 * (1 - c));
    }

    // Guests see the charge build (~10Hz stream, like DarkOrb's
    // state stream) so a co-op partner can read the punish shot.
    _emitCharge(force) {
        const now = this.scene.time.now;
        if (!force && now - this._lastEmit < 100) return;
        this._lastEmit = now;
        const { start, direction } = this._aim();
        this.emitAttack('prismCharge', {
            start, direction,
            c: Math.round(this.charge * 100) / 100,
        });
    }

    release() {
        if (!this.charging) return;
        const charge = this.charge;
        // Aim BEFORE _endCharge() zeroes the charge: _aim()
        // derives rayThickness from it (22px full / 14px tap),
        // so aiming after would fire every beam at tap width.
        const aim = this._aim();
        const { start, end, direction } = aim;
        this._endCharge();
        this.startCooldown();
        this.clearHits();
        // Damage curve rewards the full hold: quadratic, so a
        // half charge is well under half the full payoff.
        this.baseDamage = TAP_DAMAGE
            + (this.fullDamage - TAP_DAMAGE) * charge * charge;
        const wall = firstWallHit(this.scene,
            start.x, start.y, end.x, end.y);
        const tip = wall ?? end;
        if (wall) spawnWallSpark(this.scene, wall.x, wall.y);
        this._drawBeam(start, tip, charge);
        spawnHitSpark(this.scene, tip.x, tip.y,
            charge >= 1 ? 0xe879f9 : 0x22d3ee, charge >= 1);
        playSound(this.scene, 'energysound', {
            volume: 0.45 + 0.4 * charge,
            detune: -200 + 600 * charge,
        });
        // Pierce: fireRayAttack hits every target in the ray
        // (hitTargets dedupes), truncated at walls by its own
        // LOS pass. Ranged hit (projectile=true via enemyHit
        // override) so the Needler gate counts it.
        this.fireRayAttack(aim);
        // Upgrade C refraction: at full charge, two side beams
        // catch off-axis targets at half damage. hitTargets is
        // NOT cleared, so a target the main beam already hit
        // can't be triple-dipped — refraction is coverage, not
        // a damage multiplier.
        const beams = [{ start, end: tip }];
        if (this.refracts && charge >= 1) {
            const mainDamage = this.baseDamage;
            this.baseDamage = mainDamage / 2;
            for (const deg of [-10, 10]) {
                const a = deg * Math.PI / 180;
                const cos = Math.cos(a), sin = Math.sin(a);
                const dir = {
                    x: direction.x * cos - direction.y * sin,
                    y: direction.x * sin + direction.y * cos,
                };
                const sideEnd = {
                    x: start.x + dir.x * RANGE,
                    y: start.y + dir.y * RANGE,
                };
                const sideWall = firstWallHit(this.scene,
                    start.x, start.y, sideEnd.x, sideEnd.y);
                const sideTip = sideWall ?? sideEnd;
                this._drawBeam(start, sideTip, 0.6);
                beams.push({ start, end: sideTip });
                this.fireRayAttack({
                    start, end: sideEnd, direction: dir,
                    vector: { x: dir.x * RANGE, y: dir.y * RANGE },
                    distance: RANGE, rayThickness: 14,
                });
            }
            this.baseDamage = mainDamage;
        }
        // Guests draw the exact wall-truncated beams the shooter
        // judged — no re-deriving LOS on the receiving client.
        this.emitAttack('prismBeam', {
            beams,
            c: Math.round(charge * 100) / 100,
        }, true);
    }

    _drawBeam(start, tip, charge) {
        const g = this.scene.add.graphics().setDepth(103);
        const w = 4 + 10 * charge;
        g.lineStyle(w, 0xe879f9, 0.55);
        g.lineBetween(start.x, start.y, tip.x, tip.y);
        g.lineStyle(Math.max(2, w / 2.5), 0x22d3ee, 0.9);
        g.lineBetween(start.x, start.y, tip.x, tip.y);
        g.lineStyle(2, 0xffffff, 1);
        g.lineBetween(start.x, start.y, tip.x, tip.y);
        this.scene.tweens.add({
            targets: g, alpha: 0, duration: 160, ease: 'Cubic.easeOut',
            onComplete: () => g.destroy(),
        });
    }

    enemyHit(target, stunDuration = 300, hit) {
        if (hit) spawnHitSpark(this.scene, hit.x, hit.y, 0xe879f9);
        super.enemyHit(target, stunDuration, hit, true, true);
    }

    _cancelCharge() {
        if (!this.charging) return;
        this._endCharge();
        // Cancelled charge still costs a beat so stun/swap can't
        // be used to machine-gun tap shots past the cooldown.
        this.startCooldown();
    }

    _endCharge() {
        this.charging = false;
        this.charge = 0;
        this._chargeGfx?.clear();
    }

    unequip() {
        // Swapping mid-charge cancels (no beam from a weapon
        // nobody holds), same spirit as DarkOrb's detonate.
        if (this.charging) this._cancelCharge();
        this.destroy();
    }

    destroy() {
        this.charging = false;
        this._chargeGfx?.destroy();
        this._chargeGfx = null;
        super.destroy();
    }
}
