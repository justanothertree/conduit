import RectBoss from "./_rectBoss.js";
import { RECT_BOSS_TELEGRAPHS, greenhouseVines }
    from "./telegraphDefs.js";

// THE GREENHOUSE — Boss Arena / editor boss (boss44), no
// relic (flagged for Evan). STAND BETWEEN THE VINES. Drawn rects are the hit
// rects exactly; guests mirror the same construct rows.
// HP 940 provisional.
export default class Boss44 extends RectBoss {
    static TYPE = 'boss44';
    static SPAWN_METHOD = 'spawnBoss44';
    static MAX_HEALTH = 940;
    static COLOR = 0x4ade80;
    static LABEL = 'THE GREENHOUSE';
    static SUBTITLE = 'STAND BETWEEN THE VINES.';
    static TELE_TEXT = 'MIND THE VINES';
    static OPEN_TEXT = 'GLASS OPEN — STRIKE';
    static PHASE_TEXT = 'VINES THICKEN';
    static TEXTURE = 'greenhouse';
    static OPEN_TEXTURE = 'greenhouseOpen';
    static BOUNTY = 1950;
    static TELE = RECT_BOSS_TELEGRAPHS.boss44.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss44.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(open?0x166534:0x14532d,1); g.fillTriangle(c-72,170,c+72,170,c,36); g.lineStyle(7,open?0x86efac:0x4ade80,1); for(let i=-2;i<=2;i++) g.lineBetween(c+i*28,170,c+i*10,60);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 18, 92, 8); g.fillCircle(c + 18, 92, 8);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 18, 92, 3); g.fillCircle(c + 18, 92, 3);
            g.fillStyle(open ? 0xfbbf24 : 0x4ade80, 1)
                .fillCircle(c, 150, open ? 17 : 11);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('greenhouse', false);
        make('greenhouseOpen', true);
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
        return greenhouseVines({
            ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code).filter((r) => r.kind === 'rect');
    }
    drawSafeMarks(g, h, telegraph) {
        const safe = greenhouseVines({ ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop }, h.code)
            .find((r) => r.kind === 'safeRect');
        if (!safe) return;
        g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75)
            .strokeRect(safe.x0, safe.y0,
                safe.x1 - safe.x0, safe.y1 - safe.y0);
    }
}
