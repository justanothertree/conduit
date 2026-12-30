import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// SICKLE — snap enemy, no contact damage, dashed
// telegraph is the exact hit shape. HP 24 provisional.
export default class Sickle extends SnapEnemy {
    static TYPE = 'sickle'; static HP = 24; static COLOR = 0xa3e635;
    static TEXTURE = 'sickle'; static WOUND = 'sickleWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.sickle.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.sickle.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.sickle.recoilMs;
    static RANGE = 340; static SPEED = 36;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            g.lineStyle(10,wound?0x65a30d:0x4d7c0f,1); g.beginPath(); g.arc(c,52,34,Math.PI*0.1,Math.PI*1.15,false); g.strokePath(); g.fillStyle(0x78350f,1); g.fillRect(c+22,62,12,26);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 13, 46, 6); g.fillCircle(c + 13, 46, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 13, 46, 2); g.fillCircle(c + 13, 46, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('sickle', false); make('sickleWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.sickle.rects(h); }
}
