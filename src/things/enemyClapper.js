import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import { hasLineOfSight } from "./combatFeel.js";

// THE CLAPPER — signature enemy of the Tollkeeper (boss22),
// editor-placeable, procgen slate rooms. A bell imp: bronze
// bell body, clapper-ball feet — a silhouette nothing else in
// the game has. It shuffles the flats slowly; when a player is
// near its level it PLANTS and a dashed ARC band marks the
// air in front of it for 0.85s (the telegraph, centre +
// direction locked at windup start) — then the arc SNAPS
// solid for 0.45s and standing on the band hurts. The counter
// is positional: step BEHIND the clapper, hug it inside the
// arc, or stay outside it. A solid wall between the clapper
// and the player also covers (LOS rule). Unlike the Tick's
// filled wedge and the Cinder's closed ring, the arc owns one
// curved band of air in front of it. After the snap it
// recoils, clapper slack, slow and punishable.
//
// The snapped arc is DETACHED: its centre/direction lock at
// windup start and it ticks/expires on its own clock even
// while the caster is hit-stunned (the cinder detached-hazard
// rule) — the windup clock is detached too, so a stun never
// freezes the dashed arc and snaps with no fresh beat.
//
// Gravity + tile collision (clapperGroup walls=true). Host-
// authoritative: puppets follow the synced position, and the
// arc rides the constructs row channel ([centreX, centreY,
// radius, state], state 1/3 telegraph right/left, 2/4 live
// right/left — the server allowlists 'clapper' rows, state
// 0-4), so guests see the dashed arc and the snap, and judge
// their own player against it. Guest expiry is split by
// state: telegraph rows 1400ms (constant 850ms windup,
// delta-synced once), live rows snap duration + 200ms from
// first sight of that exact row.
export default class Clapper extends BaseEnemy {
    static FRAME = 96;
    static WINDUP_MS = 850;
    static SNAP_MS = 450;
    static ARC_R = 150;
    static BAND_R = 42;
    static ensureTextures(scene) {
        const F = Clapper.FRAME, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const bronze = wound ? 0xf59e0b : 0xb45309;
            // Clapper-ball feet.
            g.fillStyle(0x292524, 1);
            g.fillCircle(c - 16, F - 8, 9);
            g.fillCircle(c + 16, F - 8, 9);
            // Bell body: crown knob, dome, flared skirt.
            g.fillStyle(bronze, 1);
            g.fillCircle(c, 12, 8);
            g.fillEllipse(c, 36, 58, 48);
            g.fillTriangle(c - 29, 36, c + 29, 36, c + 40, 74);
            g.fillTriangle(c - 29, 36, c - 40, 74, c + 40, 74);
            g.fillStyle(0x292524, 1).fillEllipse(c, 76, 82, 14);
            g.lineStyle(3, 0x292524, 0.8);
            g.lineBetween(c - 34, 62, c + 34, 62);
            // Swinging clapper under the skirt.
            g.lineStyle(5, 0x292524, 1)
                .lineBetween(c, 72, c + (wound ? 14 : 4), 88);
            g.fillStyle(wound ? 0xfbbf24 : 0x78350f, 1)
                .fillCircle(c + (wound ? 14 : 4), 90, 7);
            // Eye.
            g.fillStyle(0x1c1917, 1).fillCircle(c, 44, 10);
            g.fillStyle(wound ? 0xfde68a : 0xfbbf24, 1)
                .fillCircle(c, 44, 6);
            g.fillStyle(0xffffff, 1).fillCircle(c - 2, 41, 2);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('clapper', false);
        make('clapperWound', true);
    }

    constructor(scene, x, y, health = 24) {
        Clapper.ensureTextures(scene);
        super(scene, x, y, 'clapper', health);
        this.name = 'clapper';
        this.damage = 5;          // contact damage
        this.knockPower = 260;
        this.mode = 'shuffle';    // shuffle | windup | recoil
        this.cooldownUntil = 0;
        this.snap = null;         // host detached live hazard
        this.lock = null;         // locked at windup start
        this.remoteHazard = null; // guest {..., state}
        this._hazardHurtAt = 0;
    }

    activate(x, y, health = 24) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setTexture('clapper');
        this.body.setAllowGravity(true);
        this.scaleCollision(52, 76, Clapper.FRAME - 2);
        this.mode = 'shuffle';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.snap = null;
        this.lock = null;
        this.remoteHazard = null;
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this._hazardHurtAt = 0;
        this.clearHazard();
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    coreY() { return this.y + 6; }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            const rw = this.remoteHazard;
            const live = rw && time <= (rw.state % 2 === 0
                ? (this.remoteLiveUntil ?? 0)
                : (this.remoteTeleUntil ?? 0));
            if (live) {
                this.setTexture('clapperWound');
                if (rw.dir) this.flipX = rw.dir < 0;
                this.drawHazard(rw, rw.state % 2 === 1);
                if (rw.state % 2 === 0) this.judgeHazard(rw);
            } else {
                this.remoteHazard = null;
                this.setTexture('clapper');
                this.clearHazard();
            }
            const v = this.body?.velocity;
            if (!rw && v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        const now = this.scene.time.now;
        // Detached snap + windup clocks (cinder rule).
        this.tickSnap(now);
        if (this.tickWindup(now)) return;
        if (this.aiBlocked()) return;
        const p = this.nearestPlayer();

        if (this.mode === 'shuffle') {
            this.setTexture('clapper');
            this.speed = 36;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil && this.body.blocked.down) {
                const dx = p.x - this.x, dy = p.y - this.coreY();
                const dist = Math.hypot(dx, dy);
                if (dist > 70 && dist < 360
                    && Math.abs(dy) < 170
                    && hasLineOfSight(this.scene, this.x,
                        this.coreY(), p.x, p.y)) {
                    this.beginWindup(now, p, dx);
                }
            }
            return;
        }

        // recoil: slow — the punish window.
        this.setVelocityX(0);
        this.setTexture('clapper');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'shuffle';
            this.cooldownUntil = now + 1300;
        }
    }

    beginWindup(now, p, dx) {
        this.mode = 'windup';
        this.windupUntil = now + Clapper.WINDUP_MS;
        this.lock = { x: this.x, y: this.coreY(),
            dir: dx >= 0 ? 1 : -1 };
        this.direction = this.lock.dir;
        this.flipX = this.direction < 0;
        this.setTexture('clapperWound');
        this.setVelocityX(0);
        playSound(this.scene, 'energysound',
            { detune: 500, volume: 0.3 });
    }

    tickWindup(now) {
        if (this.mode !== 'windup') return false;
        if (!this.lock) {
            this.mode = 'shuffle';
            this.cooldownUntil = now + 900;
            this.clearHazard();
            return true;
        }
        if (!this.aiBlocked()) this.setVelocityX(0);
        this.drawHazard(this.lock, true);
        if (now >= this.windupUntil) {
            this.snap = { ...this.lock,
                until: now + Clapper.SNAP_MS };
            this.mode = 'recoil';
            this.recoilUntil = now + 1400;
            this.setTexture('clapper');
            this.scene.cameras.main.shake(70, 0.002);
            playSound(this.scene, 'energysound',
                { detune: -500, volume: 0.4 });
        }
        return true;
    }

    tickSnap(now) {
        if (!this.snap) return;
        if (now >= this.snap.until) {
            this.snap = null;
            this.clearHazard();
            return;
        }
        this.drawHazard(this.snap, false);
        this.judgeHazard(this.snap);
    }

    // Arc points in front of the clapper (radius ARC_R,
    // +/-80 degrees around the facing): the band is the union
    // of BAND_R circles on these points, drawn and judged
    // identically. Wall cover blocks it (LOS rule).
    arcPoints(h) {
        const pts = [];
        for (let deg = -80; deg <= 80; deg += 8) {
            const a = deg * Math.PI / 180;
            pts.push({
                x: h.x + Math.cos(a) * Clapper.ARC_R * h.dir,
                y: h.y + Math.sin(a) * Clapper.ARC_R,
            });
        }
        return pts;
    }

    judgeHazard(h) {
        const p = this.player;
        if (!h || !p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._hazardHurtAt < 900) return;
        const b = p.body;
        if (!hasLineOfSight(this.scene, h.x, h.y,
            (b.left + b.right) / 2, (b.top + b.bottom) / 2)) return;
        for (const pt of this.arcPoints(h)) {
            const nx = Math.max(b.left + 4, Math.min(b.right - 4, pt.x));
            const ny = Math.max(b.top + 4, Math.min(b.bottom - 4, pt.y));
            if (Math.hypot(pt.x - nx, pt.y - ny) < Clapper.BAND_R) {
                this._hazardHurtAt = now;
                p.TakeDamage(h.dir * 360, -440, 6, 400);
                return;
            }
        }
    }

    drawHazard(h, telegraph) {
        if (!this.hazG?.active) {
            this.hazG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.hazG;
        g.clear();
        if (!h) return;
        const pts = this.arcPoints(h);
        if (telegraph) {
            g.fillStyle(0xd97706, 0.14);
            for (const pt of pts) g.fillCircle(pt.x, pt.y, Clapper.BAND_R);
            g.lineStyle(4, 0xfbbf24, 0.95);
            for (let i = 0; i < pts.length - 1; i += 2) {
                g.lineBetween(pts[i].x, pts[i].y,
                    pts[i + 1].x, pts[i + 1].y);
            }
        } else {
            g.fillStyle(0xd97706, 0.5);
            for (const pt of pts) g.fillCircle(pt.x, pt.y, Clapper.BAND_R);
            g.lineStyle(5, 0xfffbeb, 0.95);
            for (let i = 0; i < pts.length - 1; i++) {
                g.lineBetween(pts[i].x, pts[i].y,
                    pts[i + 1].x, pts[i + 1].y);
            }
        }
    }

    // Host -> guest: one row [centreX, centreY, radius, state],
    // state 1 telegraph right, 2 live right, 3 telegraph left,
    // 4 live left, [] otherwise.
    netConstructs() {
        if (this.snap) {
            return [[Math.round(this.snap.x), Math.round(this.snap.y),
                Clapper.ARC_R, this.snap.dir > 0 ? 2 : 4]];
        }
        if (this.mode === 'windup' && this.lock) {
            return [[Math.round(this.lock.x), Math.round(this.lock.y),
                Clapper.ARC_R, this.lock.dir > 0 ? 1 : 3]];
        }
        return [];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = list.filter((c) => Array.isArray(c) && c.length === 4
            && Number.isFinite(c[0]) && Number.isFinite(c[1])
            && c[3] >= 1 && c[3] <= 4);
        if (!rows.length) {
            this.remoteHazard = null;
            this.remoteTeleUntil = 0;
            this.remoteLiveUntil = 0;
            this._remoteLiveKey = null;
            this.clearHazard();
            return;
        }
        const now = this.scene?.time?.now ?? 0;
        const state = rows[0][3];
        this.remoteHazard = { x: rows[0][0], y: rows[0][1],
            dir: state <= 2 ? 1 : -1, state };
        if (state % 2 === 1) {
            this.remoteTeleUntil = now + 1400;
            this._remoteLiveKey = null;
        } else {
            const key = JSON.stringify(rows);
            if (key !== this._remoteLiveKey) {
                this._remoteLiveKey = key;
                this.remoteLiveUntil = now + Clapper.SNAP_MS + 200;
            }
        }
    }

    clearHazard() {
        this.hazG?.clear();
    }

    setRemote(remote) {
        super.setRemote(remote);
        this.remoteHazard = null;
        this.snap = null;
        this.lock = null;
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this.mode = 'shuffle';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.setTexture('clapper');
        this.clearHazard();
    }

    deactivate() {
        this.remoteHazard = null;
        this.snap = null;
        this.lock = null;
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this.mode = 'shuffle';
        this.clearHazard();
        this.hazG?.destroy();
        this.hazG = null;
        super.deactivate();
    }
}
