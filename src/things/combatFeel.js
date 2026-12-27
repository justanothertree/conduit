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
import { playCombatCue } from "./combatAudio.js";
import { flashAllowed } from "./motionFx.js";

const FLASH_MS = 45;          // provisional
const HITSTOP_MS = 28;        // provisional shake-pulse length, heavy hit
const HITSTOP_KILL_MS = 55;   // provisional shake-pulse length, kill
const HITSTOP_GAP_MS = 140;   // min spacing so multishot/aura can't shake-lock
const MAX_SPARKS = 24;
const MAX_DMG_NUMBERS = 12;

function stats(scene) {
    scene._combatFeelStats ??= {
        hits: 0, kills: 0, wallSparks: 0, hitstops: 0, losBlocks: 0,
        crits: 0, shieldBlocks: 0, weakWindows: 0, aggroPops: 0,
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
    // as before, just with a white pop first. MOTION reduced/off
    // suppresses the white pop (motionFx.flashAllowed); the
    // spark/damage-number/tick below still confirm the hit, and
    // the red stun tint (state, not flash) shows through.
    if (!killed && enemy.active && flashAllowed()) {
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
    // White core flash inside the coloured ring (Pillar 7): the
    // kill reads at phone size even when the bestiary colour is
    // dark (Gloam indigo, Aegis purple) against a dark room.
    ring.fillStyle(0xffffff, 0.85);
    ring.fillCircle(0, 0, big ? 30 : 17);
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
    // Second, slower halo ring trailing the first — same tween
    // lifetime, destroyed with the burst (no extra timer).
    const halo = scene.add.graphics().setDepth(878);
    halo.lineStyle(2, color, 0.55);
    halo.strokeCircle(0, 0, big ? 34 : 20);
    halo.setPosition(x, y);
    scene.tweens.add({
        targets: halo, scale: big ? 3 : 2.6, alpha: 0,
        duration: big ? 560 : 440, ease: 'Cubic.easeOut',
    });
    scene.tweens.add({
        targets: ring, scale: big ? 2.1 : 1.8, alpha: 0,
        duration: big ? 420 : 320, ease: 'Cubic.easeOut',
        onComplete: () => {
            scene._deathBurstCount--;
            ring.destroy();
            halo.destroy();
            for (const s of shards) s.destroy();
        },
    });
}

// ---- Pillar 7 classic-enemy juice ----
// The pre-signature roster (duck, bat, sunman, turret, charger,
// bomber, swarmer, spitter, splitter, harrier, aegis, wisp,
// needler) telegraphed with a yellow tint + ground ring only,
// while the signature enemies and Clockwright-tier bosses draw
// the actual danger shape. These helpers close that gap using
// only state that already exists and already syncs to guests
// (windingUp via NetworkManager 'tele', direction, shieldDown,
// solid), so a guest puppet draws the same shape the host does.
// Visual/audio only: no AI, speed, HP, or damage changes, and
// every shape is drawn from the enemy's real attack geometry
// (aim line = the fireball's straight path to its current
// target, charger lane = chargeSpeed x chargeTime, bomber line
// = the straight-down drop, harrier line = the dive lock point,
// which tracks until the dive commits exactly as the AI does).

// Dashed segment on an existing Graphics object. Scalar loop,
// no allocation — called per frame only while telegraphing.
export function drawDashedLine(g, x0, y0, x1, y1, dash = 16, gap = 12) {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;
    const ux = dx / len, uy = dy / len;
    for (let d = 0; d < len; d += dash + gap) {
        const e = Math.min(d + dash, len);
        g.lineBetween(x0 + ux * d, y0 + uy * d, x0 + ux * e, y0 + uy * e);
    }
}

const AIM_TYPES = new Set(['turret', 'spitter', 'needler']);

// Draw the per-type danger shape for a telegraphing classic
// enemy into g (already cleared by the caller, ring included).
// Returns true when a shape was drawn. Guest note: the aim/dive
// line targets the nearest live player ON THIS CLIENT — the
// host aims at its own nearest, so in co-op the line can point
// at the other player; it still shows the shot's origin,
// timing, and that a straight projectile/dive is coming.
export function drawClassicTelegraph(g, enemy, time) {
    const type = enemy.netType ?? enemy.name;
    const pulse = 0.75 + Math.sin(time / 60) * 0.25;
    if (AIM_TYPES.has(type)) {
        const target = enemy.nearestPlayer?.();
        if (!target) return false;
        const dx = target.x - enemy.x, dy = target.y - enemy.y;
        const len = Math.hypot(dx, dy) || 1;
        const reach = Math.min(len, (enemy.fireRange ?? 600) + 60);
        const ex = enemy.x + (dx / len) * reach;
        const ey = enemy.y + (dy / len) * reach;
        // Translucent body of the shot path + dashed core: the
        // width reads as "a fireball travels this line", the
        // dashes keep it a telegraph, not a solid beam.
        g.lineStyle(type === 'needler' ? 7 : 13, 0xfff176, 0.16 * pulse);
        g.lineBetween(enemy.x, enemy.y, ex, ey);
        g.lineStyle(3, 0xfff176, 0.85 * pulse);
        drawDashedLine(g, enemy.x, enemy.y, ex, ey, 18, 13);
        g.lineStyle(3, 0xffffff, 0.9 * pulse);
        g.strokeCircle(enemy.x, enemy.y, 14 + Math.sin(time / 60) * 3);
        return true;
    }
    if (type === 'charger') {
        // The dash lane: facing direction, full charge distance
        // (it can stop early on a wall/ledge — the lane is the
        // maximum reach, never less than the real threat).
        const dir = enemy.direction >= 0 ? 1 : -1;
        const reach = (enemy.chargeSpeed ?? 520)
            * ((enemy.chargeTime ?? 650) / 1000);
        const h = Math.max(52, (enemy.displayHeight || 96) * 0.62);
        const x0 = enemy.x, x1 = enemy.x + dir * reach;
        const y0 = enemy.y - h / 2, y1 = enemy.y + h / 2;
        g.fillStyle(0xff5252, 0.13 * pulse);
        g.fillRect(Math.min(x0, x1), y0, reach, h);
        g.lineStyle(3, 0xff8a65, 0.9 * pulse);
        drawDashedLine(g, x0, y0, x1, y0, 20, 12);
        drawDashedLine(g, x0, y1, x1, y1, 20, 12);
        g.lineBetween(x1, y0, x1, y1);
        // Chevrons marching down the lane toward the dash end.
        g.lineStyle(4, 0xffffff, 0.75 * pulse);
        for (let i = 1; i <= 3; i++) {
            const cx = enemy.x + dir * (reach * i / 4);
            g.lineBetween(cx - dir * 10, enemy.y - 14, cx + dir * 8, enemy.y);
            g.lineBetween(cx - dir * 10, enemy.y + 14, cx + dir * 8, enemy.y);
        }
        return true;
    }
    if (type === 'harrier') {
        const target = enemy.nearestPlayer?.();
        if (!target) return false;
        g.lineStyle(11, 0x67e8f9, 0.14 * pulse);
        g.lineBetween(enemy.x, enemy.y, target.x, target.y);
        g.lineStyle(3, 0x67e8f9, 0.9 * pulse);
        drawDashedLine(g, enemy.x, enemy.y, target.x, target.y, 16, 12);
        // Lock ring on the current dive point (tracks during the
        // windup, locks when the dive commits — same as the AI).
        g.lineStyle(3, 0xffffff, 0.9 * pulse);
        g.strokeCircle(target.x, target.y, 26 + Math.sin(time / 60) * 4);
        return true;
    }
    if (type === 'bomber') {
        // Straight-down drop line to the floor the host marker
        // already tracks; guests (no marker) scan once per
        // windup via the cached groundTop the caller stamps.
        const groundY = enemy._teleGroundY ?? enemy.groundTop
            ?? enemy.y + 620;
        g.lineStyle(13, 0xff8800, 0.13 * pulse);
        g.lineBetween(enemy.x, enemy.y + 20, enemy.x, groundY);
        g.lineStyle(3, 0xffb74d, 0.9 * pulse);
        drawDashedLine(g, enemy.x, enemy.y + 20, enemy.x, groundY, 16, 12);
        g.lineStyle(3, 0xffffff, 0.9 * pulse);
        g.strokeEllipse(enemy.x, groundY - 2,
            56 + Math.sin(time / 60) * 6, 16);
        return true;
    }
    return false;
}

// Persistent shield silhouette for the frontal-shield classics
// (Aegis always, Charger while shieldDown is false): a bright
// arc on the facing side, so "hit it from behind" reads before
// the first absorbed hit instead of after. Direction and
// shieldDown both sync to guests, so puppets draw it too.
export function drawShieldArc(g, enemy, time) {
    const type = enemy.netType ?? enemy.name;
    const shieldUp = type === 'aegis'
        || (type === 'charger' && !enemy.shieldDown);
    if (!shieldUp) return false;
    const dir = enemy.direction >= 0 ? 1 : -1;
    const r = Math.max(34, (enemy.displayWidth || 64) * 0.58);
    const cx = enemy.x + dir * r * 0.35;
    const a0 = dir > 0 ? -1.15 : Math.PI - 1.15;
    const a1 = dir > 0 ? 1.15 : Math.PI + 1.15;
    const pulse = 0.8 + Math.sin(time / 240) * 0.2;
    g.lineStyle(7, 0x7dd3fc, 0.28 * pulse);
    g.beginPath();
    g.arc(cx, enemy.y, r, a0, a1, false);
    g.strokePath();
    g.lineStyle(3, 0xe0f2fe, 0.85 * pulse);
    g.beginPath();
    g.arc(cx, enemy.y, r, a0, a1, false);
    g.strokePath();
    return true;
}

// Gold weak-point ring while a window is open (Wisp solid;
// bosses/charger get the opening ping + burst ring below, their
// own exposed tint carries the rest of the window).
export function drawWeakRing(g, enemy, time) {
    const r = Math.max(36, (enemy.displayWidth || 56) * 0.66);
    const pulse = 1 + Math.sin(time / 90) * 0.08;
    g.lineStyle(4, 0xffd76a, 0.95);
    g.strokeCircle(enemy.x, enemy.y, r * pulse);
    g.lineStyle(2, 0xffffff, 0.8);
    g.strokeCircle(enemy.x, enemy.y, r * 0.78 * pulse);
    return true;
}

// A weak-point window just opened: expanding gold ring + ping.
// Fired from BaseEnemy's shieldDown/solid rising-edge watch, so
// host and guest both hear it (both fields sync on the wire).
export function onWeakPointOpen(enemy) {
    const scene = enemy.scene;
    if (!scene?.add || !scene.sys?.isActive()) return;
    stats(scene).weakWindows++;
    playCombatCue(scene, 'weakPing');
    const ring = scene.add.graphics().setDepth(878);
    ring.lineStyle(4, 0xffd76a, 0.95);
    ring.strokeCircle(0, 0, Math.max(30, (enemy.displayWidth || 56) * 0.5));
    ring.setPosition(enemy.x, enemy.y);
    scene.tweens.add({
        targets: ring, scale: 1.9, alpha: 0, duration: 380,
        ease: 'Cubic.easeOut', onComplete: () => ring.destroy(),
    });
    spawnHitSpark(scene, enemy.x, enemy.y, 0xffd76a, false);
}

// A frontal shield just absorbed a hit: clang + a bright arc
// flash on the shield side. Per-enemy throttle so aura ticks /
// multishot into a shield read as repeated clangs, not a buzz.
export function onShieldBlock(enemy) {
    const scene = enemy.scene;
    if (!scene?.add || !scene.sys?.isActive()) return;
    const now = scene.time?.now ?? 0;
    if (now - (enemy._lastShieldBlockFx ?? -1e9) < 130) return;
    enemy._lastShieldBlockFx = now;
    stats(scene).shieldBlocks++;
    playCombatCue(scene, 'shieldClang');
    const dir = enemy.direction >= 0 ? 1 : -1;
    const r = Math.max(34, (enemy.displayWidth || 64) * 0.58);
    const arc = scene.add.graphics().setDepth(879);
    arc.lineStyle(6, 0xe0f2fe, 0.95);
    arc.beginPath();
    arc.arc(dir * r * 0.35, 0, r,
        dir > 0 ? -1.15 : Math.PI - 1.15,
        dir > 0 ? 1.15 : Math.PI + 1.15, false);
    arc.strokePath();
    arc.setPosition(enemy.x, enemy.y);
    scene.tweens.add({
        targets: arc, scale: 1.18, alpha: 0, duration: 200,
        ease: 'Cubic.easeOut', onComplete: () => arc.destroy(),
    });
    spawnHitSpark(scene, enemy.x + dir * r * 0.8, enemy.y, 0xbae6fd, false);
}

// A wave-perk crit landed (the only crit source in the game —
// waveDraft stormcrit; there is no base crit roll). Layered on
// top of the normal hit confirmation onEnemyHit already fired:
// snap + gold burst + CRIT tag. Routed guest hits are
// optimistic exactly like the existing routed flash (the host
// can still shield-gate the real hit).
export function onCritHit(enemy, damage) {
    const scene = enemy.scene;
    if (!scene?.sys?.isActive()) return;
    stats(scene).crits++;
    playCombatCue(scene, 'critSnap');
    spawnHitSpark(scene, enemy.x, enemy.y, 0xffd76a, true);
    if (scene.add) {
        scene._dmgNumCount = scene._dmgNumCount ?? 0;
        if (scene._dmgNumCount < MAX_DMG_NUMBERS) {
            scene._dmgNumCount++;
            const t = scene.add.text(enemy.x, enemy.y - 58, 'CRIT!', {
                fontSize: '19px', color: '#ffd76a', fontStyle: 'bold',
                stroke: '#000000', strokeThickness: 4,
            }).setOrigin(0.5).setDepth(882);
            scene.tweens.add({
                targets: t, y: t.y - 36, alpha: 0, duration: 560,
                ease: 'Cubic.easeOut',
                onComplete: () => { scene._dmgNumCount--; t.destroy(); },
            });
        }
    }
}

// Aggro tell for the contact chasers with a chase state (duck):
// a "!" pop the frame it locks on, so the speed change from
// patrol to chase has a visible cause. Host/solo only —
// seesPlayer is AI state and does not sync; guests see the
// puppet accelerate, which is the existing read.
const MAX_AGGRO_POPS = 8;
export function spawnAggroPop(enemy) {
    const scene = enemy.scene;
    if (!scene?.add || !scene.sys?.isActive()) return;
    scene._aggroPopCount = scene._aggroPopCount ?? 0;
    if (scene._aggroPopCount >= MAX_AGGRO_POPS) return;
    scene._aggroPopCount++;
    stats(scene).aggroPops++;
    const t = scene.add.text(enemy.x,
        enemy.y - (enemy.displayHeight || 64) / 2 - 22, '!', {
            fontSize: '26px', color: '#ff5252', fontStyle: 'bold',
            stroke: '#000000', strokeThickness: 5,
        }).setOrigin(0.5).setDepth(881);
    scene.tweens.add({
        targets: t, y: t.y - 22, alpha: 0, duration: 520,
        ease: 'Cubic.easeOut',
        onComplete: () => { scene._aggroPopCount--; t.destroy(); },
    });
}

// Spawn-in ring for classic enemies: a pooled/wave spawn pops
// with a contracting ring instead of blinking into existence on
// top of the player. Capped; purely visual.
const MAX_SPAWN_RINGS = 10;
export function spawnSpawnRing(scene, x, y) {
    if (!scene?.add || !scene.sys?.isActive()) return;
    scene._spawnRingCount = scene._spawnRingCount ?? 0;
    if (scene._spawnRingCount >= MAX_SPAWN_RINGS) return;
    scene._spawnRingCount++;
    const ring = scene.add.graphics().setDepth(877);
    ring.lineStyle(3, 0xffffff, 0.8);
    ring.strokeCircle(0, 0, 44);
    ring.setPosition(x, y);
    ring.setScale(1.6);
    scene.tweens.add({
        targets: ring, scale: 0.55, alpha: 0, duration: 300,
        ease: 'Cubic.easeOut',
        onComplete: () => { scene._spawnRingCount--; ring.destroy(); },
    });
}
