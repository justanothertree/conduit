import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import { hasLineOfSight } from "./combatFeel.js";

// THE TICK — signature enemy of the Clockwright (boss20),
// editor-placeable, procgen slate/ember rooms. A metronome imp:
// brass trapezoid body, swinging pendulum arm, bell on top — a
// silhouette nothing else in the game has. It shuffles the
// flats slowly; when a player is near its level it PLANTS and
// a dashed WEDGE marks a sector in front of it for 0.85s (the
// telegraph, centre + direction locked at windup start) —
// then the wedge SNAPS solid for 0.42s and standing in the
// sector hurts. The counter is angular: step BEHIND the tick,
// out of the wedge, or jump clear over its top edge. A solid
// wall between the tick and the player also covers (LOS
// rule). Unlike the Cinder's ring (inside/outside) and the
// Spool's thread line (step off the line), the wedge owns one
// sector of air in front of it and everything behind is safe.
// After the snap it recoils, arm slack, slow and punishable.
//
// The snapped wedge is DETACHED: its centre/direction lock at
// windup start and it ticks/expires on its own clock even
// while the caster is hit-stunned (the cinder detached-hazard
// rule) — the windup clock is detached too, so a stun never
// freezes the dashed wedge and snaps with no fresh beat.
//
// Gravity + tile collision (tickGroup walls=true). Host-
// authoritative: puppets follow the synced position, and the
// wedge rides the constructs row channel ([centreX, centreY,
// radius, state], state 1/3 telegraph right/left, 2/4 live
// right/left — the server allowlists 'tick' rows, state 0-4),
// so guests see the dashed wedge and the snap, and judge
// their own player against it. Guest expiry is split by
// state: telegraph rows 1400ms (constant 850ms windup,
// delta-synced once), live rows snap duration + 200ms from
// first sight of that exact row.
export default class Tick extends BaseEnemy {
    static FRAME = 96;
    static WINDUP_MS = 850;
    static SNAP_MS = 420;
    static WEDGE_R = 190;
    static HALF_ANGLE = 38;    // degrees either side of facing

    static ensureTextures(scene) {
        const F = Tick.FRAME, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const brass = wound ? 0xf59e0b : 0x78716c;
            const wood = wound ? 0x78350f : 0x44403c;
            // Stubby feet.
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            // Metronome trapezoid body.
            g.fillStyle(wood, 1);
            g.fillTriangle(c - 16, 14, c + 16, 14, c + 34, F - 8);
            g.fillTriangle(c - 16, 14, c - 34, F - 8, c + 34, F - 8);
            g.fillStyle(0x292524, 1);
            g.fillTriangle(c - 9, 26, c + 9, 26, c + 22, F - 16);
            g.fillTriangle(c - 9, 26, c - 22, F - 16, c + 22, F - 16);
            // Tempo ticks up the face.
            g.lineStyle(3, brass, 0.9);
            for (let i = 0; i < 4; i++) {
                const y = 38 + i * 12, w = 8 + i * 3;
                g.lineBetween(c - w, y, c + w, y);
            }
            // Pendulum arm: slack centre, wound swung aside.
            const ax = wound ? c + 20 : c + 4;
            g.lineStyle(5, brass, 1).lineBetween(c, F - 22, ax, 20);
            g.fillStyle(brass, 1).fillCircle(ax, 20, 8);
            // Bell on top + eye.
            g.fillStyle(brass, 1);
            g.fillEllipse(c, 10, 30, 18);
            g.fillCircle(c, 3, 5);
            g.fillStyle(0x1c1917, 1).fillCircle(c, c + 14, 11);
            g.fillStyle(wound ? 0xfbbf24 : 0x38bdf8, 1)
                .fillCircle(c, c + 14, 7);
            g.fillStyle(0xffffff, 1).fillCircle(c - 2, c + 11, 2);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('tick', false);
        make('tickWound', true);
    }

    constructor(scene, x, y, health = 24) {
        Tick.ensureTextures(scene);
        super(scene, x, y, 'tick', health);
        this.name = 'tick';
        this.damage = 5;          // contact damage
        this.knockPower = 260;
        this.mode = 'shuffle';    // shuffle | windup | recoil
        this.cooldownUntil = 0;
        this.wedge = null;        // host detached live {x,y,dir,until}
        this.wedgeLock = null;    // locked at windup start {x,y,dir}
        this.remoteWedge = null;  // guest {x,y,dir,state}
        this._wedgeHurtAt = 0;
    }

    activate(x, y, health = 24) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setTexture('tick');
        this.body.setAllowGravity(true);
        this.scaleCollision(52, 76, Tick.FRAME - 2);
        this.mode = 'shuffle';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.wedge = null;
        this.wedgeLock = null;
        this.remoteWedge = null;
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this._wedgeHurtAt = 0;
        this.clearWedge();
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    coreY() { return this.y + 6; }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            const rw = this.remoteWedge;
            const live = rw && time <= (rw.state % 2 === 0
                ? (this.remoteLiveUntil ?? 0)
                : (this.remoteTeleUntil ?? 0));
            if (live) {
                this.setTexture('tickWound');
                this.flipX = rw.dir < 0;
                this.drawWedge(rw, rw.state % 2 === 1);
                if (rw.state % 2 === 0) this.judgeWedge(rw);
            } else {
                this.remoteWedge = null;
                this.setTexture('tick');
                this.clearWedge();
            }
            const v = this.body?.velocity;
            if (!rw && v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        const now = this.scene.time.now;
        // Detached snap + windup clocks (cinder rule).
        this.tickWedge(now);
        if (this.tickWindup(now)) return;
        if (this.aiBlocked()) return;
        const p = this.nearestPlayer();

        if (this.mode === 'shuffle') {
            this.setTexture('tick');
            this.speed = 36;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil && this.body.blocked.down) {
                const dx = p.x - this.x, dy = p.y - this.coreY();
                const dist = Math.hypot(dx, dy);
                if (dist > 70 && dist < 360 && Math.abs(dy) < 170
                    && hasLineOfSight(this.scene, this.x,
                        this.coreY(), p.x, p.y)) {
                    this.mode = 'windup';
                    this.windupUntil = now + Tick.WINDUP_MS;
                    this.wedgeLock = { x: this.x, y: this.coreY(),
                        dir: dx >= 0 ? 1 : -1 };
                    this.direction = this.wedgeLock.dir;
                    this.flipX = this.direction < 0;
                    this.setTexture('tickWound');
                    this.setVelocityX(0);
                    playSound(this.scene, 'energysound',
                        { detune: 600, volume: 0.3 });
                }
            }
            return;
        }

        // recoil: arm slack, slow — the punish window.
        this.setVelocityX(0);
        this.setTexture('tick');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'shuffle';
            this.cooldownUntil = now + 1300;
        }
    }

    tickWindup(now) {
        if (this.mode !== 'windup') return false;
        if (!this.wedgeLock) {
            this.mode = 'shuffle';
            this.cooldownUntil = now + 900;
            this.clearWedge();
            return true;
        }
        if (!this.aiBlocked()) this.setVelocityX(0);
        this.drawWedge(this.wedgeLock, true);
        if (now >= this.windupUntil) {
            this.wedge = { ...this.wedgeLock,
                until: now + Tick.SNAP_MS };
            this.mode = 'recoil';
            this.recoilUntil = now + 1400;
            this.setTexture('tick');
            this.scene.cameras.main.shake(70, 0.002);
            playSound(this.scene, 'energysound',
                { detune: -600, volume: 0.4 });
        }
        return true;
    }

    tickWedge(now) {
        if (!this.wedge) return;
        if (now >= this.wedge.until) {
            this.wedge = null;
            this.clearWedge();
            return;
        }
        this.drawWedge(this.wedge, false);
        this.judgeWedge(this.wedge);
    }

    // The drawn sector (radius WEDGE_R, ±HALF_ANGLE around the
    // facing) is the hit sector. Judged against the LOCAL
    // player only; wall cover blocks it (LOS rule).
    judgeWedge(wedge) {
        const p = this.player;
        if (!wedge || !p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._wedgeHurtAt < 900) return;
        const b = p.body;
        if (!hasLineOfSight(this.scene, wedge.x, wedge.y,
            (b.left + b.right) / 2, (b.top + b.bottom) / 2)) return;
        const samples = [
            [(b.left + b.right) / 2, (b.top + b.bottom) / 2],
            [b.left + 4, b.top + 4], [b.right - 4, b.top + 4],
            [b.left + 4, b.bottom - 4], [b.right - 4, b.bottom - 4],
        ];
        for (const [sx, sy] of samples) {
            const dx = (sx - wedge.x) * wedge.dir;
            const dy = sy - wedge.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 36 || dist > Tick.WEDGE_R) continue;
            const ang = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI);
            if (ang <= Tick.HALF_ANGLE) {
                this._wedgeHurtAt = now;
                p.TakeDamage(wedge.dir * 360, -440, 6, 400);
                return;
            }
        }
    }

    wedgePoints(wedge) {
        const pts = [{ x: wedge.x, y: wedge.y }];
        const SEG = 14;
        for (let i = 0; i <= SEG; i++) {
            const a = (-Tick.HALF_ANGLE
                + i / SEG * Tick.HALF_ANGLE * 2) * Math.PI / 180;
            pts.push({
                x: wedge.x + Math.cos(a) * Tick.WEDGE_R * wedge.dir,
                y: wedge.y + Math.sin(a) * Tick.WEDGE_R,
            });
        }
        return pts;
    }

    drawWedge(wedge, telegraph) {
        if (!this.wedgeG?.active) {
            this.wedgeG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.wedgeG;
        g.clear();
        if (!wedge) return;
        const pts = this.wedgePoints(wedge);
        if (telegraph) {
            g.fillStyle(0x38bdf8, 0.14).fillPoints(pts, true);
            g.lineStyle(4, 0x7dd3fc, 0.95);
            // Dashed arc edge: the exact sector that will snap.
            for (let i = 1; i < pts.length - 1; i += 2) {
                g.lineBetween(pts[i].x, pts[i].y,
                    pts[i + 1].x, pts[i + 1].y);
            }
            g.lineBetween(wedge.x, wedge.y, pts[1].x, pts[1].y);
            g.lineBetween(wedge.x, wedge.y,
                pts[pts.length - 1].x, pts[pts.length - 1].y);
        } else {
            g.fillStyle(0x38bdf8, 0.5).fillPoints(pts, true);
            g.lineStyle(5, 0xf0f9ff, 0.95);
            for (let i = 1; i < pts.length - 1; i++) {
                g.lineBetween(pts[i].x, pts[i].y,
                    pts[i + 1].x, pts[i + 1].y);
            }
            g.lineBetween(wedge.x, wedge.y, pts[1].x, pts[1].y);
            g.lineBetween(wedge.x, wedge.y,
                pts[pts.length - 1].x, pts[pts.length - 1].y);
        }
    }

    clearWedge() {
        this.wedgeG?.clear();
    }

    // Host -> guest: one row [centreX, centreY, radius, state],
    // state 1 telegraph right, 2 live right, 3 telegraph left,
    // 4 live left, [] otherwise.
    netConstructs() {
        if (this.wedge) {
            return [[Math.round(this.wedge.x), Math.round(this.wedge.y),
                Tick.WEDGE_R, this.wedge.dir > 0 ? 2 : 4]];
        }
        if (this.mode === 'windup' && this.wedgeLock) {
            return [[Math.round(this.wedgeLock.x),
                Math.round(this.wedgeLock.y), Tick.WEDGE_R,
                this.wedgeLock.dir > 0 ? 1 : 3]];
        }
        return [];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = list.filter((c) => Array.isArray(c) && c.length === 4
            && Number.isFinite(c[0]) && Number.isFinite(c[1])
            && c[3] >= 1 && c[3] <= 4);
        if (!rows.length) {
            this.remoteWedge = null;
            this.remoteTeleUntil = 0;
            this.remoteLiveUntil = 0;
            this._remoteLiveKey = null;
            this.clearWedge();
            return;
        }
        const now = this.scene?.time?.now ?? 0;
        const state = rows[0][3];
        this.remoteWedge = { x: rows[0][0], y: rows[0][1],
            dir: state <= 2 ? 1 : -1, state };
        if (state % 2 === 1) {
            this.remoteTeleUntil = now + 1400;
            this._remoteLiveKey = null;
        } else {
            const key = JSON.stringify(rows);
            if (key !== this._remoteLiveKey) {
                this._remoteLiveKey = key;
                this.remoteLiveUntil = now + Tick.SNAP_MS + 200;
            }
        }
    }

    setRemote(remote) {
        super.setRemote(remote);
        this.remoteWedge = null;
        this.wedge = null;
        this.wedgeLock = null;
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this.mode = 'shuffle';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.setTexture('tick');
        this.clearWedge();
    }

    deactivate() {
        this.remoteWedge = null;
        this.wedge = null;
        this.wedgeLock = null;
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this.mode = 'shuffle';
        this.clearWedge();
        this.wedgeG?.destroy();
        this.wedgeG = null;
        super.deactivate();
    }
}
