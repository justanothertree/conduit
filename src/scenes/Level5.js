import BaseGame from "./_basegame";

// tutorial
export default class Level5 extends BaseGame {
    constructor() {
        super('Level5');

    }

    create() {
        this.setupLevel({
            sky: { sky1: 'redsky0' },
            world: [0, 0, 3168, 4768],
            tilemap: 'tilemap5',
            music: 'music1',
        });
    }
}