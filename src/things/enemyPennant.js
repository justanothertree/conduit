import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// PENNANT — hovering signal pennant. Verb: STAY GROUNDED — a
// streamer bar + tail block lock overhead where you stood;
// jumping into it is the mistake, the floor is safe. Walls
// cover. No contact damage; recoil punish. HP 20 provisional.
export default class Pennant extends SnapEnemy {
    static TYPE = 'pennant'; static HP = 20; static COLOR = 0xf472b6;
    static TEXTURE = 'pennant'; static WOUND = 'pennantWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.pennant.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.pennant.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.pennant.recoilMs;
    static FLY = true; static SPEED = 42; static RANGE = 430; static DY = 280;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            // Mast + long triangular streamer flag.
            g.lineStyle(6, 0x713f12, 1).lineBetween(c - 30, 8, c - 30, 88);
            g.fillStyle(wound ? 0xdb2777 : 0xbe185d, 1);
            g.fillTriangle(c - 30, 12, c + 44, 30, c - 30, 50);
            g.fillStyle(0xfbcfe8, 1);
            g.fillTriangle(c - 30, 22, c + 18, 31, c - 30, 42);
            g.fillStyle(0xffffff, 1).fillCircle(c - 30, 64, 9);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 33, 62, 3); g.fillCircle(c - 27, 62, 3);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('pennant', false); make('pennantWound', true);
    }
    lockFor(p, dx) {
        return { x: Math.round(p.x), y: Math.round(p.y),
            srcX: Math.round(this.x), srcY: Math.round(this.coreY()),
            dir: dx >= 0 ? 1 : -1, code: dx >= 0 ? 1 : 0 };
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.pennant.rects(h); }
}
