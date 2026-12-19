import BaseEnemy from "./_baseEnemy.js";

// WORLD 2's harrier: a cyan bat that hovers ~550px above the floor —
// out of melee reach — and dives at the player on a telegraphed run.
// The build choice is ranged vs melee: shurikans, dark orbs, and aura
// zaps (250-680px range) answer it while it hovers, while a melee-only
// build has to catch it mid-dive or in the low recover after the dive,
// when it climbs slowly back to altitude. Standing under it and
// swinging at air is the trap.
//
// Reuses existing mechanics only: the same 'bat' art as bats and
// bombers (cyan tint so it reads as a different, faster animal), the
// bomber's hover/drift shape, and the turret's yellow telegraph-flash
// convention. No new weapon systems, no movement/physics retuning —
// the hover height, dive speed, and timings are this enemy's own AI
// values, same class as the turret's fire rate.
export default class Harrier extends BaseEnemy {
    constructor(scene, x, y, health = 14) {
        super(scene, x, y, 'bat', health);

        this.name = 'harrier';
        this.damage = 3;          // contact damage (base playerCollide)
        this.driftSpeed = 70;     // px/s — slow hover toward the player
        this.diveRange = 700;     // px — only dives when the player is near
        this.diveSpeed = 520;     // px/s — the dive itself
        this.diveTime = 1500;     // ms the dive lasts — review fix for
        // 77a17a23: 550ms only carried the dive ~286px, so from the
        // ~576px hover it never reached a grounded player and the
        // dive-and-recover could never be punished. 1500ms carries it
        // 780px: the dive triggers inside 700px straight-line range,
        // so the floor (locked point + ~50px overshoot) is within
        // reach for every in-range dive, and the existing hitFloor
        // check in diving() still ends it early on contact — it lands
        // low and recovers there. Speed, telegraph, and recover time
        // are unchanged. Residual: a player who dashes away during
        // the 500ms windup can stretch the locked point past 780px —
        // then the dive ends mid-air instead of on the floor (a dodge
        // that worked, not a bug).
        this.windUp = 500;        // ms telegraph flash before the dive
        this.recoverTime = 1000;  // ms climbing slowly back to altitude
        this.state = 'hover';     // 'hover' | 'windup' | 'dive' | 'recover'
        this.nextDive = 0;
        this.stateEnd = 0;
        this.baseY = y;           // hover anchor — set properly in activate()
        this.diveTarget = null;   // player position locked at dive start
        this.setTint(0x66ccff);   // cyan — reads as "fast" next to bats
        this.persistentTint = 0x66ccff;
        // NOTE: scaleCollision is NOT called here — this.body is null until
        // the sprite joins the physics world (Group.add). It's called in
        // activate() instead, like the Turret does.
    }

    init() {
        // Hover anchor refreshes on every (re)spawn; the drift/bob math
        // in preUpdate steers around it.
        this.baseY = this.y;
    }

    activate(x, y, health = 14) {
        super.activate(x, y, health);
        this.restoreTint(); // activate() clears tint
        this.scaleCollision(40, 40); // body exists now (in the physics world)
        this.body.allowGravity = false;
        this.setVelocity(0, 0);
        this.baseY = y;
        this.state = 'hover';
        this.nextDive = this.scene.time.now + 1500; // a beat before it starts
        this.stateEnd = 0;
        this.diveTarget = null;
        return true;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        // Remote puppet: no hover, no dive state machine.
        if (this.aiBlocked()) return;
        const now = this.scene.time.now;
        switch (this.state) {
            case 'hover': this.hovering(time, now); break;
            case 'windup': this.windupStep(now); break;
            case 'dive': this.diving(now); break;
            case 'recover': this.recovering(time, now); break;
        }
    }

    // Gentle hover: drift toward the nearest live player's x at 70px/s
    // and hold altitude around the spawn height with a sine bob — the
    // shared flier drift (see BaseEnemy.hoverDrift).
    hovering(time, now) {
        this.hoverDrift(time);
        if (!this.player) return;
        if (now >= this.nextDive && this.distanceToPlayer() < this.diveRange
            && this.canSeePlayer()) { // LOS rule: no diving through walls
            // Telegraph: flash bright so the dive is fair to dodge —
            // same yellow convention as the turret, spitter, and bomber.
            this.state = 'windup';
            this.stateEnd = now + this.windUp;
            this.setVelocity(0, 0);
            this.setTint(0xfff176);
        }
    }

    windupStep(now) {
        if (now >= this.stateEnd) {
            // Lock the dive on the player's position at dive start, not
            // a live track: the dodge is sidestepping during the dive,
            // not outrunning a homing missile.
            const target = this.nearestPlayer() ?? this.player;
            // Review fix for 53227cdf (optional): only dive when the
            // target is below the harrier (dy > 0). A dive can't climb,
            // so diving at a player above just flies 780px upward into
            // empty air — cancel back to hover instead, telegraph
            // tint restored.
            if (target && target.y - this.y <= 0) {
                this.state = 'hover';
                this.nextDive = now + 2200;
                this.diveTarget = null;
                this.restoreTint();
                return;
            }
            this.diveTarget = target ? { x: target.x, y: target.y } : null;
            this.state = 'dive';
            this.stateEnd = now + this.diveTime;
            this.restoreTint();
            if (this.diveTarget) {
                const dx = this.diveTarget.x - this.x;
                const dy = this.diveTarget.y - this.y;
                const len = Math.sqrt(dx * dx + dy * dy) || 1;
                this.setVelocity(dx / len * this.diveSpeed, dy / len * this.diveSpeed);
            }
        }
    }

    diving(now) {
        // The dive ends on the timer, or early if it hits the floor —
        // either way it recovers low, in melee reach, instead of
        // teleporting back to altitude.
        const hitFloor = this.body?.blocked.down || this.body?.touching.down;
        if (now >= this.stateEnd || hitFloor) {
            this.state = 'recover';
            this.stateEnd = now + this.recoverTime;
            this.setVelocity(0, 0);
        }
    }

    recovering(time, now) {
        // Climb slowly back toward the hover anchor — the melee window:
        // it is low and slow for a full second after every dive.
        const dy = this.baseY - this.y;
        this.setVelocityY(Phaser.Math.Clamp(dy * 2, -120, 120));
        this.setVelocityX(0);
        if (now >= this.stateEnd) {
            this.state = 'hover';
            this.nextDive = now + 2200;
            this.diveTarget = null;
        }
    }
}
