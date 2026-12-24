import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE BELLWRIGHT — World 8's wide-hall boss (boss16).
//
// A great cast bell chained over a long hall (NOT a shaft: the
// fight is horizontal). One readable verb, Sniper-style:
//
//  * COLUMNS — resonance pillars glow as ghost bands across the
//    full hall height at marked slots for ~1.15s (the telegraph),
//    then toll solid. Be standing BETWEEN the bands. The drawn
//    band is the hit band — no invisible damage, and jumping does
//    not help (the band is ceiling-to-floor), so the counter is
//    purely positional: read the slots, step into a gap.
//  * WINDOW — after a set of volleys the bell winches down to the
//    floor, cracked open with its gold clapper-core exposed,
//    shield down: the only time it takes damage. Then it hauls
//    back up.
//
// Phases (HP 460, provisional): P1 two columns per volley, P2
// three, P3 three with faster telegraphs. No contact damage, no
// projectiles — the columns are the whole fight. Six slots across
// the arena; adjacent columns still leave an 85px+ gap (player
// body is ~40px), and no pattern covers every slot.
//
// Multiplayer: host-authoritative. Column state rides constructs
// rows [centreX, groundTop, width, state]: state 0 telegraph,
// state 1 live, one row per column. Guests draw the same bands
// from their own arena bounds and judge their own player; the
// open window rides shieldDown. Guest expiry is split by row
// state (K.syncRemoteRowExpiry): telegraph rows 1500ms, live
// rows live duration + 200ms, so a dropped end packet cannot
// keep judging column damage past the real volley end.
export default class Boss16 extends BaseEnemy {
    static MAX_HEALTH = 460;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0xfacc15;   // bell gold — arena walls, column glow
    static SLOTS = 6;
    static COLUMN_W = 96;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss16.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Chains up out of frame to the yoke.
            g.lineStyle(6, 0x475569, 1);
            g.lineBetween(c - 40, 0, c - 14, 34);
            g.lineBetween(c + 40, 0, c + 14, 34);
            g.fillStyle(0x334155, 1).fillRect(c - 58, 26, 116, 14);
            // The bell: crown, flared skirt, thick rim.
            const bronze = open ? 0x92600a : 0x854d0e;
            const hi = open ? 0xfde68a : 0xfacc15;
            g.fillStyle(bronze, 1);
            g.fillTriangle(c - 26, 40, c + 26, 40, c + 44, 118);
            g.fillTriangle(c - 26, 40, c - 44, 118, c + 44, 118);
            g.fillEllipse(c, 52, 62, 34);
            g.lineStyle(5, hi, 0.85);
            g.lineBetween(c - 38, 104, c + 38, 104);
            g.fillStyle(bronze, 1).fillRect(c - 52, 116, 104, 16);
            g.lineStyle(4, hi, 0.9).strokeRect(c - 52, 116, 104, 16);
            // Sound holes + rivets on the skirt.
            g.fillStyle(0x422006, 1);
            for (const dx of [-30, -10, 10, 30]) {
                g.fillCircle(c + dx, 88, 5);
            }
            // Clapper core under the rim: sealed cyan, cracked
            // gold when open — the hit target reads at a glance.
            g.fillStyle(0x27272a, 1).fillCircle(c, 146, 26);
            g.fillStyle(open ? 0xfbbf24 : 0x22d3ee, 1).fillCircle(c, 146, 17);
            g.fillStyle(0xffffff, 1).fillCircle(c - 5, 141, 5);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 18, 48, c - 4, 84);
                g.lineBetween(c + 20, 52, c + 6, 92);
                g.lineBetween(c - 30, 96, c - 12, 116);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('bellwright', false);
        make('bellwrightOpen', true);
    }

    constructor(scene, x, y, health = Boss16.MAX_HEALTH) {
        Boss16.ensureTextures(scene);
        super(scene, x, y, 'bellwright', health);
        this.name = 'boss16';
        this.bossBarLabel = 'THE BELLWRIGHT';
        this.arenaWallColor = Boss16.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|tele|live|descend|open|winch|roar
        this.shieldDown = false;
        this.awake = false;
        this.volleyCount = 0;
        this.columns = [];   // slot indices of the current volley
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss16.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('bellwright');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss16.BODY, Boss16.BODY);
        this.body.setOffset((Boss16.FRAME - Boss16.BODY) / 2,
            (Boss16.FRAME - Boss16.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.shieldDown = false;
        this.volleyCount = 0;
        this.columns = [];
        this.unlockBossArena();
        this.clearConstructs();
        K.computeArena(this, x, y);
        // The hall is 960px floor-to-ceiling — taller than
        // computeArena's 900px ceiling scan, which fell back to
        // a ceiling above the real one (columns/lock/hover all
        // poked through the roof tiles). Re-probe up the spawn
        // column to the first solid tile.
        const walls = this.scene.walls;
        if (walls) {
            for (let py = this.groundTop - 96; py > this.groundTop - 1500; py -= 16) {
                const t = walls.getTileAtWorldXY(x, py);
                if (t && t.index !== -1) { this.ceilingY = t.pixelY + 32; break; }
            }
        }
        if (this.ceilingY > y - 200) this.ceilingY = Math.max(0, y - 640);
        this.setPosition(this.centreX(), this.hoverY());
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    centreX() { return (this.arenaLeft + this.arenaRight) / 2; }
    hoverY() { return this.ceilingY + 170; }
    slotX(slot) {
        const w = this.arenaRight - this.arenaLeft;
        return this.arenaLeft + (slot + 0.5) * (w / Boss16.SLOTS);
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE BELLWRIGHT',
            'STAND BETWEEN THE COLUMNS.',
            K.insideTrigger(this), K.introLockRects(this));
        this.drawChains();
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown
                ? 'bellwrightOpen' : 'bellwright');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.beginVolley(this.scene.time.now);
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
        this.setTint(this.phase === 2 ? 0xfde68a : 0xfacc15);
    }

    locoAnims() { }

    drawChains() {
        if (!this.chainG?.active) {
            this.chainG = this.scene.add.graphics().setDepth(855);
        }
        const g = this.chainG;
        g.clear();
        const ax = this.centreX(), ay = this.ceilingY;
        g.lineStyle(5, 0x64748b, 0.9);
        g.lineBetween(ax - 70, ay, this.x - 36, this.y - 62);
        g.lineBetween(ax + 70, ay, this.x + 36, this.y - 62);
        g.fillStyle(0x1e293b, 1).fillRect(ax - 100, ay - 4, 200, 12);
        g.fillStyle(Boss16.COLOR, 1);
        g.fillCircle(ax - 70, ay + 6, 8).fillCircle(ax + 70, ay + 6, 8);
    }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800, (this.phase === 3 ? 950 : 1150) * this.rateMult);
    }
    liveMs() { return this.phase === 3 ? 800 : 900; }
    // Column slot patterns per phase. Consecutive patterns always
    // share a safe gap within one slot-step (~181px, under a
    // second's run), so a player who read the last volley can
    // always reach safety inside the telegraph.
    patternSequence() {
        return this.phase === 1 ? [[1, 4], [2, 5], [0, 3]]
            : this.phase === 2 ? [[0, 2, 4], [1, 3, 5], [0, 3, 5]]
            : [[1, 2, 4], [0, 3, 4], [2, 3, 5]];
    }
    volleysPerCycle() { return this.phase === 1 ? 2 : 3; }

    beginVolley(now) {
        const seq = this.patternSequence();
        this.columns = seq[this.volleyCount % seq.length];
        this.mode = 'tele';
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { columns: [...this.columns] });
        playSound(this.scene, 'energysound', { detune: 300, volume: 0.35 });
        K.floatText(this, 'STAND BETWEEN', '#fde68a', 130);
    }

    tickAI() {
        const now = this.scene.time.now;
        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.hoverY(), 240);
            this.clearColumns();
            if (now > this.roarUntil) { this.volleyCount = 0; this.beginVolley(now); }
            return;
        }
        if (this.mode === 'tele') {
            K.driftTo(this, this.centreX(), this.hoverY(), 200);
            this.drawColumns(this.columns.map((s) => this.slotX(s)), true);
            if (now >= this.modeUntil) {
                this.mode = 'live';
                this.modeUntil = now + this.liveMs();
                playSound(this.scene, 'energysound', { detune: -500, volume: 0.45 });
                this.scene.cameras.main.shake(120, 0.003);
            }
            return;
        }
        if (this.mode === 'live') {
            K.driftTo(this, this.centreX(), this.hoverY(), 160);
            const xs = this.columns.map((s) => this.slotX(s));
            this.drawColumns(xs, false);
            this.judgeColumns(xs);
            if (now >= this.modeUntil) {
                this.clearColumns();
                this.volleyCount++;
                if (this.volleyCount >= this.volleysPerCycle()) {
                    this.volleyCount = 0;
                    this.mode = 'descend';
                } else {
                    this.beginVolley(now);
                }
            }
            return;
        }
        if (this.mode === 'descend') {
            this.clearColumns();
            K.driftTo(this, this.centreX(), this.groundTop - 92, 340);
            if (Math.hypot(this.x - this.centreX(),
                this.y - (this.groundTop - 92)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2400
                    : this.phase === 2 ? 2100 : 1800;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('bellwrightOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(180, 0.004);
                K.floatText(this, 'CORE OPEN — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('bellwright');
                this.restoreTint();
            }
            return;
        }
        if (this.mode === 'winch') {
            K.driftTo(this, this.centreX(), this.hoverY(), 320);
            if (Math.hypot(this.x - this.centreX(),
                this.y - this.hoverY()) < 36) {
                this.beginVolley(now);
            }
            return;
        }
        this.setVelocity(0, 0);
    }

    // The column bodies: full hall height, exactly as drawn.
    judgeColumns(xs) {
        const p = this.player;
        for (const cx of xs) {
            if (K.rectHitsPlayer(p, cx - Boss16.COLUMN_W / 2, this.ceilingY,
                cx + Boss16.COLUMN_W / 2, this.groundTop, 2)) {
                const dir = p.x >= cx ? 1 : -1;
                K.hurt(this, 'column', dir, 7, 900, -540);
            }
        }
    }

    // Phone visibility: the hall is wider than a portrait
    // viewport, so a telegraphed column can sit off-camera
    // left/right (the player must know a column is coming from
    // that side before stepping into it). Screen-space edge
    // strips with outward chevrons, same treatment as the
    // Floodwarden's horizontal strip rotated. Telegraph/live
    // rendering only — camera and movement untouched.
    drawEdgeIndicators(xs) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const left = xs.some((x) => x + Boss16.COLUMN_W / 2 < view.x + 8);
        const right = xs.some((x) => x - Boss16.COLUMN_W / 2 > view.x + view.width - 8);
        g.setVisible(left || right);
        if (!left && !right) return;
        const W = this.scene.scale.width, H = this.scene.scale.height;
        // Inside the safe area + starting below the boss bar
        // (playerUI edge-strip geometry): the old fixed x=26 /
        // W-26 full-height strips sat under a landscape notch
        // and crossed the bar's ends on narrow screens.
        const ui = this.scene.player?.playerUI;
        const insets = ui?.safeAreaInsets?.()
            ?? { top: 0, right: 0, bottom: 0, left: 0 };
        const lx = ui?.edgeStripLeft?.()
            ?? Math.max(26, insets.left + 24);
        const rx = ui?.edgeStripRight?.()
            ?? W - Math.max(26, insets.right + 24);
        const y0 = (ui?.edgeStripTop?.()
            ?? Math.max(72, insets.top + 27)) - 5;
        const y1 = H - insets.bottom;
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(Boss16.COLOR, 0.85)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(0xffffff, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
    }

    // Boss bar: the bell hovers high in a wide hall, so the base
    // distance gate can drop the bar for a player at a wall.
    // Inside the arena after the intro, the bar stays (boss15).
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

    drawColumns(xs, telegraph) {
        if (!this.colG?.active) {
            this.colG = this.scene.add.graphics().setDepth(846);
        }
        this.drawEdgeIndicators(xs);
        const g = this.colG;
        g.clear();
        const top = this.ceilingY, h = this.groundTop - this.ceilingY;
        for (const cx of xs) {
            const x0 = cx - Boss16.COLUMN_W / 2;
            if (telegraph) {
                // Ghost band + bright edges + down-chevrons:
                // where the column will toll, readable at a glance.
                g.fillStyle(Boss16.COLOR, 0.13).fillRect(x0, top, Boss16.COLUMN_W, h);
                g.lineStyle(4, Boss16.COLOR, 1);
                g.lineBetween(x0, top, x0, this.groundTop);
                g.lineBetween(x0 + Boss16.COLUMN_W, top,
                    x0 + Boss16.COLUMN_W, this.groundTop);
                g.fillStyle(0xffffff, 0.95);
                for (let y = top + 70; y < this.groundTop - 40; y += 140) {
                    g.fillTriangle(cx, y + 22, cx - 15, y, cx + 15, y);
                }
            } else {
                g.fillStyle(0xeab308, 0.42).fillRect(x0, top, Boss16.COLUMN_W, h);
                g.fillStyle(0xfde047, 0.55)
                    .fillRect(cx - 10, top, 20, h);
                g.lineStyle(4, 0xfef9c3, 1);
                g.lineBetween(x0, top, x0, this.groundTop);
                g.lineBetween(x0 + Boss16.COLUMN_W, top,
                    x0 + Boss16.COLUMN_W, this.groundTop);
            }
        }
    }

    clearColumns() {
        this.colG?.clear();
        this.edgeG?.clear();
        this.edgeG?.setVisible(false);
    }

    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, 0xfde68a); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss16.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                this.setTexture('bellwright');
                this.scene.cameras.main.shake(200, 0.004);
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
    netConstructs() {
        if (this.mode !== 'tele' && this.mode !== 'live') return [];
        const state = this.mode === 'tele' ? 0 : 1;
        return this.columns.map((s) => [
            Math.round(this.slotX(s)), Math.round(this.groundTop),
            Boss16.COLUMN_W, state]);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.slice(0, 3).every(Number.isFinite)
            && c[2] >= 32 && c[2] <= 640
            && Number.isInteger(c[3]) && c[3] >= 0 && c[3] <= 1);
        // Split expiry (K.syncRemoteRowExpiry): telegraph rows
        // 1500ms (constant 1150ms window, delta-synced once,
        // next refresh the volatile ~1s snapshot); live rows
        // liveMs max + 200ms (900+200) from first sight, so a
        // dropped end packet stops judging columns ~200ms
        // after the real volley end instead of 1500ms after
        // the last snapshot refresh.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1500, 1100);
    }

    tickRemoteConstructs() {
        const rows = K.liveRemoteRows(this);
        const tele = rows.tele.map((r) => r[0]);
        const live = rows.live.map((r) => r[0]);
        if (!tele.length && !live.length) {
            this.clearColumns();
            return;
        }
        if (tele.length) this.drawColumns(tele, true);
        if (live.length) {
            this.drawColumns(live, false);
            this.judgeColumns(live);
        }
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.clearConstructs();
        if (!remote && this.introShown) {
            this.awake = true;
            this.volleyCount = 0;
            this.beginVolley(this.scene?.time?.now ?? 0);
        }
    }

    clearConstructs() {
        this.remoteRows = [];
        K.clearRemoteRowExpiry(this);
        // clearColumns, not just colG: the screen-edge strips are
        // part of the telegraph (boss15 lesson).
        this.clearColumns();
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player,
            'boss16RewardPaid', 700);
        this.dropFirstKillLoot('boss16LootDropped',
            'w8boss-1', 'w8boss-2', 'CardFalcion');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss16(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.colG?.destroy();
        this.colG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.chainG?.destroy();
        this.chainG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
