import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE EXAMINER — Boss Arena / editor boss (boss30). No
// world of its own (provisional placement, flagged): it joins
// the Boss Arena roster and the editor palette, and grants NO
// relic — arena kills pay nothing anyway (BossArena policy)
// and an editor/community-map kill pays the usual one-time
// bounty + loot with no relic attached (Clockwright precedent).
//
// A mortarboarded examiner hung in a tall arena, setting
// questions. One readable verb, Sniper-style:
//
//  * ANSWER — three big symbol zones are drawn on the floor
//    (circle / triangle / square, colour AND shape coded so
//    the read never depends on colour alone; the symbols
//    shuffle between zones every question) and a prompt
//    symbol shows above the boss AND in a screen-space banner
//    under the boss bar, so it reads at 360px portrait even
//    when the boss is off-camera. Stand in the zone whose
//    symbol matches the prompt before the answer time runs
//    out: the two wrong zones telegraph dashed for the whole
//    answer window, then go live solid for 0.75s and hurt
//    their occupants; the correct zone is marked safe with a
//    white ring/check. The drawn wrong zones are the hit
//    rects exactly — no invisible damage, no projectiles.
//  * GRADING BELL — after three questions the bell rings,
//    the examiner sinks to the floor and the seal core cracks
//    open gold, shield down: the only time it takes damage.
//    Then it rises and sets the next paper.
//
// Phases (HP 660, provisional): P1 2.6s to answer, P2 2.2s,
// P3 2.0s with a DECOY PROMPT FLIP part-way through — the
// prompt symbol changes with a float-text callout, a rising
// chime and a flashing banner border, leaving ~1.1s to move
// to the new answer. The flip is never silent and never
// lands inside the final second. No contact damage — the
// wrong zones are the whole fight. The zones/prompt are
// detached from the body: their mode clock and graphics tick
// in preUpdate, so a stun landed on the open core can never
// freeze or extend a question. Nothing here touches player
// movement/physics.
//
// Multiplayer: host-authoritative. Each question rides ONE
// constructs row [centreX, groundTop, 64 + code * 16, state]
// where code packs the zone permutation (0-5), the correct
// symbol (0-2) and the decoy-flip flag, so the prompt a
// guest sees is exactly the host's, flip included; state 0
// is the answer window, state 1 the live wrong zones. Guests
// rebuild the three zones from their own arena bounds, draw
// zones + prompt and judge their own player; the open window
// rides shieldDown. Guest expiry is split by row state
// (K.syncRemoteRowExpiry): telegraph rows 2900ms (covers the
// longest answer window on one delta packet, and the flip
// packet refreshes it), live rows live duration + 200ms from
// first sight, so a dropped end packet cannot leave phantom
// zones judging damage.
export default class Boss30 extends BaseEnemy {
    static MAX_HEALTH = 660;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0x60a5fa;   // exam blue — walls, edge strips
    static BAND_R = 55;
    static LIVE_MS = 750;
    // Symbol ids: 0 circle (teal), 1 triangle (amber),
    // 2 square (violet). Shape carries the read; colour is
    // the second channel, never the only one.
    static SYMBOL_COLORS = [0x2dd4bf, 0xfbbf24, 0xc084fc];
    static SYMBOL_NAMES = ['CIRCLE', 'TRIANGLE', 'SQUARE'];
    // Zone permutations: PERMS[p][zone] = symbol in that zone.
    static PERMS = [
        [0, 1, 2], [1, 2, 0], [2, 0, 1],
        [0, 2, 1], [2, 1, 0], [1, 0, 2],
    ];

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss30.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const robe = open ? 0x1d4ed8 : 0x1e3a8a;
            const trim = open ? 0xfbbf24 : 0x60a5fa;
            // Mortarboard: flat diamond board, skull cap, gold
            // tassel hanging off one corner.
            g.fillStyle(0x111827, 1);
            g.fillPoints([
                { x: c, y: 8 }, { x: c + 84, y: 42 },
                { x: c, y: 76 }, { x: c - 84, y: 42 },
            ], true);
            g.fillStyle(0x1f2937, 1).fillRect(c - 34, 42, 68, 26);
            g.lineStyle(4, 0xfbbf24, 1);
            g.lineBetween(c + 84, 42, c + 84, 84);
            g.fillStyle(0xfbbf24, 1).fillCircle(c + 84, 90, 8);
            // Parchment face with spectacles and a stern mouth.
            g.fillStyle(0xfde68a, 1).fillRect(c - 36, 66, 72, 58);
            g.lineStyle(4, 0x111827, 1);
            g.strokeCircle(c - 17, 92, 13);
            g.strokeCircle(c + 17, 92, 13);
            g.lineBetween(c - 4, 92, c + 4, 92);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 17, 92, 4);
            g.fillCircle(c + 17, 92, 4);
            g.fillRect(c - 14, 114, 28, 5);
            // Academic robe with the three symbol badges.
            g.fillStyle(robe, 1);
            g.fillTriangle(c - 38, 124, c + 38, 124, c + 58, 188);
            g.fillTriangle(c - 38, 124, c - 58, 188, c + 58, 188);
            g.lineStyle(4, trim, 0.9);
            g.lineBetween(c - 44, 168, c + 44, 168);
            g.lineStyle(4, Boss30.SYMBOL_COLORS[0], 1)
                .strokeCircle(c - 34, 142, 10);
            g.lineStyle(4, Boss30.SYMBOL_COLORS[1], 1);
            g.lineBetween(c, 130, c - 11, 152);
            g.lineBetween(c - 11, 152, c + 11, 152);
            g.lineBetween(c + 11, 152, c, 130);
            g.lineStyle(4, Boss30.SYMBOL_COLORS[2], 1)
                .strokeRect(c + 24, 132, 20, 20);
            // Grading bell in one hand, pointer in the other.
            g.lineStyle(8, robe, 1);
            g.lineBetween(c - 36, 132, c - 72, 112);
            g.lineBetween(c + 36, 132, c + 74, 104);
            g.fillStyle(0xb45309, 1);
            g.fillEllipse(c - 78, 104, 34, 26);
            g.fillStyle(0x78350f, 1).fillCircle(c - 78, 118, 6);
            g.lineStyle(4, 0xd6d3d1, 1);
            g.lineBetween(c + 74, 104, c + 88, 78);
            // Seal core at the chest: sealed blue wax, cracked
            // gold and bigger when the grading bell opens it.
            g.fillStyle(open ? 0xfbbf24 : 0x2563eb, 1)
                .fillCircle(c, 160, open ? 20 : 14);
            g.fillStyle(0xffffff, 1).fillCircle(c - 5, 154, 4);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 30, 132, c - 12, 162);
                g.lineBetween(c + 32, 136, c + 14, 166);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('examiner', false);
        make('examinerOpen', true);
    }

    constructor(scene, x, y, health = Boss30.MAX_HEALTH) {
        Boss30.ensureTextures(scene);
        super(scene, x, y, 'examiner', health);
        this.name = 'boss30';
        this.bossBarLabel = 'THE EXAMINER';
        this.arenaWallColor = Boss30.COLOR;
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

    activate(x, y, health = Boss30.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('examiner');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss30.BODY, Boss30.BODY);
        this.body.setOffset((Boss30.FRAME - Boss30.BODY) / 2,
            (Boss30.FRAME - Boss30.BODY) / 2);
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
        this._lastPromptKey = null;
        this.lastPrompt = null;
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
        this.tryBossIntro('THE EXAMINER',
            'STAND ON THE MATCHING SIGN.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            // Guest hit-window cue: the host's float text is
            // local to the host, so mirror it on the shieldDown
            // rising edge.
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'SEAL OPEN — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'examinerOpen' : 'examiner');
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
        this.setTint(this.phase === 2 ? 0x93c5fd : 0xfde68a);
    }

    locoAnims() { }

    // One question: which symbol sits in each floor zone
    // (perm) and which symbol the prompt asks for (correct).
    // Both rotate on the cycle counter so consecutive papers
    // never repeat the same layout or answer; the correct
    // zone is wherever the prompt symbol landed.
    pattern() {
        const perm = this.cycle % Boss30.PERMS.length;
        const correct = [0, 2, 1, 1, 0, 2][this.cycle % 6];
        return [{ perm, correct, flipped: false }];
    }

    // The three floor zones: arena thirds with a gutter
    // between them, 250px tall from the floor (taller than a
    // plain jump clears — the answer is the right zone, not
    // hovering over a wrong one). Drawn and judged exactly.
    zoneRect(i) {
        const w = (this.arenaRight - this.arenaLeft) / 3;
        const y0 = Math.max(this.ceilingY + 40, this.groundTop - 250);
        return {
            x0: this.arenaLeft + i * w + 18,
            x1: this.arenaLeft + (i + 1) * w - 18,
            y0, y1: this.groundTop,
        };
    }

    correctZone(h) {
        return Boss30.PERMS[h.perm].indexOf(h.correct);
    }

    hazardPoints(hazards) {
        return hazards.flatMap(() => [0, 1, 2].flatMap((i) => {
            const z = this.zoneRect(i);
            return [{ x: z.x0, y: z.y0 }, { x: z.x1, y: z.y0 },
                { x: z.x0, y: z.y1 }, { x: z.x1, y: z.y1 }];
        }));
    }

    judgeHazards(hazards) {
        const p = this.player;
        for (const h of hazards) {
            const safe = this.correctZone(h);
            for (let i = 0; i < 3; i++) {
                if (i === safe) continue;
                const z = this.zoneRect(i);
                if (K.rectHitsPlayer(p, z.x0, z.y0, z.x1, z.y1)) {
                    const dir = p.x >= (z.x0 + z.x1) / 2 ? 1 : -1;
                    K.hurt(this, 'zone', dir, 7, 900, -540);
                    return;
                }
            }
        }
    }

    // One symbol glyph centred at (x, y), `r` = half-size.
    // Thick white under-stroke first so the shape reads on
    // any floor colour at phone size.
    drawGlyph(g, symbol, x, y, r, alpha = 1) {
        const color = Boss30.SYMBOL_COLORS[symbol];
        for (const [width, col] of [[11, 0xffffff], [6, color]]) {
            g.lineStyle(width, col, alpha);
            if (symbol === 0) {
                g.strokeCircle(x, y, r);
            } else if (symbol === 1) {
                g.lineBetween(x, y - r, x - r, y + r * 0.85);
                g.lineBetween(x - r, y + r * 0.85, x + r, y + r * 0.85);
                g.lineBetween(x + r, y + r * 0.85, x, y - r);
            } else {
                g.strokeRect(x - r * 0.85, y - r * 0.85,
                    r * 1.7, r * 1.7);
            }
        }
    }

    drawDashedRect(g, z, color) {
        g.lineStyle(4, color, 0.95);
        const dash = (x0, y0, x1, y1) => {
            const d = Math.hypot(x1 - x0, y1 - y0);
            const steps = Math.max(1, Math.floor(d / 44));
            for (let i = 0; i < steps; i++) {
                const t0 = i / steps, t1 = t0 + 0.58 / steps;
                g.lineBetween(x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0,
                    x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1);
            }
        };
        dash(z.x0, z.y0, z.x1, z.y0);
        dash(z.x1, z.y0, z.x1, z.y1);
        dash(z.x1, z.y1, z.x0, z.y1);
        dash(z.x0, z.y1, z.x0, z.y0);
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
        for (const h of hazards) {
            this.lastPrompt = h.correct;
            const safe = this.correctZone(h);
            const sz = this.zoneRect(safe);
            this.lastHazardCentre = {
                x: h.cx ?? (sz.x0 + sz.x1) / 2,
                y: h.groundTop ?? (sz.y0 + sz.y1) / 2,
            };
            for (let i = 0; i < 3; i++) {
                const z = this.zoneRect(i);
                const symbol = Boss30.PERMS[h.perm][i];
                const color = Boss30.SYMBOL_COLORS[symbol];
                const isSafe = i === safe;
                if (telegraph) {
                    // Ghost zone + dashed border in the symbol's
                    // colour: the exact rect that will ignite if
                    // it is wrong. Nothing marks the answer —
                    // matching the prompt is the whole verb.
                    g.fillStyle(color, 0.12)
                        .fillRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
                    this.drawDashedRect(g, z, color);
                } else if (isSafe) {
                    g.fillStyle(0x4ade80, 0.18)
                        .fillRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
                    g.lineStyle(5, 0xffffff, 0.95)
                        .strokeRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
                    // White check over the glyph: safe, graded.
                    g.lineStyle(9, 0xffffff, 0.95);
                    const cx = (z.x0 + z.x1) / 2, cy = z.y0 + 52;
                    g.lineBetween(cx - 26, cy, cx - 8, cy + 20);
                    g.lineBetween(cx - 8, cy + 20, cx + 28, cy - 24);
                } else {
                    g.fillStyle(color, 0.45)
                        .fillRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
                    g.lineStyle(5, 0xffffff, 0.95)
                        .strokeRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
                    // White X over the glyph: wrong, live.
                    g.lineStyle(9, 0xffffff, 0.9);
                    const cx = (z.x0 + z.x1) / 2, cy = z.y0 + 52;
                    g.lineBetween(cx - 22, cy - 22, cx + 22, cy + 22);
                    g.lineBetween(cx + 22, cy - 22, cx - 22, cy + 22);
                }
                this.drawGlyph(g, symbol, (z.x0 + z.x1) / 2,
                    this.groundTop - 105, 48, telegraph ? 0.95 : 1);
            }
            this.drawPrompt(h, telegraph);
        }
    }

    // The prompt symbol, twice: a big plate above the boss
    // (world space) and a screen-space banner under the boss
    // bar, so the question reads at 360px portrait wherever
    // the camera sits. A flipped prompt flashes the banner
    // border white for its first moments.
    drawPrompt(h, telegraph) {
        if (!this.promptG?.active) {
            this.promptG = this.scene.add.graphics().setDepth(882);
        }
        if (!this.bannerG?.active) {
            this.bannerG = this.scene.add.graphics()
                .setDepth(883).setScrollFactor(0);
        }
        if (!this.promptText?.active) {
            this.promptText = this.scene.add.text(0, 0, 'ANSWER', {
                fontSize: '17px', color: '#ffffff', fontStyle: 'bold',
                stroke: '#000000', strokeThickness: 4,
            }).setOrigin(0.5).setDepth(884).setScrollFactor(0);
        }
        const color = Boss30.SYMBOL_COLORS[h.correct];
        const flash = h.flipped
            && (this.scene.time.now % 360) < 180;
        const g = this.promptG;
        g.clear();
        const px = this.x, py = this.y - 158;
        g.fillStyle(0x0f172a, 0.88).fillRect(px - 56, py - 56, 112, 112);
        g.lineStyle(5, flash ? 0xffffff : color, 1)
            .strokeRect(px - 56, py - 56, 112, 112);
        this.drawGlyph(g, h.correct, px, py, 38);
        // Screen banner: plate + glyph + ANSWER label, centred
        // below the boss bar / edge-strip line.
        const W = this.scene.scale.width;
        const ui = this.scene.player?.playerUI;
        const insets = ui?.safeAreaInsets?.()
            ?? { top: 0, right: 0, bottom: 0, left: 0 };
        const topY = ui?.edgeStripTop?.()
            ?? Math.max(72, insets.top + 27);
        const bx = W / 2, by = topY + 52;
        const b = this.bannerG;
        b.clear();
        b.fillStyle(0x0f172a, telegraph ? 0.88 : 0.65)
            .fillRect(bx - 92, by - 42, 184, 84);
        b.lineStyle(5, flash ? 0xffffff : color, 1)
            .strokeRect(bx - 92, by - 42, 184, 84);
        this.drawGlyph(b, h.correct, bx + 42, by, 30);
        this.promptText.setPosition(bx - 38, by).setVisible(true);
    }

    // Question code rides the row's third field offset into
    // the wire's 32..640 range (server/NetworkManager row
    // check): code = flipped*18 + perm*3 + correct (0-35),
    // h = 64 + code * 16 => 64..624.
    rowFor(h, state) {
        const code = (h.flipped ? 18 : 0) + h.perm * 3 + h.correct;
        return [Math.round(this.centreX()), Math.round(this.groundTop),
            64 + code * 16, state];
    }
    validRow(c) {
        return Number.isInteger(c[2]) && c[2] >= 64 && c[2] <= 624
            && (c[2] - 64) % 16 === 0
            && (c[3] === 0 || c[3] === 1);
    }
    hazardFromRow(r) {
        const code = (r[2] - 64) / 16;
        return {
            cx: r[0], groundTop: r[1],
            flipped: code >= 18,
            perm: Math.floor((code % 18) / 3),
            correct: code % 3,
        };
    }

    // ---------- AI ----------
    teleMs() {
        const base = this.phase === 1 ? 2600
            : this.phase === 2 ? 2200 : 2000;
        return Math.max(1500, base * this.rateMult);
    }

    beginTele(now) {
        this.cycle++;
        this.echoed = false;
        this.hazards = this.pattern();
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        // P3 decoy flip lands ~45% through the answer window,
        // always leaving over a second to re-answer.
        this.flipAt = this.phase === 3
            ? now + this.teleMs() * 0.45 : Infinity;
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle,
            correct: this.hazards[0].correct });
        playSound(this.scene, 'energysound', { detune: 500, volume: 0.3 });
        K.floatText(this, `QUESTION ${this.volley + 1} — ANSWER`,
            '#93c5fd', -130);
    }

    // The decoy flip: prompt symbol changes mid-question,
    // announced three ways (callout, chime, flashing banner
    // border via the flipped flag) on host and guests alike —
    // the new row carries the new prompt, so a guest's banner
    // flips on the same packet.
    flipPrompt(now) {
        const h = this.hazards[0];
        if (!h || h.flipped) return;
        h.correct = (h.correct + 1) % 3;
        h.flipped = true;
        this.flipAt = Infinity;
        this.note('flip', { correct: h.correct });
        playSound(this.scene, 'energysound',
            { detune: 1200, volume: 0.4 });
        K.floatText(this, 'PROMPT FLIPPED!', '#fde68a', -130);
    }

    beginDescend() {
        this.clearHazards();
        this.mode = 'descend';
        // Window cue starts at the sink, not the open: the
        // descent is the travel time a corner-camper needs to
        // reach the core before the short open clock starts.
        K.floatText(this, 'GRADING BELL — GET CLOSE', '#fde68a', -130);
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
            if (now >= this.flipAt) this.flipPrompt(now);
            this.drawHazards(this.hazards, true);
            if (now >= this.modeUntil) {
                this.mode = 'live';
                this.modeStart = now;
                this.modeUntil = now + Boss30.LIVE_MS;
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
                this.setTexture('examinerOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'SEAL OPEN — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('examiner');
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

    // Phone visibility: the zones span the whole arena floor,
    // so part of a telegraph can sit off-camera in portrait.
    // Screen-space edge strips with outward chevrons, inside the
    // safe area and below the boss bar (boss19-21 treatment).
    // Telegraph strips are dim with dark chevrons; live strips go
    // full-bright with white chevrons, matching the hazard's own
    // tele->live change. (The prompt banner sits below the top
    // strip, so the two never fight for the same pixels.)
    drawEdgeIndicators(pts, telegraph) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const R = Boss30.BAND_R;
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
            g.fillStyle(Boss30.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(Boss30.COLOR, stripAlpha)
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
            g.fillStyle(Boss30.COLOR, stripAlpha)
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
        this.promptG?.clear();
        this.bannerG?.clear();
        this.promptText?.setVisible(false);
    }


    // ---------- multiplayer ----------
    // One row per question: [centreX, groundTop,
    // 64 + code * 16, state], code packing flip flag, zone
    // permutation and correct (prompt) symbol; state 0 answer
    // window, 1 live wrong zones. The guest rebuilds the
    // zones from its own arena bounds and draws the same
    // prompt banner, so the question — decoy flip included —
    // is identical on every screen.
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
        // get the long expiry covering the longest answer
        // window on a single delta packet (the flip packet
        // refreshes it); live rows expire LIVE_MS + 200ms from
        // first sight of that exact row set, so a dropped end
        // packet cannot leave phantom hazards judging damage
        // and an identical snapshot refresh does not extend
        // them.
        K.syncRemoteRowExpiry(this, this.remoteRows, 2900,
            Boss30.LIVE_MS + 200);
        // Guest decoy-flip cue: the host's float text is local
        // to the host, so mirror it when a flipped row first
        // appears (the banner border flash rides the row too).
        const key = JSON.stringify(this.remoteRows);
        const flipped = this.remoteRows.some(
            (r) => this.hazardFromRow(r).flipped && r[3] === 0);
        if (flipped && key !== this._lastPromptKey) {
            K.floatText(this, 'PROMPT FLIPPED!', '#fde68a', -130);
            playSound(this.scene, 'energysound',
                { detune: 1200, volume: 0.4 });
        }
        this._lastPromptKey = key;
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
        if (!open) { K.guardSpark(this, Boss30.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss30.phaseFor(this.health / this.maxHealth);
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
                this.setTexture('examiner');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE EXAM HARDENS', '#fde68a', -130);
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
        this._lastPromptKey = null;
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
        // boss30RewardPaid has no relic entry, so an
        // editor/community kill pays bounty + loot only. Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            'boss30RewardPaid', 1250);
        this.dropFirstKillLoot('boss30LootDropped',
            'examiner-1', 'examiner-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss30(this.homeX, this.homeY));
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
        this.promptG?.destroy();
        this.promptG = null;
        this.bannerG?.destroy();
        this.bannerG = null;
        this.promptText?.destroy();
        this.promptText = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
