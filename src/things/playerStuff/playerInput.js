// playerInput.js — per-frame input driver extracted from Player.
// Behavior-preserving move (2026-09-27): every `this` was the player.
// handleInput is called from preUpdate; setState is called by the
// state definitions and decideState. Wrappers on Player keep the
// original interface so nothing else changes.

import { getChatting } from "../../domStuff/Chat.js";

export function playerWalkLerp(player, delta, a, modify) {
    if (!modify) modify = player.body.blocked.down ? .5 : .1;

    modify = Phaser.Math.Clamp(modify * (delta / 16.666), 0, 1);
    return Phaser.Math.Linear(player.body.velocity.x, a, modify);
}

export function playerSetState(player, newState, input, force = false) {
    if (!player.scene) return;
    if (player.scene.time.now < player.stateLockout) return;
    // Same-state re-entry is normally a no-op — except a forced one:
    // the wing flap re-enters 'jump' mid-rise (a fast double-tap
    // during the first ~150ms), and without force the flap would be
    // consumed with no effect.
    if (newState === player.currentState && !force) return;

    if (newState === 'idle' && !player.body.blocked.down) {
        newState = 'fall';
    }
    player.states[player.currentState].exit();
    player.currentState = newState;
    player.states[player.currentState].enter(input);
}

export function playerGetInput(player) {
    // Touch slam: rising-edge of the touch crouch button, so mid-air
    // Ground-Slam works on phones without burning Dash first. (Keyboard
    // uses JustDown on the down key; touch needs the manual edge detect.)
    const touchCrouch = !!document.crouchButton?.isClicked;
    const touchSlam = touchCrouch && !player._prevTouchCrouch;
    player._prevTouchCrouch = touchCrouch;
    // Jump rising edge, keyboard + touch alike: the wing flap needs a
    // FRESH Space press while airborne — holding Space from the ground
    // jump must not burn it on leaving the ground. (Same manual edge
    // detect as touchSlam above; JustDown on the keyboard key would
    // miss the touch Jump button.)
    const jumpHeld = player.controls.jump.isDown || document.jumpButton.isClicked;
    const jumpPressed = jumpHeld && !player._prevJump;
    player._prevJump = jumpHeld;
    // Up is the W key / touch Heal flag / touch stick-up flag — the
    // flap check reads this. Heal is W / the pause-menu Heal hold
    // ONLY: the stick's upButton is deliberately NOT a heal input
    // (review fix for 77a17a23 — stick-up used to write the Heal flag,
    // and heal is checked before walk/fall in playerDecideState, so
    // any upward stick drift slow-fell the player at 135 max velocity
    // and drained 1 money per 250ms). Desktop W behavior is unchanged
    // (W still heals and still flaps); on phones, heal is the
    // pause-menu Heal hold, and stick-up is flap-only.
    const upHeld = player.controls.up.isDown || document.healButton.isClicked
        || document.upButton?.isClicked;
    let healHeld = player.controls.up.isDown || document.healButton.isClicked;
    // Flap heal block (review fix for 53227cdf): with W held, the
    // flap's rise fell through to the heal state once jump power maxed
    // out — heal caps velocity at 135, so the rise was only ~57px, and
    // it drained money. After a flap, heal is ignored until the rise
    // ends (velocity.y >= 0, the apex) or Up is released. Nothing else
    // about heal changes: W still heals on the ground, and the
    // pause-menu Heal hold works normally once the block clears.
    // resetJump clears the flag too, so it can never linger past a
    // landing.
    if (player._flapHealBlock) {
        if (!upHeld || (player.body?.velocity && player.body.velocity.y >= 0)) {
            player._flapHealBlock = false;
        } else {
            healHeld = false;
        }
    }
    // DOM panels (inventory, shard shop, World 3 pick panel) pause all
    // game input while open — keyboard and touch alike. The touch
    // overlay is also hidden via updateOverlayBlock; this covers the
    // keyboard side.
    if (document.getElementById('inventory-panel') || document.getElementById('shard-shop') || document.getElementById('world3-pick')) {
        return { left: false, right: false, jump: false, jumpPressed: false, up: false, dash: false, crouch: false, heal: false, slam: false };
    }
    return {
        left: player.controls.left.isDown || document.leftButton.isClicked,
        right: player.controls.right.isDown || document.rightButton.isClicked,
        jump: jumpHeld,
        jumpPressed,
        up: upHeld,
        dash: player.controls.dash.isDown || document.dashButton.isClicked,
        crouch: player.controls.down.isDown || document.crouchButton.isClicked,
        heal: healHeld,
        slam: Phaser.Input.Keyboard.JustDown(player.controls.down) || touchSlam,
    };
}

export function playerDecideState(player, input, delta) {
    const { left, right, jump, jumpPressed, up, dash, crouch, heal, slam } = input;

    if (dash && player.canDash && !player.isDashing) return player.setState('dash', input);
    if ((slam && !player.slamCD && !player.body.blocked.down)) return player.setState('slam', input);
    // Wing flap — one air jump per airtime. Checked BEFORE the ground
    // jump so a fast re-press during the initial rise still flaps
    // (canJump is still true for ~150ms there); the !blocked.down
    // guard is what keeps a grounded Up + Space a plain jump that
    // never consumes the flap. Lockout (e.g. mid-dash) skips the
    // flap without consuming it — the player can press again after.
    if (jumpPressed && up && player.canFlap && !player.body.blocked.down
        && player.scene.time.now >= player.stateLockout) {
        return playerFlap(player, input);
    }
    if (jump && player.canJump) return player.setState('jump', input);
    if (heal) return player.setState('heal');
    if ((crouch)) return player.setState('crouch', input);
    if (player.wallRunning) return player.setState('wallRun', input);
    if (player.wallSlide) return player.setState('wallSlide', input);
    if (!player.body.blocked.down) return player.setState('fall', input);
    if (left || right) return player.setState('walk', input);
    player.meditateTimer += delta / 1000;
    if (player.meditateTimer > 3) return player.setState('meditate');
    return player.setState('idle', input);
}

// Wing flap: one air jump per airtime, at the SAME jump power as
// the ground jump — it re-enters the 'jump' state (forced, so a
// fast double-tap mid-rise isn't swallowed), so the variable-height
// behavior falls out of the existing code path: hold Space to keep
// rising, release to cut it. Landing resets canFlap via resetJump.
export function playerFlap(player, input) {
    player.canFlap = false;
    // Review fix for 53227cdf: block heal until the flap's rise ends
    // (see playerGetInput) — with W held, the rise fell through to
    // the heal state, which caps velocity at 135 and drained money.
    player._flapHealBlock = true;
    player.setState('jump', input, true);
    // Review fix for 77a17a23: the flap re-enters 'jump' with
    // canJump false (the first jump already maxed jumpPower, and
    // jump's exit clears it) — so the next frame's decideState fell
    // through to fall/heal and the flap was only a ~30px hop instead
    // of a real second jump. Restoring canJump lets the jump state's
    // own update ramp jumpPower 200→425 and end the rise the same way
    // a ground jump ends. If Evan vetoes the flap outright, this whole
    // function goes, not just the flag.
    player.canJump = true;
    spawnFlapPuff(player);
}

// Flap visual: the jump animation already plays (the flap re-enters
// the jump state), so this is just a small white puff at the feet to
// make the second jump readable. No dedicated wing art exists — the
// texture is generated at runtime, no new asset (art direction is
// Yaya's call).
function spawnFlapPuff(player) {
    const scene = player.scene;
    if (!scene?.add?.particles) return;
    if (!scene.textures.exists('flapPuff')) {
        const g = scene.make.graphics({ add: false });
        g.fillStyle(0xffffff, 1);
        g.fillCircle(8, 8, 7);
        g.generateTexture('flapPuff', 16, 16);
        g.destroy();
    }
    const emitter = scene.add.particles(player.x, player.y + 30, 'flapPuff', {
        speed: { min: 20, max: 90 },
        lifespan: 350,
        scale: { start: 0.8, end: 0 },
        alpha: { start: 0.7, end: 0 },
        emitting: false,
    });
    emitter.explode(10);
    scene.time.delayedCall(600, () => emitter.destroy());
}

export function playerHandleInput(player, time, delta) {
    if (!player.body || !player.body.velocity) return;
    if (player.chatting) {
        player.setState('idle');
        player.states[player.currentState].update(delta, {}, time);
    }

    if (!player.stunned && player.alive && !player.chatting) {

        let input = player.getInput();

        if (getChatting()) {
            input = {};
        }
        if ((input.left || input.right) && player.spectating) {
            player.spectatePlayer(false);
        }
        if (input.left && !input.right) {
            player.flipX = true;
            player.dir = -1;
        } else if (input.right && !input.left) {
            player.flipX = false;
            player.dir = 1;
        }

        player.decideState(input, delta);       // decide what state to be in based on input
        player.states[player.currentState].update(delta, input, time); // update current state logic
        if ((player.slamCD || player.slidePower < 600) && !player.isSliding && !player.isCrouch) {
            player.slidePower = Math.min(600, player.slidePower += delta);
            player.slamCD = Math.max(0, player.slamCD -= delta);
        }
    }

    player.animChooser(delta);
}
