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
// Editor exposure (Milestone 4 templates): COOP_EDITOR_TEMPLATES
// below describes each encounter as a placeable template type;
// the editor can offer these without importing scene code.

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
];

export const COOP_BY_KEY = Object.fromEntries(
    COOP_ENCOUNTERS.map((d) => [d.key, d]));

// Milestone 4 editor templates: one entry per encounter type,
// in the shape an encounter-zone template picker needs.
export const COOP_EDITOR_TEMPLATES = COOP_ENCOUNTERS.map((d) => ({
    type: 'coopEncounter',
    encounter: d.key,
    label: `Co-op: ${d.name}`,
    roles: d.roles.map((r) => r.label),
    soloFallback: d.soloNote,
    coop: d.coopNote,
}));

const WEST = { x: 700, y: 1080 };
const EAST = { x: 1350, y: 1080 };
const WEST_LEDGE = { x: 640, y: 1000 };
const EAST_LEDGE = { x: 1376, y: 1000 };

function targetsFor(def, coop, round) {
    if (def.key === 'twinBells') {
        // Solo: east bell sleeps until west falls (pending).
        return [
            { slot: 'west', role: 'west', label: 'WEST BELL',
                ...WEST, alive: true, pending: false, hpFrac: 1,
                netId: null },
            { slot: 'east', role: 'east', label: 'EAST BELL',
                ...EAST, alive: coop, pending: !coop, hpFrac: 1,
                netId: null },
        ];
    }
    if (def.key === 'dividedChoir') {
        // Solo: one conduit per cycle, alternating sides.
        const soloSlot = round % 2 === 1 ? 'west' : 'east';
        return [
            { slot: 'west', role: 'west', label: 'WEST CONDUIT',
                ...WEST_LEDGE, alive: coop || soloSlot === 'west',
                pending: !coop && soloSlot !== 'west',
                hpFrac: 1, netId: null },
            { slot: 'east', role: 'east', label: 'EAST CONDUIT',
                ...EAST_LEDGE, alive: coop || soloSlot === 'east',
                pending: !coop && soloSlot !== 'east',
                hpFrac: 1, netId: null },
        ];
    }
    return [];
}

// Create the encounter state + initial spawn events.
// coop=false is the scaled solo variant (also used when a
// partner leaves mid-encounter: setScaled flips it live).
export function createCoopState(key, { coop = false } = {}) {
    const def = COOP_BY_KEY[key];
    if (!def) return null;
    const state = {
        key, coop: !!coop, scaled: !coop,
        phase: 'active', round: 1, rounds: def.rounds,
        timerMs: coop ? def.timeMs : def.soloTimeMs,
        windowMs: null, shielded: def.key === 'dividedChoir',
        charge: 0, progress: 0, seq: 0,
        roles: { host: def.roles[0].key, guest: def.roles[1].key },
        targets: targetsFor(def, coop, 1),
        plates: def.key === 'crossfirePlates' ? [
            { role: 'west', label: 'WEST PLATE', ...WEST_LEDGE,
                occupied: false, latchedMs: 0 },
            { role: 'east', label: 'EAST PLATE', ...EAST_LEDGE,
                occupied: false, latchedMs: 0 },
        ] : [],
        lantern: def.key === 'lanternEscort'
            ? { x: def.lanternStartX, y: def.lanternY, hp: 100,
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
            ? 'LANTERN SHATTERED' : 'TIME UP' );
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
                state.round);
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
        state.progress = Math.max(0, Math.min(1,
            (lantern.x - def.lanternStartX)
            / (def.lanternGoalX - def.lanternStartX)));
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
        if (lantern.x >= def.lanternGoalX) {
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
                    state.round);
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
                x: num(t?.x, 10000), y: num(t?.y, 10000),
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
                x: num(p?.x, 10000), y: num(p?.y, 10000),
                occupied: p?.occupied === true,
                latchedMs: num(p?.latchedMs, 60000),
            })),
        lantern: v.lantern && typeof v.lantern === 'object' ? {
            x: num(v.lantern.x, 10000), y: num(v.lantern.y, 10000),
            hp: num(v.lantern.hp, 100),
            moving: v.lantern.moving === true,
        } : null,
        bossAlive: v.bossAlive === true,
        bossHpFrac: num(v.bossHpFrac, 1),
        bossNetId: typeof v.bossNetId === 'string'
            ? v.bossNetId.slice(0, 64) : null,
    };
}
