import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE MIRRORWRIGHT — Boss Arena / editor boss (boss23). No
// world of its own (provisional placement, flagged): it joins
// the Boss Arena roster and the editor palette, and grants NO
// relic — arena kills pay nothing anyway (BossArena policy)
// and an editor/community-map kill pays the usual one-time
// bounty + loot with no relic attached (Clockwright precedent).
//
// A great oval mirror hung in a tall arena. One readable
// verb, Sniper-style:
//
//  * SLASH + ECHO — a dashed diagonal slash shows across the
//    arena for ~1.1s (ghost band, dashed centreline and
//    edges), then goes solid for 0.5s: touching the band
//    hurts. Then the ECHO answers: the mirrored slash
//    telegraphs for 0.75s and strikes the same way. Be in a
//    corner the line does not cross, and do not drift back
//    into the echo. The drawn band is the hit band (sampled
//    circles along the slash, exactly as drawn) — no
//    invisible damage, no projectiles.
//  * MIRROR OPEN — after two strike+echo volleys the mirror
//    sinks to the floor and the core cracks open gold, shield
//    down: the only time it takes damage. Then it rises.
//
// Phases (HP 560, provisional): P1 one slash, mirrored echo;
// P2 one slash, echo adds the mirror (both diagonals); P3
// both diagonals strike and both echo, shorter telegraphs.
// No contact damage — the slashes are the whole fight.
// Nothing here touches player movement.
//
// Multiplayer: host-authoritative. Each slash rides one
// constructs row [centreX, centreY, 128 + slashCode * 128, state]:
// state
// 0 telegraph, state 1 live. Guests rebuild the same slash,
// draw it and judge their own player; the open window rides
// shieldDown. Guest expiry is split by row state
// (K.syncRemoteRowExpiry): telegraph rows 1600ms (covers the
// 1100ms first telegraph; the 750ms echo telegraph replaces
// the rows on its own delta), live rows live duration +
// 200ms from first sight, so a dropped end packet cannot
// leave phantom slashes judging damage.
export default class Boss23 extends BaseEnemy {
    static MAX_HEALTH = 560;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0xe879f9;   // mirror fuchsia — slashes, walls
    static BAND_R = 46;
    static LIVE_MS = 500;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss23.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const frame = open ? 0xf59e0b : 0x701a75;
            const glass = open ? 0xfde68a : 0xf5d0fe;
            // Hanging chains to the mirror's crown.
            g.lineStyle(5, 0x64748b, 1);
            g.lineBetween(c - 52, 0, c - 40, 26);
            g.lineBetween(c + 52, 0, c + 40, 26);
            // Tall oval mirror: ornate frame, pale glass, a
            // diagonal shine slash (the verb, in the silhouette).
            g.fillStyle(frame, 1).fillEllipse(c, c + 8, 128, 172);
            g.fillStyle(0x2e1065, 1).fillEllipse(c, c + 8, 112, 156);
            g.fillStyle(glass, open ? 0.95 : 0.8)
                .fillEllipse(c, c + 8, 100, 144);
            g.lineStyle(10, 0xffffff, 0.75)
                .lineBetween(c - 34, c + 52, c + 30, c - 44);
            g.lineStyle(5, 0xffffff, 0.5)
                .lineBetween(c - 12, c + 62, c + 42, c - 18);
            // Crown gem + side finials.
            g.fillStyle(open ? 0xfbbf24 : 0xe879f9, 1)
                .fillCircle(c, 16, 11);
            g.fillCircle(c - 66, c, 9);
            g.fillCircle(c + 66, c, 9);
            // Core behind the glass: sealed fuchsia, cracked
            // gold when the mirror opens.
            g.fillStyle(open ? 0xfbbf24 : 0xa21caf, 1)
                .fillCircle(c, c + 10, open ? 24 : 17);
            g.fillStyle(0xffffff, 1).fillCircle(c - 6, c + 3, 5);
            if (open) {
                g.lineStyle(4, 0x701a75, 1);
                g.lineBetween(c - 36, c - 40, c - 8, c + 6);
                g.lineBetween(c + 38, c - 26, c + 10, c + 30);
                g.lineBetween(c - 28, c + 54, c - 2, c + 24);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('mirrorwright', false);
        make('mirrorwrightOpen', true);
    }

    constructor(scene, x, y, health = Boss23.MAX_HEALTH) {
        Boss23.ensureTextures(scene);
        super(scene, x, y, 'mirrorwright', health);
        this.name = 'boss23';
        this.bossBarLabel = 'THE MIRRORWRIGHT';
        this.arenaWallColor = Boss23.COLOR;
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

    activate(x, y, health = Boss23.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('mirrorwright');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss23.BODY, Boss23.BODY);
        this.body.setOffset((Boss23.FRAME - Boss23.BODY) / 2,
            (Boss23.FRAME - Boss23.BODY) / 2);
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
        this.tryBossIntro('THE MIRRORWRIGHT',
            'IT STRIKES TWICE.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            // Guest hit-window cue: the host's float text is
            // local to the host, so mirror it on the shieldDown
            // rising edge.
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'MIRROR OPEN — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'mirrorwrightOpen' : 'mirrorwright');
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
        this.setTint(this.phase === 2 ? 0xf5d0fe : 0xfde68a);
    }

    locoAnims() { }

    // Slash codes: 0 = diagonal falling to the right (+55
    // degrees), 1 = its mirror image (-55 degrees). Every
    // volley strikes, then the ECHO answers with its own
    // telegraph: P1 the echo is the mirror slash, P2 the echo
    // adds the mirror to the first slash, P3 both slashes
    // strike and both echo. The counter is positional: be in
    // a corner the line does not cross, and do not drift back
    // into the echo.
    pattern(n) {
        const cx = this.centreX(), cy = this.centreY();
        const codes = this.phase === 3 ? [0, 1] : [n % 2];
        return codes.map((code) => ({ cx, cy, code }));
    }

    echoPattern(n) {
        const cx = this.centreX(), cy = this.centreY();
        const codes = this.phase === 1 ? [1 - (n % 2)] : [0, 1];
        return codes.map((code) => ({ cx, cy, code }));
    }

    // Sampled points on one slash, clipped to the arena: the
    // band is the union of BAND_R circles on these points,
    // drawn and judged identically. Clipping keeps the edge
    // strips honest (an unclipped line always leaves the room).
    slashPoints(h) {
        const a = (h.code === 0 ? 55 : -55) * Math.PI / 180;
        const dx = Math.cos(a), dy = Math.sin(a);
        const L = Math.hypot(this.arenaRight - this.arenaLeft,
            this.groundTop - this.ceilingY) / 2;
        const pts = [];
        for (let t = -L; t <= L; t += 40) {
            const x = h.cx + dx * t, y = h.cy + dy * t;
            if (x < this.arenaLeft - 20 || x > this.arenaRight + 20
                || y < this.ceilingY - 20 || y > this.groundTop + 20) {
                continue;
            }
            pts.push({ x, y });
        }
        return pts;
    }

    hazardPoints(hazards) {
        return hazards.flatMap((h) => this.slashPoints(h));
    }

    judgeHazards(hazards) {
        const p = this.player;
        for (const h of hazards) {
            for (const pt of this.slashPoints(h)) {
                if (K.circleHitsPlayer(p, pt.x, pt.y, Boss23.BAND_R)) {
                    const dir = p.x >= h.cx ? 1 : -1;
                    K.hurt(this, 'slash', dir, 7, 900, -540);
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
            const pts = this.slashPoints(h);
            if (pts.length < 2) continue;
            const a = pts[0], b = pts[pts.length - 1];
            if (telegraph) {
                // Ghost band + dashed centreline and edges: the
                // exact slash that will ignite.
                g.fillStyle(Boss23.COLOR, 0.13);
                for (const pt of pts) g.fillCircle(pt.x, pt.y, Boss23.BAND_R);
                const ang = (h.code === 0 ? 55 : -55) * Math.PI / 180;
                const nx = -Math.sin(ang), ny = Math.cos(ang);
                g.lineStyle(4, Boss23.COLOR, 0.95);
                for (const off of [-Boss23.BAND_R, 0, Boss23.BAND_R]) {
                    const ax = a.x + nx * off, ay = a.y + ny * off;
                    const bx = b.x + nx * off, by = b.y + ny * off;
                    const SEG = 24;
                    for (let i = 0; i < SEG; i += 2) {
                        g.lineBetween(
                            ax + (bx - ax) * i / SEG,
                            ay + (by - ay) * i / SEG,
                            ax + (bx - ax) * (i + 1) / SEG,
                            ay + (by - ay) * (i + 1) / SEG);
                    }
                }
            } else {
                g.fillStyle(0xf0abfc, 0.5);
                for (const pt of pts) g.fillCircle(pt.x, pt.y, Boss23.BAND_R);
                g.lineStyle(7, 0xffffff, 0.95).lineBetween(a.x, a.y, b.x, b.y);
                g.lineStyle(3, Boss23.COLOR, 0.9)
                    .lineBetween(a.x, a.y, b.x, b.y);
            }
        }
    }

    // Slash code rides the row's third field offset into the
    // wire's 32..640 range (server/NetworkManager row check):
    // 128 + code * 128.
    rowFor(h, state) {
        return [Math.round(h.cx), Math.round(h.cy),
            128 + h.code * 128, state];
    }
    validRow(c) {
        return (c[2] === 128 || c[2] === 256)
            && (c[3] === 0 || c[3] === 1);
    }
    hazardFromRow(r) {
        return { cx: r[0], cy: r[1], code: (r[2] - 128) / 128 };
    }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800,
            (this.phase === 3 ? 950 : 1100) * this.rateMult);
    }

    echoTeleMs() {
        return Math.max(600,
            (this.phase === 3 ? 650 : 750) * this.rateMult);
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
        K.floatText(this, 'MIND THE SLASH', '#f0abfc', -130);
    }

    beginDescend() {
        this.clearHazards();
        this.mode = 'descend';
        // Window cue starts at the sink, not the open: the
        // descent is the travel time a corner-camper needs to
        // reach the core before the short open clock starts.
        K.floatText(this, 'MIRROR SUNK — GET CLOSE', '#fde68a', -130);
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
                this.modeUntil = now + Boss23.LIVE_MS;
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

                if (!this.echoed) {
                    this.echoed = true;
                    this.hazards = this.echoPattern(this.volley);
                    this.mode = 'tele';
                    this.modeStart = now;
                    this.modeUntil = now + this.echoTeleMs();
                    K.floatText(this, 'THE ECHO ANSWERS', '#f0abfc', -130);
                    playSound(this.scene, 'energysound',
                        { detune: 1000, volume: 0.3 });
                } else {
                    this.volley++;
                    if (this.volley >= 2) {
                        this.volley = 0;
                        this.beginDescend();
                    } else this.beginTele(now);
                }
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
                this.setTexture('mirrorwrightOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'MIRROR OPEN — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('mirrorwright');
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
        const R = Boss23.BAND_R;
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
            g.fillStyle(Boss23.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss23.COLOR, stripAlpha)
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
            g.fillStyle(Boss23.COLOR, stripAlpha)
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
    // One row per slash: [centreX, centreY, 128 + slashCode * 128, state],
    // state 0 telegraph (first strike and echo alike), 1 live.
    // The row centre is explicit, so a guest never centres the
    // slash on the puppet sprite.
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
        K.syncRemoteRowExpiry(this, this.remoteRows, 1600,
            Boss23.LIVE_MS + 200);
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
        if (!open) { K.guardSpark(this, Boss23.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss23.phaseFor(this.health / this.maxHealth);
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
                this.setTexture('mirrorwright');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE MIRROR CRACKS', '#fde68a', -130);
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
        // boss23RewardPaid has no relic entry, so an
        // editor/community kill pays bounty + loot only. Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            'boss23RewardPaid', 1050);
        this.dropFirstKillLoot('boss23LootDropped',
            'mirrorwright-1', 'mirrorwright-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss23(this.homeX, this.homeY));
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
