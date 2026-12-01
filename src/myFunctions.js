export function getProperty(obj) {
    if (!obj) return;
    const props = obj.properties?.reduce((acc, prop) => {
        acc[prop.name] = prop.value;
        return acc;
    }, {});
    return props;
}

export function changeCollision(object, x, y, xOffset = 0, yOffset = 0) {
    if (!object.body) return;
    object.body.setSize(x, y);
    object.body.setOffset(
        ((object.width - x) / 2) + xOffset,
        ((object.height - y) / 2) + yOffset
    );
}

export function mapRangeClamped(value, inMin, inMax, outMin, outMax) {
    if (inMin === inMax) return outMin; // Avoid divide by zero

    // Normalize input range to 0–1
    let t = (value - inMin) / (inMax - inMin);

    // Clamp the normalized value
    t = Math.max(0, Math.min(1, t));

    // Remap to output range
    return outMin + (outMax - outMin) * t;
}

// The player / ghost animation mapping — the same flag → animation/frame
// chain lived copy-pasted in Player.animChooser and
// GhostPlayer.setGhostState. One copy now; the callers keep their own
// extras (the ghost's tint, its meditate emitter) via the returned
// branch name ('dead', 't', 'wj', 'm', 'ws', 'wr', 'd', 's', 'slam',
// 'jp', 'c', 'h', 'j', 'med', 'w', 'idle').
//
// `jumpIgnoreIfPlaying` differs per caller and is preserved exactly:
// the player replays 'dudejump' every frame (animChooser runs per
// frame, so play() with no flag restarts it — false is Phaser's
// default, verified in AnimationState.play), the ghost plays it once.
export function chooseDudeAnim(sprite, s, jumpIgnoreIfPlaying) {
    if (s.dead) { sprite.stop(); sprite.setFrame(22); return 'dead'; }
    if (s.t) { sprite.stop(); sprite.setFrame(16); return 't'; }
    if (s.wj) { sprite.play('dudetwist', true); return 'wj'; }
    if (s.m) { sprite.play('dudemantle', true); return 'm'; }
    if (s.ws) { sprite.stop(); sprite.setFrame(12); return 'ws'; }
    if (s.wr) { sprite.play('dudeclimb', true); return 'wr'; }
    if (s.d) { sprite.stop(); sprite.setFrame(11); return 'd'; }
    if (s.s && !s.j) { sprite.stop(); sprite.setFrame(9); return 's'; }
    if (s.slam) { sprite.stop(); sprite.setFrame(15); return 'slam'; }
    if (s.jp) { sprite.play('dudejump', jumpIgnoreIfPlaying); return 'jp'; }
    if (s.c) { sprite.stop(); sprite.setFrame(6); return 'c'; }
    if (s.h) { sprite.stop(); sprite.setFrame(10); return 'h'; }
    if (s.j) { sprite.stop(); sprite.setFrame(5); return 'j'; }
    if (s.med) { sprite.stop(); sprite.setFrame(23); return 'med'; }
    if (s.w) { sprite.play('dudewalk', true); return 'w'; }
    sprite.stop(); sprite.setFrame(0); return 'idle';
}

// Wrap a game object around the physics world bounds — the same block
// lived copy-pasted in Pickup.preUpdate and Bullet.preUpdate (bullets
// and pickups both wrap instead of despawning at the world edge).
export function wrapInWorldBounds(obj) {
    const bounds = obj.scene.physics.world.bounds;
    if (obj.x > bounds.x + bounds.width) {
        obj.x = bounds.x - obj.width;
    }
    if (obj.x + obj.width < bounds.x) {
        obj.x = bounds.x + bounds.width;
    }
    if (obj.y > bounds.y + bounds.height) {
        obj.y = bounds.y - obj.height;
    }
    if (obj.y + obj.height < bounds.y) {
        obj.y = bounds.y + bounds.height;
    }
}