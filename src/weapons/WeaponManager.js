import WeaponShurikan from './WeaponShurikan.js'
import WeaponSword from './WeaponSword.js'
import WeaponDarkOrb from './WeaponDarkOrb.js'
import WeaponWhip from './WeaponWhip.js'
import AuraZap from './WeaponAuraZap.js'
import WeaponPrismLance from './WeaponPrismLance.js'
import WeaponChakram from './WeaponChakram.js'
import WeaponVoltaicCoil from './WeaponVoltaicCoil.js'
import WeaponEchoMortar from './WeaponEchoMortar.js'
import WeaponCinderScatter from './WeaponCinderScatter.js'
import WeaponSnareBloom from './WeaponSnareBloom.js'
import WeaponGaleFan from './WeaponGaleFan.js'
import WeaponMoonHalo from './WeaponMoonHalo.js'
import WeaponLanternSentry from './WeaponLanternSentry.js'
import WeaponStarlingVolley from './WeaponStarlingVolley.js'
import WeaponChimeBell from './WeaponChimeBell.js'
import WeaponSpoolThread from './WeaponSpoolThread.js'
import WeaponStaticNet from './WeaponStaticNet.js'
import WeaponEchoLance from './WeaponEchoLance.js'
import GameManager from '../things/GameManager.js'

const weaponTypes = {
    shurikan: WeaponShurikan,
    sword: WeaponSword,
    darkorb: WeaponDarkOrb,
    whip: WeaponWhip,
    zap: AuraZap,
    prismlance: WeaponPrismLance,
    chakram: WeaponChakram,
    voltaiccoil: WeaponVoltaicCoil,
    echomortar: WeaponEchoMortar,
    cinderscatter: WeaponCinderScatter,
    snarebloom: WeaponSnareBloom,
    galefan: WeaponGaleFan,
    moonhalo: WeaponMoonHalo,
    lanternsentry: WeaponLanternSentry,
    starlingvolley: WeaponStarlingVolley,
    chimebell: WeaponChimeBell,
    spoolthread: WeaponSpoolThread,
    staticnet: WeaponStaticNet,
    echolance: WeaponEchoLance,
};

export { WEAPON_DEFS, weaponLabel } from './weaponDefs.js';
export function createWeapon(type, scene, player) {
    // Unknown type (stale/hand-edited save, or a bad default) must not
    // throw at player construction — Player equips GameManager.weapons
    // straight from the save, so fall back to shurikan and warn.
    // Prototype-free lookup: a type of "__proto__"/"constructor"/
    // "toString" would resolve through the prototype chain and hand
    // back a non-weapon (or undefined, crashing the `new` below).
    const known = Object.hasOwn(weaponTypes, type);
    const WeaponClass = known ? weaponTypes[type] : weaponTypes.shurikan;
    if (!known) console.warn(`Unknown weapon type "${type}", falling back to shurikan.`);
    return new WeaponClass(scene, player)
}


export const weaponUpgrades = [
    {
        id: 'auraUpgradeLevel',
        x: 1200,
        y: 500,
        icon: 'auraicondesat',
        tint: '0x00FFEE',
        cost: () => GameManager.power.auraLevel ** 3 + GameManager.power.auraLevel * 50,
        maxRank: -1,
        tooltip: `Level up aura`,
        apply: () => {
            // Rank lives in power.auraLevel only — a parallel
            // upgrades.auraUpgradeLevel counter started undefined and
            // rendered "Lv NaN" (undefined + 1).
            GameManager.power.auraLevel++;
            GameManager.save();
        },
        reset: () => {
            GameManager.power.auraLevel = 1;
        }
    },
    {
        id: 'auraUpgradeA1',
        x: 1100,
        y: 600,
        icon: 'auraicondesat',
        tint: '0x00FFEE',
        cost: 300,
        maxRank: 1,
        tooltip: `Zap hits 2 targets`,
        disables: ['auraUpgradeA2'],
        apply: () => {
            GameManager.upgrades.auraUpgradeA1 = 1;
        },
        reset: () => {
            GameManager.upgrades.auraUpgradeA1 = 0;
        }
    },
    {
        id: 'auraUpgradeA2',
        x: 1300,
        y: 600,
        icon: 'auraicondesat',
        tint: '0x00FFEE',
        cost: 200,
        maxRank: 1,
        tooltip: `Zap deals +2 damage`,
        disables: ['auraUpgradeA1'],
        apply: () => {
            GameManager.upgrades.auraUpgradeA2 = 1;
        },
        reset: () => {
            GameManager.upgrades.auraUpgradeA2 = 0;
        }
    },
    {
        id: 'auraUpgradeB1',
        x: 1100,
        y: 700,
        icon: 'auraicondesat',
        tint: '0x00FFEE',
        cost: 1000,
        maxRank: 1,
        tooltip: `Zap spawns orbs`,
        disables: ['auraUpgradeB2'],
        apply: () => {
            GameManager.upgrades.auraUpgradeB1 = 1;
        },
        reset: () => {
            GameManager.upgrades.auraUpgradeB1 = 0;
        }
    },
    {
        id: 'auraUpgradeB2',
        x: 1300,
        y: 700,
        icon: 'auraicondesat',
        tint: '0x00FFEE',
        cost: 1000,
        maxRank: 1,
        tooltip: `Zap deals +2 damage`,
        disables: ['auraUpgradeB1'],
        apply: () => {
            GameManager.upgrades.auraUpgradeB2 = 1;
        },
        reset: () => {
            GameManager.upgrades.auraUpgradeB2 = 0;
        }
    },
    {
        id: 'shurikanUpgradeA',
        x: 900,
        y: 200,
        icon: 'auraicondesat',
        tint: '0x00FFEE',
        cost: 300,
        maxRank: 1,
        tooltip: `Shurikan hits 3 more targets`,
        apply: () => {
            GameManager.upgrades.shurikanUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.shurikanUpgradeA = 0;
        }
    },
    {
        id: 'shurikanUpgradeB',
        x: 900,
        y: 300,
        icon: 'auraicondesat',
        tint: '0x00FFEE',
        cost: 200,
        maxRank: 1,
        tooltip: `Shurikan deals 1 more damage to first target`,
        apply: () => {
            GameManager.upgrades.shurikanUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.shurikanUpgradeB = 0;
        }
    },
    {
        id: 'shurikanUpgradeC',
        x: 900,
        y: 400,
        icon: 'auraicondesat',
        tint: '0x00FFEE',
        cost: 1000,
        maxRank: 1,
        tooltip: `Shurikan splits into 3 on first hit`,
        apply: () => {
            GameManager.upgrades.shurikanUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.shurikanUpgradeC = 0;
        }
    },
    {
        id: 'swordUpgradeA',
        x: 1100,
        y: 200,
        icon: 'auraicondesat',
        tint: '0x00FFEE',
        cost: 500,
        maxRank: 1,
        tooltip: `Sword shoots energy wave`,
        apply: () => {
            GameManager.upgrades.swordUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.swordUpgradeA = 0;
        }
    },
    {
        id: 'prismUpgradeA',
        x: 700,
        y: 200,
        icon: 'auraicondesat',
        tint: '0x22d3ee',
        cost: 400,
        maxRank: 1,
        tooltip: `Prism Lance charges 35% faster`,
        apply: () => {
            GameManager.upgrades.prismUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.prismUpgradeA = 0;
        }
    },
    {
        id: 'prismUpgradeB',
        x: 700,
        y: 300,
        icon: 'auraicondesat',
        tint: '0xe879f9',
        cost: 600,
        maxRank: 1,
        tooltip: `Prism Lance full charge deals +4 damage`,
        apply: () => {
            GameManager.upgrades.prismUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.prismUpgradeB = 0;
        }
    },
    {
        id: 'prismUpgradeC',
        x: 700,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xe879f9',
        cost: 1000,
        maxRank: 1,
        tooltip: `Prism Lance full charge refracts into side beams`,
        apply: () => {
            GameManager.upgrades.prismUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.prismUpgradeC = 0;
        }
    },
    {
        id: 'chakramUpgradeA',
        x: 500,
        y: 200,
        icon: 'auraicondesat',
        tint: '0xfbbf24',
        cost: 300,
        maxRank: 1,
        tooltip: `Chakram bounces +2 more times off walls`,
        apply: () => {
            GameManager.upgrades.chakramUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.chakramUpgradeA = 0;
        }
    },
    {
        id: 'chakramUpgradeB',
        x: 500,
        y: 300,
        icon: 'auraicondesat',
        tint: '0xfbbf24',
        cost: 500,
        maxRank: 1,
        tooltip: `Chakram return pass deals +50% damage`,
        apply: () => {
            GameManager.upgrades.chakramUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.chakramUpgradeB = 0;
        }
    },
    {
        id: 'chakramUpgradeC',
        x: 500,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xf59e0b',
        cost: 1000,
        maxRank: 1,
        tooltip: `Throw a second, mirrored Chakram`,
        apply: () => {
            GameManager.upgrades.chakramUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.chakramUpgradeC = 0;
        }
    },
    {
        id: 'coilUpgradeA',
        x: 300,
        y: 200,
        icon: 'auraicondesat',
        tint: '0x67e8f9',
        cost: 300,
        maxRank: 1,
        tooltip: `Coil anchor lasts longer and arcs farther`,
        apply: () => {
            GameManager.upgrades.coilUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.coilUpgradeA = 0;
        }
    },
    {
        id: 'coilUpgradeB',
        x: 300,
        y: 300,
        icon: 'auraicondesat',
        tint: '0x67e8f9',
        cost: 500,
        maxRank: 1,
        tooltip: `Coil arcs jump to a third enemy`,
        apply: () => {
            GameManager.upgrades.coilUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.coilUpgradeB = 0;
        }
    },
    {
        id: 'coilUpgradeC',
        x: 300,
        y: 400,
        icon: 'auraicondesat',
        tint: '0x22d3ee',
        cost: 1000,
        maxRank: 1,
        tooltip: `Plant a second Coil anchor at the same time`,
        apply: () => {
            GameManager.upgrades.coilUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.coilUpgradeC = 0;
        }
    },
    {
        id: 'mortarUpgradeA',
        x: 100,
        y: 200,
        icon: 'auraicondesat',
        tint: '0xfb923c',
        cost: 300,
        maxRank: 1,
        tooltip: `Mortar shockwave ring is wider`,
        apply: () => {
            GameManager.upgrades.mortarUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.mortarUpgradeA = 0;
        }
    },
    {
        id: 'mortarUpgradeB',
        x: 100,
        y: 300,
        icon: 'auraicondesat',
        tint: '0xfb923c',
        cost: 600,
        maxRank: 1,
        tooltip: `Mortar echo ring hits full, plus a second echo`,
        apply: () => {
            GameManager.upgrades.mortarUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.mortarUpgradeB = 0;
        }
    },
    {
        id: 'mortarUpgradeC',
        x: 100,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xf97316',
        cost: 1000,
        maxRank: 1,
        tooltip: `Mortar shell detonates on direct hit, +50% ring`,
        apply: () => {
            GameManager.upgrades.mortarUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.mortarUpgradeC = 0;
        }
    },
    {
        id: 'scatterUpgradeA',
        x: -100,
        y: 200,
        icon: 'auraicondesat',
        tint: '0xfb923c',
        cost: 300,
        maxRank: 1,
        tooltip: `Cinder Scatter fires 2 more pellets`,
        apply: () => {
            GameManager.upgrades.scatterUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.scatterUpgradeA = 0;
        }
    },
    {
        id: 'scatterUpgradeB',
        x: -100,
        y: 300,
        icon: 'auraicondesat',
        tint: '0xfb923c',
        cost: 500,
        maxRank: 1,
        tooltip: `Cinder Scatter pellets pierce one enemy`,
        apply: () => {
            GameManager.upgrades.scatterUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.scatterUpgradeB = 0;
        }
    },
    {
        id: 'scatterUpgradeC',
        x: -100,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xf97316',
        cost: 1000,
        maxRank: 1,
        tooltip: `Cinder Scatter point-blank pellets deal +1`,
        apply: () => {
            GameManager.upgrades.scatterUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.scatterUpgradeC = 0;
        }
    },
    {
        id: 'snareUpgradeA',
        x: -300,
        y: 200,
        icon: 'auraicondesat',
        tint: '0x84cc16',
        cost: 300,
        maxRank: 1,
        tooltip: `Snare Bloom trigger and bloom are wider`,
        apply: () => {
            GameManager.upgrades.snareUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.snareUpgradeA = 0;
        }
    },
    {
        id: 'snareUpgradeB',
        x: -300,
        y: 300,
        icon: 'auraicondesat',
        tint: '0x84cc16',
        cost: 500,
        maxRank: 1,
        tooltip: `Plant a fourth Snare Bloom at the same time`,
        apply: () => {
            GameManager.upgrades.snareUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.snareUpgradeB = 0;
        }
    },
    {
        id: 'snareUpgradeC',
        x: -300,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xec4899',
        cost: 1000,
        maxRank: 1,
        tooltip: `Snare Bloom bloom deals +3 damage`,
        apply: () => {
            GameManager.upgrades.snareUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.snareUpgradeC = 0;
        }
    },
    {
        id: 'galeUpgradeA',
        x: -500,
        y: 200,
        icon: 'auraicondesat',
        tint: '0x7dd3fc',
        cost: 300,
        maxRank: 1,
        tooltip: `Gale Fan cone is wider and longer`,
        apply: () => {
            GameManager.upgrades.galeUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.galeUpgradeA = 0;
        }
    },
    {
        id: 'galeUpgradeB',
        x: -500,
        y: 300,
        icon: 'auraicondesat',
        tint: '0x38bdf8',
        cost: 500,
        maxRank: 1,
        tooltip: `Gale Fan heats slower and ticks faster`,
        apply: () => {
            GameManager.upgrades.galeUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.galeUpgradeB = 0;
        }
    },
    {
        id: 'galeUpgradeC',
        x: -500,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xfca5a5',
        cost: 1000,
        maxRank: 1,
        tooltip: `Gale Fan ticks above 60 heat deal +1`,
        apply: () => {
            GameManager.upgrades.galeUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.galeUpgradeC = 0;
        }
    },
    {
        id: 'haloUpgradeA',
        x: -700,
        y: 200,
        icon: 'auraicondesat',
        tint: '0xfde68a',
        cost: 300,
        maxRank: 1,
        tooltip: `Moon Halo orbits longer, rings wider`,
        apply: () => {
            GameManager.upgrades.haloUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.haloUpgradeA = 0;
        }
    },
    {
        id: 'haloUpgradeB',
        x: -700,
        y: 300,
        icon: 'auraicondesat',
        tint: '0xf59e0b',
        cost: 500,
        maxRank: 1,
        tooltip: `Moon Halo launches a third moon`,
        apply: () => {
            GameManager.upgrades.haloUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.haloUpgradeB = 0;
        }
    },
    {
        id: 'haloUpgradeC',
        x: -700,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xfef3c7',
        cost: 1000,
        maxRank: 1,
        tooltip: `Moon Halo contacts deal +1, refresh faster`,
        apply: () => {
            GameManager.upgrades.haloUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.haloUpgradeC = 0;
        }
    },
    {
        id: 'sentryUpgradeA',
        x: -900,
        y: 200,
        icon: 'auraicondesat',
        tint: '0xfbbf24',
        cost: 300,
        maxRank: 1,
        tooltip: `Lantern Sentry reaches farther and burns longer`,
        apply: () => {
            GameManager.upgrades.sentryUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.sentryUpgradeA = 0;
        }
    },
    {
        id: 'sentryUpgradeB',
        x: -900,
        y: 300,
        icon: 'auraicondesat',
        tint: '0xf59e0b',
        cost: 500,
        maxRank: 1,
        tooltip: `Lantern Sentry bolts a second enemy at half strength`,
        apply: () => {
            GameManager.upgrades.sentryUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.sentryUpgradeB = 0;
        }
    },
    {
        id: 'sentryUpgradeC',
        x: -900,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xfde68a',
        cost: 1000,
        maxRank: 1,
        tooltip: `Lantern Sentry bolt deals +1, cycles slower`,
        apply: () => {
            GameManager.upgrades.sentryUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.sentryUpgradeC = 0;
        }
    },
    {
        id: 'starlingUpgradeA',
        x: -1100,
        y: 200,
        icon: 'auraicondesat',
        tint: '0xa5b4fc',
        cost: 300,
        maxRank: 1,
        tooltip: `Starling Volley paints a fifth lock mark`,
        apply: () => {
            GameManager.upgrades.starlingUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.starlingUpgradeA = 0;
        }
    },
    {
        id: 'starlingUpgradeB',
        x: -1100,
        y: 300,
        icon: 'auraicondesat',
        tint: '0x818cf8',
        cost: 500,
        maxRank: 1,
        tooltip: `Starling shards deal +2, marks paint slower`,
        apply: () => {
            GameManager.upgrades.starlingUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.starlingUpgradeB = 0;
        }
    },
    {
        id: 'starlingUpgradeC',
        x: -1100,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xe0e7ff',
        cost: 1000,
        maxRank: 1,
        tooltip: `Starling shards burst for splash on landing`,
        apply: () => {
            GameManager.upgrades.starlingUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.starlingUpgradeC = 0;
        }
    },
    {
        id: 'chimeUpgradeA',
        x: -1300,
        y: 200,
        icon: 'auraicondesat',
        tint: '0xfde68a',
        cost: 300,
        maxRank: 1,
        tooltip: `Chime Bell ring reaches farther`,
        apply: () => {
            GameManager.upgrades.chimeUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.chimeUpgradeA = 0;
        }
    },
    {
        id: 'chimeUpgradeB',
        x: -1300,
        y: 300,
        icon: 'auraicondesat',
        tint: '0xf59e0b',
        cost: 500,
        maxRank: 1,
        tooltip: `Chime Bell ring expands faster`,
        apply: () => {
            GameManager.upgrades.chimeUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.chimeUpgradeB = 0;
        }
    },
    {
        id: 'chimeUpgradeC',
        x: -1300,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xfef3c7',
        cost: 1000,
        maxRank: 1,
        tooltip: `Chime Bell ring deals +2`,
        apply: () => {
            GameManager.upgrades.chimeUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.chimeUpgradeC = 0;
        }
    },
    {
        id: 'spoolUpgradeA',
        x: -1500,
        y: 200,
        icon: 'auraicondesat',
        tint: '0x7dd3fc',
        cost: 300,
        maxRank: 1,
        tooltip: `Spool Thread tether reaches farther`,
        apply: () => {
            GameManager.upgrades.spoolUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.spoolUpgradeA = 0;
        }
    },
    {
        id: 'spoolUpgradeB',
        x: -1500,
        y: 300,
        icon: 'auraicondesat',
        tint: '0x38bdf8',
        cost: 500,
        maxRank: 1,
        tooltip: `Spool Thread ticks faster`,
        apply: () => {
            GameManager.upgrades.spoolUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.spoolUpgradeB = 0;
        }
    },
    {
        id: 'spoolUpgradeC',
        x: -1500,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xe0f2fe',
        cost: 1000,
        maxRank: 1,
        tooltip: `Spool Thread tick deals +1`,
        apply: () => {
            GameManager.upgrades.spoolUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.spoolUpgradeC = 0;
        }
    },
    {
        id: 'netUpgradeA',
        x: -1700,
        y: 200,
        icon: 'auraicondesat',
        tint: '0x67e8f9',
        cost: 300,
        maxRank: 1,
        tooltip: `Static Net zone reaches farther`,
        apply: () => {
            GameManager.upgrades.netUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.netUpgradeA = 0;
        }
    },
    {
        id: 'netUpgradeB',
        x: -1700,
        y: 300,
        icon: 'auraicondesat',
        tint: '0x22d3ee',
        cost: 500,
        maxRank: 1,
        tooltip: `Static Net lasts longer`,
        apply: () => {
            GameManager.upgrades.netUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.netUpgradeB = 0;
        }
    },
    {
        id: 'netUpgradeC',
        x: -1700,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xecfeff',
        cost: 1000,
        maxRank: 1,
        tooltip: `Static Net tick deals +1`,
        apply: () => {
            GameManager.upgrades.netUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.netUpgradeC = 0;
        }
    },
    {
        id: 'lanceUpgradeA',
        x: -1900,
        y: 200,
        icon: 'auraicondesat',
        tint: '0xc4b5fd',
        cost: 300,
        maxRank: 1,
        tooltip: `Echo Lance line reaches farther`,
        apply: () => {
            GameManager.upgrades.lanceUpgradeA = 1;
        },
        reset: () => {
            GameManager.upgrades.lanceUpgradeA = 0;
        }
    },
    {
        id: 'lanceUpgradeB',
        x: -1900,
        y: 300,
        icon: 'auraicondesat',
        tint: '0xa78bfa',
        cost: 500,
        maxRank: 1,
        tooltip: `Echo Lance echo lands sooner`,
        apply: () => {
            GameManager.upgrades.lanceUpgradeB = 1;
        },
        reset: () => {
            GameManager.upgrades.lanceUpgradeB = 0;
        }
    },
    {
        id: 'lanceUpgradeC',
        x: -1900,
        y: 400,
        icon: 'auraicondesat',
        tint: '0xede9fe',
        cost: 1000,
        maxRank: 1,
        tooltip: `Echo Lance hits deal more`,
        apply: () => {
            GameManager.upgrades.lanceUpgradeC = 1;
        },
        reset: () => {
            GameManager.upgrades.lanceUpgradeC = 0;
        }
    },
]
