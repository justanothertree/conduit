import { playSound } from "./soundUtils.js";
import { wrapInWorldBounds } from "../myFunctions.js";

export default class Pickup extends Phaser.Physics.Arcade.Sprite {
    constructor(scene, x, y, id = 'coin') {
        super(scene, x, y, id)
        scene.add.existing(this);
        scene.physics.add.existing(this);

        this.pickupSound = 'pickup';
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        wrapInWorldBounds(this);
    }


    playerCollide(player) { }

    playPickupSound() {
        playSound(this.scene, this.pickupSound);
    }

    hit(player, damage, velocity) {
        // Plain scalar math — velocity may be a Phaser Vector2 (projectile
        // hits) or the plain {x, y} getKnockBack now returns (melee hits);
        // either way only .x/.y are read.
        this.setVelocity(velocity.x * 0.2, velocity.y * 0.2);
    }
}