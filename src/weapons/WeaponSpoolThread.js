import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { hasLineOfSight, spawnHitSpark }
    from '../things/combatFeel.js';
import { playSound } from '../things/soundUtils.js';

// Spool Thread — tether beam (Dec 29). Hold to thread the
// nearest visible enemy within range: it takes tick damage
// while you keep line of sight and range; break either and
// the thread snaps. Verb: KITE THE THREAD — your movement
// keeps the tether alive, the other slot does the burst.
// Distinct from Voltaic Coil (anchor on enemy, hands-free)
// and Gale Fan (cone): single-target, LOS/range-bound.
// Ends on release/stun/downed/death; watchers cleaned on
// end/destroy. Provisional: 2 damage per 300ms tick,
// 340px range.
export const SPOOL = {
    tickDamage: 2, tickMs: 300, range: 340, recastMs: 220,
};
export default class WeaponSpoolThread extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, SPOOL.tickDamage);
        ensureWeaponTextures(scene);
        this.name = 'spoolthread';
        this.baseCooldown = SPOOL.recastMs;
        this.spamAdd = 0;
        this.knockStrength = 60;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound';
        this.threading = false;
        this.target = null;
        this._tickAt = 0;
        this._lastEmit = 0;
        this.ticksDealt = 0;
        this.setStats();
    }
    setStats() {
        const u = GameManager.upgrades ?? {};
        this.range = u.spoolUpgradeA ? 420 : SPOOL.range;
        this.tickMs = u.spoolUpgradeB ? 240 : SPOOL.tickMs;
        this.threadDamage = SPOOL.tickDamage
            + (u.spoolUpgradeC ? 1 : 0);
    }
    fire(pointer) {
        this._pointer = pointer;
        if (this.threading) return;
        if (!this.canFire()) return;
        this.threading = true;
        this._tickAt = 0;
        this._armWatchers();
        playSound(this.scene, 'energysound',
            { volume: 0.25, detune: 800 });
    }
    release() { if (this.threading) this._endThread(); }
    _armWatchers() {
        this._clearWatchers();
        this._stunHandler = () => this._endThread();
        this._diedHandler = () => this._endThread();
        this.player.on('playerstunned', this._stunHandler);
        this.player.on('playerdied', this._diedHandler);
        this._incapTimer = this.scene.time.addEvent({
            delay: 100, loop: true,
            callback: () => {
                if (this.player.downed || !this.player.alive) {
                    this._endThread();
                }
            },
        });
    }
    _clearWatchers() {
        if (this._stunHandler) {
            this.player?.off?.('playerstunned', this._stunHandler);
            this._stunHandler = null;
        }
        if (this._diedHandler) {
            this.player?.off?.('playerdied', this._diedHandler);
            this._diedHandler = null;
        }
        this._incapTimer?.remove?.(false);
        this._incapTimer = null;
    }
    _endThread() {
        this._clearWatchers();
        if (!this.threading) return;
        this.threading = false;
        this.target = null;
        this._gfx?.clear();
        this.emitAttack('spoolthreadEnd', {}, true);
    }
    _nearest() {
        const cx = this.player.x, cy = this.player.y - 10;
        let best = null, bestD = this.range;
        for (const { group, zap }
            of this.scene.attackableGroups ?? []) {
            if (!zap) continue;
            for (const t of group.getChildren()) {
                if (t.dead || !t.active) continue;
                const d = Math.hypot(t.x - cx, t.y - cy);
                if (d < bestD
                    && hasLineOfSight(this.scene, cx, cy, t.x, t.y)) {
                    best = t; bestD = d;
                }
            }
        }
        return best;
    }
    update(delta) {
        super.update(delta);
        if (!this.threading) return;
        if (this.player.stunned || this.player.downed
            || !this.player.alive) {
            this._endThread(); return;
        }
        const now = this.scene.time.now;
        this.target = this._nearest();
        if (this.target && now >= this._tickAt) {
            this._tickAt = now + this.tickMs;
            const dmg = this.threadDamage
                * this.damageScaling() * this.shardDamageMult();
            if (this.target.TakeDamage(0, -40, dmg, 120,
                true, true, 'spoolthread')) {
                this.ticksDealt++;
                spawnHitSpark(this.scene,
                    this.target.x, this.target.y, 0x7dd3fc);
            }
        }
        this._draw(now);
        if (now - this._lastEmit >= 100) {
            this._lastEmit = now;
            this.emitAttack('spoolthread', {
                to: this.target
                    ? { x: Math.round(this.target.x),
                        y: Math.round(this.target.y) }
                    : null,
            });
        }
    }
    _draw(now) {
        const g = this._gfx ??= this.scene.add.graphics()
            .setDepth(855);
        const cx = this.player.x, cy = this.player.y - 10;
        g.clear();
        g.lineStyle(2, 0x7dd3fc, 0.25)
            .strokeCircle(cx, cy, this.range);
        if (this.target) {
            g.lineStyle(4, 0x7dd3fc, 0.95)
                .lineBetween(cx, cy,
                    this.target.x, this.target.y);
            g.fillStyle(0xe0f2fe, 1)
                .fillCircle(this.target.x, this.target.y, 8);
        }
    }
    unequip() { this._endThread(); this.destroy(); }
    destroy() {
        this._clearWatchers();
        if (this.threading) {
            this.threading = false;
            this.emitAttack?.('spoolthreadEnd', {}, true);
        }
        this._gfx?.destroy(); this._gfx = null;
        super.destroy();
    }
}
