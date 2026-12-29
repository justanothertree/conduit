import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import { hasLineOfSight } from "./combatFeel.js";

// Shared engine for the Milestone-1 snap enemies. One readable
// verb each: plant, dashed telegraph rects (exactly the live
// hit rects) locked at windup start for WINDUP_MS, snap live
// for SNAP_MS, then a slow recoil punish window. No contact
// damage — the drawn hazard is the whole threat. The hazard
// is DETACHED (own clock, cinder rule): a stun never freezes
// the dashed telegraph and snaps with no fresh beat. A solid
// wall between enemy and player covers (LOS rule).
// Host-authoritative: the hazard rides one constructs row
// [lockX, lockY, 320+code*16, state] (state 1 telegraph,
// 2 live); guests rebuild the same rects, draw them, and judge
// their own player. Guest expiry split by state: telegraph
// WINDUP+550ms, live SNAP+200ms from first sight.
// Subclasses supply statics (TYPE/HP/COLOR/TEXTURE/WOUND),
// ensureTextures, rectsFor(lock), and optionally lockFor().
export default class SnapEnemy extends BaseEnemy {
    static FRAME = 96;
    static WINDUP_MS = 850;
    static SNAP_MS = 450;
    static SPEED = 36;
    static RANGE = 340;
    static DY = 170;
    static FLY = false;
    static HAZARD_DMG = 6;
    static RECOIL_MS = 1400;

    constructor(scene, x, y, health) {
        const C = new.target; // this.constructor is illegal pre-super
        C.ensureTextures(scene);
        super(scene, x, y, C.TEXTURE, health ?? C.HP);
        this.name = C.TYPE;
        this.damage = 0; // no contact-damage cheapness
        this.knockPower = 260;
        this.mode = 'shuffle'; // shuffle | windup | recoil
        this.cooldownUntil = 0;
        this.snap = null;
        this.lock = null;
        this.remoteHazard = null;
        this._hazardHurtAt = 0;
        this._side = 1;
    }

    activate(x, y, health) {
        const C = this.constructor;
        super.activate(x, y, health ?? C.HP);
        this.homeX = x; this.homeY = y;
        this.setTexture(C.TEXTURE);
        this.body.setAllowGravity(!C.FLY);
        this.scaleCollision(54, 72, C.FRAME - 2);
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

    lockFor(p, dx) {
        return { x: Math.round(this.x), y: Math.round(this.coreY()),
            srcX: Math.round(this.x), srcY: Math.round(this.coreY()),
            dir: dx >= 0 ? 1 : -1, code: dx >= 0 ? 1 : 0 };
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const C = this.constructor;
        if (this.isRemote) {
            const rw = this.remoteHazard;
            const live = rw && time <= (rw.state % 2 === 0
                ? (this.remoteLiveUntil ?? 0)
                : (this.remoteTeleUntil ?? 0));
            if (live) {
                this.setTexture(C.WOUND);
                this.drawHazard(rw, rw.state % 2 === 1);
                if (rw.state % 2 === 0) this.judgeHazard(rw);
            } else {
                this.remoteHazard = null;
                this.setTexture(C.TEXTURE);
                this.clearHazard();
            }
            const v = this.body?.velocity;
            if (!rw && v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        const now = this.scene.time.now;
        this.tickSnap(now);
        if (this.tickWindup(now)) return;
        if (this.aiBlocked()) return;
        const p = this.nearestPlayer();
        if (this.mode === 'shuffle') {
            this.setTexture(C.TEXTURE);
            this.speed = C.SPEED;
            if (C.FLY) {
                // Hover drift: slow horizontal patrol, bob to home.
                this.patrol(now);
                const ty = this.homeY + Math.sin(now / 600) * 24;
                this.setVelocityY(Phaser.Math.Clamp((ty - this.y) * 2, -90, 90));
            } else {
                this.patrol(now);
            }
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil
                && (C.FLY || this.body.blocked.down)) {
                const dx = p.x - this.x, dy = p.y - this.coreY();
                const dist = Math.hypot(dx, dy);
                if (dist > 50 && dist < C.RANGE && Math.abs(dy) < C.DY
                    && hasLineOfSight(this.scene, this.x, this.coreY(), p.x, p.y)) {
                    this.beginWindup(now, p, dx);
                }
            }
            return;
        }
        // recoil: slow — the punish window.
        this.setVelocityX(0);
        if (C.FLY) this.setVelocityY(0);
        this.setTexture(C.TEXTURE);
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'shuffle';
            this.cooldownUntil = now + 1300;
        }
    }

    beginWindup(now, p, dx) {
        const C = this.constructor;
        this.mode = 'windup';
        this.windupUntil = now + C.WINDUP_MS;
        this.lock = this.lockFor(p, dx);
        this.direction = this.lock.dir ?? this.direction;
        this.flipX = this.direction < 0;
        this.setTexture(C.WOUND);
        this.setVelocityX(0);
        if (C.FLY) this.setVelocityY(0);
        playSound(this.scene, 'energysound', { detune: 400, volume: 0.3 });
    }

    tickWindup(now) {
        const C = this.constructor;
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
            this.snap = { ...this.lock, until: now + C.SNAP_MS };
            this.mode = 'recoil';
            this.recoilUntil = now + C.RECOIL_MS;
            this.setTexture(C.TEXTURE);
            this.scene.cameras.main.shake(70, 0.002);
            playSound(this.scene, 'energysound', { detune: -700, volume: 0.4 });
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

    judgeHazard(h) {
        const p = this.player;
        if (!h || !p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._hazardHurtAt < 900) return;
        const b = p.body;
        if (!hasLineOfSight(this.scene, h.srcX, h.srcY,
            (b.left + b.right) / 2, (b.top + b.bottom) / 2)) return;
        for (const r of this.rectsFor(h)) {
            if (b.right - 4 > r.x0 && b.left + 4 < r.x1
                && b.bottom - 4 > r.y0 && b.top + 4 < r.y1) {
                this._hazardHurtAt = now;
                const dir = p.x >= (r.x0 + r.x1) / 2 ? 1 : -1;
                p.TakeDamage(dir * 360, -440, this.constructor.HAZARD_DMG, 400);
                return;
            }
        }
    }

    drawHazard(h, telegraph) {
        if (!this.hazG?.active) this.hazG = this.scene.add.graphics().setDepth(845);
        const g = this.hazG;
        g.clear();
        if (!h) return;
        const color = this.constructor.COLOR;
        for (const r of this.rectsFor(h)) {
            if (telegraph) {
                // Milestone B readability polish (newest snap
                // enemies): dark backing + thicker dashes +
                // brighter fill for 360px phones; exact rects.
                g.fillStyle(color, 0.2).fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
                g.lineStyle(9, 0x111827, 0.85)
                    .strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
                g.lineStyle(6, color, 0.98);
                for (const y of [r.y0, r.y1]) {
                    for (let x = r.x0; x < r.x1 - 24; x += 48) g.lineBetween(x, y, x + 28, y);
                }
                for (const x of [r.x0, r.x1]) {
                    for (let y = r.y0; y < r.y1 - 24; y += 48) g.lineBetween(x, y, x, y + 28);
                }
            } else {
                g.fillStyle(color, 0.5).fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
                g.lineStyle(5, 0xffffff, 0.95)
                    .strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
            }
        }
    }

    netConstructs() {
        if (this.snap) return [[this.snap.x, this.snap.y, 320 + (this.snap.code ?? 0) * 16, 2]];
        if (this.mode === 'windup' && this.lock) {
            return [[this.lock.x, this.lock.y, 320 + (this.lock.code ?? 0) * 16, 1]];
        }
        return [];
    }

    // Guest rebuild: lock x/y + code carry everything rectsFor
    // needs; LOS source is the enemy's own synced position.
    hazardFromRow(r) {
        const code = Math.round((r[2] - 320) / 16);
        return { x: r[0], y: r[1], code, dir: code % 2 === 1 ? 1 : -1,
            srcX: Math.round(this.x), srcY: Math.round(this.coreY()),
            state: r[3] };
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const C = this.constructor;
        const rows = list.filter((c) => Array.isArray(c) && c.length === 4
            && c.every(Number.isFinite) && c[2] >= 320 && c[2] <= 624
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
        this.remoteHazard = this.hazardFromRow(rows[0]);
        if (rows[0][3] === 1) {
            this.remoteTeleUntil = now + C.WINDUP_MS + 550;
            this._remoteLiveKey = null;
        } else {
            const key = JSON.stringify(rows);
            if (key !== this._remoteLiveKey) {
                this._remoteLiveKey = key;
                this.remoteLiveUntil = now + C.SNAP_MS + 200;
            }
        }
    }

    clearHazard() { this.hazG?.clear(); }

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
        this.setTexture(this.constructor.TEXTURE);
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
