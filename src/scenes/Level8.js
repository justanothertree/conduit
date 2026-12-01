import BaseGame from "./_basegame";

export default class Level8 extends BaseGame {
    constructor() {
        super('Level8');
    }

    create() {
        this.setupLevel({
            sky: { sky1: 'redsky0' },
            world: [0, 0, 3104, 11200],
            tilemap: 'tilemap8',
        });
    }
}