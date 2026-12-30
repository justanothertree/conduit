// loadoutSynergy.js — REAL loadout synergies (Pillar 2).
//
// Weapon+weapon and weapon+relic combos with distinct combat
// payoffs, plus the four trigger relics' proc logic. This file
// is pure logic (no Phaser/DOM imports) so tools can exercise
// the engine in node; src/things/synergyRuntime.js executes the
// proc descriptors the engine returns (damage, sparks, HUD
// badge) against a live scene.
//
// ENFORCED DAMAGE BOUND (provisional numbers, Evan to tune):
// relic pair stacking is untouched (worst pair Sniper Lens +
// Floodwarden Seal = x1.2096, tools/relic_balance.mjs). Proc
// damage from synergies + trigger relics is hard-bounded:
//   * one shared damage-proc budget: at most one damage proc
//     per PROC_BUDGET_MS (3000ms) across ALL synergies/relics,
//   * proc damage <= 3 base (Overcharge Cell 4, count-gated),
//   * proc damage scales with money damageScaling only — never
//     with relic/shard multipliers, so it cannot compound the
//     x1.2096 pair.
// Worst sustained proc DPS is therefore 4/3s = 1.33 against the
// 18 DPS baseline model: worst pair + synergy + trigger relic
// <= x1.2096 + 0.074 = x1.284 effective. The sim in
// tools/relic_balance.mjs computes and pins this bound.
// Non-damage procs (stun/heal/refund) have their own longer
// shared ICD and deal no damage.
//
// No synergy or trigger touches player movement/physics, ever.
// Synergies and trigger relics are inert on race / community /
// Daily maps (leaderboard fairness, same gate as relics).
import { weaponLabel } from '../weapons/weaponDefs.js';

export const PROC_BUDGET_MS = 3000;   // provisional
export const PROC_DAMAGE_CAP = 3;     // provisional base damage
export const SUPPORT_BUDGET_MS = 4000; // provisional, non-damage

// Sources that never count toward proc triggers: aura ticks,
// chain hops, arc/pulse ticks, echo rings, and proc damage
// itself (procs never chain procs).
export const NON_TRIGGER_SOURCES = new Set([
    'zap', 'chain', 'voltaicarc', 'echoring', 'synergy', 'relic',
    // Cinder Scatter outer pellets: only the centre pair counts
    // as a direct hit, so one cone cannot arm count relics
    // six times (scatterProjectile.js).
    'scatterpellet',
    // Gale Fan / Moon Halo secondary victims: only the
    // nearest cone victim / one moon contact per 300ms is
    // the direct source (WeaponGaleFan/WeaponMoonHalo).
    'galefantick', 'moonhalotick',
    // Lantern Sentry twin bolt / Starling extra shards:
    // only the main bolt / first shard is direct.
    'lanternsentrytick', 'starlingtick',
]);

// Pair synergies. trigger 'alternate': hit the same enemy with
// the other slot's weapon within windowMs of the first hit.
// trigger 'anchored': hit an enemy carrying a coil anchor with
// the non-coil weapon. effect kinds are executed by the runtime:
// damage (to the enemy), nova (around the enemy, ring rules),
// arc (nearest other enemy, LOS), stun, heal, refund (other
// slot cooldown), anchorPulse (force a coil pulse).
export const PAIR_SYNERGIES = [
    { id: 'stormbarrage', name: 'Storm Barrage',
      pair: ['voltaiccoil', 'echomortar'], trigger: 'anchored',
      effect: 'anchorPulse', damage: 3,
      desc: 'Mortar hits on an anchored enemy force an immediate coil pulse, ignoring its cooldown.' },
    { id: 'groundingrod', name: 'Grounding Rod',
      pair: ['voltaiccoil', 'sword'], trigger: 'anchored',
      effect: 'stun', damage: 0,
      desc: 'Sword hits on an anchored enemy ground the charge: long stun.' },
    { id: 'ionizedbeam', name: 'Ionized Beam',
      pair: ['voltaiccoil', 'prismlance'], trigger: 'anchored',
      effect: 'nova', damage: 3,
      desc: 'Lance hits on an anchored enemy ionize the air: shock nova around it.' },
    { id: 'teslaloop', name: 'Tesla Loop',
      pair: ['voltaiccoil', 'chakram'], trigger: 'alternate',
      effect: 'arc', damage: 3,
      desc: 'Alternating coil/chakram hits arc lightning to the nearest other enemy.' },
    { id: 'staticchain', name: 'Static Chain',
      pair: ['voltaiccoil', 'shurikan'], trigger: 'alternate',
      effect: 'arc', damage: 3,
      desc: 'Alternating coil/shurikan hits arc lightning to the nearest other enemy.' },
    { id: 'plasmawell', name: 'Plasma Well',
      pair: ['voltaiccoil', 'darkorb'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating coil/orb hits collapse plasma on the target for bonus damage.' },
    { id: 'livewire', name: 'Live Wire',
      pair: ['voltaiccoil', 'whip'], trigger: 'alternate',
      effect: 'refund', damage: 0,
      desc: "Alternating coil/whip hits refund the other slot's cooldown." },
    { id: 'breachcharge', name: 'Breach Charge',
      pair: ['echomortar', 'sword'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Swording a mortar-rattled enemy (or vice versa) breaches for bonus damage.' },
    { id: 'clusterecho', name: 'Cluster Echo',
      pair: ['echomortar', 'chakram'], trigger: 'alternate',
      effect: 'nova', damage: 3,
      desc: 'Alternating mortar/chakram hits burst a shrapnel nova around the target.' },
    { id: 'siegeline', name: 'Siege Line',
      pair: ['echomortar', 'prismlance'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating mortar/lance hits crack the target for bonus damage.' },
    { id: 'shrapnelrain', name: 'Shrapnel Rain',
      pair: ['echomortar', 'shurikan'], trigger: 'alternate',
      effect: 'arc', damage: 3,
      desc: 'Alternating mortar/shurikan hits fling shrapnel at the nearest other enemy.' },
    { id: 'voidmortar', name: 'Void Mortar',
      pair: ['echomortar', 'darkorb'], trigger: 'alternate',
      effect: 'stun', damage: 0,
      desc: 'Alternating mortar/orb hits concuss the target: long stun.' },
    { id: 'grapplebomb', name: 'Grapple Bomb',
      pair: ['echomortar', 'whip'], trigger: 'alternate',
      effect: 'refund', damage: 0,
      desc: "Alternating mortar/whip hits refund the other slot's cooldown." },
    { id: 'prismaticreturn', name: 'Prismatic Return',
      pair: ['prismlance', 'chakram'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating lance/chakram hits refract for bonus damage.' },
    { id: 'classiccross', name: 'Classic Cross',
      pair: ['sword', 'shurikan'], trigger: 'alternate',
      effect: 'arc', damage: 3,
      desc: 'Alternating sword/shurikan hits cross-cut the nearest other enemy.' },
    { id: 'duelist', name: 'Duelist',
      pair: ['sword', 'whip'], trigger: 'alternate',
      effect: 'refund', damage: 0,
      desc: "Alternating sword/whip hits refund the other slot's cooldown." },
    { id: 'orbitgrapple', name: 'Orbit Grapple',
      pair: ['darkorb', 'whip'], trigger: 'alternate',
      effect: 'heal', damage: 0,
      desc: 'Alternating orb/whip hits siphon 1 HP.' },
    { id: 'twinthrows', name: 'Twin Throws',
      pair: ['chakram', 'shurikan'], trigger: 'alternate',
      effect: 'nova', damage: 3,
      desc: 'Alternating chakram/shurikan hits burst a nova around the target.' },
    { id: 'punishline', name: 'Punish Line',
      pair: ['prismlance', 'sword'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating lance/sword hits punish for bonus damage.' },
    // --- Milestone 2 pairs (Cinder Scatter / Snare Bloom) ---
    { id: 'kindledsnare', name: 'Kindled Snare',
      pair: ['cinderscatter', 'snarebloom'], trigger: 'alternate',
      effect: 'nova', damage: 3,
      desc: 'Alternating scatter/snare hits kindle a nova around the target.' },
    { id: 'pointblankcross', name: 'Point-Blank Cross',
      pair: ['cinderscatter', 'sword'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating scatter/sword hits cross at point blank for bonus damage.' },
    { id: 'groundedscatter', name: 'Grounded Scatter',
      pair: ['voltaiccoil', 'cinderscatter'], trigger: 'anchored',
      effect: 'stun', damage: 0,
      desc: 'Scatter hits on an anchored enemy ground the charge: long stun.' },
    { id: 'shrapnelcone', name: 'Shrapnel Cone',
      pair: ['echomortar', 'cinderscatter'], trigger: 'alternate',
      effect: 'arc', damage: 3,
      desc: 'Alternating mortar/scatter hits fling shrapnel at the nearest other enemy.' },
    { id: 'emberreturn', name: 'Ember Return',
      pair: ['chakram', 'cinderscatter'], trigger: 'alternate',
      effect: 'refund', damage: 0,
      desc: "Alternating chakram/scatter hits refund the other slot's cooldown." },
    { id: 'wiredgarden', name: 'Wired Garden',
      pair: ['voltaiccoil', 'snarebloom'], trigger: 'anchored',
      effect: 'anchorPulse', damage: 3,
      desc: 'Snare blooms on an anchored enemy force an immediate coil pulse.' },
    { id: 'doublebloom', name: 'Double Bloom',
      pair: ['echomortar', 'snarebloom'], trigger: 'alternate',
      effect: 'nova', damage: 3,
      desc: 'Alternating mortar/snare hits burst a second bloom around the target.' },
    { id: 'gardengrapple', name: 'Garden Grapple',
      pair: ['snarebloom', 'whip'], trigger: 'alternate',
      effect: 'heal', damage: 0,
      desc: 'Alternating snare/whip hits siphon 1 HP.' },
    { id: 'pinnedlight', name: 'Pinned Light',
      pair: ['prismlance', 'snarebloom'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating lance/snare hits pin the target in light for bonus damage.' },
    { id: 'seedscatter', name: 'Seed Scatter',
      pair: ['snarebloom', 'shurikan'], trigger: 'alternate',
      effect: 'arc', damage: 3,
      desc: 'Alternating snare/shurikan hits scatter seeds at the nearest other enemy.' },
    // --- Milestone D pairs (Gale Fan / Moon Halo) ---
    { id: 'crosswindhalo', name: 'Crosswind Halo',
      pair: ['galefan', 'moonhalo'], trigger: 'alternate',
      effect: 'nova', damage: 3,
      desc: 'Alternating fan/halo hits burst a nova around the target.' },
    { id: 'galecross', name: 'Gale Cross',
      pair: ['galefan', 'sword'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating fan/sword hits cross for bonus damage.' },
    { id: 'groundinggale', name: 'Grounding Gale',
      pair: ['voltaiccoil', 'galefan'], trigger: 'anchored',
      effect: 'stun', damage: 0,
      desc: 'Fan ticks on an anchored enemy ground the charge: long stun.' },
    { id: 'shrapnelgale', name: 'Shrapnel Gale',
      pair: ['echomortar', 'galefan'], trigger: 'alternate',
      effect: 'arc', damage: 3,
      desc: 'Alternating mortar/fan hits fling shrapnel at the nearest other enemy.' },
    { id: 'gardengale', name: 'Garden Gale',
      pair: ['snarebloom', 'galefan'], trigger: 'alternate',
      effect: 'nova', damage: 3,
      desc: 'Alternating snare/fan hits scatter a bloom nova around the target.' },
    { id: 'returninggust', name: 'Returning Gust',
      pair: ['chakram', 'galefan'], trigger: 'alternate',
      effect: 'refund', damage: 0,
      desc: "Alternating chakram/fan hits refund the other slot's cooldown." },
    { id: 'moonlitcross', name: 'Moonlit Cross',
      pair: ['moonhalo', 'sword'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating halo/sword hits cross for bonus damage.' },
    { id: 'lunarconduit', name: 'Lunar Conduit',
      pair: ['voltaiccoil', 'moonhalo'], trigger: 'anchored',
      effect: 'anchorPulse', damage: 3,
      desc: 'Moon contacts on an anchored enemy force an immediate coil pulse.' },
    { id: 'eclipseline', name: 'Eclipse Line',
      pair: ['prismlance', 'moonhalo'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating lance/halo hits eclipse for bonus damage.' },
    { id: 'umbralorbit', name: 'Umbral Orbit',
      pair: ['darkorb', 'moonhalo'], trigger: 'alternate',
      effect: 'heal', damage: 0,
      desc: 'Alternating orb/halo hits siphon 1 HP.' },
    { id: 'tetheredmoon', name: 'Tethered Moon',
      pair: ['whip', 'moonhalo'], trigger: 'alternate',
      effect: 'refund', damage: 0,
      desc: "Alternating whip/halo hits refund the other slot's cooldown." },
    { id: 'starfall', name: 'Starfall',
      pair: ['shurikan', 'moonhalo'], trigger: 'alternate',
      effect: 'arc', damage: 3,
      desc: 'Alternating shurikan/halo hits drop a star on the nearest other enemy.' },
    // --- Milestone C pairs (Lantern Sentry / Starling) ---
    { id: 'lanternflock', name: 'Lantern Flock',
      pair: ['lanternsentry', 'starlingvolley'],
      trigger: 'alternate', effect: 'nova', damage: 3,
      desc: 'Alternating sentry/starling hits burst a nova around the target.' },
    { id: 'crossfirecross', name: 'Crossfire Cross',
      pair: ['lanternsentry', 'sword'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating sentry/sword hits cross for bonus damage.' },
    { id: 'wiredlantern', name: 'Wired Lantern',
      pair: ['voltaiccoil', 'lanternsentry'],
      trigger: 'anchored', effect: 'anchorPulse', damage: 3,
      desc: 'Sentry bolts on an anchored enemy force an immediate coil pulse.' },
    { id: 'lanterngarden', name: 'Lantern Garden',
      pair: ['snarebloom', 'lanternsentry'],
      trigger: 'alternate', effect: 'stun', damage: 0,
      desc: 'Alternating snare/sentry hits still the target.' },
    { id: 'mortarlantern', name: 'Mortar Lantern',
      pair: ['echomortar', 'lanternsentry'],
      trigger: 'alternate', effect: 'arc', damage: 3,
      desc: 'Alternating mortar/sentry hits fling shrapnel at the nearest other enemy.' },
    { id: 'halolantern', name: 'Halo Lantern',
      pair: ['moonhalo', 'lanternsentry'],
      trigger: 'alternate', effect: 'heal', damage: 0,
      desc: 'Alternating halo/sentry hits restore 1 HP.' },
    { id: 'starlingcross', name: 'Starling Cross',
      pair: ['starlingvolley', 'sword'], trigger: 'alternate',
      effect: 'damage', damage: 3,
      desc: 'Alternating starling/sword hits cross for bonus damage.' },
    { id: 'ionizedflock', name: 'Ionized Flock',
      pair: ['voltaiccoil', 'starlingvolley'],
      trigger: 'anchored', effect: 'nova', damage: 3,
      desc: 'Starling shards on an anchored enemy ionize the air: shock nova.' },
    { id: 'prismflock', name: 'Prism Flock',
      pair: ['prismlance', 'starlingvolley'],
      trigger: 'alternate', effect: 'damage', damage: 3,
      desc: 'Alternating lance/starling hits refract for bonus damage.' },
    { id: 'galeflock', name: 'Gale Flock',
      pair: ['galefan', 'starlingvolley'],
      trigger: 'alternate', effect: 'refund', damage: 0,
      desc: "Alternating fan/starling hits refund the other slot's cooldown." },
    { id: 'moonflock', name: 'Moon Flock',
      pair: ['moonhalo', 'starlingvolley'],
      trigger: 'alternate', effect: 'arc', damage: 3,
      desc: 'Alternating halo/starling hits drop a star on the nearest other enemy.' },
    { id: 'returningflock', name: 'Returning Flock',
      pair: ['chakram', 'starlingvolley'],
      trigger: 'alternate', effect: 'refund', damage: 0,
      desc: "Alternating chakram/starling hits refund the other slot's cooldown." },
    // --- Dec 29 pairs (Chime Bell / Spool Thread) ---
    { id: 'bellthread', name: 'Bell Thread',
      pair: ['chimebell', 'spoolthread'],
      trigger: 'alternate', effect: 'nova', damage: 3,
      desc: 'Alternating chime/thread hits ring a nova around the target.' },
    { id: 'halobell', name: 'Halo Bell',
      pair: ['moonhalo', 'chimebell'],
      trigger: 'alternate', effect: 'stun', damage: 0,
      desc: 'Alternating halo/chime hits still the target.' },
    { id: 'coilthread', name: 'Coil Thread',
      pair: ['voltaiccoil', 'spoolthread'],
      trigger: 'anchored', effect: 'arc', damage: 3,
      desc: 'Thread ticks on an anchored enemy arc to the nearest other enemy.' },
    { id: 'swordbell', name: 'Sword Bell',
      pair: ['sword', 'chimebell'],
      trigger: 'alternate', effect: 'damage', damage: 3,
      desc: 'Alternating sword/chime hits toll for bonus damage.' },
    // --- Dec 30 pairs (Static Net / Echo Lance) ---
    { id: 'netlance', name: 'Net Lance',
      pair: ['staticnet', 'echolance'],
      trigger: 'alternate', effect: 'nova', damage: 3,
      desc: 'Alternating net/lance hits shock a nova around the target.' },
    { id: 'coillance', name: 'Coil Lance',
      pair: ['voltaiccoil', 'echolance'],
      trigger: 'anchored', effect: 'arc', damage: 3,
      desc: 'Lance hits on an anchored enemy arc to the nearest other enemy.' },
    { id: 'snarenet', name: 'Snare Net',
      pair: ['snarebloom', 'staticnet'],
      trigger: 'alternate', effect: 'stun', damage: 0,
      desc: 'Alternating snare/net hits still the target.' },
    { id: 'swordlance', name: 'Sword Lance',
      pair: ['sword', 'echolance'],
      trigger: 'alternate', effect: 'damage', damage: 3,
      desc: 'Alternating sword/lance hits strike for bonus damage.' },
];

// Fallback for any other distinct pair, and for double-slotting
// one weapon: every pair is a real synergy, curated pairs just
// pay better / differently.
export const FALLBACK_SYNERGY = {
    id: 'alternatingrhythm', name: 'Alternating Rhythm',
    trigger: 'alternate', effect: 'damage', damage: 2,
    desc: 'Alternating slots on the same enemy builds rhythm for bonus damage.',
};
export const DOUBLE_SYNERGY = {
    id: 'doublerhythm', name: 'Double Rhythm',
    trigger: 'count', count: 6, effect: 'damage', damage: 2,
    desc: 'Every 6th hit with the doubled weapon strikes for bonus damage.',
};

// Weapon+relic synergies. trigger 'count': every Nth direct hit
// with a listed weapon. trigger 'alternate' as above (the
// listed weapon must be one of the two alternating hits).
// trigger 'kill': a listed weapon lands a kill.
export const RELIC_SYNERGIES = [
    { id: 'lensfocus', name: 'Lens Focus', relic: 'sniperlens',
      weapons: ['prismlance', 'voltaiccoil', 'echomortar',
        'galefan', 'moonhalo', 'lanternsentry',
        'starlingvolley'],
      trigger: 'count', count: 4, effect: 'damage', damage: 3,
      desc: 'Sniper Lens: every 4th Lance/Coil/Mortar/Fan/Halo/Sentry/Starling hit focuses for bonus damage.' },
    { id: 'gearcycle', name: 'Gear Cycle', relic: 'sentinelgear',
      weapons: ['chakram', 'voltaiccoil', 'echomortar',
        'cinderscatter', 'snarebloom', 'galefan',
        'moonhalo', 'lanternsentry', 'starlingvolley'],
      trigger: 'count', count: 5, effect: 'refund', damage: 0,
      desc: "Sentinel Gear: every 5th Chakram/Coil/Mortar/Scatter/Snare/Fan/Halo/Sentry/Starling hit refunds the other slot's cooldown." },
    { id: 'floodcurrent', name: 'Flood Current',
      relic: 'floodwardenseal',
      weapons: ['voltaiccoil', 'echomortar'],
      trigger: 'alternate', effect: 'nova', damage: 2,
      desc: 'Floodwarden Seal: alternating Coil/Mortar hits surge a nova around the target.' },
    { id: 'wardensstand', name: "Warden's Stand",
      relic: 'wardenplate',
      weapons: ['sword', 'cinderscatter', 'galefan'],
      trigger: 'count', count: 4, effect: 'heal', damage: 0,
      desc: 'Warden Plate: every 4th sword/scatter/fan hit restores 1 HP.' },
    { id: 'loomreturn', name: 'Loom Return', relic: 'loomshuttle',
      weapons: ['chakram'], trigger: 'count', count: 4,
      effect: 'refund', damage: 0,
      desc: "Loom Shuttle: every 4th chakram hit refunds the other slot's cooldown." },
    { id: 'heartofstorm', name: 'Heart of the Storm',
      relic: 'galvanicheart', weapons: ['voltaiccoil'],
      trigger: 'kill', effect: 'arc', damage: 3,
      desc: 'Galvanic Heart: coil kills arc to a second enemy as well.' },
    { id: 'belltollstwice', name: 'Bell Tolls Twice',
      relic: 'echobell', weapons: ['echomortar'],
      trigger: 'count', count: 3, effect: 'nova', damage: 2,
      desc: 'Echo Bell: every 3rd mortar hit tolls a nova around the target.' },
    // --- Milestone 2 weapon+relic synergies ---
    { id: 'bloodrootbloom', name: 'Bloodroot Bloom',
      relic: 'bloodrootcharm',
      weapons: ['cinderscatter', 'snarebloom', 'moonhalo'],
      trigger: 'kill', effect: 'nova', damage: 2,
      desc: 'Bloodroot Charm: scatter/snare/halo kills bloom a nova around the corpse.' },
    { id: 'heldbreath', name: 'Held Breath',
      relic: 'stillpointpendulum',
      weapons: ['prismlance', 'snarebloom', 'galefan'],
      trigger: 'count', count: 5, effect: 'stun', damage: 0,
      desc: 'Stillpoint Pendulum: every 5th lance/snare/fan hit stills the target.' },
    { id: 'riposterhythm', name: 'Riposte Rhythm',
      relic: 'ripostespring',
      weapons: ['sword', 'cinderscatter'],
      trigger: 'alternate', effect: 'refund', damage: 0,
      desc: "Riposte Spring: alternating sword/scatter hits refund the other slot's cooldown." },
    { id: 'forkedbarrage', name: 'Forked Barrage',
      relic: 'forkedtongue',
      weapons: ['shurikan', 'cinderscatter', 'moonhalo'],
      trigger: 'count', count: 6, effect: 'arc', damage: 3,
      desc: 'Forked Tongue: every 6th shurikan/scatter/halo hit forks to the nearest other enemy.' },
    // --- Milestone D weapon+relic synergies ---
    { id: 'secondgust', name: 'Second Gust',
      relic: 'crosswindvane',
      weapons: ['galefan', 'moonhalo'],
      trigger: 'count', count: 5, effect: 'refund', damage: 0,
      desc: "Crosswind Vane: every 5th fan/halo hit refunds the other slot's cooldown." },
    { id: 'moonlittithe', name: 'Moonlit Tithe',
      relic: 'haloreliquary',
      weapons: ['moonhalo', 'sword'],
      trigger: 'kill', effect: 'heal', damage: 0,
      desc: 'Halo Reliquary: halo/sword kills restore 1 HP.' },
    { id: 'answeredbell', name: 'Answered Bell',
      relic: 'counterbell',
      weapons: ['sword', 'galefan'],
      trigger: 'alternate', effect: 'stun', damage: 0,
      desc: 'Counterbell: alternating sword/fan hits still the target.' },
    { id: 'closedcircuit', name: 'Closed Circuit',
      relic: 'groundingknot',
      weapons: ['voltaiccoil', 'moonhalo'],
      trigger: 'kill', effect: 'arc', damage: 3,
      desc: 'Grounding Knot: coil/halo kills arc to the nearest other enemy.' },
    // --- Milestone C weapon+relic synergies ---
    { id: 'wickrelight', name: 'Wick Relight',
      relic: 'lanternwick',
      weapons: ['lanternsentry', 'starlingvolley'],
      trigger: 'count', count: 5, effect: 'refund', damage: 0,
      desc: "Lantern Wick: every 5th sentry/starling hit refunds the other slot's cooldown." },
    { id: 'chartedflock', name: 'Charted Flock',
      relic: 'starchart',
      weapons: ['starlingvolley', 'moonhalo'],
      trigger: 'count', count: 5, effect: 'arc', damage: 3,
      desc: 'Star Chart: every 5th starling/halo hit arcs to the nearest other enemy.' },
    { id: 'fusewire', name: 'Fuse Wire',
      relic: 'patientfuse',
      weapons: ['lanternsentry', 'voltaiccoil'],
      trigger: 'kill', effect: 'arc', damage: 3,
      desc: 'Patient Fuse: sentry/coil kills arc to the nearest other enemy.' },
    { id: 'ledgerbalance', name: 'Ledger Balance',
      relic: 'twinledger',
      weapons: ['lanternsentry', 'starlingvolley'],
      trigger: 'alternate', effect: 'damage', damage: 2,
      desc: 'Twin Ledger: alternating sentry/starling hits balance the books for bonus damage.' },
    { id: 'gnomonring', name: 'Gnomon Ring',
      relic: 'sundialgnomon',
      weapons: ['chimebell', 'moonhalo'],
      trigger: 'count', count: 4, effect: 'stun', damage: 0,
      desc: 'Sundial Gnomon: every 4th chime/halo hit stills the target.' },
    { id: 'tidebell', name: 'Tide Bell',
      relic: 'tideglass',
      weapons: ['chimebell', 'galefan'],
      trigger: 'kill', effect: 'nova', damage: 2,
      desc: 'Tideglass: chime/fan kills surge a nova around the corpse.' },
    { id: 'slagthread', name: 'Slag Thread',
      relic: 'foundryheart',
      weapons: ['spoolthread', 'cinderscatter'],
      trigger: 'kill', effect: 'arc', damage: 3,
      desc: 'Foundry Heart: thread/scatter kills arc slag to the nearest other enemy.' },
    { id: 'pinnedthread', name: 'Pinned Thread',
      relic: 'spoolpin',
      weapons: ['spoolthread', 'snarebloom'],
      trigger: 'count', count: 5, effect: 'refund', damage: 0,
      desc: "Spool Pin: every 5th thread/snare hit refunds the other slot's cooldown." },
    { id: 'pinnedlance', name: 'Pinned Lance',
      relic: 'meridianpin',
      weapons: ['echolance', 'prismlance'],
      trigger: 'count', count: 4, effect: 'arc', damage: 3,
      desc: 'Meridian Pin: every 4th lance hit arcs to the nearest other enemy.' },
    { id: 'glassnet', name: 'Glass Net',
      relic: 'greenhouseglass',
      weapons: ['staticnet', 'snarebloom'],
      trigger: 'kill', effect: 'heal', damage: 0,
      desc: 'Greenhouse Glass: net/snare kills restore 1 HP.' },
    { id: 'lenslance', name: 'Lens Lance',
      relic: 'observatorylens',
      weapons: ['echolance', 'starlingvolley'],
      trigger: 'count', count: 5, effect: 'damage', damage: 3,
      desc: 'Observatory Lens: every 5th lance/starling hit focuses for bonus damage.' },
    { id: 'wicknet', name: 'Wick Net',
      relic: 'beaconwick',
      weapons: ['staticnet', 'lanternsentry'],
      trigger: 'count', count: 5, effect: 'refund', damage: 0,
      desc: "Beacon Wick: every 5th net/sentry hit refunds the other slot's cooldown." },
];

// Trigger relics (defs in relics.js; proc logic here so the
// shared budget covers them). trigger 'count' / 'kill' /
// 'playerHit' (evaluatePlayerHit).
export const RELIC_TRIGGERS = [
    { id: 'echobell', name: 'Echo Bell', relic: 'echobell',
      trigger: 'count', count: 5, effect: 'nova', damage: 3,
      desc: 'Every 5th direct weapon hit rings a shockwave around the target.' },
    { id: 'galvanicheart', name: 'Galvanic Heart',
      relic: 'galvanicheart', trigger: 'kill',
      effect: 'arc', damage: 3,
      desc: 'Kills arc lightning to the nearest other enemy.' },
    { id: 'overchargecell', name: 'Overcharge Cell',
      relic: 'overchargecell', trigger: 'count', count: 10,
      effect: 'damage', damage: 4,
      desc: 'Every 10th direct weapon hit discharges bonus damage.' },
    { id: 'thornplatesigil', name: 'Thornplate Sigil',
      relic: 'thornplatesigil', trigger: 'playerHit',
      effect: 'novaSelf', damage: 3,
      desc: 'Taking a hit novas thorns around you and stuns nearby enemies.' },
    // --- Milestone 2 trigger relics (defs in relics.js) ---
    { id: 'bloodrootcharm', name: 'Bloodroot Charm',
      relic: 'bloodrootcharm', trigger: 'kill',
      effect: 'heal', damage: 0,
      desc: 'Kills restore 1 HP.' },
    { id: 'stillpointpendulum', name: 'Stillpoint Pendulum',
      relic: 'stillpointpendulum', trigger: 'count', count: 7,
      effect: 'stun', damage: 0,
      desc: 'Every 7th direct weapon hit stills the target: long stun.' },
    { id: 'ripostespring', name: 'Riposte Spring',
      relic: 'ripostespring', trigger: 'playerHit',
      effect: 'refund', damage: 0,
      desc: "Taking a hit refunds a weapon slot's cooldown." },
    { id: 'forkedtongue', name: 'Forked Tongue',
      relic: 'forkedtongue', trigger: 'count', count: 8,
      effect: 'arc', damage: 3,
      desc: 'Every 8th direct weapon hit forks to the nearest other enemy.' },
    // --- Milestone D trigger relics (defs in relics.js) ---
    { id: 'crosswindvane', name: 'Crosswind Vane',
      relic: 'crosswindvane', trigger: 'alternate',
      effect: 'arc', damage: 3,
      desc: 'Alternating weapon slots on one enemy arcs to the nearest other enemy.' },
    { id: 'haloreliquary', name: 'Halo Reliquary',
      relic: 'haloreliquary', trigger: 'kill',
      effect: 'nova', damage: 2,
      desc: 'Kills burst a nova around the corpse.' },
    // Milestone C rebalance (provisional): Counterbell was
    // a strictly-weaker Thornplate (same playerHit novaSelf,
    // no damage); it now heals instead — the defensive
    // playerHit relic, distinct from thorn damage / riposte
    // refund / patient-fuse arc.
    { id: 'counterbell', name: 'Counterbell',
      relic: 'counterbell', trigger: 'playerHit',
      effect: 'heal', damage: 0,
      desc: 'Taking a hit restores 1 HP (shared support budget).' },
    // Milestone C rebalance (provisional): Grounding Knot
    // duplicated the anchored pair synergies' coil pulse
    // (Storm Barrage / Wired Garden / Lunar Conduit), and a
    // stun would duplicate Grounding Rod; it now refunds
    // the other slot instead, so pairing it with a pulse or
    // stun synergy stacks two different payoffs.
    { id: 'groundingknot', name: 'Grounding Knot',
      relic: 'groundingknot', trigger: 'anchored',
      effect: 'refund', damage: 0,
      desc: "Hits on a coil-anchored enemy refund the other slot's cooldown." },
    // --- Milestone C trigger relics (defs in relics.js) ---
    { id: 'lanternwick', name: 'Lantern Wick',
      relic: 'lanternwick', trigger: 'kill',
      effect: 'refund', damage: 0,
      desc: "Kills refund the other slot's cooldown." },
    { id: 'starchart', name: 'Star Chart',
      relic: 'starchart', trigger: 'alternate',
      effect: 'heal', damage: 0,
      desc: 'Alternating weapon slots on one enemy restores 1 HP.' },
    { id: 'patientfuse', name: 'Patient Fuse',
      relic: 'patientfuse', trigger: 'playerHit',
      effect: 'arc', damage: 3,
      desc: 'Taking a hit arcs lightning to the nearest enemy.' },
    { id: 'twinledger', name: 'Twin Ledger',
      relic: 'twinledger', trigger: 'count', count: 9,
      effect: 'nova', damage: 2,
      desc: 'Every 9th direct weapon hit balances a nova around the target.' },
    { id: 'sundialgnomon', name: 'Sundial Gnomon',
      relic: 'sundialgnomon', trigger: 'kill',
      effect: 'stun', damage: 0,
      desc: 'Kills still nearby enemies with a shadow stun.' },
    { id: 'tideglass', name: 'Tideglass',
      relic: 'tideglass', trigger: 'alternate',
      effect: 'nova', damage: 2,
      desc: 'Alternating weapon slots surges a nova around the target.' },
    { id: 'foundryheart', name: 'Foundry Heart',
      relic: 'foundryheart', trigger: 'count', count: 6,
      effect: 'arc', damage: 3,
      desc: 'Every 6th direct weapon hit arcs slag to the nearest other enemy.' },
    { id: 'spoolpin', name: 'Spool Pin',
      relic: 'spoolpin', trigger: 'alternate',
      effect: 'refund', damage: 0,
      desc: "Alternating weapon slots refunds the other slot's cooldown." },
    { id: 'meridianpin', name: 'Meridian Pin',
      relic: 'meridianpin', trigger: 'kill',
      effect: 'arc', damage: 3,
      desc: 'Kills arc lightning to the nearest other enemy.' },
    { id: 'greenhouseglass', name: 'Greenhouse Glass',
      relic: 'greenhouseglass', trigger: 'alternate',
      effect: 'heal', damage: 0,
      desc: 'Alternating weapon slots on one enemy restores 1 HP.' },
    { id: 'observatorylens', name: 'Observatory Lens',
      relic: 'observatorylens', trigger: 'count', count: 7,
      effect: 'nova', damage: 2,
      desc: 'Every 7th direct weapon hit novas around the target.' },
    { id: 'beaconwick', name: 'Beacon Wick',
      relic: 'beaconwick', trigger: 'playerHit',
      effect: 'refund', damage: 0,
      desc: "Taking a hit refunds a weapon slot's cooldown." },
];

const pairKey = (a, b) => [a, b].sort().join('+');

export function pairSynergyFor(left, right) {
    if (!left || !right) return null;
    if (left === right) {
        return { ...DOUBLE_SYNERGY, pair: [left, right] };
    }
    const found = PAIR_SYNERGIES.find(
        (s) => pairKey(s.pair[0], s.pair[1]) === pairKey(left, right));
    return found ?? { ...FALLBACK_SYNERGY, pair: [left, right] };
}

// All synergies active for a loadout: the pair synergy plus
// weapon+relic synergies whose relic is equipped and weapon is
// slotted. Trigger relics are listed separately (they are the
// relic itself, not a combo).
export function activeSynergies({ left, right, relicKeys = [] } = {}) {
    const out = [];
    const pair = pairSynergyFor(left, right);
    if (pair) out.push(pair);
    for (const s of RELIC_SYNERGIES) {
        if (!relicKeys.includes(s.relic)) continue;
        if (s.weapons.includes(left) || s.weapons.includes(right)) {
            out.push(s);
        }
    }
    return out;
}

export function activeRelicTriggers(relicKeys = []) {
    return RELIC_TRIGGERS.filter((t) => relicKeys.includes(t.relic));
}

// --- Proc engine (pure state machine) ---
export function createProcEngine() {
    return {
        lastDamageProcAt: -1e9,
        lastSupportProcAt: -1e9,
        counters: new Map(),   // synergy/trigger id -> hit count
        lastHitByEnemy: new Map(), // enemy ref -> {source, at}
        signature: '',
    };
}

function budgetOk(state, def, now) {
    if (def.damage > 0) {
        return now - state.lastDamageProcAt >= PROC_BUDGET_MS;
    }
    return now - state.lastSupportProcAt >= SUPPORT_BUDGET_MS;
}

function spendBudget(state, def, now) {
    if (def.damage > 0) state.lastDamageProcAt = now;
    else state.lastSupportProcAt = now;
}

// evaluateHit(state, ctx) -> proc descriptors[]
// ctx: { now, source, enemy, killed, anchored, left, right,
//        relicKeys } — enemy is an opaque ref (object or id).
// A proc descriptor: { id, name, effect, damage, sourceWeapon }.
// Counters only advance on trigger-eligible direct hits; a
// count proc whose budget is not ready stays armed (counter
// holds at threshold) until a later hit can spend it.
export function evaluateHit(state, ctx) {
    const { now, source, enemy } = ctx;
    if (!source || NON_TRIGGER_SOURCES.has(source)) return [];
    const procs = [];
    const synergies = activeSynergies(ctx);
    const triggers = activeRelicTriggers(ctx.relicKeys ?? []);
    const prev = state.lastHitByEnemy.get(enemy);
    const windowMs = 3000;

    const tryProc = (def) => {
        if (!budgetOk(state, def, now)) return false;
        spendBudget(state, def, now);
        procs.push({
            id: def.id, name: def.name, effect: def.effect,
            damage: Math.min(def.damage, def.id === 'overchargecell'
                ? 4 : PROC_DAMAGE_CAP),
            sourceWeapon: source,
        });
        return true;
    };

    const countHit = (def, eligible) => {
        if (!eligible) return;
        const n = (state.counters.get(def.id) ?? 0) + 1;
        if (n >= def.count) {
            if (tryProc(def)) state.counters.set(def.id, 0);
            else state.counters.set(def.id, def.count); // stays armed
        } else {
            state.counters.set(def.id, n);
        }
    };

    for (const def of [...synergies, ...triggers]) {
        if (def.trigger === 'alternate') {
            const pair = def.pair ?? [ctx.left, ctx.right];
            const inPair = pair.includes(source);
            const other = pair.find((w) => w !== source);
            const eligible = inPair && other && prev
                && prev.source === other
                && now - prev.at <= windowMs
                && (!def.weapons || def.weapons.includes(source)
                    || def.weapons.includes(other));
            if (eligible) tryProc(def);
        } else if (def.trigger === 'anchored') {
            if (ctx.anchored
                && (!def.pair || def.pair.includes(source))
                && (!def.weapons
                    || def.weapons.includes(source))
                && source !== 'voltaiccoil') {
                tryProc(def);
            }
        } else if (def.trigger === 'count') {
            const eligible = !def.weapons
                || def.weapons.includes(source);
            const doubleOk = def.id !== 'doublerhythm'
                || source === ctx.left;
            countHit(def, eligible && doubleOk);
        } else if (def.trigger === 'kill') {
            const eligible = ctx.killed
                && (!def.weapons || def.weapons.includes(source));
            if (eligible) tryProc(def);
        }
    }

    state.lastHitByEnemy.set(enemy, { source, at: now });
    if (state.lastHitByEnemy.size > 64) {
        for (const [k, v] of state.lastHitByEnemy) {
            if (now - v.at > windowMs) state.lastHitByEnemy.delete(k);
        }
    }
    return procs;
}

// Player took a hit (Thornplate nova / Riposte refund). Each
// trigger spends its own budget class — damage procs the
// shared damage budget, support procs the support budget —
// so equipping both can fire both, never two damage procs.
export function evaluatePlayerHit(state, { now, relicKeys = [] }) {
    const procs = [];
    for (const def of RELIC_TRIGGERS) {
        if (def.trigger !== 'playerHit'
            || !relicKeys.includes(def.relic)) continue;
        if (!budgetOk(state, def, now)) continue;
        spendBudget(state, def, now);
        procs.push({
            id: def.id, name: def.name, effect: def.effect,
            damage: Math.min(def.damage, PROC_DAMAGE_CAP),
            sourceWeapon: null,
        });
    }
    return procs;
}

// --- Loadout callouts (panel + arena lobby) ---
const RELIC_GENERIC = {
    flowfeather: 'Flowline Feather: +15% money gained.',
    wardenplate: 'Warden Plate: −10% damage taken.',
    sentinelgear: 'Sentinel Gear: −10% weapon cooldowns.',
    sniperlens: 'Sniper Lens: +12% weapon damage.',
    reshufflerdie: 'Reshuffler Die: boss cards roll 1 rarity tier higher.',
    counterweightcore: 'Counterweight Core: +5 max HP.',
    floodwardenseal: 'Floodwarden Seal: +8% damage, −8% cooldowns.',
    bellwrightchime: 'Bellwright Chime: +4 max HP, +10% money gained.',
    orreryring: 'Orrery Ring: −6% damage taken, boss cards roll 1 rarity tier higher.',
    loomshuttle: 'Loom Shuttle: −5% cooldowns, +8% money gained.',
    echobell: 'Echo Bell: every 5th direct hit rings a shockwave.',
    galvanicheart: 'Galvanic Heart: kills arc to the nearest enemy.',
    overchargecell: 'Overcharge Cell: every 10th direct hit discharges bonus damage.',
    thornplatesigil: 'Thornplate Sigil: taking a hit novas thorns around you.',
    bloodrootcharm: 'Bloodroot Charm: kills restore 1 HP.',
    stillpointpendulum: 'Stillpoint Pendulum: every 7th direct hit stills the target.',
    ripostespring: "Riposte Spring: taking a hit refunds a weapon slot's cooldown.",
    forkedtongue: 'Forked Tongue: every 8th direct hit forks to another enemy.',
    crosswindvane: 'Crosswind Vane: alternating slots arcs to another enemy.',
    haloreliquary: 'Halo Reliquary: kills burst a nova around the corpse.',
    counterbell: 'Counterbell: taking a hit restores 1 HP.',
    groundingknot: "Grounding Knot: hits on an anchored enemy refund the other slot.",
    lanternwick: "Lantern Wick: kills refund the other slot's cooldown.",
    starchart: 'Star Chart: alternating slots restores 1 HP.',
    patientfuse: 'Patient Fuse: taking a hit arcs to the nearest enemy.',
    twinledger: 'Twin Ledger: every 9th direct hit novas around the target.',
    sundialgnomon: 'Sundial Gnomon: kills still nearby enemies.',
    tideglass: 'Tideglass: alternating slots surges a nova.',
    foundryheart: 'Foundry Heart: every 6th direct hit arcs slag.',
    spoolpin: "Spool Pin: alternating slots refunds the other slot's cooldown.",
    meridianpin: 'Meridian Pin: kills arc to the nearest enemy.',
    greenhouseglass: 'Greenhouse Glass: alternating slots restores 1 HP.',
    observatorylens: 'Observatory Lens: every 7th direct hit novas.',
    beaconwick: "Beacon Wick: taking a hit refunds a slot's cooldown.",
};

// synergyCallouts({ left, right, relicKeys }) -> string[]
// Real synergy lines first (pair + weapon/relic combos), then a
// line per equipped relic, then the damage-cap note when the
// worst pair is equipped.
export function synergyCallouts({ left, right, relicKeys = [] } = {}) {
    const out = [];
    if (left && right) {
        for (const s of activeSynergies({ left, right, relicKeys })) {
            out.push(`✦ ${s.name}: ${s.desc}`);
        }
    } else if (left || right) {
        out.push(`${weaponLabel(left ?? right)} solo: equip a `
            + 'second weapon to unlock a pair synergy.');
    }
    for (const key of relicKeys) {
        const line = RELIC_GENERIC[key];
        if (line && !out.includes(line)) out.push(line);
    }
    if (relicKeys.includes('sniperlens')
        && relicKeys.includes('floodwardenseal')) {
        out.push('Sniper Lens + Floodwarden Seal is the maximum '
            + 'damage pair: x1.21, the stacking cap. Synergy procs '
            + 'are budget-capped and do not compound it.');
    }
    return out;
}
