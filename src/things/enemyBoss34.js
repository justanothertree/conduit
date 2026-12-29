import RectBoss from "./_rectBoss.js";
import * as K from "./_bossKit.js";
import {
    RECT_BOSS_TELEGRAPHS, harrowFurrows,
} from "./telegraphDefs.js";

// THE HARROW — Boss Arena / editor boss (boss34), no relic
// (flagged for Evan). Verb: FURROW THE FIELD — three diagonal
// furrow bands plough ceiling-to-floor, slope alternating
// each volley; stand between the furrows. Phase 3 crosses
// both slopes at once (floor gaps unchanged, airspace
// closes). The drawn parallelogram is the hit shape exactly
// (centre-line judge on the player box). Phases shorten the
// plough time; HP 740 provisional.
export default class Boss34 extends RectBoss {
    static TYPE = 'boss34';
    static SPAWN_METHOD = 'spawnBoss34';
    static MAX_HEALTH = 740;
    static COLOR = 0xa3e635;
    static LABEL = 'THE HARROW';
    static SUBTITLE = 'STAND BETWEEN THE FURROWS.';
    static TELE_TEXT = 'FURROW THE FIELD';
    static OPEN_TEXT = 'PLOUGHSHARE OPEN — STRIKE';
    static PHASE_TEXT = 'THE FIELD CROSSES';
    static TEXTURE = 'harrow';
    static OPEN_TEXTURE = 'harrowOpen';
    static BOUNTY = 1450;
    static TELE = RECT_BOSS_TELEGRAPHS.boss34.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss34.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Plough beam + handles over a toothed harrow frame.
            g.lineStyle(10, 0x713f12, 1);
            g.lineBetween(c - 58, 26, c + 30, 92);
            g.lineBetween(c - 58, 26, c - 78, 66);
            g.lineBetween(c - 58, 26, c - 34, 70);
            // Frame bar with hanging teeth (the silhouette).
            g.fillStyle(open ? 0x65a30d : 0x3f6212, 1);
            g.fillRect(c - 72, 96, 144, 20);
            for (let i = 0; i < 6; i++) {
                const x = c - 60 + i * 24;
                g.fillTriangle(x - 8, 116, x + 8, 116, x, 168);
            }
            // Eyes on the beam joint, seed core in the frame.
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 8, 62, 8); g.fillCircle(c + 14, 76, 8);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 8, 62, 3); g.fillCircle(c + 14, 76, 3);
            g.fillStyle(open ? 0xfbbf24 : 0xa3e635, 1)
                .fillCircle(c, 106, open ? 17 : 11);
            g.fillStyle(0xffffff, 1).fillCircle(c - 4, 101, 3);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('harrow', false);
        make('harrowOpen', true);
    }

    pattern() {
        const base = this.cycle % 4;
        // Phase 3: both slopes cross in one volley.
        return this.phase === 3
            ? [{ code: base }, { code: base ^ 1 }]
            : [{ code: base }];
    }

    // Exact furrow geometry lives in telegraphDefs.js
    // (shared with the editor telegraph preview — no drift).
    arena() {
        return { left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY, groundTop: this.groundTop };
    }
    furrows(h) {
        return harrowFurrows({
            ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code);
    }
    rectsFor(h) { return this.furrows(h); }
    drawHazardShape(g, r, telegraph) {
        const pts = r.pts;
        if (telegraph) {
            g.fillStyle(Boss34.COLOR, 0.2).fillPoints(pts, true);
            g.lineStyle(6, Boss34.COLOR, 0.98); // B polish: thicker telegraph
            for (let i = 0; i < 4; i++) {
                const a = pts[i], b = pts[(i + 1) % 4];
                const steps = Math.max(1,
                    Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 44));
                for (let s = 0; s < steps; s++) {
                    const t0 = s / steps, t1 = t0 + 0.58 / steps;
                    g.lineBetween(a.x + (b.x - a.x) * t0,
                        a.y + (b.y - a.y) * t0,
                        a.x + (b.x - a.x) * t1,
                        a.y + (b.y - a.y) * t1);
                }
            }
        } else {
            g.fillStyle(Boss34.COLOR, 0.45).fillPoints(pts, true);
            g.lineStyle(5, 0xffffff, 0.95).strokePoints(pts, true);
        }
    }
    judgeHazards(hazards) {
        const p = this.player;
        const box = K.playerBox(p);
        if (!box || p.alive === false) return;
        const samples = [
            [box.cx, box.cy], [box.l + 6, box.cy], [box.r - 6, box.cy],
            [box.cx, box.t + 6], [box.cx, box.b - 6]];
        for (const h of hazards) {
            for (const f of this.furrows(h)) {
                const hit = samples.some(([x, y]) => {
                    if (y < f.top || y > f.ground) return false;
                    const t = (f.ground - y) / (f.ground - f.top);
                    return Math.abs(x - (f.cx + f.shift * t)) < f.halfW;
                });
                if (hit) {
                    K.hurt(this, 'hazard', p.x >= f.cx ? 1 : -1,
                        7, 900, -540);
                    return;
                }
            }
        }
    }
}
