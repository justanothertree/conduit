// wavePerkRuntime.js — executes Draft Pick perk procs against
// a live scene (waveDraft.js is the pure pool/math leaf).
//
// Called from the same choke points as synergyRuntime:
// BaseEnemy.TakeDamage (crit roll + target multipliers on
// direct weapon hits), the SpawnManager die() hook (shield/
// heal on kill — every client present, guests via puppet die),
// and playerHealth (shield absorb + thorn nova). Party-wide
// counts, personal shield/heal; proc damage carries source
// 'waveperk' so it never chains crits, synergy procs, or
// anchor pulses. Nothing here touches player movement/physics.
import {
    activePerkCounts, perkCritChance, perkTargetDamageMult,
    perkShieldOnKill, perkHealOnKill, perkThornDamage,
    PERK_CRIT_MULT, PERK_CRIT_ARC_FRAC, WAVE_SHIELD_CAP,
} from "./waveDraft.js";
import { isBossKey } from "./bestiary.js";
import { hasLineOfSight, spawnHitSpark } from "./combatFeel.js";
import { drawArcLine } from "../weapons/voltaicAnchor.js";

// Direct weapon hits only: proc/chain/zap sources never crit
// or take target multipliers, keeping the synergy proc cap
// logic exactly as it was (waveDraft.js cap note).
const NON_PERK_SOURCES = new Set([
    'zap', 'chain', 'voltaicarc', 'echoring', 'synergy',
    'relic', 'waveperk',
]);

function enemiesNear(scene, x, y, radius, exclude) {
    const out = [];
    for (const { group, zap } of scene?.attackableGroups ?? []) {
        if (!zap) continue;
        for (const t of group.getChildren()) {
            if (t === exclude || t.dead || !t.active) continue;
            const d = Math.hypot(t.x - x, t.y - y);
            if (d <= radius) out.push({ t, d });
        }
    }
    out.sort((a, b) => a.d - b.d);
    return out;
}

// Adjust one direct weapon hit's damage for active perks.
// Returns the (possibly crit-multiplied) damage. The crit arc
// fires after the main hit lands — caller invokes the returned
// arc() once TakeDamage has applied/routed, so a guarded hit
// (shielded boss window) never arcs for free. arc() is null
// when no crit rolled. Guest routed hits: the multiplied
// damage routes to the host like any weapon hit, and the arc
// target's TakeDamage routes the same way.
export function wavePerkHit(scene, target, damage, source) {
    const counts = activePerkCounts(scene);
    if (!Object.keys(counts).length || !(damage > 0)
        || !source || NON_PERK_SOURCES.has(source)) {
        return { damage, arc: null };
    }
    let dmg = damage * perkTargetDamageMult(scene, {
        isBoss: isBossKey(target?.netType ?? target?.name),
        hpFrac: target?.maxHealth > 0
            ? target.health / target.maxHealth : 1,
    });
    const critChance = perkCritChance(scene);
    if (critChance <= 0 || Math.random() >= critChance) {
        return { damage: dmg, arc: null };
    }
    dmg *= PERK_CRIT_MULT;
    const arcDamage = dmg * PERK_CRIT_ARC_FRAC;
    const from = target;
    return {
        damage: dmg,
        arc: () => {
            // Nearest other enemy within 320px with clear LOS —
            // lightning never arcs through walls.
            const near = enemiesNear(scene, from.x, from.y, 320, from)
                .find(({ t }) => hasLineOfSight(
                    scene, from.x, from.y, t.x, t.y));
            spawnHitSpark(scene, from.x, from.y, 0x67e8f9, true);
            if (!near) return;
            const g = scene.add.graphics().setDepth(856);
            drawArcLine(g, from.x, from.y, near.t.x, near.t.y);
            scene.tweens.add({
                targets: g, alpha: 0, duration: 180,
                onComplete: () => g.destroy(),
            });
            near.t.TakeDamage(0, 0, arcDamage, 150, false, true,
                'waveperk');
        },
    };
}

// Shield pool on the player object (personal, party-wide perk
// counts). Expires with the perks: BossArena clears it on run
// end / host death alongside scene.wavePerks.
export function grantWaveShield(scene, amount) {
    const player = scene?.player;
    if (!player || !(amount > 0)) return 0;
    player._waveShield = Math.min(WAVE_SHIELD_CAP,
        (player._waveShield ?? 0) + amount);
    scene.refreshWavePerkHud?.();
    return player._waveShield;
}

// Absorb incoming (post-multiplier) damage into the shield.
// Returns the damage that remains for health. Fully absorbed
// hits still run hit feedback/knockback in playerHealth —
// shield is HP, not i-frames, and never touches movement.
export function absorbWaveShield(player, damage) {
    if (!(damage > 0) || !(player?._waveShield > 0)) return damage;
    const absorbed = Math.min(player._waveShield, damage);
    player._waveShield -= absorbed;
    player.scene?.refreshWavePerkHud?.();
    return damage - absorbed;
}

// Kill credit: shield-on-kill + siphon heal for THIS client's
// player. Fired from the die() hook on every client present
// (host local die, guest puppet die), like bestiary credit.
export function onWavePerkKill(scene) {
    if (!Object.keys(activePerkCounts(scene)).length) return;
    grantWaveShield(scene, perkShieldOnKill(scene));
    const heal = perkHealOnKill(scene);
    const player = scene?.player;
    if (heal > 0 && player?.alive) player.adjustHealth?.(heal);
}

// Thorn nova on a landed damaging hit (playerHealth). Ring
// rules like the synergy nova: small radius, spark telegraph
// is the burst itself (it answers a hit already taken, it is
// not an incoming attack to dodge).
export function onWavePerkPlayerHit(scene) {
    const dmg = perkThornDamage(scene);
    const player = scene?.player;
    if (!(dmg > 0) || !player?.alive) return;
    const g = scene.add.graphics().setDepth(856);
    g.lineStyle(5, 0xa3e635, 0.95);
    g.strokeCircle(player.x, player.y, 150);
    scene.tweens.add({
        targets: g, alpha: 0, duration: 260,
        onComplete: () => g.destroy(),
    });
    for (const { t } of enemiesNear(scene, player.x, player.y,
        150, null)) {
        t.TakeDamage((t.x - player.x) * 3, -160, dmg, 500,
            false, true, 'waveperk');
    }
}
