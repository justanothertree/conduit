import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { hasLineOfSight, spawnHitSpark }
    from '../things/combatFeel.js';
import { playSound } from '../things/soundUtils.js';

// Moon Halo — orbiting moons, positioning damage
// (Milestone D). Tap to launch two moons that orbit you for
// 7s; tap again to toggle the ring wide/narrow. The verb is
// BODY POSITIONING: you walk the ring onto the pack (or
// park its edge on a boss's punish spot) while the other
// slot keeps firing. Distinct from the Voltaic Coil (anchor
// rides an ENEMY), Snare Bloom (planted at a point) and the
// aura zap (auto-targets): the halo only hurts what your
// own orbit carries it through, and choosing the ring size
// mid-fight is the skill.
//
// WALL / LOS RULE (documented, provisional numbers): a moon
// whose line back to the player crosses a solid tile wall
// dims and deals NO damage (cover between you and your moon
// protects), and the moon->enemy line is LOS-gated too.
// Energy slabs block neither. The ring and moons are drawn
// the whole duration with a shrinking duration arc, so the
// threat and its expiry are always visible.
//
// Proc honesty (scatter precedent): at most one hit per
// 300ms carries the direct 'moonhalo' source; other moon
// contacts are 'moonhalotick' (loadoutSynergy
// NON_TRIGGER_SOURCES), so a ring parked in a pack cannot
// arm count relics once per victim. Per-enemy contact ICD
// also bounds repeat hits on one target.
//
// Touch aim: one tap launches toward the auto-aim side,
// another tap toggles the ring — no precision needed, the
// positioning is movement the player already owns. Nothing
// here touches player movement/physics: moons orbit the
// player, they never push, pull or carry them.
//
// Provisional numbers: 2 moons, 4 damage per contact,
// 650ms per-enemy ICD, ring 95px / 150px toggled, period
// ~1.21s, 7s duration, 650ms recast lock.
// Milestone C rebalance (provisional): contact 5->4 and ICD
// 550->650ms (talent C +2/450ms -> +1/520ms) — hands-free
// ring DPS stacked WITH the other slot at near-active-weapon
// rates, crowding Aura Zap / Voltaic Coil; positioning the
// ring is still rewarded, parking it is not free damage.
export const HALO = {
    damage: 4,           // provisional
    moons: 2,            // provisional
    durationMs: 7000,    // provisional
    radiusNear: 95,      // provisional px
    radiusFar: 150,      // provisional px
    moonRadius: 36,      // provisional px contact
    angularSpeed: 5.2,   // provisional rad/s
    hitIcdMs: 650,       // provisional per enemy
    recastMs: 650,       // provisional
};

let nextHaloId = 1;

export default class WeaponMoonHalo extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, HALO.damage);
        ensureWeaponTextures(scene);
        this.name = 'moonhalo';
        this.baseCooldown = HALO.recastMs;
        this.spamAdd = 0;
        this.knockStrength = 220;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound2';
        this.active = false;
        this.angle = 0;
        this.wide = false;
        this.expiresAt = 0;
        this._held = false;
        this._hitAt = new Map(); // enemy -> last contact ms
        this._lastDirectAt = -1e9;
        this.haloId = nextHaloId++;
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        // A: longer orbit, both rings wider. B: a third
        // moon. C: heavier contacts, shorter per-enemy ICD.
        this.durationMs = u.haloUpgradeA
            ? HALO.durationMs + 3000 : HALO.durationMs;
        this.radiusNear = HALO.radiusNear
            + (u.haloUpgradeA ? 15 : 0);
        this.radiusFar = HALO.radiusFar
            + (u.haloUpgradeA ? 15 : 0);
        this.moons = u.haloUpgradeB ? 3 : HALO.moons;
        this.contactDamage = HALO.damage
            + (u.haloUpgradeC ? 1 : 0);
        this.hitIcdMs = u.haloUpgradeC ? 520 : HALO.hitIcdMs;
    }

    get radius() {
        return this.wide ? this.radiusFar : this.radiusNear;
    }

    // Edge-triggered: fire() runs every frame the button is
    // held (Player.preUpdate), so only the first frame of a
    // press launches/toggles; release() re-arms the press.
    fire(pointer) {
        if (this._held) return;
        this._held = true;
        if (!this.canFire()) return;
        const { direction } = this.calculateShot(pointer, 1);
        const now = this.scene.time.now;
        if (!this.active) {
            this.active = true;
            this.wide = false;
            this.angle = Math.atan2(direction.y, direction.x);
            this.expiresAt = now + this.durationMs;
            this._hitAt.clear();
            this._armIncapWatchers();
            playSound(this.scene, 'energysound',
                { volume: 0.35, detune: 600 });
        } else {
            // Recast while live: toggle the ring size and
            // refresh half the duration (provisional) — the
            // choice is reach vs uptime, never free forever.
            this.wide = !this.wide;
            this.expiresAt = Math.max(this.expiresAt,
                now + this.durationMs / 2);
            playSound(this.scene, 'clinksound2',
                { volume: 0.3, detune: this.wide ? 400 : -200 });
        }
        this.startCooldown();
        this._draw();
        this._emitState();
    }

    release() {
        this._held = false;
    }

    _emitState() {
        // Send a normalized angle in [0, 2π): this.angle
        // grows unbounded while the halo lives (and across
        // toggles), and the server clamps angle to ±100 —
        // past that the guest's moons froze at the clamp
        // phase instead of tracking the orbit.
        const twoPi = Math.PI * 2;
        const normalized = ((this.angle % twoPi) + twoPi) % twoPi;
        this.emitAttack('moonhalo', {
            haloId: this.haloId,
            angle: Math.min(twoPi - 0.001,
                Math.round(normalized * 1000) / 1000),
            radius: this.radius,
            moons: this.moons,
            durMs: Math.max(100,
                Math.round(this.expiresAt
                    - this.scene.time.now)),
        }, true);
    }

    _armIncapWatchers() {
        this._clearIncapWatchers();
        this._diedHandler = () => this._expire('died');
        this.player.on('playerdied', this._diedHandler);
        // Downed has no event and weapon update stops while
        // incapacitated, so poll on the scene clock.
        this._incapTimer = this.scene.time.addEvent({
            delay: 100, loop: true,
            callback: () => {
                if (this.player.downed || !this.player.alive) {
                    this._expire('downed');
                }
            },
        });
    }

    _clearIncapWatchers() {
        if (this._diedHandler) {
            this.player?.off?.('playerdied', this._diedHandler);
            this._diedHandler = null;
        }
        this._incapTimer?.remove?.(false);
        this._incapTimer = null;
    }

    _expire(reason) {
        this._clearIncapWatchers();
        if (!this.active) return;
        this.active = false;
        this._gfx?.clear();
        this.emitAttack('moonhaloExpire',
            { haloId: this.haloId, reason }, true);
    }

    update(delta) {
        super.update(delta);
        if (!this.active) {
            this.cdProgress = this.cooldown ? this.cdProgress : 1;
            return;
        }
        const now = this.scene.time.now;
        if (this.player.downed || !this.player.alive) {
            this._expire('downed'); return;
        }
        if (now >= this.expiresAt) {
            this._expire('expired');
            return;
        }
        const dt = Math.max(0, Math.min(100, delta ?? 16));
        this.angle += HALO.angularSpeed * dt / 1000;
        this.cdProgress = Math.max(0, Math.min(1,
            (this.expiresAt - now) / this.durationMs));
        if (!this.player.stunned) this._contact(now);
        this._draw();
    }

    moonPositions() {
        const out = [];
        for (let i = 0; i < this.moons; i++) {
            const a = this.angle
                + (i / this.moons) * Math.PI * 2;
            out.push({
                x: this.player.x + Math.cos(a) * this.radius,
                y: this.player.y - 10
                    + Math.sin(a) * this.radius,
                angle: a,
            });
        }
        return out;
    }

    _contact(now) {
        const dmg = this.contactDamage * this.damageScaling()
            * this.shardDamageMult();
        for (const moon of this.moonPositions()) {
            // Cover between player and moon dims it: no
            // damage through a solid wall (see header).
            const lit = hasLineOfSight(this.scene,
                this.player.x, this.player.y - 10,
                moon.x, moon.y);
            moon.lit = lit;
            if (!lit) continue;
            for (const { group, zap }
                of this.scene.attackableGroups ?? []) {
                if (!zap) continue;
                for (const t of group.getChildren()) {
                    if (t.dead || !t.active) continue;
                    if (Math.hypot(t.x - moon.x,
                        t.y - moon.y) > HALO.moonRadius + 20) {
                        continue;
                    }
                    if (now - (this._hitAt.get(t) ?? -1e9)
                        < this.hitIcdMs) continue;
                    if (!hasLineOfSight(this.scene,
                        moon.x, moon.y, t.x, t.y)) continue;
                    this._hitAt.set(t, now);
                    const direct = now - this._lastDirectAt
                        >= 300;
                    if (direct) this._lastDirectAt = now;
                    const dx = t.x - this.player.x;
                    const dy = t.y - this.player.y;
                    const len = Math.hypot(dx, dy) || 1;
                    if (t.TakeDamage(
                        dx / len * this.knockStrength,
                        dy / len * this.knockStrength - 60,
                        dmg, 160, true, true,
                        direct ? 'moonhalo' : 'moonhalotick')) {
                        spawnHitSpark(this.scene, t.x, t.y,
                            0xfde68a);
                        playSound(this.scene, this.hitSoundId,
                            { volume: 0.22, detune: 700 });
                    }
                }
            }
        }
        // Prune stale ICD entries so the map stays bounded
        // across a long arena run.
        if (this._hitAt.size > 64) {
            for (const [t, at] of this._hitAt) {
                if (now - at > 2000 || t.dead || !t.active) {
                    this._hitAt.delete(t);
                }
            }
        }
    }

    _draw() {
        const g = this._gfx ??= this.scene.add.graphics()
            .setDepth(855);
        const now = this.scene.time.now;
        const cx = this.player.x, cy = this.player.y - 10;
        g.clear();
        // Orbit ring at its true radius (the threat boundary
        // the player positions), duration arc on top of it.
        g.lineStyle(2, 0xfde68a, 0.35);
        g.strokeCircle(cx, cy, this.radius);
        const frac = Math.max(0, Math.min(1,
            (this.expiresAt - now) / this.durationMs));
        g.lineStyle(4, 0xfde68a, 0.9);
        g.beginPath();
        g.arc(cx, cy, this.radius, -Math.PI / 2,
            -Math.PI / 2 + frac * Math.PI * 2, false);
        g.strokePath();
        for (const moon of this.moonPositions()) {
            const lit = hasLineOfSight(this.scene,
                cx, cy, moon.x, moon.y);
            const alpha = lit ? 1 : 0.3;
            // Crescent: bright disc with a shadow disc offset
            // toward the player, plus a contact-radius halo.
            g.fillStyle(0xfde68a, 0.14 * alpha);
            g.fillCircle(moon.x, moon.y, HALO.moonRadius);
            g.fillStyle(0xfef3c7, alpha);
            g.fillCircle(moon.x, moon.y, 15);
            g.fillStyle(0x1e293b, alpha);
            const ox = Math.cos(moon.angle) * -7;
            const oy = Math.sin(moon.angle) * -7;
            g.fillCircle(moon.x + ox, moon.y + oy, 12);
            g.fillStyle(0xffffff, alpha);
            g.fillCircle(moon.x + Math.cos(moon.angle) * 9,
                moon.y + Math.sin(moon.angle) * 9, 3);
        }
    }

    unequip() {
        this._expire('unequip');
        this.destroy();
    }

    destroy() {
        this._clearIncapWatchers();
        this._expire('unequip');
        this._gfx?.destroy();
        this._gfx = null;
        super.destroy();
    }
}
