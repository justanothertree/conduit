import GameManager from "./GameManager";
import Pickup from "./Pickup";

// Finish trigger box: 1 tile wide x 3 tiles tall, centred on the
// sprite's x, bottom 2 tiles below the object point — the pole, not
// the whole 256x256 sprite (the full-frame body was an 8x8-tile
// square players could trigger through walls). Conventional
// placement puts the object 2 tiles above the floor, so the box
// sits on the floor. Keep in sync with FINISH_BOX in
// server/mapValidation.js (publish validator); editor playtest runs
// this same class, so it uses the same box by construction.
export const FINISH_BOX = { w: 32, h: 96, bottom: 64 }; // bottom: px below object y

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
    }

    playerCollide() {
        if (!this.scene.raceTimer) return;
        // Community map: the time goes to the per-map leaderboard
        // (EditorLevel.onCommunityFinish), not the JSONBin boards.
        if (this.scene.communityMap) {
            const time = this.scene.raceTime;
            this.scene.time.removeEvent(this.scene.raceTimer)
            delete this.scene.raceTimer;
            this.setTint(0x00FF00);
            this.scene.onCommunityFinish?.(time);
            return;
        }
        // Editor playtest: record the beat-it-to-publish clear
        // instead of submitting to the score boards.
        if (this.scene.editorPlaytest) {
            const time = this.scene.raceTime;
            this.scene.time.removeEvent(this.scene.raceTimer)
            delete this.scene.raceTimer;
            this.setTint(0x00FF00);
            this.scene.onEditorPlaytestFinish?.(time);
            return;
        }
        const level = this.scene.scene.key;
        const time = this.scene.raceTime.toFixed(2);
        const player = GameManager.name.text;
        this.scene.time.removeEvent(this.scene.raceTimer)
        delete this.scene.raceTimer;
        this.setTint(0x00FF00);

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