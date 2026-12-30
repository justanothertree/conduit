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
//   { v: 2,
//     kills:     { [key]: count },        // personal kill count
//     fastestMs: { [bossKey]: ms },       // fastest boss kill
//     noHit:     { [bossKey]: true },     // no-hit boss badge
//     waveBest:  n,                       // Arena wave PB (wave cleared)
//     waveDrafts: n }                     // lifetime Draft Picks taken
//
// v1 -> v2 migration (Wave 2.0 / Mastery): every v1 field is
// preserved through the same whitelist/clamp pass and restamped
// v2; waveDrafts starts at 0 on a v1 save. Mastery tiers are
// DERIVED from kills/fastestMs/noHit (masteryFor below), never
// stored — a stored tier could disagree with the record it was
// derived from after a clamp, and derivation means a veteran
// v1 save earns its Bronze/Silver/Gold retroactively on load.
// All thresholds provisional, flagged for Evan.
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

export const BESTIARY_VERSION = 2;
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
    { key: 'clapper', name: 'CLAPPER', kind: 'enemy', role: 'Arc snap', color: '#f59e0b', icon: 'clapper', where: 'Arena / editor / procgen',
        tip: 'A dashed arc band snaps in front of it. Step behind it, hug it inside the arc, or stay outside it; walls cover.' },
    { key: 'mirrorling', name: 'MIRRORLING', kind: 'enemy', role: 'Echo column', color: '#e879f9', icon: 'mirrorling', where: 'Arena / editor / procgen',
        tip: 'A dashed column strikes your spot, then its mirror image strikes too. Leave the first column without crossing to the second; walls cover.' },
    { key: 'latch', name: 'LATCH', kind: 'enemy', role: 'Bar snap', color: '#fb7185', icon: 'latch', where: 'Arena / editor / procgen',
        tip: 'A dashed bar snaps at head height. Jump over it or step beyond either end; walls cover.' },
    { key: 'kite', name: 'KITE', kind: 'enemy', role: 'Cross snap', color: '#38bdf8', icon: 'kite', where: 'Arena / editor / procgen',
        tip: 'A dashed cross locks on where you stood. Step diagonally out of both bars; walls cover.' },
    { key: 'anvil', name: 'ANVIL', kind: 'enemy', role: 'Elite drop', color: '#94a3b8', icon: 'anvil', where: 'Arena / editor / procgen',
        tip: 'A huge dashed square slams down in front of it. Step behind it; the long recoil is free damage.' },
    { key: 'metronome', name: 'METRONOME', kind: 'enemy', role: 'Tick-tock column', color: '#a78bfa', icon: 'metronome', where: 'Arena / editor / procgen',
        tip: 'A dashed column snaps on alternating sides. Hold the centre gap or the quiet side; walls cover.' },
    { key: 'prism', name: 'PRISM', kind: 'enemy', role: 'Beam snap', color: '#f0abfc', icon: 'prism', where: 'Arena / editor / procgen',
        tip: 'A dashed head-height beam fires the way it faces. Jump over it or stand behind it; walls cover.' },
    { key: 'urchin', name: 'URCHIN', kind: 'enemy', role: 'Spike beds', color: '#2dd4bf', icon: 'urchin', where: 'Arena / editor / procgen',
        tip: 'Dashed spike beds bloom on both sides. Hug the centre, jump a bed, or stay beyond them.' },
    { key: 'gimbal', name: 'GIMBAL', kind: 'enemy', role: 'Corner brackets', color: '#facc15', icon: 'gimbal', where: 'Arena / editor / procgen',
        tip: 'Four dashed corner brackets lock around where you stood. Hold the centre cross — fleeing diagonally is the mistake; walls cover.' },
    { key: 'plumb', name: 'PLUMB', kind: 'enemy', role: 'Hanging column', color: '#e2e8f0', icon: 'plumb', where: 'Arena / editor / procgen',
        tip: 'A dashed column hangs in the air over your spot. Stay grounded under it — jumping up into it is the mistake; walls cover.' },
    { key: 'trestle', name: 'TRESTLE', kind: 'enemy', role: 'Elite A-frame', color: '#fb923c', icon: 'trestle', where: 'Arena / editor / procgen',
        tip: 'Dashed legs bloom both sides with a top bar overhead. Hug the centre without jumping, or stay beyond the legs; long recoil.' },
    { key: 'abacus', name: 'ABACUS', kind: 'enemy', role: 'Bead columns', color: '#4ade80', icon: 'abacus', where: 'Arena / editor / procgen',
        tip: 'Three dashed bead columns snap in a row in front of it. Stay behind it, beyond the last bead, or thread the gaps; walls cover.' },
    { key: 'pennant', name: 'PENNANT', kind: 'enemy', role: 'Streamer bar', color: '#f472b6', icon: 'pennant', where: 'Arena / editor / procgen',
        tip: 'A dashed streamer bar locks overhead where you stood. Stay grounded under it — jumping into it is the mistake; walls cover.' },
    { key: 'sluice', name: 'SLUICE', kind: 'enemy', role: 'Gate frame', color: '#60a5fa', icon: 'sluice', where: 'Arena / editor / procgen',
        tip: 'A dashed gate frame snaps ahead: two posts and a lintel. Stand in the doorway gap, behind it, or beyond it; walls cover.' },
    { key: 'trowel', name: 'TROWEL', kind: 'enemy', role: 'Blade + handle', color: '#84cc16', icon: 'trowel', where: 'Arena / editor / procgen',
        tip: 'A dashed blade snaps at your feet with its handle through the centre. Jump the blade off-centre; walls cover.' },
    { key: 'kiln', name: 'KILN', kind: 'enemy', role: 'Elite shelves', color: '#ef4444', icon: 'kiln', where: 'Arena / editor / procgen',
        tip: 'Three staggered dashed shelf bars snap in front of it. Stay behind it or beyond the last shelf; long recoil.' },
    { key: 'bellows', name: 'BELLOWS', kind: 'enemy', role: 'Gust cone', color: '#fb7185', icon: 'bellows', where: 'Arena / editor',
        tip: 'A stepped dashed gust cone snaps ahead, taller the farther it reaches. Stay behind it or beyond the last step; walls cover.' },
    { key: 'quill', name: 'QUILL', kind: 'enemy', role: 'Dart line', color: '#e7e5e4', icon: 'quill', where: 'Arena / editor',
        tip: 'A thin dashed dart line snaps at chest height. Stay grounded under it, jump over it, or stand behind; walls cover.' },
    { key: 'cistern', name: 'CISTERN', kind: 'enemy', role: 'Elite rain columns', color: '#2dd4bf', icon: 'cistern', where: 'Arena / editor',
        tip: 'Three dashed rain columns snap in front of it. Thread the gaps, stay behind it, or beyond the last column; long recoil.' },
    { key: 'moth', name: 'LANTERN MOTH', kind: 'enemy', role: 'Wing bars', color: '#fbbf24', icon: 'moth', where: 'Arena / editor',
        tip: 'Dashed wing bars lock above and below where you stood. Hold the middle grounded — jumping or dropping is the mistake.' },
    { key: 'funnel', name: 'FUNNEL', kind: 'enemy', role: 'Down-draft steps', color: '#38bdf8', icon: 'funnel', where: 'Arena / editor',
        tip: 'A stepped dashed down-draft snaps ahead, lower the farther it reaches. Stay behind it, beyond it, or grounded under the first step.' },
    { key: 'sickle', name: 'SICKLE', kind: 'enemy', role: 'Blade + handle', color: '#a3e635', icon: 'sickle', where: 'Arena / editor',
        tip: 'A low dashed blade and a high handle snap ahead. Jump between them, stay behind it, or beyond the blade.' },
    { key: 'beacon', name: 'BEACON', kind: 'enemy', role: 'Light cross', color: '#f472b6', icon: 'beacon', where: 'Arena / editor',
        tip: 'A dashed cross of light locks on where you stood. Step diagonally out of both bars; walls cover.' },
    { key: 'cart', name: 'CART', kind: 'enemy', role: 'Elite rolling wall', color: '#fb923c', icon: 'cart', where: 'Arena / editor',
        tip: 'A stepped dashed rolling wall snaps ahead. Jump the low step, stay behind it, or beyond it; long recoil.' },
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
    { key: 'boss9', name: 'THE SNIPER', kind: 'boss', role: 'Boss', color: '#67e8f9', icon: 'sniper', where: 'Boss Arena / editor / procgen finale',
        tip: 'Cyan low gap: stay on the floor, do not jump. Orange high gap: jump through it. The gap is marked before the curtain moves.' },
    { key: 'boss10', name: 'THE FLIP', kind: 'boss', role: 'Boss', color: '#f0abfc', icon: 'flip', where: 'Editor / community',
        tip: 'Watch the shadows: ledges and the lava line mirror top-to-bottom. Be where the room is about to be safe, not where it is.' },
    { key: 'boss11', name: 'THE SWARM CONDUCTOR', kind: 'boss', role: 'Boss', color: '#a3e635', icon: 'conductor', where: 'Editor / community',
        tip: 'Shielded while its summoned choir lives. Kill the mobs, then hit the exposed conductor before it re-summons.' },
    { key: 'boss12', name: 'THE DECOY', kind: 'boss', role: 'Boss', color: '#fda4af', icon: 'decoy', where: 'Editor / community',
        tip: 'Every figure is real and shares one HP pool — hit any live body. Dim forming bodies cannot be hit; jump the blink slash.' },
    { key: 'boss13', name: 'THE RESHUFFLER', kind: 'boss', role: 'Boss', color: '#5eead4', icon: 'reshuffler', where: 'Editor / community',
        tip: 'Climb the slab route and stand on the glowing pad to drag it down shield-down. When the pad flashes SEALING, move to the new route.' },
    { key: 'boss14', name: 'THE COUNTERWEIGHT', kind: 'boss', role: 'Boss', color: '#a78bfa', icon: 'counterweight', where: 'World 6 / Arena / procgen finale',
        tip: 'The glowing band is the danger: change heights before it swings. Hit it only while it is stuck gold in the floor after the drop.' },
    { key: 'boss15', name: 'THE FLOODWARDEN', kind: 'boss', role: 'Boss', color: '#fb923c', icon: 'floodwarden', where: 'World 7 / Arena / procgen finale',
        tip: 'The glowing line is the flood height: be on a ledge above it. Hit the open core when the wheel winches down.' },
    { key: 'boss16', name: 'THE BELLWRIGHT', kind: 'boss', role: 'Boss', color: '#facc15', icon: 'bellwright', where: 'World 8 / Arena / procgen finale',
        tip: 'Resonance columns toll ceiling-to-floor — jumping does not help. Stand between the bands; hit the gold clapper-core when it lowers.' },
    { key: 'boss17', name: 'THE ORRERY', kind: 'boss', role: 'Boss', color: '#e2e8f0', icon: 'orrery', where: 'World 9 / Arena / procgen finale',
        tip: 'Moons sweep the dashed ellipse; corners and side ledges are safe. Hit the sun-core during the eclipse window.' },
    { key: 'boss18', name: 'THE LOOMWEAVER', kind: 'boss', role: 'Boss', color: '#f472b6', icon: 'loomweaver', where: 'World 10 / Arena / procgen finale',
        tip: 'Dashed warp threads snap solid where drawn. Stand where no thread is; hit the spool-core when the loom sinks.' },
    { key: 'boss19', name: 'THE GLASSWRIGHT', kind: 'boss', role: 'Boss', color: '#fde68a', icon: 'glasswright', where: 'Boss Arena / editor / procgen finale',
        tip: 'The dashed ring band ignites: be inside it or outside it, never on it. Hit the glass core when the kiln opens.' },
    { key: 'boss20', name: 'THE CLOCKWRIGHT', kind: 'boss', role: 'Boss', color: '#fbbf24', icon: 'clockwright', where: 'Boss Arena / editor / procgen finale',
        tip: 'A dashed hand sweeps 180 degrees — do not be where it points; keep moving ahead of it or slip behind. Hit the dial when it winds down.' },
    { key: 'boss21', name: 'THE LAMPLIGHTER', kind: 'boss', role: 'Boss', color: '#fef08a', icon: 'lamplighter', where: 'Boss Arena / editor / procgen finale',
        tip: 'Inverse of the ring: get IN the dashed light pool before the dark flashes. Hit the lens when it opens.' },
    { key: 'boss22', name: 'THE TOLLKEEPER', kind: 'boss', role: 'Boss', color: '#fbbf24', icon: 'tollkeeper', where: 'Boss Arena / editor / procgen finale',
        tip: 'Arc bands toll with a gap that moves — stand in the gap, never on the band. Hit the bell core when it sinks open.' },
    { key: 'boss23', name: 'THE MIRRORWRIGHT', kind: 'boss', role: 'Boss', color: '#f0abfc', icon: 'mirrorwright', where: 'Boss Arena / editor / procgen finale',
        tip: 'A diagonal slash strikes, then its mirrored echo answers. Hold a corner the lines do not cross; hit the mirror core when it opens.' },
    { key: 'boss24', name: 'THE GATEWRIGHT', kind: 'boss', role: 'Boss', color: '#fda4af', icon: 'gatewright', where: 'Boss Arena / editor / procgen finale',
        tip: 'Gate bands drop with one opening that moves. Stand in the opening or change height tier; hit the core when the gate raises.' },
    { key: 'boss25', name: 'THE CHECKERBOARD KING', kind: 'boss', role: 'Boss', color: '#f8fafc', icon: 'checkerking', where: 'Boss Arena / editor / procgen finale',
        tip: 'One colour ignites, then flips — stand on the safe squares; the crowned column is always safe. Hit the crown core when the board resets.' },
    { key: 'boss26', name: 'THE MOONKEEPER', kind: 'boss', role: 'Boss', color: '#c7d2fe', icon: 'moonkeeper', where: 'Boss Arena / editor / procgen finale',
        tip: 'The crescent sweeps its dashed lane — be out of the arc. Hit the core at eclipse.' },
    { key: 'boss27', name: 'THE CAROUSELLE', kind: 'boss', role: 'Boss', color: '#2dd4bf', icon: 'carouselle', where: 'Boss Arena / editor / procgen finale',
        tip: 'A rotating ring of horses with one gap — ride the gap as it breathes. Hit the calliope core when it stops.' },
    { key: 'boss28', name: 'THE FURNACE HEART', kind: 'boss', role: 'Boss', color: '#f97316', icon: 'furnaceheart', where: 'Boss Arena / editor / procgen finale',
        tip: 'Vent columns erupt where dashed; ember rings mark exact splashes. Hit the heart while it vents steam.' },
    { key: 'boss29', name: 'THE STARWEAVER', kind: 'boss', role: 'Boss', color: '#fde68a', icon: 'starweaver', where: 'Boss Arena / editor / procgen finale',
        tip: 'Stars connect, then the threads ignite — stand off every line. Hit the star core when threads snap.' },
    { key: 'boss30', name: 'THE EXAMINER', kind: 'boss', role: 'Boss', color: '#a78bfa', icon: 'examiner', where: 'Boss Arena / editor / procgen finale',
        tip: 'Stand in the zone matching the prompt symbol — shape and colour. Watch for the flip; hit the seal core after grading.' },
    { key: 'boss31', name: 'THE CARTOGRAPHER', kind: 'boss', role: 'Boss', color: '#2dd4bf', icon: 'cartographer', where: 'Boss Arena / editor / procgen finale',
        tip: 'Four of five meridian columns ignite — stand in the green-ringed safe column. Hit the compass core when it sinks.' },
    { key: 'boss32', name: 'THE ARCHIVIST', kind: 'boss', role: 'Boss', color: '#f59e0b', icon: 'archivist', where: 'Boss Arena / editor / procgen finale',
        tip: 'Shelf bands slam at a height tier: low jump, high stay low, middle stay grounded. Hit the stack core when it sinks.' },
    { key: 'boss33', name: 'THE PRISMARCH', kind: 'boss', role: 'Boss', color: '#e879f9', icon: 'prismarch', where: 'Boss Arena / editor / procgen finale',
        tip: 'Three diamond blast zones bloom across the floor — stand in the gaps. Hit the prism core when it sinks.' },
    { key: 'boss34', name: 'THE HARROW', kind: 'boss', role: 'Boss', color: '#a3e635', icon: 'harrow', where: 'Boss Arena / editor / procgen finale',
        tip: 'Three diagonal furrows plough the field, slope alternating — stand between them. Hit the ploughshare core when it sinks.' },
    { key: 'boss35', name: 'THE SIEVEWRIGHT', kind: 'boss', role: 'Boss', color: '#818cf8', icon: 'sievewright', where: 'Boss Arena / editor / procgen finale',
        tip: 'A lattice mesh ignites — stay in a cell between uprights and grounded under the low crossbar. Hit the sieve core when it sinks.' },
    { key: 'boss36', name: 'THE ANCHORWRIGHT', kind: 'boss', role: 'Boss', color: '#38bdf8', icon: 'anchorwright', where: 'Boss Arena / editor / procgen finale',
        tip: 'Anchor discs bloom low then high at the flanks: centre when low, grounded when high. Hit the anchor core when it sinks.' },
    { key: 'boss37', name: 'THE TURNSTILE', kind: 'boss', role: 'Boss', color: '#f97316', icon: 'turnstile', where: 'Boss Arena / editor / procgen finale',
        tip: 'Four corner blocks ignite, leaving a safe cross — stand in the green lane. Hit the gate core when it sinks.' },
    { key: 'boss38', name: 'THE COMBWRIGHT', kind: 'boss', role: 'Boss', color: '#22d3ee', icon: 'combwright', where: 'Boss Arena / editor / procgen finale',
        tip: 'Comb teeth drop long and short — stand under a short tooth or between teeth. Hit the comb core when it sinks.' },
    { key: 'boss39', name: 'THE AUREOLE', kind: 'boss', role: 'Boss', color: '#fde047', icon: 'aureole', where: 'Boss Arena / editor / procgen finale',
        tip: 'A halo ring ignites around the centre — stand inside it or outside it, never on the band. Hit the halo core when it sinks.' },
    { key: 'boss40', name: 'THE SUNDIAL', kind: 'boss', role: 'Boss', color: '#f59e0b', icon: 'sundial', where: 'Boss Arena / editor',
        tip: 'Three shadow bars sweep the arena — stand between the shadows, grounded under the noon band. Hit the dial core when it sinks.' },
    { key: 'boss41', name: 'THE TIDEGATE', kind: 'boss', role: 'Boss', color: '#38bdf8', icon: 'tidegate', where: 'Boss Arena / editor',
        tip: 'Tide bands close from above and below — stand in the green stratum as it rises. Hit the gate core when it sinks.' },
    { key: 'boss42', name: 'THE FOUNDRY', kind: 'boss', role: 'Boss', color: '#ef4444', icon: 'foundry', where: 'Boss Arena / editor',
        tip: 'Crucible pools ignite with pour streams above them — stand between pools. Hit the furnace core when it sinks.' },
    { key: 'boss43', name: 'THE MERIDIAN', kind: 'boss', role: 'Boss', color: '#818cf8', icon: 'meridian', where: 'Boss Arena / editor',
        tip: 'Two walls close leaving one green gap — stand in the gap as it steps across. Hit the meridian core when it sinks.' },
    { key: 'boss44', name: 'THE GREENHOUSE', kind: 'boss', role: 'Boss', color: '#4ade80', icon: 'greenhouse', where: 'Boss Arena / editor',
        tip: 'Four vine columns fall ceiling to floor — stand between the vines. Hit the glass core when it sinks.' },
    { key: 'boss45', name: 'THE OBSERVATORY', kind: 'boss', role: 'Boss', color: '#e879f9', icon: 'observatory', where: 'Boss Arena / editor',
        tip: 'Star steps descend in a staircase — hold the floor pocket under the lowest step. Hit the dome core when it sinks.' },
];

export const BESTIARY_KEYS = BESTIARY.map((e) => e.key);
export const BESTIARY_BY_KEY = Object.fromEntries(
    BESTIARY.map((e) => [e.key, e]));
export const isBossKey = (key) => BESTIARY_BY_KEY[key]?.kind === 'boss';

export function defaultBestiary() {
    return { v: BESTIARY_VERSION, kills: {}, fastestMs: {}, noHit: {},
        waveBest: 0, waveDrafts: 0 };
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
    // v2 field: absent on v1 saves (migration starts it at 0).
    if (Number.isFinite(v.waveDrafts) && v.waveDrafts > 0) {
        out.waveDrafts = Math.min(BESTIARY_MAX_KILLS,
            Math.floor(v.waveDrafts));
    }
    return out;
}

// Record one kill into a flags object (mutates flags.bestiary,
// creating/sanitizing it first so a pre-bestiary save upgrades
// in place). opts: { ms, noHit } — boss fastest/no-hit, only
// passed on standard terms by the caller. Returns true when
// anything changed (caller saves).
// A record can carry the right version stamp yet be missing
// sub-objects or hold non-numeric counts (hand-edited /
// partially written save): recording into it must not throw
// on b.kills[key] or store NaN. Sanitize unconditionally —
// it preserves every valid entry, and kills are not a hot path.
function ensureBestiary(flags) {
    flags.bestiary = sanitizeBestiary(flags.bestiary);
    return flags.bestiary;
}

export function recordBestiaryKill(flags, key, opts = {}) {
    if (!flags || !BESTIARY_BY_KEY[key]) return false;
    if (!isObj(opts)) opts = {};
    ensureBestiary(flags);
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
    ensureBestiary(flags);
    const w = Math.min(BESTIARY_MAX_WAVE, Math.floor(wave));
    if (w <= flags.bestiary.waveBest) return false;
    flags.bestiary.waveBest = w;
    return true;
}

// ---- Bestiary Mastery (Wave 2.0 pillar) ----------------------
// Bronze/Silver/Gold per entry, derived from the record (see
// header). Unlocks, in order:
//   Bronze — the weakness callout in the Bestiary panel
//            (locked placeholder before that).
//   Silver — emblem badge on the breakdown card.
//   Gold   — title badge on the breakdown card, and Gold count
//            gates Arena challenge variants (arenaMods.js:
//            FAR DUO at 3 Gold, OVERCLOCKED+ at 6 Gold —
//            challenge/cosmetic only, no power gate on core
//            modes; every core mode stays open at 0 Gold).
// Enemy tiers are kill-count only (enemies record no fastest/
// no-hit). Boss tiers are composite so a farmed slow kill
// cannot Gold a boss: Silver also needs a fast kill, Gold
// also needs a no-hit clear. All numbers PROVISIONAL.
export const MASTERY_TIERS = ['bronze', 'silver', 'gold'];
export const MASTERY_EMBLEM = { bronze: '🥉', silver: '🥈', gold: '🥇' };
export const ENEMY_MASTERY_KILLS = { bronze: 10, silver: 30, gold: 75 };
export const BOSS_MASTERY = {
    bronzeKills: 1,
    silverKills: 3, silverFastMs: 120000,
    goldKills: 5, goldFastMs: 75000, // + noHit required
};

// Weakness callouts, unlocked at Bronze. One line per entry:
// the specific window/angle the counter tip implies, stated as
// the thing to exploit. Kept as a keyed table (not a field on
// each roster row) so the roster stays the wire-type list and
// this stays the mastery reward list; test_bestiary asserts
// every key has one.
export const BESTIARY_WEAKNESS = {
    duck: 'Turns slowly — hit it mid-turn, it has no ranged answer.',
    bat: 'Two hits and no telegraph stop — swing into its wobble early.',
    sunman: 'Bounce arc is fixed — strafe under the peak, never stand at the landing.',
    turret: 'Blind through walls and slow to re-aim — peek, bait the flash, close in.',
    charger: 'Shield only covers the front — the recovery after a missed dash is free damage.',
    bomber: 'Bombs fall straight down — stay off its column and it cannot touch you.',
    swarmer: 'No poise in a pack — one cleave/pierce/chain clears the whole threat.',
    spitter: 'Plants before spitting — the windup is a free close-in window.',
    splitter: 'Children spawn at its feet — kill it at range and they arrive harmless.',
    harrier: 'Dive target locks early — sidestep, then punish the slow climb.',
    aegis: 'Turn rate is its weakness — dash behind and burst before it faces you.',
    wisp: 'Solid phase takes DOUBLE damage — save fast attacks for that window.',
    needler: 'Melee-immune but wall-blind — ranged poke from cover is unanswerable.',
    percher: 'Dive line is drawn first — keep walking and punish the flap back up.',
    serpent: 'Landing spot is drawn — step off its level and hit the recoil.',
    bellcrab: 'Shockwaves hug the floor — jump the wave, land on its recoil.',
    strider: 'Column locks at windup — one sidestep makes the whole attack whiff.',
    spool: 'One diagonal line only — step off the thread before it snaps.',
    cinder: 'Ring band only — inside or outside is safe, and walls cover fully.',
    tick: 'Wedge is front-only — behind it is always safe.',
    gloam: 'Lane hugs the floor — jump it or stay above it.',
    clapper: 'Arc band has an inside — hug it close and the snap passes over you.',
    mirrorling: 'Second column mirrors the first — leave sideways, never cross the centre.',
    latch: 'Bar sits at head height — jump over it or step past either end.',
    kite: 'Cross locks on your spot — one diagonal step leaves both bars.',
    anvil: 'Drop square is front-only — behind it is always safe, recoil is long.',
    metronome: 'Sides strictly alternate — the quiet side is next volley\'s danger.',
    prism: 'Beam is facing-only — behind it never gets hit.',
    urchin: 'Centre is safe and it has no contact damage — hug it.',
    gimbal: 'Brackets lock on your spot — holding still in the centre is the dodge.',
    plumb: 'Column hangs overhead only — the floor under it never gets hit.',
    trestle: 'Centre is safe but the top bar punishes jumps — hug it grounded.',
    abacus: 'Columns are front-only — behind it is always safe.',
    pennant: 'Bar hangs overhead only — the floor under it never gets hit.',
    sluice: 'Doorway gap is always safe — or stay behind the frame.',
    trowel: 'Handle owns the centre — jump the blade off to one side.',
    kiln: 'Shelves are front-only — behind it is always safe, recoil is long.',
    bellows: 'Cone is front-only and stepped — behind it is always safe.',
    quill: 'Line is chest-height only — grounded under it never gets hit.',
    cistern: 'Columns are front-only — behind it is safe, recoil is long.',
    moth: 'Bars lock above and below — hold the middle, do not jump.',
    funnel: 'Steps are front-only — behind it is always safe.',
    sickle: 'Jump between blade and handle, or stay behind it.',
    beacon: 'Cross locks on your spot — step diagonally out.',
    cart: 'Wall is front-only — behind it is safe, recoil is long.',
    miniboss: 'Volleys flash first — change lane on the flash, hit between spreads.',
    boss: 'Spiral has a missing arm — stand in the gap and hit between volleys.',
    boss2: 'Sweep gap shifts predictably — track the safe slot, jump the slam waves.',
    boss3: 'Skyfall gap telegraphs early in the tall arena — move once, hit freely.',
    boss4: 'Its own pylons are your ladder — climb its work to reach it.',
    boss5: 'Cyan = jump, magenta = stay low — the colour is the whole tell.',
    boss6: 'Shield drops only via the numbered nodes — gold pulse is the next trip.',
    boss7: 'No punish mid-string — survive the drawn strikes, strike after the last.',
    boss8: 'Echoes burst where you WERE — keep moving and your past is empty.',
    boss9: 'Gap colour is the instruction: cyan stay low, orange jump through.',
    boss10: 'Shadows show the mirrored room — stand where it is ABOUT to be safe.',
    boss11: 'Shielded while the choir lives — kill the mobs, burst the conductor.',
    boss12: 'One shared HP pool — hit whichever live body is closest.',
    boss13: 'Glowing pad drags it down shield-down — SEALING flash means move routes.',
    boss14: 'Only vulnerable stuck gold in the floor after the drop — save burst for it.',
    boss15: 'Flood line is drawn — be above it, hit the core when the wheel winches down.',
    boss16: 'Columns toll ceiling-to-floor — stand BETWEEN bands, hit the lowered core.',
    boss17: 'Corners and side ledges dodge the ellipse — hit the core at eclipse.',
    boss18: 'Threads snap where drawn — stand off every line, hit the sunk spool-core.',
    boss19: 'Ring band only — inside or outside, hit the core when the kiln opens.',
    boss20: 'The hand points where it will sweep — stay ahead of it or slip behind.',
    boss21: 'Inverse ring: get IN the light pool before the dark flashes.',
    boss22: 'Arc gap moves — stand in the gap, hit the bell core when it sinks.',
    boss23: 'Slash then mirrored echo — hold a corner neither line crosses.',
    boss24: 'Gate opening moves — stand in it or change height tier, hit the raised core.',
    boss25: 'Safe colour flips every volley — crowned column never ignites, hit the reset crown.',
    boss26: 'Crescent lane is drawn before it sweeps — hit the eclipse core.',
    boss27: 'Gap rotates with the ring — corners and hub are always safe.',
    boss28: 'Columns and splash rings are exact — hit the venting heart.',
    boss29: 'Floor pockets between diagonals are safe — hit the snapped-thread core.',
    boss30: 'Correct zone is shape+colour coded — re-answer fast after the flip.',
    boss31: 'Safe column steps two over each volley — pre-move toward it.',
    boss32: 'Tier callout names the answer — low jump, high stay low, middle grounded.',
    boss33: 'Gaps between diamonds are always safe — edges too.',
    boss34: 'Slope alternates each volley — floor gaps stay put in phase 3.',
    boss35: 'Low crossbar passes overhead — grounded in a cell is always safe.',
    boss36: 'Low discs leave the centre, high discs leave the floor.',
    boss37: 'Safe lane steps left/centre/right — pre-move toward the green.',
    boss38: 'Long/short strictly alternate — under a short tooth is safe.',
    boss39: 'Ring band only — inside or outside, eye stays safe in phase 3.',
    boss40: 'Shadows step left/centre/right — pre-move between them.',
    boss41: 'Stratum rises floor, jump, ledge — follow the green.',
    boss42: 'Pools and streams share a column — between pools is safe.',
    boss43: 'Gap steps left/centre/right — pre-move into the green.',
    boss44: 'Columns shift as one — between vines is always safe.',
    boss45: 'Steps mirror each volley — floor pocket stays safe.',
};
export function weaknessFor(key) {
    return BESTIARY_WEAKNESS[key] ?? null;
}

// Tier for one entry from a (sanitized) record. Returns
// { tier: null|'bronze'|'silver'|'gold', kills, next: {...}|null }
// where next describes the remaining requirement for the panel
// progress line. Pure; record may be a raw save slice (it is
// sanitized here so callers cannot read unclamped values).
export function masteryFor(record, key) {
    const entry = BESTIARY_BY_KEY[key];
    if (!entry) return null;
    const b = sanitizeBestiary(record);
    const kills = b.kills[key] ?? 0;
    if (entry.kind === 'enemy') {
        const tier = kills >= ENEMY_MASTERY_KILLS.gold ? 'gold'
            : kills >= ENEMY_MASTERY_KILLS.silver ? 'silver'
            : kills >= ENEMY_MASTERY_KILLS.bronze ? 'bronze' : null;
        const nextTier = tier === 'gold' ? null
            : tier === 'silver' ? 'gold'
            : tier === 'bronze' ? 'silver' : 'bronze';
        return { tier, kills, next: nextTier ? {
            tier: nextTier,
            killsNeeded: ENEMY_MASTERY_KILLS[nextTier] - kills,
        } : null };
    }
    const fastestMs = b.fastestMs[key] ?? null;
    const noHit = b.noHit[key] === true;
    const silver = kills >= BOSS_MASTERY.silverKills
        && fastestMs !== null && fastestMs <= BOSS_MASTERY.silverFastMs;
    const gold = kills >= BOSS_MASTERY.goldKills
        && fastestMs !== null && fastestMs <= BOSS_MASTERY.goldFastMs
        && noHit;
    const tier = gold ? 'gold' : silver ? 'silver'
        : kills >= BOSS_MASTERY.bronzeKills ? 'bronze' : null;
    let next = null;
    if (!tier) {
        next = { tier: 'bronze', killsNeeded: 1 - kills };
    } else if (tier === 'bronze') {
        next = { tier: 'silver',
            killsNeeded: Math.max(0, BOSS_MASTERY.silverKills - kills),
            fastMs: BOSS_MASTERY.silverFastMs,
            fastMet: fastestMs !== null
                && fastestMs <= BOSS_MASTERY.silverFastMs };
    } else if (tier === 'silver') {
        next = { tier: 'gold',
            killsNeeded: Math.max(0, BOSS_MASTERY.goldKills - kills),
            fastMs: BOSS_MASTERY.goldFastMs,
            fastMet: fastestMs !== null
                && fastestMs <= BOSS_MASTERY.goldFastMs,
            noHitNeeded: !noHit };
    }
    return { tier, kills, fastestMs, noHit, next };
}

// Aggregate mastery over the whole book: tier counts, the
// Gold titles earned, and the breakdown-card badge lines.
// Title per Gold entry: bosses grant "<NAME> BANE", enemies
// "<NAME> HUNTER" (provisional flavour, Evan may rename).
export function masterySummary(record) {
    const b = sanitizeBestiary(record);
    const counts = { bronze: 0, silver: 0, gold: 0 };
    const titles = [];
    for (const entry of BESTIARY) {
        const m = masteryFor(b, entry.key);
        if (!m.tier) continue;
        counts[m.tier]++;
        if (m.tier === 'gold') {
            titles.push(entry.kind === 'boss'
                ? `${entry.name.replace('THE ', '')} BANE`
                : `${entry.name} HUNTER`);
        }
    }
    return { counts, goldCount: counts.gold, titles,
        waveDrafts: b.waveDrafts };
}

// Breakdown-card mastery badges (Silver emblem / Gold title):
// one emblem line when any Silver+ exists, plus the most
// recent-feeling title (last Gold in roster order — derivation
// has no earn order, so roster order is the stable pick).
export function masteryBadges(record) {
    const s = masterySummary(record);
    const out = [];
    if (s.counts.gold > 0) {
        out.push(`${MASTERY_EMBLEM.gold} GOLD MASTER ×${s.counts.gold}`);
    } else if (s.counts.silver > 0) {
        out.push(`${MASTERY_EMBLEM.silver} SILVER MASTER ×${s.counts.silver}`);
    }
    if (s.titles.length) out.push(`♛ ${s.titles[s.titles.length - 1]}`);
    return out;
}

// Lifetime Draft Pick counter (v2 field). Host picks only —
// guests mirror the pick, they do not take it, so their
// counter does not move (documented in BossArena).
export function recordWaveDraft(flags) {
    if (!flags) return false;
    ensureBestiary(flags);
    flags.bestiary.waveDrafts = Math.min(BESTIARY_MAX_KILLS,
        flags.bestiary.waveDrafts + 1);
    return true;
}

// ---- Endless Wave Survival composition (Wave 2.0) -----------
// Deterministic escalating mixed waves from the full enemy
// roster. Cadence (provisional, flagged for Evan):
//   every 3rd wave  — mini-boss (the Bombardier) + escort
//                     from wave 9 (2-4 mixed adds);
//   every 5th wave  — full Arena boss (the rotation);
//   boss waves from wave 10 — DUO: two Arena bosses at once
//                     (rotation boss + the next roster boss).
// A wave that is both 3rd and 5th (15, 30, ...) is the boss/
// duo wave — the bigger set piece wins, mini-boss skips it.
// Modifier-free rule kept: wave runs standard terms only,
// Draft Pick perks are the wave-only power layer instead.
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
    ['clapper', 20, 1], ['mirrorling', 22, 1], ['latch', 24, 1],
    ['kite', 26, 1], ['prism', 28, 1], ['metronome', 30, 1],
    ['urchin', 32, 1], ['anvil', 34, 1],
    ['gimbal', 36, 1], ['plumb', 38, 1], ['abacus', 40, 1],
    ['trestle', 42, 1], ['pennant', 44, 1], ['sluice', 46, 1],
    ['trowel', 48, 1], ['kiln', 50, 1], ['bellows', 52, 1],
    ['quill', 54, 1], ['moth', 56, 1], ['cistern', 58, 1],
    ['funnel', 60, 1], ['sickle', 62, 1], ['beacon', 64, 1],
    ['cart', 66, 1],
];
export const WAVE_BOSS_EVERY = 5;
export const WAVE_MINIBOSS_EVERY = 3;
export const WAVE_DUO_FROM = 10; // boss waves at/after this are duos
export const WAVE_MAX_CONCURRENT = 8; // provisional mob cap

// Cadence kind for a wave number: 'wave' | 'miniboss' |
// 'boss' | 'duo'. Single source for spawn, banner, tests.
export function waveKind(wave) {
    const w = Math.max(1, Math.floor(wave) || 1);
    if (w % WAVE_BOSS_EVERY === 0) {
        return w >= WAVE_DUO_FROM ? 'duo' : 'boss';
    }
    if (w % WAVE_MINIBOSS_EVERY === 0) return 'miniboss';
    return 'wave';
}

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
    const kind = waveKind(w);
    if (kind === 'boss' || kind === 'duo') {
        // boss:true kept for the tickWave/onBossKilled contract
        // (boss waves advance on the boss die hook, not the
        // queue-empty check). Duo adds the second boss.
        return { wave: w, kind, boss: true, duo: kind === 'duo',
            miniboss: false, enemies: [] };
    }
    const pool = WAVE_ROSTER.filter(([, unlock]) => w >= unlock);
    const totalWeight = pool.reduce((s, [, , wt]) => s + wt, 0);
    // 3 + wave bodies, capped — escalation after the cap comes
    // from the unlock pool widening, not raw count (phone perf
    // + readability; provisional, flagged for Evan). Mini-boss
    // waves carry a small escort instead of a full wave (none
    // before wave 9, so the first two Bombardier fights teach
    // the mini-boss alone): 2 + 1 per 6 waves past 9, cap 4.
    const count = kind === 'miniboss'
        ? (w < 9 ? 0 : Math.min(4, 2 + Math.floor((w - 9) / 6)))
        : Math.min(3 + w, 14);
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
    if (kind === 'wave' && w >= 3 && enemies.length > 1
        && new Set(enemies).size === 1 && pool.length > 1) {
        enemies[enemies.length - 1] =
            pool.find(([key]) => key !== enemies[0])[0];
    }
    return { wave: w, kind, boss: false, duo: false,
        miniboss: kind === 'miniboss', enemies };
}
