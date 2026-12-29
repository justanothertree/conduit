// shardShop.js — the Shard Shop in Home.
//
// A shard-keeper crystal the player walks up to and interacts with (F key,
// or the touch menu's Interact entry — same interactGroup convention as the
// devil shop). Interacting opens a DOM shop panel (src/domStuff/shardShop.css)
// where Flowline, World 1, World 2, and World 3 shards can be spent on nine
// upgrade lines:
// Aura, Max Health, Damage, Cooldown, Lifesteal, Multishot, Pierce,
// Second Wind, Chain. DOM, not canvas, so taps land on phones: the panel sits at
// z-index 20, above the touch overlay (z-index 10), and needs no changes
// to the touch joystick-zone menu-open polling.
//
// The panel is a progression hub: besides the spendable balance it shows
// total shards found per level (Flowline x/12, World 1 x/12, boss-loot
// shards separately), so the player can see what's left to find.
//
// Spend design: GameManager.collectedItems stays the permanent "found"
// record (the Flowline HUD's ◆ n/12 is found count and never changes on
// spend). Spending is tracked separately, in the already save-persisted
// GameManager.upgrades object:
//   upgrades.shardShop  = { aura, maxHealth, damage, ... } (purchased levels)
//   upgrades.shardsSpent = ['flow-03', ...]            (ids already spent)
// Spendable shards = collectedItems minus shardsSpent. Shards are finite
// (~56 in the world), so spending is a real tradeoff. No GameManager code
// changes were needed — the upgrades object is already serialized by
// GameManager.save()/load().
//
// Costs: the four original lines stay 1/2/3 shards per level; the five
// combat lines (Lifesteal, Multishot, Pierce, Second Wind, Chain) cost
// 2/3/4 — premium lines, since ~42 shards now exist and maxing
// everything (69 shards) must stay out of reach, so the player picks a
// build instead of buying it all.

import GameManager from "./GameManager.js";
import "../domStuff/shardShop.css";
import { WORLD3_PICKS, buyWorld3Pick, getWorld3PickLevel } from "./world3Picks.js";
import { activateModal, closeModalById } from "../domStuff/domPanels.js";

const MAX_LEVEL = 3;

export const SHARD_UPGRADES = {
    aura: {
        name: 'Aura',
        desc: (level) => `+${40 * level} zap radius, +${level} zap damage, faster zaps`,
        cost: (level) => level + 1, // cost of the NEXT level: 1, 2, 3 shards
    },
    maxHealth: {
        name: 'Max Health',
        desc: (level) => `+${5 * level} max HP${level > 0 ? ` (now ${25 + 5 * level})` : ''}`,
        cost: (level) => level + 1,
    },
    damage: {
        name: 'Damage',
        desc: (level) => `+${10 * level}% weapon damage`,
        cost: (level) => level + 1,
    },
    cooldown: {
        name: 'Cooldown',
        desc: (level) => `-${10 * level}% weapon cooldowns`,
        cost: (level) => level + 1,
    },
    // Premium combat lines (2/3/4 shards): they feed fights directly,
    // and with ~56 shards in the world the shop has to stay a choice,
    // not a checklist — maxing all nine lines costs 69 shards.
    lifesteal: {
        name: 'Lifesteal',
        desc: (level) => `+${level} HP per direct boss hit (1 heal per 250ms)`,
        cost: (level) => level + 2, // cost of the NEXT level: 2, 3, 4 shards
    },
    multishot: {
        name: 'Multishot',
        desc: (level) => `+${level} shurikan per throw`,
        cost: (level) => level + 2,
    },
    // Premium combat line (2/3/4 shards), like Lifesteal/Multishot:
    // it feeds fights directly, and with ~42 shards in the world the
    // shop has to stay a choice, not a checklist — maxing all nine
    // lines costs 69 shards.
    pierce: {
        name: 'Pierce',
        desc: (level) => `Shurikans pass through +${level} enemies`,
        cost: (level) => level + 2, // cost of the NEXT level: 2, 3, 4 shards
    },
    // Premium combat line (2/3/4 shards), like the other three: the one
    // high-impact line, not another +N% — it changes how boss fights
    // play, because a fatal hit becomes a second chance instead of a
    // death screen. The survive-HP (5 + 5 per level: 10/15/20) must match
    // playerTakeDamage's Second Wind branch in playerHealth.js. Once per
    // life — the flag resets with the player on respawn. Old saves are
    // fine: shardShopLevels() lazily adds the key at 0, like every line
    // before it.
    secondWind: {
        name: 'Second Wind',
        desc: (level) => level === 0
            ? 'Cheat death once per life — survive a fatal hit at 10 HP'
            : `Cheat death once per life — survive a fatal hit at ${5 + 5 * level} HP`,
        cost: (level) => level + 2, // cost of the NEXT level: 2, 3, 4 shards
    },
    // Premium combat line (2/3/4 shards), like the other four: the
    // Splitter's direct counter — a shurikan that chains onto one more
    // enemy per level clears the two swarmers a splitter pops on death
    // instead of costing a second throw per child. Stacks with the
    // shurikan upgrade A chain (5 base) — flagged, not capped: the
    // 9-shard total for the line is the cost of that stacking. Read
    // live in WeaponShurikan.fire() via WeaponBase.shardChain(), so
    // old saves are fine (shardShopLevels() lazily adds the key at 0).
    // Maxing all nine lines now costs 69 shards vs ~56 in the world
    // (12 Flowline + 12 World 1 + 12 World 2 + 12 World 3 + boss loot) — still a
    // real build choice, not a checklist.
    // World 4 card tier: raises boss-card rarity floor per level
    // (read live in cardPickup.rollBossCard). Premium 2/3/4.
    cardLuck: {
        name: 'Card Luck',
        desc: (level) => level === 0
            ? 'Boss cards roll rarer (floor +1 tier per level)'
            : `Boss card floor +${level} tier${level > 1 ? 's' : ''}`,
        cost: (level) => level + 2,
    },
    chain: {
        name: 'Chain',
        desc: (level) => `Shurikans chain onto +${level} more enem${level === 1 ? 'y' : 'ies'} per throw`,
        cost: (level) => level + 2, // cost of the NEXT level: 2, 3, 4 shards
    },
};

// Lazily initialize the shop schema on saves that predate it.
export function shardShopLevels() {
    const u = GameManager.upgrades;
    if (!u.shardShop) u.shardShop = { aura: 0, maxHealth: 0, damage: 0 };
    // Per-line guards for saves that predate a line (the Cooldown line
    // arrived with World 1).
    for (const line of Object.keys(SHARD_UPGRADES)) {
        if (u.shardShop[line] === undefined) u.shardShop[line] = 0;
    }
    if (!u.shardsSpent) u.shardsSpent = [];
    return u.shardShop;
}

export function spendableShardIds() {
    const spent = new Set(GameManager.upgrades?.shardsSpent ?? []);
    return (GameManager.collectedItems ?? []).filter((id) => !spent.has(id));
}

function applyUpgrade(line, player) {
    if (line === 'maxHealth') {
        // healthMax is derived live in Player.setStats() from
        // upgrades.shardShop.maxHealth — refresh it here and heal by the
        // gain so the purchase isn't a downgrade at low HP. Nothing is
        // stored in GameManager.stats (see resetAllUpgrades exploit fix).
        player.setStats();
        player.adjustHealth(5);
    } else if (line === 'aura') {
        // Aura radius/cooldown/damage are read live from GameManager in
        // WeaponAuraZap.setStats(); refresh the equipped instance now.
        player.aura?.setStats?.();
    }
    // 'damage' is read live via WeaponBase.shardDamageMult() — nothing to apply.
    // 'cooldown' is read live via WeaponBase.shardCooldownMult() — nothing to apply.
    // 'lifesteal' is read live in BaseEnemy.TakeDamage() — nothing to apply.
    // 'multishot' is read live via WeaponBase.shardMultishot() — nothing to apply.
    // 'chain' is read live in WeaponShurikan.fire() via WeaponBase.shardChain() — nothing to apply.
}

function buy(line, player) {
    const levels = shardShopLevels();
    if (levels[line] >= MAX_LEVEL) return false;
    const cost = SHARD_UPGRADES[line].cost(levels[line]);
    const pool = spendableShardIds();
    if (pool.length < cost) return false;

    GameManager.upgrades.shardsSpent.push(...pool.slice(0, cost));
    levels[line] += 1;
    applyUpgrade(line, player);
    GameManager.save();
    // A purchase should FEEL like one, not just move a number: the shop
    // chime plus a toast naming what was bought (the row itself is
    // rebuilt by render(), so the toast lives outside the rows).
    player.scene?.sound?.play('shopInteractFinish');
    return true;
}

// Toast shown after a purchase: "Damage II — +20% weapon damage".
// Re-adding the class restarts the fade animation (see shardShop.css).
function showToast(text) {
    const toast = document.querySelector('#shard-shop .ss-toast');
    if (!toast) return;
    toast.textContent = text;
    toast.classList.remove('show');
    void toast.offsetWidth;
    toast.classList.add('show');
}

function pips(level) {
    return '●'.repeat(level) + '○'.repeat(MAX_LEVEL - level);
}

// After a purchase re-renders the rows, the clicked buy button
// is gone and keyboard focus falls to <body>, outside the modal
// trap. Put it back on the same line's new button; if that
// button is now disabled (maxed, or the purchase spent the last
// affordable shards), land on the dialog itself so Tab restarts
// from the top of the panel.
function restoreBuyFocus(selector) {
    const root = document.getElementById('shard-shop');
    if (!root) return;
    const btn = root.querySelector(selector);
    (btn && !btn.disabled ? btn : root.querySelector('.ss-panel'))
        ?.focus({ preventScroll: true });
}

function render(player) {
    const root = document.getElementById('shard-shop');
    if (!root) return;
    const levels = shardShopLevels();
    const spendable = spendableShardIds().length;

    root.querySelector('.ss-balance').textContent = `${spendable} ◆ spendable`;
    // Progression-hub totals: shards found per level, so the player can
    // see what's left to hunt. Boss-loot shards ('bossloot-'/'w1boss-')
    // count separately — they persist via collectedItems but sit outside
    // both levels' ◆ n/12 counters.
    const found = GameManager.collectedItems ?? [];
    const flowFound = found.filter((id) => typeof id === 'string' && id.startsWith('flow-')).length;
    const w1Found = found.filter((id) => typeof id === 'string' && id.startsWith('w1-')
        && !id.startsWith('w1boss-')).length;
    const w2Found = found.filter((id) => typeof id === 'string' && id.startsWith('w2-')
        && !id.startsWith('w2boss-')).length;
    const w3Found = found.filter((id) => typeof id === 'string' && id.startsWith('w3-')
        && !id.startsWith('w3boss-')).length;
    const w4Found = found.filter((id) => typeof id === 'string' && id.startsWith('w4-')
        && !id.startsWith('w4boss-')).length;
    const w5Found = found.filter((id) => typeof id === 'string' && id.startsWith('w5-')
        && !id.startsWith('w5boss-')).length;
    const bossFound = found.filter((id) => typeof id === 'string'
        && (id.startsWith('bossloot-') || id.startsWith('w1boss-')
            || id.startsWith('miniboss-') || id.startsWith('w3boss-'))).length;
    // Three lines, not two: the two-line version fit until World 3
    // arrived — "World 2 ◆ x/12 · World 3 ◆ x/12 · Boss loot ◆ n"
    // needed ~385px against the panel's ~299px content width at 360px
    // (the same wrap that forced the two-line split in the first
    // place). Line 2 (~34 chars) fits with room to spare.
    const totalsEl = root.querySelector('.ss-totals');
    totalsEl.innerHTML = '';
    const totalsLine1 = document.createElement('div');
    totalsLine1.textContent = `Flowline ◆ ${flowFound}/12 · World 1 ◆ ${w1Found}/12`;
    const totalsLine2 = document.createElement('div');
    totalsLine2.textContent = `World 2 ◆ ${w2Found}/12 · World 3 ◆ ${w3Found}/12`;
    const totalsLine3 = document.createElement('div');
    totalsLine3.textContent = `World 4 ◆ ${w4Found}/12 · World 5 ◆ ${w5Found}/12`;
    const totalsLine4 = document.createElement('div');
    totalsLine4.textContent = `Boss loot ◆ ${bossFound}`;
    totalsEl.append(totalsLine1, totalsLine2, totalsLine3, totalsLine4);
    const rows = root.querySelector('.ss-rows');
    rows.innerHTML = '';

    Object.entries(SHARD_UPGRADES).forEach(([line, def]) => {
        const level = levels[line];
        const maxed = level >= MAX_LEVEL;
        const cost = def.cost(level);
        const afford = spendable >= cost;

        const row = document.createElement('div');
        row.className = 'ss-row';

        const info = document.createElement('div');
        info.className = 'ss-info';
        const name = document.createElement('div');
        name.className = 'ss-name';
        name.innerHTML = `${def.name} <span class="ss-pips">${pips(level)}</span>`;
        const desc = document.createElement('div');
        desc.className = 'ss-desc';
        desc.textContent = def.desc(level);
        info.append(name, desc);

        const btn = document.createElement('button');
        btn.className = 'ss-buy';
        btn.dataset.buyLine = line;
        if (maxed) {
            btn.textContent = 'MAX';
            btn.disabled = true;
        } else {
            btn.textContent = `${cost} ◆`;
            btn.disabled = !afford;
            btn.onclick = () => {
                if (buy(line, player)) {
                    showToast(`${def.name} ${levels[line]} — ${def.desc(levels[line])}`);
                    render(player);
                    restoreBuyFocus(`[data-buy-line="${line}"]`);
                }
            };
        }

        row.append(info, btn);
        rows.append(row);
    });

    // World 3 Boons: the same three picks the checkpoints grant for
    // free, buyable here for 2 shards per level (cap 3). Rendered as
    // its own section after the nine shard lines so the lines stay
    // untouched — the buy path is buyWorld3Pick (world3Picks.js),
    // which spends from the same pool (collectedItems minus
    // shardsSpent). A purchase re-renders the whole shop, so the
    // balance and the pips update together.
    const boonsHead = document.createElement('div');
    boonsHead.className = 'ss-boons-head';
    boonsHead.textContent = 'WORLD 3 BOONS — 2 ◆ per level';
    rows.append(boonsHead);
    for (const def of WORLD3_PICKS) {
        const level = getWorld3PickLevel(def.key);
        const maxed = level >= def.max;
        const afford = spendable >= 2;

        const row = document.createElement('div');
        row.className = 'ss-row';

        const info = document.createElement('div');
        info.className = 'ss-info';
        const name = document.createElement('div');
        name.className = 'ss-name';
        name.innerHTML = `${def.name} <span class="ss-pips">${pips(level)}</span>`;
        const desc = document.createElement('div');
        desc.className = 'ss-desc';
        desc.textContent = def.desc;
        info.append(name, desc);

        const btn = document.createElement('button');
        btn.className = 'ss-buy';
        btn.dataset.buyBoon = def.key;
        if (maxed) {
            btn.textContent = 'MAX';
            btn.disabled = true;
        } else {
            btn.textContent = '2 ◆';
            btn.disabled = !afford;
            btn.onclick = () => {
                if (buyWorld3Pick(def.key, player)) {
                    showToast(`${def.name} ${getWorld3PickLevel(def.key)} — ${def.desc}`);
                    render(player);
                    restoreBuyFocus(`[data-buy-boon="${def.key}"]`);
                }
            };
        }

        row.append(info, btn);
        rows.append(row);
    }
}

export function openShardShop(player) {
    let root = document.getElementById('shard-shop');
    if (root) {
        render(player);
        return;
    }

    root = document.createElement('div');
    root.id = 'shard-shop';
    root.innerHTML = `
        <div class="ss-backdrop"></div>
        <div class="ss-panel" role="dialog" aria-label="Shard shop">
            <div class="ss-head"><span>◆ SHARD SHOP</span><button class="ss-close" aria-label="Close">×</button></div>
            <div class="ss-balance"></div>
            <div class="ss-totals"></div>
            <div class="ss-rows"></div>
            <div class="ss-toast" aria-live="polite"></div>
            <div class="ss-note">Shards are finite — 12 in Flowline, 12 in World 1, 12 in World 2, 12 in World 3, plus boss loot. Spend wisely.</div>
        </div>`;
    document.body.appendChild(root);
    root.querySelector('.ss-close').onclick = closeShardShop;
    root.querySelector('.ss-backdrop').onclick = closeShardShop;
    // The panel is DOM, so it outlives the scene unless closed here:
    // a death/portal transition with the shop open would strand it
    // over the next scene, its buy closures capturing the destroyed
    // player. (T/R are gated while a panel is open; this is the
    // backstop for transitions the player doesn't key.)
    player?.scene?.events?.once('shutdown', closeShardShop);
    render(player);
    // Modal lifecycle (domPanels.js): aria-modal, dialog focus, Tab
    // trap, Escape closes (capture, so it never reaches Phaser's
    // keydown-ESC in EscMenu), focus returns to the opener.
    activateModal(root, root.querySelector('.ss-panel'));
}

export function closeShardShop() {
    closeModalById('shard-shop');
}

// The keeper: a bobbing cyan shard crystal near the devil shop in Home.
// Same interactable contract as Shop (interactGroup + isInteractable);
// F / touch Interact within 150px opens the panel.
export default class ShardShop extends Phaser.GameObjects.Container {
    constructor(scene, x, y) {
        super(scene, x, y);

        scene.interactGroup.push(this);
        this.isInteractable = true;

        this.crystal = scene.add.sprite(x, y - 20, 'coin')
            .setTint(0x00ffff)
            .setScale(.5);
        scene.tweens.add({
            targets: this.crystal,
            y: y - 28,
            duration: 1100,
            yoyo: true,
            repeat: -1,
            ease: 'sine.inout',
        });
        this.label = scene.add.text(x, y - 72, 'SHARD SHOP', {
            fontSize: '18px',
            color: '#00ffff',
        }).setOrigin(.5);

        this.collisionZone = scene.add.zone(x, y, 120, 170);
        scene.physics.add.existing(this.collisionZone, true); // true = static body
    }

    interact(player) {
        openShardShop(player);
    }
}
