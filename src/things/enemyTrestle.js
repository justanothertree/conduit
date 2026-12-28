import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// TRESTLE — elite A-frame trestle imp, editor/arena/wave.
// Verb: HUG THE FRAME — dashed legs bloom on both sides and
// a top bar snaps overhead; the centre under the frame (and
// anywhere beyond the legs) is safe, but jumping in the
// centre hits the bar. No contact damage; long recoil is a
// big punish window. Slow, bulky. HP 34 provisional.
export default class Trestle extends SnapEnemy {
    static TYPE = 'trestle'; static HP = 34; static COLOR = 0xfb923c;
    static TEXTURE = 'trestle'; static WOUND = 'trestleWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.trestle.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.trestle.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.trestle.recoilMs;
    static SPEED = 24; static HAZARD_DMG = 8;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            const wood = wound ? 0xc2410c : 0x9a3412;
            // A-frame legs + crossbar (the silhouette).
            g.lineStyle(11, wood, 1);
            g.lineBetween(c - 34, 90, c, 16);
            g.lineBetween(c + 34, 90, c, 16);
            g.lineStyle(8, wood, 1).lineBetween(c - 24, 58, c + 24, 58);
            g.fillStyle(0xfacc15, 1).fillCircle(c, 16, 8);
            // Face hanging in the frame centre.
            g.fillStyle(wound ? 0xffedd5 : 0xfdba74, 1)
                .fillCircle(c, 42, 14);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 5, 40, 3); g.fillCircle(c + 5, 40, 3);
            g.fillRect(c - 5, 48, 10, 3);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('trestle', false); make('trestleWound', true);
    }
    // Exact hit rects live in telegraphDefs.js (shared with
    // the editor telegraph preview — no drift).
    rectsFor(h) { return SNAP_TELEGRAPHS.trestle.rects(h); }
}
