import RectBoss from "./_rectBoss.js";
import * as K from "./_bossKit.js";
import {
    RECT_BOSS_TELEGRAPHS, PRISMARCH_R, prismarchDiamonds,
} from "./telegraphDefs.js";

// THE PRISMARCH — Boss Arena / editor boss (boss33), no relic
// (flagged for Evan). Verb: STAND BETWEEN THE PRISMS — three
// dashed diamond blast zones bloom across the floor; the gaps
// between diamonds (and the arena edges) are safe. The whole
// constellation shifts left/centre/right each volley. The
// drawn diamond is the hit shape exactly (point-in-diamond
// judged on the player box). Phases shorten the bloom time;
// HP 720 provisional.
export default class Boss33 extends RectBoss {
    static TYPE = 'boss33';
    static SPAWN_METHOD = 'spawnBoss33';
    static MAX_HEALTH = 720;
    static COLOR = 0xe879f9;
    static LABEL = 'THE PRISMARCH';
    static SUBTITLE = 'STAND BETWEEN THE PRISMS.';
    static TELE_TEXT = 'MIND THE PRISMS';
    static OPEN_TEXT = 'PRISM OPEN — STRIKE';
    static PHASE_TEXT = 'THE LIGHT SPLITS';
    static TEXTURE = 'prismarch';
    static OPEN_TEXTURE = 'prismarchOpen';
    static BOUNTY = 1400;
    static TELE = RECT_BOSS_TELEGRAPHS.boss33.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss33.liveMs;
    static R = PRISMARCH_R;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Great crystal prism body with facet lines.
            g.fillStyle(open ? 0xc026d3 : 0x86198f, 1);
            g.fillTriangle(c, 8, c + 62, 120, c - 62, 120);
            g.fillTriangle(c - 62, 120, c + 62, 120, c, 188);
            g.lineStyle(4, 0xf0abfc, 0.9);
            g.lineBetween(c, 8, c, 188);
            g.lineBetween(c - 62, 120, c + 62, 120);
            g.lineBetween(c, 8, c - 30, 120);
            g.lineBetween(c, 8, c + 30, 120);
            // Eyes in the upper facet, rainbow core below.
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 16, 74, 7); g.fillCircle(c + 16, 74, 7);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 16, 74, 3); g.fillCircle(c + 16, 74, 3);
            const cols = [0xef4444, 0xf59e0b, 0x4ade80, 0x38bdf8];
            cols.forEach((col, i) => {
                g.lineStyle(5, col, 0.95);
                g.lineBetween(c - 36 + i * 8, 150, c + 36 - i * 8, 150 + i * 2);
            });
            g.fillStyle(open ? 0xfbbf24 : 0xe879f9, 1).fillCircle(c, 128, open ? 20 : 13);
            g.fillStyle(0xffffff, 1).fillCircle(c - 5, 122, 4);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('prismarch', false);
        make('prismarchOpen', true);
    }

    pattern() { return [{ code: this.cycle % 3 }]; }

    // Exact diamond geometry lives in telegraphDefs.js
    // (shared with the editor telegraph preview — no drift).
    diamonds(h) {
        return prismarchDiamonds({
            left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY,
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code);
    }
    rectsFor(h) {
        return this.diamonds(h).map((d) => ({
            x0: d.cx - d.r, x1: d.cx + d.r, y0: d.cy - d.r, y1: d.cy + d.r,
        }));
    }
    drawHazardShape(g, r, telegraph) {
        const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
        const rx = (r.x1 - r.x0) / 2, ry = (r.y1 - r.y0) / 2;
        const pts = [{ x: cx, y: cy - ry }, { x: cx + rx, y: cy },
            { x: cx, y: cy + ry }, { x: cx - rx, y: cy }];
        if (telegraph) {
            g.fillStyle(Boss33.COLOR, 0.2).fillPoints(pts, true);
            g.lineStyle(6, Boss33.COLOR, 0.98); // B polish
            for (let i = 0; i < 4; i++) {
                const a = pts[i], b = pts[(i + 1) % 4];
                for (let s = 0; s < 4; s++) {
                    const t0 = s / 4, t1 = t0 + 0.55 / 4;
                    g.lineBetween(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0,
                        a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1);
                }
            }
        } else {
            g.fillStyle(Boss33.COLOR, 0.45).fillPoints(pts, true);
            g.lineStyle(5, 0xffffff, 0.95).strokePoints(pts, true);
        }
    }
    judgeHazards(hazards) {
        const p = this.player;
        const box = K.playerBox(p);
        if (!box || p.alive === false) return;
        const corners = [
            [box.cx, box.cy], [box.l + 6, box.cy], [box.r - 6, box.cy],
            [box.cx, box.t + 6], [box.cx, box.b - 6]];
        for (const h of hazards) {
            for (const d of this.diamonds(h)) {
                if (corners.some(([x, y]) =>
                    Math.abs(x - d.cx) / d.r + Math.abs(y - d.cy) / d.r < 1)) {
                    K.hurt(this, 'hazard', p.x >= d.cx ? 1 : -1, 7, 900, -540);
                    return;
                }
            }
        }
    }
}
