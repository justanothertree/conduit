import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// BELLOWS — snap enemy, no contact damage, dashed
// telegraph is the exact hit shape. HP 22 provisional.
export default class Bellows extends SnapEnemy {
    static TYPE = 'bellows'; static HP = 22; static COLOR = 0xfb7185;
    static TEXTURE = 'bellows'; static WOUND = 'bellowsWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.bellows.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.bellows.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.bellows.recoilMs;
    static RANGE = 340; static SPEED = 34;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            g.fillStyle(wound?0xbe123c:0x9f1239,1); g.fillTriangle(c-34,24,c-34,76,c+30,50); g.fillStyle(0x78350f,1); g.fillRect(c+28,42,22,16); g.lineStyle(4,0xfb7185,1); for(let i=0;i<3;i++) g.lineBetween(c-26+i*18,32+i*2,c-26+i*18,68-i*2);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 13, 46, 6); g.fillCircle(c + 13, 46, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 13, 46, 2); g.fillCircle(c + 13, 46, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('bellows', false); make('bellowsWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.bellows.rects(h); }
}
