import RectBoss from "./_rectBoss.js";
import { RECT_BOSS_TELEGRAPHS, meridianWalls }
    from "./telegraphDefs.js";

// THE MERIDIAN — Boss Arena / editor boss (boss43), no
// relic (flagged for Evan). STAND IN THE MERIDIAN GAP. Drawn rects are the hit
// rects exactly; guests mirror the same construct rows.
// HP 920 provisional.
export default class Boss43 extends RectBoss {
    static TYPE = 'boss43';
    static SPAWN_METHOD = 'spawnBoss43';
    static MAX_HEALTH = 920;
    static COLOR = 0x818cf8;
    static LABEL = 'THE MERIDIAN';
    static SUBTITLE = 'STAND IN THE MERIDIAN GAP.';
    static TELE_TEXT = 'MIND THE WALLS';
    static OPEN_TEXT = 'MERIDIAN OPEN — STRIKE';
    static PHASE_TEXT = 'THE GAP NARROWS';
    static TEXTURE = 'meridian';
    static OPEN_TEXTURE = 'meridianOpen';
    static BOUNTY = 1900;
    static TELE = RECT_BOSS_TELEGRAPHS.boss43.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss43.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(open?0x4338ca:0x3730a3,1); g.fillRect(c-76,30,34,140); g.fillRect(c+42,30,34,140); g.lineStyle(8,open?0xa5b4fc:0x818cf8,1); g.lineBetween(c,30,c,170);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 18, 92, 8); g.fillCircle(c + 18, 92, 8);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 18, 92, 3); g.fillCircle(c + 18, 92, 3);
            g.fillStyle(open ? 0xfbbf24 : 0x818cf8, 1)
                .fillCircle(c, 150, open ? 17 : 11);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('meridian', false);
        make('meridianOpen', true);
    }

    pattern() {
        const base = this.cycle % 3;
        return [{ code: this.phase === 3 ? base + 3 : base }];
    }
    arena() {
        return { left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY, groundTop: this.groundTop };
    }
    rectsFor(h) {
        return meridianWalls({
            ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code).filter((r) => r.kind === 'rect');
    }
    drawSafeMarks(g, h, telegraph) {
        const safe = meridianWalls({ ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop }, h.code)
            .find((r) => r.kind === 'safeRect');
        if (!safe) return;
        g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75)
            .strokeRect(safe.x0, safe.y0,
                safe.x1 - safe.x0, safe.y1 - safe.y0);
    }
}
