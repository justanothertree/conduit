// weaponTextures.js — generated silhouettes for the Pillar 1
// weapons (Prism Lance, Returning Chakram). Same pattern as the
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
}
