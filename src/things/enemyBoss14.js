import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE COUNTERWEIGHT — World 6's vertical-arena boss (boss14).
//
// A great iron plumb-bob on a chain from the arena ceiling. The
// room is a tall shaft with staggered ledges up both walls; the
// fight is about HEIGHT. One readable verb, Sniper-style:
//
//  * SWING — it hauls itself to a tier (floor / mid ledges / high
//    ledges), the tier band glows with chevrons for 0.9s, then it
//    swings across the whole shaft at that height. Be on a
//    different tier. The band is drawn exactly where the bob
//    travels — no invisible hitbox.
//  * DROP — it slides over the player's x (shadow ring + column
//    telegraph on the floor, 0.8s), then slams straight down.
//    After the slam it STICKS in the floor, gold and shield-down,
//    for the hit window (2.2/1.9/1.6s) — the only time it takes
//    damage, then it winches back up.
//
// Phases (HP 420): P1 swing, swing, drop. P2 two swings at
// different tiers, then drop. P3 swings come faster and the drop
// telegraph tightens; the window shrinks. No contact damage
// outside the swing/slam bands, no projectiles.
//
// Multiplayer: host-authoritative. The swing band and drop column
// ride constructs rows [x, y, h, state]: state 0 swing telegraph
// (x = band centre x, y = band centre y, h = band height), 1 swing
// live (x = bob x), 2 drop telegraph (x = column x, y = floor y,
// h = column height), 3 slam live. Non-hosts draw the same bands
// and judge their own player; the stuck window rides shieldDown.
export default class Boss14 extends BaseEnemy {
    static MAX_HEALTH = 420;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0xa78bfa;   // violet — arena walls, chain glow
    static BAND_H = 150;       // swing band height (bob + chain swing)

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss14.FRAME, c = F / 2;
        const make = (key, stuck) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Chain links up out of frame.
            g.lineStyle(7, 0x475569, 1);
            for (let y = 4; y < c - 52; y += 18) {
                g.strokeEllipse(c, y + 8, 16, 22);
            }
            // The bob: iron teardrop, point down.
            const iron = stuck ? 0x92600a : 0x3f3f46;
            const hi = stuck ? 0xfbbf24 : 0x71717a;
            g.fillStyle(iron, 1);
            g.fillEllipse(c, c - 6, 104, 116);
            g.fillTriangle(c - 40, c + 34, c + 40, c + 34, c, c + 84);
            g.fillStyle(hi, 1).fillEllipse(c - 20, c - 30, 34, 48);
            // Riveted band + glowing core eye.
            g.fillStyle(0x27272a, 1).fillRect(c - 52, c - 14, 104, 16);
            g.fillStyle(stuck ? 0xfde68a : 0xa78bfa, 1);
            for (const dx of [-38, -19, 0, 19, 38]) g.fillCircle(c + dx, c - 6, 4);
            g.fillStyle(stuck ? 0xfbbf24 : 0x8b5cf6, 1).fillCircle(c, c + 22, 13);
            g.fillStyle(0xffffff, 1).fillCircle(c - 4, c + 18, 4);
            if (stuck) {
                // Cracked-open seams: this is the hit window, read gold.
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 30, c - 40, c - 12, c + 6);
                g.lineBetween(c + 28, c - 44, c + 10, c + 2);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('counterweight', false);
        make('counterweightStuck', true);
    }

    constructor(scene, x, y, health = Boss14.MAX_HEALTH) {
        Boss14.ensureTextures(scene);
        super(scene, x, y, 'counterweight', health);
        this.name = 'boss14';
        this.bossBarLabel = 'THE COUNTERWEIGHT';
        this.arenaWallColor = Boss14.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|swingTele|swing|dropTele|slam|stuck|rise|roar
        this.shieldDown = false;
        this.awake = false;
        this.swingCount = 0;
        this.stats = { swings: 0, drops: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss14.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('counterweight');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss14.BODY, Boss14.BODY);
        this.body.setOffset((Boss14.FRAME - Boss14.BODY) / 2,
            (Boss14.FRAME - Boss14.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.shieldDown = false;
        this.swingCount = 0;
        this.unlockBossArena();
        this.clearConstructs();
        K.computeArena(this, x, y);
        // Vertical arena: computeArena probes ±1400px for walls and
        // 900px for a ceiling; a tall shaft needs the ceiling found
        // from the spawn column. Re-probe upward further if needed.
        if (this.ceilingY > y - 200) this.ceilingY = Math.max(0, y - 640);
        this.setPosition(this.centreX(), this.tierY(1));
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    centreX() { return (this.arenaLeft + this.arenaRight) / 2; }
    // Three height tiers: 0 floor, 1 mid ledges, 2 high ledges.
    // Band centre heights above the floor.
    tierY(tier) {
        const F = this.groundTop;
        return [F - 96, F - 330, F - 560][tier] ?? F - 96;
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE COUNTERWEIGHT',
            'THE BAND IS THE DANGER. CHANGE HEIGHTS.',
            K.insideTrigger(this), K.introLockRects(this));
        this.drawChain();
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'counterweightStuck' : 'counterweight');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.mode = 'swingTele';
            this.beginSwing(this.scene.time.now);
        }
        if (this.awake) this.tickAI();
        else this.setVelocity(0, 0);
        this.shieldDown = this.mode === 'stuck';
        this.updateBossBarVisibility();
    }

    restoreTint() {
        if (this.mode === 'roar') { this.setTint(0xffffff); return; }
        if (this.mode === 'stuck' || (this.isRemote && this.shieldDown)) {
            this.setTint(0xfde68a); return;
        }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0xc4b5fd : 0xa78bfa);
    }

    locoAnims() { }

    drawChain() {
        if (!this.chainG?.active) {
            this.chainG = this.scene.add.graphics().setDepth(855);
        }
        const g = this.chainG;
        g.clear();
        // Chain from the ceiling anchor (arena centre) to the bob:
        // it reads the swing arc before the bob moves.
        const ax = this.centreX(), ay = this.ceilingY;
        g.lineStyle(5, 0x64748b, 0.9).lineBetween(ax, ay, this.x, this.y - 60);
        g.fillStyle(Boss14.COLOR, 1).fillCircle(ax, ay + 6, 10);
        g.fillStyle(0x1e293b, 1).fillRect(ax - 46, ay - 4, 92, 12);
    }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800, (this.phase === 3 ? 900 : 1000) * this.rateMult);
    }
    swingSpeed() { return (this.phase === 3 ? 620 : 540) / this.rateMult; }
    swingsPerCycle() { return this.phase === 1 ? 2 : this.phase === 2 ? 2 : 3; }

    pickTier() {
        // Aim at the tier nearest the player, but never repeat the
        // same tier twice in a row — the player just moved off it.
        const p = this.nearestPlayer();
        let tier = 0;
        if (p) {
            const above = this.groundTop - p.y;
            tier = above > 450 ? 2 : above > 220 ? 1 : 0;
        }
        if (tier === this.lastTier) tier = (tier + 1) % 3;
        this.lastTier = tier;
        return tier;
    }

    beginSwing(now) {
        this.tier = this.pickTier();
        this.bandY = this.tierY(this.tier);
        this.swingDir = this.x <= this.centreX() ? 1 : -1;
        this.mode = 'swingTele';
        this.modeUntil = now + this.teleMs();
        this.stats.swings++;
        this.note('swingTele', { tier: this.tier });
        playSound(this.scene, 'energysound', { detune: -500, volume: 0.35 });
    }

    beginDrop(now) {
        const p = this.nearestPlayer();
        this.dropX = Phaser.Math.Clamp(p ? p.x : this.centreX(),
            this.arenaLeft + 90, this.arenaRight - 90);
        this.mode = 'dropTele';
        this.modeUntil = now + Math.max(560,
            (this.phase === 3 ? 700 : 850) * this.rateMult);
        this.stats.drops++;
        this.note('dropTele', { x: Math.round(this.dropX) });
        playSound(this.scene, 'energysound', { detune: 300, volume: 0.35 });
    }

    tickAI() {
        const now = this.scene.time.now;
        const dt = Math.min(this.scene.game.loop.delta / 1000, 0.05);

        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.tierY(1), 220);
            if (now > this.roarUntil) { this.swingCount = 0; this.beginSwing(now); }
            this.drawBand();
            return;
        }
        if (this.mode === 'swingTele') {
            // Haul to the swing start edge at band height.
            const startX = this.swingDir > 0
                ? this.arenaLeft + 80 : this.arenaRight - 80;
            K.driftTo(this, startX, this.bandY, 560);
            this.drawBand();
            if (now >= this.modeUntil) {
                this.mode = 'swing';
                this.setVelocity(this.swingDir * this.swingSpeed(), 0);
                playSound(this.scene, 'energysound', { detune: -900, volume: 0.4 });
            }
            return;
        }
        if (this.mode === 'swing') {
            this.setVelocity(this.swingDir * this.swingSpeed(), 0);
            this.setPosition(this.x, this.bandY
                + Math.sin((this.x - this.centreX()) / 300) * 14);
            this.judgeBand(this.x, this.bandY);
            this.drawBand();
            const done = this.swingDir > 0
                ? this.x >= this.arenaRight - 80
                : this.x <= this.arenaLeft + 80;
            if (done) {
                this.swingCount++;
                if (this.swingCount >= this.swingsPerCycle()) {
                    this.swingCount = 0;
                    this.beginDrop(now);
                } else {
                    this.beginSwing(now);
                }
            }
            return;
        }
        if (this.mode === 'dropTele') {
            K.driftTo(this, this.dropX, this.tierY(2), 620);
            this.drawDropColumn();
            if (now >= this.modeUntil) {
                this.mode = 'slam';
                this.setPosition(this.dropX, this.y);
                this.setVelocity(0, 1150);
                playSound(this.scene, 'energysound', { detune: -1200, volume: 0.45 });
            }
            return;
        }
        if (this.mode === 'slam') {
            this.setVelocity(0, 1150);
            this.judgeBand(this.x, this.y);
            this.drawDropColumn(true);
            if (this.y >= this.groundTop - 70) {
                this.setPosition(this.x, this.groundTop - 70);
                this.setVelocity(0, 0);
                this.mode = 'stuck';
                const dur = this.phase === 1 ? 2200
                    : this.phase === 2 ? 1900 : 1800;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('counterweightStuck');
                this.restoreTint();
                this.scene.cameras.main.shake(220, 0.005);
                K.floatText(this, 'STUCK — STRIKE', '#fde68a', -110);
                this.note('stuck', { dur });
            }
            return;
        }
        if (this.mode === 'stuck') {
            this.setVelocity(0, 0);
            this.clearBand();
            if (now >= this.modeUntil) {
                this.mode = 'rise';
                this.setTexture('counterweight');
                this.restoreTint();
            }
            return;
        }
        if (this.mode === 'rise') {
            K.driftTo(this, this.centreX(), this.tierY(1), 300);
            if (Math.hypot(this.x - this.centreX(),
                this.y - this.tierY(1)) < 40) {
                this.beginSwing(now);
            }
            return;
        }
        this.setVelocity(0, 0);
    }

    // The band the bob sweeps: full shaft width, BAND_H tall,
    // centred on bandY. Judged on the bob's x span so standing in
    // the band but clear of the bob is safe — the drawing shows
    // both the band (warning) and the bob (the hit).
    judgeBand(bx, by) {
        const p = this.player;
        if (K.rectHitsPlayer(p, bx - 58, by - Boss14.BAND_H / 2,
            bx + 58, by + Boss14.BAND_H / 2, 2)) {
            const dir = p.x >= bx ? 1 : -1;
            K.hurt(this, 'bob', dir, 6, 800, -380);
        }
    }

    // Phone visibility (probe 2026-12-13): the high tier band
    // (560px above the floor) is off-camera from the floor in
    // landscape 740x360 AND portrait 360x740, so the telegraph
    // was invisible exactly when the player must change height.
    // Screen-space edge strip: when the band is outside the
    // camera view, a violet strip with chevrons at the top/bottom
    // screen edge points toward it. Telegraph rendering only —
    // camera and movement untouched.
    drawEdgeIndicator(worldY) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const above = worldY < view.y + 8;
        const below = worldY > view.y + view.height - 8;
        g.setVisible(above || below);
        if (!above && !below) return;
        const W = this.scene.scale.width, H = this.scene.scale.height;
        // Below the boss bar + inside the safe area (playerUI
        // edge-strip geometry): the old fixed y=72 / H-72 strip
        // crossed the bar on narrow screens and sat under a
        // notch. Fallbacks keep the old offsets if the UI scene
        // is not up yet.
        const ui = this.scene.player?.playerUI;
        const insets = ui?.safeAreaInsets?.()
            ?? { top: 0, right: 0, bottom: 0, left: 0 };
        const y = above
            ? (ui?.edgeStripTop?.() ?? Math.max(72, insets.top + 27))
            : (ui?.edgeStripBottom?.()
                ?? H - Math.max(72, insets.bottom + 27));
        const dir = above ? -1 : 1;
        const x0 = insets.left, x1 = W - insets.right;
        g.fillStyle(Boss14.COLOR, 0.85).fillRect(x0, y - 5, x1 - x0, 10);
        g.fillStyle(0xffffff, 0.95);
        for (let x = x0 + 50; x < x1 - 30; x += 110) {
            g.fillTriangle(x, y + dir * 22, x - 15, y + dir * 4,
                x + 15, y + dir * 4);
        }
    }

    drawBand() {
        if (!this.bandG?.active) {
            this.bandG = this.scene.add.graphics().setDepth(846);
        }
        this.drawEdgeIndicator(this.bandY);
        const g = this.bandG;
        g.clear();
        const top = this.bandY - Boss14.BAND_H / 2;
        const live = this.mode === 'swing';
        g.fillStyle(Boss14.COLOR, live ? 0.16 : 0.22)
            .fillRect(this.arenaLeft, top,
                this.arenaRight - this.arenaLeft, Boss14.BAND_H);
        g.lineStyle(3, Boss14.COLOR, 0.95)
            .strokeRect(this.arenaLeft, top,
                this.arenaRight - this.arenaLeft, Boss14.BAND_H);
        if (!live) {
            // Chevrons pointing the swing direction.
            g.fillStyle(0xffffff, 0.9);
            for (let x = this.arenaLeft + 60; x < this.arenaRight - 40; x += 110) {
                const d = this.swingDir;
                g.fillTriangle(x + d * 16, this.bandY,
                    x - d * 10, this.bandY - 14, x - d * 10, this.bandY + 14);
            }
        }
    }

    drawDropColumn(live = false) {
        if (!this.bandG?.active) {
            this.bandG = this.scene.add.graphics().setDepth(846);
        }
        this.drawEdgeIndicator(this.groundTop);
        const g = this.bandG;
        g.clear();
        const top = this.ceilingY, F = this.groundTop;
        g.fillStyle(0xf87171, live ? 0.2 : 0.16)
            .fillRect(this.dropX - 58, top, 116, F - top);
        g.lineStyle(3, 0xf87171, 0.95)
            .strokeRect(this.dropX - 58, top, 116, F - top);
        // Shadow ring on the floor: exactly where it lands.
        g.lineStyle(4, 0xf87171, 1).strokeEllipse(this.dropX, F - 8, 150, 30);
        g.fillStyle(0xf87171, 0.5).fillEllipse(this.dropX, F - 8, 110, 20);
    }

    clearBand() { this.bandG?.clear(); this.edgeG?.clear(); this.edgeG?.setVisible(false); }

    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'stuck';
        if (!open) { K.guardSpark(this, 0xc4b5fd); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss14.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                this.setTexture('counterweight');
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
        if (Math.abs(player.body.velocity.x) < 40) {
            player.setVelocityX(dir * 120);
        }
    }

    // ---------- multiplayer ----------
    netConstructs() {
        if (this.mode === 'swingTele') {
            return [[Math.round(this.centreX()), Math.round(this.bandY),
                Boss14.BAND_H, 0]];
        }
        if (this.mode === 'swing') {
            return [[Math.round(this.x), Math.round(this.bandY),
                Boss14.BAND_H, 1]];
        }
        if (this.mode === 'dropTele' || this.mode === 'slam') {
            // Height capped at the server's construct-row limit
            // (640); guests draw the column from their own ceiling.
            return [[Math.round(this.dropX), Math.round(this.groundTop),
                Math.min(640, Math.round(this.groundTop - this.ceilingY)),
                this.mode === 'slam' ? 3 : 2]];
        }
        return [];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.slice(0, 3).every(Number.isFinite)
            && c[2] >= 32 && c[2] <= 1600
            && Number.isInteger(c[3]) && c[3] >= 0 && c[3] <= 3);
    }

    tickRemoteConstructs() {
        const rows = this.remoteRows ?? [];
        if (!rows.length) { this.clearBand(); return; }
        for (const [x, y, h, state] of rows) {
            if (state === 0 || state === 1) {
                this.bandY = y;
                this.swingDir = 1;
                const wasMode = this.mode;
                this.mode = state === 1 ? 'swing' : 'swingTele';
                this.drawBand();
                this.mode = wasMode;
                if (state === 1) this.judgeBand(x, y);
            } else {
                this.dropX = x;
                this.drawDropColumn(state === 3);
                if (state === 3) this.judgeBand(this.x, this.y);
            }
        }
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.clearConstructs();
        if (!remote && this.introShown) {
            this.awake = true;
            this.swingCount = 0;
            this.beginSwing(this.scene?.time?.now ?? 0);
        }
    }

    clearConstructs() {
        this.remoteRows = [];
        this.bandG?.clear();
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player,
            'boss14RewardPaid', 600);
        this.dropFirstKillLoot('boss14LootDropped',
            'w6boss-1', 'w6boss-2', 'CardFireball');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss14(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.bandG?.destroy();
        this.bandG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.chainG?.destroy();
        this.chainG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
