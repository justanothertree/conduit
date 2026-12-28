// synergyRuntime.js — executes synergy / trigger-relic procs
// (loadoutSynergy.js pure engine) against a live scene.
//
// Called from BaseEnemy.TakeDamage (every landed weapon hit,
// local or routed) and playerHealth (Thornplate). Owner-local:
// procs are the hitter's loadout payoff, damage routes to the
// host on puppets like every weapon hit. Inert on race /
// community / Daily maps and under the Arena No Relics modifier
// (relic synergies/triggers; pair synergy also off on
// leaderboard maps, on in the Arena).
//
// Proc damage scales with money damageScaling only (read from
// the slotted weapon), never relic/shard multipliers — see the
// enforced bound in loadoutSynergy.js. Proc hits carry source
// 'synergy'/'relic' so they never chain procs, pulses, or
// counters. Nothing here touches player movement/physics:
// refund only clears a weapon cooldown, heal is HP, stun is
// enemy-side.
import {
    createProcEngine, evaluateHit, evaluatePlayerHit,
    pairSynergyFor, NON_TRIGGER_SOURCES, RELIC_TRIGGERS,
} from "./loadoutSynergy.js";
import { sanitizeRunRelics } from "./runDraft.js";
import { equippedRelics } from "./relics.js";
import { hasLineOfSight, spawnHitSpark } from "./combatFeel.js";
import { playSound } from "./soundUtils.js";
import { pulseAnchorsOnHit, drawArcLine, isDummyTarget }
    from "../weapons/voltaicAnchor.js";

function leaderboardScene(scene) {
    return !!(scene && (scene.mapMode === 'race'
        || scene.communityMap || scene.dailyMap));
}

function loadoutOf(scene) {
    const player = scene?.player;
    const left = player?.leftWeapon?.name ?? null;
    const right = player?.rightWeapon?.name ?? null;
    const noRelics = Array.isArray(scene?.arenaModifiers)
        && scene.arenaModifiers.includes('noRelics');
    // Run-scoped draft relics (runDraft.js) join the equipped
    // pair for proc purposes only: they are trigger relics
    // with no passive multipliers, so the x1.21 pair cap and
    // the shared proc budget are unchanged, and they expire
    // with the run (scene.runRelics, never saved). The Arena
    // No Relics modifier suppresses them too.
    const relicKeys = noRelics ? []
        : [...new Set([
            ...equippedRelics().map((r) => r.key),
            ...sanitizeRunRelics(scene?.runRelics),
        ])] ;
    return { left, right, relicKeys };
}

function engineFor(scene, loadout) {
    const sig = `${loadout.left}|${loadout.right}|`
        + loadout.relicKeys.join(',');
    if (!scene._procEngine || scene._procEngine.signature !== sig) {
        scene._procEngine = createProcEngine();
        scene._procEngine.signature = sig;
    }
    return scene._procEngine;
}

// Active pair synergy name for the HUD badge (null on
// leaderboard maps / single weapon).
export function activeSynergyName(scene) {
    if (!scene || leaderboardScene(scene)) return null;
    const { left, right } = loadoutOf(scene);
    return pairSynergyFor(left, right)?.name ?? null;
}

function enemiesNear(scene, x, y, radius, exclude) {
    const out = [];
    for (const { group, zap } of scene.attackableGroups ?? []) {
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

function executeProc(scene, proc, enemy) {
    const player = scene.player;
    const scale = player?.leftWeapon?.damageScaling?.() ?? 1;
    const dmg = proc.damage * scale;
    const src = RELIC_TRIGGERS.some((t) => t.id === proc.id)
        ? 'relic' : 'synergy';
    const ex = enemy?.x ?? player?.x ?? 0;
    const ey = enemy?.y ?? player?.y ?? 0;
    switch (proc.effect) {
        case 'damage':
            if (enemy && !enemy.dead) {
                enemy.TakeDamage(0, 0, dmg, 150, false, true, src);
            }
            spawnHitSpark(scene, ex, ey, 0xfacc15, true);
            break;
        case 'nova': {
            // Ring rules (like the mortar): ignores cover within
            // a small radius, telegraphed by the spark burst.
            const g = scene.add.graphics().setDepth(856);
            g.lineStyle(5, 0xfacc15, 0.9);
            g.strokeCircle(ex, ey, 130);
            scene.tweens.add({
                targets: g, alpha: 0, duration: 240,
                onComplete: () => g.destroy(),
            });
            for (const { t } of enemiesNear(scene, ex, ey, 130, null)) {
                t.TakeDamage((t.x - ex) * 2, -100, dmg, 200,
                    false, true, src);
            }
            break;
        }
        case 'novaSelf': {
            const px = player.x, py = player.y;
            const g = scene.add.graphics().setDepth(856);
            g.lineStyle(5, 0x84cc16, 0.95);
            g.strokeCircle(px, py, 140);
            scene.tweens.add({
                targets: g, alpha: 0, duration: 280,
                onComplete: () => g.destroy(),
            });
            for (const { t } of enemiesNear(scene, px, py, 140, null)) {
                t.TakeDamage((t.x - px) * 3, -160, dmg, 500,
                    false, true, src);
            }
            break;
        }
        case 'arc': {
            // Nearest other enemy with LOS from the hit enemy
            // (or from the corpse point on a kill proc).
            const cands = enemiesNear(scene, ex, ey, 260, enemy)
                .filter(({ t }) => hasLineOfSight(
                    scene, ex, ey, t.x, t.y));
            const target = cands[0]?.t;
            if (target) {
                const g = scene.add.graphics().setDepth(857);
                drawArcLine(g, ex, ey, target.x, target.y, 0xfacc15);
                scene.tweens.add({
                    targets: g, alpha: 0, duration: 200,
                    onComplete: () => g.destroy(),
                });
                target.TakeDamage(0, 0, dmg, 150, false, true, src);
                spawnHitSpark(scene, target.x, target.y, 0xfacc15);
            }
            break;
        }
        case 'stun':
            if (enemy && !enemy.dead) {
                enemy.TakeDamage(0, 0, 0, 700, false, true, src);
            }
            spawnHitSpark(scene, ex, ey, 0xa5f3fc, true);
            break;
        case 'heal':
            // No heal farming off the training dummy (fix 7):
            // dummy hits still exercise damage procs for the
            // DPS meter, but never restore HP.
            if (!isDummyTarget(scene, enemy)) {
                if (player?.alive) player.adjustHealth?.(1);
                spawnHitSpark(scene, player.x, player.y - 30,
                    0x7dff9a);
            }
            break;
        case 'refund': {
            // Refund the OTHER slot's cooldown (the one that did
            // not just fire), or both if ambiguous.
            const weapons = [player?.leftWeapon, player?.rightWeapon]
                .filter(Boolean);
            const other = weapons.find(
                (w) => w.name !== proc.sourceWeapon) ?? weapons[0];
            if (other?.cooldown) {
                scene.time.removeEvent(other.cooldownTimer);
                other.cooldown = false;
                other.cdProgress = 1;
            }
            spawnHitSpark(scene, player.x, player.y - 40, 0xfacc15);
            break;
        }
        case 'anchorPulse':
            if (enemy) {
                pulseAnchorsOnHit(scene, enemy, proc.sourceWeapon,
                    { force: true });
            }
            break;
        default:
            break;
    }
    // Proc feedback: sound + HUD badge flash + smoke record.
    playSound(scene, 'energysound', { volume: 0.3, detune: 1500 });
    scene._lastSynergyProc = {
        id: proc.id, name: proc.name, effect: proc.effect,
        at: scene.time.now,
    };
    player?.playerUI?.flashSynergyBadge?.(proc.name);
}

// Every landed weapon hit. `killed` is local knowledge (host /
// solo); guests route hits and may miss kill procs — the host's
// own procs still fire, and damage procs are owner-local anyway.
export function notifyWeaponHit(scene, enemy, source, killed = false) {
    if (!scene?.player || !source
        || NON_TRIGGER_SOURCES.has(source)) return [];
    if (leaderboardScene(scene)) return [];
    const loadout = loadoutOf(scene);
    const anchored = !!(scene._voltaicAnchors
        && [...scene._voltaicAnchors.values()]
            .some((a) => a.enemy === enemy));
    const engine = engineFor(scene, loadout);
    const procs = evaluateHit(engine, {
        now: scene.time.now, source, enemy, killed, anchored,
        ...loadout,
    });
    for (const proc of procs) executeProc(scene, proc, enemy);
    return procs;
}

export function notifyPlayerDamaged(scene) {
    if (!scene?.player || leaderboardScene(scene)) return [];
    const loadout = loadoutOf(scene);
    const engine = engineFor(scene, loadout);
    const procs = evaluatePlayerHit(engine, {
        now: scene.time.now, relicKeys: loadout.relicKeys,
    });
    for (const proc of procs) executeProc(scene, proc, null);
    return procs;
}
