import GameManager from "./GameManager";
import Pickup from "./Pickup";

// Finish trigger box: 1 tile wide x 6 tiles tall, centred on the
// sprite's x, bottom 2 tiles below the object point — the pole, not
// the whole 256x256 sprite (the full-frame body was an 8x8-tile
// square players could trigger through walls). Conventional
// placement puts the object 2 tiles above the floor, so the box
// sits on the floor. 6 tiles (192px) is taller than a full jump's
// 144.5px rise, so a normal jump arc through the pole always
// overlaps it — the old 3-tile box could be flown clean over.
// Keep in sync with FINISH_BOX in server/mapValidation.js (publish
// validator; a test asserts the two match); editor playtest runs
// this same class, so it uses the same box by construction.
export const FINISH_BOX = { w: 32, h: 192, bottom: 64 }; // bottom: px below object y

export default class FinishLine extends Pickup {
    constructor(scene, x, y, obj) {
        super(scene, x, y, 'finishline');
        this.scene.finishLine = this;
        // Sprite is 256x256 at scale 1; body offset is in source px.
        this.body.setSize(FINISH_BOX.w, FINISH_BOX.h);
        this.body.setOffset(
            (this.width - FINISH_BOX.w) / 2,
            this.height / 2 + FINISH_BOX.bottom - FINISH_BOX.h,
        );
        // The sparkle sprite is a full-frame square, but only the
        // pole triggers — draw the real trigger box as a checkered
        // pole so what you see is what finishes. Code-drawn (no
        // binary art in the snapshot push), depth 6: above tiles,
        // below the player (10). The sparkles stay as decoration,
        // dimmed so the pole reads as the finish.
        this.setAlpha(0.35);
        const top = y + FINISH_BOX.bottom - FINISH_BOX.h;
        this.poleMarker = [];
        const fill = scene.add.rectangle(x, top + FINISH_BOX.h / 2,
            FINISH_BOX.w, FINISH_BOX.h, 0x22ff88, 0.16).setDepth(6);
        fill.setStrokeStyle(2, 0x22ff88, 0.9);
        this.poleMarker.push(fill);
        this.poleFill = fill;
        for (let i = 0; i < FINISH_BOX.h / 16; i++) {
            const sq = scene.add.rectangle(
                x + (i % 2 === 0 ? -8 : 8), top + i * 16 + 8, 16, 16,
                i % 2 === 0 ? 0xffffff : 0x111111, 0.85).setDepth(6);
            this.poleMarker.push(sq);
        }
        this.once('destroy', () => {
            for (const m of this.poleMarker) m.destroy();
            this.poleMarker = [];
        });
    }

    markFinished() {
        this.setTint(0x00FF00);
        this.setAlpha(1);
        this.poleFill?.setFillStyle(0x00ff00, 0.45);
    }

    playerCollide() {
        if (!this.scene.raceTimer) return;
        // Daily Map: the time goes to the daily best-times board
        // (ProceduralLevel.onDailyFinish), not the JSONBin boards.
        if (this.scene.dailyMap) {
            const time = this.scene.raceTime;
            this.scene.time.removeEvent(this.scene.raceTimer)
            delete this.scene.raceTimer;
            this.markFinished();
            this.scene.onDailyFinish?.(time);
            return;
        }
        // Community map: the time goes to the per-map leaderboard
        // (EditorLevel.onCommunityFinish), not the JSONBin boards.
        if (this.scene.communityMap) {
            const time = this.scene.raceTime;
            this.scene.time.removeEvent(this.scene.raceTimer)
            delete this.scene.raceTimer;
            this.markFinished();
            this.scene.onCommunityFinish?.(time);
            return;
        }
        // Editor playtest: record the beat-it-to-publish clear
        // instead of submitting to the score boards.
        if (this.scene.editorPlaytest) {
            const time = this.scene.raceTime;
            this.scene.time.removeEvent(this.scene.raceTimer)
            delete this.scene.raceTimer;
            this.markFinished();
            this.scene.onEditorPlaytestFinish?.(time);
            return;
        }
        const level = this.scene.scene.key;
        const time = this.scene.raceTime.toFixed(2);
        const player = GameManager.name.text;
        this.scene.time.removeEvent(this.scene.raceTimer)
        delete this.scene.raceTimer;
        this.markFinished();

        // Time-trial ghost: save the run when it beats the level best.
        this.scene.onTrialFinish?.(this.scene.raceTime);

        this.scene.time.addEvent({
            delay: 200,
            repeat: 6,
            callback: () => {
                this.scene.spawnManager.spawnCard(this.x, this.y - 100);
            },
            callbackScope: this.scene,

        })

        this.scene.network.socket.emit('highScoreRequest', { level, time, player })
    }

    hit() { }
}