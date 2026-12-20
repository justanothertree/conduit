// Bestiary (Pillar 5): the full enemy/boss roster as data, plus
// the personal record shape that lives in the save
// (flags.bestiary). This module imports NOTHING — GameManager
// sanitizes through it, the DOM panel renders from it, and the
// death hook records through it, so it must stay a leaf (the
// relicKeys.js pattern).
//
// Roster keys are the canonical netTypes (SpawnManager
// REMOTE_SPAWNS), so a kill records under exactly the type the
// wire already names. The Decoy's troupe bodies (boss12b) are
// deliberately NOT an entry: they share the controller's HP
// pool and never die on their own — the kill lands on 'boss12'
// when the controller dies.
//
// Record shape (versioned, clamped on load — see
// sanitizeBestiary):
//   { v: 1,
//     kills:     { [key]: count },        // personal kill count
//     fastestMs: { [bossKey]: ms },       // fastest boss kill
//     noHit:     { [bossKey]: true },     // no-hit boss badge
//     waveBest:  n }                      // Arena wave PB (wave cleared)
//
// Kill credit policy (documented, provisional): a kill credits
// every client that was present for it — solo/host through the
// local die(), guests through the puppet die() the host's death
// broadcast drives (NetworkManager.applyEnemyState, seen-alive
// gate). Last-hit attribution is not on the wire, so co-op
// credit is shared, like the per-player bounty already is.
// Editor/community play-test kills record NOTHING (untrusted
// maps must not farm the book); Boss Arena kills DO record
// (practice is the point), but fastest/no-hit only on standard
// terms (full fight, no modifiers) so a Phase-3 or Glass Cannon
// clear cannot pollute the full-fight record.

export const BESTIARY_VERSION = 1;
export const BESTIARY_MAX_KILLS = 999999;
export const BESTIARY_MAX_MS = 86400000; // 24h, same cap as rush bests
export const BESTIARY_MAX_WAVE = 999;

// kind: 'enemy' | 'boss'. role: the counter family the tip
// answers. icon: silhouette shape id drawn by the panel (code-
// drawn SVG, no art assets). color: silhouette/death-burst tint.
export const BESTIARY = [
    // ---- Enemies -------------------------------------------------
    { key: 'duck', name: 'DUCK', kind: 'enemy', role: 'Melee chaser', color: '#facc15', icon: 'duck', where: 'Everywhere',
        tip: 'Patrols, then chases on sight. Kite it and hit it while it turns — it only hurts on contact.' },
    { key: 'bat', name: 'BAT', kind: 'enemy', role: 'Homing flier', color: '#a78bfa', icon: 'bat', where: 'Flowline + towers',
        tip: 'Homes in a wobble. Two hits; swing early, it does not stop to telegraph.' },
    { key: 'sunman', name: 'SUN MAN', kind: 'enemy', role: 'Homing flier', color: '#fb923c', icon: 'sun', where: 'Towers',
        tip: 'Bounces and homes faster than a bat. Keep moving sideways; do not stand under it.' },
    { key: 'turret', name: 'TURRET', kind: 'enemy', role: 'Ranged', color: '#94a3b8', icon: 'turret', where: 'Flowline',
        tip: 'Yellow flash = shot coming. Break line of sight behind a wall — it never fires through one — then close in during the cooldown.' },
    { key: 'charger', name: 'CHARGER', kind: 'enemy', role: 'Shielded dasher', color: '#7dd3fc', icon: 'shield-duck', where: 'Flowline',
        tip: 'Frontal shield eats hits. Bait the yellow windup, sidestep the dash, punish it while the shield is down recovering — or hit it from behind.' },
    { key: 'bomber', name: 'BOMBER', kind: 'enemy', role: 'Flying ranged', color: '#f87171', icon: 'bomber', where: 'World 1',
        tip: 'Drops bombs straight down after a flash. Keep moving sideways; answer with a thrown weapon or catch it low.' },
    { key: 'swarmer', name: 'SWARMER', kind: 'enemy', role: 'Pack melee', color: '#a3e635', icon: 'duckling', where: 'World 1 packs',
        tip: 'Weak alone, dangerous in threes. Cleave, pierce, or chain through the pack instead of duelling one.' },
    { key: 'spitter', name: 'SPITTER', kind: 'enemy', role: 'Walking ranged', color: '#f472b6', icon: 'spitter', where: 'World 1',
        tip: 'Walks into range, plants, flashes, spits. Close the distance during the windup or break line of sight — cover alone will not stop it advancing.' },
    { key: 'splitter', name: 'SPLITTER', kind: 'enemy', role: 'Bulky splitter', color: '#34d399', icon: 'splitter', where: 'World 2',
        tip: 'On death it splits into two swarmers at your feet. Kill it at range or have a cleave ready for the children.' },
    { key: 'harrier', name: 'HARRIER', kind: 'enemy', role: 'Diving flier', color: '#22d3ee', icon: 'harrier', where: 'World 2',
        tip: 'Hovers out of melee reach, flashes, dives at where you stood. Sidestep the dive and punish the low, slow climb back.' },
    { key: 'aegis', name: 'AEGIS', kind: 'enemy', role: 'Shield-bearer', color: '#c084fc', icon: 'aegis', where: 'World 3',
        tip: 'Shield is always up in front and aura does not bypass it. Dash behind it — it turns slowly — and burst inside the rear window.' },
    { key: 'wisp', name: 'WISP', kind: 'enemy', role: 'Phasing ghost', color: '#67e8f9', icon: 'wisp', where: 'World 3',
        tip: 'Intangible while translucent. When it turns solid it fires one bolt and takes DOUBLE damage — spend fast attacks in that window.' },
    { key: 'needler', name: 'NEEDLER', kind: 'enemy', role: 'Stationary sniper', color: '#fdba74', icon: 'needler', where: 'World 3 ledges',
        tip: 'Melee whiffs on it, always. Answer at range, and use walls: the flash means a fast needle is coming if it can see you.' },
    { key: 'percher', name: 'PERCHER', kind: 'enemy', role: 'Diving gargoyle', color: '#a8a29e', icon: 'percher', where: 'World 6',
        tip: 'Eyes flare and a dashed line marks the dive. Keep walking — it dives at where you stood — then punish the slow flap back to its perch.' },
    { key: 'serpent', name: 'COIL SERPENT', kind: 'enemy', role: 'Arc lunger', color: '#4ade80', icon: 'serpent', where: 'World 7',
        tip: 'Rears up with a dashed arc to its landing spot. Jump the arc or step off its level; punish the coil recoil.' },
    { key: 'bellcrab', name: 'BELLCRAB', kind: 'enemy', role: 'Floor shockwave', color: '#facc15', icon: 'bellcrab', where: 'World 8',
        tip: 'Claws up + dashed ground lines = shockwaves both ways along the floor. Jump the wave as it passes, then punish the recoil.' },
    { key: 'strider', name: 'ASTROLABE STRIDER', kind: 'enemy', role: 'Column drop', color: '#e2e8f0', icon: 'strider', where: 'World 9',
        tip: 'A dashed column marks your spot, locked at windup start. Sidestep out of it and punish while the globe is dim.' },
    { key: 'spool', name: 'SPOOL', kind: 'enemy', role: 'Thread snap', color: '#f472b6', icon: 'spool', where: 'World 10',
        tip: 'A dashed thread marks one diagonal line through your spot. Step off the line before it snaps; punish the slack recoil.' },
    { key: 'cinder', name: 'CINDER', kind: 'enemy', role: 'Ring ignite', color: '#fb923c', icon: 'cinder', where: 'Arena / editor / procgen',
        tip: 'A dashed ring ignites into a band. Stand inside the ring or outside it — and a wall between you and its core covers you completely.' },
    { key: 'tick', name: 'TICK', kind: 'enemy', role: 'Wedge snap', color: '#fbbf24', icon: 'tick', where: 'Arena / editor / procgen',
        tip: 'A dashed wedge snaps in front of it. Step behind it, out of the wedge, or jump over its top edge; walls cover.' },
    { key: 'gloam', name: 'GLOAM', kind: 'enemy', role: 'Shadow lane', color: '#818cf8', icon: 'gloam', where: 'Arena / editor / procgen',
        tip: 'A dashed shadow lane snaps along the floor. Jump the lane, step behind it, or stay above it; walls cover.' },
    // ---- Bosses --------------------------------------------------
    { key: 'miniboss', name: 'THE BOMBARDIER', kind: 'boss', role: 'Mini-boss', color: '#f87171', icon: 'bombardier', where: 'World 1 antechamber',
        tip: 'Telegraphed bomb spreads, then aimed fans. Keep moving between volleys; the flash is your cue to change lane.' },
    { key: 'boss', name: 'FLOWLINE GUARDIAN', kind: 'boss', role: 'Boss', color: '#facc15', icon: 'guardian', where: 'Flowline',
        tip: 'Every volley flashes first and every pattern leaves a gap — the spiral has a missing arm. Stand in the gap, hit between volleys.' },
    { key: 'boss2', name: 'THE IRON WARDEN', kind: 'boss', role: 'Boss', color: '#94a3b8', icon: 'warden', where: 'World 1',
        tip: 'Sweep rows leave a shifting 2-wide gap — keep moving to the safe slot. Jump the slam shockwaves.' },
    { key: 'boss3', name: 'THE SENTINEL', kind: 'boss', role: 'Boss', color: '#e2e8f0', icon: 'sentinel', where: 'World 3 tower',
        tip: 'Skyfall columns leave a shifting gap; the tall arena gives you time to read it. Move to the gap, jump the slam waves.' },
    { key: 'boss4', name: 'THE ARCHITECT', kind: 'boss', role: 'Boss', color: '#7dd3fc', icon: 'architect', where: 'Editor / community',
        tip: 'It builds pylons you can climb and it phases through. Climb its own work to reach it; mind the ground surge strip.' },
    { key: 'boss5', name: 'THE CHOREOGRAPHER', kind: 'boss', role: 'Boss', color: '#22d3ee', icon: 'choreographer', where: 'Editor / community',
        tip: 'Cyan hurdle: jump it. Magenta gate: stay low under it. The walls carry you into the edge spikes if you ignore them.' },
    { key: 'boss6', name: 'THE RITUALIST', kind: 'boss', role: 'Boss', color: '#c084fc', icon: 'ritualist', where: 'Editor / community',
        tip: 'Shielded until the four numbered nodes are tripped in order — the next one pulses gold. Jump the floor shockwaves between trips.' },
    { key: 'boss7', name: 'THE DUELIST', kind: 'boss', role: 'Boss', color: '#f8fafc', icon: 'duelist', where: 'Editor / community',
        tip: 'No contact damage and no punish until the whole string ends. Read each drawn strike area, survive the string, then strike.' },
    { key: 'boss8', name: 'THE REMEMBERER', kind: 'boss', role: 'Boss', color: '#a5b4fc', icon: 'rememberer', where: 'Editor / community',
        tip: 'Echo orbs burst where you stood seconds ago. Keep moving so your past is empty; hit it when it descends shield-down.' },
    { key: 'boss9', name: 'THE SNIPER', kind: 'boss', role: 'Boss', color: '#67e8f9', icon: 'sniper', where: 'Boss Arena / editor',
        tip: 'Cyan low gap: stay on the floor, do not jump. Orange high gap: jump through it. The gap is marked before the curtain moves.' },
    { key: 'boss10', name: 'THE FLIP', kind: 'boss', role: 'Boss', color: '#f0abfc', icon: 'flip', where: 'Editor / community',
        tip: 'Watch the shadows: ledges and the lava line mirror top-to-bottom. Be where the room is about to be safe, not where it is.' },
    { key: 'boss11', name: 'THE SWARM CONDUCTOR', kind: 'boss', role: 'Boss', color: '#a3e635', icon: 'conductor', where: 'Editor / community',
        tip: 'Shielded while its summoned choir lives. Kill the mobs, then hit the exposed conductor before it re-summons.' },
    { key: 'boss12', name: 'THE DECOY', kind: 'boss', role: 'Boss', color: '#fda4af', icon: 'decoy', where: 'Editor / community',
        tip: 'Every figure is real and shares one HP pool — hit any live body. Dim forming bodies cannot be hit; jump the blink slash.' },
    { key: 'boss13', name: 'THE RESHUFFLER', kind: 'boss', role: 'Boss', color: '#5eead4', icon: 'reshuffler', where: 'Editor / community',
        tip: 'Climb the slab route and stand on the glowing pad to drag it down shield-down. When the pad flashes SEALING, move to the new route.' },
    { key: 'boss14', name: 'THE COUNTERWEIGHT', kind: 'boss', role: 'Boss', color: '#a78bfa', icon: 'counterweight', where: 'World 6 / Arena',
        tip: 'The glowing band is the danger: change heights before it swings. Hit it only while it is stuck gold in the floor after the drop.' },
    { key: 'boss15', name: 'THE FLOODWARDEN', kind: 'boss', role: 'Boss', color: '#fb923c', icon: 'floodwarden', where: 'World 7 / Arena',
        tip: 'The glowing line is the flood height: be on a ledge above it. Hit the open core when the wheel winches down.' },
    { key: 'boss16', name: 'THE BELLWRIGHT', kind: 'boss', role: 'Boss', color: '#facc15', icon: 'bellwright', where: 'World 8 / Arena',
        tip: 'Resonance columns toll ceiling-to-floor — jumping does not help. Stand between the bands; hit the gold clapper-core when it lowers.' },
    { key: 'boss17', name: 'THE ORRERY', kind: 'boss', role: 'Boss', color: '#e2e8f0', icon: 'orrery', where: 'World 9 / Arena',
        tip: 'Moons sweep the dashed ellipse; corners and side ledges are safe. Hit the sun-core during the eclipse window.' },
    { key: 'boss18', name: 'THE LOOMWEAVER', kind: 'boss', role: 'Boss', color: '#f472b6', icon: 'loomweaver', where: 'World 10 / Arena',
        tip: 'Dashed warp threads snap solid where drawn. Stand where no thread is; hit the spool-core when the loom sinks.' },
    { key: 'boss19', name: 'THE GLASSWRIGHT', kind: 'boss', role: 'Boss', color: '#fde68a', icon: 'glasswright', where: 'Boss Arena / editor',
        tip: 'The dashed ring band ignites: be inside it or outside it, never on it. Hit the glass core when the kiln opens.' },
    { key: 'boss20', name: 'THE CLOCKWRIGHT', kind: 'boss', role: 'Boss', color: '#fbbf24', icon: 'clockwright', where: 'Boss Arena / editor',
        tip: 'A dashed hand sweeps 180 degrees — do not be where it points; keep moving ahead of it or slip behind. Hit the dial when it winds down.' },
    { key: 'boss21', name: 'THE LAMPLIGHTER', kind: 'boss', role: 'Boss', color: '#fef08a', icon: 'lamplighter', where: 'Boss Arena / editor',
        tip: 'Inverse of the ring: get IN the dashed light pool before the dark flashes. Hit the lens when it opens.' },
];

export const BESTIARY_KEYS = BESTIARY.map((e) => e.key);
export const BESTIARY_BY_KEY = Object.fromEntries(
    BESTIARY.map((e) => [e.key, e]));
export const isBossKey = (key) => BESTIARY_BY_KEY[key]?.kind === 'boss';

export function defaultBestiary() {
    return { v: BESTIARY_VERSION, kills: {}, fastestMs: {}, noHit: {}, waveBest: 0 };
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// Load-time validation, same contract as the rest of the save:
// whitelist keys only (a hand-edited 'boss99' or '__proto__'
// entry drops), counts floored/clamped, times positive/clamped,
// no-hit strict booleans on boss keys only. A version mismatch
// keeps the valid subset and restamps — the record is earned
// progression, not world state, so it survives version bumps
// like flags do.
export function sanitizeBestiary(v) {
    const out = defaultBestiary();
    if (!isObj(v)) return out;
    if (isObj(v.kills)) {
        for (const key of BESTIARY_KEYS) {
            const n = v.kills[key];
            if (Number.isFinite(n) && n > 0) {
                out.kills[key] = Math.min(
                    BESTIARY_MAX_KILLS, Math.floor(n));
            }
        }
    }
    if (isObj(v.fastestMs)) {
        for (const key of BESTIARY_KEYS) {
            if (!isBossKey(key)) continue;
            const ms = v.fastestMs[key];
            if (Number.isFinite(ms) && ms > 0) {
                out.fastestMs[key] = Math.min(
                    BESTIARY_MAX_MS, Math.round(ms));
            }
        }
    }
    if (isObj(v.noHit)) {
        for (const key of BESTIARY_KEYS) {
            if (isBossKey(key) && v.noHit[key] === true) {
                out.noHit[key] = true;
            }
        }
    }
    if (Number.isFinite(v.waveBest) && v.waveBest > 0) {
        out.waveBest = Math.min(BESTIARY_MAX_WAVE, Math.floor(v.waveBest));
    }
    return out;
}

// Record one kill into a flags object (mutates flags.bestiary,
// creating/sanitizing it first so a pre-bestiary save upgrades
// in place). opts: { ms, noHit } — boss fastest/no-hit, only
// passed on standard terms by the caller. Returns true when
// anything changed (caller saves).
export function recordBestiaryKill(flags, key, opts = {}) {
    if (!flags || !BESTIARY_BY_KEY[key]) return false;
    if (!isObj(flags.bestiary) || flags.bestiary.v !== BESTIARY_VERSION) {
        flags.bestiary = sanitizeBestiary(flags.bestiary);
    }
    const b = flags.bestiary;
    b.kills[key] = Math.min(BESTIARY_MAX_KILLS, (b.kills[key] ?? 0) + 1);
    if (isBossKey(key)) {
        if (Number.isFinite(opts.ms) && opts.ms > 0) {
            const ms = Math.min(BESTIARY_MAX_MS, Math.round(opts.ms));
            if (!b.fastestMs[key] || ms < b.fastestMs[key]) {
                b.fastestMs[key] = ms;
            }
        }
        if (opts.noHit === true) b.noHit[key] = true;
    }
    return true;
}

export function recordWaveBest(flags, wave) {
    if (!flags || !Number.isFinite(wave) || wave <= 0) return false;
    if (!isObj(flags.bestiary) || flags.bestiary.v !== BESTIARY_VERSION) {
        flags.bestiary = sanitizeBestiary(flags.bestiary);
    }
    const w = Math.min(BESTIARY_MAX_WAVE, Math.floor(wave));
    if (w <= flags.bestiary.waveBest) return false;
    flags.bestiary.waveBest = w;
    return true;
}

// ---- Endless Wave Survival composition (Arena stretch) -------
// Deterministic escalating mixed waves from the full enemy
// roster; every 5th wave is a boss wave (the Arena rotation).
// Pure function of the wave number so host/guest/tests agree on
// what a wave IS (guests still receive the spawns as puppets —
// composition agreement is for the banner/PB, not the sync).
// Roster unlocks by wave so early waves teach one counter at a
// time and late waves mix ranged cover pressure with melee.
export const WAVE_ROSTER = [
    // [key, unlockWave, weight]
    ['duck', 1, 3], ['swarmer', 1, 2], ['bat', 1, 2],
    ['turret', 2, 1], ['charger', 2, 2], ['spitter', 3, 2],
    ['bomber', 3, 1], ['sunman', 4, 1], ['harrier', 4, 1],
    ['splitter', 6, 1], ['aegis', 6, 1], ['wisp', 7, 1],
    ['needler', 7, 1], ['percher', 8, 1], ['serpent', 9, 1],
    ['bellcrab', 11, 1], ['strider', 12, 1], ['spool', 13, 1],
    ['cinder', 14, 1], ['tick', 16, 1], ['gloam', 18, 1],
];
export const WAVE_BOSS_EVERY = 5;
export const WAVE_MAX_CONCURRENT = 8; // provisional mob cap

// Small deterministic PRNG (mulberry32) seeded by wave, so the
// composition is stable across clients/restarts for a given
// wave number without touching Math.random.
function waveRng(wave) {
    let a = (wave * 2654435761) >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function waveComposition(wave) {
    const w = Math.max(1, Math.floor(wave) || 1);
    if (w % WAVE_BOSS_EVERY === 0) {
        return { wave: w, boss: true, enemies: [] };
    }
    const pool = WAVE_ROSTER.filter(([, unlock]) => w >= unlock);
    const totalWeight = pool.reduce((s, [, , wt]) => s + wt, 0);
    // 3 + wave bodies, capped — escalation after the cap comes
    // from the unlock pool widening, not raw count (phone perf
    // + readability; provisional, flagged for Evan).
    const count = Math.min(3 + w, 14);
    const rng = waveRng(w);
    const enemies = [];
    for (let i = 0; i < count; i++) {
        let roll = rng() * totalWeight;
        let picked = pool[pool.length - 1][0];
        for (const [key, , wt] of pool) {
            roll -= wt;
            if (roll < 0) { picked = key; break; }
        }
        enemies.push(picked);
    }
    // Mixed-room guarantee (procgen precedent): from wave 3 a
    // wave is never a single type — force the last slot to a
    // different counter family if the roll made it mono.
    if (w >= 3 && new Set(enemies).size === 1 && pool.length > 1) {
        enemies[enemies.length - 1] =
            pool.find(([key]) => key !== enemies[0])[0];
    }
    return { wave: w, boss: false, enemies };
}
