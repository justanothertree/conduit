import RectBoss from "./_rectBoss.js";
import {
    RECT_BOSS_TELEGRAPHS, ARCHIVIST_TIERS, archivistBand,
} from "./telegraphDefs.js";

// THE ARCHIVIST — Boss Arena / editor boss (boss32), no relic
// (flagged for Evan). Verb: MIND THE SHELF — one full-width
// shelf band telegraphs at a height tier and slams solid:
// low shelf = jump it (or take a ledge), high shelf = stay on
// the floor, middle shelf = stay grounded, do not jump into
// it. Tiers cycle so the answer changes every volley.
// Phases shorten the shelving time; HP 700 provisional.
export default class Boss32 extends RectBoss {
    static TYPE = 'boss32';
    static SPAWN_METHOD = 'spawnBoss32';
    static MAX_HEALTH = 700;
    static COLOR = 0xf59e0b;
    static LABEL = 'THE ARCHIVIST';
    static SUBTITLE = 'MIND THE SHELF HEIGHT.';
    static TELE_TEXT = 'MIND THE SHELF';
    static OPEN_TEXT = 'STACK OPEN — STRIKE';
    static PHASE_TEXT = 'THE STACKS SHIFT';
    static TEXTURE = 'archivist';
    static OPEN_TEXTURE = 'archivistOpen';
    static BOUNTY = 1350;
    static TELE = RECT_BOSS_TELEGRAPHS.boss32.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss32.liveMs;
    static TIERS = ARCHIVIST_TIERS;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Towering book-stack body with spine bands.
            const cols = [0x92400e, 0x7c2d12, 0x78350f, 0x9a3412];
            for (let i = 0; i < 4; i++) {
                g.fillStyle(cols[i], 1).fillRect(c - 52 + (i % 2) * 8, 70 + i * 30, 104 - (i % 2) * 16, 28);
                g.fillStyle(0xfde68a, 1).fillRect(c - 40 + (i % 2) * 8, 78 + i * 30, 10, 12);
            }
            // Parchment face + spectacles over the top book.
            g.fillStyle(0xfde68a, 1).fillRect(c - 32, 14, 64, 52);
            g.lineStyle(4, 0x111827, 1);
            g.strokeCircle(c - 15, 38, 12); g.strokeCircle(c + 15, 38, 12);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 15, 38, 4); g.fillCircle(c + 15, 38, 4);
            g.fillRect(c - 12, 56, 24, 5);
            // Bookmark ribbon + catalogue core.
            g.fillStyle(0xdc2626, 1);
            g.fillTriangle(c + 30, 70, c + 46, 70, c + 38, 150);
            g.fillStyle(open ? 0xfbbf24 : 0xf59e0b, 1).fillCircle(c, 128, open ? 20 : 13);
            g.fillStyle(0xffffff, 1).fillCircle(c - 5, 122, 4);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('archivist', false);
        make('archivistOpen', true);
    }

    pattern() { return [{ code: this.cycle % Boss32.TIERS.length }]; }
    teleText() {
        const tier = Boss32.TIERS[this.hazards[0]?.code % Boss32.TIERS.length];
        return tier === 'low' ? 'LOW SHELF — JUMP'
            : tier === 'high' ? 'HIGH SHELF — STAY LOW' : 'MIDDLE SHELF — STAY GROUNDED';
    }
    // Exact shelf-band geometry lives in telegraphDefs.js
    // (shared with the editor telegraph preview — no drift).
    rectsFor(h) {
        return [archivistBand({
            left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY,
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code).shape];
    }
    drawHazardShape(g, r, telegraph, h) {
        super.drawHazardShape(g, r, telegraph, h);
        // Book-spine ticks so the band reads as a shelf.
        g.lineStyle(6, telegraph ? 0xf59e0b : 0xffffff, 0.9); // B polish
        for (let x = r.x0 + 40; x < r.x1 - 20; x += 72) g.lineBetween(x, r.y0 + 8, x, r.y1 - 8);
    }
}
