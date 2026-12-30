// Level editor (#editor) — DOM/canvas, phone-first.
//
// Edits the same Tiled JSON the game consumes (public/assets/
// tilemap*.json): tile layers layer1/layer2 (decor), walls (collides),
// walls2 (lava), and an objects layer of spawn* markers. Paint/erase
// tiles, place objects from a palette, autosave to localStorage,
// export/import .json, load a shipped level as a starting point, and
// play-test in place: main.js boots Phaser lazily on first Play
// and hides this DOM; snap-back stops the scene and re-shows it, so
// map/camera/palette/undo state never leaves memory (no reload).
// The old ?scene=EditorLevel#editor-play route still works as a
// fallback. See src/scenes/EditorLevel.js.
//
// A DOM/canvas editor (not a Phaser scene) because the game doesn't
// boot at all on #editor — main.js checks the hash first — and canvas
// 2D with pointer events gives paint/pan/pinch directly with 44px
// touch targets around it. Editor zoom is a designed in-editor
// control; page pinch-zoom stays banned as everywhere else.
//
// Clearance overlay: the player's physics body is 40.25x87.5px
// (115x250 at scale 0.35) and the ground jump rises 144.5px. The
// standing rules: headroom >= body height + 1 tile above every
// floor/step, corridors >= body width + 1 tile, stair rise <= 2
// tiles, no route needing flap/wall-run unless optional. The overlay
// flags per-tile violations of the checkable parts (headroom, step
// rise, 1-tile shafts) live while editing.

import './editor.css';
import {
    computeClearance, extractRegion, pasteRegion, flipRegion,
    flipClipboard, normalizeRect, STAMPS, stampSpec, applyStamp,
    transformSpec, applyTemplateSpec, clipboardToSpec,
    moduleRotationBlock,
    sanitizeUserTemplate, parseUserTemplates,
    serializeUserTemplates, USER_TEMPLATE_CAPS,
    generateStarterBlueprint, computeDesignOverlay, analyzeGhost,
    WIRE_SOURCES, WIRE_TARGETS, STUDIO_RACE_BANNED, listWires,
    wireObjects, unwireObject, wireColor, parseEncounterWaves,
    isWireEnemyType, isWireBossType, WIRE_BOSS_TYPES,
    BIOMES, mapBiome, applyBiome,
    MODULE_KEYS, MODULE_CAPS, MODULE_BOSS_BEARING,
    autoTrimDecor, computeFlowStats,
} from './editorTools.js';

export { computeClearance };
import {
    publishMap, shareLink, savedPlayerName, editorPlaytestClear,
    deleteMap, mapDeleteToken,
    mapFingerprint, mapMode,
    TITLE_MAX, NAME_MAX,
} from './communityMaps.js';
import {
    telegraphPreviewFor, telegraphPhaseAt,
} from '../things/telegraphDefs.js';
import { COOP_EDITOR_TEMPLATES } from '../things/coopEncounters.js';

const TILE = 32;
const SHEET_COLS = 30;
const STONE_GID = 157; // walls brush used by the shipped World maps
const LAVA_GID = 329;  // walls2 brush used by tilemapFlow
const AUTOSAVE_KEY = 'conduit-editor-map';
// Must match PLAYMAP_KEY in src/scenes/EditorLevel.js (duplicated so
// the editor doesn't import the Phaser scene graph).
const PLAYMAP_KEY = 'conduit-editor-playmap';
// Must match PLAYSTART_KEY / GHOST_KEY in EditorLevel.js: where a
// cursor play-test starts, and the last test run's breadcrumb path
// (world-px points, null = teleport/death break) for the ghost
// overlay. localStorage so the ghost also survives the old
// reload route.
const PLAYSTART_KEY = 'conduit-editor-playstart';
const GHOST_KEY = 'conduit-editor-ghost';
// User templates (saved selections, local only, versioned +
// sanitized in editorTools.js) and the last play-test death
// spot ("resume where died" start option; written by
// EditorLevel.js on death, duplicated constant convention).
const USER_TEMPLATES_KEY = 'conduit-editor-user-templates';
const RESUME_KEY = 'conduit-editor-resume';
const TILE_LAYERS = ['layer1', 'walls', 'layer2', 'walls2']; // draw order
const SHIPPED_MAPS = [
    'tilemapHome', 'tilemap1', 'tilemap2', 'tilemap3', 'tilemap4',
    'tilemap5', 'tilemap6', 'tilemap7', 'tilemap8', 'tilemapYaya1',
    'tilemapFlow', 'tilemapWorld1', 'tilemapWorld2', 'tilemapWorld3', 'tilemapWorld4', 'tilemapWorld5', 'tilemapWorld6', 'tilemapWorld7', 'tilemapWorld8', 'tilemapWorld9', 'tilemapWorld10',
];

// Placeable objects: [spawn name, palette label, marker colour, tag,
// icon, hint]. Names are the SpawnManager dispatch names from the
// tilemaps. Every palette button shows icon + label (Evan couldn't
// tell which item was the fan); hint is the desktop tooltip.
const OBJECT_TYPES = [
    ['spawnPlayer', 'Spawn', '#4ade80', 'SP', '⚑', 'Player spawn point'],
    ['spawnCheckpoint', 'Checkpoint', '#22c55e', 'CP', '✓', 'Respawn checkpoint'],
    ['spawnFinishLine', 'Finish', '#ffffff', 'FI', '🏁', 'Finish line (race end)'],
    ['spawnBooster', 'Fan booster', '#38bdf8', 'FN', '🌀', 'Fan: pushes the player — aim it with the direction arrows after placing'],
    ['spawnPortal', 'Portal', '#818cf8', 'PO', '◎', 'Portal pair (auto-linked); direction = exit direction'],
    ['spawnLaser', 'Laser', '#ef4444', 'LZ', '⚡', 'Laser beam — aim with direction arrows'],
    ['spawnShard', 'Shard', '#67e8f9', 'SH', '◆', 'Cyan shard pickup'],
    ['spawnCoin', 'Coin', '#facc15', 'CO', '●', 'Coin pickup'],
    ['spawnCard', 'Card', '#fda4af', 'CA', '▭', 'Card pickup'],
    ['spawnDashBuff', 'Dash buff', '#fde68a', 'DA', '»', 'Dash buff pickup'],
    ['spawnDuck', 'Duck', '#fbbf24', 'DU', '🦆', 'Duck enemy'],
    ['spawnBat', 'Bat', '#a78bfa', 'BT', '🦇', 'Bat enemy'],
    ['spawnCharger', 'Charger', '#f97316', 'CH', '➤', 'Charger enemy'],
    ['spawnBomber', 'Bomber', '#e879f9', 'BM', '✸', 'Bomber enemy'],
    ['spawnTurret', 'Turret', '#94a3b8', 'TU', '⌖', 'Turret enemy'],
    ['spawnSpitter', 'Spitter', '#84cc16', 'ST', '•', 'Spitter enemy'],
    ['spawnSwarmer', 'Swarmer', '#f472b6', 'SW', '⁂', 'Swarmer enemy'],
    ['spawnSplitter', 'Splitter', '#e879f9', 'SL', '✂', 'Splitter enemy'],
    ['spawnHarrier', 'Harrier', '#38bdf8', 'HA', '🦅', 'Harrier enemy'],
    ['spawnAegis', 'Aegis', '#f472b6', 'AE', '🛡', 'Aegis enemy (frontal shield)'],
    ['spawnWisp', 'Wisp', '#a78bfa', 'WI', '👻', 'Wisp enemy (phases in/out)'],
    ['spawnNeedler', 'Needler', '#fb7185', 'NE', '⌁', 'Needler enemy (ranged only)'],
    ['spawnPercher', 'Percher', '#94a3b8', 'PE', '🗿', 'Percher enemy (statue gargoyle — telegraphed dive)'],
    ['spawnSerpent', 'Serpent', '#a3e635', 'SE', '🐍', 'Coil Serpent enemy (hooded — telegraphed arc lunge)'],
    ['spawnBellcrab', 'Bellcrab', '#facc15', 'BC', '🦀', 'Bellcrab enemy (bell shell — tolls floor shockwaves both ways; jump them)'],
    ['spawnStrider', 'Strider', '#e2e8f0', 'SR', '🔭', 'Astrolabe Strider enemy (tripod star-globe — marks a column, drops a star shard; sidestep)'],
    ['spawnSpool', 'Spool', '#f472b6', 'SO', '🧶', 'Spool enemy (thread ball — dashed thread line snaps; step off the line)'],
    ['spawnCinder', 'Cinder', '#fb923c', 'CI', '🔥', 'Cinder enemy (kiln imp — dashed ring ignites; step inside or outside it)'],
    ['spawnTick', 'Tick', '#38bdf8', 'TK', '⏱', 'Tick enemy (metronome imp — dashed wedge snaps in front of it; step behind it)'],
    ['spawnGloam', 'Gloam', '#a5b4fc', 'GL', '🌑', 'Gloam enemy (shadow ray — dashed shadow lane snaps on the floor; jump it)'],
    ['spawnClapper', 'Clapper', '#f59e0b', 'CL', '🔔', 'Clapper enemy (bell imp — dashed arc band snaps in front of it; step behind, inside or outside it)'],
    ['spawnMirrorling', 'Mirrorling', '#e879f9', 'MI', '🪞', 'Mirrorling enemy (mirror imp — dashed column strikes your spot, then its mirror image; leave both)'],
    ['spawnLatch', 'Latch', '#fb7185', 'LA', '🔒', 'Latch enemy (padlock imp — dashed head-height bar snaps; jump over it or step beyond its ends)'],
    ['spawnKite', 'Kite', '#38bdf8', 'KI', '🪁', 'Kite enemy (paper kite — dashed cross locks on your spot; step diagonally out)'],
    ['spawnAnvil', 'Anvil', '#94a3b8', 'AN', '⚒', 'Anvil elite (iron anvil — huge dashed drop square in front; step behind it)'],
    ['spawnMetronome', 'Metronome', '#a78bfa', 'ME', '🎼', 'Metronome enemy (tick-tock imp — dashed column alternates sides; hold the centre)'],
    ['spawnPrism', 'Prism', '#f0abfc', 'PR', '🔺', 'Prism enemy (crystal shard — dashed head-height beam; jump over it or stand behind)'],
    ['spawnUrchin', 'Urchin', '#2dd4bf', 'UR', '🦔', 'Urchin enemy (spiny imp — dashed spike beds both sides; hug the centre or stay beyond)'],
    ['spawnGimbal', 'Gimbal', '#facc15', 'GI', '◎', 'Gimbal enemy (gyro rings — dashed corner brackets lock around you; hold the centre)'],
    ['spawnPlumb', 'Plumb', '#e2e8f0', 'PL', '▼', 'Plumb enemy (plumb bob — dashed column hangs overhead; stay grounded)'],
    ['spawnTrestle', 'Trestle', '#fb923c', 'TR', '🪜', 'Trestle elite (A-frame — dashed legs + top bar; hug the centre grounded)'],
    ['spawnAbacus', 'Abacus', '#4ade80', 'AB', '🧮', 'Abacus enemy (counting frame — three dashed bead columns ahead; stay behind or thread gaps)'],
    ['spawnPennant', 'Pennant', '#f472b6', 'PN', '🚩', 'Pennant enemy (signal flag — dashed streamer bar overhead; stay grounded)'],
    ['spawnSluice', 'Sluice', '#60a5fa', 'SX', '🚪', 'Sluice enemy (gate frame — dashed posts + lintel ahead; stand in the doorway)'],
    ['spawnTrowel', 'Trowel', '#84cc16', 'TW', '🧱', 'Trowel enemy (mason blade — dashed blade at your feet, handle centre; jump off-centre)'],
    ['spawnKiln', 'Kiln', '#ef4444', 'KN', '🔥', 'Kiln elite (brick kiln — three dashed shelf bars ahead; stay behind or beyond)'],
    ['spawnBellows', 'Bellows', '#fb7185', 'BE', '💨', 'Bellows enemy (stepped gust cone ahead; stay behind or beyond)'],
    ['spawnQuill', 'Quill', '#e7e5e4', 'QU', '🪶', 'Quill enemy (thin dart line at chest height; stay grounded or jump)'],
    ['spawnCistern', 'Cistern', '#2dd4bf', 'CT', '🛢️', 'Cistern elite (three rain columns ahead; thread gaps or stay behind)'],
    ['spawnMoth', 'Lantern Moth', '#fbbf24', 'MO', '🦋', 'Lantern Moth enemy (wing bars above and below; hold the middle)'],
    ['spawnFunnel', 'Funnel', '#38bdf8', 'FU', '🌪', 'Funnel enemy (stepped down-draft ahead; stay behind or beyond)'],
    ['spawnSickle', 'Sickle', '#a3e635', 'SK2', '🌾', 'Sickle enemy (low blade + high handle ahead; jump between)'],
    ['spawnBeacon', 'Beacon', '#f472b6', 'BK', '🗼', 'Beacon enemy (cross of light on you; step diagonally out)'],
    ['spawnCart', 'Cart', '#fb923c', 'CT2', '🛒', 'Cart elite (rolling wall ahead; jump it or stay behind)'],
    ['spawnSunman', 'Sunman', '#fde047', 'SU', '☀', 'Sunman enemy (homing sun sprite)'],
    ['spawnBoss', 'Boss', '#ef4444', 'B1', '👑', 'Flowline boss'],
    ['spawnBoss2', 'Warden', '#ef4444', 'B2', '🤖', 'Iron Warden boss'],
    ['spawnMiniboss', 'Bombardier', '#f97316', 'MB', '✈', 'Bombardier miniboss'],
    ['spawnBoss3', 'Sentinel', '#ef4444', 'B3', '🕰', 'Sentinel boss'],
    ['spawnBoss4', 'Architect', '#2dd4bf', 'B4', '🏛', 'Architect boss — floats, builds climbable pylons'],
    ['spawnBoss5', 'Choreographer', '#c084fc', 'B5', '🎼', 'Choreographer boss — sliding walls: jump cyan, stay low under pink'],
    ['spawnBoss6', 'Ritualist', '#f59e0b', 'B6', '🕯', 'Ritualist boss — trip 4 nodes in order to drop its shield; jump the shockwaves'],
    ['spawnBoss7', 'Duelist', '#ef4444', 'B7', '⚔', 'Duelist boss — survive the whole sword string, then punish'],
    ['spawnBoss8', 'Rememberer', '#38bdf8', 'B8', '👁', 'Rememberer boss — echo orbs burst where you stood; keep moving'],
    ['spawnBoss9', 'Sniper', '#f87171', 'SN', '🎯', 'Sniper boss — laser curtains: cyan gap stay down, orange gap jump; hit it on the reload'],
    ['spawnBoss10', 'Flip', '#a3e635', 'FL', '🔃', 'Flip boss — the room turns over (ledges + lava mirror); hit it when dizzy'],
    ['spawnBoss11', 'Conductor', '#818cf8', 'SC', '🐝', 'Swarm Conductor boss — summons mobs; kill them to expose it'],
    ['spawnBoss12', 'Decoy', '#e879f9', 'DC', '🎭', 'Decoy boss — every figure is real; hit any'],
    ['spawnBoss13', 'Reshuffler', '#2dd4bf', 'RS', '🧱', 'Reshuffler boss — stand on the pad to link; the route rebuilds'],
    ['spawnBoss14', 'Counterweight', '#a78bfa', 'CW', '⚖', 'Counterweight boss — swing bands by height tier; hit it when stuck'],
    ['spawnBoss15', 'Floodwarden', '#fb923c', 'FW', '🌊', 'Floodwarden boss — tide rises to the line; climb above it, hit the open core'],
    ['spawnBoss16', 'Bellwright', '#facc15', 'BW', '🔔', 'Bellwright boss — resonance columns: stand between them, hit the open core'],
    ['spawnBoss17', 'Orrery', '#e2e8f0', 'OR', '🪐', 'Orrery boss — moons sweep a telegraphed orbit; hit the eclipse core'],
    ['spawnBoss18', 'Loomweaver', '#f472b6', 'LW', '🧵', 'Loomweaver boss — warp threads snap wall to wall; hit the shuttle core'],
    ['spawnBoss19', 'Glasswright', '#34d399', 'GW', '🫙', 'Glasswright boss — ring bands ignite around the arena; stand inside or outside, hit the kiln core'],
    ['spawnBoss20', 'Clockwright', '#38bdf8', 'CK', '🕰', 'Clockwright boss — one hand sweeps the room; do not be where it points, hit it wound down'],
    ['spawnBoss21', 'Lamplighter', '#fde68a', 'LL', '🗼', 'Lamplighter boss — get in the pool of light before the dark flashes, hit the open lens'],
    ['spawnBoss22', 'Tollkeeper', '#d97706', 'TO', '🔔', 'Tollkeeper boss — arc bands toll with a moving gap; stand in the gap, hit the bell core'],
    ['spawnBoss23', 'Mirrorwright', '#e879f9', 'MW', '🪞', 'Mirrorwright boss — diagonal slash, then its mirrored echo; hit the mirror core'],
    ['spawnBoss24', 'Gatewright', '#fb7185', 'GA', '🚪', 'Gatewright boss — gate bands with a moving opening; stand in the opening, hit the raised gate core'],
    ['spawnBoss25', 'Checkerboard King', '#f8fafc', 'CK2', '♟', 'Checkerboard King boss — checkerboard flips — stand on the safe colour, hit the crown core'],
    ['spawnBoss26', 'Moonkeeper', '#c7d2fe', 'MK', '🌙', 'Moonkeeper boss — crescent sweeps its lane — dodge the arc, hit the eclipse core'],
    ['spawnBoss27', 'Carouselle', '#2dd4bf', 'CR', '🎠', 'Carouselle boss — rotating ring with a gap — ride the gap, hit the calliope core'],
    ['spawnBoss28', 'Furnace Heart', '#f97316', 'FH', '🔥', 'Furnace Heart boss — vent columns + ember rings — stand clear, hit the heart when it vents'],
    ['spawnBoss29', 'Starweaver', '#fde68a', 'SV', '✨', 'Starweaver boss — constellation lines ignite — stand off every line, hit the star core'],
    ['spawnBoss30', 'Examiner', '#a78bfa', 'EX', '🎓', 'Examiner boss — answer the prompt — stand in the matching symbol zone, hit the seal core'],
    ['spawnBoss31', 'Cartographer', '#2dd4bf', 'CG', '🧭', 'Cartographer boss — meridian columns ignite — stand in the safe column, hit the compass core'],
    ['spawnBoss32', 'Archivist', '#f59e0b', 'AR', '📚', 'Archivist boss — shelf bands by height tier — jump low, stay under high, hit the stack core'],
    ['spawnBoss33', 'Prismarch', '#e879f9', 'PM', '🔮', 'Prismarch boss — diamond blast zones — stand in the gaps, hit the prism core'],
    ['spawnBoss34', 'Harrow', '#a3e635', 'HR', '🚜', 'Harrow boss — diagonal furrows plough the field — stand between them, hit the ploughshare core'],
    ['spawnBoss35', 'Sievewright', '#818cf8', 'SI', '⛏', 'Sievewright boss — lattice mesh ignites — stay in a cell grounded, hit the sieve core'],
    ['spawnBoss36', 'Anchorwright', '#38bdf8', 'AW', '⚓', 'Anchorwright boss — anchor discs bloom low/high — centre when low, grounded when high, hit the anchor core'],
    ['spawnBoss37', 'Turnstile', '#f97316', 'TS', '🎡', 'Turnstile boss — corner blocks ignite — stand in the safe cross lane, hit the gate core'],
    ['spawnBoss38', 'Combwright', '#22d3ee', 'CB', '🪮', 'Combwright boss — comb teeth drop long/short — stand under a short tooth, hit the comb core'],
    ['spawnBoss39', 'Aureole', '#fde047', 'AU', '😇', 'Aureole boss — halo ring ignites — stand inside or outside it, hit the halo core'],
    ['spawnBoss40', 'Sundial', '#f59e0b', 'SD', '☀️', 'Sundial boss — shadow bars sweep; stand between shadows, hit the dial core'],
    ['spawnBoss41', 'Tidegate', '#38bdf8', 'TG', '🌊', 'Tidegate boss — tide bands close; stand in the green stratum, hit the gate core'],
    ['spawnBoss42', 'Foundry', '#ef4444', 'FD', '🏭', 'Foundry boss — crucible pools and pour streams; stand between pools, hit the furnace core'],
    ['spawnBoss43', 'Meridian', '#818cf8', 'MD', '🧭', 'Meridian boss — walls close; stand in the green gap, hit the meridian core'],
    ['spawnBoss44', 'Greenhouse', '#4ade80', 'GH', '🌿', 'Greenhouse boss — vine columns fall; stand between vines, hit the glass core'],
    ['spawnBoss45', 'Observatory', '#e879f9', 'OB', '🔭', 'Observatory boss — star steps descend; hold the floor pocket, hit the dome core'],
    ['spawnSourceBlock', 'Source block', '#cbd5e1', 'SB', '▦', 'Source block'],
    ['spawnSwitch', 'Switch', '#facc15', 'LV', '🕹', 'Lever switch — link id matches its door; duration>0 = timed'],
    ['spawnPressurePlate', 'Pressure plate', '#fb923c', 'PP', '▬', 'Plate: on while stood on — link id matches its door'],
    ['spawnDoor', 'Door', '#94a3b8', 'DR', '🚪', 'Gate: opens for its link id (or key id) — place on bottom tile'],
    ['spawnMovingPlatform', 'Moving platform', '#38bdf8', 'MP', '🛗', 'Platform travelling dx,dy tiles — place at start, top edge'],
    ['spawnKey', 'Key', '#fde68a', 'KY', '🗝', 'Key pickup — id matches a locked door'],
    ['spawnSpikes', 'Spikes', '#f87171', 'SK', '▲', 'Spike hazard — damages on touch'],
    ['spawnCrumbleFloor', 'Crumble floor', '#f59e0b', 'CF', '▭', 'Timed floor — falls after you stand on it, then reforms'],
    ['spawnSpawner', 'Spawner', '#4ade80', 'EM', '▣', 'Enemy spawner — wire a switch/plate/ambush/encounter to it (Wire tool); emits on the rising edge'],
    ['spawnAmbushTrigger', 'Ambush trigger', '#f472b6', 'AM', '◎', 'Clear-the-zone trigger — drives its wire ON when every enemy inside its zone is dead'],
    ['spawnEncounterZone', 'Encounter zone', '#f59e0b', 'EZ', '⚔', 'Lockable arena — entering locks the gates, waves spawn in order, clearing unlocks (and drives its wire)'],
    ['spawnCoopModule', 'Encounter module', '#67e8f9', 'CM', '🤝', 'Co-op/boss module — Twin Bells, Crossfire Plates, Lantern Escort, Divided Choir, Torch Relay, Ward Siege, Mirror Hunt, Signal Plates, Vault Relay, Seesaw Plates, Ember Relay, Beacon Plates, Shadow Relay or a boss fight; entering starts it (solo-scaled alone, split roles with a partner), clearing unlocks and drives its wire'],
    ['spawnText', 'Sign text', '#e2e8f0', 'TX', 'T', 'Text sign'],
];
const OBJECT_STYLE = Object.fromEntries(
    OBJECT_TYPES.map(([name, , color, tag]) => [name, { color, tag }]));
const OBJECT_LABEL = Object.fromEntries(
    OBJECT_TYPES.map(([name, label]) => [name, label]));
// Palette categories: at 360px the old single Place strip was
// 2299px wide with puzzle pieces ~2000px to the right. Tabs keep
// every category one tap away and the row wraps instead of
// scrolling sideways.
const OBJECT_CATEGORIES = [
    ['Basics', ['spawnPlayer', 'spawnCheckpoint', 'spawnFinishLine',
        'spawnShard', 'spawnCoin', 'spawnCard', 'spawnDashBuff',
        'spawnSourceBlock', 'spawnText']],
    ['Traversal', ['spawnBooster', 'spawnPortal', 'spawnLaser',
        'spawnMovingPlatform']],
    ['Puzzle', ['spawnSwitch', 'spawnPressurePlate', 'spawnDoor',
        'spawnKey', 'spawnSpikes', 'spawnCrumbleFloor',
        'spawnSpawner', 'spawnAmbushTrigger', 'spawnEncounterZone',
        'spawnCoopModule']],
    ['Enemies', ['spawnDuck', 'spawnBat', 'spawnCharger', 'spawnBomber',
        'spawnTurret', 'spawnSpitter', 'spawnSwarmer', 'spawnSplitter',
        'spawnHarrier', 'spawnAegis', 'spawnWisp', 'spawnNeedler', 'spawnPercher', 'spawnSerpent', 'spawnBellcrab', 'spawnStrider', 'spawnSpool', 'spawnCinder', 'spawnTick', 'spawnGloam', 'spawnClapper', 'spawnMirrorling', 'spawnLatch', 'spawnKite', 'spawnAnvil', 'spawnMetronome', 'spawnPrism', 'spawnUrchin', 'spawnGimbal', 'spawnPlumb', 'spawnTrestle', 'spawnAbacus', 'spawnPennant', 'spawnSluice', 'spawnTrowel', 'spawnKiln', 'spawnBellows', 'spawnQuill', 'spawnCistern', 'spawnMoth', 'spawnFunnel', 'spawnSickle', 'spawnBeacon', 'spawnCart', 'spawnSunman']],
    ['Bosses', ['spawnBoss', 'spawnBoss2', 'spawnMiniboss', 'spawnBoss3', 'spawnBoss4',
        'spawnBoss5', 'spawnBoss6', 'spawnBoss7', 'spawnBoss8',
        'spawnBoss9', 'spawnBoss10', 'spawnBoss11', 'spawnBoss12', 'spawnBoss13', 'spawnBoss14', 'spawnBoss15', 'spawnBoss16', 'spawnBoss17', 'spawnBoss18', 'spawnBoss19', 'spawnBoss20', 'spawnBoss21', 'spawnBoss22', 'spawnBoss23', 'spawnBoss24', 'spawnBoss25', 'spawnBoss26', 'spawnBoss27', 'spawnBoss28', 'spawnBoss29', 'spawnBoss30', 'spawnBoss31', 'spawnBoss32', 'spawnBoss33', 'spawnBoss34', 'spawnBoss35', 'spawnBoss36', 'spawnBoss37', 'spawnBoss38', 'spawnBoss39', 'spawnBoss40', 'spawnBoss41', 'spawnBoss42', 'spawnBoss43', 'spawnBoss44', 'spawnBoss45']],
];

// Race mode (map property mode='race'): no enemies/bosses — the
// palette tabs hide and publish lints. Mirror of ENEMY_SPAWN_NAMES
// in server/mapValidation.js (keep in sync). Every name here is
// placeable from the Enemies/Bosses palette tabs — audited against
// the SPAWN_ALLOWLIST registry by tools/test_editor.mjs.
const ENEMY_SPAWN_NAMES = new Set([
    'spawnDuck', 'spawnBat', 'spawnCharger', 'spawnBomber',
    'spawnTurret', 'spawnSpitter', 'spawnSwarmer', 'spawnSplitter',
    'spawnHarrier', 'spawnAegis', 'spawnWisp', 'spawnNeedler', 'spawnPercher', 'spawnSerpent', 'spawnBellcrab', 'spawnStrider', 'spawnSpool', 'spawnCinder',
    'spawnTick', 'spawnGloam', 'spawnClapper', 'spawnMirrorling', 'spawnLatch',
    'spawnKite', 'spawnAnvil', 'spawnMetronome', 'spawnPrism', 'spawnUrchin',
    'spawnGimbal', 'spawnPlumb', 'spawnTrestle', 'spawnAbacus',
    'spawnPennant', 'spawnSluice', 'spawnTrowel', 'spawnKiln', 'spawnBellows', 'spawnQuill', 'spawnCistern', 'spawnMoth', 'spawnFunnel', 'spawnSickle', 'spawnBeacon', 'spawnCart',
    'spawnSunman', 'spawnMiniboss',
    'spawnBoss', 'spawnBoss2', 'spawnBoss3', 'spawnBoss4', 'spawnBoss5',
    'spawnBoss6', 'spawnBoss7', 'spawnBoss8', 'spawnBoss9', 'spawnBoss10',
    'spawnBoss11', 'spawnBoss12', 'spawnBoss13', 'spawnBoss14', 'spawnBoss15', 'spawnBoss16', 'spawnBoss17', 'spawnBoss18', 'spawnBoss19', 'spawnBoss20', 'spawnBoss21', 'spawnBoss22', 'spawnBoss23', 'spawnBoss24', 'spawnBoss25', 'spawnBoss26', 'spawnBoss27', 'spawnBoss28', 'spawnBoss29', 'spawnBoss30', 'spawnBoss31', 'spawnBoss32', 'spawnBoss33', 'spawnBoss34', 'spawnBoss35', 'spawnBoss36', 'spawnBoss37', 'spawnBoss38', 'spawnBoss39', 'spawnBoss40', 'spawnBoss41', 'spawnBoss42', 'spawnBoss43', 'spawnBoss44', 'spawnBoss45',
]);

// Studio pieces that spawn/track enemies are race-banned too
// (STUDIO_RACE_BANNED in editorTools.js; mirrors in _basegame.js
// and server/mapValidation.js).
const RACE_BANNED_NAMES = new Set([
    ...ENEMY_SPAWN_NAMES, ...STUDIO_RACE_BANNED,
]);

// Set the Tiled mode property, preserving other map properties.
// Adventure is the absent default, so it removes the property.
function setMapMode(map, mode) {
    const props = (Array.isArray(map.properties) ? map.properties : [])
        .filter((p) => p?.name !== 'mode');
    if (mode !== 'adventure') {
        props.push({ name: 'mode', type: 'string', value: mode });
    }
    if (props.length) map.properties = props;
    else delete map.properties;
}

function raceEnemyCount(map) {
    const objs = map.layers.find((l) => l.name === 'objects')?.objects ?? [];
    return objs.filter((o) => RACE_BANNED_NAMES.has(o.name)).length;
}

// Directional objects store aim in the Tiled `rotation` field,
// exactly as the game reads it:
// - Booster (booster.js): boost = (sin rot, -cos rot), so
//   rotation 0 pushes up, 90 right, 180 down, 270 left.
// - Laser (laserSprite.js): beam extends along +x rotated by
//   rotation, so -90 fires up, 0 right, 90 down, 180 left.
// - Portal (portal.js): exit velocity angle = rotation - 90deg.
// dirAngle() returns the on-map arrow direction (screen radians,
// 0 = right, positive clockwise) for a given rotation.
const DIRECTIONAL = {
    spawnBooster: { offset: -90 },
    spawnLaser: { offset: 0 },
    spawnPortal: { offset: -90 },
};
const isDirectional = (name) => name in DIRECTIONAL;
function dirAngleRad(obj) {
    const deg = (obj.rotation || 0) + DIRECTIONAL[obj.name].offset;
    return deg * Math.PI / 180;
}
function rotationForDir(name, dirDeg) {
    // dirDeg: arrow direction, 0 = right, clockwise positive.
    let rot = dirDeg - DIRECTIONAL[name].offset;
    rot = ((rot % 360) + 360) % 360;
    return rot > 180 ? rot - 360 : rot;
}
const DIR_NAMES = ['right', 'down-right', 'down', 'down-left',
    'left', 'up-left', 'up', 'up-right'];
function dirName(obj) {
    const deg = ((dirAngleRad(obj) * 180 / Math.PI) % 360 + 360) % 360;
    return DIR_NAMES[Math.round(deg / 45) % 8];
}

// ---------- map shape helpers ----------

function blankLayer(id, name, width, height) {
    return {
        data: new Array(width * height).fill(0),
        height, id, name, opacity: 1, type: 'tilelayer',
        visible: true, width, x: 0, y: 0,
    };
}

function blankMap(width = 100, height = 60) {
    const map = {
        compressionlevel: -1, height, infinite: false, nextlayerid: 6,
        nextobjectid: 2, orientation: 'orthogonal',
        renderorder: 'right-down', tiledversion: '1.10.2',
        tileheight: TILE, tilewidth: TILE, type: 'map',
        version: '1.10', width,
        layers: [
            blankLayer(1, 'layer1', width, height),
            blankLayer(2, 'layer2', width, height),
            {
                draworder: 'topdown', id: 3, name: 'objects', opacity: 1,
                type: 'objectgroup', visible: true, x: 0, y: 0,
                objects: [],
            },
            blankLayer(4, 'walls', width, height),
            blankLayer(5, 'walls2', width, height),
        ],
        tilesets: [{
            columns: SHEET_COLS, firstgid: 1, image: 'tilesheet.png',
            imageheight: 960, imagewidth: 960, margin: 0,
            name: 'tilesheet', spacing: 0, tilecount: 900,
            tileheight: TILE, tilewidth: TILE,
        }],
    };
    // A floor and a spawn, so a new map is playable immediately.
    const walls = map.layers.find((l) => l.name === 'walls').data;
    for (let x = 0; x < width; x++) walls[(height - 2) * width + x] = STONE_GID;
    map.layers.find((l) => l.name === 'objects').objects.push({
        height: TILE, id: 1, name: 'spawnPlayer', rotation: 0, type: '',
        visible: true, width: TILE, x: 3 * TILE, y: (height - 3) * TILE,
    });
    return map;
}

// Make any Tiled JSON safe to edit: the five layers the game reads
// must exist with correctly-sized data; anything else (extra layers,
// properties) is preserved untouched for export.
function normalizeMap(map) {
    if (!map || !Array.isArray(map.layers)
        || !Number.isFinite(map.width) || !Number.isFinite(map.height)) {
        throw new Error('not a Tiled map (missing layers/width/height)');
    }
    // Same 10-400 limit New uses, whole numbers only: an oversized
    // import (6000x6000) froze the tab building layer data and then
    // failed autosave. Reject before allocating anything.
    if (!Number.isInteger(map.width) || !Number.isInteger(map.height)
        || map.width < 10 || map.width > 400
        || map.height < 10 || map.height > 400) {
        throw new Error(
            `map size ${map.width}x${map.height} out of range (10-400 tiles, whole numbers)`);
    }
    const { width, height } = map;
    let nextLayerId = Math.max(0, ...map.layers.map((l) => l.id || 0)) + 1;
    for (const name of TILE_LAYERS) {
        let layer = map.layers.find((l) => l.name === name && l.type === 'tilelayer');
        if (!layer) {
            layer = blankLayer(nextLayerId++, name, width, height);
            map.layers.push(layer);
        }
        const data = Array.isArray(layer.data) ? layer.data : [];
        // >>> 0, not | 0: Tiled flip flags live in the top
        // bits (0x80000000/0x40000000), so a flipped gid is
        // > 2^31 and | 0 turned it negative on load/import,
        // losing the tile (render + export).
        layer.data = Array.from({ length: width * height },
            (_, i) => data[i] >>> 0);
        layer.width = width;
        layer.height = height;
    }
    let objects = map.layers.find((l) => l.name === 'objects' && l.type === 'objectgroup');
    if (!objects) {
        objects = {
            draworder: 'topdown', id: nextLayerId++, name: 'objects',
            opacity: 1, type: 'objectgroup', visible: true, x: 0, y: 0,
            objects: [],
        };
        map.layers.push(objects);
    }
    if (!Array.isArray(objects.objects)) objects.objects = [];
    // Drop objects with non-numeric positions — they'd spawn at NaN
    // and break rendering/hit-testing in the editor and the game.
    objects.objects = objects.objects.filter(
        (o) => o && Number.isFinite(o.x) && Number.isFinite(o.y));
    map.nextlayerid = nextLayerId;
    map.nextobjectid = Math.max(map.nextobjectid || 1,
        ...objects.objects.map((o) => (o.id || 0) + 1));
    if (!Array.isArray(map.tilesets) || !map.tilesets.length) {
        map.tilesets = blankMap(1, 1).tilesets;
    }
    map.tilewidth = TILE;
    map.tileheight = TILE;
    return map;
}

// Clearance overlay computation lives in editorTools.js
// (computeClearance, re-exported above) so node tests can drive
// it without the DOM editor.

// ---------- inline validation ----------

// Fast, non-blocking lint surfaced in the palette while editing.
// Errors would break play/publish; warnings are playable but
// probably not intended. Mirrors the server rules that matter
// here (race enemy ban incl. Floodwarden, size/object caps) plus
// spawn/finish sanity and link pairing. Pure: map + clearance in,
// [{level, msg}] out. User text never enters messages unescaped —
// names come from the fixed palette/allowlist vocabulary, and the
// one free-form value (an unknown imported object name) is
// truncated and rendered via textContent by the caller.
export function validateEditorMap(map, clearance = new Map()) {
    const issues = [];
    const err = (msg) => issues.push({ level: 'error', msg });
    const warn = (msg) => issues.push({ level: 'warn', msg });
    const objs = map.layers.find((l) => l.name === 'objects')?.objects ?? [];
    const byName = (n) => objs.filter((o) => o.name === n);
    const spawns = byName('spawnPlayer');
    const finishes = byName('spawnFinishLine');
    if (!spawns.length) err('No spawn placed');
    if (spawns.length > 1) err(`${spawns.length} spawns placed (only one is used)`);
    if (!finishes.length) warn('No finish line (needed to publish)');
    if (finishes.length > 1) warn(`${finishes.length} finish lines placed`);

    const data = (name) => map.layers.find((l) => l.name === name)?.data ?? [];
    const walls = data('walls');
    const walls2 = data('walls2');
    const tileAt = (arr, o) => {
        const tx = Math.floor(o.x / TILE);
        const ty = Math.floor(o.y / TILE);
        return tx >= 0 && ty >= 0 && tx < map.width && ty < map.height
            ? arr[ty * map.width + tx] : 0;
    };
    for (const o of spawns) {
        if (tileAt(walls, o)) err('Spawn is inside a wall');
        if (tileAt(walls2, o)) err('Spawn is inside lava');
    }
    for (const o of finishes) {
        if (tileAt(walls, o)) warn('Finish is inside a wall');
        if (tileAt(walls2, o)) warn('Finish is inside lava');
    }
    const oob = objs.filter((o) => o.x < 0 || o.y < 0
        || o.x > map.width * TILE || o.y > map.height * TILE);
    if (oob.length) warn(`${oob.length} object${oob.length === 1 ? '' : 's'} outside the map`);

    const known = new Set(OBJECT_TYPES.map(([n]) => n));
    const unknown = [...new Set(objs.map((o) => o.name)
        .filter((n) => !known.has(n)))];
    for (const n of unknown.slice(0, 3)) {
        warn(`Unknown object "${String(n).slice(0, 32)}" (ignored in game)`);
    }

    const mode = mapMode(map);
    if (mode === 'race') {
        const bad = objs.filter((o) => RACE_BANNED_NAMES.has(o.name));
        if (bad.length) {
            const names = [...new Set(bad.map((o) =>
                OBJECT_LABEL[o.name] || o.name))];
            err(`Race map: ${bad.length} enemy/boss object`
                + `${bad.length === 1 ? '' : 's'} (${names.slice(0, 4).join(', ')}`
                + `${names.length > 4 ? ', …' : ''}) — remove to publish`);
        }
    }

    // Portal pairing: consecutive placements link 1<->2, 3<->4, ...
    const portals = byName('spawnPortal');
    if (portals.length % 2 === 1) {
        warn(`${portals.length} portals (odd — one has no pair)`);
    }
    // Link pairing for wire sources/targets + key doors. Sources:
    // switch/plate/ambush/encounter; targets: door/spawner and
    // wired spikes/laser.
    const prop = (o, n) => (o.properties || []).find((p) => p.name === n)?.value;
    const triggers = new Set(objs
        .filter((o) => WIRE_SOURCES.has(o.name))
        .map((o) => prop(o, 'link')).filter(Boolean));
    const targetLinks = new Set(objs
        .filter((o) => WIRE_TARGETS.has(o.name))
        .map((o) => prop(o, 'link')).filter(Boolean));
    const keyLinks = new Set(byName('spawnKey')
        .map((o) => prop(o, 'link')).filter(Boolean));
    for (const o of byName('spawnDoor')) {
        const link = prop(o, 'link');
        if (!prop(o, 'key') && link && !triggers.has(link)) {
            warn(`Door "${link}" has no switch/plate/ambush/encounter`);
        }
        if (!prop(o, 'key') && !link) {
            warn('Door has no wire and no key (defaults to link "a")');
        }
    }
    for (const link of triggers) {
        if (!targetLinks.has(link)) {
            warn(`Wire "${link}" drives nothing (wire it to a door/spawner/hazard)`);
        }
    }
    for (const o of byName('spawnSpawner')) {
        const link = prop(o, 'link');
        if (!link || !triggers.has(link)) {
            warn(`Spawner "${link || '?'}" has no wire source (never fires)`);
        }
        const enemy = prop(o, 'enemy') || 'duck';
        if (!isWireEnemyType(enemy) && !isWireBossType(enemy)) {
            warn(`Spawner enemy "${String(enemy).slice(0, 24)}" is not a known type`);
        }
    }
    for (const o of objs.filter((q) =>
        (q.name === 'spawnSpikes' || q.name === 'spawnLaser')
        && prop(q, 'link'))) {
        const link = prop(o, 'link');
        const invert = prop(o, 'invert') === true
            || prop(o, 'invert') === 'true' || prop(o, 'invert') === 1;
        if (!triggers.has(link) && !invert) {
            warn(`${OBJECT_LABEL[o.name]} wire "${link}" has no source (never live)`);
        }
    }
    // Ambush zones need placed enemies inside or they never fire.
    for (const o of byName('spawnAmbushTrigger')) {
        const w = (Number(prop(o, 'width')) || 12) * TILE;
        const h = (Number(prop(o, 'height')) || 8) * TILE;
        const inside = objs.filter((q) => ENEMY_SPAWN_NAMES.has(q.name)
            && Math.abs(q.x - o.x) < w / 2 && Math.abs(q.y - o.y) < h / 2);
        if (!inside.length) {
            warn(`Ambush trigger "${prop(o, 'link') || '?'}" has no enemies inside its zone`);
        }
    }
    for (const o of byName('spawnEncounterZone')) {
        const parsed = parseEncounterWaves(prop(o, 'waves'));
        if (parsed.error) warn(`Encounter zone waves: ${parsed.error}`);
        const hTiles = Number(prop(o, 'height')) || 10;
        if (hTiles < 8) {
            warn('Encounter zone is short — the player may flap over the locked gates');
        }
    }
    const modules = byName('spawnCoopModule');
    if (modules.length > MODULE_CAPS.modules) {
        warn(`${modules.length} encounter modules exceeds publish `
            + `cap (${MODULE_CAPS.modules})`);
    }
    const bossBearing = modules.filter((o) =>
        MODULE_BOSS_BEARING.has(prop(o, 'module'))).length;
    if (bossBearing > MODULE_CAPS.bossBearing) {
        warn(`${bossBearing} boss-bearing modules exceeds publish `
            + `cap (${MODULE_CAPS.bossBearing})`);
    }
    for (const o of modules) {
        const moduleKey = prop(o, 'module');
        if (!MODULE_KEYS.includes(moduleKey)) {
            warn(`Encounter module "${String(moduleKey ?? '?').slice(0, 24)}" `
                + 'is not a known module (inert in game)');
        }
        if (moduleKey === 'boss' && prop(o, 'boss')
            && !isWireBossType(prop(o, 'boss'))) {
            warn(`Module boss "${String(prop(o, 'boss')).slice(0, 24)}" `
                + 'is not a known boss type');
        }
        const wTiles = Number(prop(o, 'width')) || 28;
        const hTiles = Number(prop(o, 'height')) || 12;
        if (wTiles < 12 || wTiles > 40 || hTiles < 6 || hTiles > 20) {
            warn('Encounter module size must be 12-40 x 6-20 tiles '
                + 'to publish');
        } else if (hTiles < 8) {
            warn('Encounter module is short — the player may flap '
                + 'over the locked gates');
        }
    }
    const biomeProp = (Array.isArray(map.properties) ? map.properties : [])
        .find((pr) => pr?.name === 'biome');
    if (biomeProp && !BIOMES[biomeProp.value]) {
        warn(`Unknown biome "${String(biomeProp.value).slice(0, 24)}"`);
    }
    for (const o of byName('spawnDoor')) {
        const key = prop(o, 'key');
        if (key && !keyLinks.has(key)) warn(`Locked door needs key "${key}" (none placed)`);
    }
    const cpIndex = byName('spawnCheckpoint').map((o) => prop(o, 'index'));
    if (new Set(cpIndex).size !== cpIndex.length) {
        warn('Duplicate checkpoint index');
    }
    const shardIds = byName('spawnShard').map((o) => prop(o, 'id')).filter(Boolean);
    if (new Set(shardIds).size !== shardIds.length) {
        warn('Duplicate shard id');
    }

    // Server publish caps (server/mapValidation.js): editing a
    // bigger map is fine, publishing it is not — say so early.
    if (map.width > 200 || map.height > 400 || map.width * map.height > 80000) {
        warn(`Map ${map.width}×${map.height} exceeds publish size cap (200×400)`);
    }
    if (objs.length > 2000) warn(`${objs.length} objects exceeds publish cap (2000)`);

    if (clearance.size) {
        const kinds = {};
        for (const kind of clearance.values()) kinds[kind] = (kinds[kind] || 0) + 1;
        const parts = Object.entries(kinds)
            .map(([k, n]) => `${n} ${k}`).join(', ');
        warn(`Clearance: ${parts} (red/orange overlay)`);
    }
    return issues;
}

// ---------- editor ----------

export function initEditor() {
    document.body.style.overflow = 'hidden';

    const root = document.createElement('div');
    root.id = 'conduit-editor';
    root.innerHTML = `
      <div class="ed-bar">
        <span class="ed-title">Level editor</span>
        <span data-mode-badge hidden style="flex:none;font-size:11px;font-weight:800;letter-spacing:1px;color:#66ffee;border:1px solid #66ffee;border-radius:999px;padding:2px 8px;"></span>
        <button class="ed-play" data-act="play" title="Play-test from spawn (P)">▶ Play</button>
        <button class="ed-play" data-act="play-cursor" title="Play-test from selected object / region / cursor / view centre (Shift+P)">▶ Cursor</button>
        <button class="ed-play" data-act="play-resume" title="Play-test resuming where you last left the test / died (Alt+P)" disabled>▶ Resume</button>
        <button data-act="undo" title="Undo (Ctrl+Z)" aria-label="Undo">↩</button>
        <button data-act="redo" title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↪</button>
        <span class="ed-spacer"></span>
        <button data-act="new">New</button>
        <select data-act="load" aria-label="Load shipped level">
          <option value="">Load level…</option>
          ${SHIPPED_MAPS.map((n) => `<option value="${n}">${n.replace('tilemap', '') || n}</option>`).join('')}
        </select>
        <button data-act="import">Import</button>
        <button data-act="export">Export</button>
        <button class="ed-publish" data-act="publish">Publish</button>
        <input type="file" accept=".json,application/json" hidden>
      </div>
      <div class="ed-canvas-wrap"><canvas class="ed-map"></canvas></div>
      <div class="ed-palette">
        <div class="ed-row" data-row="tools"></div>
        <div class="ed-row ed-cat-row" data-row="categories"></div>
        <div class="ed-row ed-objects-row" data-row="objects"></div>
        <div class="ed-row ed-dir-row" data-row="direction" hidden></div>
        <div class="ed-row ed-module-row" data-row="module-edit" hidden></div>
        <div class="ed-row ed-maker-row" data-row="maker"></div>
        <div class="ed-row ed-collapse-row" data-row="collapse">
          <button type="button" class="ed-collapse-toggle"
            aria-expanded="false">▸ Templates / Telegraph</button>
        </div>
        <div class="ed-row ed-templates-row" data-row="templates"></div>
        <div class="ed-template-detail" data-row="template-detail"
          hidden aria-live="polite"></div>
        <div class="ed-row ed-telegraph-row" data-row="telegraph" hidden></div>
        <div class="ed-row ed-studio-row" data-row="studio"></div>
        <div class="ed-row ed-flow" data-row="flow" hidden aria-live="polite"></div>
        <div class="ed-row ed-validation" data-row="validation" aria-live="polite"></div>
        <div class="ed-row">
          <span class="ed-status"></span>
        </div>
      </div>
      <div class="ed-picker" hidden role="dialog" aria-modal="true"
           aria-label="Tile picker">
        <div class="ed-picker-head">
          <strong>Tiles</strong><span class="ed-picker-gid"></span>
          <span class="ed-spacer"></span>
          <button data-act="picker-close">Done</button>
        </div>
        <div class="ed-picker-scroll"><canvas width="960" height="960"></canvas></div>
      </div>
      <div class="ed-publish-modal" hidden>
        <div class="ed-publish-card" role="dialog" aria-modal="true" aria-label="Publish map">
          <strong>Publish map</strong>
          <label>Title
            <input data-pub="title" type="text" maxlength="60" placeholder="My map">
          </label>
          <label>Author
            <input data-pub="author" type="text" maxlength="24" placeholder="Your name">
          </label>
          <label>Mode
            <select data-pub="mode" aria-label="Map mode">
              <option value="adventure">Adventure</option>
              <option value="race">Race (no enemies)</option>
            </select>
          </label>
          <div class="ed-publish-clear"></div>
          <div class="ed-publish-status" aria-live="polite"></div>
          <div class="ed-publish-result" hidden>
            <div>Map code: <strong data-pub="code"></strong></div>
            <input data-pub="link" type="text" readonly aria-label="Share link">
            <button data-act="publish-copy">Copy link</button>
            <button data-act="publish-unpublish" hidden>Unpublish</button>
          </div>
          <div class="ed-publish-actions">
            <button data-act="publish-cancel">Cancel</button>
            <button class="ed-publish" data-act="publish-send">Publish</button>
          </div>
        </div>
      </div>
      <div class="ed-module-modal" hidden>
        <div class="ed-module-card" role="dialog" aria-modal="true" aria-label="Place encounter module">
          <strong data-mod="title">Place encounter module</strong>
          <label>Module
            <select data-mod="module" aria-label="Module type">
              ${COOP_EDITOR_TEMPLATES.map((t) => `<option value="${t.module}">${t.label.replace('Co-op: ', '')}</option>`).join('')}
              <option value="boss">Boss fight</option>
            </select>
          </label>
          <label>Boss (boss module only)
            <select data-mod="boss" aria-label="Boss type" disabled>
              ${WIRE_BOSS_TYPES.map((b) => `<option value="${b}"${b === 'boss31' ? ' selected' : ''}>${b}</option>`).join('')}
            </select>
          </label>
          <div class="ed-module-size">
            <label>Width (tiles)
              <select data-mod="width" aria-label="Module width in tiles">
                ${Array.from({ length: 29 }, (_, i) => i + 12).map((n) => `<option value="${n}"${n === 28 ? ' selected' : ''}>${n}</option>`).join('')}
              </select>
            </label>
            <label>Height (tiles)
              <select data-mod="height" aria-label="Module height in tiles">
                ${Array.from({ length: 15 }, (_, i) => i + 6).map((n) => `<option value="${n}"${n === 12 ? ' selected' : ''}>${n}</option>`).join('')}
              </select>
            </label>
          </div>
          <label>Wire link driven on clear (blank = no wire out)
            <input data-mod="link" type="text" maxlength="32" placeholder="e.g. mod1" autocomplete="off">
          </label>
          <div class="ed-publish-actions">
            <button data-act="module-cancel">Cancel</button>
            <button class="ed-publish" data-act="module-place">Place module</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(root);

    const canvas = root.querySelector('canvas.ed-map');
    const ctx = canvas.getContext('2d');
    const statusEl = root.querySelector('.ed-status');
    const validationEl = root.querySelector('[data-row="validation"]');
    const fileInput = root.querySelector('input[type=file]');
    const picker = root.querySelector('.ed-picker');
    const pickerCanvas = picker.querySelector('canvas');
    const pickerGid = picker.querySelector('.ed-picker-gid');

    const sheet = new Image();
    sheet.src = 'assets/tilesheet.png';
    sheet.onload = () => { drawPicker(); requestRender(); };

    // ----- state -----
    let map;
    try {
        const saved = localStorage.getItem(AUTOSAVE_KEY);
        map = saved ? normalizeMap(JSON.parse(saved)) : blankMap();
    } catch {
        map = blankMap();
    }
    let tool = 'paint';           // paint | erase | select | pan | object
    let paintLayer = 'walls';     // walls | walls2 | layer2
    let brushGid = STONE_GID;
    let objectType = 'spawnDuck';
    let showGrid = true;
    let showClearance = true;
    let selected = null;          // selected object (select tool)
    const lastDir = {};           // last rotation used per directional type
    let hoverTile = null;
    const cam = { x: 0, y: 0, zoom: 1 }; // x,y = world px at canvas centre
    let clearance = computeClearance(map);
    // Last play-test breadcrumb path (see GHOST_KEY). Shown in edit
    // mode so a jump that barely made it / a death spot is visible
    // while fixing the map. Cleared when a different map replaces
    // this one; replaced by the next test run.
    function loadGhost() {
        try {
            const raw = JSON.parse(localStorage.getItem(GHOST_KEY));
            if (!Array.isArray(raw)) return [];
            return raw.slice(0, 6000).map((pt) => {
                if (Array.isArray(pt) && pt[0] === 'd'
                    && Number.isFinite(pt[1]) && Number.isFinite(pt[2])) {
                    return ['d', pt[1], pt[2]];
                }
                return Array.isArray(pt) && Number.isFinite(pt[0])
                    && Number.isFinite(pt[1]) ? [pt[0], pt[1]] : null;
            });
        } catch { return []; }
    }
    let ghostPoints = loadGhost();
    let ghostAnalysis = analyzeGhost(ghostPoints);
    let showGhost = true;
    // Maker's playground (Pillar 3): drag-select region +
    // clipboard, armed paste/stamp placement, design overlay.
    // All local editing aids; every mutation goes through the
    // same undo snapshot stack as paint/place.
    let region = null;        // {x, y, w, h} tile rect
    let regionDrag = null;    // {x0, y0} anchor tile while dragging
    let clipboard = null;     // extractRegion() snapshot
    let pasteArmed = false;
    let stampArmed = null;    // stamp id awaiting a placement tap
    let stampTransform = { flipH: false, flipV: false, rot: 0 };
    let userTemplates = parseUserTemplates(
        (() => { try {
            return localStorage.getItem(USER_TEMPLATES_KEY);
        } catch { return null; } })(),
        new Set(OBJECT_TYPES.map(([n]) => n)));
    let userTemplateArmed = null; // user template id awaiting a tap
    let resumePoint = loadResumePoint();
    // Telegraph preview (Milestone 4): animated ghost overlay
    // for the selected enemy/boss/spawner. Shapes/timing come
    // from telegraphDefs.js (exact for snap enemies + boss
    // 31-33, labelled approximate otherwise).
    const telegraph = {
        playing: true, tMs: 0, code: 0, dir: 1,
        lastTs: 0, raf: 0, targetKey: '',
    };
    function loadResumePoint() {
        try {
            const raw = JSON.parse(localStorage.getItem(RESUME_KEY));
            if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
                return { x: raw.x, y: raw.y };
            }
        } catch { /* none recorded */ }
        return null;
    }
    let showDesign = false;   // off by default (phone perf)
    let design = null;        // computeDesignOverlay cache
    // Editor Studio: wire tool pending endpoint + flow HUD.
    let wirePending = null;   // first tapped wireable object
    let showFlow = false;
    let flowStats = null;     // computeFlowStats cache
    let playing = false;
    const undoStack = [];
    const redoStack = [];

    const layerData = (name) => map.layers.find((l) => l.name === name).data;
    const objects = () => map.layers.find((l) => l.name === 'objects').objects;
    const inBounds = (tx, ty) => tx >= 0 && ty >= 0 && tx < map.width && ty < map.height;

    // ----- persistence / history -----
    let saveTimer = null;
    function autosave() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            try {
                localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(map));
                setStatus('autosaved');
            } catch {
                setStatus('autosave failed (storage full?)');
            }
        }, 300);
    }

    // Snapshot BEFORE a mutation. Strokes call this lazily on their
    // first actual change so no-op taps don't pollute the stack.
    function pushUndo() {
        pushUndoSnapshot(JSON.stringify(map));
    }
    function pushUndoSnapshot(json) {
        undoStack.push(json);
        if (undoStack.length > 40) undoStack.shift();
        redoStack.length = 0;
        refreshButtons();
    }
    function restore(json) {
        map = normalizeMap(JSON.parse(json));
        selected = null;
        wirePending = null; // object refs die with the old map
        afterEdit();
        refreshModeUI();
    }
    function undo() {
        if (!undoStack.length) return;
        redoStack.push(JSON.stringify(map));
        restore(undoStack.pop());
        refreshButtons();
    }
    function redo() {
        if (!redoStack.length) return;
        undoStack.push(JSON.stringify(map));
        restore(redoStack.pop());
        refreshButtons();
    }

    function refreshValidation() {
        const issues = validateEditorMap(map, clearance);
        validationEl.replaceChildren();
        if (!issues.length) {
            const ok = document.createElement('span');
            ok.className = 'ed-issue ed-issue-ok';
            ok.textContent = '✓ No issues';
            validationEl.appendChild(ok);
            return;
        }
        for (const issue of issues) {
            const chip = document.createElement('span');
            chip.className = `ed-issue ed-issue-${issue.level}`;
            // textContent only: messages can carry an imported
            // object's name (untrusted map input).
            chip.textContent = `${issue.level === 'error' ? '✕' : '⚠'} ${issue.msg}`;
            validationEl.appendChild(chip);
        }
    }

    let clearanceTimer = null;
    function afterEdit() {
        autosave();
        clearTimeout(clearanceTimer);
        clearanceTimer = setTimeout(() => {
            clearance = computeClearance(map);
            if (showDesign) {
                design = computeDesignOverlay(map, ENEMY_SPAWN_NAMES);
            }
            if (showFlow) updateFlowHud();
            refreshValidation();
            setStatus();
            requestRender();
        }, 150);
        setStatus();
        requestRender();
    }

    function setStatus(extra = '') {
        const issues = clearance.size;
        const mode = mapMode(map);
        const raceEnemies = mode === 'race' ? raceEnemyCount(map) : 0;
        statusEl.textContent =
            (mode !== 'adventure' ? `${mode.toUpperCase()} · ` : '')
            + (raceEnemies
                ? `⚠ ${raceEnemies} enemy/boss object${raceEnemies === 1 ? '' : 's'} in race map · `
                : '')
            + `${map.width}×${map.height} · ${objects().length} objects · `
            + (showClearance
                ? `${issues} clearance issue${issues === 1 ? '' : 's'}`
                : 'clearance overlay off')
            + (ghostPoints.some(Boolean)
                ? ` · ghost ${ghostAnalysis.samples} pts`
                    + (ghostAnalysis.deaths.length
                        ? ` · ${ghostAnalysis.deaths.length} death${ghostAnalysis.deaths.length === 1 ? '' : 's'}` : '')
                    + (ghostAnalysis.slowdowns.length
                        ? ` · ${ghostAnalysis.slowdowns.length} slowdown${ghostAnalysis.slowdowns.length === 1 ? '' : 's'}` : '')
                    + (showGhost ? '' : ' (hidden)')
                : '')
            + (showDesign && design
                ? ` · design: ${design.unreachable.length} unreachable, `
                    + `${design.blindDrops.length} blind drops, `
                    + `${design.aggro.length} aggro`
                    + (design.aggroSkipped ? ` (+${design.aggroSkipped} capped)` : '')
                : '')
            + (hoverTile ? ` · tile ${hoverTile.x},${hoverTile.y}` : '')
            + (extra ? ` · ${extra}` : '');
    }

    // ----- camera / rendering -----
    let renderQueued = false;
    function requestRender() {
        if (renderQueued) return;
        renderQueued = true;
        requestAnimationFrame(() => { renderQueued = false; render(); });
    }

    function resizeCanvas() {
        const wrap = canvas.parentElement;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, wrap.clientWidth * dpr);
        canvas.height = Math.max(1, wrap.clientHeight * dpr);
        canvas.dataset.dpr = dpr;
        requestRender();
    }
    new ResizeObserver(resizeCanvas).observe(canvas.parentElement);

    // Screen (CSS px, canvas-relative) <-> world px.
    function screenToWorld(sx, sy) {
        const r = canvas.getBoundingClientRect();
        return {
            x: cam.x + (sx - r.width / 2) / cam.zoom,
            y: cam.y + (sy - r.height / 2) / cam.zoom,
        };
    }

    function fitCamera() {
        const r = canvas.getBoundingClientRect();
        cam.zoom = Math.max(0.05, Math.min(
            r.width / (map.width * TILE), r.height / (map.height * TILE), 1.5));
        cam.x = map.width * TILE / 2;
        cam.y = map.height * TILE / 2;
        requestRender();
    }

    // Opening view: centred on the spawn at a working zoom (~24 tiles
    // across on a phone). Fitting a 100+ tile map whole makes tiles
    // untappable; that's what the Fit button is for.
    function initialCamera() {
        const r = canvas.getBoundingClientRect();
        cam.zoom = Math.min(1.25, Math.max(0.35, r.width / (24 * TILE)));
        const spawn = objects().find((o) => o.name === 'spawnPlayer');
        cam.x = spawn ? spawn.x : map.width * TILE / 2;
        cam.y = spawn ? spawn.y : map.height * TILE / 2;
        requestRender();
    }

    function render() {
        const dpr = Number(canvas.dataset.dpr || 1);
        const r = canvas.getBoundingClientRect();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#23233a';
        ctx.fillRect(0, 0, r.width, r.height);
        ctx.translate(r.width / 2, r.height / 2);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cam.x, -cam.y);
        ctx.imageSmoothingEnabled = false;

        const x0 = Math.max(0, Math.floor((cam.x - r.width / 2 / cam.zoom) / TILE));
        const x1 = Math.min(map.width - 1, Math.ceil((cam.x + r.width / 2 / cam.zoom) / TILE));
        const y0 = Math.max(0, Math.floor((cam.y - r.height / 2 / cam.zoom) / TILE));
        const y1 = Math.min(map.height - 1, Math.ceil((cam.y + r.height / 2 / cam.zoom) / TILE));

        // Map bounds backdrop.
        ctx.fillStyle = '#2e2e4a';
        ctx.fillRect(0, 0, map.width * TILE, map.height * TILE);

        if (sheet.complete && sheet.naturalWidth) {
            for (const name of TILE_LAYERS) {
                const data = layerData(name);
                for (let ty = y0; ty <= y1; ty++) {
                    for (let tx = x0; tx <= x1; tx++) {
                        const raw = data[ty * map.width + tx];
                        if (!raw) continue;
                        // Tiled flip flags live in the top bits (shipped
                        // Home walls use them); mask to the real gid and
                        // apply H/V flips so the editor matches the game.
                        const gid = raw & 0x1fffffff;
                        if (gid < 1 || gid > 900) continue;
                        const sx = ((gid - 1) % SHEET_COLS) * TILE;
                        const sy = Math.floor((gid - 1) / SHEET_COLS) * TILE;
                        const flipH = raw & 0x80000000;
                        const flipV = raw & 0x40000000;
                        if (flipH || flipV) {
                            ctx.save();
                            ctx.translate(tx * TILE + TILE / 2, ty * TILE + TILE / 2);
                            ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
                            ctx.drawImage(sheet, sx, sy, TILE, TILE,
                                -TILE / 2, -TILE / 2, TILE, TILE);
                            ctx.restore();
                        } else {
                            ctx.drawImage(sheet, sx, sy, TILE, TILE,
                                tx * TILE, ty * TILE, TILE, TILE);
                        }
                    }
                }
            }
        }

        if (showGrid && TILE * cam.zoom >= 9) {
            ctx.strokeStyle = 'rgba(255,255,255,0.13)';
            ctx.lineWidth = 1 / cam.zoom;
            ctx.beginPath();
            for (let tx = x0; tx <= x1 + 1; tx++) {
                ctx.moveTo(tx * TILE, y0 * TILE);
                ctx.lineTo(tx * TILE, (y1 + 1) * TILE);
            }
            for (let ty = y0; ty <= y1 + 1; ty++) {
                ctx.moveTo(x0 * TILE, ty * TILE);
                ctx.lineTo((x1 + 1) * TILE, ty * TILE);
            }
            ctx.stroke();
        }

        if (showClearance) {
            for (const [key, kind] of clearance) {
                const [tx, ty] = key.split(',').map(Number);
                if (tx < x0 || tx > x1 || ty < y0 || ty > y1) continue;
                ctx.fillStyle = kind === 'headroom'
                    ? 'rgba(239,68,68,0.45)' : 'rgba(249,115,22,0.5)';
                ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
                ctx.strokeStyle = kind === 'headroom' ? '#ef4444' : '#f97316';
                ctx.lineWidth = 2 / cam.zoom;
                ctx.strokeRect(tx * TILE + 1, ty * TILE + 1, TILE - 2, TILE - 2);
            }
        }

        // Ghost breadcrumb of the last play-test run: polyline +
        // markers, green start dot, pink end X. Null points are
        // death/teleport breaks — the line lifts there.
        if (showGhost && ghostPoints.length > 1) {
            ctx.strokeStyle = 'rgba(102,255,238,0.85)';
            ctx.lineWidth = 3 / cam.zoom;
            ctx.setLineDash([8 / cam.zoom, 6 / cam.zoom]);
            ctx.beginPath();
            let pen = false;
            for (const pt of ghostPoints) {
                if (!pt) { pen = false; continue; }
                if (!pen) { ctx.moveTo(pt[0], pt[1]); pen = true; }
                else ctx.lineTo(pt[0], pt[1]);
            }
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = 'rgba(102,255,238,0.9)';
            ghostPoints.forEach((pt, i) => {
                if (pt && i % 10 === 0) {
                    ctx.beginPath();
                    ctx.arc(pt[0], pt[1], 4 / cam.zoom, 0, Math.PI * 2);
                    ctx.fill();
                }
            });
            const pts = ghostPoints.filter((pt) => pt && pt[0] !== 'd');
            if (pts.length) {
                ctx.fillStyle = '#4ade80';
                ctx.beginPath();
                ctx.arc(pts[0][0], pts[0][1], 7 / cam.zoom, 0, Math.PI * 2);
                ctx.fill();
                const [ex, ey] = pts[pts.length - 1];
                const r = 8 / cam.zoom;
                ctx.strokeStyle = '#f472b6';
                ctx.lineWidth = 3 / cam.zoom;
                ctx.beginPath();
                ctx.moveTo(ex - r, ey - r); ctx.lineTo(ex + r, ey + r);
                ctx.moveTo(ex + r, ey - r); ctx.lineTo(ex - r, ey + r);
                ctx.stroke();
            }
        }

        // Ghost comparison highlights: where the last test run
        // died (red X) and where it bogged down (amber ring +
        // seconds). See analyzeGhost in editorTools.js.
        if (showGhost && ghostPoints.length) {
            for (const slow of ghostAnalysis.slowdowns) {
                ctx.strokeStyle = 'rgba(245,158,11,0.95)';
                ctx.lineWidth = 3 / cam.zoom;
                ctx.beginPath();
                ctx.arc(slow.x, slow.y, 26, 0, Math.PI * 2);
                ctx.stroke();
                ctx.fillStyle = '#f59e0b';
                ctx.font = `bold ${Math.max(12, 13 / Math.min(cam.zoom, 1))}px system-ui`;
                ctx.textAlign = 'center';
                ctx.fillText(`${slow.seconds}s`, slow.x, slow.y - 34);
            }
            for (const death of ghostAnalysis.deaths) {
                const r = 14 / cam.zoom;
                ctx.strokeStyle = '#ef4444';
                ctx.lineWidth = 4 / cam.zoom;
                ctx.beginPath();
                ctx.moveTo(death.x - r, death.y - r);
                ctx.lineTo(death.x + r, death.y + r);
                ctx.moveTo(death.x + r, death.y - r);
                ctx.lineTo(death.x - r, death.y + r);
                ctx.stroke();
            }
        }

        // Design overlay (toggle, off by default): aggro/LOS
        // polygons truncated by walls, reachable surfaces
        // underlined green, surfaces no plain jump reaches
        // crossed magenta, blind drops marked with an orange
        // triangle. Viewport-culled; data computed on toggle /
        // debounced edit, never per frame.
        if (showDesign && design) {
            for (const a of design.aggro) {
                if (a.x + a.range < x0 * TILE || a.x - a.range > (x1 + 1) * TILE
                    || a.y + a.range < y0 * TILE
                    || a.y - a.range > (y1 + 1) * TILE) continue;
                ctx.beginPath();
                a.polygon.forEach(([px, py], i) => {
                    if (i === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                });
                ctx.closePath();
                ctx.fillStyle = a.boss
                    ? 'rgba(239,68,68,0.10)' : 'rgba(249,115,22,0.10)';
                ctx.fill();
                ctx.strokeStyle = a.boss
                    ? 'rgba(239,68,68,0.55)' : 'rgba(249,115,22,0.5)';
                ctx.lineWidth = 1.5 / cam.zoom;
                ctx.stroke();
            }
            ctx.strokeStyle = 'rgba(74,222,128,0.8)';
            ctx.lineWidth = 3 / cam.zoom;
            ctx.beginPath();
            for (const key of design.reach) {
                const [tx, ty] = key.split(',').map(Number);
                if (tx < x0 || tx > x1 || ty < y0 || ty > y1) continue;
                ctx.moveTo(tx * TILE + 2, ty * TILE - 2);
                ctx.lineTo((tx + 1) * TILE - 2, ty * TILE - 2);
            }
            ctx.stroke();
            ctx.strokeStyle = '#e879f9';
            ctx.lineWidth = 2.5 / cam.zoom;
            ctx.beginPath();
            for (const srf of design.unreachable) {
                if (srf.x < x0 || srf.x > x1 || srf.y < y0 || srf.y > y1) {
                    continue;
                }
                const cx = srf.x * TILE + TILE / 2;
                const cy = srf.y * TILE - TILE / 2;
                const r = 9;
                ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r);
                ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r);
            }
            ctx.stroke();
            for (const drop of design.blindDrops) {
                if (drop.x < x0 || drop.x > x1 || drop.y < y0 || drop.y > y1) {
                    continue;
                }
                const cx = drop.x * TILE + TILE / 2;
                const cy = drop.y * TILE - TILE / 2;
                ctx.fillStyle = 'rgba(249,115,22,0.95)';
                ctx.beginPath();
                ctx.moveTo(cx - 11, cy - 9);
                ctx.lineTo(cx + 11, cy - 9);
                ctx.lineTo(cx, cy + 11);
                ctx.closePath();
                ctx.fill();
                ctx.fillStyle = '#101018';
                ctx.font = 'bold 13px system-ui';
                ctx.textAlign = 'center';
                ctx.fillText('!', cx, cy - 1);
            }
        }

        // Telegraph preview ghost overlay (selected enemy/boss/
        // spawner, or the enemy type armed in the palette):
        // dashed = telegraph (safe to cross), solid = live,
        // faint = punish window. Green shapes are the safe spot.
        const tele = telegraphTarget();
        if (tele) {
            const preview = telegraphPreviewFor(tele.name, tele.x, tele.y,
                { dir: telegraph.dir, code: telegraph.code });
            if (preview) {
                const ph = telegraphPhaseAt(preview, telegraph.tMs);
                drawTelegraphShapes(preview, ph.phase);
            }
        }

        // Region selection + armed paste/template ghost preview:
        // the actual tiles/objects that will land, translucent,
        // under a dashed footprint — preview before placing,
        // transform included.
        const preview = armedSpec();
        if (preview && hoverTile) {
            const ox = hoverTile.x * TILE;
            const oy = hoverTile.y * TILE;
            ctx.save();
            ctx.globalAlpha = 0.55;
            for (const [layer, tx2, ty2, gidRaw] of preview.tiles) {
                const gid = gidRaw & 0x1fffffff;
                if (gid < 1 || gid > 900) continue;
                if (sheet.complete && sheet.naturalWidth) {
                    const sx = ((gid - 1) % SHEET_COLS) * TILE;
                    const sy = Math.floor((gid - 1) / SHEET_COLS) * TILE;
                    ctx.drawImage(sheet, sx, sy, TILE, TILE,
                        ox + tx2 * TILE, oy + ty2 * TILE, TILE, TILE);
                } else {
                    ctx.fillStyle = layer === 'walls2' ? '#f97316' : '#94a3b8';
                    ctx.fillRect(ox + tx2 * TILE, oy + ty2 * TILE, TILE, TILE);
                }
            }
            ctx.restore();
            for (const o of preview.objects) {
                const style = OBJECT_STYLE[o.name]
                    || { color: '#cbd5e1', tag: '??' };
                const cx = ox + o.tx * TILE + TILE / 2;
                const cy = oy + o.ty * TILE + TILE / 2;
                ctx.fillStyle = 'rgba(10,10,20,0.65)';
                ctx.strokeStyle = style.color;
                ctx.lineWidth = 2 / cam.zoom;
                ctx.beginPath();
                ctx.roundRect(cx - 13, cy - 13, 26, 26, 6);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = style.color;
                ctx.font = `bold ${Math.max(11, 12 / Math.min(cam.zoom, 1))}px system-ui`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(style.tag, cx, cy + 1);
            }
            ctx.fillStyle = 'rgba(102,255,238,0.10)';
            ctx.strokeStyle = '#66ffee';
            ctx.lineWidth = 2 / cam.zoom;
            ctx.setLineDash([8 / cam.zoom, 6 / cam.zoom]);
            ctx.fillRect(ox, oy, preview.w * TILE, preview.h * TILE);
            ctx.strokeRect(ox, oy, preview.w * TILE, preview.h * TILE);
            ctx.setLineDash([]);
        } else if (region) {
            ctx.fillStyle = 'rgba(102,255,238,0.12)';
            ctx.strokeStyle = '#66ffee';
            ctx.lineWidth = 2 / cam.zoom;
            ctx.fillRect(region.x * TILE, region.y * TILE,
                region.w * TILE, region.h * TILE);
            ctx.strokeRect(region.x * TILE, region.y * TILE,
                region.w * TILE, region.h * TILE);
        }

        // Studio zones + wires (always visible in edit mode):
        // ambush/encounter rects, then coloured wire lines from
        // each source to every target sharing its link, labelled
        // at the midpoint. The pending wire endpoint pulses a
        // line to the hover tile.
        for (const obj of objects()) {
            if (obj.name !== 'spawnAmbushTrigger'
                && obj.name !== 'spawnEncounterZone'
                && obj.name !== 'spawnCoopModule') continue;
            const prop = (n) => (obj.properties || [])
                .find((pr) => pr.name === n)?.value;
            const zw = (Number(prop('width'))
                || (obj.name === 'spawnEncounterZone' ? 20
                    : obj.name === 'spawnCoopModule' ? 28 : 12)) * TILE;
            const zh = (Number(prop('height'))
                || (obj.name === 'spawnEncounterZone' ? 10
                    : obj.name === 'spawnCoopModule' ? 12 : 8)) * TILE;
            const link = prop('link');
            ctx.strokeStyle = link ? wireColor(link)
                : (obj.name === 'spawnEncounterZone' ? '#f59e0b'
                    : obj.name === 'spawnCoopModule' ? '#67e8f9'
                        : '#f472b6');
            ctx.fillStyle = 'rgba(245,158,11,0.07)';
            ctx.lineWidth = 2.5 / cam.zoom;
            ctx.setLineDash([10 / cam.zoom, 7 / cam.zoom]);
            ctx.fillRect(obj.x - zw / 2, obj.y - zh / 2, zw, zh);
            ctx.strokeRect(obj.x - zw / 2, obj.y - zh / 2, zw, zh);
            ctx.setLineDash([]);
            ctx.fillStyle = ctx.strokeStyle;
            ctx.font = `bold ${Math.max(11, 12 / Math.min(cam.zoom, 1))}px system-ui`;
            ctx.textAlign = 'center';
            ctx.fillText(obj.name === 'spawnEncounterZone'
                ? `ENCOUNTER ${String(prop('waves') || '').slice(0, 28)}`
                : obj.name === 'spawnCoopModule'
                    ? `MODULE ${String(prop('module') || '?')}`
                        + `${prop('module') === 'boss'
                            ? ` ${String(prop('boss') || '')}` : ''}`
                        + `${link ? ` ${link}` : ''}`
                    : `AMBUSH ${link || ''}`,
            obj.x, obj.y - zh / 2 + 16);
        }
        for (const wire of listWires(map)) {
            const color = wireColor(wire.link);
            for (const src of wire.sources) {
                for (const dst of wire.targets) {
                    ctx.strokeStyle = color;
                    ctx.lineWidth = 3 / cam.zoom;
                    ctx.setLineDash([9 / cam.zoom, 6 / cam.zoom]);
                    ctx.beginPath();
                    ctx.moveTo(src.x, src.y);
                    ctx.lineTo(dst.x, dst.y);
                    ctx.stroke();
                    ctx.setLineDash([]);
                    // Arrowhead at the target end (source -> target).
                    const ang = Math.atan2(dst.y - src.y, dst.x - src.x);
                    const ax = dst.x - Math.cos(ang) * 20;
                    const ay = dst.y - Math.sin(ang) * 20;
                    ctx.fillStyle = color;
                    ctx.beginPath();
                    ctx.moveTo(ax + Math.cos(ang) * 12, ay + Math.sin(ang) * 12);
                    ctx.lineTo(ax + Math.cos(ang + 2.6) * 12,
                        ay + Math.sin(ang + 2.6) * 12);
                    ctx.lineTo(ax + Math.cos(ang - 2.6) * 12,
                        ay + Math.sin(ang - 2.6) * 12);
                    ctx.closePath();
                    ctx.fill();
                    ctx.font = `bold ${Math.max(11, 12 / Math.min(cam.zoom, 1))}px system-ui`;
                    ctx.textAlign = 'center';
                    ctx.fillText(wire.link,
                        (src.x + dst.x) / 2, (src.y + dst.y) / 2 - 8);
                }
            }
        }
        if (wirePending && hoverTile) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2.5 / cam.zoom;
            ctx.setLineDash([6 / cam.zoom, 6 / cam.zoom]);
            ctx.beginPath();
            ctx.moveTo(wirePending.x, wirePending.y);
            ctx.lineTo(hoverTile.x * TILE + TILE / 2,
                hoverTile.y * TILE + TILE / 2);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.strokeStyle = '#66ffee';
            ctx.lineWidth = 3.5 / cam.zoom;
            ctx.beginPath();
            ctx.arc(wirePending.x, wirePending.y, 24, 0, Math.PI * 2);
            ctx.stroke();
        }

        // Object markers.
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const obj of objects()) {
            const style = OBJECT_STYLE[obj.name] || { color: '#cbd5e1', tag: '??' };
            const s = 26;
            ctx.fillStyle = 'rgba(10,10,20,0.75)';
            ctx.strokeStyle = style.color;
            ctx.lineWidth = (obj === selected ? 3.5 : 2) / cam.zoom;
            ctx.beginPath();
            ctx.roundRect(obj.x - s / 2, obj.y - s / 2, s, s, 6);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = style.color;
            ctx.font = `bold ${Math.max(11, 12 / Math.min(cam.zoom, 1))}px system-ui`;
            ctx.fillText(style.tag, obj.x, obj.y + 1);
        }

        // Direction arrows on fans/lasers/portals: the push/beam/exit
        // direction, drawn from the marker so aim is visible at a glance.
        for (const obj of objects()) {
            if (!isDirectional(obj.name)) continue;
            const a = dirAngleRad(obj);
            const len = 44;
            const ex = obj.x + Math.cos(a) * len;
            const ey = obj.y + Math.sin(a) * len;
            ctx.strokeStyle = '#38bdf8';
            ctx.fillStyle = '#38bdf8';
            ctx.lineWidth = 4 / cam.zoom;
            ctx.beginPath();
            ctx.moveTo(obj.x, obj.y);
            ctx.lineTo(ex, ey);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(ex + Math.cos(a) * 12, ey + Math.sin(a) * 12);
            ctx.lineTo(ex + Math.cos(a + 2.6) * 12, ey + Math.sin(a + 2.6) * 12);
            ctx.lineTo(ex + Math.cos(a - 2.6) * 12, ey + Math.sin(a - 2.6) * 12);
            ctx.closePath();
            ctx.fill();
        }

        if (hoverTile && inBounds(hoverTile.x, hoverTile.y)) {
            ctx.strokeStyle = '#66ffee';
            ctx.lineWidth = 2 / cam.zoom;
            ctx.strokeRect(hoverTile.x * TILE + 1, hoverTile.y * TILE + 1,
                TILE - 2, TILE - 2);
        }
    }

    // ----- editing operations -----
    function setTile(tx, ty, layer, gid) {
        if (!inBounds(tx, ty)) return false;
        const data = layerData(layer);
        const i = ty * map.width + tx;
        if (data[i] === gid) return false;
        data[i] = gid;
        return true;
    }

    function eraseTile(tx, ty) {
        let changed = false;
        for (const name of TILE_LAYERS) {
            changed = setTile(tx, ty, name, 0) || changed;
        }
        return changed;
    }

    function objectAt(wx, wy) {
        // Nearest marker within a finger-friendly radius (world px,
        // widened when zoomed out so taps still land).
        const radius = Math.max(22, 26 / cam.zoom);
        let best = null;
        let bestDist = radius;
        for (const obj of objects()) {
            const d = Math.hypot(obj.x - wx, obj.y - wy);
            if (d < bestDist) { best = obj; bestDist = d; }
        }
        return best;
    }

    function makeObject(name, tx, ty, moduleChoice = null) {
        const obj = {
            height: TILE, id: map.nextobjectid++, name, rotation: 0,
            type: '', visible: true, width: TILE,
            x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2,
        };
        const objs = objects();
        if (name === 'spawnCheckpoint') {
            const index = objs.filter((o) => o.name === name).length;
            obj.properties = [{ name: 'index', type: 'int', value: index }];
        } else if (name === 'spawnShard') {
            // Shard ids persist in the save's collectedItems; custom-
            // prefix keeps editor shards out of the shipped levels'
            // counters and unique within the map.
            let n = objs.filter((o) => o.name === name).length + 1;
            const used = new Set(objs.flatMap((o) =>
                (o.properties || []).filter((p) => p.name === 'id').map((p) => p.value)));
            while (used.has(`custom-${n}`)) n++;
            obj.properties = [{ name: 'id', type: 'string', value: `custom-${n}` }];
        } else if (name === 'spawnPortal') {
            // Portals pair up: consecutive placements link to each
            // other (index 1<->2, 3<->4, ...), colours cycle per pair.
            const count = objs.filter((o) => o.name === name).length;
            const index = count + 1;
            const other = index % 2 === 1 ? index + 1 : index - 1;
            const colors = ['0x0000FF', '0xFF00FF', '0x00FFFF', '0x00FF00'];
            obj.width = 64;
            obj.height = 46;
            obj.rotation = lastDir[name] ?? 0;
            obj.properties = [
                { name: 'color', type: 'string', value: colors[Math.floor(count / 2) % colors.length] },
                { name: 'index', type: 'int', value: index },
                { name: 'otherPortal', type: 'int', value: other },
            ];
        } else if (name === 'spawnBooster') {
            // Fan: rotation 0 pushes up (booster.js); power/duration
            // match shipped maps' common values.
            obj.rotation = lastDir[name] ?? 0;
            obj.properties = [
                { name: 'power', type: 'int', value: 1000 },
                { name: 'duration', type: 'int', value: 200 },
            ];
        } else if (name === 'spawnLaser') {
            obj.rotation = lastDir[name] ?? -90; // beam up, as shipped
            obj.properties = [
                { name: 'length', type: 'int', value: 320 },
            ];
        } else if (name === 'spawnSwitch' || name === 'spawnPressurePlate'
            || name === 'spawnDoor' || name === 'spawnKey') {
            // Linked pieces share a link id, drawn as a coloured label
            // in-game. Prompt with the next free letter as default so
            // switch->door pairing is: place switch (a), place door (a).
            const used = new Set(objs.flatMap((o) =>
                (o.properties || []).filter((p) => p.name === 'link')
                    .map((p) => p.value)));
            let dflt = 'a';
            while (used.has(dflt) && name !== 'spawnDoor') {
                dflt = String.fromCharCode(dflt.charCodeAt(0) + 1);
            }
            if (name === 'spawnDoor' && used.size) {
                dflt = [...used].at(-1);
            }
            const what = name === 'spawnDoor'
                ? 'Door link id (or key:<id> for a locked door):'
                : `${OBJECT_LABEL[name]} link id:`;
            const answer = prompt(what, dflt);
            if (answer === null) return null;
            const clean = answer.replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 32)
                || dflt;
            if (name === 'spawnDoor' && clean.startsWith('key:')) {
                obj.properties = [
                    { name: 'key', type: 'string', value: clean.slice(4) || 'key' },
                    { name: 'height', type: 'int', value: 4 },
                ];
            } else if (name === 'spawnDoor') {
                obj.properties = [
                    { name: 'link', type: 'string', value: clean },
                    { name: 'height', type: 'int', value: 4 },
                ];
            } else if (name === 'spawnSwitch') {
                obj.properties = [
                    { name: 'link', type: 'string', value: clean },
                    { name: 'duration', type: 'int', value: 0 },
                ];
            } else if (name === 'spawnPressurePlate') {
                obj.properties = [
                    { name: 'link', type: 'string', value: clean },
                    { name: 'hold', type: 'int', value: 2 },
                ];
            } else {
                obj.properties = [
                    { name: 'link', type: 'string', value: clean },
                ];
            }
        } else if (name === 'spawnMovingPlatform') {
            const answer = prompt(
                'Platform travel dx,dy in tiles (e.g. 8,0 or 0,-6):', '8,0');
            if (answer === null) return null;
            const [dx, dy] = answer.split(',').map((v) =>
                Math.max(-30, Math.min(30, parseInt(v, 10) || 0)));
            obj.properties = [
                { name: 'dx', type: 'int', value: dx || 0 },
                { name: 'dy', type: 'int', value: dy || 0 },
                { name: 'period', type: 'int', value: 6 },
                { name: 'width', type: 'int', value: 3 },
            ];
        } else if (name === 'spawnSpikes') {
            obj.properties = [
                { name: 'width', type: 'int', value: 2 },
                { name: 'damage', type: 'int', value: 5 },
            ];
        } else if (name === 'spawnSpawner') {
            const enemyAnswer = prompt(
                'Spawner enemy type (duck, bat, turret, tick, gloam, '
                + 'charger, spitter, swarmer, boss9, …):', 'duck');
            if (enemyAnswer === null) return null;
            const enemy = enemyAnswer.trim().toLowerCase();
            if (!isWireEnemyType(enemy) && !isWireBossType(enemy)) {
                setStatus(`unknown enemy type "${enemy.slice(0, 24)}" — spawner not placed`);
                return null;
            }
            const maxCount = isWireBossType(enemy) ? 1 : 8;
            const countAnswer = prompt(
                `How many per trigger? (1-${maxCount})`, '3');
            if (countAnswer === null) return null;
            const count = Math.max(1, Math.min(maxCount,
                parseInt(countAnswer, 10) || 1));
            const sourceLinks = objs
                .filter((o) => WIRE_SOURCES.has(o.name))
                .map((o) => (o.properties || [])
                    .find((pr) => pr.name === 'link')?.value)
                .filter(Boolean);
            const linkAnswer = prompt(
                'Wire link id (match a switch/plate/ambush/encounter, '
                + 'or use the Wire tool after placing):',
                sourceLinks.at(-1) || 'a');
            if (linkAnswer === null) return null;
            const link = linkAnswer.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'a';
            obj.properties = [
                { name: 'link', type: 'string', value: link },
                { name: 'enemy', type: 'string', value: enemy },
                { name: 'count', type: 'int', value: count },
                { name: 'interval', type: 'float', value: 0.8 },
            ];
        } else if (name === 'spawnAmbushTrigger'
            || name === 'spawnEncounterZone') {
            const isEncounter = name === 'spawnEncounterZone';
            let waves = null;
            if (isEncounter) {
                const wavesAnswer = prompt(
                    'Waves ( ; = next wave, type:count groups):',
                    'duck:3;turret:1,duck:2');
                if (wavesAnswer === null) return null;
                const parsed = parseEncounterWaves(wavesAnswer.trim());
                if (parsed.error) {
                    setStatus(`encounter not placed: ${parsed.error}`);
                    return null;
                }
                waves = wavesAnswer.trim();
            }
            const sizeAnswer = prompt(
                `${isEncounter ? 'Encounter' : 'Ambush'} zone size `
                + 'in tiles (widthxheight):',
                isEncounter ? '20x10' : '12x8');
            if (sizeAnswer === null) return null;
            const sizeMatch = sizeAnswer.toLowerCase()
                .match(/(\d+)\s*x\s*(\d+)/);
            const maxH = isEncounter ? 20 : 24;
            const zw = Math.max(2, Math.min(40,
                sizeMatch ? Number(sizeMatch[1]) : (isEncounter ? 20 : 12)));
            const zh = Math.max(2, Math.min(maxH,
                sizeMatch ? Number(sizeMatch[2]) : (isEncounter ? 10 : 8)));
            const linkAnswer = prompt(
                isEncounter
                    ? 'Wire link id driven on clear (blank = no wire out):'
                    : 'Wire link id driven when the zone is cleared:',
                isEncounter ? '' : 'a');
            if (linkAnswer === null) return null;
            const link = linkAnswer.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
            obj.properties = [
                { name: 'link', type: 'string', value: link },
                { name: 'width', type: 'int', value: zw },
                { name: 'height', type: 'int', value: zh },
                ...(isEncounter
                    ? [{ name: 'waves', type: 'string', value: waves }] : []),
            ];
        } else if (name === 'spawnCoopModule') {
            // Placed through the one touch dialog below
            // (openModuleDialog), never prompt(): module /
            // boss / size are selects with 44px+ targets, so
            // placement works on a phone without typing exact
            // keys. No choice = dialog cancelled/not opened.
            if (!moduleChoice) return null;
            const { moduleKey, boss, width, height, link }
                = moduleChoice;
            if (!MODULE_KEYS.includes(moduleKey)) {
                setStatus(`unknown module "${String(moduleKey).slice(0, 24)}" `
                    + '— module not placed');
                return null;
            }
            if (moduleKey === 'boss' && !isWireBossType(boss)) {
                setStatus(`unknown boss type "${String(boss).slice(0, 24)}" `
                    + '— module not placed');
                return null;
            }
            obj.properties = [
                { name: 'module', type: 'string', value: moduleKey },
                ...(moduleKey === 'boss'
                    ? [{ name: 'boss', type: 'string', value: boss }]
                    : []),
                { name: 'link', type: 'string',
                    value: String(link ?? '')
                        .replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) },
                { name: 'width', type: 'int',
                    value: Math.max(12, Math.min(40,
                        Math.round(width) || 28)) },
                { name: 'height', type: 'int',
                    value: Math.max(6, Math.min(20,
                        Math.round(height) || 12)) },
            ];
        } else if (name === 'spawnText') {
            const text = prompt('Sign text:', 'HELLO');
            if (text === null) return null;
            obj.text = { text, wrap: true };
        }
        return obj;
    }

    function placeObject(name, tx, ty) {
        if (mapMode(map) === 'race' && RACE_BANNED_NAMES.has(name)) {
            setStatus('race maps cannot contain enemies, bosses, '
                + 'spawners, ambush triggers, encounter zones '
                + 'or modules');
            return;
        }
        const objs = objects();
        // One spawn and one finish line: re-placing moves the old one.
        if (name === 'spawnPlayer' || name === 'spawnFinishLine') {
            const existing = objs.find((o) => o.name === name);
            if (existing) {
                pushUndo();
                existing.x = tx * TILE + TILE / 2;
                existing.y = ty * TILE + TILE / 2;
                afterEdit();
                return;
            }
        }
        if (name === 'spawnCoopModule') {
            openModuleDialog(tx, ty);
            return;
        }
        const obj = makeObject(name, tx, ty);
        if (!obj) return;
        insertPlacedObject(obj);
    }

    function insertPlacedObject(obj) {
        pushUndo();
        objects().push(obj);
        if (isDirectional(obj.name)
            || obj.name === 'spawnCoopModule') selected = obj;
        afterEdit();
        refreshDirRow();
    }

    // Encounter-module placement dialog: one touch sheet
    // (selects + link input, every target >=44px, card
    // scrolls internally in short landscape) replacing the
    // old chain of prompt()s. The tile tapped is remembered;
    // Place builds the object through makeObject so undo /
    // validation / autosave match every other placement.
    const moduleModal = root.querySelector('.ed-module-modal');
    const modModule = root.querySelector('[data-mod="module"]');
    const modBoss = root.querySelector('[data-mod="boss"]');
    const modWidth = root.querySelector('[data-mod="width"]');
    const modHeight = root.querySelector('[data-mod="height"]');
    const modLink = root.querySelector('[data-mod="link"]');
    let pendingModuleTile = null;
    let pendingModuleEdit = null; // existing module being edited
    let moduleDialogReturnFocus = null;
    let moduleDialogOpenedAt = 0;
    let moduleDialogTap = null;
    function syncModuleDialog() {
        modBoss.disabled = modModule.value !== 'boss';
    }
    modModule.addEventListener('change', syncModuleDialog);
    function openModuleDialog(tx, ty, editObj = null) {
        pendingModuleTile = { tx, ty };
        pendingModuleEdit = editObj;
        const title = root.querySelector('[data-mod="title"]');
        const placeBtn = root.querySelector(
            '[data-act="module-place"]');
        if (title) title.textContent = editObj
            ? 'Edit encounter module' : 'Place encounter module';
        if (placeBtn) placeBtn.textContent = editObj
            ? 'Save module' : 'Place module';
        if (editObj) {
            const prop = (n) => (editObj.properties || [])
                .find((pr) => pr.name === n)?.value;
            if (MODULE_KEYS.includes(prop('module'))) {
                modModule.value = prop('module');
            }
            if (isWireBossType(prop('boss'))) {
                modBoss.value = prop('boss');
            }
            modWidth.value = String(Math.max(12, Math.min(40,
                Math.round(prop('width')) || 28)));
            modHeight.value = String(Math.max(6, Math.min(20,
                Math.round(prop('height')) || 12)));
            modLink.value = String(prop('link') ?? '');
        }
        moduleDialogReturnFocus = document.activeElement;
        spaceDown = false;
        syncModuleDialog();
        moduleDialogOpenedAt = performance.now();
        moduleModal.hidden = false;
        modModule.focus();
    }
    function closeModuleDialog() {
        moduleModal.hidden = true;
        pendingModuleTile = null;
        pendingModuleEdit = null;
        if (moduleDialogReturnFocus?.isConnected) {
            moduleDialogReturnFocus.focus();
        }
        moduleDialogReturnFocus = null;
    }
    function confirmModuleDialog() {
        if (!pendingModuleTile) return;
        const { tx, ty } = pendingModuleTile;
        const editObj = pendingModuleEdit;
        const choice = {
            moduleKey: modModule.value,
            boss: modBoss.value,
            width: Number(modWidth.value),
            height: Number(modHeight.value),
            link: modLink.value,
        };
        const obj = makeObject('spawnCoopModule', tx, ty, choice);
        closeModuleDialog();
        if (!obj) return;
        if (editObj && objects().includes(editObj)) {
            // Edit in place: same object/id/position, new
            // module/boss/size/link props, one undo step.
            pushUndo();
            editObj.properties = obj.properties;
            selected = editObj;
            afterEdit();
            refreshDirRow();
            setStatus('encounter module updated — wire its '
                + 'clear link with the Wire tool, or Play '
                + 'to test it');
            return;
        }
        insertPlacedObject(obj);
        setStatus('encounter module placed — wire its clear '
            + 'link with the Wire tool, or Play to test it');
    }
    moduleModal.addEventListener('click', (e) => {
        // The tap that opened the dialog (canvas pointerdown)
        // still delivers its click to the modal now covering
        // that point — ignore that click (same spot, opening
        // beat) or the dialog cancels itself on touch. A fast
        // deliberate tap on Place/Cancel lands elsewhere and
        // still counts.
        if (performance.now() - moduleDialogOpenedAt < 350
            && moduleDialogTap
            && Math.hypot(e.clientX - moduleDialogTap.x,
                e.clientY - moduleDialogTap.y) < 32) return;
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'module-cancel' || e.target === moduleModal) {
            closeModuleDialog();
            setStatus('module placement cancelled');
        } else if (act === 'module-place') {
            confirmModuleDialog();
        }
    });

    function deleteObject(obj) {
        const objs = objects();
        const i = objs.indexOf(obj);
        if (i === -1) return;
        pushUndo();
        objs.splice(i, 1);
        if (selected === obj) selected = null;
        afterEdit();
        refreshDirRow();
    }

    // ----- maker's playground actions -----
    // Every mutation snapshots undo first, exactly like paint /
    // place / move, so stamps, paste and flip are all undoable
    // and redoable. Race mode strips enemy/boss objects from
    // bulk inserts (counted in the status line) instead of
    // landing an illegal map.
    const bulkOpts = () => ({
        race: mapMode(map) === 'race', enemyNames: RACE_BANNED_NAMES,
    });
    function copyRegion() {
        if (!region) { setStatus('drag a region first (Region tool)'); return; }
        clipboard = extractRegion(map, {
            x0: region.x, y0: region.y,
            x1: region.x + region.w - 1, y1: region.y + region.h - 1,
        });
        pasteArmed = false;
        refreshButtons();
        setStatus(clipboard
            ? `copied ${clipboard.w}×${clipboard.h} (${clipboard.objects.length} objects) — Paste, then tap`
            : 'nothing to copy');
        requestRender();
    }
    function armPaste() {
        if (!clipboard) { setStatus('copy a region first'); return; }
        pasteArmed = true;
        stampArmed = null;
        userTemplateArmed = null;
        resetTransform();
        refreshButtons();
        setStatus('tap the map to paste (Esc cancels)');
        requestRender();
    }
    function placeArmed(tx, ty) {
        if (pasteArmed && clipboard) {
            pushUndo();
            const res = pasteRegion(map, clipboard, tx, ty, bulkOpts());
            pasteArmed = false;
            region = normalizeRect(map, {
                x0: tx, y0: ty,
                x1: tx + clipboard.w - 1, y1: ty + clipboard.h - 1,
            });
            afterEdit();
            refreshButtons();
            setStatus(`pasted ${res.added} objects`
                + (res.stripped ? `, ${res.stripped} stripped (race/singleton)` : '')
                + (res.movedSingleton ? ', spawn/finish moved' : ''));
            return true;
        }
        if (stampArmed || userTemplateArmed) {
            const spec = stampArmed
                ? stampSpec(stampArmed)
                : userTemplates.find((u) => u.id === userTemplateArmed);
            const transform = { ...stampTransform };
            pushUndo();
            const res = spec
                ? applyTemplateSpec(map, spec, tx, ty,
                    { ...bulkOpts(), transform })
                : null;
            stampArmed = null;
            userTemplateArmed = null;
            resetTransform();
            if (res) {
                region = normalizeRect(map, {
                    x0: tx, y0: ty, x1: tx + res.w - 1, y1: ty + res.h - 1,
                });
            }
            afterEdit();
            refreshButtons();
            setStatus(res
                ? `${res.label} placed (${res.added} objects`
                    + (res.stripped ? `, ${res.stripped} stripped in race mode` : '')
                    + ') — edit it freely, undo to remove'
                : 'template failed');
            return true;
        }
        return false;
    }
    function flipSelection(axis) {
        // Armed template flips its transform (preview updates);
        // armed paste flips the clipboard in hand; otherwise the
        // region flips in place. All keep link wiring intact.
        if (stampArmed || userTemplateArmed) {
            if (axis === 'h') stampTransform.flipH = !stampTransform.flipH;
            else stampTransform.flipV = !stampTransform.flipV;
            refreshButtons();
            setStatus(`template flipped ${axis === 'h' ? '↔' : '↕'}`
                + `${transformLabel()} — tap the map to place`);
            requestRender();
            return;
        }
        if (pasteArmed && clipboard) {
            flipClipboard(clipboard, axis);
            setStatus(`clipboard flipped ${axis === 'h' ? '↔' : '↕'} — tap to paste`);
            requestRender();
            return;
        }
        if (!region) { setStatus('drag a region first (Region tool)'); return; }
        pushUndo();
        flipRegion(map, {
            x0: region.x, y0: region.y,
            x1: region.x + region.w - 1, y1: region.y + region.h - 1,
        }, axis);
        selected = null;
        afterEdit();
        refreshDirRow();
        setStatus(`region flipped ${axis === 'h' ? '↔' : '↕'}`);
    }
    function toggleDesign() {
        showDesign = !showDesign;
        design = showDesign
            ? computeDesignOverlay(map, ENEMY_SPAWN_NAMES) : null;
        refreshButtons();
        setStatus(showDesign
            ? 'design overlay: green reach, magenta unreachable, '
                + 'orange blind drops + aggro/LOS (boss = red ring)'
            : 'design overlay off');
        requestRender();
    }
    function generateBlueprint() {
        const seed = prompt(
            'Starter blueprint seed (same seed = same map):', 'starter-1');
        if (seed === null) return;
        if (!confirm('Replace the current map with a starter blueprint? '
            + 'Current map stays in undo history.')) return;
        region = null;
        pasteArmed = false;
        stampArmed = null;
        userTemplateArmed = null;
        resetTransform();
        replaceMap(generateStarterBlueprint(seed),
            `starter blueprint "${seed.trim() || 'starter-1'}" — make it yours`);
    }

    // ----- Editor Studio actions (wiring / biome / flow) -----
    // Wire tool: tap a source (switch/plate/ambush/encounter) and
    // a target (door/spawner/spikes/laser), either order. Both end
    // up sharing a link id — persisted in the map, drawn as a
    // coloured wire, synced in MP by the puzzle snapshot.
    function handleWireTap(wx, wy) {
        const hit = objectAt(wx, wy);
        if (!hit || (!WIRE_SOURCES.has(hit.name)
            && !WIRE_TARGETS.has(hit.name))) {
            wirePending = null;
            setStatus('wire: tap a switch, plate, ambush trigger, '
                + 'encounter zone or module, then a door, spawner, '
                + 'spikes or laser');
            refreshButtons();
            requestRender();
            return;
        }
        if (!wirePending) {
            wirePending = hit;
            selected = hit;
            setStatus(`wire: ${OBJECT_LABEL[hit.name] || hit.name} picked `
                + `— now tap ${WIRE_SOURCES.has(hit.name)
                    ? 'a door, spawner, spikes or laser'
                    : 'a switch, plate, ambush, encounter or module'} `
                + '(Esc cancels)');
            refreshButtons();
            refreshDirRow();
            requestRender();
            return;
        }
        if (hit === wirePending) {
            wirePending = null;
            setStatus('wire cancelled');
            refreshButtons();
            requestRender();
            return;
        }
        const [source, target] = WIRE_SOURCES.has(wirePending.name)
            ? [wirePending, hit] : [hit, wirePending];
        if (!WIRE_SOURCES.has(source.name) || !WIRE_TARGETS.has(target.name)) {
            // Same-kind second tap: re-pick instead of erroring.
            wirePending = hit;
            selected = hit;
            setStatus(`wire: ${OBJECT_LABEL[hit.name] || hit.name} picked `
                + '— now tap the other end');
            refreshButtons();
            requestRender();
            return;
        }
        pushUndo();
        const res = wireObjects(map, source.id, target.id);
        wirePending = null;
        if (res.error) {
            undoStack.pop(); // nothing changed; drop the snapshot
            setStatus(`wire failed: ${res.error}`);
        } else {
            selected = target;
            afterEdit();
            setStatus(`wired ${OBJECT_LABEL[source.name]} -> `
                + `${OBJECT_LABEL[target.name]} (link "${res.link}")`
                + (res.convertedKeyDoor
                    ? ' — key door converted to a link door' : ''));
        }
        refreshButtons();
        refreshDirRow();
        requestRender();
    }
    function unwireSelected() {
        if (!selected) { setStatus('select a wired object first (Move tool)'); return; }
        pushUndo();
        if (unwireObject(map, selected.id)) {
            afterEdit();
            setStatus(`unwired ${OBJECT_LABEL[selected.name] || selected.name}`);
        } else {
            undoStack.pop();
            setStatus('selected object has no wire');
        }
        refreshButtons();
    }
    function applyBiomeFromUi(withTrim) {
        const biomeId = biomeSelect.value;
        pushUndo();
        const res = applyBiome(map, biomeId);
        const trim = withTrim ? autoTrimDecor(map, biomeId) : null;
        afterEdit();
        refreshButtons();
        setStatus(res
            ? `${BIOMES[biomeId].label} biome applied `
                + `(${res.changed} wall tiles re-skinned`
                + (trim ? `, ${trim.changed} decor trim cells` : '')
                + ') — undo to revert'
            : 'biome failed');
    }
    function autoTrimFromUi() {
        const biomeId = biomeSelect.value;
        pushUndo();
        const trim = autoTrimDecor(map, biomeId);
        afterEdit();
        setStatus(trim
            ? `auto-trim (${BIOMES[biomeId].label}): `
                + `${trim.changed} decor cells — undo to revert`
            : 'auto-trim failed');
    }
    const flowRow = root.querySelector('[data-row="flow"]');
    function updateFlowHud() {
        flowStats = computeFlowStats(map, ENEMY_SPAWN_NAMES);
        const f = flowStats;
        const mins = Math.floor(f.estSeconds / 60);
        const secs = f.estSeconds % 60;
        const est = mins ? `${mins}m ${String(secs).padStart(2, '0')}s`
            : `${secs}s`;
        flowRow.textContent =
            `Flow (plain-jump model, no flap/wall-run): est clear ~${est}`
            + ` · route ${f.routeTiles} tiles`
            + ` · enemies ${f.enemyCount}`
            + (f.bossCount ? ` (${f.bossCount} boss)` : '')
            + ` · density ${f.densityPer100Surfaces}/100 surfaces`
            + ` · hottest window ${f.hottestWindow}`
            + ` · blind drops ${f.blindDrops}`
            + ` · unreachable surfaces ${f.unreachableSurfaces}`
            + (f.warnings.length
                ? ` · ⚠ ${f.warnings.join(' · ')}` : ' · ✓ no flow warnings');
    }
    function toggleFlow() {
        showFlow = !showFlow;
        flowRow.hidden = !showFlow;
        if (showFlow) updateFlowHud();
        refreshButtons();
        setStatus(showFlow
            ? 'flow HUD on (plain-jump model — flap/wall-run not modelled)'
            : 'flow HUD off');
    }
    // Play-test an encounter immediately: start just inside its
    // left gate (selected zone, else nearest to view centre).
    function playEncounter() {
        const zones = objects().filter((o) =>
            o.name === 'spawnEncounterZone'
            || o.name === 'spawnCoopModule');
        if (!zones.length) {
            setStatus('place an encounter zone or module first '
                + '(Puzzle palette)');
            return;
        }
        const zone = (selected && zones.includes(selected))
            ? selected
            : zones.reduce((best, o) =>
                Math.hypot(o.x - cam.x, o.y - cam.y)
                    < Math.hypot(best.x - cam.x, best.y - cam.y) ? o : best);
        const prop = (n) => (zone.properties || [])
            .find((pr) => pr.name === n)?.value;
        const zw = (Number(prop('width'))
            || (zone.name === 'spawnCoopModule' ? 28 : 20)) * TILE;
        const zh = (Number(prop('height'))
            || (zone.name === 'spawnCoopModule' ? 12 : 10)) * TILE;
        play(true, {
            x: zone.x - zw / 2 + 80,
            y: zone.y + zh / 2 - 64,
        });
    }


    // ----- templates + telegraph preview (Milestone 4) -----
    // The spec that a tap would place right now (transformed),
    // or null. Paste previews as a sparse spec; placing paste
    // still overwrites the full rect (pasteRegion semantics).
    function armedSpec() {
        if (stampArmed) {
            return transformSpec(stampSpec(stampArmed), stampTransform);
        }
        if (userTemplateArmed) {
            const t = userTemplates.find((u) => u.id === userTemplateArmed);
            return t ? transformSpec(t, stampTransform) : null;
        }
        if (pasteArmed && clipboard) return clipboardToSpec(clipboard);
        return null;
    }
    function resetTransform() {
        stampTransform = { flipH: false, flipV: false, rot: 0 };
    }
    function transformLabel() {
        const parts = [];
        if (stampTransform.flipH) parts.push('flipped ↔');
        if (stampTransform.flipV) parts.push('flipped ↕');
        if (stampTransform.rot) parts.push(`rotated ${stampTransform.rot * 90}°`);
        return parts.length ? ` (${parts.join(', ')})` : '';
    }
    function rotateArmed() {
        if (!stampArmed && !userTemplateArmed) {
            setStatus('arm a template first, then Rotate (R)');
            return;
        }
        // Module templates can't rotate 90° (dims would fail
        // server validation): say why, keep the transform.
        if ((stampTransform.rot + 1) % 2 === 1) {
            const raw = stampArmed ? stampSpec(stampArmed)
                : userTemplates.find(
                    (u) => u.id === userTemplateArmed);
            const blocked = moduleRotationBlock(raw);
            if (blocked) {
                setStatus(blocked);
                return;
            }
        }
        stampTransform.rot = (stampTransform.rot + 1) % 4;
        refreshButtons();
        setStatus(`template rotated ${stampTransform.rot * 90}°`
            + ' — tap the map to place (Esc cancels)');
        requestRender();
    }
    function persistUserTemplates() {
        try {
            localStorage.setItem(USER_TEMPLATES_KEY,
                serializeUserTemplates(userTemplates));
        } catch {
            setStatus('could not save template (storage full?)');
        }
    }
    function saveSelectionAsTemplate() {
        if (!region) {
            setStatus('drag a region first (Region tool), then save it');
            return;
        }
        if (userTemplates.length >= USER_TEMPLATE_CAPS.count) {
            setStatus(`template shelf full (${USER_TEMPLATE_CAPS.count})`
                + ' — delete one first');
            return;
        }
        const clip = extractRegion(map, {
            x0: region.x, y0: region.y,
            x1: region.x + region.w - 1, y1: region.y + region.h - 1,
        });
        const spec = clipboardToSpec(clip);
        if (!spec || (!spec.tiles.length && !spec.objects.length)) {
            setStatus('selection is empty — nothing to save');
            return;
        }
        if (spec.w > USER_TEMPLATE_CAPS.w || spec.h > USER_TEMPLATE_CAPS.h) {
            setStatus(`selection too big for a template `
                + `(max ${USER_TEMPLATE_CAPS.w}×${USER_TEMPLATE_CAPS.h} tiles)`);
            return;
        }
        const answer = prompt('Template name:',
            `My template ${userTemplates.length + 1}`);
        if (answer === null) return;
        const clean = sanitizeUserTemplate({
            ...spec,
            id: `user-${Date.now().toString(36)}`,
            label: answer,
        }, new Set(OBJECT_TYPES.map(([n]) => n)));
        if (!clean) { setStatus('template could not be saved'); return; }
        userTemplates.push(clean);
        persistUserTemplates();
        rebuildUserTemplateButtons();
        refreshButtons();
        setStatus(`saved template "${clean.label}" `
            + `(${clean.w}×${clean.h}, stored on this device only)`);
    }
    function deleteArmedUserTemplate() {
        if (!userTemplateArmed) return;
        const t = userTemplates.find((u) => u.id === userTemplateArmed);
        userTemplates = userTemplates
            .filter((u) => u.id !== userTemplateArmed);
        userTemplateArmed = null;
        resetTransform();
        persistUserTemplates();
        rebuildUserTemplateButtons();
        refreshButtons();
        setStatus(`deleted template "${t?.label ?? ''}"`);
        requestRender();
    }

    // Telegraph target: selected enemy/boss, selected spawner's
    // enemy type, selected encounter zone's first wave type, or
    // the enemy/boss type armed in the palette (preview at the
    // hover tile / view centre before placing).
    function spawnNameForType(type) {
        if (!type) return null;
        return `spawn${type[0].toUpperCase()}${type.slice(1)}`;
    }
    function telegraphTarget() {
        const prop = (o, n) => (o.properties || [])
            .find((pr) => pr.name === n)?.value;
        if (selected && ENEMY_SPAWN_NAMES.has(selected.name)) {
            return { name: selected.name, x: selected.x, y: selected.y,
                key: `sel-${selected.id}` };
        }
        if (selected && selected.name === 'spawnSpawner') {
            const name = spawnNameForType(prop(selected, 'enemy') || 'duck');
            if (name && ENEMY_SPAWN_NAMES.has(name)) {
                return { name, x: selected.x, y: selected.y,
                    key: `spawner-${selected.id}-${name}` };
            }
        }
        if (selected && selected.name === 'spawnEncounterZone') {
            const parsed = parseEncounterWaves(prop(selected, 'waves'));
            const first = parsed.waves?.[0]?.[0]?.type;
            const name = spawnNameForType(first);
            if (name && ENEMY_SPAWN_NAMES.has(name)) {
                return { name, x: selected.x, y: selected.y,
                    key: `zone-${selected.id}-${name}` };
            }
        }
        if (selected && selected.name === 'spawnCoopModule') {
            const type = prop(selected, 'module') === 'boss'
                ? prop(selected, 'boss') || 'miniboss'
                : prop(selected, 'module') === 'dividedChoir'
                    ? 'miniboss' : null;
            const name = type && spawnNameForType(type);
            if (name && ENEMY_SPAWN_NAMES.has(name)) {
                return { name, x: selected.x, y: selected.y,
                    key: `module-${selected.id}-${name}` };
            }
        }
        if (tool === 'object' && ENEMY_SPAWN_NAMES.has(objectType)) {
            const at = hoverTile && inBounds(hoverTile.x, hoverTile.y)
                ? { x: hoverTile.x * TILE + TILE / 2,
                    y: hoverTile.y * TILE + TILE / 2 }
                : { x: cam.x, y: cam.y };
            return { name: objectType, ...at, key: `palette-${objectType}` };
        }
        return null;
    }
    function drawTelegraphShapes(preview, phase) {
        const live = phase === 'live';
        const punish = phase === 'punish';
        for (const sh of preview.shapes) {
            const safe = sh.kind === 'safeRect' || sh.kind === 'safeCircle';
            const color = safe ? '#4ade80' : preview.color;
            ctx.save();
            ctx.globalAlpha = punish ? 0.35 : 1;
            ctx.fillStyle = color;
            ctx.strokeStyle = live && !safe ? '#ffffff' : color;
            ctx.lineWidth = (live ? 4 : 3) / cam.zoom;
            if (phase === 'telegraph') {
                ctx.setLineDash([12 / cam.zoom, 8 / cam.zoom]);
            }
            const fillAlpha = live ? 0.42 : punish ? 0.06 : 0.16;
            const path = () => {
                ctx.beginPath();
                if (sh.kind === 'rect' || sh.kind === 'safeRect') {
                    ctx.rect(sh.x0, sh.y0, sh.x1 - sh.x0, sh.y1 - sh.y0);
                } else if (sh.kind === 'circle' || sh.kind === 'safeCircle') {
                    ctx.arc(sh.cx, sh.cy, sh.r, 0, Math.PI * 2);
                } else if (sh.kind === 'ring') {
                    ctx.arc(sh.cx, sh.cy, sh.rOut, 0, Math.PI * 2);
                    ctx.moveTo(sh.cx + sh.rIn, sh.cy);
                    ctx.arc(sh.cx, sh.cy, sh.rIn, 0, Math.PI * 2, true);
                } else if (sh.kind === 'polygon') {
                    sh.pts.forEach((pt, i) => {
                        if (i === 0) ctx.moveTo(pt.x, pt.y);
                        else ctx.lineTo(pt.x, pt.y);
                    });
                    ctx.closePath();
                } else if (sh.kind === 'diamond') {
                    ctx.moveTo(sh.cx, sh.cy - sh.r);
                    ctx.lineTo(sh.cx + sh.r, sh.cy);
                    ctx.lineTo(sh.cx, sh.cy + sh.r);
                    ctx.lineTo(sh.cx - sh.r, sh.cy);
                    ctx.closePath();
                }
            };
            path();
            ctx.save();
            ctx.globalAlpha = punish ? 0.08 : fillAlpha;
            ctx.fillStyle = color;
            ctx.fill();
            ctx.restore();
            path();
            ctx.stroke();
            ctx.restore();
            if (safe) {
                const cx = sh.cx ?? (sh.x0 + sh.x1) / 2;
                const cy = sh.cy ?? (sh.y0 + sh.y1) / 2;
                ctx.fillStyle = '#4ade80';
                ctx.font = `bold ${Math.max(12, 13 / Math.min(cam.zoom, 1))}px system-ui`;
                ctx.textAlign = 'center';
                ctx.fillText('SAFE', cx, cy);
            }
        }
        if (punish) {
            ctx.fillStyle = '#fde68a';
            ctx.font = `bold ${Math.max(13, 14 / Math.min(cam.zoom, 1))}px system-ui`;
            ctx.textAlign = 'center';
            const t = telegraphTarget();
            if (t) ctx.fillText('PUNISH WINDOW', t.x, t.y - 70);
        }
    }
    // Telegraph controls row: play/pause, scrub, pattern cycle,
    // facing flip, phase readout. Rebuilt only when the target
    // changes; the scrub/label update in place while playing.
    const telegraphRow = root.querySelector('[data-row="telegraph"]');
    let teleEls = null;
    function refreshTelegraphRow() {
        const target = telegraphTarget();
        if (!target) {
            telegraphRow.hidden = true;
            telegraph.targetKey = '';
            return;
        }
        const preview = telegraphPreviewFor(target.name, target.x, target.y,
            { dir: telegraph.dir, code: telegraph.code });
        if (!preview) { telegraphRow.hidden = true; return; }
        telegraphRow.hidden = false;
        if (telegraph.targetKey !== target.key) {
            telegraph.targetKey = target.key;
            telegraph.tMs = 0;
            telegraph.code = 0;
            telegraphRow.replaceChildren();
            rowLabel(telegraphRow, 'Telegraph');
            const playBtn = addButton(telegraphRow, '⏸ Pause',
                'Pause/resume the telegraph preview loop', () => {
                    telegraph.playing = !telegraph.playing;
                    playBtn.textContent = telegraph.playing
                        ? '⏸ Pause' : '▶ Play';
                    requestRender();
                });
            const scrub = document.createElement('input');
            scrub.type = 'range';
            scrub.className = 'ed-tele-scrub';
            scrub.setAttribute('aria-label', 'Scrub telegraph preview');
            scrub.min = '0';
            scrub.step = '10';
            // Scrubbing pauses playback (fix 11): the loop
            // used to keep advancing tMs under the user's
            // thumb, fighting the scrub position.
            const pauseForScrub = () => {
                if (!telegraph.playing) return;
                telegraph.playing = false;
                playBtn.textContent = '▶ Play';
            };
            scrub.addEventListener('pointerdown', pauseForScrub);
            scrub.addEventListener('input', () => {
                pauseForScrub();
                telegraph.tMs = Number(scrub.value) || 0;
                updateTelegraphLabel();
                requestRender();
            });
            telegraphRow.appendChild(scrub);
            let patternBtn = null;
            if (preview.codes > 1) {
                patternBtn = addButton(telegraphRow, 'Next pattern',
                    'Cycle the pattern variant (safe column / tier / shift)',
                    () => {
                        telegraph.code = (telegraph.code + 1) % preview.codes;
                        updateTelegraphLabel();
                        requestRender();
                    });
            }
            addButton(telegraphRow, '⇋ Facing',
                'Preview facing the other way', () => {
                    telegraph.dir = -telegraph.dir;
                    requestRender();
                });
            const label = document.createElement('span');
            label.className = 'ed-tele-label';
            telegraphRow.appendChild(label);
            teleEls = { playBtn, scrub, label, patternBtn };
        }
        if (teleEls) {
            teleEls.scrub.max = String(preview.totalMs);
            if (document.activeElement !== teleEls.scrub) {
                teleEls.scrub.value = String(Math.floor(telegraph.tMs));
            }
        }
        updateTelegraphLabel(preview);
        startTelegraphLoop();
    }
    function updateTelegraphLabel(previewArg = null) {
        if (!teleEls) return;
        const target = telegraphTarget();
        if (!target) return;
        const preview = previewArg ?? telegraphPreviewFor(
            target.name, target.x, target.y,
            { dir: telegraph.dir, code: telegraph.code });
        if (!preview) return;
        const ph = telegraphPhaseAt(preview, telegraph.tMs);
        const phaseText = ph.phase === 'telegraph'
            ? `telegraph ${preview.windupMs}ms (dashed = safe to cross)`
            : ph.phase === 'live'
                ? `LIVE ${preview.liveMs}ms`
                : `punish window ${preview.recoilMs}ms`;
        teleEls.label.textContent =
            `${preview.label} · ${preview.exact ? 'exact' : 'APPROXIMATE'}`
            + ` · ${phaseText} · ${preview.verb}`
            + (preview.codes > 1
                ? ` · pattern ${(telegraph.code % preview.codes) + 1}/${preview.codes}`
                : '');
        teleEls.label.title = preview.note;
    }
    function startTelegraphLoop() {
        if (telegraph.raf) return;
        telegraph.lastTs = performance.now();
        const tick = (ts) => {
            telegraph.raf = 0;
            if (playing || telegraphRow.hidden) return;
            const dt = Math.min(100, ts - telegraph.lastTs);
            telegraph.lastTs = ts;
            if (telegraph.playing) {
                const target = telegraphTarget();
                const preview = target && telegraphPreviewFor(
                    target.name, target.x, target.y,
                    { dir: telegraph.dir, code: telegraph.code });
                if (preview) {
                    telegraph.tMs = (telegraph.tMs + dt) % preview.totalMs;
                    if (teleEls
                        && document.activeElement !== teleEls.scrub) {
                        teleEls.scrub.value = String(Math.floor(telegraph.tMs));
                    }
                    updateTelegraphLabel(preview);
                    requestRender();
                }
            }
            telegraph.raf = requestAnimationFrame(tick);
        };
        telegraph.raf = requestAnimationFrame(tick);
    }

    // ----- pointer input (paint / pan / pinch) -----
    const pointers = new Map();
    let stroke = null;   // {kind:'paint'|'erase', lastTx,lastTy, snapped}
    let panDrag = null;  // {sx, sy, camX, camY}
    let moveDrag = null; // {obj, snapped}
    let pinch = null;    // {dist, midX, midY}
    let spaceDown = false;

    function eventTile(e) {
        const r = canvas.getBoundingClientRect();
        const w = screenToWorld(e.clientX - r.left, e.clientY - r.top);
        return { wx: w.x, wy: w.y, tx: Math.floor(w.x / TILE), ty: Math.floor(w.y / TILE) };
    }

    function strokeTo(tx, ty) {
        // Interpolate between the last tile and this one so fast drags
        // don't leave gaps.
        const steps = Math.max(Math.abs(tx - stroke.lastTx),
            Math.abs(ty - stroke.lastTy), 1);
        let changed = false;
        for (let i = 0; i <= steps; i++) {
            const x = Math.round(stroke.lastTx + (tx - stroke.lastTx) * i / steps);
            const y = Math.round(stroke.lastTy + (ty - stroke.lastTy) * i / steps);
            if (stroke.kind === 'paint') {
                // Painting lava/walls clears the other collision layer
                // at that tile so a tile is never both stone and lava.
                if (paintLayer === 'walls') changed = setTile(x, y, 'walls2', 0) || changed;
                if (paintLayer === 'walls2') changed = setTile(x, y, 'walls', 0) || changed;
                changed = setTile(x, y, paintLayer, brushGid) || changed;
            } else {
                changed = eraseTile(x, y) || changed;
            }
        }
        stroke.lastTx = tx;
        stroke.lastTy = ty;
        if (changed) {
            // Lazy snapshot: only strokes that actually change a tile
            // earn an undo entry (the pre-stroke state was captured
            // on pointerdown).
            if (!stroke.snapped) {
                pushUndoSnapshot(stroke.before);
                stroke.snapped = true;
            }
            afterEdit();
        }
    }

    canvas.addEventListener('pointerdown', (e) => {
        moduleDialogTap = { x: e.clientX, y: e.clientY };
        canvas.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 2) {
            // Second finger: pinch takes over, current stroke ends
            // (tiles already painted stay painted).
            stroke = null;
            panDrag = null;
            moveDrag = null;
            regionDrag = null;
            const [a, b] = [...pointers.values()];
            pinch = {
                dist: Math.hypot(a.x - b.x, a.y - b.y),
                midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2,
            };
            return;
        }
        const { wx, wy, tx, ty } = eventTile(e);
        // Armed paste/stamp: a plain tap places it, whatever the
        // current tool. Pan/space/right-click still win.
        if ((pasteArmed || stampArmed || userTemplateArmed) && e.button === 0
            && !spaceDown && tool !== 'pan' && inBounds(tx, ty)) {
            placeArmed(tx, ty);
            return;
        }
        const wantPan = tool === 'pan' || spaceDown || e.button === 1;
        if (wantPan) {
            panDrag = { sx: e.clientX, sy: e.clientY, camX: cam.x, camY: cam.y };
            return;
        }
        if (e.button === 2 || tool === 'erase') {
            const obj = objectAt(wx, wy);
            if (obj && e.button !== 2) { deleteObject(obj); return; }
            stroke = {
                kind: 'erase', lastTx: tx, lastTy: ty, snapped: false,
                before: JSON.stringify(map),
            };
            strokeTo(tx, ty);
            return;
        }
        if (tool === 'paint') {
            stroke = {
                kind: 'paint', lastTx: tx, lastTy: ty, snapped: false,
                before: JSON.stringify(map),
            };
            strokeTo(tx, ty);
        } else if (tool === 'object') {
            if (inBounds(tx, ty)) placeObject(objectType, tx, ty);
        } else if (tool === 'region') {
            regionDrag = { x0: tx, y0: ty };
            region = normalizeRect(map, { x0: tx, y0: ty, x1: tx, y1: ty });
            refreshButtons();
            requestRender();
        } else if (tool === 'wire') {
            handleWireTap(wx, wy);
        } else if (tool === 'select') {
            const hit = objectAt(wx, wy);
            // Tapping the already-selected directional object rotates
            // it 45 degrees instead of starting a drag.
            if (hit && hit === selected && isDirectional(hit.name)) {
                setSelectedDir(dirAngleRad(hit) * 180 / Math.PI + 45);
                return;
            }
            selected = hit;
            if (selected) moveDrag = { obj: selected, snapped: false };
            refreshDirRow();
            refreshTelegraphRow();
            refreshButtons();
            requestRender();
        }
    });

    canvas.addEventListener('pointermove', (e) => {
        const prev = pointers.get(e.pointerId);
        if (prev) { prev.x = e.clientX; prev.y = e.clientY; }
        const { wx, wy, tx, ty } = eventTile(e);
        hoverTile = { x: tx, y: ty };
        if (pinch && pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            const midX = (a.x + b.x) / 2;
            const midY = (a.y + b.y) / 2;
            zoomAt(midX, midY, dist / pinch.dist);
            cam.x -= (midX - pinch.midX) / cam.zoom;
            cam.y -= (midY - pinch.midY) / cam.zoom;
            pinch = { dist, midX, midY };
            requestRender();
            return;
        }
        if (panDrag) {
            cam.x = panDrag.camX - (e.clientX - panDrag.sx) / cam.zoom;
            cam.y = panDrag.camY - (e.clientY - panDrag.sy) / cam.zoom;
            requestRender();
        } else if (stroke) {
            strokeTo(tx, ty);
        } else if (regionDrag) {
            region = normalizeRect(map, {
                x0: regionDrag.x0, y0: regionDrag.y0, x1: tx, y1: ty,
            });
            setStatus(region
                ? `region ${region.w}×${region.h} — Copy / Flip ↔ ↕`
                : '');
            requestRender();
        } else if (moveDrag) {
            // Snap to tile centres, same as placement (placeObject).
            // Undo snapshot only once the object actually moves, so
            // a tap-select doesn't pollute the stack with a no-op.
            const nx = Math.floor(wx / TILE) * TILE + TILE / 2;
            const ny = Math.floor(wy / TILE) * TILE + TILE / 2;
            if (nx !== moveDrag.obj.x || ny !== moveDrag.obj.y) {
                if (!moveDrag.snapped) { pushUndo(); moveDrag.snapped = true; }
                moveDrag.obj.x = nx;
                moveDrag.obj.y = ny;
                afterEdit();
            }
        } else {
            setStatus();
            requestRender();
        }
    });

    const endPointer = (e) => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 0) {
            stroke = null;
            panDrag = null;
            moveDrag = null;
            if (regionDrag) {
                regionDrag = null;
                refreshButtons();
                setStatus(region
                    ? `region ${region.w}×${region.h} selected — Copy / Flip ↔ ↕`
                    : '');
            }
        }
    };
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    function zoomAt(clientX, clientY, factor) {
        const r = canvas.getBoundingClientRect();
        const before = screenToWorld(clientX - r.left, clientY - r.top);
        cam.zoom = Math.max(0.05, Math.min(4, cam.zoom * factor));
        const after = screenToWorld(clientX - r.left, clientY - r.top);
        cam.x += before.x - after.x;
        cam.y += before.y - after.y;
        requestRender();
    }

    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });

    // ----- toolbar / palette -----
    const toolsRow = root.querySelector('[data-row="tools"]');
    const objectsRow = root.querySelector('[data-row="objects"]');

    function addButton(row, label, title, onClick) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        if (title) btn.title = title;
        // Glyph-only buttons (zoom −/+, direction arrows) get
        // their title as the accessible name; title alone is not
        // reliably announced.
        if (title && label && !/[\p{L}\p{N}]/u.test(label)) {
            btn.setAttribute('aria-label', title);
        }
        btn.addEventListener('click', onClick);
        row.appendChild(btn);
        return btn;
    }
    function rowLabel(row, text) {
        const span = document.createElement('span');
        span.className = 'ed-row-label';
        span.textContent = text;
        row.appendChild(span);
    }

    const toolButtons = {};
    rowLabel(toolsRow, 'Tool');
    for (const [name, label, title] of [
        ['paint', '🖌 Paint', 'Paint tiles (B)'],
        ['erase', '⌫ Erase', 'Erase tiles / tap object to remove (E)'],
        ['select', '✥ Move', 'Select + drag objects (V)'],
        ['region', '⬚ Region', 'Drag-select a region to copy / flip (M)'],
        ['wire', '🔌 Wire', 'Wire a switch/plate/ambush/encounter/module to a door/spawner/hazard: tap both ends (W)'],
        ['pan', '✋ Pan', 'Drag to pan (H, or two fingers)'],
    ]) {
        toolButtons[name] = addButton(toolsRow, label, title,
            () => setTool(name));
    }
    rowLabel(toolsRow, 'Brush');
    const stoneBtn = addButton(toolsRow, 'Stone', 'Stone wall (gid 157)', () => {
        paintLayer = 'walls'; brushGid = STONE_GID; setTool('paint');
    });
    const lavaBtn = addButton(toolsRow, 'Lava', 'Lava (gid 329)', () => {
        paintLayer = 'walls2'; brushGid = LAVA_GID; setTool('paint');
    });
    const tilesBtn = addButton(toolsRow, 'Tiles…', 'Pick any tile from the tilesheet',
        () => openPicker());
    rowLabel(toolsRow, 'Layer');
    const layerButtons = {};
    for (const [name, label] of [['walls', 'Walls'], ['walls2', 'Lava'], ['layer2', 'Decor']]) {
        layerButtons[name] = addButton(toolsRow, label, `Paint on ${name}`, () => {
            paintLayer = name;
            if (name === 'walls' && brushGid === LAVA_GID) brushGid = STONE_GID;
            if (name === 'walls2' && brushGid === STONE_GID) brushGid = LAVA_GID;
            setTool('paint');
        });
    }
    rowLabel(toolsRow, 'View');
    const gridBtn = addButton(toolsRow, 'Grid', 'Toggle grid (G)', () => {
        showGrid = !showGrid; refreshButtons(); requestRender();
    });
    const clearanceBtn = addButton(toolsRow, 'Clearance',
        'Toggle clearance overlay (C): red = headroom < body+1 tile, '
        + 'orange = step rise > 2 or 1-tile shaft', () => {
            showClearance = !showClearance;
            refreshButtons(); setStatus(); requestRender();
        });
    const ghostBtn = addButton(toolsRow, 'Ghost',
        'Toggle last play-test path overlay', () => {
            showGhost = !showGhost; refreshButtons(); setStatus(); requestRender();
        });
    const clearGhostBtn = addButton(toolsRow, 'Clear ghost',
        'Discard the last play-test path', () => {
            ghostPoints = [];
            ghostAnalysis = analyzeGhost(ghostPoints);
            try { localStorage.removeItem(GHOST_KEY); } catch { /* ignore */ }
            refreshButtons(); setStatus(); requestRender();
        });
    addButton(toolsRow, '−', 'Zoom out', () => zoomStep(1 / 1.3));
    addButton(toolsRow, '+', 'Zoom in', () => zoomStep(1.3));
    addButton(toolsRow, 'Fit', 'Fit map / jump to spawn', fitCamera);
    const deleteBtn = addButton(toolsRow, 'Delete object',
        'Delete the selected object (Del)', () => {
            if (selected) deleteObject(selected);
        });

    // Maker row: region clipboard, design overlay, stamps,
    // blueprint. Horizontally scrollable like the tools row so
    // 360px keeps 44px targets; stamps arm a placement tap.
    const makerRow = root.querySelector('[data-row="maker"]');
    rowLabel(makerRow, 'Maker');
    const copyBtn = addButton(makerRow, 'Copy',
        'Copy the selected region (Ctrl+C)', copyRegion);
    const pasteBtn = addButton(makerRow, 'Paste',
        'Paste the copied region: tap where it lands (Ctrl+V)', armPaste);
    const flipHBtn = addButton(makerRow, 'Flip ↔',
        'Mirror the region (or armed clipboard) left-right (F)',
        () => flipSelection('h'));
    const flipVBtn = addButton(makerRow, 'Flip ↕',
        'Mirror the region (or armed clipboard) top-bottom (Shift+F)',
        () => flipSelection('v'));
    const designBtn = addButton(makerRow, 'Design',
        'Toggle design overlay: jump reach, blind drops, '
        + 'enemy aggro/LOS cones (O)', toggleDesign);
    // Templates row (Milestone 4): encounter/co-op set-pieces
    // with ghost preview before placing, flip (F / Shift+F)
    // and rotate (R) while armed, plus the user's own saved
    // selections (localStorage only). Scrollable, 44px targets.
    const templatesRow = root.querySelector('[data-row="templates"]');
    rowLabel(templatesRow, 'Templates');
    // Short-landscape collapse (Milestone A fix 11): the
    // templates + telegraph rows are hidden behind this
    // toggle at <=520px height (editor.css), so the canvas
    // keeps its space; portrait/desktop never see the toggle.
    const collapseToggle = root.querySelector(
        '.ed-collapse-toggle');
    collapseToggle?.addEventListener('click', () => {
        const open = root.classList.toggle('ed-rows-open');
        collapseToggle.setAttribute('aria-expanded',
            String(open));
        collapseToggle.textContent = open
            ? '▾ Templates / Telegraph'
            : '▸ Templates / Telegraph';
        requestRender();
    });
    const templateDetail = root.querySelector(
        '[data-row="template-detail"]');
    const stampButtons = {};
    for (const stamp of STAMPS) {
        const spec = stampSpec(stamp.id);
        const coop = COOP_EDITOR_TEMPLATES
            .find((t) => t.encounter === stamp.encounter);
        stampButtons[stamp.id] = addButton(templatesRow,
            `⬚ ${stamp.label}`,
            `Place the ${stamp.label} template (${spec.w}×${spec.h} tiles): `
            + `${stamp.blurb}. Preview follows your tap; `
            + 'F flips, R rotates, Esc cancels.'
            + (coop ? ` Solo: ${coop.soloFallback} Co-op: ${coop.coop}` : ''),
            () => {
                stampArmed = stampArmed === stamp.id ? null : stamp.id;
                pasteArmed = false;
                userTemplateArmed = null;
                resetTransform();
                refreshButtons();
                setStatus(stampArmed
                    ? `${stamp.label}: ${stamp.blurb} — tap the map `
                        + 'to place (F flip, R rotate, Esc cancels)'
                    : 'template cancelled');
                requestRender();
            });
    }
    const rotateBtn = addButton(templatesRow, '⟳ Rotate',
        'Rotate the armed template 90° (R)', rotateArmed);
    const saveTemplateBtn = addButton(templatesRow, '★ Save selection',
        'Save the selected region as your own reusable template '
        + '(stored on this device only)', saveSelectionAsTemplate);
    const deleteTemplateBtn = addButton(templatesRow, '✕ Delete template',
        'Delete the armed user template', deleteArmedUserTemplate);
    const userTemplateButtons = {};
    function rebuildUserTemplateButtons() {
        for (const btn of Object.values(userTemplateButtons)) btn.remove();
        for (const key of Object.keys(userTemplateButtons)) {
            delete userTemplateButtons[key];
        }
        for (const t of userTemplates) {
            const btn = addButton(templatesRow, `★ ${t.label}`,
                `Place your "${t.label}" template (${t.w}×${t.h} tiles). `
                + 'F flips, R rotates, Esc cancels.',
                () => {
                    userTemplateArmed = userTemplateArmed === t.id
                        ? null : t.id;
                    stampArmed = null;
                    pasteArmed = false;
                    resetTransform();
                    refreshButtons();
                    setStatus(userTemplateArmed
                        ? `"${t.label}" armed — tap the map to place `
                            + '(F flip, R rotate, Esc cancels)'
                        : 'template cancelled');
                    requestRender();
                });
            userTemplateButtons[t.id] = btn;
        }
    }
    rebuildUserTemplateButtons();
    const unwireBtn = addButton(makerRow, 'Unwire',
        'Remove the wire from the selected object', unwireSelected);
    addButton(makerRow, '✦ Blueprint',
        'Generate an editable starter blueprint (spawn, route, '
        + 'finish, hazards, enemies) from a seed', generateBlueprint);

    // Studio row: biome themes, auto-trim, flow HUD, encounter
    // play-test. Scrollable like the maker row; 44px targets.
    const studioRow = root.querySelector('[data-row="studio"]');
    rowLabel(studioRow, 'Studio');
    const biomeSelect = document.createElement('select');
    biomeSelect.setAttribute('aria-label', 'Biome theme');
    for (const [id, biome] of Object.entries(BIOMES)) {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = biome.label;
        opt.title = biome.blurb;
        biomeSelect.appendChild(opt);
    }
    biomeSelect.value = mapBiome(map) || 'ruins';
    studioRow.appendChild(biomeSelect);
    const biomeBtn = addButton(studioRow, '🎨 Apply biome',
        'One-click theme: re-skin plain wall tiles + auto-trim decor '
        + '(geometry unchanged, undoable)',
        () => applyBiomeFromUi(true));
    const trimBtn = addButton(studioRow, '✂ Auto-trim',
        'Decor trim pass only: sparse tufts on wall surfaces '
        + '(non-colliding layer, undoable)', autoTrimFromUi);
    const flowBtn = addButton(studioRow, '📈 Flow',
        'Live flow/difficulty HUD: est clear time, enemy density, '
        + 'blind drops + reachability (plain-jump model)', toggleFlow);
    const encounterBtn = addButton(studioRow, '▶ Encounter',
        'Play-test the selected/nearest encounter zone/module from inside '
        + 'its gate', playEncounter);

    function zoomStep(factor) {
        const r = canvas.getBoundingClientRect();
        zoomAt(r.left + r.width / 2, r.top + r.height / 2, factor);
    }

    const categoriesRow = root.querySelector('[data-row="categories"]');
    rowLabel(categoriesRow, 'Place');
    let activeCategory = 'Basics';
    let paletteQuery = '';
    const categoryButtons = {};
    for (const [category] of OBJECT_CATEGORIES) {
        categoryButtons[category] = addButton(categoriesRow, category,
            `${category} objects`, () => {
                activeCategory = category;
                refreshCategory();
            });
    }
    // Map mode choice (Adventure/Race), mirrored in the publish
    // modal. Race hides the Enemies/Bosses tabs and shows a badge.
    rowLabel(categoriesRow, 'Mode');
    const modeSelect = document.createElement('select');
    modeSelect.setAttribute('aria-label', 'Map mode');
    for (const [value, label] of [['adventure', 'Adventure'],
        ['race', 'Race (no enemies)']]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        modeSelect.appendChild(opt);
    }
    categoriesRow.appendChild(modeSelect);
    // Palette search: filters across all categories by label, spawn
    // name, or hint (e.g. "bell" finds Bellcrab + Bellwright).
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Search objects…';
    searchInput.setAttribute('aria-label', 'Search placeable objects');
    searchInput.className = 'ed-search';
    searchInput.addEventListener('input', () => {
        paletteQuery = searchInput.value.trim().toLowerCase();
        refreshCategory();
    });
    categoriesRow.appendChild(searchInput);
    const pubModeSelect = root.querySelector('[data-pub="mode"]');
    const modeBadge = root.querySelector('[data-mode-badge]');
    function refreshModeUI() {
        const mode = mapMode(map);
        // A loaded boss map gets a Boss option so the selects tell
        // the truth; it is not offered for new maps.
        for (const sel of [modeSelect, pubModeSelect]) {
            if (mode === 'boss'
                && !sel.querySelector('option[value="boss"]')) {
                const opt = document.createElement('option');
                opt.value = 'boss';
                opt.textContent = 'Boss';
                sel.appendChild(opt);
            }
            sel.value = mode;
        }
        modeBadge.hidden = mode === 'adventure';
        modeBadge.textContent = mode.toUpperCase();
        categoryButtons.Enemies.hidden = mode === 'race';
        categoryButtons.Bosses.hidden = mode === 'race';
        if (mode === 'race'
            && (activeCategory === 'Enemies' || activeCategory === 'Bosses')) {
            activeCategory = 'Basics';
        }
        refreshCategory();
    }
    function setMode(next) {
        if (mapMode(map) === next) { refreshModeUI(); return; }
        pushUndo();
        setMapMode(map, next);
        if (next === 'race' && tool === 'object'
            && RACE_BANNED_NAMES.has(objectType)) setTool('paint');
        afterEdit();
        refreshModeUI();
        setStatus(next === 'race'
            ? 'race mode: no enemies or bosses' : `${next} mode`);
    }
    modeSelect.addEventListener('change', () => setMode(modeSelect.value));
    pubModeSelect.addEventListener('change', () => {
        setMode(pubModeSelect.value);
        refreshPublishClear();
    });

    // Visual active state and aria-pressed always move together.
    function setActive(btn, on) {
        btn.classList.toggle('ed-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    function refreshCategory() {
        const inCategory = new Set(
            OBJECT_CATEGORIES.find(([c]) => c === activeCategory)?.[1] ?? []);
        const race = mapMode(map) === 'race';
        for (const [name, btn] of Object.entries(objectButtons)) {
            if (paletteQuery) {
                const meta = OBJECT_TYPES.find(([n]) => n === name);
                const hay = `${name} ${meta?.[1] ?? ''} ${meta?.[5] ?? ''}`.toLowerCase();
                // Search crosses categories but never resurrects
                // enemies/bosses in race mode.
                btn.hidden = !hay.includes(paletteQuery)
                    || (race && RACE_BANNED_NAMES.has(name));
            } else {
                btn.hidden = !inCategory.has(name)
                    || (race && STUDIO_RACE_BANNED.has(name));
            }
        }
        for (const [category, btn] of Object.entries(categoryButtons)) {
            setActive(btn, category === activeCategory);
        }
    }
    const objectButtons = {};
    for (const [name, label, color, , icon, hint] of OBJECT_TYPES) {
        const btn = addButton(objectsRow, '', hint, () => {
            objectType = name;
            setTool('object');
        });
        btn.className = 'ed-obj-btn';
        const iconEl = document.createElement('span');
        iconEl.className = 'ed-obj-icon';
        iconEl.textContent = icon;
        iconEl.style.color = color;
        const labelEl = document.createElement('span');
        labelEl.className = 'ed-obj-label';
        labelEl.textContent = label;
        btn.append(iconEl, labelEl);
        objectButtons[name] = btn;
    }

    refreshModeUI();

    // Direction controls for the selected fan/laser/portal: 8 arrow
    // buttons set the aim directly; Rotate steps 45 degrees.
    const dirRow = root.querySelector('[data-row="direction"]');
    const moduleRow = root.querySelector(
        '[data-row="module-edit"]');
    // Selected-module touch row (Milestone C): editing a
    // placed module used to mean delete + re-place through
    // the dialog. Now: Edit reopens the same dialog prefilled,
    // W/H steppers resize by a tile, arrows nudge by a tile —
    // every control a 44px row button, no typing, no drag
    // precision needed on a phone. All undoable.
    function refreshModuleRow() {
        moduleRow.replaceChildren();
        if (!selected || selected.name !== 'spawnCoopModule') {
            moduleRow.hidden = true;
            return;
        }
        moduleRow.hidden = false;
        const prop = (n) => (selected.properties || [])
            .find((pr) => pr.name === n);
        const w = Math.round(prop('width')?.value) || 28;
        const h = Math.round(prop('height')?.value) || 12;
        rowLabel(moduleRow,
            `Module ${prop('module')?.value ?? '?'} ${w}×${h}:`);
        addButton(moduleRow, '✎ Edit module',
            'Edit module type, boss, size and wire link', () => {
                openModuleDialog(
                    Math.floor(selected.x / TILE),
                    Math.floor(selected.y / TILE), selected);
            });
        const resize = (dw, dh) => {
            pushUndo();
            const wp = prop('width'), hp = prop('height');
            if (wp) wp.value = Math.max(12,
                Math.min(40, w + dw));
            if (hp) hp.value = Math.max(6,
                Math.min(20, h + dh));
            afterEdit();
            refreshModuleRow();
        };
        addButton(moduleRow, 'W−', 'Narrow module by 1 tile',
            () => resize(-1, 0));
        addButton(moduleRow, 'W+', 'Widen module by 1 tile',
            () => resize(1, 0));
        addButton(moduleRow, 'H−', 'Shorten module by 1 tile',
            () => resize(0, -1));
        addButton(moduleRow, 'H+', 'Taller module by 1 tile',
            () => resize(0, 1));
        const nudge = (dx, dy) => {
            pushUndo();
            selected.x += dx * TILE;
            selected.y += dy * TILE;
            afterEdit();
            refreshModuleRow();
        };
        addButton(moduleRow, '←', 'Nudge module left 1 tile',
            () => nudge(-1, 0));
        addButton(moduleRow, '↑', 'Nudge module up 1 tile',
            () => nudge(0, -1));
        addButton(moduleRow, '↓', 'Nudge module down 1 tile',
            () => nudge(0, 1));
        addButton(moduleRow, '→', 'Nudge module right 1 tile',
            () => nudge(1, 0));
    }
    function refreshDirRow() {
        refreshModuleRow();
        dirRow.replaceChildren();
        if (!selected || !isDirectional(selected.name)) {
            dirRow.hidden = true;
            return;
        }
        dirRow.hidden = false;
        rowLabel(dirRow,
            `${OBJECT_LABEL[selected.name] || selected.name} aims ${dirName(selected)}:`);
        const arrows = [['↖', -135], ['↑', -90], ['↗', -45], ['←', 180],
            ['→', 0], ['↙', 135], ['↓', 90], ['↘', 45]];
        for (const [glyph, deg] of arrows) {
            const btn = addButton(dirRow, glyph,
                `Aim ${DIR_NAMES[Math.round(((deg % 360) + 360) % 360 / 45) % 8]}`,
                () => setSelectedDir(deg));
            setActive(btn,
                Math.abs(((dirAngleRad(selected) * 180 / Math.PI - deg) % 360 + 540) % 360 - 180) < 1);
        }
        addButton(dirRow, '⟳ Rotate', 'Rotate 45 degrees (R)', () => {
            const deg = dirAngleRad(selected) * 180 / Math.PI + 45;
            setSelectedDir(deg);
        });
    }
    function setSelectedDir(dirDeg) {
        if (!selected || !isDirectional(selected.name)) return;
        pushUndo();
        selected.rotation = rotationForDir(selected.name, dirDeg);
        lastDir[selected.name] = selected.rotation;
        afterEdit();
        refreshDirRow();
    }

    function setTool(name) {
        tool = name;
        refreshButtons();
    }

    function refreshButtons() {
        for (const [name, btn] of Object.entries(toolButtons)) {
            setActive(btn, tool === name);
        }
        for (const [name, btn] of Object.entries(objectButtons)) {
            setActive(btn, tool === 'object' && objectType === name);
        }
        for (const [name, btn] of Object.entries(layerButtons)) {
            setActive(btn, paintLayer === name);
        }
        setActive(stoneBtn,
            paintLayer === 'walls' && brushGid === STONE_GID);
        setActive(lavaBtn,
            paintLayer === 'walls2' && brushGid === LAVA_GID);
        tilesBtn.textContent = `Tiles… (${brushGid})`;
        setActive(gridBtn, showGrid);
        setActive(ghostBtn, showGhost && ghostPoints.some(Boolean));
        ghostBtn.disabled = !ghostPoints.some(Boolean);
        clearGhostBtn.hidden = !ghostPoints.some(Boolean);
        setActive(clearanceBtn, showClearance);
        deleteBtn.disabled = !selected;
        copyBtn.disabled = !region;
        pasteBtn.disabled = !clipboard;
        setActive(pasteBtn, pasteArmed);
        flipHBtn.disabled = !region && !pasteArmed
            && !stampArmed && !userTemplateArmed;
        flipVBtn.disabled = flipHBtn.disabled;
        rotateBtn.disabled = !stampArmed && !userTemplateArmed;
        saveTemplateBtn.disabled = !region;
        deleteTemplateBtn.disabled = !userTemplateArmed;
        for (const [id, btn] of Object.entries(userTemplateButtons)) {
            setActive(btn, userTemplateArmed === id);
        }
        root.querySelector('[data-act="play-resume"]').disabled =
            !resumePoint;
        setActive(designBtn, showDesign);
        unwireBtn.disabled = !selected
            || !(selected.properties || []).some((pr) => pr.name === 'link');
        setActive(flowBtn, showFlow);
        encounterBtn.disabled = !objects()
            .some((o) => o.name === 'spawnEncounterZone'
                || o.name === 'spawnCoopModule');
        const currentBiome = mapBiome(map);
        if (currentBiome && biomeSelect.value !== currentBiome
            && document.activeElement !== biomeSelect) {
            biomeSelect.value = currentBiome;
        }
        for (const [id, btn] of Object.entries(stampButtons)) {
            setActive(btn, stampArmed === id);
        }
        // Visible template detail (fix 11 + Milestone E):
        // co-op solo/co-op terms were tooltip-only (title
        // attr) — unreachable on touch. The armed stamp's,
        // user template's or paste clipboard's full detail
        // (size after flip/rotate, contents, controls) is
        // plain visible text under the templates row; the
        // status line alone truncates at 360px.
        if (templateDetail) {
            const stamp = STAMPS.find((s) => s.id === stampArmed);
            const userT = userTemplates
                .find((u) => u.id === userTemplateArmed);
            let detail = '';
            if (stamp) {
                const spec = transformSpec(stampSpec(stamp.id),
                    stampTransform);
                const coop = COOP_EDITOR_TEMPLATES
                    .find((t) => t.encounter === stamp.encounter);
                detail =
                    `${stamp.label} (${spec.w}×${spec.h} tiles`
                    + `${transformLabel()}): `
                    + `${stamp.blurb}. Tap the map to place; `
                    + 'Flip ↔/↕ and Rotate buttons (or F/R) '
                    + 'transform it, tap the template again '
                    + 'or Esc cancels.'
                    + (coop
                        ? ` Solo: ${coop.soloFallback}`
                            + ` Co-op: ${coop.coop}`
                        : '');
            } else if (userT) {
                const spec = transformSpec(userT, stampTransform);
                detail =
                    `Your template "${userT.label}" `
                    + `(${spec.w}×${spec.h} tiles`
                    + `${transformLabel()}, `
                    + `${userT.objects.length} objects): `
                    + 'tap the map to place; Flip ↔/↕ and '
                    + 'Rotate buttons (or F/R) transform it, '
                    + 'tap the template again or Esc cancels. '
                    + 'Stored on this device only.';
            } else if (pasteArmed && clipboard) {
                detail =
                    `Paste clipboard (${clipboard.w}×`
                    + `${clipboard.h} tiles, `
                    + `${clipboard.objects.length} objects): `
                    + 'tap the map to paste over that spot; '
                    + 'Flip ↔/↕ mirrors it, Esc cancels.';
            }
            templateDetail.hidden = !detail;
            templateDetail.textContent = detail;
        }
        root.querySelector('[data-act="undo"]').disabled = !undoStack.length;
        root.querySelector('[data-act="redo"]').disabled = !redoStack.length;
        refreshTelegraphRow();
    }

    // ----- tile picker -----
    function drawPicker() {
        const pctx = pickerCanvas.getContext('2d');
        pctx.clearRect(0, 0, 960, 960);
        if (sheet.complete && sheet.naturalWidth) {
            pctx.imageSmoothingEnabled = false;
            pctx.drawImage(sheet, 0, 0);
        }
        pctx.strokeStyle = 'rgba(255,255,255,0.15)';
        pctx.beginPath();
        for (let i = 0; i <= SHEET_COLS; i++) {
            pctx.moveTo(i * TILE, 0); pctx.lineTo(i * TILE, 960);
            pctx.moveTo(0, i * TILE); pctx.lineTo(960, i * TILE);
        }
        pctx.stroke();
        const col = (brushGid - 1) % SHEET_COLS;
        const row = Math.floor((brushGid - 1) / SHEET_COLS);
        pctx.strokeStyle = '#66ffee';
        pctx.lineWidth = 3;
        pctx.strokeRect(col * TILE + 1, row * TILE + 1, TILE - 2, TILE - 2);
        pickerGid.textContent = `gid ${brushGid} on ${paintLayer}`;
    }
    pickerCanvas.addEventListener('click', (e) => {
        const r = pickerCanvas.getBoundingClientRect();
        const col = Math.floor((e.clientX - r.left) / TILE);
        const row = Math.floor((e.clientY - r.top) / TILE);
        if (col < 0 || col >= SHEET_COLS || row < 0 || row >= SHEET_COLS) return;
        brushGid = row * SHEET_COLS + col + 1;
        setTool('paint');
        drawPicker();
    });

    // ----- top bar actions -----
    function replaceMap(next, label) {
        const normalized = normalizeMap(next); // throws before undo push
        pushUndo();
        map = normalized;
        selected = null;
        wirePending = null;
        region = null;
        pasteArmed = false;
        stampArmed = null;
        userTemplateArmed = null;
        resetTransform();
        resumePoint = null;
        try { localStorage.removeItem(RESUME_KEY); } catch { /* ignore */ }
        design = null;
        ghostPoints = [];
        ghostAnalysis = analyzeGhost(ghostPoints);
        try { localStorage.removeItem(GHOST_KEY); } catch { /* ignore */ }
        clearance = computeClearance(map);
        initialCamera();
        afterEdit();
        refreshModeUI();
        setStatus(label);
    }

    root.querySelector('.ed-bar').addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'undo') undo();
        else if (act === 'redo') redo();
        else if (act === 'play') play(false);
        else if (act === 'play-cursor') play(true);
        else if (act === 'play-resume') playResume();
        else if (act === 'publish') openPublish();
        else if (act === 'new') {
            const size = prompt('New map size (width×height in tiles):', '100x60');
            if (!size) return;
            const m = size.toLowerCase().match(/(\d+)\s*x\s*(\d+)/);
            if (!m) { alert('Use a size like 100x60.'); return; }
            const w = Math.max(10, Math.min(400, Number(m[1])));
            const h = Math.max(10, Math.min(400, Number(m[2])));
            if (!confirm(`Start a new ${w}×${h} map? Current map stays in undo history.`)) return;
            replaceMap(blankMap(w, h), 'new map');
        } else if (act === 'import') {
            fileInput.click();
        } else if (act === 'export') {
            const blob = new Blob([JSON.stringify(map, null, 1)],
                { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = 'conduit-level.json';
            // Some browsers (Firefox, Safari) ignore a download
            // click on an anchor that isn't in the document.
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        }
    });
    // The picker is a full-screen overlay like the publish modal:
    // focus moves to Done on open and back to Tiles… on close, and
    // the keyboard handler below gates editor hotkeys while either
    // overlay is open (P/Delete/Ctrl+Z used to fire behind them
    // whenever focus sat on a button, since only text inputs were
    // exempted from the hotkey handler).
    function openPicker() {
        spaceDown = false;
        picker.hidden = false;
        drawPicker();
        picker.querySelector('[data-act="picker-close"]')?.focus();
    }
    function closePicker() {
        picker.hidden = true;
        tilesBtn.focus();
    }
    picker.querySelector('[data-act="picker-close"]')
        .addEventListener('click', closePicker);

    root.querySelector('[data-act="load"]').addEventListener('change', async (e) => {
        const name = e.target.value;
        e.target.value = '';
        if (!name) return;
        if (!confirm(`Load ${name} as a starting point? Current map stays in undo history.`)) return;
        try {
            const res = await fetch(`assets/${name}.json`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            replaceMap(await res.json(), `loaded ${name}`);
        } catch (err) {
            alert(`Couldn't load ${name}: ${err.message}`);
        }
    });

    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        try {
            replaceMap(JSON.parse(await file.text()), `imported ${file.name}`);
        } catch (err) {
            alert(`Couldn't import: ${err.message}`);
        }
    });

    // ----- publish to Community Maps -----
    const publishModal = root.querySelector('.ed-publish-modal');
    const pubTitle = root.querySelector('[data-pub="title"]');
    const pubAuthor = root.querySelector('[data-pub="author"]');
    const pubStatus = root.querySelector('.ed-publish-status');
    const pubResult = root.querySelector('.ed-publish-result');
    const pubCode = root.querySelector('[data-pub="code"]');
    const pubLink = root.querySelector('[data-pub="link"]');
    const pubSend = root.querySelector('[data-act="publish-send"]');
    const pubClear = root.querySelector('.ed-publish-clear');
    // Last successful publish of this exact map version, so
    // reopening Publish shows the existing code instead of minting
    // a copy (Evan made 3). Fingerprint-keyed: any edit re-arms.
    const LAST_PUBLISHED_KEY = 'conduit-editor-last-published';
    function lastPublished() {
        try {
            const last = JSON.parse(localStorage.getItem(LAST_PUBLISHED_KEY));
            if (last && last.fingerprint === mapFingerprint(map)
                && typeof last.code === 'string' && last.code) return last;
        } catch { /* none recorded */ }
        return null;
    }
    function setPublishDone(code) {
        pubCode.textContent = code;
        const unpub = root.querySelector('[data-act="publish-unpublish"]');
        if (unpub) {
            unpub.hidden = !mapDeleteToken(code);
            unpub.textContent = 'Unpublish';
            unpub.dataset.armed = '';
        }
        pubLink.value = shareLink(code);
        pubResult.hidden = false;
        pubSend.textContent = 'Done';
        pubSend.dataset.mode = 'done';
        pubSend.disabled = false;
    }

    // Every close path (Cancel, backdrop, Done, Escape) returns
    // focus to the Publish button that opened the modal.
    function closePublish() {
        publishModal.hidden = true;
        root.querySelector('[data-act="publish"]')?.focus();
    }

    // Race lint: enemy/boss objects in a race map block publish
    // (the server rejects them too).
    function raceLintError() {
        const n = mapMode(map) === 'race' ? raceEnemyCount(map) : 0;
        return n
            ? `Race map has ${n} enemy/boss object${n === 1 ? '' : 's'} `
                + '— remove them to publish.'
            : '';
    }

    function refreshPublishClear() {
        // Beat it to publish: only a clean playtest clear of the
        // map as it stands now unlocks Publish. Any edit after the
        // clear changes the fingerprint and re-locks it.
        const already = lastPublished();
        if (already) {
            pubClear.textContent =
                'This version of the map is already published.';
            setPublishDone(already.code);
            return;
        }
        pubResult.hidden = true;
        pubSend.textContent = 'Publish';
        pubSend.dataset.mode = 'publish';
        const clear = editorPlaytestClear(map);
        pubClear.textContent = clear
            ? `Playtest clear recorded: ${clear.time.toFixed(2)}s. `
                + 'Publish is unlocked.'
            : 'Beat this map in Play first — a clean clear from spawn '
                + 'to finish unlocks Publish. Editing after a clear '
                + 're-locks it.';
        const lint = raceLintError();
        if (lint) pubStatus.textContent = lint;
        pubSend.disabled = !clear || !!lint;
    }

    function openPublish() {
        if (!pubAuthor.value) pubAuthor.value = savedPlayerName();
        pubStatus.textContent = '';
        pubResult.hidden = true;
        refreshModeUI();
        refreshPublishClear();
        spaceDown = false;
        publishModal.hidden = false;
        if (pubSend.dataset.mode === 'done') pubSend.focus();
        else pubTitle.focus();
    }

    async function sendPublish() {
        const title = pubTitle.value.trim().slice(0, TITLE_MAX);
        const author = pubAuthor.value.trim().slice(0, NAME_MAX);
        if (!title || !author) {
            pubStatus.textContent = 'Give the map a title and author name.';
            return;
        }
        const lint = raceLintError();
        if (lint) {
            pubStatus.textContent = lint;
            return;
        }
        const clear = editorPlaytestClear(map);
        if (!clear) {
            pubStatus.textContent =
                'No playtest clear for this version of the map — '
                + 'beat it in Play, then publish.';
            return;
        }
        pubSend.disabled = true;
        pubStatus.textContent = 'Publishing\u2026';
        try {
            const { code, deduped } = await publishMap(
                title, author, map, clear.time);
            // Code/link are server strings: textContent/value only.
            try {
                localStorage.setItem(LAST_PUBLISHED_KEY, JSON.stringify({
                    fingerprint: mapFingerprint(map), code,
                }));
            } catch { /* reopening just won't remember */ }
            setPublishDone(code);
            pubStatus.textContent = deduped
                ? 'Already published — same code as before.'
                : 'Published! Anyone with the link can play it.';
        } catch (err) {
            pubStatus.textContent = err.message;
            // Only an error re-enables Publish; success turns the
            // button into Done so it can't mint another copy.
            pubSend.disabled = !editorPlaytestClear(map) || !!raceLintError();
        }
    }

    publishModal.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'publish-cancel' || e.target === publishModal) {
            closePublish();
        } else if (act === 'publish-send') {
            if (pubSend.dataset.mode === 'done') {
                closePublish();
            } else {
                sendPublish();
            }
        } else if (act === 'publish-unpublish') {
            const btn = e.target.closest('[data-act]');
            if (!btn.dataset.armed) {
                btn.dataset.armed = '1';
                btn.textContent = 'Remove for everyone?';
            } else {
                btn.disabled = true;
                deleteMap(pubCode.textContent)
                    .then(() => {
                        pubStatus.textContent = 'Map removed.';
                        btn.hidden = true;
                        try { localStorage.removeItem(LAST_PUBLISHED_KEY); } catch { /* ignore */ }
                    })
                    .catch((err) => {
                        pubStatus.textContent = err.message;
                        btn.disabled = false;
                        btn.dataset.armed = '';
                        btn.textContent = 'Unpublish';
                    });
            }
        } else if (act === 'publish-copy') {
            pubLink.select();
            // No Clipboard API (insecure context, older browser):
            // ?. yields undefined and .then would throw, leaving no
            // feedback at all. Route it into the same catch.
            Promise.resolve()
                .then(() => navigator.clipboard.writeText(pubLink.value))
                .then(() => { pubStatus.textContent = 'Link copied.'; })
                .catch(() => { pubStatus.textContent = 'Copy the link above.'; });
        }
    });

    // Instant play-test: stash the map + start point, hide the
    // editor DOM, and let main.js boot (first time) or restart
    // (after that) EditorLevel in this same page. Snap-back stops
    // the scene and re-shows the editor — map, camera, palette,
    // tool, selection and undo stack are exactly as left, because
    // none of them ever left this closure. Falls back to the old
    // reload route if the in-page starter is unavailable.
    // Resume where the last play-test died (death spot written
    // by EditorLevel). Edits made since are in the map; the
    // start is clearance-nudged in the scene like a cursor
    // start, and never counts as a clean publish attempt.
    function playResume() {
        resumePoint = loadResumePoint() ?? resumePoint;
        if (!resumePoint) {
            setStatus('no death spot recorded yet — die in a play-test first');
            refreshButtons();
            return;
        }
        play(true, { ...resumePoint });
    }
    function play(fromCursor, startOverride = null) {
        if (playing) return;
        if (!fromCursor && !objects().some((o) => o.name === 'spawnPlayer')) {
            if (!confirm('No spawn placed — play anyway from the top-left?')) return;
        }
        // Cursor start (Milestone E, touch-first): touch has
        // no hover, so prefer what the maker last pointed at
        // deliberately — the selected object, then the
        // selected region's centre (e.g. a just-placed
        // template's footprint) — then the hover tile
        // (mouse), then the view centre. One tap on
        // ▶ Cursor tests exactly the thing being edited.
        const start = startOverride ?? (fromCursor
            ? (selected
                ? { x: selected.x, y: selected.y }
                : region
                    ? { x: (region.x + region.w / 2) * TILE,
                        y: (region.y + region.h / 2) * TILE }
                    : hoverTile && inBounds(hoverTile.x, hoverTile.y)
                        ? { x: hoverTile.x * TILE + TILE / 2,
                            y: hoverTile.y * TILE + TILE / 2 }
                        : { x: cam.x, y: cam.y })
            : null);
        try {
            localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(map));
            localStorage.setItem(PLAYMAP_KEY, JSON.stringify(map));
            localStorage.setItem(PLAYSTART_KEY, JSON.stringify({
                ...(start ?? {}), fromCursor: !!start, fresh: true, at: Date.now(),
            }));
        } catch {
            alert('Could not save the map to browser storage.');
            return;
        }
        const starter = window.__conduitEditorPlaytest;
        if (!starter?.start) {
            window.location.href =
                `${window.location.pathname}?scene=EditorLevel#editor-play`;
            return;
        }
        playing = true;
        root.style.display = 'none';
        starter.start(() => {
            playing = false;
            root.style.display = '';
            ghostPoints = loadGhost();
            ghostAnalysis = analyzeGhost(ghostPoints);
            resumePoint = loadResumePoint() ?? resumePoint;
            resizeCanvas();
            refreshButtons();
            refreshValidation();
            setStatus(ghostPoints.some(Boolean)
                ? 'back from play-test — ghost path shown'
                : 'back from play-test');
            requestRender();
        });
    }

    // ----- keyboard -----
    // Tab stays inside whichever overlay is open (both declare
    // aria-modal); everything else native (typing, Ctrl+C in the
    // title field, Space/Enter on a focused button) still works,
    // but no editor hotkey fires behind an overlay.
    function trapOverlayTab(e, container) {
        const items = [...container.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), '
            + 'select:not([disabled]), textarea:not([disabled]), '
            + 'a[href], [tabindex]:not([tabindex="-1"])',
        )].filter((el) => !el.hidden && el.getClientRects().length > 0
            && !el.closest('[hidden]'));
        if (!items.length) { e.preventDefault(); return; }
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !container.contains(active))) {
            e.preventDefault();
            last.focus({ preventScroll: true });
        } else if (!e.shiftKey
            && (active === last || !container.contains(active))) {
            e.preventDefault();
            first.focus({ preventScroll: true });
        }
    }
    window.addEventListener('keydown', (e) => {
        // Escape closes the publish modal even from its text
        // inputs, so it is checked before the input guard below.
        if (e.code === 'Escape' && !publishModal.hidden) {
            e.preventDefault();
            closePublish();
            return;
        }
        if (e.code === 'Escape' && !moduleModal.hidden) {
            e.preventDefault();
            closeModuleDialog();
            setStatus('module placement cancelled');
            return;
        }
        if (playing) return; // game owns the keyboard during a test
        if (e.code === 'Escape' && !picker.hidden) {
            e.preventDefault();
            closePicker();
            return;
        }
        if (!publishModal.hidden || !picker.hidden
            || !moduleModal.hidden) {
            if (e.code === 'Tab') {
                trapOverlayTab(e, !publishModal.hidden
                    ? publishModal
                    : !moduleModal.hidden ? moduleModal : picker);
            }
            return;
        }
        if (e.target.matches?.('input, select, textarea')) return;
        // Ctrl/Cmd combos belong to the browser except the four
        // handled below (C/V/Z/Y): without this, Ctrl+F flipped
        // the selection while opening Find and Ctrl+P started a
        // playtest while opening Print.
        if ((e.ctrlKey || e.metaKey)
            && !['KeyC', 'KeyV', 'KeyZ', 'KeyY'].includes(e.code)) return;
        if (e.code === 'Escape' && wirePending) {
            wirePending = null;
            refreshButtons();
            setStatus('wire cancelled');
            requestRender();
        } else if (e.code === 'Escape'
            && (pasteArmed || stampArmed || userTemplateArmed || region)) {
            pasteArmed = false;
            stampArmed = null;
            userTemplateArmed = null;
            resetTransform();
            region = null;
            refreshButtons();
            setStatus('selection cleared');
            requestRender();
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') {
            if (region) { e.preventDefault(); copyRegion(); }
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') {
            if (clipboard) { e.preventDefault(); armPaste(); }
        } else if (e.code === 'Space') { spaceDown = true; e.preventDefault(); }
        else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
            e.preventDefault();
            if (e.shiftKey) redo(); else undo();
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
            e.preventDefault(); redo();
        } else if (e.code === 'Delete' || e.code === 'Backspace') {
            if (selected) { e.preventDefault(); deleteObject(selected); }
        } else if (e.code === 'KeyR') {
            if (stampArmed || userTemplateArmed) rotateArmed();
            else if (selected && isDirectional(selected.name)) {
                setSelectedDir(dirAngleRad(selected) * 180 / Math.PI + 45);
            }
        } else if (e.code === 'KeyP' && e.altKey) playResume();
        else if (e.code === 'KeyP') play(e.shiftKey);
        else if (e.code === 'KeyB') setTool('paint');
        else if (e.code === 'KeyE') setTool('erase');
        else if (e.code === 'KeyV') setTool('select');
        else if (e.code === 'KeyH') setTool('pan');
        else if (e.code === 'KeyM') setTool('region');
        else if (e.code === 'KeyW') setTool('wire');
        else if (e.code === 'KeyF') flipSelection(e.shiftKey ? 'v' : 'h');
        else if (e.code === 'KeyO') toggleDesign();
        else if (e.code === 'KeyG') { showGrid = !showGrid; refreshButtons(); requestRender(); }
        else if (e.code === 'KeyC') {
            showClearance = !showClearance;
            refreshButtons(); setStatus(); requestRender();
        }
    });
    window.addEventListener('keyup', (e) => {
        if (e.code === 'Space') spaceDown = false;
    });

    resizeCanvas();
    initialCamera();
    refreshButtons();
    refreshValidation();
    setStatus();
    requestRender();
    // Test hook (tools/test_editor.mjs), same spirit as
    // window.__conduitGame in main.js: read-only state snapshot so
    // the headless test can prove snap-back preserved everything.
    window.__conduitEditor = {
        state: () => ({
            map: JSON.parse(JSON.stringify(map)),
            cam: { ...cam }, tool, objectType, activeCategory,
            paletteQuery, undo: undoStack.length, redo: redoStack.length,
            ghost: ghostPoints.filter(Boolean).length, showGhost, playing,
            region, clipboard: clipboard
                ? { w: clipboard.w, h: clipboard.h,
                    objects: clipboard.objects.length } : null,
            pasteArmed, stampArmed, userTemplateArmed,
            templateDetail: templateDetail && !templateDetail.hidden
                ? templateDetail.textContent : '',
            stampTransform: { ...stampTransform },
            userTemplates: userTemplates.map((t) => t.label),
            resumePoint,
            selected: selected
                ? { name: selected.name, id: selected.id } : null,
            telegraph: (() => {
                const t = telegraphTarget();
                if (!t) return null;
                const pv = telegraphPreviewFor(t.name, t.x, t.y,
                    { dir: telegraph.dir, code: telegraph.code });
                return pv ? {
                    name: t.name, label: pv.label, exact: pv.exact,
                    shapes: pv.shapes.length,
                    phase: telegraphPhaseAt(pv, telegraph.tMs).phase,
                    rowHidden: telegraphRow.hidden,
                    playing: telegraph.playing,
                    rowText: teleEls?.label.textContent ?? '',
                } : null;
            })(),
            showDesign,
            design: design ? {
                reach: design.reach.size,
                unreachable: design.unreachable.length,
                blindDrops: design.blindDrops.length,
                aggro: design.aggro.map((a) => a.name),
                aggroSkipped: design.aggroSkipped,
            } : null,
            wirePending: wirePending
                ? { name: wirePending.name, id: wirePending.id } : null,
            wires: listWires(map).map((w) => ({
                link: w.link,
                sources: w.sources.map((o) => o.name),
                targets: w.targets.map((o) => o.name),
            })),
            biome: mapBiome(map),
            showFlow,
            flow: flowStats ? {
                estSeconds: flowStats.estSeconds,
                enemyCount: flowStats.enemyCount,
                blindDrops: flowStats.blindDrops,
                unreachableSurfaces: flowStats.unreachableSurfaces,
                warnings: flowStats.warnings,
                text: flowRow.textContent,
            } : null,
            ghostDeaths: ghostAnalysis.deaths.length,
            ghostSlowdowns: ghostAnalysis.slowdowns.length,
            validation: [...validationEl.children].map((c) => c.textContent),
        }),
        play,
        validate: () => validateEditorMap(map, clearance),
    };
}
