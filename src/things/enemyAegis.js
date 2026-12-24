import BaseEnemy from "./_baseEnemy.js";
import { onShieldBlock } from "./combatFeel.js";

// WORLD 3 — the Aegis: a shield-bearer that forces BURST builds.
//
// The shield is ALWAYS up on the facing side (unlike the charger, whose
// shield drops while it recovers): a frontal hit flashes the shield and
// deals nothing, a rear hit goes through. The Aegis turns SLOWLY — it
// re-faces the player at most once per 1.2s — so dashing behind it opens
// a rear window. The window is why the counter is BURST damage (a few
// big hits inside one window), not chip damage: a dozen small hits can't
// kill it before it turns. Aura zaps do NOT bypass the shield — aura goes
// through the same enemyHit → TakeDamage(knockback) path as a sword
// swing, so a frontal zap is blocked like a frontal swing.
//
// Same traversal rules as the other ground patrollers (inherited patrol(),
// 70 speed — slower than the player, so the flank is always reachable).
// No movement/physics retuning — the turn cooldown and the shield are
// enemy AI values, same class as the charger's wind-up.
export default class Aegis extends BaseEnemy {
    constructor(scene, x, y, health = 20) {
        super(scene, x, y, 'bat', health);

        this.name = 'aegis';
        this.damage = 10;       // contact damage (base playerCollide)
        this.speed = 70;        // slow patrol — the flank stays reachable
        this.turnCooldown = 1200; // ms between facing updates
        this.turnTimer = 0;
        this.setTint(0x7e57c2);  // deep purple — reads as "armored"
        this.persistentTint = 0x7e57c2;
        this.setScale(1.2);
        // NOTE: scaleCollision is NOT called here — this.body is null until
        // the sprite joins the physics world (Group.add). It's called in
        // activate() instead, like the Boss does.
    }

    activate(x, y, health = 20) {
        super.activate(x, y, health);
        this.setScale(1.2);
        this.scaleCollision(32, 32);
        this.turnTimer = 0;
        this.restoreTint(); // activate() clears tint
        return true;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.isRemote) {
            this.faceSpriteDirection();
            return;
        }
        if (this.aiBlocked()) return;
        // Re-face the player at most once per turnCooldown. Between turns
        // the shield keeps facing the old direction — that's the rear
        // window.
        const now = this.scene.time.now;
        if (this.player && now - this.turnTimer >= this.turnCooldown) {
            this.direction = this.player.x >= this.x ? 1 : -1;
            this.turnTimer = now;
        }
        this.patrol(time);
        this.faceSpriteDirection();
    }

    // Same shield shape as the charger (TakeDamage override, frontal =
    // knockback x pointing against the facing direction), minus the
    // charger's shieldDown state — the Aegis shield never drops.
    // allowLifesteal passes straight through to BaseEnemy.TakeDamage.
    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        // Puppet: route and let the host's Aegis judge frontal vs
        // rear — the puppet's direction can lag the host's turn.
        if (this.isRemote) return super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        if (this.dead || !this.canDamage) return false;
        const frontal = x !== 0 && Math.sign(x) === -this.direction;
        if (frontal) {
            this.flashShield();
            return true; // registered as a hit, deals nothing
        }
        return super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
    }

    flashShield() {
        // Pillar 7: clang + arc flash on the shield side, so an
        // absorbed hit reads/sounds different from a landed one.
        onShieldBlock(this);
        this.setTint(0xbbdefb);
        this.scene?.time.delayedCall(120, () => {
            if (!this.dead) this.restoreTint();
        });
    }

    restoreTint() {
        this.setTint(this.persistentTint);
    }
}
