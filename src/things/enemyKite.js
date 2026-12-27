import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// KITE — hovering paper kite, editor/arena/wave enemy. Verb:
// LEAVE THE CROSS — it locks a dashed cross (vertical +
// horizontal bars) on where you stood, then snaps both bars.
// Step diagonally out of the cross; walls cover. No contact
// damage; long recoil is the punish window. HP 20 provisional.
export default class Kite extends SnapEnemy {
    static TYPE = 'kite'; static HP = 20; static COLOR = 0x38bdf8;
    static TEXTURE = 'kite'; static WOUND = 'kiteWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.kite.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.kite.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.kite.recoilMs;
    static FLY = true; static SPEED = 44; static RANGE = 430; static DY = 280;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(wound ? 0x0284c7 : 0x38bdf8, 1);
            g.fillTriangle(c, 6, c + 34, 44, c - 34, 44);
            g.fillTriangle(c - 34, 44, c + 34, 44, c, 78);
            g.lineStyle(3, 0xffffff, 0.9);
            g.lineBetween(c, 6, c, 78); g.lineBetween(c - 34, 44, c + 34, 44);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 10, 38, 4); g.fillCircle(c + 10, 38, 4);
            g.lineStyle(3, 0xf59e0b, 1);
            g.lineBetween(c, 78, c - 12, 92); g.lineBetween(c - 12, 92, c + 4, 90);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('kite', false); make('kiteWound', true);
    }
    lockFor(p, dx) {
        return { x: Math.round(p.x), y: Math.round(p.y),
            srcX: Math.round(this.x), srcY: Math.round(this.coreY()),
            dir: dx >= 0 ? 1 : -1, code: dx >= 0 ? 1 : 0 };
    }
    // Exact hit rects live in telegraphDefs.js (shared with
    // the editor telegraph preview — no drift).
    rectsFor(h) { return SNAP_TELEGRAPHS.kite.rects(h); }
}
