import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// ABACUS — counting-frame imp, editor/arena/wave enemy. Verb:
// MIND THE BEADS — three dashed bead columns snap in a row in
// front of it; stay behind it, beyond the last bead, or
// thread the narrow gaps between columns. Walls cover. No
// contact damage; recoil is the punish window. HP 26
// provisional.
export default class Abacus extends SnapEnemy {
    static TYPE = 'abacus'; static HP = 26; static COLOR = 0x4ade80;
    static TEXTURE = 'abacus'; static WOUND = 'abacusWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.abacus.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.abacus.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.abacus.recoilMs;
    static RANGE = 380;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            // Counting frame: posts, rods, bead rows.
            g.fillStyle(wound ? 0x166534 : 0x14532d, 1);
            g.fillRect(c - 38, 12, 10, 76);
            g.fillRect(c + 28, 12, 10, 76);
            g.fillRect(c - 38, 12, 76, 9);
            g.fillRect(c - 38, 79, 76, 9);
            const cols = [0xef4444, 0xf59e0b, 0x4ade80, 0x38bdf8];
            for (let row = 0; row < 3; row++) {
                const y = 34 + row * 18;
                g.lineStyle(3, 0xd6d3d1, 1)
                    .lineBetween(c - 28, y, c + 28, y);
                for (let i = 0; i < 4; i++) {
                    g.fillStyle(cols[(row + i) % 4], 1)
                        .fillCircle(c - 18 + i * 12 + (row === 1 ? 6 : 0), y, 6);
                }
            }
            g.fillStyle(0xffffff, 1).fillCircle(c, 16, 4);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('abacus', false); make('abacusWound', true);
    }
    // Exact hit rects live in telegraphDefs.js (shared with
    // the editor telegraph preview — no drift).
    rectsFor(h) { return SNAP_TELEGRAPHS.abacus.rects(h); }
}
