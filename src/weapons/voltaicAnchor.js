// voltaicAnchor.js — Voltaic Coil anchor registry (Pillar 2).
//
// A coil bolt that lands plants a lightning-rod anchor on the
// enemy it hit. While the anchor lives it arcs on a tick to the
// nearest other enemies, and any OTHER weapon striking the
// anchored enemy pulses extra shock through it (the coil's own
// bolts re-plant/refresh instead of pulsing, so the coil alone
// cannot self-trigger the pulse).
//
// WALL / LOS RULE (documented, provisional numbers): arcs and
// the pulse's side-arcs require clear line of sight from the
// ANCHOR to each side target (hasLineOfSight, combatFeel.js —
// the same rule as shurikan chain hops). Electricity does not
// cheat through solid tile walls; cover between the anchored
// enemy and its pack genuinely protects the pack. The pulse's
// damage to the anchored enemy itself needs no LOS check: the
// triggering hit already landed on it fairly. Energy slabs
// (walkableGroup) do not block arcs, matching every other shot.
//
// MP: the owner simulates its own anchor (owner-authoritative
// Wire field is anchorId, never id: the server stamps the
// sender's socket id as data.id on attackUpdate, and a payload
// id would overwrite it and drop the packet guest-side.
// damage, routed to the host on puppets like every weapon) and
// broadcasts plant / arc / pulse / expire as separate attack
// kinds so guests see the anchor marker, each arc, each pulse,
// and the expiry as distinct events (expiry split: guests also
// expire locally from the planted duration if the expire packet
// is lost). Arc/pulse damage is never lifesteal (chain-jump
// precedent) and carries source 'voltaicarc' so it cannot
// re-trigger pulses or synergy/relic procs.
import { hasLineOfSight, spawnHitSpark } from "../things/combatFeel.js";
import { playSound } from "../things/soundUtils.js";

export const COIL = {
    boltDamage: 4,       // provisional
    arcDamage: 2,        // provisional, per arc tick target
    pulseDamage: 3,      // provisional, to the anchored enemy
    pulseArcDamage: 2,   // provisional, pulse side-arcs
    anchorMs: 4000,      // provisional
    arcTickMs: 700,      // provisional
    arcRange: 220,       // provisional px from the anchor
    arcTargets: 2,       // provisional
    pulseIcdMs: 600,     // provisional, per anchor
};

let nextAnchorId = 1;

// Training dummy is local-only (Milestone A fix 7): anchors
// on it still plant/arc/pulse locally for DPS testing, but
// nothing about it goes on the wire — guests have their own
// dummy and must not see anchor/arc/pulse/expire packets
// for a target that does not exist in their scene sync.
export const isDummyTarget = (scene, e) => !!e
    && (e.name === 'trainingDummy' || e === scene?.trainingDummy);

function registry(scene) {
    if (!scene._voltaicAnchors) {
        scene._voltaicAnchors = new Map();
        const tick = () => tickAnchors(scene);
        scene.events.on('update', tick);
        scene.events.once('shutdown', () => {
            scene.events.off('update', tick);
            for (const a of scene._voltaicAnchors.values()) {
                a.gfx?.destroy();
            }
            scene._voltaicAnchors.clear();
            scene._voltaicAnchors = null;
        });
    }
    return scene._voltaicAnchors;
}

// Jagged lightning segment between two points on a Graphics.
// Shared by the owner's anchor fx and the guest ghost fx so both
// read identically.
export function drawArcLine(g, x0, y0, x1, y1, color = 0x67e8f9, width = 3) {
    const segs = 5;
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const px = -dy / len, py = dx / len;
    g.lineStyle(width, color, 0.9);
    g.beginPath();
    g.moveTo(x0, y0);
    for (let i = 1; i < segs; i++) {
        const t = i / segs;
        const off = (Math.random() * 2 - 1) * Math.min(14, len * 0.08);
        g.lineTo(x0 + dx * t + px * off, y0 + dy * t + py * off);
    }
    g.lineTo(x1, y1);
    g.strokePath();
    g.lineStyle(1.5, 0xffffff, 0.95);
    g.lineBetween(x0, y0, x1, y1);
}

function arcTargetsFor(scene, anchor) {
    const host = anchor.enemy;
    const found = [];
    for (const { group, zap } of scene.attackableGroups ?? []) {
        if (!zap) continue;
        for (const target of group.getChildren()) {
            if (target === host || target.dead || !target.active) continue;
            const d = Math.hypot(target.x - host.x, target.y - host.y);
            if (d > anchor.arcRange) continue;
            // LOS rule: no arcing through solid walls.
            if (!hasLineOfSight(scene, host.x, host.y, target.x, target.y)) {
                continue;
            }
            found.push({ target, d });
        }
    }
    found.sort((a, b) => a.d - b.d);
    return found.slice(0, anchor.arcTargets).map((f) => f.target);
}

function scaled(anchor, base) {
    // Live weapon scaling (money/shard/relic) like a projectile
    // hit, expressed relative to the bolt's base damage.
    const w = anchor.weapon;
    const mult = w && w.baseDamage
        ? w.damage() / w.baseDamage : 1;
    return base * mult;
}

function fireArcs(scene, anchor, baseDamage, kind) {
    const host = anchor.enemy;
    const targets = arcTargetsFor(scene, anchor);
    const points = [];
    for (const target of targets) {
        points.push({ x: Math.round(target.x), y: Math.round(target.y) });
        target.TakeDamage(0, 0, scaled(anchor, baseDamage), 120,
            false, true, 'voltaicarc');
        spawnHitSpark(scene, target.x, target.y, 0x67e8f9);
    }
    anchor.arcFx = targets.map((t) => ({ x: t.x, y: t.y }));
    anchor.arcFxUntil = scene.time.now + 160;
    if (targets.length) {
        playSound(scene, 'energysound', { volume: 0.22, detune: 900 });
    }
    if (!isDummyTarget(scene, host)
        && !targets.some((t) => isDummyTarget(scene, t))) {
        anchor.weapon?.emitAttack(kind, {
            anchorId: anchor.id,
            from: { x: Math.round(host.x), y: Math.round(host.y) },
            to: points,
        }, true);
    }
    return targets.length;
}

function expireAnchor(scene, anchor, reason) {
    const reg = scene._voltaicAnchors;
    if (!reg?.has(anchor.id)) return;
    reg.delete(anchor.id);
    anchor.gfx?.destroy();
    anchor.gfx = null;
    spawnHitSpark(scene, anchor.enemy?.x ?? anchor.x,
        anchor.enemy?.y ?? anchor.y, 0x67e8f9);
    if (!isDummyTarget(scene, anchor.enemy)) {
        anchor.weapon?.emitAttack('voltaicExpire',
            { anchorId: anchor.id, reason }, true);
    }
}

// Plant (or refresh/move) an anchor for `weapon` on `enemy`.
// maxAnchors caps simultaneous anchors per weapon: planting past
// the cap expires the oldest. Re-hitting the same enemy refreshes
// its timer instead of stacking a second anchor on it.
export function plantAnchor(scene, weapon, enemy, opts = {}) {
    if (!scene || !enemy || enemy.dead) return null;
    const reg = registry(scene);
    const now = scene.time.now;
    for (const a of reg.values()) {
        if (a.weapon === weapon && a.enemy === enemy) {
            a.expiresAt = now + a.anchorMs;
            if (!isDummyTarget(scene, enemy)) {
                weapon.emitAttack('voltaicAnchor', {
                    anchorId: a.id, x: Math.round(enemy.x),
                    y: Math.round(enemy.y),
                    netId: enemy.netId ?? null, durMs: a.anchorMs,
                }, true);
            }
            return a;
        }
    }
    const mine = [...reg.values()].filter((a) => a.weapon === weapon);
    const max = opts.maxAnchors ?? 1;
    while (mine.length >= max) expireAnchor(scene, mine.shift(), 'moved');
    const anchor = {
        id: nextAnchorId++,
        weapon,
        enemy,
        x: enemy.x, y: enemy.y,
        anchorMs: opts.anchorMs ?? COIL.anchorMs,
        arcRange: opts.arcRange ?? COIL.arcRange,
        arcTargets: opts.arcTargets ?? COIL.arcTargets,
        expiresAt: now + (opts.anchorMs ?? COIL.anchorMs),
        nextArcAt: now + COIL.arcTickMs,
        lastPulseAt: -1e9,
        arcFx: [], arcFxUntil: 0,
        gfx: scene.add.graphics().setDepth(860),
    };
    reg.set(anchor.id, anchor);
    playSound(scene, 'energysound', { volume: 0.3, detune: 500 });
    spawnHitSpark(scene, enemy.x, enemy.y, 0x67e8f9, true);
    if (!isDummyTarget(scene, enemy)) {
        weapon.emitAttack('voltaicAnchor', {
            anchorId: anchor.id, x: Math.round(enemy.x),
            y: Math.round(enemy.y),
            netId: enemy.netId ?? null, durMs: anchor.anchorMs,
        }, true);
    }
    return anchor;
}

export function clearAnchorsFor(scene, weapon) {
    const reg = scene?._voltaicAnchors;
    if (!reg) return;
    for (const a of [...reg.values()]) {
        if (a.weapon === weapon) expireAnchor(scene, a, 'unequip');
    }
}

export function anchorsFor(scene, weapon) {
    const reg = scene?._voltaicAnchors;
    if (!reg) return [];
    return [...reg.values()].filter((a) => a.weapon === weapon);
}

// Called from BaseEnemy.TakeDamage after a landed hit: a direct
// hit from any weapon other than the coil itself (and other than
// proc damage) on an anchored enemy pulses shock through the
// anchor. Per-anchor ICD bounds the rate.
export function pulseAnchorsOnHit(scene, enemy, source, opts = {}) {
    const reg = scene?._voltaicAnchors;
    if (!reg) return 0;
    // Only direct slot-weapon hits pulse: aura ticks and chain
    // hops are automatic damage and must not consume the pulse
    // ICD (or make the pulse passive).
    if (!opts.force && (!source || source === 'voltaiccoil'
        || source === 'voltaicarc' || source === 'echoring'
        || source === 'zap' || source === 'chain'
        || source === 'synergy' || source === 'relic')) return 0;
    const now = scene.time.now;
    let pulses = 0;
    for (const anchor of [...reg.values()]) {
        if (anchor.enemy !== enemy) continue;
        if (!opts.force && now - anchor.lastPulseAt < COIL.pulseIcdMs) continue;
        anchor.lastPulseAt = now;
        pulses++;
        spawnHitSpark(scene, enemy.x, enemy.y, 0xa5f3fc, true);
        playSound(scene, 'energysound', { volume: 0.35, detune: 1200 });
        if (!isDummyTarget(scene, enemy)) {
            anchor.weapon?.emitAttack('voltaicPulse', {
                anchorId: anchor.id,
                from: { x: Math.round(enemy.x),
                    y: Math.round(enemy.y) },
                to: [],
            }, true);
        }
        // Side arcs first (they read the pre-pulse pack), then the
        // pulse damage to the anchored enemy itself.
        fireArcs(scene, anchor, COIL.pulseArcDamage, 'voltaicArc');
        if (!enemy.dead) {
            enemy.TakeDamage(0, 0, scaled(anchor, COIL.pulseDamage),
                150, false, true, 'voltaicarc');
        }
    }
    return pulses;
}

function tickAnchors(scene) {
    const reg = scene._voltaicAnchors;
    if (!reg) return;
    const now = scene.time.now;
    for (const anchor of [...reg.values()]) {
        const e = anchor.enemy;
        if (!e?.active || e.dead || now >= anchor.expiresAt) {
            expireAnchor(scene, anchor, e?.dead ? 'died' : 'expired');
            continue;
        }
        anchor.x = e.x; anchor.y = e.y;
        if (now >= anchor.nextArcAt) {
            anchor.nextArcAt = now + COIL.arcTickMs;
            fireArcs(scene, anchor, COIL.arcDamage, 'voltaicArc');
        }
        // Marker: a rod diamond + shrinking timer ring over the
        // host, plus the brief arc lines. Always visible while
        // the anchor lives (nothing invisible blocks/damages).
        const g = anchor.gfx;
        if (!g?.active) continue;
        g.clear();
        const frac = Math.max(0,
            (anchor.expiresAt - now) / anchor.anchorMs);
        const bob = Math.sin(now / 160) * 3;
        const mx = e.x, my = e.y - (e.displayHeight ?? 60) / 2 - 22 + bob;
        g.lineStyle(2, 0x67e8f9, 0.55);
        g.lineBetween(mx, my + 10, e.x, e.y - 6);
        g.fillStyle(0x164e63, 1);
        g.fillTriangle(mx, my - 14, mx - 8, my + 6, mx + 8, my + 6);
        g.fillStyle(0x67e8f9, 1);
        g.fillTriangle(mx, my - 14, mx - 8, my + 6, mx, my + 6);
        g.fillStyle(0xffffff, 1);
        g.fillCircle(mx, my - 2, 3);
        g.lineStyle(3, 0x67e8f9, 0.9);
        g.beginPath();
        g.arc(mx, my - 2, 15, -Math.PI / 2,
            -Math.PI / 2 + frac * Math.PI * 2, false);
        g.strokePath();
        if (now < anchor.arcFxUntil) {
            for (const p of anchor.arcFx) {
                drawArcLine(g, e.x, e.y, p.x, p.y);
            }
        }
    }
}
