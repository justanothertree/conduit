import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// THE ARCHITECT — a floating builder boss (Yalo, 2026-12-06).
//
// Distinct from the Flowline boss (spreads/spirals), the Iron Warden
// (sweep rows, burst+ring), the Bombardier (bomb spreads) and the
// Sentinel (skyfall columns, slam leap): the Architect doesn't walk or
// shoot its way through the fight — it BUILDS the arena while you
// fight in it, and the fight is about using what it builds.
//
// Movement: it floats. No gravity, no tile collision (its group has
// walls=false, like the Sun Man), so it can never snag on level
// geometry; a hard clamp keeps its centre inside the arena box it
// measured at spawn. Its hit/contact body is a 76x76 square centred in
// a 192x192 frame (~16% of the frame area) — the "smaller body than
// the sprite" fix asked for the Sentinel, applied from day one.
//
// Asymmetric constructs — PYLONS: tall energy pillars that rise from
// the floor. They are SOLID to the player (immovable bodies in the
// scene's walkableGroup): you can stand on them, wall-run up either
// face (the per-side refresh means a left-face/right-face pair is a
// free climb), and Whip-latch them (the whip anchors to walkables).
// The Architect floats straight THROUGH its own pylons, but its own
// shots do NOT — a pylon absorbs any Architect shot that touches it,
// so pylons are also cover.
//
// Attacks (every one telegraphed, every one has a movement answer):
//  * PYLON RISE (all phases) — teal floor glyphs + a ghost outline of
//    the exact column glow for 0.8s (0.65s in phase 3), then the
//    pylons slam up. Glyphs never appear under the player. Standing on
//    a glyph when it fires = small hit + launched upward (never
//    trapped). Phase 2+ always includes a CLIMB PAIR (two tall pylons,
//    6 tiles apart) for wall-to-wall transfers.
//  * ARC VOLLEY (all phases) — yellow flash (the shared telegraph
//    convention), then a 5-shot fan (7 in phase 3) aimed at the
//    player. Answer: break line of sight behind a pylon, or dash
//    through a gap in the fan.
//  * GROUND SURGE (phase 2+) — the whole arena floor flashes amber for
//    0.9s, then electrifies for 0.65s. Anyone touching the FLOOR takes
//    a hit; anyone on a pylon, wall-running, whip-swinging or mid-jump
//    is safe. Always preceded by pylons, so there is somewhere to be.
//  * PHASE DIVE (phase 3) — a thin aim line from the Architect to
//    where you stood glows for 0.75s while it shudders, then it dives
//    along that line at high speed, passing through its pylons. After
//    the dive it is VENTED for 1.6s near the floor: grey, still, and
//    taking 1.5x damage — the punish window.
//
// Phases (HP 560): P1 > 66% hovers ~170px up (jump-reachable),
// pylons + arc. P2 > 33% hovers ~300px up (reach it from pylon tops /
// wall-runs / whip), adds the surge. P3 hovers ~240px up, adds the
// dive, faster cadence. Each transition is the shared 1.2s OVERLOAD
// breather (white flash, no attacks, free hits).
//
// Arena: measured from the tilemap at spawn (floor below the spawn
// point, side walls 5 tiles above the floor, ceiling above). When the
// player steps a few tiles inside, the shared lockBossArena seals both
// side edges with teal energy walls (solid to the player only — the
// Architect, its shots, and pickups pass through them), same as the
// other bosses. Everything drops on death.
//
// Multiplayer: host-authoritative like the other bosses — puppets
// track HP/phase and show the intro + lock. Pylons ride the boss's
// enemy-state entry (netConstructs/syncRemoteConstructs): warn glyph,
// solid pylon and sink all reconcile on non-hosts, so they can climb
// and hide behind the same constructs. The ground surge rides the
// same entry as a 0/1/2 state (netSurge/syncRemoteSurge): non-hosts
// draw the strip and tickSurge against their local player.
export default class Boss4 extends BaseEnemy {
    static MAX_HEALTH = 560;
    static MAX_SHOTS = 30;
    static MAX_PYLONS = 5;
    static FRAME = 192;      // sprite frame (px, square)
    static BODY = 76;        // collision body (px, square, centred)
    static PYLON_W = 48;
    static COLOR = 0x2ee6c9; // teal — arena walls, pylons, glyphs

    // Pure phase rule (same thresholds as the Warden/Flowline boss).
    static phaseFor(frac) {
        return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
    }

    // Procedural art — no external assets. A dark hexagonal shell with
    // a teal core, plus a separate rotating ring sprite.
    static ensureTextures(scene) {
        const F = Boss4.FRAME;
        const c = F / 2;
        if (!scene.textures.exists('architectCore')) {
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const hex = (r) => {
                const pts = [];
                for (let i = 0; i < 6; i++) {
                    const a = Math.PI / 6 + i * Math.PI / 3;
                    pts.push({ x: c + Math.cos(a) * r, y: c + Math.sin(a) * r });
                }
                return pts;
            };
            g.fillStyle(0x0b1f2a, 1);
            g.fillPoints(hex(62), true);
            g.lineStyle(6, 0x2ee6c9, 1);
            g.strokePoints(hex(62), true);
            g.lineStyle(3, 0x9ffcef, 0.9);
            g.strokePoints(hex(46), true);
            // Four struts — reads as a builder/crane head.
            g.lineStyle(5, 0x2ee6c9, 1);
            for (let i = 0; i < 4; i++) {
                const a = Math.PI / 4 + i * Math.PI / 2;
                g.lineBetween(c + Math.cos(a) * 30, c + Math.sin(a) * 30,
                    c + Math.cos(a) * 58, c + Math.sin(a) * 58);
            }
            g.fillStyle(0x2ee6c9, 1);
            g.fillCircle(c, c, 22);
            g.fillStyle(0xe8fffb, 1);
            g.fillCircle(c, c, 11);
            g.generateTexture('architectCore', F, F);
            g.destroy();
        }
        if (!scene.textures.exists('architectRing')) {
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.lineStyle(4, 0x2ee6c9, 0.85);
            for (let i = 0; i < 6; i++) {
                const a0 = i * Math.PI / 3 + 0.15;
                g.beginPath();
                g.arc(c, c, 86, a0, a0 + 0.75, false);
                g.strokePath();
            }
            g.fillStyle(0x9ffcef, 1);
            for (let i = 0; i < 6; i++) {
                const a = i * Math.PI / 3 + 0.53;
                g.fillRect(c + Math.cos(a) * 86 - 5, c + Math.sin(a) * 86 - 5, 10, 10);
            }
            g.generateTexture('architectRing', F, F);
            g.destroy();
        }
    }

    constructor(scene, x, y, health = Boss4.MAX_HEALTH) {
        Boss4.ensureTextures(scene); // no `this` before super — static only
        super(scene, x, y, 'architectCore', health);
        this.name = 'boss4';
        this.bossBarLabel = 'THE ARCHITECT';
        this.arenaWallColor = Boss4.COLOR;
        this.damage = 4;          // idle contact; dives hit harder (playerCollide)
        this.knockPower = 450;
        this.phase = 1;
        this.gen = 0;
        this.bossShots = [];
        this.pylons = [];
        this.pendingPylons = []; // telegraphed spots, for net sync
        this.remoteConstructs = new Map(); // non-host warn glyphs by key
        this.fx = [];             // telegraph visuals, cleaned on death
        this.awake = false;
        this.windingUp = false;
        this.overloading = false;
        this.diving = false;
        this.vented = false;
        this.surgeLive = false;
        this.surgeState = 0; // 0 none, 1 telegraph, 2 live (net sync)
        this.remoteSurgeState = 0;
        this.remoteSurgeFx = [];
        this.surgeFx = [];
        this.attackIdx = 0;
        this.nextAttack = 0;
        this.rematch = false;
        this.rateMult = 1;
        this.shotSpeedMult = 1;
        this.side = 1;
        this.nextSideSwap = 0;
        this.arenaLeft = 0;
        this.arenaRight = 0;
        this.groundTop = 0;
        this.ceilingY = 0;
        // Debug/test counters (read by the headless playtest).
        this.stats = { pylons: 0, arcs: 0, surges: 0, dives: 0, absorbed: 0, phaseChanges: 0 };
    }

    // ---------- lifecycle ----------

    activate(x, y, health = Boss4.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setScale(1);
        this.setDepth(860);
        this.body.setAllowGravity(false);
        this.body.setSize(Boss4.BODY, Boss4.BODY);
        this.body.setOffset((Boss4.FRAME - Boss4.BODY) / 2, (Boss4.FRAME - Boss4.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.75 : 1;
        this.shotSpeedMult = rematch ? 1.15 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.introShown = false;
        this.awake = false;
        this.unlockBossArena();
        this.clearConstructs(true);
        this.windingUp = this.overloading = this.diving = this.vented = this.surgeLive = false;
        this.surgeState = 0;
        this.attackIdx = 0;
        this.bossShots = [];
        this.barVisible = false;
        this.computeArena(x, y);
        // Start hovering at phase-1 height above the floor.
        this.setPosition(
            Phaser.Math.Clamp(x, this.arenaLeft + 80, this.arenaRight - 80),
            this.groundTop - this.hoverHeight());
        this.setVelocity(0, 0);
        this.nextAttack = this.scene.time.now + 1800;
        this.nextSideSwap = this.scene.time.now + 6000;
        if (!this.ring || !this.ring.scene) {
            this.ring = this.scene.add.image(this.x, this.y, 'architectRing').setDepth(859);
        }
        this.ring.setVisible(true).setActive(true).setPosition(this.x, this.y);
        this.restoreTint();
        return true;
    }

    // Floor below the spawn point, side walls probed 5 tiles above the
    // floor (doorways are usually 4 tall), ceiling above. Falls back to
    // a 960x640 box around the spawn when the map has no walls there.
    computeArena(sx, sy) {
        const walls = this.scene.walls;
        const solid = (px, py) => {
            const t = walls?.getTileAtWorldXY(px, py);
            return !!(t && t.index !== -1);
        };
        let ground = null;
        if (walls) {
            for (let py = sy; py < sy + 1200; py += 8) {
                if (solid(sx, py)) { ground = walls.getTileAtWorldXY(sx, py).pixelY; break; }
            }
        }
        this.groundTop = ground ?? (sy + 200);
        const probeY = this.groundTop - 160;
        let left = sx - 480, right = sx + 480;
        if (walls) {
            for (let px = sx; px > sx - 1100; px -= 32) {
                if (solid(px, probeY)) { left = walls.getTileAtWorldXY(px, probeY).pixelX + 32; break; }
            }
            for (let px = sx; px < sx + 1100; px += 32) {
                if (solid(px, probeY)) { right = walls.getTileAtWorldXY(px, probeY).pixelX; break; }
            }
        }
        let ceil = this.groundTop - 640;
        if (walls) {
            for (let py = this.groundTop - 96; py > this.groundTop - 900; py -= 32) {
                if (solid(sx, py)) { ceil = walls.getTileAtWorldXY(sx, py).pixelY + 32; break; }
            }
        }
        this.arenaLeft = left;
        this.arenaRight = right;
        this.ceilingY = ceil;
    }

    // Energy walls just inside both arena edges, floor to ceiling. The
    // intro only fires once the player is >96px inside either edge, so
    // a barrier never appears on top of them.
    introLockRects() {
        if (!this.arenaRight) return [];
        const h = this.groundTop - this.ceilingY;
        return [
            { x: this.arenaLeft, y: this.ceilingY, w: 32, h },
            { x: this.arenaRight - 32, y: this.ceilingY, w: 32, h },
        ];
    }

    playerInArena() {
        return this.player && this.arenaRight
            && this.anyPlayerIn(this.arenaLeft + 96, this.arenaRight - 96,
                this.ceilingY, this.groundTop + 16);
    }

    hoverHeight() {
        return this.phase === 1 ? 170 : this.phase === 2 ? 300 : 240;
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        if (this.ring) {
            this.ring.setPosition(this.x, this.y);
            this.ring.rotation += (this.windingUp || this.diving ? 0.012 : 0.003) * delta;
        }
        if (this.isRemote) {
            this.absorbRemoteShots();
            this.tickSurge();
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tryBossIntro('THE ARCHITECT', 'IT BUILDS. YOU CLIMB.',
                this.player && this.anyPlayerIn(this.arenaLeft + 96, this.arenaRight - 96,
                    this.ceilingY, this.groundTop + 16) && this.player.x > this.arenaLeft + 96,
                this.introLockRects());
            return;
        }
        this.absorbShots();
        this.tickSurge();
        if (this.overloading) {
            this.setVelocity(0, 0);
            this.updateBossBarVisibility();
            return;
        }
        if (!this.awake && this.playerInArena()) {
            this.awake = true;
            this.nextAttack = Math.max(this.nextAttack, this.scene.time.now + 1800);
        }
        if (this.awake) {
            this.move(time);
            this.tickAttacks();
        } else {
            this.setVelocity(0, 0);
        }
        this.clampToArena();
        this.updateBossBarVisibility();
        const wasIntro = this.introShown;
        this.tryBossIntro('THE ARCHITECT', 'IT BUILDS. YOU CLIMB.',
            this.player && this.player.x > this.arenaLeft + 96
                && this.player.x < this.arenaRight - 96
                && this.player.y >= this.ceilingY && this.player.y <= this.groundTop + 16,
            this.introLockRects());
        if (!wasIntro && this.introShown) {
            this.nextAttack = Math.max(this.nextAttack, this.scene.time.now + 1800);
        }
    }

    // ---------- movement ----------

    move(time) {
        if (this.diving) {
            // Velocity was set at dive start; end on arrival / timeout.
            const dx = this.diveTo.x - this.x, dy = this.diveTo.y - this.y;
            if (dx * this.diveDir.x + dy * this.diveDir.y <= 0
                || this.scene.time.now > this.diveEnd) this.endDive();
            return;
        }
        if (this.vented) {
            this.setVelocity(0, 20); // sags, still
            return;
        }
        const target = this.nearestPlayer();
        if (!target) { this.setVelocity(0, 0); return; }
        const now = this.scene.time.now;
        if (now > this.nextSideSwap && !this.windingUp) {
            // Drift over to the player's other side every ~6s — it sails
            // straight through its own pylons on the way.
            this.side *= -1;
            this.nextSideSwap = now + 6000;
        }
        const tx = Phaser.Math.Clamp(target.x + this.side * 190,
            this.arenaLeft + 90, this.arenaRight - 90);
        const ty = this.groundTop - this.hoverHeight() + Math.sin(time / 600) * 18;
        const speed = this.phase === 1 ? 170 : this.phase === 2 ? 210 : 250;
        const holdStill = this.windingUp ? 0.4 : 1;
        this.setVelocity(
            Phaser.Math.Clamp((tx - this.x) * 2.2, -speed, speed) * holdStill,
            Phaser.Math.Clamp((ty - this.y) * 3, -170, 170));
        this.flipX = target.x > this.x;
    }

    clampToArena() {
        if (!this.arenaRight) return;
        const minX = this.arenaLeft + 70, maxX = this.arenaRight - 70;
        const minY = this.ceilingY + 70, maxY = this.groundTop - 50;
        const body = this.body;
        if (this.x < minX) { this.x = minX; if (body.velocity.x < 0) body.velocity.x = 0; }
        if (this.x > maxX) { this.x = maxX; if (body.velocity.x > 0) body.velocity.x = 0; }
        if (this.y < minY) { this.y = minY; if (body.velocity.y < 0) body.velocity.y = 0; }
        if (this.y > maxY) { this.y = maxY; if (body.velocity.y > 0) body.velocity.y = 0; }
    }

    // ---------- phases ----------

    updatePhase() {
        const phase = Boss4.phaseFor(this.health / this.maxHealth);
        if (phase === this.phase) return;
        this.phase = phase;
        this.stats.phaseChanges++;
        this.startOverload();
    }

    startOverload() {
        if (this.dead) return;
        const g = this.gen;
        this.overloading = true;
        this.windingUp = false;
        if (this.diving) this.endDive(true);
        this.vented = false;
        this.setTint(0xffffff);
        this.setVelocity(0, 0);
        this.nextAttack = Math.max(this.nextAttack, this.scene.time.now + 2200);
        this.scene.time.delayedCall(1200, () => {
            if (g !== this.gen || this.dead || !this.active) return;
            this.overloading = false;
            this.restoreTint();
        });
    }

    restoreTint() {
        if (this.overloading) return;
        if (this.vented) { this.setTint(0x6b7a99); return; }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0x9ffcef : 0xff9ad5);
    }

    // ---------- attack scheduler ----------

    static ROTATIONS = {
        1: ['pylons', 'arc', 'pylons', 'arc'],
        2: ['pylons', 'surge', 'arc', 'surge'],
        3: ['pylons', 'dive', 'surge', 'dive', 'arc'],
    };

    tickAttacks() {
        if (this.dead || this.overloading || !this.player) return;
        if (!this.playerInArena()) return;
        this.updatePhase();
        if (this.overloading) return;
        const now = this.scene.time.now;
        if (now < this.nextAttack || this.windingUp || this.diving || this.vented || this.surgeLive) return;
        const rot = Boss4.ROTATIONS[this.phase];
        let kind = rot[this.attackIdx % rot.length];
        this.attackIdx++;
        // The surge must always leave somewhere to stand.
        if (kind === 'surge' && this.livePylons() === 0) kind = 'pylons';
        const rate = (this.phase === 1 ? 2600 : this.phase === 2 ? 2300 : 2000) * this.rateMult;
        this.nextAttack = now + rate;
        if (kind === 'pylons') this.startPylons();
        else if (kind === 'arc') this.startArc();
        else if (kind === 'surge') { this.startSurge(); this.nextAttack += 900; }
        else if (kind === 'dive') { this.startDive(); this.nextAttack += 1400; }
    }

    // ---------- PYLON RISE ----------

    livePylons() {
        this.pylons = this.pylons.filter((p) => p && p.active);
        return this.pylons.filter((p) => !p.sinking).length;
    }

    columnClear(x, h) {
        const walls = this.scene.walls;
        if (!walls) return true;
        const floor = walls.getTileAtWorldXY(x, this.groundTop + 8);
        if (!floor || floor.index === -1) return false;
        for (let py = this.groundTop - 16; py > this.groundTop - h; py -= 32) {
            for (const dx of [-20, 20]) {
                const t = walls.getTileAtWorldXY(x + dx, py);
                if (t && t.index !== -1) return false;
            }
        }
        return true;
    }

    // Pick pylon columns: away from the player, the arena edges, other
    // pylons; phase 2+ always includes one tall climb pair whose inner
    // faces are 6 tiles (192px) apart.
    pickPylonSpots() {
        const W = Boss4.PYLON_W;
        const target = this.nearestPlayer() ?? this.player;
        const px = target?.x ?? this.x;
        const left = this.arenaLeft + 120, right = this.arenaRight - 120;
        const taken = this.pylons.filter((p) => p.active && !p.sinking).map((p) => p.x);
        const ok = (x, h) => x >= left && x <= right
            && Math.abs(x - px) > 72
            && taken.every((t) => Math.abs(t - x) > 150)
            && this.columnClear(x, h);
        const spots = [];
        const heights = [160, 224, 288];
        const want = this.phase === 1 ? 2 : 3;
        if (this.phase >= 2) {
            const span = 192 + W;
            for (let tries = 0; tries < 24; tries++) {
                const a = Phaser.Math.Between(left, right - span);
                const b = a + span;
                if (ok(a, 288) && ok(b, 288)) {
                    spots.push({ x: a, h: 288 }, { x: b, h: 288 });
                    taken.push(a, b);
                    break;
                }
            }
        }
        for (let tries = 0; tries < 40 && spots.length < want; tries++) {
            const x = Math.round(Phaser.Math.Between(left, right) / 16) * 16;
            const h = heights[Phaser.Math.Between(0, this.phase === 1 ? 1 : 2)];
            if (ok(x, h)) { spots.push({ x, h }); taken.push(x); }
        }
        return spots.slice(0, want);
    }

    startPylons() {
        const spots = this.pickPylonSpots();
        if (!spots.length) return;
        // Cap: retire the oldest pylons first so the room never fills.
        const overflow = this.livePylons() + spots.length - Boss4.MAX_PYLONS;
        for (let i = 0; i < overflow; i++) {
            const old = this.pylons.find((p) => p.active && !p.sinking);
            if (old) this.sinkPylon(old, true);
        }
        const g = this.gen;
        this.pendingPylons = spots.map((s) => ({ x: s.x, h: s.h, ground: this.groundTop }));
        const tele = this.phase === 3 ? 720 : 800; // telegraph floor (Sniper lesson)
        this.windingUp = true;
        this.setTint(0x9ffcef);
        playSound(this.scene, 'energysound', { detune: -900, volume: 0.35 });
        const marks = [];
        for (const s of spots) {
            const glyph = this.scene.add.rectangle(s.x, this.groundTop - 5, Boss4.PYLON_W + 12, 10,
                Boss4.COLOR, 0.95).setDepth(845);
            const ghost = this.scene.add.rectangle(s.x, this.groundTop - s.h / 2, Boss4.PYLON_W, s.h)
                .setStrokeStyle(2, Boss4.COLOR, 0.55).setDepth(845);
            ghost.isFilled = false;
            this.scene.tweens.add({ targets: [glyph, ghost], alpha: 0.25, duration: 160, yoyo: true, repeat: -1 });
            marks.push(glyph, ghost);
            this.fx.push(glyph, ghost);
        }
        this.scene.time.delayedCall(tele, () => {
            for (const m of marks) { this.scene.tweens.killTweensOf(m); m.destroy(); }
            this.fx = this.fx.filter((f) => f.active);
            this.pendingPylons = [];
            if (g !== this.gen || this.dead || !this.active) return;
            this.windingUp = false;
            this.restoreTint();
            for (const s of spots) this.raisePylon(s.x, s.h);
            this.stats.pylons += spots.length;
        });
    }

    raisePylon(x, h, opts = {}) {
        const scene = this.scene;
        const ground = opts.ground ?? this.groundTop;
        BaseEnemy.ensureArenaWallTexture(scene);
        const W = Boss4.PYLON_W;
        const pylon = scene.add.tileSprite(x, ground, W, h, 'arenaWallEnergy')
            .setOrigin(0.5, 1).setTint(Boss4.COLOR).setAlpha(0.95).setDepth(840);
        pylon.isArchitectPylon = true;
        pylon.pylonH = h;
        pylon.pylonGround = ground;
        pylon.remoteConstruct = opts.remote === true;
        pylon.scaleY = 0.05;
        if (scene.walkableGroup) {
            scene.walkableGroup.add(pylon); // immovable, no gravity (group defaults)
            pylon.body.setImmovable(true);
            pylon.body.setAllowGravity(false);
        }
        // Caught on the glyph: a small hit and a launch upward — the
        // rising pylon carries you, it never traps you.
        const p = this.player;
        if (p?.body && Math.abs(p.x - x) < W / 2 + p.body.halfWidth
            && p.body.bottom > ground - h && p.body.top < ground) {
            p.TakeDamage(0, -650, 4);
            p.setVelocityY(-700);
        }
        scene.tweens.add({ targets: pylon, scaleY: 1, duration: 220, ease: 'Back.easeOut' });
        scene.cameras.main.shake(90, 0.003);
        playSound(scene, 'energysound', { detune: -300, volume: 0.5 });
        // Remote pylons live/die by the host's state stream, not timers.
        if (opts.remote) { this.pylons.push(pylon); return pylon; }
        const life = (this.phase === 1 ? 7500 : this.phase === 2 ? 6500 : 5500);
        const g = this.gen;
        // Flicker 0.9s before sinking so a climber knows it is going.
        pylon._warnEvt = scene.time.delayedCall(life - 900, () => {
            if (!pylon.active || g !== this.gen) return;
            scene.tweens.add({ targets: pylon, alpha: 0.35, duration: 110, yoyo: true, repeat: 3 });
        });
        pylon._sinkEvt = scene.time.delayedCall(life, () => {
            if (pylon.active) this.sinkPylon(pylon);
        });
        this.pylons.push(pylon);
        return pylon;
    }

    sinkPylon(pylon, fast = false) {
        if (!pylon?.active || pylon.sinking) return;
        pylon.sinking = true;
        pylon._warnEvt?.remove(false);
        pylon._sinkEvt?.remove(false);
        const scene = pylon.scene;
        if (!scene) { pylon.destroy(); return; }
        scene.tweens.killTweensOf(pylon);
        scene.tweens.add({
            targets: pylon, scaleY: 0.02, alpha: 0.2, duration: fast ? 160 : 300,
            ease: 'Cubic.easeIn', onComplete: () => pylon.destroy(),
        });
    }

    // Asymmetry, part 2: the Architect's own shots die on its pylons.
    absorbShots() {
        if (!this.bossShots.length || !this.pylons.length) return;
        for (const b of this.bossShots) {
            if (!b?.active) continue;
            for (const p of this.pylons) {
                if (!p.active || p.sinking || p.scaleY < 0.5) continue;
                const hw = Boss4.PYLON_W / 2;
                if (b.x > p.x - hw && b.x < p.x + hw && b.y > p.y - p.displayHeight && b.y < p.y) {
                    b.destroy();
                    this.stats.absorbed++;
                    break;
                }
            }
        }
    }

    // ---------- ARC VOLLEY ----------

    startArc() {
        const g = this.gen;
        this.windingUp = true;
        this.setTint(0xfff176);
        this.scene.time.delayedCall(600, () => {
            if (g !== this.gen || this.overloading || this.dead || !this.active) return;
            this.windingUp = false;
            this.restoreTint();
            const target = this.nearestPlayer() ?? this.player;
            if (!target) return;
            const aim = Phaser.Math.RadToDeg(Phaser.Math.Angle.Between(this.x, this.y, target.x, target.y));
            const n = this.phase === 3 ? 7 : 5;
            for (let i = 0; i < n; i++) {
                this.fireBulletAt(this.x, this.y, aim + (i - (n - 1) / 2) * 13, 360);
            }
            this.stats.arcs++;
        });
    }

    // ---------- GROUND SURGE ----------

    startSurge() {
        const g = this.gen;
        const w = this.arenaRight - this.arenaLeft;
        const cx = (this.arenaLeft + this.arenaRight) / 2;
        const strip = this.scene.add.rectangle(cx, this.groundTop - 7, w, 14, 0xffb020, 0.9)
            .setDepth(846);
        // Sparks standing up off the floor so the warning reads even
        // when the floor sits low on a phone screen behind the HUD.
        const sparks = this.scene.add.graphics().setDepth(846);
        const drawSparks = (color, hgt) => {
            sparks.clear();
            sparks.lineStyle(4, color, 1);
            for (let sx = this.arenaLeft + 24; sx < this.arenaRight; sx += 48) {
                sparks.lineBetween(sx, this.groundTop, sx + 8, this.groundTop - hgt);
                sparks.lineBetween(sx + 8, this.groundTop - hgt, sx + 2, this.groundTop - hgt - 10);
            }
        };
        drawSparks(0xffb020, 26);
        this.fx.push(strip, sparks);
        this.surgeFx = [strip, sparks];
        this.surgeState = 1;
        this.scene.tweens.add({ targets: sparks, alpha: 0.25, duration: 150, yoyo: true, repeat: -1 });
        this.windingUp = true;
        this.setTint(0xffb020);
        playSound(this.scene, 'energysound', { detune: -1200, volume: 0.4 });
        this.scene.tweens.add({ targets: strip, alpha: 0.2, duration: 150, yoyo: true, repeat: -1 });
        this.scene.time.delayedCall(900, () => {
            if (g !== this.gen || this.dead || !this.active) { strip.destroy(); sparks.destroy(); this.surgeState = 0; return; }
            this.windingUp = false;
            this.restoreTint();
            this.scene.tweens.killTweensOf(strip);
            this.scene.tweens.killTweensOf(sparks);
            sparks.setAlpha(1);
            drawSparks(0xff3b3b, 44);
            strip.setFillStyle(0xff3b3b, 1).setAlpha(1).setSize(w, 22).setPosition(cx, this.groundTop - 11);
            this.scene.cameras.main.shake(650, 0.003);
            playSound(this.scene, 'energysound', { detune: 300, volume: 0.6 });
            this.surgeLive = true;
            this.surgeState = 2;
            this.surgeHit = false;
            this.surgeStrip = strip;
            this.stats.surges++;
            this.scene.time.delayedCall(650, () => {
                strip.destroy();
                sparks.destroy();
                if (g !== this.gen) return;
                this.surgeLive = false;
                this.surgeState = 0;
                this.surgeStrip = null;
            });
        });
    }

    tickSurge() {
        if (!this.surgeLive || this.surgeHit) return;
        const p = this.player;
        if (!p?.body || p.alive === false) return;
        const onFloor = (p.body.blocked.down || p.body.touching.down)
            && p.body.bottom >= this.groundTop - 6
            && p.x > this.arenaLeft && p.x < this.arenaRight;
        if (onFloor) {
            this.surgeHit = true;
            p.TakeDamage(0, -420, 5);
        }
    }

    // ---------- PHASE DIVE ----------

    startDive() {
        const target = this.nearestPlayer() ?? this.player;
        if (!target) return;
        const g = this.gen;
        const to = {
            x: Phaser.Math.Clamp(target.x, this.arenaLeft + 70, this.arenaRight - 70),
            y: Phaser.Math.Clamp(target.y, this.ceilingY + 70, this.groundTop - 50),
        };
        const line = this.scene.add.graphics().setDepth(847);
        line.lineStyle(6, 0xe8fffb, 0.9);
        line.lineBetween(this.x, this.y, to.x, to.y);
        line.fillStyle(0xff9ad5, 0.8);
        line.fillCircle(to.x, to.y, 14);
        this.fx.push(line);
        this.scene.tweens.add({ targets: line, alpha: 0.3, duration: 120, yoyo: true, repeat: -1 });
        this.windingUp = true;
        this.diveTelegraph = true;
        this.setTint(0xe8fffb);
        const from = { x: this.x, y: this.y };
        this.scene.time.delayedCall(750, () => {
            this.scene.tweens.killTweensOf(line);
            line.destroy();
            this.diveTelegraph = false;
            if (g !== this.gen || this.overloading || this.dead || !this.active) return;
            this.windingUp = false;
            const dx = to.x - this.x, dy = to.y - this.y;
            const len = Math.hypot(dx, dy) || 1;
            this.diveDir = { x: dx / len, y: dy / len };
            this.diveTo = to;
            this.diveFrom = from;
            this.diveEnd = this.scene.time.now + 900;
            this.diving = true;
            this.setTint(0xff9ad5);
            this.setVelocity(this.diveDir.x * 950, this.diveDir.y * 950);
            playSound(this.scene, 'energysound', { detune: 600, volume: 0.5 });
            this.stats.dives++;
        });
    }

    endDive(silent = false) {
        this.diving = false;
        this.setVelocity(0, 0);
        if (silent) return;
        const g = this.gen;
        this.vented = true;
        this.restoreTint();
        this.scene.time.delayedCall(1600, () => {
            if (g !== this.gen || this.dead || !this.active) return;
            this.vented = false;
            this.restoreTint();
        });
    }

    // Vented = punish window: 1.5x damage.
    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const dmg = this.vented ? Math.ceil(damage * 1.5) : damage;
        return super.TakeDamage(x, y, dmg, stunDuration, allowLifesteal, projectile, source);
    }

    // The Architect never gets knocked around or stunned out of its
    // float by hits — its position is AI-owned. stunDuration 0 takes
    // the base's flash-only branch (no knockback velocity, no stun).
    applyDamage(x, y, damage = 1, stunDuration = 300) {
        return super.applyDamage(x, y, damage, 0);
    }

    playerCollide(player) {
        const dmg = this.diving ? 8 : this.damage;
        const dx = player.x - this.x, dy = player.y - this.y;
        const len = Math.hypot(dx, dy) || 1;
        player.TakeDamage(dx / len * this.knockPower, dy / len * this.knockPower, dmg);
    }

    // ---------- shots ----------

    pruneShots() {
        this.bossShots = this.bossShots.filter((b) => b && b.active);
    }

    fireBulletAt(bx, by, angleDeg, speed) {
        if (this.isRemote) return;
        this.pruneShots();
        if (this.bossShots.length >= Boss4.MAX_SHOTS) return;
        const bullet = this.spawnFireball(bx, by, angleDeg, speed * this.shotSpeedMult);
        if (!bullet) return;
        bullet.setTint(0x9ffcef);
        this.bossShots.push(bullet);
        this.emitEnemyShot(bullet);
    }


    // ---------- multiplayer pylon sync ----------
    // Host → wire: [x, groundY, h, state] per construct, state
    // 0=telegraph glyph, 1=solid, 2=sinking. Rides the boss's
    // enemy-state entry (NetworkManager), so full snapshots heal
    // late joiners / missed packets with no extra event type.
    netConstructs() {
        const out = [];
        for (const s of this.pendingPylons ?? []) {
            out.push([Math.round(s.x), Math.round(s.ground), s.h, 0]);
        }
        for (const p of this.pylons ?? []) {
            if (!p?.active) continue;
            out.push([Math.round(p.x), Math.round(p.pylonGround ?? p.y),
                p.pylonH ?? Math.round(p.height), p.sinking ? 2 : 1]);
        }
        // Solid first, then warn glyphs, sinking last — if the cap
        // ever bites, a live pylon is never the row dropped.
        const rank = { 1: 0, 0: 1, 2: 2 };
        out.sort((a, b) => rank[a[3]] - rank[b[3]]);
        return out.slice(0, 12);
    }

    // Surge state for the wire: 0 none, 1 telegraph, 2 live.
    netSurge() {
        return this.surgeState ?? (this.surgeLive ? 2 : 0);
    }

    // Non-host surge: draw the same strip the host shows (amber
    // telegraph, red live) and let tickSurge judge the local
    // player. Arena geometry is computed locally at activate, same
    // as the intro lock rects.
    syncRemoteSurge(state) {
        if (!this.isRemote) return;
        if (state !== 0 && state !== 1 && state !== 2) return;
        if (state === this.remoteSurgeState) return;
        this.remoteSurgeState = state;
        for (const o of this.remoteSurgeFx) {
            if (o?.active) { this.scene.tweens.killTweensOf(o); o.destroy(); }
        }
        this.remoteSurgeFx = [];
        this.surgeLive = state === 2;
        if (state === 2) this.surgeHit = false;
        if (state === 0 || !this.arenaRight) return;
        const w = this.arenaRight - this.arenaLeft;
        const cx = (this.arenaLeft + this.arenaRight) / 2;
        const live = state === 2;
        const strip = this.scene.add.rectangle(cx,
            this.groundTop - (live ? 11 : 7), w, live ? 22 : 14,
            live ? 0xff3b3b : 0xffb020, live ? 1 : 0.9).setDepth(846);
        const sparks = this.scene.add.graphics().setDepth(846);
        sparks.lineStyle(4, live ? 0xff3b3b : 0xffb020, 1);
        const hgt = live ? 44 : 26;
        for (let sx = this.arenaLeft + 24; sx < this.arenaRight; sx += 48) {
            sparks.lineBetween(sx, this.groundTop, sx + 8, this.groundTop - hgt);
            sparks.lineBetween(sx + 8, this.groundTop - hgt, sx + 2, this.groundTop - hgt - 10);
        }
        if (!live) {
            this.scene.tweens.add({ targets: [strip, sparks], alpha: 0.25, duration: 150, yoyo: true, repeat: -1 });
        }
        this.remoteSurgeFx = [strip, sparks];
    }

    // Non-host reconcile: create warn glyphs / solid pylons the host
    // has, sink/remove ones it no longer reports. Solid pylons go
    // through raisePylon(remote) so they are the same walkableGroup
    // bodies the host has — stand, wall-run, whip, cover.
    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const want = new Map();
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [x, ground, h, state] = c;
            if (![x, ground, h].every(Number.isFinite)) continue;
            if (Math.abs(x) > 100000 || Math.abs(ground) > 100000 || h < 32 || h > 640) continue;
            if (state !== 0 && state !== 1 && state !== 2) continue;
            want.set(`${x}|${ground}|${h}`, { x, ground, h, state });
        }
        // Drop warn glyphs the host no longer reports (raised or gone).
        for (const [key, objs] of [...this.remoteConstructs]) {
            if (want.get(key)?.state === 0) continue;
            for (const o of objs) if (o?.active) { this.scene.tweens.killTweensOf(o); o.destroy(); }
            this.remoteConstructs.delete(key);
        }
        const have = new Map();
        for (const p of this.pylons) {
            if (p?.active) have.set(`${Math.round(p.x)}|${Math.round(p.pylonGround ?? p.y)}|${p.pylonH ?? Math.round(p.height)}`, p);
        }
        for (const [key, c] of want) {
            const existing = have.get(key);
            if (c.state === 0) {
                if (!existing && !this.remoteConstructs.has(key)) this.makeWarnConstruct(key, c);
            } else if (c.state === 1) {
                if (!existing) this.raisePylon(c.x, c.h, { remote: true, ground: c.ground });
                else if (existing.sinking) { /* host re-raised same spot; let sink finish, next packet re-creates */ }
            } else if (existing && !existing.sinking) {
                this.sinkPylon(existing);
            }
        }
        // Solid pylons absent from the host stream are gone there.
        for (const [key, p] of have) {
            if (!want.has(key) && !p.sinking) this.sinkPylon(p, true);
        }
    }

    makeWarnConstruct(key, c) {
        const glyph = this.scene.add.rectangle(c.x, c.ground - 5, Boss4.PYLON_W + 12, 10,
            Boss4.COLOR, 0.95).setDepth(845);
        const ghost = this.scene.add.rectangle(c.x, c.ground - c.h / 2, Boss4.PYLON_W, c.h)
            .setStrokeStyle(2, Boss4.COLOR, 0.55).setDepth(845);
        ghost.isFilled = false;
        this.scene.tweens.add({ targets: [glyph, ghost], alpha: 0.25, duration: 160, yoyo: true, repeat: -1 });
        this.remoteConstructs.set(key, [glyph, ghost]);
    }

    // Synced shots aren't tracked in bossShots on non-hosts, so cover
    // is checked against the soft-bullet group directly.
    absorbRemoteShots() {
        const group = this.scene?.spawnManager?.softBulletGroup;
        if (!group || !this.pylons.length) return;
        for (const b of group.getChildren()) {
            // Only the Architect's own shots die on its pylons,
            // matching the host (absorbShots tracks bossShots only).
            // Synced shots carry shotSource from the wire (src).
            if (!b?.active || b.shotSource !== 'boss4') continue;
            for (const p of this.pylons) {
                if (!p.active || p.sinking || p.scaleY < 0.5) continue;
                const hw = Boss4.PYLON_W / 2;
                if (b.x > p.x - hw && b.x < p.x + hw && b.y > p.y - p.displayHeight && b.y < p.y) {
                    b.destroy();
                    this.stats.absorbed++;
                    break;
                }
            }
        }
    }

    // Host handover: warn glyphs are host-telegraph state — drop
    // them; solid remote pylons adopt normal lifetimes so they
    // don't stand forever under the new host.
    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.pendingPylons = [];
        // Surge visuals/state don't survive a host flip either way:
        // the new authority starts its own, the puppet re-syncs
        // from the next state packet.
        for (const o of [...(this.surgeFx ?? []), ...(this.remoteSurgeFx ?? [])]) {
            if (o?.active) { this.scene?.tweens?.killTweensOf(o); o.destroy(); }
        }
        this.surgeFx = [];
        this.remoteSurgeFx = [];
        this.surgeStrip = null;
        this.surgeLive = false;
        this.surgeState = 0;
        this.remoteSurgeState = 0;
        if (!remote) {
            for (const objs of this.remoteConstructs?.values() ?? []) {
                for (const o of objs) if (o?.active) { this.scene?.tweens?.killTweensOf(o); o.destroy(); }
            }
            this.remoteConstructs?.clear();
            const life = this.phase === 1 ? 7500 : this.phase === 2 ? 6500 : 5500;
            for (const p of this.pylons ?? []) {
                if (!p?.active || p.sinking || !p.remoteConstruct) continue;
                p.remoteConstruct = false;
                p._sinkEvt = this.scene.time.delayedCall(life, () => {
                    if (p.active) this.sinkPylon(p);
                });
            }
        }
    }

    // ---------- cleanup ----------

    clearConstructs(instant = false) {
        this.pendingPylons = [];
        for (const objs of this.remoteConstructs?.values() ?? []) {
            for (const o of objs) if (o?.active) { this.scene?.tweens?.killTweensOf(o); o.destroy(); }
        }
        this.remoteConstructs?.clear();
        for (const p of this.pylons ?? []) {
            if (!p?.active) continue;
            if (instant) { p._warnEvt?.remove(false); p._sinkEvt?.remove(false); p.destroy(); }
            else this.sinkPylon(p, true);
        }
        this.pylons = [];
        for (const f of this.fx ?? []) {
            if (f?.active) { this.scene?.tweens?.killTweensOf(f); f.destroy(); }
        }
        this.fx = [];
        this.surgeStrip?.destroy();
        this.surgeStrip = null;
        this.surgeLive = false;
        this.surgeState = 0;
        this.remoteSurgeState = 0;
        for (const o of this.remoteSurgeFx ?? []) {
            if (o?.active) { this.scene?.tweens?.killTweensOf(o); o.destroy(); }
        }
        this.remoteSurgeFx = [];
        this.surgeFx = [];
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs(false);
        this.payBossBounty(player ?? this.scene.player, 'boss4RewardPaid', 400);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss4(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.windingUp = this.overloading = this.diving = this.vented = false;
        this.clearConstructs(!this.scene?.sys?.isActive());
        this.ring?.setVisible(false).setActive(false);
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
