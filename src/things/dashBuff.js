import Pickup from "./Pickup";

export default class DashBuff extends Pickup {
    constructor(scene, x, y) {
        super(scene, x, y, 'coin');
        this.setScale(.4)
        this.setTint(0x0000FF)

        // Small fixed shake around the spawn x. (The old onRepeat
        // re-rolled a randomShake field the tween never re-read —
        // its end value is captured at creation — so it did nothing;
        // a real ±50 re-roll would also fling the pickup around.)
        this.scene.add.tween({
            targets: this,
            duration: 150,
            x: this.x + Phaser.Math.Between(-5, 5),
            yoyo: true,
            repeat: -1,
        })
    }

    playerCollide(player) {
        player.dashBuff();
        this.playPickupSound();
        this.emit('pickup');
        this.destroy();
    }

    hit() {}
}