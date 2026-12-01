import BaseEnemy from "./_baseEnemy.js";

export default class Duck extends BaseEnemy {
    constructor(scene, x, y, health) {
        super(scene, x, y, 'duck');
        this.maxHealth = health;
        this.health = health;

        this.setScale(.3);

        // Contact hit: same shape as the base playerCollide, just
        // harder — 600 knockback, 5 damage (base: 500 / 1). Set as
        // fields so the shared method does the work; no override.
        this.knockPower = 600;
        this.damage = 5;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        // Remote puppet: BaseEnemy.preUpdate already lerped toward
        // the host position — no patrol, no chase.
        if (this.isRemote) return;
        this.patrol(time);
        this.chasePlayer(time);
    }

}