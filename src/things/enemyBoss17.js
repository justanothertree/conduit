import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE ORRERY — World 9's high-gallery boss (boss17).
//
// A brass armillary sphere hung in a tall arena, its moons on a
// fixed elliptical orbit. One readable verb, Sniper-style:
//
//  * ORBIT — the orbit path is drawn dashed and the moons sit as
//    ghosts at their start angles for ~1.1s (the telegraph),
//    then go solid and sweep the ellipse. Be where a moon is
//    NOT: the corners and the side ledges are safe, the floor
//    centre is swept as each moon dips low. The drawn moon is
//    the hit circle — no invisible damage, no projectiles.
//  * ECLIPSE — after the sweep the moons park, the sphere sinks
//    to the floor and the sun-core cracks open gold, shield
//    down: the only time it takes damage. Then it rises again.
//
// Phases (HP 480, provisional): P1 two moons, P2 three, P3 three
// faster with a shorter telegraph. Orbit direction alternates
// each cycle so the sweep never becomes pure muscle memory.
// No contact damage — the moons are the whole fight.
//
// Multiplayer: host-authoritative. Moon state rides constructs
// rows [moonX, moonY, diameter, state]: state 0 telegraph ghost,
// state 1 live, one row per moon. Guests draw the same moons
// (and the orbit ellipse around the puppet) and judge their own
// player; the open window rides shieldDown. Guest expiry is
// split by row state (K.syncRemoteRowExpiry): telegraph rows
// 1600ms, live rows a short refresh-gap budget (moons move and
// refresh every broadcast), so a dropped end packet cannot
// leave phantom moons judging damage after the sweep.
export default class Boss17 extends BaseEnemy {
    static MAX_HEALTH = 480;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0xe2e8f0;   // starlight silver — walls, orbit glow
    static ORB_R = 44;
    static RX = 340;
    static RY = 380;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss17.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const brass = open ? 0xb45309 : 0x92400e;
            const hi = open ? 0xfde68a : 0xe2e8f0;
            // Armillary rings: outer circle + two tilted ellipses.
            g.lineStyle(7, brass, 1).strokeCircle(c, c, 78);
            g.lineStyle(5, brass, 0.9).strokeEllipse(c, c, 156, 58);
            g.lineStyle(5, brass, 0.7).strokeEllipse(c, c, 58, 156);
            g.lineStyle(3, hi, 0.8).strokeCircle(c, c, 62);
            // Spokes + ring planets.
            g.lineStyle(4, brass, 1);
            for (const a of [0.4, 2.5, 4.6]) {
                g.lineBetween(c, c, c + Math.cos(a) * 78, c + Math.sin(a) * 78);
                g.fillStyle(hi, 1).fillCircle(
                    c + Math.cos(a) * 78, c + Math.sin(a) * 78, 9);
            }
            // Sun-core: sealed cyan, cracked gold when open.
            g.fillStyle(0x27272a, 1).fillCircle(c, c, 34);
            g.fillStyle(open ? 0xfbbf24 : 0x22d3ee, 1).fillCircle(c, c, 24);
            g.fillStyle(0xffffff, 1).fillCircle(c - 7, c - 7, 6);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 20, c - 30, c - 6, c + 4);
                g.lineBetween(c + 22, c - 24, c + 8, c + 16);
                g.lineBetween(c - 28, c + 18, c - 4, c + 30);
            }
            // Hanging chain + counterweight finial.
            g.lineStyle(5, 0x64748b, 1).lineBetween(c, 0, c, c - 78);
            g.fillStyle(brass, 1).fillTriangle(c - 12, F - 6, c + 12, F - 6, c, F - 30);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('orrery', false);
        make('orreryOpen', true);
    }

    constructor(scene, x, y, health = Boss17.MAX_HEALTH) {
        Boss17.ensureTextures(scene);
        super(scene, x, y, 'orrery', health);
        this.name = 'boss17';
        this.bossBarLabel = 'THE ORRERY';
        this.arenaWallColor = Boss17.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|tele|live|descend|open|winch|roar
        this.shieldDown = false;
        this.awake = false;
        this.cycle = 0;
        this.baseAngle = -Math.PI / 2;
        this.orbitDir = 1;
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss17.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('orrery');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss17.BODY, Boss17.BODY);
        this.body.setOffset((Boss17.FRAME - Boss17.BODY) / 2,
            (Boss17.FRAME - Boss17.BODY) / 2);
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
    orbitRX() {
        return Math.min(Boss17.RX, (this.arenaRight - this.arenaLeft) / 2 - 90);
    }
    orbitRY() {
        return Math.min(Boss17.RY, (this.groundTop - this.ceilingY) / 2 - 70);
    }
    orbCount() { return this.phase === 1 ? 2 : 3; }
    orbSpeed() {
        const base = this.phase === 1 ? 1.05 : this.phase === 2 ? 1.15 : 1.35;
        return base * (this.rematch ? 1.15 : 1);
    }

    // Moon centres for the current mode/clock. Telegraph moons
    // hold their start angles; live moons sweep from there.
    orbPositions(now = this.scene.time.now) {
        const n = this.orbCount();
        const swept = this.mode === 'live'
            ? this.orbitDir * this.orbSpeed() * (now - this.modeStart) / 1000
            : 0;
        const out = [];
        for (let i = 0; i < n; i++) {
            const a = this.baseAngle + swept + i * (Math.PI * 2 / n);
            out.push({
                x: this.centreX() + Math.cos(a) * this.orbitRX(),
                y: this.centreY() + Math.sin(a) * this.orbitRY(),
            });
        }
        return out;
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE ORRERY',
            'MIND THE MOONS.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown ? 'orreryOpen' : 'orrery');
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
        this.setTint(this.phase === 2 ? 0xe0e7ff : 0xfde68a);
    }

    locoAnims() { }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800, (this.phase === 3 ? 950 : 1100) * this.rateMult);
    }
    liveMs() { return (this.phase === 3 ? 3600 : 4200) * this.rateMult; }

    beginTele(now) {
        this.cycle++;
        this.orbitDir = this.cycle % 2 ? 1 : -1;
        this.baseAngle = -Math.PI / 2 + (this.cycle - 1) * 0.9;
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle, dir: this.orbitDir });
        playSound(this.scene, 'energysound', { detune: 600, volume: 0.3 });
        K.floatText(this, 'MIND THE MOONS', '#e2e8f0', -130);
    }

    tickAI() {
        const now = this.scene.time.now;
        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.centreY(), 240);
            this.clearOrbs();
            if (now > this.roarUntil) this.beginTele(now);
            return;
        }
        if (this.mode === 'tele') {
            K.driftTo(this, this.centreX(), this.centreY(), 200);
            this.drawOrbs(this.orbPositions(now), true);
            if (now >= this.modeUntil) {
                this.mode = 'live';
                this.modeStart = now;
                this.modeUntil = now + this.liveMs();
                playSound(this.scene, 'energysound', { detune: -300, volume: 0.4 });
            }
            return;
        }
        if (this.mode === 'live') {
            K.driftTo(this, this.centreX(), this.centreY(), 160);
            const orbs = this.orbPositions(now);
            this.drawOrbs(orbs, false);
            this.judgeOrbs(orbs);
            if (now >= this.modeUntil) {
                this.clearOrbs();
                this.mode = 'descend';
            }
            return;
        }
        if (this.mode === 'descend') {
            this.clearOrbs();
            K.driftTo(this, this.centreX(), this.groundTop - 92, 340);
            if (Math.hypot(this.x - this.centreX(),
                this.y - (this.groundTop - 92)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2400
                    : this.phase === 2 ? 2100 : 1800;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('orreryOpen');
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
                this.setTexture('orrery');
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

    // The moon bodies: exactly the drawn circles.
    judgeOrbs(orbs) {
        const p = this.player;
        for (const o of orbs) {
            if (K.circleHitsPlayer(p, o.x, o.y, Boss17.ORB_R)) {
                const dir = p.x >= o.x ? 1 : -1;
                K.hurt(this, 'moon', dir, 7, 900, -540);
            }
        }
    }

    // Phone visibility: the arena is wider than a portrait
    // viewport, so a moon can sweep off-camera. Screen-space
    // edge strips with outward chevrons (boss16 treatment).
    drawEdgeIndicators(orbs) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const left = orbs.some((o) => o.x + Boss17.ORB_R < view.x + 8);
        const right = orbs.some((o) => o.x - Boss17.ORB_R > view.x + view.width - 8);
        const top = orbs.some((o) => o.y + Boss17.ORB_R < view.y + 8);
        g.setVisible(left || right || top);
        if (!left && !right && !top) return;
        const W = this.scene.scale.width, H = this.scene.scale.height;
        // Inside the safe area + below the boss bar (playerUI
        // edge-strip geometry): the old fixed x=26 / W-26
        // full-height strips sat under a landscape notch and
        // crossed the bar's ends, and the top strip at y=21-31
        // sat inside the top HUD / boss bar.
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
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(Boss17.COLOR, 0.85)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(0x334155, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        if (top) {
            const x0 = insets.left, x1 = W - insets.right;
            g.fillStyle(Boss17.COLOR, 0.85)
                .fillRect(x0, topY - 5, x1 - x0, 10);
            g.fillStyle(0x334155, 0.95);
            for (let x = x0 + 70; x < x1 - 40; x += 110) {
                g.fillTriangle(x, topY - 22, x - 15, topY - 4,
                    x + 15, topY - 4);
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

    drawOrbs(orbs, telegraph) {
        if (!this.orbG?.active) {
            this.orbG = this.scene.add.graphics().setDepth(846);
        }
        this.drawEdgeIndicators(orbs);
        const g = this.orbG;
        g.clear();
        // The orbit ellipse is centred on the ARENA centre on
        // every client — never on the sprite. A guest puppet
        // lerps to the host's body, which sinks to the floor for
        // the eclipse window and roars there on a phase change;
        // centring the dashed telegraph on this.y drew the whole
        // orbit ~150-200px too low for guests after a floor
        // phase roar, while the moon rows (judged damage) stayed
        // on the true orbit. The arena bounds are computed from
        // the same tilemap on activate, so centreX/centreY agree
        // host and guest. Recorded for the mp-test regression.
        const cx = this.centreX();
        const cy = this.centreY();
        this.lastOrbitCentre = { x: cx, y: cy };
        // Dashed orbit ellipse: the exact path the moons sweep.
        g.lineStyle(3, Boss17.COLOR, telegraph ? 0.75 : 0.4);
        const SEG = 72;
        for (let i = 0; i < SEG; i += 2) {
            const a0 = i / SEG * Math.PI * 2;
            const a1 = (i + 1) / SEG * Math.PI * 2;
            g.lineBetween(
                cx + Math.cos(a0) * this.orbitRX(),
                cy + Math.sin(a0) * this.orbitRY(),
                cx + Math.cos(a1) * this.orbitRX(),
                cy + Math.sin(a1) * this.orbitRY());
        }
        for (const o of orbs) {
            // Spoke from the sphere itself to each moon.
            g.lineStyle(3, 0x94a3b8, telegraph ? 0.5 : 0.35);
            g.lineBetween(this.x, this.y, o.x, o.y);
            if (telegraph) {
                g.fillStyle(Boss17.COLOR, 0.16)
                    .fillCircle(o.x, o.y, Boss17.ORB_R);
                g.lineStyle(4, Boss17.COLOR, 1)
                    .strokeCircle(o.x, o.y, Boss17.ORB_R);
                g.fillStyle(0xffffff, 0.95).fillCircle(o.x, o.y, 7);
            } else {
                g.fillStyle(0xcbd5e1, 0.92).fillCircle(o.x, o.y, Boss17.ORB_R);
                g.fillStyle(0x94a3b8, 0.9)
                    .fillCircle(o.x - 14, o.y - 10, 10)
                    .fillCircle(o.x + 16, o.y + 14, 8)
                    .fillCircle(o.x + 8, o.y - 20, 6);
                g.lineStyle(4, 0xffffff, 0.95)
                    .strokeCircle(o.x, o.y, Boss17.ORB_R);
            }
        }
    }

    clearOrbs() {
        this.orbG?.clear();
        this.edgeG?.clear();
        this.edgeG?.setVisible(false);
    }

    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, 0xe2e8f0); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss17.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                this.setTexture('orrery');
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
        return this.orbPositions().map((o) => [
            Math.round(o.x), Math.round(o.y), Boss17.ORB_R * 2, state]);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.slice(0, 3).every(Number.isFinite)
            && c[2] >= 32 && c[2] <= 640
            && Number.isInteger(c[3]) && c[3] >= 0 && c[3] <= 1);
        // Split expiry (K.syncRemoteRowExpiry): telegraph rows
        // 1600ms (constant 1100ms window, delta-synced once,
        // next refresh the volatile ~1s snapshot). Live moons
        // move ~30px per 83ms broadcast, so their expiry is a
        // 500ms refresh-gap budget (~6 missed broadcasts), NOT
        // liveMs+200: the 4200ms sweep length as an expiry
        // would leave frozen phantom moons judging damage for
        // seconds if the end packet dropped.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1600, 500);
    }

    tickRemoteConstructs() {
        const rows = K.liveRemoteRows(this);
        const tele = rows.tele.map((r) => ({ x: r[0], y: r[1] }));
        const live = rows.live.map((r) => ({ x: r[0], y: r[1] }));
        if (!tele.length && !live.length) {
            this.clearOrbs();
            return;
        }
        if (tele.length) this.drawOrbs(tele, true);
        if (live.length) {
            this.drawOrbs(live, false);
            this.judgeOrbs(live);
        }
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.clearConstructs();
        if (!remote && this.introShown) {
            this.awake = true;
            this.beginTele(this.scene?.time?.now ?? 0);
        }
    }

    clearConstructs() {
        this.remoteRows = [];
        K.clearRemoteRowExpiry(this);
        this.clearOrbs();
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player,
            'boss17RewardPaid', 750);
        this.dropFirstKillLoot('boss17LootDropped',
            'w9boss-1', 'w9boss-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss17(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.orbG?.destroy();
        this.orbG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
