import BaseGame from "./_basegame.js";

export default class Level2 extends BaseGame {
    constructor() {
        super('Level2');
    }

    create() {
        this.setupLevel({
            world: [0, 0, 6400, 6400],
            tilemap: 'tilemap2',
            music: 'music0',
        });
    }
}
