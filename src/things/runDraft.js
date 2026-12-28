// runDraft.js — pick-1-of-3 relic/modifier draft (Milestone 2).
//
// One draft system, two homes:
//   * Procgen runs: at depth milestones (ProceduralLevel) the
//     player picks 1 of 3 RUN RELICS — temporary trigger
//     relics that live on scene.runRelics for that run only.
//     Each client picks its own (procs are owner-local, see
//     synergyRuntime.js), so co-op needs no draft sync and a
//     guest is never stalled by the host reading cards.
//   * Wave Survival: the between-wave hand (waveDraft.js
//     perks) now deals 2 perk cards + 1 run-relic card while
//     unpicked trigger relics remain, else 3 perks. The pick
//     stays host-chosen and party-wide: run relics sync in
//     the arena 'draft'/'perks' packets like perk counts.
//
// Rules (standing): run relics are TRIGGER relics only — no
// passive multipliers, so the relic pair cap (x1.21) and the
// shared proc budget (x1.29 bound) are untouched no matter
// how many a run collects; no movement effects, ever. They
// are never saved and never grant ownership (milestone
// grants in relics.js are the permanent path). Inert on
// race/community/Daily: procgen draft points do not exist on
// the Daily Map at all (excluded, not cosmetic — the Daily
// board is a leaderboard), and synergyRuntime's leaderboard
// gate suppresses procs there regardless.
//
// This module is pure logic (imports only the pure
// loadoutSynergy + waveDraft pools) so node tests and the
// server allowlist mirror can share the card keys.
import { RELIC_TRIGGERS } from './loadoutSynergy.js';
import { draftOffer } from './waveDraft.js';
import { WEAPON_DEFS } from '../weapons/weaponDefs.js';

export const TRIGGER_RELIC_KEYS = RELIC_TRIGGERS.map((t) => t.relic);

// Card keys: 'runrelic_<relicKey>' for relic cards; modifier
// fillers when the relic pool runs dry (late wave runs).
export const RUN_RELIC_CARD_PREFIX = 'runrelic_';
export const DRAFT_MODIFIERS = [
    { key: 'draft_heal', icon: '✚', name: 'FIELD DRESSING',
      desc: 'Heal 25 HP now.', consumable: true },
    { key: 'draft_rally', icon: '❖', name: 'SECOND WIND',
      desc: 'Heal 50 HP now.', consumable: true },
    { key: 'draft_feast', icon: '✦', name: 'FULL RESTORE',
      desc: 'Heal 100 HP now.', consumable: true },
];
export const RUN_DRAFT_CARD_KEYS = [
    ...TRIGGER_RELIC_KEYS.map((k) => RUN_RELIC_CARD_PREFIX + k),
    ...DRAFT_MODIFIERS.map((m) => m.key),
];

export function isRunRelicCard(key) {
    return typeof key === 'string'
        && key.startsWith(RUN_RELIC_CARD_PREFIX)
        && TRIGGER_RELIC_KEYS.includes(
            key.slice(RUN_RELIC_CARD_PREFIX.length));
}
export function relicKeyForCard(key) {
    return isRunRelicCard(key)
        ? key.slice(RUN_RELIC_CARD_PREFIX.length) : null;
}

// Whitelist a runRelics list from the wire / a scene: known
// trigger-relic keys only, deduped, capped at the pool size.
export function sanitizeRunRelics(v) {
    if (!Array.isArray(v)) return [];
    return [...new Set(v.filter(
        (k) => TRIGGER_RELIC_KEYS.includes(k)))]
        .slice(0, TRIGGER_RELIC_KEYS.length);
}

// Deterministic RNG (same FNV+mulberry shape as waveDraft's
// draftRng) so host, guest, and tests derive the same hand.
function draftRng(seedText) {
    let a = 2166136261 >>> 0;
    for (const ch of String(seedText)) {
        a ^= ch.codePointAt(0);
        a = Math.imul(a, 16777619);
    }
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Trigger relics still draftable: not equipped (a loan of a
// relic you already wear is a dead card) and not already
// picked this run.
export function draftableRelics({ equipped = [], runRelics = [] } = {}) {
    const have = new Set([...equipped, ...sanitizeRunRelics(runRelics)]);
    return TRIGGER_RELIC_KEYS.filter((k) => !have.has(k));
}

// Procgen hand: 3 cards, relics first, modifier fillers only
// when fewer than 3 relics remain. Deterministic per
// seed+point+run state.
export function runRelicOffer({ equipped = [], runRelics = [],
    seedKey = '', point = 0 } = {}) {
    const pool = draftableRelics({ equipped, runRelics });
    const rng = draftRng(`run-draft:${seedKey}:${point}:`
        + sanitizeRunRelics(runRelics).join(','));
    const offer = [];
    while (offer.length < 3 && pool.length) {
        offer.push(RUN_RELIC_CARD_PREFIX
            + pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    }
    for (const m of DRAFT_MODIFIERS) {
        if (offer.length >= 3) break;
        if (!offer.includes(m.key)) offer.push(m.key);
    }
    return offer;
}

// Wave hand: 2 perk cards + 1 run-relic card while relics
// remain draftable; the relic card's slot is seeded so it is
// not always third. Falls back to the classic 3-perk hand.
export function waveDraftHand(counts, wave, seedKey = '',
    { equipped = [], runRelics = [] } = {}) {
    const perks = draftOffer(counts, wave, seedKey);
    const pool = draftableRelics({ equipped, runRelics });
    if (!pool.length) return perks;
    const rng = draftRng(`wave-relic:${seedKey}:${wave}:`
        + sanitizeRunRelics(runRelics).join(','));
    const relic = pool[Math.floor(rng() * pool.length)];
    const hand = perks.slice(0, 2);
    hand.splice(Math.floor(rng() * 3), 0,
        RUN_RELIC_CARD_PREFIX + relic);
    return hand;
}

// Apply a pick. Returns { runRelics, consumable } or null for
// an unknown / already-held relic card (stale or forged pick
// cannot stack a relic twice). Modifier cards resolve as
// consumables and do not persist.
export function applyRunDraftPick(runRelics, cardKey) {
    const clean = sanitizeRunRelics(runRelics);
    const relic = relicKeyForCard(cardKey);
    if (relic) {
        if (clean.includes(relic)) return null;
        return { runRelics: [...clean, relic], consumable: null };
    }
    if (DRAFT_MODIFIERS.some((m) => m.key === cardKey)) {
        return { runRelics: clean, consumable: cardKey };
    }
    return null;
}

// Card display def for a draft card key (relic or modifier).
// Relic name/desc come from the trigger def; the caller adds
// the "run only" framing.
export function runDraftCardDef(cardKey) {
    const relic = relicKeyForCard(cardKey);
    if (relic) {
        const t = RELIC_TRIGGERS.find((d) => d.relic === relic);
        return { key: cardKey, icon: '◆', name: t.name.toUpperCase(),
            desc: t.desc, relic };
    }
    const m = DRAFT_MODIFIERS.find((d) => d.key === cardKey);
    return m ? { ...m, relic: null } : null;
}

// --- Finale draft (Milestone B) ----------------------------------
// Clearing the optional procgen boss finale (a boss module in
// the annex) grants one more pick-1-of-3 hand for the REST of
// that run: a run weapon (replaces Slot 2 until the run ends,
// never saved — ProceduralLevel snapshots/restores the real
// loadout), a run relic, and a heal filler, in seeded order.
// Daily excluded by the caller (no finale draft at all, relics
// inert); each client drafts its own, like the depth drafts.
export const RUN_WEAPON_CARD_PREFIX = 'runweapon_';
export const RUN_WEAPON_KEYS = WEAPON_DEFS.map((w) => w.key);

export function isRunWeaponCard(key) {
    return typeof key === 'string'
        && key.startsWith(RUN_WEAPON_CARD_PREFIX)
        && RUN_WEAPON_KEYS.includes(
            key.slice(RUN_WEAPON_CARD_PREFIX.length));
}
export function weaponKeyForCard(key) {
    return isRunWeaponCard(key)
        ? key.slice(RUN_WEAPON_CARD_PREFIX.length) : null;
}
export function sanitizeRunWeapon(v) {
    return RUN_WEAPON_KEYS.includes(v) ? v : null;
}

// Finale hand: 1 weapon card (a weapon in neither slot), 1
// run-relic card while any remain draftable, heal fillers to
// 3. Deterministic per seed+run state, slot order seeded.
export function finaleDraftOffer({ equipped = [], runRelics = [],
    weapons = [], seedKey = '' } = {}) {
    const rng = draftRng(`finale-draft:${seedKey}:`
        + sanitizeRunRelics(runRelics).join(',')
        + `:${weapons.join(',')}`);
    const weaponPool = RUN_WEAPON_KEYS.filter(
        (k) => !weapons.includes(k));
    const offer = [];
    if (weaponPool.length) {
        offer.push(RUN_WEAPON_CARD_PREFIX
            + weaponPool[Math.floor(rng() * weaponPool.length)]);
    }
    const relicPool = draftableRelics({ equipped, runRelics });
    if (relicPool.length) {
        offer.push(RUN_RELIC_CARD_PREFIX
            + relicPool[Math.floor(rng() * relicPool.length)]);
    }
    for (const m of DRAFT_MODIFIERS) {
        if (offer.length >= 3) break;
        if (!offer.includes(m.key)) offer.push(m.key);
    }
    // Seeded shuffle so the weapon is not always first.
    for (let i = offer.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [offer[i], offer[j]] = [offer[j], offer[i]];
    }
    return offer.slice(0, 3);
}

// Finale pick: weapon cards return { weapon } for the caller
// to equip run-scoped; relic/heal picks reuse the run-draft
// application. Unknown/forged cards return null.
export function applyFinaleDraftPick(runRelics, cardKey) {
    const weapon = weaponKeyForCard(cardKey);
    if (weapon) {
        return { runRelics: sanitizeRunRelics(runRelics),
            consumable: null, weapon };
    }
    const applied = applyRunDraftPick(runRelics, cardKey);
    return applied ? { ...applied, weapon: null } : null;
}

export function finaleDraftCardDef(cardKey) {
    const weapon = weaponKeyForCard(cardKey);
    if (weapon) {
        const def = WEAPON_DEFS.find((w) => w.key === weapon);
        return { key: cardKey, icon: '⚔',
            name: def.label.toUpperCase(),
            desc: `${def.desc} Replaces Slot 2 for this run only.`,
            relic: null, weapon };
    }
    const def = runDraftCardDef(cardKey);
    return def ? { ...def, weapon: null } : null;
}
