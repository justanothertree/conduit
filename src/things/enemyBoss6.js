import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// THE RITUALIST — a shielded node-puzzle boss (Yalo, 2026-12-06).
//
// It claims the arena and lights four corner NODES: two on the floor
// near the side walls, two on low energy ledges it raises (top 112px
// above the floor — one plain jump; the ledges are solid to the
// player only). The boss sits behind a SHIELD bubble and every hit
// clinks off until the player trips all four nodes in the order the
// ritual asks for:
//  * Every node shows its number (1-4) at all times. The NEXT node
//    pulses gold with a ring; lit nodes turn green; the rest are dim.
//  * Trip = touch it (pass over / stand on it). Wrong node = a red
//    flash and nothing else (the friendlier rule: no reset).
// Between trips it fires floor SHOCKWAVES: the boss flares orange
// and a pulse ring + a floor glow under it telegraph for 0.8s (0.7s
// later), then two wave fronts run along the floor both ways. Jump
// them (they are 30px tall) or stand on a ledge. Each front hits a
// player at most once.
//
// When the fourth node lights, the shield shatters and the Ritualist
// sinks to ~120px above the floor, VULNERABLE for 6s / 5.2s / 4.5s.
// No waves in the window. Then it rises, the nodes reset with a new,
// longer-to-run sequence (round 1 sweeps left→right, round 2 is a
// shuffle, round 3+ crosses the room every step), and wave cadence
// tightens. HP 420 ≈ three rounds at a normal damage rate.
//
// Body: 76x76 centred in a 192x192 frame, floats, no tile collision
// (walls=false group). It hovers ~230px up over the arena centre and
// has no contact damage — the shockwaves are its only attack.
//
// Multiplayer: host-authoritative. The host checks every live player
// (local + same-scene ghosts) against the nodes, so a non-host can
// trip them too. Node state rides constructs rows
// [x, surfaceY, 32*(slot+1), state] — slot = position in the
// sequence (shown as the number), state 0 dim, 1 lit, 2 next. The
// wave rides `surge` (0 none / 1 telegraph / 2 launch): non-hosts draw
// the telegraph and launch their own fronts from the boss x, judged
// against their own player. shieldDown carries the vulnerable window.
// Ledges are derived locally from the arena at the intro.
export default class Boss6 extends BaseEnemy {
    static MAX_HEALTH = 420;
    static FRAME = 192;
    static BODY = 76;
    static LEDGE_H = 112;    // ledge top above floor (jump rise ~144)
    static LEDGE_W = 128;
    static NODE_R = 40;
    static WAVE_H = 30;
    static COLOR = 0xf59e0b;  // amber — arena walls
    static LIT = 0x4ade80;
    static NEXT = 0xfacc15;
    static DIM = 0x64748b;

    static phaseFor(frac) {
        return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
    }

    static ensureTextures(scene) {
        const F = Boss6.FRAME, c = F / 2;
        if (!scene.textures.exists('ritualCore')) {
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Hooded figure: a robe triangle, a mask, four rune dots.
            g.fillStyle(0x2a1606, 1);
            g.fillTriangle(c, c - 70, c + 56, c + 66, c - 56, c + 66);
            g.lineStyle(5, Boss6.COLOR, 1);
            g.strokeTriangle(c, c - 70, c + 56, c + 66, c - 56, c + 66);
            g.fillStyle(0xfef3c7, 1);
            g.fillEllipse(c, c - 16, 34, 42);
            g.fillStyle(0x1c1917, 1);
            g.fillCircle(c - 8, c - 20, 4); g.fillCircle(c + 8, c - 20, 4);
            g.fillStyle(Boss6.COLOR, 1);
            for (const [dx, dy] of [[-30, 40], [30, 40], [-16, 56], [16, 56]]) g.fillCircle(c + dx, c + dy, 5);
            g.generateTexture('ritualCore', F, F);
            g.destroy();
        }
    }

    constructor(scene, x, y, health = Boss6.MAX_HEALTH) {
        Boss6.ensureTextures(scene);
        super(scene, x, y, 'ritualCore', health);
        this.name = 'boss6';
        this.bossBarLabel = 'THE RITUALIST';
        this.arenaWallColor = Boss6.COLOR;
        this.damage = 0;
        this.knockPower = 0;
        this.phase = 1;
        this.gen = 0;
        this.round = 1;
        this.nodes = [];         // {x, y(surface), slot, lit, gfx, label, zoneR}
        this.ledges = [];
        this.fronts = [];
        this.fx = [];
        this.sequence = [];
        this.step = 0;
        this.vulnerable = false;
        this.shieldDown = false;
        this.awake = false;
        this.waveState = 0;      // 0 none, 1 telegraph, 2 launch (net)
        this.remoteWaveState = 0;
        this.nextWave = 0;
        this.vulnEnd = 0;
        this.stats = { trips: 0, wrong: 0, waves: 0, fronts: 0, waveHits: 0, shieldBreaks: 0, rounds: 0, clinks: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss6.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setDepth(860);
        this.body.setAllowGravity(false);
        this.body.setSize(Boss6.BODY, Boss6.BODY);
        this.body.setOffset((Boss6.FRAME - Boss6.BODY) / 2, (Boss6.FRAME - Boss6.BODY) / 2);
        this.rematch = rematch;
        this.rateMult = rematch ? 0.85 : 1;
        if (rematch) this.showRematchLabel(x, y);
        this.gen++;
        this.phase = 1;
        this.round = 1;
        this.introShown = false;
        this.awake = false;
        this.vulnerable = false;
        this.shieldDown = false;
        this.unlockBossArena();
        this.clearConstructs(true);
        this.computeArena(x, y);
        this.setPosition(this.centerX(), this.groundTop - 230);
        this.setVelocity(0, 0);
        this.ensureShield();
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

    centerX() { return (this.arenaLeft + this.arenaRight) / 2; }

    // Node layout: floor BL/BR 150px in from the walls, ledge TL/TR at
    // 30% / 70% of the width. Index order: 0 BL, 1 TL, 2 TR, 3 BR.
    nodeSpots() {
        const w = this.arenaRight - this.arenaLeft;
        const ly = this.groundTop - Boss6.LEDGE_H;
        return [
            { x: this.arenaLeft + 150, y: this.groundTop, ledge: false },
            { x: Math.round(this.arenaLeft + w * 0.3), y: ly, ledge: true },
            { x: Math.round(this.arenaRight - w * 0.3), y: ly, ledge: true },
            { x: this.arenaRight - 150, y: this.groundTop, ledge: false },
        ];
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
        if (this.log.length > 400) this.log.shift();
        this.log.push({ t: Math.round(this.scene.time.now), ev, ...extra });
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE RITUALIST', 'LIGHT THE NODES IN ORDER.', this.insideTrigger(), this.introLockRects());
        if (!wasIntro && this.introShown) this.buildRitual();
        this.shield?.setPosition(this.x, this.y);
        this.tickFronts(delta);
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.shield?.setVisible(!this.shieldDown);
            this.restoreTint();
            return;
        }
        if (this.introShown && !this.awake) {
            this.awake = true;
            this.startRound(true);
        }
        if (this.awake) {
            this.phase = Boss6.phaseFor(this.health / this.maxHealth);
            this.tickNodes();
            this.tickWaves();
            if (this.vulnerable && this.scene.time.now > this.vulnEnd) this.endVulnerable();
        }
        this.move(time);
        this.shieldDown = this.vulnerable;
        this.shield?.setVisible(!this.vulnerable);
        this.updateBossBarVisibility();
    }

    move(time) {
        const ty = this.groundTop - (this.vulnerable ? 120 : 230) + (this.vulnerable ? 0 : Math.sin(time / 700) * 16);
        const tx = this.centerX() + (this.vulnerable ? 0 : Math.sin(time / 1900) * 90);
        this.setVelocity(Phaser.Math.Clamp((tx - this.x) * 2, -160, 160),
            Phaser.Math.Clamp((ty - this.y) * 3, -240, 240));
        const t = this.nearestPlayer();
        if (t) this.flipX = t.x > this.x;
    }

    restoreTint() {
        if (this.vulnerable || (this.isRemote && this.shieldDown)) { this.setTint(0xfde68a); return; }
        if (this.waveState === 1 || this.remoteWaveState === 1) { this.setTint(0xff8a3d); return; }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0xfed7aa : 0xfca5a5);
    }

    ensureShield() {
        if (!this.shield || !this.shield.scene) {
            this.shield = this.scene.add.circle(this.x, this.y, 70, 0x7dd3fc, 0.18).setDepth(861);
            this.shield.setStrokeStyle(4, 0xbae6fd, 0.9);
            this.scene.tweens.add({ targets: this.shield, scale: { from: 0.96, to: 1.04 }, duration: 600, yoyo: true, repeat: -1 });
        }
        this.shield.setVisible(true).setActive(true);
    }

    // ---------- ritual geometry ----------

    buildRitual() {
        if (this.nodes.length || !this.arenaRight) return;
        const spots = this.nodeSpots();
        BaseEnemy.ensureArenaWallTexture(this.scene);
        for (let i = 0; i < 4; i++) {
            const s = spots[i];
            if (s.ledge) {
                const ledge = this.scene.add.tileSprite(s.x, s.y, Boss6.LEDGE_W, 16, 'arenaWallEnergy')
                    .setOrigin(0.5, 0).setTint(Boss6.COLOR).setAlpha(0.95).setDepth(840);
                ledge.isRitualLedge = true;
                if (this.scene.walkableGroup) {
                    this.scene.walkableGroup.add(ledge);
                    ledge.body.setImmovable(true);
                    ledge.body.setAllowGravity(false);
                }
                ledge.scaleX = 0.05;
                this.scene.tweens.add({ targets: ledge, scaleX: 1, duration: 300, ease: 'Back.easeOut' });
                this.ledges.push(ledge);
            }
            const gfx = this.scene.add.graphics().setDepth(847);
            const label = this.scene.add.text(s.x, s.y - 92, '', {
                fontSize: '30px', color: '#ffffff', fontStyle: 'bold', stroke: '#000000', strokeThickness: 6,
            }).setOrigin(0.5).setDepth(848);
            this.nodes.push({ i, x: s.x, y: s.y, ledge: s.ledge, slot: i, lit: false, gfx, label });
        }
        this.drawNodes();
    }

    // Node zone: centred 40px above its surface (player body centre).
    playerOnNode(p, n) {
        const cy = n.y - 44;
        return Math.abs(p.x - n.x) < Boss6.NODE_R + 14 && Math.abs(p.y - cy) < 56;
    }

    drawNodes() {
        const now = this.scene?.time?.now ?? 0;
        for (const n of this.nodes) {
            const next = !this.vulnerable && this.sequence[this.step] === n.i;
            const color = n.lit ? Boss6.LIT : next ? Boss6.NEXT : Boss6.DIM;
            const g = n.gfx;
            g.clear();
            g.fillStyle(color, n.lit || next ? 0.9 : 0.55);
            g.fillRect(n.x - 30, n.y - 8, 60, 8);
            g.lineStyle(4, color, 1);
            g.strokeCircle(n.x, n.y - 44, 26);
            g.fillStyle(color, n.lit ? 0.75 : 0.25);
            g.fillCircle(n.x, n.y - 44, 20);
            if (next) {
                const r = 34 + 6 * Math.sin(now / 120);
                g.lineStyle(3, Boss6.NEXT, 0.9);
                g.strokeCircle(n.x, n.y - 44, r);
            }
            if (n.wrongUntil && now < n.wrongUntil) {
                g.lineStyle(6, 0xef4444, 1);
                g.lineBetween(n.x - 16, n.y - 60, n.x + 16, n.y - 28);
                g.lineBetween(n.x + 16, n.y - 60, n.x - 16, n.y - 28);
            }
            n.label.setText(String(n.slot + 1));
            n.label.setColor(n.lit ? '#4ade80' : next ? '#facc15' : '#cbd5e1');
        }
    }

    // ---------- rounds ----------

    makeSequence(round) {
        if (round <= 1) return [0, 1, 2, 3];
        const perms = [];
        const permute = (a, k = 0) => {
            if (k === a.length) { perms.push(a.slice()); return; }
            for (let i = k; i < a.length; i++) { [a[k], a[i]] = [a[i], a[k]]; permute(a, k + 1); [a[k], a[i]] = [a[i], a[k]]; }
        };
        permute([0, 1, 2, 3]);
        const xs = this.nodeSpots().map((s) => s.x);
        const run = (p) => p.slice(1).reduce((d, v, i) => d + Math.abs(xs[v] - xs[p[i]]), 0);
        const sweep = run([0, 1, 2, 3]);
        const pool = round === 2
            ? perms.filter((p) => p.join() !== '0,1,2,3' && p.join() !== '3,2,1,0' && run(p) < sweep * 1.9)
            : perms.filter((p) => run(p) >= sweep * 1.9);
        const list = pool.length ? pool : perms;
        return list[Phaser.Math.Between(0, list.length - 1)];
    }

    startRound(first = false) {
        this.sequence = this.makeSequence(this.round);
        this.step = 0;
        for (const n of this.nodes) {
            n.lit = false;
            n.slot = this.sequence.indexOf(n.i);
        }
        this.note('round', { round: this.round, seq: this.sequence.join('') });
        this.nextWave = this.scene.time.now + (first ? 2200 : 1500);
        this.drawNodes();
    }

    tickNodes() {
        if (!this.nodes.length) return;
        if (!this.vulnerable) {
            const want = this.sequence[this.step];
            this.forEachLivePlayer((p) => {
                for (const n of this.nodes) {
                    if (n.lit || !this.playerOnNode(p, n)) continue;
                    if (n.i === want) this.tripNode(n);
                    else if (!(n.wrongUntil > this.scene.time.now)) {
                        n.wrongUntil = this.scene.time.now + 500;
                        this.stats.wrong++;
                        this.note('wrong', { node: n.i });
                        playSound(this.scene, 'energysound', { detune: -1500, volume: 0.25 });
                    }
                }
            });
        }
        this.drawNodes();
    }

    tripNode(n) {
        if (n.lit) return;
        n.lit = true;
        this.step++;
        this.stats.trips++;
        this.note('trip', { node: n.i, step: this.step });
        playSound(this.scene, 'energysound', { detune: 200 + this.step * 250, volume: 0.45 });
        const ring = this.scene.add.circle(n.x, n.y - 44, 28).setStrokeStyle(5, Boss6.LIT, 1).setDepth(849);
        ring.isFilled = false;
        this.scene.tweens.add({ targets: ring, scale: 2.2, alpha: 0, duration: 420, onComplete: () => ring.destroy() });
        if (this.step >= 4) this.breakShield();
    }

    breakShield() {
        this.vulnerable = true;
        this.cancelWave();
        this.stats.shieldBreaks++;
        const dur = (this.round === 1 ? 6000 : this.round === 2 ? 5200 : 4500);
        this.vulnEnd = this.scene.time.now + dur;
        this.note('shieldDown', { dur });
        this.restoreTint();
        this.scene.cameras.main.shake(160, 0.004);
        playSound(this.scene, 'energysound', { detune: 700, volume: 0.6 });
        for (let k = 0; k < 10; k++) {
            const a = (k / 10) * Math.PI * 2;
            const shard = this.scene.add.rectangle(this.x, this.y, 10, 4, 0xbae6fd).setDepth(862).setRotation(a);
            this.scene.tweens.add({ targets: shard, x: this.x + Math.cos(a) * 110, y: this.y + Math.sin(a) * 110, alpha: 0, duration: 450, onComplete: () => shard.destroy() });
        }
    }

    endVulnerable() {
        this.vulnerable = false;
        this.round++;
        this.stats.rounds++;
        this.note('shieldUp', { round: this.round });
        this.restoreTint();
        this.ensureShield();
        this.startRound();
    }

    // ---------- shockwaves ----------

    waveGap() { return (this.round === 1 ? 2700 : this.round === 2 ? 2200 : 1800) * this.rateMult; }
    waveTele() { return this.round >= 3 ? 780 : 850; } // telegraph floor
    waveSpeed(phase = this.phase) { return phase === 1 ? 300 : phase === 2 ? 350 : 400; }

    tickWaves() {
        const now = this.scene.time.now;
        if (this.vulnerable || this.waveState !== 0 || now < this.nextWave) return;
        this.startWave();
        // Round 3+: every other pulse is a double.
        const dbl = this.round >= 3 && this.stats.waves % 2 === 0;
        this.nextWave = now + this.waveTele() + (dbl ? 650 : this.waveGap());
    }

    startWave() {
        const g = this.gen;
        this.waveState = 1;
        this.restoreTint();
        this.note('waveTele');
        const fx = this.drawWaveTelegraph(this.x);
        playSound(this.scene, 'energysound', { detune: -1100, volume: 0.35 });
        this._waveEvt = this.scene.time.delayedCall(this.waveTele(), () => {
            for (const o of fx) { this.scene.tweens.killTweensOf(o); o.destroy(); }
            this.fx = this.fx.filter((o) => o.active);
            if (g !== this.gen || this.dead || !this.active || this.vulnerable) { this.waveState = 0; return; }
            this.waveState = 2;
            this.launchFronts(this.x, this.waveSpeed());
            this.stats.waves++;
            this.note('waveLaunch');
            this.restoreTint();
            this.scene.time.delayedCall(200, () => { if (g === this.gen) { this.waveState = 0; this.restoreTint(); } });
        });
    }

    cancelWave() {
        this._waveEvt?.remove(false);
        this._waveEvt = null;
        this.waveState = 0;
        for (const o of this.fx) if (o?.active) { this.scene.tweens.killTweensOf(o); o.destroy(); }
        this.fx = [];
    }

    drawWaveTelegraph(x) {
        const ring = this.scene.add.circle(x, this.y, 60).setStrokeStyle(5, 0xff8a3d, 1).setDepth(862);
        ring.isFilled = false;
        this.scene.tweens.add({ targets: ring, scale: 1.8, alpha: 0.2, duration: 380, repeat: -1 });
        const floor = this.scene.add.rectangle(x, this.groundTop - 4, 120, 8, 0xff8a3d, 0.95).setDepth(846);
        const arrows = this.scene.add.graphics().setDepth(846);
        arrows.fillStyle(0xff8a3d, 0.9);
        for (const d of [-1, 1]) {
            for (let k = 1; k <= 3; k++) {
                const ax = x + d * (60 + k * 40);
                arrows.fillTriangle(ax, this.groundTop - 14, ax - d * 14, this.groundTop - 22, ax - d * 14, this.groundTop - 6);
            }
        }
        this.scene.tweens.add({ targets: [floor, arrows], alpha: 0.25, duration: 130, yoyo: true, repeat: -1 });
        const fx = [ring, floor, arrows];
        this.fx.push(...fx);
        return fx;
    }

    launchFronts(x, speed) {
        for (const dir of [-1, 1]) {
            const g = this.scene.add.graphics().setDepth(846);
            g.fillStyle(0xff8a3d, 0.95);
            g.fillTriangle(-12, 0, 12, 0, dir * 4, -Boss6.WAVE_H);
            g.fillStyle(0xfff1c1, 1);
            g.fillTriangle(-5, 0, 5, 0, dir * 2, -Boss6.WAVE_H + 8);
            g.setPosition(x, this.groundTop);
            this.fronts.push({ g, x, dir, speed, hit: false });
            this.stats.fronts++;
        }
        this.scene.cameras.main.shake(90, 0.003);
    }

    tickFronts(delta) {
        if (!this.fronts.length) return;
        const p = this.player;
        for (const f of this.fronts) {
            f.x += f.dir * f.speed * delta / 1000;
            f.g.setPosition(f.x, this.groundTop);
            if (f.x < this.arenaLeft + 32 || f.x > this.arenaRight - 32) { f.dead = true; continue; }
            if (f.hit || !p?.body || p.alive === false) continue;
            const b = p.body;
            if (b.bottom > this.groundTop - Boss6.WAVE_H + 4 && b.right > f.x - 12 && b.left < f.x + 12) {
                f.hit = true;
                if (p.TakeDamage(f.dir * 300, -520, 4, 400) !== false) {
                    this.stats.waveHits++;
                    this.note('waveHit');
                }
            }
        }
        for (const f of this.fronts) if (f.dead) f.g.destroy();
        this.fronts = this.fronts.filter((f) => !f.dead);
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.vulnerable;
        if (!open) { this.clink(); return false; }
        return super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
    }

    clink() {
        const now = this.scene?.time?.now ?? 0;
        if (now - (this._lastClink ?? -1e9) < 250) return;
        this._lastClink = now;
        this.stats.clinks++;
        if (this.shield?.active) {
            this.scene.tweens.add({ targets: this.shield, alpha: { from: 1, to: 0.6 }, duration: 90, yoyo: true });
        }
    }

    applyDamage(x, y, damage = 1) {
        return super.applyDamage(x, y, damage, 0);
    }

    // No contact damage: it only comes within reach while sinking
    // into / rising out of its vulnerable window, right over a player
    // who earned that window. Shockwaves are its only attack.
    playerCollide() { }

    // ---------- multiplayer ----------

    netConstructs() {
        const next = this.sequence[this.step];
        return this.nodes.map((n) => [n.x, n.y, 32 * (n.slot + 1),
            n.lit ? 1 : (!this.vulnerable && n.i === next ? 2 : 0)]);
    }

    netSurge() { return this.waveState; }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        if (!this.nodes.length) this.buildRitual();
        let nextI = -1;
        for (const c of list.slice(0, 4)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [x, y, code, state] = c;
            if (![x, y, code].every(Number.isFinite)) continue;
            const n = this.nodes.find((q) => Math.abs(q.x - x) < 4 && Math.abs(q.y - y) < 4);
            if (!n) continue;
            const slot = Math.round(code / 32) - 1;
            if (slot >= 0 && slot < 4) n.slot = slot;
            n.lit = state === 1;
            if (state === 2) nextI = n.i;
        }
        // Rebuild a sequence view so drawNodes can pulse the next node.
        this.sequence = [...this.nodes].sort((a, b) => a.slot - b.slot).map((n) => n.i);
        this.step = nextI >= 0 ? this.sequence.indexOf(nextI) : 4;
        this.drawNodes();
    }

    syncRemoteSurge(state) {
        if (!this.isRemote || ![0, 1, 2].includes(state) || state === this.remoteWaveState) return;
        const prev = this.remoteWaveState;
        this.remoteWaveState = state;
        if (state === 1) {
            for (const o of this.fx) if (o?.active) { this.scene.tweens.killTweensOf(o); o.destroy(); }
            this.fx = [];
            this.drawWaveTelegraph(this.x);
        } else {
            for (const o of this.fx) if (o?.active) { this.scene.tweens.killTweensOf(o); o.destroy(); }
            this.fx = [];
        }
        if (state === 2 && prev !== 2) this.launchFronts(this.x, this.waveSpeed());
        this.restoreTint();
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        this.cancelWave();
        this.remoteWaveState = 0;
        if (!remote && this.introShown) {
            this.awake = true;
            this.vulnerable = this.shieldDown;
            if (this.vulnerable) this.vulnEnd = (this.scene?.time?.now ?? 0) + 2500;
            this.nextWave = (this.scene?.time?.now ?? 0) + 2000;
        }
    }

    // ---------- cleanup ----------

    clearConstructs(instant = false) {
        this.cancelWave();
        for (const f of this.fronts ?? []) f.g?.destroy();
        this.fronts = [];
        for (const n of this.nodes ?? []) { n.gfx?.destroy(); n.label?.destroy(); }
        this.nodes = [];
        for (const l of this.ledges ?? []) {
            if (!l?.active) continue;
            this.scene?.tweens?.killTweensOf(l);
            if (instant || !l.scene) { l.destroy(); continue; }
            if (l.body) l.body.enable = false;
            l.scene.tweens.add({ targets: l, scaleX: 0.02, alpha: 0, duration: 260, onComplete: () => l.destroy() });
        }
        this.ledges = [];
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.vulnerable = false;
        this.clearConstructs(false);
        this.payBossBounty(player ?? this.scene.player, 'boss6RewardPaid', 400);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss6(this.homeX, this.homeY));
        this.emit('die', player);
        this.deactivate();
    }

    deactivate() {
        this.gen++;
        this.barVisible = false;
        this.vulnerable = false;
        this.clearConstructs(!this.scene?.sys?.isActive());
        if (this.shield?.active) { this.scene?.tweens?.killTweensOf(this.shield); this.shield.setVisible(false).setActive(false); }
        this.scene?.player?.playerUI?.hideBossBar(this);
        super.deactivate();
    }
}
