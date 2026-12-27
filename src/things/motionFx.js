// Screenshake / hit-flash accessibility setting (Milestone 6).
//
// One persisted level for the whole game:
//   full    — exactly the shipped feel: shake intensity x1,
//             camera flash + white hit-flash as before.
//   reduced — shake intensity x0.35 (same durations), camera
//             flash and the white enemy hit-flash suppressed
//             (spark/damage-number/tick feedback stays).
//   off     — no camera shake, no flash of either kind.
//
// Default: a stored user choice always wins; with no stored
// choice, prefers-reduced-motion defaults to `reduced`,
// otherwise `full`. Picking a level in the Esc menu persists
// it, so the OS preference never overrides an explicit choice.
//
// Centralization: ~68 call sites across 39 files call
// cameras.main.shake()/flash() directly (bosses, combatFeel
// hitstop pulses, ...). Instead of editing every caller, the
// Phaser Camera prototype methods are wrapped ONCE at boot
// (installMotionFx in main.js): full is a byte-identical
// passthrough, reduced scales the intensity argument, off
// returns the camera without starting the effect (no caller
// passes a shake/flash callback, so nothing can strand).
// Hitstop stays visual/audio only — this wrapper never pauses
// the scene clock or Arcade physics; it only scales/skips the
// camera effect the hitstop pulse already requested. The
// enemy white hit-flash lives in combatFeel.onEnemyHit and
// gates on flashAllowed() below. Player.js's red damage tint
// is player state, not a flash effect, and is untouched
// (movement/physics file — flagged for Evan if he wants it
// gated too).
//
// Storage: versioned/clamped localStorage envelope, same
// posture as pbGhost/touch settings — corrupt or hand-edited
// values degrade to the default instead of throwing at boot.

export const MOTION_STORAGE_KEY = 'conduit-motion-settings';
export const MOTION_VERSION = 1;
export const MOTION_LEVELS = ['full', 'reduced', 'off'];
export const MOTION_SHAKE_SCALE = { full: 1, reduced: 0.35, off: 0 };

export function normalizeMotionLevel(value, fallback = 'full') {
    return MOTION_LEVELS.includes(value) ? value : fallback;
}

function resolveStorage(storage) {
    if (storage) return storage;
    try { return globalThis.localStorage ?? null; }
    catch { return null; }
}

export function prefersReducedMotion() {
    try {
        return globalThis.matchMedia?.(
            '(prefers-reduced-motion: reduce)').matches === true;
    } catch { return false; }
}

// Stored choice wins; absent/corrupt/wrong-version falls back
// to the OS preference (reduced) or full.
export function loadMotionLevel(storage, prefersReduced) {
    const fallback = (prefersReduced ?? prefersReducedMotion())
        ? 'reduced' : 'full';
    const store = resolveStorage(storage);
    if (!store) return fallback;
    try {
        const raw = store.getItem(MOTION_STORAGE_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object'
            || Array.isArray(parsed)
            || parsed.v !== MOTION_VERSION) return fallback;
        return normalizeMotionLevel(parsed.level, fallback);
    } catch { return fallback; }
}

export function saveMotionLevel(level, storage) {
    const store = resolveStorage(storage);
    if (!store) return false;
    try {
        store.setItem(MOTION_STORAGE_KEY, JSON.stringify({
            v: MOTION_VERSION,
            level: normalizeMotionLevel(level),
        }));
        return true;
    } catch { return false; }
}

// Module-level cache: the camera wrapper runs per shake call
// (hot combat path), so it must not hit localStorage each time.
let cachedLevel = null;

export function getMotionLevel() {
    cachedLevel ??= loadMotionLevel();
    return cachedLevel;
}

export function setMotionLevel(level) {
    cachedLevel = normalizeMotionLevel(level, getMotionLevel());
    saveMotionLevel(cachedLevel);
    return cachedLevel;
}

export function cycleMotionLevel() {
    const i = MOTION_LEVELS.indexOf(getMotionLevel());
    return setMotionLevel(
        MOTION_LEVELS[(i + 1) % MOTION_LEVELS.length]);
}

export function motionShakeScale(level = getMotionLevel()) {
    return MOTION_SHAKE_SCALE[normalizeMotionLevel(level)];
}

// Camera flash + white hit-flash only at full; reduced/off
// suppress both (see header).
export function flashAllowed(level = getMotionLevel()) {
    return normalizeMotionLevel(level) === 'full';
}

// Scale a shake intensity argument: number, or Vector2-like
// {x, y} (Phaser accepts both). Anything else passes through
// untouched so Phaser's own defaults apply.
export function scaleShakeIntensity(intensity, scale) {
    if (typeof intensity === 'number'
        && Number.isFinite(intensity)) {
        return intensity * scale;
    }
    if (intensity && typeof intensity === 'object'
        && Number.isFinite(intensity.x)
        && Number.isFinite(intensity.y)) {
        return { x: intensity.x * scale, y: intensity.y * scale };
    }
    return intensity;
}

// Wrap Camera.prototype.shake/flash once. Idempotent: a second
// call (HMR, double boot) leaves the first wrapper in place.
export function installMotionFx(Phaser) {
    const proto = Phaser?.Cameras?.Scene2D?.Camera?.prototype;
    if (!proto || proto.__conduitMotionFx) return false;
    const origShake = proto.shake;
    const origFlash = proto.flash;
    if (typeof origShake !== 'function'
        || typeof origFlash !== 'function') return false;
    proto.shake = function (duration, intensity, ...rest) {
        const scale = motionShakeScale();
        if (scale === 0) return this;
        if (scale === 1) {
            return origShake.call(this, duration, intensity, ...rest);
        }
        // Reduced: same duration, scaled intensity. An omitted
        // intensity means Phaser's 0.05 default — scale that
        // explicitly or reduced would shake at full strength.
        const scaled = intensity === undefined
            ? 0.05 * scale
            : scaleShakeIntensity(intensity, scale);
        return origShake.call(this, duration, scaled, ...rest);
    };
    proto.flash = function (...args) {
        if (!flashAllowed()) return this;
        return origFlash.apply(this, args);
    };
    proto.__conduitMotionFx = true;
    return true;
}
