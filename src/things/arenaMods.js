// arenaMods.js — Boss Arena challenge modifiers (Arena 2.0).
//
// Opt-in run terms picked in the arena lobby. NO movement or
// physics modifiers, ever — these touch damage numbers,
// telegraph timing (boss rateMult, fairness floors still
// apply inside each boss's teleMs), relic activity, and how
// many bosses are in the room. All numbers provisional.
//
// The active set lives on the scene (scene.arenaModifiers, an
// array of keys) so the existing damage hooks can read it
// live without a save round-trip: WeaponBase.shardDamageMult
// and playerHealth multiply these in, relics.js gates on
// noRelics. Modifiers are the picking client's run terms: in
// multiplayer the host's duo/telegraph terms sync through the
// normal boss constructs, while damage/relic terms apply to
// each client's own toggles (guests set theirs in the lobby
// before the host starts). PBs/medals are local, so that
// asymmetry only ever competes with yourself.
export const ARENA_MODIFIERS = [
    { key: 'noRelics', label: 'NO RELICS',
      desc: 'relics inert this run' },
    { key: 'glassCannon', label: 'GLASS CANNON',
      desc: 'deal x1.5, take x2 (provisional)' },
    { key: 'fastTele', label: 'FASTER TELEGRAPHS',
      desc: 'boss telegraphs x0.75 (floors still apply)' },
    { key: 'duo', label: 'TAG-TEAM DUO',
      desc: 'practice only: next roster boss joins the fight' },
];

export const ARENA_MOD_KEYS = ARENA_MODIFIERS.map((m) => m.key);

export function arenaModActive(scene, key) {
    return !!scene && Array.isArray(scene.arenaModifiers)
        && scene.arenaModifiers.includes(key);
}

// Canonical PB key for a modifier set: sorted keys joined, or
// 'standard' for none. Duo is practice-only, so gauntlet keys
// never carry it (BossArena strips it there).
export function arenaModKey(keys) {
    const clean = ARENA_MOD_KEYS.filter((k) => keys?.includes(k));
    return clean.length ? clean.join('+') : 'standard';
}

export function arenaDamageMult(scene) {
    return arenaModActive(scene, 'glassCannon') ? 1.5 : 1;
}

export function arenaDamageTakenMult(scene) {
    return arenaModActive(scene, 'glassCannon') ? 2 : 1;
}

// Boss telegraph rate multiplier (boss.rateMult shape: lower
// is faster). Applied at spawn in BossArena; each boss's
// teleMs floor still bounds it, so no telegraph can shrink
// past its fairness floor.
export function arenaTeleRateMult(scene) {
    return arenaModActive(scene, 'fastTele') ? 0.75 : 1;
}
