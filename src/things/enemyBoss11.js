import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE SWARM CONDUCTOR — a pack boss (Yalo, 2026-12-07).
//
// A small floating conductor with a baton and a GROWING pack of motes
// (6 at the start, +2 every cycle and every phase change, hard cap 18 — they are lightweight
// boss-owned dots, not spawned enemies, so the count never strains a
// phone). The pack does the fighting:
//  * ORBIT — the motes ring the Conductor as a shield (hits clink off;
//    touching the ring hurts). 2s.
//  * SPLIT — the pack splits into 2 (P1) / 3 (P2-3) strings, each
//    assigned a LANE, telegraphed 0.9s with a dashed lane line and
//    chevrons, then swept across the room one after another:
//      LOW lane (cyan, at your shins)  -> JUMP it.
//      HIGH lane (pink, just over your head) -> STAY GROUNDED.
//  * CONVERGE (P2+) — the strings REFORM into one ball on an X marked
//    where you stand (1.0s telegraph), then burst apart.
//  * REFORM — they fly home high and harmless (dimmed), and the pack
//    grows by two.
// While the pack leaves (the first 3.5 / 3.0 / 2.6s of a split) and
// while it converges, the Conductor is EXPOSED: baton down, gold,
// sinking to ~220px over the floor — hit it then.
// Kill the Conductor and the pattern breaks: every mote scatters
// outward and fades, harmless, and is gone in 0.6s.
//
// Phases (HP 420): P1 two lanes, P2 three lanes + converge, P3 faster
// sweeps + converge, shorter orbit.
//
// Body: 50x50 in a 160x160 frame, floats, no tile collision, clamped.
//
// Multiplayer: host-authoritative. Pack state rides constructs rows
// [x, y, 32 + count*8, state]: 0 lane telegraph, 1 sweeping string,
// 2 orbit ring (around the boss), 3 converge marker, 4 converge ball
// (live), 5 returning (harmless). Non-hosts lay the same motes out
// from the row and judge their own player. Exposed rides shieldDown.
export default class Boss11 extends BaseEnemy {
    static MAX_HEALTH = 420;
    static FRAME = 160;
    static BODY = 50;
    static COLOR = 0x818cf8;   // indigo — arena walls, motes
    static LOW = 0x22d3ee;
    static HIGH = 0xf472b6;
    static MOTE_R = 9;
    static SPACING = 24;
    static MAX_STRING = 4;
    static MAX_MOTES = 18;
    static ORBIT_R = 100;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss11.FRAME, c = F / 2;
        const make = (key, exposed) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1e1b4b, 1).fillTriangle(c - 22, c + 30, c + 22, c + 30, c, c - 20); // coat tails
            g.fillStyle(0x312e81, 1).fillRect(c - 14, c - 18, 28, 34);
            g.fillStyle(0xe0e7ff, 1).fillCircle(c, c - 30, 13);                                // head
            g.fillStyle(0x000000, 1).fillRect(c - 7, c - 33, 4, 4).fillRect(c + 3, c - 33, 4, 4);
            g.fillStyle(0xffffff, 1).fillTriangle(c - 6, c - 16, c + 6, c - 16, c, c - 8);    // bow tie
            g.lineStyle(4, exposed ? 0xfbbf24 : 0xf5f5f4, 1);
            if (exposed) g.lineBetween(c + 14, c, c + 40, c + 26);   // baton lowered
            else g.lineBetween(c + 14, c - 10, c + 44, c - 46);      // baton raised
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('conductorIdle', false);
        make('conductorExposed', true);
    }

    constructor(scene, x, y, health = Boss11.MAX_HEALTH) {
        Boss11.ensureTextures(scene);
        super(scene, x, y, 'conductorIdle', health);
        this.name = 'boss11';
        this.bossBarLabel = 'THE SWARM CONDUCTOR';
        this.arenaWallColor = Boss11.COLOR;
        this.damage = 0;
        this.knockPower = 200;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle';   // idle | orbit | split | converge | reform | roar
        this.packSize = 6;
        this.groups = [];
        this.remoteRows = [];
        this.shieldDown = false;
        this.awake = false;
        this.stats = { cycles: 0, lanes: 0, converges: 0, hits: 0, guarded: 0, phaseChanges: 0, maxPack: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss11.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setDepth(860);
        this.setTexture('conductorIdle');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss11.BODY, Boss11.BODY);
        this.body.setOffset((Boss11.FRAME - Boss11.BODY) / 2, (Boss11.FRAME - Boss11.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.packSize = 6;
        this.shieldDown = false;
        this.unlockBossArena();
        this.clearConstructs(true);
        K.computeArena(this, x, y);
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE SWARM CONDUCTOR', 'JUMP THE CYAN. STAY UNDER THE PINK.', K.insideTrigger(this), K.introLockRects(this));
        if (!this.gfx?.active) this.gfx = this.scene.add.graphics().setDepth(846);
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemote();
            this.setTexture(this.shieldDown ? 'conductorExposed' : 'conductorIdle');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.startOrbit(this.scene.time.now);
        }
        if (this.awake) { this.tickAI(); K.clampToArena(this, 50); }
        else this.setVelocity(0, 0);
        this.shieldDown = this.exposed();
        this.drawPack();
        this.updateBossBarVisibility();
    }

    exposed() {
        if (this.mode === 'split') return (this.scene?.time?.now ?? 0) < (this.splitOpenUntil ?? 0);
        return this.mode === 'converge';
    }

    restoreTint() {
        if (this.mode === 'roar') { this.setTint(0xffffff); return; }
        if (this.exposed() || (this.isRemote && this.shieldDown)) { this.setTint(0xfde68a); return; }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0xa5b4fc : 0x818cf8);
    }

    locoAnims() { }

    // ---------- pack ----------
    // A group: { kind: 'orbit'|'lane'|'ball'|'home', n, x, y, ... }.
    // Mote positions are derived from the group each frame (no per-mote
    // physics), so host and puppets lay them out identically.

    motePositions(gr, now) {
        const out = [];
        const n = gr.n;
        if (gr.kind === 'orbit') {
            for (let i = 0; i < n; i++) {
                const a = now / 600 + i * Math.PI * 2 / n;
                out.push({ x: gr.x + Math.cos(a) * Boss11.ORBIT_R, y: gr.y + Math.sin(a) * Boss11.ORBIT_R * 0.8 });
            }
        } else if (gr.kind === 'ball') {
            const r = gr.live ? 34 : 70;
            for (let i = 0; i < n; i++) {
                const a = now / 200 + i * Math.PI * 2 / n;
                out.push({ x: gr.x + Math.cos(a) * r * (i % 2 ? 0.6 : 1), y: gr.y + Math.sin(a) * r * (i % 2 ? 0.6 : 1) });
            }
        } else {
            for (let i = 0; i < n; i++) {
                out.push({ x: gr.x + (i - (n - 1) / 2) * Boss11.SPACING, y: gr.y + Math.sin(now / 120 + i) * 4 });
            }
        }
        return out;
    }

    drawPack() {
        const g = this.gfx;
        g.clear();
        const now = this.scene.time.now;
        for (const gr of this.groups) this.drawGroup(g, gr, now);
    }

    drawGroup(g, gr, now) {
        const col = gr.lane === 'low' ? Boss11.LOW : gr.lane === 'high' ? Boss11.HIGH : Boss11.COLOR;
        if (gr.kind === 'lane' && gr.stage === 'tele') {
            g.lineStyle(3, col, 0.85);
            for (let x = this.arenaLeft + 40; x < this.arenaRight - 40; x += 44) g.lineBetween(x, gr.y, x + 24, gr.y);
            const s = gr.lane === 'low' ? -1 : 1, cy = gr.lane === 'low' ? gr.y - 34 : gr.y + 34;
            g.lineStyle(5, col, 1);
            for (const cx of [gr.x, (this.arenaLeft + this.arenaRight) / 2]) {
                for (let k = 0; k < 2; k++) {
                    const y = cy + k * 14 * s;
                    g.lineBetween(cx - 16, y - 9 * s, cx, y);
                    g.lineBetween(cx, y, cx + 16, y - 9 * s);
                }
            }
        }
        if (gr.kind === 'ball' && !gr.live) {
            g.lineStyle(4, Boss11.COLOR, 0.9).strokeCircle(gr.x, gr.y, 46);
            g.lineBetween(gr.x - 24, gr.y - 24, gr.x + 24, gr.y + 24).lineBetween(gr.x - 24, gr.y + 24, gr.x + 24, gr.y - 24);
        }
        const harmless = gr.kind === 'home' || (gr.kind === 'lane' && gr.stage === 'tele') || (gr.kind === 'ball' && !gr.live);
        for (const m of this.motePositions(gr, now)) {
            g.fillStyle(col, harmless ? 0.35 : 1).fillCircle(m.x, m.y, Boss11.MOTE_R);
            if (!harmless) g.fillStyle(0xffffff, 0.9).fillCircle(m.x - 2, m.y - 2, 3);
        }
    }

    judgeGroup(gr, now) {
        const harmless = gr.kind === 'home' || (gr.kind === 'lane' && gr.stage === 'tele') || (gr.kind === 'ball' && !gr.live);
        if (harmless) return;
        const p = this.player;
        for (const m of this.motePositions(gr, now)) {
            if (K.circleHitsPlayer(p, m.x, m.y, Boss11.MOTE_R)) {
                K.hurt(this, gr.kind === 'lane' ? `mote-${gr.lane}` : `mote-${gr.kind}`, p.x >= m.x ? 1 : -1, gr.kind === 'ball' ? 4 : 3, 650, -360);
                return;
            }
        }
    }

    // ---------- AI ----------

    hoverY() { return this.groundTop - 330; }
    exposedY() { return this.groundTop - 220; }

    startOrbit(now) {
        this.mode = 'orbit';
        this.groups = [{ kind: 'orbit', n: this.packSize, x: this.x, y: this.y }];
        this.modeUntil = now + (this.phase === 3 ? 1500 : 2000) * this.rateMult;
        this.stats.maxPack = Math.max(this.stats.maxPack, this.packSize);
        this.setTexture('conductorIdle');
        this.restoreTint();
    }

    startSplit(now) {
        // Strings are capped at MAX_STRING motes so every LOW string can be
        // cleared inside one jump (4 motes pass a standing player in ~0.4s;
        // the jump keeps your feet over the lane for ~1.1s). A bigger pack
        // means MORE strings, not longer ones.
        const n = this.packSize;
        const k = Math.max(this.phase === 1 ? 2 : 3, Math.ceil(n / Boss11.MAX_STRING));
        const sizes = [];
        for (let i = 0; i < k; i++) sizes.push(Math.floor(n / k) + (i < n % k ? 1 : 0));
        const speed = (this.phase === 3 ? 400 : 340) / this.rateMult;
        const stagger = (this.phase === 3 ? 1400 : 1600) * this.rateMult;
        const tele = Math.max(700, 900 * this.rateMult);
        let lanes = [];
        for (let i = 0; i < k; i++) lanes.push(i % 2 === 0 ? 'low' : 'high');
        if (Math.random() < 0.5) lanes = lanes.map((l) => (l === 'low' ? 'high' : 'low'));
        let dir = this.stats.cycles % 2 === 0 ? 1 : -1;
        // Strings always launch from the wall FAR from you, never on top of you.
        const pl = this.nearestPlayer();
        if (pl && pl.x - this.arenaLeft < 360) dir = -1;
        else if (pl && this.arenaRight - pl.x < 360) dir = 1;
        this.groups = sizes.map((sz, i) => {
            const len = (sz - 1) * Boss11.SPACING;
            const x0 = dir > 0 ? this.arenaLeft + 40 + len / 2 : this.arenaRight - 40 - len / 2;
            const x1 = dir > 0 ? this.arenaRight + len / 2 + 20 : this.arenaLeft - len / 2 - 20;
            const lane = lanes[i];
            const y = lane === 'low' ? this.groundTop - 26 : this.groundTop - 128;
            return { kind: 'lane', lane, n: sz, x: x0, y, dir, x1, speed, stage: 'wait', startAt: now + i * stagger, teleMs: tele };
        });
        this.mode = 'split';
        this.splitOpenUntil = now + (this.phase === 1 ? 3500 : this.phase === 2 ? 3000 : 2600);
        this.stats.lanes += k;
        this.note('split', { lanes: lanes.join('+'), sizes: sizes.join('+'), dir, phase: this.phase });
        this.setTexture('conductorExposed');
        this.restoreTint();
        K.floatText(this, 'THE PACK IS OUT — STRIKE', '#fde68a', -90);
        playSound(this.scene, 'energysound', { detune: -500, volume: 0.35 });
    }

    startConverge(now, p) {
        const x = Phaser.Math.Clamp(p.x, this.arenaLeft + 60, this.arenaRight - 60);
        const y = Phaser.Math.Clamp(p.y, this.ceilingY + 60, this.groundTop - 44);
        this.groups = [{ kind: 'ball', n: this.packSize, x, y, live: false, liveAt: now + Math.max(800, 1000 * this.rateMult), endAt: now + Math.max(800, 1000 * this.rateMult) + 400 }];
        this.mode = 'converge';
        this.setTexture('conductorExposed');
        this.restoreTint();
        this.stats.converges++;
        this.note('converge', { x: Math.round(x), y: Math.round(y) });
        playSound(this.scene, 'energysound', { detune: 300, volume: 0.3 });
    }

    startReform(now) {
        this.mode = 'reform';
        this.setTexture('conductorIdle');
        this.restoreTint();
        const cx = (this.arenaLeft + this.arenaRight) / 2;
        this.groups = [{ kind: 'home', n: this.packSize, x: this.groups[0]?.x ?? cx, y: this.ceilingY + 90 }];
        this.modeUntil = now + 900;
    }

    tickAI() {
        const now = this.scene.time.now;
        const dt = Math.min(this.scene.game.loop.delta / 1000, 0.05);
        const cx = (this.arenaLeft + this.arenaRight) / 2;
        const p = this.nearestPlayer();
        if (this.mode === 'roar') {
            K.driftTo(this, cx, this.hoverY(), 160);
            for (const gr of this.groups) { gr.x = this.x; gr.y = this.y; }
            if (now > this.roarUntil) {
                // A new phase grows the pack too.
                this.packSize = Math.min(Boss11.MAX_MOTES, this.packSize + 2);
                this.startOrbit(now);
            }
            return;
        }
        if (this.mode === 'orbit') {
            const tx = p ? Phaser.Math.Clamp(p.x, this.arenaLeft + 140, this.arenaRight - 140) : cx;
            K.driftTo(this, tx, this.hoverY(), 180);
            const gr = this.groups[0];
            gr.x = this.x; gr.y = this.y;
            this.judgeGroup(gr, now);
            if (now >= this.modeUntil) this.startSplit(now);
            return;
        }
        if (this.mode === 'split') {
            if (!this.exposed() && this.texture.key === 'conductorExposed') { this.setTexture('conductorIdle'); this.restoreTint(); }
            const tx = p ? Phaser.Math.Clamp(p.x + 220 * (p.x < cx ? 1 : -1), this.arenaLeft + 120, this.arenaRight - 120) : cx;
            K.driftTo(this, tx, this.exposedY(), 160);
            let pending = 0;
            for (const gr of this.groups) {
                if (gr.stage === 'wait' && now >= gr.startAt) { gr.stage = 'tele'; this.note('tele', { lane: gr.lane }); }
                if (gr.stage === 'tele' && now >= gr.startAt + gr.teleMs) { gr.stage = 'live'; this.note('live', { lane: gr.lane }); }
                if (gr.stage === 'live') { gr.x += gr.dir * gr.speed * dt; if ((gr.x - gr.x1) * gr.dir >= 0) gr.stage = 'done'; }
                if (gr.stage !== 'done') pending++;
                if (gr.stage === 'live') this.judgeGroup(gr, now);
            }
            this.groups = this.groups.filter((gr) => gr.stage !== 'done');
            if (!pending) {
                if (this.phase >= 2 && p) this.startConverge(now, p);
                else this.startReform(now);
            }
            return;
        }
        if (this.mode === 'converge') {
            K.driftTo(this, this.x, this.exposedY(), 120);
            const gr = this.groups[0];
            if (!gr.live && now >= gr.liveAt) { gr.live = true; this.scene.cameras.main.shake(90, 0.003); }
            if (gr.live) this.judgeGroup(gr, now);
            if (now >= gr.endAt) this.startReform(now);
            return;
        }
        if (this.mode === 'reform') {
            K.driftTo(this, this.x, this.hoverY(), 200);
            const gr = this.groups[0];
            const k = Math.min(1, dt * 6);
            gr.x += (this.x - gr.x) * k; gr.y += (this.y - gr.y) * k;
            if (now >= this.modeUntil) {
                this.stats.cycles++;
                this.packSize = Math.min(Boss11.MAX_MOTES, this.packSize + 2);
                this.note('reform', { pack: this.packSize });
                this.startOrbit(now);
            }
            return;
        }
        this.setVelocity(0, 0);
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false) {
        const open = this.isRemote ? this.shieldDown : this.exposed();
        if (!open) { K.guardSpark(this, 0xc7d2fe); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss11.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                // The pack snaps home for the roar (harmless).
                this.mode = 'roar';
                this.groups = [{ kind: 'home', n: this.packSize, x: this.x, y: this.y }];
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
        for (const gr of this.groups) {
            const h = 32 + gr.n * 8;
            let s;
            if (gr.kind === 'orbit') s = 2;
            else if (gr.kind === 'home') s = 5;
            else if (gr.kind === 'ball') s = gr.live ? 4 : 3;
            else if (gr.stage === 'tele') s = 0;
            else if (gr.stage === 'live') s = 1;
            else continue;
            out.push([Math.round(gr.x), Math.round(gr.y), h, s]);
        }
        return out.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const groups = [];
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [x, y, h, s] = c;
            if (![x, y, h].every(Number.isFinite) || h < 32 || h > 640) continue;
            const n = Phaser.Math.Clamp(Math.round((h - 32) / 8), 1, Boss11.MAX_MOTES);
            const lane = y >= this.groundTop - 60 ? 'low' : 'high';
            if (s === 0) groups.push({ kind: 'lane', stage: 'tele', lane, n, x, y });
            else if (s === 1) groups.push({ kind: 'lane', stage: 'live', lane, n, x, y });
            else if (s === 2) groups.push({ kind: 'orbit', n, x, y });
            else if (s === 3 || s === 4) groups.push({ kind: 'ball', live: s === 4, n, x, y });
            else if (s === 5) groups.push({ kind: 'home', n, x, y });
        }
        this.groups = groups;
    }

    tickRemote() {
        const now = this.scene.time.now;
        for (const gr of this.groups) { if (gr.kind === 'orbit') { gr.x = this.x; gr.y = this.y; } this.judgeGroup(gr, now); }
        this.drawPack();
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.groups = [];
        if (!remote && this.introShown) {
            this.awake = true;
            this.startOrbit(this.scene?.time?.now ?? 0);
        }
    }

    // Killing the Conductor breaks the pattern: scatter + fade.
    scatter() {
        const now = this.scene?.time?.now ?? 0;
        if (!this.scene?.sys?.isActive()) return;
        for (const gr of this.groups) {
            for (const m of this.motePositions(gr, now)) {
                const dot = this.scene.add.circle(m.x, m.y, Boss11.MOTE_R, Boss11.COLOR, 0.8).setDepth(846);
                const a = Math.atan2(m.y - this.y, m.x - this.x) + (Math.random() - 0.5) * 0.6;
                this.scene.tweens.add({ targets: dot, x: m.x + Math.cos(a) * 160, y: m.y + Math.sin(a) * 160, alpha: 0, scale: 0.3, duration: 600, onComplete: () => dot.destroy() });
            }
        }
    }

    clearConstructs(instant = false) {
        if (!instant) this.scatter();
        this.groups = [];
        this.gfx?.destroy(); this.gfx = null;
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.note('scatter', { pack: this.packSize });
        this.clearConstructs(false);
        this.payBossBounty(player ?? this.scene.player, 'boss11RewardPaid', 500);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss11(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs(true);
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
