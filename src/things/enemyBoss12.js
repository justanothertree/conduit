import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE DECOY — find the real one (Yalo, 2026-12-07).
//
// A small masked duellist that fills the room with AFTERIMAGES. Each
// cycle:
//  * SCATTER (0.8s) — it splits into 3 / 4 / 5 identical figures that
//    fly to spots across the arena, alternating LOW (60px over the
//    floor: hop over it) and HIGH (200px: don't jump into it).
//  * HOLD (3.0 / 2.6 / 2.2s) — every afterimage slides slowly toward
//    you at its own height and deals CONTACT damage (3). Only one is real. THE TELL: the
//    real one casts a SHADOW on the floor under it and its mask glints
//    white every 0.6s; afterimages cast none and never glint. Hit the
//    real one (afterimages don't take hits, weapons pass through).
//  * BLINK — the real one vanishes and REPOSITIONS BEHIND YOU: a ring
//    and its own shadow form at the destination for 0.7s first (so it
//    is always readable), then it slashes toward you — a 130x90 box,
//    4 dmg. Jump it or step away.
//  * DAZED (1.8 / 1.6 / 1.4s) — after the slash it staggers (gold), the
//    afterimages pop: free hits.
// Phases (HP 380) add afterimages, speed their drift and shorten the
// hold/daze.
//
// Body: 50x50 in a 160x160 frame, floats, no tile collision, clamped.
//
// Multiplayer: host-authoritative. constructs rows: afterimages
// [x, y, 64, 0 forming | 1 live], blink mark [x, y, 96, 2], slash
// [x, y, 130, 3 facing right | 4 facing left]. Non-hosts draw the same
// figures (and the shadow under the synced real boss) and judge their
// own player. Daze rides shieldDown.
export default class Boss12 extends BaseEnemy {
    static MAX_HEALTH = 380;
    static FRAME = 160;
    static BODY = 50;
    static COLOR = 0xe879f9;   // fuchsia — arena walls
    static TOUCH_R = 26;
    static SLASH_W = 130;
    static SLASH_H = 90;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss12.FRAME, c = F / 2;
        const make = (key, dazed) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x4a044e, 1).fillTriangle(c - 30, c + 34, c + 30, c + 34, c, c - 20); // cloak
            g.fillStyle(0x701a75, 1).fillCircle(c, c - 22, 15);
            g.fillStyle(dazed ? 0xfde047 : 0xf5d0fe, 1).fillEllipse(c, c - 22, 22, 14);          // mask
            g.fillStyle(0x000000, 1).fillEllipse(c - 5, c - 23, 6, 3).fillEllipse(c + 5, c - 23, 6, 3);
            g.lineStyle(3, 0xf0abfc, 1).lineBetween(c + 18, c - 4, c + 52, c - 30);            // blade
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('decoyIdle', false);
        make('decoyDazed', true);
    }

    constructor(scene, x, y, health = Boss12.MAX_HEALTH) {
        Boss12.ensureTextures(scene);
        super(scene, x, y, 'decoyIdle', health);
        this.name = 'boss12';
        this.bossBarLabel = 'THE DECOY';
        this.arenaWallColor = Boss12.COLOR;
        this.damage = 0;
        this.knockPower = 200;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle';   // idle | scatter | hold | blink | slash | dazed | roar
        this.decoys = [];
        this.remoteRows = [];
        this.shieldDown = false;
        this.awake = false;
        this.stats = { cycles: 0, decoys: 0, blinks: 0, slashes: 0, hits: 0, holdHits: 0, dazeHits: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss12.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setDepth(860);
        this.setTexture('decoyIdle');
        this.setAlpha(1);
        this.body.setAllowGravity(false);
        this.body.setSize(Boss12.BODY, Boss12.BODY);
        this.body.setOffset((Boss12.FRAME - Boss12.BODY) / 2, (Boss12.FRAME - Boss12.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.shieldDown = false;
        this.unlockBossArena();
        this.clearConstructs();
        K.computeArena(this, x, y);
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE DECOY', 'ONLY THE REAL ONE CASTS A SHADOW.', K.insideTrigger(this), K.introLockRects(this));
        if (!this.gfx?.active) this.gfx = this.scene.add.graphics().setDepth(845);
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemote();
            this.setTexture(this.shieldDown ? 'decoyDazed' : 'decoyIdle');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.mode = 'hold0';
            this.modeUntil = this.scene.time.now + 1200;
        }
        if (this.awake) { this.tickAI(); if (this.mode !== 'blink' && this.mode !== 'slash') K.clampToArena(this, 40); }
        else this.setVelocity(0, 0);
        this.shieldDown = this.mode === 'dazed';
        this.drawFx();
        this.updateBossBarVisibility();
    }

    restoreTint() {
        if (this.mode === 'roar') { this.setTint(0xffffff); return; }
        if (this.mode === 'dazed' || (this.isRemote && this.shieldDown)) { this.setTint(0xfde68a); return; }
        this.setTint();
    }

    locoAnims() { }

    // ---------- figures ----------

    figureCount() { return this.phase === 1 ? 3 : this.phase === 2 ? 4 : 5; }
    driftSpeed() { return (this.phase === 1 ? 30 : this.phase === 2 ? 40 : 50) / this.rateMult; }

    spawnDecoy(x, y, tx, ty, remote = false) {
        const img = this.scene.add.image(x, y, 'decoyIdle').setDepth(859);
        const d = { img, x, y, tx, ty, stage: 'forming', remote };
        this.decoys.push(d);
        return d;
    }

    // Spread spots: equal slices of the arena, jittered, the real one
    // takes a random slot (never the one nearest the player).
    startScatter(now) {
        this.clearDecoys();
        const n = this.figureCount();
        const L = this.arenaLeft + 120, R = this.arenaRight - 120;
        const slots = [];
        for (let i = 0; i < n; i++) {
            const x = L + (R - L) * (i + 0.5) / n + (Math.random() - 0.5) * 60;
            const y = this.groundTop - (i % 2 === 0 ? 50 : 200) - Math.random() * 12;
            slots.push({ x, y });
        }
        const p = this.nearestPlayer();
        // Fairness: no figure may form on top of you. Any slot within
        // 150px of the player is pushed out to 150px (away from the wall).
        if (p) for (const s of slots) {
            if (Math.abs(s.x - p.x) >= 150) continue;
            let side = s.x >= p.x ? 1 : -1;
            if ((side > 0 && p.x + 150 > R) || (side < 0 && p.x - 150 < L)) side = -side;
            s.x = Phaser.Math.Clamp(p.x + side * 150, L, R);
        }
        let nearest = 0;
        if (p) slots.forEach((s, i) => { if (Math.abs(s.x - p.x) < Math.abs(slots[nearest].x - p.x)) nearest = i; });
        let realIdx = Math.floor(Math.random() * n);
        if (realIdx === nearest) realIdx = (realIdx + 1) % n;
        slots.forEach((s, i) => {
            if (i === realIdx) { this.realTarget = s; return; }
            this.spawnDecoy(this.x, this.y, s.x, s.y);
            this.stats.decoys++;
        });
        this.mode = 'scatter';
        this.modeUntil = now + 800;
        this.setAlpha(1);
        this.stats.cycles++;
        this.note('scatter', { n, real: realIdx });
        playSound(this.scene, 'energysound', { detune: -300, volume: 0.3 });
    }

    clearDecoys(pop = false) {
        for (const d of this.decoys) {
            if (!d.img?.active) continue;
            if (pop && this.scene?.sys?.isActive()) {
                this.scene.tweens.add({ targets: d.img, alpha: 0, scale: 1.4, duration: 220, onComplete: () => d.img.destroy() });
            } else d.img.destroy();
        }
        this.decoys = [];
    }

    tickDecoys(now, dt) {
        const p = this.nearestPlayer();
        for (const d of this.decoys) {
            if (d.stage === 'forming') {
                const k = Math.min(1, dt * 7);
                d.x += (d.tx - d.x) * k; d.y += (d.ty - d.y) * k;
                // Goes live on the hold beat — but never while touching you.
                if (this.mode === 'hold' && !(this.player && K.circleHitsPlayer(this.player, d.x, d.y, Boss12.TOUCH_R + 24))) d.stage = 'live';
            } else if (p && !d.remote) {
                // Afterimages steer toward you only from range (>140px);
                // up close they keep gliding, so one clean hop (low) or
                // staying grounded (high) lets them pass instead of the
                // figure turning round on top of you.
                const dx = p.x - d.x;
                if (Math.abs(dx) > 140 || !d.vx) d.vx = Math.sign(dx || 1) * this.driftSpeed();
                d.x = Phaser.Math.Clamp(d.x + d.vx * dt, this.arenaLeft + 40, this.arenaRight - 40);
            }
            d.img.setPosition(d.x, d.y).setAlpha(d.stage === 'live' ? 0.95 : 0.6);
            d.img.flipX = p ? p.x < d.x : false;
            if (d.stage === 'live' && K.circleHitsPlayer(this.player, d.x, d.y, Boss12.TOUCH_R)) {
                K.hurt(this, d.y > this.groundTop - 120 ? 'decoy-low' : 'decoy-high', this.player.x >= d.x ? 1 : -1, 3, 700, -360);
            }
        }
    }

    // ---------- AI ----------

    tickAI() {
        const now = this.scene.time.now;
        const dt = Math.min(this.scene.game.loop.delta / 1000, 0.05);
        const p = this.nearestPlayer();
        this.tickDecoys(now, dt);
        if (this.mode === 'roar') {
            this.setVelocity(0, 0);
            if (now > this.roarUntil) this.startScatter(now);
            return;
        }
        if (this.mode === 'hold0') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) this.startScatter(now);
            return;
        }
        if (this.mode === 'scatter') {
            K.driftTo(this, this.realTarget.x, this.realTarget.y, 700);
            if (now >= this.modeUntil) {
                this.mode = 'hold';
                this.modeUntil = now + (this.phase === 1 ? 3000 : this.phase === 2 ? 2600 : 2200) * this.rateMult;
            }
            return;
        }
        if (this.mode === 'hold') {
            // Slides exactly like an afterimage (same speed, own height).
            if (p) {
                const dx = p.x - this.x;
                this.setVelocity(Math.abs(dx) > 6 ? Math.sign(dx) * this.driftSpeed() : 0, 0);
                this.flipX = p.x < this.x;
            }
            if (now >= this.modeUntil && p) this.startBlink(now, p);
            return;
        }
        if (this.mode === 'blink') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) this.startSlash(now);
            return;
        }
        if (this.mode === 'slash') {
            this.setVelocity(0, 0);
            const b = this.slashBox;
            if (!b.hit && K.rectHitsPlayer(this.player, b.x0, b.y0, b.x1, b.y1, 3)) {
                b.hit = true;
                K.hurt(this, 'slash', b.dir, 4, 500, -380);
            }
            if (now >= this.modeUntil) {
                this.mode = 'dazed';
                this.modeUntil = now + (this.phase === 1 ? 1800 : this.phase === 2 ? 1600 : 1400);
                this.clearDecoys(true);
                this.setTexture('decoyDazed');
                this.restoreTint();
                this.note('dazed', { dur: this.modeUntil - now });
                K.floatText(this, 'EXPOSED — STRIKE', '#fde68a', -80);
            }
            return;
        }
        if (this.mode === 'dazed') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) { this.setTexture('decoyIdle'); this.restoreTint(); this.startScatter(now); }
            return;
        }
        this.setVelocity(0, 0);
    }

    startBlink(now, p) {
        const facing = p.flipX ? -1 : 1;
        // Behind = opposite the way the player faces; if that is the wall,
        // the other side (still telegraphed).
        let x = p.x - facing * 110;
        if (x < this.arenaLeft + 50 || x > this.arenaRight - 50) x = p.x + facing * 110;
        x = Phaser.Math.Clamp(x, this.arenaLeft + 50, this.arenaRight - 50);
        const y = Phaser.Math.Clamp(p.y - 10, this.ceilingY + 60, this.groundTop - 50);
        this.setPosition(x, y); this.body.reset(x, y);
        this.setAlpha(0.35);
        this.blinkDir = p.x >= x ? 1 : -1;
        this.flipX = this.blinkDir < 0;
        this.mode = 'blink';
        this.modeUntil = now + Math.max(600, 700 * this.rateMult);
        this.stats.blinks++;
        this.note('blink', { x: Math.round(x), y: Math.round(y), dir: this.blinkDir });
        playSound(this.scene, 'energysound', { detune: 1000, volume: 0.4 });
    }

    startSlash(now) {
        this.setAlpha(1);
        const dir = this.blinkDir;
        const x0 = dir > 0 ? this.x : this.x - Boss12.SLASH_W;
        this.slashBox = { x0, x1: x0 + Boss12.SLASH_W, y0: this.y - Boss12.SLASH_H / 2, y1: this.y + Boss12.SLASH_H / 2, dir, hit: false };
        this.mode = 'slash';
        this.modeUntil = now + 250;
        this.stats.slashes++;
        this.note('slash', { dir });
        playSound(this.scene, 'energysound', { detune: 200, volume: 0.35 });
    }

    // Shadow under the REAL one (the tell), blink ring, slash arc.
    drawFx() {
        const g = this.gfx;
        if (!g) return;
        g.clear();
        const now = this.scene.time.now;
        if (this.mode !== 'idle' && this.mode !== 'hold0') {
            const w = 60 - Math.min(30, (this.groundTop - this.y) / 10);
            g.fillStyle(0x000000, 0.45).fillEllipse(this.x, this.groundTop - 3, w, 10);
        }
        const blink = this.isRemote ? this.remoteBlink : (this.mode === 'blink' ? { x: this.x, y: this.y } : null);
        if (blink) {
            const f = (now % 300) / 300;
            g.lineStyle(4, Boss12.COLOR, 1).strokeCircle(blink.x, blink.y, 48 - 20 * f);
            g.lineStyle(2, 0xffffff, 0.9).strokeCircle(blink.x, blink.y, 56);
        }
        const sb = this.isRemote ? this.remoteSlash : (this.mode === 'slash' ? this.slashBox : null);
        if (sb) {
            g.fillStyle(0xffffff, 0.55).fillRect(sb.x0, sb.y0, sb.x1 - sb.x0, sb.y1 - sb.y0);
            g.lineStyle(3, Boss12.COLOR, 1).strokeRect(sb.x0, sb.y0, sb.x1 - sb.x0, sb.y1 - sb.y0);
        }
        // Real one's mask glint every 0.6s.
        if ((this.mode === 'hold' || this.mode === 'scatter' || (this.isRemote && !this.shieldDown)) && (now % 600) < 120) {
            g.fillStyle(0xffffff, 1).fillCircle(this.x + (this.flipX ? -4 : 4), this.y - 24, 5);
        }
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false) {
        const open = this.isRemote ? (this.alpha > 0.5) : (this.mode === 'hold' || this.mode === 'dazed' || this.mode === 'scatter');
        if (!open) { K.guardSpark(this, 0xf5d0fe); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile);
        if (ok && !this.isRemote && !this.dead) {
            if (this.mode === 'dazed') this.stats.dazeHits++; else this.stats.holdHits++;
            const ph = Boss12.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.clearDecoys(true);
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 900;
                this.scene.cameras.main.shake(200, 0.004);
                this.restoreTint();
            }
        }
        return ok;
    }

    applyDamage(x, y, damage = 1) { return super.applyDamage(x, y, damage, 0); }

    // The real one bites on contact too (it IS one of the figures) —
    // except while dazed or mid-blink.
    playerCollide(player) {
        if (!player?.body) return;
        const harmless = this.isRemote ? this.shieldDown || this.alpha < 0.5
            : (this.mode === 'dazed' || this.mode === 'scatter' || this.mode === 'blink' || this.mode === 'roar' || this.mode === 'hold0' || this.mode === 'idle');
        if (harmless) {
            const dir = player.x >= this.x ? 1 : -1;
            if (Math.abs(player.body.velocity.x) < 40) player.setVelocityX(dir * 120);
            return;
        }
        if (player === this.player) K.hurt(this, 'real', player.x >= this.x ? 1 : -1, 3, 700, -360);
    }

    // ---------- multiplayer ----------

    netConstructs() {
        const out = [];
        for (const d of this.decoys) out.push([Math.round(d.x), Math.round(d.y), 64, d.stage === 'live' ? 1 : 0]);
        if (this.mode === 'blink') out.push([Math.round(this.x), Math.round(this.y), 96, 2]);
        if (this.mode === 'slash') out.push([Math.round(this.x), Math.round(this.y), Boss12.SLASH_W, this.slashBox.dir > 0 ? 3 : 4]);
        return out.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = [];
        this.remoteBlink = null;
        let slash = null;
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [x, y, h, s] = c;
            if (![x, y, h].every(Number.isFinite) || h < 32 || h > 640) continue;
            if (s === 0 || s === 1) rows.push({ x, y, live: s === 1 });
            else if (s === 2) this.remoteBlink = { x, y };
            else if (s === 3 || s === 4) {
                const dir = s === 3 ? 1 : -1;
                const x0 = dir > 0 ? x : x - Boss12.SLASH_W;
                slash = { x0, x1: x0 + Boss12.SLASH_W, y0: y - Boss12.SLASH_H / 2, y1: y + Boss12.SLASH_H / 2, dir };
            }
        }
        this.setAlpha(this.remoteBlink ? 0.35 : 1);
        if (slash && !this.remoteSlash && K.rectHitsPlayer(this.player, slash.x0, slash.y0, slash.x1, slash.y1, 3)) K.hurt(this, 'slash', slash.dir, 4, 500, -380);
        this.remoteSlash = slash;
        // Reconcile afterimage images by order.
        while (this.decoys.length > rows.length) { const d = this.decoys.pop(); d.img?.destroy(); }
        rows.forEach((r, i) => {
            const d = this.decoys[i] ?? this.spawnDecoy(r.x, r.y, r.x, r.y, true);
            d.tx = r.x; d.ty = r.y; d.stage = r.live ? 'live' : 'forming';
            if (!d.seen) { d.x = r.x; d.y = r.y; d.seen = true; }
        });
    }

    tickRemote() {
        const dt = Math.min(this.scene.game.loop.delta / 1000, 0.05);
        for (const d of this.decoys) {
            const k = Math.min(1, dt * 10);
            d.x += (d.tx - d.x) * k; d.y += (d.ty - d.y) * k;
            d.img.setPosition(d.x, d.y).setAlpha(d.stage === 'live' ? 0.95 : 0.6);
            if (d.stage === 'live' && K.circleHitsPlayer(this.player, d.x, d.y, Boss12.TOUCH_R)) K.hurt(this, d.y > this.groundTop - 120 ? 'decoy-low' : 'decoy-high', this.player.x >= d.x ? 1 : -1, 3, 700, -360);
        }
        this.drawFx();
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.clearDecoys();
        this.remoteBlink = this.remoteSlash = null;
        this.setAlpha(1);
        if (!remote && this.introShown) {
            this.awake = true;
            this.mode = 'hold0';
            this.modeUntil = (this.scene?.time?.now ?? 0) + 1200;
        }
    }

    clearConstructs() {
        this.clearDecoys();
        this.gfx?.destroy(); this.gfx = null;
        this.remoteBlink = this.remoteSlash = null;
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearDecoys(true);
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player, 'boss12RewardPaid', 500);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss12(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.setAlpha(1);
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
