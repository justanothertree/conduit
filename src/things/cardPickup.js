import Pickup from "./Pickup";
import GameManager from "./GameManager";
import { addCard } from "../domStuff/IconGrid";
import { playSound } from "./soundUtils";
import { relicCardLuck } from "./relics.js";

export default class CardPickup extends Pickup {
    constructor(scene, x, y, card, value) {
        if (!card) {
            card = getCard();
        } else if (typeof card === 'string') {
            card = getCard(card);
        }
        super(scene, x, y, card.type);
        this.setScale(0.15);
        this.setOrigin(0.5, 0.5);
        this.icon = card.type;
        this.value = value;
        this.pickupSound = card.sound ? card.sound : 'pickup';
        // `&&`, not `||`: the `||` form is always true (a string can't equal
        // both names at once), so detune was forced to 0 for every card and
        // the common pickup sound never got the random pitch variation
        // playPooledSound applies when detune is left undefined. Rare-card
        // sounds (pickup2/6/7) still play at exact pitch.
        if(this.pickupSound !== 'pickup' && this.pickupSound !== 'pickup3') this.detune = 0;

        if (!this.value) {
            this.value = Phaser.Math.Between(card.min, card.max);
        }
        this.card = {
            src: getCardPath(this.icon),
            title: this.icon.replace('Card', ''),
            money: this.value,
            locked: false, // Initially not locked
        };

        this.spin = scene.add.tween({
            targets: this,
            scaleX: 0,
            duration: 200,
            ease: 'Sine.easeInOut',
            yoyo: true,
            repeat: -1,
            onYoyo: () => {
                this.flipX = !this.flipX;
            }
        })
        this.setDepth(99);
    }

    hit() { }

    playerCollide(player) {
        const clickCard = (icon) => {
            if (icon.locked) return;
            const savePlayer = player;
            savePlayer.updateMoney(icon.money);

            // Remove the clicked card by index
            const index = GameManager.cards.indexOf(icon);
            if (index !== -1) {
                GameManager.cards.splice(index, 1);
                GameManager.save();
            }
        }
        // Editor play-test: cards don't enter the persistent
        // collection (clicking one would pay out real money).
        if (!this.scene.editorPlaytest) {
            GameManager.cards.push(this.card);
            GameManager.save();
            addCard(this.card, clickCard)
        }

        playSound(this.scene, this.pickupSound, {detune: this.detune});

        // Cancel existing delayed card setup if one exists
        if (this.scene.cardSetupTimer?.remove) {
            this.scene.cardSetupTimer.remove();
        }

        const scene = this.scene;

        this.destroy();
    }

}

function getCardPath(id) {
    return `assets/${id}.png`;
}

function getCard(cardType) {

    const cardTypes = [
        { type: 'CardDaily', rarity: 1, weight: 0, min: 1, max: 50, sound: 'pickup' },
        { type: 'CardSapling', rarity: 1, weight: 3500, min: 1, max: 50, sound: 'pickup' },
        { type: 'CardTorch', rarity: 2, weight: 2500, min: 51, max: 100, sound: 'pickup' },
        { type: 'CardCrystal', rarity: 3, weight: 1000, min: 101, max: 200, sound: 'pickup' },
        { type: 'CardFireball', rarity: 4, weight: 750, min: 201, max: 500, sound: 'pickup' },
        { type: 'CardFalcion', rarity: 5, weight: 300, min: 501, max: 1000, sound: 'pickup2' },
        { type: 'CardPistol', rarity: 6, weight: 100, min: 1001, max: 2000, sound: 'pickup2' },
        { type: 'CardScytheYang', rarity: 7, weight: 10, min: 11111, max: 33333, sound: 'pickup6' },
        { type: 'CardScythe', rarity: 8, weight: 5, min: 66666, max: 66666, sound: 'pickup7' },
    ];
    if (cardType) {
        const match = cardTypes.find(card => card.type === cardType);
        return match || getWeightedRandomCard(cardTypes);
    } else {
        return getWeightedRandomCard(cardTypes);
    }
}

function getWeightedRandomCard(cards) {
    const totalWeight = cards.reduce((sum, card) => sum + card.weight, 0);
    let random = Math.random() * totalWeight;

    for (let card of cards) {
        if (random < card.weight) {
            return card;
        }
        random -= card.weight;
    }
}
// Boss card roll (B7): normal kills get a rarity floor (Crystal or
// better), rematch kills roll the base table so farming stays cheap.
export function rollBossCard(rematch) {
    const all = [
        { type: 'CardSapling', weight: 3500 }, { type: 'CardTorch', weight: 2500 },
        { type: 'CardCrystal', weight: 1000 }, { type: 'CardFireball', weight: 750 },
        { type: 'CardFalcion', weight: 300 }, { type: 'CardPistol', weight: 100 },
        { type: 'CardScytheYang', weight: 10 }, { type: 'CardScythe', weight: 5 },
    ];
    // Shard-shop Card Luck (cap 3) + Reshuffler Die relic (+1):
    // combined cap 4 keeps the pool non-empty (8 tiers, rematch
    // floor 0 / normal floor 2, so worst slice starts at 6).
    const luck = Math.min(4, Math.max(0,
        (GameManager.upgrades?.shardShop?.cardLuck ?? 0) + relicCardLuck()));
    const pool = all.slice((rematch ? 0 : 2) + luck);
    return getWeightedRandomCard(pool).type;
}
