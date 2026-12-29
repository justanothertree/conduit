import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";
import { LAMPLIGHTER, lamplighterPools, lamplighterThirdX }
    from "./telegraphDefs.js";

// THE LAMPLIGHTER — Boss Arena / editor boss (boss21). No
// world of its own (provisional placement, flagged): it joins
// the Boss Arena roster and the editor palette, and grants NO
// relic — arena kills pay nothing anyway (BossArena policy)
// and an editor/community-map kill pays the usual one-time
// bounty + loot with no relic attached (Glasswright
// precedent).
//
// A lighthouse hung in the arena, sweeping one pool of light
// across the floor. One readable verb, Sniper-style, and the
// inverse of the Glasswright's ring:
//
//  * LIGHT — a dashed pool of light marks a disc on the floor
//    for ~1.7s (the telegraph: dashed rim, ghost cylinder,
//    light cone from the lens), then the dark FLASHES for
//    0.55s: everywhere outside the pool hurts. GET IN THE
//    LIGHT — be standing in the pool when it flashes. Pools
//    step between arena thirds (never a full-room sprint:
//    adjacent thirds only), so the telegraph always covers
//    the run. The drawn pool is the safe pool (body centre
//    inside the rim, under the cylinder top) — no invisible
//    safety, no projectiles, no contact damage.
//  * LENS OPEN — after three flashes the lighthouse sinks to
//    the floor and the lens cracks open gold, shield down:
//    the only time it takes damage. Then it rises again.
//
// Phases (HP 560, provisional): P1 wide pool, long telegraph;
// P2 narrower, shorter; P3 two pools at once (pick either)
// with the shortest telegraph. Nothing here touches player
// movement. Editor placement wants a flat arena floor — the
// pools sit on the probed floor line (Glasswright caveat).
//
// Multiplayer: host-authoritative. Each pool rides one
// constructs row [poolX, floorY, radius, state]: state 0
// telegraph, state 1 live. Guests rebuild the same pools
// from the rows, draw them and judge their own player; the
// open window rides shieldDown. Guest expiry is split by row
// state (K.syncRemoteRowExpiry): telegraph rows 2100ms, live
// rows live duration + 200ms from first sight, so a dropped
// end packet cannot leave a phantom flash judging damage.
export default class Boss21 extends BaseEnemy {
    static MAX_HEALTH = 560;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0xfde68a;   // lamp gold — pool, walls
    static LIVE_MS = LAMPLIGHTER.liveMs;
    static POOL_H = LAMPLIGHTER.poolH;       // safe cylinder height above floor

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss21.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const stone = open ? 0x57534e : 0x44403c;
            const stripe = open ? 0xb45309 : 0x991b1b;
            const lens = open ? 0xfbbf24 : 0xfde68a;
            // Hanging chains to the gallery.
            g.lineStyle(5, 0x64748b, 1);
            g.lineBetween(c - 52, 0, c - 40, 34);
            g.lineBetween(c + 52, 0, c + 40, 34);
            // Tapered tower with two painted stripes + door.
            g.fillStyle(stone, 1);
            g.fillTriangle(c - 34, 44, c + 34, 44, c + 52, F - 18);
            g.fillTriangle(c - 34, 44, c - 52, F - 18, c + 52, F - 18);
            g.fillStyle(stripe, 1);
            g.fillRect(c - 40, 84, 80, 20);
            g.fillRect(c - 47, 128, 94, 20);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c, F - 34, 30, 44);
            g.fillRect(c - 15, F - 34, 30, 18);
            // Rocky base.
            g.fillStyle(0x292524, 1);
            g.fillEllipse(c, F - 10, 130, 30);
            g.fillTriangle(c - 62, F - 8, c - 30, F - 30, c - 8, F - 8);
            g.fillTriangle(c + 62, F - 8, c + 28, F - 28, c + 6, F - 8);
            // Gallery + lamp room + roof.
            g.fillStyle(0x1c1917, 1).fillRect(c - 46, 36, 92, 10);
            g.fillStyle(0x292524, 1).fillRect(c - 30, 8, 60, 30);
            g.fillStyle(lens, 1).fillCircle(c, 23, open ? 15 : 12);
            g.fillStyle(0xffffff, 1).fillCircle(c - 4, 18, 4);
            g.lineStyle(4, 0x1c1917, 1);
            for (const dx of [-30, -15, 0, 15, 30]) {
                g.lineBetween(c + dx, 8, c + dx, 38);
            }
            g.fillStyle(stripe, 1)
                .fillTriangle(c - 38, 10, c + 38, 10, c, -16 + 10);
            if (open) {
                // Cracked lens glow spilling down the tower.
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 12, 30, c - 4, 58);
                g.lineBetween(c + 14, 28, c + 6, 66);
                g.fillStyle(0xfbbf24, 0.35).fillCircle(c, 23, 26);
            }
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('lamplighter', false);
        make('lamplighterOpen', true);
    }

    constructor(scene, x, y, health = Boss21.MAX_HEALTH) {
        Boss21.ensureTextures(scene);
        super(scene, x, y, 'lamplighter', health);
        this.name = 'boss21';
        this.bossBarLabel = 'THE LAMPLIGHTER';
        this.arenaWallColor = Boss21.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|tele|live|descend|open|winch|roar
        this.shieldDown = false;
        this.awake = false;
        this.cycle = 0;
        this.volley = 0;
        this.third = 1;     // current pool third (0/1/2)
        this.pools = [];    // [{x, r}] on the floor line
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss21.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('lamplighter');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss21.BODY, Boss21.BODY);
        this.body.setOffset((Boss21.FRAME - Boss21.BODY) / 2,
            (Boss21.FRAME - Boss21.BODY) / 2);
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
        this.third = 1;
        this.pools = [];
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
    arenaRect() {
        return { left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY, groundTop: this.groundTop };
    }
    poolRadius() {
        return LAMPLIGHTER.poolRadius[this.phase - 1];
    }
    thirdX(t) {
        return lamplighterThirdX(this.arenaRect(), t);
    }

    // Next pool third: step to an adjacent third (never a
    // full-room sprint), bouncing at the walls. Deterministic
    // walk 1→2→1→0→1… so the route is learnable, Sniper-style.
    nextThird() {
        const seq = LAMPLIGHTER.thirdSeq;
        return seq[this.cycle % seq.length];
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE LAMPLIGHTER',
            'GET IN THE LIGHT.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            if (this.shieldDown && !this._wasShieldDown) {
                K.floatText(this, 'LENS OPEN — STRIKE', '#fde68a', -120);
                playSound(this.scene, 'energysound',
                    { detune: 900, volume: 0.3 });
            }
            this._wasShieldDown = this.shieldDown;
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown ? 'lamplighterOpen' : 'lamplighter');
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
        this.setTint(this.phase === 2 ? 0xfef3c7 : 0xfbbf24);
    }

    locoAnims() { }

    // ---------- AI ----------
    teleMs() {
        return Math.max(1000,
            LAMPLIGHTER.teleMs[this.phase - 1] * this.rateMult);
    }

    beginTele(now) {
        this.third = this.nextThird();
        // Shared def (telegraphDefs.js): phase-3 second pool
        // included; the editor preview reads the same table.
        this.pools = lamplighterPools(
            this.arenaRect(), this.phase, this.cycle);
        this.cycle++;
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle, third: this.third,
            pools: this.pools.length });
        playSound(this.scene, 'energysound', { detune: 800, volume: 0.3 });
        K.floatText(this, 'GET IN THE LIGHT', '#fde68a', -130);
    }

    tickAI() {
        const now = this.scene.time.now;
        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.centreY(), 240);
            this.clearPools();
            if (now > this.roarUntil) { this.volley = 0; this.beginTele(now); }
            return;
        }
        if (this.mode === 'tele') {
            K.driftTo(this, this.centreX(), this.centreY(), 200);
            this.drawPools(this.pools, true, this.groundTop);
            if (now >= this.modeUntil) {
                this.mode = 'live';
                this.modeStart = now;
                this.modeUntil = now + Boss21.LIVE_MS;
                playSound(this.scene, 'energysound',
                    { detune: -400, volume: 0.5 });
                this.scene.cameras.main.shake(90, 0.002);
            }
            return;
        }
        if (this.mode === 'live') {
            K.driftTo(this, this.centreX(), this.centreY(), 160);
            this.drawPools(this.pools, false, this.groundTop);
            this.judgePools(this.pools, this.groundTop);
            if (now >= this.modeUntil) {
                this.clearPools();
                this.volley++;
                if (this.volley >= 3) {
                    this.volley = 0;
                    this.mode = 'descend';
                    K.floatText(this, 'LAMP SINKING — GET CLOSE',
                        '#fde68a', -130);
                } else this.beginTele(now);
            }
            return;
        }
        if (this.mode === 'descend') {
            this.clearPools();
            K.driftTo(this, this.centreX(), this.groundTop - 92, 340);
            if (Math.hypot(this.x - this.centreX(),
                this.y - (this.groundTop - 92)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2400
                    : this.phase === 2 ? 2100 : 2000;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('lamplighterOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'LENS OPEN — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('lamplighter');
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

    // Safe = body centre inside a pool rim and under the
    // cylinder top. Outside every pool during the flash hurts
    // (once per flash via the hurt cooldown).
    judgePools(pools, floorY) {
        const p = this.player;
        const q = K.playerBox(p);
        if (!q || p.alive === false) return;
        const safe = pools.some((pool) =>
            Math.abs(q.cx - pool.x) <= pool.r
            && q.cy >= floorY - Boss21.POOL_H
            && q.cy <= floorY + 16);
        if (!safe) {
            const nearest = pools.reduce((a, b) =>
                Math.abs(q.cx - a.x) < Math.abs(q.cx - b.x) ? a : b);
            const dir = q.cx >= nearest.x ? 1 : -1;
            K.hurt(this, 'dark', dir, 7, 900, -540);
        }
    }

    // Phone visibility: the pool can sit off-camera in portrait
    // — that is the one place the player must go, so edge
    // strips point at it (Glasswright treatment, pool-shaped).
    drawEdgeIndicators(pools, floorY, telegraph) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        // Suppress horizontal chevrons when any safe pool is
        // already on-screen: on portrait phones another pool
        // off-screen flashed "get in the light" while the
        // player was already standing in a visible safe pool.
        const anyOnScreen = pools.some((p) =>
            p.x + p.r >= view.x + 8
            && p.x - p.r <= view.x + view.width - 8);
        const left = !anyOnScreen
            && pools.some((p) => p.x + p.r < view.x + 8);
        const right = !anyOnScreen && pools.some(
            (p) => p.x - p.r > view.x + view.width - 8);
        const top = false;
        const bottom = floorY - Boss21.POOL_H > view.y + view.height - 8;
        this.lastEdge = { left, right, top, bottom, telegraph };
        g.setVisible(left || right || bottom);
        if (!left && !right && !bottom) return;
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
        const chev = telegraph ? 0x451a03 : 0xffffff;
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(Boss21.COLOR, stripAlpha)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(chev, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        if (bottom) {
            const botY = ui?.edgeStripBottom?.()
                ?? H - Math.max(72, insets.bottom + 27);
            g.fillStyle(Boss21.COLOR, stripAlpha)
                .fillRect(insets.left, botY - 5,
                    W - insets.left - insets.right, 10);
            g.fillStyle(chev, 0.95);
            for (let x = insets.left + 70; x < W - insets.right - 40;
                x += 110) {
                g.fillTriangle(x, botY + 22, x - 15, botY + 4,
                    x + 15, botY + 4);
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

    drawPools(pools, telegraph, floorY, append = false) {
        if (!this.poolG?.active) {
            this.poolG = this.scene.add.graphics().setDepth(846);
        }
        if (!append) this.drawEdgeIndicators(pools, floorY, telegraph);
        const g = this.poolG;
        if (!append) g.clear();
        this.lastPoolFloor = floorY;
        if (!telegraph && !append) {
            // The flash: the whole arena darkens red except the
            // pools — drawn before the pools so they stay bright.
            g.fillStyle(0x7f1d1d, 0.32).fillRect(this.arenaLeft,
                this.ceilingY, this.arenaRight - this.arenaLeft,
                floorY - this.ceilingY);
        }
        for (const pool of pools) {
            const top = floorY - Boss21.POOL_H;
            if (telegraph) {
                // Ghost cylinder + dashed rim + cone from the
                // lens: the exact pool that will be safe.
                g.fillStyle(Boss21.COLOR, 0.10)
                    .fillRect(pool.x - pool.r, top, pool.r * 2,
                        Boss21.POOL_H);
                g.fillStyle(Boss21.COLOR, 0.16)
                    .fillEllipse(pool.x, floorY, pool.r * 2, 68);
                g.lineStyle(3, Boss21.COLOR, 0.7);
                g.lineBetween(this.x, this.y - 72, pool.x - pool.r, floorY);
                g.lineBetween(this.x, this.y - 72, pool.x + pool.r, floorY);
                g.lineStyle(4, Boss21.COLOR, 0.95);
                const SEG = 36;
                for (let i = 0; i < SEG; i += 2) {
                    const a0 = i / SEG * Math.PI * 2;
                    const a1 = (i + 1) / SEG * Math.PI * 2;
                    g.lineBetween(
                        pool.x + Math.cos(a0) * pool.r,
                        floorY + Math.sin(a0) * 34,
                        pool.x + Math.cos(a1) * pool.r,
                        floorY + Math.sin(a1) * 34);
                }
                g.lineStyle(3, Boss21.COLOR, 0.9);
                g.lineBetween(pool.x - pool.r, top, pool.x - pool.r, floorY);
                g.lineBetween(pool.x + pool.r, top, pool.x + pool.r, floorY);
                g.lineBetween(pool.x - pool.r, top, pool.x + pool.r, top);
                // Down chevrons: get in here.
                g.lineStyle(5, 0xffffff, 0.95);
                for (const dy of [0, 18]) {
                    const y = top + 26 + dy;
                    g.lineBetween(pool.x - 18, y - 10, pool.x, y);
                    g.lineBetween(pool.x, y, pool.x + 18, y - 10);
                }
            } else {
                g.fillStyle(Boss21.COLOR, 0.28)
                    .fillRect(pool.x - pool.r, top, pool.r * 2,
                        Boss21.POOL_H);
                g.fillStyle(0xfef3c7, 0.85)
                    .fillEllipse(pool.x, floorY, pool.r * 2, 68);
                g.lineStyle(5, 0xffffff, 0.95)
                    .strokeEllipse(pool.x, floorY, pool.r * 2, 68);
                g.lineStyle(3, Boss21.COLOR, 0.95);
                g.lineBetween(pool.x - pool.r, top, pool.x - pool.r, floorY);
                g.lineBetween(pool.x + pool.r, top, pool.x + pool.r, floorY);
                g.lineBetween(pool.x - pool.r, top, pool.x + pool.r, top);
            }
        }
    }

    clearPools() {
        this.poolG?.clear();
        this.edgeG?.clear();
        this.edgeG?.setVisible(false);
    }

    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, Boss21.COLOR); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss21.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                this.shieldDown = false;
                this.clearPools();
                this.setTexture('lamplighter');
                this.scene.cameras.main.shake(200, 0.004);
                K.floatText(this, 'THE LAMP FLARES', '#fde68a', -130);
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
    // One row per pool: [poolX, floorY, radius, state],
    // state 0 telegraph, state 1 live.
    netConstructs() {
        if (this.mode !== 'tele' && this.mode !== 'live') return [];
        const state = this.mode === 'tele' ? 0 : 1;
        return this.pools.map((p) => [Math.round(p.x),
            Math.round(this.groundTop), Math.round(p.r), state]);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.slice(0, 3).every(Number.isFinite)
            && c[2] >= 64 && c[2] <= 320
            && Number.isInteger(c[3]) && c[3] >= 0 && c[3] <= 1);
        K.syncRemoteRowExpiry(this, this.remoteRows, 2100,
            Boss21.LIVE_MS + 200);
    }

    tickRemoteConstructs() {
        const rows = K.liveRemoteRows(this);
        const poolsOf = (list) => list.map((r) => ({ x: r[0], r: r[2] }));
        const tele = poolsOf(rows.tele);
        const live = poolsOf(rows.live);
        if (!tele.length && !live.length) {
            this.clearPools();
            return;
        }
        const src = rows.live[0] ?? rows.tele[0];
        const floorY = src[1];
        if (live.length) this.drawPools(live, false, floorY);
        if (tele.length) {
            this.drawPools(tele, true, floorY, live.length > 0);
        }
        if (live.length) this.judgePools(live, floorY);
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
        this.clearPools();
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        // No relic for this boss (flagged, Glasswright
        // precedent): bounty + loot only outside the arena.
        this.payBossBounty(player ?? this.scene.player,
            'boss21RewardPaid', 950);
        this.dropFirstKillLoot('boss21LootDropped',
            'lamplighter-1', 'lamplighter-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss21(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.poolG?.destroy();
        this.poolG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
