import GameManager from "./GameManager";
import Pickup from "./Pickup";

export default class FinishLine extends Pickup {
    constructor(scene, x, y, obj) {
        super(scene, x, y, 'finishline');
        this.scene.finishLine = this;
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