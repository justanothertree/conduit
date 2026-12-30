import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { hasLineOfSight, spawnHitSpark }
    from '../things/combatFeel.js';
import { playSound } from '../things/soundUtils.js';

// Chime Bell — expanding ring pulse (Dec 29). Tap to ring:
// a shockwave expands from you to full radius over 600ms,
// damaging each enemy once as the ring front crosses it.
// Verb: TIMING + SPACING — ring when the pack is at the
// radius you want, then move with the front. LOS-gated:
// cover between you and an enemy protects it. Ring front
// and full radius are drawn the whole pulse. Expires on
// stun/downed/death (watchers cleaned on expire/destroy).
// Provisional: 6 damage, 260px radius, 600ms expand,
// 1400ms recast.
export const CHIME = {
    damage: 6, radius: 260, expandMs: 600, recastMs: 1400,
};
let nextChimeId = 1;
export default class WeaponChimeBell extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, CHIME.damage);
        ensureWeaponTextures(scene);
        this.name = 'chimebell';
        this.baseCooldown = CHIME.recastMs;
        this.spamAdd = 0;
        this.knockStrength = 200;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound2';
        this.active = false;
        this.chimeId = nextChimeId++;
        this._held = false;
        this._hit = new Set();
        this.ringsFired = 0;
        this.setStats();
    }
    setStats() {
        const u = GameManager.upgrades ?? {};
        this.radius = u.chimeUpgradeA ? 320 : CHIME.radius;
        this.expandMs = u.chimeUpgradeB ? 450 : CHIME.expandMs;
        this.ringDamage = CHIME.damage + (u.chimeUpgradeC ? 2 : 0);
    }
    fire(pointer) {
        if (this._held) return;
        this._held = true;
        if (!this.canFire() || this.active) return;
        const now = this.scene.time.now;
        this.active = true;
        this.chimeId = nextChimeId++;
        this.startedAt = now;
        this._hit.clear();
        this.ringsFired++;
        this._armWatchers();
        playSound(this.scene, 'clinksound2',
            { volume: 0.4, detune: 500 });
        this.startCooldown();
        this.emitAttack('chimebell', {
            chimeId: this.chimeId,
            x: Math.round(this.player.x),
            y: Math.round(this.player.y - 10),
            radius: this.radius, durMs: this.expandMs,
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
        this.emitAttack('chimebellExpire',
            { chimeId: this.chimeId, reason }, true);
    }
    update(delta) {
        super.update(delta);
        if (!this.active) return;
        if (this.player.stunned || this.player.downed
            || !this.player.alive) {
            this._expire('stunned'); return;
        }
        const now = this.scene.time.now;
        const frac = (now - this.startedAt) / this.expandMs;
        if (frac >= 1) { this._expire('expired'); return; }
        const front = this.radius * frac;
        const cx = this.player.x, cy = this.player.y - 10;
        const dmg = this.ringDamage * this.damageScaling()
            * this.shardDamageMult();
        for (const { group, zap }
            of this.scene.attackableGroups ?? []) {
            if (!zap) continue;
            for (const t of group.getChildren()) {
                if (t.dead || !t.active || this._hit.has(t)) continue;
                const d = Math.hypot(t.x - cx, t.y - cy);
                if (d > front + 24) continue;
                if (!hasLineOfSight(this.scene, cx, cy, t.x, t.y)) {
                    this._hit.add(t); continue;
                }
                this._hit.add(t);
                const len = d || 1;
                if (t.TakeDamage((t.x - cx) / len * this.knockStrength,
                    (t.y - cy) / len * this.knockStrength - 60,
                    dmg, 160, true, true, 'chimebell')) {
                    spawnHitSpark(this.scene, t.x, t.y, 0xfde68a);
                }
            }
        }
        this._draw(now);
    }
    _draw(now) {
        const g = this._gfx ??= this.scene.add.graphics()
            .setDepth(855);
        const cx = this.player.x, cy = this.player.y - 10;
        const frac = Math.max(0, Math.min(1,
            (now - this.startedAt) / this.expandMs));
        g.clear();
        g.lineStyle(2, 0xfde68a, 0.3)
            .strokeCircle(cx, cy, this.radius);
        g.lineStyle(6, 0xfde68a, 0.95)
            .strokeCircle(cx, cy, Math.max(8, this.radius * frac));
        g.fillStyle(0xfef3c7, 1).fillCircle(cx, cy, 10);
    }
    unequip() { this._expire('unequip'); this.destroy(); }
    destroy() {
        this._clearWatchers();
        this._expire('unequip');
        this._gfx?.destroy(); this._gfx = null;
        super.destroy();
    }
}
