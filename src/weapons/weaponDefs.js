// weaponDefs.js — equippable weapon list, kept dependency-free
// so pure-logic consumers (loadoutSynergy, balance sim) can
// import it in node without dragging Phaser in through the
// weapon classes. WeaponManager re-exports both names.

// Equippable weapons in display order (aura 'zap' is its own
// slot, never in this list). Single source for the inventory
// panel, the Boss Arena lobby swap, and loadout synergy
// callouts — adding a weapon here makes it available in all
// three (and therefore in editor playtest + arena, which equip
// through the same paths; no campaign unlock gates any weapon).
export const WEAPON_DEFS = [
    { key: 'shurikan', label: 'Shurikan',
      desc: 'Fast throws that chain between nearby enemies' },
    { key: 'sword', label: 'Sword',
      desc: 'Heavy close-range arc; the punish-window staple' },
    { key: 'darkorb', label: 'Dark Orb',
      desc: 'Cursor-guided orb that grows, then detonates' },
    { key: 'whip', label: 'Whip',
      desc: 'Flick and grapple — reach and mobility' },
    { key: 'prismlance', label: 'Prism Lance',
      desc: 'Hold to charge a piercing beam; full charge punishes' },
    { key: 'chakram', label: 'Returning Chakram',
      desc: 'Curving throw that bounces and hits again coming back' },
    { key: 'voltaiccoil', label: 'Voltaic Coil',
      desc: 'Plant a lightning anchor; arcs chew the pack, hits pulse it' },
    { key: 'echomortar', label: 'Echo Mortar',
      desc: 'Lobbed shell; shockwave ring + echo hit behind cover' },
    { key: 'cinderscatter', label: 'Cinder Scatter',
      desc: 'Point-blank ember cone; positioning is the damage' },
    { key: 'snarebloom', label: 'Snare Bloom',
      desc: 'Plant seeds that bloom when enemies cross them' },
    { key: 'galefan', label: 'Gale Fan',
      desc: 'Hold to channel a wind cone; feather the heat' },
    { key: 'moonhalo', label: 'Moon Halo',
      desc: 'Orbiting moons — walk the ring onto the pack, tap to resize it' },
    { key: 'lanternsentry', label: 'Lantern Sentry',
      desc: 'Plant a lantern turret; fight from a second angle, recast to move it' },
    { key: 'starlingvolley', label: 'Starling Volley',
      desc: 'Hold to paint lock marks, release to loose homing shards' },
    { key: 'chimebell', label: 'Chime Bell',
      desc: 'Ring an expanding shockwave — spacing and timing are the damage' },
    { key: 'spoolthread', label: 'Spool Thread',
      desc: 'Hold to tether the nearest visible enemy; keep range and line of sight' },
    { key: 'staticnet', label: 'Static Net',
      desc: 'Plant a shock zone at your feet; hold the ground inside it' },
    { key: 'echolance', label: 'Echo Lance',
      desc: 'Lance a line, then the same line echoes — bait the second hit' },
];
export const weaponLabel = (key) =>
    WEAPON_DEFS.find((w) => w.key === key)?.label
    ?? (key === 'zap' ? 'Aura Zap' : key ?? '—');
