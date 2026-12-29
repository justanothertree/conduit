import RectBoss from "./_rectBoss.js";
import {
    RECT_BOSS_TELEGRAPHS, cartographerColumn,
} from "./telegraphDefs.js";

// THE CARTOGRAPHER — Boss Arena / editor boss (boss31), no
// relic (flagged for Evan). Verb: CHART THE MERIDIAN — the
// arena divides into five dashed columns; four ignite, one
// (green-ringed, compass-marked) stays safe. The safe column
// steps two over each volley so it never repeats in place.
// Phases shorten the charting time; HP 680 provisional.
export default class Boss31 extends RectBoss {
    static TYPE = 'boss31';
    static SPAWN_METHOD = 'spawnBoss31';
    static MAX_HEALTH = 680;
    static COLOR = 0x2dd4bf;
    static LABEL = 'THE CARTOGRAPHER';
    static SUBTITLE = 'STAND IN THE SAFE MERIDIAN.';
    static TELE_TEXT = 'CHART THE MERIDIAN';
    static OPEN_TEXT = 'COMPASS OPEN — STRIKE';
    static PHASE_TEXT = 'THE MAP REDRAWS';
    static TEXTURE = 'cartographer';
    static OPEN_TEXTURE = 'cartographerOpen';
    static BOUNTY = 1300;
    static TELE = RECT_BOSS_TELEGRAPHS.boss31.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss31.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Wide-brim surveyor hat + parchment face.
            g.fillStyle(0x134e4a, 1).fillEllipse(c, 44, 150, 30);
            g.fillStyle(0x0f766e, 1).fillRect(c - 38, 10, 76, 38);
            g.fillStyle(0xfde68a, 1).fillRect(c - 34, 52, 68, 54);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 15, 76, 5); g.fillCircle(c + 15, 76, 5);
            g.fillRect(c - 12, 96, 24, 5);
            // Teal coat, unrolled map scroll across the chest.
            g.fillStyle(open ? 0x0d9488 : 0x115e59, 1);
            g.fillTriangle(c - 40, 106, c + 40, 106, c + 60, 188);
            g.fillTriangle(c - 40, 106, c - 60, 188, c + 60, 188);
            g.fillStyle(0xfef3c7, 1).fillRect(c - 52, 122, 104, 44);
            g.lineStyle(3, 0x2dd4bf, 1);
            for (let i = -2; i <= 2; i++) g.lineBetween(c + i * 20, 122, c + i * 20, 166);
            g.lineStyle(3, 0xf59e0b, 1).lineBetween(c - 52, 144, c + 52, 144);
            // Compass core: gold + big when open.
            g.fillStyle(open ? 0xfbbf24 : 0x2dd4bf, 1).fillCircle(c, 144, open ? 20 : 13);
            g.lineStyle(4, 0xffffff, 1);
            g.lineBetween(c, 144 - (open ? 17 : 10), c, 144 + (open ? 17 : 10));
            g.lineBetween(c - (open ? 17 : 10), 144, c + (open ? 17 : 10), 144);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('cartographer', false);
        make('cartographerOpen', true);
    }

    pattern() { return [{ code: (this.cycle * 2) % 5 }]; }

    // Exact column geometry lives in telegraphDefs.js
    // (shared with the editor telegraph preview — no drift).
    arena() {
        return { left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY, groundTop: this.groundTop };
    }
    columnRect(i) { return cartographerColumn(this.arena(), i); }
    rectsFor(h) {
        return RECT_BOSS_TELEGRAPHS.boss31.shapes(this.arena(), h.code)
            .filter((r) => r.kind === 'rect');
    }
    drawSafeMarks(g, h, telegraph) {
        const r = this.columnRect(h.code % 5);
        g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75) // B polish: safe lane reads at 360px.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
        const cx = (r.x0 + r.x1) / 2, cy = this.groundTop - 90;
        g.lineStyle(6, 0x4ade80, 0.95);
        g.lineBetween(cx, cy - 34, cx, cy + 34);
        g.lineBetween(cx - 34, cy, cx + 34, cy);
        g.strokeCircle(cx, cy, 24);
    }
}
