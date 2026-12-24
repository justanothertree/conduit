import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE FLOODWARDEN — World 7's vertical-arena boss (boss15).
//
// A rusted sluice-wheel heart chained over a tall shaft with
// staggered ledges up both walls. One readable verb, Sniper-style:
//
//  * TIDE — a line glows across the shaft at a tier height with
//    up-chevrons for ~1.1s (the telegraph), then molten tide
//    rises from the floor to exactly that line, holds, and
//    recedes. Be standing on a ledge ABOVE the line. The drawn
//    surface is the hit surface — no invisible damage.
//  * WINDOW — after a set of tides the wheel winches down to the
//    floor, core cracked open and gold, shield down: the only
//    time it takes damage. Then it hauls back up.
//
// Phases (HP 440): P1 two low tides, P2 three tides reaching
// higher, P3 faster telegraphs/rise and the highest tide. No
// contact damage, no projectiles — the tide is the whole fight.
//
// Multiplayer: host-authoritative. Tide state rides constructs
// rows [centreX, surfaceY, height, state]: state 0 telegraph
// (surfaceY = target line, height = floor-to-line), state 1 live
// (surfaceY = current surface). Guests draw the same line/tide
// from their own arena bounds and judge their own player; the
// open window rides shieldDown.
export default class Boss15 extends BaseEnemy {
    static MAX_HEALTH = 440;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0xfb923c;   // rust orange — arena walls, tide glow
    // Tide surface heights above the floor. Arena ledges rise 3
    // tiles (96px) per tier, so each line sits between two ledge
    // feet levels: tier t is safe from ledge t+1 up.
    static TIDE_TIERS = [64, 160, 256, 352];

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss15.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Chains up out of frame.
            g.lineStyle(6, 0x475569, 1);
            g.lineBetween(c - 34, 0, c - 20, c - 44);
            g.lineBetween(c + 34, 0, c + 20, c - 44);
            // The sluice wheel: rim, spokes, hub.
            const rust = open ? 0x92600a : 0x7c3a12;
            const hi = open ? 0xfbbf24 : 0xfb923c;
            g.lineStyle(16, rust, 1).strokeCircle(c, c, 66);
            g.lineStyle(6, hi, 0.9).strokeCircle(c, c, 66);
            g.lineStyle(11, rust, 1);
            for (let i = 0; i < 6; i++) {
                const a = i * Math.PI / 3 + 0.26;
                g.lineBetween(c, c, c + Math.cos(a) * 62, c + Math.sin(a) * 62);
                g.fillStyle(hi, 1).fillCircle(
                    c + Math.cos(a) * 66, c + Math.sin(a) * 66, 7);
            }
            // Hub core: sealed cyan eye, cracked gold when open.
            g.fillStyle(0x27272a, 1).fillCircle(c, c, 30);
            g.fillStyle(open ? 0xfbbf24 : 0x22d3ee, 1).fillCircle(c, c, 19);
            g.fillStyle(0xffffff, 1).fillCircle(c - 6, c - 6, 6);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 26, c - 20, c - 8, c + 8);
                g.lineBetween(c + 24, c - 24, c + 8, c + 4);
                g.lineBetween(c - 4, c + 28, c + 6, c + 10);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('floodwarden', false);
        make('floodwardenOpen', true);
    }

    constructor(scene, x, y, health = Boss15.MAX_HEALTH) {
        Boss15.ensureTextures(scene);
        super(scene, x, y, 'floodwarden', health);
        this.name = 'boss15';
        this.bossBarLabel = 'THE FLOODWARDEN';
        this.arenaWallColor = Boss15.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|tele|rise|hold|recede|descend|open|winch|roar
        this.shieldDown = false;
        this.awake = false;
        this.tideCount = 0;
        this.tier = 0;
        this.surfaceY = null;
        this.stats = { tides: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss15.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('floodwarden');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss15.BODY, Boss15.BODY);
        this.body.setOffset((Boss15.FRAME - Boss15.BODY) / 2,
            (Boss15.FRAME - Boss15.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.shieldDown = false;
        this.tideCount = 0;
        this.surfaceY = null;
        this.unlockBossArena();
        this.clearConstructs();
        K.computeArena(this, x, y);
        if (this.ceilingY > y - 200) this.ceilingY = Math.max(0, y - 640);
        this.setPosition(this.centreX(), this.hoverY());
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    centreX() { return (this.arenaLeft + this.arenaRight) / 2; }
    hoverY() { return this.ceilingY + 170; }
    tideTop(tier) { return this.groundTop - Boss15.TIDE_TIERS[tier]; }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE FLOODWARDEN',
            'THE LINE IS THE FLOOD. CLIMB ABOVE IT.',
            K.insideTrigger(this), K.introLockRects(this));
        this.drawChains();
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'floodwardenOpen' : 'floodwarden');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.beginTide(this.scene.time.now);
        }
        if (this.awake) this.tickAI();
        else this.setVelocity(0, 0);
        this.shieldDown = this.mode === 'open';
        this.updateBossBarVisibility();
    }

    restoreTint() {
        if (this.mode === 'roar') { this.setTint(0xffffff); return; }
        if (this.mode === 'open' || (this.isRemote && this.shieldDown)) {
            this.setTint(0xfde68a); return;
        }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0xfdba74 : 0xfb923c);
    }

    locoAnims() { }

    drawChains() {
        if (!this.chainG?.active) {
            this.chainG = this.scene.add.graphics().setDepth(855);
        }
        const g = this.chainG;
        g.clear();
        const ax = this.centreX(), ay = this.ceilingY;
        g.lineStyle(5, 0x64748b, 0.9);
        g.lineBetween(ax - 60, ay, this.x - 30, this.y - 50);
        g.lineBetween(ax + 60, ay, this.x + 30, this.y - 50);
        g.fillStyle(0x1e293b, 1).fillRect(ax - 90, ay - 4, 180, 12);
        g.fillStyle(Boss15.COLOR, 1);
        g.fillCircle(ax - 60, ay + 6, 8).fillCircle(ax + 60, ay + 6, 8);
    }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800, (this.phase === 3 ? 950 : 1150) * this.rateMult);
    }
    riseMs() { return Math.max(600, (this.phase === 3 ? 750 : 950) * this.rateMult); }
    // Tide tier sequence per cycle, by phase. Never the same tier
    // twice running; the highest tier (3) only appears in P3.
    tierSequence() {
        return this.phase === 1 ? [0, 1]
            : this.phase === 2 ? [1, 2, 0]
            : [2, 1, 3];
    }

    beginTide(now) {
        const seq = this.tierSequence();
        this.tier = seq[this.tideCount % seq.length];
        this.mode = 'tele';
        this.modeUntil = now + this.teleMs();
        this.surfaceY = this.groundTop;
        this.stats.tides++;
        this.note('tele', { tier: this.tier });
        playSound(this.scene, 'energysound', { detune: -300, volume: 0.35 });
        K.floatText(this, 'CLIMB', '#fdba74', 120);
    }

    tickAI() {
        const now = this.scene.time.now;
        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.hoverY(), 240);
            this.clearTide();
            if (now > this.roarUntil) { this.tideCount = 0; this.beginTide(now); }
            return;
        }
        if (this.mode === 'tele') {
            K.driftTo(this, this.centreX(), this.hoverY(), 200);
            this.drawTide(this.tideTop(this.tier), true);
            if (now >= this.modeUntil) {
                this.mode = 'rise';
                this.modeUntil = now + this.riseMs();
                playSound(this.scene, 'energysound', { detune: -800, volume: 0.4 });
            }
            return;
        }
        if (this.mode === 'rise' || this.mode === 'hold' || this.mode === 'recede') {
            K.driftTo(this, this.centreX(), this.hoverY(), 160);
            const top = this.tideTop(this.tier);
            if (this.mode === 'rise') {
                const span = this.groundTop - top;
                const total = this.riseMs();
                const left = Math.max(0, this.modeUntil - now);
                this.surfaceY = this.groundTop - span * (1 - left / total);
                if (now >= this.modeUntil) {
                    this.surfaceY = top;
                    this.mode = 'hold';
                    this.modeUntil = now + (this.phase === 3 ? 900 : 1150);
                }
            } else if (this.mode === 'hold') {
                this.surfaceY = top;
                if (now >= this.modeUntil) {
                    this.mode = 'recede';
                    this.modeUntil = now + 700;
                }
            } else {
                const span = this.groundTop - top;
                const left = Math.max(0, this.modeUntil - now);
                this.surfaceY = this.groundTop - span * (left / 700);
                if (now >= this.modeUntil) {
                    this.surfaceY = this.groundTop;
                    this.clearTide();
                    this.tideCount++;
                    if (this.tideCount >= this.tierSequence().length) {
                        this.tideCount = 0;
                        this.mode = 'descend';
                    } else {
                        this.beginTide(now);
                    }
                    return;
                }
            }
            this.drawTide(this.surfaceY, false);
            this.judgeTide(this.surfaceY);
            return;
        }
        if (this.mode === 'descend') {
            this.clearTide();
            K.driftTo(this, this.centreX(), this.groundTop - 84, 340);
            if (Math.hypot(this.x - this.centreX(),
                this.y - (this.groundTop - 84)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2400
                    : this.phase === 2 ? 2100 : 1800;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('floodwardenOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(180, 0.004);
                K.floatText(this, 'CORE OPEN — STRIKE', '#fde68a', -110);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('floodwarden');
                this.restoreTint();
            }
            return;
        }
        if (this.mode === 'winch') {
            K.driftTo(this, this.centreX(), this.hoverY(), 320);
            if (Math.hypot(this.x - this.centreX(),
                this.y - this.hoverY()) < 36) {
                this.beginTide(now);
            }
            return;
        }
        this.setVelocity(0, 0);
    }

    // The tide body: full shaft width, from the drawn surface to
    // the floor. Judged exactly as drawn.
    judgeTide(surfaceY) {
        if (surfaceY >= this.groundTop - 4) return;
        const p = this.player;
        if (K.rectHitsPlayer(p, this.arenaLeft, surfaceY,
            this.arenaRight, this.groundTop, 2)) {
            const dir = p.x >= this.centreX() ? 1 : -1;
            K.hurt(this, 'tide', dir, 7, 900, -540);
        }
    }

    // Phone visibility (probe 2026-12-13): the highest tide line
    // (352px above the floor) is off-camera from the floor in
    // landscape 740x360. Screen-space edge strip, same treatment
    // as the Counterweight's band: orange strip + chevrons at the
    // screen edge pointing toward the line. Telegraph rendering
    // only — camera and movement untouched.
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
        g.fillStyle(Boss15.COLOR, 0.85).fillRect(x0, y - 5, x1 - x0, 10);
        g.fillStyle(0xffffff, 0.95);
        for (let x = x0 + 50; x < x1 - 30; x += 110) {
            g.fillTriangle(x, y + dir * 22, x - 15, y + dir * 4,
                x + 15, y + dir * 4);
        }
    }

    // Boss bar: the wheel hovers ~840px above the arena floor, so
    // the base 900px distance gate dropped the bar for a player
    // on the floor near a wall (probe: barVisible false mid-
    // fight). Inside the arena after the intro, the bar stays.
    updateBossBarVisibility() {
        const ui = this.scene.player?.playerUI;
        if (!ui) return;
        const p = this.player;
        const inArena = this.introShown && p
            && p.x > this.arenaLeft - 64 && p.x < this.arenaRight + 64
            && p.y > this.ceilingY - 64 && p.y < this.groundTop + 64;
        if (inArena && (!this.barVisible || ui._boss !== this)) {
            this.barVisible = ui.showBossBar(this, this.bossBarLabel);
        } else if (!inArena && this.barVisible) {
            ui.hideBossBar(this);
            this.barVisible = false;
        }
    }

    drawTide(surfaceY, telegraph) {
        if (!this.tideG?.active) {
            this.tideG = this.scene.add.graphics().setDepth(846);
        }
        this.drawEdgeIndicator(surfaceY);
        const g = this.tideG;
        g.clear();
        const w = this.arenaRight - this.arenaLeft;
        if (telegraph) {
            // Ghost fill under the line + bright line + up-chevrons:
            // where the tide will reach, readable at a glance.
            g.fillStyle(Boss15.COLOR, 0.13)
                .fillRect(this.arenaLeft, surfaceY, w,
                    this.groundTop - surfaceY);
            g.lineStyle(4, Boss15.COLOR, 1)
                .lineBetween(this.arenaLeft, surfaceY, this.arenaRight, surfaceY);
            g.fillStyle(0xffffff, 0.95);
            for (let x = this.arenaLeft + 70; x < this.arenaRight - 40; x += 120) {
                g.fillTriangle(x, surfaceY - 34, x - 15, surfaceY - 12,
                    x + 15, surfaceY - 12);
            }
        } else {
            g.fillStyle(0xea580c, 0.42)
                .fillRect(this.arenaLeft, surfaceY, w,
                    this.groundTop - surfaceY);
            g.fillStyle(0xf97316, 0.55)
                .fillRect(this.arenaLeft, surfaceY, w, 14);
            g.lineStyle(4, 0xffedd5, 1)
                .lineBetween(this.arenaLeft, surfaceY, this.arenaRight, surfaceY);
        }
    }

    clearTide() { this.tideG?.clear(); this.edgeG?.clear(); this.edgeG?.setVisible(false); }

    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, 0xfdba74); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss15.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                this.setTexture('floodwarden');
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
        if (this.mode === 'tele') {
            const top = this.tideTop(this.tier);
            return [[Math.round(this.centreX()), Math.round(top),
                Math.min(640, Math.round(this.groundTop - top)), 0]];
        }
        if (this.mode === 'rise' || this.mode === 'hold'
            || this.mode === 'recede') {
            const surf = Math.round(this.surfaceY ?? this.groundTop);
            return [[Math.round(this.centreX()), surf,
                Math.max(32, Math.min(640,
                    Math.round(this.groundTop - surf))), 1]];
        }
        return [];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.slice(0, 3).every(Number.isFinite)
            && c[2] >= 32 && c[2] <= 640
            && Number.isInteger(c[3]) && c[3] >= 0 && c[3] <= 1);
        // Split expiry (K.syncRemoteRowExpiry): telegraph rows
        // get 1500ms — constant for their 1150ms window, delta-
        // synced once, next refresh the volatile ~1s snapshot.
        // Live rows get hold duration + 200ms (1150+200): the
        // tide surface is constant only during hold (rise/recede
        // rows move and refresh), and a dropped end packet must
        // not keep judging tide damage past the real recede.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1500, 1350);
    }

    tickRemoteConstructs() {
        const { tele, live } = K.liveRemoteRows(this);
        if (!tele.length && !live.length) {
            this.clearTide();
            return;
        }
        for (const [, y] of tele) this.drawTide(y, true);
        for (const [, y] of live) {
            this.drawTide(y, false);
            this.judgeTide(y);
        }
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.clearConstructs();
        if (!remote && this.introShown) {
            this.awake = true;
            this.tideCount = 0;
            this.beginTide(this.scene?.time?.now ?? 0);
        }
    }

    clearConstructs() {
        this.remoteRows = [];
        K.clearRemoteRowExpiry(this);
        // clearTide, not just tideG: the screen-edge strip is part
        // of the tide telegraph, and clearing only the tide body
        // left the strip frozen on screen across an authority flip
        // (setRemote) until the next tide drew over it.
        this.clearTide();
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player,
            'boss15RewardPaid', 650);
        this.dropFirstKillLoot('boss15LootDropped',
            'w7boss-1', 'w7boss-2', 'CardFalcion');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss15(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.tideG?.destroy();
        this.tideG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.chainG?.destroy();
        this.chainG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
