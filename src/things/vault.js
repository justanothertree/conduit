import SpawnManager from "./_spawnmanager";
import GameManager from "./GameManager";

export default class Vault extends Phaser.GameObjects.Sprite {
    constructor(scene, x, y, texture = 'vault') {
        super(scene, x, y, texture);
        scene.interactGroup.push(this);
        this.setOrigin(.5, .5);
        this.setScale(.2);

        scene.add.existing(this);
        this.spawnMng = SpawnManager.instance;
        this.spawnMng.staticItemGroup.add(this);

        this.isInteractable = true;
        this.allowHold = true; // F-hold deposits continuously (B5)
        this.depositRamp = 1;

        this.amountText = scene.add.text(this.x - 50, this.y - 100, GameManager.power.vault || "0", {
            fontSize: '24px',
        }).setOrigin(0, 0);

        this.depositEmitter = scene.add.particles(x, y, 'sourceOrb', {
            lifespan: 800,
            scale: { start: .8, end: 0 },
            blendMode: 'ADD',
            frequency: -1,
        });
        this.gravityWell = this.depositEmitter.createGravityWell({
            x: 0,
            y: 0,
            power: 100,
        })



    }
    // World-space helpers (safe even if this ends up in a Container later)
    _worldX() { const m = this.getWorldTransformMatrix(); return m.tx; }
    _worldY() { const m = this.getWorldTransformMatrix(); return m.ty; }

    interact(player) {
        this._deposit(player);
        // Timer-driven hold (OS key repeat varies, touch has none):
        // keep depositing every 80ms until keyup / out of range / death.
        this.stopHold();
        this._holdPlayer = player;
        this._holdTimer = this.scene.time.addEvent({
            delay: 80, loop: true,
            callback: () => {
                const pl = this._holdPlayer;
                if (!pl || !pl.alive || !this.scene ||
                    Phaser.Math.Distance.Between(pl.x, pl.y, this.x, this.y) >= 150) {
                    this.stopHold();
                    return;
                }
                this._deposit(pl);
            },
        });
        this.scene.events.once('shutdown', () => this.stopHold());
    }

    stopHold() {
        this._holdTimer?.remove(false);
        this._holdTimer = null;
        this._holdPlayer = null;
    }

    _deposit(player) {
        // Never more than the balance; ramp capped so a long hold
        // can't dump a fortune in one tick. Money+vault conserved.
        const amount = Math.min(this.depositRamp, GameManager.power.money);
        if (amount > 0) {
            GameManager.power.vault += amount;
            this.scene.player.updateMoney(-amount);
            this.amountText.text = GameManager.power.vault || "0";
            this.depositRamp = Math.min(this.depositRamp + 10, 1000);
            clearTimeout(this.depositRampTimer);
            this.depositRampTimer = setTimeout(() => {
                this.depositRamp = 1;
            }, 500);
        }
        this.depositEmitter.explode(25, player.x - this.depositEmitter.x, player.y - this.depositEmitter.y);
    }

    hit() {
        if (GameManager.power.vault > 0) {
            const intMoney = Math.round(GameManager.power.vault / 2)
            GameManager.power.vault -= intMoney;
            this.scene.player.updateMoney(intMoney);
            this.amountText.text = GameManager.power.vault;
        }
    }
}