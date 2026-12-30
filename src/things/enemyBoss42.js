import RectBoss from "./_rectBoss.js";
import { RECT_BOSS_TELEGRAPHS, foundryPools }
    from "./telegraphDefs.js";

// THE FOUNDRY — Boss Arena / editor boss (boss42), no relic
// (flagged for Evan). STAND BETWEEN THE POOLS. Drawn rects are the hit rects
// exactly; guests mirror the same construct rows. HP 900
// provisional.
export default class Boss42 extends RectBoss {
    static TYPE = 'boss42';
    static SPAWN_METHOD = 'spawnBoss42';
    static MAX_HEALTH = 900;
    static COLOR = 0xef4444;
    static LABEL = 'THE FOUNDRY';
    static SUBTITLE = 'STAND BETWEEN THE POOLS.';
    static TELE_TEXT = 'MIND THE POUR';
    static OPEN_TEXT = 'FURNACE OPEN — STRIKE';
    static PHASE_TEXT = 'POOLS WIDEN';
    static TEXTURE = 'foundry';
    static OPEN_TEXTURE = 'foundryOpen';
    static BOUNTY = 1850;
    static TELE = RECT_BOSS_TELEGRAPHS.boss42.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss42.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(open?0x991b1b:0x7f1d1d,1); g.fillEllipse(c,110,140,110); g.fillRect(c-24,20,48,44); g.fillStyle(0xf97316,1); g.fillEllipse(c,128,84,44); g.fillStyle(0xfde047,1); g.fillEllipse(c,128,44,22); g.fillStyle(0xffffff,1); g.fillCircle(c-20,92,8); g.fillCircle(c+20,92,8); g.fillStyle(0x111827,1); g.fillCircle(c-20,92,3); g.fillCircle(c+20,92,3);
            g.fillStyle(open ? 0xfbbf24 : 0xef4444, 1)
                .fillCircle(c, 150, open ? 17 : 11);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('foundry', false);
        make('foundryOpen', true);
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
        return foundryPools({
            ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code).filter((r) => r.kind === 'rect');
    }
    drawSafeMarks(g, h, telegraph) {
        const safe = foundryPools({ ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop }, h.code)
            .find((r) => r.kind === 'safeRect');
        if (!safe) return;
        g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75)
            .strokeRect(safe.x0, safe.y0,
                safe.x1 - safe.x0, safe.y1 - safe.y0);
    }
}
