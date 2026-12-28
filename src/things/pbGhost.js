// Local PB ghost replay (Boss Arena + Daily Map): record the
// personal-best run's positions and race a translucent,
// visual-only shadow of it on later runs.
//
// Reuse, not duplication: sampling/playback are the existing
// time-trial machinery (things/timeTrialGhost.js —
// TimeTrialRecorder at 10Hz, TimeTrialGhost container with no
// physics body). This module is the storage + session layer
// those scenes lacked: the world levels keep bests in
// GameManager.bestRuns, but that cannot work here —
// ProceduralLevel snapshot-restores bestRuns/flags on shutdown
// (a Daily ghost stored there would be wiped on exit), and
// arena PB keys are mode/boss/gauntlet-shaped, not
// level/start-shaped. So ghosts live in their own versioned
// localStorage record, like conduit-daily-best. Local only:
// nothing here touches the wire, so co-op guests each race
// their own ghost and record their own run; race/community
// maps never construct a session and stay inert.
//
// Only a run that beats the PB replaces the stored ghost
// (callers pass their existing PB verdict — recordModBest /
// recordGauntletResult / daily local best — as `isBest`).
// Partial, death-abandoned, and slower finishes never
// overwrite: they simply never call finish() with isBest, and
// recordPbGhost additionally refuses a time that is not
// faster than the stored ghost itself. Numbers (caps, prune
// counts) are provisional, flagged for Evan.

export const PB_GHOST_STORAGE_KEY = 'conduit-pb-ghosts';
export const PB_GHOST_VERSION = 1;
// 30 minutes at the recorder's 10Hz: the 18-boss Bronze
// threshold is 26:52, and a capped recording is never saved,
// so the cap must clear a full Rush PB with room to spare.
export const PB_GHOST_MAX_SAMPLES = 18000;
export const PB_GHOST_MAX_ENTRIES = 40;
export const PB_GHOST_MAX_DAILY_DATES = 7; // per dated family
export const PB_GHOST_MAX_BYTES = 1500000; // ~JSON chars, soft cap
const PB_GHOST_MAX_TIME_MS = 86400000;
const PB_GHOST_KEY_RE = /^[A-Za-z0-9+:\-]{1,160}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function dailyMapPbGhostKey(date) {
    return DATE_RE.test(date ?? '') ? `dailymap:${date}` : null;
}

function defaultStore() {
    return { v: PB_GHOST_VERSION, enabled: true, ghosts: {} };
}

function resolveStorage(storage) {
    if (storage) return storage;
    try { return globalThis.localStorage ?? null; }
    catch { return null; }
}

// One stored ghost: {timeMs, savedAt, x[], y[], f}. Anything
// malformed drops the entry, never the store — a corrupt or
// hand-edited record must not throw in a scene or balloon
// memory (same posture as GameManager's bestRuns sanitizer).
export function sanitizePbGhostEntry(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return null;
    }
    if (!Number.isFinite(entry.timeMs) || entry.timeMs <= 0) return null;
    if (!Array.isArray(entry.x) || !Array.isArray(entry.y)) return null;
    if (entry.x.length !== entry.y.length || entry.x.length === 0) {
        return null;
    }
    if (entry.x.length > PB_GHOST_MAX_SAMPLES) return null;
    if (typeof entry.f !== 'string'
        || entry.f.length !== entry.x.length
        || !/^[01]+$/.test(entry.f)) return null;
    const coord = (v) => Number.isFinite(v) && Math.abs(v) < 100000;
    if (!entry.x.every(coord) || !entry.y.every(coord)) return null;
    return {
        timeMs: Math.min(Math.round(entry.timeMs), PB_GHOST_MAX_TIME_MS),
        savedAt: Number.isFinite(entry.savedAt)
            ? Math.max(0, Math.min(entry.savedAt, 4102444800000)) : 0,
        x: entry.x.map((v) => Math.round(v)),
        y: entry.y.map((v) => Math.round(v)),
        f: entry.f,
    };
}

// Bound the store: dated families (Daily Map per-date, arena
// Daily Rush / Random 5 per-date) keep only the newest dates —
// yesterday's Daily ghost can never race again — then the
// entry and byte caps evict oldest-saved first. `keepKey`
// (the ghost just recorded) is never evicted.
export function prunePbGhostStore(store, keepKey = null) {
    const ghosts = store.ghosts;
    const datedFamilies = [
        /^dailymap:(\d{4}-\d{2}-\d{2})$/,
        /^arena:daily:(\d{4}-\d{2}-\d{2}):/,
        /^arena:random5:(\d{4}-\d{2}-\d{2}):/,
    ];
    for (const re of datedFamilies) {
        const dates = [...new Set(Object.keys(ghosts)
            .map((k) => k.match(re)?.[1]).filter(Boolean))].sort();
        const stale = new Set(dates.slice(0, -PB_GHOST_MAX_DAILY_DATES));
        if (!stale.size) continue;
        for (const k of Object.keys(ghosts)) {
            const d = k.match(re)?.[1];
            if (d && stale.has(d) && k !== keepKey) delete ghosts[k];
        }
    }
    const oldestFirst = () => Object.keys(ghosts)
        .filter((k) => k !== keepKey)
        .sort((a, b) => (ghosts[a].savedAt - ghosts[b].savedAt)
            || (a < b ? -1 : 1));
    while (Object.keys(ghosts).length > PB_GHOST_MAX_ENTRIES) {
        const [victim] = oldestFirst();
        if (!victim) break;
        delete ghosts[victim];
    }
    while (JSON.stringify(store).length > PB_GHOST_MAX_BYTES) {
        const [victim] = oldestFirst();
        if (!victim) break;
        delete ghosts[victim];
    }
    return store;
}

// Read + sanitize the whole record. Corrupt JSON, a wrong
// version, or a wrong shape all degrade to defaults (ghost
// on, no ghosts) instead of throwing at scene boot.
export function loadPbGhostStore(storage) {
    const store = resolveStorage(storage);
    if (!store) return defaultStore();
    let parsed;
    try {
        const raw = store.getItem(PB_GHOST_STORAGE_KEY);
        if (!raw) return defaultStore();
        parsed = JSON.parse(raw);
    } catch { return defaultStore(); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
        || parsed.v !== PB_GHOST_VERSION) return defaultStore();
    const out = defaultStore();
    out.enabled = typeof parsed.enabled === 'boolean'
        ? parsed.enabled : true;
    if (parsed.ghosts && typeof parsed.ghosts === 'object'
        && !Array.isArray(parsed.ghosts)) {
        for (const [key, entry] of Object.entries(parsed.ghosts)) {
            if (!PB_GHOST_KEY_RE.test(key)) continue;
            const clean = sanitizePbGhostEntry(entry);
            if (clean) out.ghosts[key] = clean;
        }
    }
    return prunePbGhostStore(out);
}

function writePbGhostStore(store, storage, keepKey = null) {
    const target = resolveStorage(storage);
    if (!target) return false;
    prunePbGhostStore(store, keepKey);
    try {
        target.setItem(PB_GHOST_STORAGE_KEY, JSON.stringify(store));
        return true;
    } catch {
        // Quota: shed the oldest half (never keepKey) and retry
        // once — a ghost is a nicety, never a crash.
        const keys = Object.keys(store.ghosts)
            .filter((k) => k !== keepKey)
            .sort((a, b) => store.ghosts[a].savedAt
                - store.ghosts[b].savedAt);
        for (const k of keys.slice(0, Math.ceil(keys.length / 2))) {
            delete store.ghosts[k];
        }
        try {
            target.setItem(PB_GHOST_STORAGE_KEY, JSON.stringify(store));
            return true;
        } catch { return false; }
    }
}

export function pbGhostEnabled(storage) {
    return loadPbGhostStore(storage).enabled;
}

// Persisted playback toggle. Recording continues while off
// (so turning it back on races the current PB, not a stale
// one); only the visible shadow hides.
export function setPbGhostEnabled(enabled, storage) {
    const store = loadPbGhostStore(storage);
    store.enabled = enabled === true;
    return writePbGhostStore(store, storage);
}

export function getPbGhost(key, storage) {
    if (!key || !PB_GHOST_KEY_RE.test(key)) return null;
    return loadPbGhostStore(storage).ghosts[key] ?? null;
}

// Save a finished run as the ghost for `key`. Callers gate on
// their PB verdict; this additionally refuses anything not
// faster than the ghost already stored, so a slower finish
// can never replace a faster shadow even if a caller's PB
// bookkeeping and the ghost store disagree (e.g. a PB set
// before this feature, or in a co-op run whose recording was
// incomplete). Returns {saved, reason}.
export function recordPbGhost(key, run, timeMs, storage, now = Date.now()) {
    if (!key || !PB_GHOST_KEY_RE.test(key)) {
        return { saved: false, reason: 'bad-key' };
    }
    const entry = sanitizePbGhostEntry({
        timeMs, savedAt: now, x: run?.x, y: run?.y, f: run?.f,
    });
    if (!entry) return { saved: false, reason: 'bad-run' };
    const store = loadPbGhostStore(storage);
    const prev = store.ghosts[key];
    if (prev && entry.timeMs >= prev.timeMs) {
        return { saved: false, reason: 'not-faster-than-stored' };
    }
    store.ghosts[key] = entry;
    const saved = writePbGhostStore(store, storage, key);
    return { saved, reason: saved ? 'saved' : 'storage-blocked' };
}

// One run's ghost: recorder + playback shadow, driven by the
// scene's own clock. Recorder/Ghost classes are injected
// (timeTrialGhost.js) so this module stays Phaser-free and
// node-testable; scenes pass the real classes.
//
// The session object is built to survive the death-restart
// scene rebuild (callers stash it on the module-level run /
// daily-run state): tick() recreates the shadow when the
// previous scene's display list destroyed it, and the
// recorder keeps sampling across the restart because the
// clock (arena startedAt / daily raceTime) keeps running —
// dying costs time in the PB, so it costs time in the ghost.
export class PbGhostSession {
    constructor({ scene, key, clock, Recorder, Ghost,
        storage, record = true }) {
        this.scene = scene;
        this.key = key;
        this.clock = clock; // () => elapsed seconds | null
        this.Ghost = Ghost;
        this.storage = storage;
        this.stored = getPbGhost(key, storage);
        this.enabled = pbGhostEnabled(storage);
        this.recorder = record
            ? new Recorder(scene, PB_GHOST_MAX_SAMPLES) : null;
        this.ghost = null;
        this.finished = false;
    }

    destroyGhost() {
        if (this.ghost) {
            this.ghost.destroy?.();
            this.ghost = null;
        }
    }

    setEnabled(enabled) {
        this.enabled = enabled === true;
        if (!this.enabled) this.destroyGhost();
    }

    // Per-frame: sample the recording, keep the shadow alive
    // while enabled and its run is still ahead of the clock.
    // Once the clock passes the PB time the shadow vanishes
    // (you beat it to the finish) and is not recreated.
    tick() {
        if (this.finished) return;
        const t = this.clock?.();
        if (!Number.isFinite(t) || t < 0) return;
        this.recorder?.sample(t);
        if (!this.enabled || !this.stored
            || t > this.stored.timeMs / 1000) {
            this.destroyGhost();
            return;
        }
        if (!this.ghost || !this.ghost.scene
            || this.ghost.active === false) {
            const run = {
                time: this.stored.timeMs / 1000,
                startX: this.stored.x[0],
                startY: this.stored.y[0],
                x: this.stored.x,
                y: this.stored.y,
                f: this.stored.f,
            };
            // Tenths-first split, same as fmtMs: 59,960ms is
            // PB 1:00.0, never PB 0:60.0.
            const tenths = Math.round(this.stored.timeMs / 100);
            this.ghost = new this.Ghost(this.scene, run, {
                clock: this.clock,
                label: `PB ${Math.floor(tenths / 600)}:`
                    + `${((tenths % 600) / 10).toFixed(1)
                        .padStart(4, '0')}`,
            });
            // Visual-only marker for tests/audits: a plain
            // container, no physics body, no netId, never in
            // any enemy/player group — it cannot collide,
            // block, or damage anything.
            this.ghost.pbGhost = true;
            this.ghost.setName?.('pb-ghost');
        }
    }

    // Run finished. Saves the recording ONLY when the caller
    // says the run beat the PB (`isBest`) and the recording
    // is complete (not capped, samples cover the clock).
    finish(timeMs, isBest) {
        this.finished = true;
        this.destroyGhost();
        if (!isBest) return { saved: false, reason: 'not-pb' };
        if (!this.recorder) return { saved: false, reason: 'no-recording' };
        if (!Number.isFinite(timeMs) || timeMs <= 0) {
            return { saved: false, reason: 'bad-time' };
        }
        // Final sample at the finish instant so the shadow's
        // last position is the finish spot, not up to 100ms
        // short of it.
        this.recorder.sample(timeMs / 1000);
        const run = this.recorder.toBestRun(timeMs / 1000);
        if (!run) return { saved: false, reason: 'capped' };
        // Coverage: 10Hz from 0 means ~timeMs/100 samples; a
        // recording far short of that started late (e.g. a
        // resumed run with no session) and would race out of
        // sync — keep the old ghost instead.
        if (run.x.length < Math.floor(timeMs / 100) - 2) {
            return { saved: false, reason: 'incomplete' };
        }
        return recordPbGhost(this.key, run, timeMs, this.storage);
    }

    // Partial / abandoned run: shadow down, nothing saved.
    cancel() {
        this.finished = true;
        this.destroyGhost();
    }
}
