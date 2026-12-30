import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// MOTH — snap enemy, no contact damage, dashed
// telegraph is the exact hit shape. HP 20 provisional.
export default class Moth extends SnapEnemy {
    static TYPE = 'moth'; static HP = 20; static COLOR = 0xfbbf24;
    static TEXTURE = 'moth'; static WOUND = 'mothWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.moth.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.moth.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.moth.recoilMs;
    static RANGE = 360; static SPEED = 44;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            g.fillStyle(wound?0xd97706:0xb45309,1); g.fillEllipse(c-26,44,52,34); g.fillEllipse(c+26,44,52,34); g.fillStyle(0xfde68a,1); g.fillEllipse(c,52,24,44); g.lineStyle(4,0xfbbf24,1); g.lineBetween(c-6,32,c-24,12); g.lineBetween(c+6,32,c+24,12);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 13, 46, 6); g.fillCircle(c + 13, 46, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 13, 46, 2); g.fillCircle(c + 13, 46, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('moth', false); make('mothWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.moth.rects(h); }
}
