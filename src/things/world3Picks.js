import GameManager from "./GameManager.js";
import "../domStuff/world3Picks.css";
import { activateModal, closeModalById } from "../domStuff/domPanels.js";

// WORLD 3 progression picks — Surge / Guard / Focus.
//
// The player picks 1 of 3 upgrades at each World 3 checkpoint (one
// free pick per checkpoint, once per save) and can buy further levels
// in the shard shop (2 shards per level, cap 3). The picks carry over
// between runs: they live in GameManager.upgrades (world3Picks /
// world3PickClaims), save-validated like the shard-shop lines —
// sanitizeUpgrades clamps levels to 0..3 and claims to strict
// booleans on the 4 checkpoint indices, so legit saves load
// identically and hand-edited values degrade to defaults.
//
// The three picks (design call — the spec left the choices open):
//   Surge — +20% weapon damage per level. The damage pick: the
//     Sentinel and the Aegis both reward hitting hard in a short
//     window, so a damage level is the aggressive answer.
//   Guard — -10% damage taken per level. The survival pick: the
//     skyfall rain and the Needler needles both chip constantly, so
//     a Guard level is the patient answer.
//   Focus — -15% weapon cooldowns per level. The tempo pick: the
//     Wisp's 1.2s solid window rewards fast throws, so a Focus level
//     is the answer to the ghost.
// Each pick maps onto one of the three new enemies' counters (burst /
// cooldown / ranged) without duplicating the shard-shop lines: Surge
// stacks with the shop Damage line (both multiply, read live), Focus
// stacks with the shop Cooldown line, Guard is the only
// damage-reduction in the game.
//
// Effects are read live from the save (no apply step, no re-equip):
// WeaponBase.shardDamageMult()/shardCooldownMult() multiply in the
// Surge/Focus factors, playerTakeDamage multiplies in Guard. A pick
// bought mid-run applies to the next swing / next hit.
export const WORLD3_PICKS = [
    { key: 'surge', name: 'Surge', desc: '+20% weapon damage per level', max: 3 },
    { key: 'guard', name: 'Guard', desc: '−10% damage taken per level', max: 3 },
    { key: 'focus', name: 'Focus', desc: '−15% weapon cooldowns per level', max: 3 },
];

const PICK_KEYS = ['surge', 'guard', 'focus'];
const CHECKPOINT_COUNT = 4; // World 3 has 4 checkpoints (indices 0..3)
const SHOP_COST = 2;        // shards per shop-bought level

// Lazily initialize the pick state on saves that predate it (same
// shape as shardShopLevels()).
export function world3PickLevels() {
    const u = GameManager.upgrades;
    if (!u.world3Picks) u.world3Picks = { surge: 0, guard: 0, focus: 0 };
    for (const key of PICK_KEYS) {
        if (u.world3Picks[key] === undefined) u.world3Picks[key] = 0;
    }
    if (!u.world3PickClaims) u.world3PickClaims = {};
    if (!u.shardsSpent) u.shardsSpent = [];
    return u.world3Picks;
}

export function getWorld3PickLevel(key) {
    const lvl = GameManager.upgrades?.world3Picks?.[key];
    return typeof lvl === 'number' && Number.isFinite(lvl)
        ? Math.max(0, Math.min(3, Math.floor(lvl))) : 0;
}

// Pure multiplier math, factored out for the harness: Surge ×(1+0.20·lvl),
// Focus ×(1−0.15·lvl) floored at 0.25 (a 0.55 floor at max level would
// be the naive product; the floor only binds on hand-edited saves),
// Guard ×(1−0.10·lvl) floored at 0.1.
export function world3PickDamageMult(level = getWorld3PickLevel('surge')) {
    return 1 + 0.2 * level;
}

export function world3PickCooldownMult(level = getWorld3PickLevel('focus')) {
    return Math.max(0.25, 1 - 0.15 * level);
}

export function world3PickDamageTakenMult(level = getWorld3PickLevel('guard')) {
    return Math.max(0.1, 1 - 0.1 * level);
}

// Is any pick still below its cap? When all three are maxed (shop
// purchases can max them before every checkpoint claim is taken), a
// checkpoint claim can never succeed — claimWorld3Pick rejects capped
// picks — so offering the panel would show three disabled options the
// player has to dismiss at every unclaimed checkpoint, every run.
export function hasAvailableWorld3Pick() {
    return PICK_KEYS.some((key) => getWorld3PickLevel(key) < 3);
}

// Checkpoint claims: has this checkpoint's free pick been taken?
export function hasUnclaimedWorld3Pick(index) {
    const claims = GameManager.upgrades?.world3PickClaims ?? {};
    return claims[index] !== true;
}

export function claimWorld3Pick(index, key) {
    if (!PICK_KEYS.includes(key)) return false;
    if (index < 0 || index >= CHECKPOINT_COUNT) return false;
    const levels = world3PickLevels();
    const claims = GameManager.upgrades.world3PickClaims;
    if (claims[index] === true) return false; // already claimed
    if (levels[key] >= 3) return false;       // capped
    levels[key] += 1;
    claims[index] = true;
    GameManager.save();
    return true;
}

// Shard-shop purchase: 2 shards per level, cap 3. Same spend pool as
// the shard-shop lines (collectedItems minus shardsSpent) — a boon
// level costs real shards, so the shop stays a build choice.
export function spendableWorld3ShardIds() {
    const spent = new Set(GameManager.upgrades?.shardsSpent ?? []);
    return (GameManager.collectedItems ?? []).filter((id) => !spent.has(id));
}

export function buyWorld3Pick(key, player) {
    if (!PICK_KEYS.includes(key)) return false;
    const levels = world3PickLevels();
    if (levels[key] >= 3) return false;
    const pool = spendableWorld3ShardIds();
    if (pool.length < SHOP_COST) return false;
    GameManager.upgrades.shardsSpent.push(...pool.slice(0, SHOP_COST));
    levels[key] += 1;
    GameManager.save();
    player?.scene?.sound?.play('shopInteractFinish');
    return true;
}

// Checkpoint pick panel: a DOM overlay (not canvas) so taps land
// reliably on phones — same construction as the shard shop
// (z-index 20, above the touch overlay). One free pick per checkpoint:
// the option buttons show the current level as pips, maxed options
// are disabled, and picking closes the panel. Closing without picking
// (×, backdrop, Esc) leaves the claim unclaimed — the checkpoint's
// pickOffered guard (checkpoint.js) won't re-offer it in the same
// scene instance, but a scene restart (death/respawn, re-entry)
// offers it again, and the shard shop sells the same levels anyway.
// The player currently protected by the open pick panel (see
// openWorld3PickPanel). Module-level so every close path clears the
// same flag it set.
let pickPanelPlayer = null;

export function openWorld3PickPanel({ checkpointIndex, scene, title = '◆ CHECKPOINT BOON', subtitle = 'Choose one — it carries over between runs.' } = {}) {
    // Invulnerable while choosing: the world doesn't pause for the
    // DOM panel, so a checkpoint pick next to live enemies was a
    // free hit. The flag is read at the damage gate
    // (playerHealth.playerTakeDamage); closeWorld3PickPanel clears
    // it on every exit path (pick, ×, backdrop, Esc, scene shutdown).
    pickPanelPlayer = scene?.player ?? pickPanelPlayer;
    if (pickPanelPlayer) pickPanelPlayer._pickPanelInvuln = true;
    let root = document.getElementById('world3-pick');
    if (root) {
        renderPickPanel(root, checkpointIndex);
        return;
    }
    root = document.createElement('div');
    root.id = 'world3-pick';
    root.innerHTML = `
        <div class="wp-backdrop"></div>
        <div class="wp-panel" role="dialog" aria-label="World 3 checkpoint boon">
            <div class="wp-head"><span>${title}</span><button class="wp-close" aria-label="Close">×</button></div>
            <div class="wp-sub"></div>
            <div class="wp-options"></div>
            <div class="wp-note">Picks persist in your save. Each checkpoint grants one free pick; the shard shop sells further levels for 2 ◆ each.</div>
        </div>`;
    document.body.appendChild(root);
    root.querySelector('.wp-sub').textContent = subtitle;
    root.querySelector('.wp-close').onclick = closeWorld3PickPanel;
    root.querySelector('.wp-backdrop').onclick = closeWorld3PickPanel;
    // The panel is DOM, so it outlives the scene unless closed here:
    // dying with it open (the world doesn't pause) then respawning
    // would strand it over the restarted scene / Home, still
    // claimable there. The claim stays unclaimed and re-offers on
    // re-entry, same as closing without picking.
    scene?.events?.once('shutdown', closeWorld3PickPanel);
    renderPickPanel(root, checkpointIndex);
    // Modal lifecycle (domPanels.js): aria-modal, dialog focus, Tab
    // trap, Escape closes (capture, so it never reaches Phaser's
    // keydown-ESC in EscMenu), focus returns to the opener. onClose
    // clears the invulnerability flag on every exit path.
    activateModal(root, root.querySelector('.wp-panel'), null,
        clearPickPanelInvuln);
}

function pips(level) {
    return '●'.repeat(level) + '○'.repeat(3 - level);
}

function renderPickPanel(root, checkpointIndex) {
    const levels = world3PickLevels();
    const options = root.querySelector('.wp-options');
    options.innerHTML = '';
    for (const def of WORLD3_PICKS) {
        const level = levels[def.key];
        const maxed = level >= def.max;
        const btn = document.createElement('button');
        btn.className = 'wp-option';
        btn.disabled = maxed;
        btn.innerHTML = `
            <span class="wp-name">${def.name} <span class="wp-pips">${pips(level)}</span></span>
            <span class="wp-desc">${def.desc}${maxed ? ' — MAX' : ''}</span>`;
        btn.onclick = () => {
            if (claimWorld3Pick(checkpointIndex, def.key)) {
                closeWorld3PickPanel();
            }
        };
        options.appendChild(btn);
    }
}

function clearPickPanelInvuln() {
    if (pickPanelPlayer) {
        pickPanelPlayer._pickPanelInvuln = false;
        pickPanelPlayer = null;
    }
}

export function closeWorld3PickPanel() {
    closeModalById('world3-pick');
    // Backstop: if the root was already gone (or had no modal
    // entry), onClose never ran — never leave the flag set.
    clearPickPanelInvuln();
}
