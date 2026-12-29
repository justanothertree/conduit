import RectBoss from "./_rectBoss.js";
import * as K from "./_bossKit.js";
import { RECT_BOSS_TELEGRAPHS, anchorDiscs }
    from "./telegraphDefs.js";

// THE ANCHORWRIGHT — Boss Arena / editor boss (boss36), no
// relic (flagged for Evan). Verb: MIND THE ANCHORS — two
// great discs bloom at the arena flanks, alternating low
// (hug the centre or the far edges) and high (stay grounded,
// do not jump into them). Phase 3 adds a centre disc at the
// opposite height. The drawn disc is the hit shape exactly
// (point-in-circle judged on the player box). Phases shorten
// the bloom time; HP 780 provisional.
export default class Boss36 extends RectBoss {
    static TYPE = 'boss36';
    static SPAWN_METHOD = 'spawnBoss36';
    static MAX_HEALTH = 780;
    static COLOR = 0x38bdf8;
    static LABEL = 'THE ANCHORWRIGHT';
    static SUBTITLE = 'CENTRE WHEN LOW, GROUNDED WHEN HIGH.';
    static TELE_TEXT = 'MIND THE ANCHORS';
    static OPEN_TEXT = 'ANCHOR OPEN — STRIKE';
    static PHASE_TEXT = 'A THIRD ANCHOR DROPS';
    static TEXTURE = 'anchorwright';
    static OPEN_TEXTURE = 'anchorwrightOpen';
    static BOUNTY = 1550;
    static TELE = RECT_BOSS_TELEGRAPHS.boss36.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss36.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Chain links down to a great anchor silhouette.
            g.lineStyle(6, 0x94a3b8, 1);
            for (let i = 0; i < 3; i++) {
                g.strokeCircle(c, 14 + i * 16, 8);
            }
            const iron = open ? 0x0284c7 : 0x075985;
            g.fillStyle(iron, 1);
            g.fillRect(c - 9, 52, 18, 104); // shank
            g.fillRect(c - 46, 66, 92, 14); // stock
            // Curved arms + flukes.
            g.fillTriangle(c - 9, 156, c - 66, 104, c - 40, 168);
            g.fillTriangle(c + 9, 156, c + 66, 104, c + 40, 168);
            g.fillTriangle(c - 66, 104, c - 44, 96, c - 52, 126);
            g.fillTriangle(c + 66, 104, c + 44, 96, c + 52, 126);
            // Eyes on the stock, core in the shank.
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 26, 60, 7); g.fillCircle(c + 26, 60, 7);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 26, 60, 3); g.fillCircle(c + 26, 60, 3);
            g.fillStyle(open ? 0xfbbf24 : 0x38bdf8, 1)
                .fillCircle(c, 118, open ? 19 : 12);
            g.fillStyle(0xffffff, 1).fillCircle(c - 5, 112, 4);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('anchorwright', false);
        make('anchorwrightOpen', true);
    }

    pattern() {
        const base = this.cycle % 2;
        // Phase 3 codes add the opposite-height centre disc.
        return [{ code: this.phase === 3 ? base + 2 : base }];
    }

    // Exact disc geometry lives in telegraphDefs.js
    // (shared with the editor telegraph preview — no drift).
    discs(h) {
        return anchorDiscs({
            left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY,
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code);
    }
    rectsFor(h) {
        return this.discs(h).map((d) => ({
            ...d, x0: d.cx - d.r, x1: d.cx + d.r,
            y0: d.cy - d.r, y1: d.cy + d.r,
        }));
    }
    drawHazardShape(g, r, telegraph) {
        if (telegraph) {
            g.fillStyle(Boss36.COLOR, 0.2).fillCircle(r.cx, r.cy, r.r);
            g.lineStyle(6, Boss36.COLOR, 0.98); // B polish: thicker telegraph
            for (let i = 0; i < 24; i++) {
                const a0 = (i / 24) * Math.PI * 2;
                const a1 = a0 + (0.58 / 24) * Math.PI * 2;
                g.lineBetween(r.cx + Math.cos(a0) * r.r,
                    r.cy + Math.sin(a0) * r.r,
                    r.cx + Math.cos(a1) * r.r,
                    r.cy + Math.sin(a1) * r.r);
            }
            // Anchor mark at the disc centre.
            g.lineStyle(6, Boss36.COLOR, 0.95);
            g.lineBetween(r.cx, r.cy - 30, r.cx, r.cy + 26);
            g.lineBetween(r.cx - 20, r.cy - 14, r.cx + 20, r.cy - 14);
            g.lineBetween(r.cx - 26, r.cy + 8, r.cx, r.cy + 30);
            g.lineBetween(r.cx + 26, r.cy + 8, r.cx, r.cy + 30);
        } else {
            g.fillStyle(Boss36.COLOR, 0.45).fillCircle(r.cx, r.cy, r.r);
            g.lineStyle(5, 0xffffff, 0.95).strokeCircle(r.cx, r.cy, r.r);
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
            for (const d of this.discs(h)) {
                if (samples.some(([x, y]) =>
                    Math.hypot(x - d.cx, y - d.cy) < d.r)) {
                    K.hurt(this, 'hazard', p.x >= d.cx ? 1 : -1,
                        7, 900, -540);
                    return;
                }
            }
        }
    }
}
