// loadoutPanel.js — pause-menu LOADOUT screen: relics (equip up
// to 2), weapon mods (read-only; re-spec at W6/W7 checkpoints),
// equipped weapons, and per-world completion (shards x/12, boss
// beaten, all-shards bonus). DOM panel like the shard shop / mod
// panel: phone-reliable taps, modal lifecycle via domPanels.js,
// 52px+ touch targets, safe-area padding, focus-visible outlines
// (loadout.css). Opened from EscMenu's LOADOUT entry; the game
// scene is already paused by the Esc menu, and isDomPanelOpen
// gates game input while this is up.

import GameManager from "../things/GameManager.js";
import "./loadout.css";
import { RELICS, RELIC_EQUIP_MAX, ownsRelic, isRelicEquipped,
    toggleRelicEquip } from "../things/relics.js";
import { WORLD6_MODS, activeWorld6Mod, activeWorld7Mod }
    from "../things/world6Mods.js";
import { activateModal, closeModalById } from "./domPanels.js";
import { WEAPON_DEFS, weaponLabel } from "../weapons/weaponDefs.js";
import { equippedRelics } from "../things/relics.js";
import { synergyCallouts } from "../things/loadoutSynergy.js";

// Per-world progress rows. shardPrefix feeds the ◆ x/12 count
// (boss-loot ids use other prefixes, so they never inflate it);
// bossFlag is the world boss's first-kill flag (World 2 has no
// boss); completeFlag is the all-shards bonus flag where one
// exists (W6/W7 have none yet — shown as shards + boss only).
const WORLDS = [
    { name: 'Flowline', prefix: 'flow-', bossFlag: 'bossRewardPaid', completeFlag: 'flowComplete' },
    { name: 'World 1', prefix: 'w1-', bossFlag: 'boss2RewardPaid', completeFlag: 'world1Complete' },
    { name: 'World 2', prefix: 'w2-', bossFlag: null, completeFlag: 'world2Complete' },
    { name: 'World 3', prefix: 'w3-', bossFlag: 'boss3RewardPaid', completeFlag: 'world3Complete' },
    { name: 'World 4', prefix: 'w4-', bossFlag: 'boss9RewardPaid', completeFlag: 'world4Complete' },
    { name: 'World 5', prefix: 'w5-', bossFlag: 'boss13RewardPaid', completeFlag: 'world5Complete' },
    { name: 'World 6', prefix: 'w6-', bossFlag: 'boss14RewardPaid', completeFlag: 'world6Complete' },
    { name: 'World 7', prefix: 'w7-', bossFlag: 'boss15RewardPaid', completeFlag: 'world7Complete' },
    { name: 'World 8', prefix: 'w8-', bossFlag: 'boss16RewardPaid', completeFlag: 'world8Complete' },
    { name: 'World 9', prefix: 'w9-', bossFlag: 'boss17RewardPaid', completeFlag: 'world9Complete' },
    { name: 'World 10', prefix: 'w10-', bossFlag: 'boss18RewardPaid', completeFlag: 'world10Complete' },
];

let loadoutPlayer = null;
// The scene-shutdown listener registered for the currently open
// panel ({ scene, handler }), removed on close: registering a
// fresh once('shutdown') on every open and never removing it
// stacked one dead listener per open on the scene's emitter for
// the scene's whole life.
let loadoutShutdown = null;
// Whether THIS panel granted _pickPanelInvuln (so close only
// clears a grant it made, never another panel's).
let loadoutGrantedInvuln = false;

function sectionHead(text) {
    const el = document.createElement('div');
    el.className = 'lo-head';
    el.textContent = text;
    return el;
}

function render(root) {
    const body = root.querySelector('.lo-body');
    body.innerHTML = '';
    // The cap note lives outside .lo-body, so without this a
    // "slots full" warning survived the unequip that freed a
    // slot. The cap path sets it without rendering, so clearing
    // here only drops stale text.
    const note = root.querySelector('.lo-note');
    if (note) note.textContent = '';

    // --- Relics: tap to equip/unequip, cap RELIC_EQUIP_MAX ---
    const equippedCount = RELICS.filter((r) => isRelicEquipped(r.key)).length;
    body.append(sectionHead(
        `◆ RELICS — ${equippedCount}/${RELIC_EQUIP_MAX} equipped (tap to toggle)`));
    for (const def of RELICS) {
        const owned = ownsRelic(def.key);
        const equipped = isRelicEquipped(def.key);
        const btn = document.createElement('button');
        btn.className = 'lo-row' + (equipped ? ' lo-equipped' : '');
        btn.dataset.relicKey = def.key;
        btn.setAttribute('aria-pressed', equipped ? 'true' : 'false');
        const name = document.createElement('span');
        name.className = 'lo-name';
        name.textContent = owned
            ? `${def.name}${equipped ? ' ● equipped' : ''}`
            : `${def.world} relic — locked`;
        const desc = document.createElement('span');
        desc.className = 'lo-desc';
        desc.textContent = owned ? def.desc
            : (def.claim ?? `Beat ${def.boss} to claim it`);
        btn.append(name, desc);
        if (!owned) {
            btn.disabled = true;
            btn.setAttribute('aria-disabled', 'true');
        } else {
            btn.onclick = () => {
                if (!toggleRelicEquip(def.key)) {
                    // At cap: say so instead of silently doing nothing.
                    const note = root.querySelector('.lo-note');
                    note.textContent = `Relic slots full (${RELIC_EQUIP_MAX}) — unequip one first.`;
                    return;
                }
                // Max-HP relic changes healthMax: refresh derived
                // stats now (clamps health if the bonus went away).
                loadoutPlayer?.setStats?.();
                render(root);
                // render() rebuilds the rows, so the clicked
                // button is gone and keyboard focus falls to
                // <body> (outside the modal trap). Put it back
                // on this relic's new row, like the inventory
                // talent rows do.
                root.querySelector(
                    `[data-relic-key="${def.key}"]`)
                    ?.focus({ preventScroll: true });
            };
        }
        body.append(btn);
    }
    const relicNote = document.createElement('div');
    relicNote.className = 'lo-sub';
    relicNote.textContent = 'Relics work in every campaign world. '
        + 'They are inert on race, community, and Daily maps. '
        + 'Trigger relics come from Boss Arena / Wave milestones.';
    body.append(relicNote);

    // --- Weapon mods (read-only here) ---
    body.append(sectionHead('⚖ WEAPON MODS — active in Worlds 6+7'));
    const modName = (key) => WORLD6_MODS.find((m) => m.key === key);
    for (const [label, key] of [['Slot 1', activeWorld6Mod()],
        ['Slot 2', activeWorld7Mod()]]) {
        const row = document.createElement('div');
        row.className = 'lo-row lo-static';
        const name = document.createElement('span');
        name.className = 'lo-name';
        name.textContent = `${label}: ${key ? modName(key).name : '— none —'}`;
        const desc = document.createElement('span');
        desc.className = 'lo-desc';
        desc.textContent = key ? modName(key).desc
            : (label === 'Slot 1'
                ? 'Pick one at a World 6 checkpoint'
                : 'Pick one at a World 7 checkpoint');
        row.append(name, desc);
        body.append(row);
    }

    // --- Weapons ---
    const w = GameManager.weapons ?? {};
    body.append(sectionHead('WEAPONS — swap in Inventory (C) or the Boss Arena lobby'));
    for (const [slotLabel, key] of [['Slot 1', w.left],
        ['Slot 2', w.right], ['Aura', w.aura]]) {
        const row = document.createElement('div');
        row.className = 'lo-row lo-static';
        const name = document.createElement('span');
        name.className = 'lo-name';
        name.textContent = `${slotLabel}: ${weaponLabel(key)}`;
        const desc = document.createElement('span');
        desc.className = 'lo-desc';
        desc.textContent = WEAPON_DEFS.find((d) => d.key === key)?.desc
            ?? (key === 'zap' ? 'Automatic zap at the nearest enemy' : '');
        row.append(name, desc);
        body.append(row);
    }

    // --- Synergy callouts (descriptive, no hidden bonuses) ---
    body.append(sectionHead('✦ SYNERGY'));
    for (const line of synergyCallouts({
        left: w.left, right: w.right,
        relicKeys: equippedRelics().map((r) => r.key),
    })) {
        const row = document.createElement('div');
        row.className = 'lo-row lo-static lo-synergy';
        const desc = document.createElement('span');
        desc.className = 'lo-desc';
        desc.textContent = line;
        row.append(desc);
        body.append(row);
    }

    // --- Per-world completion ---
    body.append(sectionHead('WORLD PROGRESS'));
    const found = GameManager.collectedItems ?? [];
    for (const world of WORLDS) {
        const shards = found.filter((id) => typeof id === 'string'
            && id.startsWith(world.prefix)
            && !id.startsWith(`${world.prefix}boss-`)).length;
        const boss = world.bossFlag
            ? (GameManager.flags?.[world.bossFlag] ? 'boss ✓' : 'boss —')
            : 'no boss';
        const complete = GameManager.flags?.[world.completeFlag]
            ? ' · ◆ complete' : '';
        const row = document.createElement('div');
        row.className = 'lo-row lo-static lo-world';
        const name = document.createElement('span');
        name.className = 'lo-name';
        name.textContent = world.name;
        const desc = document.createElement('span');
        desc.className = 'lo-desc';
        desc.textContent = `◆ ${Math.min(shards, 12)}/12 · ${boss}${complete}`;
        row.append(name, desc);
        body.append(row);
    }
}

export function openLoadout(player) {
    loadoutPlayer = player ?? loadoutPlayer;
    let root = document.getElementById('loadout-panel');
    if (root) {
        render(root);
        return;
    }
    // The Esc menu resumes the game scene under this panel, so
    // grant the same pick-panel invulnerability the mod panel
    // uses — equipping gear next to live enemies isn't a free
    // hit. NOT on leaderboard maps (race / community / Daily):
    // there the panel would be a free invulnerability toggle
    // mid-run while the timer keeps running, the same reason
    // relics are inert there. Input is still gated by
    // isDomPanelOpen; the player just takes hits as normal.
    const scene = loadoutPlayer?.scene;
    const leaderboard = !!(scene && (scene.mapMode === 'race'
        || scene.communityMap || scene.dailyMap));
    loadoutGrantedInvuln = !!loadoutPlayer && !leaderboard;
    if (loadoutGrantedInvuln) loadoutPlayer._pickPanelInvuln = true;
    root = document.createElement('div');
    root.id = 'loadout-panel';
    root.innerHTML = `
        <div class="lo-backdrop"></div>
        <div class="lo-panel" role="dialog" aria-label="Loadout and progress">
            <div class="lo-headrow"><span>◆ LOADOUT</span><button class="lo-close" aria-label="Close">×</button></div>
            <div class="lo-body"></div>
            <div class="lo-note" aria-live="polite"></div>
        </div>`;
    document.body.appendChild(root);
    root.querySelector('.lo-close').onclick = closeLoadout;
    root.querySelector('.lo-backdrop').onclick = closeLoadout;
    if (scene?.events) {
        const handler = () => {
            // Firing now: drop the record first so onClose does
            // not off() a listener mid-emit.
            loadoutShutdown = null;
            closeLoadout();
        };
        loadoutShutdown = { scene, handler };
        scene.events.once('shutdown', handler);
    }
    render(root);
    activateModal(root, root.querySelector('.lo-panel'), null, () => {
        if (loadoutGrantedInvuln && loadoutPlayer) {
            loadoutPlayer._pickPanelInvuln = false;
        }
        loadoutGrantedInvuln = false;
        // Normal close (button/backdrop/Escape): unregister the
        // shutdown listener instead of leaving it stacked.
        if (loadoutShutdown) {
            loadoutShutdown.scene.events?.off(
                'shutdown', loadoutShutdown.handler);
            loadoutShutdown = null;
        }
    });
}

export function closeLoadout() {
    closeModalById('loadout-panel');
}
