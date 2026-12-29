import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// SLUICE — gate-frame imp. Verb: MIND THE GATE — two posts +
// lintel snap ahead as a doorway frame; stand in the doorway
// gap, behind it, or beyond it. Walls cover. No contact
// damage; recoil punish. HP 26 provisional.
export default class Sluice extends SnapEnemy {
    static TYPE = 'sluice'; static HP = 26; static COLOR = 0x60a5fa;
    static TEXTURE = 'sluice'; static WOUND = 'sluiceWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.sluice.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.sluice.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.sluice.recoilMs;
    static RANGE = 400;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 18, F - 5, 26, 10);
            g.fillEllipse(c + 18, F - 5, 26, 10);
            // Sluice gate: posts, lintel, water slats.
            g.fillStyle(wound ? 0x1d4ed8 : 0x1e40af, 1);
            g.fillRect(c - 40, 14, 14, 74);
            g.fillRect(c + 26, 14, 14, 74);
            g.fillRect(c - 40, 14, 80, 14);
            g.fillStyle(0x93c5fd, 1);
            for (let i = 0; i < 3; i++) g.fillRect(c - 22, 40 + i * 16, 44, 7);
            g.fillStyle(0xffffff, 1);
            g.fillCircle(c - 33, 21, 4); g.fillCircle(c + 33, 21, 4);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('sluice', false); make('sluiceWound', true);
    }
    rectsFor(h) { return SNAP_TELEGRAPHS.sluice.rects(h); }
}
