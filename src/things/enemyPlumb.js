import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// PLUMB — plumb-bob imp on a string, editor/arena/wave enemy.
// Verb: STAY GROUNDED — a dashed column hangs in the air over
// where you stood, then snaps solid; jumping or flapping up
// into it is the mistake, the floor under it is safe. Walls
// cover. No contact damage; recoil is the punish window.
// HP 24 provisional.
export default class Plumb extends SnapEnemy {
    static TYPE = 'plumb'; static HP = 24; static COLOR = 0xe2e8f0;
    static TEXTURE = 'plumb'; static WOUND = 'plumbWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.plumb.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.plumb.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.plumb.recoilMs;
    static RANGE = 400; static DY = 240;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 14, F - 5, 24, 10);
            g.fillEllipse(c + 14, F - 5, 24, 10);
            // String up from a pointed bob body.
            g.lineStyle(3, 0xe2e8f0, 1).lineBetween(c, 4, c, 30);
            g.fillStyle(wound ? 0x94a3b8 : 0x64748b, 1);
            g.fillTriangle(c - 24, 34, c + 24, 34, c, 90);
            g.fillRect(c - 24, 28, 48, 10);
            g.fillStyle(0xfacc15, 1).fillCircle(c, 33, 6);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 9, 50, 5); g.fillCircle(c + 9, 50, 5);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 9, 50, 2); g.fillCircle(c + 9, 50, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('plumb', false); make('plumbWound', true);
    }
    lockFor(p, dx) {
        return { x: Math.round(p.x), y: Math.round(p.y),
            srcX: Math.round(this.x), srcY: Math.round(this.coreY()),
            dir: dx >= 0 ? 1 : -1, code: dx >= 0 ? 1 : 0 };
    }
    // Exact hit rects live in telegraphDefs.js (shared with
    // the editor telegraph preview — no drift).
    rectsFor(h) { return SNAP_TELEGRAPHS.plumb.rects(h); }
}
