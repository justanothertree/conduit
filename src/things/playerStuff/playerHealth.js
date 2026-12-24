// playerHealth.js — health/damage logic extracted from Player.
// Behavior-preserving move (2026-09-27): every `this` was the player.
// External callers (enemies, bullets, NetworkManager) keep working because
// Player keeps thin wrappers with the original method names.

import GameManager from "../GameManager.js";
import { playSound } from "../soundUtils.js";
import { world3PickDamageTakenMult } from "../world3Picks.js";
import { world6ModDamageTakenMult } from "../world6Mods.js";
import { relicDamageTakenMult } from "../relics.js";
import { arenaDamageTakenMult } from "../arenaMods.js";
import { perkDamageTakenMult } from "../waveDraft.js";
import { absorbWaveShield, onWavePerkPlayerHit }
    from "../wavePerkRuntime.js";
import { notifyPlayerDamaged } from "../synergyRuntime.js";

export function playerAdjustHealth(player, amount) {

    player.health = Phaser.Math.Clamp(player.health + amount, 0, player.healthMax);
    GameManager.stats.health = player.health;
    player.emit('updateHealth', player.health, player.healthMax);
    player.network.socket.emit('updateHealth', player.health, player.healthMax);

    return player.health;
}

export function playerTakeDamage(player, x, y, damage, stunDuration, actor) {
    if (player.scene.physics.isPaused) return false;
    if (player.iFrame) return false;
    // World 3 pick panel open: the world doesn't pause for the DOM
    // panel, so choosing a boon next to live enemies was a free hit.
    // The flag is set/cleared by world3Picks open/close (every exit
    // path, scene shutdown included).
    if (player._pickPanelInvuln) return false;
    // Second Wind i-frames run their full 1.5s even when a dash ends
    // mid-window: the dash state's exit clears player.iFrame (see
    // playerStates dash.exit), so the window is enforced here at the
    // damage gate, not via the flag. playerStates.js is untouched —
    // the gate is the only reader of iFrame.
    if (player.scene?.time?.now < (player._secondWindIFramesUntil ?? 0)) return false;
    if (player.hitCD) return false;
    if (!player.alive) return false;

    // World 3 Guard pick: -10% damage taken per level (min 1 damage —
    // a hit always hurts at least 1, so Guard can never make the
    // player invulnerable). Read live from the save so it applies
    // without re-equipping; applied here, before adjustHealth, so the
    // Second Wind fatal-hit check below sees the reduced damage.
    // 0 damage is stun/knockback-only: Guard's min-1 applies to
    // damaging hits only, never invents damage from a 0 hit.
    // Thorn's factor is scene-gated in world6Mods.js (Worlds 6+7
    // only, both mod slots), same as the weapon-side multipliers.
    damage = damage > 0
        ? Math.max(1, Math.round(damage * world3PickDamageTakenMult()
            * world6ModDamageTakenMult(player.scene)
            * relicDamageTakenMult(player.scene)
            * arenaDamageTakenMult(player.scene)
            // Wave Draft Pick Bulwark (wave-run only; exactly 1
            // without scene.wavePerks). Min-1 still applies.
            * perkDamageTakenMult(player.scene)))
        : 0;
    // Wave Draft Pick shield pool absorbs post-multiplier
    // damage before health. Fully absorbed = 0 health damage
    // (feedback/knockback below still run; shield is HP, not
    // i-frames, and never touches movement).
    if (damage > 0) damage = absorbWaveShield(player, damage);

    player.hitCD = true;
    player.setTint('0xFF0000');
    player.scene.time.addEvent({
        delay: 500,
        callback: () => {
            player.hitCD = false;
            if (player.canDash) {
                if (!player.alive) return;
                player.setTint(player.buffColor);
            } else {
                player.setTint();
            }
        }
    });

    if (damage > 0 && player.adjustHealth(-damage) === 0) {
        // Shard-shop Second Wind: cheat death once per life. A fatal hit
        // instead leaves the player standing at 5 + 5 per level HP
        // (10/15/20 — must match the Second Wind desc in shardShop.js),
        // with 1.5s of i-frames to get clear. The per-life flag lives on
        // the player and resets with it on respawn (see Player's
        // constructor); without the flag the line would be infinite lives.
        // The rest of the damage feedback below (money loss, flash,
        // sound, knockback) still runs — only Died() is skipped.
        const sw = GameManager.upgrades?.shardShop?.secondWind ?? 0;
        if (sw > 0 && !player._secondWindUsed) {
            player._secondWindUsed = true;
            player.adjustHealth(5 + 5 * sw);
            player.iFrame = true;
            // The window's end is a timestamp, not just the flag: the
            // dash exit clears iFrame, so the gate above reads this to
            // keep the full 1.5s. The delayedCall clears the timestamp
            // and the flag — but not while a dash is still running, or
            // it would cut the dash's own i-frames short instead; the
            // dash exit clears the flag when the dash ends.
            player._secondWindIFramesUntil = player.scene.time.now + 1500;
            player.scene.time.delayedCall(1500, () => {
                player._secondWindIFramesUntil = 0;
                if (!player.isDashing) player.iFrame = false;
            });
            const label = player.scene.add.text(player.x, player.y - 60, 'SECOND WIND!', {
                fontSize: '28px',
                color: '#7dff9a',
                fontStyle: 'bold',
                stroke: '#000000',
                strokeThickness: 5,
            }).setOrigin(.5);
            player.scene.tweens.add({
                targets: label,
                alpha: 0,
                y: player.y - 110,
                delay: 900,
                duration: 600,
                onComplete: () => label.destroy(),
            });
        } else {
            player.Died(actor);
        }
    }

    player.updateMoney(-damage);

    // Thornplate Sigil (trigger relic): a landed damaging hit
    // novas thorns. Budget-shared in the proc engine; inert on
    // leaderboard maps (synergyRuntime gate).
    if (damage > 0 && player.alive) {
        notifyPlayerDamaged(player.scene);
        // Wave Draft Pick Thorn Nova (wave-run only).
        onWavePerkPlayerHit(player.scene);
    }

    player.makeScreenFlash();
    playSound(player.scene, player.damageSound);

    if (player.currentState === 'meditate') return true;

    if (stunDuration > 0) {
        player.stunned = true;
        player.emit('playerstunned');
        player.stop();
        player.setFrame(8);
        player.scene.time.removeEvent(player.stunTimer);
        player.stunTimer = player.scene.time.addEvent({
            delay: stunDuration,
            callback: () => {
                player.stunned = false;
                player.setFrame(5);
            }
        });
    }

    player.setVelocityX(x);
    player.setVelocityY(y);


    return true;
}

export function playerUpdateHealth(player, value) {
    if (player.health >= player.healthMax) return;
    player.health += value;
    GameManager.stats.health = player.health;
    player.emit('updateHealth', player.health, player.healthMax);
    player.network.socket.emit('updateHealth', player.health, player.healthMax);
}
