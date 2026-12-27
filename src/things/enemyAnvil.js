import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// ANVIL — elite iron anvil imp, editor/arena/wave. Verb:
// CLEAR THE DROP — a huge dashed square marks the floor in
// front of it, then the weight slams down solid. Step behind
// it or beyond the square; the long recoil is a big punish
// window. Slow, bulky, no contact damage. HP 36 provisional.
export default class Anvil extends SnapEnemy {
    static TYPE = 'anvil'; static HP = 36; static COLOR = 0x94a3b8;
    static TEXTURE = 'anvil'; static WOUND = 'anvilWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.anvil.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.anvil.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.anvil.recoilMs;
    static SPEED = 22; static HAZARD_DMG = 8;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 16, F - 5, 26, 10); g.fillEllipse(c + 16, F - 5, 26, 10);
            const iron = wound ? 0x64748b : 0x475569;
            g.fillStyle(iron, 1);
            g.fillRect(c - 38, 22, 76, 22);
            g.fillTriangle(c + 38, 22, c + 48, 33, c + 38, 44);
            g.fillRect(c - 14, 44, 28, 22);
            g.fillRect(c - 30, 66, 60, 18);
            g.fillStyle(0xfbbf24, 1).fillCircle(c, 33, 8);
            g.fillStyle(0x111827, 1).fillCircle(c, 33, 4);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('anvil', false); make('anvilWound', true);
    }
    // Exact hit rects live in telegraphDefs.js (shared with
    // the editor telegraph preview — no drift).
    rectsFor(h) { return SNAP_TELEGRAPHS.anvil.rects(h); }
}
