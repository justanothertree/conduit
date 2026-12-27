import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// URCHIN — spiny sea-urchin imp, editor/arena/wave. Verb:
// HUG OR LEAVE — dashed spike beds bloom on BOTH sides of
// it at floor level. The centre (right against it — it has
// no contact damage) and anywhere beyond the beds are safe;
// jumping the beds works too. Recoil is the punish window.
// HP 28 provisional.
export default class Urchin extends SnapEnemy {
    static TYPE = 'urchin'; static HP = 28; static COLOR = 0x2dd4bf;
    static TEXTURE = 'urchin'; static WOUND = 'urchinWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.urchin.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.urchin.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.urchin.recoilMs;
    static SPEED = 30;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.lineStyle(6, wound ? 0x14b8a6 : 0x0f766e, 1);
            for (let i = 0; i < 12; i++) {
                const a = (i / 12) * Math.PI * 2;
                g.lineBetween(c + Math.cos(a) * 16, 54 + Math.sin(a) * 16,
                    c + Math.cos(a) * 38, 54 + Math.sin(a) * 38);
            }
            g.fillStyle(wound ? 0x134e4a : 0x115e59, 1).fillCircle(c, 54, 24);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 9, 50, 5); g.fillCircle(c + 9, 50, 5);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 9, 50, 2); g.fillCircle(c + 9, 50, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('urchin', false); make('urchinWound', true);
    }
    // Exact hit rects live in telegraphDefs.js (shared with
    // the editor telegraph preview — no drift).
    rectsFor(h) { return SNAP_TELEGRAPHS.urchin.rects(h); }
}
