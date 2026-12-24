import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE LOOMWEAVER — World 10's braid-end boss (boss18).
//
// A great loom hung in a tall arena, warp threads strung wall
// to wall. One readable verb, Sniper-style:
//
//  * WEAVE — dashed threads (diagonal chords across the arena)
//    show for ~1.1s (the telegraph, anchor rings on the walls),
//    then SNAP solid for 0.5s: touching a snapped thread hurts.
//    Be where no thread is — the patterns (cross, steep pair,
//    shallow pair) always leave most of the floor safe. The
//    drawn thread is the hit line — no invisible damage.
//  * SHUTTLE — after three weaves the shuttle drops, the loom
//    sinks to the floor and the spool-core cracks open gold,
//    shield down: the only time it takes damage. Then it rises.
//
// Phases (HP 500, provisional): P1 two threads, P2 three,
// P3 three with a shorter telegraph. Pattern order rotates so
// the safe floor moves. No contact damage — threads are the
// whole fight. Nothing here touches player movement.
//
// Multiplayer: host-authoritative. Each thread rides two
// constructs rows [x, y, 64, state] (start, end — consecutive
// pairs): state 0 telegraph, state 1 live snap. Guests draw
// the same threads and judge their own player; the open window
// rides shieldDown. Guest expiry is split by row state
// (K.syncRemoteRowExpiry): telegraph rows 1600ms, live rows
// snap duration + 200ms from first sight, so a dropped end
// packet cannot leave phantom threads judging damage.
export default class Boss18 extends BaseEnemy {
    static MAX_HEALTH = 500;
    static FRAME = 192;
    static BODY = 84;
    static COLOR = 0xf472b6;   // loom pink — threads, walls
    static THREAD_R = 14;      // hit half-width of a snapped thread
    static SNAP_MS = 500;

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss18.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const wood = open ? 0x7c2d12 : 0x431407;
            const thread = open ? 0xfde68a : 0xf472b6;
            // Loom frame: two posts, top + bottom beams.
            g.fillStyle(wood, 1);
            g.fillRect(c - 80, 26, 14, F - 52);
            g.fillRect(c + 66, 26, 14, F - 52);
            g.fillRect(c - 88, 18, 176, 14);
            g.fillRect(c - 88, F - 32, 176, 14);
            // Warp threads strung between the beams.
            g.lineStyle(3, thread, 0.85);
            for (let i = 0; i < 9; i++) {
                const x = c - 56 + i * 14;
                g.lineBetween(x, 32, x + (i % 2 ? 7 : -7), F - 32);
            }
            // Weft band + spool-core: sealed pink, cracked gold open.
            g.fillStyle(open ? 0x9a3412 : 0x831843, 1)
                .fillRect(c - 60, c - 16, 120, 32);
            g.fillStyle(0x27272a, 1).fillCircle(c, c, 32);
            g.fillStyle(open ? 0xfbbf24 : 0xec4899, 1).fillCircle(c, c, 22);
            g.fillStyle(0xffffff, 1).fillCircle(c - 6, c - 6, 5);
            if (open) {
                g.lineStyle(4, 0xfde68a, 1);
                g.lineBetween(c - 18, c - 28, c - 4, c + 2);
                g.lineBetween(c + 20, c - 22, c + 6, c + 14);
            }
            // Hanging chains.
            g.lineStyle(5, 0x64748b, 1);
            g.lineBetween(c - 73, 0, c - 73, 20);
            g.lineBetween(c + 73, 0, c + 73, 20);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('loomweaver', false);
        make('loomweaverOpen', true);
    }

    constructor(scene, x, y, health = Boss18.MAX_HEALTH) {
        Boss18.ensureTextures(scene);
        super(scene, x, y, 'loomweaver', health);
        this.name = 'boss18';
        this.bossBarLabel = 'THE LOOMWEAVER';
        this.arenaWallColor = Boss18.COLOR;
        this.damage = 0;
        this.knockPower = 240;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle'; // idle|tele|snap|descend|open|winch|roar
        this.shieldDown = false;
        this.awake = false;
        this.cycle = 0;
        this.weave = 0;
        this.threads = [];
        this.stats = { volleys: 0, hits: 0, windows: 0, guarded: 0, phaseChanges: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss18.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.homeX = x;
        this.homeY = y;
        this.setDepth(860);
        this.setTexture('loomweaver');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss18.BODY, Boss18.BODY);
        this.body.setOffset((Boss18.FRAME - Boss18.BODY) / 2,
            (Boss18.FRAME - Boss18.BODY) / 2);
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
        this.weave = 0;
        this.threads = [];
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
    threadCount() { return this.phase === 1 ? 2 : 3; }

    // Thread chords for weave n, in arena fractions. Every
    // pattern leaves most of the floor thread-free.
    pattern(n) {
        const L = this.arenaLeft + 16, R = this.arenaRight - 16;
        const T = this.ceilingY + 40, B = this.groundTop - 8;
        const w = R - L, h = B - T, cx = (L + R) / 2;
        const sets = [
            // Cross: diagonals meet mid-arena, floor centre safe.
            [[L, T + 0.12 * h, R, B], [L, B, R, T + 0.12 * h]],
            // Steep pair: threads land mid-floor, corners safe.
            [[L + 0.22 * w, T, L + 0.52 * w, B],
             [R - 0.22 * w, T, R - 0.52 * w, B]],
            // Shallow pair: whole floor safe — do not jump.
            [[L, T + 0.32 * h, R, T + 0.62 * h],
             [L, T + 0.62 * h, R, T + 0.32 * h]],
        ];
        const out = sets[n % sets.length].map(
            ([x1, y1, x2, y2]) => ({ x1, y1, x2, y2 }));
        if (this.threadCount() > 2) {
            out.push({ x1: cx, y1: T, x2: cx, y2: B });
        }
        return out;
    }

    note(ev, extra) { K.note(this, ev, extra); }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE LOOMWEAVER',
            'MIND THE THREADS.',
            K.insideTrigger(this), K.introLockRects(this));
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemoteConstructs();
            this.setTexture(this.shieldDown ? 'loomweaverOpen' : 'loomweaver');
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
        this.setTint(this.phase === 2 ? 0xfbcfe8 : 0xfde68a);
    }

    locoAnims() { }

    // ---------- AI ----------
    teleMs() {
        return Math.max(800, (this.phase === 3 ? 950 : 1100) * this.rateMult);
    }

    beginTele(now) {
        this.cycle++;
        this.threads = this.pattern(this.weave);
        this.mode = 'tele';
        this.modeStart = now;
        this.modeUntil = now + this.teleMs();
        this.stats.volleys++;
        this.note('tele', { cycle: this.cycle, weave: this.weave });
        playSound(this.scene, 'energysound', { detune: 500, volume: 0.3 });
        K.floatText(this, 'MIND THE THREADS', '#f9a8d4', -130);
    }

    tickAI() {
        const now = this.scene.time.now;
        if (this.mode === 'roar') {
            K.driftTo(this, this.centreX(), this.centreY(), 240);
            this.clearThreads();
            if (now > this.roarUntil) { this.weave = 0; this.beginTele(now); }
            return;
        }
        if (this.mode === 'tele') {
            K.driftTo(this, this.centreX(), this.centreY(), 200);
            this.drawThreads(this.threads, true);
            if (now >= this.modeUntil) {
                this.mode = 'snap';
                this.modeStart = now;
                this.modeUntil = now + Boss18.SNAP_MS;
                playSound(this.scene, 'energysound', { detune: -500, volume: 0.45 });
            }
            return;
        }
        if (this.mode === 'snap') {
            K.driftTo(this, this.centreX(), this.centreY(), 160);
            this.drawThreads(this.threads, false);
            this.judgeThreads(this.threads);
            if (now >= this.modeUntil) {
                this.clearThreads();
                this.weave++;
                if (this.weave >= 3) { this.weave = 0; this.mode = 'descend'; }
                else this.beginTele(now);
            }
            return;
        }
        if (this.mode === 'descend') {
            this.clearThreads();
            K.driftTo(this, this.centreX(), this.groundTop - 92, 340);
            if (Math.hypot(this.x - this.centreX(),
                this.y - (this.groundTop - 92)) < 26) {
                this.mode = 'open';
                const dur = this.phase === 1 ? 2400
                    : this.phase === 2 ? 2100 : 1800;
                this.modeUntil = now + dur;
                this.stats.windows++;
                this.setTexture('loomweaverOpen');
                this.restoreTint();
                this.scene.cameras.main.shake(160, 0.003);
                K.floatText(this, 'SHUTTLE DOWN — STRIKE', '#fde68a', -120);
                this.note('open', { dur });
            }
            return;
        }
        if (this.mode === 'open') {
            this.setVelocity(0, 0);
            if (now >= this.modeUntil) {
                this.mode = 'winch';
                this.setTexture('loomweaver');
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

    // Distance from the player box to a thread segment: the
    // drawn thread (half-width THREAD_R) is the hit line.
    static segHitsPlayer(p, t) {
        const q = K.playerBox(p);
        if (!q || p.alive === false) return false;
        // Sample the segment finely enough that no gap > 24px.
        const len = Math.hypot(t.x2 - t.x1, t.y2 - t.y1);
        const steps = Math.max(2, Math.ceil(len / 24));
        for (let i = 0; i <= steps; i++) {
            const x = t.x1 + (t.x2 - t.x1) * i / steps;
            const y = t.y1 + (t.y2 - t.y1) * i / steps;
            const nx = Math.max(q.l + 4, Math.min(q.r - 4, x));
            const ny = Math.max(q.t + 4, Math.min(q.b - 4, y));
            if (Math.hypot(x - nx, y - ny) < Boss18.THREAD_R) return true;
        }
        return false;
    }

    judgeThreads(threads) {
        const p = this.player;
        for (const t of threads) {
            if (Boss18.segHitsPlayer(p, t)) {
                const dir = p.x >= this.centreX() ? 1 : -1;
                K.hurt(this, 'thread', dir, 7, 900, -540);
            }
        }
    }

    // Phone visibility: threads span wider than a portrait
    // viewport, so an anchor can sit off-camera. Screen-space
    // edge strips with outward chevrons (boss16/17 treatment,
    // playerUI safe-area geometry from Part B).
    drawEdgeIndicators(threads) {
        if (!this.edgeG?.active) {
            this.edgeG = this.scene.add.graphics()
                .setDepth(880).setScrollFactor(0);
        }
        const g = this.edgeG;
        g.clear();
        const view = this.scene.cameras.main.worldView;
        const pts = threads.flatMap((t) => [[t.x1, t.y1], [t.x2, t.y2]]);
        const left = pts.some(([x]) => x < view.x + 8);
        const right = pts.some(([x]) => x > view.x + view.width - 8);
        const top = pts.some(([, y]) => y < view.y + 8);
        g.setVisible(left || right || top);
        if (!left && !right && !top) return;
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
        for (const [on, x, dir] of [[left, lx, -1], [right, rx, 1]]) {
            if (!on) continue;
            g.fillStyle(Boss18.COLOR, 0.85)
                .fillRect(x - 5, y0, 10, Math.max(0, y1 - y0));
            g.fillStyle(0x500724, 0.95);
            for (let y = y0 + 45; y < y1 - 40; y += 110) {
                g.fillTriangle(x + dir * 22, y, x + dir * 4, y - 15,
                    x + dir * 4, y + 15);
            }
        }
        if (top) {
            const x0 = insets.left, x1 = W - insets.right;
            g.fillStyle(Boss18.COLOR, 0.85)
                .fillRect(x0, topY - 5, x1 - x0, 10);
            g.fillStyle(0x500724, 0.95);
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

    drawThreads(threads, telegraph) {
        if (!this.threadG?.active) {
            this.threadG = this.scene.add.graphics().setDepth(846);
        }
        this.drawEdgeIndicators(threads);
        const g = this.threadG;
        g.clear();
        for (const t of threads) {
            // Anchor rings where the thread meets the wall.
            for (const [x, y] of [[t.x1, t.y1], [t.x2, t.y2]]) {
                g.lineStyle(4, Boss18.COLOR, 1).strokeCircle(x, y, 12);
                g.fillStyle(0xffffff, 0.95).fillCircle(x, y, 4);
            }
            if (telegraph) {
                // Dashed thread: the exact line that will snap.
                const len = Math.hypot(t.x2 - t.x1, t.y2 - t.y1);
                const steps = Math.max(2, Math.floor(len / 36));
                g.lineStyle(4, Boss18.COLOR, 0.9);
                for (let i = 0; i < steps; i += 2) {
                    const a = i / steps, b = Math.min(1, (i + 1) / steps);
                    g.lineBetween(
                        t.x1 + (t.x2 - t.x1) * a, t.y1 + (t.y2 - t.y1) * a,
                        t.x1 + (t.x2 - t.x1) * b, t.y1 + (t.y2 - t.y1) * b);
                }
            } else {
                g.lineStyle(Boss18.THREAD_R * 2, 0xec4899, 0.55)
                    .lineBetween(t.x1, t.y1, t.x2, t.y2);
                g.lineStyle(5, 0xffffff, 0.95)
                    .lineBetween(t.x1, t.y1, t.x2, t.y2);
            }
        }
    }

    clearThreads() {
        this.threadG?.clear();
        this.edgeG?.clear();
        this.edgeG?.setVisible(false);
    }

    // ---------- damage ----------
    TakeDamage(x, y, damage = 1, stunDuration = 300,
        allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'open';
        if (!open) { K.guardSpark(this, 0xf472b6); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration,
            allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss18.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                this.mode = 'roar';
                this.roarUntil = this.scene.time.now + 1000;
                this.setTexture('loomweaver');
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
    // Two rows per thread (start, end — consecutive pairs):
    // [x, y, 64, 0] telegraph, [x, y, 64, 1] live snap.
    netConstructs() {
        if (this.mode !== 'tele' && this.mode !== 'snap') return [];
        const state = this.mode === 'tele' ? 0 : 1;
        return this.threads.flatMap((t) => [
            [Math.round(t.x1), Math.round(t.y1), 64, state],
            [Math.round(t.x2), Math.round(t.y2), 64, state],
        ]);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        this.remoteRows = list.filter((c) => Array.isArray(c)
            && c.length === 4 && c.slice(0, 3).every(Number.isFinite)
            && c[2] >= 32 && c[2] <= 640
            && Number.isInteger(c[3]) && c[3] >= 0 && c[3] <= 1);
        // Split expiry (K.syncRemoteRowExpiry): telegraph rows
        // 1600ms (constant 1100ms window, delta-synced once,
        // next refresh the volatile ~1s snapshot). Live snap
        // rows are constant for SNAP_MS, so their expiry is
        // SNAP_MS + 200ms from first sight — a dropped end
        // packet cannot leave phantom threads judging damage.
        K.syncRemoteRowExpiry(this, this.remoteRows, 1600,
            Boss18.SNAP_MS + 200);
    }

    tickRemoteConstructs() {
        const rows = K.liveRemoteRows(this);
        const pair = (list) => {
            const out = [];
            for (let i = 0; i + 1 < list.length; i += 2) {
                out.push({ x1: list[i][0], y1: list[i][1],
                    x2: list[i + 1][0], y2: list[i + 1][1] });
            }
            return out;
        };
        const tele = pair(rows.tele);
        const live = pair(rows.live);
        if (!tele.length && !live.length) {
            this.clearThreads();
            return;
        }
        if (tele.length) this.drawThreads(tele, true);
        if (live.length) {
            this.drawThreads(live, false);
            this.judgeThreads(live);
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
        this.clearThreads();
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player,
            'boss18RewardPaid', 800);
        this.dropFirstKillLoot('boss18LootDropped',
            'w10boss-1', 'w10boss-2', 'CardScythe');
        this.armBossRematch(() =>
            this.scene.spawnManager?.spawnBoss18(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.mode = 'idle';
        this.clearConstructs();
        this.threadG?.destroy();
        this.threadG = null;
        this.edgeG?.destroy();
        this.edgeG = null;
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
