import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE DECOY — a troupe of real bodies (rework, Part 19 D4c).
//
// Every figure is real. No hidden "real one", no shadow tell, no mask
// glint, no per-body health bar. All bodies share ONE 380 HP pool
// (the boss bar); hitting any live body drains it.
//  * SCATTER (0.8s) — the troupe (2 / 3 / 4 bodies by phase) flies to
//    spots across the arena, alternating LOW (60px over the floor:
//    hop over it) and HIGH (200px: don't jump into it). Forming
//    bodies are dim and not hittable.
//  * HOLD (3.0 / 2.6 / 2.2s) — every body slides slowly toward you at
//    its own height, deals CONTACT damage (3), and can be hit.
//  * BLINK — the lead body vanishes and REPOSITIONS BEHIND YOU: a ring
//    forms at the destination for 0.7s first, then it slashes toward
//    you — a 130x90 box, 4 dmg. Jump it or step away.
//  * DAZED (1.8 / 1.6 / 1.4s) — after the slash the troupe pops and
//    the lead staggers (gold): free hits.
// Hit feedback: flash + damage number on the body you hit.
//
// Body: 50x50 in a 160x160 frame, floats, no tile collision, clamped.
//
// Multiplayer: host-authoritative. Child bodies are real enemies of
// wire type 'boss12b' (netIds boss12b:<bossNetId>:<i>), broadcast like
// any enemy and puppeted on non-hosts; their wire HP mirrors the
// shared pool and shieldDown rides "live". Blink/slash telegraphs
// still ride constructs rows [x, y, 96, 2] / [x, y, 130, 3|4].
// Daze rides the controller's shieldDown.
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
        this.bodies = [];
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

    // No per-body health bar — it marked the real one (D4c). The boss
    // bar shows the shared pool.
    createHealthBar() { this.createdHealthBar = true; }
    updateHealthBar() { }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE DECOY', 'EVERY FIGURE IS REAL. HIT ANY.', K.insideTrigger(this), K.introLockRects(this));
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

    figureCount() { return this.phase === 1 ? 2 : this.phase === 2 ? 3 : 4; }
    driftSpeed() { return (this.phase === 1 ? 30 : this.phase === 2 ? 40 : 50) / this.rateMult; }

    bodyNetId(i) { return `boss12b:${this.netId ?? 'boss12'}:${i}`; }

    spawnBody(slot, i) {
        const sm = this.scene.spawnManager;
        const body = sm?.spawnBoss12Body(this.x, this.y, null, this.health, false, this.bodyNetId(i));
        if (!body) return null;
        body.parentBoss = this;
        body.tx = slot.x; body.ty = slot.y;
        body.stage = 'forming';
        body.shieldDown = false;
        body.setAlpha(0.6);
        this.bodies.push(body);
        return body;
    }

    // Spread spots: equal slices of the arena, jittered. The lead body
    // (this) takes a random slot; child bodies take the rest. All real.
    startScatter(now) {
        this.clearBodies();
        const n = this.figureCount();
        const L = this.arenaLeft + 120, R = this.arenaRight - 120;
        const slots = [];
        for (let i = 0; i < n; i++) {
            const x = L + (R - L) * (i + 0.5) / n + (Math.random() - 0.5) * 60;
            const y = this.groundTop - (i % 2 === 0 ? 50 : 200) - Math.random() * 12;
            slots.push({ x, y });
        }
        const p = this.nearestPlayer();
        // Fairness: no figure may form on top of you.
        if (p) for (const sl of slots) {
            if (Math.abs(sl.x - p.x) >= 150) continue;
            let side = sl.x >= p.x ? 1 : -1;
            if ((side > 0 && p.x + 150 > R) || (side < 0 && p.x - 150 < L)) side = -side;
            sl.x = Phaser.Math.Clamp(p.x + side * 150, L, R);
        }
        const leadIdx = Math.floor(Math.random() * n);
        let bi = 0;
        slots.forEach((sl, i) => {
            if (i === leadIdx) { this.realTarget = sl; return; }
            this.spawnBody(sl, bi++);
            this.stats.decoys++;
        });
        this.mode = 'scatter';
        this.modeUntil = now + 800;
        this.setAlpha(1);
        this.stats.cycles++;
        this.note('scatter', { n, lead: leadIdx });
        playSound(this.scene, 'energysound', { detune: -300, volume: 0.3 });
    }

    clearBodies(pop = false) {
        for (const b of this.bodies) {
            if (!b?.active) continue;
            b.stage = 'gone';
            b.shieldDown = false;
            if (pop && this.scene?.sys?.isActive() && !b.isRemote) {
                const img = this.scene.add.image(b.x, b.y, 'decoyIdle').setDepth(859).setAlpha(0.8);
                this.scene.tweens.add({ targets: img, alpha: 0, scale: 1.4, duration: 220, onComplete: () => img.destroy() });
            }
            if (!b.isRemote) { b.health = 0; b.dead = true; b.deactivate(); }
        }
        this.bodies = [];
    }

    tickBodies(now, dt) {
        const p = this.nearestPlayer();
        for (const b of this.bodies) {
            if (!b.active || b.dead) continue;
            b.health = this.health; // wire HP mirrors the shared pool
            if (b.stage === 'forming') {
                K.driftTo(b, b.tx, b.ty, 700);
                // Goes live on the hold beat — but never while touching you.
                if (this.mode === 'hold' && !(this.player && K.circleHitsPlayer(this.player, b.x, b.y, Boss12.TOUCH_R + 24))) {
                    b.stage = 'live';
                    b.shieldDown = true;
                    b.setAlpha(0.95);
                }
            } else if (b.stage === 'live' && p) {
                const dx = p.x - b.x;
                if (Math.abs(dx) > 140 || !b.vx) b.vx = Math.sign(dx || 1) * this.driftSpeed();
                b.setVelocity(b.vx, 0);
                b.flipX = p.x < b.x;
                if (b.x < this.arenaLeft + 40 || b.x > this.arenaRight - 40) b.setVelocity(0, 0);
            }
        }
        this.bodies = this.bodies.filter((b) => b.active && !b.dead);
    }

    // ---------- AI ----------

    tickAI() {
        const now = this.scene.time.now;
        const dt = Math.min(this.scene.game.loop.delta / 1000, 0.05);
        const p = this.nearestPlayer();
        this.tickBodies(now, dt);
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
                this.clearBodies(true);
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

    // Blink ring + slash arc only — no shadow/glint tells (D4c).
    drawFx() {
        const g = this.gfx;
        if (!g) return;
        g.clear();
        const now = this.scene.time.now;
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
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? (this.alpha > 0.5) : (this.mode === 'hold' || this.mode === 'dazed');
        if (!open) { K.guardSpark(this, 0xf5d0fe); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        if (ok && damage > 0) this.hitNumber(this.x, this.y, damage);
        if (ok && !this.isRemote && !this.dead) {
            if (this.mode === 'dazed') this.stats.dazeHits++; else this.stats.holdHits++;
            const ph = Boss12.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.clearBodies(true);
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 900;
                this.scene.cameras.main.shake(200, 0.004);
                this.restoreTint();
            }
        }
        return ok;
    }

    applyDamage(x, y, damage = 1) { return super.applyDamage(x, y, damage, 0); }

    hitNumber(x, y, damage) {
        if (!this.scene?.sys?.isActive()) return;
        const t = this.scene.add.text(x, y - 56, `${Math.round(damage)}`, {
            fontSize: '18px', color: '#f5d0fe', fontStyle: 'bold', stroke: '#000000', strokeThickness: 4,
        }).setOrigin(0.5).setDepth(871);
        this.scene.tweens.add({ targets: t, y: y - 92, alpha: 0, duration: 550, onComplete: () => t.destroy() });
    }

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
        if (this.mode === 'blink') out.push([Math.round(this.x), Math.round(this.y), 96, 2]);
        if (this.mode === 'slash') out.push([Math.round(this.x), Math.round(this.y), Boss12.SLASH_W, this.slashBox.dir > 0 ? 3 : 4]);
        return out.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteBlink = null;
        let slash = null;
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [x, y, h, st] = c;
            if (![x, y, h].every(Number.isFinite) || h < 32 || h > 640) continue;
            if (st === 2) this.remoteBlink = { x, y };
            else if (st === 3 || st === 4) {
                const dir = st === 3 ? 1 : -1;
                const x0 = dir > 0 ? x : x - Boss12.SLASH_W;
                slash = { x0, x1: x0 + Boss12.SLASH_W, y0: y - Boss12.SLASH_H / 2, y1: y + Boss12.SLASH_H / 2, dir };
            }
        }
        this.setAlpha(this.remoteBlink ? 0.35 : 1);
        if (slash && !this.remoteSlash && K.rectHitsPlayer(this.player, slash.x0, slash.y0, slash.x1, slash.y1, 3)) K.hurt(this, 'slash', slash.dir, 4, 500, -380);
        this.remoteSlash = slash;
    }

    tickRemote() { this.drawFx(); }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.clearBodies();
        this.remoteBlink = this.remoteSlash = null;
        this.setAlpha(1);
        if (!remote && this.introShown) {
            this.awake = true;
            this.mode = 'hold0';
            this.modeUntil = (this.scene?.time?.now ?? 0) + 1200;
        }
    }

    clearConstructs() {
        this.clearBodies();
        this.gfx?.destroy(); this.gfx = null;
        this.remoteBlink = this.remoteSlash = null;
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearBodies(true);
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

// One troupe body (D4c): a real enemy with a collision body, identical
// art/behaviour to the lead, no health bar, no tells. Damage forwards
// to the controller's shared pool; contact damage while live
// (shieldDown rides the wire as "live"). Forming bodies are dim and
// not hittable. Wire type 'boss12b'.
export class Boss12Body extends BaseEnemy {
    constructor(scene, x, y, health = Boss12.MAX_HEALTH) {
        Boss12.ensureTextures(scene);
        super(scene, x, y, 'decoyIdle', health);
        this.name = 'boss12b';
        this.damage = 0;
        this.knockPower = 200;
        this.stage = 'forming';
        this.shieldDown = false;
        this.parentBoss = null;
    }

    activate(x, y, health = Boss12.MAX_HEALTH) {
        super.activate(x, y, health);
        this.setDepth(859);
        this.setTexture('decoyIdle');
        this.setAlpha(0.6);
        this.body.setAllowGravity(false);
        this.body.setSize(Boss12.BODY, Boss12.BODY);
        this.body.setOffset((Boss12.FRAME - Boss12.BODY) / 2, (Boss12.FRAME - Boss12.BODY) / 2);
        this.stage = 'forming';
        this.shieldDown = false;
        this.setVelocity(0, 0);
        return true;
    }

    createHealthBar() { this.createdHealthBar = true; }
    updateHealthBar() { }
    locoAnims() { }
    restoreTint() { this.setTint(); }

    parent() {
        if (this.parentBoss?.active && !this.parentBoss.dead) return this.parentBoss;
        // Failover / puppet spawn: find the controller by netId prefix.
        const m = /^boss12b:(.+):\d+$/.exec(this.netId ?? '');
        const boss = m ? this.scene?.spawnManager?.netEnemies.get(m[1]) : null;
        if (boss) this.parentBoss = boss;
        return boss ?? null;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.isRemote) {
            // shieldDown on the wire = live. Forming bodies are dim.
            this.stage = this.shieldDown ? 'live' : 'forming';
            this.setAlpha(this.shieldDown ? 0.95 : 0.6);
        }
    }

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        if (this.dead) return false;
        const live = this.isRemote ? this.shieldDown : this.stage === 'live';
        if (!live) return false;
        if (this.isRemote) return super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        const boss = this.parent();
        if (!boss) return false;
        const ok = boss.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        if (ok) {
            this.setTint(0xff0000);
            this.scene?.time.delayedCall(100, () => { if (!this.dead) this.restoreTint(); });
            boss.hitNumber(this.x, this.y, damage);
        }
        return ok;
    }

    playerCollide(player) {
        if (!player?.body) return;
        const live = this.isRemote ? this.shieldDown : this.stage === 'live';
        if (!live) {
            const dir = player.x >= this.x ? 1 : -1;
            if (Math.abs(player.body.velocity.x) < 40) player.setVelocityX(dir * 120);
            return;
        }
        const boss = this.parent() ?? this;
        if (player === this.player) K.hurt(boss, 'troupe', player.x >= this.x ? 1 : -1, 3, 700, -360);
    }

    // Troupe bodies never pay out on their own — the shared pool's
    // bounty rides the controller's die().
    die() {
        this.dead = true;
        this.deactivate();
    }
}
