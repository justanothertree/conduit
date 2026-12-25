import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE CHECKERBOARD KING — Boss Arena / editor boss (boss25).
// No world of its own (provisional placement, flagged): it
// joins the Boss Arena roster and the editor palette, and
// grants NO relic — arena kills pay nothing anyway (BossArena
// policy) and an editor/community-map kill pays the usual
// one-time bounty + loot with no relic attached (Clockwright
// precedent).
//
// A chess king enthroned over a chequered board that fills
// the arena (8 columns x 4 rows of tiles). One readable
// verb, Sniper-style:
//
//  * CHECK — one colour of the board telegraphs dashed for
//    ~1.15s (ghost tiles, dashed edges on the exact tiles
//    that will ignite, the safe colour left pale), then that
//    colour goes live for 0.6s: standing in a live tile
//    hurts. The dangerous colour FLIPS every volley, so the
//    safe squares are never where they were — and the tile
//    above a safe floor square is the other colour, so the
//    answer is to move sideways, not jump. The drawn tiles
//    are the hit tiles, exactly — no invisible damage, no
//    projectiles.
//  * KING'S COLUMN (P2+) — one full column is crowned safe
//    (white posts, crown pips) whatever colour it crosses:
//    a refuge you can jump in. In P3 the column SWEEPS
//    sideways through the telegraph and the live window, so
//    the refuge itself has to be followed.
//  * BOARD RESET — after three volleys the board clears,
//    the king topples to the floor and the crown core cracks
//    open gold, shield down: the only time it takes damage.
//    Then it rises and the colours flip on.
//
// Phases (HP 560, provisional): P1 colour flip only, P2 adds
// the static safe column, P3 the column sweeps and the
// telegraph shortens. No contact damage — the board is the
// whole fight. Nothing here touches player movement.
//
// Multiplayer: host-authoritative. The whole board rides ONE
// constructs row [safeX, groundTop, 128 + variant * 64,
// state]: variant = parity + 2 * kind (kind 0 plain, 1 safe
// column, 2 sweeping column), state 0 telegraph, 1 live.
// Guests rebuild the same board from their own arena bounds
// (the same room), draw it and judge their own player; the
// open window rides shieldDown. In P3 the host re-broadcasts
// the row as safeX moves, so the guest column tracks it.
// Guest expiry is split by row state (K.syncRemoteRowExpiry):
// telegraph rows 1650ms, live rows live duration + 200ms
// from first sight of that exact row (a moving P3 row
// refreshes its own window), so a dropped end packet cannot
// leave a phantom board judging damage.
export default class Boss25 extends BaseEnemy {
    static MAX_HEALTH = 560;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0x7c3aed;   // king violet — dark squares, walls
    static BAND_R = 55;
    static LIVE_MS = 600;
    static COLS = 8;
    static ROWS = 4;
    static SWEEP_SPEED = 170;  // px/s, P3 safe-column sweep

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss25.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const violet = open ? 0x6d28d9 : 0x4c1d95;
            const pale = 0xe7e5e4;
            const gold = open ? 0xfbbf24 : 0xd97706;
            // Crown: three points with orb tips and a cross,
            // the chess-king silhouette.
            g.fillStyle(gold, 1);
            g.fillTriangle(c - 46, 58, c - 46, 22, c - 18, 46);
            g.fillTriangle(c - 18, 46, c, 14, c + 18, 46);
            g.fillTriangle(c + 18, 46, c + 46, 22, c + 46, 58);
            g.fillRect(c - 46, 52, 92, 14);
            for (const dx of [-46, 0, 46]) {
                g.fillCircle(c + dx, dx === 0 ? 12 : 20, 7);
            }
            g.fillRect(c - 3, 24, 6, 22);
            g.fillRect(c - 10, 31, 20, 6);
            // Collar, then the tapered body with a chequered
            // sash of alternating squares down the front.
            g.fillStyle(violet, 1);
            g.fillEllipse(c, 76, 104, 30);
            g.fillTriangle(c - 34, 84, c + 34, 84, c + 52, 156);
            g.fillTriangle(c - 34, 84, c - 52, 156, c + 52, 156);
            for (let r = 0; r < 4; r++) {
                for (let col = 0; col < 2; col++) {
                    const dark = (r + col) % 2 === 0;
                    g.fillStyle(dark ? 0x2e1065 : pale, 1);
                    g.fillRect(c - 22 + col * 22, 92 + r * 16, 22, 16);
                }
            }
            // Crown core set in the collar: sealed violet,
            // cracked gold when the board resets.
            g.fillStyle(open ? 0xfbbf24 : 0xa78bfa, 1)
                .fillCircle(c, 76, open ? 17 : 12);
            g.fillStyle(0xffffff, 1).fillCircle(c - 5, 70, 4);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 30, 88, c - 12, 122);
                g.lineBetween(c + 32, 92, c + 14, 128);
            }
            // Plinth base.
            g.fillStyle(violet, 1);
            g.fillRect(c - 62, 154, 124, 14);
            g.fillRect(c - 72, 168, 144, 12);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('checkerking', false);
        make('checkerkingOpen', true);
    }

    constructor(scene, x, y, health = Boss25.MAX_HEALTH) {
        Boss25.ensureTextures(scene);
        super(scene, x, y, 'checkerking', health);
        this.name = 'boss25';
        this.bossBarLabel = 'THE CHECKERBOARD KING';
        this.arenaWallColor = Boss25.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|tele|live|descend|open|winch|roar
        this.shieldDown = false;
        this.awake = false;
        this.cycle = 0;
        this.volley = 0;
        this.flip = 0;
        this.hazards = [];
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss25.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('checkerking');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss25.BODY, Boss25.BODY);
        this.body.setOffset((Boss25.FRAME - Boss25.BODY) / 2,
            (Boss25.FRAME - Boss25.BODY) / 2);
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
        this.flip = 0;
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
        this.tryBossIntro('THE CHECKERBOARD KING',
            'MIND THE COLOUR.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            // Guest hit-window cue: the host's float text is
            // local to the host, so mirror it on the shieldDown
            // rising edge.
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'CROWN OPEN — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'checkerkingOpen' : 'checkerking');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.beginTele(this.scene.time.now);
        }
        // tickAI runs through stun on purpose: the board is
        // detached from the king's body, so a stun landed in
        // the open window never freezes a live board.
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
        this.setTint(this.phase === 2 ? 0xc4b5fd : 0xfde68a);
    }

    locoAnims() { }

    // The board: COLS x ROWS tiles filling the arena. Tile
    // colour is (col + row) % 2 — 0 dark violet, 1 pale. The
    // dangerous parity flips every volley (this.flip). P2+
    // crowns one column safe (kind 1 static, kind 2 sweeping
    // in P3): dangerous tiles are clipped around that column,
    // drawn and judged from the same clipped rect list.
    tileW() { return (this.arenaRight - this.arenaLeft) / Boss25.COLS; }
    tileH() { return (this.groundTop - this.ceilingY) / Boss25.ROWS; }
    colX(col) { return this.arenaLeft + this.tileW() * (col + 0.5); }

    pattern(n) {
        const kind = this.phase === 1 ? 0 : this.phase === 2 ? 1 : 2;
        // Safe-column start slots cycle left / right / centre;
        // the P3 sweep runs from the slot toward the far side.
        const slot = [1, 6, 3][n % 3];
        const safeX = kind === 0 ? this.centreX() : this.colX(slot);
        return [{
            parity: this.flip, kind, safeX,
            startX: safeX, dir: slot < Boss25.COLS / 2 ? 1 : -1,
            t0: this.scene.time.now,
        }];
    }

    // Every tile rect with its colour, for drawing the board.
    tiles() {
        const tw = this.tileW(), th = this.tileH(), out = [];
        for (let row = 0; row < Boss25.ROWS; row++) {
            for (let col = 0; col < Boss25.COLS; col++) {
                out.push({
                    x0: this.arenaLeft + col * tw,
                    x1: this.arenaLeft + (col + 1) * tw,
                    y0: this.ceilingY + row * th,
                    y1: this.ceilingY + (row + 1) * th,
                    colour: (col + row) % 2,
                });
            }
        }
        return out;
    }

    // The dangerous rects of one board: tiles of the live
    // parity, clipped around the crowned safe column. Drawn
    // and judged exactly.
    segments(h) {
        const half = this.tileW() / 2;
        const cut0 = h.kind > 0 ? h.safeX - half : Infinity;
        const cut1 = h.kind > 0 ? h.safeX + half : -Infinity;
        const out = [];
        for (const t of this.tiles()) {
            if (t.colour !== h.parity) continue;
            if (t.x1 <= cut0 || t.x0 >= cut1) { out.push(t); continue; }
            if (t.x0 < cut0) out.push({ ...t, x1: cut0 });
            if (t.x1 > cut1) out.push({ ...t, x0: cut1 });
        }
        return out.filter((s) => s.x1 > s.x0);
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
                    const anchor = h.kind > 0 ? h.safeX : this.centreX();
                    const dir = p.x >= anchor ? 1 : -1;
                    K.hurt(this, 'check', dir, 7, 900, -360);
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
            this.lastHazardCentre = {
                x: hazards[0].safeX,
                y: hazards[0].groundTop ?? this.centreY(),
            };
        }
        for (const h of hazards) {
            // The board itself, faint, so both colours read
            // before either ignites.
            for (const t of this.tiles()) {
                g.fillStyle(t.colour === 0 ? Boss25.COLOR : 0xe7e5e4,
                    t.colour === 0 ? 0.16 : 0.08)
                    .fillRect(t.x0, t.y0, t.x1 - t.x0, t.y1 - t.y0);
            }
            for (const s of this.segments(h)) {
                if (telegraph) {
                    // Ghost tile + dashed edges: the exact
                    // rect that will ignite.
                    g.fillStyle(Boss25.COLOR, 0.22)
                        .fillRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
                    g.lineStyle(4, 0xc4b5fd, 0.95);
                    for (const y of [s.y0, s.y1]) {
                        for (let x = s.x0; x < s.x1 - 24; x += 48) {
                            g.lineBetween(x, y, x + 28, y);
                        }
                    }
                    for (const x of [s.x0, s.x1]) {
                        for (let y = s.y0; y < s.y1 - 24; y += 48) {
                            g.lineBetween(x, y, x, y + 28);
                        }
                    }
                } else {
                    g.fillStyle(0x8b5cf6, 0.55)
                        .fillRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
                    g.lineStyle(5, 0xffffff, 0.95);
                    g.strokeRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
                }
            }
            if (h.kind > 0) {
                // Crowned safe column: white posts, pale wash
                // and crown pips along the top, so the refuge
                // reads at phone size.
                const half = this.tileW() / 2;
                g.fillStyle(0xffffff, telegraph ? 0.12 : 0.18)
                    .fillRect(h.safeX - half, this.ceilingY,
                        this.tileW(), this.groundTop - this.ceilingY);
                g.fillStyle(0xffffff, telegraph ? 0.9 : 1);
                for (const s of [-1, 1]) {
                    g.fillRect(h.safeX + s * half - 3, this.ceilingY,
                        6, this.groundTop - this.ceilingY);
                }
                g.fillStyle(0xfbbf24, 0.95);
                for (const dx of [-half / 2, 0, half / 2]) {
                    g.fillTriangle(h.safeX + dx - 10, this.ceilingY + 34,
                        h.safeX + dx + 10, this.ceilingY + 34,
                        h.safeX + dx, this.ceilingY + 8);
                }
            }
        }
    }

    // Variant rides the row's third field offset into the
    // wire's 32..640 range (server/NetworkManager row check):
    // 128 + variant * 64, variant = parity + 2 * kind (0..5).
    rowFor(h, state) {
        return [Math.round(h.safeX), Math.round(this.groundTop),
            128 + (h.parity + 2 * h.kind) * 64, state];
    }
    validRow(c) {
        return Number.isInteger(c[2]) && c[2] >= 128 && c[2] <= 448
            && (c[2] - 128) % 64 === 0
            && (c[3] === 0 || c[3] === 1);
    }
    hazardFromRow(r) {
        const v = (r[2] - 128) / 64;
        return { safeX: r[0], groundTop: r[1], parity: v % 2,
            kind: Math.floor(v / 2) };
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
        // The dangerous colour flips for the NEXT volley, so
        // it never repeats across a window either.
        this.flip = 1 - this.flip;
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle });
        playSound(this.scene, 'energysound', { detune: 700, volume: 0.3 });
        K.floatText(this, this.hazards[0].parity === 0
            ? 'STAND ON THE PALE SQUARES'
            : 'STAND ON THE DARK SQUARES', '#c4b5fd', -130);
    }

    beginDescend() {
        this.clearHazards();
        this.mode = 'descend';
        // Window cue starts at the topple, not the open: the
        // descent is the travel time a corner-camper needs to
        // reach the core before the short open clock starts.
        K.floatText(this, 'KING TOPPLED — GET CLOSE', '#fde68a', -130);
    }

    // P3: the crowned column sweeps from its start slot
    // toward the far side through tele + live, clamped inside
    // the board. Host-only motion; guests track safeX rows.
    tickSweep(now) {
        for (const h of this.hazards) {
            if (h.kind !== 2) continue;
            const half = this.tileW() / 2;
            const x = h.startX + h.dir * Boss25.SWEEP_SPEED
                * (now - h.t0) / 1000;
            h.safeX = Math.round(Math.max(this.arenaLeft + half,
                Math.min(this.arenaRight - half, x)));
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
            this.tickSweep(now);
            this.drawHazards(this.hazards, true);
            if (now >= this.modeUntil) {
                this.mode = 'live';
                this.modeStart = now;
                this.modeUntil = now + Boss25.LIVE_MS;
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
                this.setTexture('checkerkingOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'CROWN OPEN — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('checkerking');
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

    // Phone visibility: the board spans wider/taller than a
    // portrait viewport, so part of a telegraph can sit
    // off-camera. Screen-space edge strips with outward
    // chevrons, inside the safe area and below the boss bar
    // (boss19-21 treatment). Telegraph strips are dim with
    // dark chevrons; live strips go full-bright with white
    // chevrons, matching the hazard's own tele->live change.
    drawEdgeIndicators(pts, telegraph) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const R = Boss25.BAND_R;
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
            g.fillStyle(Boss25.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss25.COLOR, stripAlpha)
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
            g.fillStyle(Boss25.COLOR, stripAlpha)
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
    // One row for the whole board: [safeX, groundTop,
    // 128 + variant * 64, state], state 0 telegraph, 1 live.
    // The guest rebuilds the board from its own arena bounds
    // (the same room), never the puppet sprite; safeX is
    // explicit so the P3 sweep tracks the host exactly.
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
        // not extend them. The P3 sweeping row changes as it
        // moves, so each broadcast refreshes its own window.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1650,
            Boss25.LIVE_MS + 200);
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
        if (!open) { K.guardSpark(this, Boss25.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss25.phaseFor(this.health / this.maxHealth);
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
                this.setTexture('checkerking');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE KING IS CHECKED', '#fde68a', -130);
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
        // boss25RewardPaid has no relic entry, so an
        // editor/community kill pays bounty + loot only. Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            'boss25RewardPaid', 1100);
        this.dropFirstKillLoot('boss25LootDropped',
            'checkerking-1', 'checkerking-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss25(this.homeX, this.homeY));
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
