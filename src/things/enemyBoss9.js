import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE SNIPER — a laser-curtain boss (Yalo, 2026-12-07).
//
// It rides a moving platform across the top half of the arena, dug in
// behind a bunker shield. It fights in WAVES of laser sweeps: each
// sweep is a full-height vertical curtain of laser that crosses the
// whole room, with ONE gap in it:
//  * LOW gap  (cyan, floor up to ~130px): stay on the floor, do NOT jump.
//  * HIGH gap (orange, a window ~105-255px up): JUMP through it — a plain
//    ground jump (144px rise) puts the whole player inside the window.
// Every sweep glows at its start edge for 0.8/0.7/0.6s with its gap
// marked and an arrow, before it moves. Sweeps in a wave follow each
// other with SHRINKING gaps (P1 1.6s → P3 0.8s between starts), always
// the same direction within a wave, and never closer than 0.8s, so a
// jump (1.27s airtime) always lands before the next crossing when the
// player runs with the sweep.
//
// The reset beat: 1.5s after the last sweep of a wave goes live (its
// tail may still be crossing the room) the platform dips to
// ~170px above the floor and the Sniper POPS OUT of the bunker (gold,
// shield down) for a short hit window (2.0/1.7/1.4s) — the only time it
// takes damage. Low enough for a jump+melee hit, or throw at it.
//
// Phases (HP 380, restored 2026-12-10 — Evan: best boss): P1 2-sweep waves, P2 3, P3 4 with tighter gaps and
// a narrower window. No contact damage, no projectiles.
//
// Body: 52x52 centred in a 160x160 frame; floats (no gravity, no tile
// collision) and is clamped to the arena box, so it can't wedge.
//
// Multiplayer: host-authoritative. Sweeps ride constructs rows
// [x, gapCentreY, gapH, state] (0 telegraph, 1 live); non-hosts draw
// the same curtains and judge their own player. The pop-out window
// rides shieldDown; the platform follows the synced boss position.
export default class Boss9 extends BaseEnemy {
    static MAX_HEALTH = 380;
    static FRAME = 160;
    static BODY = 52;
    static COLOR = 0xf87171;   // red — arena walls, laser
    static LOW = 0x22d3ee;
    static HIGH = 0xfb923c;
    static BEAM_W = 16;
    static MAX_SWEEPS = 4;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss9.FRAME, c = F / 2;
        const make = (key, out) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Bunker dome (hidden) or the gunner standing up (out).
            if (!out) {
                g.fillStyle(0x3f3f46, 1).fillEllipse(c, c + 30, 120, 70);
                g.fillStyle(0x52525b, 1).fillRect(c - 60, c + 30, 120, 20);
                g.fillStyle(0xf87171, 1).fillRect(c - 22, c + 14, 44, 6); // visor slit
                g.lineStyle(4, 0x18181b, 1).lineBetween(c + 20, c + 18, c + 70, c + 10); // barrel
            } else {
                g.fillStyle(0x1f2937, 1).fillRect(c - 18, c - 26, 36, 52);       // torso
                g.fillStyle(0x374151, 1).fillCircle(c, c - 38, 16);             // head
                g.fillStyle(0xfbbf24, 1).fillRect(c - 12, c - 42, 24, 6);       // gold visor
                g.lineStyle(6, 0x111827, 1).lineBetween(c + 10, c - 10, c + 64, c - 20); // rifle
                g.fillStyle(0xf87171, 1).fillCircle(c + 64, c - 20, 4);
                g.fillStyle(0x3f3f46, 1).fillRect(c - 60, c + 36, 120, 14);     // bunker rim
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('sniperHidden', false);
        make('sniperOut', true);
    }

    constructor(scene, x, y, health = Boss9.MAX_HEALTH) {
        Boss9.ensureTextures(scene);
        super(scene, x, y, 'sniperHidden', health);
        this.name = 'boss9';
        this.bossBarLabel = 'THE SNIPER';
        this.arenaWallColor = Boss9.COLOR;
        this.damage = 0;
        this.knockPower = 200;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle';   // idle | aim | wave | reset | roar
        this.sweeps = [];
        this.remoteSweeps = [];
        this.shieldDown = false;
        this.awake = false;
        this.stats = { waves: 0, sweeps: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss9.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setDepth(860);
        this.setTexture('sniperHidden');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss9.BODY, Boss9.BODY);
        this.body.setOffset((Boss9.FRAME - Boss9.BODY) / 2, (Boss9.FRAME - Boss9.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.shieldDown = false;
        this.unlockBossArena();
        this.clearConstructs();
        K.computeArena(this, x, y);
        this.platX = (this.arenaLeft + this.arenaRight) / 2;
        this.platY = this.highY();
        this.ensurePlatform();
        this.setPosition(this.platX, this.platY - 34);
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    highY() { return Math.max(this.ceilingY + 150, this.groundTop - 380); }
    lowY() { return this.groundTop - 170; }

    ensurePlatform() {
        if (!this.platform?.active) this.platform = this.scene.add.graphics().setDepth(855);
    }

    drawPlatform() {
        this.ensurePlatform();
        const g = this.platform;
        g.clear();
        const x = this.x, y = this.y + 34;
        g.fillStyle(0x27272a, 1).fillRect(x - 78, y, 156, 16);
        g.fillStyle(Boss9.COLOR, 0.9).fillRect(x - 78, y + 12, 156, 4);
        g.fillStyle(0x52525b, 1).fillTriangle(x - 30, y + 16, x + 30, y + 16, x, y + 34); // thruster
        g.fillStyle(0xfbbf24, 0.6 + 0.3 * Math.sin((this.scene.time.now) / 60)).fillCircle(x, y + 36, 6);
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE SNIPER', 'CYAN GAP: STAY DOWN. ORANGE GAP: JUMP.', K.insideTrigger(this), K.introLockRects(this));
        this.drawPlatform();
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemoteSweeps();
            this.setTexture(this.shieldDown ? 'sniperOut' : 'sniperHidden');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.mode = 'aim';
            this.modeUntil = this.scene.time.now + 1400;
        }
        if (this.awake) this.tickAI();
        else this.setVelocity(0, 0);
        this.shieldDown = this.mode === 'reset';
        this.updateBossBarVisibility();
    }

    restoreTint() {
        if (this.mode === 'roar') { this.setTint(0xffffff); return; }
        if (this.mode === 'reset' || (this.isRemote && this.shieldDown)) { this.setTint(0xfde68a); return; }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0xfca5a5 : 0xf87171);
    }

    locoAnims() { }

    // ---------- AI ----------

    tickAI() {
        const now = this.scene.time.now;
        this.tickSweeps(now);
        const span = (this.arenaRight - this.arenaLeft) / 2 - 200;
        const cx = (this.arenaLeft + this.arenaRight) / 2;
        // The platform patrols the top half on a slow sine.
        const patrolX = cx + Math.sin(now / 2600) * Math.max(0, span);
        if (this.mode === 'roar') {
            K.driftTo(this, cx, this.highY() - 34, 160);
            if (now > this.roarUntil) { this.mode = 'aim'; this.modeUntil = now + 1000; this.restoreTint(); }
            return;
        }
        if (this.mode === 'aim') {
            K.driftTo(this, patrolX, this.highY() - 34, 170);
            this.setTexture('sniperHidden');
            if (now >= this.modeUntil) this.startWave(now);
            return;
        }
        if (this.mode === 'wave') {
            K.driftTo(this, patrolX, this.highY() - 34, 170);
            if (now >= this.waveEnd) this.startReset(now);
            return;
        }
        if (this.mode === 'reset') {
            const p = this.nearestPlayer();
            const tx = Phaser.Math.Clamp(p ? p.x : cx, this.arenaLeft + 160, this.arenaRight - 160);
            K.driftTo(this, tx, this.lowY() - 34, 520);
            if (now >= this.modeUntil) {
                this.mode = 'aim';
                this.modeUntil = now + (this.phase === 1 ? 1500 : this.phase === 2 ? 1200 : 1000) * this.rateMult;
                this.setTexture('sniperHidden');
                this.restoreTint();
            }
            return;
        }
        this.setVelocity(0, 0);
    }

    teleMs() { return Math.max(560, (this.phase === 1 ? 800 : this.phase === 2 ? 700 : 600) * this.rateMult); }
    sweepSpeed() { return (this.phase === 1 ? 380 : this.phase === 2 ? 420 : 460) / this.rateMult; }

    gapFor(kind) {
        const F = this.groundTop;
        if (kind === 'low') {
            const h = this.phase === 1 ? 150 : this.phase === 2 ? 138 : 130;
            return { top: F - h, bottom: F };
        }
        const h = this.phase === 1 ? 170 : this.phase === 2 ? 160 : 152;
        return { top: F - 104 - h, bottom: F - 104 };
    }

    startWave(now) {
        const n = this.phase === 1 ? 2 : this.phase === 2 ? 3 : 4;
        const gaps = { 1: [1600, 1300], 2: [1400, 1100, 900], 3: [1200, 950, 800, 800] }[this.phase];
        const dir = (this.stats.waves % 2 === 0) ? 1 : -1;
        let t = now;
        const kinds = [];
        for (let i = 0; i < n; i++) {
            // P1 alternates low/high; later phases mix, never 3 of a kind.
            let k = i % 2 === 0 ? 'low' : 'high';
            if (this.phase > 1 && Math.random() < 0.5) k = k === 'low' ? 'high' : 'low';
            if (i >= 2 && kinds[i - 1] === k && kinds[i - 2] === k) k = k === 'low' ? 'high' : 'low';
            kinds.push(k);
        }
        let lastStart = t;
        kinds.forEach((k, i) => {
            this.queueSweep(k, dir, t);
            lastStart = t;
            t += Math.max(800, gaps[i] * this.rateMult);
        });
        this.mode = 'wave';
        // The reset beat lands 1.5s after the last sweep goes live — the
        // tail of the wave is still crossing the room while it reloads.
        this.waveEnd = lastStart + this.teleMs() + 1500;
        this.stats.waves++;
        this.note('wave', { n, dir, kinds: kinds.join('+'), phase: this.phase });
        playSound(this.scene, 'energysound', { detune: -800, volume: 0.35 });
    }

    queueSweep(kind, dir, startAt) {
        if (this.sweeps.length >= Boss9.MAX_SWEEPS) return;
        const gap = this.gapFor(kind);
        const x0 = dir > 0 ? this.arenaLeft + 40 : this.arenaRight - 40;
        const x1 = dir > 0 ? this.arenaRight - 40 : this.arenaLeft + 40;
        const sw = { kind, dir, x: x0, x1, gap, startAt, teleMs: this.teleMs(), speed: this.sweepSpeed(), stage: 'wait', g: this.scene.add.graphics().setDepth(846), hit: false };
        this.sweeps.push(sw);
        this.stats.sweeps++;
    }

    tickSweeps(now) {
        const dt = this.scene.game.loop.delta / 1000;
        for (const sw of [...this.sweeps]) {
            if (sw.stage === 'wait' && now >= sw.startAt) { sw.stage = 'tele'; this.note('tele', { kind: sw.kind }); playSound(this.scene, 'energysound', { detune: sw.kind === 'low' ? -300 : 200, volume: 0.25 }); }
            if (sw.stage === 'tele' && now >= sw.startAt + sw.teleMs) { sw.stage = 'live'; this.note('live', { kind: sw.kind }); }
            if (sw.stage === 'live') {
                sw.x += sw.dir * sw.speed * Math.min(dt, 0.05);
                this.judgeSweep(sw.x, sw.gap, sw.kind);
                if ((sw.x - sw.x1) * sw.dir >= 0) { sw.g.destroy(); this.sweeps = this.sweeps.filter((s) => s !== sw); continue; }
            }
            this.drawSweep(sw.g, sw.x, sw.gap, sw.kind, sw.stage, sw.dir);
        }
    }

    drawSweep(g, x, gap, kind, stage, dir = 1) {
        g.clear();
        if (stage === 'wait') return;
        const col = kind === 'low' ? Boss9.LOW : Boss9.HIGH;
        const W = Boss9.BEAM_W, top = this.ceilingY, F = this.groundTop;
        if (stage === 'tele') {
            g.lineStyle(2, Boss9.COLOR, 0.8);
            g.strokeRect(x - W / 2, top, W, gap.top - top);
            if (gap.bottom < F) g.strokeRect(x - W / 2, gap.bottom, W, F - gap.bottom);
            g.fillStyle(col, 0.35).fillRect(x - 40, gap.top, 80, gap.bottom - gap.top);
            g.lineStyle(4, col, 1).strokeRect(x - 40, gap.top, 80, gap.bottom - gap.top);
            // Arrow along the travel direction + chevrons (down = stay, up = jump).
            const ay = (gap.top + gap.bottom) / 2;
            g.fillStyle(col, 1).fillTriangle(x + dir * 70, ay, x + dir * 50, ay - 12, x + dir * 50, ay + 12);
            const s = kind === 'low' ? 1 : -1, cy = kind === 'low' ? gap.top - 26 : gap.bottom + 30;
            g.lineStyle(5, col, 1);
            for (let k = 0; k < 2; k++) {
                const y = cy + k * 14 * s;
                g.lineBetween(x - 16, y - 9 * s, x, y);
                g.lineBetween(x, y, x + 16, y - 9 * s);
            }
            return;
        }
        g.fillStyle(Boss9.COLOR, 0.85);
        g.fillRect(x - W / 2, top, W, gap.top - top);
        if (gap.bottom < F) g.fillRect(x - W / 2, gap.bottom, W, F - gap.bottom);
        g.fillStyle(0xffffff, 0.9);
        g.fillRect(x - 3, top, 6, gap.top - top);
        if (gap.bottom < F) g.fillRect(x - 3, gap.bottom, 6, F - gap.bottom);
        g.lineStyle(3, col, 1).strokeRect(x - 30, gap.top, 60, gap.bottom - gap.top);
    }

    judgeSweep(x, gap, kind) {
        const W = Boss9.BEAM_W, p = this.player;
        const above = K.rectHitsPlayer(p, x - W / 2, this.ceilingY, x + W / 2, gap.top, 2);
        const below = gap.bottom < this.groundTop && K.rectHitsPlayer(p, x - W / 2, gap.bottom, x + W / 2, this.groundTop, 2);
        if (above || below) {
            const dir = p.x >= x ? 1 : -1;
            K.hurt(this, 'beam', dir, 4, 700, -300);
        }
    }

    startReset(now) {
        const dur = (this.phase === 1 ? 2000 : this.phase === 2 ? 1700 : 1400);
        this.mode = 'reset';
        this.modeUntil = now + dur;
        this.stats.windows++;
        this.note('reset', { dur, phase: this.phase });
        this.setTexture('sniperOut');
        this.restoreTint();
        K.floatText(this, 'RELOADING — STRIKE', '#fde68a', -90);
        playSound(this.scene, 'energysound', { detune: 900, volume: 0.35 });
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'reset';
        if (!open) { K.guardSpark(this, 0xfca5a5); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss9.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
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
        if (Math.abs(player.body.velocity.x) < 40) player.setVelocityX(dir * 120);
    }

    // ---------- multiplayer ----------

    netConstructs() {
        const out = [];
        for (const sw of this.sweeps) {
            if (sw.stage === 'wait') continue;
            const gh = Math.round(sw.gap.bottom - sw.gap.top);
            out.push([Math.round(sw.x), Math.round((sw.gap.top + sw.gap.bottom) / 2), gh, sw.stage === 'live' ? 1 : 0]);
        }
        return out.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        for (const r of this.remoteSweeps) r.g?.destroy();
        this.remoteSweeps = [];
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [x, cy, gh, state] = c;
            if (![x, cy, gh].every(Number.isFinite) || gh < 32 || gh > 640) continue;
            if (state !== 0 && state !== 1) continue;
            const gap = { top: cy - gh / 2, bottom: cy + gh / 2 };
            const kind = gap.bottom >= this.groundTop - 2 ? 'low' : 'high';
            const g = this.scene.add.graphics().setDepth(846);
            this.remoteSweeps.push({ x, gap, kind, live: state === 1, g });
        }
    }

    tickRemoteSweeps() {
        for (const r of this.remoteSweeps) {
            this.drawSweep(r.g, r.x, r.gap, r.kind, r.live ? 'live' : 'tele');
            if (r.live) this.judgeSweep(r.x, r.gap, r.kind);
        }
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.clearConstructs();
        if (!remote && this.introShown) {
            this.awake = true;
            this.mode = 'aim';
            this.modeUntil = (this.scene?.time?.now ?? 0) + 1500;
        }
    }

    clearConstructs() {
        for (const s of this.sweeps ?? []) s.g?.destroy();
        this.sweeps = [];
        for (const r of this.remoteSweeps ?? []) r.g?.destroy();
        this.remoteSweeps = [];
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player, 'boss9RewardPaid', 500);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss9(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.platform?.destroy();
        this.platform = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
