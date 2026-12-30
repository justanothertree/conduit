// Unit test: boss relics (src/things/relics.js) + save sanitize
// (GameManager). Pins: whitelist/clamp on garbage saves, old saves
// without the relics field, version-mismatch saves keeping relics,
// flag-derived veteran ownership, equip cap, race/community/Daily
// gating, every RELICS key surviving save -> load (the shared
// RELIC_KEYS whitelist), and multiplier math.
// Usage: node tools/test_relics.mjs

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
const SY = await import('../src/things/loadoutSynergy.js');
const { synergyCallouts } = SY;
const { WEAPON_DEFS } = await import('../src/weapons/weaponDefs.js');
const WD = await import('../src/things/waveDraft.js');
const RD = await import('../src/things/runDraft.js');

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
check('34 relics, unique keys/flags',
    R.RELICS.length === 34
    && new Set(R.RELICS.map((r) => r.key)).size === 34
    && new Set(R.RELICS.map((r) => r.flag)).size === 34);
// Pillar 2 trigger relics: Arena/Wave milestone grants, no
// passive multipliers (cap untouched), claim text for the panel.
loadSave(base());
for (const [flag, key] of [['arenaWave5', 'galvanicheart'],
    ['arenaWave10', 'echobell'], ['arenaRushClear', 'overchargecell'],
    ['arenaRushSilver', 'thornplatesigil'],
    ['arenaWave15', 'bloodrootcharm'],
    ['arenaRushGold', 'stillpointpendulum'],
    ['arenaWave20', 'ripostespring'],
    ['arenaCustom5', 'forkedtongue'],
    ['arenaWave25', 'crosswindvane'],
    ['arenaCoopClear', 'haloreliquary'],
    ['arenaRandom5', 'counterbell'],
    ['arenaCustom8', 'groundingknot']]) {
    const def = R.grantRelicForFlag(flag);
    check(`milestone ${flag} grants ${key}`,
        def?.key === key && R.ownsRelic(key)
        && typeof def.claim === 'string'
        && def.dmg === undefined && def.cd === undefined);
    check(`milestone ${flag} re-grant is a no-op`,
        R.grantRelicForFlag(flag) === null);
}
// Milestone flags survive save -> load (both GameManager lists).
loadSave({ ...base(), flags: { arenaWave5: true, arenaRushSilver: true,
    arenaWave15: true, arenaCustom5: true,
    arenaWave25: true, arenaCoopClear: true,
    arenaRandom5: true, arenaCustom8: true } });
check('milestone flags derive ownership after reload',
    R.ownsRelic('galvanicheart') && R.ownsRelic('thornplatesigil')
    && R.ownsRelic('bloodrootcharm') && R.ownsRelic('forkedtongue')
    && R.ownsRelic('crosswindvane') && R.ownsRelic('haloreliquary')
    && R.ownsRelic('counterbell') && R.ownsRelic('groundingknot')
    && !R.ownsRelic('echobell'));
check('World 8 relic grants on boss16 first kill',
    R.grantRelicForFlag('boss16RewardPaid')?.key === 'bellwrightchime'
    && R.ownsRelic('bellwrightchime'));
check('World 9 relic grants on boss17 first kill',
    R.grantRelicForFlag('boss17RewardPaid')?.key === 'orreryring'
    && R.ownsRelic('orreryring'));
check('World 10 relic grants on boss18 first kill',
    R.grantRelicForFlag('boss18RewardPaid')?.key === 'loomshuttle'
    && R.ownsRelic('loomshuttle'));
// Stacking cap: no pair beats Sniper Lens + Floodwarden Seal
// x1.21 damage (the Part C balance ceiling) — checked over ALL
// pairs so a future relic cannot quietly break it.
{
    let worst = 0, worstPair = '';
    for (let i = 0; i < R.RELICS.length; i++) {
        for (let j = i + 1; j < R.RELICS.length; j++) {
            const d = (R.RELICS[i].dmg ?? 1) * (R.RELICS[j].dmg ?? 1);
            if (d > worst) { worst = d; worstPair = `${R.RELICS[i].key}+${R.RELICS[j].key}`; }
        }
    }
    check('worst damage pair capped at x1.21 (sniperlens+floodwardenseal)',
        worst <= 1.21 && worstPair === 'sniperlens+floodwardenseal',
        `${worstPair} x${worst.toFixed(4)}`);
}

// --- every relic key survives save -> load (shared whitelist) ---
// Regression: the sanitizer's hand-copied key list lagged RELICS
// by two (bellwrightchime/orreryring), so those relics silently
// dropped from owned+equipped on reload. Loop ALL keys, not just
// the two that broke, so the next world boss is covered too.
check('RELIC_KEYS matches RELICS keys in order',
    eq(R.RELIC_KEYS, R.RELICS.map((r) => r.key)),
    JSON.stringify(R.RELIC_KEYS));
for (const def of R.RELICS) {
    loadSave({ ...base(), upgrades: { relics: {
        owned: [def.key], equipped: [def.key] } } });
    // Round-trip through the actual save blob, not just load():
    GameManager.save();
    loadSave(JSON.parse(store.get('webConduitSave')));
    check(`${def.key} owned+equipped survives save -> load`,
        eq(GameManager.upgrades.relics,
            { owned: [def.key], equipped: [def.key] })
        && R.isRelicEquipped(def.key),
        JSON.stringify(GameManager.upgrades.relics));
}

// --- Daily Map gating: inert like race/community ---
loadSave({ ...base(), upgrades: { relics: {
    owned: ['sniperlens', 'counterweightcore'],
    equipped: ['sniperlens', 'counterweightcore'] } } });
const daily = { dailyMap: { date: '2026-12-15', seed: 1 } };
check('daily map: damage/cooldown/taken/money mults inert',
    R.relicDamageMult(daily) === 1 && R.relicCooldownMult(daily) === 1
    && R.relicDamageTakenMult(daily) === 1 && R.relicMoneyMult(daily) === 1);
check('daily map: max HP + card luck inert',
    R.relicMaxHp(daily) === 0 && R.relicCardLuck(daily) === 0);
check('campaign scene still active after daily check',
    R.relicDamageMult(campaign) > 1 && R.relicMaxHp(campaign) === 5);

// --- synergies (Pillar 2): real procs, budget-capped ---
{
    const lines = synergyCallouts({ left: 'prismlance',
        right: 'chakram', relicKeys: ['sniperlens', 'floodwardenseal'] });
    check('synergy: prismatic return pair line first',
        lines[0]?.includes('Prismatic Return'), lines[0]);
    check('synergy: cap pair named x1.21',
        lines.some((l) => l.includes('x1.21')), lines.join(' | '));
    check('synergy: every weapon pair yields a callout',
        WEAPON_DEFS.every((a) => WEAPON_DEFS.every((b) =>
            synergyCallouts({ left: a.key, right: b.key }).length >= 1)));
    check('synergy: every pair has a real synergy def',
        WEAPON_DEFS.every((a) => WEAPON_DEFS.every((b) =>
            !!SY.pairSynergyFor(a.key, b.key))));
    check('synergy: no relics, no cap claim',
        !synergyCallouts({ left: 'sword', right: 'whip' })
            .some((l) => l.includes('x1.21')));
    // Weapon count: 14 equippable left/right weapons since
    // Milestone C (Lantern Sentry + Starling Volley); the
    // Aura Zap is a separate aura slot, never in
    // WEAPON_DEFS — 15 weapon systems total.
    check('weapon defs include net + lance (18 weapons)',
        WEAPON_DEFS.length === 18
        && WEAPON_DEFS.some((w) => w.key === 'staticnet')
        && WEAPON_DEFS.some((w) => w.key === 'echolance')
        && WEAPON_DEFS.some((w) => w.key === 'chimebell')
        && WEAPON_DEFS.some((w) => w.key === 'spoolthread')
        && WEAPON_DEFS.some((w) => w.key === 'galefan')
        && WEAPON_DEFS.some((w) => w.key === 'moonhalo')
        && WEAPON_DEFS.some((w) => w.key === 'lanternsentry')
        && WEAPON_DEFS.some((w) => w.key === 'starlingvolley')
        && !WEAPON_DEFS.some((w) => w.key === 'zap'));
    check('curated pair synergies cover new weapons (61)',
        SY.PAIR_SYNERGIES.length === 61
        && SY.pairSynergyFor('staticnet', 'echolance').id === 'netlance'
        && SY.pairSynergyFor('chimebell', 'spoolthread').id === 'bellthread'
        && SY.pairSynergyFor('lanternsentry', 'starlingvolley').id
            === 'lanternflock'
        && SY.pairSynergyFor('voltaiccoil', 'lanternsentry').id
            === 'wiredlantern'
        && SY.pairSynergyFor('snarebloom', 'lanternsentry').id
            === 'lanterngarden'
        && SY.pairSynergyFor('galefan', 'starlingvolley').id
            === 'galeflock'
        && SY.pairSynergyFor('moonhalo', 'starlingvolley').id
            === 'moonflock'
        && SY.pairSynergyFor('chakram', 'starlingvolley').id
            === 'returningflock'
        && SY.pairSynergyFor('cinderscatter', 'snarebloom').id
            === 'kindledsnare'
        && SY.pairSynergyFor('voltaiccoil', 'snarebloom').id
            === 'wiredgarden'
        && SY.pairSynergyFor('cinderscatter', 'darkorb').id
            === 'alternatingrhythm'
        && SY.pairSynergyFor('galefan', 'moonhalo').id
            === 'crosswindhalo'
        && SY.pairSynergyFor('voltaiccoil', 'moonhalo').id
            === 'lunarconduit'
        && SY.pairSynergyFor('galefan', 'darkorb').id
            === 'alternatingrhythm');
    // No synergy/trigger touches movement by construction.
    check('no synergy/trigger carries movement fields',
        [...SY.PAIR_SYNERGIES, ...SY.RELIC_SYNERGIES,
            ...SY.RELIC_TRIGGERS].every((d) =>
            !('speed' in d) && !('jump' in d) && !('dash' in d)
            && !('gravity' in d)));
    // Proc damage caps.
    check('proc damage capped (3, overcharge 4)',
        [...SY.PAIR_SYNERGIES, ...SY.RELIC_SYNERGIES,
            ...SY.RELIC_TRIGGERS].every((d) =>
            d.damage <= (d.id === 'overchargecell' ? 4 : 3)));
}
// Engine: alternate proc, shared budget, count triggers, kill,
// anchored, playerHit, non-trigger sources.
{
    const e = SY.createProcEngine();
    const ctx = (now, source, extra = {}) => ({
        now, source, enemy: 'dummy', left: 'voltaiccoil',
        right: 'chakram', relicKeys: [], ...extra,
    });
    check('engine: first hit no proc',
        SY.evaluateHit(e, ctx(0, 'voltaiccoil')).length === 0);
    const p1 = SY.evaluateHit(e, ctx(500, 'chakram'));
    check('engine: alternating hit procs Tesla Loop arc',
        p1.length === 1 && p1[0].id === 'teslaloop'
        && p1[0].effect === 'arc' && p1[0].damage === 3);
    check('engine: shared budget blocks immediate re-proc',
        SY.evaluateHit(e, ctx(600, 'voltaiccoil')).length === 0
        && SY.evaluateHit(e, ctx(700, 'chakram')).length === 0);
    const p2 = SY.evaluateHit(e, ctx(3600, 'voltaiccoil'));
    check('engine: proc again after budget window',
        p2.length === 1 && p2[0].id === 'teslaloop');
    check('engine: non-trigger sources never proc/count',
        SY.evaluateHit(e, ctx(8000, 'zap')).length === 0
        && SY.evaluateHit(e, ctx(8100, 'synergy')).length === 0
        && SY.evaluateHit(e, ctx(8200, 'voltaicarc')).length === 0);
}
{
    // Echo Bell count trigger + Overcharge armed-hold.
    const e = SY.createProcEngine();
    let procs = [];
    for (let i = 0; i < 5; i++) {
        procs = SY.evaluateHit(e, {
            now: i * 100, source: 'sword', enemy: 'd',
            left: 'sword', right: 'whip', relicKeys: ['echobell'],
        });
    }
    check('engine: echo bell rings on 5th direct hit',
        procs.some((p) => p.id === 'echobell' && p.effect === 'nova'));
}
{
    const e = SY.createProcEngine();
    const kill = SY.evaluateHit(e, {
        now: 0, source: 'sword', enemy: 'd', killed: true,
        left: 'sword', right: 'whip', relicKeys: ['galvanicheart'],
    });
    check('engine: galvanic heart arcs on kill',
        kill.some((p) => p.id === 'galvanicheart'));
    const e2 = SY.createProcEngine();
    const anchored = SY.evaluateHit(e2, {
        now: 0, source: 'echomortar', enemy: 'd', anchored: true,
        left: 'voltaiccoil', right: 'echomortar', relicKeys: [],
    });
    check('engine: storm barrage forces pulse on anchored hit',
        anchored.some((p) => p.id === 'stormbarrage'
            && p.effect === 'anchorPulse'));
    const thorn = SY.evaluatePlayerHit(SY.createProcEngine(),
        { now: 0, relicKeys: ['thornplatesigil'] });
    check('engine: thornplate novas on player hit',
        thorn.length === 1 && thorn[0].effect === 'novaSelf');
    check('engine: thornplate inert without relic',
        SY.evaluatePlayerHit(SY.createProcEngine(),
            { now: 0, relicKeys: [] }).length === 0);
}

// Wave Draft Pick scope vs the relic damage cap: perk
// multipliers are exactly 1 on every non-wave scene (campaign,
// race, Daily, arena practice), so the worst-pair x1.21 cap
// and proc budget above are untouched. Wave-run-only bound is
// documented in waveDraft.js (PERK_DAMAGE_CAP_NOTE).
check('wave perks inert outside wave runs (relic cap intact)',
    WD.perkDamageMult({}) === 1
    && WD.perkDamageMult({ bossArena: true }) === 1
    && WD.perkDamageMult({ wavePerks: { overdrive: 3 } }) === 1
    && WD.perkDamageMult(
        { bossArena: true, wavePerks: { overdrive: 3 } }) === 1.3);

// Milestone 2 trigger relics in the proc engine.
{
    const kill = SY.evaluateHit(SY.createProcEngine(), {
        now: 0, source: 'cinderscatter', enemy: 'd', killed: true,
        left: 'cinderscatter', right: 'snarebloom',
        relicKeys: ['bloodrootcharm'],
    });
    check('engine: bloodroot heals on kill (+ bloom synergy)',
        kill.some((p) => p.id === 'bloodrootcharm'
            && p.effect === 'heal')
        && kill.some((p) => p.id === 'bloodrootbloom'));
    const e = SY.createProcEngine();
    let procs = [];
    for (let i = 0; i < 7; i++) {
        procs = SY.evaluateHit(e, {
            now: i * 100, source: 'sword', enemy: 'd',
            left: 'sword', right: 'whip',
            relicKeys: ['stillpointpendulum'],
        });
    }
    check('engine: stillpoint stuns on 7th direct hit',
        procs.some((p) => p.id === 'stillpointpendulum'
            && p.effect === 'stun' && p.damage === 0));
    const e2 = SY.createProcEngine();
    for (let i = 0; i < 8; i++) {
        // Sword source: Forked Barrage (shurikan/scatter)
        // would spend the shared budget at hit 6 first.
        procs = SY.evaluateHit(e2, {
            now: i * 100, source: 'sword', enemy: 'd',
            left: 'sword', right: 'whip',
            relicKeys: ['forkedtongue'],
        });
    }
    check('engine: forked tongue arcs on 8th direct hit',
        procs.some((p) => p.id === 'forkedtongue'
            && p.effect === 'arc' && p.damage === 3));
    // Both playerHit triggers: thorn (damage budget) and
    // riposte (support budget) can fire on the same hit, but
    // neither re-fires inside its budget.
    const e3 = SY.createProcEngine();
    const both = SY.evaluatePlayerHit(e3, {
        now: 0, relicKeys: ['thornplatesigil', 'ripostespring'] });
    check('engine: thorn + riposte both fire on player hit',
        both.length === 2
        && both.some((p) => p.effect === 'novaSelf')
        && both.some((p) => p.effect === 'refund'));
    check('engine: playerHit budgets block immediate re-fire',
        SY.evaluatePlayerHit(e3, {
            now: 500, relicKeys: ['thornplatesigil',
                'ripostespring'] }).length === 0);
    check('engine: scatter outer pellets never count/proc',
        SY.evaluateHit(SY.createProcEngine(), {
            now: 0, source: 'scatterpellet', enemy: 'd',
            killed: true, left: 'cinderscatter',
            right: 'snarebloom',
            relicKeys: ['bloodrootcharm'] }).length === 0);
}

// Milestone D trigger relics in the proc engine.
{
    // Crosswind Vane: alternate-slot arc (pair synergy is
    // the fallback here; the vane spends the shared budget
    // first or the fallback does — exactly one damage proc).
    const e = SY.createProcEngine();
    SY.evaluateHit(e, { now: 0, source: 'galefan', enemy: 'd',
        left: 'galefan', right: 'darkorb',
        relicKeys: ['crosswindvane'] });
    const alt = SY.evaluateHit(e, { now: 500,
        source: 'darkorb', enemy: 'd', left: 'galefan',
        right: 'darkorb', relicKeys: ['crosswindvane'] });
    check('engine: crosswind vane arcs on alternating slots',
        alt.length === 1
        && alt.some((p) => p.effect === 'arc'
            || p.id === 'alternatingrhythm'));
    const kill = SY.evaluateHit(SY.createProcEngine(), {
        now: 0, source: 'moonhalo', enemy: 'd', killed: true,
        left: 'moonhalo', right: 'sword',
        relicKeys: ['haloreliquary'] });
    check('engine: halo reliquary novas on kill (+ tithe heal)',
        kill.some((p) => p.id === 'haloreliquary'
            && p.effect === 'nova' && p.damage === 2)
        && kill.some((p) => p.id === 'moonlittithe'
            && p.effect === 'heal'));
    const bell = SY.evaluatePlayerHit(SY.createProcEngine(),
        { now: 0, relicKeys: ['counterbell'] });
    // Milestone C rebalance: Counterbell was a strictly
    // weaker Thornplate (same novaSelf shape, 0 dmg); it is
    // now the defensive playerHit heal.
    check('engine: counterbell heals on player hit (rebalanced)',
        bell.length === 1 && bell[0].effect === 'heal'
        && bell[0].damage === 0);
    const anchored = SY.evaluateHit(SY.createProcEngine(), {
        now: 0, source: 'echomortar', enemy: 'd',
        anchored: true, left: 'voltaiccoil',
        right: 'echomortar', relicKeys: ['groundingknot'] });
    // Milestone C rebalance: Grounding Knot duplicated the
    // anchored pair synergies' coil pulse; now it refunds,
    // so pairing it with a pulse/stun synergy pays out
    // twice over (damage + support budgets).
    check('engine: grounding knot refunds on anchored hit (rebalanced)',
        anchored.some((p) => p.id === 'groundingknot'
            && p.effect === 'refund' && p.damage === 0)
        && anchored.some((p) => p.effect === 'anchorPulse'));
    check('engine: gale/halo secondary ticks never count/proc',
        SY.evaluateHit(SY.createProcEngine(), {
            now: 0, source: 'galefantick', enemy: 'd',
            killed: true, left: 'galefan', right: 'moonhalo',
            relicKeys: ['haloreliquary'] }).length === 0
        && SY.evaluateHit(SY.createProcEngine(), {
            now: 0, source: 'moonhalotick', enemy: 'd',
            killed: true, left: 'galefan', right: 'moonhalo',
            relicKeys: ['haloreliquary'] }).length === 0);
    // New relics carry no flat stats / movement fields.
    check('milestone D relics are trigger-only, no flat stats',
        ['crosswindvane', 'haloreliquary', 'counterbell',
            'groundingknot'].every((k) => {
            const def = R.RELICS.find((r) => r.key === k);
            return def && def.dmg === undefined
                && def.cd === undefined
                && def.taken === undefined
                && def.maxHp === undefined
                && def.money === undefined
                && typeof def.claim === 'string';
        }));
}


// Milestone C relics: grants, flags, engine triggers.
{
    loadSave(base());
    for (const [flag, key] of [['arenaWave30', 'lanternwick'],
        ['arenaCustom12', 'starchart'],
        ['arenaDailyClear', 'patientfuse'],
        ['arenaModifierClear', 'twinledger']]) {
        const def = R.grantRelicForFlag(flag);
        check(`milestone C ${flag} grants ${key}`,
            def?.key === key && R.ownsRelic(key)
            && typeof def.claim === 'string'
            && def.dmg === undefined && def.cd === undefined
            && def.taken === undefined
            && def.maxHp === undefined
            && def.money === undefined);
        check(`milestone C ${flag} re-grant is a no-op`,
            R.grantRelicForFlag(flag) === null);
    }
    loadSave({ ...base(), flags: { arenaWave30: true,
        arenaCustom12: true, arenaDailyClear: true,
        arenaModifierClear: true } });
    check('milestone C flags derive ownership after reload',
        R.ownsRelic('lanternwick') && R.ownsRelic('starchart')
        && R.ownsRelic('patientfuse')
        && R.ownsRelic('twinledger'));
    const kill = SY.evaluateHit(SY.createProcEngine(), {
        now: 0, source: 'lanternsentry', enemy: 'd',
        killed: true, left: 'lanternsentry',
        right: 'starlingvolley', relicKeys: ['lanternwick'] });
    check('engine: lantern wick refunds on kill (+ relight)',
        kill.some((p) => p.id === 'lanternwick'
            && p.effect === 'refund'));
    const e = SY.createProcEngine();
    SY.evaluateHit(e, { now: 0, source: 'starlingvolley',
        enemy: 'd', left: 'starlingvolley', right: 'moonhalo',
        relicKeys: ['starchart'] });
    const alt = SY.evaluateHit(e, { now: 500,
        source: 'moonhalo', enemy: 'd', left: 'starlingvolley',
        right: 'moonhalo', relicKeys: ['starchart'] });
    check('engine: star chart heals on alternating slots',
        alt.some((p) => p.id === 'starchart'
            && p.effect === 'heal'));
    const fuse = SY.evaluatePlayerHit(SY.createProcEngine(),
        { now: 0, relicKeys: ['patientfuse'] });
    check('engine: patient fuse arcs on player hit',
        fuse.length === 1 && fuse[0].effect === 'arc'
        && fuse[0].damage === 3);
    const e2 = SY.createProcEngine();
    let procs = [];
    for (let i = 0; i < 9; i++) {
        procs = SY.evaluateHit(e2, {
            now: i * 100, source: 'sword', enemy: 'd',
            left: 'sword', right: 'whip',
            relicKeys: ['twinledger'],
        });
    }
    check('engine: twin ledger novas on 9th direct hit',
        procs.some((p) => p.id === 'twinledger'
            && p.effect === 'nova' && p.damage === 2));
    check('engine: sentry/starling secondary ticks never proc',
        SY.evaluateHit(SY.createProcEngine(), {
            now: 0, source: 'lanternsentrytick', enemy: 'd',
            killed: true, left: 'lanternsentry',
            right: 'starlingvolley',
            relicKeys: ['lanternwick'] }).length === 0
        && SY.evaluateHit(SY.createProcEngine(), {
            now: 0, source: 'starlingtick', enemy: 'd',
            killed: true, left: 'lanternsentry',
            right: 'starlingvolley',
            relicKeys: ['lanternwick'] }).length === 0);
    // Weapon+relic synergies for the new relics resolve.
    const lines = synergyCallouts({ left: 'lanternsentry',
        right: 'starlingvolley',
        relicKeys: ['lanternwick', 'twinledger'] });
    check('synergy: wick relight + ledger balance callouts',
        lines.some((l) => l.includes('Wick Relight'))
        && lines.some((l) => l.includes('Ledger Balance')),
        lines.join(' | '));
}

// Run draft (Milestone 2): offers, exclusions, wave hand,
// pick application, sanitize.
{
    const offer = RD.runRelicOffer({ seedKey: 'seed-a', point: 0 });
    check('run draft offer is 3 distinct relic cards',
        offer.length === 3 && new Set(offer).size === 3
        && offer.every((k) => RD.isRunRelicCard(k)),
        offer.join(','));
    check('run draft offer deterministic per seed+point',
        JSON.stringify(offer) === JSON.stringify(
            RD.runRelicOffer({ seedKey: 'seed-a', point: 0 })));
    const excluded = RD.runRelicOffer({
        equipped: ['galvanicheart', 'echobell'],
        runRelics: ['overchargecell'],
        seedKey: 'seed-a', point: 1,
    });
    check('run draft never offers equipped/held relics',
        !excluded.includes('runrelic_galvanicheart')
        && !excluded.includes('runrelic_echobell')
        && !excluded.includes('runrelic_overchargecell'));
    const dry = RD.runRelicOffer({
        equipped: RD.TRIGGER_RELIC_KEYS.slice(0, 6),
        runRelics: RD.TRIGGER_RELIC_KEYS.slice(6),
        seedKey: 'x', point: 0,
    });
    check('run draft dry pool fills with modifier cards',
        dry.length === 3
        && dry.every((k) => !RD.isRunRelicCard(k))
        && new Set(dry).size === 3, dry.join(','));
    const hand = RD.waveDraftHand({}, 2, 'run-a', {});
    check('wave hand is 2 perks + 1 run-relic card',
        hand.length === 3
        && hand.filter((k) => RD.isRunRelicCard(k)).length === 1
        && hand.filter((k) => WD.WAVE_PERK_KEYS.includes(k))
            .length === 2, hand.join(','));
    const handDry = RD.waveDraftHand({}, 2, 'run-a', {
        runRelics: RD.TRIGGER_RELIC_KEYS });
    check('wave hand falls back to 3 perks when relics dry',
        handDry.length === 3
        && handDry.every((k) => WD.WAVE_PERK_KEYS.includes(k)));
    const applied = RD.applyRunDraftPick([], 'runrelic_echobell');
    check('run draft pick adds relic, re-pick refused',
        JSON.stringify(applied.runRelics) === '["echobell"]'
        && RD.applyRunDraftPick(applied.runRelics,
            'runrelic_echobell') === null
        && RD.applyRunDraftPick([], 'runrelic_banana') === null
        && RD.applyRunDraftPick([], 'draft_heal').consumable
            === 'draft_heal');
    check('sanitizeRunRelics whitelists + dedupes',
        JSON.stringify(RD.sanitizeRunRelics(
            ['echobell', 'echobell', 'sniperlens', 42, null]))
            === '["echobell"]'
        && JSON.stringify(RD.sanitizeRunRelics('echobell'))
            === '[]');
    check('draft pool is trigger-only (no passive stacking)',
        RD.TRIGGER_RELIC_KEYS.length === 24
        && RD.TRIGGER_RELIC_KEYS.every((k) => {
            const def = R.RELICS.find((r) => r.key === k);
            return def && def.dmg === undefined
                && def.cd === undefined;
        }));
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nall relic tests passed');
process.exit(failures ? 1 : 0);
