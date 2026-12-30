import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// FUNNEL — snap enemy, no contact damage, dashed
// telegraph is the exact hit shape. HP 20 provisional.
export default class Funnel extends SnapEnemy {
    static TYPE = 'funnel'; static HP = 20; static COLOR = 0x38bdf8;
    static TEXTURE = 'funnel'; static WOUND = 'funnelWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.funnel.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.funnel.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.funnel.recoilMs;
    static RANGE = 340; static SPEED = 34;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            g.fillStyle(wound?0x0369a1:0x075985,1); g.fillTriangle(c-36,20,c+36,20,c,72); g.fillRect(c-7,72,14,16); g.lineStyle(4,0x38bdf8,1); g.lineBetween(c-28,34,c+28,34); g.lineBetween(c-18,50,c+18,50);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 13, 46, 6); g.fillCircle(c + 13, 46, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 13, 46, 2); g.fillCircle(c + 13, 46, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('funnel', false); make('funnelWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.funnel.rects(h); }
}
