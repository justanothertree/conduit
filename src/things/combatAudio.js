// combatAudio.js — procedural WebAudio combat layers (Pillar 7).
//
// Five designed cues plus two utility ticks, synthesized live so
// they need no audio assets and can layer over the sampled SFX
// (soundUtils.js) without replacing any of it:
//   critSnap    — wave-perk crit landed (BaseEnemy.TakeDamage)
//   shieldClang — frontal shield absorbed a hit (Charger/Aegis,
//                 Needler melee whiff)
//   weakPing    — a weak-point window just opened (boss/charger
//                 shieldDown rising edge, Wisp solidifying)
//   noHitChime  — boss killed without taking a hit (die hook)
//   waveHorn    — a Wave Survival wave starts (BossArena)
//   windupTick  — a classic enemy started telegraphing on screen
//   deathPop    — enemy death burst, under the visual burst
//
// Volume/mute: every cue routes through Phaser's own sound
// destination (scene.sound.destination === masterMuteNode, which
// feeds masterVolumeNode). EscMenu's master slider writes
// sound.volume (the volume node) and Phaser mute writes the mute
// node, so these layers obey exactly the same master/mute state
// as sampled SFX with no separate setting to keep in sync. The
// music slider deliberately does not affect them, same as SFX.
//
// Leak/voice discipline (phone performance): one cached master
// gain per AudioContext; every oscillator/noise source is
// one-shot with a stop time, and its whole chain disconnects in
// onended. A hard voice cap plus per-cue cooldowns bound the
// node count no matter how dense the fight gets — a cue that
// would exceed the cap is dropped, never queued. No timers, no
// per-frame work: a cue is built once, at the event.
//
// Numbers (frequencies, gains, durations) are provisional until
// Evan/Yaya hear them in a real fight.

const MAX_VOICES = 14;

// Per-cue minimum spacing (ms). Windup ticks and death pops are
// the spam-prone ones in a packed room; the horn/chime are rare
// events whose cooldown only guards double-fires (host+guest
// paths, double die()).
const COOLDOWN_MS = {
    critSnap: 60,
    shieldClang: 70,
    weakPing: 250,
    noHitChime: 600,
    waveHorn: 900,
    windupTick: 110,
    deathPop: 55,
};

export const COMBAT_CUES = Object.keys(COOLDOWN_MS);

// Live counters, mirrored onto scene._combatAudioStats on every
// play so smoke tests (and a curious console) can prove a cue
// fired without listening. `played` counts scheduled cues;
// `dropped` counts cap/cooldown/no-context drops.
export const combatAudioStats = {
    played: {}, dropped: 0, activeVoices: 0, peakVoices: 0,
};

let cachedCtx = null;
let masterGain = null;
let noiseBuffer = null;
const lastPlayedAt = {};

function ensureGraph(scene) {
    const ctx = scene?.sound?.context;
    if (!ctx || typeof ctx.createOscillator !== 'function') return null;
    if (ctx !== cachedCtx) {
        // New context (game restart): drop every ref to the old
        // graph so its nodes can be collected with it.
        cachedCtx = ctx;
        noiseBuffer = null;
        masterGain = ctx.createGain();
        masterGain.gain.value = 0.9;
        const dest = scene.sound.destination ?? ctx.destination;
        masterGain.connect(dest);
    }
    if (ctx.state !== 'running') {
        // Only suspended/interrupted can be resumed; anything
        // else (closed, or a state we don't know) drops the cue.
        // Scheduling voices on a non-running context pinned the
        // voice cap (onended never fires) and queued cues to
        // play stale later.
        if (ctx.state === 'suspended'
            || ctx.state === 'interrupted') {
            ctx.resume?.()?.catch?.(() => {});
        }
        return null;
    }
    return ctx;
}

function getNoiseBuffer(ctx) {
    if (!noiseBuffer) {
        // One shared 0.5s white-noise buffer for every noise
        // voice, ever — allocated once, not per cue.
        const len = Math.floor(ctx.sampleRate * 0.5);
        noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    return noiseBuffer;
}

// One voice = one source through its own gain (and optional
// filter) into the master. Envelope: 4ms attack, exponential
// decay to near-zero at dur. onended disconnects the chain and
// frees the voice slot — nothing outlives its stop time.
function voice(ctx, { source, t0, dur, gain, filterType, filterFreq, filterQ, attack = 0.004 }) {
    // Per-voice cap, not just per-cue: one cue is up to six
    // voices, so a cue-level check alone overshoots the cap.
    // A refused source is never started or connected.
    if (combatAudioStats.activeVoices >= MAX_VOICES) return false;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0002), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let head = source;
    let filter = null;
    if (filterType) {
        filter = ctx.createBiquadFilter();
        filter.type = filterType;
        filter.frequency.value = filterFreq ?? 1000;
        if (filterQ) filter.Q.value = filterQ;
        source.connect(filter);
        head = filter;
    }
    head.connect(g);
    g.connect(masterGain);
    combatAudioStats.activeVoices++;
    if (combatAudioStats.activeVoices > combatAudioStats.peakVoices) {
        combatAudioStats.peakVoices = combatAudioStats.activeVoices;
    }
    source.onended = () => {
        combatAudioStats.activeVoices--;
        try { source.disconnect(); } catch { /* already gone */ }
        try { filter?.disconnect(); } catch { /* already gone */ }
        try { g.disconnect(); } catch { /* already gone */ }
    };
    source.start(t0);
    source.stop(t0 + dur + 0.05);
}

function tone(ctx, t0, { type = 'sine', f0, f1, dur, gain, delay = 0,
    filterType, filterFreq }) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0 + delay);
    if (f1 && f1 !== f0) {
        osc.frequency.exponentialRampToValueAtTime(f1, t0 + delay + dur);
    }
    voice(ctx, {
        source: osc, t0: t0 + delay, dur, gain, filterType, filterFreq,
    });
}

function noise(ctx, t0, { dur, gain, filterType = 'bandpass',
    filterFreq = 2000, filterQ = 0.8, delay = 0 }) {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    src.loop = true;
    voice(ctx, {
        source: src, t0: t0 + delay, dur, gain,
        filterType, filterFreq, filterQ,
    });
}

// Cue recipes. Gains are conservative — these layer OVER the
// sampled hit/kill sounds, they do not replace them.
const RECIPES = {
    // Bright crack + falling square chirp: reads as "that one
    // counted double" even under a multishot string.
    critSnap(ctx, t0) {
        noise(ctx, t0, { dur: 0.07, gain: 0.22, filterType: 'highpass', filterFreq: 1800 });
        tone(ctx, t0, { type: 'square', f0: 1500, f1: 520, dur: 0.1, gain: 0.1 });
        tone(ctx, t0, { f0: 2400, dur: 0.14, gain: 0.05 });
    },
    // Inharmonic metal partials — deliberately NOT a musical
    // chord, so "absorbed" never sounds like a reward.
    shieldClang(ctx, t0) {
        for (const [f, g, d] of [[620, 0.11, 0.22], [933, 0.08, 0.18],
            [1471, 0.055, 0.14], [2113, 0.035, 0.1]]) {
            tone(ctx, t0, { type: 'triangle', f0: f, dur: d, gain: g });
        }
        noise(ctx, t0, { dur: 0.04, gain: 0.08, filterFreq: 3200, filterQ: 2 });
    },
    // Rising two-partial ping: the window is open NOW.
    weakPing(ctx, t0) {
        tone(ctx, t0, { f0: 1318, f1: 1760, dur: 0.2, gain: 0.13 });
        tone(ctx, t0, { f0: 2637, dur: 0.12, gain: 0.045 });
    },
    // Three-note major arpeggio, longer tail than any combat
    // tick — a small fanfare, not another hit sound.
    noHitChime(ctx, t0) {
        [880, 1174.7, 1568].forEach((f, i) => {
            tone(ctx, t0, { f0: f, dur: 0.55, gain: 0.11, delay: i * 0.09 });
            tone(ctx, t0, { f0: f * 2, dur: 0.3, gain: 0.03, delay: i * 0.09 });
        });
    },
    // Low detuned saws through a lowpass: a horn swell, pitched
    // under the music so it announces without masking telegraphs.
    waveHorn(ctx, t0, { big = false } = {}) {
        const base = big ? 82.4 : 98;
        for (const [mult, cents] of [[1, -5], [1, 5], [1.5, 0], [2, 3]]) {
            const osc = ctx.createOscillator();
            osc.type = 'sawtooth';
            osc.frequency.value = base * mult;
            osc.detune.value = cents;
            voice(ctx, {
                source: osc, t0, dur: 0.95, gain: 0.055, attack: 0.14,
                filterType: 'lowpass', filterFreq: 720,
            });
        }
        noise(ctx, t0, { dur: 0.3, gain: 0.02, filterType: 'lowpass', filterFreq: 500 });
    },
    // Soft rising tick at telegraph start — the audio half of
    // the yellow flash/ring, quiet enough for a packed room.
    windupTick(ctx, t0) {
        tone(ctx, t0, { f0: 720, f1: 1080, dur: 0.13, gain: 0.045 });
    },
    // Short body pop under the death burst; bosses get a lower,
    // longer version (opts.big).
    deathPop(ctx, t0, { big = false } = {}) {
        tone(ctx, t0, {
            f0: big ? 220 : 340, f1: big ? 55 : 90,
            dur: big ? 0.45 : 0.18, gain: big ? 0.16 : 0.09,
        });
        noise(ctx, t0, {
            dur: big ? 0.3 : 0.1, gain: big ? 0.1 : 0.05,
            filterType: 'lowpass', filterFreq: big ? 900 : 1400,
        });
    },
};

// Play one cue. Safe to call from anywhere with a scene: no
// WebAudio (HTML5-audio fallback, headless without sound),
// hidden tab, cooldown, or a full voice cap all drop silently.
// Returns true only when the cue was actually scheduled.
export function playCombatCue(scene, name, opts = {}) {
    const recipe = RECIPES[name];
    if (!recipe || !scene) return false;
    scene._combatAudioStats = combatAudioStats;
    if (typeof document !== 'undefined'
        && document.visibilityState !== 'visible') {
        combatAudioStats.dropped++;
        return false;
    }
    const now = performance.now();
    if (now - (lastPlayedAt[name] ?? -1e9) < (COOLDOWN_MS[name] ?? 50)) {
        combatAudioStats.dropped++;
        return false;
    }
    if (combatAudioStats.activeVoices >= MAX_VOICES) {
        combatAudioStats.dropped++;
        return false;
    }
    const ctx = ensureGraph(scene);
    if (!ctx) {
        combatAudioStats.dropped++;
        return false;
    }
    lastPlayedAt[name] = now;
    recipe(ctx, ctx.currentTime + 0.001, opts);
    combatAudioStats.played[name] = (combatAudioStats.played[name] ?? 0) + 1;
    return true;
}
