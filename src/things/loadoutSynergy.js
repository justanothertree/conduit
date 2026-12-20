// loadoutSynergy.js — synergy callouts for the loadout panel
// and the Boss Arena lobby swap. Pure logic, no DOM/CSS, so
// tools can exercise it in node.
//
// Callouts are DESCRIPTIVE, not hidden bonuses: every effect
// named here is the relic/mod/weapon behaviour that already
// exists (relics.js multipliers, weapon identities). No new
// stacking is introduced, so the worst-pair damage cap
// (Sniper Lens + Floodwarden Seal = x1.21, tools/
// relic_balance.mjs) is untouched by anything in this file.

import { weaponLabel } from '../weapons/weaponDefs.js';

// Weapon-pair identities: [keyA, keyB, callout]. Order-free.
const PAIRS = [
    ['prismlance', 'chakram',
        'Lance + Chakram: the chakram sweeps the pack while you '
        + 'line the full-charge beam through it.'],
    ['prismlance', 'sword',
        'Lance + Sword: beam the punish window from range, '
        + 'sword it up close — same window, two distances.'],
    ['prismlance', 'whip',
        'Lance + Whip: grapple to a firing perch, then charge '
        + 'the beam from safety.'],
    ['prismlance', 'darkorb',
        'Lance + Dark Orb: orb pressure forces movement; the '
        + 'beam punishes the line they flee along.'],
    ['prismlance', 'shurikan',
        'Lance + Shurikan: shurikans clean up what the beam '
        + 'pierced but did not finish.'],
    ['chakram', 'shurikan',
        'Chakram + Shurikan: two multi-target throws — chain '
        + 'hops plus a two-pass arc cover a whole room.'],
    ['chakram', 'sword',
        'Chakram + Sword: throw the arc, sword the survivors '
        + 'as the chakram comes back through them.'],
    ['chakram', 'darkorb',
        'Chakram + Dark Orb: both weapons keep working while '
        + 'you reposition — throw, guide, catch.'],
    ['chakram', 'whip',
        'Chakram + Whip: grapple across the return line so the '
        + 'second pass crosses fresh targets.'],
    ['sword', 'shurikan',
        'Sword + Shurikan: the classic pair — chain the pack, '
        + 'sword the punish window.'],
    ['sword', 'darkorb',
        'Sword + Dark Orb: orb zoning buys the space to '
        + 'sword safely.'],
    ['sword', 'whip',
        'Sword + Whip: grapple in, sword, grapple out.'],
    ['shurikan', 'darkorb',
        'Shurikan + Dark Orb: ranged pressure from two angles '
        + 'at once.'],
    ['shurikan', 'whip',
        'Shurikan + Whip: throw from the perch the whip '
        + 'reaches.'],
    ['darkorb', 'whip',
        'Dark Orb + Whip: guide the orb from wherever the '
        + 'grapple leaves you.'],
];

// Relic x weapon callouts, keyed by relic then weapon slot keys
// it especially feeds. Generic relic lines cover the rest.
const RELIC_WEAPON = {
    sniperlens: {
        prismlance: 'Sniper Lens (+12% damage) lands hardest on '
            + 'the Lance: one full-charge beam, fully multiplied.',
        chakram: 'Sniper Lens (+12% damage) pays on both '
            + 'chakram passes.',
        sword: 'Sniper Lens (+12% damage) deepens every sword '
            + 'punish window.',
    },
    sentinelgear: {
        prismlance: 'Sentinel Gear (−10% cooldowns) shortens '
            + 'the Lance cycle between beams.',
        chakram: 'Sentinel Gear (−10% cooldowns) lets the next '
            + 'chakram fly before the last one is caught.',
    },
    floodwardenseal: {
        prismlance: 'Floodwarden Seal (+8% damage, −8% '
            + 'cooldowns) feeds both halves of the Lance cycle.',
        chakram: 'Floodwarden Seal (+8% damage, −8% cooldowns) '
            + 'speeds the throw and fattens both passes.',
    },
    wardenplate: {
        prismlance: 'Warden Plate (−10% damage taken) covers '
            + 'the stand-and-charge moment.',
    },
    counterweightcore: {
        prismlance: 'Counterweight Core (+5 max HP) buys '
            + 'room to hold a charge under pressure.',
    },
    loomshuttle: {
        chakram: 'Loom Shuttle (−5% cooldowns) keeps chakrams '
            + 'in the air.',
        prismlance: 'Loom Shuttle (−5% cooldowns) trims the '
            + 'Lance recovery.',
    },
};

const RELIC_GENERIC = {
    flowfeather: 'Flowline Feather: +15% Source — economy, '
        + 'no combat change.',
    wardenplate: 'Warden Plate: −10% damage taken on every hit.',
    sentinelgear: 'Sentinel Gear: −10% weapon cooldowns.',
    sniperlens: 'Sniper Lens: +12% weapon damage.',
    reshufflerdie: 'Reshuffler Die: boss cards roll 1 rarity '
        + 'tier higher.',
    counterweightcore: 'Counterweight Core: +5 max HP.',
    floodwardenseal: 'Floodwarden Seal: +8% damage, '
        + '−8% cooldowns.',
    bellwrightchime: 'Bellwright Chime: +4 max HP, '
        + '+10% Source.',
    orreryring: 'Orrery Ring: −6% damage taken, boss cards '
        + 'roll 1 rarity tier higher.',
    loomshuttle: 'Loom Shuttle: −5% cooldowns, +8% Source.',
};

// synergyCallouts({ left, right, relicKeys }) -> string[]
// Always returns at least the weapon-pair line (or a same-weapon
// / single-weapon note), then one line per equipped relic, then
// the damage-cap note when the worst pair is equipped.
export function synergyCallouts({ left, right, relicKeys = [] } = {}) {
    const out = [];
    if (left && right && left === right) {
        out.push(`Double ${weaponLabel(left)}: two slots, one `
            + 'rhythm — cooldowns stagger, coverage does not widen.');
    } else if (left && right) {
        const pair = PAIRS.find(([a, b]) =>
            (a === left && b === right) || (a === right && b === left));
        out.push(pair ? pair[2]
            : `${weaponLabel(left)} + ${weaponLabel(right)}: `
                + 'cover two ranges so no punish window is wasted.');
    } else if (left || right) {
        out.push(`${weaponLabel(left ?? right)} solo: equip a `
            + 'second weapon to cover its blind range.');
    }
    for (const key of relicKeys) {
        const specific = RELIC_WEAPON[key]?.[left]
            ?? RELIC_WEAPON[key]?.[right];
        const line = specific ?? RELIC_GENERIC[key];
        if (line && !out.includes(line)) out.push(line);
    }
    if (relicKeys.includes('sniperlens')
        && relicKeys.includes('floodwardenseal')) {
        out.push('Sniper Lens + Floodwarden Seal is the maximum '
            + 'damage pair: x1.21, the stacking cap.');
    }
    return out;
}
