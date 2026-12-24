import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// THE CHOREOGRAPHER — an arena-control boss (Yalo, 2026-12-06).
//
// It never shoots. It claims a wide, open arena and moves the room
// around you: coloured walls telegraph at one edge, then slide across
// the floor. The walls are SOLID to the player (immovable bodies in
// the scene's walkableGroup) but the Choreographer floats straight
// through them. A wall that isn't answered carries you into the spike
// strips the boss raises along both arena edges.
//
// Two wall kinds, colour + glyph coded so they read on a phone:
//  * HURDLE (cyan, up-chevrons) — 96px tall from the floor. JUMP it:
//    the ground jump rises ~144px, so a plain jump always clears.
//  * GATE (magenta, down-chevrons) — hangs from above with a 128px
//    gap at the floor. STAY LOW: the player is ~88px tall, so a
//    grounded player passes under it untouched; only jumping into it
//    gets you carried.
// Every wall glows in place for 1.0s (0.9s phase 2, 0.8s phase 3)
// with an arrow along its whole path before it moves or becomes
// solid. Walls never materialise on top of a player (they stay
// ghosted until the column is clear). Nothing the walls do is damage
// on its own — the only hurt is the spikes at the end of the slide,
// and a wall that reaches the edge stops short of the arena wall and
// dissolves 0.45s later, so a pinned player takes at most one spike
// hit (500ms hit cooldown) and is then free. No crush, no trap.
//
// Vulnerability: while it conducts a pattern it is PHASED (translucent,
// hits clink off). When the pattern's last wall is done it drops to
// ~120px above the floor, turns gold and is EXPOSED for 2.6s / 2.3s /
// 2.0s — the punish window. Its contact does no damage while exposed.
// Phase changes are the shared 1.2s OVERLOAD breather (exposed too).
//
// Phases (HP 480): P1 single walls / a hurdle pair, P2 mixed hurdle +
// gate strings from both sides, faster, P3 converging hurdle+gate
// combos and 4-wall strings.
//
// Body: 72x72 hit/contact box centred in a 192x192 frame (Evan's
// Sentinel feedback), no gravity, no tile collision (walls=false
// group, same as the Architect), hard clamp to the arena box.
//
// Multiplayer: host-authoritative. Walls ride the boss's enemy-state
// entry as constructs rows [x, bottomY, h, state] (0 telegraph,
// 1 solid/sliding, 2 dissolving) — non-hosts reconcile real solid
// walkableGroup bodies that chase the host x with velocity, so they
// push the local player the same way. The exposed state rides
// shieldDown. Spike strips are derived locally from the arena at the
// intro on every client and judge the local player.
export default class Boss5 extends BaseEnemy {
    static MAX_HEALTH = 480;
    static FRAME = 192;
    static BODY = 72;
    static WALL_W = 40;
    static HURDLE_H = 96;
    static GATE_GAP = 128;
    static HAZARD_W = 96;
    static MAX_WALLS = 6;
    static COLOR = 0xc084fc;   // violet — arena walls, spikes
    static HURDLE = 0x22d3ee;  // cyan
    static GATE = 0xf472b6;    // magenta

    static phaseFor(frac) {
        return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
    }

    static ensureTextures(scene) {
        const F = Boss5.FRAME, c = F / 2;
        if (!scene.textures.exists('choreoCore')) {
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // A conductor: diamond body, two long baton arms.
            g.fillStyle(0x1e1033, 1);
            g.fillPoints([{ x: c, y: c - 64 }, { x: c + 46, y: c }, { x: c, y: c + 64 }, { x: c - 46, y: c }], true);
            g.lineStyle(6, Boss5.COLOR, 1);
            g.strokePoints([{ x: c, y: c - 64 }, { x: c + 46, y: c }, { x: c, y: c + 64 }, { x: c - 46, y: c }], true);
            g.lineStyle(5, Boss5.HURDLE, 1);
            g.lineBetween(c - 40, c - 6, c - 86, c - 52);
            g.lineStyle(5, Boss5.GATE, 1);
            g.lineBetween(c + 40, c - 6, c + 86, c - 52);
            g.fillStyle(Boss5.HURDLE, 1); g.fillCircle(c - 86, c - 52, 8);
            g.fillStyle(Boss5.GATE, 1); g.fillCircle(c + 86, c - 52, 8);
            g.fillStyle(Boss5.COLOR, 1); g.fillCircle(c, c, 20);
            g.fillStyle(0xfdf4ff, 1); g.fillCircle(c, c, 9);
            g.generateTexture('choreoCore', F, F);
            g.destroy();
        }
    }

    constructor(scene, x, y, health = Boss5.MAX_HEALTH) {
        Boss5.ensureTextures(scene);
        super(scene, x, y, 'choreoCore', health);
        this.name = 'boss5';
        this.bossBarLabel = 'THE CHOREOGRAPHER';
        this.arenaWallColor = Boss5.COLOR;
        this.damage = 3;
        this.knockPower = 420;
        this.phase = 1;
        this.gen = 0;
        this.walls = [];
        this.pending = [];       // scheduled wall specs {at, side, kind}
        this.hazards = [];
        this.remoteWalls = [];
        this.mode = 'idle';      // idle | pattern | exposed
        this.exposed = false;
        this.shieldDown = false; // net: exposed/overload → hittable
        this.overloading = false;
        this.awake = false;
        this.nextAction = 0;
        this.patternEnd = 0;
        this.exposedEnd = 0;
        this.rateMult = 1;
        this.stats = { walls: 0, hurdles: 0, gates: 0, patterns: 0, exposures: 0, spikeHits: 0, pinReleases: 0, clinks: 0, phaseChanges: 0 };
        this.log = [];           // test timeline: {t, ev, ...}
    }

    // ---------- lifecycle ----------

    activate(x, y, health = Boss5.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setDepth(860);
        this.body.setAllowGravity(false);
        this.body.setSize(Boss5.BODY, Boss5.BODY);
        this.body.setOffset((Boss5.FRAME - Boss5.BODY) / 2, (Boss5.FRAME - Boss5.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.unlockBossArena();
        this.clearConstructs(true);
        this.mode = 'idle';
        this.exposed = this.overloading = false;
        this.shieldDown = false;
        this.computeArena(x, y);
        this.setPosition(Phaser.Math.Clamp(x, this.arenaLeft + 90, this.arenaRight - 90),
            this.groundTop - this.hoverHeight());
        this.setVelocity(0, 0);
        this.nextAction = this.scene.time.now + 2000;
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
        let left = sx - 640, right = sx + 640;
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
        // Spike strips sit just inside the lock walls.
        this.hazL = [left + 32, left + 32 + Boss5.HAZARD_W];
        this.hazR = [right - 32 - Boss5.HAZARD_W, right - 32];
    }

    introLockRects() {
        if (!this.arenaRight) return [];
        const h = this.groundTop - this.ceilingY;
        return [
            { x: this.arenaLeft, y: this.ceilingY, w: 32, h },
            { x: this.arenaRight - 32, y: this.ceilingY, w: 32, h },
        ];
    }

    // Intro needs the player clear of the spike strips (+72px margin).
    insideTrigger() {
        const p = this.player;
        return !!(p && this.arenaRight && p.x > this.hazL[1] + 72 && p.x < this.hazR[0] - 72
            && p.y >= this.ceilingY && p.y <= this.groundTop + 16);
    }

    playerInArena() {
        return this.player && this.arenaRight
            && this.anyPlayerIn(this.arenaLeft + 32, this.arenaRight - 32, this.ceilingY, this.groundTop + 16);
    }

    hoverHeight() {
        if (this.exposed || this.overloading) return 120;
        return this.phase === 1 ? 250 : this.phase === 2 ? 290 : 270;
    }

    note(ev, extra = {}) {
        if (this.log.length > 400) this.log.shift();
        this.log.push({ t: Math.round(this.scene.time.now), ev, ...extra });
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tryBossIntro('THE CHOREOGRAPHER', 'JUMP THE CYAN. DUCK THE PINK.',
                this.insideTrigger(), this.introLockRects());
            if (!wasIntro && this.introShown) this.raiseHazards();
            this.tickRemoteWalls(delta);
            this.tickHazards();
            this.restoreLook();
            return;
        }
        this.tryBossIntro('THE CHOREOGRAPHER', 'JUMP THE CYAN. DUCK THE PINK.',
            this.insideTrigger(), this.introLockRects());
        if (!wasIntro && this.introShown) {
            this.raiseHazards();
            this.awake = true;
            this.nextAction = Math.max(this.nextAction, this.scene.time.now + 1800);
        }
        this.tickWalls(time, delta);
        this.tickHazards();
        if (this.awake && !this.overloading) {
            this.updatePhase();
            this.tickPattern();
        }
        this.move(time);
        this.clampToArena();
        this.shieldDown = this.exposed || this.overloading;
        this.restoreLook();
        this.updateBossBarVisibility();
    }

    // ---------- movement ----------

    move(time) {
        const target = this.nearestPlayer();
        if (!this.awake || !target) { this.setVelocity(0, 0); return; }
        let tx;
        if (this.exposed || this.overloading) {
            // Settle low, a step beside the player, and stay put.
            tx = this.exposeX ?? this.x;
        } else {
            // Conduct from above the far half of the room.
            const mid = (this.arenaLeft + this.arenaRight) / 2;
            tx = target.x < mid ? mid + (this.arenaRight - mid) * 0.45 : mid - (mid - this.arenaLeft) * 0.45;
            tx += Math.sin(time / 900) * 60;
        }
        const ty = this.groundTop - this.hoverHeight() + (this.exposed ? 0 : Math.sin(time / 500) * 14);
        const sp = this.exposed || this.overloading ? 260 : 180;
        this.setVelocity(Phaser.Math.Clamp((tx - this.x) * 2.4, -sp, sp),
            Phaser.Math.Clamp((ty - this.y) * 3, -260, 260));
        this.flipX = target.x > this.x;
    }

    clampToArena() {
        if (!this.arenaRight) return;
        const minX = this.arenaLeft + 80, maxX = this.arenaRight - 80;
        const minY = this.ceilingY + 70, maxY = this.groundTop - 60;
        const b = this.body;
        if (this.x < minX) { this.x = minX; if (b.velocity.x < 0) b.velocity.x = 0; }
        if (this.x > maxX) { this.x = maxX; if (b.velocity.x > 0) b.velocity.x = 0; }
        if (this.y < minY) { this.y = minY; if (b.velocity.y < 0) b.velocity.y = 0; }
        if (this.y > maxY) { this.y = maxY; if (b.velocity.y > 0) b.velocity.y = 0; }
    }

    // ---------- look ----------

    restoreLook() {
        if (this.stunned) return;
        const hittable = this.isRemote ? this.shieldDown : (this.exposed || this.overloading);
        this.setAlpha(hittable ? 1 : 0.55);
    }

    restoreTint() {
        if (this.overloading) { this.setTint(0xffffff); return; }
        if (this.exposed || (this.isRemote && this.shieldDown)) { this.setTint(0xffd166); return; }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0xe9d5ff : 0xff9ad5);
    }

    // ---------- phases ----------

    updatePhase() {
        const ph = Boss5.phaseFor(this.health / this.maxHealth);
        if (ph === this.phase) return;
        this.phase = ph;
        this.stats.phaseChanges++;
        this.note('phase', { phase: ph });
        this.startOverload();
    }

    startOverload() {
        const g = this.gen;
        this.overloading = true;
        this.exposed = false;
        this.mode = 'idle';
        this.pending = [];     // unstarted walls cancelled; live ones finish
        this.exposeX = Phaser.Math.Clamp(this.x, this.arenaLeft + 120, this.arenaRight - 120);
        this.restoreTint();
        this.nextAction = this.scene.time.now + 2400;
        this.scene.time.delayedCall(1200, () => {
            if (g !== this.gen || this.dead || !this.active) return;
            this.overloading = false;
            this.restoreTint();
        });
    }

    // ---------- patterns ----------

    static PATTERNS = {
        1: [
            [['far', 'hurdle', 0]],
            [['far', 'gate', 0]],
            [['far', 'hurdle', 0], ['far', 'hurdle', 1500]],
            [['far', 'gate', 0], ['far', 'hurdle', 1600]],
        ],
        2: [
            [['far', 'hurdle', 0], ['near', 'gate', 1000]],
            [['L', 'hurdle', 0], ['R', 'hurdle', 1300]],
            [['far', 'hurdle', 0], ['far', 'gate', 800], ['far', 'hurdle', 1600]],
            [['far', 'gate', 0], ['near', 'hurdle', 900], ['far', 'hurdle', 2000]],
        ],
        3: [
            [['L', 'hurdle', 0], ['R', 'gate', 0]],
            [['L', 'gate', 0], ['R', 'hurdle', 0], ['far', 'hurdle', 1700]],
            [['far', 'hurdle', 0], ['far', 'gate', 700], ['near', 'hurdle', 1400], ['far', 'gate', 2100]],
            [['far', 'hurdle', 0], ['far', 'hurdle', 900], ['near', 'gate', 1500]],
        ],
    };

    teleMs() { return this.phase === 1 ? 1000 : this.phase === 2 ? 920 : 840; }
    slideSpeed() { return (this.phase === 1 ? 210 : this.phase === 2 ? 250 : 290) / this.rateMult; }

    tickPattern() {
        const now = this.scene.time.now;
        // Launch scheduled walls.
        while (this.pending.length && this.pending[0].at <= now) {
            const s = this.pending.shift();
            this.spawnWall(s.side, s.kind);
        }
        if (this.mode === 'pattern' && !this.pending.length) {
            const busy = this.walls.some((w) => w.active && w.state !== 'gone');
            if (!busy && now > this.patternEnd) this.startExposed();
        } else if (this.mode === 'exposed' && now > this.exposedEnd) {
            this.exposed = false;
            this.mode = 'idle';
            this.restoreTint();
            this.note('exposeEnd');
            this.nextAction = now + 900 * this.rateMult;
        } else if (this.mode === 'idle' && now > this.nextAction && this.playerInArena()) {
            this.startPattern();
        }
    }

    startPattern() {
        const list = Boss5.PATTERNS[this.phase];
        const pat = list[(this.stats.patterns + Phaser.Math.Between(0, list.length - 1)) % list.length];
        const target = this.nearestPlayer() ?? this.player;
        const mid = (this.arenaLeft + this.arenaRight) / 2;
        const far = (target?.x ?? mid) < mid ? 'R' : 'L';
        const near = far === 'R' ? 'L' : 'R';
        const now = this.scene.time.now;
        this.pending = pat.map(([side, kind, delay]) => ({
            at: now + delay * this.rateMult,
            side: side === 'far' ? far : side === 'near' ? near : side,
            kind,
        }));
        this.mode = 'pattern';
        this.patternEnd = now + 600;
        this.stats.patterns++;
        this.note('pattern', { phase: this.phase, n: pat.length });
        playSound(this.scene, 'energysound', { detune: -700, volume: 0.35 });
    }

    startExposed() {
        const target = this.nearestPlayer() ?? this.player;
        this.mode = 'exposed';
        this.exposed = true;
        const side = (target?.x ?? this.x) > this.x ? -1 : 1;
        this.exposeX = Phaser.Math.Clamp((target?.x ?? this.x) + side * 150,
            this.hazL[1] + 80, this.hazR[0] - 80);
        const dur = (this.phase === 1 ? 2600 : this.phase === 2 ? 2300 : 2000);
        this.exposedEnd = this.scene.time.now + dur;
        this.stats.exposures++;
        this.note('expose', { dur });
        this.restoreTint();
        playSound(this.scene, 'energysound', { detune: 500, volume: 0.45 });
        // Gold ring pulse so the window reads instantly.
        const ring = this.scene.add.circle(this.x, this.y, 70).setStrokeStyle(5, 0xffd166, 1).setDepth(861);
        ring.isFilled = false;
        this.scene.tweens.add({ targets: ring, scale: 1.8, alpha: 0, duration: 500, repeat: 2, onComplete: () => ring.destroy() });
    }

    // ---------- walls ----------

    wallGeom(kind) {
        const W = Boss5.WALL_W;
        if (kind === 'hurdle') return { bottom: this.groundTop, h: Boss5.HURDLE_H, w: W };
        const bottom = this.groundTop - Boss5.GATE_GAP;
        const h = Math.min(600, Math.max(64, bottom - this.ceilingY));
        return { bottom, h, w: W };
    }

    // Start column (leading face just off the spike strip) and the
    // stop column (leading face 56px short of the far lock wall —
    // a spike pocket, never a crush gap of zero).
    wallPath(side) {
        const W = Boss5.WALL_W;
        const fromX = side === 'L' ? this.hazL[1] - W / 2 : this.hazR[0] + W / 2;
        const toX = side === 'L' ? this.arenaRight - 32 - 56 - W / 2 : this.arenaLeft + 32 + 56 + W / 2;
        return { fromX, toX, dir: side === 'L' ? 1 : -1 };
    }

    liveWalls() {
        this.walls = this.walls.filter((w) => w?.active);
        return this.walls.length;
    }

    spawnWall(side, kind, opts = {}) {
        if (this.liveWalls() >= Boss5.MAX_WALLS) return null;
        const { bottom, h, w } = this.wallGeom(kind);
        const { fromX, toX, dir } = this.wallPath(side);
        const color = kind === 'hurdle' ? Boss5.HURDLE : Boss5.GATE;
        BaseEnemy.ensureArenaWallTexture(this.scene);
        const wall = this.scene.add.tileSprite(fromX, bottom, w, h, 'arenaWallEnergy')
            .setOrigin(0.5, 1).setTint(color).setAlpha(0.3).setDepth(840);
        wall.isChoreoWall = true;
        wall.wid = this.wallSeq = (this.wallSeq ?? 0) + 1;
        wall.kind = kind;
        wall.dir = dir;
        wall.toX = opts.toX ?? toX;
        wall.wallBottom = bottom;
        wall.wallH = h;
        wall.state = 'tele';
        wall.speed = opts.speed ?? this.slideSpeed();
        wall.teleEnd = this.scene.time.now + (opts.tele ?? this.teleMs());
        wall.remoteConstruct = opts.remote === true;
        wall.fx = this.drawTelegraph(wall, color);
        this.walls.push(wall);
        if (!wall.remoteConstruct) {
            this.stats.walls++;
            this.stats[kind === 'hurdle' ? 'hurdles' : 'gates']++;
            this.note('tele', { id: wall.wid, kind, side, x: Math.round(fromX) });
        }
        playSound(this.scene, 'energysound', { detune: kind === 'hurdle' ? -400 : -100, volume: 0.3 });
        return wall;
    }

    // Ghost outline, chevrons (up = jump, down = stay low) and a
    // dashed arrow along the whole floor path.
    drawTelegraph(wall, color) {
        const g = this.scene.add.graphics().setDepth(845);
        const top = wall.wallBottom - wall.wallH;
        g.lineStyle(3, color, 0.95);
        g.strokeRect(wall.x - wall.width / 2, top, wall.width, wall.wallH);
        const cy = wall.kind === 'hurdle' ? wall.wallBottom - wall.wallH - 36 : wall.wallBottom + 30;
        const s = wall.kind === 'hurdle' ? -1 : 1;
        g.lineStyle(6, color, 1);
        for (let k = 0; k < 2; k++) {
            const y = cy + k * 16 * s;
            g.lineBetween(wall.x - 18, y - 10 * s, wall.x, y);
            g.lineBetween(wall.x, y, wall.x + 18, y - 10 * s);
        }
        const fy = this.groundTop - 6;
        g.lineStyle(4, color, 0.6);
        const x0 = wall.x, x1 = wall.toX;
        for (let x = x0; (x1 - x) * wall.dir > 0; x += wall.dir * 40) {
            g.lineBetween(x, fy, x + wall.dir * 22, fy);
        }
        g.fillStyle(color, 0.9);
        g.fillTriangle(x1, fy, x1 - wall.dir * 18, fy - 10, x1 - wall.dir * 18, fy + 10);
        this.scene.tweens.add({ targets: [g, wall], alpha: { from: 0.95, to: 0.25 }, duration: 140, yoyo: true, repeat: -1 });
        return g;
    }

    overlapsPlayer(wall) {
        let hit = false;
        const top = wall.wallBottom - wall.wallH;
        const hw = wall.width / 2;
        this.forEachLivePlayer((p) => {
            const b = p.body;
            const l = b ? b.left : p.x - 20, r = b ? b.right : p.x + 20;
            const t = b ? b.top : p.y - 44, btm = b ? b.bottom : p.y + 44;
            if (r > wall.x - hw && l < wall.x + hw && btm > top && t < wall.wallBottom) hit = true;
        });
        return hit;
    }

    makeSolid(wall) {
        const scene = this.scene;
        this.scene.tweens.killTweensOf(wall);
        if (wall.fx) { this.scene.tweens.killTweensOf(wall.fx); wall.fx.destroy(); }
        wall.fx = null;
        wall.setAlpha(0.95);
        if (scene.walkableGroup) {
            scene.walkableGroup.add(wall);
            wall.body.setImmovable(true);
            wall.body.setAllowGravity(false);
        }
        wall.state = 'slide';
        if (!wall.remoteConstruct) {
            wall.body?.setVelocityX(wall.dir * wall.speed);
            this.note('solid', { id: wall.wid, kind: wall.kind, x: Math.round(wall.x) });
        }
        scene.cameras.main.shake(70, 0.002);
    }

    dissolve(wall, fast = false) {
        if (!wall?.active || wall.state === 'gone') return;
        wall.state = 'gone';
        if (wall.fx) { wall.scene?.tweens?.killTweensOf(wall.fx); wall.fx.destroy(); }
        wall.fx = null;
        if (wall.body) { wall.body.setVelocity(0, 0); wall.body.enable = false; }
        const scene = wall.scene;
        if (!scene) { wall.destroy(); return; }
        scene.tweens.killTweensOf(wall);
        scene.tweens.add({ targets: wall, alpha: 0, scaleY: 0.05, duration: fast ? 120 : 260, onComplete: () => wall.destroy() });
    }

    tickWalls() {
        const now = this.scene.time.now;
        for (const w of this.walls) {
            if (!w?.active) continue;
            if (w.state === 'tele') {
                // Never materialise on a player: stay ghosted until clear.
                if (now >= w.teleEnd && !this.overlapsPlayer(w)) this.makeSolid(w);
            } else if (w.state === 'slide') {
                const reached = (w.x - w.toX) * w.dir >= 0;
                if (reached) {
                    w.x = w.toX;
                    w.body.setVelocityX(0);
                    w.body.reset(w.toX, w.y);
                    w.state = 'parked';
                    w.parkEnd = now + 450;
                    this.note('parked', { id: w.wid, kind: w.kind });
                } else if (this.pinned(w)) {
                    this.releasePin(w);
                }
            } else if (w.state === 'parked') {
                if (now > w.parkEnd || this.pinned(w)) this.dissolve(w);
            }
        }
    }

    // A player squeezed between a moving wall and solid level geometry
    // (or the lock wall): the wall lets go at once and pops them up.
    pinned(w) {
        const p = this.player;
        if (!p?.body || p.alive === false) return false;
        const b = p.body;
        const top = w.wallBottom - w.wallH;
        if (b.bottom <= top + 2 || b.top >= w.wallBottom) return false;
        const face = w.x + w.dir * w.width / 2;
        const ahead = w.dir > 0 ? b.left - face : face - b.right;
        if (ahead > 6 || ahead < -w.width) return false;
        const blockedFar = w.dir > 0 ? (b.blocked.right || b.touching.right) : (b.blocked.left || b.touching.left);
        const pocket = w.dir > 0 ? (this.arenaRight - 32) - face : face - (this.arenaLeft + 32);
        return blockedFar && pocket < b.width + 10;
    }

    releasePin(w) {
        this.stats.pinReleases++;
        this.note('pinRelease');
        this.dissolve(w, true);
        this.player?.setVelocityY?.(-560);
    }

    // ---------- spike strips ----------

    raiseHazards() {
        if (this.hazards.length || !this.arenaRight) return;
        for (const [x0, x1] of [this.hazL, this.hazR]) {
            const g = this.scene.add.graphics().setDepth(846);
            const w = x1 - x0;
            g.fillStyle(0x3b0764, 1).fillRect(x0, this.groundTop - 4, w, 4);
            g.fillStyle(Boss5.COLOR, 1);
            for (let sx = x0; sx < x1; sx += 16) g.fillTriangle(sx, this.groundTop - 4, sx + 16, this.groundTop - 4, sx + 8, this.groundTop - 26);
            g.fillStyle(0xef4444, 1);
            for (let sx = x0 + 8; sx < x1; sx += 16) g.fillCircle(sx, this.groundTop - 24, 2.5);
            g.y = 26;
            this.scene.tweens.add({ targets: g, y: 0, duration: 450, ease: 'Back.easeOut' });
            this.hazards.push({ x0, x1, g, liveAt: this.scene.time.now + 450 });
        }
    }

    tickHazards() {
        const p = this.player;
        if (!p?.body || p.alive === false || !this.hazards.length) return;
        const now = this.scene.time.now;
        for (const h of this.hazards) {
            if (now < h.liveAt) continue;
            if (h.dormant && now >= h.liveAt) { h.dormant = false; h.g.setAlpha(1); }
            if (p.body.bottom >= this.groundTop - 24 && p.body.right > h.x0 + 4 && p.body.left < h.x1 - 4) {
                const inward = h.x0 < (this.arenaLeft + this.arenaRight) / 2 ? 1 : -1;
                if (p.TakeDamage(inward * 520, -620, 3, 400) !== false) {
                    this.stats.spikeHits++;
                    this.note('spike');
                    // Strip goes dim + harmless for 1.2s: time to step off.
                    h.liveAt = now + 1200;
                    h.dormant = true;
                    h.g.setAlpha(0.35);
                    // The wall that carried them here has done its job:
                    // let go at once so the knock-back clears the strip
                    // (one hit, never a juggle against a parked wall).
                    for (const w of this.walls) {
                        if (!w?.active || w.state === 'gone' || w.state === 'tele') continue;
                        if (Math.abs(w.x - (h.x0 + h.x1) / 2) < Boss5.HAZARD_W + 160) this.dissolve(w, true);
                    }
                }
            }
        }
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const hittable = this.isRemote ? this.shieldDown : (this.exposed || this.overloading);
        if (!hittable) {
            this.clink();
            return false;
        }
        return super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
    }

    clink() {
        const now = this.scene?.time?.now ?? 0;
        if (now - (this._lastClink ?? -1e9) < 250) return;
        this._lastClink = now;
        this.stats.clinks++;
        const r = this.scene.add.circle(this.x, this.y, 46).setStrokeStyle(3, 0xffffff, 0.8).setDepth(862);
        r.isFilled = false;
        this.scene.tweens.add({ targets: r, scale: 1.4, alpha: 0, duration: 180, onComplete: () => r.destroy() });
    }

    applyDamage(x, y, damage = 1) {
        return super.applyDamage(x, y, damage, 0);
    }

    playerCollide(player) {
        if (this.exposed || this.overloading || this.isRemote && this.shieldDown) return;
        super.playerCollide(player);
    }

    // ---------- multiplayer wall sync ----------

    static STATE = { tele: 0, slide: 1, parked: 1, gone: 2 };

    netConstructs() {
        const out = [];
        for (const w of this.walls) {
            if (!w?.active) continue;
            out.push([Math.round(w.x), Math.round(w.wallBottom), Math.round(w.wallH), Boss5.STATE[w.state] ?? 2]);
        }
        const rank = { 1: 0, 0: 1, 2: 2 };
        out.sort((a, b) => rank[a[3]] - rank[b[3]]);
        return out.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const rows = [];
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [x, bottom, h, state] = c;
            if (![x, bottom, h].every(Number.isFinite)) continue;
            if (Math.abs(x) > 100000 || Math.abs(bottom) > 100000 || h < 32 || h > 640) continue;
            if (state !== 0 && state !== 1 && state !== 2) continue;
            rows.push({ x, bottom, h, state });
        }
        const free = this.walls.filter((w) => w?.active && w.remoteConstruct && w.state !== 'gone');
        const used = new Set();
        for (const r of rows) {
            let best = null, bd = 220;
            for (const w of free) {
                if (used.has(w) || w.wallBottom !== r.bottom || w.wallH !== r.h) continue;
                if (Math.abs(w.x - r.x) < bd) { bd = Math.abs(w.x - r.x); best = w; }
            }
            if (!best && r.state !== 2) {
                const kind = r.bottom >= this.groundTop - 8 ? 'hurdle' : 'gate';
                const mid = (this.arenaLeft + this.arenaRight) / 2;
                const side = r.x < mid ? 'L' : 'R';
                best = this.spawnWall(side, kind, { remote: true, tele: 1e9 });
                if (!best) continue;
                best.x = r.x;
                if (r.state === 1) this.makeSolid(best);
            }
            if (!best) continue;
            used.add(best);
            best.targetX = r.x;
            if (r.state === 1 && best.state === 'tele' && !this.overlapsPlayer(best)) this.makeSolid(best);
            else if (r.state === 2) this.dissolve(best);
        }
        for (const w of free) if (!used.has(w)) this.dissolve(w, true);
    }

    // Puppet walls chase the host x with a velocity (so arcade
    // separation pushes the local player like the host's walls do).
    tickRemoteWalls() {
        for (const w of this.walls) {
            if (!w?.active || !w.remoteConstruct || w.state !== 'slide' || !w.body) continue;
            const tx = w.targetX ?? w.x;
            w.body.setVelocityX(Phaser.Math.Clamp((tx - w.x) * 8, -420, 420));
        }
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.pending = [];
        this.mode = 'idle';
        this.exposed = false;
        // Host flip: walls either way are re-derived — drop them.
        for (const w of this.walls) this.dissolve(w, true);
        this.walls = [];
        if (!remote) this.nextAction = (this.scene?.time?.now ?? 0) + 1500;
    }

    // ---------- cleanup ----------

    clearConstructs(instant = false) {
        this.pending = [];
        for (const w of this.walls ?? []) {
            if (!w?.active) continue;
            if (instant) { this.scene?.tweens?.killTweensOf(w); if (w.fx) { this.scene?.tweens?.killTweensOf(w.fx); w.fx.destroy(); } w.destroy(); }
            else this.dissolve(w);
        }
        this.walls = [];
        for (const h of this.hazards ?? []) {
            if (h.g?.active) { this.scene?.tweens?.killTweensOf(h.g); h.g.destroy(); }
        }
        this.hazards = [];
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.exposed = false;
        this.clearConstructs(false);
        this.payBossBounty(player ?? this.scene.player, 'boss5RewardPaid', 400);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss5(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.exposed = this.overloading = false;
        this.clearConstructs(!this.scene?.sys?.isActive());
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
