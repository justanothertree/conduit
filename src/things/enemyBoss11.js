import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE SWARM CONDUCTOR — kill the choir (rework, Part 19 D4b).
//
// The Conductor summons REAL mobs and hides behind them:
//  * CALL (0.8s) — baton up, spawn portals ring the floor, then a wave
//    of real enemies arrives (P1 3 swarmers, P2 4 with a spitter,
//    P3 5 with a spitter + needler; hard cap 6 summoned alive).
//  * PROTECT — while any summoned mob lives the Conductor is SHIELDED
//    (hits clink off, mote ring up). Command beats keep pressure on:
//    one low/high lane sweep, and from P2 a converge ball on your X.
//  * EXPOSE — wave cleared (or 12s timeout, so a stuck mob can't
//    softlock the fight): it drops to ~220px over the floor, gold,
//    shield down for 1.8 / 1.6 / 1.4s. Hit it then; it re-summons.
// Kill the Conductor and the pattern breaks: motes scatter, summoned
// mobs are dismissed.
//
// Phases (HP 300): bigger waves, ranged mobs mixed in, shorter expose.
//
// Body: 50x50 in a 160x160 frame, floats, no tile collision, clamped.
//
// Multiplayer: host-authoritative. Only the host spawns mobs, under
// stable netIds boss11mob:<bossNetId>:<counter>, registered through
// SpawnManager so the host broadcast puppets them on non-hosts.
// Mote/portal state rides constructs rows [x, y, 32 + count*8, state]:
// 0 lane telegraph, 1 sweeping string, 2 orbit ring, 3 converge
// marker, 4 converge ball (live), 5 returning (harmless),
// 6 spawn portal. Exposed rides shieldDown.
export default class Boss11 extends BaseEnemy {
    static MAX_HEALTH = 300;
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
        this.mode = 'idle';   // idle | call | protect | expose | roar
        this.packSize = 10;
        this.summonCounter = 0;
        this.wavePlan = [];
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
        this.packSize = 10;
        this.summonCounter = 0;
        this.wavePlan = [];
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
        this.tryBossIntro('THE SWARM CONDUCTOR', 'KILL THE CHOIR. THEN STRIKE.', K.insideTrigger(this), K.introLockRects(this));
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
            this.startCall(this.scene.time.now);
        }
        if (this.awake) { this.tickAI(); K.clampToArena(this, 50); }
        else this.setVelocity(0, 0);
        this.shieldDown = this.exposed();
        this.drawPack();
        this.updateBossBarVisibility();
    }

    exposed() { return this.mode === 'expose'; }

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
        if (gr.kind === 'portal') {
            const pulse = 26 + Math.sin(now / 90) * 5;
            g.lineStyle(4, Boss11.COLOR, 0.95).strokeCircle(gr.x, gr.y, pulse);
            g.lineStyle(2, 0xffffff, 0.9).strokeCircle(gr.x, gr.y, pulse * 0.55);
            return;
        }
        if (gr.kind === 'portal') {
            const pulse = 26 + Math.sin(now / 90) * 5;
            g.lineStyle(4, Boss11.COLOR, 0.95).strokeCircle(gr.x, gr.y, pulse);
            g.lineStyle(2, 0xffffff, 0.9).strokeCircle(gr.x, gr.y, pulse * 0.55);
            return;
        }
        const harmless = gr.kind === 'home' || (gr.kind === 'lane' && gr.stage === 'tele') || (gr.kind === 'ball' && !gr.live);
        for (const m of this.motePositions(gr, now)) {
            g.fillStyle(col, harmless ? 0.35 : 1).fillCircle(m.x, m.y, Boss11.MOTE_R);
            if (!harmless) g.fillStyle(0xffffff, 0.9).fillCircle(m.x - 2, m.y - 2, 3);
        }
    }

    judgeGroup(gr, now) {
        const harmless = gr.kind === 'home' || gr.kind === 'portal' || (gr.kind === 'lane' && gr.stage === 'tele') || (gr.kind === 'ball' && !gr.live);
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

    // Three distinct summon patterns, rotating by cycle so the fight
    // never repeats the same wave twice in a row:
    //  choir     — even spread of swarmers (+ranged by phase)
    //  pincer    — swarmers split to both walls, spitter centre
    //  artillery — fewer swarmers, needler/spitter perch fire
    pattern() { return ['choir', 'pincer', 'artillery'][this.stats.cycles % 3]; }
    waveTypes() {
        const pat = this.pattern();
        if (pat === 'artillery') {
            if (this.phase === 1) return ['swarmer', 'needler', 'swarmer'];
            if (this.phase === 2) return ['needler', 'swarmer', 'spitter', 'needler'];
            return ['needler', 'spitter', 'swarmer', 'spitter', 'needler'];
        }
        if (pat === 'pincer') {
            if (this.phase === 1) return ['swarmer', 'swarmer', 'swarmer', 'swarmer'];
            if (this.phase === 2) return ['swarmer', 'swarmer', 'spitter', 'swarmer', 'swarmer'];
            return ['swarmer', 'swarmer', 'spitter', 'needler', 'swarmer', 'swarmer'];
        }
        if (this.phase === 1) return ['swarmer', 'swarmer', 'swarmer'];
        if (this.phase === 2) return ['swarmer', 'swarmer', 'swarmer', 'spitter'];
        return ['swarmer', 'swarmer', 'swarmer', 'spitter', 'needler'];
    }

    // Summoned mobs alive right now, found by netId prefix so host
    // failover (puppets waking under a new host) still counts them.
    aliveSummoned() {
        const sm = this.scene?.spawnManager;
        if (!sm) return [];
        const prefix = `boss11mob:${this.netId ?? 'boss11'}:`;
        return [...sm.netEnemies.values()].filter((e) =>
            e.netId?.startsWith(prefix) && e.active && !e.dead && e.health > 0);
    }

    // Floor-safe spawn spots spread across the arena, never within
    // 150px of a player. Needlers perch higher (ranged-only ledge mob).
    planWave() {
        const types = this.waveTypes();
        const room = Math.max(0, 6 - this.aliveSummoned().length);
        const L = this.arenaLeft + 110, R = this.arenaRight - 110;
        const players = [];
        this.forEachLivePlayer((pl) => players.push(pl));
        const pat = this.pattern();
        return types.slice(0, room).map((type, i) => {
            let x = L + (R - L) * (i + 0.5) / types.length + (Math.random() - 0.5) * 50;
            if (pat === 'pincer' && type === 'swarmer') x = i % 2 ? R - 30 - i * 18 : L + 30 + i * 18;
            if (pat === 'artillery' && type !== 'swarmer') x = i % 2 ? R - 60 : L + 60;
            for (const pl of players) {
                if (Math.abs(x - pl.x) < 150) x = Phaser.Math.Clamp(pl.x + (x >= pl.x ? 170 : -170), L, R);
            }
            const y = type === 'needler' ? this.groundTop - 210 : this.groundTop - 60;
            const p = this.nudgeDropPoint(x, y);
            return { type, x: p.x, y: p.y };
        });
    }

    startCall(now) {
        this.mode = 'call';
        this.wavePlan = this.planWave();
        this.modeUntil = now + 800;
        this.groups = [
            { kind: 'orbit', n: this.packSize, x: this.x, y: this.y },
            ...this.wavePlan.map((w) => ({ kind: 'portal', n: 1, x: w.x, y: w.y })),
        ];
        this.setTexture('conductorIdle');
        this.restoreTint();
        this.note('call', { pattern: this.pattern(), wave: this.wavePlan.map((w) => w.type).join('+'), phase: this.phase });
        playSound(this.scene, 'energysound', { detune: -500, volume: 0.35 });
    }

    spawnWave(now) {
        const sm = this.scene.spawnManager;
        const hp = { swarmer: 3, spitter: 12, needler: 8 };
        for (const w of this.wavePlan) {
            if (this.aliveSummoned().length >= 6) break;
            const netId = `boss11mob:${this.netId ?? 'boss11'}:${this.summonCounter++ % 24}`;
            sm?.spawnSummoned(w.type, w.x, w.y, hp[w.type] ?? 3, netId);
        }
        this.wavePlan = [];
        this.mode = 'protect';
        this.protectUntil = now + 12000;
        this.laneAt = now + 1800;
        this.ballAt = this.phase >= 2 ? now + 5500 : Infinity;
        this.groups = [{ kind: 'orbit', n: this.packSize, x: this.x, y: this.y }];
        this.stats.cycles++;
        this.note('protect', { alive: this.aliveSummoned().length });
        K.floatText(this, 'KILL THE CHOIR', '#c7d2fe', -90);
    }

    startExpose(now) {
        this.mode = 'expose';
        this.modeUntil = now + (this.phase === 1 ? 1800 : this.phase === 2 ? 1600 : 1400);
        this.groups = [{ kind: 'home', n: this.packSize, x: this.x, y: this.y }];
        this.setTexture('conductorExposed');
        this.restoreTint();
        this.note('expose', { dur: this.modeUntil - now });
        K.floatText(this, 'EXPOSED — STRIKE', '#fde68a', -90);
        playSound(this.scene, 'energysound', { detune: 300, volume: 0.3 });
    }

    // Command beat: one lane string (low = jump, high = stay grounded),
    // launched from the wall far from the player.
    launchLane(now) {
        const lane = Math.random() < 0.5 ? 'low' : 'high';
        const n = 4, len = (n - 1) * Boss11.SPACING;
        const p = this.nearestPlayer();
        let dir = this.stats.cycles % 2 === 0 ? 1 : -1;
        if (p && p.x - this.arenaLeft < 360) dir = -1;
        else if (p && this.arenaRight - p.x < 360) dir = 1;
        const x0 = dir > 0 ? this.arenaLeft + 40 + len / 2 : this.arenaRight - 40 - len / 2;
        const x1 = dir > 0 ? this.arenaRight + len / 2 + 20 : this.arenaLeft - len / 2 - 20;
        this.groups.push({ kind: 'lane', lane, n, x: x0, dir, x1,
            y: lane === 'low' ? this.groundTop - 26 : this.groundTop - 128,
            speed: (this.phase === 3 ? 400 : 340) / this.rateMult,
            stage: 'tele', startAt: now, teleMs: Math.max(700, 900 * this.rateMult) });
        this.stats.lanes++;
        this.note('lane', { lane, dir });
    }

    launchBall(now, p) {
        const x = Phaser.Math.Clamp(p.x, this.arenaLeft + 60, this.arenaRight - 60);
        const y = Phaser.Math.Clamp(p.y, this.ceilingY + 60, this.groundTop - 44);
        const tele = Math.max(800, 1000 * this.rateMult);
        this.groups.push({ kind: 'ball', n: this.packSize, x, y, live: false, liveAt: now + tele, endAt: now + tele + 400 });
        this.stats.converges++;
        this.note('converge', { x: Math.round(x), y: Math.round(y) });
    }

    tickGroups(now, dt) {
        for (const gr of this.groups) {
            if (gr.kind === 'orbit' || gr.kind === 'home') { gr.x = this.x; gr.y = this.y; }
            if (gr.kind === 'lane') {
                if (gr.stage === 'tele' && now >= gr.startAt + gr.teleMs) gr.stage = 'live';
                if (gr.stage === 'live') {
                    gr.x += gr.dir * gr.speed * dt;
                    if ((gr.x - gr.x1) * gr.dir >= 0) gr.stage = 'done';
                }
            }
            if (gr.kind === 'ball') {
                if (!gr.live && now >= gr.liveAt) { gr.live = true; this.scene.cameras.main.shake(90, 0.003); }
                if (now >= gr.endAt) gr.stage = 'done';
            }
            this.judgeGroup(gr, now);
        }
        this.groups = this.groups.filter((gr) => gr.stage !== 'done');
    }

    tickAI() {
        const now = this.scene.time.now;
        const dt = Math.min(this.scene.game.loop.delta / 1000, 0.05);
        const cx = (this.arenaLeft + this.arenaRight) / 2;
        const p = this.nearestPlayer();
        if (this.mode === 'roar') {
            K.driftTo(this, cx, this.hoverY(), 160);
            this.tickGroups(now, dt);
            if (now > this.roarUntil) {
                if (this.aliveSummoned().length) { this.mode = 'protect'; this.protectUntil = now + 12000; this.laneAt = now + 1800; this.ballAt = this.phase >= 2 ? now + 5500 : Infinity; }
                else this.startCall(now);
            }
            return;
        }
        if (this.mode === 'call') {
            K.driftTo(this, cx, this.hoverY(), 180);
            this.tickGroups(now, dt);
            if (now >= this.modeUntil) this.spawnWave(now);
            return;
        }
        if (this.mode === 'protect') {
            const tx = p ? Phaser.Math.Clamp(p.x, this.arenaLeft + 140, this.arenaRight - 140) : cx;
            K.driftTo(this, tx, this.hoverY(), 180);
            if (now >= this.laneAt) { this.launchLane(now); this.laneAt = Infinity; }
            if (p && now >= this.ballAt) { this.launchBall(now, p); this.ballAt = Infinity; }
            this.tickGroups(now, dt);
            if (!this.aliveSummoned().length || now >= this.protectUntil) this.startExpose(now);
            return;
        }
        if (this.mode === 'expose') {
            K.driftTo(this, this.x, this.exposedY(), 200);
            this.tickGroups(now, dt);
            if (now >= this.modeUntil) this.startCall(now);
            return;
        }
        this.setVelocity(0, 0);
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.exposed();
        if (!open) { K.guardSpark(this, 0xc7d2fe); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss11.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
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
            else if (gr.kind === 'portal') s = 6;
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
            else if (s === 6) groups.push({ kind: 'portal', n: 1, x, y });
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
            this.startCall(this.scene?.time?.now ?? 0);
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

    dismissSummoned() {
        if (this.isRemote) return;
        for (const e of this.aliveSummoned()) { e.health = 0; e.dead = true; e.deactivate(); }
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.note('scatter', { pack: this.packSize });
        this.clearConstructs(false);
        this.dismissSummoned();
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
