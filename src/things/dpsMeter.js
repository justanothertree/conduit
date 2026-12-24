// dpsMeter.js — pure DPS-meter math for the Boss Arena training
// dummy (trainingDummy.js owns the sprite, BossArena.js owns the
// HUD). No Phaser, no DOM, no save access: a meter is a plain
// object, hits are recorded with an explicit clock, and a
// snapshot derives every readout. Nothing here persists — the
// dummy's damage never touches PBs, medals, milestones, or the
// bestiary, and this leaf has no way to reach them.
//
// Readouts (all PROVISIONAL presentation, flagged for Evan):
//   * dpsWindow — damage in the trailing window (5s) over the
//     window length, so it decays to 0 when you stop hitting.
//     Early in a session (< one window) the denominator is the
//     elapsed time (1s floor) so the first seconds don't read
//     as a fifth of the real rate.
//   * dpsAvg — total damage over the ACTIVE span (first hit to
//     last hit, 1s floor), so it holds still while you read it
//     instead of decaying. This is the loadout-comparison number.
//   * lastHit / bestHit / hits / crits / procs / bySource.

export const DPS_WINDOW_MS = 5000;

// Hit sources that are procs rather than direct weapon hits.
// Direct sources are the weapon keys ('sword', 'shurikan',
// 'chakram', 'prismlance', 'voltaiccoil', 'echomortar',
// 'darkorb', 'zap' aura ticks, 'whip', ...); proc damage always
// carries one of these so procs never chain procs (see
// synergyRuntime.js / wavePerkRuntime.js / voltaicAnchor.js).
export const PROC_SOURCES = new Set([
    'synergy', 'relic', 'waveperk', 'voltaicarc', 'echoring',
    'chain',
]);

export function createDpsMeter(windowMs = DPS_WINDOW_MS) {
    return {
        windowMs,
        total: 0,
        hits: 0,
        crits: 0,
        procs: 0,
        lastHit: 0,
        lastSource: null,
        bestHit: 0,
        firstAt: null,
        lastAt: null,
        events: [], // {at, damage} inside the trailing window
        bySource: {}, // source -> total damage
    };
}

export function resetDpsMeter(meter) {
    if (!meter) return meter;
    meter.total = 0;
    meter.hits = 0;
    meter.crits = 0;
    meter.procs = 0;
    meter.lastHit = 0;
    meter.lastSource = null;
    meter.bestHit = 0;
    meter.firstAt = null;
    meter.lastAt = null;
    meter.events.length = 0;
    meter.bySource = {};
    return meter;
}

// Record one landed hit. damage is the ACTUAL health removed
// (post crit/perk multipliers), measured by the dummy around
// BaseEnemy.TakeDamage. A 0-damage proc (synergy stun) counts
// as a proc but not as a hit and never starts the clock.
export function recordDummyHit(meter, {
    damage, source = null, crit = false, now,
} = {}) {
    if (!meter || !Number.isFinite(now)) return meter;
    const dmg = Number.isFinite(damage) && damage > 0 ? damage : 0;
    if (source && PROC_SOURCES.has(source)) meter.procs++;
    if (crit) meter.crits++;
    if (dmg <= 0) return meter;
    meter.total += dmg;
    meter.hits++;
    meter.lastHit = dmg;
    meter.lastSource = source;
    if (dmg > meter.bestHit) meter.bestHit = dmg;
    if (meter.firstAt == null) meter.firstAt = now;
    meter.lastAt = now;
    meter.events.push({ at: now, damage: dmg });
    const key = source ?? 'unknown';
    meter.bySource[key] = (meter.bySource[key] ?? 0) + dmg;
    pruneEvents(meter, now);
    return meter;
}

function pruneEvents(meter, now) {
    const cutoff = now - meter.windowMs;
    let drop = 0;
    while (drop < meter.events.length
        && meter.events[drop].at <= cutoff) drop++;
    if (drop) meter.events.splice(0, drop);
    // Aura ticks / multishot can land many events inside one
    // window; the cap only guards a pathological clock, the
    // window prune above is the real bound.
    if (meter.events.length > 4000) {
        meter.events.splice(0, meter.events.length - 4000);
    }
}

export function dpsSnapshot(meter, now) {
    const empty = {
        total: 0, hits: 0, crits: 0, procs: 0,
        lastHit: 0, lastSource: null, bestHit: 0,
        dpsWindow: 0, dpsAvg: 0, windowMs: DPS_WINDOW_MS,
        activeMs: 0, bySource: {},
    };
    if (!meter || !Number.isFinite(now)) return empty;
    pruneEvents(meter, now);
    const windowDamage = meter.events
        .reduce((a, e) => a + e.damage, 0);
    const sessionMs = meter.firstAt == null
        ? 0 : Math.max(0, now - meter.firstAt);
    const activeMs = meter.firstAt == null
        ? 0 : Math.max(0, (meter.lastAt ?? meter.firstAt)
            - meter.firstAt);
    const windowDenom = Math.min(
        meter.windowMs, Math.max(1000, sessionMs));
    return {
        total: meter.total,
        hits: meter.hits,
        crits: meter.crits,
        procs: meter.procs,
        lastHit: meter.lastHit,
        lastSource: meter.lastSource,
        bestHit: meter.bestHit,
        dpsWindow: windowDamage / (windowDenom / 1000),
        dpsAvg: meter.total / (Math.max(1000, activeMs) / 1000),
        windowMs: meter.windowMs,
        activeMs,
        bySource: { ...meter.bySource },
    };
}
