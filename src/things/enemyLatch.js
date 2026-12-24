import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import { hasLineOfSight } from "./combatFeel.js";

// THE LATCH — signature enemy of the Gatewright (boss24),
// editor-placeable, procgen rust rooms. A padlock imp: iron
// lock body, shackle on top — a silhouette nothing else in
// the game has. It shuffles the flats slowly; when a player
// is near its level it PLANTS and a dashed BAR marks head
// height over its floor for 0.8s (the telegraph, bar locked
// at windup start) — then the bar SNAPS solid for 0.45s and
// standing in it hurts. The counter is vertical: JUMP over
// the bar (its top sits 130px over the floor, a plain ground
// jump clears it), or step beyond either end. A solid wall
// between the latch and the player also covers (LOS rule).
// Unlike the Gloam's floor lane (jump the ground), the bar
// owns the air at head height and the floor under it is
// safe only mid-jump. After the snap it recoils, shackle
// shut, slow and punishable.
//
// The snapped bar is DETACHED: locked at windup start, it
// ticks/expires on its own clock even while the caster is
// hit-stunned (the cinder detached-hazard rule) — the windup
// clock is detached too, so a stun never freezes the dashed
// bar and snaps with no fresh beat.
//
// Gravity + tile collision (latchGroup walls=true). Host-
// authoritative: puppets follow the synced position, and the
// bar rides the constructs row channel ([barCentreX, topY,
// 320, state], state 1 telegraph, 2 live — the server
// allowlists 'latch' rows), so guests see the dashed bar and
// the snap, and judge their own player against it. Guest
// expiry is split by state: telegraph rows 1350ms (constant
// 800ms windup, delta-synced once), live rows snap duration
// + 200ms from first sight of that exact row.
export default class Latch extends BaseEnemy {
    static FRAME = 96;
    static WINDUP_MS = 800;
    static SNAP_MS = 450;
    static BAR_HALF_W = 170;
    static BAR_H = 60;
    static ensureTextures(scene) {
        const F = Latch.FRAME, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const iron = wound ? 0x9a3412 : 0x44403c;
            const rose = wound ? 0xfb7185 : 0xe11d48;
            // Stubby feet.
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 16, F - 5, 26, 10);
            g.fillEllipse(c + 16, F - 5, 26, 10);
            // Padlock shackle: open (wound) swung aside.
            g.lineStyle(9, 0x78716c, 1);
            if (wound) {
                g.beginPath();
                g.arc(c + 10, 34, 20, Math.PI * 0.9, Math.PI * 2.05);
                g.strokePath();
            } else {
                g.beginPath();
                g.arc(c, 36, 20, Math.PI, Math.PI * 2);
                g.strokePath();
                g.lineBetween(c - 20, 36, c - 20, 48);
                g.lineBetween(c + 20, 36, c + 20, 48);
            }
            // Lock body with keyhole eye.
            g.fillStyle(iron, 1).fillRoundedRect(c - 30, 44, 60, 46, 8);
            g.fillStyle(rose, 1).fillCircle(c, 62, 11);
            g.fillStyle(0x1c1917, 1).fillCircle(c, 60, 6);
            g.fillRect(c - 3, 62, 6, 12);
            g.fillStyle(0xffffff, 1).fillCircle(c - 3, 57, 2);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('latch', false);
        make('latchWound', true);
    }

    constructor(scene, x, y, health = 24) {
        Latch.ensureTextures(scene);
        super(scene, x, y, 'latch', health);
        this.name = 'latch';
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
        this.setTexture('latch');
        this.body.setAllowGravity(true);
        this.scaleCollision(54, 72, Latch.FRAME - 2);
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
                this.setTexture('latchWound');
                if (rw.dir) this.flipX = rw.dir < 0;
                this.drawHazard(rw, rw.state % 2 === 1);
                if (rw.state % 2 === 0) this.judgeHazard(rw);
            } else {
                this.remoteHazard = null;
                this.setTexture('latch');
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
            this.setTexture('latch');
            this.speed = 36;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil && this.body.blocked.down) {
                const dx = p.x - this.x, dy = p.y - this.coreY();
                const dist = Math.hypot(dx, dy);
                if (dist > 60 && dist < 340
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
        this.setTexture('latch');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'shuffle';
            this.cooldownUntil = now + 1300;
        }
    }

    beginWindup(now, p, dx) {
        this.mode = 'windup';
        this.windupUntil = now + Latch.WINDUP_MS;
        // Bar locked at head height over the latch's floor:
        // topY is feet-130, so a plain ground jump (feet rise
        // ~144px) clears it and standing in it does not.
        this.lock = { x: Math.round(this.x),
            topY: Math.round(this.coreY() + 42 - 130),
            srcX: Math.round(this.x),
            srcY: Math.round(this.coreY()),
            dir: dx >= 0 ? 1 : -1 };
        this.direction = this.lock.dir;
        this.flipX = this.direction < 0;
        this.setTexture('latchWound');
        this.setVelocityX(0);
        playSound(this.scene, 'energysound',
            { detune: 400, volume: 0.3 });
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
                until: now + Latch.SNAP_MS };
            this.mode = 'recoil';
            this.recoilUntil = now + 1400;
            this.setTexture('latch');
            this.scene.cameras.main.shake(70, 0.002);
            playSound(this.scene, 'energysound',
                { detune: -700, volume: 0.4 });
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

    // The drawn bar (BAR_HALF_W either side of the latch,
    // BAR_H tall from topY) is the hit bar. Wall cover
    // blocks it (LOS rule).
    judgeHazard(h) {
        const p = this.player;
        if (!h || !p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._hazardHurtAt < 900) return;
        const b = p.body;
        if (!hasLineOfSight(this.scene, h.srcX, h.srcY,
            (b.left + b.right) / 2, (b.top + b.bottom) / 2)) return;
        if (b.right - 4 > h.x - Latch.BAR_HALF_W
            && b.left + 4 < h.x + Latch.BAR_HALF_W
            && b.bottom - 4 > h.topY
            && b.top + 4 < h.topY + Latch.BAR_H) {
            this._hazardHurtAt = now;
            const dir = p.x >= h.x ? 1 : -1;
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
        const x0 = h.x - Latch.BAR_HALF_W;
        const x1 = h.x + Latch.BAR_HALF_W;
        const y1 = h.topY + Latch.BAR_H;
        if (telegraph) {
            g.fillStyle(0xfb7185, 0.14)
                .fillRect(x0, h.topY, Latch.BAR_HALF_W * 2, Latch.BAR_H);
            g.lineStyle(4, 0xfda4af, 0.95);
            for (const y of [h.topY, y1]) {
                for (let x = x0; x < x1 - 24; x += 48) {
                    g.lineBetween(x, y, x + 28, y);
                }
            }
            // Gate teeth under the bar.
            g.fillStyle(0xfb7185, 0.5);
            for (let x = x0 + 20; x < x1 - 10; x += 44) {
                g.fillTriangle(x - 8, y1, x + 8, y1, x, y1 + 14);
            }
        } else {
            g.fillStyle(0xfb7185, 0.5)
                .fillRect(x0, h.topY, Latch.BAR_HALF_W * 2, Latch.BAR_H);
            g.lineStyle(5, 0xffffff, 0.95);
            g.lineBetween(x0, h.topY, x1, h.topY);
            g.lineBetween(x0, y1, x1, y1);
            g.fillStyle(0xfff1f2, 0.9);
            for (let x = x0 + 20; x < x1 - 10; x += 44) {
                g.fillTriangle(x - 8, y1, x + 8, y1, x, y1 + 14);
            }
        }
    }

    // Host -> guest: one row [barCentreX, topY, 320, state],
    // state 1 telegraph, 2 live, [] otherwise. The bar is
    // centred on the latch, so the LOS source is the row
    // centre itself (srcY = topY + 88 by construction); the
    // third field is a constant inside the wire's 32..640
    // range (a raw world x would be stripped).
    netConstructs() {
        if (this.snap) {
            return [[this.snap.x, this.snap.topY, 320, 2]];
        }
        if (this.mode === 'windup' && this.lock) {
            return [[this.lock.x, this.lock.topY, 320, 1]];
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
        this.remoteHazard = { x: rows[0][0], topY: rows[0][1],
            srcX: rows[0][0], srcY: rows[0][1] + 88, state };
        if (state === 1) {
            this.remoteTeleUntil = now + 1350;
            this._remoteLiveKey = null;
        } else {
            const key = JSON.stringify(rows);
            if (key !== this._remoteLiveKey) {
                this._remoteLiveKey = key;
                this.remoteLiveUntil = now + Latch.SNAP_MS + 200;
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
        this.setTexture('latch');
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
