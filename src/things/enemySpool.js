import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import { firstWallHit, hasLineOfSight } from "./combatFeel.js";

// WORLD 10 — the Spool: a wound ball of pink thread on stubby
// feet that shuffles the braid galleries. When a player is on
// its level it PLANTS and a dashed thread marks the line from
// its core through the player's spot for 0.9s (the telegraph,
// locked at windup start) — then the thread SNAPS solid for
// 0.35s and touching it hurts. The counter is stepping off the
// line: unlike the Strider's marked column (sidestep) and the
// Bellcrab's floor wave (jump it), the thread owns one diagonal
// line of air. After the snap it recoils, thread slack, slow
// and punishable.
//
// Gravity + tile collision (spoolGroup walls=true). Host-
// authoritative: puppets follow the synced position, and the
// thread rides the constructs row channel as an endpoint pair
// (state 1 telegraph, state 2 live snap — server allowlists
// 'spool' construct rows, state 0-2), so guests see the dashed
// line and the snap, and judge their own player against it.
// Guest expiry is split by state, Part B style: telegraph rows
// 1400ms (constant 900ms window, delta-synced once), live rows
// snap duration + 200ms from first sight of that exact row set,
// so a dropped end packet cannot leave a phantom thread.
export default class Spool extends BaseEnemy {
    static FRAME = 96;
    static WINDUP_MS = 900;
    static SNAP_MS = 350;
    static THREAD_R = 12;      // hit half-width of the snapped thread
    static REACH = 460;        // thread length past the locked point

    static ensureTextures(scene) {
        const F = Spool.FRAME, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const pink = wound ? 0xec4899 : 0xbe185d;
            const dark = 0x500724;
            // Stubby feet.
            g.fillStyle(dark, 1);
            g.fillEllipse(c - 18, F - 5, 24, 10);
            g.fillEllipse(c + 18, F - 5, 24, 10);
            // Wound thread ball: overlapping arcs.
            g.fillStyle(pink, 1).fillCircle(c, c - 4, 34);
            g.lineStyle(4, dark, 0.55);
            for (const dy of [-22, -10, 2, 14, 24]) {
                g.beginPath();
                g.arc(c, c - 4 + dy, 30 - Math.abs(dy) / 2,
                    Math.PI * 0.08, Math.PI * 0.92, false);
                g.strokePath();
            }
            g.lineStyle(3, 0xf9a8d4, 0.8);
            g.beginPath(); g.arc(c, c - 4, 36, Math.PI * 1.15, Math.PI * 1.55, false); g.strokePath();
            g.beginPath(); g.arc(c, c - 4, 36, Math.PI * 0.15, Math.PI * 0.55, false); g.strokePath();
            // Eye core: dim slack, bright when wound.
            g.fillStyle(0x27272a, 1).fillCircle(c, c - 4, 13);
            g.fillStyle(wound ? 0xfde68a : 0xf472b6, 1).fillCircle(c, c - 4, 8);
            g.fillStyle(0xffffff, 1).fillCircle(c - 3, c - 7, 3);
            if (wound) {
                // Loose thread ends whipping out.
                g.lineStyle(4, 0xf9a8d4, 0.95);
                g.lineBetween(c - 30, c - 26, c - 46, c - 42);
                g.lineBetween(c + 30, c - 26, c + 46, c - 42);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('spool', false);
        make('spoolWound', true);
    }

    constructor(scene, x, y, health = 24) {
        Spool.ensureTextures(scene);
        super(scene, x, y, 'spool', health);
        this.name = 'spool';
        this.damage = 5;          // contact damage
        this.knockPower = 260;
        this.mode = 'shuffle';    // shuffle | windup | snap | recoil
        this.cooldownUntil = 0;
        this.thread = null;       // host: {x1,y1,x2,y2}
        this.remoteThread = null; // guest: {x1,y1,x2,y2,state}
        this._snapHurtAt = 0;
    }

    activate(x, y, health = 24) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setTexture('spool');
        this.body.setAllowGravity(true);
        this.scaleCollision(52, 72, Spool.FRAME - 2);
        this.mode = 'shuffle';
        this.cooldownUntil = (this.scene?.time?.now ?? 0) + 900;
        this.thread = null;
        this.remoteThread = null;
        this.clearThread();
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    coreY() { return this.y - 4; }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            const rt = this.remoteThread;
            const live = rt && time <= (rt.state === 2
                ? (this.remoteLiveUntil ?? 0)
                : (this.remoteTeleUntil ?? 0));
            if (live) {
                this.setTexture('spoolWound');
                this.drawThread(rt, rt.state === 1);
                if (rt.state === 2) this.judgeThread(rt);
            } else {
                this.remoteThread = null;
                this.setTexture('spool');
                this.clearThread();
            }
            const v = this.body?.velocity;
            if (v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        const now = this.scene.time.now;
        // A snapped thread keeps ticking while the caster is
        // hit-stunned: it was already snapped solid, so freezing
        // it (the old aiBlocked-first return) left a drawn,
        // damaging line parked in the air — unjudged on the host
        // and expired on guests — until the stun ended. Only the
        // spool's own AI (shuffle / windup / recoil) waits out
        // the stun. Remote puppets returned above; dead above
        // that. (Bellcrab waves / Strider shard rule.)
        if (this.tickThread(now)) return;
        if (this.aiBlocked()) return;
        const p = this.nearestPlayer();

        if (this.mode === 'shuffle') {
            this.setTexture('spool');
            this.speed = 34;
            this.patrol(now);
            this.flipX = this.direction < 0;
            if (p && now >= this.cooldownUntil && this.body.blocked.down) {
                const dx = p.x - this.x, dy = p.y - this.coreY();
                if (Math.abs(dx) > 80 && Math.abs(dx) < 400
                    && Math.abs(dy) < 170
                    // LOS rule: no threading through a wall.
                    && hasLineOfSight(this.scene, this.x, this.coreY(), p.x, p.y)) {
                    // Locked NOW: stepping off the line during
                    // the windup is the counter. The thread runs
                    // from the core through the player's centre,
                    // extended to a fixed reach.
                    const len = Math.hypot(dx, dy) || 1;
                    this.thread = {
                        x1: this.x, y1: this.coreY(),
                        x2: this.x + dx / len * Spool.REACH,
                        y2: this.coreY() + dy / len * Spool.REACH,
                    };
                    // Clip the thread at the first wall past the
                    // player: the snap never reaches through solid
                    // tiles (guest rows carry the clipped endpoint).
                    const clip = firstWallHit(this.scene,
                        this.thread.x1, this.thread.y1,
                        this.thread.x2, this.thread.y2);
                    if (clip) { this.thread.x2 = clip.x; this.thread.y2 = clip.y; }
                    this.mode = 'windup';
                    this.windupUntil = now + Spool.WINDUP_MS;
                    this.setTexture('spoolWound');
                    this.setVelocityX(0);
                    playSound(this.scene, 'energysound',
                        { detune: 700, volume: 0.3 });
                }
            }
            return;
        }

        if (this.mode === 'windup') {
            this.setVelocityX(0);
            this.drawThread(this.thread, true);
            if (now >= this.windupUntil) {
                this.mode = 'snap';
                this.snapUntil = now + Spool.SNAP_MS;
                playSound(this.scene, 'energysound',
                    { detune: -400, volume: 0.4 });
            }
            return;
        }

        // snap is ticked detached above (tickThread), before the
        // aiBlocked gate, so it runs through hit-stun.

        // recoil: thread slack, slow — the punish window.
        this.setVelocityX(0);
        this.setTexture('spool');
        if (now >= (this.recoilUntil ?? 0)) {
            this.mode = 'shuffle';
            this.cooldownUntil = now + 1300;
        }
    }

    // Detached snapped thread: draw, judge, and expire on its
    // own timer even while the caster is hit-stunned. Returns
    // true when the snap consumed this frame (the caller then
    // skips the AI, exactly as the old in-line snap block did).
    // While stunned the body keeps its knockback velocity — the
    // plant (setVelocityX 0) is AI, not thread — but expiry
    // still drops the wound texture so a slack spool never
    // wears it with no thread out.
    tickThread(now) {
        if (this.mode !== 'snap') return false;
        if (!this.aiBlocked()) this.setVelocityX(0);
        this.drawThread(this.thread, false);
        this.judgeThread(this.thread);
        if (now >= this.snapUntil) {
            this.thread = null;
            this.clearThread();
            this.mode = 'recoil';
            this.recoilUntil = now + 1400;
            this.setTexture('spool');
        }
        return true;
    }

    // The drawn thread (half-width THREAD_R) is the hit line.
    // Judged against the LOCAL player only.
    judgeThread(t) {
        const p = this.player;
        if (!t || !p?.body || p.alive === false) return;
        const now = this.scene.time.now;
        if (now - this._snapHurtAt < 900) return;
        const b = p.body;
        const len = Math.hypot(t.x2 - t.x1, t.y2 - t.y1);
        const steps = Math.max(2, Math.ceil(len / 24));
        for (let i = 0; i <= steps; i++) {
            const x = t.x1 + (t.x2 - t.x1) * i / steps;
            const y = t.y1 + (t.y2 - t.y1) * i / steps;
            const nx = Math.max(b.left + 4, Math.min(b.right - 4, x));
            const ny = Math.max(b.top + 4, Math.min(b.bottom - 4, y));
            if (Math.hypot(x - nx, y - ny) < Spool.THREAD_R) {
                this._snapHurtAt = now;
                const dir = p.x >= this.x ? 1 : -1;
                p.TakeDamage(dir * 360, -440, 6, 400);
                return;
            }
        }
    }

    drawThread(t, telegraph) {
        if (!this.threadG?.active) {
            this.threadG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.threadG;
        g.clear();
        if (!t) return;
        g.lineStyle(4, 0xf472b6, 1).strokeCircle(t.x2, t.y2, 10);
        if (telegraph) {
            const len = Math.hypot(t.x2 - t.x1, t.y2 - t.y1);
            const steps = Math.max(2, Math.floor(len / 32));
            g.lineStyle(4, 0xf472b6, 0.9);
            for (let i = 0; i < steps; i += 2) {
                const a = i / steps, b = Math.min(1, (i + 1) / steps);
                g.lineBetween(
                    t.x1 + (t.x2 - t.x1) * a, t.y1 + (t.y2 - t.y1) * a,
                    t.x1 + (t.x2 - t.x1) * b, t.y1 + (t.y2 - t.y1) * b);
            }
        } else {
            g.lineStyle(Spool.THREAD_R * 2, 0xec4899, 0.55)
                .lineBetween(t.x1, t.y1, t.x2, t.y2);
            g.lineStyle(5, 0xffffff, 0.95)
                .lineBetween(t.x1, t.y1, t.x2, t.y2);
        }
    }

    clearThread() {
        this.threadG?.clear();
    }

    // Host -> guest state, on the boss-constructs channel:
    // endpoint pair rows, state 1 while winding up, state 2
    // while snapped, [] otherwise.
    netConstructs() {
        if (!this.thread) return [];
        if (this.mode !== 'windup' && this.mode !== 'snap') return [];
        const state = this.mode === 'windup' ? 1 : 2;
        const t = this.thread;
        return [
            [Math.round(t.x1), Math.round(t.y1), 64, state],
            [Math.round(t.x2), Math.round(t.y2), 64, state],
        ];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = list.filter((c) => Array.isArray(c) && c.length === 4
            && Number.isFinite(c[0]) && Number.isFinite(c[1])
            && (c[3] === 1 || c[3] === 2));
        if (rows.length < 2) {
            this.remoteThread = null;
            this.clearThread();
            return;
        }
        const now = this.scene?.time?.now ?? 0;
        this.remoteThread = {
            x1: rows[0][0], y1: rows[0][1],
            x2: rows[1][0], y2: rows[1][1], state: rows[0][3],
        };
        // Split expiry: telegraph 1400ms covers the constant
        // 900ms windup on a single delta packet; live snap rows
        // expire SNAP_MS + 200ms from first sight of that exact
        // row set (a full-snapshot refresh does not extend it).
        if (rows[0][3] === 1) {
            this.remoteTeleUntil = now + 1400;
            this._remoteLiveKey = null;
        } else {
            const key = JSON.stringify(rows);
            if (key !== this._remoteLiveKey) {
                this._remoteLiveKey = key;
                this.remoteLiveUntil = now + Spool.SNAP_MS + 200;
            }
        }
    }

    setRemote(remote) {
        super.setRemote(remote);
        this.remoteThread = null;
        this.thread = null;
        this.clearThread();
    }

    deactivate() {
        this.remoteThread = null;
        this.thread = null;
        this.clearThread();
        this.threadG?.destroy();
        this.threadG = null;
        super.deactivate();
    }
}
