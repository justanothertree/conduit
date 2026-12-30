import RectBoss from "./_rectBoss.js";
import { RECT_BOSS_TELEGRAPHS, tidegateBands }
    from "./telegraphDefs.js";

// THE TIDEGATE — Boss Arena / editor boss (boss41), no relic
// (flagged for Evan). STAND IN THE GREEN STRATUM. Drawn rects are the hit rects
// exactly; guests mirror the same construct rows. HP 880
// provisional.
export default class Boss41 extends RectBoss {
    static TYPE = 'boss41';
    static SPAWN_METHOD = 'spawnBoss41';
    static MAX_HEALTH = 880;
    static COLOR = 0x38bdf8;
    static LABEL = 'THE TIDEGATE';
    static SUBTITLE = 'STAND IN THE GREEN STRATUM.';
    static TELE_TEXT = 'MIND THE TIDE';
    static OPEN_TEXT = 'TIDE OPEN — STRIKE';
    static PHASE_TEXT = 'THE STRATUM NARROWS';
    static TEXTURE = 'tidegate';
    static OPEN_TEXTURE = 'tidegateOpen';
    static BOUNTY = 1800;
    static TELE = RECT_BOSS_TELEGRAPHS.boss41.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss41.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(open?0x0369a1:0x075985,1); g.fillRect(c-70,40,24,130); g.fillRect(c+46,40,24,130); g.fillRect(c-70,40,140,20); g.lineStyle(9,open?0x7dd3fc:0x38bdf8,1); for(let i=0;i<3;i++){g.beginPath(); g.arc(c-36+i*36,120,18,Math.PI,0,false); g.strokePath();} g.fillStyle(0xffffff,1); g.fillCircle(c-18,80,8); g.fillCircle(c+18,80,8); g.fillStyle(0x111827,1); g.fillCircle(c-18,80,3); g.fillCircle(c+18,80,3);
            g.fillStyle(open ? 0xfbbf24 : 0x38bdf8, 1)
                .fillCircle(c, 150, open ? 17 : 11);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('tidegate', false);
        make('tidegateOpen', true);
    }

    pattern() {
        const base = this.cycle % 4;
        return [{ code: this.phase === 3 ? base + 4 : base }];
    }
    arena() {
        return { left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY, groundTop: this.groundTop };
    }
    rectsFor(h) {
        return tidegateBands({
            ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code).filter((r) => r.kind === 'rect');
    }
    drawSafeMarks(g, h, telegraph) {
        const safe = tidegateBands({ ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop }, h.code)
            .find((r) => r.kind === 'safeRect');
        if (!safe) return;
        g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75)
            .strokeRect(safe.x0, safe.y0,
                safe.x1 - safe.x0, safe.y1 - safe.y0);
    }
}
