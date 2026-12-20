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
// Hitstop is visual/audio ONLY: a throttled extra shake/spark
// pulse on heavy hits and kills. It never pauses the physics
// world or the scene clock (the old solo freeze could strand a
// pause across death/shutdown and desync telegraph expiry), so
// it is safe in MP too — flash + spark + tick + shake are purely
// local. Nothing here touches player movement values.
import { playSound } from "./soundUtils.js";

const FLASH_MS = 45;          // provisional
const HITSTOP_MS = 28;        // provisional shake-pulse length, heavy hit
const HITSTOP_KILL_MS = 55;   // provisional shake-pulse length, kill
const HITSTOP_GAP_MS = 140;   // min spacing so multishot/aura can't shake-lock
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
// before it, or null. Samples every ~4px at ANY range — the old
// <48px always-clear plus 20px end-skip let close-range shots
// and melee rays pass straight through a thin (32px) wall. Only
// the 6px at each endpoint is ignored: endpoints are entity
// centres (body half-width ~20px), so a legit endpoint is never
// inside a wall, and 6px is just enough that a centre grazing a
// wall-tile edge while hugging the face does not self-block,
// while a 32px tile anywhere between shooter and target still
// gets sampled and blocks.
export function firstWallHit(scene, x0, y0, x1, y1) {
    if (!scene?.walls) return null;
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len === 0) return null;
    const steps = Math.ceil(len / 4);
    for (let i = 1; i < steps; i++) {
        const d = (i / steps) * len;
        if (d < 6 || d > len - 6) continue;
        const x = x0 + dx * (i / steps), y = y0 + dy * (i / steps);
        if (solidAt(scene, x, y)) {
            const back = Math.max(0, d - 6) / len;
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

// Hitstop pulse (name/stats kept from the old freeze): a
// throttled extra shake + spark burst layered on the flash/
// spark/tick onEnemyHit already fired. Visual/audio only — no
// physics or scene-clock pausing and no timer, so nothing can
// strand a pause across death, shutdown, or a menu, and MP
// telegraph expiry is untouched.
function hitstop(scene, enemy, ms, killed) {
    if (scene.player?.alive === false) return;
    const now = scene.time?.now ?? 0;
    if (now - (scene._lastHitstop ?? -1e9) < HITSTOP_GAP_MS) return;
    scene._lastHitstop = now;
    stats(scene).hitstops++;
    scene.cameras?.main?.shake(ms, killed ? 0.003 : 0.0012);
    spawnHitSpark(scene, enemy.x, enemy.y,
        killed ? 0xffd76a : 0xffffff, killed);
}

// Central hit confirmation, called from BaseEnemy damage paths
// (local apply + guest routed hit). `routed` = guest puppet hit:
// flash/spark/tick locally, but no damage number (the host owns
// the real HP) and no hitstop pulse.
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
        if (!routed) hitstop(scene, enemy, HITSTOP_KILL_MS, true);
    } else if (!routed && damage >= 8) {
        // Heavy single hits get the pulse; chip damage (aura
        // ticks, chain hops) gets flash/spark/tick only.
        hitstop(scene, enemy, HITSTOP_MS, false);
    }
}

// Is this enemy in its attack telegraph right now? One
// predicate for the host flash, the guest wire sync
// (NetworkManager 'tele'), and the ground ring (BaseEnemy):
// the turret family's windingUp flag, the charger/harrier
// 'windup' state, and the signature enemies' 'windup' mode
// (their dashed constructs already sync; the ring is a second
// read at phone size, not a replacement). Bosses with
// construct telegraphs mostly do not set these — the ring
// gate in BaseEnemy excludes boss types anyway.
export function isTelegraphing(enemy) {
    return !!enemy && !enemy.dead
        && (enemy.windingUp === true
            || enemy.state === 'windup'
            || enemy.mode === 'windup');
}

// Death burst (Pillar 5 readability): a ring of code-drawn
// shards in the enemy's bestiary colour, fired from the die()
// choke point (SpawnManager) so host, solo, AND guest puppets
// all burst — previously only the host's applyDamage kill got
// the gold spark, and a guest's puppet just vanished. Capped
// like sparks; purely visual, no physics/body interaction.
const MAX_DEATH_BURSTS = 10;
export function spawnDeathBurst(scene, x, y, color = 0xffd76a, big = false) {
    if (!scene?.add || !scene.sys?.isActive()) return;
    scene._deathBurstCount = scene._deathBurstCount ?? 0;
    if (scene._deathBurstCount >= MAX_DEATH_BURSTS) return;
    scene._deathBurstCount++;
    const n = big ? 14 : 8;
    const ring = scene.add.graphics().setDepth(879);
    ring.lineStyle(big ? 5 : 3, color, 0.9);
    ring.strokeCircle(0, 0, big ? 46 : 26);
    ring.setPosition(x, y);
    const shards = [];
    for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const s = scene.add.rectangle(x, y, big ? 10 : 7, big ? 4 : 3, color)
            .setDepth(879).setRotation(a);
        shards.push(s);
        scene.tweens.add({
            targets: s,
            x: x + Math.cos(a) * (big ? 110 : 64),
            y: y + Math.sin(a) * (big ? 110 : 64) + 18,
            alpha: 0, angle: 180,
            duration: big ? 460 : 340, ease: 'Cubic.easeOut',
        });
    }
    scene.tweens.add({
        targets: ring, scale: big ? 2.1 : 1.8, alpha: 0,
        duration: big ? 420 : 320, ease: 'Cubic.easeOut',
        onComplete: () => {
            scene._deathBurstCount--;
            ring.destroy();
            for (const s of shards) s.destroy();
        },
    });
}
