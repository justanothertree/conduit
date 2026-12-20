import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import { hasLineOfSight } from "./combatFeel.js";

// THE GLOAM — signature enemy of the Lamplighter (boss21),
// editor-placeable, procgen ember rooms. A flat shadow-ray
// with two lamp eyes and a toothy grin — a silhouette nothing
// else in the game has. It glides the flats slowly; when a
// player is near its level it PLANTS and a dashed LANE of
// shadow marks the floor in front of it for 0.8s (the
// telegraph, lane locked at windup start) — then the lane
// SNAPS solid for 0.45s and standing in it hurts. The counter
// is vertical: JUMP the lane (68px tall, a plain ground jump
// clears it), step behind the gloam, or be above it. A solid
// wall between the gloam and the player also covers (LOS
// rule). Unlike the Bellcrab's travelling floor wave and the
// Spool's thread line, the lane is a fixed stretch of floor
// that owns the ground in front of it. After the snap it
// recoils, eyes dim, slow and punishable.
//
// The snapped lane is DETACHED: locked at windup start, it
// ticks/expires on its own clock even while the caster is
// hit-stunned (the cinder detached-hazard rule) — the windup
// clock is detached too.
//
// Gravity + tile collision (gloamGroup walls=true). Host-
// authoritative: the lane rides the constructs row channel
// ([laneCentreX, floorY, laneLength, state], state 1
// telegraph, 2 live — the server allowlists 'gloam' rows),
// so guests see the dashed lane and the snap and judge their
// own player. Guest expiry split: telegraph 1350ms, live
// snap duration + 200ms from first sight of that exact row.
export default class Gloam extends BaseEnemy {
    static FRAME = 96;
    static WINDUP_MS = 800;
    static SNAP_MS = 450;
    static LANE_LEN = 340;
    static LANE_H = 68;

    static ensureTextures(scene) {
        const F = Gloam.FRAME, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const shade = wound ? 0x312e81 : 0x1e1b4b;
            const eye = wound ? 0xfbbf24 : 0xfde68a;
            // Tail trailing behind (left; flipX aims it).
            g.fillStyle(shade, 1);
            g.fillTriangle(4, c + 18, 34, c + 8, 30, c + 26);
            // Flat ray body: wide wings, low dome.
            g.fillEllipse(c + 6, c + 16, 88, 44);
            g.fillTriangle(c - 38, c + 22, c + 50, c + 22, c + 6, c - 16);
            if (wound) {
                // Raised fin: the snap is coming.
                g.fillTriangle(c - 6, c - 8, c + 18, c - 8, c + 4, c - 34);
            }
            // Lamp eyes.
            for (const dx of [14, 32]) {
                g.fillStyle(0x0f172a, 1).fillCircle(c + dx, c + 8, 9);
                g.fillStyle(eye, 1).fillCircle(c + dx, c + 8, wound ? 6 : 4);
                g.fillStyle(0xffffff, 1).fillCircle(c + dx - 2, c + 5, 2);
            }
            // Toothy grin under the eyes.
            g.fillStyle(0xe2e8f0, 1);
            for (let i = 0; i < 4; i++) {
                const x = c + 8 + i * 11;
                g.fillTriangle(x, c + 24, x + 9, c + 24, x + 4, c + 34);
            }
            // Stubby feet.
            g.fillStyle(0x0f172a, 1);
            g.fillEllipse(c - 14, F - 5, 28, 10);
            g.fillEllipse(c + 24, F - 5, 28, 10);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('gloam', false);
        make('gloamWound', true);
    }

    constructor(scene, x, y, health = 20) {
        Gloam.ensureTextures(scene);
        super(scene, x, y, 'gloam', health);
        this.name = 'gloam';
        this.damage = 5;          // contact damage
        this.knockPower = 260;
        this.mode = 'glide';      // glide | windup | recoil
        this.cooldownUntil = 0;
        this.lane = null;         // host detached live {cx,floorY,until}
        this.laneLock = null;     // locked at windup start
        this.remoteLane = null;   // guest {cx,floorY,state}
        this._laneHurtAt = 0;
    }

    activate(x, y, health = 20) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setTexture('gloam');
        this.body.setAllowGravity(true);
        this.scaleCollision(64, 48, Gloam.FRAME - 2);
        this.mode = 'glide';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.lane = null;
        this.laneLock = null;
        this.remoteLane = null;
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this._laneHurtAt = 0;
        this.clearLane();
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    coreY() { return this.y + 8; }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            const rl = this.remoteLane;
            const live = rl && time <= (rl.state === 2
                ? (this.remoteLiveUntil ?? 0)
                : (this.remoteTeleUntil ?? 0));
            if (live) {
                this.setTexture('gloamWound');
                this.drawLane(rl, rl.state === 1);
                if (rl.state === 2) this.judgeLane(rl);
            } else {
                this.remoteLane = null;
                this.setTexture('gloam');
                this.clearLane();
            }
            const v = this.body?.velocity;
            if (v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        const now = this.scene.time.now;
        this.tickLane(now);
        if (this.tickWindup(now)) return;
        if (this.aiBlocked()) return;
        const p = this.nearestPlayer();

        if (this.mode === 'glide') {
            this.setTexture('gloam');
            this.speed = 40;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil && this.body.blocked.down) {
                const dx = p.x - this.x, dy = p.y - this.coreY();
                const dist = Math.hypot(dx, dy);
                if (dist > 80 && dist < 420 && Math.abs(dy) < 150
                    && hasLineOfSight(this.scene, this.x,
                        this.coreY(), p.x, p.y)) {
                    const dir = dx >= 0 ? 1 : -1;
                    this.mode = 'windup';
                    this.windupUntil = now + Gloam.WINDUP_MS;
                    // Lane locked NOW: in front of the gloam,
                    // floor line under its feet.
                    this.laneLock = {
                        cx: this.x + dir * (44 + Gloam.LANE_LEN / 2),
                        floorY: this.body.bottom,
                        dir,
                    };
                    this.direction = dir;
                    this.flipX = dir < 0;
                    this.setTexture('gloamWound');
                    this.setVelocityX(0);
                    playSound(this.scene, 'energysound',
                        { detune: -900, volume: 0.3 });
                }
            }
            return;
        }

        // recoil: eyes dim, slow — the punish window.
        this.setVelocityX(0);
        this.setTexture('gloam');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'glide';
            this.cooldownUntil = now + 1300;
        }
    }

    tickWindup(now) {
        if (this.mode !== 'windup') return false;
        if (!this.laneLock) {
            this.mode = 'glide';
            this.cooldownUntil = now + 900;
            this.clearLane();
            return true;
        }
        if (!this.aiBlocked()) this.setVelocityX(0);
        this.drawLane(this.laneLock, true);
        if (now >= this.windupUntil) {
            this.lane = { ...this.laneLock,
                until: now + Gloam.SNAP_MS };
            this.mode = 'recoil';
            this.recoilUntil = now + 1400;
            this.setTexture('gloam');
            this.scene.cameras.main.shake(70, 0.002);
            playSound(this.scene, 'energysound',
                { detune: -1200, volume: 0.4 });
        }
        return true;
    }

    tickLane(now) {
        if (!this.lane) return;
        if (now >= this.lane.until) {
            this.lane = null;
            this.clearLane();
            return;
        }
        this.drawLane(this.lane, false);
        this.judgeLane(this.lane);
    }

    // The drawn lane rect is the hit rect (inset 4). Wall
    // cover blocks it (LOS from the gloam's core).
    judgeLane(lane) {
        const p = this.player;
        if (!lane || !p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._laneHurtAt < 900) return;
        const b = p.body;
        if (!hasLineOfSight(this.scene, this.x, this.coreY(),
            (b.left + b.right) / 2, (b.top + b.bottom) / 2)) return;
        const x0 = lane.cx - Gloam.LANE_LEN / 2;
        const x1 = lane.cx + Gloam.LANE_LEN / 2;
        const y0 = lane.floorY - Gloam.LANE_H;
        if (b.right - 4 > x0 && b.left + 4 < x1
            && b.bottom - 4 > y0 && b.top + 4 < lane.floorY) {
            this._laneHurtAt = now;
            const dir = (b.left + b.right) / 2 >= lane.cx ? 1 : -1;
            p.TakeDamage(dir * 360, -440, 6, 400);
        }
    }

    drawLane(lane, telegraph) {
        if (!this.laneG?.active) {
            this.laneG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.laneG;
        g.clear();
        if (!lane) return;
        const x0 = lane.cx - Gloam.LANE_LEN / 2;
        const y0 = lane.floorY - Gloam.LANE_H;
        if (telegraph) {
            g.fillStyle(0x312e81, 0.25)
                .fillRect(x0, y0, Gloam.LANE_LEN, Gloam.LANE_H);
            g.lineStyle(4, 0xa5b4fc, 0.95);
            // Dashed rim: the exact lane that will snap.
            for (let x = x0; x < x0 + Gloam.LANE_LEN; x += 36) {
                const x1 = Math.min(x + 20, x0 + Gloam.LANE_LEN);
                g.lineBetween(x, y0, x1, y0);
                g.lineBetween(x, lane.floorY, x1, lane.floorY);
            }
            g.lineBetween(x0, y0, x0, lane.floorY);
            g.lineBetween(x0 + Gloam.LANE_LEN, y0,
                x0 + Gloam.LANE_LEN, lane.floorY);
            // Up chevrons: jump it.
            g.lineStyle(5, 0xfde68a, 0.95);
            for (const dx of [-90, 0, 90]) {
                const x = lane.cx + dx, y = y0 - 16;
                g.lineBetween(x - 14, y + 8, x, y - 6);
                g.lineBetween(x, y - 6, x + 14, y + 8);
            }
        } else {
            g.fillStyle(0x312e81, 0.75)
                .fillRect(x0, y0, Gloam.LANE_LEN, Gloam.LANE_H);
            g.lineStyle(5, 0xa5b4fc, 0.95)
                .strokeRect(x0, y0, Gloam.LANE_LEN, Gloam.LANE_H);
            g.lineStyle(3, 0xfde68a, 0.9)
                .lineBetween(x0, y0, x0 + Gloam.LANE_LEN, y0);
        }
    }

    clearLane() {
        this.laneG?.clear();
    }

    // Host -> guest: one row [laneCentreX, floorY, laneLength,
    // state], state 1 telegraph, 2 live, [] otherwise.
    netConstructs() {
        if (this.lane) {
            return [[Math.round(this.lane.cx),
                Math.round(this.lane.floorY), Gloam.LANE_LEN, 2]];
        }
        if (this.mode === 'windup' && this.laneLock) {
            return [[Math.round(this.laneLock.cx),
                Math.round(this.laneLock.floorY), Gloam.LANE_LEN, 1]];
        }
        return [];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = list.filter((c) => Array.isArray(c) && c.length === 4
            && Number.isFinite(c[0]) && Number.isFinite(c[1])
            && (c[3] === 1 || c[3] === 2));
        if (!rows.length) {
            this.remoteLane = null;
            this.remoteTeleUntil = 0;
            this.remoteLiveUntil = 0;
            this._remoteLiveKey = null;
            this.clearLane();
            return;
        }
        const now = this.scene?.time?.now ?? 0;
        this.remoteLane = { cx: rows[0][0], floorY: rows[0][1],
            state: rows[0][3] };
        if (rows[0][3] === 1) {
            this.remoteTeleUntil = now + 1350;
            this._remoteLiveKey = null;
        } else {
            const key = JSON.stringify(rows);
            if (key !== this._remoteLiveKey) {
                this._remoteLiveKey = key;
                this.remoteLiveUntil = now + Gloam.SNAP_MS + 200;
            }
        }
    }

    setRemote(remote) {
        super.setRemote(remote);
        this.remoteLane = null;
        this.lane = null;
        this.laneLock = null;
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this.mode = 'glide';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.setTexture('gloam');
        this.clearLane();
    }

    deactivate() {
        this.remoteLane = null;
        this.lane = null;
        this.laneLock = null;
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this.mode = 'glide';
        this.clearLane();
        this.laneG?.destroy();
        this.laneG = null;
        super.deactivate();
    }
}
