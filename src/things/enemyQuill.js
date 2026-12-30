import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// QUILL — snap enemy, no contact damage, dashed
// telegraph is the exact hit shape. HP 18 provisional.
export default class Quill extends SnapEnemy {
    static TYPE = 'quill'; static HP = 18; static COLOR = 0xe7e5e4;
    static TEXTURE = 'quill'; static WOUND = 'quillWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.quill.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.quill.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.quill.recoilMs;
    static RANGE = 430; static SPEED = 40;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            g.fillStyle(wound?0xd6d3d1:0xf5f5f4,1); g.fillTriangle(c-8,10,c+30,78,c-26,78); g.lineStyle(5,0xa8a29e,1); g.lineBetween(c-4,18,c+6,84);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 13, 46, 6); g.fillCircle(c + 13, 46, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 13, 46, 2); g.fillCircle(c + 13, 46, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('quill', false); make('quillWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.quill.rects(h); }
}
