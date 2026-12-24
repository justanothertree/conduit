// arenaMods.js — Boss Arena challenge modifiers (Arena 2.0/3.0).
//
// Opt-in run terms picked in the arena lobby. NO movement or
// physics modifiers, ever — these touch damage numbers, boss
// cycle timing (boss rateMult, fairness floors still apply
// inside each boss's teleMs), relic activity, and how many
// bosses are in the room. All numbers provisional.
//
// OVERCLOCKED audit (Arena 3.0): this modifier used to be
// labelled FASTER TELEGRAPHS, but rateMult is each boss's whole
// cycle clock — it also speeds the Sniper's sweepSpeed, the
// Counterweight's swingSpeed, the Clockwright's hand, slide /
// drift / dive speeds and volley cadence. The honest name is
// OVERCLOCKED; the old 'fastTele' key is aliased everywhere a
// stored PB key or a wire payload can still carry it.
//
// The active set lives on the scene (scene.arenaModifiers, an
// array of keys) so the existing damage hooks can read it
// live without a save round-trip: WeaponBase.shardDamageMult
// and playerHealth multiply these in, relics.js gates on
// noRelics. Modifiers are the picking client's run terms: in
// multiplayer the host's duo/overclocked terms sync through
// the normal boss constructs, while damage/relic terms apply
// to each client's own toggles (guests set theirs in the lobby
// before the host starts). PBs/medals are local, so that
// asymmetry only ever competes with yourself.
import { masterySummary } from "./bestiary.js";

export const ARENA_MODIFIERS = [
    { key: 'noRelics', label: 'NO RELICS',
      desc: 'relics inert this run' },
    { key: 'glassCannon', label: 'GLASS CANNON',
      desc: 'deal x1.5, take x2 (provisional)' },
    { key: 'overclocked', label: 'OVERCLOCKED',
      desc: 'boss cycle x0.75 — telegraphs, sweeps and swings '
        + 'all faster (fairness floors still apply)' },
    { key: 'duo', label: 'TAG-TEAM DUO',
      desc: 'practice only: next roster boss joins the fight' },
    // Mastery-gated challenge variants (Wave 2.0): unlocked by
    // Bestiary Gold count, challenge/cosmetic only — no core
    // mode, boss, or reward is gated behind them, and they
    // carry their own PB keys like every modifier combo.
    { key: 'farDuo', label: 'FAR DUO',
      desc: 'practice only: a boss six roster slots away joins '
        + 'the fight (mastery challenge)',
      masteryGold: 3 },
    { key: 'overclocked2', label: 'OVERCLOCKED+',
      desc: 'boss cycle x0.60 — telegraphs, sweeps and swings '
        + 'all faster (fairness floors still apply; mastery '
        + 'challenge, does not stack with OVERCLOCKED)',
      masteryGold: 6 },
];

// Gold count a modifier needs (0 = always open). Read from the
// local bestiary record; guests gate on their OWN record for
// their own damage/relic terms, the host's pick gates the
// shared terms (duo pairing / boss cycle) as before.
export function arenaModGoldRequired(key) {
    return ARENA_MODIFIERS.find((m) => m.key === key)
        ?.masteryGold ?? 0;
}
export function arenaModUnlocked(key, flags) {
    const need = arenaModGoldRequired(key);
    if (!need) return true;
    return masterySummary(flags?.bestiary).goldCount >= need;
}
// Drop locked mastery mods from a pick (defense in depth: the
// lobby disables them, a stale selection or forged spec must
// not start a locked challenge).
export function filterUnlockedMods(keys, flags) {
    return normalizeArenaMods(keys)
        .filter((k) => arenaModUnlocked(k, flags));
}

export const ARENA_MOD_KEYS = ARENA_MODIFIERS.map((m) => m.key);

// Legacy key alias: pre-rename saves / wire payloads carry
// 'fastTele'. Normalize on every read path so the modifier
// keeps working and PB keys converge on the new name.
export function normalizeArenaModKey(key) {
    return key === 'fastTele' ? 'overclocked' : key;
}

export function normalizeArenaMods(keys) {
    const out = [];
    for (const k of keys ?? []) {
        const n = normalizeArenaModKey(k);
        if (ARENA_MOD_KEYS.includes(n) && !out.includes(n)) out.push(n);
    }
    return out;
}

export function arenaModActive(scene, key) {
    return !!scene && Array.isArray(scene.arenaModifiers)
        && scene.arenaModifiers
            .some((k) => normalizeArenaModKey(k) === key);
}

// Canonical PB key for a modifier set: sorted keys joined, or
// 'standard' for none. Duo is practice-only, so gauntlet keys
// never carry it (BossArena strips it there).
export function arenaModKey(keys) {
    const clean = ARENA_MOD_KEYS
        .filter((k) => normalizeArenaMods(keys).includes(k));
    return clean.length ? clean.join('+') : 'standard';
}

// Rewrite a stored PB key's legacy fastTele token to
// overclocked, preserving token order (arenaModKey order is
// ARENA_MODIFIERS order; overclocked sits where fastTele did,
// so a straight token swap stays canonical).
export function migrateArenaModBestKey(key) {
    return String(key).split(':')
        .map((seg) => seg.split('+')
            .map((tok) => normalizeArenaModKey(tok)).join('+'))
        .join(':');
}

export function arenaDamageMult(scene) {
    return arenaModActive(scene, 'glassCannon') ? 1.5 : 1;
}

export function arenaDamageTakenMult(scene) {
    return arenaModActive(scene, 'glassCannon') ? 2 : 1;
}

// Boss cycle rate multiplier (boss.rateMult shape: lower is
// faster). Applied at spawn in BossArena; each boss's teleMs
// floor still bounds the telegraph, so no telegraph can shrink
// past its fairness floor — but sweeps/swings/cadence speed up
// too, which is why the modifier is called OVERCLOCKED.
export function arenaTeleRateMult(scene) {
    // Strongest wins; OVERCLOCKED+ never stacks with
    // OVERCLOCKED (x0.45 would outrun telegraph floors'
    // intent — floors still bound each telegraph either way).
    if (arenaModActive(scene, 'overclocked2')) return 0.60;
    return arenaModActive(scene, 'overclocked') ? 0.75 : 1;
}

// Duo partner roster offset: TAG-TEAM DUO is the next boss,
// FAR DUO (mastery) is six slots away. 0 = no duo.
export function arenaDuoOffset(mods) {
    const clean = normalizeArenaMods(mods);
    if (clean.includes('farDuo')) return 6;
    if (clean.includes('duo')) return 1;
    return 0;
}
