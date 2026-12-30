import RectBoss from "./_rectBoss.js";
import { RECT_BOSS_TELEGRAPHS, observatorySteps }
    from "./telegraphDefs.js";

// THE OBSERVATORY — Boss Arena / editor boss (boss45), no
// relic (flagged for Evan). HOLD THE FLOOR POCKET. Drawn rects are the hit
// rects exactly; guests mirror the same construct rows.
// HP 960 provisional.
export default class Boss45 extends RectBoss {
    static TYPE = 'boss45';
    static SPAWN_METHOD = 'spawnBoss45';
    static MAX_HEALTH = 960;
    static COLOR = 0xe879f9;
    static LABEL = 'THE OBSERVATORY';
    static SUBTITLE = 'HOLD THE FLOOR POCKET.';
    static TELE_TEXT = 'MIND THE STEPS';
    static OPEN_TEXT = 'DOME OPEN — STRIKE';
    static PHASE_TEXT = 'STEPS STEEPEN';
    static TEXTURE = 'observatory';
    static OPEN_TEXTURE = 'observatoryOpen';
    static BOUNTY = 2000;
    static TELE = RECT_BOSS_TELEGRAPHS.boss45.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss45.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(open?0x86198f:0x701a75,1); g.fillEllipse(c,104,142,104); g.fillRect(c-70,104,140,66); g.lineStyle(9,open?0xf0abfc:0xe879f9,1); g.lineBetween(c-10,96,c+58,34); g.fillStyle(0xffffff,1); g.fillCircle(c+62,30,7);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 18, 92, 8); g.fillCircle(c + 18, 92, 8);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 18, 92, 3); g.fillCircle(c + 18, 92, 3);
            g.fillStyle(open ? 0xfbbf24 : 0xe879f9, 1)
                .fillCircle(c, 150, open ? 17 : 11);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('observatory', false);
        make('observatoryOpen', true);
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
        return observatorySteps({
            ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code).filter((r) => r.kind === 'rect');
    }
    drawSafeMarks(g, h, telegraph) {
        const safe = observatorySteps({ ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop }, h.code)
            .find((r) => r.kind === 'safeRect');
        if (!safe) return;
        g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75)
            .strokeRect(safe.x0, safe.y0,
                safe.x1 - safe.x0, safe.y1 - safe.y0);
    }
}
