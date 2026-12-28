import RectBoss from "./_rectBoss.js";
import { RECT_BOSS_TELEGRAPHS, sieveLattice }
    from "./telegraphDefs.js";

// THE SIEVEWRIGHT — Boss Arena / editor boss (boss35), no
// relic (flagged for Evan). Verb: MIND THE MESH — a lattice
// of uprights and crossbars ignites; stand in a cell between
// uprights and stay grounded under the low crossbar. The
// lattice steps sideways each volley; phase 3 adds two extra
// uprights at the edges. Drawn rects are the hit rects
// exactly. Phases shorten the sifting time; HP 760
// provisional.
export default class Boss35 extends RectBoss {
    static TYPE = 'boss35';
    static SPAWN_METHOD = 'spawnBoss35';
    static MAX_HEALTH = 760;
    static COLOR = 0x818cf8;
    static LABEL = 'THE SIEVEWRIGHT';
    static SUBTITLE = 'STAY IN A CELL OF THE MESH.';
    static TELE_TEXT = 'MIND THE MESH';
    static OPEN_TEXT = 'SIEVE OPEN — STRIKE';
    static PHASE_TEXT = 'THE MESH TIGHTENS';
    static TEXTURE = 'sievewright';
    static OPEN_TEXTURE = 'sievewrightOpen';
    static BOUNTY = 1500;
    static TELE = RECT_BOSS_TELEGRAPHS.boss35.teleMs;
    static LIVE_MS = RECT_BOSS_TELEGRAPHS.boss35.liveMs;

    static ensureTextures(scene) {
        const F = 192, c = F / 2;
        const make = (key, open) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Great round sieve: rim ring + woven mesh grid.
            g.fillStyle(open ? 0x6366f1 : 0x3730a3, 1)
                .fillCircle(c, 88, 74);
            g.fillStyle(0x1e1b4b, 1).fillCircle(c, 88, 62);
            g.lineStyle(4, 0xa5b4fc, 0.9);
            for (let i = -2; i <= 2; i++) {
                g.lineBetween(c + i * 24, 34, c + i * 24, 142);
                g.lineBetween(c - 54, 88 + i * 24, c + 54, 88 + i * 24);
            }
            // Handle below, eyes above the mesh, core centre.
            g.fillStyle(0x713f12, 1).fillRect(c - 10, 158, 20, 30);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 18, 58, 8); g.fillCircle(c + 18, 58, 8);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 18, 58, 3); g.fillCircle(c + 18, 58, 3);
            g.fillStyle(open ? 0xfbbf24 : 0x818cf8, 1)
                .fillCircle(c, 104, open ? 19 : 12);
            g.fillStyle(0xffffff, 1).fillCircle(c - 5, 98, 4);
            g.generateTexture(key, F, F);
            g.destroy();
        };
        make('sievewright', false);
        make('sievewrightOpen', true);
    }

    pattern() {
        const base = this.cycle % 3;
        // Phase 3 codes carry the extra edge uprights.
        return [{ code: this.phase === 3 ? base + 3 : base }];
    }

    // Exact lattice geometry lives in telegraphDefs.js
    // (shared with the editor telegraph preview — no drift).
    rectsFor(h) {
        return sieveLattice({
            left: this.arenaLeft, right: this.arenaRight,
            ceilingY: this.ceilingY,
            groundTop: h.groundTop ?? this.groundTop,
        }, h.code);
    }
}
