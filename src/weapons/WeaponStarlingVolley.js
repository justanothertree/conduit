import GameManager from '../things/GameManager.js';
import WeaponBase from './_weaponbase.js';
import { ensureWeaponTextures } from './weaponTextures.js';
import { hasLineOfSight, spawnHitSpark }
    from '../things/combatFeel.js';
import { playSound } from '../things/soundUtils.js';

// Starling Volley — hold-to-lock, release-to-fire
// (Milestone C). HOLD the slot: lock marks paint onto
// enemies one per 190ms (nearest visible unmarked first,
// stacking onto one target when it is alone — that is the
// boss read); RELEASE and a homing shard flies to every
// mark. The verb is COMMITMENT: you stand exposed painting
// the volley, choose when it is enough, and the payoff
// arrives all at once. Distinct from the Prism Lance (one
// charged beam down a line), Dark Orb (one guided body) and
// Shurikan (instant chain): damage is spread by the marks
// YOU chose to wait for, and moving/releasing early is the
// skill.
//
// WALL / LOS RULE (documented, provisional numbers): a mark
// only paints with line of sight from the player (solid
// walls protect, energy slabs do not block), marks are
// drawn on their targets the whole hold with a lock counter
// over the player, and a shard whose flight line crosses a
// solid wall fizzles visibly instead of homing through
// cover. A mark whose target dies or breaks LOS before
// release is dropped at release (no shard wasted on a
// corpse, no homing through walls to a hidden target).
//
// Proc honesty (scatter precedent): only the FIRST shard to
// land carries the direct 'starlingvolley' source; the rest
// are 'starlingtick' (loadoutSynergy NON_TRIGGER_SOURCES),
// so one volley cannot arm count relics once per shard.
//
// Touch aim: hold the attack button — auto-aim paints the
// nearest visible enemies, release fires. Desktop: marks
// prefer enemies near the cursor. Nothing here touches
// player movement/physics: no slow while painting, no
// recoil on release.
//
// Provisional numbers: up to 4 marks, one per 190ms, 440px
// lock range, 6 damage per shard, 1100ms post-volley lock.
export const STARLING = {
    damage: 6,           // provisional per shard
    maxLocks: 4,         // provisional
    lockEveryMs: 190,    // provisional
    lockRange: 440,      // provisional px
    shardSpeed: 620,     // provisional px/s
    shardLifeMs: 1600,   // provisional
    cooldownMs: 1100,    // provisional
    emptyLockMs: 250,    // provisional, released with no marks
};

export default class WeaponStarlingVolley extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, STARLING.damage);
        ensureWeaponTextures(scene);
        this.name = 'starlingvolley';
        this.baseCooldown = STARLING.cooldownMs;
        this.spamAdd = 0;
        this.knockStrength = 200;
        this.throwSoundId = 'energysound';
        this.hitSoundId = 'clinksound2';
        this.painting = false;
        this.marks = [];      // enemy refs, may repeat (stack)
        this.shards = [];     // live homing shards
        this._pointer = null;
        this._nextLockAt = 0;
        this._lastEmit = 0;
        this._volleyDirectSpent = false;
        this.locksPainted = 0; // read by smoke/mp tests
        this.setStats();
    }

    setStats() {
        const u = GameManager.upgrades ?? {};
        // A: a fifth mark. B: heavier shards, slower paint.
        // C: shards burst for small splash on landing.
        this.maxLocks = u.starlingUpgradeA
            ? STARLING.maxLocks + 1 : STARLING.maxLocks;
        this.shardDamage = STARLING.damage
            + (u.starlingUpgradeB ? 2 : 0);
        this.lockEveryMs = u.starlingUpgradeB
            ? 240 : STARLING.lockEveryMs;
        this.splash = !!u.starlingUpgradeC;
    }

    fire(pointer) {
        this._pointer = pointer;
        if (this.painting) return;
        if (!this.canFire()) return;
        this.painting = true;
        this.marks = [];
        this._nextLockAt = 0; // first mark paints immediately
        // A stun mid-paint drops the marks (prism precedent):
        // no painting from a stunned player.
        this.player.off('playerstunned', this._stunReleaseHandler);
        this._stunReleaseHandler = () => this._cancelPaint();
        this.player.on('playerstunned', this._stunReleaseHandler);
        this._paintTick();
    }

    release() {
        if (!this.painting) return;
        this.painting = false;
        const now = this.scene.time.now;
        // Drop dead / hidden marks at release (see header).
        const live = this.marks.filter((t) => t && !t.dead
            && t.active && hasLineOfSight(this.scene,
                this.player.x, this.player.y - 10, t.x, t.y));
        this.marks = [];
        this._gfx?.clear();
        if (!live.length) {
            this._lock(STARLING.emptyLockMs);
            return;
        }
        this._volleyDirectSpent = false;
        const from = { x: this.player.x, y: this.player.y - 24 };
        const volley = [];
        live.forEach((t, i) => {
            // Fan the launch angles so stacked shards read as
            // a flock converging, not one thick shard.
            const base = Math.atan2(t.y - from.y, t.x - from.x);
            const spread = (i - (live.length - 1) / 2) * 0.55;
            this.shards.push({
                x: from.x, y: from.y,
                vx: Math.cos(base + spread)
                    * STARLING.shardSpeed * 0.55,
                vy: Math.sin(base + spread)
                    * STARLING.shardSpeed * 0.55,
                target: t, bornAt: now,
            });
            volley.push({ from: { x: Math.round(from.x),
                y: Math.round(from.y) },
                to: { x: Math.round(t.x),
                    y: Math.round(t.y) } });
        });
        playSound(this.scene, 'energysound',
            { volume: 0.35, detune: 500 });
        this.emitAttack('starlingVolley',
            { shards: volley }, true);
        this._lock(STARLING.cooldownMs);
    }

    _cancelPaint() {
        if (!this.painting) return;
        this.painting = false;
        this.marks = [];
        this._gfx?.clear();
        this._lock(STARLING.emptyLockMs);
    }

    _lock(ms) {
        this.cooldown = true;
        this.cd = ms * this.shardCooldownMult();
        this.cooldownStartTime = this.scene.time.now;
        this.scene.time.removeEvent(this.cooldownTimer);
        this.cooldownTimer = this.scene.time.delayedCall(
            this.cd, () => { this.cooldown = false; });
    }

    update(delta) {
        super.update(delta);
        const dt = Math.max(0, Math.min(100, delta ?? 16));
        if (this.painting) {
            this.cdProgress = this.marks.length / this.maxLocks;
            if (this.scene.time.now >= this._nextLockAt
                && this.marks.length < this.maxLocks) {
                this._nextLockAt = this.scene.time.now
                    + this.lockEveryMs;
                this._paintTick();
            }
            this._drawMarks();
            this._emitMarks(false);
        }
        if (this.shards.length) this._flyShards(dt);
    }

    _candidates() {
        const px = this.player.x, py = this.player.y - 10;
        const cursor = this._pointer
            ? this.calculateShot(this._pointer, 1).cursorPos
            : { x: px + 200, y: py };
        const out = [];
        for (const { group, zap }
            of this.scene.attackableGroups ?? []) {
            if (!zap) continue;
            for (const t of group.getChildren()) {
                if (t.dead || !t.active) continue;
                const d = Math.hypot(t.x - px, t.y - py);
                if (d > STARLING.lockRange) continue;
                if (!hasLineOfSight(this.scene, px, py, t.x, t.y)) {
                    continue;
                }
                // Cursor proximity breaks ties on desktop;
                // touch auto-aim puts the cursor on the
                // nearest enemy, so this stays nearest-first.
                const score = d
                    + Math.hypot(t.x - cursor.x, t.y - cursor.y)
                        * 0.35;
                out.push({ t, d, score });
            }
        }
        out.sort((a, b) => a.score - b.score);
        return out;
    }

    _paintTick() {
        if (this.marks.length >= this.maxLocks) return;
        const cands = this._candidates();
        if (!cands.length) return;
        const unmarked = cands.find(
            ({ t }) => !this.marks.includes(t));
        const pick = (unmarked ?? cands[0]).t;
        this.marks.push(pick);
        this.locksPainted++;
        playSound(this.scene, 'clinksound2',
            { volume: 0.2, detune: 600 + this.marks.length * 120 });
        this._emitMarks(true);
    }

    _emitMarks(force) {
        const now = this.scene.time.now;
        if (!force && now - this._lastEmit < 100) return;
        this._lastEmit = now;
        this.emitAttack('starlingLock', {
            marks: this.marks
                .filter((t) => t && !t.dead && t.active)
                .map((t) => ({ x: Math.round(t.x),
                    y: Math.round(t.y) })),
        });
    }

    _flyShards(dt) {
        const now = this.scene.time.now;
        const dmg = this.shardDamage * this.damageScaling()
            * this.shardDamageMult();
        this.shards = this.shards.filter((s) => {
            const t = s.target;
            if (!t || t.dead || !t.active
                || now - s.bornAt > STARLING.shardLifeMs) {
                spawnHitSpark(this.scene, s.x, s.y, 0xa5b4fc);
                return false;
            }
            const dx = t.x - s.x, dy = t.y - s.y;
            const dist = Math.hypot(dx, dy) || 1;
            // Steer toward the mark, capped turn so the flock
            // curves instead of snapping.
            const want = Math.atan2(dy, dx);
            const have = Math.atan2(s.vy, s.vx);
            let turn = want - have;
            while (turn > Math.PI) turn -= Math.PI * 2;
            while (turn < -Math.PI) turn += Math.PI * 2;
            const maxTurn = 7.5 * dt / 1000;
            const ang = have + Math.max(-maxTurn,
                Math.min(maxTurn, turn));
            const speed = STARLING.shardSpeed;
            const nx = s.x + Math.cos(ang) * speed * dt / 1000;
            const ny = s.y + Math.sin(ang) * speed * dt / 1000;
            // Wall fizzle: never home through solid cover.
            if (!hasLineOfSight(this.scene, s.x, s.y, nx, ny)) {
                spawnHitSpark(this.scene, nx, ny, 0xa5b4fc, true);
                return false;
            }
            s.x = nx; s.y = ny;
            s.vx = Math.cos(ang) * speed;
            s.vy = Math.sin(ang) * speed;
            if (dist < 34) {
                const direct = !this._volleyDirectSpent;
                this._volleyDirectSpent = true;
                const len = dist || 1;
                if (t.TakeDamage(
                    dx / len * this.knockStrength,
                    dy / len * this.knockStrength - 60,
                    dmg, 160, true, true,
                    direct ? 'starlingvolley' : 'starlingtick')) {
                    spawnHitSpark(this.scene, t.x, t.y, 0xa5b4fc);
                    playSound(this.scene, this.hitSoundId,
                        { volume: 0.2, detune: 800 });
                }
                if (this.splash) this._splash(t, dmg);
                return false;
            }
            return true;
        });
        this._drawShards();
    }

    _splash(centre, dmg) {
        for (const { group, zap }
            of this.scene.attackableGroups ?? []) {
            if (!zap) continue;
            for (const t of group.getChildren()) {
                if (t === centre || t.dead || !t.active) continue;
                if (Math.hypot(t.x - centre.x, t.y - centre.y)
                    > 70) continue;
                if (!hasLineOfSight(this.scene,
                    centre.x, centre.y, t.x, t.y)) continue;
                t.TakeDamage((t.x - centre.x) * 2, -80,
                    dmg / 3, 120, true, true, 'starlingtick');
            }
        }
    }

    _drawMarks() {
        const g = this._gfx ??= this.scene.add.graphics()
            .setDepth(856);
        const now = this.scene.time.now;
        g.clear();
        const counts = new Map();
        for (const t of this.marks) {
            counts.set(t, (counts.get(t) ?? 0) + 1);
        }
        for (const [t, n] of counts) {
            if (!t || t.dead || !t.active) continue;
            const pulse = 30 + Math.sin(now / 90) * 4;
            g.lineStyle(3, 0xa5b4fc, 0.95);
            g.strokeCircle(t.x, t.y, pulse);
            g.lineStyle(2, 0xffffff, 0.9);
            for (let i = 0; i < n; i++) {
                const a = -Math.PI / 2 + i * (Math.PI * 2
                    / Math.max(1, this.maxLocks));
                g.fillStyle(0xa5b4fc, 1);
                g.fillCircle(t.x + Math.cos(a) * pulse,
                    t.y + Math.sin(a) * pulse, 5);
            }
            g.lineStyle(1, 0xa5b4fc, 0.35);
            g.lineBetween(this.player.x, this.player.y - 24,
                t.x, t.y);
        }
        // Lock counter pips over the player: eyes-up read of
        // how much volley is painted.
        for (let i = 0; i < this.maxLocks; i++) {
            const x = this.player.x
                + (i - (this.maxLocks - 1) / 2) * 18;
            g.fillStyle(i < this.marks.length
                ? 0xa5b4fc : 0x334155, 1);
            g.fillCircle(x, this.player.y - 78, 6);
        }
    }

    _drawShards() {
        const g = this._gfx ??= this.scene.add.graphics()
            .setDepth(856);
        if (!this.painting) g.clear();
        for (const s of this.shards) {
            const a = Math.atan2(s.vy, s.vx);
            g.fillStyle(0xa5b4fc, 0.35);
            g.fillCircle(s.x, s.y, 13);
            g.fillStyle(0xe0e7ff, 1);
            g.fillTriangle(
                s.x + Math.cos(a) * 16, s.y + Math.sin(a) * 16,
                s.x + Math.cos(a + 2.5) * 10,
                s.y + Math.sin(a + 2.5) * 10,
                s.x + Math.cos(a - 2.5) * 10,
                s.y + Math.sin(a - 2.5) * 10);
        }
    }

    unequip() {
        this._cancelPaint();
        this.shards = [];
        this.destroy();
    }

    destroy() {
        this.painting = false;
        this.marks = [];
        this.shards = [];
        this._gfx?.destroy();
        this._gfx = null;
        super.destroy();
    }
}
