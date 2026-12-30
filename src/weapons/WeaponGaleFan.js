import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { hasLineOfSight, spawnHitSpark }
    from '../things/combatFeel.js';
import { playSound } from '../things/soundUtils.js';

// Gale Fan — sustained channel cone (Milestone D). The verb
// none of the other weapons has: HOLD to keep a wind cone
// chewing everything in front of you, sweeping it across the
// pack, and manage heat — feather the trigger to stay under
// the overheat lock, or dump the whole bar into a punish
// window and vent. Distinct from Cinder Scatter (one dumped
// cone, then a pump) and the sword (discrete arcs): damage
// is uptime + aim discipline, not a single press.
//
// WALL / LOS RULE (documented, provisional numbers): the cone
// is LOS-gated per enemy from the player — solid tile walls
// protect anything behind them (cover eats the wind, exactly
// like the melee ray truncating), energy slabs do not block.
// The cone wedge is drawn the whole channel at its true
// range/angle, and the heat ring closes as overheat nears,
// so nothing about the threat is invisible.
//
// Proc honesty (scatter precedent): only the NEAREST enemy
// per tick carries the direct 'galefan' source; other cone
// victims are 'galefantick' (loadoutSynergy
// NON_TRIGGER_SOURCES), so one tick into a pack cannot arm
// count relics once per victim. The shared proc budget caps
// procs either way; this keeps the counters honest too.
//
// Touch aim: hold the attack button — auto-aim points the
// cone at the nearest enemy and the wide wedge forgives the
// rest; release to vent. No movement effect ever: the wind
// pushes ENEMIES via ordinary damage knockback only, never
// the player (no recoil, no slow while channelling).
//
// Provisional numbers: 3 damage per 270ms tick (11.1 burst
// DPS single-target), 260px range, 52-degree cone, heat
// +38/s channelling / -45/s venting, overheat lock 650ms.
// Milestone C rebalance (provisional): tick 240->270ms and
// heat 34->38/s — the cone hit EVERY victim at scatter-beating
// sustained DPS with no pump downtime, crowding Cinder
// Scatter's point-blank niche; feathering still sustains.
export const GALE = {
    tickDamage: 3,       // provisional
    tickMs: 270,         // provisional
    range: 260,          // provisional px
    halfAngleDeg: 26,    // provisional
    heatPerSec: 38,      // provisional
    ventPerSec: 45,      // provisional
    overheatLockMs: 650, // provisional
    releaseLockMs: 220,  // provisional
};

export default class WeaponGaleFan extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, GALE.tickDamage);
        ensureWeaponTextures(scene);
        this.name = 'galefan';
        this.baseCooldown = GALE.overheatLockMs;
        this.spamAdd = 0;
        this.knockStrength = 180;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound';
        this.channelling = false;
        this.heat = 0; // 0..100, read by smoke/mp tests + HUD
        this._tickAt = 0;
        this._lastEmit = 0;
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        // A: wider + longer cone. B: slower heat, faster
        // ticks. C: ticks above 60 heat deal +1 (ride the
        // redline instead of feathering).
        this.range = u.galeUpgradeA ? 305 : GALE.range;
        this.halfAngle = (u.galeUpgradeA ? 33
            : GALE.halfAngleDeg) * Math.PI / 180;
        this.heatPerSec = u.galeUpgradeB ? 29 : GALE.heatPerSec;
        this.tickMs = u.galeUpgradeB ? 230 : GALE.tickMs;
        this.redline = !!u.galeUpgradeC;
    }

    fire(pointer) {
        this._pointer = pointer;
        if (this.channelling) return;
        if (!this.canFire()) return;
        this.channelling = true;
        this._tickAt = 0; // first tick lands immediately
        // A stun mid-channel cuts the wind (prism precedent):
        // no channelling from a stunned player.
        this.player.off('playerstunned', this._stunReleaseHandler);
        this._stunReleaseHandler = () => this._endChannel(true);
        this.player.on('playerstunned', this._stunReleaseHandler);
        this.player.off('playerdied', this._diedHandler);
        this._diedHandler = () => this._endChannel(false);
        this.player.on('playerdied', this._diedHandler);
        playSound(this.scene, 'energysound',
            { volume: 0.25, detune: 300 });
        this._drawCone();
        this._emitCone(true);
    }

    release() {
        if (this.channelling) this._endChannel(false);
    }

    _endChannel(overheated) {
        if (this._diedHandler) {
            this.player?.off?.('playerdied', this._diedHandler);
            this._diedHandler = null;
        }
        if (!this.channelling) return;
        this.channelling = false;
        this._gfx?.clear();
        // Voluntary release: short lock so feathering is a
        // rhythm, not a frame-perfect toggle. Overheat: the
        // full lock, heat dumps to zero.
        if (overheated) this.heat = 0;
        const lock = overheated ? GALE.overheatLockMs
            : GALE.releaseLockMs;
        this.cooldown = true;
        this.cd = lock * this.shardCooldownMult();
        this.cooldownStartTime = this.scene.time.now;
        this.scene.time.removeEvent(this.cooldownTimer);
        this.cooldownTimer = this.scene.time.delayedCall(
            this.cd, () => { this.cooldown = false; });
        this.emitAttack('galefanEnd',
            { overheated: !!overheated }, true);
    }

    update(delta) {
        super.update(delta);
        const dt = Math.max(0, Math.min(100, delta ?? 16));
        if (!this.channelling) {
            this.heat = Math.max(0,
                this.heat - GALE.ventPerSec * dt / 1000);
            // During the release/overheat lock the base
            // cooldown fill owns the HUD meter.
            if (!this.cooldown) {
                this.cdProgress = 1 - this.heat / 100;
            }
            return;
        }
        this.heat += this.heatPerSec * dt / 1000;
        this.cdProgress = 1 - Math.min(100, this.heat) / 100;
        if (this.heat >= 100) {
            playSound(this.scene, 'clinksound',
                { volume: 0.4, detune: -700 });
            this._endChannel(true);
            return;
        }
        const now = this.scene.time.now;
        if (now >= this._tickAt) {
            this._tickAt = now + this.tickMs;
            this._tickCone();
        }
        this._drawCone();
        this._emitCone(false);
    }

    _aim() {
        return this.calculateShot(this._pointer, this.range);
    }

    _tickCone() {
        const { start, direction } = this._aim();
        const base = this.redline && this.heat > 60
            ? GALE.tickDamage + 1 : GALE.tickDamage;
        const dmg = base * this.damageScaling()
            * this.shardDamageMult();
        const victims = [];
        for (const { group, zap }
            of this.scene.attackableGroups ?? []) {
            if (!zap) continue;
            for (const t of group.getChildren()) {
                if (t.dead || !t.active) continue;
                const dx = t.x - start.x, dy = t.y - start.y;
                const d = Math.hypot(dx, dy);
                if (d > this.range + 24 || d < 1) continue;
                const dot = (dx * direction.x
                    + dy * direction.y) / d;
                if (dot < Math.cos(this.halfAngle)) continue;
                // LOS-gated cone: cover protects (see header).
                if (!hasLineOfSight(this.scene,
                    start.x, start.y, t.x, t.y)) continue;
                victims.push({ t, d });
            }
        }
        victims.sort((a, b) => a.d - b.d);
        victims.forEach(({ t }, i) => {
            const source = i === 0 ? 'galefan' : 'galefantick';
            if (t.TakeDamage(direction.x * this.knockStrength,
                direction.y * this.knockStrength - 40,
                dmg, 120, true, true, source)) {
                spawnHitSpark(this.scene, t.x, t.y, 0x7dd3fc);
            }
        });
        if (victims.length) {
            playSound(this.scene, this.hitSoundId,
                { volume: 0.2, detune: 500 });
        }
    }

    // True-range wedge + streaks + heat ring. The wedge edge
    // is the real hit boundary (range + half-angle), so the
    // player can read exactly what the wind covers.
    _drawCone() {
        const g = this._gfx ??= this.scene.add.graphics()
            .setDepth(855);
        const { start, direction } = this._aim();
        const ang = Math.atan2(direction.y, direction.x);
        const now = this.scene.time.now;
        const hot = this.heat / 100;
        const color = hot > 0.75 ? 0xfca5a5
            : hot > 0.45 ? 0xfde68a : 0x7dd3fc;
        g.clear();
        g.fillStyle(color, 0.10 + 0.08 * hot);
        g.slice(start.x, start.y, this.range,
            ang - this.halfAngle, ang + this.halfAngle, false);
        g.fillPath();
        g.lineStyle(2, color, 0.55);
        g.beginPath();
        g.arc(start.x, start.y, this.range,
            ang - this.halfAngle, ang + this.halfAngle, false);
        g.strokePath();
        // Wind streaks racing outward (phase from the clock,
        // no per-streak state).
        g.lineStyle(3, 0xe0f2fe, 0.7);
        for (let i = 0; i < 5; i++) {
            const frac = ((now / 260) + i / 5) % 1;
            const a = ang + (i / 4 - 0.5) * 2 * this.halfAngle
                * 0.8;
            const r0 = 30 + frac * (this.range - 70);
            g.lineBetween(
                start.x + Math.cos(a) * r0,
                start.y + Math.sin(a) * r0,
                start.x + Math.cos(a) * (r0 + 34),
                start.y + Math.sin(a) * (r0 + 34));
        }
        // Heat ring around the player: closes to full red at
        // overheat, readable eyes-up.
        g.lineStyle(4, color, 0.95);
        g.beginPath();
        g.arc(this.player.x, this.player.y - 10, 34,
            -Math.PI / 2,
            -Math.PI / 2 + hot * Math.PI * 2, false);
        g.strokePath();
    }

    // Guests see the cone + heat (~10Hz stream, prism-charge
    // precedent) so a partner can read the channel and the
    // overheat coming. Volatile: the next packet supersedes.
    _emitCone(force) {
        const now = this.scene.time.now;
        if (!force && now - this._lastEmit < 100) return;
        this._lastEmit = now;
        const { start, direction } = this._aim();
        this.emitAttack('galefan', {
            start, direction,
            heat: Math.round(this.heat),
            range: this.range,
            halfAngle: Math.round(this.halfAngle * 1000) / 1000,
        });
    }

    unequip() {
        if (this.channelling) this._endChannel(false);
        this.destroy();
    }

    destroy() {
        if (this._diedHandler) {
            this.player?.off?.('playerdied', this._diedHandler);
            this._diedHandler = null;
        }
        if (this.channelling) {
            this.channelling = false;
            this.emitAttack?.('galefanEnd',
                { overheated: false }, true);
        }
        this._gfx?.destroy();
        this._gfx = null;
        super.destroy();
    }
}
