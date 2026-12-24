import GameManager from "../things/GameManager.js";
import WeaponBase from "./_weaponbase.js";
import AuraSprite from "./auraSprite.js";
import DarkOrbProjectile from "./darkOrbProjectile.js";
import ZapSprite from "./zapSprite.js";
import { hasLineOfSight } from "../things/combatFeel.js";

export default class AuraZap extends WeaponBase {
    constructor(scene, player) {
        super(scene, player, 1);
        this.name = 'zap';
        this.maxTargets = 1;
        this.baseZapCd = 5000;
        this.upA = 0;
        this.upB = 0;

        this.upgradeCosts = { A1: 1000, A2: 500, B1: 2000, B2: 1000, };

        this.auraSprite = new AuraSprite(scene, player.x, player.y, GameManager.power.auraLevel);

        this.zapTimer = this.scene.time.addEvent({
            delay: 5000,
            callback: () => {
                this.fire();
            },
            loop: true,
        });

        this.zapLineGroup = this.scene.add.group({classType: ZapSprite})
        this.setStats();
    }

    update(delta) {
        super.update(delta);
        this.auraSprite?.setPosition(this.player.x, this.player.y);
    }

    destroy() {
        // The zap timer loops forever and the aura sprite is a real
        // display object — both outlived a re-equip before this.
        this.scene?.time?.removeEvent(this.zapTimer);
        this.auraSprite?.destroy();
        this.auraSprite = null;
        this.zapLineGroup?.destroy(true);
        this.zapLineGroup = null;
        super.destroy();
    }

    getCost() {
        const level = GameManager.power.auraLevel;
        return (level ** 3) + (level * 50);
    }

    tryIncreaseAura() {
        const level = GameManager.power.auraLevel;
        const cost = level ** 3 + level * 50;

        if (GameManager.power.money >= cost) {
            this.player.updateMoney(-cost);
            GameManager.power.auraLevel += 1;
            GameManager.power.spent += cost;
            GameManager.save();
            this.setStats();
            return true;
        } else return false;
    }

    damage() {
        // Shard-shop Aura line: +1 zap damage per level, on top of the
        // shard-shop Damage line's +% multiplier (shared via shardDamageMult).
        const shardAura = GameManager.upgrades?.shardShop?.aura ?? 0;
        return (this.baseDamage + this.upA + this.upB + shardAura) * this.shardDamageMult();
    }

    setStats() {
        const upgrades = GameManager.upgrades;

        this.auraSprite.setAuraLevel(GameManager.power.auraLevel);
        // Shard-shop Aura line: +40 zap radius per level, stacking with the
        // money-leveled aura range.
        const shardAura = GameManager.upgrades?.shardShop?.aura ?? 0;
        this.attackRange = Phaser.Math.Clamp(GameManager.power.auraLevel * 25 + shardAura * 40, 250, 680);

        if (this.zapTimer.delay) {
            this.zapTimer.delay = (this.baseZapCd / GameManager.power.auraLevel) * Math.pow(0.9, shardAura);
        }

        if (upgrades.auraUpgradeA1) {
            this.maxTargets = 2;
            this.upA = 0;
        } else if (upgrades.auraUpgradeA2) {
            this.upA = 2;
            this.maxTargets = 1;
        } else {
            this.maxTargets = 1;
            this.upA = 0;
        }

        if (upgrades.auraUpgradeB1) {
            this.spawnOrb = true;
            this.upB = 0;
        } else if (upgrades.auraUpgradeB2) {
            this.upB = 2;
            this.spawnOrb = false;
        } else {
            this.spawnOrb = false;
            this.upB = 0;
        }

        this.player.network.socket.emit('playerLevel', GameManager.power);
    }

    // Aura ticks are automatic damage, not direct weapon hits — they
    // never trigger Lifesteal (see BaseEnemy.TakeDamage). The zap still
    // damages through the shared enemyHit path, just without the heal.
    enemyHit(target, stunDuration = 300, hit) {
        // Ranged hit (projectile=true): the zap is one of the
        // Needler's counters.
        super.enemyHit(target, stunDuration, hit, false, true);
    }

    fire() {
        if (!this.player.alive) return;
        const groups = this.scene.attackableGroups;
        const range = this.attackRange;
        const validTargets = [];

        this.hitTargets = [];

        groups.forEach(({ zap, group, handler }) => {
            if (!zap) return;

            group.getChildren().forEach(target => {
                if (target.dead) return;
                // Plain scalar distance — the old code built a Vector2 per
                // target in range (plus one for the player via
                // getCurrentPos) and stored a `pos` vector nobody read.
                const dx = target.x - this.player.x;
                const dy = target.y - this.player.y;
                const distance = Math.sqrt(dx * dx + dy * dy);

                // LOS rule: the aura does not zap through walls.
                if (distance <= range && hasLineOfSight(this.scene,
                    this.player.x, this.player.y, target.x, target.y)) {
                    validTargets.push({
                        target,
                        distance,
                        handler,
                    });
                }
            });
        });

        // Sort by distance, ascending
        validTargets.sort((a, b) => a.distance - b.distance);

        // Hit up to this.maxTargets
        for (let i = 0; i < Math.min(validTargets.length, this.maxTargets); i++) {
            const { target, handler } = validTargets[i];
            this[handler]?.(target);
            this.zapVisual(target.x, target.y, target);
            if (this.spawnOrb) {
                let orb = this.scene.weaponGroup.getMatching('name', 'orb').find(o => !o.active);
                if (orb) {
                    orb.activate(target.x, target.y)
                } else {
                orb = new DarkOrbProjectile(this.scene, target.x, target.y, this.player);
                this.scene.weaponGroup.add(orb);
                }
                orb.setScale(.1);
                orb.detonate = true;
            }
        }
    }


    zapVisual(x, y, target) {
        // Multiplayer: other players draw this zap line display-only.
        // Endpoint coordinates, not a target reference — the remote
        // target may not exist on the receiver.
        this.emitAttack('aurazap', { target: { x, y } });

        //this.zapLine = new ZapSprite(this.scene, x, y, this.player, target)
        const zapLine = this.zapLineGroup.get()
        if (zapLine) {
            zapLine.init(this.player, target);
        }
    }
}