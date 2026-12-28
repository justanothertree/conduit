import { playHitSound, playSound } from "../things/soundUtils.js";
import { hasLineOfSight, spawnHitSpark } from "../things/combatFeel.js";

// Snare Bloom construct (Milestone 2): a planted seed that
// arms, waits, and blooms when an enemy walks into it. The
// verb is territory: pre-place up to 3 snares on the ground
// the fight is about to cross (boss charge lanes, add spawn
// doors, your own retreat path), then fight with the other
// slot while the garden works. Distinct from the Voltaic
// Coil (anchor rides an enemy) and the Echo Mortar (lobbed,
// detonates on a fuse): the snare is placed at a point, on
// your timing, and the ENEMY pulls the trigger.
//
// WALL / LOS RULE (documented, provisional numbers): planting
// is LOS-gated — the seed lands at the aim point clamped to
// 340px, truncated at the first solid wall, so you cannot
// plant through cover. The bloom itself is LOS-gated from
// the seed (cover between seed and enemy protects), the
// opposite of the mortar's behind-cover ring. Energy slabs
// block neither. The trigger ring is drawn the whole time
// (nothing blocking is invisible), arming blinks, and the
// bloom telegraphs its full radius for 350ms before damage
// so anything that can move can step out.
//
// Provisional numbers: 500ms arm, 95px trigger radius, 350ms
// bloom telegraph, 125px bloom radius, 9 bloom damage, 12s
// lifetime, max 3 live snares per weapon (oldest expires).
export const SNARE = {
    damage: 9,           // provisional
    plantRange: 340,     // provisional px
    armMs: 500,          // provisional telegraph
    triggerRadius: 95,   // provisional px
    telegraphMs: 350,    // provisional
    radius: 125,         // provisional px
    lifeMs: 12000,       // provisional
    maxSnares: 3,        // provisional
};

let nextSnareId = 1;

function registry(scene) {
    if (!scene._snareBlooms) {
        scene._snareBlooms = new Map();
        scene.events.once('shutdown', () => {
            // Remove every snare's update listener + gfx
            // (Milestone A fix 5): clearing only the map left
            // ticks registered on the rebuilt scene, drawing
            // into destroyed graphics forever.
            for (const s of scene._snareBlooms?.values() ?? []) {
                if (s.tick) scene.events.off('update', s.tick);
                s.gfx?.destroy();
            }
            scene._snareBlooms?.clear();
            scene._snareBlooms = null;
        });
    }
    return scene._snareBlooms;
}

function drawSnare(s) {
    const scene = s.scene;
    const now = scene.time.now;
    const g = s.gfx;
    if (!g?.active) return;
    g.clear();
    const armed = now >= s.armedAt;
    const telegraphing = s.bloomAt !== null;
    // Trigger ring: always visible once planted.
    const pulse = 0.35 + 0.2 * Math.sin(now / 220);
    g.lineStyle(2, 0x84cc16, armed ? pulse + 0.25 : 0.3);
    g.strokeCircle(s.x, s.y, s.triggerRadius);
    if (telegraphing) {
        // Full bloom radius, blinking hard: step out now.
        const blink = Math.floor(now / 70) % 2 === 0;
        g.lineStyle(4, blink ? 0xffffff : 0x84cc16, 0.95);
        g.strokeCircle(s.x, s.y, s.radius);
        g.fillStyle(0x84cc16, blink ? 0.22 : 0.1);
        g.fillCircle(s.x, s.y, s.radius);
    }
    // Seed bud: closed while arming, open flower once armed.
    g.fillStyle(0x365314, 1);
    g.fillCircle(s.x, s.y, 11);
    if (armed) {
        g.fillStyle(0xec4899, 1);
        for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 2 + now / 900;
            g.fillCircle(s.x + Math.cos(a) * 10,
                s.y + Math.sin(a) * 10, 6);
        }
    }
    g.fillStyle(0xfde68a, 1);
    g.fillCircle(s.x, s.y, 4);
    // Lifetime arc so expiry never surprises.
    const frac = Math.max(0, (s.expiresAt - now) / SNARE.lifeMs);
    g.lineStyle(3, 0x84cc16, 0.8);
    g.beginPath();
    g.arc(s.x, s.y, 17, -Math.PI / 2,
        -Math.PI / 2 + frac * Math.PI * 2);
    g.strokePath();
}

function removeSnare(s, reason, { packet = true } = {}) {
    const scene = s.scene;
    const reg = scene._snareBlooms;
    const present = !!reg?.has(s.id);
    if (present) reg.delete(s.id);
    // Idempotent: always detach the tick/gfx, even if the
    // registry was already torn down (shutdown race).
    if (s.tick) scene.events.off('update', s.tick);
    s.gfx?.destroy();
    if (!present) return;
    if (packet) {
        s.weapon?.emitAttack?.('snarebloomExpire',
            { snareId: s.id, reason }, true);
    }
}

function bloom(s) {
    const scene = s.scene;
    const scale = s.weapon?.damageScaling?.() ?? 1;
    const shardMult = s.weapon?.shardDamageMult?.() ?? 1;
    const dmg = s.damage * scale * shardMult;
    // Expanding ring visual (owner + guests via packet).
    const g = scene.add.graphics().setDepth(856);
    const obj = { r: 0 };
    scene.tweens.add({
        targets: obj, r: s.radius, duration: 260,
        ease: 'Cubic.easeOut',
        onUpdate: () => {
            g.clear();
            g.lineStyle(6, 0xec4899, 0.9);
            g.strokeCircle(s.x, s.y, Math.max(1, obj.r));
            g.fillStyle(0x84cc16, 0.14);
            g.fillCircle(s.x, s.y, Math.max(1, obj.r));
        },
        onComplete: () => g.destroy(),
    });
    s.weapon?.emitAttack?.('snarebloomBloom',
        { snareId: s.id, x: s.x, y: s.y, radius: s.radius }, true);
    playSound(scene, 'energysound', { volume: 0.35, detune: 900 });
    for (const { group, zap } of scene.attackableGroups ?? []) {
        if (!zap) continue;
        for (const target of group.getChildren()) {
            if (target.dead || !target.active) continue;
            const d = Math.hypot(target.x - s.x, target.y - s.y);
            if (d > s.radius + 20) continue;
            // LOS-gated bloom: cover protects (see header).
            if (!hasLineOfSight(scene, s.x, s.y,
                target.x, target.y)) continue;
            if (target.TakeDamage((target.x - s.x) * 2, -140,
                dmg, 350, true, true, 'snarebloom')) {
                playHitSound(scene, 'clinksound', { detune: 600 });
                spawnHitSpark(scene, target.x, target.y, 0xec4899);
            }
        }
    }
    removeSnare(s, 'bloom', { packet: false });
}

// Plant a snare at (x, y). opts: { damage, radius,
// triggerRadius, maxSnares } from weapon upgrades.
export function plantSnare(scene, weapon, x, y, opts = {}) {
    if (!scene?.add) return null;
    const reg = registry(scene);
    const mine = [...reg.values()].filter((s) => s.weapon === weapon);
    const max = opts.maxSnares ?? SNARE.maxSnares;
    while (mine.length >= max) {
        removeSnare(mine.shift(), 'replaced');
    }
    const now = scene.time.now;
    const s = {
        id: nextSnareId++,
        scene, weapon, x, y,
        damage: opts.damage ?? SNARE.damage,
        radius: opts.radius ?? SNARE.radius,
        triggerRadius: opts.triggerRadius ?? SNARE.triggerRadius,
        armedAt: now + SNARE.armMs,
        expiresAt: now + SNARE.lifeMs,
        bloomAt: null,
        gfx: scene.add.graphics().setDepth(854),
        tick: null,
    };
    s.tick = () => {
        if (!scene.sys?.isActive()) return;
        const t = scene.time.now;
        if (t >= s.expiresAt) {
            removeSnare(s, 'expired');
            return;
        }
        if (s.bloomAt !== null) {
            if (t >= s.bloomAt) bloom(s);
            else drawSnare(s);
            return;
        }
        if (t >= s.armedAt) {
            for (const { group, zap }
                of scene.attackableGroups ?? []) {
                if (!zap) continue;
                for (const target of group.getChildren()) {
                    if (target.dead || !target.active) continue;
                    if (Math.hypot(target.x - s.x,
                        target.y - s.y) <= s.triggerRadius) {
                        s.bloomAt = t + SNARE.telegraphMs;
                        playSound(scene, 'clinksound',
                            { volume: 0.3, detune: 1200 });
                        break;
                    }
                }
                if (s.bloomAt !== null) break;
            }
        }
        drawSnare(s);
    };
    reg.set(s.id, s);
    scene.events.on('update', s.tick);
    drawSnare(s);
    weapon?.emitAttack?.('snarebloom', {
        snareId: s.id, x, y, radius: s.radius,
        triggerRadius: s.triggerRadius,
    }, true);
    return s;
}

// Unequip / destroy: live snares expire with packets instead
// of ticking under a weapon nobody holds (coil precedent).
export function clearSnaresFor(scene, weapon) {
    const reg = scene?._snareBlooms;
    if (!reg) return;
    for (const s of [...reg.values()]) {
        if (s.weapon === weapon) removeSnare(s, 'unequip');
    }
}

export function snareCount(scene) {
    return scene?._snareBlooms?.size ?? 0;
}
