import BaseEnemy from "./_baseEnemy.js";

// FLOWLINE's ranged turret: a stationary emplacement guarding chokepoints.
// Watches for the player, telegraphs with a bright flash, then fires one
// aimed fireball on a timer — the same projectile pattern the boss uses
// (Bullet + 'fireballsheet' + SpawnManager.softBulletGroup, aimed with
// physics.velocityFromAngle). No new weapon systems.
//
// Extends _baseEnemy so die() pays the standard money bounty and the red
// health bar shows. Never moves: the body is gravity-less and immovable.
// Player movement/physics untouched.
export default class Turret extends BaseEnemy {
    constructor(scene, x, y, health = 25) {
        super(scene, x, y, 'turret', health);

        this.name = 'turret';
        this.damage = 3;          // contact damage (base playerCollide)
        this.fireRange = 750;     // px — only shoots when the player is near
        this.fireRate = 2400;     // ms between shots
        this.windUp = 350;        // ms telegraph flash before the shot
        this.nextShot = 0;
        this.windingUp = false;
        // NOTE: scaleCollision is NOT called here — this.body is null until
        // the sprite joins the physics world (Group.add). It's called in
        // activate() instead, like the Boss does.
    }

    init() {
        // Stationary — no patrol/chase behavior to configure.
    }

    activate(x, y, health = 25) {
        super.activate(x, y, health);
        this.clearTint();
        this.scaleCollision(60, 90); // body exists now (in the physics world)
        this.body.allowGravity = false;
        this.body.immovable = true;
        this.body.moves = false;
        this.setVelocity(0, 0);
        this.nextShot = this.scene.time.now + 1200; // a beat before it starts
        this.windingUp = false;
        return true;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        // Remote puppet: no telegraph, no shooting. The delayed
        // wind-up completion below also checks isRemote via shoot().
        if (this.aiBlocked()) return;
        this.facePlayer();
        if (!this.player || this.windingUp) return;
        this.tryRangedShot(() => this.shoot());
    }

    facePlayer() {
        const target = this.nearestPlayer();
        if (!target) return;
        this.flipX = target.x < this.x;
    }

    // One aimed fireball at the nearest live player — the shared
    // turret-family shot (see BaseEnemy.fireAimedShot).
    shoot() {
        this.fireAimedShot(450);
    }
}
