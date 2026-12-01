import BaseGame from "./_basegame";

export default class Level4 extends BaseGame {
    constructor() {
        super('Level4');

    }

    create() {
        this.setupLevel({
            sky: { sky1: 'redsky0' },
            world: [0, 0, 6400, 6400],
            tilemap: 'tilemap4',
        });
    }
}
