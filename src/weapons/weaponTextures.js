// weaponTextures.js — generated silhouettes for the Pillar 1/2
// weapons (Prism Lance, Returning Chakram, Voltaic Coil, Echo
// Mortar) and Milestone 2 (Cinder Scatter, Snare Bloom).
// Same pattern as the
// boss textures (enemyCinder.ensureTextures): drawn once with
// Graphics, no new asset files. playerUI.setWeaponIcon reads
// `${name}icon`, so the icon keys must exist before equipWeapon
// returns — both weapon constructors call this first, and
// GhostPlayer calls it before drawing a remote charge/chakram.

export function ensureWeaponTextures(scene) {
    if (!scene?.textures || !scene?.add) return;
    const make = (key, size, draw) => {
        if (scene.textures.exists(key)) return;
        const g = scene.add.graphics();
        draw(g, size / 2);
        g.generateTexture(key, size, size);
        g.destroy();
    };
    // Prism Lance icon: a tall faceted diamond on a short haft —
    // reads as a lance, not the sword's blade or the orb's circle.
    make('prismlanceicon', 96, (g, c) => {
        g.fillStyle(0x164e63, 1);
        g.fillTriangle(c, 4, c - 20, 52, c + 20, 52);
        g.fillStyle(0x22d3ee, 1);
        g.fillTriangle(c, 4, c - 20, 52, c, 52);
        g.fillStyle(0xe879f9, 1);
        g.fillTriangle(c, 4, c, 52, c + 20, 52);
        g.fillStyle(0xffffff, 1);
        g.fillTriangle(c, 14, c - 7, 46, c + 7, 46);
        g.fillStyle(0xfacc15, 1);
        g.fillRect(c - 16, 52, 32, 7);
        g.fillStyle(0x78350f, 1);
        g.fillRect(c - 4, 59, 8, 30);
        g.fillStyle(0x22d3ee, 1);
        g.fillCircle(c, 92, 5);
    });
    // Chakram: a toothed ring with a hollow centre — distinct
    // from the shurikan's solid star at a glance, spinning or not.
    const ring = (g, c, r) => {
        g.fillStyle(0xf59e0b, 1);
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            const x = c + Math.cos(a) * r, y = c + Math.sin(a) * r;
            g.fillTriangle(x, y,
                c + Math.cos(a + 0.42) * r * 0.78,
                c + Math.sin(a + 0.42) * r * 0.78,
                c + Math.cos(a - 0.42) * r * 0.78,
                c + Math.sin(a - 0.42) * r * 0.78);
        }
        g.lineStyle(r * 0.34, 0xfbbf24, 1);
        g.strokeCircle(c, c, r * 0.72);
        g.lineStyle(r * 0.12, 0xfff7ed, 1);
        g.strokeCircle(c, c, r * 0.72);
        g.fillStyle(0xdc2626, 1);
        g.fillCircle(c, c + r * 0.72, r * 0.16);
    };
    make('chakram', 64, (g, c) => ring(g, c, 30));
    make('chakramicon', 96, (g, c) => ring(g, c, 44));
    // Voltaic Coil bolt: a horizontal lightning shard (rotated
    // to the throw direction in flight).
    make('coilbolt', 48, (g, c) => {
        g.fillStyle(0x164e63, 1);
        g.fillTriangle(46, c, 8, c - 11, 18, c);
        g.fillTriangle(46, c, 8, c + 11, 18, c);
        g.fillStyle(0x67e8f9, 1);
        g.fillTriangle(46, c, 14, c - 7, 22, c);
        g.fillTriangle(46, c, 14, c + 7, 22, c);
        g.fillStyle(0xffffff, 1);
        g.fillTriangle(44, c, 24, c - 3, 28, c + 3);
    });
    // Coil icon: a rod diamond wound with coil rings, arcing.
    make('voltaiccoilicon', 96, (g, c) => {
        g.lineStyle(5, 0x67e8f9, 1);
        for (let i = 0; i < 3; i++) {
            g.strokeEllipse(c, 34 + i * 16, 44 - i * 6, 16);
        }
        g.fillStyle(0x164e63, 1);
        g.fillTriangle(c, 6, c - 13, 34, c + 13, 34);
        g.fillStyle(0xa5f3fc, 1);
        g.fillTriangle(c, 6, c - 13, 34, c, 34);
        g.fillStyle(0xfacc15, 1);
        g.fillRect(c - 4, 34, 8, 48);
        g.fillStyle(0xffffff, 1);
        g.fillCircle(c, 22, 5);
    });
    // Mortar shell: a banded round bomb with a fuse nub.
    make('mortarshell', 48, (g, c) => {
        g.fillStyle(0x431407, 1);
        g.fillCircle(c, c + 4, 17);
        g.fillStyle(0x9a3412, 1);
        g.fillCircle(c - 4, c, 13);
        g.fillStyle(0xfb923c, 1);
        g.fillRect(c - 17, c + 2, 34, 6);
        g.fillStyle(0xfacc15, 1);
        g.fillRect(c - 3, c - 20, 6, 9);
        g.fillStyle(0xffffff, 1);
        g.fillCircle(c - 7, c - 4, 4);
    });
    // Mortar icon: a stubby tube lobbing a shell on a dotted arc.
    make('echomortaricon', 96, (g, c) => {
        g.fillStyle(0xfb923c, 1);
        for (let i = 0; i < 5; i++) {
            const t = i / 4;
            g.fillCircle(24 + t * 52, 58 - Math.sin(t * Math.PI) * 38, 3.5);
        }
        g.fillStyle(0x431407, 1);
        g.fillCircle(80, 58, 11);
        g.fillStyle(0xfb923c, 1);
        g.fillRect(69, 58, 22, 5);
        g.fillStyle(0x78350f, 1);
        g.fillTriangle(10, 88, 34, 88, 30, 58);
        g.fillTriangle(10, 88, 30, 58, 16, 54);
        g.fillStyle(0xfacc15, 1);
        g.fillRect(12, 50, 22, 8);
    });
    // Cinder pellet: a teardrop ember, rotated to flight.
    make('cinderpellet', 32, (g, c) => {
        g.fillStyle(0x7c2d12, 1);
        g.fillTriangle(30, c, 6, c - 8, 6, c + 8);
        g.fillStyle(0xfb923c, 1);
        g.fillTriangle(29, c, 11, c - 5, 11, c + 5);
        g.fillStyle(0xfde68a, 1);
        g.fillCircle(20, c, 4);
    });
    // Scatter icon: a stubby blunderbuss muzzle spraying embers
    // in a cone — reads as spread, not a single shot.
    make('cinderscattericon', 96, (g, c) => {
        g.fillStyle(0xfb923c, 1);
        for (const [x, y, r] of [[66, 22, 5], [80, 36, 6],
            [86, 48, 6], [80, 60, 6], [66, 74, 5], [74, 48, 4]]) {
            g.fillCircle(x, y, r);
        }
        g.fillStyle(0xfde68a, 1);
        g.fillCircle(86, 48, 3);
        g.fillStyle(0x431407, 1);
        g.fillTriangle(8, 38, 44, 42, 44, 54);
        g.fillTriangle(8, 58, 44, 54, 44, 42);
        g.fillStyle(0x78350f, 1);
        g.fillRect(4, 34, 14, 28);
        g.fillStyle(0xfacc15, 1);
        g.fillRect(40, 40, 8, 16);
    });
    // Snare Bloom icon: an open pink flower over a green ring —
    // the planted trap, not a thrown projectile.
    make('snarebloomicon', 96, (g, c) => {
        g.lineStyle(4, 0x84cc16, 0.9);
        g.strokeEllipse(c, 76, 76, 24);
        g.fillStyle(0x365314, 1);
        g.fillTriangle(c - 5, 78, c + 5, 78, c, 44);
        g.fillStyle(0xec4899, 1);
        for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
            g.fillCircle(c + Math.cos(a) * 17,
                36 + Math.sin(a) * 17, 11);
        }
        g.fillStyle(0xfde68a, 1);
        g.fillCircle(c, 36, 9);
        g.fillStyle(0xffffff, 1);
        g.fillCircle(c - 3, 33, 3);
    });
}
