import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// THE DUELIST — a pattern/melee boss (Yalo, 2026-12-06).
//
// A grounded swordsman. No projectiles, no contact damage — every
// point of damage comes from a telegraphed sword strike inside a
// COMBO STRING, and the only way to hurt it is the punish window that
// opens after the player survives the WHOLE string.
//
// Strikes (each: a wind-up pose + yellow tint + the exact hit area
// drawn on the floor; the area turns WHITE 0.42s before it lands —
// the jump/move cue, timed to the measured jump curve (a ground jump
// passes 64px ~0.23s in and stays above it ~0.8s); facing locks at
// wind-up start, so it never tracks you mid-swing):
//  * SLASH    low sweep, 165px reach, 64px tall  → jump it, step back, or dash
//  * OVERHEAD tall chop, 30..210px ahead, 240px  → step back or dash
//  * THRUST   lunge 240px forward, 64px tall     → jump it or dash through
//  * SPIN     ring 150px each side, 64px tall    → jump it or back off
//  * LEAP     (phase 3) marks your spot (240px wide) for 0.9s, lands
//             there with a 200px-tall burst      → move out of the mark
// Low strikes (64px) are always jumpable (jump rise ~144px); dash
// i-frames beat everything. Between strikes there is a 220–300ms gap.
//
// Punish window: only after the LAST strike of a string recovers. The
// Duelist kneels (grey, 'STAGGERED') and takes damage for 2.6s / 2.4s
// / 2.2s, +0.9s if you took no hit during the string ('PERFECT').
// Outside the window every hit is GUARDED (clink, no damage). HP
// crossing a phase line during a window ends it with a 1s roar (no
// damage, no attack) and the next phase's strings start.
//
// Strings by phase (HP 360):
//  P1  slash·slash·overhead | thrust·slash | overhead·slash
//  P2  slash·overhead·thrust | spin·slash·slash·overhead | thrust·spin·overhead
//  P3  slash·slash·thrust·overhead·leap | spin·thrust·overhead·leap | leap·slash·spin·overhead
//
// Body: 56x100 at the feet of a 192x192 frame (small box — no wall
// wedging), gravity + tile collision like the walkers. It approaches
// at walking pace and starts a string within ~190px (or after 2.2s,
// or if it is blocked), so a player can always see it coming.
//
// Multiplayer: host-authoritative. Strike areas ride constructs rows
// [centreX, bottomY, width, state] — state 0 low telegraph, 1 low
// live, 2 high telegraph, 3 high live. Non-hosts draw the same areas
// and judge their own player on live rows. The punish window rides
// shieldDown.
export default class Boss7 extends BaseEnemy {
    static MAX_HEALTH = 360;
    static FRAME = 192;
    static BODY_W = 56;
    static BODY_H = 100;
    static COLOR = 0xef4444;   // crimson — arena walls
    static LOW_H = 64;     // low strikes: cleared ~0.23s into a jump
    static FLASH_MS = 420; // white 'jump/move now' flash before a strike
    static HIGH_H = 240;

    static phaseFor(frac) {
        return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
    }

    static ensureTextures(scene) {
        const F = Boss7.FRAME, c = F / 2, foot = F - 4;
        const knight = (key, bladeFrom, bladeTo, kneel = false) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const top = kneel ? foot - 76 : foot - 100;
            g.fillStyle(0x1f2937, 1);
            g.fillRect(c - 24, top + 22, 48, (foot - top) - 40);       // torso
            g.fillRect(c - 22, foot - 22, 16, 22);                    // legs
            g.fillRect(c + 6, foot - 22, 16, 22);
            g.fillStyle(0x374151, 1);
            g.fillCircle(c, top + 12, 14);                            // helm
            g.fillStyle(Boss7.COLOR, 1);
            g.fillRect(c - 10, top + 9, 20, 4);                       // visor slit
            g.fillTriangle(c - 24, top + 22, c - 40, top + 60, c - 24, top + 60); // cape
            g.lineStyle(7, 0xe5e7eb, 1);
            g.lineBetween(c + bladeFrom[0], top + bladeFrom[1], c + bladeTo[0], top + bladeTo[1]);
            g.lineStyle(3, Boss7.COLOR, 1);
            g.lineBetween(c + bladeFrom[0], top + bladeFrom[1], c + bladeFrom[0] + (bladeTo[0] - bladeFrom[0]) * 0.15,
                top + bladeFrom[1] + (bladeTo[1] - bladeFrom[1]) * 0.15);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        knight('duelistIdle', [20, 40], [60, 80]);
        knight('duelistWind', [10, 30], [-30, -50]);   // blade raised back
        knight('duelistStrike', [20, 50], [92, 56]);   // blade extended
        knight('duelistKneel', [20, 50], [70, 76], true);
    }

    constructor(scene, x, y, health = Boss7.MAX_HEALTH) {
        Boss7.ensureTextures(scene);
        super(scene, x, y, 'duelistIdle', health);
        this.name = 'boss7';
        this.bossBarLabel = 'THE DUELIST';
        this.arenaWallColor = Boss7.COLOR;
        this.damage = 0;
        this.knockPower = 200;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle';        // idle | approach | combo | punish | roar
        this.combo = null;
        this.act = null;
        this.boxes = [];           // live/telegraph areas (for net + test)
        this.remoteBoxes = [];
        this.shieldDown = false;
        this.awake = false;
        this.stats = { combos: 0, strikes: 0, hits: 0, punishes: 0, perfect: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss7.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setDepth(860);
        this.setTexture('duelistIdle');
        this.body.setAllowGravity(true);
        this.body.setSize(Boss7.BODY_W, Boss7.BODY_H);
        this.body.setOffset((Boss7.FRAME - Boss7.BODY_W) / 2, Boss7.FRAME - 4 - Boss7.BODY_H);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.mode = 'idle';
        this.combo = this.act = null;
        this.shieldDown = false;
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
        this.tryBossIntro('THE DUELIST', 'SURVIVE THE STRING. THEN STRIKE.', this.insideTrigger(), this.introLockRects());
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemoteBoxes();
            if (this.shieldDown) this.setTexture('duelistKneel');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.mode = 'idle';
            this.idleUntil = this.scene.time.now + 1400;
        }
        if (this.awake) this.tickAI(time, delta);
        else this.setVelocityX(0);
        this.clampToArena();
        this.shieldDown = this.mode === 'punish';
        this.updateBossBarVisibility();
    }

    clampToArena() {
        if (!this.arenaRight) return;
        const minX = this.arenaLeft + 32 + Boss7.BODY_W / 2, maxX = this.arenaRight - 32 - Boss7.BODY_W / 2;
        if (this.x < minX) { this.x = minX; if (this.body.velocity.x < 0) this.body.velocity.x = 0; }
        if (this.x > maxX) { this.x = maxX; if (this.body.velocity.x > 0) this.body.velocity.x = 0; }
    }

    restoreTint() {
        if (this.mode === 'roar') { this.setTint(0xffffff); return; }
        if (this.mode === 'punish' || (this.isRemote && this.shieldDown)) { this.setTint(0x94a3b8); return; }
        if (this.act?.stage === 'wind') { this.setTint(0xfde047); return; }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0xfecaca : 0xff6b6b);
    }

    // Facing is AI-owned (locked per strike); the base flips by velocity.
    locoAnims() { }

    // ---------- AI ----------

    static STRINGS = {
        1: [['slash', 'slash', 'overhead'], ['thrust', 'slash'], ['overhead', 'slash']],
        2: [['slash', 'overhead', 'thrust'], ['spin', 'slash', 'slash', 'overhead'], ['thrust', 'spin', 'overhead']],
        3: [['slash', 'slash', 'thrust', 'overhead', 'leap'], ['spin', 'thrust', 'overhead', 'leap'], ['leap', 'slash', 'spin', 'overhead']],
    };

    windMs(kind) {
        const base = { slash: 650, overhead: 850, thrust: 700, spin: 750, leap: 900 }[kind];
        const k = this.phase === 1 ? 1 : this.phase === 2 ? 0.92 : 0.85;
        return Math.max(600, Math.round(base * k * this.rateMult));
    }

    gapMs() { return this.phase === 1 ? 300 : this.phase === 2 ? 250 : 220; }

    tickAI(time, delta) {
        const now = this.scene.time.now;
        const target = this.nearestPlayer();
        if (this.mode === 'roar') {
            this.setVelocityX(0);
            if (now > this.roarUntil) { this.mode = 'idle'; this.idleUntil = now + 500; this.restoreTint(); }
            return;
        }
        if (this.mode === 'punish') {
            this.setVelocityX(0);
            if (now > this.punishUntil) this.endPunish();
            return;
        }
        if (this.mode === 'combo') { this.tickCombo(now); return; }
        if (!target) { this.setVelocityX(0); return; }
        if (this.mode === 'idle') {
            this.setVelocityX(0);
            this.setTexture('duelistIdle');
            if (now > (this.idleUntil ?? 0)) { this.mode = 'approach'; this.approachStart = now; this.blockedSince = 0; }
            return;
        }
        // approach
        const dx = target.x - this.x;
        this.flipX = dx < 0;
        const sp = this.phase === 1 ? 120 : this.phase === 2 ? 140 : 160;
        const blocked = this.body.blocked.left || this.body.blocked.right;
        if (blocked && !this.blockedSince) this.blockedSince = now;
        if (!blocked) this.blockedSince = 0;
        if (Math.abs(dx) < 190 || now - this.approachStart > 2200 || (this.blockedSince && now - this.blockedSince > 600)) {
            this.startCombo();
            return;
        }
        this.setVelocityX(Math.sign(dx) * sp);
    }

    startCombo() {
        const list = Boss7.STRINGS[this.phase];
        const moves = list[(this.stats.combos + Phaser.Math.Between(0, list.length - 1)) % list.length];
        this.combo = { moves, idx: -1, hitTaken: false, phase: this.phase };
        this.mode = 'combo';
        this.stats.combos++;
        this.note('combo', { moves: moves.join('+'), phase: this.phase });
        this.nextMove();
    }

    nextMove() {
        const c = this.combo;
        c.idx++;
        if (c.idx >= c.moves.length) { this.startPunish(); return; }
        const kind = c.moves[c.idx];
        const target = this.nearestPlayer() ?? this.player;
        const dir = (target?.x ?? this.x) >= this.x ? 1 : -1;
        this.flipX = dir < 0;
        this.setVelocityX(0);
        const now = this.scene.time.now;
        const act = { kind, dir, stage: 'wind', start: now, until: now + this.windMs(kind), hit: false };
        act.box = this.strikeBox(kind, dir, target);
        this.act = act;
        this.setTexture('duelistWind');
        this.restoreTint();
        this.drawBox(act);
        this.note('wind', { kind, x0: Math.round(act.box.x0), x1: Math.round(act.box.x1), high: act.box.high });
        playSound(this.scene, 'energysound', { detune: -500 - c.idx * 100, volume: 0.3 });
    }

    strikeBox(kind, dir, target) {
        const x = this.x, bottom = this.body.bottom;
        const L = this.arenaLeft + 32, R = this.arenaRight - 32;
        const clampBox = (a, b) => ({ x0: Phaser.Math.Clamp(Math.min(a, b), L, R), x1: Phaser.Math.Clamp(Math.max(a, b), L, R) });
        let r;
        if (kind === 'slash') r = { ...clampBox(x + dir * 10, x + dir * 175), h: Boss7.LOW_H, high: false };
        else if (kind === 'overhead') r = { ...clampBox(x + dir * 30, x + dir * 210), h: Boss7.HIGH_H, high: true };
        else if (kind === 'thrust') r = { ...clampBox(x, x + dir * 330), h: Boss7.LOW_H, high: false };
        else if (kind === 'spin') r = { ...clampBox(x - 150, x + 150), h: Boss7.LOW_H, high: false };
        else {
            const tx = Phaser.Math.Clamp(target?.x ?? x, L + 120, R - 120);
            r = { ...clampBox(tx - 120, tx + 120), h: 200, high: true, landX: tx };
        }
        r.bottom = bottom;
        return r;
    }

    drawBox(act) {
        const b = act.box;
        const color = b.high ? 0xb91c1c : 0xf97316;
        const g = this.scene.add.graphics().setDepth(846);
        g.fillStyle(color, 0.28);
        g.fillRect(b.x0, b.bottom - b.h, b.x1 - b.x0, b.h);
        g.lineStyle(3, color, 0.95);
        g.strokeRect(b.x0, b.bottom - b.h, b.x1 - b.x0, b.h);
        // Floor bar so the area reads even when the top is off-screen.
        g.fillStyle(color, 0.95);
        g.fillRect(b.x0, b.bottom - 6, b.x1 - b.x0, 6);
        act.gfx = g;
        this.boxes.push({ act, g });
    }

    tickCombo(now) {
        const act = this.act;
        if (!act) { this.nextMove(); return; }
        if (act.stage === 'wind') {
            this.setVelocityX(0);
            // Last 0.42s: the area turns white — "jump / move now".
            if (now > act.until - Boss7.FLASH_MS && !act.flashed) {
                act.flashed = true;
                act.gfx?.clear();
                const b = act.box;
                act.gfx?.fillStyle(0xffffff, 0.45).fillRect(b.x0, b.bottom - b.h, b.x1 - b.x0, b.h);
                act.gfx?.lineStyle(3, 0xffffff, 1).strokeRect(b.x0, b.bottom - b.h, b.x1 - b.x0, b.h);
            }
            if (now >= act.until) {
                act.stage = 'active';
                act.activeAt = now;
                act.until = now + (act.kind === 'thrust' ? 220 : act.kind === 'leap' ? 160 : act.kind === 'spin' ? 160 : 130);
                this.setTexture('duelistStrike');
                this.restoreTint();
                this.stats.strikes++;
                this.note('strike', { kind: act.kind });
                if (act.kind === 'thrust') this.setVelocityX(act.dir * 920);
                if (act.kind === 'leap') { this.x = act.box.landX; this.body.reset(this.x, this.y); this.scene.cameras.main.shake(120, 0.004); }
                act.gfx?.clear();
                const b = act.box;
                act.gfx?.fillStyle(0xffffff, 0.75).fillRect(b.x0, b.bottom - b.h, b.x1 - b.x0, b.h);
                playSound(this.scene, 'energysound', { detune: 400, volume: 0.45 });
            }
        } else if (act.stage === 'active') {
            this.judgeHit(act.box, act);
            if (now >= act.until) {
                act.stage = 'recover';
                act.until = now + this.gapMs();
                this.setVelocityX(0);
                this.removeBox(act);
                this.setTexture('duelistIdle');
                this.restoreTint();
            }
        } else if (now >= act.until) {
            this.act = null;
            this.nextMove();
        }
    }

    judgeHit(box, act) {
        const p = this.player;
        if (!p?.body || p.alive === false || act.hit) return;
        const b = p.body;
        if (b.right > box.x0 && b.left < box.x1 && b.bottom > box.bottom - box.h + 2 && b.top < box.bottom) {
            act.hit = true;
            const dir = p.x >= this.x ? 1 : -1;
            if (p.TakeDamage(dir * 420, -360, 4, 400) !== false) {
                this.stats.hits++;
                if (this.combo) this.combo.hitTaken = true;
                this.note('hit', { kind: act.kind });
            }
        }
    }

    removeBox(act) {
        act.gfx?.destroy();
        act.gfx = null;
        this.boxes = this.boxes.filter((x) => x.act !== act);
    }

    startPunish() {
        const perfect = !this.combo?.hitTaken;
        const base = this.phase === 1 ? 2600 : this.phase === 2 ? 2400 : 2200;
        const dur = base + (perfect ? 900 : 0);
        this.mode = 'punish';
        this.punishUntil = this.scene.time.now + dur;
        this.stats.punishes++;
        if (perfect) this.stats.perfect++;
        this.note('punish', { dur, perfect });
        this.combo = null;
        this.act = null;
        this.setVelocityX(0);
        this.setTexture('duelistKneel');
        this.restoreTint();
        this.floatText(perfect ? 'PERFECT — STAGGERED' : 'STAGGERED', perfect ? '#facc15' : '#e2e8f0');
        playSound(this.scene, 'energysound', { detune: 900, volume: 0.4 });
    }

    endPunish(roar = false) {
        this.note('punishEnd', { roar });
        this.setTexture('duelistIdle');
        if (roar) {
            this.mode = 'roar';
            this.roarUntil = this.scene.time.now + 1000;
            this.scene.cameras.main.shake(200, 0.004);
        } else {
            this.mode = 'idle';
            this.idleUntil = this.scene.time.now + 600;
        }
        this.restoreTint();
    }

    floatText(text, color) {
        const t = this.scene.add.text(this.x, this.y - 120, text, {
            fontSize: '20px', color, fontStyle: 'bold', stroke: '#000000', strokeThickness: 5,
        }).setOrigin(0.5).setDepth(870);
        this.scene.tweens.add({ targets: t, y: t.y - 30, alpha: 0, delay: 700, duration: 500, onComplete: () => t.destroy() });
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'punish';
        if (!open) { this.guard(); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss7.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.endPunish(true);
            }
        }
        return ok;
    }

    guard() {
        const now = this.scene?.time?.now ?? 0;
        if (now - (this._lastGuard ?? -1e9) < 250) return;
        this._lastGuard = now;
        this.stats.guarded++;
        const s = this.scene.add.star(this.x + (this.flipX ? -30 : 30), this.y + 20, 5, 6, 14, 0xffffff).setDepth(871);
        this.scene.tweens.add({ targets: s, scale: 1.6, alpha: 0, duration: 200, onComplete: () => s.destroy() });
    }

    // No knockback/stun from hits — its footing is AI-owned.
    applyDamage(x, y, damage = 1) {
        return super.applyDamage(x, y, damage, 0);
    }

    // No contact damage: only strikes hurt. Just a nudge apart.
    playerCollide(player) {
        if (!player?.body) return;
        const dir = player.x >= this.x ? 1 : -1;
        if (Math.abs(player.body.velocity.x) < 40) player.setVelocityX(dir * 120);
    }

    // ---------- multiplayer ----------

    netConstructs() {
        const out = [];
        for (const { act } of this.boxes) {
            const b = act.box;
            const live = act.stage === 'active';
            const w = Phaser.Math.Clamp(Math.round(b.x1 - b.x0), 32, 640);
            out.push([Math.round((b.x0 + b.x1) / 2), Math.round(b.bottom), w, (b.high ? 2 : 0) + (live ? 1 : 0)]);
        }
        return out.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        for (const r of this.remoteBoxes) r.g?.destroy();
        this.remoteBoxes = [];
        let anyTele = false, anyLive = false;
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [cx, bottom, w, state] = c;
            if (![cx, bottom, w].every(Number.isFinite) || w < 32 || w > 640) continue;
            if (![0, 1, 2, 3].includes(state)) continue;
            const high = state >= 2, live = state % 2 === 1;
            const box = { x0: cx - w / 2, x1: cx + w / 2, bottom, h: high ? Boss7.HIGH_H : Boss7.LOW_H, high };
            const g = this.scene.add.graphics().setDepth(846);
            const color = live ? 0xffffff : high ? 0xb91c1c : 0xf97316;
            g.fillStyle(color, live ? 0.7 : 0.28).fillRect(box.x0, bottom - box.h, w, box.h);
            g.lineStyle(3, color, 0.95).strokeRect(box.x0, bottom - box.h, w, box.h);
            const key = `${cx}|${w}|${high}`;
            this.remoteBoxes.push({ g, box, live, key });
            if (live) anyLive = true; else anyTele = true;
        }
        if (!this.shieldDown) this.setTexture(anyLive ? 'duelistStrike' : anyTele ? 'duelistWind' : 'duelistIdle');
    }

    tickRemoteBoxes() {
        const p = this.player;
        if (!p?.body || p.alive === false) return;
        this._remoteHitKeys ??= new Set();
        for (const r of this.remoteBoxes) {
            if (!r.live || this._remoteHitKeys.has(r.key)) continue;
            const b = p.body, box = r.box;
            if (b.right > box.x0 && b.left < box.x1 && b.bottom > box.bottom - box.h + 2 && b.top < box.bottom) {
                this._remoteHitKeys.add(r.key);
                this.scene.time.delayedCall(600, () => this._remoteHitKeys?.delete(r.key));
                p.TakeDamage((p.x >= this.x ? 1 : -1) * 420, -360, 4, 400);
            }
        }
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        for (const { act } of [...this.boxes]) this.removeBox(act);
        for (const r of this.remoteBoxes) r.g?.destroy();
        this.remoteBoxes = [];
        this.combo = this.act = null;
        if (!remote && this.introShown) {
            this.awake = true;
            this.mode = 'idle';
            this.idleUntil = (this.scene?.time?.now ?? 0) + 1200;
        }
    }

    clearConstructs() {
        for (const { act } of [...(this.boxes ?? [])]) this.removeBox(act);
        this.boxes = [];
        for (const r of this.remoteBoxes ?? []) r.g?.destroy();
        this.remoteBoxes = [];
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player, 'boss7RewardPaid', 400);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss7(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.combo = this.act = null;
        this.clearConstructs();
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
