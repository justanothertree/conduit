import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// KILN — elite fired-brick kiln. Verb: MIND THE SHELVES —
// three staggered shelf bars snap in front of it; stay
// behind it or beyond the last shelf. Walls cover. No
// contact damage; long recoil punish. HP 38 provisional.
export default class Kiln extends SnapEnemy {
    static TYPE = 'kiln'; static HP = 38; static COLOR = 0xef4444;
    static TEXTURE = 'kiln'; static WOUND = 'kilnWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.kiln.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.kiln.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.kiln.recoilMs;
    static RANGE = 400; static SPEED = 30;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 20, F - 5, 28, 10);
            g.fillEllipse(c + 20, F - 5, 28, 10);
            // Brick kiln dome + chimney + fire mouth.
            g.fillStyle(wound ? 0xb91c1c : 0x991b1b, 1);
            g.fillEllipse(c, 58, 76, 68);
            g.fillRect(c + 18, 8, 16, 30);
            g.lineStyle(3, 0x7f1d1d, 1);
            for (let i = 0; i < 3; i++) g.lineBetween(c - 34, 46 + i * 16, c + 34, 46 + i * 16);
            g.fillStyle(0x111827, 1).fillEllipse(c, 72, 34, 26);
            g.fillStyle(0xf97316, 1).fillTriangle(c - 10, 80, c + 10, 80, c, 58);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 16, 40, 6); g.fillCircle(c + 16, 40, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 16, 40, 2); g.fillCircle(c + 16, 40, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('kiln', false); make('kilnWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.kiln.rects(h); }
}
