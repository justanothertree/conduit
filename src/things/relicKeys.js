// relicKeys.js — the one relic key list, shared by relics.js
// (the defs) and GameManager.sanitizeUpgrades (the save
// whitelist). Leaf module with no imports: relics.js imports
// GameManager, so GameManager cannot import the defs back
// (circular) — and a hand-copied second list in the sanitizer
// is exactly how bellwrightchime/orreryring got dropped from
// equipped on reload when Worlds 8/9 added relics 8 and 9.
// Order matches RELICS in relics.js; tools/test_relics.mjs
// loops every key through save -> load and pins the two lists
// identical, so adding a relic means adding its key here too.
export const RELIC_KEYS = Object.freeze([
    'flowfeather', 'wardenplate', 'sentinelgear', 'sniperlens',
    'reshufflerdie', 'counterweightcore', 'floodwardenseal',
    'bellwrightchime', 'orreryring', 'loomshuttle',
    'galvanicheart', 'echobell', 'overchargecell',
    'thornplatesigil',
    'bloodrootcharm', 'stillpointpendulum', 'ripostespring',
    'forkedtongue',
    'crosswindvane', 'haloreliquary', 'counterbell',
    'groundingknot',
    'lanternwick', 'starchart', 'patientfuse', 'twinledger',
    'sundialgnomon', 'tideglass', 'foundryheart', 'spoolpin',
    'meridianpin', 'greenhouseglass', 'observatorylens',
    'beaconwick',
]);
