import RectBoss from "./_rectBoss.js";
import { RECT_BOSS_TELEGRAPHS, combTeeth }
    from "./telegraphDefs.js";

// THE COMBWRIGHT — Boss Arena / editor boss (boss38), no
// relic (flagged for Evan). Verb: MIND THE TEETH — five comb
// teeth drop from the ceiling, alternating long (to the
// floor) and short (stopping overhead); stand under a short
// tooth or between teeth. The comb steps sideways each
// volley; phase 3 teeth widen. Drawn rects are hit rects
// exactly. HP 820 provisional.
export default class Boss38 extends RectBoss {
    static TYPE = 'boss38';
    static SPAWN_METHOD = 'spawnBoss38';
    static MAX_HEALTH = 820;
    static COLOR = 0x22d3ee;
    static LABEL = 'THE COMBWRIGHT';
    static SUBTITLE = 'STAND UNDER A SHORT TOOTH.';
    static TELE_TEXT = 'MIND THE TEETH';
    static OPEN_TEXT = 'COMB OPEN — STRIKE';
    static PHASE_TEXT = 'THE TEETH WIDEN';
    static TEXTURE = 'combwright';
    static OPEN_TEXTURE = 'combwrightOpen';
    static BOUNTY = 1650;
    static TELE = RECT_BOSS_TELEGRAPHS.boss38.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss38.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Great comb: spine bar + alternating teeth.
            g.fillStyle(open ? 0x0e7490 : 0x155e75, 1);
            g.fillRect(c - 76, 34, 152, 30);
            for (let i = 0; i < 6; i++) {
                const x = c - 64 + i * 26;
                const len = i % 2 ? 72 : 108;
                g.fillTriangle(x - 9, 64, x + 9, 64, x, 64 + len);
            }
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 22, 49, 8); g.fillCircle(c + 22, 49, 8);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 22, 49, 3); g.fillCircle(c + 22, 49, 3);
            g.fillStyle(open ? 0xfbbf24 : 0x22d3ee, 1)
                .fillCircle(c, 49, open ? 16 : 10);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('combwright', false);
        make('combwrightOpen', true);
    }

    pattern() {
        const base = this.cycle % 3;
        return [{ code: this.phase === 3 ? base + 3 : base }];
    }
    rectsFor(h) {
        return combTeeth({
            left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY,
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code);
    }
    // Phone readability: green floor ticks under each short
    // tooth (the safe stand), mirrored for guests via the
    // same construct code.
    drawSafeMarks(g, h, telegraph) {
        const gt = h.groundTop ?? this.groundTop;
        for (const r of this.rectsFor(h)) {
            if (r.y1 >= gt - 4) continue;
            g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75);
            g.lineBetween(r.x0 + 8, gt - 6, r.x1 - 8, gt - 6);
            const cx = (r.x0 + r.x1) / 2;
            g.lineBetween(cx, gt - 34, cx, gt - 6);
        }
    }
}
