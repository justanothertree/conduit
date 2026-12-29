import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// TROWEL — mason imp. Verb: JUMP OFF-CENTRE — a flat blade
// snaps at your feet with its handle rising through the
// centre; jump the blade anywhere except the middle. Walls
// cover. No contact damage; recoil punish. HP 24 provisional.
export default class Trowel extends SnapEnemy {
    static TYPE = 'trowel'; static HP = 24; static COLOR = 0x84cc16;
    static TEXTURE = 'trowel'; static WOUND = 'trowelWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.trowel.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.trowel.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.trowel.recoilMs;
    static RANGE = 420; static DY = 240;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 16, F - 5, 24, 10);
            g.fillEllipse(c + 16, F - 5, 24, 10);
            // Trowel: flat diamond blade + rising handle.
            g.fillStyle(wound ? 0x65a30d : 0x4d7c0f, 1);
            g.fillTriangle(c - 42, 78, c + 42, 78, c, 92);
            g.fillTriangle(c - 42, 78, c, 64, c + 42, 78);
            g.lineStyle(7, 0x713f12, 1);
            g.lineBetween(c, 66, c, 30);
            g.fillStyle(0xa16207, 1).fillRect(c - 16, 18, 32, 12);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 10, 76, 6); g.fillCircle(c + 10, 76, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 10, 76, 2); g.fillCircle(c + 10, 76, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('trowel', false); make('trowelWound', true);
    }
    lockFor(p, dx) {
        return { x: Math.round(p.x), y: Math.round(p.y),
            srcX: Math.round(this.x), srcY: Math.round(this.coreY()),
            dir: dx >= 0 ? 1 : -1, code: dx >= 0 ? 1 : 0 };
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.trowel.rects(h); }
}
