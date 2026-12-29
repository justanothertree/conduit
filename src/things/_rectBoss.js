import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// Shared engine for the rect bosses (31-39). One
// readable verb each, Sniper-style: dashed telegraph rects are
// EXACTLY the live hit rects, no contact damage, no
// projectiles, shielded except during a long gold punish
// window after every pattern. Hazards are arena-relative and
// ride one constructs row [centreX, groundTop, 64+code*16,
// state] (state 0 telegraph, 1 live), so guests rebuild the
// identical rects from their own arena bounds and judge their
// own player — guest telegraph parity by construction. Guest
// expiry is split by row state (K.syncRemoteRowExpiry):
// telegraph rows cover the longest window on one delta packet,
// live rows expire LIVE_MS+200 from first sight so a dropped
// end packet cannot leave phantom damage. Edge strips mark
// off-screen hazard extents (360px portrait included), so
// nothing hits from off-screen without an on-screen tell.
// Subclasses supply: statics (MAX_HEALTH/COLOR/LABEL/SUBTITLE/
// OPEN_TEXT/TELE/LIVE_MS/VOLLEYS/TEXTURE/OPEN_TEXTURE),
// pattern() -> [{code}], rectsFor(hazard) -> [{x0,x1,y0,y1}],
// and optionally judgeHazards/drawHazardShape/teleText.
// Nothing here touches player movement/physics.
export default class RectBoss extends BaseEnemy {
    static LIVE_MS = 650;
    static VOLLEYS = 3;
    static TELE = [1400, 1250, 1150];
    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    constructor(scene, x, y, health) {
        const C = new.target; // this.constructor is illegal pre-super
        C.ensureTextures(scene);
        super(scene, x, y, C.TEXTURE, health ?? C.MAX_HEALTH);
        this.name = C.TYPE;
        this.bossBarLabel = C.LABEL;
        this.arenaWallColor = C.COLOR;
        this.damage = 0; // no contact-damage cheapness
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle';
        this.shieldDown = false;
        this.awake = false;
        this.cycle = 0;
        this.volley = 0;
        this.hazards = [];
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health, rematch = false) {
        const C = this.constructor;
        super.activate(x, y, health ?? C.MAX_HEALTH);
        this.homeX = x; this.homeY = y;
        this.setDepth(860);
        this.setTexture(C.TEXTURE);
        this.body.setAllowGravity(false);
        this.body.setSize(84, 84);
        this.body.setOffset((192 - 84) / 2, (192 - 84) / 2);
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
    teleText() { return this.constructor.TELE_TEXT; }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const C = this.constructor;
        const wasIntro = this.introShown;
        this.tryBossIntro(C.LABEL, C.SUBTITLE,
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, C.OPEN_TEXT, '#fde68a', -120);
                playSound(this.scene, 'energysound', { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown ? C.OPEN_TEXTURE : C.TEXTURE);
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
        this.setTint(this.phase === 2 ? 0xfde68a : 0xfca5a5);
    }
    locoAnims() { }

    hazardPoints(hazards) {
        return hazards.flatMap((h) => this.rectsFor(h).flatMap((r) => [
            { x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 },
            { x: r.x0, y: r.y1 }, { x: r.x1, y: r.y1 }]));
    }

    judgeHazards(hazards) {
        const p = this.player;
        for (const h of hazards) {
            for (const r of this.rectsFor(h)) {
                if (K.rectHitsPlayer(p, r.x0, r.y0, r.x1, r.y1)) {
                    const dir = p.x >= (r.x0 + r.x1) / 2 ? 1 : -1;
                    K.hurt(this, 'hazard', dir, 7, 900, -540);
                    return;
                }
            }
        }
    }

    drawHazardShape(g, r, telegraph) {
        const C = this.constructor;
        if (telegraph) {
            // Milestone B readability polish (bosses31-39): a
            // dark backing stroke under a thicker dashed
            // outline + brighter fill, so telegraphs read at
            // 360px portrait/landscape on any biome palette.
            // Shape is unchanged — outline sits on the exact
            // hit rect edge.
            g.fillStyle(C.COLOR, 0.2).fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
            g.lineStyle(9, 0x111827, 0.85)
                .strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
            g.lineStyle(6, C.COLOR, 0.98);
            const dash = (x0, y0, x1, y1) => {
                const d = Math.hypot(x1 - x0, y1 - y0);
                const steps = Math.max(1, Math.floor(d / 44));
                for (let i = 0; i < steps; i++) {
                    const t0 = i / steps, t1 = t0 + 0.58 / steps;
                    g.lineBetween(x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0,
                        x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1);
                }
            };
            dash(r.x0, r.y0, r.x1, r.y0); dash(r.x1, r.y0, r.x1, r.y1);
            dash(r.x1, r.y1, r.x0, r.y1); dash(r.x0, r.y1, r.x0, r.y0);
        } else {
            g.fillStyle(C.COLOR, 0.45).fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
            g.lineStyle(5, 0xffffff, 0.95)
                .strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
        }
    }

    drawHazards(hazards, telegraph, append = false) {
        if (!this.hazG?.active) this.hazG = this.scene.add.graphics().setDepth(846);
        if (!append) this.drawEdgeIndicators(this.hazardPoints(hazards), telegraph);
        const g = this.hazG;
        if (!append) g.clear();
        for (const h of hazards) {
            this.lastHazardCentre = { x: h.cx ?? this.centreX(), y: h.groundTop ?? this.groundTop };
            for (const r of this.rectsFor(h)) this.drawHazardShape(g, r, telegraph, h);
            this.drawSafeMarks?.(g, h, telegraph);
        }
    }

    teleMs() {
        const base = this.constructor.TELE[this.phase - 1] ?? 1150;
        return Math.max(950, base * this.rateMult);
    }

    beginTele(now) {
        this.cycle++;
        this.hazards = this.pattern().map((h) => ({
            ...h, cx: Math.round(this.centreX()), groundTop: Math.round(this.groundTop),
        }));
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle, code: this.hazards[0]?.code });
        playSound(this.scene, 'energysound', { detune: 600, volume: 0.3 });
        K.floatText(this, this.teleText(), '#fde68a', -130);
    }

    beginDescend() {
        this.clearHazards();
        this.mode = 'descend';
        K.floatText(this, 'CORE SINKING — GET CLOSE', '#fde68a', -130);
    }

    tickAI() {
        const C = this.constructor;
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
                this.mode = 'live'; this.modeStart = now;
                this.modeUntil = now + C.LIVE_MS;
                playSound(this.scene, 'energysound', { detune: -100, volume: 0.45 });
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
                if (this.volley >= C.VOLLEYS) { this.volley = 0; this.beginDescend(); }
                else this.beginTele(now);
            }
            return;
        }
        if (this.mode === 'descend') {
            this.clearHazards();
            K.driftTo(this, this.centreX(), this.groundTop - 92, 340);
            if (Math.hypot(this.x - this.centreX(), this.y - (this.groundTop - 92)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2700 : this.phase === 2 ? 2400 : 2200; // B polish: longer punish
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture(C.OPEN_TEXTURE);
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, C.OPEN_TEXT, '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture(C.TEXTURE);
                this.restoreTint();
            }
            return;
        }
        if (this.mode === 'winch') {
            K.driftTo(this, this.centreX(), this.centreY(), 320);
            if (Math.hypot(this.x - this.centreX(), this.y - this.centreY()) < 36) {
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

    // Screen-space edge strips for off-camera hazard extents
    // (boss19-30 treatment): dim dashed-style in telegraph,
    // full-bright live, inside the safe area below the boss bar.
    drawEdgeIndicators(pts, telegraph) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics().setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const R = 55;
        const left = pts.some((pt) => pt.x + R < view.x + 8);
        const right = pts.some((pt) => pt.x - R > view.x + view.width - 8);
        const top = pts.some((pt) => pt.y + R < view.y + 8);
        const bottom = pts.some((pt) => pt.y - R > view.y + view.height - 8);
        this.lastEdge = { left, right, top, bottom, telegraph };
        g.setVisible(left || right || top || bottom);
        if (!left && !right && !top && !bottom) return;
        const W = this.scene.scale.width, H = this.scene.scale.height;
        const ui = this.scene.player?.playerUI;
        const insets = ui?.safeAreaInsets?.() ?? { top: 0, right: 0, bottom: 0, left: 0 };
        const lx = ui?.edgeStripLeft?.() ?? Math.max(26, insets.left + 24);
        const rx = ui?.edgeStripRight?.() ?? W - Math.max(26, insets.right + 24);
        const topY = ui?.edgeStripTop?.() ?? Math.max(72, insets.top + 27);
        const y0 = topY - 5, y1 = H - insets.bottom;
        const stripAlpha = telegraph ? 0.55 : 0.95;
        const chev = telegraph ? 0x1c1917 : 0xffffff;
        const color = this.constructor.COLOR;
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(color, stripAlpha).fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15, x + dir * 4, y + 15);
            }
        }
        const x0 = insets.left, x1 = W - insets.right;
        if (top) {
            g.fillStyle(color, stripAlpha).fillRect(x0, topY - 5, x1 - x0, 10);
            g.fillStyle(chev, 0.95);
            for (let x = x0 + 70; x < x1 - 40; x += 110) {
                g.fillTriangle(x, topY - 22, x - 15, topY - 4, x + 15, topY - 4);
            }
        }
        if (bottom) {
            const botY = ui?.edgeStripBottom?.() ?? H - Math.max(72, insets.bottom + 27);
            g.fillStyle(color, stripAlpha).fillRect(x0, botY - 5, x1 - x0, 10);
            g.fillStyle(chev, 0.95);
            for (let x = x0 + 70; x < x1 - 40; x += 110) {
                g.fillTriangle(x, botY + 22, x - 15, botY + 4, x + 15, botY + 4);
            }
        }
    }

    clearHazards() {
        this.hazG?.clear();
        this.edgeG?.clear();
        this.edgeG?.setVisible(false);
    }

    rowFor(h, state) {
        return [Math.round(h.cx ?? this.centreX()),
            Math.round(h.groundTop ?? this.groundTop),
            64 + h.code * 16, state];
    }
    validRow(c) {
        return Number.isInteger(c[2]) && c[2] >= 64 && c[2] <= 624
            && (c[2] - 64) % 16 === 0 && (c[3] === 0 || c[3] === 1);
    }
    hazardFromRow(r) {
        return { cx: r[0], groundTop: r[1], code: (r[2] - 64) / 16 };
    }
    netConstructs() {
        if (this.mode !== 'tele' && this.mode !== 'live') return [];
        const state = this.mode === 'tele' ? 0 : 1;
        return this.hazards.map((h) => this.rowFor(h, state));
    }
    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.every(Number.isFinite) && this.validRow(c));
        const teleMax = Math.max(...this.constructor.TELE) + 500;
        K.syncRemoteRowExpiry(this, this.remoteRows, teleMax,
            this.constructor.LIVE_MS + 200);
    }
    tickRemoteConstructs() {
        const rows = K.liveRemoteRows(this);
        const tele = rows.tele.map((r) => this.hazardFromRow(r));
        const live = rows.live.map((r) => this.hazardFromRow(r));
        if (!tele.length && !live.length) { this.clearHazards(); return; }
        if (live.length) this.drawHazards(live, false);
        if (tele.length) this.drawHazards(tele, true, live.length > 0);
        if (live.length) this.judgeHazards(live);
    }

    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, this.constructor.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = RectBoss.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                this.shieldDown = false;
                this.clearHazards();
                this.setTexture(this.constructor.TEXTURE);
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, this.constructor.PHASE_TEXT, '#fde68a', -130);
                this.restoreTint();
            }
        }
        return ok;
    }
    applyDamage(x, y, damage = 1) { return super.applyDamage(x, y, damage, 0); }

    // No contact push (Milestone A fix 1): bosses 31-39 must
    // never set player velocity — movement feel is untouchable
    // and these bosses deal no contact damage (Boss6 precedent).
    playerCollide() { }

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
        const C = this.constructor;
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        // No relic (Clockwright precedent, flagged for Evan):
        // bounty + loot only on editor/community kills; Arena
        // kills pay nothing (scene.bossArena guards).
        this.payBossBounty(player ?? this.scene.player,
            `${C.TYPE}RewardPaid`, C.BOUNTY);
        this.dropFirstKillLoot(`${C.TYPE}LootDropped`,
            `${C.TYPE}-1`, `${C.TYPE}-2`, 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.[C.SPAWN_METHOD](this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.hazG?.destroy(); this.hazG = null;
        this.edgeG?.destroy(); this.edgeG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
