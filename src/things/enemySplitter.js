import BaseEnemy from "./_baseEnemy.js";

// WORLD 2's splitter: a bulky emerald duck (40 HP) that splits into TWO
// swarmers on death. The build choice is single-target vs cleave: a
// shurikan throw or a sword swing kills the big body, then the two
// swarmers are already on top of the player — Aura, Multishot, Pierce,
// and the new shard-shop Chain line (+1 chain jump per level) clear the
// split, while a pure single-target build gets overwhelmed and has to
// spend a second throw or swing per child.
//
// Reuses existing mechanics only: the same DuckFloaty art as the other
// ducks (emerald tint + mid scale so it reads as a different, heavier
// animal), the base patrol() for slow ground movement, and the swarmer
// pool for the children (spawnSwarmerSingle — one swarmer per call, not
// the pack spawn). No new weapon systems, no movement/physics retuning
// — the walk speed and HP are this enemy's own AI values, same class as
// the charger's charge speed.
//
// Multiplayer: the split only runs on the host (puppets never die
// locally — hits route to the host, and the host's death broadcast
// brings the puppet down). The children register through the normal
// SpawnManager path, so the host's next state broadcast brings them
// up as puppets on non-hosts.
export default class Splitter extends BaseEnemy {
    constructor(scene, x, y, health = 40) {
        super(scene, x, y, 'duck', health);

        this.name = 'splitter';
        this.damage = 3;          // contact damage (base playerCollide)
        this.walkSpeed = 90;      // px/s — slow patrol, it lumbers at you
        this.setScale(0.45);      // bigger than a duck (0.3), same as charger
        this.setTint(0x00cc66);   // emerald — reads as "heavy" next to ducks
        // NOTE: scaleCollision is NOT called here — this.body is null until
        // the sprite joins the physics world (Group.add). It's called in
        // activate() instead, like the Turret does.
    }

    init() {
        // Slow patrol needs no setup beyond the base defaults.
    }

    activate(x, y, health = 40) {
        super.activate(x, y, health);
        this.setScale(0.45);
        this.setTint(0x00cc66); // activate() clears tint
        // Hitbox math: scaleCollision takes SOURCE px and the body displays
        // at source x scale, so (220, 280) -> 99x126 on screen, snug to the
        // visible body (a full-frame body would be 128x144).
        this.scaleCollision(220, 280);
        this.speed = this.walkSpeed;
        return true;
    }

    // After the base hit-flash clears the tint, restore the emerald.
    restoreTint() {
        this.setTint(0x00cc66);
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead || this.stunned) return;
        // Remote puppet: no patrol.
        if (this.isRemote) return;
        this.speed = this.walkSpeed;
        this.patrol(time);
        this.flipX = this.direction > 0;
    }

    // The split: two swarmers pop out at half-tile offsets when the big
    // body dies, then the normal die() bounty + deactivate runs. Host
    // only (see the header): a puppet's die() is driven by the host's
    // broadcast, and its children arrive the same way.
    die(player) {
        if (!this.isRemote) {
            const sm = this.scene.spawnManager;
            sm?.spawnSwarmerSingle(this.x - 40, this.y - 10, 3);
            sm?.spawnSwarmerSingle(this.x + 40, this.y - 10, 3);
        }
        super.die(player);
    }
}
