import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// GIMBAL — hovering brass gimbal ring, editor/arena/wave
// enemy. Verb: HOLD THE CENTRE — four dashed corner brackets
// lock around where you stood, then snap shut; the centre
// cross stays safe, so fleeing diagonally is the mistake.
// Walls cover. No contact damage; long recoil is the punish
// window. HP 22 provisional.
export default class Gimbal extends SnapEnemy {
    static TYPE = 'gimbal'; static HP = 22; static COLOR = 0xfacc15;
    static TEXTURE = 'gimbal'; static WOUND = 'gimbalWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.gimbal.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.gimbal.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.gimbal.recoilMs;
    static FLY = true; static SPEED = 40; static RANGE = 430; static DY = 280;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Nested gimbal rings around a gyro core.
            g.lineStyle(7, wound ? 0xca8a04 : 0xa16207, 1);
            g.strokeCircle(c, c, 38);
            g.lineStyle(5, 0xfacc15, 1);
            g.strokeEllipse(c, c, 56, 84);
            g.strokeEllipse(c, c, 84, 56);
            g.fillStyle(wound ? 0xfde68a : 0xf59e0b, 1)
                .fillCircle(c, c, 15);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 6, c - 3, 3); g.fillCircle(c + 6, c - 3, 3);
            g.fillRect(c - 5, c + 5, 10, 3);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('gimbal', false); make('gimbalWound', true);
    }
    lockFor(p, dx) {
        return { x: Math.round(p.x), y: Math.round(p.y),
            srcX: Math.round(this.x), srcY: Math.round(this.coreY()),
            dir: dx >= 0 ? 1 : -1, code: dx >= 0 ? 1 : 0 };
    }
    // Exact hit rects live in telegraphDefs.js (shared with
    // the editor telegraph preview — no drift).
    rectsFor(h) { return SNAP_TELEGRAPHS.gimbal.rects(h); }
}
