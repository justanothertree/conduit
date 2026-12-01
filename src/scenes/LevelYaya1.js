import BaseGame from "./_basegame";

export default class LevelYaya1 extends BaseGame {
    constructor() {
        super('LevelYaya1');

    }

    create() {
        this.setupLevel({
            sky: { sky1: 'redsky0' },
            world: [0, 0, 7104, 30304],
            tilemap: 'tilemapYaya1',
        });
    }
}
