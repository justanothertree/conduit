import WeaponBase from './_weaponbase.js';
import DarkOrbProjectile from './darkOrbProjectile.js';

export default class WeaponDarkOrb extends WeaponBase {
    constructor(scene, player) {
        super(scene, player);

        this.name = 'darkorb';
        this.baseCooldown = 500;
        this.spamAdd = 100;
        
        if (!scene.anims.get('darkorb')) {
            scene.anims.create({
                key: 'darkorb',
                frames: scene.anims.generateFrameNumbers('darkorb', { start: 0, end: 3 }),
                frameRate: 10,
                repeat: -1,
            })
        }
    }

    fire(pointer) {
        if (this.projectile) return;
        if (!this.canFire()) return;
        this.cooldown = true;

        const { start, vector } = this.calculateShot(pointer, 300);

        // Multiplayer: other players render this orb display-only.
        // vector is the orb's velocity (calculateShot scale 300).
        this.emitAttack('darkorb', { start, velocity: vector });

        this.projectile = new DarkOrbProjectile(this.scene, start.x, start.y, this.player, this, pointer);
        this.scene.weaponGroup.add(this.projectile);
        this.projectile.allowGravity = false;
        this.projectile.setScale(.35);
        this.projectile.setVelocity(vector.x, vector.y);
        this.projectile.setBounce(.33);

        this.playThrowSound();

        this.player.off('playerstunned', this._stunReleaseHandler);
        this._stunReleaseHandler = () => this.release();
        this.player.on('playerstunned', this._stunReleaseHandler);
        this.scene.time.removeEvent(this.orbTimer);
        this.orbTimer = this.scene.time.delayedCall(2500, () => this.release(), null, this);

        // B3: stream the live orb ~10Hz so other clients render the
        // real cursor-homing curve + size, not a straight-line guess.
        // Owner-authoritative damage is unchanged.
        this._streamOrb = this.projectile;
        this._stopOrbStream();
        this._orbStreamTimer = this.scene.time.addEvent({
            delay: 100, loop: true,
            callback: () => this._emitOrbState(0),
        });
    }

    _emitOrbState(detonating) {
        const orb = this._streamOrb;
        if (!orb || !orb.active) return;
        this.emitAttack('darkorbState', {
            x: Math.round(orb.x), y: Math.round(orb.y),
            s: Math.round(orb.scaleX * 100) / 100, d: detonating,
        });
    }

    _stopOrbStream() {
        this.scene?.time?.removeEvent(this._orbStreamTimer);
        this._orbStreamTimer = null;
    }

    // Swapping weapons mid-orb detonates it, same as a stun release,
    // instead of leaving it homing under a weapon nobody holds.
    unequip() {
        if (this.projectile) this.release();
        this.destroy();
    }

    destroy() {
        this.scene?.time?.removeEvent(this.orbTimer);
        this._stopOrbStream();
        super.destroy();
    }

    release() {
        if (this.projectile) {
            this.startCooldown();
            this.projectile.detonate = true;
            // Final streamed state: detonation begins here.
            this._emitOrbState(1);
            this._stopOrbStream();
            this._streamOrb = null;
            delete this.projectile;
        }
    }
}
