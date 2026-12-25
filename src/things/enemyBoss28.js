import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE FURNACE HEART — Boss Arena / editor boss (boss28). No
// world of its own (provisional placement, flagged): it joins
// the Boss Arena roster and the editor palette, and grants NO
// relic — arena kills pay nothing anyway (BossArena policy)
// and an editor/community-map kill pays the usual one-time
// bounty + loot with no relic attached (Clockwright precedent).
//
// A brick furnace with a beating heart behind its grate, hung
// in a tall arena. One readable verb, Sniper-style:
//
//  * VENT — floor vents telegraph as dashed eruption columns
//    for ~1.1s (ghost column, dashed edges, vent mouth
//    marked on the floor), then erupt solid for 0.6s:
//    touching a column hurts. At the same time it lobs
//    arcing ember globs: each glob is visible for its whole
//    flight and its landing ring — a dashed circle on the
//    floor, exactly the splash circle that ignites on
//    landing — shows from the moment it launches. Stand
//    between the columns and off the rings. The drawn column
//    is the hit column and the drawn ring is the hit splash,
//    exactly — no invisible damage, ever.
//  * HEART EXPOSED — after three volleys it overheats, vents
//    steam, sinks to the floor and the heart core cracks
//    open gold, shield down: the only time it takes damage.
//    Then the doors slam and it rises.
//
// Phases (HP 620, provisional): P1 two vents + two embers;
// P2 vent pairs (four columns) + three embers; P3 four
// vents, shorter telegraph, and ember rain (four staggered
// globs). No contact damage — the vents and embers are the
// whole fight. Nothing here touches player movement. Ember
// globs are detached: launched globs tick, land and splash
// through stun, mode changes and the descent on their own
// clock (tickDetached, called before tickAI and never gated
// on stun) — they were telegraphed at launch, so they finish
// as telegraphed.
//
// Multiplayer: host-authoritative. Constructs rows by kind,
// told apart by the third field: vent column [ventX,
// groundTop, columnHeight, state] (height >= 256), landing
// ring [landX, ringY, 132, 0], ember glob [globX, globY,
// 52, 1] (moving, refreshed every broadcast), splash
// [landX, ringY, 132, 1]. State 0 telegraph, 1 live. Guests
// rebuild the same columns/rings/globs, draw them and judge
// their own player; the open window rides shieldDown. Guest
// expiry is split by row state (K.syncRemoteRowExpiry):
// telegraph rows 1600ms (constant vent window and landing
// rings, delta-synced), live rows 800ms — glob rows move
// every broadcast so the budget refreshes while they fly,
// and a dropped end packet cannot leave phantom columns or
// globs judging damage past it.
export default class Boss28 extends BaseEnemy {
    static MAX_HEALTH = 620;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0xf97316;   // furnace ember — columns, walls
    static BAND_R = 46;
    static LIVE_MS = 600;
    static VENT_HALF = 46;
    static VENT_H = 400;
    static GLOB_R = 26;
    static SPLASH_R = 66;
    static FLIGHT_MS = 950;
    static SPLASH_MS = 380;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss28.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const brick = open ? 0x7c2d12 : 0x44403c;
            const mortar = open ? 0x9a3412 : 0x57534e;
            // Chimney stack with a flared cap.
            g.fillStyle(brick, 1);
            g.fillRect(c - 26, 18, 52, 44);
            g.fillRect(c - 36, 6, 72, 16);
            g.fillStyle(mortar, 1);
            g.fillRect(c - 26, 34, 52, 5);
            g.fillRect(c - 26, 50, 52, 5);
            // Arched furnace body: brick courses either side of
            // the firebox mouth.
            g.fillStyle(brick, 1);
            g.fillEllipse(c, 66, 176, 56);
            g.fillRect(c - 88, 62, 176, 108);
            g.fillStyle(mortar, 1);
            for (const y of [84, 106, 128, 150]) {
                g.fillRect(c - 88, y, 176, 5);
            }
            for (let i = -3; i <= 3; i++) {
                if (i === 0) continue;
                g.fillRect(c + i * 24 - 2, 66, 5, 100);
            }
            // Firebox mouth: dark arch, ember glow inside.
            g.fillStyle(0x1c0a00, 1);
            g.fillEllipse(c, 118, 104, 92);
            g.fillRect(c - 52, 112, 104, 58);
            g.fillStyle(open ? 0xfbbf24 : 0xea580c, open ? 0.95 : 0.75);
            g.fillEllipse(c, 138, 84, 60);
            // Grate bars across the mouth — swung aside (drawn
            // at the edges) when the heart is exposed.
            g.fillStyle(0x292524, 1);
            if (open) {
                g.fillRect(c - 62, 84, 10, 84);
                g.fillRect(c + 52, 84, 10, 84);
            } else {
                for (let i = -2; i <= 2; i++) {
                    g.fillRect(c + i * 20 - 4, 80, 8, 88);
                }
                g.fillRect(c - 52, 120, 104, 8);
            }
            // The heart behind the grate: sealed ember-red,
            // cracked gold when it overheats and vents.
            g.fillStyle(open ? 0xfbbf24 : 0xdc2626, 1);
            g.fillCircle(c - 15, c + 26, open ? 19 : 14);
            g.fillCircle(c + 15, c + 26, open ? 19 : 14);
            g.fillTriangle(c - 30, c + 32, c + 30, c + 32,
                c, c + (open ? 72 : 62));
            g.fillStyle(0xffffff, 1).fillCircle(c - 10, c + 20, 5);
            if (open) {
                g.lineStyle(4, 0x7c2d12, 1);
                g.lineBetween(c - 6, c + 14, c + 4, c + 36);
                g.lineBetween(c + 4, c + 36, c - 4, c + 56);
            }
            // Side pipes + pressure gauge: the venting, in
            // silhouette.
            for (const s of [-1, 1]) {
                g.lineStyle(9, 0x78716c, 1);
                g.lineBetween(c + s * 84, 96, c + s * 84, 158);
                g.fillStyle(open ? 0xfbbf24 : 0xf97316, 1)
                    .fillCircle(c + s * 84, 164, 8);
            }
            g.fillStyle(0xf8fafc, 1).fillCircle(c + 58, 52, 13);
            g.lineStyle(4, 0xdc2626, 1)
                .lineBetween(c + 58, 52, c + 66, 44);
            // Ash bed the furnace stands in.
            g.fillStyle(0x292524, 1).fillRect(c - 88, 168, 176, 12);
            g.fillStyle(0xf97316, 0.8);
            for (let i = -3; i <= 3; i++) {
                g.fillCircle(c + i * 24, 174, 4);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('furnaceheart', false);
        make('furnaceheartOpen', true);
    }

    constructor(scene, x, y, health = Boss28.MAX_HEALTH) {
        Boss28.ensureTextures(scene);
        super(scene, x, y, 'furnaceheart', health);
        this.name = 'boss28';
        this.bossBarLabel = 'THE FURNACE HEART';
        this.arenaWallColor = Boss28.COLOR;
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
        this.detached = [];
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss28.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('furnaceheart');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss28.BODY, Boss28.BODY);
        this.body.setOffset((Boss28.FRAME - Boss28.BODY) / 2,
            (Boss28.FRAME - Boss28.BODY) / 2);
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
        this.detached = [];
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
        this.tryBossIntro('THE FURNACE HEART',
            'MIND THE VENTS.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            // Guest hit-window cue: the host's float text is
            // local to the host, so mirror it on the shieldDown
            // rising edge.
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'HEART EXPOSED — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'furnaceheartOpen' : 'furnaceheart');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.beginTele(this.scene.time.now);
        }
        // Detached embers first, never gated on stun or mode:
        // a launched glob lands and splashes exactly as its
        // ring promised, even through the descent.
        if (this.awake) this.tickDetached(this.scene.time.now);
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
        this.setTint(this.phase === 2 ? 0xfdba74 : 0xfde68a);
    }

    locoAnims() { }

    slotX(frac) {
        return this.arenaLeft
            + (this.arenaRight - this.arenaLeft) * frac;
    }

    // Volley layout per phase; odd volleys mirror the slots
    // so the safe floor is never memorised in one place.
    // Vent fractions and ember landing fractions interleave
    // but never coincide, and the gaps between columns are
    // always wider than a splash diameter.
    pattern(n) {
        const mirror = n % 2 === 1;
        const fx = (f) => this.slotX(mirror ? 1 - f : f);
        const vents = this.phase === 1 ? [0.30, 0.70]
            : this.phase === 2 ? [0.22, 0.34, 0.66, 0.78]
            : [0.18, 0.38, 0.62, 0.82];
        const embers = this.phase === 1 ? [0.14, 0.86]
            : this.phase === 2 ? [0.10, 0.50, 0.90]
            : [0.08, 0.50, 0.72, 0.92];
        return {
            vents: vents.map((f) => ({ x: fx(f) })),
            embers: embers.map((f) => fx(f)),
        };
    }

    ringY() { return this.groundTop - Boss28.SPLASH_R + 20; }

    // Launch this volley's embers detached: each glob arcs
    // from the furnace to its landing ring over FLIGHT_MS,
    // staggered so the rain reads one ring at a time. The
    // ring is drawn from launch — the full flight is the
    // telegraph.
    launchEmbers(now, landXs) {
        const stagger = this.phase === 3 ? 170 : 250;
        landXs.forEach((landX, i) => {
            this.detached.push({
                x0: this.x, y0: this.y + 30,
                landX, ringY: this.ringY(),
                launchAt: now + i * stagger,
                state: 'wait', x: this.x, y: this.y + 30,
            });
        });
    }

    // Detached ember clock: wait -> flight (parabola, apex
    // above both endpoints) -> splash -> gone. Judges the
    // local player on glob and splash contact; drawing is
    // drawDetached, from the same positions.
    tickDetached(now) {
        for (const e of this.detached) {
            if (e.state === 'wait' && now >= e.launchAt) {
                e.state = 'flight';
                e.x0 = this.x; e.y0 = this.y + 30;
                e.x = e.x0; e.y = e.y0;
                playSound(this.scene, 'energysound',
                    { detune: 300, volume: 0.25 });
            }
            if (e.state === 'flight') {
                const t = (now - e.launchAt) / Boss28.FLIGHT_MS;
                if (t >= 1) {
                    e.state = 'splash';
                    e.splashUntil = now + Boss28.SPLASH_MS;
                    e.x = e.landX; e.y = e.ringY;
                    this.scene.cameras.main.shake(90, 0.002);
                    playSound(this.scene, 'energysound',
                        { detune: -500, volume: 0.35 });
                } else {
                    e.x = e.x0 + (e.landX - e.x0) * t;
                    const base = e.y0 + (e.ringY - e.y0) * t;
                    e.y = base - Math.sin(Math.PI * t) * 190;
                }
            }
        }
        this.detached = this.detached.filter(
            (e) => e.state !== 'splash' || now < e.splashUntil);
        const p = this.player;
        for (const e of this.detached) {
            if (e.state === 'flight'
                && K.circleHitsPlayer(p, e.x, e.y, Boss28.GLOB_R)) {
                K.hurt(this, 'ember', p.x >= e.x ? 1 : -1, 6, 700, -480);
                return;
            }
            if (e.state === 'splash'
                && K.circleHitsPlayer(p, e.landX, e.ringY,
                    Boss28.SPLASH_R)) {
                K.hurt(this, 'splash', p.x >= e.landX ? 1 : -1,
                    6, 700, -480);
                return;
            }
        }
    }

    ventGeom(h) {
        const groundY = h.groundY ?? this.groundTop;
        const height = h.h ?? Boss28.VENT_H;
        return { x0: h.x - Boss28.VENT_HALF, x1: h.x + Boss28.VENT_HALF,
            y0: groundY - height, y1: groundY };
    }

    hazardPoints(hazards) {
        return hazards.flatMap((h) => {
            const v = this.ventGeom(h);
            return [
                { x: v.x0, y: v.y0 }, { x: v.x1, y: v.y0 },
                { x: v.x0, y: v.y1 }, { x: v.x1, y: v.y1 },
            ];
        });
    }

    // Vent row decode (mp-test judge contract + guest path).
    hazardFromRow(r) {
        return { x: r[0], groundY: r[1], h: r[2] };
    }
    judgeHazards(hazards) {
        const p = this.player;
        for (const h of hazards) {
            const v = this.ventGeom(h);
            if (K.rectHitsPlayer(p, v.x0, v.y0, v.x1, v.y1)) {
                const dir = p.x >= h.x ? 1 : -1;
                K.hurt(this, 'vent', dir, 7, 900, -540);
                return;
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
            this.lastHazardCentre = { x: hazards[0].x,
                y: hazards[0].groundY ?? this.groundTop };
        }
        for (const h of hazards) {
            const { x0, x1, y0, y1 } = this.ventGeom(h);
            if (telegraph) {
                // Ghost column + dashed edges: the exact
                // column that will erupt, vent mouth marked
                // on the floor.
                g.fillStyle(Boss28.COLOR, 0.13)
                    .fillRect(x0, y0, x1 - x0, y1 - y0);
                g.lineStyle(4, Boss28.COLOR, 0.95);
                for (const x of [x0, x1]) {
                    for (let y = y0; y < y1 - 24; y += 48) {
                        g.lineBetween(x, y, x, y + 28);
                    }
                }
                for (let x = x0; x < x1 - 24; x += 48) {
                    g.lineBetween(x, y0, x + 28, y0);
                }
                // Rising-heat chevrons inside the column.
                g.fillStyle(Boss28.COLOR, 0.55);
                for (const y of [y1 - 70, y1 - 170, y1 - 270]) {
                    g.fillTriangle(h.x - 16, y + 14, h.x + 16, y + 14,
                        h.x, y - 12);
                }
            } else {
                g.fillStyle(0xfdba74, 0.5)
                    .fillRect(x0, y0, x1 - x0, y1 - y0);
                g.lineStyle(5, 0xffffff, 0.95);
                g.lineBetween(x0, y0, x0, y1);
                g.lineBetween(x1, y0, x1, y1);
                g.lineBetween(x0, y0, x1, y0);
                // Eruption teeth along the column top.
                g.fillStyle(0xfff7ed, 0.9);
                for (let x = x0 + 14; x < x1 - 6; x += 30) {
                    g.fillTriangle(x - 9, y0, x + 9, y0, x, y0 - 20);
                }
            }
            // Vent mouth on the floor, both states.
            g.fillStyle(0x292524, 1)
                .fillRect(x0 - 6, y1 - 10, x1 - x0 + 12, 10);
            g.fillStyle(Boss28.COLOR, telegraph ? 0.8 : 1);
            for (let x = x0 + 10; x < x1 - 4; x += 22) {
                g.fillRect(x, y1 - 8, 10, 5);
            }
        }
    }

    // Detached embers, appended over the vent draw: landing
    // ring (dashed circle = the exact splash), the glob in
    // flight, the splash itself. Guest rows rebuild the same
    // three shapes, so host and guest draw identically.
    drawDetached(list) {
        if (!this.hazG?.active) {
            this.hazG = this.scene.add.graphics().setDepth(846);
        }
        const g = this.hazG;
        for (const e of list) {
            if (e.state === 'flight' || e.state === 'ring') {
                // Landing ring: dashed circle, exactly the
                // splash circle that ignites on landing.
                g.fillStyle(Boss28.COLOR, 0.13)
                    .fillCircle(e.landX, e.ringY, Boss28.SPLASH_R);
                g.lineStyle(4, Boss28.COLOR, 0.95);
                for (let a = 0; a < 360; a += 24) {
                    const r0 = a * Math.PI / 180;
                    const r1 = (a + 14) * Math.PI / 180;
                    g.lineBetween(
                        e.landX + Math.cos(r0) * Boss28.SPLASH_R,
                        e.ringY + Math.sin(r0) * Boss28.SPLASH_R,
                        e.landX + Math.cos(r1) * Boss28.SPLASH_R,
                        e.ringY + Math.sin(r1) * Boss28.SPLASH_R);
                }
                g.fillStyle(0xffffff, 0.9);
                g.fillTriangle(e.landX - 14, e.ringY - Boss28.SPLASH_R - 26,
                    e.landX + 14, e.ringY - Boss28.SPLASH_R - 26,
                    e.landX, e.ringY - Boss28.SPLASH_R - 6);
            }
            if (e.state === 'flight' || e.state === 'glob') {
                g.fillStyle(0xfdba74, 0.55)
                    .fillCircle(e.x, e.y, Boss28.GLOB_R);
                g.fillStyle(0xfff7ed, 0.95)
                    .fillCircle(e.x, e.y, Boss28.GLOB_R * 0.55);
                g.lineStyle(3, Boss28.COLOR, 0.95)
                    .strokeCircle(e.x, e.y, Boss28.GLOB_R);
            }
            if (e.state === 'splash') {
                g.fillStyle(0xfdba74, 0.55)
                    .fillCircle(e.landX, e.ringY, Boss28.SPLASH_R);
                g.lineStyle(5, 0xffffff, 0.95)
                    .strokeCircle(e.landX, e.ringY, Boss28.SPLASH_R);
                g.fillStyle(0xfff7ed, 0.9);
                for (let a = 0; a < 360; a += 45) {
                    const r = a * Math.PI / 180;
                    g.fillTriangle(
                        e.landX + Math.cos(r) * (Boss28.SPLASH_R - 8),
                        e.ringY + Math.sin(r) * (Boss28.SPLASH_R - 8),
                        e.landX + Math.cos(r + 0.3) * (Boss28.SPLASH_R - 8),
                        e.ringY + Math.sin(r + 0.3) * (Boss28.SPLASH_R - 8),
                        e.landX + Math.cos(r + 0.15) * (Boss28.SPLASH_R + 16),
                        e.ringY + Math.sin(r + 0.15) * (Boss28.SPLASH_R + 16));
                }
            }
        }
    }

    // One redraw for host frame: vents (tele or live by mode)
    // plus detached embers. Edge strips cover both.
    drawAll(telegraph) {
        const vents = (this.mode === 'tele' || this.mode === 'live')
            ? this.hazards : [];
        const pts = this.hazardPoints(vents)
            .concat(this.detached
                .filter((e) => e.state !== 'wait')
                .map((e) => ({ x: e.landX, y: e.ringY })));
        this.drawEdgeIndicators(pts, telegraph);
        if (this.hazG?.active) this.hazG.clear();
        this.drawHazards(vents, telegraph, true);
        this.drawDetached(this.detached.filter(
            (e) => e.state !== 'wait'));
    }

    // Rows by kind (see header): third field 52 glob,
    // 132 ring/splash, >= 256 vent column height.
    validRow(c) {
        return (c[2] === Boss28.GLOB_R * 2
            || c[2] === Boss28.SPLASH_R * 2
            || (c[2] >= 256 && c[2] <= 640))
            && (c[3] === 0 || c[3] === 1);
    }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800,
            (this.phase === 3 ? 950 : 1100) * this.rateMult);
    }

    beginTele(now) {
        this.cycle++;
        const layout = this.pattern(this.volley);
        this.hazards = layout.vents;
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle });
        this.launchEmbers(now, layout.embers);
        playSound(this.scene, 'energysound', { detune: 700, volume: 0.3 });
        K.floatText(this, 'MIND THE VENTS', '#fdba74', -130);
    }

    beginDescend() {
        this.mode = 'descend';
        // Window cue starts at the sink, not the open: the
        // descent is the travel time a corner-camper needs to
        // reach the core before the short open clock starts.
        // Detached embers keep ticking through the descent —
        // they were telegraphed at launch.
        K.floatText(this, 'FURNACE VENTS — GET CLOSE', '#fde68a', -130);
    }

    tickAI() {
        const now = this.scene.time.now;
        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.centreY(), 240);
            this.drawAll(true);
            if (now > this.roarUntil) { this.volley = 0; this.beginTele(now); }
            return;
        }
        if (this.mode === 'tele') {
            K.driftTo(this, this.centreX(), this.centreY(), 200);
            this.drawAll(true);
            if (now >= this.modeUntil) {
                this.mode = 'live';
                this.modeStart = now;
                this.modeUntil = now + Boss28.LIVE_MS;
                playSound(this.scene, 'energysound',
                    { detune: -100, volume: 0.45 });
            }
            return;
        }
        if (this.mode === 'live') {
            K.driftTo(this, this.centreX(), this.centreY(), 160);
            this.drawAll(false);
            this.judgeHazards(this.hazards);
            if (now >= this.modeUntil) {
                this.volley++;
                if (this.volley >= 3) {
                    this.volley = 0;
                    this.beginDescend();
                } else this.beginTele(now);
            }
            return;
        }
        if (this.mode === 'descend') {
            this.drawAll(true);
            K.driftTo(this, this.centreX(), this.groundTop - 92, 340);
            if (Math.hypot(this.x - this.centreX(),
                this.y - (this.groundTop - 92)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2400
                    : this.phase === 2 ? 2100 : 1800;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('furnaceheartOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'HEART EXPOSED — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            this.drawAll(true);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('furnaceheart');
                this.restoreTint();
            }
            return;
        }
        if (this.mode === 'winch') {
            this.drawAll(true);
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
        const R = Boss28.BAND_R;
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
        const chev = telegraph ? 0x431407 : 0xffffff;
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(Boss28.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss28.COLOR, stripAlpha)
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
            g.fillStyle(Boss28.COLOR, stripAlpha)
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
    // Rows by kind: vent [ventX, groundTop, VENT_H, state],
    // landing ring [landX, ringY, 132, 0], glob [globX,
    // globY, 52, 1], splash [landX, ringY, 132, 1]. Column
    // and ring geometry are explicit, so a guest never
    // derives them from the puppet sprite. Detached embers
    // keep riding rows through descend/open until they land.
    netConstructs() {
        const rows = [];
        if (this.mode === 'tele' || this.mode === 'live') {
            const state = this.mode === 'tele' ? 0 : 1;
            for (const h of this.hazards) {
                rows.push([Math.round(h.x), Math.round(this.groundTop),
                    Boss28.VENT_H, state]);
            }
        }
        for (const e of this.detached) {
            if (e.state === 'flight') {
                rows.push([Math.round(e.landX), Math.round(e.ringY),
                    Boss28.SPLASH_R * 2, 0]);
                rows.push([Math.round(e.x), Math.round(e.y),
                    Boss28.GLOB_R * 2, 1]);
            } else if (e.state === 'splash') {
                rows.push([Math.round(e.landX), Math.round(e.ringY),
                    Boss28.SPLASH_R * 2, 1]);
            }
        }
        return rows.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.every(Number.isFinite)
            && this.validRow(c));
        // Split expiry (K.syncRemoteRowExpiry): telegraph rows
        // (vent columns, landing rings) are constant for their
        // window and delta-synced, so they get the long expiry;
        // live rows get 800ms — glob rows move every broadcast
        // so the budget refreshes in flight, the 600ms column
        // eruption and 380ms splash fit inside it, and a
        // dropped end packet cannot leave phantom columns or
        // globs judging damage past it.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1600, 800);
    }

    tickRemoteConstructs() {
        const rows = K.liveRemoteRows(this);
        const ventTele = rows.tele.filter((r) => r[2] >= 256)
            .map((r) => ({ x: r[0], groundY: r[1], h: r[2] }));
        const ventLive = rows.live.filter((r) => r[2] >= 256)
            .map((r) => ({ x: r[0], groundY: r[1], h: r[2] }));
        const detached = [];
        for (const r of rows.tele) {
            if (r[2] === Boss28.SPLASH_R * 2) {
                detached.push({ state: 'ring', landX: r[0], ringY: r[1] });
            }
        }
        for (const r of rows.live) {
            if (r[2] === Boss28.GLOB_R * 2) {
                detached.push({ state: 'flight', x: r[0], y: r[1],
                    landX: r[0], ringY: r[1] });
            } else if (r[2] === Boss28.SPLASH_R * 2) {
                detached.push({ state: 'splash', landX: r[0], ringY: r[1] });
            }
        }
        // Glob rows carry only the glob position; its landing
        // ring rides its own telegraph row, drawn above. The
        // placeholder landX/ringY on glob entries is never
        // drawn (drawDetached draws rings for 'ring' entries
        // and the glob for 'flight' entries separately) — but
        // a 'flight' entry would double-draw a ring at the
        // glob, so strip that by marking it glob-only.
        for (const e of detached) {
            if (e.state === 'flight') e.state = 'glob';
        }
        if (!ventTele.length && !ventLive.length && !detached.length) {
            this.clearHazards();
            return;
        }
        const pts = this.hazardPoints(ventLive.concat(ventTele))
            .concat(detached.map((e) => ({ x: e.landX, y: e.ringY })));
        this.drawEdgeIndicators(pts, !ventLive.length);
        if (this.hazG?.active) this.hazG.clear();
        if (ventLive.length) this.drawHazards(ventLive, false, true);
        if (ventTele.length) this.drawHazards(ventTele, true, true);
        this.drawDetached(detached);
        if (ventLive.length) this.judgeHazards(ventLive);
        const p = this.player;
        for (const e of detached) {
            if (e.state === 'glob'
                && K.circleHitsPlayer(p, e.x, e.y, Boss28.GLOB_R)) {
                K.hurt(this, 'ember', p.x >= e.x ? 1 : -1, 6, 700, -480);
                return;
            }
            if (e.state === 'splash'
                && K.circleHitsPlayer(p, e.landX, e.ringY,
                    Boss28.SPLASH_R)) {
                K.hurt(this, 'splash', p.x >= e.landX ? 1 : -1,
                    6, 700, -480);
                return;
            }
        }
    }
    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, Boss28.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss28.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                // The roar cuts the open window short: drop
                // shieldDown NOW rather than at the next
                // preUpdate, so a broadcast in between cannot
                // tell guests the core is still open. Detached
                // embers keep ticking through the roar.
                this.shieldDown = false;
                this.setTexture('furnaceheart');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE FURNACE ROARS', '#fde68a', -130);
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
        this.detached = [];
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
        this.detached = [];
        this.clearConstructs();
        // No relic for this boss (flagged, Clockwright
        // precedent): payBossBounty grants by flag and
        // boss28RewardPaid has no relic entry, so an
        // editor/community kill pays bounty + loot only. Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            'boss28RewardPaid', 1200);
        this.dropFirstKillLoot('boss28LootDropped',
            'furnaceheart-1', 'furnaceheart-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss28(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.detached = [];
        this.clearConstructs();
        this.hazG?.destroy();
        this.hazG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
