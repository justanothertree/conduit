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