import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// THE REMEMBERER — an echo boss (Yodo, 2026-12-06).
//
// Different from every other boss: it does not aim at where you are,
// it attacks where you WERE. While it floats shielded it records the
// nearest player's trail; then it seeds ECHO ORBS at positions that
// player occupied 1.2–3.2 seconds ago. Each orb telegraphs for
// ~1.1s (ghost ring at the exact burst radius, shrinking inner ring
// as the timer) and bursts for 180ms. Keep moving and your own past
// can't touch you; camp a spot and it detonates under you. After
// each volley it DESCENDS, shield down, for a punish window — that
// is the only time it takes damage.
//
// Phases (HP 340):
//  P1  4 echoes per volley, one volley, descend 2.0s
//  P2  6 echoes, TWO volleys, descend 1.8s
//  P3  8 echoes, TWO overlapping volleys, descend 1.6s
// Plus a small stream orb every 600ms while recording.
// Echo radius 84px, telegraph >= 950ms, orbs deduped to >= 90px
// apart and capped at 8 live — there is always somewhere safe to
// stand, and dash i-frames beat a burst outright. No contact
// damage, no projectiles.
//
// Body: 64x64 centred in a 192x192 frame (small box, floats with
// no gravity and no tile collision, so it can never wedge).
//
// Multiplayer: host-authoritative. Echo orbs ride constructs rows
// [centreX, centreY, diameter, state] — state 0 telegraph, 1 live.
// Non-hosts draw the same rings and judge their own player on live
// rows. The punish window rides shieldDown.
export default class Boss8 extends BaseEnemy {
    static MAX_HEALTH = 340;
    static FRAME = 192;
    static BODY = 64;
    static COLOR = 0x38bdf8;   // sky — arena walls
    static RADIUS = 84;

    static phaseFor(frac) {
        return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
    }

    static ensureTextures(scene) {
        const F = Boss8.FRAME, c = F / 2;
        const figure = (key, eyeOpen) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Hooded robe, pointed hem (it floats — no legs).
            g.fillStyle(0x0c2438, 1);
            g.fillTriangle(c - 34, c + 52, c + 34, c + 52, c, c - 58);
            g.fillTriangle(c - 34, c + 52, c, c + 84, c + 34, c + 52);
            g.fillStyle(0x164e63, 1);
            g.fillCircle(c, c - 34, 24);                    // hood
            g.fillStyle(0x082f3f, 1);
            g.fillCircle(c, c - 30, 16);                    // face shadow
            // The remembering eye.
            g.fillStyle(0xe0f2fe, 1);
            g.fillEllipse(c, c - 30, 22, eyeOpen ? 12 : 3);
            g.fillStyle(Boss8.COLOR, 1);
            g.fillCircle(c, c - 30, eyeOpen ? 5 : 2);
            // Hourglass at the chest.
            g.lineStyle(3, 0xfbbf24, 1);
            g.strokeTriangle(c - 9, c + 2, c + 9, c + 2, c, c + 16);
            g.strokeTriangle(c - 9, c + 30, c + 9, c + 30, c, c + 16);
            // Trailing echo wisps.
            g.fillStyle(Boss8.COLOR, 0.5);
            g.fillCircle(c - 44, c + 30, 7);
            g.fillCircle(c + 46, c + 44, 5);
            g.fillCircle(c - 52, c - 6, 4);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        figure('remembererIdle', true);
        figure('remembererCast', true);
        figure('remembererDown', false);
    }

    constructor(scene, x, y, health = Boss8.MAX_HEALTH) {
        Boss8.ensureTextures(scene);
        super(scene, x, y, 'remembererIdle', health);
        this.name = 'boss8';
        this.bossBarLabel = 'THE REMEMBERER';
        this.arenaWallColor = Boss8.COLOR;
        this.damage = 0;
        this.knockPower = 200;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle';   // idle | record | volley | descend | roar
        this.orbs = [];
        this.remoteOrbs = [];
        this.trail = [];
        this.shieldDown = false;
        this.awake = false;
        this.stats = { volleys: 0, orbs: 0, hits: 0, punishes: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss8.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setDepth(860);
        this.setTexture('remembererIdle');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss8.BODY, Boss8.BODY);
        this.body.setOffset((Boss8.FRAME - Boss8.BODY) / 2, (Boss8.FRAME - Boss8.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.shieldDown = false;
        this.trail = [];
        this.unlockBossArena();
        this.clearConstructs(true);
        this.computeArena(x, y);
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    computeArena(sx, sy) {
        const walls = this.scene.walls;
        const solid = (px, py) => { const t = walls?.getTileAtWorldXY(px, py); return !!(t && t.index !== -1); };
        let ground = null;
        if (walls) for (let py = sy; py < sy + 1200; py += 8) {
            if (solid(sx, py)) { ground = walls.getTileAtWorldXY(sx, py).pixelY; break; }
        }
        this.groundTop = ground ?? (sy + 200);
        const probeY = this.groundTop - 160;
        let left = sx - 560, right = sx + 560;
        if (walls) {
            for (let px = sx; px > sx - 1400; px -= 32) if (solid(px, probeY)) { left = walls.getTileAtWorldXY(px, probeY).pixelX + 32; break; }
            for (let px = sx; px < sx + 1400; px += 32) if (solid(px, probeY)) { right = walls.getTileAtWorldXY(px, probeY).pixelX; break; }
        }
        let ceil = this.groundTop - 640;
        if (walls) for (let py = this.groundTop - 96; py > this.groundTop - 900; py -= 32) {
            if (solid(sx, py)) { ceil = walls.getTileAtWorldXY(sx, py).pixelY + 32; break; }
        }
        this.arenaLeft = left;
        this.arenaRight = right;
        this.ceilingY = ceil;
    }

    introLockRects() {
        if (!this.arenaRight) return [];
        const h = this.groundTop - this.ceilingY;
        return [
            { x: this.arenaLeft, y: this.ceilingY, w: 32, h },
            { x: this.arenaRight - 32, y: this.ceilingY, w: 32, h },
        ];
    }

    insideTrigger() {
        const p = this.player;
        return !!(p && this.arenaRight && p.x > this.arenaLeft + 96 && p.x < this.arenaRight - 96
            && p.y >= this.ceilingY && p.y <= this.groundTop + 16);
    }

    note(ev, extra = {}) {
        if (this.log.length > 600) this.log.shift();
        this.log.push({ t: Math.round(this.scene.time.now), ev, ...extra });
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE REMEMBERER', 'IT STRIKES WHERE YOU STOOD. KEEP MOVING.', this.insideTrigger(), this.introLockRects());
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemoteOrbs();
            this.setTexture(this.shieldDown ? 'remembererDown' : 'remembererIdle');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.mode = 'record';
            this.modeUntil = this.scene.time.now + 1000;
            this.trail = [];
        }
        if (this.awake) this.tickAI(time, delta);
        else this.setVelocity(0, 0);
        this.shieldDown = this.mode === 'descend';
        this.updateBossBarVisibility();
    }

    restoreTint() {
        if (this.mode === 'roar') { this.setTint(0xffffff); return; }
        if (this.mode === 'descend' || (this.isRemote && this.shieldDown)) { this.setTint(0xbae6fd); return; }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0x7dd3fc : 0x38bdf8);
    }

    locoAnims() { }

    // ---------- AI ----------

    perchY() { return Math.max(this.ceilingY + 110, this.groundTop - 300); }
    descendY() { return this.groundTop - 120; }

    driftTo(tx, ty, speed) {
        const dx = tx - this.x, dy = ty - this.y;
        const d = Math.hypot(dx, dy) || 1;
        const v = Math.min(speed, d * 3);
        this.setVelocity(dx / d * v, dy / d * v);
        this.flipX = dx < -4 ? true : dx > 4 ? false : this.flipX;
    }

    recordTrail(now) {
        const target = this.nearestPlayer();
        if (!target) return;
        if (now - (this._lastTrailAt ?? 0) < 200) return;
        this._lastTrailAt = now;
        this.trail.push({ x: target.x, y: target.y, t: now });
        while (this.trail.length && now - this.trail[0].t > 4200) this.trail.shift();
    }

    tickAI(time, delta) {
        const now = this.scene.time.now;
        this.recordTrail(now);
        this.tickOrbs(now);
        const cx = (this.arenaLeft + this.arenaRight) / 2;
        if (this.mode === 'roar') {
            this.driftTo(cx, this.perchY(), 140);
            if (now > this.roarUntil) { this.mode = 'record'; this.modeUntil = now + 800; this.restoreTint(); }
            return;
        }
        if (this.mode === 'record') {
            const sway = Math.sin(now / 900) * Math.min(220, (this.arenaRight - this.arenaLeft) / 4);
            this.driftTo(cx + sway, this.perchY(), 150);
            this.setTexture('remembererIdle');
            this.streamOrb(now); // constant pressure, fair 950ms telegraph
            if (now >= this.modeUntil) this.startVolley(now);
            return;
        }
        if (this.mode === 'volley') {
            this.streamOrb(now);
            this.driftTo(cx, this.perchY(), 90);
            // P3: second volley overlaps the first one's tail.
            if (this.phase === 3 && !this.secondVolley &&
                now >= this._volleyStart + this._volleyTele * 0.6) {
                this.secondVolley = true;
                this.startVolley(now, true);
                return;
            }
            if (now >= this.modeUntil) {
                if (this.phase >= 2 && !this.secondVolley) {
                    this.secondVolley = true;
                    this.startVolley(now, true);
                } else {
                    this.startDescend(now);
                }
            }
            return;
        }
        if (this.mode === 'descend') {
            this.driftTo(cx, this.descendY(), 260);
            if (now >= this.modeUntil) {
                this.mode = 'record';
                this.modeUntil = now + (this.phase === 1 ? 900 : this.phase === 2 ? 750 : 600) * this.rateMult;
                this.setTexture('remembererIdle');
                this.restoreTint();
            }
            return;
        }
        this.setVelocity(0, 0);
    }

    // One small echo every 500ms at where the player stood 1.2s ago.
    // Runs in record AND volley so pressure never lapses; 950ms
    // telegraph + 8-orb cap keep a safe tile always available.
    streamOrb(now) {
        if (now - (this._lastStreamAt ?? 0) < 500 || this.orbs.length >= 8) return;
        this._lastStreamAt = now;
        let best = null, bestErr = Infinity;
        for (const t of this.trail) {
            const err = Math.abs((now - t.t) - 1200);
            if (err < bestErr) { bestErr = err; best = t; }
        }
        if (best && bestErr <= 700) {
            const x = Phaser.Math.Clamp(best.x, this.arenaLeft + 64, this.arenaRight - 64);
            const y = Phaser.Math.Clamp(best.y, this.ceilingY + 64, this.groundTop - 40);
            this.spawnOrb(x, y, now, 950, 60);
        }
    }

    startVolley(now, second = false) {
        const count = this.phase === 1 ? 4 : this.phase === 2 ? 6 : 8;
        const teleMs = Math.max(950, (this.phase === 3 ? 1000 : 1150) * this.rateMult);
        // Echoes land where the player stood 1.2s..3.2s ago, oldest
        // first, deduped so no two bursts overlap into a wall.
        const ages = [3200, 2900, 2600, 2300, 2000, 1700, 1450, 1200].slice(8 - count);
        const spots = [];
        for (const age of ages) {
            let best = null, bestErr = Infinity;
            for (const s of this.trail) {
                const err = Math.abs((now - s.t) - age);
                if (err < bestErr) { bestErr = err; best = s; }
            }
            if (!best || bestErr > 700) continue;
            const x = Phaser.Math.Clamp(best.x, this.arenaLeft + 64, this.arenaRight - 64);
            const y = Phaser.Math.Clamp(best.y, this.ceilingY + 64, this.groundTop - 40);
            if (spots.some((s) => Math.hypot(s.x - x, s.y - y) < 90)) continue;
            spots.push({ x, y });
        }
        // Thin trail (fight just started / player teleported): seed
        // beside the player instead, still telegraphed, never on them.
        const target = this.nearestPlayer();
        let guard = 0;
        while (spots.length < Math.min(2, count) && target && guard++ < 8) {
            const x = Phaser.Math.Clamp(target.x + (spots.length % 2 ? -190 : 190),
                this.arenaLeft + 64, this.arenaRight - 64);
            const y = Phaser.Math.Clamp(target.y, this.ceilingY + 64, this.groundTop - 40);
            if (!spots.some((s) => Math.hypot(s.x - x, s.y - y) < 90)) spots.push({ x, y });
            else break;
        }
        spots.forEach((s, i) => this.spawnOrb(s.x, s.y, now + i * 120, teleMs));
        this.mode = 'volley';
        if (!second) this.secondVolley = false;
        this._volleyStart = now; this._volleyTele = teleMs;
        this.modeUntil = now + Math.max(0, spots.length - 1) * 120 + teleMs + 420;
        this.stats.volleys++;
        this.note('volley', { count: spots.length, phase: this.phase, second });
        this.setTexture('remembererCast');
        playSound(this.scene, 'energysound', { detune: -900, volume: 0.35 });
    }

    spawnOrb(x, y, startAt, teleMs, r = Boss8.RADIUS) {
        const g = this.scene.add.graphics().setDepth(846);
        const orb = { x, y, startAt, teleMs, r, stage: 'wait', hit: false, g };
        this.orbs.push(orb);
        this.stats.orbs++;
    }

    drawOrb(orb, now) {
        const g = orb.g;
        g.clear();
        if (orb.stage === 'wait') return;
        const R = orb.r ?? Boss8.RADIUS;
        if (orb.stage === 'tele') {
            const f = Phaser.Math.Clamp((now - orb.startAt) / orb.teleMs, 0, 1);
            g.fillStyle(Boss8.COLOR, 0.13).fillCircle(orb.x, orb.y, R);
            g.lineStyle(3, Boss8.COLOR, 0.95).strokeCircle(orb.x, orb.y, R);
            g.lineStyle(3, 0xffffff, 0.9).strokeCircle(orb.x, orb.y, Math.max(6, R * (1 - f)));
            g.fillStyle(0xe0f2fe, 0.95).fillCircle(orb.x, orb.y, 7);
        } else if (orb.stage === 'live') {
            g.fillStyle(0xffffff, 0.8).fillCircle(orb.x, orb.y, R);
            g.lineStyle(4, Boss8.COLOR, 1).strokeCircle(orb.x, orb.y, R);
        }
    }

    tickOrbs(now) {
        for (const orb of [...this.orbs]) {
            if (orb.stage === 'wait' && now >= orb.startAt) orb.stage = 'tele';
            if (orb.stage === 'tele' && now >= orb.startAt + orb.teleMs) {
                orb.stage = 'live';
                orb.liveUntil = now + 180;
                playSound(this.scene, 'energysound', { detune: 600, volume: 0.3 });
                this.judgeOrb(orb);
            }
            if (orb.stage === 'live') {
                this.judgeOrb(orb);
                if (now >= orb.liveUntil) {
                    orb.g?.destroy();
                    this.orbs = this.orbs.filter((o) => o !== orb);
                    continue;
                }
            }
            this.drawOrb(orb, now);
        }
    }

    judgeOrb(orb) {
        const p = this.player;
        if (!p?.body || p.alive === false || orb.hit) return;
        const cx = (p.body.left + p.body.right) / 2;
        const cy = (p.body.top + p.body.bottom) / 2;
        if (Math.hypot(cx - orb.x, cy - orb.y) < (orb.r ?? Boss8.RADIUS)) {
            orb.hit = true;
            const dir = p.x >= orb.x ? 1 : -1;
            if (p.TakeDamage(dir * 420, -380, 4, 400) !== false) {
                this.stats.hits++;
                this.note('hit', { x: Math.round(orb.x), y: Math.round(orb.y) });
            }
        }
    }

    startDescend(now) {
        const dur = (this.phase === 1 ? 2000 : this.phase === 2 ? 1800 : 1600);
        this.mode = 'descend';
        this.modeUntil = now + dur;
        this.stats.punishes++;
        this.note('descend', { dur, phase: this.phase });
        this.setTexture('remembererDown');
        this.restoreTint();
        const t = this.scene.add.text(this.x, this.y - 110, 'IT FORGETS — STRIKE', {
            fontSize: '20px', color: '#bae6fd', fontStyle: 'bold',
            stroke: '#000000', strokeThickness: 5,
        }).setOrigin(0.5).setDepth(870);
        this.scene.tweens.add({ targets: t, y: t.y - 30, alpha: 0, delay: 700, duration: 500, onComplete: () => t.destroy() });
        playSound(this.scene, 'energysound', { detune: 800, volume: 0.35 });
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'descend';
        if (!open) { this.guard(); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss8.phaseFor(this.health / this.maxHealth);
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

    guard() {
        const now = this.scene?.time?.now ?? 0;
        if (now - (this._lastGuard ?? -1e9) < 250) return;
        this._lastGuard = now;
        this.stats.guarded++;
        const s = this.scene.add.star(this.x + (this.flipX ? -34 : 34), this.y, 5, 6, 14, 0xbae6fd).setDepth(871);
        this.scene.tweens.add({ targets: s, scale: 1.6, alpha: 0, duration: 200, onComplete: () => s.destroy() });
    }

    applyDamage(x, y, damage = 1) {
        return super.applyDamage(x, y, damage, 0);
    }

    // No contact damage: only echo bursts hurt. Just a nudge apart.
    playerCollide(player) {
        if (!player?.body) return;
        const dir = player.x >= this.x ? 1 : -1;
        if (Math.abs(player.body.velocity.x) < 40) player.setVelocityX(dir * 120);
    }

    // ---------- multiplayer ----------

    netConstructs() {
        const out = [];
        for (const orb of this.orbs) {
            if (orb.stage === 'wait') continue;
            out.push([Math.round(orb.x), Math.round(orb.y),
                (orb.r ?? Boss8.RADIUS) * 2, orb.stage === 'live' ? 1 : 0]);
        }
        return out.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        for (const r of this.remoteOrbs) r.g?.destroy();
        this.remoteOrbs = [];
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [cx, cy, d, state] = c;
            if (![cx, cy, d].every(Number.isFinite) || d < 32 || d > 640) continue;
            if (![0, 1].includes(state)) continue;
            const live = state === 1;
            const g = this.scene.add.graphics().setDepth(846);
            g.fillStyle(live ? 0xffffff : Boss8.COLOR, live ? 0.8 : 0.13)
                .fillCircle(cx, cy, d / 2);
            g.lineStyle(3, live ? Boss8.COLOR : Boss8.COLOR, 0.95)
                .strokeCircle(cx, cy, d / 2);
            if (!live) g.fillStyle(0xe0f2fe, 0.95).fillCircle(cx, cy, 7);
            this.remoteOrbs.push({ g, x: cx, y: cy, r: d / 2, live, key: `${cx}|${cy}` });
        }
        if (!this.shieldDown) {
            this.setTexture(this.remoteOrbs.length ? 'remembererCast' : 'remembererIdle');
        }
    }

    tickRemoteOrbs() {
        const p = this.player;
        if (!p?.body || p.alive === false) return;
        this._remoteHitKeys ??= new Set();
        const cx = (p.body.left + p.body.right) / 2;
        const cy = (p.body.top + p.body.bottom) / 2;
        for (const r of this.remoteOrbs) {
            if (!r.live || this._remoteHitKeys.has(r.key)) continue;
            if (Math.hypot(cx - r.x, cy - r.y) < r.r) {
                this._remoteHitKeys.add(r.key);
                this.scene.time.delayedCall(800, () => this._remoteHitKeys?.delete(r.key));
                p.TakeDamage((p.x >= r.x ? 1 : -1) * 420, -380, 4, 400);
            }
        }
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.clearConstructs();
        if (!remote && this.introShown) {
            this.awake = true;
            this.mode = 'record';
            this.modeUntil = (this.scene?.time?.now ?? 0) + 1000;
            this.trail = [];
        }
    }

    clearConstructs() {
        for (const orb of this.orbs ?? []) orb.g?.destroy();
        this.orbs = [];
        for (const r of this.remoteOrbs ?? []) r.g?.destroy();
        this.remoteOrbs = [];
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player, 'boss8RewardPaid', 500);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss8(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
