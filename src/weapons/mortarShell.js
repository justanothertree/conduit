import { playHitSound, playSound } from "../things/soundUtils.js";
import { changeCollision } from "../myFunctions.js";
import WeaponProjectile from "./_baseWeaponProjectile.js";
import { spawnHitSpark, spawnWallSpark } from "../things/combatFeel.js";
import { ensureWeaponTextures } from "./weaponTextures.js";

// Echo Mortar shell (Pillar 2): a lobbed explosive with a
// readable bounce, a blink-telegraphed arm, then a delayed
// shockwave ring (plus a weaker echo ring) that hits behind
// cover. Punishes stationary boss phases: plant the shell where
// the boss is about to sit, the rings do the rest.
//
// WALL / LOS RULE (documented, provisional numbers): the shell
// itself collides with solid tile walls and bounces off them —
// it never passes through a wall, so placement still needs a
// real arc over/around cover. The shockwave ring is a ground
// shockwave: within its radius it ignores line of sight and
// hits behind cover and energy slabs (that is the weapon's
// identity, the inverse of the Prism Lance). The bound is the
// radius cap plus readability: the arm phase blinks the full
// ring radius for 350ms before detonation, and the ring expands
// over 320ms instead of hitting instantly, so anything that can
// move can leave; only stationary phases eat both rings.
//
// Provisional numbers: lob speed 600 + 190 up-bias, gravity arc,
// 2 bounces (damped), 350ms arm, ring radius 150, ring damage
// 8, echo ring 4 after 550ms, direct shell hit 2.
export const MORTAR = {
    ringDamage: 8,       // provisional
    echoDamage: 4,       // provisional
    directDamage: 2,     // provisional
    radius: 150,         // provisional px
    armMs: 350,          // provisional telegraph
    ringMs: 320,         // provisional expansion
    echoDelayMs: 550,    // provisional
    maxBounces: 2,       // provisional
    fuseMs: 2000,        // provisional hard cap to arm
};

// One expanding shockwave ring. Owner version damages enemies as
// the ring front reaches them; guest version (visualOnly) only
// draws. Enemies are hit at most once per ring.
export function spawnShockwaveRing(scene, x, y, opts = {}) {
    if (!scene?.add) return null;
    const radius = opts.radius ?? MORTAR.radius;
    const damage = opts.damage ?? MORTAR.ringDamage;
    const visualOnly = !!opts.visualOnly;
    const color = opts.color ?? 0xfb923c;
    const gfx = scene.add.graphics().setDepth(855);
    const hit = new Set();
    const state = { r: 0, done: false };
    const tick = () => {
        if (state.done) return;
        gfx.clear();
        gfx.lineStyle(10, color, 0.35);
        gfx.strokeCircle(x, y, Math.max(1, state.r));
        gfx.lineStyle(4, 0xffffff, 0.9);
        gfx.strokeCircle(x, y, Math.max(1, state.r));
        gfx.fillStyle(color, 0.10);
        gfx.fillCircle(x, y, Math.max(1, state.r));
        if (visualOnly) return;
        for (const { group, zap } of scene.attackableGroups ?? []) {
            if (!zap) continue;
            for (const target of group.getChildren()) {
                if (target.dead || !target.active || hit.has(target)) {
                    continue;
                }
                const d = Math.hypot(target.x - x, target.y - y);
                // Ring front has reached the target (body slack so
                // big bosses are hit when the ring touches them).
                if (d <= state.r + 24) {
                    hit.add(target);
                    target.TakeDamage(
                        (target.x - x) * 2, -120, damage, 300,
                        opts.allowLifesteal ?? true, true, opts.source ?? 'echomortar');
                    spawnHitSpark(scene, target.x, target.y, color);
                }
            }
        }
    };
    scene.events.on('update', tick);
    const obj = { r: 0 };
    // Idempotent cleanup (Milestone A fix 5): scene shutdown
    // mid-ring used to leak the update listener + tweens into
    // the rebuilt scene. Normal completion removes the
    // shutdown listener so it cannot accumulate either.
    let ringTween = null;
    let fadeTween = null;
    const cleanup = () => {
        if (state.cleaned) return;
        state.cleaned = true;
        state.done = true;
        scene.events.off('update', tick);
        scene.events.off('shutdown', cleanup);
        ringTween?.stop?.();
        fadeTween?.stop?.();
        gfx.destroy?.();
    };
    scene.events.once('shutdown', cleanup);
    ringTween = scene.tweens.add({
        targets: obj, r: radius, duration: MORTAR.ringMs,
        ease: 'Cubic.easeOut',
        onUpdate: () => { state.r = obj.r; },
        onComplete: () => {
            if (state.cleaned) return;
            // Final full-radius tick: at low frame rates the
            // tween can complete between update ticks, and the
            // ring would never test its targets (observed in
            // headless smoke: echo ring hit nothing at timeScale
            // 4). A stationary target inside the radius must
            // always eat the ring.
            state.r = radius;
            tick();
            state.done = true;
            scene.events.off('update', tick);
            fadeTween = scene.tweens.add({
                targets: gfx, alpha: 0, duration: 160,
                onComplete: cleanup,
            });
        },
    });
    return gfx;
}

export default class MortarShell extends WeaponProjectile {
    constructor(scene, x, y, player, weapon, opts = {}) {
        ensureWeaponTextures(scene);
        super(scene, x, y, 'mortarshell', player, weapon);
        this.baseDamage = opts.damage ?? MORTAR.directDamage;
        this.visualOnly = !!opts.visualOnly;
        this.destroyOnHit = false;
        this.hitSoundId = 'clinksound';
        this.maxBounces = opts.maxBounces ?? MORTAR.maxBounces;
        this.radius = opts.radius ?? MORTAR.radius;
        this.echoFull = !!opts.echoFull;       // upgrade B
        this.directDetonate = !!opts.directDetonate; // upgrade C
        this.bounces = 0;
        this.armed = false;
        this.detonated = false;
        this._bornAt = scene.time.now;
        changeCollision(this, this.width / 1.7, this.height / 1.7);
        // Gravity arc (world gravity 720); bounce handled
        // manually in _bounce so each bounce is readable and
        // counted, never a physics rattle.
        this.allowGravity = true;
        this.setBounce(0);
        this.setScale(0.85);
        scene.tweens.add({
            targets: this, angle: 360, duration: 700,
            repeat: -1, ease: 'Linear',
        });
        // Fuse cap: a shell that somehow never bounces (lobbed
        // into a pit, wedged) still arms and detonates.
        this._fuse = scene.time.delayedCall(MORTAR.fuseMs,
            () => this._arm());
    }

    lobAt(velocity) {
        this.setVelocity(velocity.x, velocity.y);
    }

    enemyHit(enemy, stunDuration = 300) {
        if (this.visualOnly || this.detonated) return;
        if (!this.canHit(enemy)) return;
        if (this.directDetonate && !this.armed) {
            // Upgrade C: direct impact detonates instantly at
            // +50% ring damage — the skill-shot payoff.
            this._detonate(1.5);
            return;
        }
        const vx = this.body.velocity.x * 0.1;
        const vy = this.body.velocity.y * 0.1;
        if (enemy.TakeDamage(vx, vy, this.damage(), stunDuration,
            true, true, 'echomortar')) {
            playHitSound(this.scene, this.hitSoundId, { detune: -200 });
            spawnHitSpark(this.scene, enemy.x, enemy.y, 0xfb923c);
        }
        // Shell keeps flying (pass-through direct hit); the ring
        // is the real damage.
    }

    bulletHit(target) {
        if (this.visualOnly) return;
        super.bulletHit(target);
    }

    itemHit(item) {
        if (this.visualOnly) return;
        super.itemHit(item);
    }

    touchWall() { this._bounce(); }
    platformHit() { this._bounce(); }

    _bounce() {
        if (!this.active || this.armed || this.detonated) return;
        const now = this.scene.time.now;
        // Overlap + collider can both fire for one contact.
        if (now - (this._lastBounceAt ?? -1e9) < 90) return;
        this._lastBounceAt = now;
        this.bounces++;
        if (!this.visualOnly) {
            spawnWallSpark(this.scene, this.x, this.y);
            playSound(this.scene, 'clinksound',
                { volume: 0.3, detune: -400 + this.bounces * 200 });
        }
        if (this.bounces > this.maxBounces) {
            this._arm();
            return;
        }
        const body = this.body;
        if (!body) return;
        // Readable damped reflect off the touched face.
        let vx = body.velocity.x, vy = body.velocity.y;
        if (body.blocked.left || body.touching.left) {
            vx = Math.abs(vx) * 0.55;
        } else if (body.blocked.right || body.touching.right) {
            vx = -Math.abs(vx) * 0.55;
        }
        if (body.blocked.up || body.touching.up) {
            vy = Math.abs(vy) * 0.4;
        } else if (body.blocked.down || body.touching.down) {
            vy = -Math.max(Math.abs(vy) * 0.5, 190);
            vx *= 0.75;
        }
        this.setVelocity(vx, vy);
    }

    _arm() {
        if (!this.active || this.armed || this.detonated) return;
        this.armed = true;
        this.scene.time.removeEvent(this._fuse);
        // Settle: kill horizontal drift, let gravity seat it.
        this.setVelocity((this.body?.velocity.x ?? 0) * 0.15,
            Math.min(this.body?.velocity.y ?? 0, 60));
        if (!this.visualOnly) {
            playSound(this.scene, 'clinksound2',
                { volume: 0.35, detune: 800 });
        }
        // Blink telegraph: full ring radius, pulsing, with a
        // shrinking inner circle counting to detonation. The
        // blast area is never invisible.
        const scene = this.scene;
        this._tele = scene.add.graphics().setDepth(854);
        const born = scene.time.now;
        const draw = () => {
            if (!this._tele?.active) return;
            const t = (scene.time.now - born) / MORTAR.armMs;
            const blink = Math.sin(scene.time.now / 45) > 0;
            const g = this._tele;
            g.clear();
            g.lineStyle(3, 0xfb923c, blink ? 0.95 : 0.35);
            g.strokeCircle(this.x, this.y, this.radius);
            g.fillStyle(0xfb923c, blink ? 0.13 : 0.05);
            g.fillCircle(this.x, this.y, this.radius);
            g.lineStyle(3, 0xffffff, 0.9);
            g.strokeCircle(this.x, this.y,
                Math.max(4, this.radius * (1 - Math.min(1, t))));
        };
        this._teleDraw = draw;
        scene.events.on('update', draw);
        draw();
        this._armTimer = scene.time.delayedCall(MORTAR.armMs,
            () => this._detonate(1));
    }

    _detonate(mult) {
        if (!this.active || !this.scene || this.detonated) return;
        this.detonated = true;
        const scene = this.scene;
        const x = this.x, y = this.y;
        if (this._teleDraw) scene.events.off('update', this._teleDraw);
        this._tele?.destroy();
        scene.time.removeEvent(this._fuse);
        const rings = this.echoFull ? 3 : 2;
        if (!this.visualOnly) {
            // Guests draw the rings from this packet (owner
            // position is authoritative; their shell may have
            // bounced a few px differently).
            this.weapon?.emitAttack('echomortarBoom', {
                x: Math.round(x), y: Math.round(y),
                radius: this.radius, rings,
            }, true);
            playSound(scene, 'energysound',
                { volume: 0.5, detune: -700 });
            spawnHitSpark(scene, x, y, 0xfb923c, true);
            const scale = this.weapon && this.weapon.baseDamage
                ? this.weapon.damage() / this.weapon.baseDamage : 1;
            spawnShockwaveRing(scene, x, y, {
                radius: this.radius,
                damage: MORTAR.ringDamage * mult * scale,
                allowLifesteal: true,
            });
            // Delayed echo rings (fix 5): cancelled on scene
            // shutdown, and ignored if the Arena encounter
            // changed since detonation (boss died / next run
            // started inside the echo delay — the ring must
            // not damage the next fight). Non-Arena scenes
            // have no encounter id and keep old behaviour.
            const encounter = scene.arenaEncounterId?.();
            const echoTimers = [];
            const cancelEchoes = () => {
                for (const t of echoTimers) {
                    scene.time?.removeEvent?.(t);
                }
                echoTimers.length = 0;
            };
            scene.events.once('shutdown', cancelEchoes);
            let echoesLeft = this.echoFull ? 2 : 1;
            const echoDone = () => {
                if (--echoesLeft <= 0) {
                    scene.events.off('shutdown', cancelEchoes);
                }
            };
            const echoAlive = () => scene.sys?.isActive()
                && scene.arenaEncounterId?.() === encounter;
            echoTimers.push(scene.time.delayedCall(
                MORTAR.echoDelayMs, () => {
                    echoDone();
                    if (!echoAlive()) return;
                    playSound(scene, 'energysound',
                        { volume: 0.35, detune: -400 });
                    spawnShockwaveRing(scene, x, y, {
                        radius: this.radius, color: 0xfacc15,
                        damage: (this.echoFull
                            ? MORTAR.ringDamage : MORTAR.echoDamage)
                            * mult * scale,
                        allowLifesteal: false, source: 'echoring',
                    });
                }));
            if (this.echoFull) {
                echoTimers.push(scene.time.delayedCall(
                    MORTAR.echoDelayMs * 2, () => {
                        echoDone();
                        if (!echoAlive()) return;
                        spawnShockwaveRing(scene, x, y, {
                            radius: this.radius, color: 0xfde68a,
                            damage: MORTAR.echoDamage * mult * scale,
                            allowLifesteal: false,
                            source: 'echoring',
                        });
                    }));
            }
        }
        this.destroy();
    }

    destroy() {
        // Cancel both timers: a remote echomortarBoom can destroy
        // a visualOnly shell while its arm timer is still pending;
        // firing into a destroyed shell threw.
        this.scene?.time?.removeEvent(this._fuse);
        this.scene?.time?.removeEvent(this._armTimer);
        this._fuse = null;
        this._armTimer = null;
        if (this._teleDraw) {
            this.scene?.events?.off('update', this._teleDraw);
            this._teleDraw = null;
        }
        this._tele?.destroy();
        this._tele = null;
        super.destroy();
    }
}
