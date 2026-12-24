import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE GLASSWRIGHT — Boss Arena / editor boss (boss19). No world
// of its own (provisional placement, flagged): it joins the Boss
// Arena roster as the seventh practice/rush boss and the editor
// palette, and grants NO relic — arena kills pay nothing anyway
// (BossArena policy) and an editor/community-map kill pays the
// usual one-time bounty + loot with no relic attached.
//
// A glass kiln hung in a tall arena, blowing great rings of
// molten glass. One readable verb, Sniper-style:
//
//  * RING — one (later two) dashed elliptical ring bands show
//    around the arena centre for ~1.1s (the telegraph: dashed
//    inner + outer edges, ghost fill between), then the band
//    goes solid for 0.6s: touching the band hurts. Be INSIDE
//    the ring or OUTSIDE it — the patterns rotate low ring
//    (stay on the floor, don't climb), wide ring (floor centre
//    is swept, corners are safe) and mid ring, so the safe
//    ground keeps moving. The drawn band is the hit band
//    (sampled circles along the ellipse, exactly as drawn) —
//    no invisible damage, no projectiles.
//  * KILN OPEN — after three volleys the kiln sinks to the
//    floor and the glass core cracks open gold, shield down:
//    the only time it takes damage. Then it rises again.
//
// Phases (HP 520, provisional): P1 one ring per volley, P2 two
// rings, P3 two rings with a shorter telegraph. No contact
// damage — the rings are the whole fight. Nothing here touches
// player movement.
//
// Multiplayer: host-authoritative. Each ring rides one
// constructs row [centreX, centreY, round(R * 512), state]:
// state 0 telegraph, state 1 live, R the ring's normalised
// ellipse radius (the row centre is explicit, so a guest never
// centres the telegraph on the puppet sprite). Guests rebuild
// the same ellipse from their own arena bounds, draw the same
// bands and judge their own player; the open window rides
// shieldDown. Guest expiry is split by row state
// (K.syncRemoteRowExpiry): telegraph rows 1600ms, live rows
// live duration + 200ms from first sight, so a dropped end
// packet cannot leave phantom rings judging damage.
export default class Boss19 extends BaseEnemy {
    static MAX_HEALTH = 520;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0x34d399;   // emerald glass — rings, walls
    static BAND_R = 58;        // hit/drawn half-width of a ring band
    static LIVE_MS = 600;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss19.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const brick = open ? 0x7c2d12 : 0x44403c;
            const glass = open ? 0xfbbf24 : 0x34d399;
            // Kiln dome: arched body, chimney, banded courses.
            g.fillStyle(brick, 1);
            g.fillEllipse(c, c + 18, 150, 148);
            g.fillRect(c - 75, c + 18, 150, 62);
            g.fillRect(c - 18, 6, 36, 44);
            g.fillStyle(0x292524, 1).fillRect(c - 24, 0, 48, 12);
            g.lineStyle(4, 0x1c1917, 0.8);
            for (const dy of [-28, 2, 32, 58]) {
                g.lineBetween(c - 72, c + dy, c + 72, c + dy);
            }
            // Halo ring of blown glass around the dome.
            g.lineStyle(6, glass, open ? 1 : 0.8)
                .strokeEllipse(c, c + 6, 176, 120);
            g.fillStyle(0xecfdf5, 0.95);
            for (const a of [0.3, 2.2, 4.1]) {
                g.fillCircle(c + Math.cos(a) * 88,
                    c + 6 + Math.sin(a) * 60, 7);
            }
            // Kiln mouth + glass core: sealed emerald, cracked
            // gold when open.
            g.fillStyle(0x1c1917, 1).fillEllipse(c, c + 26, 92, 84);
            g.fillStyle(glass, 1).fillCircle(c, c + 26, 26);
            g.fillStyle(0xffffff, 1).fillCircle(c - 8, c + 18, 6);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 22, c - 2, c - 6, c + 30);
                g.lineBetween(c + 24, c + 2, c + 8, c + 42);
                g.lineBetween(c - 30, c + 44, c - 4, c + 56);
            }
            // Hanging chains.
            g.lineStyle(5, 0x64748b, 1);
            g.lineBetween(c - 62, 0, c - 62, 34);
            g.lineBetween(c + 62, 0, c + 62, 34);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('glasswright', false);
        make('glasswrightOpen', true);
    }

    constructor(scene, x, y, health = Boss19.MAX_HEALTH) {
        Boss19.ensureTextures(scene);
        super(scene, x, y, 'glasswright', health);
        this.name = 'boss19';
        this.bossBarLabel = 'THE GLASSWRIGHT';
        this.arenaWallColor = Boss19.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|tele|live|descend|open|winch|roar
        this.shieldDown = false;
        this.awake = false;
        this.cycle = 0;
        this.volley = 0;
        this.rings = [];    // normalised ellipse radii, e.g. [0.58]
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss19.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('glasswright');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss19.BODY, Boss19.BODY);
        this.body.setOffset((Boss19.FRAME - Boss19.BODY) / 2,
            (Boss19.FRAME - Boss19.BODY) / 2);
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
        this.rings = [];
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
    ringRX() { return Math.max(160, (this.arenaRight - this.arenaLeft) / 2 - 70); }
    ringRY() { return Math.max(160, (this.groundTop - this.ceilingY) / 2 - 60); }

    // Ring radii for volley n, normalised to the arena ellipse.
    // Every pattern leaves the floor mostly safe: the low ring
    // never reaches the floor (don't climb), the wide ring
    // sweeps floor centre (corners safe), the mid ring clips
    // the floor centre (step aside). P2/P3 blow a second ring
    // well clear of the first, so inside / between / outside
    // are all real places to stand.
    pattern(n) {
        // P1 mid ring is 0.86, not 0.82 (provisional): at 0.82
        // the band bottom clipped a floor-standing player's
        // head by only ~5px in the Boss Arena geometry — a hit
        // the ghost band barely showed. 0.86 clips ~25px, so
        // "step aside" reads off the telegraph.
        const sets = this.phase === 1
            ? [[0.58], [0.98], [0.86]]
            : [[0.58, 0.98], [0.7, 1.06], [0.5, 0.86]];
        return [...sets[n % sets.length]];
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE GLASSWRIGHT',
            'MIND THE RING.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            // Guest hit-window cue: the host's float text is
            // local to the host, so mirror it on the shieldDown
            // rising edge (the gold open sprite alone is easy to
            // miss at phone size while dodging rings).
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'KILN OPEN — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown ? 'glasswrightOpen' : 'glasswright');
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
        this.setTint(this.phase === 2 ? 0xa7f3d0 : 0xfde68a);
    }

    locoAnims() { }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800, (this.phase === 3 ? 950 : 1100) * this.rateMult);
    }

    beginTele(now) {
        this.cycle++;
        this.rings = this.pattern(this.volley);
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle, rings: this.rings });
        playSound(this.scene, 'energysound', { detune: 700, volume: 0.3 });
        K.floatText(this, 'MIND THE RING', '#6ee7b7', -130);
    }

    tickAI() {
        const now = this.scene.time.now;
        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.centreY(), 240);
            this.clearRings();
            if (now > this.roarUntil) { this.volley = 0; this.beginTele(now); }
            return;
        }
        if (this.mode === 'tele') {
            K.driftTo(this, this.centreX(), this.centreY(), 200);
            this.drawRings(this.rings, true);
            if (now >= this.modeUntil) {
                this.mode = 'live';
                this.modeStart = now;
                this.modeUntil = now + Boss19.LIVE_MS;
                playSound(this.scene, 'energysound', { detune: -100, volume: 0.45 });
            }
            return;
        }
        if (this.mode === 'live') {
            K.driftTo(this, this.centreX(), this.centreY(), 160);
            this.drawRings(this.rings, false);
            this.judgeRings(this.rings);
            if (now >= this.modeUntil) {
                this.clearRings();
                this.volley++;
                if (this.volley >= 3) {
                    this.volley = 0;
                    this.mode = 'descend';
                    // Window cue starts at the sink, not the
                    // open: the descent is the travel time a
                    // corner-camper needs to reach the core
                    // before the short open clock starts.
                    K.floatText(this, 'KILN SINKING — GET CLOSE',
                        '#fde68a', -130);
                }
                else this.beginTele(now);
            }
            return;
        }
        if (this.mode === 'descend') {
            this.clearRings();
            K.driftTo(this, this.centreX(), this.groundTop - 92, 340);
            if (Math.hypot(this.x - this.centreX(),
                this.y - (this.groundTop - 92)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2400
                    : this.phase === 2 ? 2100 : 1800;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('glasswrightOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'KILN OPEN — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('glasswright');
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

    // Points on a ring ellipse (centre cx,cy, normalised radius
    // R): the band is the union of BAND_R circles on these
    // points, drawn and judged identically.
    ringPoints(cx, cy, R) {
        return this.ellipsePoints(cx, cy,
            this.ringRX() * R, this.ringRY() * R);
    }

    ellipsePoints(cx, cy, rx, ry) {
        const SEG = 72;
        const out = [];
        for (let i = 0; i < SEG; i++) {
            const a = i / SEG * Math.PI * 2;
            out.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
        }
        return out;
    }

    judgeRings(rings, cx = this.centreX(), cy = this.centreY()) {
        const p = this.player;
        for (const R of rings) {
            for (const pt of this.ringPoints(cx, cy, R)) {
                if (K.circleHitsPlayer(p, pt.x, pt.y, Boss19.BAND_R)) {
                    const dir = p.x >= cx ? 1 : -1;
                    K.hurt(this, 'ring', dir, 7, 900, -540);
                    return;
                }
            }
        }
    }

    // Phone visibility: the rings span wider/taller than a
    // portrait viewport, so a band can sit off-camera. Screen-
    // space edge strips with outward chevrons, inside the safe
    // area and below the boss bar (boss15-18 treatment).
    drawEdgeIndicators(rings, cx, cy, telegraph = true) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const pts = rings.flatMap((R) => this.ringPoints(cx, cy, R));
        const left = pts.some((pt) => pt.x + Boss19.BAND_R < view.x + 8);
        const right = pts.some((pt) => pt.x - Boss19.BAND_R > view.x + view.width - 8);
        const top = pts.some((pt) => pt.y + Boss19.BAND_R < view.y + 8);
        // Bottom too: on a short landscape screen (or up a
        // ledge) the ring's floor arc — the part that sweeps
        // floor centre — sits below the viewport, and it was
        // the one direction with no strip (boss14/15 bottom
        // treatment).
        const bottom = pts.some(
            (pt) => pt.y - Boss19.BAND_R > view.y + view.height - 8);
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
        // Telegraph strips are dim with dark chevrons; live
        // strips go full-bright with white chevrons, matching
        // the band's own tele->live change — an off-camera
        // segment must not read the same before and after it
        // starts judging damage.
        const stripAlpha = telegraph ? 0.55 : 0.95;
        const chev = telegraph ? 0x052e22 : 0xffffff;
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(Boss19.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss19.COLOR, stripAlpha)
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
            g.fillStyle(Boss19.COLOR, stripAlpha)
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

    drawRings(rings, telegraph, cx = this.centreX(), cy = this.centreY(),
        append = false) {
        if (!this.ringG?.active) {
            this.ringG = this.scene.add.graphics().setDepth(846);
        }
        // Append (guest tele+live in one tick): the first call
        // already drew the edge strips for the same centre, and
        // clearing here would erase its bands — the old guest
        // path drew telegraph then live, so the live draw wiped
        // the telegraph bands off the screen.
        if (!append) this.drawEdgeIndicators(rings, cx, cy, telegraph);
        const g = this.ringG;
        if (!append) g.clear();
        // Recorded for the mp-test guest-centre regression.
        this.lastRingCentre = { x: cx, y: cy };
        for (const R of rings) {
            const pts = this.ringPoints(cx, cy, R);
            if (telegraph) {
                // Ghost band + dashed inner/outer edges: the
                // exact band that will ignite.
                g.fillStyle(Boss19.COLOR, 0.13);
                for (const pt of pts) g.fillCircle(pt.x, pt.y, Boss19.BAND_R);
                g.lineStyle(4, Boss19.COLOR, 0.95);
                // Inner/outer edges offset by the band half-width
                // PER AXIS (rx*R ± BAND_R, ry*R ± BAND_R): the old
                // single normalised scale used max(rx, ry) for
                // both axes, so in a non-square editor arena the
                // dashed edge sat inside/outside the true band on
                // the short axis — a telegraph that lies.
                const edge = (off) => {
                    const epts = this.ellipsePoints(cx, cy,
                        Math.max(8, this.ringRX() * R + off),
                        Math.max(8, this.ringRY() * R + off));
                    for (let i = 0; i < epts.length; i += 2) {
                        const a = epts[i], b = epts[(i + 1) % epts.length];
                        g.lineBetween(a.x, a.y, b.x, b.y);
                    }
                };
                edge(-Boss19.BAND_R);
                edge(Boss19.BAND_R);
                g.fillStyle(0xffffff, 0.9).fillCircle(cx, cy - this.ringRY() * R, 6);
            } else {
                g.fillStyle(0x6ee7b7, 0.5);
                for (const pt of pts) g.fillCircle(pt.x, pt.y, Boss19.BAND_R);
                g.lineStyle(6, 0xecfdf5, 0.95)
                    .strokeEllipse(cx, cy, this.ringRX() * R * 2,
                        this.ringRY() * R * 2);
                g.lineStyle(3, Boss19.COLOR, 0.9)
                    .strokeEllipse(cx, cy, (this.ringRX() * R + Boss19.BAND_R) * 2,
                        (this.ringRY() * R + Boss19.BAND_R) * 2);
                // Inner edge too: where "inside the ring" starts
                // being safe must be as crisp live as it was in
                // the telegraph.
                g.lineStyle(3, Boss19.COLOR, 0.9)
                    .strokeEllipse(cx, cy,
                        Math.max(16, (this.ringRX() * R - Boss19.BAND_R) * 2),
                        Math.max(16, (this.ringRY() * R - Boss19.BAND_R) * 2));
            }
        }
    }

    clearRings() {
        this.ringG?.clear();
        this.edgeG?.clear();
        this.edgeG?.setVisible(false);
    }

    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, 0x34d399); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss19.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                // The roar cuts the open window short: say so,
                // and drop shieldDown/rings NOW rather than at
                // the next preUpdate, so a broadcast in between
                // cannot tell guests the kiln is still open.
                this.shieldDown = false;
                this.clearRings();
                this.setTexture('glasswright');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE KILN CRACKS', '#fde68a', -130);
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
    // One row per ring: [centreX, centreY, round(R * 512), state],
    // state 0 telegraph, state 1 live.
    netConstructs() {
        if (this.mode !== 'tele' && this.mode !== 'live') return [];
        const state = this.mode === 'tele' ? 0 : 1;
        return this.rings.map((R) => [
            Math.round(this.centreX()), Math.round(this.centreY()),
            Math.round(R * 512), state]);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.slice(0, 3).every(Number.isFinite)
            && c[2] >= 128 && c[2] <= 640
            && Number.isInteger(c[3]) && c[3] >= 0 && c[3] <= 1);
        // Split expiry (K.syncRemoteRowExpiry): telegraph rows
        // 1600ms (constant 1100ms window, delta-synced once,
        // next refresh the volatile ~1s snapshot). Live rows are
        // constant for LIVE_MS, so their expiry is LIVE_MS +
        // 200ms from first sight — a dropped end packet cannot
        // leave phantom rings judging damage.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1600,
            Boss19.LIVE_MS + 200);
    }

    tickRemoteConstructs() {
        const rows = K.liveRemoteRows(this);
        const ringsOf = (list) => list.map((r) => r[2] / 512);
        const tele = ringsOf(rows.tele);
        const live = ringsOf(rows.live);
        if (!tele.length && !live.length) {
            this.clearRings();
            return;
        }
        // Centre from the row itself, never the puppet sprite.
        // Live first (its edge strips carry the live styling),
        // telegraph appended without clearing: a mixed tick
        // must show both, not let the second draw erase the
        // first.
        const src = rows.live[0] ?? rows.tele[0];
        if (live.length) this.drawRings(live, false, src[0], src[1]);
        if (tele.length) {
            this.drawRings(tele, true, src[0], src[1], live.length > 0);
        }
        if (live.length) this.judgeRings(live, src[0], src[1]);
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
        this.clearRings();
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        // No relic for this boss (flagged): payBossBounty grants
        // by flag and boss19RewardPaid has no relic entry, so an
        // editor/community kill pays bounty + loot only. Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            'boss19RewardPaid', 850);
        this.dropFirstKillLoot('boss19LootDropped',
            'glasswright-1', 'glasswright-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss19(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.ringG?.destroy();
        this.ringG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
