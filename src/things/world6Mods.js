import GameManager from "./GameManager.js";
import "../domStuff/world3Picks.css";
import { activateModal, closeModalById } from "../domStuff/domPanels.js";

// WORLD 6 weapon mods — the loot tier that forces a build choice.
//
// Unlike the World 3 picks (stacking levels), a mod is a single
// active choice: exactly ONE of the three is equipped, and taking
// another replaces it. Each World 6 checkpoint offers the choice
// once per save (claim per checkpoint index, like World 3), so a
// run can re-spec at each checkpoint it hasn't claimed — but
// never stack. The trade-offs are real in both directions:
//
//   Ember — +35% weapon damage, +25% cooldowns. Heavy hits for
//     the Counterweight's short stuck window; slow between them.
//   Gale — −30% cooldowns, −15% damage. Tempo for Percher
//     punish windows and add-clear; weaker per hit.
//   Thorn — −20% damage taken, +15% cooldowns. Survival for the
//     swing bands; your damage pace pays for it.
//
// Effects read live from the save: WeaponBase.shardDamageMult() /
// shardCooldownMult() multiply in Ember/Gale/Thorn factors,
// playerTakeDamage multiplies in Thorn. sanitizeUpgrades keeps
// only a known mod key + strict-boolean claims (GameManager.js).
export const WORLD6_MODS = [
    { key: 'ember', name: 'Ember Mod', desc: '+35% weapon damage, +25% cooldowns' },
    { key: 'gale', name: 'Gale Mod', desc: '−30% cooldowns, −15% weapon damage' },
    { key: 'thorn', name: 'Thorn Mod', desc: '−20% damage taken, +15% cooldowns' },
];

const MOD_KEYS = WORLD6_MODS.map((m) => m.key);
const CHECKPOINT_COUNT = 4; // World 6 has 4 checkpoints (indices 0..3)

export function activeWorld6Mod() {
    const mod = GameManager.upgrades?.world6Mod;
    return MOD_KEYS.includes(mod) ? mod : null;
}

export function world6ModDamageMult(mod = activeWorld6Mod()) {
    return mod === 'ember' ? 1.35 : mod === 'gale' ? 0.85 : 1;
}

export function world6ModCooldownMult(mod = activeWorld6Mod()) {
    return mod === 'ember' ? 1.25
        : mod === 'gale' ? 0.7
        : mod === 'thorn' ? 1.15 : 1;
}

export function world6ModDamageTakenMult(mod = activeWorld6Mod()) {
    return mod === 'thorn' ? 0.8 : 1;
}

export function hasUnclaimedWorld6Mod(index) {
    const claims = GameManager.upgrades?.world6ModClaims ?? {};
    return claims[index] !== true;
}

// Equip `key` as the one active mod, spending checkpoint `index`'s
// claim. Replaces whatever was equipped — that replacement IS the
// build choice.
export function claimWorld6Mod(index, key) {
    if (!MOD_KEYS.includes(key)) return false;
    if (index < 0 || index >= CHECKPOINT_COUNT) return false;
    const u = GameManager.upgrades;
    if (!u.world6ModClaims) u.world6ModClaims = {};
    if (u.world6ModClaims[index] === true) return false;
    u.world6Mod = key;
    u.world6ModClaims[index] = true;
    GameManager.save();
    return true;
}

// Checkpoint mod panel: same DOM construction as the World 3 pick
// panel (phone-reliable taps, modal lifecycle, invulnerable while
// choosing). Closing without choosing leaves the claim unclaimed
// and re-offers on scene restart, like World 3.
let modPanelPlayer = null;

export function openWorld6ModPanel({ checkpointIndex, scene } = {}) {
    modPanelPlayer = scene?.player ?? modPanelPlayer;
    if (modPanelPlayer) modPanelPlayer._pickPanelInvuln = true;
    let root = document.getElementById('world6-mod');
    if (root) {
        renderModPanel(root, checkpointIndex);
        return;
    }
    root = document.createElement('div');
    root.id = 'world6-mod';
    root.innerHTML = `
        <div class="wp-backdrop"></div>
        <div class="wp-panel" role="dialog" aria-label="World 6 weapon mod">
            <div class="wp-head"><span>⚖ WEAPON MOD</span><button class="wp-close" aria-label="Close">×</button></div>
            <div class="wp-sub">One mod at a time — taking a new one replaces the old.</div>
            <div class="wp-options"></div>
            <div class="wp-note">Each World 6 checkpoint offers one choice. Your mod persists in your save and works everywhere.</div>
        </div>`;
    document.body.appendChild(root);
    root.querySelector('.wp-close').onclick = closeWorld6ModPanel;
    // Backdrop tap closes without choosing, like the World 3 pick
    // panel and every other DOM panel — on a phone the × is the
    // smallest target on screen.
    root.querySelector('.wp-backdrop').onclick = closeWorld6ModPanel;
    scene?.events?.once('shutdown', closeWorld6ModPanel);
    renderModPanel(root, checkpointIndex);
    activateModal(root, root.querySelector('.wp-panel'), null,
        clearModPanelInvuln);
}

function renderModPanel(root, checkpointIndex) {
    const active = activeWorld6Mod();
    const options = root.querySelector('.wp-options');
    options.innerHTML = '';
    for (const def of WORLD6_MODS) {
        const btn = document.createElement('button');
        btn.className = 'wp-option';
        btn.innerHTML = `
            <span class="wp-name">${def.name}${active === def.key ? ' ● equipped' : ''}</span>
            <span class="wp-desc">${def.desc}</span>`;
        btn.onclick = () => {
            if (claimWorld6Mod(checkpointIndex, def.key)) {
                closeWorld6ModPanel();
            }
        };
        options.appendChild(btn);
    }
}

function clearModPanelInvuln() {
    if (modPanelPlayer) {
        modPanelPlayer._pickPanelInvuln = false;
        modPanelPlayer = null;
    }
}

export function closeWorld6ModPanel() {
    closeModalById('world6-mod');
    clearModPanelInvuln();
}
