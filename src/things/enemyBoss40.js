import RectBoss from "./_rectBoss.js";
import { RECT_BOSS_TELEGRAPHS, sundialShadows }
    from "./telegraphDefs.js";

// THE SUNDIAL — Boss Arena / editor boss (boss40), no relic
// (flagged for Evan). STAND BETWEEN THE SHADOWS. Drawn rects are the hit rects
// exactly; guests mirror the same construct rows. HP 860
// provisional.
export default class Boss40 extends RectBoss {
    static TYPE = 'boss40';
    static SPAWN_METHOD = 'spawnBoss40';
    static MAX_HEALTH = 860;
    static COLOR = 0xf59e0b;
    static LABEL = 'THE SUNDIAL';
    static SUBTITLE = 'STAND BETWEEN THE SHADOWS.';
    static TELE_TEXT = 'MIND THE SHADOW';
    static OPEN_TEXT = 'SHADOW OPEN — STRIKE';
    static PHASE_TEXT = 'NOON BAND FALLS';
    static TEXTURE = 'sundial';
    static OPEN_TEXTURE = 'sundialOpen';
    static BOUNTY = 1750;
    static TELE = RECT_BOSS_TELEGRAPHS.boss40.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss40.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(open?0xb45309:0x92400e,1); g.fillTriangle(c-70,170,c+70,170,c,60); g.lineStyle(10,open?0xfbbf24:0xf59e0b,1); g.lineBetween(c,60,c+54,150); g.fillStyle(0xffffff,1); g.fillCircle(c-18,120,8); g.fillCircle(c+18,120,8); g.fillStyle(0x111827,1); g.fillCircle(c-18,120,3); g.fillCircle(c+18,120,3);
            g.fillStyle(open ? 0xfbbf24 : 0xf59e0b, 1)
                .fillCircle(c, 150, open ? 17 : 11);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('sundial', false);
        make('sundialOpen', true);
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
        return sundialShadows({
            ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code).filter((r) => r.kind === 'rect');
    }
    drawSafeMarks(g, h, telegraph) {
        const safe = sundialShadows({ ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop }, h.code)
            .find((r) => r.kind === 'safeRect');
        if (!safe) return;
        g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75)
            .strokeRect(safe.x0, safe.y0,
                safe.x1 - safe.x0, safe.y1 - safe.y0);
    }
}
