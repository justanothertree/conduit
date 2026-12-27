import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// PRISM — crystal shard imp, editor/arena/wave. Verb: DUCK
// THE BEAM (by jumping it) — a dashed head-height beam fires
// the way it faces, long and thin. Jump over it, stand
// behind it, or break line of sight. No contact damage;
// recoil is the punish window. HP 22 provisional.
export default class Prism extends SnapEnemy {
    static TYPE = 'prism'; static HP = 22; static COLOR = 0xf0abfc;
    static TEXTURE = 'prism'; static WOUND = 'prismWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.prism.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.prism.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.prism.recoilMs;
    static RANGE = 420;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(wound ? 0xd946ef : 0xa21caf, 1);
            g.fillTriangle(c, 8, c + 30, 58, c - 30, 58);
            g.fillTriangle(c - 30, 58, c + 30, 58, c, 90);
            g.lineStyle(3, 0xf0abfc, 0.95);
            g.lineBetween(c, 8, c, 90); g.lineBetween(c - 30, 58, c + 30, 58);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 9, 44, 5); g.fillCircle(c + 9, 44, 5);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 9, 44, 2); g.fillCircle(c + 9, 44, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('prism', false); make('prismWound', true);
    }
    // Exact hit rects live in telegraphDefs.js (shared with
    // the editor telegraph preview — no drift).
    rectsFor(h) { return SNAP_TELEGRAPHS.prism.rects(h); }
}
