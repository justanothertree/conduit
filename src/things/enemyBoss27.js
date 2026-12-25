import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE CAROUSELLE — Boss Arena / editor boss (boss27). No
// world of its own (provisional placement, flagged): it joins
// the Boss Arena roster and the editor palette, and grants NO
// relic — arena kills pay nothing anyway (BossArena policy)
// and an editor/community-map kill pays the usual one-time
// bounty + loot with no relic attached (Clockwright precedent).
//
// A fairground carousel hung in a tall arena, calliope core
// at its hub. One readable verb, Sniper-style:
//
//  * RIDE THE GAP — a ring of carousel segments (horses on a
//    band) telegraphs dashed around her for ~1.15s, with one
//    clear GAP marked by white posts, then goes live: the
//    ring rotates (the gap rides around with it) while it
//    breathes — expanding out toward the floor and walls,
//    then contracting back in. Stand in the gap, duck inside
//    the ring, or stay outside its reach in a corner; do not
//    be where a segment sweeps. The drawn segments are the
//    hit segments, exactly (sampled circles along the arc,
//    drawn and judged identically) — no invisible damage, no
//    projectiles. Rotation direction is chevron-marked in
//    the gap during the telegraph.
//  * CALLIOPE OPEN — after three rides the carousel stops,
//    sinks to the floor and the calliope core cracks open
//    gold, shield down: the only time it takes damage. Then
//    it rises and the music starts again.
//
// Phases (HP 600, provisional): P1 one ring; P2 a second,
// inner ring counter-rotating with its own gap (its breath
// runs opposite the outer ring's); P3 both rings faster and
// the breath contracts twice per ride. No contact damage —
// the rings are the whole fight. Nothing here touches player
// movement. Ring kinematics tick detached from the AI mode
// machine (tickDetached, called before tickAI and never
// gated on stun), so a ride already turning keeps turning
// exactly as telegraphed.
//
// Multiplayer: host-authoritative. Each ring rides TWO
// constructs rows: an angle row [centreX, centreY,
// 32 + gapDeg, state] and a radius row [centreX + dir,
// centreY, 262 + radius, state] — the third-field ranges
// (32..391 angle, 402..592 radius) tell the kinds apart and
// the radius row's cx offset carries the rotation direction
// for the telegraph chevrons. State 0 telegraph, 1 live.
// Host angle/radius are quantised to whole degrees/pixels,
// so guests rebuild the identical ring, draw it and judge
// their own player; the open window rides shieldDown. Guest
// expiry is split by row state (K.syncRemoteRowExpiry):
// telegraph rows 1650ms (constant window, delta-synced
// once), live rows a 500ms refresh-gap budget — live rows
// move every broadcast, so a dropped end packet cannot
// leave a frozen phantom ring judging damage.
export default class Boss27 extends BaseEnemy {
    static MAX_HEALTH = 600;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0x2dd4bf;   // carousel teal — rings, walls
    static BAND_R = 42;
    static GAP_HALF_DEG = 34;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss27.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const teal = open ? 0x0f766e : 0x115e59;
            const trim = open ? 0xfbbf24 : 0x2dd4bf;
            // Striped canopy cone with a finial ball.
            g.fillStyle(teal, 1);
            g.fillTriangle(c - 88, 62, c + 88, 62, c, 8);
            g.fillStyle(0xf8fafc, 1);
            for (const s of [-1, 1]) {
                g.fillTriangle(c + s * 30, 62, c + s * 58, 62,
                    c + s * 16, 26);
            }
            g.fillStyle(trim, 1).fillCircle(c, 10, 9);
            g.fillRect(c - 92, 58, 184, 12);
            // Scalloped valance under the canopy rim.
            g.fillStyle(trim, 1);
            for (let i = -4; i <= 4; i++) {
                g.fillCircle(c + i * 20, 72, 10);
            }
            // Centre pole + calliope pipes either side.
            g.fillStyle(0x78716c, 1).fillRect(c - 6, 70, 12, 96);
            for (const s of [-1, 1]) {
                for (let i = 0; i < 3; i++) {
                    const x = c + s * (34 + i * 16);
                    g.fillStyle(i === 1 ? trim : 0xa8a29e, 1);
                    g.fillRect(x - 5, 84 + i * 8, 10, 62 - i * 8);
                    g.fillCircle(x, 84 + i * 8, 6);
                }
            }
            // Two horses on their poles, flanking the hub:
            // body, neck/head, legs — the verb in silhouette.
            for (const s of [-1, 1]) {
                const hx = c + s * 66, hy = 128;
                g.lineStyle(4, 0xa8a29e, 1)
                    .lineBetween(hx, 74, hx, 168);
                g.fillStyle(open ? 0xfde68a : 0xf0fdfa, 1);
                g.fillEllipse(hx, hy, 44, 24);
                g.fillTriangle(hx + s * 14, hy - 8,
                    hx + s * 30, hy - 26, hx + s * 34, hy - 8);
                g.fillRect(hx - 16, hy + 8, 7, 20);
                g.fillRect(hx + 10, hy + 8, 7, 20);
                g.fillStyle(trim, 1)
                    .fillRect(hx - 10, hy - 14, 20, 10);
            }
            // Calliope core at the hub: sealed teal, cracked
            // gold when the carousel stops.
            g.fillStyle(open ? 0xfbbf24 : 0x14b8a6, 1)
                .fillCircle(c, c + 22, open ? 25 : 17);
            g.fillStyle(0xffffff, 1).fillCircle(c - 6, c + 15, 5);
            g.fillStyle(0x042f2e, 1).fillCircle(c, c + 22, 6);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 40, 92, c - 16, 128);
                g.lineBetween(c + 42, 96, c + 18, 132);
            }
            // Base platform the ride stands on.
            g.fillStyle(teal, 1).fillRect(c - 80, 168, 160, 12);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('carouselle', false);
        make('carouselleOpen', true);
    }

    constructor(scene, x, y, health = Boss27.MAX_HEALTH) {
        Boss27.ensureTextures(scene);
        super(scene, x, y, 'carouselle', health);
        this.name = 'boss27';
        this.bossBarLabel = 'THE CAROUSELLE';
        this.arenaWallColor = Boss27.COLOR;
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

    activate(x, y, health = Boss27.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('carouselle');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss27.BODY, Boss27.BODY);
        this.body.setOffset((Boss27.FRAME - Boss27.BODY) / 2,
            (Boss27.FRAME - Boss27.BODY) / 2);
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
        this.tryBossIntro('THE CAROUSELLE',
            'RIDE THE GAP.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            // Guest hit-window cue: the host's float text is
            // local to the host, so mirror it on the shieldDown
            // rising edge.
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'CALLIOPE OPEN — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'carouselleOpen' : 'carouselle');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.beginTele(this.scene.time.now);
        }
        // Detached ring kinematics first, never gated on
        // stun: a turning ride keeps turning as telegraphed
        // even if the boss herself is staggered.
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
        this.setTint(this.phase === 2 ? 0x99f6e4 : 0xfde68a);
    }

    locoAnims() { }

    // Ring specs per phase. Outer ring breathes 180..330
    // (contracted at telegraph, expanding first); the P2+
    // inner ring breathes 140..224 in antiphase and counter-
    // rotates. Corners stay outside the outer ring's reach
    // and the hub stays inside the inner ring's, so there is
    // always somewhere to stand besides the gaps.
    ringSpecs() {
        const outer = {
            mid: 255, amp: 75, dir: 1, anti: false,
            degPerSec: this.phase === 3 ? 70 : 50,
        };
        if (this.phase === 1) return [outer];
        return [outer, {
            mid: 182, amp: 42, dir: -1, anti: true,
            degPerSec: this.phase === 3 ? 90 : 65,
        }];
    }

    liveMs() {
        return this.phase === 1 ? 2600 : 3000;
    }

    // Build this volley's rings at their telegraph pose:
    // gap start angles step around the arena per volley so
    // the safe sector is never memorised in one place.
    pattern(n) {
        const cx = this.centreX(), cy = this.centreY();
        const start = [90, 210, 330][n % 3];
        return this.ringSpecs().map((s, i) => ({
            cx, cy, dir: s.dir, mid: s.mid, amp: s.amp,
            anti: s.anti, degPerSec: s.degPerSec,
            startDeg: (start + i * 180) % 360,
            gapDeg: (start + i * 180) % 360,
            radius: s.anti ? s.mid + s.amp : s.mid - s.amp,
        }));
    }

    // Detached kinematics: ring angle/radius as a pure
    // function of the ride clock. Telegraph pose is the
    // live pose at t=0, so the dashed ring is exactly where
    // the live ring starts. Quantised to whole degrees and
    // pixels — the same values the constructs rows carry.
    tickDetached(now) {
        if (this.mode !== 'live') return;
        const t = Math.min(1, (now - this.modeStart) / this.liveMs());
        const cycles = this.phase === 3 ? 2 : 1;
        for (const h of this.hazards) {
            const spun = h.startDeg
                + h.dir * h.degPerSec * (now - this.modeStart) / 1000;
            h.gapDeg = Math.round(((spun % 360) + 360) % 360) % 360;
            const breath = Math.cos(2 * Math.PI * cycles * t);
            h.radius = Math.round(h.anti
                ? h.mid + h.amp * breath
                : h.mid - h.amp * breath);
        }
    }

    // Sampled points along one ring's live arc (everything
    // except the gap sector): the band is the union of
    // BAND_R circles on these points, drawn and judged
    // identically.
    ringPoints(h) {
        const pts = [];
        const stepDeg = Math.max(4, 30 / h.radius * 180 / Math.PI);
        for (let a = Boss27.GAP_HALF_DEG; a <= 360 - Boss27.GAP_HALF_DEG;
            a += stepDeg) {
            const rad = (h.gapDeg + a) * Math.PI / 180;
            pts.push({
                x: h.cx + Math.cos(rad) * h.radius,
                y: h.cy + Math.sin(rad) * h.radius,
            });
        }
        return pts;
    }

    hazardPoints(hazards) {
        // Clipped to the arena for the edge strips: the ring
        // legitimately sweeps past floor/ceiling, and an
        // unclipped point would pin a strip on all ride.
        return hazards.flatMap((h) => this.ringPoints(h).filter((pt) =>
            pt.x >= this.arenaLeft - 20 && pt.x <= this.arenaRight + 20
            && pt.y >= this.ceilingY - 20 && pt.y <= this.groundTop + 20));
    }

    judgeHazards(hazards) {
        const p = this.player;
        for (const h of hazards) {
            for (const pt of this.ringPoints(h)) {
                if (K.circleHitsPlayer(p, pt.x, pt.y, Boss27.BAND_R)) {
                    const dir = p.x >= h.cx ? 1 : -1;
                    K.hurt(this, 'ring', dir, 7, 900, -540);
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
            this.lastHazardCentre = { x: hazards[0].cx, y: hazards[0].cy };
        }
        for (const h of hazards) {
            const pts = this.ringPoints(h);
            if (telegraph) {
                // Ghost band + dashed inner/outer edges: the
                // exact arc that will ignite, at the pose it
                // ignites in.
                g.fillStyle(Boss27.COLOR, 0.13);
                for (const pt of pts) g.fillCircle(pt.x, pt.y, Boss27.BAND_R);
                g.lineStyle(4, Boss27.COLOR, 0.95);
                for (const rr of [h.radius - Boss27.BAND_R,
                    h.radius + Boss27.BAND_R]) {
                    for (let a = Boss27.GAP_HALF_DEG;
                        a < 360 - Boss27.GAP_HALF_DEG; a += 12) {
                        const r0 = (h.gapDeg + a) * Math.PI / 180;
                        const r1 = (h.gapDeg + a + 7) * Math.PI / 180;
                        g.lineBetween(h.cx + Math.cos(r0) * rr,
                            h.cy + Math.sin(r0) * rr,
                            h.cx + Math.cos(r1) * rr,
                            h.cy + Math.sin(r1) * rr);
                    }
                }
            } else {
                g.fillStyle(0x5eead4, 0.5);
                for (const pt of pts) g.fillCircle(pt.x, pt.y, Boss27.BAND_R);
                g.lineStyle(5, 0xffffff, 0.9);
                for (const rr of [h.radius - Boss27.BAND_R,
                    h.radius + Boss27.BAND_R]) {
                    g.beginPath();
                    g.arc(h.cx, h.cy, rr,
                        (h.gapDeg + Boss27.GAP_HALF_DEG) * Math.PI / 180,
                        (h.gapDeg + 360 - Boss27.GAP_HALF_DEG)
                            * Math.PI / 180,
                        false);
                    g.strokePath();
                }
            }
            // Horses on the band, one per segment, inside the
            // drawn circles so they never promise safety the
            // band does not grant.
            g.fillStyle(telegraph ? Boss27.COLOR : 0xf0fdfa,
                telegraph ? 0.65 : 0.95);
            for (let a = Boss27.GAP_HALF_DEG + 18;
                a < 360 - Boss27.GAP_HALF_DEG; a += 45) {
                const rad = (h.gapDeg + a) * Math.PI / 180;
                const x = h.cx + Math.cos(rad) * h.radius;
                const y = h.cy + Math.sin(rad) * h.radius;
                g.fillEllipse(x, y, 40, 22);
                g.fillTriangle(x + 12, y - 6, x + 26, y - 22,
                    x + 28, y - 4);
            }
            // Gap posts + rotation chevrons: the opening is
            // the safe ground, marked so it reads at phone
            // size, with the direction it will ride.
            g.fillStyle(0xffffff, telegraph ? 0.9 : 1);
            for (const s of [-1, 1]) {
                const rad = (h.gapDeg + s * Boss27.GAP_HALF_DEG)
                    * Math.PI / 180;
                g.lineStyle(6, 0xffffff, telegraph ? 0.9 : 1);
                g.lineBetween(
                    h.cx + Math.cos(rad) * (h.radius - Boss27.BAND_R - 10),
                    h.cy + Math.sin(rad) * (h.radius - Boss27.BAND_R - 10),
                    h.cx + Math.cos(rad) * (h.radius + Boss27.BAND_R + 10),
                    h.cy + Math.sin(rad) * (h.radius + Boss27.BAND_R + 10));
            }
            const gr = h.gapDeg * Math.PI / 180;
            const gx = h.cx + Math.cos(gr) * h.radius;
            const gy = h.cy + Math.sin(gr) * h.radius;
            // Tangent in the rotation direction.
            const tx = -Math.sin(gr) * h.dir, ty = Math.cos(gr) * h.dir;
            const nx = Math.cos(gr), ny = Math.sin(gr);
            g.fillTriangle(gx + tx * 20, gy + ty * 20,
                gx - tx * 10 + nx * 14, gy - ty * 10 + ny * 14,
                gx - tx * 10 - nx * 14, gy - ty * 10 - ny * 14);
        }
    }

    // Two rows per ring (see header): angle row third field
    // 32..391, radius row 402..592, radius row cx offset by
    // the rotation direction.
    rowsFor(h, state) {
        return [
            [Math.round(h.cx), Math.round(h.cy), 32 + h.gapDeg, state],
            [Math.round(h.cx) + h.dir, Math.round(h.cy),
                262 + h.radius, state],
        ];
    }
    validRow(c) {
        return ((c[2] >= 32 && c[2] <= 391)
            || (c[2] >= 402 && c[2] <= 592))
            && (c[3] === 0 || c[3] === 1);
    }
    // Single-row decode for the mp-test judge contract: an
    // angle row alone rebuilds a ring at mid radius (the live
    // guest path pairs angle+radius rows in hazardsFromRows).
    hazardFromRow(r) {
        return { cx: r[0], cy: r[1], gapDeg: r[2] - 32,
            radius: 240, dir: 1 };
    }
    hazardsFromRows(rows) {
        const angles = rows.filter((r) => r[2] <= 391);
        const radii = rows.filter((r) => r[2] >= 402);
        const out = [];
        for (let i = 0; i < Math.min(angles.length, radii.length); i++) {
            out.push({
                cx: angles[i][0], cy: angles[i][1],
                gapDeg: angles[i][2] - 32,
                radius: radii[i][2] - 262,
                dir: radii[i][0] >= angles[i][0] ? 1 : -1,
            });
        }
        return out;
    }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800,
            (this.phase === 3 ? 980 : 1150) * this.rateMult);
    }

    beginTele(now) {
        this.cycle++;
        this.hazards = this.pattern(this.volley);
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle });
        playSound(this.scene, 'energysound', { detune: 700, volume: 0.3 });
        K.floatText(this, 'RIDE THE GAP', '#5eead4', -130);
    }

    beginDescend() {
        this.clearHazards();
        this.mode = 'descend';
        // Window cue starts at the sink, not the open: the
        // descent is the travel time a corner-camper needs to
        // reach the core before the short open clock starts.
        K.floatText(this, 'CAROUSEL STOPS — GET CLOSE', '#fde68a', -130);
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
                this.modeUntil = now + this.liveMs();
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
                this.setTexture('carouselleOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'CALLIOPE OPEN — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('carouselle');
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
        const R = Boss27.BAND_R;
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
        const chev = telegraph ? 0x042f2e : 0xffffff;
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(Boss27.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss27.COLOR, stripAlpha)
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
            g.fillStyle(Boss27.COLOR, stripAlpha)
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
    // Two rows per ring: [centreX, centreY, 32 + gapDeg,
    // state] and [centreX + dir, centreY, 262 + radius,
    // state], state 0 telegraph, 1 live. Centre, gap and
    // radius are explicit, so a guest never centres a ring
    // on the puppet sprite.
    netConstructs() {
        if (this.mode !== 'tele' && this.mode !== 'live') return [];
        const state = this.mode === 'tele' ? 0 : 1;
        return this.hazards.flatMap((h) => this.rowsFor(h, state));
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.every(Number.isFinite)
            && this.validRow(c));
        // Split expiry (K.syncRemoteRowExpiry): telegraph rows
        // are constant for the tele window and delta-synced
        // once, so they get the long expiry; live rows move
        // every broadcast (rotating/breathing ring), so their
        // expiry is a 500ms refresh-gap budget, not the ride
        // length — a dropped end packet cannot leave a frozen
        // phantom ring judging damage.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1650, 500);
    }

    tickRemoteConstructs() {
        const rows = K.liveRemoteRows(this);
        const tele = this.hazardsFromRows(rows.tele);
        const live = this.hazardsFromRows(rows.live);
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
        if (!open) { K.guardSpark(this, Boss27.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss27.phaseFor(this.health / this.maxHealth);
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
                this.setTexture('carouselle');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE MUSIC SPEEDS UP', '#fde68a', -130);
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
        // boss27RewardPaid has no relic entry, so an
        // editor/community kill pays bounty + loot only. Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            'boss27RewardPaid', 1150);
        this.dropFirstKillLoot('boss27LootDropped',
            'carouselle-1', 'carouselle-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss27(this.homeX, this.homeY));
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
