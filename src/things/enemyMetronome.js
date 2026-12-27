import SnapEnemy from "./_snapEnemy.js";
import { SNAP_TELEGRAPHS } from "./telegraphDefs.js";

// METRONOME — tick-tock imp, editor/arena/wave. Verb: MIND
// THE TICK — a dashed column snaps on alternating sides of
// it (left, right, left...). Stand in the centre gap or on
// the quiet side; walls cover. No contact damage; recoil is
// the punish window. HP 24 provisional.
export default class Metronome extends SnapEnemy {
    static TYPE = 'metronome'; static HP = 24; static COLOR = 0xa78bfa;
    static TEXTURE = 'metronome'; static WOUND = 'metronomeWound';
    static WINDUP_MS = SNAP_TELEGRAPHS.metronome.windupMs; static SNAP_MS = SNAP_TELEGRAPHS.metronome.snapMs;
    static RECOIL_MS = SNAP_TELEGRAPHS.metronome.recoilMs;
    static ensureTextures(scene) {
        const F = 96, c = F / 2;
        const make = (key, wound) => {
            if (scene.textures.exists(key)) return;
            const g = scene.make.graphics({ x: 0, y: 0 }, false);
            g.fillStyle(0x1c1917, 1);
            g.fillEllipse(c - 16, F - 5, 26, 10); g.fillEllipse(c + 16, F - 5, 26, 10);
            g.fillStyle(wound ? 0x7c3aed : 0x5b21b6, 1);
            g.fillTriangle(c - 30, 88, c + 30, 88, c, 14);
            g.fillStyle(0xfde68a, 1).fillCircle(c, 62, 13);
            g.lineStyle(4, 0x111827, 1);
            g.lineBetween(c, 62, c + (wound ? 18 : -18), 26);
            g.fillStyle(0x111827, 1);
            g.fillCircle(c - 8, 60, 3); g.fillCircle(c + 8, 60, 3);
            g.generateTexture(key, F, F); g.destroy();
        };
        make('metronome', false); make('metronomeWound', true);
    }
    lockFor(p, dx) {
        this._side = -(this._side ?? 1);
        return { x: Math.round(this.x), y: Math.round(this.coreY()),
            srcX: Math.round(this.x), srcY: Math.round(this.coreY()),
            dir: this._side, code: this._side > 0 ? 1 : 0 };
    }
    // Exact hit rects live in telegraphDefs.js (shared with
    // the editor telegraph preview — no drift).
    rectsFor(h) { return SNAP_TELEGRAPHS.metronome.rects(h); }
}
