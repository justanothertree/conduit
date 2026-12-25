import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE MOONKEEPER — Boss Arena / editor boss (boss26). No
// world of its own (provisional placement, flagged): it joins
// the Boss Arena roster and the editor palette, and grants NO
// relic — arena kills pay nothing anyway (BossArena policy)
// and an editor/community-map kill pays the usual one-time
// bounty + loot with no relic attached (Clockwright
// precedent).
//
// A hooded keeper tending a great crescent over a tall arena.
// One readable verb, Sniper-style:
//
//  * ECLIPSE BEAM — a crescent moon (a tapered arc band on
//    the arena ellipse) telegraphs for ~1.15s: the whole arc
//    lane it will sweep is shown ghosted with dashed inner /
//    outer edges and the crescent itself sits dashed at its
//    start. Then it sweeps the lane over 1.3s, solid:
//    touching the drawn crescent hurts. The crescent is the
//    union of tapered circles along the arc, drawn and
//    judged identically — no invisible damage, no
//    projectiles, and NO gravity or physics effect on the
//    player ever: the moon pulls nothing, it only shines.
//  * FULL MOON (P3) — a closed ring band joins the crescent,
//    with one gap that moves (floor centre / left / right):
//    the gap and the arena corners are the safe ground.
//  * ECLIPSE — after three sweeps the moon covers the sun:
//    the keeper sinks to the floor and the core cracks open
//    gold behind the corona, shield down: the only time it
//    takes damage. Then it rises again.
//
// Phases (HP 580, provisional): P1 one outer crescent per
// volley, P2 a second inner crescent sweeping the other
// way, P3 the full-moon ring replaces the inner crescent and
// the telegraph shortens. No contact damage — the moonlight
// is the whole fight. Nothing here touches player movement.
//
// Multiplayer: host-authoritative. Each crescent / ring
// rides one constructs row [centreX, centreY, 32 + kind * 64
// + angleStep, state]: kind 0-2 outer crescent (sweep-table
// index), 3-5 inner crescent, 6 full-moon ring; angleStep is
// the crescent's current centre angle (or the ring's gap
// angle) in 6-degree steps, state 0 telegraph, 1 live. The
// host quantises its own sweep to the same 6-degree steps it
// broadcasts, so guest and host crescents are identical.
// Guests rebuild the same ellipse from their own arena
// bounds, draw the same moonlight and judge their own
// player; the open window rides shieldDown. Guest expiry is
// split by row state (K.syncRemoteRowExpiry): telegraph rows
// 1650ms; live rows are MOVING rows (the angle changes every
// broadcast), so their 700ms is a refresh-gap budget, not
// the 1.3s sweep length — a dropped end packet cannot leave
// a phantom crescent judging damage.
export default class Boss26 extends BaseEnemy {
    static MAX_HEALTH = 580;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0x818cf8;   // moon indigo — crescents, walls
    static BAND_R = 50;
    static LIVE_MS = 1300;
    static SPAN_DEG = 110;     // crescent arc span
    static RING_GAP_HALF_DEG = 38;
    // Sweep table by index: [startDeg, endDeg] for the
    // crescent centre angle (0 right, 90 floor, 180 left,
    // 270 ceiling). Sweeps run through the floor both ways,
    // then over the ceiling.
    static SWEEPS = [[180, 0], [0, 180], [180, 360]];

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss26.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const moon = open ? 0xfde68a : 0xe0e7ff;
            const robe = open ? 0x3730a3 : 0x1e1b4b;
            if (open) {
                // Eclipse corona: gold ring behind the moon.
                g.lineStyle(7, 0xfbbf24, 0.9)
                    .strokeCircle(c, 62, 52);
                g.lineStyle(3, 0xfde68a, 0.7)
                    .strokeCircle(c, 62, 62);
            }
            // Great crescent: outer arc points out, inner arc
            // back, filled as one tapered moon.
            const pts = [];
            for (let deg = -115; deg <= 115; deg += 5) {
                const a = deg * Math.PI / 180;
                pts.push({ x: c + Math.cos(a) * 56, y: 62 + Math.sin(a) * 56 });
            }
            for (let deg = 115; deg >= -115; deg -= 5) {
                const a = deg * Math.PI / 180;
                pts.push({ x: c + 26 + Math.cos(a) * 46, y: 62 + Math.sin(a) * 46 });
            }
            g.fillStyle(moon, 1).fillPoints(pts, true);
            // Keeper below: hood, robe, staff with a lantern.
            g.fillStyle(robe, 1);
            g.fillTriangle(c - 30, 118, c + 30, 118, c + 46, 178);
            g.fillTriangle(c - 30, 118, c - 46, 178, c + 46, 178);
            g.fillCircle(c, 106, 24);
            g.fillStyle(0x0f0d2e, 1).fillCircle(c, 108, 15);
            g.fillStyle(open ? 0xfde68a : 0xa5b4fc, 1);
            g.fillCircle(c - 6, 106, 3);
            g.fillCircle(c + 6, 106, 3);
            g.lineStyle(5, 0x78716c, 1)
                .lineBetween(c + 44, 84, c + 52, 178);
            g.fillStyle(open ? 0xfbbf24 : 0xc7d2fe, 1)
                .fillCircle(c + 42, 78, open ? 11 : 8);
            // Core in the crescent's hollow: sealed indigo,
            // cracked gold in eclipse.
            g.fillStyle(open ? 0xfbbf24 : 0x6366f1, 1)
                .fillCircle(c + 6, 62, open ? 18 : 12);
            g.fillStyle(0xffffff, 1).fillCircle(c + 1, 56, 4);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 16, 40, c - 2, 66);
                g.lineBetween(c + 24, 44, c + 14, 72);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('moonkeeper', false);
        make('moonkeeperOpen', true);
    }

    constructor(scene, x, y, health = Boss26.MAX_HEALTH) {
        Boss26.ensureTextures(scene);
        super(scene, x, y, 'moonkeeper', health);
        this.name = 'boss26';
        this.bossBarLabel = 'THE MOONKEEPER';
        this.arenaWallColor = Boss26.COLOR;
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

    activate(x, y, health = Boss26.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('moonkeeper');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss26.BODY, Boss26.BODY);
        this.body.setOffset((Boss26.FRAME - Boss26.BODY) / 2,
            (Boss26.FRAME - Boss26.BODY) / 2);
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
        this.tryBossIntro('THE MOONKEEPER',
            'MIND THE CRESCENT.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            // Guest hit-window cue: the host's float text is
            // local to the host, so mirror it on the shieldDown
            // rising edge.
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'ECLIPSE — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'moonkeeperOpen' : 'moonkeeper');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.beginTele(this.scene.time.now);
        }
        // tickAI runs through stun on purpose: the moonlight
        // is detached from the keeper's body, so a stun landed
        // in the open window never freezes a live crescent.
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

    // Hazard kinds: 0-2 outer crescent (sweep-table index),
    // 3-5 inner crescent, 6 full-moon ring (theta = gap
    // angle). A crescent is a SPAN_DEG arc segment on the
    // arena ellipse whose centre angle theta sweeps its
    // table lane during the live window; the ring is the
    // whole ellipse minus its gap. Both are sampled circles
    // (crescent radius tapers to the tips), drawn and judged
    // identically.
    ringRX() { return Math.max(160, (this.arenaRight - this.arenaLeft) / 2 - 70); }
    ringRY() { return Math.max(160, (this.groundTop - this.ceilingY) / 2 - 60); }
    isRing(h) { return h.kind === 6; }
    ellipseScale(h) { return h.kind >= 3 && h.kind <= 5 ? 0.58 : 0.92; }

    pattern(n) {
        const cx = this.centreX(), cy = this.centreY();
        const cres = (kind) => ({
            cx, cy, kind, theta: Boss26.SWEEPS[kind % 3][0],
        });
        const ring = (gap) => ({ cx, cy, kind: 6, theta: gap });
        const sets = this.phase === 1
            ? [[cres(0)], [cres(1)], [cres(2)]]
            : this.phase === 2
                ? [[cres(0), cres(4)], [cres(1), cres(3)],
                    [cres(2), cres(3)]]
                : [[cres(0), ring(90)], [cres(1), ring(132)],
                    [cres(2), ring(48)]];
        return sets[n % sets.length];
    }

    // Sampled points of one hazard at its current angle:
    // {x, y, r, deg}. Crescent radius tapers from BAND_R at
    // the belly to ~0.35x at the tips; the ring is uniform.
    arcPoints(h, off = 0) {
        const R = this.ellipseScale(h);
        const rx = Math.max(8, this.ringRX() * R + off);
        const ry = Math.max(8, this.ringRY() * R + off);
        const pts = [];
        if (this.isRing(h)) {
            for (let deg = 0; deg < 360; deg += 4) {
                let d = Math.abs(deg - h.theta) % 360;
                if (d > 180) d = 360 - d;
                if (d < Boss26.RING_GAP_HALF_DEG) continue;
                const a = deg * Math.PI / 180;
                pts.push({ x: h.cx + Math.cos(a) * rx,
                    y: h.cy + Math.sin(a) * ry, deg, r: 44 });
            }
            return pts;
        }
        const half = Boss26.SPAN_DEG / 2;
        for (let d = -half; d <= half; d += 4) {
            const deg = h.theta + d;
            const a = deg * Math.PI / 180;
            const taper = 0.35 + 0.65 * Math.cos(d / Boss26.SPAN_DEG * Math.PI);
            pts.push({ x: h.cx + Math.cos(a) * rx,
                y: h.cy + Math.sin(a) * ry, deg,
                r: Boss26.BAND_R * taper });
        }
        return pts;
    }

    // The full lane a crescent will sweep (telegraph ghost):
    // sampled points over the sweep range widened by the
    // crescent's own span.
    lanePoints(h, off = 0) {
        const [a, b] = Boss26.SWEEPS[h.kind % 3];
        const lo = Math.min(a, b) - Boss26.SPAN_DEG / 2;
        const hi = Math.max(a, b) + Boss26.SPAN_DEG / 2;
        const R = this.ellipseScale(h);
        const rx = Math.max(8, this.ringRX() * R + off);
        const ry = Math.max(8, this.ringRY() * R + off);
        const pts = [];
        for (let deg = lo; deg <= hi; deg += 4) {
            const rad = deg * Math.PI / 180;
            pts.push({ x: h.cx + Math.cos(rad) * rx,
                y: h.cy + Math.sin(rad) * ry, deg });
        }
        return pts;
    }

    hazardPoints(hazards) {
        return hazards.flatMap((h) => (this.isRing(h)
            ? this.arcPoints(h) : this.lanePoints(h)));
    }

    judgeHazards(hazards) {
        const p = this.player;
        for (const h of hazards) {
            for (const pt of this.arcPoints(h)) {
                if (K.circleHitsPlayer(p, pt.x, pt.y, pt.r)) {
                    const dir = p.x >= h.cx ? 1 : -1;
                    K.hurt(this, 'moon', dir, 7, 900, -540);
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
        // Recorded for the mp-test guest-centre regression.
        if (hazards[0]) {
            this.lastHazardCentre = { x: hazards[0].cx, y: hazards[0].cy };
        }
        for (const h of hazards) {
            const pts = this.arcPoints(h);
            if (telegraph) {
                if (!this.isRing(h)) {
                    // Ghost lane + dashed inner/outer edges
                    // (per-axis offset, the boss19 fix): the
                    // exact arc the crescent will sweep.
                    g.fillStyle(Boss26.COLOR, 0.08);
                    for (const pt of this.lanePoints(h)) {
                        g.fillCircle(pt.x, pt.y, Boss26.BAND_R);
                    }
                    g.lineStyle(4, Boss26.COLOR, 0.8);
                    for (const off of [-Boss26.BAND_R, Boss26.BAND_R]) {
                        const epts = this.lanePoints(h, off);
                        for (let i = 0; i < epts.length - 1; i += 2) {
                            g.lineBetween(epts[i].x, epts[i].y,
                                epts[i + 1].x, epts[i + 1].y);
                        }
                    }
                } else {
                    g.fillStyle(Boss26.COLOR, 0.13);
                    for (const pt of pts) g.fillCircle(pt.x, pt.y, pt.r);
                    g.lineStyle(4, Boss26.COLOR, 0.95);
                    for (const off of [-44, 44]) {
                        const epts = this.arcPoints(h, off);
                        for (let i = 0; i < epts.length - 1; i += 2) {
                            if (epts[i + 1].deg - epts[i].deg > 8) continue;
                            g.lineBetween(epts[i].x, epts[i].y,
                                epts[i + 1].x, epts[i + 1].y);
                        }
                    }
                    // Gap markers: two white pips at the gap
                    // lips so the safe opening reads at phone
                    // size.
                    g.fillStyle(0xffffff, 0.95);
                    for (const s of [-1, 1]) {
                        const a = (h.theta + s * Boss26.RING_GAP_HALF_DEG)
                            * Math.PI / 180;
                        g.fillCircle(h.cx + Math.cos(a) * this.ringRX() * 0.92,
                            h.cy + Math.sin(a) * this.ringRY() * 0.92, 7);
                    }
                }
                // The crescent itself at its start, ghosted
                // stronger with white tip pips: where the
                // moonlight begins.
                if (!this.isRing(h)) {
                    g.fillStyle(0xc7d2fe, 0.3);
                    for (const pt of pts) g.fillCircle(pt.x, pt.y, pt.r);
                    g.fillStyle(0xffffff, 0.95);
                    g.fillCircle(pts[0].x, pts[0].y, 7);
                    g.fillCircle(pts[pts.length - 1].x,
                        pts[pts.length - 1].y, 7);
                }
            } else {
                g.fillStyle(0xa5b4fc, 0.5);
                for (const pt of pts) g.fillCircle(pt.x, pt.y, pt.r);
                g.lineStyle(6, 0xeef2ff, 0.95);
                for (let i = 0; i < pts.length - 1; i++) {
                    if (pts[i + 1].deg - pts[i].deg > 8) continue;
                    g.lineBetween(pts[i].x, pts[i].y,
                        pts[i + 1].x, pts[i + 1].y);
                }
            }
        }
    }

    // Kind + angle ride the row's third field inside the
    // wire's 32..640 range (server/NetworkManager row check):
    // 32 + kind * 64 + angleStep, angleStep = theta / 6
    // (0..59). The host quantises theta to those steps, so
    // the guest crescent is the host crescent exactly.
    rowFor(h, state) {
        const step = ((Math.round(h.theta / 6) % 60) + 60) % 60;
        return [Math.round(h.cx), Math.round(h.cy),
            32 + h.kind * 64 + step, state];
    }
    validRow(c) {
        if (!Number.isInteger(c[2]) || c[2] < 32 || c[2] > 475) {
            return false;
        }
        const v = c[2] - 32;
        return Math.floor(v / 64) <= 6 && v % 64 < 60
            && (c[3] === 0 || c[3] === 1);
    }
    hazardFromRow(r) {
        const v = r[2] - 32;
        return { cx: r[0], cy: r[1], kind: Math.floor(v / 64),
            theta: (v % 64) * 6 };
    }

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
        K.floatText(this, 'MIND THE CRESCENT', '#a5b4fc', -130);
    }

    beginDescend() {
        this.clearHazards();
        this.mode = 'descend';
        // Window cue starts at the sink, not the open: the
        // descent is the travel time a corner-camper needs to
        // reach the core before the short open clock starts.
        K.floatText(this, 'ECLIPSE COMES — GET CLOSE', '#fde68a', -130);
    }

    // Live sweep: crescent centre angle interpolates its
    // table lane over LIVE_MS, quantised to the 6-degree
    // steps guests receive. The ring holds its gap.
    tickSweep(now) {
        const t = Math.min(1, Math.max(0,
            (now - this.modeStart) / Boss26.LIVE_MS));
        for (const h of this.hazards) {
            if (this.isRing(h)) continue;
            const [a, b] = Boss26.SWEEPS[h.kind % 3];
            h.theta = Math.round((a + (b - a) * t) / 6) * 6;
        }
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
                this.modeUntil = now + Boss26.LIVE_MS;
                playSound(this.scene, 'energysound',
                    { detune: -100, volume: 0.45 });
            }
            return;
        }
        if (this.mode === 'live') {
            K.driftTo(this, this.centreX(), this.centreY(), 160);
            this.tickSweep(now);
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
                this.setTexture('moonkeeperOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'ECLIPSE — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('moonkeeper');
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
        const R = Boss26.BAND_R;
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
            g.fillStyle(Boss26.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss26.COLOR, stripAlpha)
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
            g.fillStyle(Boss26.COLOR, stripAlpha)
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
    // One row per crescent / ring: [centreX, centreY,
    // 32 + kind * 64 + angleStep, state], state 0 telegraph,
    // 1 live. The row centre is explicit, so a guest never
    // centres the moonlight on the puppet sprite; the guest
    // rebuilds the same ellipse from its own arena bounds.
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
        // on a single delta packet. Live rows MOVE (the angle
        // step changes as the crescent sweeps), so their 700ms
        // is a refresh-gap budget counted from first sight of
        // that exact row set: each new angle refreshes it, and
        // a dropped end packet cannot leave phantom moonlight
        // judging damage past the gap.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1650, 700);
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
        if (!open) { K.guardSpark(this, Boss26.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss26.phaseFor(this.health / this.maxHealth);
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
                this.setTexture('moonkeeper');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE MOON WANES', '#fde68a', -130);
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
        // boss26RewardPaid has no relic entry, so an
        // editor/community kill pays bounty + loot only. Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            'boss26RewardPaid', 1100);
        this.dropFirstKillLoot('boss26LootDropped',
            'moonkeeper-1', 'moonkeeper-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss26(this.homeX, this.homeY));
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
