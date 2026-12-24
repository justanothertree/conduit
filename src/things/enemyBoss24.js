import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE GATEWRIGHT — Boss Arena / editor boss (boss24). No
// world of its own (provisional placement, flagged): it joins
// the Boss Arena roster and the editor palette, and grants NO
// relic — arena kills pay nothing anyway (BossArena policy)
// and an editor/community-map kill pays the usual one-time
// bounty + loot with no relic attached (Clockwright precedent).
//
// A hung portcullis gate in a tall arena. One readable verb,
// Sniper-style:
//
//  * GATE — one (later two) dashed horizontal bands show
//    across the whole arena for ~1.15s (ghost band, dashed
//    edges, portcullis teeth, white posts + chevrons marking
//    the GAP), then the band goes solid for 0.6s: touching a
//    segment hurts. Every band has an opening and the opening
//    moves — left, centre, right — at a low, mid or high
//    tier, so the answer is a place (the gap) or a height
//    (above/below the tier). The drawn segments are the hit
//    segments, exactly — no invisible damage, no projectiles.
//  * GATE RAISED — after three bands the gate sinks to the
//    floor and the core cracks open gold, shield down: the
//    only time it takes damage. Then it rises again.
//
// Phases (HP 580, provisional): P1 one band per volley, P2
// two bands with gaps in different slots, P3 two bands with
// a shorter telegraph. No contact damage — the bands are the
// whole fight. Nothing here touches player movement.
//
// Multiplayer: host-authoritative. Each band rides one
// constructs row [gapX, bandY, gapHalf, state]: state 0
// telegraph, state 1 live. Guests span the same segments
// across their own arena bounds, draw them and judge their
// own player; the open window rides shieldDown. Guest expiry
// is split by row state (K.syncRemoteRowExpiry): telegraph
// rows 1650ms, live rows live duration + 200ms from first
// sight, so a dropped end packet cannot leave phantom bands
// judging damage.
export default class Boss24 extends BaseEnemy {
    static MAX_HEALTH = 580;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0xfb7185;   // gate rose — bands, walls
    static BAND_R = 55;
    static LIVE_MS = 600;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss24.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const iron = open ? 0x9a3412 : 0x44403c;
            const rose = open ? 0xfbbf24 : 0xfb7185;
            // Hanging chains + gate frame: two posts, lintel.
            g.lineStyle(5, 0x64748b, 1);
            g.lineBetween(c - 70, 0, c - 70, 24);
            g.lineBetween(c + 70, 0, c + 70, 24);
            g.fillStyle(iron, 1);
            g.fillRect(c - 84, 20, 168, 18);
            g.fillRect(c - 84, 20, 16, 150);
            g.fillRect(c + 68, 20, 16, 150);
            g.fillRect(c - 84, 158, 168, 12);
            // Portcullis bars: lowered (sealed) or raised into
            // the lintel (open), pointed tips either way.
            const barTop = open ? 38 : 38;
            const barBot = open ? 84 : 150;
            g.fillStyle(0x78716c, 1);
            for (let i = -3; i <= 3; i++) {
                const x = c + i * 20;
                g.fillRect(x - 4, barTop, 8, barBot - barTop);
                g.fillTriangle(x - 6, barBot, x + 6, barBot, x, barBot + 14);
            }
            g.fillStyle(iron, 1).fillRect(c - 68, 92, 136, 10);
            // Core behind the bars: sealed rose, cracked gold
            // when the gate is raised.
            g.fillStyle(rose, 1).fillCircle(c, c + 16, open ? 26 : 18);
            g.fillStyle(0xffffff, 1).fillCircle(c - 7, c + 8, 6);
            g.fillStyle(0x1c1917, 1).fillCircle(c, c + 16, 7);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 44, 60, c - 18, 104);
                g.lineBetween(c + 46, 66, c + 20, 112);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('gatewright', false);
        make('gatewrightOpen', true);
    }

    constructor(scene, x, y, health = Boss24.MAX_HEALTH) {
        Boss24.ensureTextures(scene);
        super(scene, x, y, 'gatewright', health);
        this.name = 'boss24';
        this.bossBarLabel = 'THE GATEWRIGHT';
        this.arenaWallColor = Boss24.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|tele|live|descend|open|winch|roar
        this.shieldDown = false;
        this.awake = false;
        this.cycle = 0;
        this.volley = 0;
        this.hazards = [];
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss24.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('gatewright');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss24.BODY, Boss24.BODY);
        this.body.setOffset((Boss24.FRAME - Boss24.BODY) / 2,
            (Boss24.FRAME - Boss24.BODY) / 2);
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
        this.volley = 0;
        this.hazards = [];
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

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE GATEWRIGHT',
            'STAND IN THE OPENING.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            // Guest hit-window cue: the host's float text is
            // local to the host, so mirror it on the shieldDown
            // rising edge.
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'GATE RAISED — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'gatewrightOpen' : 'gatewright');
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
        this.setTint(this.phase === 2 ? 0xfda4af : 0xfde68a);
    }

    locoAnims() { }

    // Gate bands: a horizontal band across the whole arena at
    // one height tier, with a GAP (the opening) at one slot.
    // Tiers: low (floor-120 — standing in it hurts, jumping
    // does not clear it, use the gap or a ledge), mid (arena
    // centre — the floor is safe), high (ceiling+220 — only
    // ledges are threatened). P2/P3 drop two bands at once
    // with gaps in different slots.
    static GAP_HALF = 130;
    static BAND_HALF_H = 55;

    tierY(tier) {
        return tier === 0 ? this.groundTop - 120
            : tier === 1 ? this.centreY()
            : this.ceilingY + 220;
    }
    slotX(slot) {
        const w = this.arenaRight - this.arenaLeft;
        return this.arenaLeft + w * [0.22, 0.5, 0.78][slot];
    }

    pattern(n) {
        // [tier, slot] pairs per volley.
        const sets = this.phase === 1
            ? [[[0, 1]], [[1, 0]], [[2, 2]]]
            : [[[0, 0], [2, 2]], [[0, 2], [2, 0]], [[1, 1], [0, 0]]];
        return sets[n % sets.length].map(([tier, slot]) => ({
            gapX: this.slotX(slot), bandY: this.tierY(tier),
            gapHalf: Boss24.GAP_HALF,
        }));
    }

    // The two solid segments of one gate band (left/right of
    // the gap), spanning the arena: drawn and judged exactly.
    segments(h) {
        const y0 = h.bandY - Boss24.BAND_HALF_H;
        const y1 = h.bandY + Boss24.BAND_HALF_H;
        return [
            { x0: this.arenaLeft, x1: h.gapX - h.gapHalf, y0, y1 },
            { x0: h.gapX + h.gapHalf, x1: this.arenaRight, y0, y1 },
        ].filter((s) => s.x1 > s.x0);
    }

    hazardPoints(hazards) {
        return hazards.flatMap((h) => this.segments(h).flatMap((s) => [
            { x: s.x0, y: s.y0 }, { x: s.x1, y: s.y0 },
            { x: s.x0, y: s.y1 }, { x: s.x1, y: s.y1 },
        ]));
    }

    judgeHazards(hazards) {
        const p = this.player;
        for (const h of hazards) {
            for (const s of this.segments(h)) {
                if (K.rectHitsPlayer(p, s.x0, s.y0, s.x1, s.y1)) {
                    const dir = p.x >= h.gapX ? 1 : -1;
                    K.hurt(this, 'gate', dir, 7, 900, -540);
                    return;
                }
            }
        }
    }

    drawHazards(hazards, telegraph, append = false) {
        if (!this.hazG?.active) {
            this.hazG = this.scene.add.graphics().setDepth(846);
        }
        if (!append) {
            this.drawEdgeIndicators(this.hazardPoints(hazards), telegraph);
        }
        const g = this.hazG;
        if (!append) g.clear();
        if (hazards[0]) {
            this.lastHazardCentre = { x: hazards[0].gapX, y: hazards[0].bandY };
        }
        for (const h of hazards) {
            for (const s of this.segments(h)) {
                if (telegraph) {
                    // Ghost band + dashed top/bottom edges: the
                    // exact segments that will ignite.
                    g.fillStyle(Boss24.COLOR, 0.13)
                        .fillRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
                    g.lineStyle(4, Boss24.COLOR, 0.95);
                    for (const y of [s.y0, s.y1]) {
                        for (let x = s.x0; x < s.x1 - 24; x += 48) {
                            g.lineBetween(x, y, x + 28, y);
                        }
                    }
                    // Portcullis teeth along the band.
                    g.fillStyle(Boss24.COLOR, 0.5);
                    for (let x = s.x0 + 20; x < s.x1 - 10; x += 44) {
                        g.fillTriangle(x - 8, s.y1, x + 8, s.y1,
                            x, s.y1 + 16);
                    }
                } else {
                    g.fillStyle(0xfda4af, 0.5)
                        .fillRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
                    g.lineStyle(5, 0xffffff, 0.95);
                    g.lineBetween(s.x0, s.y0, s.x1, s.y0);
                    g.lineBetween(s.x0, s.y1, s.x1, s.y1);
                    g.fillStyle(0xfff1f2, 0.9);
                    for (let x = s.x0 + 20; x < s.x1 - 10; x += 44) {
                        g.fillTriangle(x - 8, s.y1, x + 8, s.y1,
                            x, s.y1 + 16);
                    }
                }
            }
            // Gap posts + chevrons: the opening is the safe
            // ground, marked so it reads at phone size.
            g.fillStyle(0xffffff, telegraph ? 0.9 : 1);
            for (const s of [-1, 1]) {
                const x = h.gapX + s * h.gapHalf;
                g.fillRect(x - 3, h.bandY - Boss24.BAND_HALF_H - 12,
                    6, Boss24.BAND_HALF_H * 2 + 24);
            }
            g.fillTriangle(h.gapX - 16, h.bandY - 22,
                h.gapX + 16, h.bandY - 22, h.gapX, h.bandY + 2);
            g.fillTriangle(h.gapX - 16, h.bandY + 22,
                h.gapX + 16, h.bandY + 22, h.gapX, h.bandY - 2);
        }
    }

    rowFor(h, state) {
        return [Math.round(h.gapX), Math.round(h.bandY),
            Math.round(h.gapHalf), state];
    }
    validRow(c) {
        return c[2] >= 60 && c[2] <= 260
            && (c[3] === 0 || c[3] === 1);
    }
    hazardFromRow(r) { return { gapX: r[0], bandY: r[1], gapHalf: r[2] }; }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800,
            (this.phase === 3 ? 980 : 1150) * this.rateMult);
    }

    beginTele(now) {
        this.cycle++;
        this.echoed = false;
        this.hazards = this.pattern(this.volley);
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle });
        playSound(this.scene, 'energysound', { detune: 700, volume: 0.3 });
        K.floatText(this, 'FIND THE GATE', '#fda4af', -130);
    }

    beginDescend() {
        this.clearHazards();
        this.mode = 'descend';
        // Window cue starts at the sink, not the open: the
        // descent is the travel time a corner-camper needs to
        // reach the core before the short open clock starts.
        K.floatText(this, 'GATE SUNK — GET CLOSE', '#fde68a', -130);
    }

    tickAI() {
        const now = this.scene.time.now;
        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.centreY(), 240);
            this.clearHazards();
            if (now > this.roarUntil) { this.volley = 0; this.beginTele(now); }
            return;
        }
        if (this.mode === 'tele') {
            K.driftTo(this, this.centreX(), this.centreY(), 200);
            this.drawHazards(this.hazards, true);
            if (now >= this.modeUntil) {
                this.mode = 'live';
                this.modeStart = now;
                this.modeUntil = now + Boss24.LIVE_MS;
                playSound(this.scene, 'energysound',
                    { detune: -100, volume: 0.45 });
            }
            return;
        }
        if (this.mode === 'live') {
            K.driftTo(this, this.centreX(), this.centreY(), 160);
            this.drawHazards(this.hazards, false);
            this.judgeHazards(this.hazards);
            if (now >= this.modeUntil) {
                this.clearHazards();

                this.volley++;
                if (this.volley >= 3) {
                    this.volley = 0;
                    this.beginDescend();
                } else this.beginTele(now);
            }
            return;
        }
        if (this.mode === 'descend') {
            this.clearHazards();
            K.driftTo(this, this.centreX(), this.groundTop - 92, 340);
            if (Math.hypot(this.x - this.centreX(),
                this.y - (this.groundTop - 92)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2400
                    : this.phase === 2 ? 2100 : 1800;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('gatewrightOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'GATE RAISED — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('gatewright');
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

    // Phone visibility: hazards span wider/taller than a portrait
    // viewport, so part of a telegraph can sit off-camera.
    // Screen-space edge strips with outward chevrons, inside the
    // safe area and below the boss bar (boss19-21 treatment).
    // Telegraph strips are dim with dark chevrons; live strips go
    // full-bright with white chevrons, matching the hazard's own
    // tele->live change.
    drawEdgeIndicators(pts, telegraph) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const R = Boss24.BAND_R;
        const left = pts.some((pt) => pt.x + R < view.x + 8);
        const right = pts.some(
            (pt) => pt.x - R > view.x + view.width - 8);
        const top = pts.some((pt) => pt.y + R < view.y + 8);
        const bottom = pts.some(
            (pt) => pt.y - R > view.y + view.height - 8);
        // Recorded for the mp/smoke edge-strip assertions.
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
        const chev = telegraph ? 0x1c1917 : 0xffffff;
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(Boss24.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss24.COLOR, stripAlpha)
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
            g.fillStyle(Boss24.COLOR, stripAlpha)
                .fillRect(x0, botY - 5, x1 - x0, 10);
            g.fillStyle(chev, 0.95);
            for (let x = x0 + 70; x < x1 - 40; x += 110) {
                g.fillTriangle(x, botY + 22, x - 15, botY + 4,
                    x + 15, botY + 4);
            }
        }
    }

    clearHazards() {
        this.hazG?.clear();
        this.edgeG?.clear();
        this.edgeG?.setVisible(false);
    }


    // ---------- multiplayer ----------
    // One row per gate band: [gapX, bandY, gapHalf, state],
    // state 0 telegraph, 1 live. The gap/band are explicit;
    // the guest spans the segments across its own arena bounds
    // (the same room), never the puppet sprite.
    netConstructs() {
        if (this.mode !== 'tele' && this.mode !== 'live') return [];
        const state = this.mode === 'tele' ? 0 : 1;
        return this.hazards.map((h) => this.rowFor(h, state));
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.every(Number.isFinite)
            && this.validRow(c));
        // Split expiry (K.syncRemoteRowExpiry): telegraph rows
        // get the long expiry covering the constant tele window
        // on a single delta packet; live rows expire LIVE_MS +
        // 200ms from first sight of that exact row set, so a
        // dropped end packet cannot leave phantom hazards
        // judging damage and an identical snapshot refresh does
        // not extend them.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1650,
            Boss24.LIVE_MS + 200);
    }

    tickRemoteConstructs() {
        const rows = K.liveRemoteRows(this);
        const tele = rows.tele.map((r) => this.hazardFromRow(r));
        const live = rows.live.map((r) => this.hazardFromRow(r));
        if (!tele.length && !live.length) {
            this.clearHazards();
            return;
        }
        // Live first (its edge strips carry the live styling),
        // telegraph appended without clearing: a mixed tick
        // must show both, not let the second draw erase the
        // first.
        if (live.length) this.drawHazards(live, false);
        if (tele.length) this.drawHazards(tele, true, live.length > 0);
        if (live.length) this.judgeHazards(live);
    }
    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, Boss24.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss24.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                // The roar cuts the open window short: drop
                // shieldDown/hazards NOW rather than at the next
                // preUpdate, so a broadcast in between cannot
                // tell guests the core is still open.
                this.shieldDown = false;
                this.clearHazards();
                this.setTexture('gatewright');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE GATE CRACKS', '#fde68a', -130);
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
        K.clearRemoteRowExpiry(this);
        this.clearHazards();
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        // No relic for this boss (flagged, Clockwright
        // precedent): payBossBounty grants by flag and
        // boss24RewardPaid has no relic entry, so an
        // editor/community kill pays bounty + loot only. Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            'boss24RewardPaid', 1100);
        this.dropFirstKillLoot('boss24LootDropped',
            'gatewright-1', 'gatewright-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss24(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.hazG?.destroy();
        this.hazG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
