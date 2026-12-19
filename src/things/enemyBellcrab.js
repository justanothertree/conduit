import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// WORLD 8 — the Bellcrab: a wide, low crab wearing a cast bell
// for a shell (bell dome + eye stalks + oversized claws — a
// silhouette nothing else in the game has). It scuttles the flats
// slowly; when a player is on its level it PLANTS, raises both
// claws and rings its shell — dashed ground lines run out both
// sides for 0.8s (the telegraph) — then tolls: a shockwave races
// along the floor in BOTH directions. The counter is vertical:
// jump the wave as it passes. Unlike the Serpent's arc lunge
// (move or be landed on) and the Charger's dash (sidestep), the
// wave owns the floor line itself, so standing your ground at
// any distance on its level is what gets hit. After the toll it
// recoils, claws down, slow and punishable.
//
// Gravity + tile collision (bellcrabGroup walls=true). Host-
// authoritative: puppets follow the synced position, and the
// windup + live waves ride the constructs row channel exactly
// like the Serpent's windup (netConstructs/syncRemoteConstructs
// below — the server allowlists 'bellcrab' construct rows,
// state 0-2), so guests see the raised claws, the dashed lines
// and the waves, and judge their own player against the waves.
export default class Bellcrab extends BaseEnemy {
    static FRAME_W = 128;
    static FRAME_H = 96;
    static WINDUP_MS = 800;
    static WAVE_SPEED = 260;    // px/s along the floor
    static WAVE_RANGE = 420;    // px each way from the toll point
    static WAVE_W = 54;         // drawn wave width (the hit width)
    static WAVE_H = 54;         // drawn wave height — jump clears it

    static ensureTextures(scene) {
        const W = Bellcrab.FRAME_W, H = Bellcrab.FRAME_H, c = W / 2;
        const make = (key, raised) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const shell = 0xb45309, dark = 0x78350f, hi = 0xfacc15;
            const claw = 0xdc2626, clawDark = 0x991b1b;
            // Legs: three splayed each side, feet on the floor line.
            g.lineStyle(6, dark, 1);
            for (const s of [-1, 1]) {
                for (let i = 0; i < 3; i++) {
                    const hx = c + s * (26 + i * 8), hy = 66 + i * 4;
                    g.lineBetween(hx, hy, hx + s * 26, hy + 10);
                    g.lineBetween(hx + s * 26, hy + 10, hx + s * 34, H - 4);
                }
            }
            // Claws: oversized pincers. Down = scuttle pose;
            // raised high = the readable windup.
            for (const s of [-1, 1]) {
                const cx = c + s * 48, cy = raised ? 26 : 62;
                g.lineStyle(9, clawDark, 1);
                g.lineBetween(c + s * 30, 64, cx, cy + 12);
                g.fillStyle(claw, 1).fillEllipse(cx, cy, 34, 28);
                g.fillStyle(0x450a0a, 1);
                g.fillTriangle(cx + s * 4, cy - 12, cx + s * 22, cy - 2,
                    cx + s * 4, cy + 4);
                g.fillStyle(hi, 1).fillCircle(cx - s * 6, cy - 6, 4);
            }
            // The bell shell: dome, skirt, rim, sound holes.
            g.fillStyle(shell, 1);
            g.fillEllipse(c, 44, 76, 52);
            g.fillRect(c - 40, 52, 80, 16);
            g.lineStyle(4, hi, raised ? 1 : 0.75);
            g.lineBetween(c - 34, 58, c + 34, 58);
            g.fillStyle(dark, 1).fillRect(c - 44, 66, 88, 9);
            g.lineStyle(3, hi, 0.9).strokeRect(c - 44, 66, 88, 9);
            g.fillStyle(0x422006, 1);
            for (const dx of [-24, -8, 8, 24]) g.fillCircle(c + dx, 46, 4);
            if (raised) {
                // Ringing arcs off the shell — the toll is coming.
                g.lineStyle(3, hi, 0.9);
                g.beginPath(); g.arc(c, 44, 52, Math.PI * 1.15, Math.PI * 1.55, false); g.strokePath();
                g.beginPath(); g.arc(c, 44, 52, Math.PI * 1.45, Math.PI * 1.85, false); g.strokePath();
            }
            // Eye stalks over the rim.
            g.lineStyle(4, dark, 1);
            g.lineBetween(c - 12, 30, c - 16, 14);
            g.lineBetween(c + 12, 30, c + 16, 14);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 16, 12, 7).fillCircle(c + 16, 12, 7);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 16, 12, 3).fillCircle(c + 16, 12, 3);
            g.generateTexture(key, W, H);
            g.destroy();
        };
        make('bellcrab', false);
        make('bellcrabRaised', true);
    }

    constructor(scene, x, y, health = 24) {
        Bellcrab.ensureTextures(scene);
        super(scene, x, y, 'bellcrab', health);
        this.name = 'bellcrab';
        this.damage = 6;          // contact damage
        this.knockPower = 280;
        this.mode = 'scuttle';    // scuttle | windup | recoil
        this.cooldownUntil = 0;
        this.waves = [];          // host: [{x, dir, floorY, born}]
        this.remoteWindup = false; // guest: host is in windup
        this.remoteWaves = [];     // guest: [{x, floorY}]
        this._waveHurtAt = 0;
    }

    activate(x, y, health = 24) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setTexture('bellcrab');
        this.body.setAllowGravity(true);
        this.scaleCollision(84, 56, Bellcrab.FRAME_H - 2);
        this.mode = 'scuttle';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.waves = [];
        this.remoteWindup = false;
        this.remoteWaves = [];
        this.clearTelegraph();
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    floorY() {
        // Bottom of the body — the floor line the waves run on.
        return this.body ? this.body.bottom : this.y + 46;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            // Windup first (Serpent lesson): velocity is 0 for the
            // whole telegraph, so motion alone reads as a scuttle
            // until the toll. The host's windup/wave rows ride
            // constructs; draw the same lines and waves.
            if (this.remoteWindup && time < (this.remoteTeleUntil ?? 0)) {
                this.setTexture('bellcrabRaised');
                this.drawTelegraph(this.floorY());
            } else {
                if (this.remoteWindup) {
                    this.remoteWindup = false;
                    this.clearTelegraph();
                }
                this.setTexture('bellcrab');
            }
            if (time > (this.remoteTeleUntil ?? 0)) this.remoteWaves = [];
            this.drawWaves(this.remoteWaves);
            this.judgeWaves(this.remoteWaves);
            const v = this.body?.velocity;
            if (v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        const now = this.scene.time.now;
        // Detached waves keep tolling while the caster is
        // hit-stunned: they were already rung, so freezing them
        // mid-floor (the old aiBlocked-first return) left a
        // drawn, damaging crest parked on the floor line until
        // the stun ended. Only the crab's own AI (scuttle /
        // windup / recoil) waits out the stun. Remote puppets
        // returned above; dead returned above that.
        this.tickWaves(now, delta);
        if (this.aiBlocked()) return;
        const p = this.nearestPlayer();

        if (this.mode === 'scuttle') {
            this.setTexture('bellcrab');
            this.speed = 44;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil && this.body.blocked.down) {
                const dx = p.x - this.x, dy = p.y - this.y;
                // Toll only at a player on roughly its own level —
                // it owns the floor line, not the platforms above.
                if (Math.abs(dx) > 60 && Math.abs(dx) < 380
                    && Math.abs(dy) < 110 && this.canSeePlayer(p)) { // LOS rule
                    this.mode = 'windup';
                    this.windupUntil = now + Bellcrab.WINDUP_MS;
                    this.setTexture('bellcrabRaised');
                    this.setVelocityX(0);
                    playSound(this.scene, 'energysound',
                        { detune: 500, volume: 0.3 });
                }
            }
            return;
        }

        if (this.mode === 'windup') {
            this.setVelocityX(0);
            this.drawTelegraph(this.floorY());
            if (now >= this.windupUntil) {
                this.clearTelegraph();
                const fy = this.floorY();
                this.waves = [-1, 1].map((dir) => ({
                    x: this.x + dir * 70, dir, floorY: fy, born: now,
                }));
                this.mode = 'recoil';
                this.recoilUntil = now + 1400;
                this.setTexture('bellcrab');
                this.scene.cameras.main.shake(90, 0.002);
                playSound(this.scene, 'energysound',
                    { detune: -200, volume: 0.4 });
            }
            return;
        }

        // recoil: claws down, slow — the punish window.
        this.setVelocityX(0);
        this.setTexture('bellcrab');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'scuttle';
            this.cooldownUntil = now + 1300;
        }
    }

    tickWaves(now, delta) {
        if (!this.waves.length) { this.drawWaves([]); return; }
        const step = Bellcrab.WAVE_SPEED * Math.min(delta, 50) / 1000;
        this.waves = this.waves.filter((w) => {
            w.x += w.dir * step;
            // LOS rule: the floor wave dies on a solid wall column
            // instead of tolling through it (guest rows follow).
            const t = this.scene.walls?.getTileAtWorldXY(w.x, w.floorY - 16);
            if (t && t.index !== -1) return false;
            return Math.abs(w.x - this.x) < Bellcrab.WAVE_RANGE + 70;
        });
        this.drawWaves(this.waves);
        this.judgeWaves(this.waves);
    }

    // A wave is a floor-hugging crest exactly as drawn: jump it
    // (feet above the crest) or be off its level. Judged against
    // the LOCAL player only — every client judges itself.
    judgeWaves(waves) {
        const p = this.player;
        if (!p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._waveHurtAt < 900) return;
        for (const w of waves) {
            const b = p.body;
            if (b.right - 2 > w.x - Bellcrab.WAVE_W / 2
                && b.left + 2 < w.x + Bellcrab.WAVE_W / 2
                && b.bottom - 2 > w.floorY - Bellcrab.WAVE_H
                && b.top + 2 < w.floorY) {
                this._waveHurtAt = now;
                const dir = p.x >= w.x ? 1 : -1;
                p.TakeDamage(dir * 380, -460, 6, 400);
                return;
            }
        }
    }

    drawTelegraph(floorY) {
        if (!this.teleG?.active) {
            this.teleG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.teleG;
        g.clear();
        // Dashed ground lines both ways + end ticks: the exact
        // path and reach of the coming waves.
        g.lineStyle(3, 0xfacc15, 0.85);
        for (const dir of [-1, 1]) {
            const x0 = this.x + dir * 60;
            const x1 = this.x + dir * (Bellcrab.WAVE_RANGE + 60);
            for (let x = x0; dir > 0 ? x < x1 : x > x1; x += dir * 36) {
                g.lineBetween(x, floorY - 4, x + dir * 20, floorY - 4);
            }
            g.lineBetween(x1, floorY - 26, x1, floorY - 2);
        }
    }

    drawWaves(waves) {
        if (!this.waveG?.active) {
            this.waveG = this.scene.add.graphics().setDepth(846);
        }
        const g = this.waveG;
        g.clear();
        for (const w of waves) {
            // Crest: gold arc mound on the floor line, bright lip
            // in the travel direction.
            g.fillStyle(0xeab308, 0.5);
            g.fillEllipse(w.x, w.floorY - 8, Bellcrab.WAVE_W, Bellcrab.WAVE_H);
            g.lineStyle(4, 0xfef9c3, 0.95);
            g.beginPath();
            g.arc(w.x, w.floorY - 8, Bellcrab.WAVE_W / 2,
                Math.PI, Math.PI * 2, false);
            g.strokePath();
            g.fillStyle(0xffffff, 0.9);
            g.fillCircle(w.x, w.floorY - Bellcrab.WAVE_H + 6, 5);
        }
    }

    clearTelegraph() {
        this.teleG?.clear();
    }

    // Host -> guest state, on the boss-constructs channel:
    // windup row [x, floorY, 64, 1] while claws are raised, one
    // row [waveX, floorY, 64, 2] per live wave, [] otherwise
    // (the empty row clears the guest's lines/waves at toll end).
    netConstructs() {
        const rows = [];
        if (this.mode === 'windup') {
            rows.push([Math.round(this.x), Math.round(this.floorY()), 64, 1]);
        }
        for (const w of this.waves) {
            rows.push([Math.round(w.x), Math.round(w.floorY), 64, 2]);
        }
        return rows;
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = list.filter((c) => Array.isArray(c) && c.length === 4
            && Number.isFinite(c[0]) && Number.isFinite(c[1])
            && (c[3] === 1 || c[3] === 2));
        this.remoteWindup = rows.some((c) => c[3] === 1);
        if (!this.remoteWindup) this.clearTelegraph();
        this.remoteWaves = rows.filter((c) => c[3] === 2)
            .map((c) => ({ x: c[0], floorY: c[1] }));
        // Windup is 800ms and its row is constant, so delta sync
        // may send it only once (next refresh: the ~1s full
        // snapshot). 1250ms covers the full telegraph on that
        // single packet with margin; live wave rows move, so they
        // refresh every broadcast, and the host's empty row at
        // wave end clears them sooner normally.
        this.remoteTeleUntil = (this.scene?.time?.now ?? 0) + 1250;
    }

    setRemote(remote) {
        super.setRemote(remote);
        this.remoteWindup = false;
        this.remoteWaves = [];
        this.waves = [];
        this.clearTelegraph();
        this.waveG?.clear();
    }

    deactivate() {
        this.remoteWindup = false;
        this.remoteWaves = [];
        this.waves = [];
        this.clearTelegraph();
        this.teleG?.destroy();
        this.teleG = null;
        this.waveG?.destroy();
        this.waveG = null;
        super.deactivate();
    }
}
