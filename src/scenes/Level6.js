import BaseGame from "./_basegame";

export default class Level6 extends BaseGame {
    constructor() {
        super('Level6');

    }

    create() {
        this.setupLevel({
            sky: { sky1: 'redsky0' },
            world: [0, 0, 3104, 8000],
            tilemap: 'tilemap6',
        });
    }
}
