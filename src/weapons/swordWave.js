import WeaponProjectile from "./_baseWeaponProjectile";

export default class SwordWave extends WeaponProjectile {
    constructor (scene, x, y, player, weapon) {
        super(scene, x, y, 'swordwave', player, weapon);
        this.baseDamage = 2;
        this.setScale(.11);
        this.play('swordwave');
        // The wave passes through tile walls for its 600ms life
        // (the old behavior; the LOS wall-stop added to the base
        // projectile killed it on the first wall). ignoreWall
        // makes the tilemap collider's process callback in
        // _basegame return false, so there is no physical
        // separation either. That callback still invokes
        // touchWall BEFORE checking ignoreWall, hence the
        // override below. destroyOnHit stays true on purpose:
        // flipping it would also stop platformHit destroying
        // the wave on walkable platforms, a separate behavior.
        this.ignoreWall = true;

        scene.time.delayedCall(600, () => {
            this.destroy();
        })
    }

    touchWall() {
        // No-op: the base implementation sparks and (with
        // destroyOnHit) destroys. Passing through a wall tile
        // fires this every frame, so no spark either.
    }
}
