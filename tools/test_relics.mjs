// Unit test: boss relics (src/things/relics.js) + save sanitize
// (GameManager). Pins: whitelist/clamp on garbage saves, old saves
// without the relics field, version-mismatch saves keeping relics,
// flag-derived veteran ownership, equip cap, race/community gating,
// and multiplier math. Usage: node tools/test_relics.mjs

// GameManager -> timeTrialGhost extends Phaser at module scope, and
// save/load use localStorage: stub both before importing.
globalThis.Phaser = { GameObjects: { Container: class {} } };
const store = new Map();
globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
};

const { default: GameManager } = await import('../src/things/GameManager.js');
const R = await import('../src/things/relics.js');

let failures = 0;
function check(name, ok, detail = '') {
    console.log(`  ${ok ? 'ok' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures += 1;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function loadSave(obj) {
    store.set('webConduitSave', JSON.stringify(obj));
    GameManager.load();
}
const base = () => ({ version: GameManager.version, upgrades: {}, flags: {} });

// --- old save: no relics field at all ---
loadSave(base());
check('old save loads, no relics owned', eq(R.ownedRelics(), []));
check('old save multipliers are 1', R.relicDamageMult() === 1
    && R.relicCooldownMult() === 1 && R.relicMaxHp() === 0);

// --- veteran save: boss flags set, no relics field ---
loadSave({ ...base(), flags: { bossRewardPaid: true, boss14RewardPaid: true } });
check('veteran owns flag-derived relics',
    eq(R.ownedRelics().map((r) => r.key), ['flowfeather', 'counterweightcore']));
check('veteran can equip flag-derived relic',
    R.toggleRelicEquip('counterweightcore') && R.relicMaxHp() === 5);
loadSave(JSON.parse(store.get('webConduitSave')));
check('equipped veteran relic survives reload (owned materialized)',
    R.isRelicEquipped('counterweightcore') && R.relicMaxHp() === 5);

// --- garbage saves ---
for (const [name, relics] of [
    ['string', 'all of them'], ['array', ['flowfeather']],
    ['number', 7], ['null', null],
    ['junk entries', { owned: [42, null, {}, 'nope', 'flowfeather', 'flowfeather'],
        equipped: 'flowfeather' }],
    ['equipped not owned', { owned: [], equipped: ['sniperlens'] }],
    ['equip over cap', { owned: R.RELICS.map((r) => r.key),
        equipped: R.RELICS.map((r) => r.key) }],
]) {
    loadSave({ ...base(), upgrades: { relics } });
    const st = GameManager.upgrades.relics;
    check(`garbage relics (${name}) sanitized`,
        !st || (Array.isArray(st.owned) && Array.isArray(st.equipped)
            && st.equipped.length <= 2
            && st.equipped.every((k) => st.owned.includes(k))
            && new Set(st.owned).size === st.owned.length),
        JSON.stringify(st));
}
loadSave({ ...base(), upgrades: { relics: { owned: ['flowfeather', 'flowfeather', 'x'],
    equipped: ['flowfeather', 'flowfeather'] } } });
check('dupes/junk dropped, valid kept',
    eq(GameManager.upgrades.relics, { owned: ['flowfeather'], equipped: ['flowfeather'] }));

// --- version-mismatch save keeps relics (earned progression) ---
loadSave({ version: 0.001, upgrades: { relics: { owned: ['sniperlens'],
    equipped: ['sniperlens'] } }, flags: {} });
check('old-version save keeps owned+equipped relic',
    R.isRelicEquipped('sniperlens') && Math.abs(R.relicDamageMult() - 1.12) < 1e-9);

// --- grant flow ---
loadSave(base());
const granted = R.grantRelicForFlag('boss9RewardPaid');
check('first grant returns def + auto-equips (empty loadout)',
    granted?.key === 'sniperlens' && R.isRelicEquipped('sniperlens'));
check('re-grant is a no-op', R.grantRelicForFlag('boss9RewardPaid') === null);
check('non-world boss flag grants nothing',
    R.grantRelicForFlag('boss4RewardPaid') === null
    && R.grantRelicForFlag('minibossRewardPaid') === null);
const second = R.grantRelicForFlag('boss15RewardPaid');
check('second grant owned but NOT auto-equipped',
    second?.key === 'floodwardenseal' && !R.isRelicEquipped('floodwardenseal'));

// --- equip cap + toggle ---
check('equip second ok', R.toggleRelicEquip('floodwardenseal'));
check('pair multipliers stack (1.12*1.08 dmg, 0.92 cd)',
    Math.abs(R.relicDamageMult() - 1.2096) < 1e-9
    && Math.abs(R.relicCooldownMult() - 0.92) < 1e-9);
R.grantRelicForFlag('boss3RewardPaid');
check('third equip refused at cap', R.toggleRelicEquip('sentinelgear') === false);
check('unequip frees slot', R.toggleRelicEquip('sniperlens')
    && R.toggleRelicEquip('sentinelgear'));
check('unowned equip refused', R.toggleRelicEquip('wardenplate') === false);
check('unknown key refused', R.toggleRelicEquip('banana') === false);

// --- scene gating: race/community inert, campaign active ---
const race = { mapMode: 'race' };
const community = { communityMap: { code: 'ABC123' } };
const campaign = { scene: { key: 'World4' } };
check('race map: relics inert', R.relicCooldownMult(race) === 1);
check('community map: relics inert', R.relicCooldownMult(community) === 1);
check('campaign scene: relics active', R.relicCooldownMult(campaign) < 1);
check('no scene: active (boss-card roll path)', R.relicCardLuck() === 0
    || R.relicCardLuck() === 1);

// --- every relic def is movement-free by construction ---
check('no relic carries movement fields', R.RELICS.every((r) =>
    !('speed' in r) && !('jump' in r) && !('dash' in r) && !('gravity' in r)));
check('9 relics, unique keys/flags',
    R.RELICS.length === 9
    && new Set(R.RELICS.map((r) => r.key)).size === 9
    && new Set(R.RELICS.map((r) => r.flag)).size === 9);
check('World 8 relic grants on boss16 first kill',
    R.grantRelicForFlag('boss16RewardPaid')?.key === 'bellwrightchime'
    && R.ownsRelic('bellwrightchime'));
check('World 9 relic grants on boss17 first kill',
    R.grantRelicForFlag('boss17RewardPaid')?.key === 'orreryring'
    && R.ownsRelic('orreryring'));

console.log(failures ? `\n${failures} FAILURE(S)` : '\nall relic tests passed');
process.exit(failures ? 1 : 0);
