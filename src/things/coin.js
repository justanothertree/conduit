import Pickup from "./Pickup.js";

// Bounce restitution for a dropped coin. Was .99 (near-elastic):
// with no settle threshold the egg bounced floor-to-spawn-height
// essentially forever, strobing between the two extremes — the
// "glitching between two places" Yaya reported. .62 keeps a lively
// first bounce, then preUpdate settles it once the rebound is small.
export const COIN_BOUNCE = .62;
const SETTLE_REBOUND = 180; // px/s upward rebound below which we rest

export default class Coin extends Pickup {
    constructor(scene, x, y) {
        super(scene, x, y, 'coin');
        this.settled = false;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        // Settle: touching the floor with only a small rebound left
        // means the bounce has decayed — rest instead of micro-
        // bouncing forever. Float coins (gravity off) never touch,
        // so they keep hovering/spinning as placed.
        // Detect the bounce by its velocity sign flip: blocked.down
        // is set during the physics step and already cleared by the
        // time this preUpdate runs, so it can't be read here.
        const vy = this.body?.velocity.y ?? 0;
        const bounced = this._prevVy > 60 && vy < 0;
        this._prevVy = vy;
        if (!this.settled && this.body?.allowGravity
            && bounced && Math.abs(vy) < SETTLE_REBOUND) {
            this.settled = true;
            this.setBounce(0, 0);
            this.setVelocityY(0);
            // Stop the spin and come to rest upright.
            this.spinTween?.stop();
            // Shortest angular path upright (350deg -> 360, not
            // a near-full spin back to 0).
            const upright = Math.round(this.angle / 360) * 360;
            this.scene.tweens.add({
                targets: this, angle: upright, duration: 180,
                ease: 'Sine.easeOut',
            });
        }
    }

    hit(player, damage, velocity) {
        // Knocked loose again: re-arm the bounce so it can scatter
        // and re-settle instead of sliding dead.
        this.settled = false;
        this.setBounce(COIN_BOUNCE);
        // Restart the spin the settle stopped (float coins keep
        // theirs; a stopped tween resumes from current angle).
        if (this.spinTween && !this.spinTween.isPlaying()) {
            this.spinTween.restart();
        }
        super.hit(player, damage, velocity);
    }

    playerCollide(player) {

        player.updateMoney(5);
        player.adjustHealth(5);
        this.playPickupSound();
        this.emit('pickup');
        this.destroy();
    }
}
