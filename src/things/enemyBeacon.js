import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// BEACON — snap enemy, no contact damage, dashed
// telegraph is the exact hit shape. HP 26 provisional.
export default class Beacon extends SnapEnemy {
    static TYPE = 'beacon'; static HP = 26; static COLOR = 0xf472b6;
    static TEXTURE = 'beacon'; static WOUND = 'beaconWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.beacon.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.beacon.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.beacon.recoilMs;
    static RANGE = 380; static SPEED = 30;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            g.fillStyle(wound?0xbe185d:0x9d174d,1); g.fillRect(c-10,34,20,50); g.fillStyle(0xfbcfe8,1); g.fillCircle(c,28,15); g.lineStyle(5,0xf472b6,1); g.lineBetween(c-34,28,c-18,28); g.lineBetween(c+18,28,c+34,28);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 13, 46, 6); g.fillCircle(c + 13, 46, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 13, 46, 2); g.fillCircle(c + 13, 46, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('beacon', false); make('beaconWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.beacon.rects(h); }
}
