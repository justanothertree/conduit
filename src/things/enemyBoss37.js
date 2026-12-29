import RectBoss from "./_rectBoss.js";
import { RECT_BOSS_TELEGRAPHS, turnstileBlocks }
    from "./telegraphDefs.js";

// THE TURNSTILE — Boss Arena / editor boss (boss37), no relic
// (flagged for Evan). Verb: FIND THE CROSS — four corner
// blocks ignite, leaving a safe cross: a vertical lane (steps
// left/centre/right each volley) crossed by a horizontal
// band. Stand in the lane on the floor, or ride the band.
// Phase 3 narrows the lane. Drawn rects are the hit rects
// exactly; the green lane mark is the safe column. HP 800
// provisional.
export default class Boss37 extends RectBoss {
    static TYPE = 'boss37';
    static SPAWN_METHOD = 'spawnBoss37';
    static MAX_HEALTH = 800;
    static COLOR = 0xf97316;
    static LABEL = 'THE TURNSTILE';
    static SUBTITLE = 'STAND IN THE SAFE CROSS.';
    static TELE_TEXT = 'FIND THE CROSS';
    static OPEN_TEXT = 'GATE OPEN — STRIKE';
    static PHASE_TEXT = 'THE LANE NARROWS';
    static TEXTURE = 'turnstile';
    static OPEN_TEXTURE = 'turnstileOpen';
    static BOUNTY = 1600;
    static TELE = RECT_BOSS_TELEGRAPHS.boss37.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss37.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Fare-gate frame: two posts + three rotor arms.
            g.fillStyle(open ? 0x9a3412 : 0x7c2d12, 1);
            g.fillRect(c - 66, 30, 22, 140);
            g.fillRect(c + 44, 30, 22, 140);
            g.fillRect(c - 66, 30, 132, 18);
            g.lineStyle(13, open ? 0xfb923c : 0xea580c, 1);
            for (let i = 0; i < 3; i++) {
                const a = -Math.PI / 2 + i * Math.PI * 2 / 3;
                g.lineBetween(c, 104, c + Math.cos(a) * 52,
                    104 + Math.sin(a) * 52);
            }
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 20, 62, 8); g.fillCircle(c + 20, 62, 8);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 20, 62, 3); g.fillCircle(c + 20, 62, 3);
            g.fillStyle(open ? 0xfbbf24 : 0xf97316, 1)
                .fillCircle(c, 104, open ? 19 : 12);
            g.fillStyle(0xffffff, 1).fillCircle(c - 5, 98, 4);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('turnstile', false);
        make('turnstileOpen', true);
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
        return turnstileBlocks({
            ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code).filter((r) => r.kind === 'rect');
    }
    drawSafeMarks(g, h, telegraph) {
        const safe = turnstileBlocks({
            ...this.arena(),
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code).find((r) => r.kind === 'safeRect');
        if (!safe) return;
        g.lineStyle(7, 0x4ade80, telegraph ? 0.98 : 0.75)
            .strokeRect(safe.x0, safe.y0,
                safe.x1 - safe.x0, safe.y1 - safe.y0);
        const cx = (safe.x0 + safe.x1) / 2;
        const cy = (h.groundTop ?? this.groundTop) - 92;
        g.lineStyle(7, 0x4ade80, 0.98);
        g.lineBetween(cx, cy - 30, cx, cy + 30);
        g.lineBetween(cx - 30, cy, cx + 30, cy);
    }
}
