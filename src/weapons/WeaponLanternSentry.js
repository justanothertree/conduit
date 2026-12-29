import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { firstWallHit, hasLineOfSight, spawnHitSpark }
    from '../things/combatFeel.js';
import { playSound } from '../things/soundUtils.js';

// Lantern Sentry — deployable crossfire (Milestone C). Tap to
// plant a lantern turret at the aim point; it bolts the
// nearest enemy it can SEE every 750ms for 9s while you work
// the other slot from a different angle. The verb is
// CROSSFIRE GEOMETRY: where the lantern stands decides which
// cover stops mattering. Distinct from the Voltaic Coil
// (anchor rides an enemy, arcs to its neighbours), Snare
// Bloom (planted trigger, one bloom) and Moon Halo (ring
// rides your body): the sentry is a second firing position
// you place and abandon, and recasting MOVES it (the old
// lantern goes out) instead of stacking turrets.
//
// WALL / LOS RULE (documented, provisional numbers): the
// plant point is clamped to 300px and truncated at the first
// solid wall (snare precedent — never planted through cover),
// and every bolt is LOS-gated from the LANTERN, not the
// player: solid walls protect, energy slabs do not block.
// The range ring, arm-up blink and shrinking duration arc
// are drawn the whole life, and each bolt draws its true
// line, so the threat is never invisible.
//
// Proc honesty: the main bolt carries the direct
// 'lanternsentry' source; talent B's second-target bolt is
// 'lanternsentrytick' (loadoutSynergy NON_TRIGGER_SOURCES).
//
// Touch aim: tap plants at the auto-aim point (nearest
// enemy, clamped) — the wide range ring forgives placement.
// Nothing here touches player movement/physics: the lantern
// never pushes, pulls or carries the player.
//
// Provisional numbers: 4 damage per 750ms bolt (~5.3 DPS
// hands-free, stationary + LOS-bound), 320px range, 9s life,
// 350ms arm-up, 900ms recast/relocate lock.
export const SENTRY = {
    damage: 4,           // provisional
    intervalMs: 750,     // provisional
    range: 320,          // provisional px
    durationMs: 9000,    // provisional
    plantRange: 300,     // provisional px
    armMs: 350,          // provisional
    recastMs: 900,       // provisional
};

let nextSentryId = 1;

export default class WeaponLanternSentry extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, SENTRY.damage);
        ensureWeaponTextures(scene);
        this.name = 'lanternsentry';
        this.baseCooldown = SENTRY.recastMs;
        this.spamAdd = 0;
        this.knockStrength = 160;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound';
        this.active = false;
        this.sentryId = nextSentryId++;
        this.x = 0; this.y = 0;
        this.expiresAt = 0;
        this.armedAt = 0;
        this._nextBoltAt = 0;
        this._held = false;
        this._lastShot = null; // {x, y, at} bolt line flash
        this.shotsFired = 0;   // read by smoke/mp tests
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        // A: longer reach + life. B: a second, half-strength
        // bolt at the next-nearest visible enemy. C: heavier
        // bolt, slower cycle (boss-posting build).
        this.range = u.sentryUpgradeA ? 380 : SENTRY.range;
        this.durationMs = u.sentryUpgradeA
            ? SENTRY.durationMs + 3000 : SENTRY.durationMs;
        this.twin = !!u.sentryUpgradeB;
        this.boltDamage = SENTRY.damage
            + (u.sentryUpgradeC ? 1 : 0);
        this.intervalMs = u.sentryUpgradeC
            ? 850 : SENTRY.intervalMs;
    }

    // Edge-triggered plant/relocate (halo precedent): fire()
    // runs every frame the button is held.
    fire(pointer) {
        if (this._held) return;
        this._held = true;
        if (!this.canFire()) return;
        const { start, cursorPos } = this.calculateShot(pointer, 1);
        let dx = cursorPos.x - start.x;
        let dy = cursorPos.y - start.y;
        const len = Math.hypot(dx, dy);
        if (len > SENTRY.plantRange) {
            dx *= SENTRY.plantRange / len;
            dy *= SENTRY.plantRange / len;
        }
        let x = start.x + dx;
        let y = start.y + dy;
        const wall = firstWallHit(this.scene,
            start.x, start.y, x, y);
        if (wall) { x = wall.x; y = wall.y; }
        const now = this.scene.time.now;
        this.active = true;
        this.sentryId = nextSentryId++;
        this.x = x; this.y = y;
        this.armedAt = now + SENTRY.armMs;
        this.expiresAt = now + this.durationMs;
        this._nextBoltAt = this.armedAt;
        this._lastShot = null;
        playSound(this.scene, 'energysound',
            { volume: 0.3, detune: 900 });
        this.startCooldown();
        this._draw();
        this.emitAttack('lanternsentry', {
            sentryId: this.sentryId,
            x: Math.round(x), y: Math.round(y),
            radius: this.range,
            durMs: Math.round(this.durationMs),
        }, true);
    }

    release() {
        this._held = false;
    }

    _expire(reason) {
        if (!this.active) return;
        this.active = false;
        this._gfx?.clear();
        this.emitAttack('lanternsentryExpire',
            { sentryId: this.sentryId, reason }, true);
    }

    update(delta) {
        super.update(delta);
        if (!this.active) return;
        const now = this.scene.time.now;
        if (now >= this.expiresAt) {
            this._expire('expired');
            return;
        }
        this.cdProgress = Math.max(0, Math.min(1,
            (this.expiresAt - now) / this.durationMs));
        if (now >= this._nextBoltAt) {
            this._nextBoltAt = now + this.intervalMs;
            this._bolt(now);
        }
        this._draw();
    }

    _targets() {
        const out = [];
        for (const { group, zap }
            of this.scene.attackableGroups ?? []) {
            if (!zap) continue;
            for (const t of group.getChildren()) {
                if (t.dead || !t.active) continue;
                const d = Math.hypot(t.x - this.x, t.y - this.y);
                if (d > this.range + 20) continue;
                // LOS from the lantern: cover protects.
                if (!hasLineOfSight(this.scene,
                    this.x, this.y, t.x, t.y)) continue;
                out.push({ t, d });
            }
        }
        out.sort((a, b) => a.d - b.d);
        return out;
    }

    _bolt(now) {
        const targets = this._targets();
        if (!targets.length) return;
        const dmg = this.boltDamage * this.damageScaling()
            * this.shardDamageMult();
        const shots = this.twin && targets[1]
            ? [{ ...targets[0], mult: 1, direct: true },
                { ...targets[1], mult: 0.5, direct: false }]
            : [{ ...targets[0], mult: 1, direct: true }];
        for (const { t, mult, direct } of shots) {
            const dx = t.x - this.x, dy = t.y - this.y;
            const len = Math.hypot(dx, dy) || 1;
            if (t.TakeDamage(
                dx / len * this.knockStrength,
                dy / len * this.knockStrength - 40,
                dmg * mult, 120, true, true,
                direct ? 'lanternsentry'
                    : 'lanternsentrytick')) {
                spawnHitSpark(this.scene, t.x, t.y, 0xfbbf24);
            }
            this._lastShot = { x: t.x, y: t.y, at: now };
            this.shotsFired++;
            this.emitAttack('lanternsentryShot', {
                from: { x: Math.round(this.x),
                    y: Math.round(this.y) },
                to: { x: Math.round(t.x), y: Math.round(t.y) },
            }, true);
        }
        playSound(this.scene, this.hitSoundId,
            { volume: 0.18, detune: 1100 });
    }

    _draw() {
        const g = this._gfx ??= this.scene.add.graphics()
            .setDepth(854);
        const now = this.scene.time.now;
        const arming = now < this.armedAt;
        const frac = Math.max(0, Math.min(1,
            (this.expiresAt - now) / this.durationMs));
        g.clear();
        // True range ring (the threat boundary) + duration arc.
        g.lineStyle(2, 0xfbbf24, arming ? 0.25 : 0.4);
        g.strokeCircle(this.x, this.y, this.range);
        g.lineStyle(4, 0xfbbf24, 0.9);
        g.beginPath();
        g.arc(this.x, this.y, this.range, -Math.PI / 2,
            -Math.PI / 2 + frac * Math.PI * 2, false);
        g.strokePath();
        // Bolt line flash on the true shot line.
        if (this._lastShot && now - this._lastShot.at < 140) {
            g.lineStyle(3, 0xfde68a, 0.9);
            g.lineBetween(this.x, this.y - 18,
                this._lastShot.x, this._lastShot.y);
        }
        // Post + lantern housing + flame (blink while arming).
        const blink = !arming
            || Math.floor(now / 90) % 2 === 0;
        g.fillStyle(0x44403c, 1);
        g.fillRect(this.x - 4, this.y - 6, 8, 34);
        g.fillTriangle(this.x - 16, this.y + 28,
            this.x + 16, this.y + 28, this.x, this.y + 10);
        g.fillStyle(0x78350f, 1);
        g.fillRect(this.x - 13, this.y - 34, 26, 30);
        g.fillStyle(blink ? 0xfde68a : 0x78716c, 1);
        g.fillCircle(this.x, this.y - 19, 9);
        g.fillStyle(0xffffff, blink ? 1 : 0.4);
        g.fillCircle(this.x, this.y - 19, 4);
        g.fillStyle(0xf59e0b, 1);
        g.fillTriangle(this.x - 16, this.y - 34,
            this.x + 16, this.y - 34, this.x, this.y - 48);
    }

    unequip() {
        this._expire('unequip');
        this.destroy();
    }

    destroy() {
        this._expire('unequip');
        this._gfx?.destroy();
        this._gfx = null;
        super.destroy();
    }
}
