import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";
import * as K from "./_bossKit.js";

// THE RESHUFFLER — the arena rebuilds itself (Yalo, 2026-12-07).
//
// A small floating builder, shielded high over the room. It keeps ONE
// open route: three thin solid slabs (112px, then 96px a step, 64px
// gaps — a plain 144px jump makes every step; you can walk under the
// first one) to a glowing LINK PAD 304px up. Stand
// on the pad and you are LINKED: its shield drops and it is dragged
// down beside the pad for 3.0 / 2.6 / 2.2s — the hit window.
// Then it RESHUFFLES the arena in real time:
//  1. a new route + pad appear as ghost outlines elsewhere (1.2s),
//     while the current pad flashes red "SEALING";
//  2. the current route dissolves and its ENTRY IS SEALED — a 64px
//     seal block lands where its first step was;
//  3. the new route turns solid and its pad goes live.
// It also reshuffles on a timer (14 / 12 / 9s) if nobody links, so the
// room never stalls. Between links it rains DEBRIS: 1-2 columns, each
// marked on the floor and ceiling for 0.9s before it falls (3 dmg).
// A column is aimed at you only while you stand on the floor (climb!);
// otherwise columns fall 150px+ away. No debris while you are linked.
//
// Never a trap, never unwinnable:
//  * every block is built ghost-first and only turns solid once no
//    player overlaps it (ghost until clear);
//  * the floor is never covered — routes are free-standing slabs and
//    the seal block is 64px tall (jumpable), so the room is never cut
//    in two;
//  * every route template is three steps (112/96/96px, 64px gaps) up
//    to the pad, a new route never overlaps the one being sealed, and the
//    timer reshuffle means a stuck route is replaced anyway;
//  * the boss floats through its own blocks (walls=false group), they
//    only block players — Evan's "walls block the player, not the boss".
//
// HP 320. Body: 54x54 in a 160x160 frame, floats, no tile collision, clamped.
//
// Multiplayer: host-authoritative. constructs rows [centreX, topY, w,
// state]: route slab 0 ghost / 1 solid; seal 2 ghost / 3 solid; pad
// 4 live / 5 sealing / 6 ghost (next); debris column 7 telegraph /
// 8 falling. Non-hosts rebuild the same solid blocks and judge their
// own player (debris). Linked rides shieldDown; the link itself is
// decided by the host (any live player on the pad).
export default class Boss13 extends BaseEnemy {
    static MAX_HEALTH = 320;
    static FRAME = 160;
    static BODY = 54;
    static COLOR = 0x2dd4bf;   // teal — arena walls, slabs
    static SEAL = 0xef4444;
    static PAD = 0xfacc15;
    static SLAB_W = 128;
    static SLAB_H = 16;
    static STEP_UP = 96;
    static FIRST_UP = 112;    // first step: 96px headroom under it, 32px under a full jump
    static STEP_DX = 192;     // slab width + 64px gap
    static SEAL_H = 64;
    static DEBRIS_W = 72;
    static REF_W = 1472;      // test-arena inner width the templates are laid out for

    static phaseFor(frac) { return frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3; }

    static ensureTextures(scene) {
        const F = Boss13.FRAME, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x134e4a, 1).fillRect(c - 22, c - 22, 44, 44);                    // cube core
            g.fillStyle(0x0f766e, 1).fillRect(c - 22, c - 22, 44, 10);
            g.fillStyle(open ? 0xfacc15 : 0x5eead4, 1).fillRect(c - 8, c - 8, 16, 16);    // eye
            g.lineStyle(3, 0x99f6e4, 1);
            for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.strokeRect(c + dx * 36 - 8, c + dy * 36 - 8, 16, 16); // orbiting bricks
            if (!open) g.lineStyle(2, 0x5eead4, 0.8).strokeCircle(c, c, 50);               // shield
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('reshufflerShield', false);
        make('reshufflerOpen', true);
    }

    constructor(scene, x, y, health = Boss13.MAX_HEALTH) {
        Boss13.ensureTextures(scene);
        super(scene, x, y, 'reshufflerShield', health);
        this.name = 'boss13';
        this.bossBarLabel = 'THE RESHUFFLER';
        this.arenaWallColor = Boss13.COLOR;
        this.damage = 0;
        this.knockPower = 200;
        this.phase = 1;
        this.gen = 0;
        this.mode = 'idle';   // idle | open | linked | shuffle | roar
        this.route = null;    // { tpl, slabs:[blk], pad:{...} }
        this.next = null;
        this.seal = null;
        this.debris = [];
        this.remoteBlocks = new Map();
        this.remotePads = [];
        this.shieldDown = false;
        this.awake = false;
        this.stats = { shuffles: 0, timedShuffles: 0, links: 0, debris: 0, hits: 0, guarded: 0, phaseChanges: 0, seals: 0 };
        this.log = [];
    }

    activate(x, y, health = Boss13.MAX_HEALTH, rematch = false) {
        super.activate(x, y, health);
        this.setHomePosition(x, y);
        this.setDepth(860);
        this.setTexture('reshufflerShield');
        this.body.setAllowGravity(false);
        this.body.setSize(Boss13.BODY, Boss13.BODY);
        this.body.setOffset((Boss13.FRAME - Boss13.BODY) / 2, (Boss13.FRAME - Boss13.BODY) / 2);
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
        this.setVelocity(0, 0);
        this.restoreTint();
        return true;
    }

    note(ev, extra) { K.note(this, ev, extra); }

    // ---------- route templates ----------
    // Three slabs each, stepping 96px up and 192px across. Laid out in
    // a 1472px-wide room and scaled to the real one.
    static TEMPLATES = {
        A: { x0: 64, dirs: [1, 1] },          // left stairs  (64..576)
        B: { x0: 1280, dirs: [-1, -1] },      // right stairs (896..1408)
        C: { x0: 592, dirs: [1, -1] },        // centre zigzag (592..912)
        D: { x0: 752, dirs: [-1, 1] },        // centre zigzag mirrored (560..880)
    };
    static NEXT = { A: ['B', 'C'], B: ['A', 'D'], C: ['A'], D: ['B'] };

    routeRects(tpl) {
        const t = Boss13.TEMPLATES[tpl];
        const W = this.arenaRight - this.arenaLeft;
        const s = Math.min(1, W / Boss13.REF_W);
        const out = [];
        let x = t.x0 * s;
        for (let i = 0; i < 3; i++) {
            const top = this.groundTop - Boss13.FIRST_UP - Boss13.STEP_UP * i;
            const lx = Phaser.Math.Clamp(this.arenaLeft + x, this.arenaLeft + 48, this.arenaRight - 48 - Boss13.SLAB_W);
            out.push({ x: Math.round(lx), y: Math.round(top), w: Boss13.SLAB_W, h: Boss13.SLAB_H });
            if (i < 2) x += t.dirs[i] * Boss13.STEP_DX * Math.max(0.75, s);
        }
        return out;
    }

    buildRoute(tpl, ghostOnly = false) {
        const rects = this.routeRects(tpl);
        const slabs = rects.map((r) => K.makeBlock(this, r.x, r.y, r.w, r.h, Boss13.COLOR, 'slab'));
        const top = rects[2];
        const pad = { x: top.x + 16, y: top.y - 6, w: top.w - 32, state: ghostOnly ? 'ghost' : 'live' };
        return { tpl, slabs, pad, rects };
    }

    // ---------- loop ----------

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.dead) return;
        const wasIntro = this.introShown;
        this.tryBossIntro('THE RESHUFFLER', 'STAND ON THE PAD. THE ROOM WILL CHANGE.', K.insideTrigger(this), K.introLockRects(this));
        if (!this.gfx?.active) this.gfx = this.scene.add.graphics().setDepth(847);
        if (this.isRemote) {
            this.syncRemotePhase(0.66, 0.33);
            this.updateBossBarVisibility();
            this.tickRemote();
            this.setTexture(this.shieldDown ? 'reshufflerOpen' : 'reshufflerShield');
            this.restoreTint();
            return;
        }
        if (!wasIntro && this.introShown) {
            this.awake = true;
            this.route = this.buildRoute('A');
            this.mode = 'open';
            this.openSince = this.scene.time.now;
            this.nextDebrisAt = this.scene.time.now + 2500;
            this.note('route', { tpl: 'A' });
        }
        if (this.awake) {
            this.tickBlocks();
            this.tickAI();
            this.tickDebris();
            K.clampToArena(this, 50);
        } else this.setVelocity(0, 0);
        this.shieldDown = this.mode === 'linked';
        this.drawFx();
        this.updateBossBarVisibility();
    }

    allBlocks() {
        const out = [];
        if (this.route) out.push(...this.route.slabs);
        if (this.next) out.push(...this.next.slabs);
        if (this.seal) out.push(this.seal);
        return out;
    }

    tickBlocks() {
        for (const b of this.allBlocks()) {
            if (b.state === 'ghost' && b.wantSolid) K.solidify(this, b);
        }
        // Current route is meant to be solid.
        if (this.route) for (const b of this.route.slabs) b.wantSolid = true;
        if (this.seal) this.seal.wantSolid = true;
    }

    restoreTint() {
        if (this.mode === 'roar') { this.setTint(0xffffff); return; }
        if (this.mode === 'linked' || (this.isRemote && this.shieldDown)) { this.setTint(0xfef08a); return; }
        if (this.phase === 1) { this.setTint(); return; }
        this.setTint(this.phase === 2 ? 0x5eead4 : 0x14b8a6);
    }

    locoAnims() { }

    perchY() { return Math.max(this.ceilingY + 110, this.groundTop - 480); }

    playerOnPad(pad) {
        if (!pad || pad.state !== 'live') return false;
        let on = false;
        this.forEachLivePlayer((p) => {
            const b = p.body;
            const feet = b ? b.bottom : p.y + 44;
            const cx = b ? (b.left + b.right) / 2 : p.x;
            if (cx > pad.x - 8 && cx < pad.x + pad.w + 8 && Math.abs(feet - (pad.y + 6)) <= 8) on = true;
        });
        return on;
    }

    shuffleEvery() { return (this.phase === 1 ? 14000 : this.phase === 2 ? 12000 : 9000) * this.rateMult; }

    tickAI() {
        const now = this.scene.time.now;
        const cx = (this.arenaLeft + this.arenaRight) / 2;
        if (this.mode === 'roar') {
            K.driftTo(this, cx, this.perchY(), 160);
            if (now > this.roarUntil) { this.mode = 'open'; this.openSince = now; this.restoreTint(); }
            return;
        }
        if (this.mode === 'open') {
            const p = this.nearestPlayer();
            const tx = p ? Phaser.Math.Clamp(cx + (cx - p.x) * 0.3, this.arenaLeft + 120, this.arenaRight - 120) : cx;
            K.driftTo(this, tx, this.perchY(), 140);
            const allSolid = this.route?.slabs.every((b) => b.state === 'solid');
            if (allSolid && this.playerOnPad(this.route.pad)) {
                this.mode = 'linked';
                this.modeUntil = now + (this.phase === 1 ? 3000 : this.phase === 2 ? 2600 : 2200);
                this.stats.links++;
                this.note('link', { tpl: this.route.tpl });
                this.setTexture('reshufflerOpen');
                this.restoreTint();
                K.floatText(this, 'LINKED — STRIKE', '#fef08a', -90);
                playSound(this.scene, 'energysound', { detune: 900, volume: 0.4 });
            } else if (now - this.openSince > this.shuffleEvery()) {
                this.stats.timedShuffles++;
                this.startShuffle(now, 'timer');
            }
            return;
        }
        if (this.mode === 'linked') {
            const pad = this.route.pad;
            const side = (pad.x + pad.w / 2) < cx ? 1 : -1;
            K.driftTo(this, pad.x + pad.w / 2 + side * 130, pad.y - 120, 520);
            if (now >= this.modeUntil) this.startShuffle(now, 'link');
            return;
        }
        if (this.mode === 'shuffle') {
            K.driftTo(this, cx, this.perchY(), 220);
            if (now >= this.modeUntil) this.finishShuffle(now);
            return;
        }
        this.setVelocity(0, 0);
    }

    startShuffle(now, why) {
        const opts = Boss13.NEXT[this.route.tpl];
        const tpl = opts[Math.floor(Math.random() * opts.length)];
        this.next = this.buildRoute(tpl, true);
        for (const b of this.next.slabs) b.wantSolid = false;
        this.route.pad.state = 'sealing';
        this.mode = 'shuffle';
        this.modeUntil = now + Math.max(1000, 1200 * this.rateMult);
        this.setTexture('reshufflerShield');
        this.restoreTint();
        this.note('shuffle', { from: this.route.tpl, to: tpl, why });
        playSound(this.scene, 'energysound', { detune: -700, volume: 0.45 });
    }

    finishShuffle(now) {
        // Seal the old entry: old route goes, a 64px seal block lands on
        // its first step's footprint.
        const first = this.route.rects[0];
        for (const b of this.route.slabs) K.removeBlock(b);
        if (this.seal) K.removeBlock(this.seal);
        this.seal = K.makeBlock(this, first.x, this.groundTop - Boss13.SEAL_H, first.w, Boss13.SEAL_H, Boss13.SEAL, 'seal');
        this.seal.wantSolid = true;
        this.stats.seals++;
        this.route = this.next;
        this.next = null;
        this.route.pad.state = 'live';
        for (const b of this.route.slabs) b.wantSolid = true;
        this.tickBlocks();
        this.stats.shuffles++;
        this.mode = 'open';
        this.openSince = now;
        this.note('route', { tpl: this.route.tpl });
        this.scene.cameras.main.shake(160, 0.004);
    }

    // ---------- debris ----------

    tickDebris() {
        const now = this.scene.time.now;
        if ((this.mode === 'open' || this.mode === 'shuffle') && now >= (this.nextDebrisAt ?? Infinity)) {
            const p = this.nearestPlayer();
            const n = this.phase === 1 ? 1 : 2;
            const xs = [];
            // Aimed at a player only while they are down on the floor —
            // climbing the route is the escape, never a punishment.
            // Otherwise the columns fall at least 150px away from them.
            const feet = p?.body ? p.body.bottom : (p ? p.y + 44 : 0);
            const onFloor = p && feet >= this.groundTop - 4;
            if (onFloor) xs.push(p.x);
            let guard = 0;
            while (xs.length < n && guard++ < 12) {
                const x = this.arenaLeft + 80 + Math.random() * (this.arenaRight - this.arenaLeft - 160);
                if (!p || Math.abs(x - p.x) > 150 + Boss13.DEBRIS_W / 2) xs.push(x);
            }
            for (const x of xs) {
                const cx = Phaser.Math.Clamp(x, this.arenaLeft + 60, this.arenaRight - 60);
                this.debris.push({ x: cx, liveAt: now + Math.max(750, 900 * this.rateMult), endAt: now + Math.max(750, 900 * this.rateMult) + 350, hit: false });
                this.stats.debris++;
            }
            this.nextDebrisAt = now + (this.phase === 1 ? 3000 : this.phase === 2 ? 2400 : 1900) * this.rateMult;
        }
        this.debris = this.debris.filter((d) => now < d.endAt);
        for (const d of this.debris) if (now >= d.liveAt) this.judgeDebris(d);
    }

    judgeDebris(d) {
        if (d.hit) return;
        const W = Boss13.DEBRIS_W;
        if (K.rectHitsPlayer(this.player, d.x - W / 2, this.ceilingY, d.x + W / 2, this.groundTop, 4)) {
            d.hit = true;
            K.hurt(this, 'debris', this.player.x >= d.x ? 1 : -1, 3, 500, -300);
        }
    }

    drawDebris(g, d, live) {
        const W = Boss13.DEBRIS_W;
        if (!live) {
            g.lineStyle(3, Boss13.SEAL, 0.9);
            g.strokeRect(d.x - W / 2, this.ceilingY, W, 18);
            g.strokeRect(d.x - W / 2, this.groundTop - 10, W, 10);
            for (let y = this.ceilingY + 40; y < this.groundTop - 20; y += 60) g.lineBetween(d.x, y, d.x, y + 24);
        } else {
            g.fillStyle(0x7f1d1d, 0.85).fillRect(d.x - W / 2, this.ceilingY, W, this.groundTop - this.ceilingY);
            g.fillStyle(0xfca5a5, 0.9);
            for (let y = this.ceilingY + 20; y < this.groundTop; y += 46) g.fillRect(d.x - 14, y, 28, 20);
        }
    }

    drawFx() {
        const g = this.gfx;
        if (!g) return;
        g.clear();
        const now = this.scene.time.now;
        const pads = this.isRemote ? this.remotePads : [this.route?.pad, this.next?.pad].filter(Boolean);
        for (const pad of pads) {
            const col = pad.state === 'live' ? Boss13.PAD : pad.state === 'sealing' ? Boss13.SEAL : Boss13.PAD;
            const a = pad.state === 'ghost' ? 0.35 : pad.state === 'sealing' ? (Math.floor(now / 120) % 2 ? 1 : 0.3) : 0.9;
            g.fillStyle(col, a).fillRect(pad.x, pad.y, pad.w, 6);
            if (pad.state === 'live') {
                const pulse = 0.25 + 0.25 * Math.sin(now / 160);
                g.fillStyle(col, pulse).fillTriangle(pad.x + pad.w / 2 - 14, pad.y - 40, pad.x + pad.w / 2 + 14, pad.y - 40, pad.x + pad.w / 2, pad.y - 18);
            }
        }
        if (this.mode === 'linked' || (this.isRemote && this.shieldDown)) {
            const pad = this.isRemote ? this.remotePads.find((p) => p.state === 'live') : this.route?.pad;
            if (pad) g.lineStyle(3, Boss13.PAD, 0.9).lineBetween(pad.x + pad.w / 2, pad.y, this.x, this.y);
        }
        for (const d of this.debris) this.drawDebris(g, d, now >= d.liveAt);
    }

    // ---------- damage ----------

    TakeDamage(x, y, damage = 1, stunDuration = 300, allowLifesteal = true, projectile = false, source = null) {
        const open = this.isRemote ? this.shieldDown : this.mode === 'linked';
        if (!open) { K.guardSpark(this, 0x99f6e4); return false; }
        const ok = super.TakeDamage(x, y, damage, stunDuration, allowLifesteal, projectile, source);
        if (ok && !this.isRemote && !this.dead) {
            const ph = Boss13.phaseFor(this.health / this.maxHealth);
            if (ph !== this.phase) {
                this.phase = ph;
                this.stats.phaseChanges++;
                this.note('phase', { phase: ph });
                // Phase change ends the link and reshuffles right away.
                this.startShuffle(this.scene.time.now, 'phase');
                this.scene.cameras.main.shake(200, 0.004);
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
        const row = (b, s0) => out.push([Math.round(b.bx + b.bw / 2), Math.round(b.by), Math.round(b.bw), b.state === 'solid' ? s0 + 1 : s0]);
        if (this.route) for (const b of this.route.slabs) if (b.active && b.state !== 'gone') row(b, 0);
        if (this.next) for (const b of this.next.slabs) if (b.active && b.state !== 'gone') row(b, 0);
        if (this.seal?.active && this.seal.state !== 'gone') row(this.seal, 2);
        for (const pad of [this.route?.pad, this.next?.pad]) {
            if (!pad) continue;
            out.push([Math.round(pad.x + pad.w / 2), Math.round(pad.y), Math.max(32, Math.round(pad.w)), pad.state === 'live' ? 4 : pad.state === 'sealing' ? 5 : 6]);
        }
        const now = this.scene.time.now;
        for (const d of this.debris) out.push([Math.round(d.x), Math.round(this.groundTop), Boss13.DEBRIS_W, now >= d.liveAt ? 8 : 7]);
        return out.slice(0, 12);
    }

    syncRemoteConstructs(list) {
        if (!this.isRemote || !Array.isArray(list)) return;
        const seen = new Set();
        this.remotePads = [];
        const debris = [];
        for (const c of list.slice(0, 12)) {
            if (!Array.isArray(c) || c.length !== 4) continue;
            const [x, y, w, s] = c;
            if (![x, y, w].every(Number.isFinite) || w < 32 || w > 640) continue;
            if (s >= 0 && s <= 3) {
                const seal = s >= 2;
                const key = `${x}|${y}|${w}|${seal ? 's' : 'b'}`;
                seen.add(key);
                let blk = this.remoteBlocks.get(key);
                if (!blk?.active) {
                    blk = K.makeBlock(this, x - w / 2, y, w, seal ? Boss13.SEAL_H : Boss13.SLAB_H, seal ? Boss13.SEAL : Boss13.COLOR, seal ? 'seal' : 'slab');
                    blk.remoteConstruct = true;
                    this.remoteBlocks.set(key, blk);
                }
                blk.wantSolid = s === 1 || s === 3;
            } else if (s >= 4 && s <= 6) {
                this.remotePads.push({ x: x - w / 2, y, w, state: s === 4 ? 'live' : s === 5 ? 'sealing' : 'ghost' });
            } else if (s === 7 || s === 8) {
                debris.push({ x, live: s === 8 });
            }
        }
        for (const [key, blk] of this.remoteBlocks) {
            if (!seen.has(key)) { K.removeBlock(blk); this.remoteBlocks.delete(key); }
        }
        const now = this.scene.time.now;
        this.debris = debris.map((d) => {
            const prev = this.debris.find((o) => o.x === d.x);
            return { x: d.x, liveAt: d.live ? (prev?.liveAt && prev.liveAt <= now ? prev.liveAt : now) : Infinity, endAt: Infinity, hit: prev?.hit ?? false };
        });
    }

    tickRemote() {
        for (const blk of this.remoteBlocks.values()) if (blk.state === 'ghost' && blk.wantSolid) K.solidify(this, blk);
        const now = this.scene.time.now;
        for (const d of this.debris) if (now >= d.liveAt) this.judgeDebris(d);
        this.drawFx();
    }

    setRemote(remote) {
        const was = this.isRemote;
        super.setRemote(remote);
        if (was === remote) return;
        const tpl = this.route?.tpl ?? 'A';
        this.clearConstructs();
        if (!remote && this.introShown) {
            this.awake = true;
            this.route = this.buildRoute(tpl);
            this.mode = 'open';
            this.openSince = this.scene?.time?.now ?? 0;
            this.nextDebrisAt = this.openSince + 2500;
        }
    }

    clearConstructs() {
        for (const b of this.allBlocks()) K.removeBlock(b, true);
        for (const b of this.remoteBlocks?.values() ?? []) K.removeBlock(b, true);
        this.remoteBlocks = new Map();
        this.remotePads = [];
        this.route = this.next = this.seal = null;
        this.debris = [];
        this.gfx?.destroy(); this.gfx = null;
    }

    die(player) {
        this.scene.player?.playerUI?.hideBossBar(this);
        this.barVisible = false;
        this.gen++;
        this.dead = true;
        this.clearConstructs();
        this.payBossBounty(player ?? this.scene.player, 'boss13RewardPaid', 500);
        this.armBossRematch(() => this.scene.spawnManager?.spawnBoss13(this.homeX, this.homeY));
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
