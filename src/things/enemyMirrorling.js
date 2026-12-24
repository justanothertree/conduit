import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import { hasLineOfSight } from "./combatFeel.js";

// THE MIRRORLING — signature enemy of the Mirrorwright
// (boss23), editor-placeable, procgen ember rooms. A little
// oval mirror on a stand — a silhouette nothing else in the
// game has. It shuffles the flats slowly; when a player is
// near its level it PLANTS and a dashed COLUMN marks the
// player's spot for 0.8s (the telegraph, column locked at
// windup start) — then the column SNAPS solid for 0.4s and
// standing in it hurts. Then the ECHO answers: the column
// mirrored around the mirrorling telegraphs for 0.65s and
// snaps the same way. The counter is positional: leave the
// column, and do not cross to its mirror image. A solid wall
// between the mirrorling and the player also covers (LOS
// rule). Unlike the Strider's single marked column, this one
// always strikes twice, in mirror image. After the echo it
// recoils, glass dim, slow and punishable.
//
// Both strikes are DETACHED: locked at windup start, they
// tick/expire on their own clocks even while the caster is
// hit-stunned (the cinder detached-hazard rule) — the windup
// clocks are detached too, so a stun never freezes a dashed
// column and snaps with no fresh beat.
//
// Gravity + tile collision (mirrorlingGroup walls=true).
// Host-authoritative: puppets follow the synced position, and
// the column rides the constructs row channel ([colX, baseY,
// srcOffset, state], state 1 telegraph, 2 live — the server
// allowlists 'mirrorling' rows), so guests see both dashed
// columns and both snaps, and judge their own player against
// them. Guest expiry is split by state: telegraph rows
// 1350ms (constant 800/650ms windups, delta-synced once),
// live rows snap duration + 200ms from first sight of that
// exact row.
export default class Mirrorling extends BaseEnemy {
    static FRAME = 96;
    static WINDUP_MS = 800;
    static SNAP_MS = 400;
    static ECHO_WINDUP_MS = 650;
    static COL_W = 110;
    static COL_H = 300;
    static ensureTextures(scene) {
        const F = Mirrorling.FRAME, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const frame = wound ? 0xa21caf : 0x701a75;
            // Stubby feet under the mirror stand.
            g.fillStyle(0x2e1065, 1);
            g.fillEllipse(c - 14, F - 5, 24, 10);
            g.fillEllipse(c + 14, F - 5, 24, 10);
            g.fillRect(c - 4, F - 22, 8, 16);
            // Oval mirror: frame, pale glass, shine slash.
            g.fillStyle(frame, 1).fillEllipse(c, 40, 62, 78);
            g.fillStyle(wound ? 0xf5d0fe : 0xe9d5ff, 1)
                .fillEllipse(c, 40, 50, 66);
            g.lineStyle(6, 0xffffff, 0.8)
                .lineBetween(c - 16, 62, c + 14, 20);
            // Eye in the glass.
            g.fillStyle(0x2e1065, 1).fillCircle(c, 42, 9);
            g.fillStyle(wound ? 0xe879f9 : 0xa855f7, 1)
                .fillCircle(c, 42, 5);
            g.fillStyle(0xffffff, 1).fillCircle(c - 2, 39, 2);
            if (wound) {
                g.lineStyle(3, 0x701a75, 1);
                g.lineBetween(c - 18, 18, c - 4, 40);
                g.lineBetween(c + 20, 26, c + 6, 52);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('mirrorling', false);
        make('mirrorlingWound', true);
    }

    constructor(scene, x, y, health = 22) {
        Mirrorling.ensureTextures(scene);
        super(scene, x, y, 'mirrorling', health);
        this.name = 'mirrorling';
        this.damage = 5;          // contact damage
        this.knockPower = 260;
        this.mode = 'shuffle';    // shuffle | windup | recoil
        this.cooldownUntil = 0;
        this.snap = null;         // host detached live hazard
        this.lock = null;         // locked at windup start
        this.remoteHazard = null; // guest {..., state}
        this._hazardHurtAt = 0;
    }

    activate(x, y, health = 22) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setTexture('mirrorling');
        this.body.setAllowGravity(true);
        this.scaleCollision(48, 80, Mirrorling.FRAME - 2);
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
                this.setTexture('mirrorlingWound');
                if (rw.dir) this.flipX = rw.dir < 0;
                this.drawHazard(rw, rw.state % 2 === 1);
                if (rw.state % 2 === 0) this.judgeHazard(rw);
            } else {
                this.remoteHazard = null;
                this.setTexture('mirrorling');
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
            this.setTexture('mirrorling');
            this.speed = 36;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil && this.body.blocked.down) {
                const dx = p.x - this.x, dy = p.y - this.coreY();
                const dist = Math.hypot(dx, dy);
                if (dist > 90 && dist < 380
                    && Math.abs(dy) < 180
                    && hasLineOfSight(this.scene, this.x,
                        this.coreY(), p.x, p.y)) {
                    this.beginWindup(now, p, dx);
                }
            }
            return;
        }

        // recoil: slow — the punish window.
        this.setVelocityX(0);
        this.setTexture('mirrorling');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'shuffle';
            this.cooldownUntil = now + 1300;
        }
    }

    beginWindup(now, p, dx) {
        this.mode = 'windup';
        this.windupUntil = now + Mirrorling.WINDUP_MS;
        this.echoPending = true;
        // Column locked on the player's x at windup start;
        // the echo column mirrors it around the mirrorling.
        this.lock = { colX: Math.round(p.x),
            baseY: Math.round(this.coreY() + 42),
            srcX: Math.round(this.x),
            srcY: Math.round(this.coreY()),
            dir: dx >= 0 ? 1 : -1 };
        this.direction = this.lock.dir;
        this.flipX = this.direction < 0;
        this.setTexture('mirrorlingWound');
        this.setVelocityX(0);
        playSound(this.scene, 'energysound',
            { detune: 800, volume: 0.3 });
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
                until: now + Mirrorling.SNAP_MS };
            this.mode = 'recoil';
            this.recoilUntil = now + 1600;
            this.setTexture('mirrorling');
            this.scene.cameras.main.shake(70, 0.002);
            playSound(this.scene, 'energysound',
                { detune: -300, volume: 0.4 });
        }
        return true;
    }

    tickSnap(now) {
        if (!this.snap) return;
        if (now >= this.snap.until) {
            const done = this.snap;
            this.snap = null;
            this.clearHazard();
            // The echo answers on its own telegraph, detached
            // like the first strike: mirrored column, shorter
            // windup, same snap. Runs even through a stun.
            if (this.echoPending) {
                this.echoPending = false;
                this.mode = 'windup';
                this.windupUntil = now + Mirrorling.ECHO_WINDUP_MS;
                this.lock = { ...done,
                    colX: 2 * done.srcX - done.colX };
                this.setTexture('mirrorlingWound');
                playSound(this.scene, 'energysound',
                    { detune: 1100, volume: 0.3 });
            }
            return;
        }
        this.drawHazard(this.snap, false);
        this.judgeHazard(this.snap);
    }

    // The drawn column (COL_W wide, COL_H tall above baseY)
    // is the hit column. Wall cover blocks it (LOS from the
    // mirrorling's locked core to the player).
    judgeHazard(h) {
        const p = this.player;
        if (!h || !p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._hazardHurtAt < 900) return;
        const b = p.body;
        if (!hasLineOfSight(this.scene, h.srcX, h.srcY,
            (b.left + b.right) / 2, (b.top + b.bottom) / 2)) return;
        const hw = Mirrorling.COL_W / 2;
        if (b.right - 4 > h.colX - hw && b.left + 4 < h.colX + hw
            && b.bottom - 4 > h.baseY - Mirrorling.COL_H
            && b.top + 4 < h.baseY) {
            this._hazardHurtAt = now;
            const dir = p.x >= h.colX ? 1 : -1;
            p.TakeDamage(dir * 360, -440, 6, 400);
        }
    }

    drawHazard(h, telegraph) {
        if (!this.hazG?.active) {
            this.hazG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.hazG;
        g.clear();
        if (!h) return;
        const hw = Mirrorling.COL_W / 2;
        const x0 = h.colX - hw, y0 = h.baseY - Mirrorling.COL_H;
        if (telegraph) {
            g.fillStyle(0xe879f9, 0.14)
                .fillRect(x0, y0, Mirrorling.COL_W, Mirrorling.COL_H);
            g.lineStyle(4, 0xf0abfc, 0.95);
            for (const x of [x0, x0 + Mirrorling.COL_W]) {
                for (let y = y0; y < h.baseY - 24; y += 44) {
                    g.lineBetween(x, y, x, y + 26);
                }
            }
            g.lineBetween(x0, y0, x0 + Mirrorling.COL_W, y0);
            // Mirror shard marker at the column head.
            g.fillStyle(0xffffff, 0.95);
            g.fillTriangle(h.colX, y0 - 18, h.colX - 12, y0,
                h.colX + 12, y0);
        } else {
            g.fillStyle(0xe879f9, 0.5)
                .fillRect(x0, y0, Mirrorling.COL_W, Mirrorling.COL_H);
            g.lineStyle(5, 0xffffff, 0.95);
            g.lineBetween(x0, y0, x0, h.baseY);
            g.lineBetween(x0 + Mirrorling.COL_W, y0,
                x0 + Mirrorling.COL_W, h.baseY);
            g.lineBetween(x0, y0, x0 + Mirrorling.COL_W, y0);
        }
    }

    // Host -> guest: one row [colX, baseY, srcOffset, state],
    // state 1 telegraph, 2 live (first strike and echo alike
    // — the column position in the row is the whole story),
    // [] otherwise. srcOffset encodes the LOS source x as
    // 320 + (srcX - colX) / 2, inside the wire's 32..640
    // third-field range (a raw world x would be stripped);
    // srcY for the guest LOS check is baseY - 42 by
    // construction.
    netConstructs() {
        const row = (h, state) => [h.colX, h.baseY,
            320 + Math.round((h.srcX - h.colX) / 2), state];
        if (this.snap) return [row(this.snap, 2)];
        if (this.mode === 'windup' && this.lock) {
            return [row(this.lock, 1)];
        }
        return [];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = list.filter((c) => Array.isArray(c) && c.length === 4
            && c.every(Number.isFinite) && c[2] >= 32 && c[2] <= 640
            && (c[3] === 1 || c[3] === 2));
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
        this.remoteHazard = { colX: rows[0][0], baseY: rows[0][1],
            srcX: rows[0][0] + (rows[0][2] - 320) * 2,
            srcY: rows[0][1] - 42, state };
        if (state === 1) {
            this.remoteTeleUntil = now + 1350;
            this._remoteLiveKey = null;
        } else {
            const key = JSON.stringify(rows);
            if (key !== this._remoteLiveKey) {
                this._remoteLiveKey = key;
                this.remoteLiveUntil = now + Mirrorling.SNAP_MS + 200;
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
        this.setTexture('mirrorling');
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
