import GameManager from "./GameManager.js";
import NetworkManager from "./NetworkManager.js";
import { createWeapon } from "../weapons/WeaponManager.js"
import { chooseDudeAnim } from "../myFunctions.js";
import ChatBubble from "./chatBubble.js";
import { getChatting } from "../domStuff/Chat.js";
import { isDomPanelOpen } from "../domStuff/domPanels.js";
import { getTouchAimPointer } from "../domStuff/touchAim.js";
import { setupPlayerStates } from "./playerStuff/playerStates.js";
import { playerTakeDamage, playerAdjustHealth, playerUpdateHealth } from "./playerStuff/playerHealth.js";
import { relicMaxHp, relicMoneyMult } from "./relics.js";
import { playerSyncGhost, playerSyncNetwork, playerSpectatePlayer } from "./playerStuff/playerNetwork.js";
import { playerHandleInput, playerDecideState, playerGetInput, playerSetState, playerWalkLerp } from "./playerStuff/playerInput.js";

export default class Player extends Phaser.Physics.Arcade.Sprite {
    constructor(scene, x, y) {
        super(scene, x, y, 'dudesheet');

        GameManager.load();
        this.network = NetworkManager.instance;

        scene.add.existing(this);
        scene.physics.add.existing(this);

        this.body.setMaxSpeed(1000);
        this.setMaxVelocity(1500, 1500);


        this.setupAnimation();
        this.syncNetwork()

        this.lastSentState = {};

        this.damageSound = 'playerHit';

        this.setScale(0.35);
        this.setDepth(10);
        this.setSize(115, 250);
        this.setOffset(70, 0);
        this.baseHitBoxSize = { y: 250, yo: 0 };
        this.alive = true;
        // B6 downed state: alive=false (no input/damage/targeting)
        // but death penalty deferred while a teammate can revive.
        this.downed = false;
        this.stats = { health: 25, healthMax: 25 }
        this.healthMax = 25;
        this.health = 25;
        this.deathPenalty;
        this.money = GameManager.power.money;
        this.auraLevel = GameManager.power.auraLevel;
        this.name = GameManager.name;

        this.isCrouch = false;
        this.baseJumpPower = 150;
        this.jumpPower = this.baseJumpPower;
        this.jumpMax = 400;
        this.canJump = true;
        // Wing flap: one air jump per airtime. Set true whenever the
        // player is grounded again (resetJump); cleared when a flap
        // fires. It is NOT tied to the ground jump — walking off a
        // ledge leaves it available too ("per being off the ground").
        this.canFlap = true;
        this.canDash = true;
        this.canResetDash = true;
        this.dashSpeed = 900;
        this.canSlide = true;
        this.crouchCD = 0;
        this.wallJump = false;
        this.wallJumpX = 0;
        this.stunned = false;
        this.iFrame = false;
        this.hitCD = false;
        // Shard-shop Second Wind: per-life flag, reset with the player on
        // respawn (the scene restart rebuilds the player, so a fresh
        // object means a fresh flag — this init just makes it explicit).
        this._secondWindUsed = false;
        // Second Wind i-frame window end (scene clock ms; 0 = none).
        // The damage gate in playerHealth reads this so a dash ending
        // mid-window can't cut the 1.5s short.
        this._secondWindIFramesUntil = 0;
        this.spawnBuffer = true;
        this.meditateTimer = 0;

        this.equipWeapon(GameManager.weapons.left, 0);
        this.equipWeapon(GameManager.weapons.right, 1);
        this.equipWeapon('zap', 2)

        this.healthTick = 0;
        this.tryLeftAttack = false;
        this.canLeftAttack = true;
        this.canRightAttack = true;
        this.leftSpam = 0;
        this.rightSpam = 0;
        this.speed = 250;
        this.buffColor = 0x66ff33;

        this.controls = {
            up: scene.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.W, false),
            jump: scene.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE, false),
            down: scene.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.S, false),
            left: scene.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A, false),
            right: scene.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D, false),
            dash: scene.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT, false),
        };

        this.scene.input.on('pointerdown', (pointer) => {
            if (GameManager.flags.devmode && pointer.middleButtonDown()) {
                const worldPos = pointer.positionToCamera(this.scene.cameras.main);
                this.setPosition(worldPos.x, worldPos.y);
                this.setVelocity(0);
            }
        });
        this.scene.input.keyboard.on('keydown-G', (e) => {
            // Ignore key repeat: holding G re-fires keydown ~30x/sec and
            // each one grants 500000, dumping money out of control in a
            // dev session (same class as the EscMenu keydown-ESC fix).
            // Undefined-safe for consistency with the other guards.
            if (e?.repeat) return;
            if (GameManager.flags.devmode && !this.chatting && !getChatting()) {
                this.updateMoney(500000);
            }
        });
        this.scene.input.keyboard.on('keydown-F', (e) => {
            // Ignore key repeat: holding F re-fires keydown ~30x/sec and
            // each one re-opens the shop panels for every interactable in
            // range (same class as the ESC/C/G fixes). The touch menu's
            // Interact entry emits with no event object, so guard e itself.
            if (e?.repeat) return;
            // A DOM panel (inventory / shard shop / pick) pauses game
            // input — F must not open another interactable behind it.
            if (isDomPanelOpen()) return;
            if (this.chatting || !this.scene || !this.alive || getChatting()) return;
            if (!this.scene.interactGroup) return;
            // Nearest interactable only (the old forEach fired every
            // one in range — a downed teammate next to a shop would
            // start a revive AND open the shop).
            let nearest = null;
            let nearestDist = 150;
            for (const interact of this.scene.interactGroup) {
                if (!interact?.isInteractable) continue;
                const dist = Phaser.Math.Distance.Between(this.x, this.y, interact.x, interact.y);
                if (dist < nearestDist) { nearest = interact; nearestDist = dist; }
            }
            nearest?.interact(this);
        });
        // Release ends any hold interactable (vault deposit, B5).
        this.scene.input.keyboard.on('keyup-F', () => {
            this.scene?.interactGroup?.forEach((interact) => interact?.stopHold?.());
        });

        this.spectateIndex = 0;
        // Ignore key repeat on the spectate steppers: holding an arrow key
        // re-fires ~30x/sec and cycles through other players uselessly.
        // Undefined-safe: the touch menu emits these with no event object.
        this.scene.input.keyboard.on('keydown-LEFT', (e) => {
            if (e?.repeat) return;
            this.spectatePlayer(true, -1);
        });
        this.scene.input.keyboard.on('keydown-UP', (e) => {
            if (e?.repeat) return;
            this.spectatePlayer(false);
        });
        this.scene.input.keyboard.on('keydown-RIGHT', (e) => {
            if (e?.repeat) return;
            this.spectatePlayer(true, 1);
        });

        // (Null guards: a tap reaching the canvas with no weapon equipped
        // used to throw on release() and freeze the game — same class as
        // the WHIP null-fire freeze. Touch taps on uncovered canvas areas
        // report leftButtonReleased, so this runs on phones too.)
        this.scene.input.on('pointerup', (pointer) => {
            if (pointer.leftButtonReleased()) {
                this.leftWeapon?.release();
            } else if (pointer.rightButtonReleased()) {
                this.rightWeapon?.release();
            }
        });

        // Ignore key repeat: holding T re-fires ~30x/sec, spamming the
        // Home transition and a save per fire (same class as the ESC/C/G/F
        // fixes). Undefined-safe: the touch menu emits with no event object.
        this.scene.input.keyboard.on('keydown-T', (e) => {
            if (e?.repeat) return;
            // Close the DOM panel first: transitioning with it open
            // strands it over Home (the pick panel stayed claimable
            // there). The panels also close on scene shutdown as a
            // backstop for death/portal transitions.
            if (isDomPanelOpen()) return;
            if (!this.downed && (this.scene.scene.key !== 'Home' && this.body.blocked.down && !this.chatting || !this.alive)) {
                GameManager.useLastLocation = false;
                GameManager.save();
                this.scene.scene.start('Home')
            }
        });

        // Ignore key repeat: holding R re-fires ~30x/sec and respawns
        // the player that often (same class as the ESC/C/G/F/T fixes).
        // Undefined-safe: the touch menu emits with no event object.
        this.scene.input.keyboard.on('keydown-R', (e) => {
            if (e?.repeat) return;
            // Same as T: respawning with a DOM panel open strands it
            // over the restarted scene with stale closures.
            if (isDomPanelOpen()) return;
            if (!this.downed && (this.body.blocked.down && !this.chatting || !this.alive)) {
                this.respawnPlayer();
            }
        });

        this.scene.time.delayedCall(400, () => {
            this.spawnBuffer = false;
        })

        // Alt-tab / app switch while a key is held swallows the keyup:
        // Phaser's KeyboardManager has no blur handling, so the Key stays
        // isDown and the player keeps walking after focus returns. Same for
        // the legacy key bar's document.*Button.isClicked flags (their keyup
        // handlers are document-level too). Release everything on blur and
        // on tab hide. Replace-not-stack: a new Player is constructed per
        // level, so the listeners are removed again on scene shutdown.
        this._releaseHeldKeys = () => {
            for (const key of Object.values(this.controls)) key.reset();
            for (const name of ['leftButton', 'rightButton', 'jumpButton', 'dashButton', 'crouchButton', 'healButton']) {
                const btn = document[name];
                if (!btn) continue;
                btn.isClicked = false;
                // Mirror KeyBinds' inActive() so the key-bar icon doesn't
                // stay painted as pressed until the key is used again.
                btn.querySelector('.kb-image')?.setAttribute('src', 'assets/KeyUnpressed.png');
                const label = btn.querySelector('.kb-label');
                if (label) label.style.transform = 'translate(-50%, -95%)';
            }
        };
        this._onVisibilityChange = () => {
            if (document.hidden) this._releaseHeldKeys();
        };
        window.addEventListener('blur', this._releaseHeldKeys);
        document.addEventListener('visibilitychange', this._onVisibilityChange);
        this.scene.events.once('shutdown', () => {
            window.removeEventListener('blur', this._releaseHeldKeys);
            document.removeEventListener('visibilitychange', this._onVisibilityChange);
        });

        this.updateMoney();
        this.setupStates();
        this.resetJump();
        this.setStats();
    }

    preUpdate(time, delta) {
        super.preUpdate(time, delta);
        if (this.chatBubble) this.chatBubble.setPosition(this.x, this.y - 100);
        // Downed: body stays put (gravity still settles it); controls
        // and weapons are already gated on alive=false.
        if (this.downed) this.setVelocityX(0);

        if (this.alive && !this.stunned) {
            // Each weapon slot updates/fires independently: a null slot
            // (e.g. no Slot 2 equipped) must not disable the other slot's
            // input, the aura, or the out-of-world death check below.
            this.leftWeapon?.update?.(delta);
            this.rightWeapon?.update?.(delta);
            if (this.aura) this.aura.update?.(delta);

            if (this.y > this.scene.physics.world.bounds.height + this.body.height + 150 && this.alive && !this.spawnBuffer) {
                this.Died();
            }

            if (this.currentState === 'meditate') return;
            // Declared before its first use: referencing it earlier throws
            // a temporal-dead-zone ReferenceError on any canvas tap/click
            // (leftButtonDown true) and kills the game loop — the right-half
            // touch freeze Yaya reported 2026-11-01.
            const invOpen = this.inventory?.isPanelOpen?.() ?? false;
            const pointer = this.scene.input.activePointer;

            if (pointer.leftButtonDown() && !invOpen && this.leftWeapon) {
                this.leftWeapon.fire(pointer);
                this.meditateTimer = 0;
            }
            if (pointer.rightButtonDown() && !invOpen && this.rightWeapon) {
                this.rightWeapon.fire(pointer);
                this.meditateTimer = 0;
            }
            // Touch Attack button: fires the primary weapon at the auto-aim
            // point (nearest enemy, else facing direction). Desktop mouse
            // path above is unchanged; this only maps touch input onto the
            // existing fire action.
            if (document.attackButton?.isClicked && !invOpen && this.leftWeapon) {
                this.leftWeapon.fire(getTouchAimPointer(this));
                this.meditateTimer = 0;
            }
            // Touch Whip button: fires the secondary (Slot 2) weapon so
            // phones can actually use it — desktop uses right-click.
            // (Null check: tapping WHIP with no Slot 2 equipped used to
            // throw and freeze the game.)
            if (document.attackButton2?.isClicked && !invOpen && this.rightWeapon) {
                this.rightWeapon.fire(getTouchAimPointer(this));
                this.meditateTimer = 0;
            }
        }
        if (this.knockbackVelocity) {
            if (this.knockbackVelocity.length() > 0.1) {
                this.setVelocityX(this.knockbackVelocity.x); // or setVelocity if using Arcade
                this.setVelocityY(this.knockbackVelocity.y);
                this.knockbackVelocity.scale(0.9); // decay over time
            } else {
                this.knockbackVelocity.set(0, 0);
            }
        }
        let prevY = this.y;

        // After update:
        if (this.body.velocity.y > 999 && this.body.blocked.down) {
            this.y = Math.min(this.y, prevY); // crude correction
            this.body.velocity.y = 0;
        }

        if (!this.isCrouch) {
            this.lerpHitBox(delta);
        }

        GameManager.location.x = this.x;
        GameManager.location.y = this.y;
    }

    setStats() {
        // healthMax is derived live from Shard Shop Max Health levels —
        // never stored, so resetAllUpgrades() can't desync it (the old
        // stored value survived the wipe while shards were refunded,
        // allowing infinite Max HP stacking).
        // + Counterweight Core relic (+5, inert on race/community
        // maps). Derived live like the shop line, never stored.
        this.healthMax = 25 + 5 * (GameManager.upgrades?.shardShop?.maxHealth ?? 0)
            + relicMaxHp(this.scene);
        this.health = GameManager.stats.health ?? this.healthMax;
        // Clamp: if max HP dropped (shouldn't happen — shards are never
        // refunded) don't leave health above max.
        if (this.health > this.healthMax) this.health = this.healthMax;
        this.emit('updateHealth', this.health, this.healthMax);
        this.network.socket.emit('updateHealth', this.health, this.healthMax);
    }

    // B6: a live teammate in this scene (ghost health > 0, not
    // downed/dead) means a fatal hit downs instead of killing.
    _hasLiveTeammate() {
        const others = this.network?.otherPlayers;
        if (!others || !this.network?.socket?.connected) return false;
        const key = this.scene?.scene?.key;
        return Object.values(others).some((g) =>
            g?.myData?.scene === key && !g.isDowned && !g.isDead
            && (g.currentHealth ?? g.health ?? 0) > 0);
    }

    _enterDowned(killer) {
        this.alive = false;
        this.downed = true;
        this._downedKiller = killer;
        this.setVelocity(0, 0);
        this.setTint(0xff8800);
        this.anims?.stop?.();
        this.setFrame(22);
        this.leftWeapon?.release?.();
        this.rightWeapon?.release?.();
        // No scene.physics.pause() here: the host going down must
        // not freeze enemy simulation for everyone else.
        this._downedUntil = this.scene.time.now + 25000;
        this.gameOverText = this.scene.add.text(
            this.scene.cameras.main.width / 2,
            this.scene.cameras.main.height / 2,
            'DOWNED!\n25', {
            fontSize: '64px',
            color: '#ff8800',
            align: 'center',
        }).setOrigin(0.5).setScrollFactor(0);
        this._bleedTimer = this.scene.time.addEvent({
            delay: 250, loop: true,
            callback: () => {
                if (!this.downed) return;
                const left = Math.ceil((this._downedUntil - this.scene.time.now) / 1000);
                this.gameOverText?.setText('DOWNED!\n' + Math.max(0, left));
                // Bleed-out, or everyone is down: real death.
                if (left <= 0 || !this._hasLiveTeammate()) {
                    this.Died(this._downedKiller);
                }
            },
        });
        this.scene.events.once('shutdown', () => this._clearDowned());
    }

    _clearDowned() {
        this.downed = false;
        this.scene?.time?.removeEvent(this._bleedTimer);
        this._bleedTimer = null;
        this.gameOverText?.destroy();
        this.gameOverText = null;
    }

    // B6 revive (server-validated reviveUpdate): back up at half
    // health with 1.5s i-frames, Source untouched.
    revive() {
        if (!this.downed) return;
        this._clearDowned();
        this.alive = true;
        this.setVelocity(0, 0);
        this.setTint(this.buffColor);
        this.adjustHealth(Math.ceil(this.healthMax / 2) - this.health);
        this.iFrame = true;
        this._secondWindIFramesUntil = this.scene.time.now + 1500;
        this.scene.time.delayedCall(1500, () => {
            this._secondWindIFramesUntil = 0;
            if (!this.isDashing) this.iFrame = false;
        });
        this.spectatePlayer(false);
        this.lastSentState = {};
    }

    Died(killer) {
        if (this.downed) {
            // Bleed-out / all-down / fall while downed: real death.
            this._clearDowned();
        } else {
            if (this.alive == false) return;
            // Fatal damage with a live teammate present downs
            // instead (solo/alone: exactly the old death). Falls
            // (health > 0) still kill outright.
            if (this.health <= 0 && this._hasLiveTeammate()) {
                this._enterDowned(killer);
                return;
            }
        }
        this.alive = false;

        const deathPenalty = Math.floor(GameManager.power.money);
        this.updateMoney(-deathPenalty);

        if (killer) {
            const data = { killer, money: deathPenalty }
            this.network.socket.emit('pvpKillRequest', data);
        }

        GameManager.stats.health = this.healthMax;

        this.leftSpam = 0;
        this.rightSpam = 0;

        this.setTint(0xff0000); // Flash red
        this.anims?.stop?.(); // Stop any animations

        this.gameOverText = this.scene.add.text(
            this.scene.cameras.main.width / 2,
            this.scene.cameras.main.height / 2,
            'YOU DIED!\n' + deathPenalty + ' Source\n\nR to respawn\nT to go Home', {
            fontSize: '64px',
            color: '#ff0000'
        });

        this.gameOverText.setOrigin(0.5);
        this.gameOverText.setScrollFactor(0);

        this.emit('playerdied');

        GameManager.useLastLocation = false;
        GameManager.save();

        this.spectatePlayer(true);
        this.scene.physics?.pause(); // Stop physics
    }

    spectatePlayer(spectate = false, index = 0) {
        return playerSpectatePlayer(this, spectate, index);
    }

    respawnPlayer() {
        if (this.downed) return; // B6: no free respawn while downed
        // (Null guards: dying with an empty weapon slot used to throw here
        // and freeze the game — same class as the WHIP null-fire freeze.)
        this.leftWeapon?.release();
        this.rightWeapon?.release();
        this.setVelocity(0, 0);
        // Multiplayer host death (Part 2): respawning restarts MY
        // scene, but the fresh local enemies must not reset the
        // SHARED level for the other players in it — preserve the
        // dead set now; the new scene re-applies it on the first
        // broadcast tick (NetworkManager). Solo deaths (no other
        // player in this level) restart the level exactly as before.
        const net = this.network;
        const othersInLevel = net && Object.values(net.otherPlayers ?? {})
            .some((p) => p?.myData?.scene === this.scene.scene.key);
        if (net?.socket?.connected && net.isHost() && othersInLevel) {
            net.preserveSharedEnemyState();
            // Item 4 — multiplayer restart handover: flag the next
            // sync as a restart so the server re-stamps enteredAt
            // and the other player takes over as host with live
            // state (dead enemies stay dead, living ones keep their
            // HP). The flag also suppresses my own state broadcasts
            // until the re-stamp ack lands — my fresh scene is
            // full-HP fiction and must never reach the others.
            // Solo deaths never set it.
            net.flagRestart?.();
        }
        GameManager.useLastLocation = false;
        // Respawn at full derived max HP (was hardcoded 25, ignoring
        // Shard Shop Max Health upgrades).
        GameManager.stats.health = 25 + 5 * (GameManager.upgrades?.shardShop?.maxHealth ?? 0);
        GameManager.save();
        this.scene.scene.restart()
    }

    touchFireWall(wall) {
        const x = this.body.blocked.left ? 1 : this.body.blocked.right ? -1 : 0;
        const y = this.body.blocked.down ? -1 : this.body.blocked.up ? 1 : 0;
        this.TakeDamage(x * 600, y * 600, 5, 300);


    }

    handleInput(time, delta) {
        return playerHandleInput(this, time, delta);
    }

    decideState(input, delta) {
        return playerDecideState(this, input, delta);
    }

    getInput() {
        return playerGetInput(this);
    }

    setState(newState, input, force = false) {
        return playerSetState(this, newState, input, force);
    }

    walkLerp(delta, a, modify) {
        return playerWalkLerp(this, delta, a, modify);
    }

    setupStates() {
        setupPlayerStates(this);
    }


    updateHealth(value) {
        return playerUpdateHealth(this, value);
    }

    resetJump(dash = true) {
        this.canJump = true;
        // Landed (resetJump only runs from grounded states + the
        // constructor): the next airtime gets its flap back.
        this.canFlap = true;
        // Review fix for 53227cdf: a flap's heal block can never
        // linger past a landing.
        this._flapHealBlock = false;
        this.wallRunLeft = 540;
        this.wallRunRight = 540;
        this.wallJumpLeftMin = 540;
        this.wallJumpRightMin = 540;
        this.reachApex = true;

        if (!dash) return;
        if (this.canResetDash) {
            this.queResetDash = false;
            this.canDash = true;
            this.setTint(this.buffColor);
        } else {
            this.queResetDash = true;
        }
    }

    dashBuff() {
        const prevColor = this.buffColor;

        this.dashSpeed = 2000
        this.dashDuration = 300;
        this.buffColor = 0x0000FF;
        this.setTint(0x0000FF);
        this.resetDash(true);
        this.scene.time.removeEvent(this.dashBuffTimer);
        this.dashBuffTimer = this.scene.time.addEvent({
            delay: 15000,
            callback: () => {
                this.dashSpeed = 900
                this.dashDuration = 250;
                this.buffColor = 0x66ff33;
                this.clearTint();
            }
        })
    }

    lerpHitBox(delta) {
        if (!this.hitBoxSize) return;
        let done = true;

        // Interpolate height
        if (Math.abs(this.hitBoxSize.y - this.baseHitBoxSize.y) > 1) {
            this.hitBoxSize.y = Phaser.Math.Linear(this.hitBoxSize.y, this.baseHitBoxSize.y, delta / 100); // smoothing factor
            this.setSize(115, this.hitBoxSize.y);
            done = false;
        } else {
            this.hitBoxSize.y = this.baseHitBoxSize.y;
            this.setSize(115, this.hitBoxSize.y);
        }

        // Interpolate offset
        if (Math.abs(this.hitBoxSize.yo - this.baseHitBoxSize.yo) > 1) {
            this.hitBoxSize.yo = Phaser.Math.Linear(this.hitBoxSize.yo, this.baseHitBoxSize.yo, delta / 100);
            this.setOffset(70, this.hitBoxSize.yo);
            done = false;
        } else {
            this.hitBoxSize.yo = this.baseHitBoxSize.yo;
            this.setOffset(70, this.hitBoxSize.yo);
        }

        return done;
    }

    animChooser(delta) {
        const state = {
            x: this.x,
            y: this.y,
            f: this.flipX ? 1 : 0,
            a: this.anims?.currentAnim?.key || '',
            c: this.isCrouch ? 1 : 0,
            j: !this.body.blocked.down ? 1 : 0,
            jp: this.isJumping ? 1 : 0,
            s: this.isSliding ? 1 : 0,
            h: this.isHealing ? 1 : 0,
            t: this.stunned ? 1 : 0,
            d: this.isDashing ? 1 : 0,
            w: this.isWalking ? 1 : 0,
            wj: this.wallJumpTimer > (this.scene.time.now - 200) ? 1 : 0,
            wr: this.wallRunning ? 1 : 0,
            ws: this.wallSlide ? 1 : 0,
            slam: this.isSlamming > (this.scene.time.now - 550) ? 1 : 0,
            m: this.isMantling > (this.scene.time.now - 200) ? 1 : 0,
            med: this.isMeditating ? 1 : 0,
            dead: !this.alive ? 1 : 0,
            dn: this.downed ? 1 : 0,

        };
        this.syncGhost(delta, state);

        // The flag → animation chain lives in chooseDudeAnim (shared
        // with GhostPlayer). The player replays 'dudejump' every frame
        // (ignoreIfPlaying false, i.e. play() with no flag — exactly as
        // before); the ghost plays it once.
        chooseDudeAnim(this, state, false);
    }

    syncGhost(delta, state) {
        return playerSyncGhost(this, delta, state);
    }

    hasStateChanged(newState, oldState) {
        for (let key in newState) {
            if (newState[key] !== oldState[key]) {
                return true;
            }
        }
        return false;
    }

    TakeDamage(x, y, damage = 1, stunDuration = 300, actor) {
        return playerTakeDamage(this, x, y, damage, stunDuration, actor);
    }

    adjustHealth(amount) {
        return playerAdjustHealth(this, amount);
    }

    resetDash(force = false) {
        if ((this.canResetDash && !this.stunned) || force) {
            this.queResetDash = false;
            this.canDash = true;
            this.setTint(this.buffColor);
        } else {
            this.queResetDash = true;
        }
    }

    PickupItem(money = 0) {
        if (money > 0) {
            this.updateMoney(money);
        }
    }

    updateMoney(money = 0) {
        // Flowline Feather relic: +15% on gains only (never on
        // losses/death penalty), inert on race/community maps.
        if (money > 0) money *= relicMoneyMult(this.scene);
        const intMoney = Math.floor(money);
        const prevMoney = GameManager.power.money;
        GameManager.power.money = Math.max(0, GameManager.power.money + intMoney);
        GameManager.save();
        this.network.socket.emit('playerLevel', GameManager.power);
        this.emit('moneyChanged', intMoney);
    }

    getMoney() {
        return GameManager.power.money;
    }

    setupAnimation() {
        if (!this.scene.anims.get('dudewalk')) {
            this.scene.anims.create({
                key: 'dudewalk',
                frames: this.anims.generateFrameNumbers('dudesheet', { start: 2, end: 4 }),
                frameRate: 10,
                repeat: -1,
            });
        }

        if (!this.scene.anims.get('dudecrouch')) {
            this.scene.anims.create({
                key: 'dudecrouch',
                frames: this.anims.generateFrameNumbers('dudesheet', { start: 6, end: 8 }),
                frameRate: 8,
                repeat: -1,
            });
        }

        if (!this.scene.anims.get('dudeclimb')) {
            this.scene.anims.create({
                key: 'dudeclimb',
                frames: this.anims.generateFrameNumbers('dudesheet', { start: 12, end: 14 }),
                frameRate: 11,
                yoyo: true,
                repeat: -1,
            });
        }

        if (!this.scene.anims.get('dudemantle')) {
            this.scene.anims.create({
                key: 'dudemantle',
                frames: [
                    { key: 'dudesheet', frame: 16, duration: 50 },
                    { key: 'dudesheet', frame: 17, duration: 100 },
                    { key: 'dudesheet', frame: 16, duration: 50 },
                ],
            });
        }
        if (!this.scene.anims.get('dudejump')) {
            this.scene.anims.create({
                key: 'dudejump',
                frames: [
                    { key: 'dudesheet', frame: 7, duration: 100 },
                    { key: 'dudesheet', frame: 2, duration: 100 },
                    { key: 'dudesheet', frame: 5, duration: 100 },
                ],
            });
        }
        if (!this.scene.anims.get('dudetwist')) {
            this.scene.anims.create({
                key: 'dudetwist',
                duration: 200,
                frames: [
                    { key: 'dudesheet', frame: 17 },
                    { key: 'dudesheet', frame: 18 },
                    { key: 'dudesheet', frame: 19 },
                    { key: 'dudesheet', frame: 20 },
                    { key: 'dudesheet', frame: 21 },
                ],
            });
        }


    }

    syncNetwork() {
        return playerSyncNetwork(this);
    }

    equipWeapon(name = 'shurikan', slot = 0,) {
        const old = slot === 0 ? this.leftWeapon
            : slot === 1 ? this.rightWeapon
            : this.aura;
        // Create first: if construction throws, the old weapon stays
        // equipped instead of leaving the slot empty.
        const equippedWeapon = createWeapon(name, this.scene, this);
        if (slot === 0) {
            this.leftWeapon = equippedWeapon;
            GameManager.weapons.left = name;
        } else if (slot === 1) {
            this.rightWeapon = equippedWeapon;
            GameManager.weapons.right = name;
        } else {
            this.aura = equippedWeapon;
            GameManager.weapons.aura = name;
        }
        // Tear the replaced weapon down (timers, playerstunned
        // handler, grapple gravity, aura sprite) instead of leaking
        // it live on the player/scene.
        if (old && old !== equippedWeapon) old.unequip?.();
        if (this.playerUI) {
            this.playerUI.setWeaponIcon(name, slot);
        }
        GameManager.save();
        return equippedWeapon;
    }

    makeChatBubble(message) {
        if (!this.chatBubble) {
            this.chatBubble = new ChatBubble(this.scene, this.x, this.y - 100, message);
        } else {
            this.chatBubble.updateMessage(message, this.scene);
        }
        this.network.socket.emit('playerchatRequest', message)
    }

    makeScreenFlash() {
        const cam = this.scene.cameras.main;
        const screenFlash = this.scene.add.image(cam.centerX, cam.centerY, 'damagescreenflash').setScrollFactor(0).setOrigin(.5);
        screenFlash.setDisplaySize(cam.displayWidth, cam.displayHeight);

        this.scene.add.tween({
            targets: screenFlash,
            alpha: 0,
            duration: 400,
            onComplete: () => {
                if (!this.alive) return;
                screenFlash.destroy();
            },
        })
    }

    tryUncrouch() {
        if (!this.isCrouch) {
            return;
        }
        const body = this.body;
        const buffer = 36; // extra safety padding

        // Coordinates at top-left and top-right just above the player
        const leftX = body.x + buffer;
        const rightX = body.right - buffer;
        const checkY = body.y - 25; // just above the head

        const tileLeft = this.scene.walls?.hasTileAtWorldXY(leftX, checkY);
        const tileRight = this.scene.walls?.hasTileAtWorldXY(rightX, checkY);

        if (!tileLeft && !tileRight) {
            this.uncrouch(); // safe to stand
        } else {
            // blocked, do nothing or stay crouched
        }
    }

    uncrouch() {
        if (!this.isCrouch) {
            return;
        }

        this.isCrouch = false;
    }

    hitLaser(hit) {
        const dirX = this.x - hit.x;
        const dirY = this.y - hit.y;
        this.TakeDamage(dirX, dirY, 1, 0);
    }

}