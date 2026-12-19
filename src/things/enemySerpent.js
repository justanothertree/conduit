import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// WORLD 7 — the Coil Serpent: a hooded serpent that slithers the
// flats in a low coil (hood + forked tongue + banded coils — a
// silhouette nothing else in the game has). When a player is on
// its level it REARS UP with a clear telegraph — hood flared,
// dashed arc to the landing spot, 0.65s — then lunges in an arc
// at where the player stood, lands, and recoils into its coil,
// slow and punishable, before slithering on. The counter is
// vertical: jump the arc or step off its level; unlike the
// Charger's flat dash, the lunge clears low cover and lands
// where you were, so standing still is what gets bitten.
//
// Gravity + tile collision (serpentGroup walls=true). Host-
// authoritative: puppets follow the synced position, and the
// windup telegraph rides the constructs row channel exactly like
// the Percher's (netConstructs/syncRemoteConstructs below — the
// server allowlists 'serpent' construct rows, state 0-2), so
// guests see the reared pose + dashed arc during the windup.
export default class Serpent extends BaseEnemy {
    static FRAME = 96;

    static ensureTextures(scene) {
        const F = Serpent.FRAME, c = F / 2;
        const make = (key, reared) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const body = 0x65a30d, dark = 0x3f6212, belly = 0xd9f99d;
            // Coiled base: stacked banded ellipses (the coil).
            g.fillStyle(dark, 1).fillEllipse(c, c + 34, 72, 26);
            g.fillStyle(body, 1).fillEllipse(c, c + 26, 60, 24);
            g.fillStyle(belly, 1).fillEllipse(c, c + 30, 44, 12);
            g.lineStyle(4, dark, 0.8);
            g.lineBetween(c - 26, c + 20, c - 20, c + 36);
            g.lineBetween(c + 2, c + 18, c + 6, c + 36);
            g.lineBetween(c + 26, c + 20, c + 30, c + 34);
            // Rattle tail curling off the coil.
            g.lineStyle(6, body, 1);
            g.beginPath();
            g.arc(c - 34, c + 22, 11, Math.PI * 0.4, Math.PI * 1.7, false);
            g.strokePath();
            g.fillStyle(0xfacc15, 1).fillCircle(c - 42, c + 12, 6);
            if (reared) {
                // Neck up, hood flared wide — the readable windup.
                g.fillStyle(body, 1).fillEllipse(c + 8, c - 2, 30, 52);
                g.fillStyle(dark, 1);
                g.fillTriangle(c - 2, c - 34, c - 34, c + 6, c + 2, c + 10);
                g.fillTriangle(c + 18, c - 34, c + 44, c + 6, c + 14, c + 10);
                g.fillStyle(belly, 1).fillEllipse(c + 9, c + 2, 16, 38);
                // Head high, jaw open, tongue out.
                g.fillStyle(body, 1).fillEllipse(c + 12, c - 34, 34, 22);
                g.fillStyle(0x7f1d1d, 1).fillEllipse(c + 24, c - 28, 18, 10);
                g.fillStyle(0xffffff, 1);
                g.fillTriangle(c + 18, c - 36, c + 23, c - 36, c + 20, c - 27);
                g.lineStyle(3, 0xef4444, 1);
                g.lineBetween(c + 30, c - 28, c + 44, c - 24);
                g.lineBetween(c + 44, c - 24, c + 50, c - 30);
                g.lineBetween(c + 44, c - 24, c + 50, c - 18);
                g.fillStyle(0xfacc15, 1).fillCircle(c + 8, c - 38, 4);
                g.fillStyle(0x111827, 1).fillCircle(c + 8, c - 38, 2);
            } else {
                // Low slither head resting on the coil.
                g.fillStyle(body, 1).fillEllipse(c + 22, c + 8, 36, 22);
                g.fillStyle(belly, 1).fillEllipse(c + 24, c + 14, 24, 10);
                g.fillStyle(0xfacc15, 1).fillCircle(c + 18, c + 4, 4);
                g.fillStyle(0x111827, 1).fillCircle(c + 18, c + 4, 2);
                g.lineStyle(3, 0xef4444, 1);
                g.lineBetween(c + 38, c + 10, c + 48, c + 12);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('serpentCoil', false);
        make('serpentReared', true);
    }

    constructor(scene, x, y, health = 20) {
        Serpent.ensureTextures(scene);
        super(scene, x, y, 'serpentCoil', health);
        this.name = 'serpent';
        this.damage = 8;          // contact damage on the lunge
        this.knockPower = 300;
        this.mode = 'slither';    // slither | windup | lunge | recoil
        this.cooldownUntil = 0;
        this.remoteWindup = false; // guest: host is in windup
    }

    activate(x, y, health = 20) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setTexture('serpentCoil');
        this.body.setAllowGravity(true);
        this.scaleCollision(64, 52, Serpent.FRAME - 4);
        this.mode = 'slither';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.remoteWindup = false;
        this.clearTelegraph();
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            // Windup first (Percher lesson): velocity is 0 for the
            // whole telegraph, so motion alone reads as a coil
            // until the lunge launches. The host's landing target
            // rides constructs rows; draw the same dashed arc.
            if (this.remoteWindup && time < (this.remoteTeleUntil ?? 0)) {
                this.setTexture('serpentReared');
                this.flipX = (this.lungeTx ?? this.x) < this.x;
                this.drawTelegraph();
                return;
            }
            if (this.remoteWindup) {
                this.remoteWindup = false;
                this.clearTelegraph();
            }
            const v = this.body?.velocity;
            const airborne = v && Math.abs(v.y) > 60;
            this.setTexture(airborne ? 'serpentReared' : 'serpentCoil');
            if (v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        if (this.aiBlocked()) return;
        const now = this.scene.time.now;
        const p = this.nearestPlayer();

        if (this.mode === 'slither') {
            this.setTexture('serpentCoil');
            // Slow patrol slither; turn at ledge edges via patrol().
            this.speed = 62;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil) {
                const dx = p.x - this.x, dy = p.y - this.y;
                // Rear only at a player on roughly its own level —
                // it owns the flat, not the platforms above.
                if (Math.abs(dx) > 70 && Math.abs(dx) < 340
                    && Math.abs(dy) < 110 && this.canSeePlayer(p)) { // LOS rule
                    this.mode = 'windup';
                    this.windupUntil = now + 650;
                    this.setTexture('serpentReared');
                    this.setVelocityX(0);
                    playSound(this.scene, 'energysound',
                        { detune: 700, volume: 0.3 });
                }
            }
            return;
        }

        if (this.mode === 'windup') {
            this.setVelocityX(0);
            // Track the landing spot during the telegraph, lock at
            // the end — keep moving and the arc lands behind you.
            if (p) {
                this.lungeTx = p.x;
                this.lungeTy = p.y;
                this.flipX = p.x < this.x;
            }
            this.drawTelegraph();
            if (now >= this.windupUntil) {
                this.clearTelegraph();
                const dx = (this.lungeTx ?? this.x) - this.x;
                const dir = dx >= 0 ? 1 : -1;
                // Arc: horizontal speed scaled to the gap (capped),
                // fixed hop height so the arc shape is learnable.
                const vx = Phaser.Math.Clamp(Math.abs(dx) * 1.9, 300, 620);
                this.setVelocity(dir * vx, -430);
                this.mode = 'lunge';
                this.lungeUntil = now + 1300;
                playSound(this.scene, 'energysound',
                    { detune: -100, volume: 0.35 });
            }
            return;
        }

        if (this.mode === 'lunge') {
            this.setTexture('serpentReared');
            const landed = this.body.blocked.down
                && this.body.velocity.y >= 0;
            if ((landed && now > this.windupUntil + 250)
                || now >= this.lungeUntil) {
                this.mode = 'recoil';
                this.recoilUntil = now + 1500;
                this.setTexture('serpentCoil');
                this.setVelocityX(0);
            }
            return;
        }

        // recoil: coiled and slow — the punish window.
        this.setVelocityX(0);
        this.setTexture('serpentCoil');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'slither';
            this.cooldownUntil = now + 1100;
        }
    }

    drawTelegraph() {
        if (!this.teleG?.active) {
            this.teleG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.teleG;
        g.clear();
        const tx = this.lungeTx ?? this.x, ty = this.lungeTy ?? this.y;
        // Dashed arc (parabola peaking ~130px up) + landing ring.
        g.lineStyle(3, 0xa3e635, 0.8);
        const steps = 14;
        for (let i = 0; i < steps; i += 2) {
            const t0 = i / steps, t1 = (i + 1) / steps;
            const px = (t) => this.x + (tx - this.x) * t;
            const py = (t) => this.y + (ty - this.y) * t
                - Math.sin(t * Math.PI) * 130;
            g.lineBetween(px(t0), py(t0), px(t1), py(t1));
        }
        g.lineStyle(3, 0xa3e635, 0.95).strokeEllipse(tx, ty + 34, 84, 22);
    }

    clearTelegraph() {
        this.teleG?.clear();
    }

    // Host -> guest windup state, on the boss-constructs channel:
    // one row [lungeTx, lungeTy, 64, 1] while rearing, [] otherwise
    // (the empty row clears the guest's arc when the lunge launches).
    netConstructs() {
        if (this.mode !== 'windup') return [];
        return [[Math.round(this.lungeTx ?? this.x),
            Math.round(this.lungeTy ?? this.y), 64, 1]];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const row = list.find((c) => Array.isArray(c) && c.length === 4
            && Number.isFinite(c[0]) && Number.isFinite(c[1])
            && c[3] === 1);
        if (!row) {
            this.remoteWindup = false;
            this.clearTelegraph();
            return;
        }
        this.lungeTx = row[0];
        this.lungeTy = row[1];
        this.remoteWindup = true;
        // Windup is 650ms and its row is constant while the target
        // holds still, so delta sync may send it only once (next
        // refresh: the ~1s full snapshot). 1050ms covers the full
        // telegraph on that single packet with margin; the host's
        // empty row at lunge launch clears it sooner normally.
        this.remoteTeleUntil = (this.scene?.time?.now ?? 0) + 1050;
    }

    setRemote(remote) {
        super.setRemote(remote);
        this.remoteWindup = false;
        this.clearTelegraph();
    }

    deactivate() {
        this.remoteWindup = false;
        this.clearTelegraph();
        this.teleG?.destroy();
        this.teleG = null;
        super.deactivate();
    }
}
