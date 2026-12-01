import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";

// FLOWLINE — a movement-showcase level. Same scene recipe as the other
// levels; the design lives in public/assets/tilemapFlow.json (see
// tools/gen_flowline.py). Shard progress feeds PlayerUI's counter/banner;
// shard persistence itself lives in GameManager.collectedItems.
export default class LevelFlow extends BaseGame {
    constructor() {
        super('LevelFlow');
        this.shardTotal = 12;
        this.shardCompleteFlag = 'flowComplete';
        // Time-trial ghost: this level has a race timer + finish line.
        this.trialEnabled = true;
    }

    create() {
        this.setupLevel({
            world: [0, 0, 5120, 3200],
            tilemap: 'tilemapFlow',
            music: 'music1',
        });
        // Home return portal at the summit (near the finish line), so
        // players can get back without using the menu.
        this.setupReturnPortal(4900, 1100, 0x7CFC00);
    }

    levelShardsFound() {
        return GameManager.collectedItems.filter(
            (id) => typeof id === 'string' && id.startsWith('flow-')).length;
    }

}
