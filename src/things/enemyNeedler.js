import BaseEnemy from "./_baseEnemy.js";
import { onShieldBlock } from "./combatFeel.js";

// WORLD 3 — the Needler: a stationary sniper that forces RANGED builds.
//
// It never moves — it sits on high ledges and fires fast aimed
// needles at 900px range, with the shared 400ms telegraph flash.
// The counter is ranged damage: shuriken, aura, or a thrown weapon.
// The ledges turned out reachable (wall-run, plain jump), so the
// ranged counter is enforced in TakeDamage instead: melee hits
// whiff wherever the player stands. Unlike the Harrier — which
// dives into melee range and can be punished on the ground — the
// Needler never comes down, so there is no melee answer at all.
//
// The shot is the shared tryRangedShot/telegraphShot pair (same field
// names as the turret: nextShot/fireRange/fireRate/windUp) and the
// shared turret-family shot (BaseEnemy.fireAimedShot). No gravity
// (needlerGroup sets allowGravity: false, like the turret) and
// immovable (like the turret) — a knockbacked Needler would fall off
// its ledge. No movement/physics retuning — the range, rate, and
// telegraph are enemy AI values.
export default class Needler extends BaseEnemy {
    constructor(scene, x, y, health = 8) {
        super(scene, x, y, 'bat', health);

        this.name = 'needler';
        this.damage = 6;        // contact damage (irrelevant — it never moves)
        this.speed = 0;
        this.fireRange = 900;   // px — only shoots when the player is near
        this.fireRate = 2600;   // ms between shots
        this.windUp = 400;      // ms telegraph flash before the shot
        this.nextShot = 0;
        this.setTint(0xff8a65);  // warm orange — reads as "sniper"
        this.persistentTint = 0xff8a65;
        this.setScale(1.1);
        // NOTE: scaleCollision is NOT called here — this.body is null until
        // the sprite joins the physics world (Group.add). It's called in
        // activate() instead, like the Boss does.
    }

    activate(x, y, health = 8) {
        super.activate(x, y, health);
        this.setScale(1.1);
        this.scaleCollision(28, 28);
        this.setVelocity(0, 0);
        this.nextShot = this.scene.time.now + 1200; // a beat before it starts
        this.windingUp = false;
        this.restoreTint(); // activate() clears tint
        return true;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        // Remote puppet: no telegraph, no shooting. The delayed wind-up
        // completion below also checks isRemote via fireAimedShot.
        if (this.aiBlocked()) return;
        this.facePlayer();
        if (!this.player || this.windingUp) return;
        // Stationary: never moves. The only AI is the shared ranged shot.
        this.setVelocity(0, 0);
        this.tryRangedShot(() => this.shoot());
    }

    facePlayer() {
        const target = this.nearestPlayer();
        if (!target) return;
        this.flipX = target.x < this.x;
    }

    // One fast aimed needle at the nearest live player — the shared
    // turret-family shot (see BaseEnemy.fireAimedShot).
    shoot() {
        this.fireAimedShot(700);
    }

    // Projectile-only damage: the perches turned out reachable
    // (wall-run to needler 1, plain jump to needler 3), so placement
    // alone can't enforce the ranged counter — melee hits whiff
    // wherever the player stands. Puppets route to the host with
    // the projectile flag; the host's copy judges.
    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        if (!this.isRemote && !projectile) {
            // Pillar 7: melee whiff clangs off the perch armour
            // instead of silently doing nothing (throttled in
            // onShieldBlock). Damage rule unchanged.
            onShieldBlock(this);
            return false;
        }
        return super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
    }

    restoreTint() {
        this.setTint(this.persistentTint);
    }
}
