import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// CISTERN — snap enemy, no contact damage, dashed
// telegraph is the exact hit shape. HP 40 provisional.
export default class Cistern extends SnapEnemy {
    static TYPE = 'cistern'; static HP = 40; static COLOR = 0x2dd4bf;
    static TEXTURE = 'cistern'; static WOUND = 'cisternWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.cistern.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.cistern.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.cistern.recoilMs;
    static RANGE = 380; static SPEED = 28;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            g.fillStyle(wound?0x0f766e:0x115e59,1); g.fillRect(c-32,26,64,58); g.fillStyle(0x134e4a,1); g.fillRect(c-38,18,76,14); g.lineStyle(4,0x2dd4bf,1); for(let i=0;i<3;i++) g.lineBetween(c-20+i*20,38,c-20+i*20,74);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 13, 46, 6); g.fillCircle(c + 13, 46, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 13, 46, 2); g.fillCircle(c + 13, 46, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('cistern', false); make('cisternWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.cistern.rects(h); }
}
