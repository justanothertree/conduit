import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// CART — snap enemy, no contact damage, dashed
// telegraph is the exact hit shape. HP 40 provisional.
export default class Cart extends SnapEnemy {
    static TYPE = 'cart'; static HP = 40; static COLOR = 0xfb923c;
    static TEXTURE = 'cart'; static WOUND = 'cartWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.cart.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.cart.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.cart.recoilMs;
    static RANGE = 380; static SPEED = 28;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            g.fillStyle(wound?0xc2410c:0x9a3412,1); g.fillRect(c-38,34,76,42); g.fillStyle(0x78350f,1); g.fillCircle(c-24,84,11); g.fillCircle(c+24,84,11); g.lineStyle(4,0xfb923c,1); for(let i=0;i<3;i++) g.lineBetween(c-30+i*30,40,c-30+i*30,70);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 13, 46, 6); g.fillCircle(c + 13, 46, 6);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 13, 46, 2); g.fillCircle(c + 13, 46, 2);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('cart', false); make('cartWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.cart.rects(h); }
}
