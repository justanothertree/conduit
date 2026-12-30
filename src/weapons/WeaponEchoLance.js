import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { hasLineOfSight, spawnHitSpark }
    from '../things/combatFeel.js';
import { playSound } from '../things/soundUtils.js';

// Echo Lance — double-tap line (Dec 30). Tap to lance a
// line toward your aim; 700ms later the SAME line echoes
// for a second hit, telegraphed the whole wait. Verb:
// BAIT THE ECHO — fire, then move so the echo catches
// what chased you. LOS-gated both strikes. The pending
// echo dies on stun/downed/death (watchers cleaned on
// expire/destroy). Provisional: 7 + 5 damage, 420px line,
// 700ms echo delay, 1500ms recast.
export const LANCE = {
    damage: 7, echoDamage: 5, range: 420,
    echoMs: 700, recastMs: 1500, halfWidth: 34,
};
let nextLanceId = 1;
export default class WeaponEchoLance extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, LANCE.damage);
        ensureWeaponTextures(scene);
        this.name = 'echolance';
        this.baseCooldown = LANCE.recastMs;
        this.spamAdd = 0;
        this.knockStrength = 220;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound2';
        this.active = false;
        this.lanceId = nextLanceId++;
        this._held = false;
        this.strikesDealt = 0;
        this.setStats();
    }
    setStats() {
        const u = GameManager.upgrades ?? {};
        this.range = u.lanceUpgradeA ? 520 : LANCE.range;
        this.echoMs = u.lanceUpgradeB ? 500 : LANCE.echoMs;
        this.lanceDamage = LANCE.damage + (u.lanceUpgradeC ? 2 : 0);
        this.echoDamage = LANCE.echoDamage
            + (u.lanceUpgradeC ? 1 : 0);
    }
    fire(pointer) {
        if (this._held) return;
        this._held = true;
        if (!this.canFire() || this.active) return;
        const { start, direction } = this.calculateShot(pointer, 1);
        const now = this.scene.time.now;
        this.active = true;
        this.lanceId = nextLanceId++;
        this.startedAt = now;
        this.echoed = false;
        this.from = { x: start.x, y: start.y };
        this.to = {
            x: start.x + direction.x * this.range,
            y: start.y + direction.y * this.range,
        };
        this._armWatchers();
        playSound(this.scene, 'clinksound2',
            { volume: 0.35, detune: 700 });
        this.startCooldown();
        this._strike(this.lanceDamage);
        this.emitAttack('echolance', {
            lanceId: this.lanceId,
            from: { x: Math.round(this.from.x),
                y: Math.round(this.from.y) },
            to: { x: Math.round(this.to.x),
                y: Math.round(this.to.y) },
            durMs: this.echoMs + 250,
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
        this.emitAttack('echolanceExpire',
            { lanceId: this.lanceId, reason }, true);
    }
    _strike(base) {
        const dmg = base * this.damageScaling()
            * this.shardDamageMult();
        const dx = this.to.x - this.from.x;
        const dy = this.to.y - this.from.y;
        const len2 = dx * dx + dy * dy || 1;
        for (const { group, zap }
            of this.scene.attackableGroups ?? []) {
            if (!zap) continue;
            for (const t of group.getChildren()) {
                if (t.dead || !t.active) continue;
                const tt = Math.max(0, Math.min(1,
                    ((t.x - this.from.x) * dx
                        + (t.y - this.from.y) * dy) / len2));
                const px = this.from.x + dx * tt;
                const py = this.from.y + dy * tt;
                if (Math.hypot(t.x - px, t.y - py)
                    > LANCE.halfWidth) continue;
                if (!hasLineOfSight(this.scene,
                    this.from.x, this.from.y, t.x, t.y)) continue;
                this.strikesDealt++;
                if (t.TakeDamage(
                    Math.sign(dx || 1) * this.knockStrength, -80,
                    dmg, 160, true, true, 'echolance')) {
                    spawnHitSpark(this.scene, t.x, t.y, 0xc4b5fd);
                }
            }
        }
    }
    update(delta) {
        super.update(delta);
        if (!this.active) return;
        if (this.player.stunned || this.player.downed
            || !this.player.alive) {
            this._expire('stunned'); return;
        }
        const now = this.scene.time.now;
        if (!this.echoed && now - this.startedAt >= this.echoMs) {
            this.echoed = true;
            playSound(this.scene, 'clinksound2',
                { volume: 0.3, detune: 1000 });
            this._strike(this.echoDamage);
        }
        if (now - this.startedAt >= this.echoMs + 250) {
            this._expire('expired'); return;
        }
        this._draw(now);
    }
    _draw(now) {
        const g = this._gfx ??= this.scene.add.graphics()
            .setDepth(855);
        const age = now - this.startedAt;
        g.clear();
        if (!this.echoed) {
            // Telegraph: dashed echo line + filling timer.
            g.lineStyle(3, 0xc4b5fd, 0.55);
            const steps = 14;
            for (let i = 0; i < steps; i += 2) {
                const a = i / steps, b = (i + 1) / steps;
                g.lineBetween(
                    this.from.x + (this.to.x - this.from.x) * a,
                    this.from.y + (this.to.y - this.from.y) * a,
                    this.from.x + (this.to.x - this.from.x) * b,
                    this.from.y + (this.to.y - this.from.y) * b);
            }
            g.lineStyle(7, 0xede9fe,
                0.35 + 0.6 * Math.min(1, age / this.echoMs));
        } else {
            g.lineStyle(9, 0xede9fe, 0.95);
        }
        g.lineBetween(this.from.x, this.from.y,
            this.to.x, this.to.y);
    }
    unequip() { this._expire('unequip'); this.destroy(); }
    destroy() {
        this._clearWatchers();
        this._expire('unequip');
        this._gfx?.destroy(); this._gfx = null;
        super.destroy();
    }
}
