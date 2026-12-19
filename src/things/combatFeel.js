// Combat feel + wall line-of-sight (Part 2). One place for the
// hit-confirmation juice and the LOS rule so weapons, enemies and
// projectiles all judge walls the same way.
//
// LOS RULE (documented, provisional numbers):
//   * Solid tiles on the `walls` layer block sight and shots, both
//     ways. `walls2` (lava/fire surfaces) does NOT block sight —
//     it is a hazard skin, not a wall — and boss-built energy
//     slabs (walkableGroup) do not block shots either; they block
//     bodies, exactly as before.
//   * Non-boss enemies only START an attack (ranged shot, dive,
//     charge, signature windup) with clear LOS to their target.
//     Chase keeps a short memory: a recently-damaged enemy still
//     pursues around a corner, it just cannot open fire through
//     the wall. Bosses are exempt from the initiation gate —
//     their arena-wide attacks are telegraphed constructs judged
//     per client — but their fireballs still die on tile walls.
//   * Player melee rays truncate at the first wall, chain/aura
//     targeting requires LOS, and projectiles spark on walls
//     (the shurikan keeps its bounce — that is its identity).
//
// Hitstop is SOLO-ONLY: pausing the host's physics/clock in MP
// would desync boss telegraphs from the guest's expiry windows.
// In MP the same hit still gets flash + spark + tick + shake,
// which are purely local. Nothing here touches player movement
// values; the solo freeze pauses and resumes the same simulation.
import { playSound } from "./soundUtils.js";

const FLASH_MS = 45;          // provisional
const HITSTOP_MS = 28;        // provisional, solo only
const HITSTOP_KILL_MS = 55;   // provisional, solo only
const HITSTOP_GAP_MS = 140;   // min spacing so multishot/aura can't stutter-lock
const MAX_SPARKS = 24;
const MAX_DMG_NUMBERS = 12;

function stats(scene) {
    scene._combatFeelStats ??= {
        hits: 0, kills: 0, wallSparks: 0, hitstops: 0, losBlocks: 0,
    };
    return scene._combatFeelStats;
}

function solidAt(scene, x, y) {
    const t = scene.walls?.getTileAtWorldXY(x, y);
    return !!(t && t.index !== -1);
}

// First solid `walls` tile along the segment, as a point just
// before it, or null. Samples every 8px; the 20px around each
// endpoint is ignored so a shooter/target hugging a wall does not
// block itself.
export function firstWallHit(scene, x0, y0, x1, y1) {
    if (!scene?.walls) return null;
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 48) return null;
    const steps = Math.ceil(len / 8);
    for (let i = 1; i < steps; i++) {
        const d = (i / steps) * len;
        if (d < 20 || d > len - 20) continue;
        const x = x0 + dx * (i / steps), y = y0 + dy * (i / steps);
        if (solidAt(scene, x, y)) {
            const back = Math.max(0, d - 10) / len;
            return { x: x0 + dx * back, y: y0 + dy * back };
        }
    }
    return null;
}

export function hasLineOfSight(scene, x0, y0, x1, y1) {
    return firstWallHit(scene, x0, y0, x1, y1) === null;
}

// Spark burst at a point. Capped and self-destroying; depth above
// boss constructs so the confirmation reads over telegraphs.
export function spawnHitSpark(scene, x, y, color = 0xffffff, big = false) {
    if (!scene?.add || !scene.sys?.isActive()) return;
    scene._sparkCount = scene._sparkCount ?? 0;
    if (scene._sparkCount >= MAX_SPARKS) return;
    scene._sparkCount++;
    const s = scene.add.star(x, y, 6, big ? 8 : 5, big ? 26 : 16, color)
        .setDepth(880);
    scene.tweens.add({
        targets: s, scale: big ? 1.7 : 1.45, alpha: 0, angle: 40,
        duration: big ? 220 : 150, ease: 'Cubic.easeOut',
        onComplete: () => { scene._sparkCount--; s.destroy(); },
    });
}

// Grey-orange tick where a shot/ray met a wall, with a soft clink.
// Throttled per scene: a melee ray re-tests every frame and a
// shurikan can rattle in a corner.
export function spawnWallSpark(scene, x, y) {
    if (!scene?.add || !scene.sys?.isActive()) return;
    const now = scene.time?.now ?? 0;
    if (now - (scene._lastWallSpark ?? -1e9) < 90) return;
    scene._lastWallSpark = now;
    stats(scene).wallSparks++;
    spawnHitSpark(scene, x, y, 0xfbbf24);
    playSound(scene, 'clinksound', { volume: 0.22, detune: 300 });
}

function damageNumber(scene, x, y, damage) {
    if (!scene?.add || !(damage >= 1)) return;
    scene._dmgNumCount = scene._dmgNumCount ?? 0;
    if (scene._dmgNumCount >= MAX_DMG_NUMBERS) return;
    scene._dmgNumCount++;
    const t = scene.add.text(x + Phaser.Math.Between(-14, 14), y - 34,
        String(Math.round(damage)), {
            fontSize: '17px', color: '#ffffff', fontStyle: 'bold',
            stroke: '#000000', strokeThickness: 4,
        }).setOrigin(0.5).setDepth(881);
    scene.tweens.add({
        targets: t, y: t.y - 42, alpha: 0, duration: 520,
        ease: 'Cubic.easeOut',
        onComplete: () => { scene._dmgNumCount--; t.destroy(); },
    });
}

function isSolo(scene) {
    const net = scene.network;
    if (!net?.socket?.connected) return true;
    const key = scene.scene?.key;
    return !Object.values(net.otherPlayers ?? {})
        .some((p) => p?.myData?.scene === key);
}

// Brief solo freeze: physics + scene clock pause together so boss
// telegraph timers freeze with the bodies (no unfair expiry), then
// resume the identical simulation. Never resumes a pause it did
// not create (death pause, menus).
function hitstop(scene, ms) {
    if (!isSolo(scene)) return;
    const world = scene.physics?.world;
    if (!world || world.isPaused || scene._hitstopActive) return;
    if (scene.player?.alive === false) return;
    const now = performance.now();
    if (now - (scene._lastHitstop ?? -1e9) < HITSTOP_GAP_MS) return;
    scene._lastHitstop = now;
    scene._hitstopActive = true;
    stats(scene).hitstops++;
    world.pause();
    if (scene.time) scene.time.paused = true;
    setTimeout(() => {
        scene._hitstopActive = false;
        if (!scene.sys?.isActive()) return;
        if (scene.player?.alive === false) return; // death owns the pause now
        world.resume();
        if (scene.time) scene.time.paused = false;
    }, ms);
}

// Central hit confirmation, called from BaseEnemy damage paths
// (local apply + guest routed hit). `routed` = guest puppet hit:
// flash/spark/tick locally, but no damage number (the host owns
// the real HP) and no hitstop (MP by definition).
export function onEnemyHit(enemy, damage, { killed = false, routed = false } = {}) {
    const scene = enemy.scene;
    if (!scene?.sys?.isActive()) return;
    const st = stats(scene);
    st.hits++;
    if (killed) st.kills++;

    // White hit-flash over whatever tint the enemy normally wears
    // (phase colors, persistent tints), then restore. The red
    // stun tint in applyDamage runs underneath: when the flash
    // ends mid-stun the enemy reads red until hitRecover, exactly
    // as before, just with a white pop first.
    if (!killed && enemy.active) {
        enemy.setTintFill(0xffffff);
        if (enemy._flashTimer) scene.time.removeEvent(enemy._flashTimer);
        enemy._flashTimer = scene.time.delayedCall(FLASH_MS, () => {
            enemy._flashTimer = null;
            if (!enemy.dead && enemy.active) {
                if (enemy.stunned) enemy.setTint(0xff0000);
                else if (enemy.windingUp) enemy.setTint(0xfff176);
                else enemy.restoreTint();
            }
        });
    }

    spawnHitSpark(scene, enemy.x, enemy.y, killed ? 0xffd76a : 0xffffff, killed);
    if (!routed) damageNumber(scene, enemy.x, enemy.y, damage);

    // Audio tick layered over the weapon's own hit sound; pitch
    // climbs with a short combo window so a clean string of hits
    // audibly builds, and resets when the string drops.
    const now = scene.time.now;
    scene._hitCombo = (now - (scene._lastHitAt ?? -1e9) < 1500)
        ? Math.min((scene._hitCombo ?? 0) + 1, 12) : 0;
    scene._lastHitAt = now;
    if (now - (scene._lastHitTick ?? -1e9) >= 45) {
        scene._lastHitTick = now;
        playSound(scene, 'clinksound2', {
            volume: 0.28, detune: scene._hitCombo * 60,
        });
    }
    if (killed) {
        playSound(scene, 'energysound', { volume: 0.35, detune: 600 });
        scene.cameras?.main?.shake(70, 0.0022);
        if (!routed) hitstop(scene, HITSTOP_KILL_MS);
    } else if (!routed && damage >= 8) {
        // Heavy single hits get the freeze; chip damage (aura
        // ticks, chain hops) gets flash/spark/tick only.
        hitstop(scene, HITSTOP_MS);
    }
}
