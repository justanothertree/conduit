import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE STARWEAVER — Boss Arena / editor boss (boss29). No
// world of its own (provisional placement, flagged): it joins
// the Boss Arena roster and the editor palette, and grants NO
// relic — arena kills pay nothing anyway (BossArena policy)
// and an editor/community-map kill pays the usual one-time
// bounty + loot with no relic attached (Clockwright precedent).
//
// A hooded weaver hung in a tall arena, stitching stars
// together with thread. One readable verb, Sniper-style:
//
//  * CONSTELLATION — stars appear at telegraphed points and
//    dashed threads connect them for ~1.3s (ghost beam at the
//    full hit width, dashed edges, a star marker inside each
//    endpoint disc), then the threads go live as solid beams
//    for 0.65s: touching a beam hurts. The pattern changes
//    every volley (zigzag / arch, then W / M / house), and
//    the drawn beam is the hit beam exactly — sampled discs
//    along each segment, drawn and judged identically, so
//    there is no invisible damage and no projectiles. The
//    safe ground is the pockets between the diagonals.
//  * THREADS SNAPPED — after three constellations the weaver
//    sinks to the floor and the star core cracks open gold,
//    shield down: the only time it takes damage. Then it
//    rises and weaves again.
//
// Phases (HP 640, provisional): P1 one 4-star constellation,
// P2 one 5-star constellation, P3 TWO separate 3-star
// constellations with a shorter telegraph. No contact
// damage — the beams are the whole fight. The constellation
// is detached from the body: its mode clock and graphics
// tick in preUpdate, so a stun landed on the open core can
// never freeze or extend a beam. Nothing here touches
// player movement/physics.
//
// Multiplayer: host-authoritative. Each constellation rides
// ONE constructs row [centreX, centreY, 128 + patternCode *
// 64, state]: state 0 telegraph, state 1 live. Guests rebuild
// the same normalised star points from their own arena
// bounds, draw the same beams and judge their own player;
// the open window rides shieldDown. Guest expiry is split by
// row state (K.syncRemoteRowExpiry): telegraph rows 1650ms
// (covers the longest tele window on one delta packet), live
// rows live duration + 200ms from first sight, so a dropped
// end packet cannot leave phantom beams judging damage.
export default class Boss29 extends BaseEnemy {
    static MAX_HEALTH = 640;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0x818cf8;   // thread indigo — beams, walls
    static BAND_R = 34;
    static LIVE_MS = 650;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss29.FRAME, c = F / 2;
        const star = (g, x, y, r, color) => {
            const pts = [];
            for (let i = 0; i < 8; i++) {
                const a = i * Math.PI / 4 - Math.PI / 2;
                const rad = i % 2 === 0 ? r : r * 0.38;
                pts.push({ x: x + Math.cos(a) * rad,
                    y: y + Math.sin(a) * rad });
            }
            g.fillStyle(color, 1).fillPoints(pts, true);
        };
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const robe = open ? 0x4338ca : 0x312e81;
            const trim = open ? 0xfbbf24 : 0x818cf8;
            // Ring of small stars orbiting the silhouette.
            for (let i = 0; i < 8; i++) {
                const a = i * Math.PI / 4 + 0.4;
                star(g, c + Math.cos(a) * 82, c + Math.sin(a) * 82,
                    9, trim);
            }
            // Pointed hood over a void face with star eyes.
            g.fillStyle(robe, 1);
            g.fillTriangle(c, 6, c - 44, 84, c + 44, 84);
            g.fillStyle(0x0f172a, 1).fillCircle(c, 66, 30);
            star(g, c - 12, 64, 7, 0xe0e7ff);
            star(g, c + 12, 64, 7, 0xe0e7ff);
            // Wide robe, split open around the core when the
            // threads snap.
            g.fillStyle(robe, 1);
            g.fillTriangle(c - 34, 84, c + 34, 84, c + 62, 184);
            g.fillTriangle(c - 34, 84, c - 62, 184, c + 62, 184);
            g.lineStyle(4, trim, 0.9);
            g.lineBetween(c - 40, 150, c + 40, 150);
            g.lineBetween(c - 50, 172, c + 50, 172);
            if (open) {
                g.fillStyle(0x1e1b4b, 1);
                g.fillTriangle(c - 26, 96, c + 26, 96, c, 168);
            }
            // Outstretched arms holding thread spools.
            g.lineStyle(9, robe, 1);
            g.lineBetween(c - 30, 100, c - 74, 76);
            g.lineBetween(c + 30, 100, c + 74, 76);
            g.fillStyle(0x78716c, 1);
            g.fillCircle(c - 78, 72, 11);
            g.fillCircle(c + 78, 72, 11);
            g.lineStyle(3, trim, 1);
            g.lineBetween(c - 78, 72, c - 14, 118);
            g.lineBetween(c + 78, 72, c + 14, 118);
            // Star core at the chest: sealed indigo, cracked
            // gold and bigger when open.
            star(g, c, 124, open ? 30 : 20,
                open ? 0xfbbf24 : 0x6366f1);
            g.fillStyle(0xffffff, 1).fillCircle(c, 124, open ? 8 : 5);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 38, 92, c - 16, 132);
                g.lineBetween(c + 40, 98, c + 18, 140);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('starweaver', false);
        make('starweaverOpen', true);
    }

    constructor(scene, x, y, health = Boss29.MAX_HEALTH) {
        Boss29.ensureTextures(scene);
        super(scene, x, y, 'starweaver', health);
        this.name = 'boss29';
        this.bossBarLabel = 'THE STARWEAVER';
        this.arenaWallColor = Boss29.COLOR;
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

    activate(x, y, health = Boss29.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('starweaver');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss29.BODY, Boss29.BODY);
        this.body.setOffset((Boss29.FRAME - Boss29.BODY) / 2,
            (Boss29.FRAME - Boss29.BODY) / 2);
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
        this.tryBossIntro('THE STARWEAVER',
            'READ THE STARS.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            // Guest hit-window cue: the host's float text is
            // local to the host, so mirror it on the shieldDown
            // rising edge.
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'THREADS SNAPPED — STRIKE',
                    '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'starweaverOpen' : 'starweaver');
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
        this.setTint(this.phase === 2 ? 0xa5b4fc : 0xfde68a);
    }

    locoAnims() { }

    // Constellations by code: normalised star points
    // ([-1..1] across the arena, y -1 ceiling / +1 floor)
    // plus the thread edges between them. Codes 0-2 are the
    // P1 4-star chains, 3-5 the P2 5-star chains, 6-8 the P3
    // pairs of separate 3-star constellations. Every pattern
    // leaves floor pockets between the diagonals (the lowest
    // stars sit well above head height), so the answer is
    // always a place to stand, never a jump the player may
    // not have.
    static PATTERNS = [
        { stars: [[-0.82, 0.62], [-0.28, -0.58], [0.32, 0.58],
            [0.84, -0.52]], edges: [[0, 1], [1, 2], [2, 3]] },
        { stars: [[-0.84, -0.52], [-0.30, 0.62], [0.28, -0.60],
            [0.82, 0.60]], edges: [[0, 1], [1, 2], [2, 3]] },
        { stars: [[-0.85, 0.55], [-0.45, -0.45], [0.45, -0.45],
            [0.85, 0.55]], edges: [[0, 1], [1, 2], [2, 3]] },
        { stars: [[-0.85, -0.55], [-0.45, 0.60], [0, -0.25],
            [0.45, 0.60], [0.85, -0.55]],
            edges: [[0, 1], [1, 2], [2, 3], [3, 4]] },
        { stars: [[-0.85, 0.60], [-0.45, -0.60], [0, 0.25],
            [0.45, -0.60], [0.85, 0.60]],
            edges: [[0, 1], [1, 2], [2, 3], [3, 4]] },
        { stars: [[-0.80, 0.60], [-0.80, -0.30], [0, -0.75],
            [0.80, -0.30], [0.80, 0.60]],
            edges: [[0, 1], [1, 2], [2, 3], [3, 4]] },
        { stars: [[-0.85, 0.55], [-0.55, -0.55], [-0.20, 0.35],
            [0.20, -0.35], [0.55, 0.55], [0.85, -0.55]],
            edges: [[0, 1], [1, 2], [3, 4], [4, 5]] },
        { stars: [[-0.85, -0.55], [-0.55, 0.55], [-0.20, -0.35],
            [0.20, 0.35], [0.55, -0.55], [0.85, 0.55]],
            edges: [[0, 1], [1, 2], [3, 4], [4, 5]] },
        { stars: [[-0.85, -0.50], [-0.52, 0.60], [-0.18, -0.50],
            [0.18, 0.55], [0.52, -0.60], [0.85, 0.55]],
            edges: [[0, 1], [1, 2], [3, 4], [4, 5]] },
    ];

    ringRX() { return Math.max(160, (this.arenaRight - this.arenaLeft) / 2 - 70); }
    ringRY() { return Math.max(160, (this.groundTop - this.ceilingY) / 2 - 60); }

    pattern(n) {
        const base = this.phase === 1 ? 0 : this.phase === 2 ? 3 : 6;
        return [{ cx: this.centreX(), cy: this.centreY(),
            code: base + (n % 3) }];
    }

    // World star points + thread segments for one hazard.
    segments(h) {
        const pat = Boss29.PATTERNS[h.code];
        const pts = pat.stars.map(([nx, ny]) => ({
            x: h.cx + nx * this.ringRX(),
            y: h.cy + ny * this.ringRY(),
        }));
        return { pts, segs: pat.edges.map(([a, b]) =>
            ({ a: pts[a], b: pts[b] })) };
    }

    // Sampled discs along every thread: the beam is the union
    // of BAND_R circles on these points, drawn and judged
    // identically (the boss22 arc treatment).
    beamPoints(h) {
        const { segs } = this.segments(h);
        const out = [];
        for (const s of segs) {
            const d = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
            const steps = Math.max(1, Math.ceil(d / 28));
            for (let i = 0; i <= steps; i++) {
                out.push({ x: s.a.x + (s.b.x - s.a.x) * i / steps,
                    y: s.a.y + (s.b.y - s.a.y) * i / steps });
            }
        }
        return out;
    }

    hazardPoints(hazards) {
        return hazards.flatMap((h) => this.beamPoints(h));
    }

    judgeHazards(hazards) {
        const p = this.player;
        for (const h of hazards) {
            for (const pt of this.beamPoints(h)) {
                if (K.circleHitsPlayer(p, pt.x, pt.y, Boss29.BAND_R)) {
                    const dir = p.x >= h.cx ? 1 : -1;
                    K.hurt(this, 'beam', dir, 7, 900, -540);
                    return;
                }
            }
        }
    }

    drawStar(g, x, y, r, color, alpha) {
        const pts = [];
        for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4 - Math.PI / 2;
            const rad = i % 2 === 0 ? r : r * 0.38;
            pts.push({ x: x + Math.cos(a) * rad,
                y: y + Math.sin(a) * rad });
        }
        g.fillStyle(color, alpha).fillPoints(pts, true);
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
            this.lastHazardCentre = { x: hazards[0].cx, y: hazards[0].cy };
        }
        for (const h of hazards) {
            const { pts, segs } = this.segments(h);
            const discs = this.beamPoints(h);
            if (telegraph) {
                // Ghost beam at the full hit width + dashed
                // edges offset by exactly BAND_R: the precise
                // beam that will ignite, generously wide so
                // the thread reads at phone size.
                g.fillStyle(Boss29.COLOR, 0.13);
                for (const pt of discs) {
                    g.fillCircle(pt.x, pt.y, Boss29.BAND_R);
                }
                g.lineStyle(4, Boss29.COLOR, 0.95);
                for (const s of segs) {
                    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
                    const d = Math.hypot(dx, dy) || 1;
                    const ox = -dy / d * Boss29.BAND_R;
                    const oy = dx / d * Boss29.BAND_R;
                    for (const sign of [-1, 1]) {
                        const steps = Math.max(1, Math.floor(d / 48));
                        for (let i = 0; i < steps; i++) {
                            const t0 = i / steps, t1 = t0 + 0.58 / steps;
                            g.lineBetween(
                                s.a.x + dx * t0 + ox * sign,
                                s.a.y + dy * t0 + oy * sign,
                                s.a.x + dx * t1 + ox * sign,
                                s.a.y + dy * t1 + oy * sign);
                        }
                    }
                    // Dashed centre thread, star to star.
                    const steps = Math.max(1, Math.floor(d / 40));
                    for (let i = 0; i < steps; i++) {
                        const t0 = i / steps, t1 = t0 + 0.55 / steps;
                        g.lineBetween(s.a.x + dx * t0, s.a.y + dy * t0,
                            s.a.x + dx * t1, s.a.y + dy * t1);
                    }
                }
            } else {
                g.fillStyle(0xc7d2fe, 0.5);
                for (const pt of discs) {
                    g.fillCircle(pt.x, pt.y, Boss29.BAND_R);
                }
                g.lineStyle(6, 0xffffff, 0.95);
                for (const s of segs) {
                    g.lineBetween(s.a.x, s.a.y, s.b.x, s.b.y);
                }
            }
            // Star markers sit INSIDE the endpoint hit discs
            // (r 22 < BAND_R 34): decoration, never extra hit.
            for (const pt of pts) {
                this.drawStar(g, pt.x, pt.y, 22,
                    telegraph ? 0xe0e7ff : 0xffffff, 0.95);
                g.fillStyle(Boss29.COLOR, 1).fillCircle(pt.x, pt.y, 5);
            }
        }
    }

    // Pattern code rides the row's third field offset into the
    // wire's 32..640 range (server/NetworkManager row check):
    // 128 + code * 64, codes 0-8 => 128..640.
    rowFor(h, state) {
        return [Math.round(h.cx), Math.round(h.cy),
            128 + h.code * 64, state];
    }
    validRow(c) {
        return Number.isInteger(c[2]) && c[2] >= 128 && c[2] <= 640
            && (c[2] - 128) % 64 === 0
            && (c[3] === 0 || c[3] === 1);
    }
    hazardFromRow(r) {
        return { cx: r[0], cy: r[1], code: (r[2] - 128) / 64 };
    }

    // ---------- AI ----------
    teleMs() {
        const base = this.phase === 1 ? 1300
            : this.phase === 2 ? 1250 : 1150;
        return Math.max(900, base * this.rateMult);
    }

    beginTele(now) {
        this.cycle++;
        this.echoed = false;
        this.hazards = this.pattern(this.volley);
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle, code: this.hazards[0].code });
        playSound(this.scene, 'energysound', { detune: 800, volume: 0.3 });
        K.floatText(this, 'CONSTELLATION', '#a5b4fc', -130);
    }

    beginDescend() {
        this.clearHazards();
        this.mode = 'descend';
        // Window cue starts at the sink, not the open: the
        // descent is the travel time a corner-camper needs to
        // reach the core before the short open clock starts.
        K.floatText(this, 'CORE SUNK — GET CLOSE', '#fde68a', -130);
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
                this.modeUntil = now + Boss29.LIVE_MS;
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
                this.setTexture('starweaverOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'THREADS SNAPPED — STRIKE',
                    '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('starweaver');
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

    // Phone visibility: beams span wider/taller than a portrait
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
        const R = Boss29.BAND_R;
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
            g.fillStyle(Boss29.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss29.COLOR, stripAlpha)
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
            g.fillStyle(Boss29.COLOR, stripAlpha)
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
    // One row per constellation: [centreX, centreY,
    // 128 + patternCode * 64, state], state 0 telegraph,
    // 1 live. The row centre is explicit, so a guest never
    // centres the pattern on the puppet sprite; the guest
    // rebuilds the same normalised stars from its own bounds.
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
        // get the long expiry covering the longest tele window
        // on a single delta packet; live rows expire LIVE_MS +
        // 200ms from first sight of that exact row set, so a
        // dropped end packet cannot leave phantom hazards
        // judging damage and an identical snapshot refresh does
        // not extend them.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1650,
            Boss29.LIVE_MS + 200);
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
        if (!open) { K.guardSpark(this, Boss29.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss29.phaseFor(this.health / this.maxHealth);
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
                this.setTexture('starweaver');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE SKY TEARS', '#fde68a', -130);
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
        // boss29RewardPaid has no relic entry, so an
        // editor/community kill pays bounty + loot only. Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            'boss29RewardPaid', 1200);
        this.dropFirstKillLoot('boss29LootDropped',
            'starweaver-1', 'starweaver-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss29(this.homeX, this.homeY));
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
