import BaseEnemy from "./_baseEnemy.js";

// WORLD 1's flying bomber: a bat-variant that hovers above the fight and
// drops explosives straight down. The new combat problem is vertical
// awareness — turrets shoot at you, chargers dash at you, but the bomber
// punishes standing still: its bombs fall where you were, so you have to
// keep moving sideways. It never touches the ground, so melee has to
// reach up (or the shurikan does the work).
//
// Visibility: bombers used to hover at their spawn height, high
// enough to sit above a phone screen's top edge and go unnoticed
// until a bomb landed — so the hover now sits 128px below the spawn
// point (see hoverDrop), low enough to read on a phone screen. A
// ground shadow marker (dark ellipse with an orange ring) still sits
// on the floor directly below each bomber while the player is in its
// drop range, so the threat reads on the ground the player is
// actually looking at too. The marker is purely visual: it never
// damages, blocks, or changes the drop telegraph.
//
// Reuses existing mechanics only: bat flight (allowGravity false, same
// 'bat' art, orange tint so it reads as "explosive"), the turret's
// fireball pattern (Bullet + 'fireballsheet' + softBulletGroup, aimed
// straight down, 4s lifespan), and the base enemy's die() bounty +
// health bar. No new weapon systems, no movement/physics retuning —
// the hover drift and bob are this enemy's own AI values, same class as
// the turret's fire rate or the charger's charge speed.
export default class Bomber extends BaseEnemy {
    constructor(scene, x, y, health = 15) {
        super(scene, x, y, 'bat', health);

        this.name = 'bomber';
        this.damage = 3;          // contact damage (base playerCollide)
        this.driftSpeed = 60;     // px/s — slow hover toward the player
        this.dropRange = 700;     // px — only bombs when the player is near
        this.dropRate = 2800;     // ms between bomb drops
        this.windUp = 400;        // ms telegraph flash before the drop
        this.nextDrop = 0;
        this.windingUp = false;
        this.baseY = y;           // hover anchor — set properly in activate()
        // Hover sits this far BELOW the spawn point: at spawn height the
        // bomber floated above a phone screen's top edge and went
        // unnoticed until a bomb landed. 128px (4 tiles) keeps it in
        // frame over the fight while the bombs still fall far enough
        // to dodge. Applied in activate()/init(), which both run on
        // every (re)spawn.
        this.hoverDrop = 128;
        this.groundTop = null;    // floor below the bomber — scanned in activate()
        this.marker = null;       // ground shadow marker (created in activate)
        this.setTint(0xff8800);   // orange — reads as "explosive" next to bats
        this.persistentTint = 0xff8800;
        // NOTE: scaleCollision is NOT called here — this.body is null until
        // the sprite joins the physics world (Group.add). It's called in
        // activate() instead, like the Turret does.
    }

    init() {
        // Hover anchor refreshes on every (re)spawn; the drift/bob math
        // in preUpdate steers around it.
        this.baseY = this.y + this.hoverDrop;
    }

    activate(x, y, health = 15) {
        super.activate(x, y, health);
        this.restoreTint(); // activate() clears tint
        this.scaleCollision(40, 40); // body exists now (in the physics world)
        this.body.allowGravity = false;
        this.setVelocity(0, 0);
        this.baseY = y + this.hoverDrop;
        this.nextDrop = this.scene.time.now + 1500; // a beat before it starts
        this.windingUp = false;
        this.createMarker();
        return true;
    }

    // Ground shadow: scan the walls layer below the current position
    // for the floor (same pattern as the mini-boss's groundTop scan)
    // and put a dark ellipse with an orange ring on it, tracking the
    // bomber's x. No floor within 900px (over a pit) means no marker
    // rather than a marker floating in the void. Split out of
    // activate() so the puppet lifecycle can rebuild it on wake
    // (see setRemote).
    createMarker() {
        if (this.marker) return;
        this.groundTop = null;
        const walls = this.scene.walls;
        if (walls) {
            for (let py = this.y; py < this.y + 900; py += 8) {
                const tile = walls.getTileAtWorldXY(this.x, py);
                if (tile && tile.index !== -1) { this.groundTop = tile.pixelY; break; }
            }
        }
        if (this.groundTop !== null) {
            this.marker = this.scene.add.ellipse(this.x, this.groundTop - 2, 44, 12, 0x000000, 0.35)
                .setStrokeStyle(2, 0xff8800, 0.8)
                .setDepth(1)
                .setVisible(false);
        }
    }

    destroyMarker() {
        if (this.marker) { this.marker.destroy(); this.marker = null; }
    }

    // Puppet lifecycle: a puppet's preUpdate never touches the marker,
    // so a visible one would freeze on screen — destroy it when the
    // bomber becomes a puppet, and rebuild it when it wakes back into
    // AI. (deactivate() destroys it too.)
    setRemote(remote) {
        if (remote) this.destroyMarker();
        super.setRemote(remote);
        if (!remote) this.createMarker();
    }

    deactivate() {
        // The marker is a plain scene object, not a pooled child — destroy
        // it here so a deactivated bomber leaves no stale shadow behind.
        // activate() recreates it on the next spawn.
        this.destroyMarker();
        super.deactivate();
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        // Remote puppet: no hover, no marker, no bomb telegraph.
        if (this.aiBlocked()) return;
        this.hover(time);
        // The shadow tracks the bomber's x and only shows while the player
        // is in drop range — the same window the bomber can actually
        // attack in, so the marker appears exactly when it matters and
        // never clutters a room the player is just walking through.
        if (this.marker) {
            const near = this.player && this.distanceToPlayer() < this.dropRange;
            this.marker.setVisible(!!near);
            if (near) {
                this.marker.x = this.x;
                // Pillar 7: the ground marker swells while the
                // drop telegraph runs, matching the drop line
                // guests draw from the synced windingUp flag.
                const s = this.windingUp
                    ? 1.25 + Math.sin(time / 60) * 0.18 : 1;
                this.marker.setScale(s, s);
            }
        }
        if (!this.player || this.windingUp) return;
        const now = this.scene.time.now;
        if (now >= this.nextDrop && this.distanceToPlayer() < this.dropRange
            && this.canSeePlayer()) { // LOS rule: no bombing through walls
            // Telegraph: flash bright so the drop is fair to dodge —
            // the bomb falls where the player WAS, so moving sideways
            // during the flash is the whole counterplay.
            this.telegraphShot(() => this.dropBomb(), () => {
                this.nextDrop = this.scene.time.now + this.dropRate;
            });
        }
    }

    // Gentle hover: drift toward the nearest live player's x at
    // 60px/s, and hold altitude around the spawn height (minus the
    // hover drop) with a sine bob — the shared flier drift (see
    // BaseEnemy.hoverDrift).
    hover(time) {
        this.hoverDrift(time);
    }

    // One bomb straight down — the shared turret-family shot (see
    // BaseEnemy.fireAimedShot): fixed 90° angle, spawned 24px below
    // the bomber. Same projectile setup as the turret's aimed shots
    // (Bullet + 'fireballsheet' + softBulletGroup, 4s lifespan so
    // shots can't fall forever). It passes through platforms (the group
    // is walls: false, like the turret's), so the dodge is horizontal,
    // not hiding under cover.
    dropBomb() {
        this.fireAimedShot(380, 90, 24);
    }
}
