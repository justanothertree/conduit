// Co-op encounters (Milestone 3): split-role objective fights
// for two players, each with a scaled solo fallback so solo
// players are never hard-locked out. Pure state machine — no
// Phaser, no DOM — so BossArena owns spawning/rendering/sync
// and this module owns the rules (unit-probed in smoke via the
// scene, and mirrored to guests as a sanitized snapshot).
//
// Host-authoritative: only the host (or solo player) ticks this
// state. Guests render the snapshot + enemy puppets, so their
// telegraphs/markers/timers are the host's. Numbers are
// PROVISIONAL (flagged for Evan): timers, windows, HP boosts,
// add cadence. Nothing here touches player movement/physics,
// revive/bleed values, or mob caps (adds respect a small local
// cap well under the wave cap).
//
// Editor exposure: COOP_EDITOR_TEMPLATES below describes each
// encounter as a placeable module (spawnCoopModule, Milestone
// B); the editor can offer these without importing scene code.
// The same state machine runs in BossArena (arena anchor) and
// in map modules (rect anchor, puzzlePieces.CoopModule).

export const COOP_ENCOUNTERS = [
    {
        key: 'twinBells',
        name: 'TWIN BELLS',
        tagline: 'Split targets — drop both bells together',
        roles: [
            { key: 'west', label: 'WEST BELL', color: '#67e8f9' },
            { key: 'east', label: 'EAST BELL', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: bells wake one at a time, '
            + 'no together-window.',
        coopNote: 'Both bells live. When one falls, the other '
            + 'must fall within 10s or the first re-rings at '
            + 'half health. Roles swap for round 2.',
        rounds: 2,
        timeMs: 150000, soloTimeMs: 180000,
        windowMs: 10000,
        targetType: 'clapper', targetHp: 90,
    },
    {
        key: 'crossfirePlates',
        name: 'CROSSFIRE PLATES',
        tagline: 'Simultaneous plates — hold both, cover each other',
        roles: [
            { key: 'west', label: 'WEST PLATE', color: '#67e8f9' },
            { key: 'east', label: 'EAST PLATE', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: a plate latches for 7s after '
            + 'you step off, so you can run between them.',
        coopNote: 'Stand on both plates to charge the gate. '
            + 'One plate charges slowly; adds hunt the holders.',
        rounds: 1,
        timeMs: 120000, soloTimeMs: 150000,
        latchMs: 7000,
        addEveryMs: 18000, addCap: 4,
    },
    {
        key: 'lanternEscort',
        name: 'LANTERN ESCORT',
        tagline: 'Escort + guard — walk the lantern east',
        roles: [
            { key: 'escort', label: 'ESCORT', color: '#fde68a' },
            { key: 'guard', label: 'GUARD', color: '#86efac' },
        ],
        soloNote: 'Scaled solo: bigger escort ring, slower '
            + 'lantern, fewer adds.',
        coopNote: 'ESCORT stays in the lantern ring to move it; '
            + 'GUARD kills the adds chewing on it. Either '
            + 'player can step into the ring.',
        rounds: 1,
        timeMs: 180000, soloTimeMs: 210000,
        addEveryMs: 16000, soloAddEveryMs: 22000, addCap: 4,
        lanternStartX: 600, lanternGoalX: 1450, lanternY: 1100,
    },
    {
        key: 'dividedChoir',
        name: 'DIVIDED CHOIR',
        tagline: 'Divided arena — break both conduits, then converge',
        roles: [
            { key: 'west', label: 'WEST CONDUIT', color: '#67e8f9' },
            { key: 'east', label: 'EAST CONDUIT', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: one conduit per cycle, longer '
            + 'shield-down window.',
        coopNote: 'The Choir is shielded. Break both conduits '
            + 'to drop the shield, then converge on the boss '
            + 'before it re-raises.',
        rounds: 2,
        timeMs: 240000, soloTimeMs: 270000,
        windowMs: 14000, soloWindowMs: 18000,
        targetType: 'prism', targetHp: 70,
    },
    // --- Milestone D encounters ---
    {
        key: 'torchRelay',
        name: 'TORCH RELAY',
        tagline: 'Relay run — carry the torch plate to plate',
        roles: [
            { key: 'west', label: 'WEST RUNNER', color: '#67e8f9' },
            { key: 'east', label: 'EAST RUNNER', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: 3 deliveries instead of 4, '
            + 'longer clock.',
        coopNote: 'One runner carries the torch to the far '
            + 'plate — the partner cannot receive it for '
            + 'them, so cover the carrier. Runners alternate: '
            + 'only the partner may pick up the next leg. '
            + 'Adds hunt the carrier.',
        rounds: 1,
        timeMs: 150000, soloTimeMs: 180000,
        deliveries: 4, soloDeliveries: 3,
        addEveryMs: 20000, addCap: 4,
    },
    {
        key: 'wardSiege',
        name: 'WARD SIEGE',
        tagline: 'Hold the ring — charge the ward, hunt the adds',
        roles: [
            { key: 'warden', label: 'WARDEN', color: '#fde68a' },
            { key: 'hunter', label: 'HUNTER', color: '#86efac' },
        ],
        soloNote: 'Scaled solo: bigger ward ring, faster '
            + 'charge, fewer adds.',
        coopNote: 'WARDEN stands in the ward ring to charge '
            + 'and repair it; HUNTER kills the adds chewing '
            + 'it. Either player can step into the ring — '
            + 'both inside charges faster but nobody hunts.',
        rounds: 1,
        timeMs: 180000, soloTimeMs: 210000,
        addEveryMs: 15000, soloAddEveryMs: 20000, addCap: 5,
    },
    {
        key: 'mirrorHunt',
        name: 'MIRROR HUNT',
        tagline: 'One lit mirror — split up, call the swap',
        roles: [
            { key: 'west', label: 'WEST HUNTER', color: '#67e8f9' },
            { key: 'east', label: 'EAST HUNTER', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: the lit mirror swaps '
            + 'slower, longer clock.',
        coopNote: 'Only the LIT mirror can be hurt. It '
            + 'swaps sides every 12s (damage carries over), '
            + 'so split up and call the swap. Drop both, '
            + 'twice.',
        rounds: 2,
        timeMs: 180000, soloTimeMs: 210000,
        windowMs: 12000, soloWindowMs: 16000,
        targetType: 'mirrorling', targetHp: 80,
    },
    // --- Milestone B encounters ---
    {
        key: 'signalPlates',
        name: 'SIGNAL PLATES',
        tagline: 'One lit plate — holder charges, partner hunts, swap on the signal',
        roles: [
            { key: 'west', label: 'WEST SIGNAL', color: '#67e8f9' },
            { key: 'east', label: 'EAST SIGNAL', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: the lit plate swaps slower '
            + 'and latches for 7s after you step off.',
        coopNote: 'Only the LIT plate charges. It swaps sides '
            + 'every 14s — the holder becomes the hunter and '
            + 'the hunter runs to hold. Adds hunt the holder.',
        rounds: 1,
        timeMs: 150000, soloTimeMs: 180000,
        windowMs: 14000, soloWindowMs: 20000,
        latchMs: 7000,
        addEveryMs: 18000, addCap: 4,
    },
    {
        key: 'vaultRelay',
        name: 'VAULT RELAY',
        tagline: 'Carrier + receiver — deliver only while your partner holds the vault plate',
        roles: [
            { key: 'west', label: 'WEST VAULT', color: '#67e8f9' },
            { key: 'east', label: 'EAST VAULT', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: 3 deliveries, no receiver '
            + 'needed, longer clock.',
        coopNote: 'Carry the vault key plate to plate — but '
            + 'a delivery only counts while your PARTNER '
            + 'stands on the destination plate receiving it. '
            + 'Runners alternate legs. Adds hunt the carrier.',
        rounds: 1,
        timeMs: 180000, soloTimeMs: 210000,
        deliveries: 4, soloDeliveries: 3,
        addEveryMs: 20000, addCap: 4,
    },
    // --- Dec 29 encounters (provisional numbers) ---
    {
        key: 'seesawPlates',
        name: 'SEESAW PLATES',
        tagline: 'Balance the beam — exactly one plate held charges, both stalls it',
        roles: [
            { key: 'west', label: 'WEST BEAM', color: '#67e8f9' },
            { key: 'east', label: 'EAST BEAM', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: the lit plate swaps slower '
            + 'and latches for 7s after you step off.',
        coopNote: 'Only the LIT plate charges, and only while '
            + 'exactly one plate is held — both held stalls '
            + 'the beam. It swaps sides every 12s. Adds hunt '
            + 'the holder.',
        rounds: 1,
        timeMs: 150000, soloTimeMs: 180000,
        windowMs: 12000, soloWindowMs: 18000,
        latchMs: 7000,
        addEveryMs: 18000, addCap: 4,
    },
    {
        key: 'emberRelay',
        name: 'EMBER RELAY',
        tagline: 'Carrier + anchor — deliver only while your partner holds the source plate',
        roles: [
            { key: 'west', label: 'WEST EMBER', color: '#67e8f9' },
            { key: 'east', label: 'EAST EMBER', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: 3 deliveries, no anchor '
            + 'needed, longer clock.',
        coopNote: 'Carry the ember plate to plate — but a '
            + 'delivery only counts while your PARTNER stays '
            + 'anchored on the SOURCE plate you left. Runners '
            + 'alternate legs. Adds hunt the carrier.',
        rounds: 1,
        timeMs: 180000, soloTimeMs: 210000,
        deliveries: 4, soloDeliveries: 3,
        addEveryMs: 20000, addCap: 4,
    },
    // --- Dec 30 encounters (provisional numbers) ---
    {
        key: 'beaconPlates',
        name: 'BEACON PLATES',
        tagline: 'One lit beacon — hold it or the charge decays',
        roles: [
            { key: 'west', label: 'WEST BEACON', color: '#67e8f9' },
            { key: 'east', label: 'EAST BEACON', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: the lit beacon swaps slower '
            + 'and latches for 7s after you step off.',
        coopNote: 'Only the LIT beacon charges, and charge '
            + 'DECAYS while nobody holds it — the hunter '
            + 'covers, the holder never leaves. It swaps '
            + 'sides every 14s. Adds hunt the holder.',
        rounds: 1,
        timeMs: 150000, soloTimeMs: 180000,
        windowMs: 14000, soloWindowMs: 20000,
        latchMs: 7000,
        addEveryMs: 18000, addCap: 4,
    },
    {
        key: 'shadowRelay',
        name: 'SHADOW RELAY',
        tagline: 'Carrier + shadow — deliver only while your partner stays off both plates',
        roles: [
            { key: 'west', label: 'WEST SHADOW', color: '#67e8f9' },
            { key: 'east', label: 'EAST SHADOW', color: '#f0abfc' },
        ],
        soloNote: 'Scaled solo: 3 deliveries, no shadow '
            + 'needed, longer clock.',
        coopNote: 'Carry the shadow plate to plate — but a '
            + 'delivery only counts while your PARTNER stays '
            + 'in shadow, off BOTH plates, covering you. '
            + 'Runners alternate legs. Adds hunt the carrier.',
        rounds: 1,
        timeMs: 180000, soloTimeMs: 210000,
        deliveries: 4, soloDeliveries: 3,
        addEveryMs: 20000, addCap: 4,
    },
];

export const COOP_BY_KEY = Object.fromEntries(
    COOP_ENCOUNTERS.map((d) => [d.key, d]));

// Placeable module keys (spawnCoopModule `module` prop): the
// nine co-op encounters plus 'boss' (single-boss module, boss
// type in the `boss` prop). Boss-bearing modules are the ones
// carrying a boss; every module spawns enemies, so all of them
// are race-banned like encounter zones. Mirrors in
// editorTools.js / server/mapValidation.js (audited).
export const MODULE_KEYS = [...COOP_ENCOUNTERS.map((d) => d.key),
    'boss'];
export const MODULE_BOSS_BEARING = new Set(['dividedChoir', 'boss']);

// Editor templates: one entry per encounter type, in the shape
// a template picker needs.
export const COOP_EDITOR_TEMPLATES = COOP_ENCOUNTERS.map((d) => ({
    type: 'spawnCoopModule',
    module: d.key,
    encounter: d.key,
    label: `Co-op: ${d.name}`,
    roles: d.roles.map((r) => r.label),
    soloFallback: d.soloNote,
    coop: d.coopNote,
}));

// Encounter geometry anchor: where targets/plates/lantern/boss
// sit. BossArena uses the arena anchor (the original fixed
// coordinates); a placed module derives one from its rect via
// coopAnchorForRect, so the identical rules run in a custom
// map room of any (validated) size.
export const ARENA_ANCHOR = {
    west: { x: 700, y: 1080 }, east: { x: 1350, y: 1080 },
    westPlate: { x: 640, y: 1000 }, eastPlate: { x: 1376, y: 1000 },
    westConduit: { x: 640, y: 1000 },
    eastConduit: { x: 1376, y: 1000 },
    lanternStartX: 600, lanternGoalX: 1450, lanternY: 1100,
    boss: { x: 1024, y: 896 },
};

export function coopAnchorForRect(rect) {
    const w = rect.x1 - rect.x0;
    const h = rect.y1 - rect.y0;
    const floorY = rect.y1;
    // Clamp spawn heights to the module's own height: the
    // shortest legal module is 6 tiles (192px), so the
    // arena-tuned boss anchor (256px above the floor) and
    // conduit anchors (192px) would spawn at/above the
    // module ceiling, outside the locked rect. Keep every
    // anchor at least 32px inside the rect (boss 64px, so
    // its body clears the ceiling); tall modules keep the
    // original arena offsets exactly.
    const dyIn = (dy, margin = 32) => Math.min(dy,
        Math.max(32, h - margin));
    const at = (fx, dy) => ({
        x: Math.round(rect.x0 + w * fx), y: Math.round(floorY - dy),
    });
    return {
        west: at(0.16, dyIn(64)), east: at(0.84, dyIn(64)),
        // Plates sit at floor level so standing on the floor
        // pad counts (occupancy radius 95 in tickCoop).
        westPlate: at(0.14, dyIn(64)),
        eastPlate: at(0.86, dyIn(64)),
        // Conduits float at ledge height: shootable from the
        // floor, clear of the boss's ground game.
        westConduit: at(0.14, dyIn(192)),
        eastConduit: at(0.86, dyIn(192)),
        lanternStartX: Math.round(rect.x0 + w * 0.12),
        lanternGoalX: Math.round(rect.x0 + w * 0.88),
        lanternY: Math.round(floorY - dyIn(52)),
        boss: at(0.5, dyIn(256, 64)),
    };
}

function targetsFor(def, coop, round, anchor = ARENA_ANCHOR) {
    if (def.key === 'twinBells') {
        // Solo: east bell sleeps until west falls (pending).
        return [
            { slot: 'west', role: 'west', label: 'WEST BELL',
                ...anchor.west, alive: true, pending: false, hpFrac: 1,
                netId: null },
            { slot: 'east', role: 'east', label: 'EAST BELL',
                ...anchor.east, alive: coop, pending: !coop, hpFrac: 1,
                netId: null },
        ];
    }
    if (def.key === 'mirrorHunt') {
        // Only the lit (west first) mirror exists; the other
        // sleeps pending until the swap timer or a kill
        // wakes it. hpFrac carries across swaps.
        return [
            { slot: 'west', role: 'west', label: 'WEST MIRROR',
                ...anchor.west, alive: true, pending: false,
                hpFrac: 1, netId: null },
            { slot: 'east', role: 'east', label: 'EAST MIRROR',
                ...anchor.east, alive: false, pending: true,
                hpFrac: 1, netId: null },
        ];
    }
    if (def.key === 'dividedChoir') {
        // Solo: one conduit per cycle, alternating sides.
        const soloSlot = round % 2 === 1 ? 'west' : 'east';
        return [
            { slot: 'west', role: 'west', label: 'WEST CONDUIT',
                ...anchor.westConduit, alive: coop || soloSlot === 'west',
                pending: !coop && soloSlot !== 'west',
                hpFrac: 1, netId: null },
            { slot: 'east', role: 'east', label: 'EAST CONDUIT',
                ...anchor.eastConduit, alive: coop || soloSlot === 'east',
                pending: !coop && soloSlot !== 'east',
                hpFrac: 1, netId: null },
        ];
    }
    return [];
}

// Create the encounter state + initial spawn events.
// coop=false is the scaled solo variant (also used when a
// partner leaves mid-encounter: setScaled flips it live).
export function createCoopState(key,
    { coop = false, anchor = ARENA_ANCHOR } = {}) {
    const def = COOP_BY_KEY[key];
    if (!def) return null;
    const state = {
        key, coop: !!coop, scaled: !coop,
        phase: 'active', round: 1, rounds: def.rounds,
        timerMs: coop ? def.timeMs : def.soloTimeMs,
        windowMs: def.key === 'mirrorHunt'
            || (def.key === 'signalPlates' || def.key === 'seesawPlates' || def.key === 'beaconPlates')
            ? (coop ? def.windowMs : def.soloWindowMs) : null,
        lit: (def.key === 'signalPlates' || def.key === 'seesawPlates' || def.key === 'beaconPlates') ? 'west' : null,
        shielded: def.key === 'dividedChoir',
        charge: 0, progress: 0, seq: 0,
        roles: { host: def.roles[0].key, guest: def.roles[1].key },
        anchor,
        targets: targetsFor(def, coop, 1, anchor),
        plates: def.key === 'crossfirePlates'
            || def.key === 'torchRelay'
            || (def.key === 'signalPlates' || def.key === 'seesawPlates' || def.key === 'beaconPlates')
            || (def.key === 'vaultRelay' || def.key === 'emberRelay' || def.key === 'shadowRelay') ? [
            { role: 'west',
                label: def.key === 'torchRelay'
                    ? 'WEST TORCH'
                    : (def.key === 'vaultRelay' || def.key === 'emberRelay' || def.key === 'shadowRelay')
                        ? 'WEST VAULT'
                        : (def.key === 'signalPlates' || def.key === 'seesawPlates' || def.key === 'beaconPlates')
                            ? 'WEST SIGNAL ★ LIT' : 'WEST PLATE',
                ...anchor.westPlate,
                occupied: false, latchedMs: 0 },
            { role: 'east',
                label: def.key === 'torchRelay'
                    ? 'EAST TORCH'
                    : (def.key === 'vaultRelay' || def.key === 'emberRelay' || def.key === 'shadowRelay')
                        ? 'EAST VAULT'
                        : (def.key === 'signalPlates' || def.key === 'seesawPlates' || def.key === 'beaconPlates')
                            ? 'EAST SIGNAL' : 'EAST PLATE',
                ...anchor.eastPlate,
                occupied: false, latchedMs: 0 },
        ] : [],
        relay: def.key === 'torchRelay' || (def.key === 'vaultRelay' || def.key === 'emberRelay' || def.key === 'shadowRelay') ? {
            carrying: false, carrier: null,
            // Co-op runners strictly alternate legs (west
            // first): without this the deliverer, still
            // standing on the plate, instantly re-picks the
            // torch and one player runs every leg. Solo:
            // null = the lone runner may always pick up.
            nextCarrier: coop ? 'west' : null,
            from: 'west', to: 'east', deliveries: 0,
            needed: coop ? def.deliveries
                : def.soloDeliveries,
        } : null,
        // Ward Siege reuses the lantern slot as its ward
        // crystal (hp + ring occupancy), parked centre.
        lantern: def.key === 'lanternEscort'
            ? { x: anchor.lanternStartX, y: anchor.lanternY,
                hp: 100, moving: false }
            : def.key === 'wardSiege'
                ? { x: Math.round((anchor.lanternStartX
                        + anchor.lanternGoalX) / 2),
                    y: anchor.lanternY, hp: 100,
                    moving: false }
                : null,
        bossAlive: def.key === 'dividedChoir',
        bossHpFrac: 1, bossNetId: null,
        addTimerMs: def.addEveryMs ?? 0,
        objective: '', message: '', messageSeq: 0,
    };
    state.objective = objectiveFor(state);
    const events = state.targets.filter((t) => t.alive)
        .map((t) => ({ type: 'spawnTarget', slot: t.slot }));
    if (state.bossAlive) events.push({ type: 'spawnBoss' });
    return { state, events };
}

export function objectiveFor(state) {
    const def = COOP_BY_KEY[state.key];
    if (!def) return '';
    if (state.phase === 'success') return 'ENCOUNTER CLEAR';
    if (state.phase === 'failed') return 'ENCOUNTER FAILED — retry from the menu';
    switch (state.key) {
    case 'twinBells':
        return state.scaled
            ? `Drop the lit bell (round ${state.round}/${state.rounds})`
            : state.windowMs != null
                ? 'ONE BELL DOWN — drop the other NOW'
                : `Split up: drop both bells together (round ${state.round}/${state.rounds})`;
    case 'crossfirePlates':
        return state.scaled
            ? 'Latch one plate, run to the other — charge the gate'
            : 'Hold BOTH plates — cover each other from adds';
    case 'lanternEscort':
        return state.lantern?.moving
            ? 'Lantern moving — GUARD the adds off it'
            : 'ESCORT: stand in the lantern ring to move it east';
    case 'torchRelay': {
        const r = state.relay;
        return r?.carrying
            ? `Torch carried — deliver it ${r.to.toUpperCase()} `
                + `(${r.deliveries}/${r.needed})`
            : `Pick up the torch ${r?.from.toUpperCase() ?? ''} `
                + `(${r?.deliveries ?? 0}/${r?.needed ?? 0})`
                + (r?.nextCarrier
                    ? ` — ${r.nextCarrier.toUpperCase()} RUNNER`
                    : '');
    }
    case 'wardSiege':
        return state.lantern?.moving
            ? 'Ward charging — HUNTER, keep the adds off it'
            : 'WARDEN: stand in the ward ring to charge it';
    case 'mirrorHunt': {
        const lit = state.targets.find((t) => t.alive);
        return lit
            ? `${lit.label} is LIT — hunt it `
                + `(round ${state.round}/${state.rounds})`
            : 'Mirror down — wake the other';
    }
    case 'signalPlates':
        return `${(state.lit ?? 'west').toUpperCase()} SIGNAL `
            + `IS LIT — holder charges, partner hunts `
            + `(${Math.floor(state.charge)}%)`;
    case 'seesawPlates':
        return `${(state.lit ?? 'west').toUpperCase()} BEAM `
            + `IS LIT — exactly one plate held `
            + `(${Math.floor(state.charge)}%)`;
    case 'beaconPlates':
        return `${(state.lit ?? 'west').toUpperCase()} BEACON `
            + `IS LIT — hold it, charge decays `
            + `(${Math.floor(state.charge)}%)`;
    case 'shadowRelay': {
        const r = state.relay;
        return r?.carrying
            ? (state.scaled
                ? `Shadow carried — deliver it ${r.to.toUpperCase()} `
                    + `(${r.deliveries}/${r.needed})`
                : `Shadow carried ${r.to.toUpperCase()} — partner, `
                    + `STAY OFF BOTH PLATES `
                    + `(${r.deliveries}/${r.needed})`)
            : `Pick up the shadow ${r?.from.toUpperCase() ?? ''} `
                + `(${r?.deliveries ?? 0}/${r?.needed ?? 0})`;
    }
    case 'emberRelay': {
        const r = state.relay;
        return r?.carrying
            ? (state.scaled
                ? `Ember carried — deliver it ${r.to.toUpperCase()} `
                    + `(${r.deliveries}/${r.needed})`
                : `Ember carried ${r.to.toUpperCase()} — partner, `
                    + `ANCHOR THE ${r.from.toUpperCase()} PLATE `
                    + `(${r.deliveries}/${r.needed})`)
            : `Pick up the ember ${r?.from.toUpperCase() ?? ''} `
                + `(${r?.deliveries ?? 0}/${r?.needed ?? 0})`;
    }
    case 'vaultRelay': {
        const r = state.relay;
        return r?.carrying
            ? (state.scaled
                ? `Key carried — deliver it ${r.to.toUpperCase()} `
                    + `(${r.deliveries}/${r.needed})`
                : `Key carried ${r.to.toUpperCase()} — partner, `
                    + `HOLD THE ${r.to.toUpperCase()} VAULT `
                    + `(${r.deliveries}/${r.needed})`)
            : `Pick up the vault key ${r?.from.toUpperCase() ?? ''} `
                + `(${r?.deliveries ?? 0}/${r?.needed ?? 0})`
                + (r?.nextCarrier
                    ? ` — ${r.nextCarrier.toUpperCase()} RUNNER`
                    : '');
    }
    case 'dividedChoir':
        return state.shielded
            ? (state.scaled
                ? 'Break the lit conduit to drop the shield'
                : 'Split up: break BOTH conduits to drop the shield')
            : 'SHIELD DOWN — converge on the Choir';
    default: return def.tagline;
    }
}

// Partner left / host adopted solo: flip to the scaled variant
// live instead of soft-locking (plates latch, together-window
// and second conduit/bell stop being required).
export function setScaled(state, events) {
    if (!state || state.scaled || state.phase !== 'active') return;
    state.scaled = true;
    state.coop = false;
    if (state.key === 'twinBells') {
        state.windowMs = null;
        const live = state.targets.filter((t) => t.alive);
        if (!live.length) {
            const next = state.targets.find((t) => t.pending)
                ?? state.targets[0];
            next.pending = false;
            events.push({ type: 'spawnTarget', slot: next.slot,
                hpFrac: 1 });
            next.alive = true;
        } else if (live.length === 2) {
            // Both bells up: solo keeps both but drops the
            // together-window — kill them in any order.
        }
    }
    if ((state.key === 'torchRelay'
        || state.key === 'vaultRelay') && state.relay) {
        const def2 = COOP_BY_KEY[state.key];
        state.relay.needed = Math.min(state.relay.needed,
            Math.max(state.relay.deliveries + 1,
                def2.soloDeliveries));
        state.relay.nextCarrier = null;
    }
    if ((state.key === 'mirrorHunt'
        || state.key === 'signalPlates')
        && state.windowMs != null) {
        state.windowMs = Math.max(state.windowMs,
            COOP_BY_KEY[state.key].soloWindowMs);
    }
    if (state.key === 'dividedChoir' && state.shielded) {
        // One conduit is enough now; if one already fell, the
        // shield drops on the next tick.
        const anyDown = state.targets.some(
            (t) => !t.alive && !t.pending);
        if (anyDown) dropShield(state, events);
    }
    say(state, events, 'PARTNER LEFT — SCALED SOLO' );
    state.objective = objectiveFor(state);
}

function dropShield(state, events) {
    const def = COOP_BY_KEY[state.key];
    state.shielded = false;
    state.windowMs = state.scaled
        ? def.soloWindowMs : def.windowMs;
    events.push({ type: 'shieldDown' });
    say(state, events, 'SHIELD DOWN — CONVERGE' );
}

function say(state, events, text) {
    state.message = text;
    state.messageSeq++;
    events.push({ type: 'message', text });
}

function fail(state, events, reason) {
    state.phase = 'failed';
    state.objective = objectiveFor(state);
    events.push({ type: 'failed', reason });
    say(state, events, reason === 'lantern'
            ? 'LANTERN SHATTERED'
            : reason === 'ward' ? 'WARD SHATTERED'
            : 'TIME UP' );
}

function succeed(state, events) {
    state.phase = 'success';
    state.progress = 1;
    state.objective = objectiveFor(state);
    events.push({ type: 'success' });
}

// Tick the host state. Input:
//   dtMs, players: [{role,x,y,alive,downed}] (host+guest),
//   targets: {slot:{alive,hpFrac,x,y,netId}} from live enemies,
//   boss: {alive,hpFrac,netId} | null,
//   addsAlive, lanternThreats (enemies chewing the lantern).
// Returns events for the scene to apply (spawns, shield, end).
export function tickCoop(state, input) {
    const events = [];
    if (!state || state.phase !== 'active') return events;
    const def = COOP_BY_KEY[state.key];
    const dt = Math.max(0, Math.min(250, input.dtMs ?? 0));
    const players = (input.players ?? [])
        .filter((p) => p && p.alive && !p.downed);
    state.seq++;

    // Sync target truth from the scene's live enemies.
    for (const t of state.targets) {
        const live = input.targets?.[t.slot];
        if (!live) continue;
        if (t.alive && !live.alive) {
            t.alive = false;
            t.hpFrac = 0;
            events.push({ type: 'targetDown', slot: t.slot });
        } else if (live.alive) {
            t.hpFrac = Math.max(0, Math.min(1, live.hpFrac ?? 1));
            if (Number.isFinite(live.x)) t.x = live.x;
            if (Number.isFinite(live.y)) t.y = live.y;
        }
        if (live.netId) t.netId = live.netId;
    }
    if (input.boss) {
        state.bossAlive = !!input.boss.alive;
        state.bossHpFrac = Math.max(0,
            Math.min(1, input.boss.hpFrac ?? 1));
        if (input.boss.netId) state.bossNetId = input.boss.netId;
    }

    state.timerMs -= dt;
    if (state.timerMs <= 0) {
        state.timerMs = 0;
        fail(state, events, 'time');
        return events;
    }

    if (state.key === 'twinBells') {
        const alive = state.targets.filter((t) => t.alive);
        const pending = state.targets.filter((t) => t.pending);
        if (!alive.length && pending.length) {
            // Solo sequence: wake the next bell.
            const next = pending[0];
            next.pending = false;
            next.alive = true;
            next.hpFrac = 1;
            events.push({ type: 'spawnTarget', slot: next.slot });
        } else if (!alive.length && !pending.length) {
            if (state.round >= state.rounds) {
                succeed(state, events);
                return events;
            }
            state.round++;
            // Roles swap so both players play both sides.
            [state.roles.host, state.roles.guest]
                = [state.roles.guest, state.roles.host];
            state.targets = targetsFor(def, !state.scaled,
                state.round, state.anchor);
            for (const t of state.targets.filter((x) => x.alive)) {
                events.push({ type: 'spawnTarget', slot: t.slot });
            }
            say(state, events,
                `ROUND ${state.round} — ROLES SWAP`);
        } else if (!state.scaled && alive.length === 1
            && state.windowMs == null) {
            state.windowMs = def.windowMs;
            say(state, events, 'ONE BELL DOWN — 10s FOR THE OTHER' );
        }
        if (state.windowMs != null) {
            state.windowMs -= dt;
            if (state.windowMs <= 0) {
                state.windowMs = null;
                const dead = state.targets.find((t) => !t.alive);
                if (dead && alive.length) {
                    dead.alive = true;
                    dead.hpFrac = 0.5;
                    events.push({ type: 'spawnTarget',
                        slot: dead.slot, hpFrac: 0.5 });
                    say(state, events, 'THE BELL RE-RINGS' );
                }
            }
        }
        const done = state.targets.filter(
            (t) => !t.alive && !t.pending).length;
        state.progress = ((state.round - 1) + done / 2)
            / state.rounds;
    }

    if (state.key === 'crossfirePlates') {
        for (const plate of state.plates) {
            plate.occupied = players.some((p) => Math.hypot(
                p.x - plate.x, p.y - plate.y) <= 95);
            if (plate.occupied) {
                plate.latchedMs = state.scaled ? def.latchMs : 0;
            } else if (plate.latchedMs > 0) {
                plate.latchedMs = Math.max(
                    0, plate.latchedMs - dt);
            }
        }
        const held = state.plates.filter(
            (p) => p.occupied || p.latchedMs > 0).length;
        // Both plates: full rate. One plate: slow trickle, so
        // a downed partner never hard-stalls the encounter.
        state.charge = Math.min(100, state.charge
            + (held === 2 ? 4 : held === 1 ? 1 : 0) * dt / 1000);
        state.progress = state.charge / 100;
        state.addTimerMs -= dt;
        if (state.addTimerMs <= 0) {
            state.addTimerMs = def.addEveryMs;
            if ((input.addsAlive ?? 0) < def.addCap) {
                events.push({ type: 'spawnAdds',
                    types: ['kite', 'tick'] });
                say(state, events, 'ADDS INBOUND — COVER THE PLATES' );
            }
        }
        if (state.charge >= 100) {
            succeed(state, events);
            return events;
        }
    }

    if (state.key === 'lanternEscort') {
        const lantern = state.lantern;
        const ring = state.scaled ? 220 : 170;
        lantern.moving = players.some((p) => Math.hypot(
            p.x - lantern.x, p.y - lantern.y) <= ring);
        if (lantern.moving) {
            lantern.x += (state.scaled ? 22 : 28) * dt / 1000;
        }
        const threats = Math.max(0,
            Math.min(6, input.lanternThreats ?? 0));
        if (threats > 0) {
            lantern.hp -= threats * 4 * dt / 1000;
        } else if (lantern.moving) {
            lantern.hp = Math.min(100,
                lantern.hp + 1 * dt / 1000);
        }
        const anchor = state.anchor ?? ARENA_ANCHOR;
        state.progress = Math.max(0, Math.min(1,
            (lantern.x - anchor.lanternStartX)
            / Math.max(1,
                anchor.lanternGoalX - anchor.lanternStartX)));
        state.addTimerMs -= dt;
        if (state.addTimerMs <= 0) {
            state.addTimerMs = state.scaled
                ? def.soloAddEveryMs : def.addEveryMs;
            if ((input.addsAlive ?? 0) < def.addCap) {
                events.push({ type: 'spawnAdds',
                    types: ['tick', 'duck'],
                    x: lantern.x });
                say(state, events, 'ADDS ON THE LANTERN' );
            }
        }
        if (lantern.hp <= 0) {
            lantern.hp = 0;
            fail(state, events, 'lantern');
            return events;
        }
        if (lantern.x >= (state.anchor ?? ARENA_ANCHOR).lanternGoalX) {
            succeed(state, events);
            return events;
        }
    }

    if (state.key === 'torchRelay' || state.key === 'vaultRelay'
        || state.key === 'emberRelay' || state.key === 'shadowRelay') {
        const relay = state.relay;
        for (const plate of state.plates) {
            plate.occupied = players.some((p) => Math.hypot(
                p.x - plate.x, p.y - plate.y) <= 95);
        }
        // Carrier downed/gone: the torch drops and the leg
        // restarts from its pickup plate (no soft-lock).
        if (relay.carrying
            && !players.some((p) => p.role === relay.carrier)) {
            relay.carrying = false;
            relay.carrier = null;
            say(state, events, state.key === 'vaultRelay'
                ? 'KEY DROPPED — PICK IT UP AGAIN'
                : state.key === 'emberRelay'
                    ? 'EMBER DROPPED — PICK IT UP AGAIN'
                : state.key === 'shadowRelay'
                    ? 'SHADOW DROPPED — PICK IT UP AGAIN'
                    : 'TORCH DROPPED — PICK IT UP AGAIN');
        }
        if (!relay.carrying) {
            const plate = state.plates.find(
                (pl) => pl.role === relay.from);
            const picker = players.find((p) => Math.hypot(
                p.x - plate.x, p.y - plate.y) <= 95
                && (!relay.nextCarrier
                    || p.role === relay.nextCarrier));
            if (picker) {
                relay.carrying = true;
                relay.carrier = picker.role;
                say(state, events, state.key === 'vaultRelay'
                    ? `KEY TAKEN — RUN IT ${relay.to.toUpperCase()}, PARTNER RECEIVE`
                    : state.key === 'emberRelay'
                        ? `EMBER TAKEN — RUN IT ${relay.to.toUpperCase()}, PARTNER ANCHOR`
                    : state.key === 'shadowRelay'
                        ? `SHADOW TAKEN — RUN IT ${relay.to.toUpperCase()}, PARTNER IN SHADOW`
                        : `TORCH LIT — RUN IT ${relay.to.toUpperCase()}`);
            }
        } else {
            const plate = state.plates.find(
                (pl) => pl.role === relay.to);
            const carrier = players.find(
                (p) => p.role === relay.carrier);
            // Vault Relay split role: in co-op the partner
            // must be receiving on the destination plate —
            // the carrier arriving alone does not deliver.
            const anchorPlate = state.plates.find(
                (pl) => pl.role === relay.from);
            const receiverReady = state.scaled
                || (state.key === 'vaultRelay'
                    ? players.some((p) => p.role !== relay.carrier
                        && Math.hypot(p.x - plate.x,
                            p.y - plate.y) <= 95)
                    : state.key === 'emberRelay'
                        ? players.some((p) => p.role !== relay.carrier
                            && Math.hypot(p.x - anchorPlate.x,
                                p.y - anchorPlate.y) <= 95)
                    : state.key === 'shadowRelay'
                        ? players.some((p) => p.role !== relay.carrier
                            && state.plates.every((pl) =>
                                Math.hypot(p.x - pl.x,
                                    p.y - pl.y) > 95))
                        : true);
            if (carrier && receiverReady
                && Math.hypot(carrier.x - plate.x,
                    carrier.y - plate.y) <= 95) {
                relay.deliveries++;
                relay.carrying = false;
                relay.nextCarrier = state.scaled ? null
                    : (relay.carrier === 'west'
                        ? 'east' : 'west');
                relay.carrier = null;
                [relay.from, relay.to]
                    = [relay.to, relay.from];
                state.progress = relay.deliveries
                    / relay.needed;
                if (relay.deliveries >= relay.needed) {
                    succeed(state, events);
                    return events;
                }
                say(state, events,
                    `DELIVERED ${relay.deliveries}/`
                    + `${relay.needed} — BACK THE OTHER WAY`);
            }
        }
        state.progress = relay.deliveries / relay.needed;
        state.addTimerMs -= dt;
        if (state.addTimerMs <= 0) {
            state.addTimerMs = def.addEveryMs;
            if ((input.addsAlive ?? 0) < def.addCap) {
                events.push({ type: 'spawnAdds',
                    types: ['kite', 'tick'] });
                say(state, events, 'ADDS INBOUND — COVER THE CARRIER');
            }
        }
    }

    if (state.key === 'wardSiege') {
        const ward = state.lantern;
        const ring = state.scaled ? 220 : 170;
        const inside = players.filter((p) => Math.hypot(
            p.x - ward.x, p.y - ward.y) <= ring).length;
        ward.moving = inside > 0;
        if (inside > 0) {
            const rate = state.scaled ? 2.0
                : inside >= 2 ? 2.4 : 1.6;
            state.charge = Math.min(100,
                state.charge + rate * dt / 1000);
            ward.hp = Math.min(100,
                ward.hp + 1.5 * dt / 1000);
        }
        const threats = Math.max(0,
            Math.min(6, input.lanternThreats ?? 0));
        if (threats > 0) {
            ward.hp -= threats * 3.5 * dt / 1000;
        }
        state.progress = state.charge / 100;
        state.addTimerMs -= dt;
        if (state.addTimerMs <= 0) {
            state.addTimerMs = state.scaled
                ? def.soloAddEveryMs : def.addEveryMs;
            if ((input.addsAlive ?? 0) < def.addCap) {
                events.push({ type: 'spawnAdds',
                    types: ['tick', 'duck'], x: ward.x });
                say(state, events, 'ADDS ON THE WARD');
            }
        }
        if (ward.hp <= 0) {
            ward.hp = 0;
            fail(state, events, 'ward');
            return events;
        }
        if (state.charge >= 100) {
            succeed(state, events);
            return events;
        }
    }

    if (state.key === 'mirrorHunt') {
        const alive = state.targets.filter((t) => t.alive);
        const pending = state.targets.filter((t) => t.pending);
        const done = state.targets.filter(
            (t) => !t.alive && !t.pending).length;
        if (!alive.length && pending.length) {
            const next = pending[0];
            next.pending = false;
            next.alive = true;
            events.push({ type: 'spawnTarget',
                slot: next.slot, hpFrac: next.hpFrac });
            state.windowMs = state.scaled
                ? def.soloWindowMs : def.windowMs;
            say(state, events, `${next.label} IS LIT`);
        } else if (!alive.length && !pending.length) {
            if (state.round >= state.rounds) {
                succeed(state, events);
                return events;
            }
            state.round++;
            [state.roles.host, state.roles.guest]
                = [state.roles.guest, state.roles.host];
            state.targets = targetsFor(def, !state.scaled,
                state.round, state.anchor);
            for (const t of state.targets.filter((x) => x.alive)) {
                events.push({ type: 'spawnTarget',
                    slot: t.slot, hpFrac: t.hpFrac });
            }
            state.windowMs = state.scaled
                ? def.soloWindowMs : def.windowMs;
            say(state, events,
                `ROUND ${state.round} — ROLES SWAP`);
        } else if (state.windowMs != null) {
            state.windowMs -= dt;
            if (state.windowMs <= 0 && pending.length) {
                // Swap: lit mirror sleeps (hpFrac carries),
                // the other wakes. removeTarget despawns
                // without a kill (no bounty, no death).
                const lit = alive[0];
                const next = pending[0];
                lit.alive = false;
                lit.pending = true;
                events.push({ type: 'removeTarget',
                    slot: lit.slot });
                next.pending = false;
                next.alive = true;
                events.push({ type: 'spawnTarget',
                    slot: next.slot, hpFrac: next.hpFrac });
                state.windowMs = state.scaled
                    ? def.soloWindowMs : def.windowMs;
                say(state, events,
                    `SWAP — ${next.label} IS LIT`);
            }
        }
        state.progress = ((state.round - 1) + done / 2)
            / state.rounds;
    }

    if (state.key === 'signalPlates'
        || state.key === 'seesawPlates'
        || state.key === 'beaconPlates') {
        for (const plate of state.plates) {
            plate.occupied = players.some((p) => Math.hypot(
                p.x - plate.x, p.y - plate.y) <= 95);
            if (plate.occupied && plate.role === state.lit) {
                plate.latchedMs = state.scaled
                    ? def.latchMs : 0;
            } else if (plate.latchedMs > 0) {
                plate.latchedMs = Math.max(
                    0, plate.latchedMs - dt);
            }
            // Lit side rides the plate label so guests see
            // the swap in the existing snapshot shape.
            plate.label = `${plate.role.toUpperCase()} `
                + (state.key === 'seesawPlates' ? 'BEAM'
                    : state.key === 'beaconPlates' ? 'BEACON' : 'SIGNAL')
                + (plate.role === state.lit ? ' ★ LIT' : '');
        }
        const litPlate = state.plates.find(
            (pl) => pl.role === state.lit);
        const heldCount = state.plates
            .filter((pl) => pl.occupied).length;
        const charging = litPlate
            && (litPlate.occupied || litPlate.latchedMs > 0)
            && (state.key !== 'seesawPlates' || state.scaled
                || heldCount === 1);
        // One lit plate: full rate while held, nothing
        // otherwise — the hunter's job is keeping the
        // holder alive, not charging.
        state.charge = Math.max(0, Math.min(100, state.charge
            + (charging ? 2.2
                : state.key === 'beaconPlates' ? -1.1 : 0)
                * dt / 1000));
        state.progress = state.charge / 100;
        if (state.windowMs != null) {
            state.windowMs -= dt;
            if (state.windowMs <= 0) {
                state.lit = state.lit === 'west'
                    ? 'east' : 'west';
                state.windowMs = state.scaled
                    ? def.soloWindowMs : def.windowMs;
                for (const plate of state.plates) {
                    plate.latchedMs = 0;
                    plate.label = `${plate.role.toUpperCase()} `
                        + (state.key === 'seesawPlates' ? 'BEAM'
                            : state.key === 'beaconPlates'
                                ? 'BEACON' : 'SIGNAL')
                        + (plate.role === state.lit
                            ? ' ★ LIT' : '');
                }
                say(state, events,
                    `${state.key === 'seesawPlates' ? 'BEAM' : state.key === 'beaconPlates' ? 'BEACON' : 'SIGNAL'} SWAPS — ${state.lit.toUpperCase()} IS LIT`);
            }
        }
        state.addTimerMs -= dt;
        if (state.addTimerMs <= 0) {
            state.addTimerMs = def.addEveryMs;
            if ((input.addsAlive ?? 0) < def.addCap) {
                events.push({ type: 'spawnAdds',
                    types: ['pennant', 'tick'] });
                say(state, events,
                    'ADDS INBOUND — COVER THE HOLDER');
            }
        }
        if (state.charge >= 100) {
            succeed(state, events);
            return events;
        }
    }

    if (state.key === 'dividedChoir') {
        if (!state.bossAlive) {
            succeed(state, events);
            return events;
        }
        state.progress = 1 - state.bossHpFrac;
        if (state.shielded) {
            const required = state.targets.filter(
                (t) => !t.pending);
            if (required.length
                && required.every((t) => !t.alive)) {
                dropShield(state, events);
            }
        } else if (state.windowMs != null) {
            state.windowMs -= dt;
            if (state.windowMs <= 0) {
                state.windowMs = null;
                state.shielded = true;
                state.round++;
                state.targets = targetsFor(def, !state.scaled,
                    state.round, state.anchor);
                for (const t of state.targets
                    .filter((x) => x.alive)) {
                    events.push({ type: 'spawnTarget',
                        slot: t.slot });
                }
                events.push({ type: 'shieldUp' });
                say(state, events, 'SHIELD RE-RAISED — BREAK THE CONDUITS' );
            }
        }
    }

    state.objective = objectiveFor(state);
    return events;
}

// Wire snapshot: only plain, clamped data crosses to guests
// (the server allowlists the same shape again).
export function coopSnapshot(state) {
    if (!state) return null;
    return {
        key: state.key, coop: state.coop, scaled: state.scaled,
        phase: state.phase, round: state.round,
        rounds: state.rounds,
        timerMs: Math.round(state.timerMs),
        windowMs: state.windowMs == null
            ? null : Math.round(state.windowMs),
        shielded: state.shielded,
        lit: state.lit ?? null,
        charge: Math.round(state.charge),
        progress: Math.round(state.progress * 1000) / 1000,
        seq: state.seq,
        roles: { ...state.roles },
        objective: state.objective,
        message: state.message, messageSeq: state.messageSeq,
        targets: state.targets.map((t) => ({
            slot: t.slot, role: t.role, label: t.label,
            x: Math.round(t.x), y: Math.round(t.y),
            alive: t.alive, pending: t.pending,
            hpFrac: Math.round(t.hpFrac * 1000) / 1000,
            netId: t.netId ?? null,
        })),
        plates: state.plates.map((p) => ({
            role: p.role, label: p.label, x: p.x, y: p.y,
            occupied: p.occupied,
            latchedMs: Math.round(p.latchedMs),
        })),
        lantern: state.lantern ? {
            x: Math.round(state.lantern.x), y: state.lantern.y,
            hp: Math.round(state.lantern.hp),
            moving: state.lantern.moving,
        } : null,
        bossAlive: state.bossAlive,
        bossHpFrac: Math.round(state.bossHpFrac * 1000) / 1000,
        bossNetId: state.bossNetId ?? null,
        relay: state.relay ? { ...state.relay } : null,
    };
}

// Client-side re-validation of a received snapshot (shared maps
// / forged packets are untrusted; render text only).
export function sanitizeCoopSnapshot(v) {
    if (!v || typeof v !== 'object') return null;
    const def = COOP_BY_KEY[v.key];
    if (!def) return null;
    const num = (n, max) => (Number.isFinite(n)
        ? Math.max(0, Math.min(max, n)) : 0);
    const roleKeys = def.roles.map((r) => r.key);
    const role = (r, fallback) => (roleKeys.includes(r)
        ? r : fallback);
    return {
        key: v.key, coop: v.coop === true,
        scaled: v.scaled === true,
        phase: ['active', 'success', 'failed'].includes(v.phase)
            ? v.phase : 'active',
        round: Math.max(1, Math.floor(num(v.round, 99))),
        rounds: Math.max(1, Math.floor(num(v.rounds, 99))),
        timerMs: num(v.timerMs, 3600000),
        windowMs: v.windowMs == null
            ? null : num(v.windowMs, 3600000),
        shielded: v.shielded === true,
        lit: ['west', 'east'].includes(v.lit) ? v.lit : null,
        charge: num(v.charge, 100),
        progress: num(v.progress, 1),
        seq: Math.floor(num(v.seq, 1e9)),
        roles: {
            host: role(v.roles?.host, roleKeys[0]),
            guest: role(v.roles?.guest, roleKeys[1]),
        },
        objective: typeof v.objective === 'string'
            ? v.objective.slice(0, 120) : def.tagline,
        message: typeof v.message === 'string'
            ? v.message.slice(0, 80) : '',
        messageSeq: Math.floor(num(v.messageSeq, 1e9)),
        targets: (Array.isArray(v.targets) ? v.targets : [])
            .slice(0, 4).map((t) => ({
                slot: ['west', 'east'].includes(t?.slot)
                    ? t.slot : 'west',
                role: role(t?.role, roleKeys[0]),
                label: typeof t?.label === 'string'
                    ? t.label.slice(0, 32) : '',
                x: num(t?.x, 20000), y: num(t?.y, 20000),
                alive: t?.alive === true,
                pending: t?.pending === true,
                hpFrac: num(t?.hpFrac, 1),
                netId: typeof t?.netId === 'string'
                    ? t.netId.slice(0, 64) : null,
            })),
        plates: (Array.isArray(v.plates) ? v.plates : [])
            .slice(0, 4).map((p) => ({
                role: role(p?.role, roleKeys[0]),
                label: typeof p?.label === 'string'
                    ? p.label.slice(0, 32) : '',
                x: num(p?.x, 20000), y: num(p?.y, 20000),
                occupied: p?.occupied === true,
                latchedMs: num(p?.latchedMs, 60000),
            })),
        lantern: v.lantern && typeof v.lantern === 'object' ? {
            x: num(v.lantern.x, 20000), y: num(v.lantern.y, 20000),
            hp: num(v.lantern.hp, 100),
            moving: v.lantern.moving === true,
        } : null,
        bossAlive: v.bossAlive === true,
        bossHpFrac: num(v.bossHpFrac, 1),
        bossNetId: typeof v.bossNetId === 'string'
            ? v.bossNetId.slice(0, 64) : null,
        relay: v.relay && typeof v.relay === 'object' ? {
            carrying: v.relay.carrying === true,
            carrier: roleKeys.includes(v.relay.carrier)
                ? v.relay.carrier : null,
            nextCarrier: roleKeys.includes(v.relay.nextCarrier)
                ? v.relay.nextCarrier : null,
            from: v.relay.from === 'east' ? 'east' : 'west',
            to: v.relay.to === 'west' ? 'west' : 'east',
            deliveries: Math.floor(num(v.relay.deliveries, 99)),
            needed: Math.max(1,
                Math.floor(num(v.relay.needed, 99))),
        } : null,
    };
}
