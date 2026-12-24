import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE CLOCKWRIGHT — Boss Arena / editor boss (boss20). No world
// of its own (provisional placement, flagged): it joins the Boss
// Arena roster and the editor palette, and grants NO relic —
// arena kills pay nothing anyway (BossArena policy) and an
// editor/community-map kill pays the usual one-time bounty +
// loot with no relic attached (Glasswright precedent).
//
// A great clock hung in the arena, its one hand sweeping the
// room. One readable verb, Sniper-style:
//
//  * HAND — a dashed hand shows at its start angle for ~1.1s
//    with a curved arrow for the sweep direction (the
//    telegraph), then the hand goes solid and rotates 180° at
//    a constant, readable speed: touching the hand hurts.
//    Don't be where the hand points — keep moving ahead of it,
//    or slip behind it. The drawn band is the hit band
//    (sampled circles along the hand, exactly as drawn) — no
//    invisible damage, no projectiles, no contact damage.
//  * WOUND DOWN — after two sweeps the clock sinks to the
//    floor and the dial cracks open gold, shield down: the
//    only time it takes damage. Then it rises and rewinds.
//
// Phases (HP 540, provisional): P1 one hand, slow; P2 one hand
// faster with a shorter telegraph; P3 TWO hands opposite each
// other (a cross) sweeping 180°. Nothing here touches player
// movement.
//
// Multiplayer: host-authoritative. Each sweep rides one
// constructs row [centreX, centreY, angleDeg + 32, state]:
// state 0/2/4/6 telegraph, 1/3/5/7 live; the low bit is
// tele/live, bit 1 the sweep direction, bit 2 the second hand
// (P3). The row centre is explicit, so a guest never centres
// the hand on the puppet sprite. Guests rebuild the same hand,
// draw it and judge their own player; the open window rides
// shieldDown. Guest expiry is split by state parity (custom,
// Cinder-shaped — the boss-kit split only knows 0/1):
// telegraph rows 1600ms, live rows are a moving hazard, so
// their expiry is a 500ms refresh-gap budget from first sight
// of that exact row set (boss17 moons treatment) — a dropped
// end packet cannot leave a phantom hand judging damage, and
// an identical snapshot refresh does not extend it.
export default class Boss20 extends BaseEnemy {
    static MAX_HEALTH = 540;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0x38bdf8;   // clock cyan — hand, walls
    static BAND_R = 30;        // hit/drawn half-width of the hand
    static ARC_DEG = 180;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss20.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const brass = open ? 0xf59e0b : 0x78716c;
            const face = open ? 0xfde68a : 0xe0f2fe;
            // Hanging chains + winding keys either side.
            g.lineStyle(5, 0x64748b, 1);
            g.lineBetween(c - 58, 0, c - 44, 40);
            g.lineBetween(c + 58, 0, c + 44, 40);
            g.lineStyle(6, brass, 1);
            g.strokeCircle(16, c, 13);
            g.strokeCircle(F - 16, c, 13);
            g.lineBetween(16, c, 34, c);
            g.lineBetween(F - 16, c, F - 34, c);
            // Dial: brass rim, pale face, hour ticks. The hand
            // itself is drawn live (drawHand) — the texture
            // only carries a short stub so the dial never reads
            // handless between sweeps.
            g.fillStyle(brass, 1).fillCircle(c, c, 82);
            g.fillStyle(0x1c1917, 1).fillCircle(c, c, 74);
            g.fillStyle(face, 1).fillCircle(c, c, 68);
            g.fillStyle(0x1c1917, 1);
            for (let i = 0; i < 12; i++) {
                const a = i / 12 * Math.PI * 2;
                const r = i % 3 === 0 ? 56 : 60;
                g.fillCircle(c + Math.cos(a) * r,
                    c + Math.sin(a) * r, i % 3 === 0 ? 5 : 3);
            }
            // Pendulum slot below the dial.
            g.fillStyle(0x292524, 1).fillRect(c - 14, c + 62, 28, 30);
            g.lineStyle(4, brass, 1)
                .lineBetween(c, c + 62, c + (open ? 0 : 10), c + 84);
            g.fillStyle(brass, 1)
                .fillCircle(c + (open ? 0 : 10), c + 88, 9);
            // Centre boss: sealed cyan, cracked gold when open.
            g.fillStyle(open ? 0xfbbf24 : Boss20.COLOR, 1)
                .fillCircle(c, c, 20);
            g.fillStyle(0xffffff, 1).fillCircle(c - 6, c - 6, 5);
            if (open) {
                g.lineStyle(4, 0x92400e, 1);
                g.lineBetween(c - 40, c - 34, c - 12, c + 6);
                g.lineBetween(c + 38, c - 28, c + 10, c + 22);
                g.lineBetween(c - 30, c + 42, c - 4, c + 30);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('clockwright', false);
        make('clockwrightOpen', true);
    }

    constructor(scene, x, y, health = Boss20.MAX_HEALTH) {
        Boss20.ensureTextures(scene);
        super(scene, x, y, 'clockwright', health);
        this.name = 'boss20';
        this.bossBarLabel = 'THE CLOCKWRIGHT';
        this.arenaWallColor = Boss20.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|tele|live|descend|open|winch|roar
        this.shieldDown = false;
        this.awake = false;
        this.cycle = 0;
        this.sweep = 0;
        this.angle = -90;   // degrees, 0 = east, clockwise
        this.dir = 1;       // sweep direction (+1 clockwise)
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss20.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('clockwright');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss20.BODY, Boss20.BODY);
        this.body.setOffset((Boss20.FRAME - Boss20.BODY) / 2,
            (Boss20.FRAME - Boss20.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.shieldDown = false;
        this.cycle = 0;
        this.sweep = 0;
        this.angle = -90;
        this.dir = 1;
        this.barVisible = false;
        this._hurtAt = {};
        this._wasShieldDown = false;
        this.lastEdge = null;
        this.unlockBossArena();
        this.clearConstructs();
        K.computeArena(this, x, y);
        if (this.ceilingY > y - 200) this.ceilingY = Math.max(0, y - 640);
        this.setPosition(this.centreX(), this.centreY());
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    centreX() { return (this.arenaLeft + this.arenaRight) / 2; }
    centreY() { return (this.ceilingY + this.groundTop) / 2; }
    handLen() {
        return Math.hypot((this.arenaRight - this.arenaLeft) / 2,
            (this.groundTop - this.ceilingY) / 2) + 80;
    }
    handCount() { return this.phase === 3 ? 2 : 1; }

    // Sweep n starts at a cardinal and alternates direction, so
    // consecutive sweeps never start where the last one ended
    // pointing at a camper: up, down, left, right…
    sweepStart(n) {
        const starts = [-90, 90, 180, 0];
        return { angle: starts[n % starts.length],
            dir: n % 2 === 0 ? 1 : -1 };
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE CLOCKWRIGHT',
            "DON'T BE WHERE THE HAND POINTS.",
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'WOUND DOWN — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown ? 'clockwrightOpen' : 'clockwright');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.beginTele(this.scene.time.now);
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
        this.setTint(this.phase === 2 ? 0xbae6fd : 0xfde68a);
    }

    locoAnims() { }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800, (this.phase === 3 ? 950 : 1100) * this.rateMult);
    }
    // Degrees per second (provisional): at floor-centre radius
    // (~320px in the Boss Arena) P1's hand tip moves ~210px/s,
    // under the 250px/s run — ahead of it is always reachable,
    // and behind it is always safe.
    sweepSpeed() {
        return (this.phase === 1 ? 38 : this.phase === 2 ? 46 : 52)
            / this.rateMult;
    }

    beginTele(now) {
        this.cycle++;
        const s = this.sweepStart(this.sweep);
        this.angle = s.angle;
        this.dir = s.dir;
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle, angle: this.angle,
            dir: this.dir, hands: this.handCount() });
        playSound(this.scene, 'energysound', { detune: 500, volume: 0.3 });
        K.floatText(this, 'MIND THE HAND', '#7dd3fc', -130);
    }

    tickAI() {
        const now = this.scene.time.now;
        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.centreY(), 240);
            this.clearHand();
            if (now > this.roarUntil) { this.sweep = 0; this.beginTele(now); }
            return;
        }
        if (this.mode === 'tele') {
            K.driftTo(this, this.centreX(), this.centreY(), 200);
            this.drawHand(this.angle, this.dir, this.handCount(), true);
            if (now >= this.modeUntil) {
                this.mode = 'live';
                this.modeStart = now;
                this.liveFrom = this.angle;
                playSound(this.scene, 'energysound',
                    { detune: -200, volume: 0.45 });
            }
            return;
        }
        if (this.mode === 'live') {
            K.driftTo(this, this.centreX(), this.centreY(), 160);
            const swept = (now - this.modeStart) / 1000 * this.sweepSpeed();
            this.angle = this.liveFrom + this.dir * Math.min(swept, Boss20.ARC_DEG);
            this.drawHand(this.angle, this.dir, this.handCount(), false);
            this.judgeHand(this.angle, this.handCount());
            if (swept >= Boss20.ARC_DEG) {
                this.clearHand();
                this.sweep++;
                if (this.sweep >= 2) {
                    this.sweep = 0;
                    this.mode = 'descend';
                    K.floatText(this, 'WINDING DOWN — GET CLOSE',
                        '#fde68a', -130);
                } else this.beginTele(now);
            }
            return;
        }
        if (this.mode === 'descend') {
            this.clearHand();
            K.driftTo(this, this.centreX(), this.groundTop - 92, 340);
            if (Math.hypot(this.x - this.centreX(),
                this.y - (this.groundTop - 92)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2400
                    : this.phase === 2 ? 2100 : 1800;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('clockwrightOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'WOUND DOWN — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('clockwright');
                this.restoreTint();
            }
            return;
        }
        if (this.mode === 'winch') {
            K.driftTo(this, this.centreX(), this.centreY(), 320);
            if (Math.hypot(this.x - this.centreX(),
                this.y - this.centreY()) < 36) {
                this.beginTele(now);
            }
            return;
        }
        this.setVelocity(0, 0);
    }

    // Sample points along a hand at `angleDeg` (and its opposite
    // when hands=2): the band is the union of BAND_R circles on
    // these points, drawn and judged identically. Starts at
    // r=64 so the dial itself is never a hazard (no contact
    // damage — the hand is the whole fight).
    handPoints(cx, cy, angleDeg, hands) {
        const out = [];
        for (let h = 0; h < hands; h++) {
            const a = (angleDeg + h * 180) * Math.PI / 180;
            for (let r = 64; r <= this.handLen(); r += 24) {
                out.push({ x: cx + Math.cos(a) * r,
                    y: cy + Math.sin(a) * r });
            }
        }
        return out;
    }

    judgeHand(angleDeg, hands, cx = this.centreX(), cy = this.centreY()) {
        const p = this.player;
        for (const pt of this.handPoints(cx, cy, angleDeg, hands)) {
            if (K.circleHitsPlayer(p, pt.x, pt.y, Boss20.BAND_R)) {
                const dir = p.x >= cx ? 1 : -1;
                K.hurt(this, 'hand', dir, 7, 900, -540);
                return;
            }
        }
    }

    // Phone visibility: the hand spans wider/taller than a
    // portrait viewport, so its tip can sit off-camera. Screen-
    // space edge strips with outward chevrons on whichever side
    // a tip has left the view (Glasswright treatment).
    drawEdgeIndicators(pts, telegraph) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const left = pts.some((pt) => pt.x + Boss20.BAND_R < view.x + 8);
        const right = pts.some((pt) => pt.x - Boss20.BAND_R > view.x + view.width - 8);
        const top = pts.some((pt) => pt.y + Boss20.BAND_R < view.y + 8);
        const bottom = pts.some(
            (pt) => pt.y - Boss20.BAND_R > view.y + view.height - 8);
        this.lastEdge = { left, right, top, bottom, telegraph };
        g.setVisible(left || right || top || bottom);
        if (!left && !right && !top && !bottom) return;
        const W = this.scene.scale.width, H = this.scene.scale.height;
        const ui = this.scene.player?.playerUI;
        const insets = ui?.safeAreaInsets?.()
            ?? { top: 0, right: 0, bottom: 0, left: 0 };
        const lx = ui?.edgeStripLeft?.()
            ?? Math.max(26, insets.left + 24);
        const rx = ui?.edgeStripRight?.()
            ?? W - Math.max(26, insets.right + 24);
        const topY = ui?.edgeStripTop?.()
            ?? Math.max(72, insets.top + 27);
        const y0 = topY - 5;
        const y1 = H - insets.bottom;
        const stripAlpha = telegraph ? 0.55 : 0.95;
        const chev = telegraph ? 0x082f49 : 0xffffff;
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(Boss20.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss20.COLOR, stripAlpha)
                .fillRect(x0, topY - 5, x1 - x0, 10);
            g.fillStyle(chev, 0.95);
            for (let x = x0 + 70; x < x1 - 40; x += 110) {
                g.fillTriangle(x, topY - 22, x - 15, topY - 4,
                    x + 15, topY - 4);
            }
        }
        if (bottom) {
            const botY = ui?.edgeStripBottom?.()
                ?? H - Math.max(72, insets.bottom + 27);
            g.fillStyle(Boss20.COLOR, stripAlpha)
                .fillRect(x0, botY - 5, x1 - x0, 10);
            g.fillStyle(chev, 0.95);
            for (let x = x0 + 70; x < x1 - 40; x += 110) {
                g.fillTriangle(x, botY + 22, x - 15, botY + 4,
                    x + 15, botY + 4);
            }
        }
    }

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

    drawHand(angleDeg, dir, hands, telegraph,
        cx = this.centreX(), cy = this.centreY(), append = false) {
        if (!this.handG?.active) {
            this.handG = this.scene.add.graphics().setDepth(846);
        }
        const pts = this.handPoints(cx, cy, angleDeg, hands);
        if (!append) this.drawEdgeIndicators(pts, telegraph);
        const g = this.handG;
        if (!append) g.clear();
        this.lastHandCentre = { x: cx, y: cy };
        if (telegraph) {
            // Ghost band + dashed centreline: the exact hand
            // that will ignite, plus a curved arrow showing
            // which way it sweeps.
            g.fillStyle(Boss20.COLOR, 0.13);
            for (const pt of pts) g.fillCircle(pt.x, pt.y, Boss20.BAND_R);
            g.lineStyle(4, Boss20.COLOR, 0.95);
            for (let h = 0; h < hands; h++) {
                const a = (angleDeg + h * 180) * Math.PI / 180;
                for (let r = 64; r < this.handLen(); r += 48) {
                    g.lineBetween(cx + Math.cos(a) * r,
                        cy + Math.sin(a) * r,
                        cx + Math.cos(a) * Math.min(r + 24, this.handLen()),
                        cy + Math.sin(a) * Math.min(r + 24, this.handLen()));
                }
                // Sweep arrow: 55° arc at r=190 in the sweep
                // direction, arrowhead at its end.
                const R = 190;
                g.lineStyle(6, 0xffffff, 0.95);
                let prev = null;
                for (let d = 0; d <= 55; d += 11) {
                    const aa = (angleDeg + h * 180 + dir * d)
                        * Math.PI / 180;
                    const pt = { x: cx + Math.cos(aa) * R,
                        y: cy + Math.sin(aa) * R };
                    if (prev) g.lineBetween(prev.x, prev.y, pt.x, pt.y);
                    prev = pt;
                }
                const ea = (angleDeg + h * 180 + dir * 62)
                    * Math.PI / 180;
                const tip = { x: cx + Math.cos(ea) * R,
                    y: cy + Math.sin(ea) * R };
                const ta = ea + dir * Math.PI / 2;
                g.fillStyle(0xffffff, 0.95).fillTriangle(
                    tip.x + Math.cos(ta) * 20, tip.y + Math.sin(ta) * 20,
                    tip.x + Math.cos(ea) * 14, tip.y + Math.sin(ea) * 14,
                    tip.x - Math.cos(ea) * 14, tip.y - Math.sin(ea) * 14);
            }
        } else {
            g.fillStyle(0x7dd3fc, 0.5);
            for (const pt of pts) g.fillCircle(pt.x, pt.y, Boss20.BAND_R);
            for (let h = 0; h < hands; h++) {
                const a = (angleDeg + h * 180) * Math.PI / 180;
                const ex = cx + Math.cos(a) * this.handLen();
                const ey = cy + Math.sin(a) * this.handLen();
                g.lineStyle(Boss20.BAND_R * 2, Boss20.COLOR, 0.55)
                    .lineBetween(cx + Math.cos(a) * 64,
                        cy + Math.sin(a) * 64, ex, ey);
                g.lineStyle(6, 0xf0f9ff, 0.95)
                    .lineBetween(cx + Math.cos(a) * 64,
                        cy + Math.sin(a) * 64, ex, ey);
                // Arrowhead tip so the pointing direction reads
                // at a glance.
                const px = Math.cos(a + Math.PI / 2);
                const py = Math.sin(a + Math.PI / 2);
                g.fillStyle(0xf0f9ff, 0.95).fillTriangle(
                    ex + Math.cos(a) * 26, ey + Math.sin(a) * 26,
                    ex + px * 20, ey + py * 20,
                    ex - px * 20, ey - py * 20);
            }
        }
    }

    clearHand() {
        this.handG?.clear();
        this.edgeG?.clear();
        this.edgeG?.setVisible(false);
    }

    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, Boss20.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss20.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                this.shieldDown = false;
                this.clearHand();
                this.setTexture('clockwright');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE CLOCK STRIKES', '#fde68a', -130);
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
    // One row per sweep: [centreX, centreY, angleDeg + 32, state].
    // state bits: 1 = live, 2 = counter-clockwise, 4 = two hands.
    netConstructs() {
        if (this.mode !== 'tele' && this.mode !== 'live') return [];
        const norm = ((Math.round(this.angle) % 360) + 360) % 360;
        const state = (this.mode === 'live' ? 1 : 0)
            + (this.dir < 0 ? 2 : 0)
            + (this.handCount() === 2 ? 4 : 0);
        return [[Math.round(this.centreX()), Math.round(this.centreY()),
            norm + 32, state]];
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.slice(0, 3).every(Number.isFinite)
            && c[2] >= 32 && c[2] <= 391
            && Number.isInteger(c[3]) && c[3] >= 0 && c[3] <= 7);
        // Split expiry by state parity (see header): telegraph
        // 1600ms covers the constant window on one delta packet;
        // live is a moving hand, so 500ms refresh-gap budget
        // from first sight of that exact row set.
        const now = this.scene?.time?.now ?? 0;
        const tele = this.remoteRows.filter((r) => r[3] % 2 === 0);
        const live = this.remoteRows.filter((r) => r[3] % 2 === 1);
        if (tele.length) this.remoteTeleUntil = now + 1600;
        if (!live.length) {
            this._remoteLiveKey = null;
            this.remoteLiveUntil = 0;
        } else {
            const key = JSON.stringify(live);
            if (key !== this._remoteLiveKey) {
                this._remoteLiveKey = key;
                this.remoteLiveUntil = now + 500;
            }
        }
    }

    tickRemoteConstructs() {
        const now = this.scene?.time?.now ?? 0;
        const rows = this.remoteRows ?? [];
        const tele = now <= (this.remoteTeleUntil ?? 0)
            ? rows.filter((r) => r[3] % 2 === 0) : [];
        const live = now <= (this.remoteLiveUntil ?? 0)
            ? rows.filter((r) => r[3] % 2 === 1) : [];
        if (!tele.length && !live.length) {
            this.clearHand();
            return;
        }
        const draw = (row, telegraph, append) => {
            const hands = row[3] >= 4 ? 2 : 1;
            const dir = (row[3] & 2) ? -1 : 1;
            this.drawHand(row[2] - 32, dir, hands, telegraph,
                row[0], row[1], append);
            return { hands };
        };
        // Live first (edge strips carry live styling), telegraph
        // appended without clearing — a mixed tick shows both.
        if (live.length) {
            const { hands } = draw(live[0], false, false);
            this.judgeHand(live[0][2] - 32, hands, live[0][0], live[0][1]);
        }
        if (tele.length) draw(tele[0], true, live.length > 0);
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.clearConstructs();
        this._wasShieldDown = false;
        if (!remote && this.introShown) {
            this.awake = true;
            this.shieldDown = false;
            this.beginTele(this.scene?.time?.now ?? 0);
        }
    }

    clearConstructs() {
        this.remoteRows = [];
        this.remoteTeleUntil = 0;
        this.remoteLiveUntil = 0;
        this._remoteLiveKey = null;
        this.clearHand();
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        // No relic for this boss (flagged, Glasswright
        // precedent): bounty + loot only outside the arena.
        this.payBossBounty(player ?? this.scene.player,
            'boss20RewardPaid', 900);
        this.dropFirstKillLoot('boss20LootDropped',
            'clockwright-1', 'clockwright-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss20(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.handG?.destroy();
        this.handG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
