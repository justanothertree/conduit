// relics.js — boss relics: the carry-between-worlds loot layer.
//
// DESIGN CALLS (provisional balance, Yaya/Evan to tune):
// * One relic per WORLD boss, guaranteed on first kill — no rematch
//   (Pillar 2 + Milestone 2 + Milestone D + Milestone C add sixteen
//   TRIGGER relics with no
//   world boss: they are Boss Arena / Wave Survival milestone
//   grants, provisional sourcing flagged for Evan — see the
//   arena entries below.
//   Their proc logic lives in loadoutSynergy.js under the shared
//   proc budget; they carry no passive multipliers, so the
//   worst-pair damage cap is unchanged.)
//   RNG: a missed roll would just be a grind gate, and first-kill
//   flags already exist per boss (payBossBounty in _baseEnemy.js).
//   World 2 has no boss, so it has no relic (10 world relics:
//   Flowline, Worlds 1, 3, 4, 5, 6, 7, 8, 9, 10, plus the 4
//   Pillar 2 trigger relics). Portal/tower bosses (boss4-8,
//   10-12, miniboss) drop no relic — relics mark completion.
// * Own all 26, EQUIP at most 2 (loadout screen in the pause menu).
//   The cap is the build choice and keeps stacking bounded: worst
//   case pair is Sniper Lens + Floodwarden Seal = x1.21 damage.
// * World-relic effects are passive multipliers on EXISTING hooks
//   only — weapon
//   damage/cooldown (WeaponBase.shardDamageMult/shardCooldownMult),
//   damage taken (playerHealth), money gain (Player.updateMoney),
//   boss-card rarity floor (cardPickup.rollBossCard), max HP
//   (Player.setStats). Trigger relics proc through the shared
//   budget in loadoutSynergy.js. Nothing touches movement/
//   physics, ever.
// * Unlike weapon mods (inert outside Worlds 6+7), relics work in
//   every campaign world — carrying between worlds is their point.
//   Timed-run impact: campaign timed runs/leaderboards DO see them,
//   same precedent as shard-shop lines and World 3 picks, which
//   already apply there. They are INERT on race maps and community
//   maps (scene.mapMode 'race' / scene.communityMap), where other
//   players' leaderboard times shouldn't depend on campaign loot.
//   Same for the Daily Map (scene.dailyMap): its shared daily
//   best-times board is a leaderboard too, so relics are inert
//   there even though it is a procgen campaign-style scene.
// * Veterans: ownership is derived from the first-kill flags too,
//   so a save that beat a boss (or hit an Arena milestone) before
//   relics existed already owns
//   that relic — no migration, no re-kill needed.
//
// Save shape: upgrades.relics = { owned: [key...], equipped: [key...] }
// sanitized whitelist-style in GameManager.sanitizeUpgrades (known
// keys only, deduped, equipped subset of owned, equipped capped at
// RELIC_EQUIP_MAX). Old saves without the field load as no relics
// (plus flag-derived ownership). This file imports no DOM/CSS so
// tools/test_relics.mjs can exercise it in node.

import GameManager from "./GameManager.js";
import { RELIC_KEYS } from "./relicKeys.js";

export const RELIC_EQUIP_MAX = 2;

export const RELICS = [
    { key: 'flowfeather', name: 'Flowline Feather', world: 'Flowline',
      boss: 'Flowline boss', flag: 'bossRewardPaid',
      desc: '+15% money gained', money: 1.15 },
    { key: 'wardenplate', name: 'Warden Plate', world: 'World 1',
      boss: 'the Iron Warden', flag: 'boss2RewardPaid',
      desc: '−10% damage taken', taken: 0.9 },
    { key: 'sentinelgear', name: 'Sentinel Gear', world: 'World 3',
      boss: 'the Sentinel', flag: 'boss3RewardPaid',
      desc: '−10% weapon cooldowns', cd: 0.9 },
    { key: 'sniperlens', name: 'Sniper Lens', world: 'World 4',
      boss: 'the Sniper', flag: 'boss9RewardPaid',
      desc: '+12% weapon damage', dmg: 1.12 },
    { key: 'reshufflerdie', name: 'Reshuffler Die', world: 'World 5',
      boss: 'the Reshuffler', flag: 'boss13RewardPaid',
      desc: 'Boss cards roll 1 rarity tier higher', cardLuck: 1 },
    { key: 'counterweightcore', name: 'Counterweight Core', world: 'World 6',
      boss: 'the Counterweight', flag: 'boss14RewardPaid',
      desc: '+5 max HP', maxHp: 5 },
    { key: 'floodwardenseal', name: 'Floodwarden Seal', world: 'World 7',
      boss: 'the Floodwarden', flag: 'boss15RewardPaid',
      desc: '+8% weapon damage, −8% cooldowns', dmg: 1.08, cd: 0.92 },
    // Provisional balance (Yaya/Evan to tune): survivability +
    // economy, no damage stacking past the Floodwarden pair.
    { key: 'bellwrightchime', name: 'Bellwright Chime', world: 'World 8',
      boss: 'the Bellwright', flag: 'boss16RewardPaid',
      desc: '+4 max HP, +10% money gained', maxHp: 4, money: 1.10 },
    // Provisional balance (Yaya/Evan to tune): defence + card
    // luck, no damage stacking past the Floodwarden pair.
    { key: 'orreryring', name: 'Orrery Ring', world: 'World 9',
      boss: 'the Orrery', flag: 'boss17RewardPaid',
      desc: '−6% damage taken, boss cards roll 1 rarity tier higher',
      taken: 0.94, cardLuck: 1 },
    // Provisional balance (Yaya/Evan to tune): economy + cooldown,
    // no damage stacking past the Floodwarden pair (worst pair
    // stays Sniper Lens + Floodwarden Seal = x1.21; see the
    // relic-balance sim in tools/relic_balance.mjs).
    { key: 'loomshuttle', name: 'Loom Shuttle', world: 'World 10',
      boss: 'the Loomweaver', flag: 'boss18RewardPaid',
      desc: '−5% weapon cooldowns, +8% money gained',
      cd: 0.95, money: 1.08 },
    // --- Pillar 2 trigger relics (provisional sourcing) ---
    // No world boss exists for these (no World 11, by ruling):
    // Arena/Wave milestones grant them instead. Flags are
    // milestone flags in GameManager DEFAULT_FLAGS +
    // sanitizeFlags (both lists — the 7-of-9 bug class), so
    // ownership is flag-derived exactly like boss relics and
    // grantRelicForFlag works unchanged. Build-defining
    // triggers, no passive multipliers, no movement effects.
    { key: 'galvanicheart', name: 'Galvanic Heart',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave5',
      claim: 'Clear Wave Survival wave 5 to claim it',
      desc: 'Kills arc lightning to the nearest other enemy',
      trigger: 'kill' },
    { key: 'echobell', name: 'Echo Bell',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave10',
      claim: 'Clear Wave Survival wave 10 to claim it',
      desc: 'Every 5th direct weapon hit rings a shockwave around the target',
      trigger: 'count' },
    { key: 'overchargecell', name: 'Overcharge Cell',
      world: 'Boss Arena', boss: 'Boss Rush',
      flag: 'arenaRushClear',
      claim: 'Clear the Boss Rush gauntlet to claim it',
      desc: 'Every 10th direct weapon hit discharges bonus damage',
      trigger: 'count' },
    { key: 'thornplatesigil', name: 'Thornplate Sigil',
      world: 'Boss Arena', boss: 'Boss Rush',
      flag: 'arenaRushSilver',
      claim: 'Earn a Silver medal (or better) in Boss Rush to claim it',
      desc: 'Taking a hit novas thorns around you and stuns nearby enemies',
      trigger: 'playerHit' },
    // --- Milestone 2 trigger relics (provisional sourcing) ---
    // Same shape as the Pillar 2 four: milestone grants, no
    // passive multipliers (worst pair stays x1.2096), proc
    // logic in loadoutSynergy.js under the shared budget, no
    // movement effects. They are also draftable as run-scoped
    // picks (runDraft.js) before they are owned — the draft
    // loan expires with the run and never writes ownership.
    { key: 'bloodrootcharm', name: 'Bloodroot Charm',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave15',
      claim: 'Clear Wave Survival wave 15 to claim it',
      desc: 'Kills restore 1 HP (shared support-proc budget)',
      trigger: 'kill' },
    { key: 'stillpointpendulum', name: 'Stillpoint Pendulum',
      world: 'Boss Arena', boss: 'Boss Rush',
      flag: 'arenaRushGold',
      claim: 'Earn a Gold medal in Boss Rush to claim it',
      desc: 'Every 7th direct weapon hit stills the target: long stun',
      trigger: 'count' },
    { key: 'ripostespring', name: 'Riposte Spring',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave20',
      claim: 'Clear Wave Survival wave 20 to claim it',
      desc: "Taking a hit refunds a weapon slot's cooldown",
      trigger: 'playerHit' },
    { key: 'forkedtongue', name: 'Forked Tongue',
      world: 'Boss Arena', boss: 'Custom Gauntlet',
      flag: 'arenaCustom5',
      claim: 'Clear a Custom Gauntlet of 5+ bosses to claim it',
      desc: 'Every 8th direct weapon hit forks to the nearest other enemy',
      trigger: 'count' },
    // --- Milestone D trigger relics (provisional sourcing) ---
    // Same shape again: milestone grants flagged for Evan,
    // no passive multipliers (worst pair stays x1.2096),
    // proc logic in loadoutSynergy.js under the shared
    // budget, no movement effects, draftable as run-scoped
    // picks. Sourcing spreads across Wave depth, a co-op
    // clear (scaled solo counts — provisional, Evan may
    // want true co-op only), Random 5 and a deep Custom
    // Gauntlet; guests earn them from the host breakdown /
    // wave packet too, not just the host.
    { key: 'crosswindvane', name: 'Crosswind Vane',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave25',
      claim: 'Clear Wave Survival wave 25 to claim it',
      desc: 'Alternating weapon slots on one enemy arcs to the nearest other enemy',
      trigger: 'alternate' },
    { key: 'haloreliquary', name: 'Halo Reliquary',
      world: 'Boss Arena', boss: 'Co-op Encounters',
      flag: 'arenaCoopClear',
      claim: 'Clear any co-op encounter to claim it',
      desc: 'Kills burst a nova around the corpse',
      trigger: 'kill' },
    { key: 'counterbell', name: 'Counterbell',
      world: 'Boss Arena', boss: 'Random 5',
      flag: 'arenaRandom5',
      claim: 'Clear a Random 5 gauntlet to claim it',
      desc: 'Taking a hit restores 1 HP (shared support budget)',
      trigger: 'playerHit' },
    { key: 'groundingknot', name: 'Grounding Knot',
      world: 'Boss Arena', boss: 'Custom Gauntlet',
      flag: 'arenaCustom8',
      claim: 'Clear a Custom Gauntlet of 8+ bosses to claim it',
      desc: "Hits on a coil-anchored enemy refund the other slot's cooldown",
      trigger: 'anchored' },
    // --- Milestone C trigger relics (provisional sourcing) ---
    // Same shape again: milestone grants flagged for Evan,
    // no passive multipliers (worst pair stays x1.2096),
    // proc logic in loadoutSynergy.js under the shared
    // budget, no movement effects, draftable as run-scoped
    // picks. Sourcing: deeper Wave, deeper Custom, a Daily
    // Rush clear and a modifier gauntlet clear; guests earn
    // them from the host breakdown / wave packet too.
    { key: 'lanternwick', name: 'Lantern Wick',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave30',
      claim: 'Clear Wave Survival wave 30 to claim it',
      desc: "Kills refund the other slot's cooldown",
      trigger: 'kill' },
    { key: 'starchart', name: 'Star Chart',
      world: 'Boss Arena', boss: 'Custom Gauntlet',
      flag: 'arenaCustom12',
      claim: 'Clear a Custom Gauntlet of 12+ bosses to claim it',
      desc: 'Alternating weapon slots on one enemy restores 1 HP',
      trigger: 'alternate' },
    { key: 'patientfuse', name: 'Patient Fuse',
      world: 'Boss Arena', boss: 'Daily Boss Rush',
      flag: 'arenaDailyClear',
      claim: 'Clear the Daily Boss Rush to claim it',
      desc: 'Taking a hit arcs lightning to the nearest enemy',
      trigger: 'playerHit' },
    { key: 'twinledger', name: 'Twin Ledger',
      world: 'Boss Arena', boss: 'Modifier Gauntlet',
      flag: 'arenaModifierClear',
      claim: 'Clear a gauntlet with a challenge modifier to claim it',
      desc: 'Every 9th direct weapon hit balances a nova around the target',
      trigger: 'count' },
    // --- Dec 29 trigger relics (provisional sourcing) ---
    { key: 'sundialgnomon', name: 'Sundial Gnomon',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave35',
      claim: 'Clear Wave Survival wave 35 to claim it',
      desc: 'Kills still nearby enemies with a shadow stun',
      trigger: 'kill' },
    { key: 'tideglass', name: 'Tideglass',
      world: 'Boss Arena', boss: 'Custom Gauntlet',
      flag: 'arenaCustom15',
      claim: 'Clear a Custom Gauntlet of 15+ bosses to claim it',
      desc: 'Alternating weapon slots on one enemy surges a nova around it',
      trigger: 'alternate' },
    { key: 'foundryheart', name: 'Foundry Heart',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave40',
      claim: 'Clear Wave Survival wave 40 to claim it',
      desc: 'Every 6th direct weapon hit arcs molten slag to the nearest other enemy',
      trigger: 'count' },
    { key: 'spoolpin', name: 'Spool Pin',
      world: 'Boss Arena', boss: 'Custom Gauntlet',
      flag: 'arenaCustom20',
      claim: 'Clear a Custom Gauntlet of 20+ bosses to claim it',
      desc: "Alternating weapon slots on one enemy refunds the other slot's cooldown",
      trigger: 'alternate' },
    // --- Dec 30 trigger relics (provisional sourcing) ---
    { key: 'meridianpin', name: 'Meridian Pin',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave45',
      claim: 'Clear Wave Survival wave 45 to claim it',
      desc: 'Kills arc lightning to the nearest other enemy',
      trigger: 'kill' },
    { key: 'greenhouseglass', name: 'Greenhouse Glass',
      world: 'Boss Arena', boss: 'Custom Gauntlet',
      flag: 'arenaCustom25',
      claim: 'Clear a Custom Gauntlet of 25+ bosses to claim it',
      desc: 'Alternating weapon slots on one enemy restores 1 HP',
      trigger: 'alternate' },
    { key: 'observatorylens', name: 'Observatory Lens',
      world: 'Boss Arena', boss: 'Wave Survival',
      flag: 'arenaWave50',
      claim: 'Clear Wave Survival wave 50 to claim it',
      desc: 'Every 7th direct weapon hit novas around the target',
      trigger: 'count' },
    { key: 'beaconwick', name: 'Beacon Wick',
      world: 'Boss Arena', boss: 'Custom Gauntlet',
      flag: 'arenaCustom30',
      claim: 'Clear a Custom Gauntlet of 30+ bosses to claim it',
      desc: "Taking a hit refunds a weapon slot's cooldown",
      trigger: 'playerHit' },
];

export { RELIC_KEYS };

const BY_KEY = new Map(RELICS.map((r) => [r.key, r]));
const BY_FLAG = new Map(RELICS.map((r) => [r.flag, r]));

export function relicByKey(key) { return BY_KEY.get(key) ?? null; }
export function relicForFlag(flag) { return BY_FLAG.get(flag) ?? null; }

// Stored relic state, lazily created on pre-relic saves. Reads are
// defensive even though sanitizeUpgrades already whitelisted the
// save: live state can be hand-mutated by other code paths.
function relicState() {
    const u = GameManager.upgrades ?? (GameManager.upgrades = {});
    if (!u.relics || typeof u.relics !== 'object' || Array.isArray(u.relics)) {
        u.relics = { owned: [], equipped: [] };
    }
    if (!Array.isArray(u.relics.owned)) u.relics.owned = [];
    if (!Array.isArray(u.relics.equipped)) u.relics.equipped = [];
    return u.relics;
}

// Owned = stored ∪ flag-derived (veteran saves). Returned in RELICS
// order so UI lists are stable regardless of kill order.
export function ownedRelics() {
    const stored = new Set(relicState().owned.filter((k) => BY_KEY.has(k)));
    return RELICS.filter((r) => stored.has(r.key)
        || GameManager.flags?.[r.flag] === true);
}

export function ownsRelic(key) {
    return ownedRelics().some((r) => r.key === key);
}

// Equipped relic defs: stored order, known + owned only, capped.
export function equippedRelics() {
    const owned = new Set(ownedRelics().map((r) => r.key));
    const out = [];
    for (const key of relicState().equipped) {
        if (out.length >= RELIC_EQUIP_MAX) break;
        if (BY_KEY.has(key) && owned.has(key) && !out.includes(BY_KEY.get(key))) {
            out.push(BY_KEY.get(key));
        }
    }
    return out;
}

export function isRelicEquipped(key) {
    return equippedRelics().some((r) => r.key === key);
}

// Grant on first kill (payBossBounty). Returns the def when newly
// granted (caller shows the toast), null when already owned / not
// a world boss. Persists immediately; auto-equips only if a slot
// is free AND nothing is equipped yet — first relic should just
// work, later ones are a loadout choice, not a surprise swap.
export function grantRelicForFlag(flag) {
    const def = BY_FLAG.get(flag);
    if (!def || ownsRelic(def.key)) return null;
    const st = relicState();
    st.owned = [...new Set([...st.owned.filter((k) => BY_KEY.has(k)), def.key])];
    if (equippedRelics().length === 0) st.equipped = [def.key];
    GameManager.save();
    return def;
}

// Toggle equip from the loadout screen. Refuses unowned relics and
// equipping past the cap (unequip something first — the UI says so).
export function toggleRelicEquip(key) {
    if (!BY_KEY.has(key) || !ownsRelic(key)) return false;
    const st = relicState();
    // Materialize flag-derived ownership into the stored list:
    // sanitize requires equipped ⊆ stored owned, so a veteran
    // equipping a flag-only relic must persist it as owned too.
    st.owned = ownedRelics().map((r) => r.key);
    const current = equippedRelics().map((r) => r.key);
    if (current.includes(key)) {
        st.equipped = current.filter((k) => k !== key);
    } else {
        if (current.length >= RELIC_EQUIP_MAX) return false;
        st.equipped = [...current, key];
    }
    GameManager.save();
    return true;
}

// Scene gate: inert on race + community + Daily maps (see
// header). A bare
// key string / undefined scene counts as campaign (unit tests, and
// rollBossCard which has no scene — boss cards only drop from
// campaign bosses, never on race/community maps).
function relicsActiveIn(scene) {
    if (!scene || typeof scene === 'string') return true;
    // Boss Arena No Relics challenge modifier (arenaMods.js).
    if (Array.isArray(scene.arenaModifiers)
        && scene.arenaModifiers.includes('noRelics')) return false;
    return scene.mapMode !== 'race' && !scene.communityMap && !scene.dailyMap;
}

function product(scene, field) {
    if (!relicsActiveIn(scene)) return 1;
    return equippedRelics().reduce((acc, r) => acc * (r[field] ?? 1), 1);
}

export function relicDamageMult(scene) { return product(scene, 'dmg'); }
export function relicCooldownMult(scene) { return product(scene, 'cd'); }
export function relicDamageTakenMult(scene) { return product(scene, 'taken'); }
export function relicMoneyMult(scene) { return product(scene, 'money'); }

export function relicCardLuck(scene) {
    if (!relicsActiveIn(scene)) return 0;
    return equippedRelics().reduce((acc, r) => acc + (r.cardLuck ?? 0), 0);
}

export function relicMaxHp(scene) {
    if (!relicsActiveIn(scene)) return 0;
    return equippedRelics().reduce((acc, r) => acc + (r.maxHp ?? 0), 0);
}
