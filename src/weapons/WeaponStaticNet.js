import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { hasLineOfSight, spawnHitSpark }
    from '../things/combatFeel.js';
import { playSound } from '../things/soundUtils.js';

// Static Net — planted shock zone (Dec 30). Tap to drop a
// net at your feet: it ticks damage to enemies inside for
// 3s. Verb: HOLD THE GROUND — plant it in a doorway or on
// a plate and fight from its edge. LOS-gated per tick.
// Expires on stun/downed/death (watchers cleaned on
// expire/destroy). Provisional: 3 damage per 500ms tick,
// 150px radius, 3000ms life, 2600ms recast.
export const NET = {
    tickDamage: 3, tickMs: 500, radius: 150,
    durMs: 3000, recastMs: 2600,
};
let nextNetId = 1;
export default class WeaponStaticNet extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, NET.tickDamage);
        ensureWeaponTextures(scene);
        this.name = 'staticnet';
        this.baseCooldown = NET.recastMs;
        this.spamAdd = 0;
        this.knockStrength = 80;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound';
        this.active = false;
        this.netId = nextNetId++;
        this._held = false;
        this.ticksDealt = 0;
        this.setStats();
    }
    setStats() {
        const u = GameManager.upgrades ?? {};
        this.radius = u.netUpgradeA ? 190 : NET.radius;
        this.durMs = u.netUpgradeB ? 4200 : NET.durMs;
        this.tickDamage = NET.tickDamage + (u.netUpgradeC ? 1 : 0);
    }
    fire() {
        if (this._held) return;
        this._held = true;
        if (!this.canFire() || this.active) return;
        const now = this.scene.time.now;
        this.active = true;
        this.netId = nextNetId++;
        this.startedAt = now;
        this._tickAt = now;
        this.x = this.player.x;
        this.y = this.player.y - 10;
        this._armWatchers();
        playSound(this.scene, 'energysound',
            { volume: 0.35, detune: 300 });
        this.startCooldown();
        this.emitAttack('staticnet', {
            netId: this.netId,
            x: Math.round(this.x), y: Math.round(this.y),
            radius: this.radius, durMs: this.durMs,
        }, true);
        this._draw(now);
    }
    release() { this._held = false; }
    _armWatchers() {
        this._clearWatchers();
        this._stunHandler = () => this._expire('stunned');
        this._diedHandler = () => this._expire('died');
        this.player.on('playerstunned', this._stunHandler);
        this.player.on('playerdied', this._diedHandler);
        this._incapTimer = this.scene.time.addEvent({
            delay: 100, loop: true,
            callback: () => {
                if (this.player.downed || !this.player.alive) {
                    this._expire('downed');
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
    _expire(reason) {
        this._clearWatchers();
        if (!this.active) return;
        this.active = false;
        this._gfx?.clear();
        this.emitAttack('staticnetExpire',
            { netId: this.netId, reason }, true);
    }
    update(delta) {
        super.update(delta);
        if (!this.active) return;
        if (this.player.stunned || this.player.downed
            || !this.player.alive) {
            this._expire('stunned'); return;
        }
        const now = this.scene.time.now;
        if (now - this.startedAt >= this.durMs) {
            this._expire('expired'); return;
        }
        if (now >= this._tickAt) {
            this._tickAt = now + NET.tickMs;
            const dmg = this.tickDamage * this.damageScaling()
                * this.shardDamageMult();
            for (const { group, zap }
                of this.scene.attackableGroups ?? []) {
                if (!zap) continue;
                for (const t of group.getChildren()) {
                    if (t.dead || !t.active) continue;
                    if (Math.hypot(t.x - this.x, t.y - this.y)
                        > this.radius) continue;
                    if (!hasLineOfSight(this.scene,
                        this.x, this.y, t.x, t.y)) continue;
                    this.ticksDealt++;
                    if (t.TakeDamage(
                        Math.sign(t.x - this.x || 1)
                            * this.knockStrength, -60,
                        dmg, 160, true, true, 'staticnet')) {
                        spawnHitSpark(this.scene, t.x, t.y,
                            0x67e8f9);
                    }
                }
            }
        }
        this._draw(now);
    }
    _draw(now) {
        const g = this._gfx ??= this.scene.add.graphics()
            .setDepth(855);
        const frac = Math.max(0, Math.min(1,
            (now - this.startedAt) / this.durMs));
        g.clear();
        g.lineStyle(3, 0x67e8f9, 0.85)
            .strokeCircle(this.x, this.y, this.radius);
        g.lineStyle(2, 0x67e8f9, 0.4);
        for (let i = -2; i <= 2; i++) {
            const off = i * this.radius / 3;
            const half = Math.sqrt(Math.max(0,
                this.radius ** 2 - off ** 2));
            g.lineBetween(this.x - half, this.y + off,
                this.x + half, this.y + off);
            g.lineBetween(this.x + off, this.y - half,
                this.x + off, this.y + half);
        }
        g.fillStyle(0xecfeff, 1).fillCircle(this.x, this.y, 8);
        g.lineStyle(5, 0xecfeff, 0.9).beginPath();
        g.arc(this.x, this.y, this.radius * 0.82,
            -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2,
            false);
        g.strokePath();
    }
    unequip() { this._expire('unequip'); this.destroy(); }
    destroy() {
        this._clearWatchers();
        this._expire('unequip');
        this._gfx?.destroy(); this._gfx = null;
        super.destroy();
    }
}
