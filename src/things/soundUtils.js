const lastPlayTimes = {};
const MIN_INTERVAL = 33; // ms per sound ID
let sfxPool = {};

export default class SoundUtil {
    static currentMusic = null;
    static currentKey = '';
    static storedTime = 0;
    static storedKey = '';


    static setup(scene, key, volume = 1) {
        if (!key) {
            if (this.currentMusic) {
                this.storedTime = this.currentMusic.seek;
                this.storedKey = this.currentKey;
                this.currentMusic.stop();
                this.currentMusic.destroy();
                // Null the refs: a kept destroyed sound was re-read
                // (.seek) and re-destroyed on the next setup, and
                // EscMenu's music slider wrote volume into it.
                this.currentMusic = null;
                this.currentKey = '';
            }
            return;
        }
        // Check if same music is already playing
        const existingMusic = scene.game.sound.get(key);

        if (existingMusic && existingMusic.isPlaying) {
            this.currentMusic = existingMusic;
            this.currentKey = key;
            return;
        }

        // If switching tracks, save position + clean up
        if (this.currentMusic) {
            this.storedTime = this.currentMusic.seek;
            this.storedKey = this.currentKey;
            this.currentMusic.stop();
            this.currentMusic.destroy();
            this.currentMusic = null;
        }

        this.currentKey = key;
        this.currentMusic = scene.game.sound.add(key, { loop: true });
        this.currentMusic.volume = volume;

        // Resume from stored position only for the same track:
        // leaving a music level for Home (no key) then entering a
        // different level used to start its track mid-way at the
        // previous track's offset. Seek rides the play config
        // (Milestone A fix 9): setSeek before play() is a no-op
        // in Phaser, so resume always restarted from 0.
        let seek = 0;
        if (this.storedTime > 0 && this.storedKey === key) {
            seek = this.storedTime;
            const dur = this.currentMusic.duration;
            if (Number.isFinite(dur) && dur > 0) seek %= dur;
        }
        this.storedTime = 0;
        this.storedKey = '';

        this.currentMusic.play(seek > 0 ? { seek } : undefined);
    }

    static savePosition() {
        if (this.currentMusic && this.currentMusic.isPlaying) {
            this.storedTime = this.currentMusic.seek;
            this.storedKey = this.currentKey;
        }
    }

}



function playPooledSound(scene, soundKey, options = {}) {
    if (document.visibilityState !== 'visible') return;

    // Wall clock, not scene time (fix 9): scene.time resets /
    // pauses across scene restarts, which left lastPlayTimes
    // in the future and muted pooled sounds after a restart.
    const now = performance.now();
    const lastTime = lastPlayTimes[soundKey] || 0;

    if (now - lastTime > (options.cooldown || MIN_INTERVAL)) {
        lastPlayTimes[soundKey] = now;

        if (!sfxPool[soundKey]) {
            sfxPool[soundKey] = [];
            for (let i = 0; i < (options.poolSize || 6); i++) {
                sfxPool[soundKey].push(scene.sound.add(soundKey));
            }
        }

        const pool = sfxPool[soundKey];
        const sound = pool.find(s => !s.isPlaying) || pool[0]; // grab idle sound or first one

        sound.play({
            volume: options.volume ?? 1,
            detune: options.detune ?? Phaser.Math.Between(-55, 55),
            rate: options.rate ?? 1
        });
    }
}

export function playHitSound(scene, soundKey, options = {}) {
    playPooledSound(scene, soundKey, options);
}

export function playSound(scene, soundKey, options = {}) {
    playPooledSound(scene, soundKey, options);
}
