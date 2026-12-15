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
//
// WORLDS 6+7 ONLY: the multipliers below take the caller's scene
// and return 1 anywhere else (including no scene), so equipped
// mods can't speed up timed runs / leaderboards in other worlds.
// The mods stay equipped in the save; they just do nothing until
// you're back in World 6 or 7, where checkpoints can re-spec.
//
// WORLD 7 second slot (design call): World 7 checkpoints offer a
// SECOND mod slot on top of the World 6 one — two different mods
// active together in Worlds 6+7, never the same mod twice. That
// is the build choice: Ember+Gale (damage at tempo), Ember+Thorn
// (heavy + tanky), or Gale+Thorn (fast + safe). Scope is W6+W7
// for both slots so the pair reads as one build across the two
// mod worlds; everywhere else both are inert, exactly as the
// single mod was outside World 6 before.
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

// Second slot (World 7 checkpoints). Never the same mod as slot 1:
// claim + sanitize both refuse a duplicate pair.
export function activeWorld7Mod() {
    const mod = GameManager.upgrades?.world7Mod;
    return MOD_KEYS.includes(mod) && mod !== activeWorld6Mod()
        ? mod : null;
}

export function activeMods() {
    return [activeWorld6Mod(), activeWorld7Mod()].filter(Boolean);
}

// Scene gate shared by all three multipliers. Accepts a Phaser
// scene (scene.scene.key) or a bare key string; anything else
// (undefined, a UI scene, another world) means no mod effect.
function modActiveIn(scene) {
    const key = typeof scene === 'string' ? scene : scene?.scene?.key;
    return key === 'World6' || key === 'World7';
}

// Both slots multiply together (Ember+Gale damage = 1.35*0.85).
// The optional `mod` argument keeps the old single-mod call shape
// for tests/callers that pin one mod explicitly.
export function world6ModDamageMult(scene, mod = null) {
    if (!modActiveIn(scene)) return 1;
    const mods = mod ? [mod] : activeMods();
    return mods.reduce((acc, m) =>
        acc * (m === 'ember' ? 1.35 : m === 'gale' ? 0.85 : 1), 1);
}

export function world6ModCooldownMult(scene, mod = null) {
    if (!modActiveIn(scene)) return 1;
    const mods = mod ? [mod] : activeMods();
    return mods.reduce((acc, m) => acc * (m === 'ember' ? 1.25
        : m === 'gale' ? 0.7
        : m === 'thorn' ? 1.15 : 1), 1);
}

export function world6ModDamageTakenMult(scene, mod = null) {
    if (!modActiveIn(scene)) return 1;
    const mods = mod ? [mod] : activeMods();
    return mods.reduce((acc, m) => acc * (m === 'thorn' ? 0.8 : 1), 1);
}

export function hasUnclaimedWorld6Mod(index) {
    const claims = GameManager.upgrades?.world6ModClaims ?? {};
    return claims[index] !== true;
}

export function hasUnclaimedWorld7Mod(index) {
    const claims = GameManager.upgrades?.world7ModClaims ?? {};
    return claims[index] !== true;
}

// Equip `key` as the one active mod, spending checkpoint `index`'s
// claim. Replaces whatever was equipped — that replacement IS the
// build choice.
export function claimWorld6Mod(index, key) {
    if (!MOD_KEYS.includes(key)) return false;
    // Re-picking an equipped mod is not a choice: never spend a
    // checkpoint claim on it (the panel disables that option too).
    // Slot 2's mod is also off-limits here — no mod twice.
    if (key === activeWorld6Mod() || key === activeWorld7Mod()) return false;
    if (index < 0 || index >= CHECKPOINT_COUNT) return false;
    const u = GameManager.upgrades;
    if (!u.world6ModClaims) u.world6ModClaims = {};
    if (u.world6ModClaims[index] === true) return false;
    u.world6Mod = key;
    u.world6ModClaims[index] = true;
    GameManager.save();
    return true;
}

// Equip `key` in the second slot, spending World 7 checkpoint
// `index`'s claim. Refuses the slot-1 mod (no mod twice) and
// re-picking the equipped second mod, same as slot 1.
export function claimWorld7Mod(index, key) {
    if (!MOD_KEYS.includes(key)) return false;
    if (key === activeWorld7Mod() || key === activeWorld6Mod()) return false;
    if (index < 0 || index >= CHECKPOINT_COUNT) return false;
    const u = GameManager.upgrades;
    if (!u.world7ModClaims) u.world7ModClaims = {};
    if (u.world7ModClaims[index] === true) return false;
    u.world7Mod = key;
    u.world7ModClaims[index] = true;
    GameManager.save();
    return true;
}

// Checkpoint mod panel: same DOM construction as the World 3 pick
// panel (phone-reliable taps, modal lifecycle, invulnerable while
// choosing). Closing without choosing leaves the claim unclaimed
// and re-offers on scene restart, like World 3.
let modPanelPlayer = null;

export function openWorld6ModPanel({ checkpointIndex, scene, slot = 1 } = {}) {
    modPanelPlayer = scene?.player ?? modPanelPlayer;
    if (modPanelPlayer) modPanelPlayer._pickPanelInvuln = true;
    let root = document.getElementById('world6-mod');
    if (root) {
        renderModPanel(root, checkpointIndex, slot);
        return;
    }
    root = document.createElement('div');
    root.id = 'world6-mod';
    root.innerHTML = `
        <div class="wp-backdrop"></div>
        <div class="wp-panel" role="dialog" aria-label="World 6 weapon mod">
            <div class="wp-head"><span class="wp-title">⚖ WEAPON MOD</span><button class="wp-close" aria-label="Close">×</button></div>
            <div class="wp-sub"></div>
            <div class="wp-options"></div>
            <div class="wp-note"></div>
        </div>`;
    document.body.appendChild(root);
    root.querySelector('.wp-close').onclick = closeWorld6ModPanel;
    // Backdrop tap closes without choosing, like the World 3 pick
    // panel and every other DOM panel — on a phone the × is the
    // smallest target on screen.
    root.querySelector('.wp-backdrop').onclick = closeWorld6ModPanel;
    scene?.events?.once('shutdown', closeWorld6ModPanel);
    renderModPanel(root, checkpointIndex, slot);
    activateModal(root, root.querySelector('.wp-panel'), null,
        clearModPanelInvuln);
}

function renderModPanel(root, checkpointIndex, slot = 1) {
    const slot1 = activeWorld6Mod();
    const slot2 = activeWorld7Mod();
    const active = slot === 2 ? slot2 : slot1;
    const other = slot === 2 ? slot1 : slot2;
    root.querySelector('.wp-title').textContent = slot === 2
        ? '⚖ SECOND MOD SLOT' : '⚖ WEAPON MOD';
    // The dialog's aria-label is baked in at construction as the
    // World 6 slot; keep it in step with the slot being offered so
    // a screen reader doesn't announce the wrong panel in World 7.
    root.querySelector('.wp-panel').setAttribute('aria-label',
        slot === 2 ? 'World 7 second weapon mod slot'
            : 'World 6 weapon mod');
    root.querySelector('.wp-sub').textContent = slot === 2
        ? 'A second mod, active alongside your first — never the same mod twice.'
        : 'One mod in this slot — taking a new one replaces the old.';
    root.querySelector('.wp-note').textContent = slot === 2
        ? 'Each World 7 checkpoint offers one choice. Both mods persist in your save and are active in Worlds 6 and 7.'
        : 'Each World 6 checkpoint offers one choice. Your mods persist in your save and are active in Worlds 6 and 7.';
    const options = root.querySelector('.wp-options');
    options.innerHTML = '';
    for (const def of WORLD6_MODS) {
        const btn = document.createElement('button');
        btn.className = 'wp-option';
        const equipped = active === def.key;
        const inOtherSlot = other === def.key;
        btn.innerHTML = `
            <span class="wp-name">${def.name}${equipped ? ' ● equipped' : inOtherSlot ? ' ● in other slot' : ''}</span>
            <span class="wp-desc">${def.desc}</span>`;
        if (equipped || inOtherSlot) {
            // Already have it: picking it again would burn this
            // checkpoint's claim for nothing. Disabled (the
            // .wp-option:disabled style greys it), aria-disabled
            // for assistive tech, and the click guard below as
            // belt-and-braces (claimWorld6Mod also refuses).
            btn.disabled = true;
            btn.setAttribute('aria-disabled', 'true');
        }
        btn.onclick = () => {
            if (equipped || inOtherSlot) return;
            const claim = slot === 2 ? claimWorld7Mod : claimWorld6Mod;
            if (claim(checkpointIndex, def.key)) {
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
