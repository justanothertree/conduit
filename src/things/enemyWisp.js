import BaseEnemy from "./_baseEnemy.js";

// WORLD 3 — the Wisp: a ghost that forces COOLDOWN builds.
//
// It cycles 2.5s intangible / 1.2s solid. Intangible it drifts slowly
// toward the player and can't be hit (canDamage = false, translucent);
// solid it stops, becomes vulnerable, and fires one slow heavy bolt —
// and while solid it takes DOUBLE damage. The window is short, so the
// reward for landing hits inside it is doubled: fast attackers (low
// cooldowns) get two throws per solid window, slow heavy weapons get
// one big doubled hit. The telegraph IS the state change — it turns
// opaque the moment it becomes hittable, so the window is readable.
//
// No gravity (wispGroup sets allowGravity: false, like the turret) —
// the drift is free flight, and when solid it holds still in the air.
// No movement/physics retuning — the cycle times and the drift speed
// are enemy AI values, same class as the charger's wind-up.
export default class Wisp extends BaseEnemy {
    constructor(scene, x, y, health = 10) {
        super(scene, x, y, 'bat', health);

        this.name = 'wisp';
        this.damage = 10;       // contact damage while solid
        this.speed = 60;        // intangible drift speed
        this.solidDuration = 1200;     // ms solid (vulnerable, fires)
        this.intangibleDuration = 2500; // ms intangible (drifts, invulnerable)
        this.solid = false;
        this.stateTimer = 0;
        this.setTint(0x4dd0e1);  // cyan — reads as "ghostly"
        this.persistentTint = 0x4dd0e1;
        this.setAlpha(0.5);
        this.setScale(1.1);
        // NOTE: scaleCollision is NOT called here — this.body is null until
        // the sprite joins the physics world (Group.add). It's called in
        // activate() instead, like the Boss does.
    }

    activate(x, y, health = 10) {
        super.activate(x, y, health);
        this.setScale(1.1);
        this.scaleCollision(28, 28);
        // Start intangible: the player meets a ghost they can't hit,
        // watches it drift, then it solidifies — the state change is the
        // telegraph.
        this.solid = false;
        this.canDamage = false;
        this.setAlpha(0.5);
        this.stateTimer = this.scene.time.now + this.intangibleDuration;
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
        const now = this.scene.time.now;
        if (now >= this.stateTimer) {
            if (this.solid) {
                // Solid → intangible: drift again, invulnerable.
                this.solid = false;
                this.canDamage = false;
                this.setAlpha(0.5);
                this.stateTimer = now + this.intangibleDuration;
            } else {
                // Intangible → solid: stop, become vulnerable, and fire
                // one slow heavy bolt at the player.
                this.solid = true;
                this.canDamage = true;
                this.setAlpha(1);
                this.stateTimer = now + this.solidDuration;
                this.fireBolt();
            }
        }
        if (!this.solid) {
            // Pillar 7 pre-solid warning: alpha pulses faster in
            // the last 450ms before solidifying (and firing), so
            // the bolt has a readable windup. Cycle times and
            // drift are unchanged; guests get the solidify ping
            // + gold weak ring from the synced solid flag.
            const untilSolid = this.stateTimer - now;
            this.setAlpha(untilSolid < 450
                ? 0.62 + Math.sin(now / 45) * 0.3 : 0.5);
            // Intangible drift: slow, toward the player, no gravity.
            const target = this.nearestPlayer() ?? this.player;
            if (target) {
                const dx = target.x - this.x;
                const dy = target.y - this.y;
                const len = Math.hypot(dx, dy) || 1;
                this.setVelocity((dx / len) * this.speed, (dy / len) * this.speed * 0.5);
            }
            this.faceSpriteDirection();
            return;
        }
        // Solid: hold still and be a target.
        this.setVelocity(0, 0);
        this.faceSpriteDirection();
    }

    // One slow heavy bolt at the nearest live player (the shared
    // turret-family shot — BaseEnemy.fireAimedShot).
    fireBolt() {
        this.fireAimedShot(260);
    }

    // Double damage while solid; nothing while intangible (canDamage is
    // false there too, so the base TakeDamage would reject it anyway —
    // this check is the belt to those braces).
    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        // Puppet: the local solid/canDamage may be stale (the state
        // sync needs the updated server) — route the hit undoubled
        // and let the host's Wisp decide solid + double damage.
        // Gating here on the puppet's solid made Wisps unhittable
        // for every non-host: activate() starts intangible and the
        // puppet branch of preUpdate never cycles it.
        if (this.isRemote) {
            if (this.dead) return false;
            this.routeHitToHost(x, y, damage, stunDuration, projectile);
            return true;
        }
        if (!this.solid) return false;
        return super.TakeDamage(x, y, damage * 2, stunDuration, allowLifesteal, projectile, source);
    }

    // Contact damage only while solid: intangible it drifts through
    // the player as a ghost — standing inside it used to tick 10 HP
    // hits from an enemy that couldn't be hit back. Puppet solid
    // syncs from the host, so contact matches the host's state.
    playerCollide(player) {
        if (this.solid) super.playerCollide(player);
    }

    restoreTint() {
        this.setTint(this.persistentTint);
    }
}
