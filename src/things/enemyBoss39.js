import RectBoss from "./_rectBoss.js";
import * as K from "./_bossKit.js";
import { RECT_BOSS_TELEGRAPHS, aureoleRings }
    from "./telegraphDefs.js";

// THE AUREOLE — Boss Arena / editor boss (boss39), no relic
// (flagged for Evan). Verb: MIND THE HALO — a great ring
// ignites around the arena centre, alternating narrow/wide;
// stand inside the ring or outside it, never on the band.
// Phase 3 adds a second inner ring (the eye stays safe).
// The drawn annulus is the hit shape exactly (distance
// judged on the player box). HP 840 provisional.
export default class Boss39 extends RectBoss {
    static TYPE = 'boss39';
    static SPAWN_METHOD = 'spawnBoss39';
    static MAX_HEALTH = 840;
    static COLOR = 0xfde047;
    static LABEL = 'THE AUREOLE';
    static SUBTITLE = 'INSIDE THE HALO, OR OUTSIDE IT.';
    static TELE_TEXT = 'MIND THE HALO';
    static OPEN_TEXT = 'HALO OPEN — STRIKE';
    static PHASE_TEXT = 'A SECOND HALO BLOOMS';
    static TEXTURE = 'aureole';
    static OPEN_TEXTURE = 'aureoleOpen';
    static BOUNTY = 1700;
    static TELE = RECT_BOSS_TELEGRAPHS.boss39.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss39.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Concentric halo rings + ray ticks + face.
            g.lineStyle(12, open ? 0xf59e0b : 0xca8a04, 1)
                .strokeCircle(c, 92, 68);
            g.lineStyle(7, 0xfde047, 1).strokeCircle(c, 92, 46);
            g.lineStyle(6, 0xfde047, 0.95);
            for (let i = 0; i < 8; i++) {
                const a = i * Math.PI / 4;
                g.lineBetween(c + Math.cos(a) * 76,
                    92 + Math.sin(a) * 76,
                    c + Math.cos(a) * 90, 92 + Math.sin(a) * 90);
            }
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 16, 84, 8); g.fillCircle(c + 16, 84, 8);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 16, 84, 3); g.fillCircle(c + 16, 84, 3);
            g.fillStyle(open ? 0xfbbf24 : 0xfde047, 1)
                .fillCircle(c, 112, open ? 18 : 11);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('aureole', false);
        make('aureoleOpen', true);
    }

    pattern() {
        const base = this.cycle % 2;
        return [{ code: this.phase === 3 ? base + 2 : base }];
    }
    rings(h) {
        return aureoleRings({
            left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY,
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code);
    }
    rectsFor(h) {
        return this.rings(h).map((r) => ({
            ...r, x0: r.cx - r.rOut, x1: r.cx + r.rOut,
            y0: r.cy - r.rOut, y1: r.cy + r.rOut,
        }));
    }
    drawHazardShape(g, r, telegraph) {
        const mid = (r.rIn + r.rOut) / 2;
        const width = r.rOut - r.rIn;
        if (telegraph) {
            g.lineStyle(width, Boss39.COLOR, 0.2)
                .strokeCircle(r.cx, r.cy, mid);
            for (const rr of [r.rIn, r.rOut]) {
                g.lineStyle(9, 0x111827, 0.85)
                    .strokeCircle(r.cx, r.cy, rr);
                g.lineStyle(6, Boss39.COLOR, 0.98);
                for (let i = 0; i < 28; i++) {
                    const a0 = (i / 28) * Math.PI * 2;
                    const a1 = a0 + (0.58 / 28) * Math.PI * 2;
                    g.lineBetween(r.cx + Math.cos(a0) * rr,
                        r.cy + Math.sin(a0) * rr,
                        r.cx + Math.cos(a1) * rr,
                        r.cy + Math.sin(a1) * rr);
                }
            }
        } else {
            g.lineStyle(width, Boss39.COLOR, 0.45)
                .strokeCircle(r.cx, r.cy, mid);
            g.lineStyle(5, 0xffffff, 0.95)
                .strokeCircle(r.cx, r.cy, r.rIn);
            g.lineStyle(5, 0xffffff, 0.95)
                .strokeCircle(r.cx, r.cy, r.rOut);
        }
    }
    drawSafeMarks(g, h, telegraph) {
        const ring = this.rings(h)[0];
        if (!ring) return;
        g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75)
            .strokeCircle(ring.cx, ring.cy,
                Math.max(40, ring.rIn - 26));
    }
    judgeHazards(hazards) {
        const p = this.player;
        const box = K.playerBox(p);
        if (!box || p.alive === false) return;
        const samples = [
            [box.cx, box.cy], [box.l + 6, box.cy],
            [box.r - 6, box.cy], [box.cx, box.t + 6],
            [box.cx, box.b - 6]];
        for (const h of hazards) {
            for (const r of this.rings(h)) {
                if (samples.some(([x, y]) => {
                    const d = Math.hypot(x - r.cx, y - r.cy);
                    return d > r.rIn && d < r.rOut;
                })) {
                    K.hurt(this, 'hazard', p.x >= r.cx ? 1 : -1,
                        7, 900, -540);
                    return;
                }
            }
        }
    }
}
