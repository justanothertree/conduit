import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE FLIP — the room turns over (Yalo, 2026-12-07).
//
// A small, fragile imp (HP 320) that fights by inverting the arena.
// HOW THE INVERSION WORKS (player physics untouched): gravity, jump and
// movement are never changed. Instead the boss owns the room's inner
// geometry and hazards and MIRRORS THEM top-to-bottom about the
// arena's midline:
//  * LEDGES — a row of boss-built solid ledges (walkableGroup bodies,
//    block the player, the boss floats through). Upright they hang
//    just under the ceiling; flipped they sit 120px above the floor
//    (y' = ceiling + floor - y, exactly mirrored).
//  * THE LAVA LINE — a 36px lava band along the ceiling when upright;
//    flipped, it is the floor. (The tile shell of the room is a
//    symmetric box, so mirroring ledges + lava + the boss's own height
//    IS the inverted room.)
// So upright = safe floor, lava ceiling; flipped = lava floor, hop the
// ledges. Every flip is telegraphed for 1.6s (1.3s in P3): the ledge
// SHADOWS slide from where they are to where they will be, and the
// lava line's shadow pulses on the side it is moving to, with a
// "THE ROOM TURNS" banner. Safety: a ledge never turns solid inside a
// player (ghost until clear), and if the lava is about to appear where
// a player stands, that player is lifted onto the nearest ledge top
// (no damage) — a plain reposition, not a physics change.
//
// Attack: the DIVE. It hovers, marks a SHADOW on the surface under you
// (0.9s), then drops onto it with a small slam (radius 70, 3 dmg) and
// is DAZED on the spot (gold) for 1.8/1.6/1.4s — the only time it takes
// damage. Step off the shadow, then punish.
//
// Phases (HP 320): P1 upright only, dives. P2 the room flips every
// 6.5s. P3 every 4.8s, double dives, shorter daze.
//
// Body: 44x44 in a 128x128 frame — the smallest boss — no gravity, no
// tile collision, clamped to the arena.
//
// Multiplayer: host-authoritative. constructs rows: ledges
// [centreX, topY, width, 0 ghost | 1 solid], the lava line
// [centreX, bandTopY, 36, 2 telegraph | 3 live], dive shadow
// [x, y, 140, 4], slam [x, y, 140, 5]. Non-hosts rebuild the same
// solid ledges and judge their own player; daze rides shieldDown.
export default class Boss10 extends BaseEnemy {
    static MAX_HEALTH = 320;
    static FRAME = 128;
    static BODY = 44;
    static COLOR = 0xa3e635;   // lime — arena walls, ledges
    static LAVA = 0xf97316;
    static LAVA_H = 36;
    static LEDGE_H = 24;
    static LEDGE_UP = 120;     // ledge top above the floor when flipped
    static SLAM_R = 70;

    static phaseFor(frac) { return frac > 0.6 ? 1 : frac > 0.3 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss10.FRAME, c = F / 2;
        const make = (key, dazed) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // A spinning-top imp: two mirrored halves (it IS the flip).
            g.fillStyle(0x365314, 1).fillTriangle(c - 26, c, c + 26, c, c, c - 34);
            g.fillStyle(0x1a2e05, 1).fillTriangle(c - 26, c, c + 26, c, c, c + 34);
            g.fillStyle(dazed ? 0xfde047 : Boss10.COLOR, 1).fillCircle(c, c, 12);
            g.fillStyle(0x000000, 1).fillCircle(c - 5, c - 2, 3).fillCircle(c + 5, c + 2, 3);
            if (dazed) { g.lineStyle(3, 0xfde047, 1).strokeCircle(c, c - 44, 10); }
            g.lineStyle(2, 0xd9f99d, 0.8).strokeTriangle(c - 26, c, c + 26, c, c, c - 34);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('flipIdle', false);
        make('flipDazed', true);
    }

    constructor(scene, x, y, health = Boss10.MAX_HEALTH) {
        Boss10.ensureTextures(scene);
        super(scene, x, y, 'flipIdle', health);
        this.name = 'boss10';
        this.bossBarLabel = 'THE FLIP';
        this.arenaWallColor = Boss10.COLOR;
        this.damage = 0;
        this.knockPower = 200;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle';   // idle | hover | mark | dive | dazed | rise | roar
        this.flipped = false;
        this.ledges = [];
        this.lavaG = null;
        this.fx = null;
        this.shieldDown = false;
        this.awake = false;
        this.stats = { flips: 0, dives: 0, hits: 0, dazes: 0, guarded: 0, phaseChanges: 0, lifts: 0 };
        this.log = [];
        this.remote = { lava: null, lavaTele: null, shadow: null, slam: null };
    }

    activate(x, y, health = Boss10.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setDepth(860);
        this.setTexture('flipIdle');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss10.BODY, Boss10.BODY);
        this.body.setOffset((Boss10.FRAME - Boss10.BODY) / 2, (Boss10.FRAME - Boss10.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.flipped = false;
        this.flipTele = null;
        this.shieldDown = false;
        this.unlockBossArena();
        this.clearConstructs();
        K.computeArena(this, x, y);
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    note(ev, extra) { K.note(this, ev, extra); }

    // ---------- the room ----------

    mirrorY(y) { return this.ceilingY + this.groundTop - y; }

    // Ledge rects (top-left) for a given orientation.
    ledgeRects(flipped) {
        const W = this.arenaRight - this.arenaLeft;
        const n = Math.max(3, Math.round((W - 160) / 290));
        const spacing = (W - 160) / n;
        const w = Math.min(160, Math.round(spacing - 96));
        const out = [];
        for (let i = 0; i < n; i++) {
            const cx = this.arenaLeft + 80 + spacing * (i + 0.5);
            const topFlipped = this.groundTop - Boss10.LEDGE_UP;
            const top = flipped ? topFlipped : this.mirrorY(topFlipped + Boss10.LEDGE_H);
            out.push({ x: Math.round(cx - w / 2), y: Math.round(top), w, h: Boss10.LEDGE_H });
        }
        return out;
    }

    lavaTop(flipped) { return flipped ? this.groundTop - Boss10.LAVA_H : this.ceilingY; }

    buildRoom(flipped, remote = false) {
        for (const b of this.ledges) K.removeBlock(b, true);
        this.ledges = this.ledgeRects(flipped).map((r) => {
            const blk = K.makeBlock(this, r.x, r.y, r.w, r.h, Boss10.COLOR, 'ledge');
            blk.remoteConstruct = remote;
            return blk;
        });
        this.flipped = flipped;
        if (!remote) this.lavaLive = true;
        this.drawLava();
    }

    drawLava() {
        if (!this.lavaG?.active) this.lavaG = this.scene.add.graphics().setDepth(847);
        const g = this.lavaG;
        g.clear();
        const show = this.isRemote ? !!this.remote.lava : this.lavaLive;
        if (!show) return;
        const top = this.isRemote ? this.remote.lava.top : this.lavaTop(this.flipped);
        const x0 = this.arenaLeft + 32, x1 = this.arenaRight - 32;
        const t = this.scene.time.now;
        g.fillStyle(0x7c2d12, 1).fillRect(x0, top, x1 - x0, Boss10.LAVA_H);
        g.fillStyle(Boss10.LAVA, 1);
        const edge = top === this.ceilingY ? top + Boss10.LAVA_H : top;
        for (let x = x0; x < x1; x += 24) {
            const wob = 5 * Math.sin(t / 180 + x / 40);
            g.fillRect(x, top + 6, 24, Boss10.LAVA_H - 12);
            g.fillStyle(0xfde047, 0.9).fillCircle(x + 12, edge + (edge === top ? 3 : -3) + wob * 0.3, 3).fillStyle(Boss10.LAVA, 1);
        }
    }

    tickLedges() {
        for (const b of this.ledges) {
            if (b.state === 'ghost' && (b.wantSolid ?? true)) K.solidify(this, b);
        }
    }

    tickLava() {
        const live = this.isRemote ? this.remote.lava : (this.lavaLive ? { top: this.lavaTop(this.flipped) } : null);
        if (!live) return;
        if (this.scene.time.now < (this.lavaGraceUntil ?? 0)) return;
        const p = this.player;
        if (K.rectHitsPlayer(p, this.arenaLeft + 32, live.top, this.arenaRight - 32, live.top + Boss10.LAVA_H, 3)) {
            const up = live.top === this.ceilingY ? 1 : -1;   // floor lava pops you up, ceiling lava knocks you down
            K.hurt(this, 'lava', 0, 3, 700, up < 0 ? -560 : 260);
        }
    }

    // Lift a player out of where the lava is about to be.
    safeRelocate(flipped) {
        const p = this.player;
        if (!p?.body) return;
        const top = this.lavaTop(flipped);
        const q = K.playerBox(p);
        if (!(q.b > top - 4 && q.t < top + Boss10.LAVA_H + 4)) return;
        if (flipped) {
            // Nearest ledge top.
            let best = null, bd = Infinity;
            for (const r of this.ledgeRects(true)) {
                const cx = r.x + r.w / 2;
                if (Math.abs(cx - q.cx) < bd) { bd = Math.abs(cx - q.cx); best = r; }
            }
            if (best) K.liftPlayerTo(p, Phaser.Math.Clamp(q.cx, best.x + 20, best.x + best.w - 20), best.y);
        } else {
            K.liftPlayerTo(p, q.cx, this.groundTop);
        }
        this.stats.lifts++;
        this.note('lift', { flipped });
    }

    startFlipTele(now) {
        const dur = (this.phase === 3 ? 1300 : 1600) * this.rateMult;
        this.flipTele = { until: now + dur, start: now, to: !this.flipped, g: this.scene.add.graphics().setDepth(848) };
        this.note('flipTele', { to: this.flipTele.to ? 'flipped' : 'upright' });
        const cam = this.scene.cameras.main;
        const t = this.scene.add.text(cam.width / 2, cam.height * 0.22, 'THE ROOM TURNS', {
            fontSize: '26px', color: '#d9f99d', fontStyle: 'bold', stroke: '#000000', strokeThickness: 6,
        }).setOrigin(0.5).setScrollFactor(0).setDepth(2000);
        this.scene.tweens.add({ targets: t, alpha: 0, delay: dur - 300, duration: 300, onComplete: () => t.destroy() });
        playSound(this.scene, 'energysound', { detune: -1000, volume: 0.45 });
    }

    // Shifting shadows: ledge outlines slide from now -> destination, and
    // the lava line's shadow pulses where it is going.
    drawFlipTele(g, to, f) {
        g.clear();
        const from = this.ledgeRects(!to), dest = this.ledgeRects(to);
        for (let i = 0; i < dest.length; i++) {
            const y = Phaser.Math.Linear(from[i].y, dest[i].y, Phaser.Math.Easing.Cubic.InOut(f));
            g.fillStyle(0x000000, 0.35).fillRect(dest[i].x, y, dest[i].w, dest[i].h);
            g.lineStyle(2, Boss10.COLOR, 0.9).strokeRect(dest[i].x, dest[i].y, dest[i].w, dest[i].h);
        }
        const top = this.lavaTop(to);
        const a = 0.25 + 0.35 * Math.abs(Math.sin(this.scene.time.now / 90));
        g.fillStyle(Boss10.LAVA, a).fillRect(this.arenaLeft + 32, top, this.arenaRight - this.arenaLeft - 64, Boss10.LAVA_H);
        g.lineStyle(3, 0xfde047, 0.9).strokeRect(this.arenaLeft + 32, top, this.arenaRight - this.arenaLeft - 64, Boss10.LAVA_H);
    }

    doFlip(now) {
        const to = this.flipTele.to;
        this.flipTele.g.destroy();
        this.flipTele = null;
        this.safeRelocate(to);
        this.buildRoom(to);
        this.tickLedges();
        this.lavaGraceUntil = now + 350;
        // Mirror the boss itself.
        const ny = Phaser.Math.Clamp(this.mirrorY(this.y), this.ceilingY + 80, this.groundTop - 80);
        this.setPosition(this.x, ny); this.body.reset(this.x, ny);
        this.stats.flips++;
        this.note('flip', { flipped: to });
        this.scene.cameras.main.shake(220, 0.006);
        this.scene.cameras.main.flash(120, 190, 242, 100);
        this.nextFlipAt = now + this.flipEvery();
    }

    flipEvery() { return (this.phase === 3 ? 4800 : 6500) * this.rateMult; }

    // ---------- loop ----------

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE FLIP', 'WATCH THE SHADOWS. THE ROOM WILL TURN.', K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.6, 0.3);
            this.updateBossBarVisibility();
            this.tickLedges();
            this.drawLava();
            this.tickLava();
            this.tickRemoteFx();
            this.setTexture(this.shieldDown ? 'flipDazed' : 'flipIdle');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.buildRoom(false);
            this.mode = 'hover';
            this.modeUntil = this.scene.time.now + 1500;
        }
        if (this.awake) {
            this.tickLedges();
            this.drawLava();
            this.tickLava();
            this.tickAI();
            K.clampToArena(this, 40);
        } else this.setVelocity(0, 0);
        this.shieldDown = this.mode === 'dazed';
        this.updateBossBarVisibility();
    }

    restoreTint() {
        if (this.mode === 'roar') { this.setTint(0xffffff); return; }
        if (this.mode === 'dazed' || (this.isRemote && this.shieldDown)) { this.setTint(0xfef08a); return; }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0xbef264 : 0x84cc16);
    }

    locoAnims() { }

    hoverY() { return this.flipped ? this.groundTop - 340 : this.groundTop - 300; }

    tickAI() {
        const now = this.scene.time.now;
        const cx = (this.arenaLeft + this.arenaRight) / 2;
        // Flip clock (P2+). A flip never starts mid-dive/daze.
        if (this.phase >= 2 && !this.flipTele && now >= (this.nextFlipAt ?? 0)
            && (this.mode === 'hover' || this.mode === 'rise')) {
            this.startFlipTele(now);
        }
        if (this.flipTele) {
            this.drawFlipTele(this.flipTele.g, this.flipTele.to, Phaser.Math.Clamp((now - this.flipTele.start) / (this.flipTele.until - this.flipTele.start), 0, 1));
            K.driftTo(this, cx, (this.ceilingY + this.groundTop) / 2, 200);
            this.angle += 9;
            if (now >= this.flipTele.until) { this.angle = 0; this.doFlip(now); this.mode = 'hover'; this.modeUntil = now + 900; }
            return;
        }
        if (this.mode === 'roar') {
            K.driftTo(this, cx, this.hoverY(), 160);
            if (now > this.roarUntil) {
                this.mode = 'hover'; this.modeUntil = now + 800; this.restoreTint();
                if (this.phase === 2 && this.stats.flips === 0) this.nextFlipAt = now + 600;
            }
            return;
        }
        const p = this.nearestPlayer();
        if (this.mode === 'hover') {
            const tx = p ? Phaser.Math.Clamp(p.x + Math.sin(now / 700) * 160, this.arenaLeft + 80, this.arenaRight - 80) : cx;
            K.driftTo(this, tx, this.hoverY(), 220);
            if (now >= this.modeUntil && p) this.startMark(now, p);
            return;
        }
        if (this.mode === 'mark') {
            K.driftTo(this, this.markX, this.hoverY(), 260);
            this.drawShadow(now);
            if (now >= this.modeUntil) {
                this.mode = 'dive';
                this.stats.dives++;
                this.note('dive', { x: Math.round(this.markX) });
                playSound(this.scene, 'energysound', { detune: 700, volume: 0.3 });
            }
            return;
        }
        if (this.mode === 'dive') {
            this.drawShadow(now);
            const ty = this.markY - 26;
            const dx = this.markX - this.x, dy = ty - this.y;
            const d = Math.hypot(dx, dy);
            if (d < 18) { this.slam(now); return; }
            this.setVelocity(dx / d * 900, dy / d * 900);
            return;
        }
        if (this.mode === 'dazed') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) { this.mode = 'rise'; this.setTexture('flipIdle'); this.restoreTint(); }
            return;
        }
        if (this.mode === 'rise') {
            K.driftTo(this, this.x, this.hoverY(), 300);
            if (Math.abs(this.y - this.hoverY()) < 20) {
                if (this.phase === 3 && !this.secondDive) { this.secondDive = true; this.mode = 'hover'; this.modeUntil = now + 250; }
                else { this.secondDive = false; this.mode = 'hover'; this.modeUntil = now + (this.phase === 1 ? 1300 : 1000) * this.rateMult; }
            }
            return;
        }
        this.setVelocity(0, 0);
    }

    // The surface under the target: the top of whatever the player
    // stands over (ledge, floor) — the shadow lands there.
    surfaceUnder(x, fromY) {
        let best = this.groundTop;
        for (const b of this.ledges) {
            if (b.state !== 'solid') continue;
            if (x >= b.bx && x <= b.bx + b.bw && b.by >= fromY - 8 && b.by < best) best = b.by;
        }
        return best;
    }

    startMark(now, p) {
        this.markX = Phaser.Math.Clamp(p.x, this.arenaLeft + 60, this.arenaRight - 60);
        const feet = p.body ? p.body.bottom : p.y + 44;
        this.markY = this.surfaceUnder(this.markX, feet);
        this.mode = 'mark';
        this.modeUntil = now + Math.max(700, 900 * this.rateMult);
        this.markStart = now;
        if (!this.shadowG?.active) this.shadowG = this.scene.add.graphics().setDepth(849);
        this.note('mark', { x: Math.round(this.markX), y: Math.round(this.markY) });
    }

    drawShadow(now) {
        const g = this.shadowG;
        if (!g?.active) return;
        g.clear();
        const f = Phaser.Math.Clamp((now - this.markStart) / 900, 0, 1);
        g.fillStyle(0x000000, 0.25 + 0.35 * f).fillEllipse(this.markX, this.markY - 4, Boss10.SLAM_R * 2 * (0.5 + 0.5 * f), 18);
        g.lineStyle(3, Boss10.COLOR, 0.9).strokeEllipse(this.markX, this.markY - 4, Boss10.SLAM_R * 2, 22);
    }

    slam(now) {
        this.setVelocity(0, 0);
        this.shadowG?.clear();
        this.slamFx = { x: this.markX, y: this.markY - 30, until: now + 160 };
        if (K.circleHitsPlayer(this.player, this.markX, this.markY - 30, Boss10.SLAM_R)) {
            K.hurt(this, 'slam', this.player.x >= this.markX ? 1 : -1, 3, 500, -380);
        }
        const ring = this.scene.add.circle(this.markX, this.markY - 20, Boss10.SLAM_R, Boss10.COLOR, 0.35).setDepth(849);
        this.scene.tweens.add({ targets: ring, scale: 1.3, alpha: 0, duration: 260, onComplete: () => ring.destroy() });
        this.scene.cameras.main.shake(100, 0.003);
        this.mode = 'dazed';
        this.modeUntil = now + (this.phase === 1 ? 1800 : this.phase === 2 ? 1600 : 1400);
        this.stats.dazes++;
        this.note('dazed', { dur: this.modeUntil - now });
        this.setTexture('flipDazed');
        this.restoreTint();
        K.floatText(this, 'DIZZY — STRIKE', '#fef08a', -70);
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'dazed';
        if (!open) { K.guardSpark(this, 0xd9f99d); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss10.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 900;
                this.scene.cameras.main.shake(200, 0.004);
                this.restoreTint();
            }
        }
        return ok;
    }

    applyDamage(x, y, damage = 1) { return super.applyDamage(x, y, damage, 0); }

    playerCollide(player) {
        if (!player?.body) return;
        const dir = player.x >= this.x ? 1 : -1;
        if (Math.abs(player.body.velocity.x) < 40) player.setVelocityX(dir * 120);
    }

    // ---------- multiplayer ----------

    netConstructs() {
        const out = [];
        for (const b of this.ledges) {
            if (!b.active || b.state === 'gone') continue;
            out.push([Math.round(b.bx + b.bw / 2), Math.round(b.by), Math.max(32, Math.round(b.bw)), b.state === 'solid' ? 1 : 0]);
        }
        const cx = Math.round((this.arenaLeft + this.arenaRight) / 2);
        if (this.lavaLive) out.push([cx, Math.round(this.lavaTop(this.flipped)), Boss10.LAVA_H, 3]);
        if (this.flipTele) out.push([cx, Math.round(this.lavaTop(this.flipTele.to)), Boss10.LAVA_H, 2]);
        if (this.mode === 'mark' || this.mode === 'dive') out.push([Math.round(this.markX), Math.round(this.markY), Boss10.SLAM_R * 2, 4]);
        if (this.slamFx && this.scene.time.now < this.slamFx.until) out.push([Math.round(this.slamFx.x), Math.round(this.slamFx.y), Boss10.SLAM_R * 2, 5]);
        return out.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const ledgeRows = [];
        this.remote.lava = null; this.remote.lavaTele = null; this.remote.shadow = null;
        let slam = null;
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [x, y, h, s] = c;
            if (![x, y, h].every(Number.isFinite) || h < 32 || h > 640) continue;
            if (s === 0 || s === 1) ledgeRows.push({ x, y, w: h, s });
            else if (s === 2) this.remote.lavaTele = { top: y };
            else if (s === 3) this.remote.lava = { top: y };
            else if (s === 4) this.remote.shadow = { x, y };
            else if (s === 5) slam = { x, y };
        }
        // Ledges: rebuild only when the set changes (a flip).
        const key = ledgeRows.map((r) => `${r.x}|${r.y}|${r.w}`).join(',');
        if (key !== this._remoteLedgeKey) {
            this._remoteLedgeKey = key;
            for (const b of this.ledges) K.removeBlock(b, true);
            this.ledges = ledgeRows.map((r) => {
                const blk = K.makeBlock(this, r.x - r.w / 2, r.y, r.w, Boss10.LEDGE_H, Boss10.COLOR, 'ledge');
                blk.remoteConstruct = true;
                return blk;
            });
        }
        ledgeRows.forEach((r, i) => { if (this.ledges[i]) this.ledges[i].wantSolid = r.s === 1; });
        if (slam && !this._remoteSlamSeen) {
            this._remoteSlamSeen = true;
            if (K.circleHitsPlayer(this.player, slam.x, slam.y, Boss10.SLAM_R)) K.hurt(this, 'slam', this.player.x >= slam.x ? 1 : -1, 3, 500, -380);
        } else if (!slam) this._remoteSlamSeen = false;
    }

    tickRemoteFx() {
        if (!this.fx?.active) this.fx = this.scene.add.graphics().setDepth(848);
        const g = this.fx;
        g.clear();
        if (this.remote.lavaTele) {
            const to = this.remote.lavaTele.top !== this.ceilingY;
            this.drawFlipTele(g, to, 0.5);
        }
        if (this.remote.shadow) {
            g.lineStyle(3, Boss10.COLOR, 0.9).strokeEllipse(this.remote.shadow.x, this.remote.shadow.y - 4, Boss10.SLAM_R * 2, 22);
            g.fillStyle(0x000000, 0.4).fillEllipse(this.remote.shadow.x, this.remote.shadow.y - 4, Boss10.SLAM_R * 1.6, 18);
        }
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        const flipped = this.flipped;
        this.clearConstructs();
        this._remoteLedgeKey = null;
        if (!remote && this.introShown) {
            this.awake = true;
            this.buildRoom(flipped);
            this.mode = 'hover';
            this.modeUntil = (this.scene?.time?.now ?? 0) + 1500;
            this.nextFlipAt = (this.scene?.time?.now ?? 0) + this.flipEvery();
        }
    }

    clearConstructs() {
        for (const b of this.ledges ?? []) K.removeBlock(b, true);
        this.ledges = [];
        this.lavaLive = false;
        this.lavaG?.destroy(); this.lavaG = null;
        this.fx?.destroy(); this.fx = null;
        this.shadowG?.destroy(); this.shadowG = null;
        this.flipTele?.g?.destroy(); this.flipTele = null;
        this.remote = { lava: null, lavaTele: null, shadow: null, slam: null };
        this.angle = 0;
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player, 'boss10RewardPaid', 500);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss10(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
