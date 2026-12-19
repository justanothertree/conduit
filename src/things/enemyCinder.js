import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// THE CINDER — signature enemy of the Glasswright (boss19),
// editor-placeable, no world of its own yet (provisional).
// A squat kiln-imp of cracked black rock with an ember core
// (horned dome + glowing cracks — a silhouette nothing else in
// the game has). It shuffles the flats slowly; when a player is
// near its level it PLANTS and a dashed ring marks a circle
// around its core for 0.85s (the telegraph, centre locked at
// windup start) — then the ring IGNITES solid for 0.45s and
// touching the band hurts. The counter is radial: step INSIDE
// the ring (hug the cinder) or step OUTSIDE it. Unlike the
// Spool's thread line (step off the line), the Strider's marked
// column (sidestep) and the Bellcrab's floor wave (jump it),
// the ring owns one circle of air and both sides of it are
// safe. After the ignite it recoils, core dim, slow and
// punishable.
//
// The ignited ring is DETACHED: its centre is locked at windup
// start and it ticks/expires on its own clock even while the
// caster is hit-stunned (the bellcrab/strider detached-hazard
// rule) — stunning the cinder after the ignite does not freeze
// a drawn, damaging band in the air.
//
// Gravity + tile collision (cinderGroup walls=true). Host-
// authoritative: puppets follow the synced position, and the
// ring rides the constructs row channel exactly like the
// Spool's thread (netConstructs/syncRemoteConstructs below —
// the server allowlists 'cinder' construct rows, state 0-2),
// so guests see the dashed ring and the ignite, and judge
// their own player against it. Guest expiry is split by state:
// telegraph rows 1400ms (constant 850ms window, delta-synced
// once), live rows ignite duration + 200ms from first sight of
// that exact row, so a dropped end packet cannot leave a
// phantom ring.
export default class Cinder extends BaseEnemy {
    static FRAME = 96;
    static WINDUP_MS = 850;
    static IGNITE_MS = 450;
    static RING_R = 170;       // ring centreline radius
    static BAND_R = 42;        // drawn/hit half-width of the band

    static ensureTextures(scene) {
        const F = Cinder.FRAME, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const rock = wound ? 0x44403c : 0x292524;
            const ember = wound ? 0xfbbf24 : 0xf97316;
            // Stubby feet.
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            // Cracked rock dome + horns.
            g.fillStyle(rock, 1);
            g.fillEllipse(c, c + 6, 72, 76);
            g.fillTriangle(c - 34, c - 22, c - 14, c - 30, c - 40, c - 46);
            g.fillTriangle(c + 34, c - 22, c + 14, c - 30, c + 40, c - 46);
            g.lineStyle(3, ember, wound ? 1 : 0.7);
            g.lineBetween(c - 28, c - 14, c - 10, c + 8);
            g.lineBetween(c + 26, c - 18, c + 12, c + 6);
            g.lineBetween(c - 20, c + 30, c + 4, c + 22);
            g.lineBetween(c + 30, c + 26, c + 14, c + 38);
            if (wound) {
                // Flame tuft: the ignite is coming.
                g.fillStyle(0xf97316, 0.95);
                g.fillTriangle(c - 12, c - 34, c + 12, c - 34, c, c - 58);
                g.fillStyle(0xfde68a, 0.95);
                g.fillTriangle(c - 6, c - 34, c + 6, c - 34, c, c - 50);
            }
            // Ember core eye: dim slack, bright when wound.
            g.fillStyle(0x1c1917, 1).fillCircle(c, c + 4, 15);
            g.fillStyle(ember, 1).fillCircle(c, c + 4, 10);
            g.fillStyle(0xffffff, 1).fillCircle(c - 3, c, 3);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('cinder', false);
        make('cinderWound', true);
    }

    constructor(scene, x, y, health = 22) {
        Cinder.ensureTextures(scene);
        super(scene, x, y, 'cinder', health);
        this.name = 'cinder';
        this.damage = 5;          // contact damage
        this.knockPower = 260;
        this.mode = 'shuffle';    // shuffle | windup | recoil
        this.cooldownUntil = 0;
        this.ring = null;         // host detached: {x, y, until}
        this.ringCentre = null;   // locked at windup start
        this.remoteRing = null;   // guest: {x, y, state}
        this._ringHurtAt = 0;
    }

    activate(x, y, health = 22) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setTexture('cinder');
        this.body.setAllowGravity(true);
        this.scaleCollision(56, 72, Cinder.FRAME - 2);
        this.mode = 'shuffle';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.ring = null;
        this.ringCentre = null;
        this.remoteRing = null;
        this.clearRing();
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    coreY() { return this.y + 4; }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            const rr = this.remoteRing;
            const live = rr && time <= (rr.state === 2
                ? (this.remoteLiveUntil ?? 0)
                : (this.remoteTeleUntil ?? 0));
            if (live) {
                this.setTexture('cinderWound');
                this.drawRing(rr, rr.state === 1);
                if (rr.state === 2) this.judgeRing(rr);
            } else {
                this.remoteRing = null;
                this.setTexture('cinder');
                this.clearRing();
            }
            const v = this.body?.velocity;
            if (v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        const now = this.scene.time.now;
        // Detached ignited ring ticks (and expires) even while
        // the caster is hit-stunned — only the cinder's own AI
        // waits out the stun (bellcrab/strider rule).
        this.tickRing(now);
        if (this.aiBlocked()) return;
        const p = this.nearestPlayer();

        if (this.mode === 'shuffle') {
            this.setTexture('cinder');
            this.speed = 36;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil && this.body.blocked.down) {
                const dx = p.x - this.x, dy = p.y - this.coreY();
                const dist = Math.hypot(dx, dy);
                // LOS rule: no igniting through a wall. Range
                // keeps the ring relevant: the player starts
                // near the band, so inside/outside is a real
                // choice, not a walk-away.
                if (dist > 80 && dist < 380 && Math.abs(dy) < 180
                    && this.canSeePlayer(p)) {
                    this.mode = 'windup';
                    this.windupUntil = now + Cinder.WINDUP_MS;
                    // Locked NOW: the ring ignites around this
                    // centre even if the cinder is knocked or
                    // stunned during the windup.
                    this.ringCentre = { x: this.x, y: this.coreY() };
                    this.setTexture('cinderWound');
                    this.setVelocityX(0);
                    playSound(this.scene, 'energysound',
                        { detune: 300, volume: 0.3 });
                }
            }
            return;
        }

        if (this.mode === 'windup') {
            this.setVelocityX(0);
            this.drawRing(this.ringCentre, true);
            if (now >= this.windupUntil) {
                this.ring = {
                    x: this.ringCentre.x, y: this.ringCentre.y,
                    until: now + Cinder.IGNITE_MS,
                };
                this.mode = 'recoil';
                this.recoilUntil = now + 1400;
                this.setTexture('cinder');
                this.scene.cameras.main.shake(70, 0.002);
                playSound(this.scene, 'energysound',
                    { detune: -300, volume: 0.4 });
            }
            return;
        }

        // recoil: core dim, slow — the punish window. The ring
        // itself is ticked detached above.
        this.setVelocityX(0);
        this.setTexture('cinder');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'shuffle';
            this.cooldownUntil = now + 1300;
        }
    }

    tickRing(now) {
        if (!this.ring) return;
        if (now >= this.ring.until) {
            this.ring = null;
            this.clearRing();
            return;
        }
        this.drawRing(this.ring, false);
        this.judgeRing(this.ring);
    }

    // The drawn band (centreline RING_R, half-width BAND_R) is
    // the hit band: inside it and outside it are both safe.
    // Judged against the LOCAL player only.
    judgeRing(ring) {
        const p = this.player;
        if (!ring || !p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._ringHurtAt < 900) return;
        const b = p.body;
        const cx = (b.left + b.right) / 2;
        // Sample the band circle; a sample inside the player box
        // (inset 4, the boss-kit convention) is a hit — this
        // matches the drawn union of band circles.
        const SEG = 48;
        for (let i = 0; i < SEG; i++) {
            const a = i / SEG * Math.PI * 2;
            const x = ring.x + Math.cos(a) * Cinder.RING_R;
            const y = ring.y + Math.sin(a) * Cinder.RING_R;
            const nx = Math.max(b.left + 4, Math.min(b.right - 4, x));
            const ny = Math.max(b.top + 4, Math.min(b.bottom - 4, y));
            if (Math.hypot(x - nx, y - ny) < Cinder.BAND_R) {
                this._ringHurtAt = now;
                const dir = cx >= ring.x ? 1 : -1;
                p.TakeDamage(dir * 360, -440, 6, 400);
                return;
            }
        }
    }

    drawRing(ring, telegraph) {
        if (!this.ringG?.active) {
            this.ringG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.ringG;
        g.clear();
        if (!ring) return;
        const SEG = 48;
        const pts = [];
        for (let i = 0; i < SEG; i++) {
            const a = i / SEG * Math.PI * 2;
            pts.push({
                x: ring.x + Math.cos(a) * Cinder.RING_R,
                y: ring.y + Math.sin(a) * Cinder.RING_R,
            });
        }
        if (telegraph) {
            // Ghost band + dashed inner/outer edges: the exact
            // band that will ignite.
            g.fillStyle(0xf97316, 0.13);
            for (const pt of pts) g.fillCircle(pt.x, pt.y, Cinder.BAND_R);
            g.lineStyle(4, 0xfb923c, 0.95);
            for (const r of [Cinder.RING_R - Cinder.BAND_R,
                Cinder.RING_R + Cinder.BAND_R]) {
                for (let i = 0; i < SEG; i += 2) {
                    const a0 = i / SEG * Math.PI * 2;
                    const a1 = (i + 1) / SEG * Math.PI * 2;
                    g.lineBetween(
                        ring.x + Math.cos(a0) * r, ring.y + Math.sin(a0) * r,
                        ring.x + Math.cos(a1) * r, ring.y + Math.sin(a1) * r);
                }
            }
        } else {
            g.fillStyle(0xf97316, 0.5);
            for (const pt of pts) g.fillCircle(pt.x, pt.y, Cinder.BAND_R);
            g.lineStyle(6, 0xffedd5, 0.95)
                .strokeCircle(ring.x, ring.y, Cinder.RING_R);
        }
    }

    clearRing() {
        this.ringG?.clear();
    }

    // Host -> guest state, on the boss-constructs channel: one
    // row [centreX, centreY, ringDiameter, state], state 1
    // while winding up, state 2 while ignited, [] otherwise.
    netConstructs() {
        if (this.ring) {
            return [[Math.round(this.ring.x), Math.round(this.ring.y),
                Cinder.RING_R * 2, 2]];
        }
        if (this.mode === 'windup' && this.ringCentre) {
            return [[Math.round(this.ringCentre.x),
                Math.round(this.ringCentre.y), Cinder.RING_R * 2, 1]];
        }
        return [];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = list.filter((c) => Array.isArray(c) && c.length === 4
            && Number.isFinite(c[0]) && Number.isFinite(c[1])
            && (c[3] === 1 || c[3] === 2));
        if (!rows.length) {
            this.remoteRing = null;
            this.clearRing();
            return;
        }
        const now = this.scene?.time?.now ?? 0;
        this.remoteRing = { x: rows[0][0], y: rows[0][1], state: rows[0][3] };
        // Split expiry: telegraph 1400ms covers the constant
        // 850ms windup on a single delta packet; live ignite
        // rows expire IGNITE_MS + 200ms from first sight of that
        // exact row (a full-snapshot refresh does not extend it).
        if (rows[0][3] === 1) {
            this.remoteTeleUntil = now + 1400;
            this._remoteLiveKey = null;
        } else {
            const key = JSON.stringify(rows);
            if (key !== this._remoteLiveKey) {
                this._remoteLiveKey = key;
                this.remoteLiveUntil = now + Cinder.IGNITE_MS + 200;
            }
        }
    }

    setRemote(remote) {
        super.setRemote(remote);
        this.remoteRing = null;
        this.ring = null;
        this.ringCentre = null;
        this.clearRing();
    }

    deactivate() {
        this.remoteRing = null;
        this.ring = null;
        this.ringCentre = null;
        this.clearRing();
        this.ringG?.destroy();
        this.ringG = null;
        super.deactivate();
    }
}
