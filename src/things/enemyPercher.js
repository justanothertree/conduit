import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// WORLD 6 — the Percher: a stone gargoyle that sits folded on a
// ledge like a statue (horns, folded wings, curled tail — a
// silhouette nothing else in the game has) and watches the route
// below. When a player comes within range it wakes with a clear
// telegraph — eyes flare, wings spread, a dashed line to the dive
// target, 0.7s — then dives in a straight line at where the player
// stood, and flaps back up to its perch. The counter is movement:
// keep walking and the dive whiffs into the floor; the punish
// window is the slow climb back.
//
// No gravity (percherGroup allowGravity: false, walls=true so the
// dive can thud into terrain instead of passing through it).
// Host-authoritative like every enemy: puppets follow the synced
// position, and the windup telegraph rides the constructs row
// channel (netConstructs/syncRemoteConstructs below — the server
// already allowlists 'percher' construct rows, state 0-2), so
// guests see the wing-spread pose + dashed dive line during the
// 0.7s windup instead of a stone statue that suddenly dives.
export default class Percher extends BaseEnemy {
    static FRAME = 96;

    static ensureTextures(scene) {
        const F = Percher.FRAME, c = F / 2;
        const make = (key, awake) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const stone = 0x64748b, dark = 0x334155, light = 0x94a3b8;
            if (awake) {
                // Wings spread wide — the readable wake-up pose.
                g.fillStyle(dark, 1);
                g.fillTriangle(c - 8, c - 6, c - 46, c - 34, c - 40, c + 8);
                g.fillTriangle(c + 8, c - 6, c + 46, c - 34, c + 40, c + 8);
                g.fillStyle(stone, 1);
                g.fillTriangle(c - 8, c - 2, c - 38, c - 26, c - 34, c + 6);
                g.fillTriangle(c + 8, c - 2, c + 38, c - 26, c + 34, c + 6);
            } else {
                // Folded wings hugging the body.
                g.fillStyle(dark, 1);
                g.fillTriangle(c - 10, c - 16, c - 26, c + 22, c - 6, c + 24);
                g.fillTriangle(c + 10, c - 16, c + 26, c + 22, c + 6, c + 24);
            }
            // Hunched body + head + horns + curled tail.
            g.fillStyle(stone, 1).fillEllipse(c, c + 8, 40, 48);
            g.fillStyle(light, 1).fillEllipse(c, c + 14, 24, 30);
            g.fillStyle(stone, 1).fillCircle(c, c - 20, 15);
            g.fillStyle(dark, 1);
            g.fillTriangle(c - 14, c - 28, c - 22, c - 44, c - 4, c - 32);
            g.fillTriangle(c + 14, c - 28, c + 22, c - 44, c + 4, c - 32);
            g.lineStyle(5, dark, 1);
            g.beginPath();
            g.arc(c + 18, c + 26, 12, Math.PI * 0.2, Math.PI * 1.5, false);
            g.strokePath();
            // Feet gripping the perch.
            g.fillStyle(dark, 1);
            g.fillRect(c - 16, c + 30, 12, 6).fillRect(c + 4, c + 30, 12, 6);
            // Eyes: dim slits asleep, flared amber awake.
            if (awake) {
                g.fillStyle(0xfbbf24, 1);
                g.fillCircle(c - 6, c - 20, 4).fillCircle(c + 6, c - 20, 4);
                g.fillStyle(0xffffff, 1).fillTriangle(c - 5, c - 10, c - 1, c - 10, c - 3, c - 4);
                g.fillTriangle(c + 5, c - 10, c + 1, c - 10, c + 3, c - 4);
            } else {
                g.fillStyle(dark, 1);
                g.fillRect(c - 10, c - 21, 8, 3).fillRect(c + 2, c - 21, 8, 3);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('percherStone', false);
        make('percherAwake', true);
    }

    constructor(scene, x, y, health = 16) {
        Percher.ensureTextures(scene);
        super(scene, x, y, 'percherStone', health);
        this.name = 'percher';
        this.damage = 8;          // contact damage on the dive
        this.knockPower = 320;
        this.mode = 'perch';      // perch | windup | dive | return
        this.cooldownUntil = 0;
        this.remoteWindup = false; // guest: host is in windup
    }

    activate(x, y, health = 16) {
        super.activate(x, y, health);
        // Direct set, not setHomePosition (first-write only): a
        // pooled Percher reused at a new ledge must perch THERE.
        this.homeX = x;
        this.homeY = y;
        this.setTexture('percherStone');
        this.body.setAllowGravity(false);
        this.scaleCollision(44, 56);
        this.mode = 'perch';
        this.cooldownUntil = 0;
        this.returnUntil = 0;
        this.remoteWindup = false;
        this.clearTelegraph();
        // A pooled Percher reused after dying mid-return must not
        // keep the return-only upward pass-through (see return).
        if (this.body?.checkCollision) this.body.checkCollision.up = true;
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            // Windup first: velocity is 0 for the whole 0.7s
            // telegraph, so the motion pose below read as stone
            // until the dive launched. The host's dive target
            // rides constructs rows (syncRemoteConstructs); draw
            // the same dashed line + wing-spread pose it draws.
            if (this.remoteWindup && time < (this.remoteTeleUntil ?? 0)) {
                this.setTexture('percherAwake');
                this.flipX = (this.diveTx ?? this.x) < this.x;
                this.drawTelegraph();
                return;
            }
            if (this.remoteWindup) {
                // Rows stopped (dive launched / packet lost): the
                // expiry keeps a stale line from hanging around.
                this.remoteWindup = false;
                this.clearTelegraph();
            }
            // Pose follows motion: diving/climbing reads awake.
            // Only steer flipX from real motion — at rest the
            // host-synced flip (NetworkManager) is the truth.
            const v = this.body?.velocity;
            const moving = v && Math.hypot(v.x, v.y) > 40;
            this.setTexture(moving ? 'percherAwake' : 'percherStone');
            if (v && Math.abs(v.x) > 10) this.flipX = v.x < 0;
            return;
        }
        if (this.aiBlocked()) return;
        const now = this.scene.time.now;
        const p = this.nearestPlayer();

        if (this.mode === 'perch') {
            this.setVelocity(0, 0);
            this.setTexture('percherStone');
            if (p && now >= this.cooldownUntil) {
                const dx = p.x - this.x, dy = p.y - this.y;
                // Wake when the player is below-ish and in range —
                // it guards the route under its ledge, not the sky.
                if (Math.hypot(dx, dy) < 460 && dy > -80 && this.canSeePlayer(p)) { // LOS rule
                    this.mode = 'windup';
                    this.windupUntil = now + 700;
                    this.setTexture('percherAwake');
                    playSound(this.scene, 'energysound', { detune: 500, volume: 0.3 });
                }
            }
            return;
        }

        if (this.mode === 'windup') {
            this.setVelocity(0, 0);
            // Track the target during the telegraph, lock at the end.
            if (p) {
                this.diveTx = p.x;
                this.diveTy = p.y;
                this.flipX = p.x < this.x;
            }
            this.drawTelegraph();
            if (now >= this.windupUntil) {
                this.clearTelegraph();
                const dx = (this.diveTx ?? this.x) - this.x;
                const dy = (this.diveTy ?? this.y + 200) - this.y;
                const d = Math.hypot(dx, dy) || 1;
                this.setVelocity(dx / d * 540, dy / d * 540);
                this.mode = 'dive';
                this.diveUntil = now + 1100;
                playSound(this.scene, 'energysound', { detune: -200, volume: 0.35 });
            }
            return;
        }

        if (this.mode === 'dive') {
            const hitWall = this.body.blocked.down || this.body.blocked.left
                || this.body.blocked.right || this.body.blocked.up;
            if (hitWall || now >= this.diveUntil) {
                this.mode = 'return';
                this.returnUntil = now + 3000;
                // Upward pass-through while returning (restored at
                // the perch): the straight line home can pin it
                // under its own ledge (e.g. the (92,61) perch over
                // the row-64 platform) forever. Only the up
                // direction opens — down/left/right tile collision,
                // player contact and weapon overlaps all stay live,
                // so the return is still the punish window, and it
                // can't phase sideways/down through floors. The
                // 3s deadline below is the backstop for any other
                // geometry (an unobstructed return takes <2.5s:
                // dive <= ~594px at 240px/s back).
                if (this.body?.checkCollision) {
                    this.body.checkCollision.up = false;
                }
                this.setVelocity(0, 0);
            }
            return;
        }

        // return: flap back to the perch (the punish window).
        const dx = this.homeX - this.x, dy = this.homeY - this.y;
        const d = Math.hypot(dx, dy);
        if (d < 14 || now >= (this.returnUntil ?? 0)) {
            this.setPosition(this.homeX, this.homeY);
            this.body.reset(this.homeX, this.homeY);
            this.setVelocity(0, 0);
            if (this.body?.checkCollision) {
                this.body.checkCollision.up = true;
            }
            this.mode = 'perch';
            this.cooldownUntil = now + 1600;
            this.setTexture('percherStone');
        } else {
            this.setVelocity(dx / d * 240, dy / d * 240);
            this.flipX = dx < 0;
        }
    }

    drawTelegraph() {
        if (!this.teleG?.active) {
            this.teleG = this.scene.add.graphics().setDepth(845);
        }
        const g = this.teleG;
        g.clear();
        const tx = this.diveTx ?? this.x, ty = this.diveTy ?? this.y;
        // Dashed dive line + target ring: where it will land.
        g.lineStyle(3, 0xfbbf24, 0.75);
        const d = Math.hypot(tx - this.x, ty - this.y) || 1;
        for (let s = 30; s < d; s += 36) {
            const t0 = s / d, t1 = Math.min(1, (s + 18) / d);
            g.lineBetween(
                this.x + (tx - this.x) * t0, this.y + (ty - this.y) * t0,
                this.x + (tx - this.x) * t1, this.y + (ty - this.y) * t1);
        }
        g.lineStyle(3, 0xfbbf24, 0.9).strokeCircle(tx, ty, 26);
    }

    clearTelegraph() {
        this.teleG?.clear();
    }

    // Host -> guest windup state, on the boss-constructs channel:
    // one row [diveTx, diveTy, 96, 1] while winding up, [] at every
    // other time (the empty row is what clears the guest's line
    // when the dive launches — delta sync sends it because the
    // constructs JSON changed). Row shape obeys the server/client
    // validation bounds (h 32-640, state 0-2) as-is.
    netConstructs() {
        if (this.mode !== 'windup') return [];
        return [[Math.round(this.diveTx ?? this.x),
            Math.round(this.diveTy ?? this.y), 96, 1]];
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
        this.diveTx = row[0];
        this.diveTy = row[1];
        this.remoteWindup = true;
        // Windup is 700ms and its row is constant while the target
        // holds still, so delta sync may send it only once (next
        // refresh: the ~1s full snapshot). 1100ms covers the full
        // telegraph on that single packet with margin; beyond that,
        // silence means the dive launched (or the host vanished)
        // and the line must not linger. The host's empty row at
        // dive launch clears it sooner in the normal case.
        this.remoteTeleUntil = (this.scene?.time?.now ?? 0) + 1100;
    }

    setRemote(remote) {
        super.setRemote(remote);
        // Authority flip either way: no stale guest telegraph, and
        // a host caught mid-return hands over a normal body.
        this.remoteWindup = false;
        this.clearTelegraph();
        if (this.body?.checkCollision) this.body.checkCollision.up = true;
    }

    deactivate() {
        this.remoteWindup = false;
        this.clearTelegraph();
        this.teleG?.destroy();
        this.teleG = null;
        super.deactivate();
    }
}
