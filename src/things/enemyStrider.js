import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// WORLD 9 — the Astrolabe Strider: a tall three-legged walker
// carrying a brass star-globe (tripod legs + ringed globe — a
// silhouette nothing else in the game has). It strides the
// galleries slowly; when a player is on its level it PLANTS,
// the globe spins up glowing and a dashed column marks the
// player's spot for 0.9s (the telegraph) — then a star shard
// drops straight down that column. The counter is a sidestep:
// the column is locked at windup start, so keep moving and it
// shatters on empty floor. Unlike the Bellcrab's floor wave
// (jump it) and the Serpent's lunge (don't be landed on), the
// shard owns one marked column of air. After the drop it
// recoils, globe dim, slow and punishable.
//
// Gravity + tile collision (striderGroup walls=true). Host-
// authoritative: puppets follow the synced position, and the
// windup column + falling shard ride the constructs row
// channel exactly like the Bellcrab's windup (netConstructs/
// syncRemoteConstructs below — the server allowlists 'strider'
// construct rows, state 0-2), so guests see the dashed column
// and the shard, and judge their own player against it.
export default class Strider extends BaseEnemy {
    static FRAME_W = 96;
    static FRAME_H = 144;
    static WINDUP_MS = 900;
    static STAR_SPEED = 620;   // px/s straight down the column
    static STAR_R = 30;        // drawn shard radius (the hit radius)
    static DROP_H = 430;       // shard spawns this far above the floor

    static ensureTextures(scene) {
        const W = Strider.FRAME_W, H = Strider.FRAME_H, c = W / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const brass = 0x92400e, dark = 0x451a03, hi = 0xe2e8f0;
            // Tripod legs: two splayed, one centre — braced wide
            // when wound up.
            g.lineStyle(7, dark, 1);
            const spread = wound ? 40 : 30;
            g.lineBetween(c - 8, 78, c - spread, H - 6);
            g.lineBetween(c + 8, 78, c + spread, H - 6);
            g.lineStyle(6, brass, 1);
            g.lineBetween(c, 80, c, H - 4);
            g.fillStyle(dark, 1);
            g.fillEllipse(c - spread, H - 4, 20, 8);
            g.fillEllipse(c + spread, H - 4, 20, 8);
            g.fillEllipse(c, H - 3, 18, 8);
            // Hip joint + neck post.
            g.fillStyle(brass, 1).fillCircle(c, 76, 13);
            g.fillRect(c - 5, 58, 10, 18);
            // The star-globe: sphere, tilted ring, star points.
            g.fillStyle(wound ? 0x1e3a5f : 0x172554, 1).fillCircle(c, 34, 30);
            g.lineStyle(4, brass, 1).strokeCircle(c, 34, 30);
            g.lineStyle(4, wound ? 0xfde68a : hi, wound ? 1 : 0.75)
                .strokeEllipse(c, 34, 84, 30);
            g.fillStyle(0xffffff, 1);
            for (const [dx, dy, r] of [[-14, -10, 3], [10, -16, 4],
                [16, 8, 3], [-8, 14, 3], [0, -2, 4]]) {
                g.fillCircle(c + dx, 34 + dy, r);
            }
            if (wound) {
                // Spinning arcs + a charged core: the drop is coming.
                g.lineStyle(3, 0xfde68a, 0.95);
                g.beginPath(); g.arc(c, 34, 38, Math.PI * 1.1, Math.PI * 1.6, false); g.strokePath();
                g.beginPath(); g.arc(c, 34, 38, Math.PI * 0.1, Math.PI * 0.6, false); g.strokePath();
                g.fillStyle(0xfbbf24, 1).fillCircle(c, 34, 9);
            }
            g.generateTexture(key, W, H);
            g.destroy();
        };
        make('strider', false);
        make('striderWound', true);
    }

    constructor(scene, x, y, health = 26) {
        Strider.ensureTextures(scene);
        super(scene, x, y, 'strider', health);
        this.name = 'strider';
        this.damage = 6;          // contact damage
        this.knockPower = 280;
        this.mode = 'stride';     // stride | windup | recoil
        this.cooldownUntil = 0;
        this.star = null;         // host: {x, y, floorY}
        this.targetX = 0;
        this.remoteWindup = false; // guest: host is in windup
        this.remoteTarget = null;  // guest: {x, floorY}
        this.remoteStar = null;    // guest: {x, y}
        this._starHurtAt = 0;
    }

    activate(x, y, health = 26) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setTexture('strider');
        this.body.setAllowGravity(true);
        this.scaleCollision(56, 110, Strider.FRAME_H - 2);
        this.mode = 'stride';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.star = null;
        this.remoteWindup = false;
        this.remoteTarget = null;
        this.remoteStar = null;
        this.clearTelegraph();
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    floorY() {
        return this.body ? this.body.bottom : this.y + 70;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            if (this.remoteWindup && time < (this.remoteTeleUntil ?? 0)) {
                this.setTexture('striderWound');
                if (this.remoteTarget) {
                    this.drawTelegraph(this.remoteTarget.x,
                        this.remoteTarget.floorY);
                }
            } else {
                if (this.remoteWindup) {
                    this.remoteWindup = false;
                    this.clearTelegraph();
                }
                this.setTexture('strider');
            }
            if (time > (this.remoteTeleUntil ?? 0)) this.remoteStar = null;
            this.drawStar(this.remoteStar);
            this.judgeStar(this.remoteStar);
            const v = this.body?.velocity;
            if (v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        const now = this.scene.time.now;
        // A falling shard keeps falling while the caster is
        // hit-stunned: it was already dropped, so freezing it
        // mid-column (the old aiBlocked-first return) left a
        // drawn, damaging star hanging in the air until the
        // stun ended. Only the strider's own AI (stride /
        // windup / recoil) waits out the stun. Remote puppets
        // returned above; dead returned above that.
        this.tickStar(delta);
        if (this.aiBlocked()) return;
        const p = this.nearestPlayer();

        if (this.mode === 'stride') {
            this.setTexture('strider');
            this.speed = 40;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil && this.body.blocked.down) {
                const dx = p.x - this.x, dy = p.y - this.y;
                if (Math.abs(dx) > 70 && Math.abs(dx) < 420
                    && Math.abs(dy) < 160 && this.canSeePlayer(p)) { // LOS rule
                    this.mode = 'windup';
                    this.windupUntil = now + Strider.WINDUP_MS;
                    // Locked NOW: sidestepping during the windup
                    // is the counter.
                    this.targetX = p.x;
                    this.setTexture('striderWound');
                    this.setVelocityX(0);
                    playSound(this.scene, 'energysound',
                        { detune: 800, volume: 0.3 });
                }
            }
            return;
        }

        if (this.mode === 'windup') {
            this.setVelocityX(0);
            this.drawTelegraph(this.targetX, this.floorY());
            if (now >= this.windupUntil) {
                this.clearTelegraph();
                const fy = this.floorY();
                this.star = { x: this.targetX, y: fy - Strider.DROP_H, floorY: fy };
                this.mode = 'recoil';
                this.recoilUntil = now + 1500;
                this.setTexture('strider');
                playSound(this.scene, 'energysound',
                    { detune: 200, volume: 0.4 });
            }
            return;
        }

        // recoil: globe dim, slow — the punish window.
        this.setVelocityX(0);
        this.setTexture('strider');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'stride';
            this.cooldownUntil = now + 1400;
        }
    }

    tickStar(delta) {
        if (!this.star) { this.drawStar(null); return; }
        this.star.y += Strider.STAR_SPEED * Math.min(delta, 50) / 1000;
        if (this.star.y >= this.star.floorY - 8) {
            this.scene.cameras.main.shake(70, 0.002);
            this.star = null;
            this.drawStar(null);
            return;
        }
        this.drawStar(this.star);
        this.judgeStar(this.star);
    }

    // The shard is exactly the drawn star: sidestep the column
    // or be off its level. Judged against the LOCAL player only.
    judgeStar(star) {
        const p = this.player;
        if (!star || !p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._starHurtAt < 900) return;
        const b = p.body;
        const nx = Math.max(b.left + 4, Math.min(b.right - 4, star.x));
        const ny = Math.max(b.top + 4, Math.min(b.bottom - 4, star.y));
        if (Math.hypot(star.x - nx, star.y - ny) < Strider.STAR_R) {
            this._starHurtAt = now;
            const dir = p.x >= star.x ? 1 : -1;
            p.TakeDamage(dir * 380, -460, 6, 400);
        }
    }

    drawTelegraph(tx, floorY) {
        if (!this.teleG?.active) {
            this.teleG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.teleG;
        g.clear();
        // Dashed column from drop height to the floor + target
        // ring: the exact path and landing spot of the shard.
        g.lineStyle(3, 0xe2e8f0, 0.9);
        for (let y = floorY - Strider.DROP_H; y < floorY - 10; y += 36) {
            g.lineBetween(tx - Strider.STAR_R, y, tx - Strider.STAR_R, y + 20);
            g.lineBetween(tx + Strider.STAR_R, y, tx + Strider.STAR_R, y + 20);
        }
        g.lineStyle(4, 0xfde68a, 1).strokeEllipse(tx, floorY - 6, 84, 22);
        g.fillStyle(0xfde68a, 0.9).fillCircle(tx, floorY - 6, 5);
    }

    drawStar(star) {
        if (!this.starG?.active) {
            this.starG = this.scene.add.graphics().setDepth(846);
        }
        const g = this.starG;
        g.clear();
        if (!star) return;
        // Four-point star shard with a bright core + trail.
        g.lineStyle(5, 0xe2e8f0, 0.45);
        g.lineBetween(star.x, star.y - Strider.STAR_R - 46,
            star.x, star.y - Strider.STAR_R);
        g.fillStyle(0xe2e8f0, 0.95);
        const r = Strider.STAR_R, w = 9;
        g.fillTriangle(star.x, star.y - r, star.x - w, star.y, star.x + w, star.y);
        g.fillTriangle(star.x, star.y + r, star.x - w, star.y, star.x + w, star.y);
        g.fillTriangle(star.x - r, star.y, star.x, star.y - w, star.x, star.y + w);
        g.fillTriangle(star.x + r, star.y, star.x, star.y - w, star.x, star.y + w);
        g.fillStyle(0xfbbf24, 1).fillCircle(star.x, star.y, 8);
    }

    clearTelegraph() {
        this.teleG?.clear();
    }

    // Host -> guest state, on the boss-constructs channel:
    // windup row [targetX, floorY, 64, 1] while the globe spins
    // up, shard row [starX, starY, 64, 2] while it falls, []
    // otherwise (the empty row clears the guest's column/shard).
    netConstructs() {
        const rows = [];
        if (this.mode === 'windup') {
            rows.push([Math.round(this.targetX),
                Math.round(this.floorY()), 64, 1]);
        }
        if (this.star) {
            rows.push([Math.round(this.star.x),
                Math.round(this.star.y), 64, 2]);
        }
        return rows;
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = list.filter((c) => Array.isArray(c) && c.length === 4
            && Number.isFinite(c[0]) && Number.isFinite(c[1])
            && (c[3] === 1 || c[3] === 2));
        this.remoteWindup = rows.some((c) => c[3] === 1);
        const wind = rows.find((c) => c[3] === 1);
        this.remoteTarget = wind ? { x: wind[0], floorY: wind[1] } : null;
        if (!this.remoteWindup) this.clearTelegraph();
        const shard = rows.find((c) => c[3] === 2);
        this.remoteStar = shard ? { x: shard[0], y: shard[1] } : null;
        // Windup is 900ms and its row is constant, so delta sync
        // may send it only once (next refresh: the ~1s full
        // snapshot). 1400ms covers the full telegraph on that
        // single packet with margin; live shard rows move, so
        // they refresh every broadcast, and the host's empty row
        // at shatter clears them sooner normally.
        this.remoteTeleUntil = (this.scene?.time?.now ?? 0) + 1400;
    }

    setRemote(remote) {
        super.setRemote(remote);
        this.remoteWindup = false;
        this.remoteTarget = null;
        this.remoteStar = null;
        this.star = null;
        this.clearTelegraph();
        this.starG?.clear();
    }

    deactivate() {
        this.remoteWindup = false;
        this.remoteTarget = null;
        this.remoteStar = null;
        this.star = null;
        this.clearTelegraph();
        this.teleG?.destroy();
        this.teleG = null;
        this.starG?.destroy();
        this.starG = null;
        super.deactivate();
    }
}
