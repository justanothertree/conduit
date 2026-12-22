// TouchControls.js — phone-first touch scheme for Conduit.
//
// Replaces the keyboard-mirroring key bar on touch devices. Desktop is
// untouched: the kb-grid stays as-is and these controls are never built.
//
// Input bridge: the joystick and buttons drive the SAME
// document.*Button.isClicked flags that playerGetInput() already reads,
// and the menu reuses the existing keyboard handlers by emitting on the
// scenes' keyboard plugins. No movement/physics code is touched.

import './touchControls.css';
import { computeJoystickInput } from './touchAim.js';
import { getChatting } from './Chat.js';
import { isDomPanelOpen } from './domPanels.js';
import { openCommunityMaps, navigateWithReload } from './communityMaps.js';

const SETTINGS_KEY = 'conduitTouchSettings';
const DEFAULTS = { size: 1, opacity: 0.75, leftHanded: false };

export function isTouchDevice() {
    return window.matchMedia('(pointer: coarse)').matches;
}

// Single clamped reader for the touch-settings blob: minimap.js and
// playerUI.js read the same key, and raw reads there bypassed these
// clamps (a corrupted size could lift the Slot 2 icon off-screen).
export function loadTouchSettings() {
    let stored = {};
    try {
        stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
    } catch { /* corrupted blob: fall through to defaults */ }
    // A stale/corrupted blob can carry non-numeric or out-of-range
    // values; spreading them raw would set --tc-scale/--tc-opacity to
    // NaN-ish strings and break the controls' size/visibility with no
    // way back except clearing storage. Clamp each numeric setting to
    // its slider range (see the settings rows below) and coerce the
    // booleans, so any stored shape loads as usable settings.
    const clamp = (v, lo, hi, fallback) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
    };
    return {
        size: clamp(stored.size, 0.8, 1.3, DEFAULTS.size),
        opacity: clamp(stored.opacity, 0.3, 1, DEFAULTS.opacity),
        leftHanded: stored.leftHanded === true,
        minimap: stored.minimap !== false,
        minimapSize: clamp(stored.minimapSize, 0.7, 1.6, 1),
    };
}

function saveSettings(s) {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch { /* private mode etc. — controls still work */ }
}

const buzz = (ms = 8) => {
    try { navigator.vibrate?.(ms); } catch { /* no haptics */ }
};

const gameScene = () => document.activeGameScene || null;
const emitGameKey = (code) => gameScene()?.input?.keyboard?.emit(code);

// Slide-off tracking shared by the hold buttons (the action buttons below
// and the Heal menu button): touchmove still dispatches to the touch's
// start target, so check the point against the button's rect — a finger
// that slides off releases the button, sliding back on without lifting
// re-presses it. `touches` is the caller's per-button held-touch set.
function bindSlideOff(btn, touches, onPress, onRelease) {
    btn.addEventListener('touchmove', (e) => {
        const r = btn.getBoundingClientRect();
        for (const t of e.changedTouches) {
            const inside = t.clientX >= r.left && t.clientX <= r.right &&
                t.clientY >= r.top && t.clientY <= r.bottom;
            if (touches.has(t.identifier) && !inside) {
                touches.delete(t.identifier);
            } else if (!touches.has(t.identifier) && inside) {
                // Slid back on without lifting — re-press.
                touches.add(t.identifier);
                onPress();
            }
        }
        if (touches.size === 0 && btn.classList.contains('pressed')) {
            onRelease();
        }
    }, { passive: true });
}

function setMoveFlags({ left, right, crouch, up }) {
    if (document.leftButton) document.leftButton.isClicked = left;
    if (document.rightButton) document.rightButton.isClicked = right;
    if (document.crouchButton) document.crouchButton.isClicked = crouch;
    // Stick up drives its OWN Up flag — NOT the Heal flag. The Heal
    // flag is the W key / pause-menu Heal hold (see playerGetInput):
    // writing it from the stick put phones into the heal state on any
    // upward drift. The flap reads Up, heal reads Heal, and the two
    // never cross on touch. Same flag the pause-menu Heal button
    // writes is untouched here; the menu blocks the stick while open,
    // so the two writers never fight.
    if (document.upButton) document.upButton.isClicked = up;
}

function clearMoveFlags() {
    setMoveFlags({ left: false, right: false, crouch: false, up: false });
}

export function setupTouchControls() {
    const settings = loadTouchSettings();

    // Attack flags read by Player (document.attackButton?.isClicked for
    // Slot 1, document.attackButton2?.isClicked for Slot 2 / Whip).
    document.attackButton = document.attackButton || { isClicked: false };
    document.attackButton2 = document.attackButton2 || { isClicked: false };
    // Review fix for 77a17a23: stick-up gets its OWN flag. It used to
    // write the Heal flag, and heal is checked before walk/fall in
    // playerDecideState — so any upward stick drift put phones into
    // the heal state mid-air (slow-fall at 135 max velocity vs 423)
    // and drained 1 money per 250ms. Up (flap) and heal are different
    // inputs now; see playerGetInput.
    document.upButton = document.upButton || { isClicked: false };

    const root = document.createElement('div');
    root.id = 'touch-controls';
    document.body.appendChild(root);

    // Every hold button's held-touch set, so releaseAllInputs() can
    // forget touches whose touchend will never arrive (blur / tab
    // hide / overlay block mid-hold). Without this the stale touch
    // id stays in the set, and the NEXT press of that button never
    // releases: lifting the new finger leaves the set non-empty, so
    // the flag (Jump/Dash/ATK/Heal) sticks on.
    const heldTouchSets = [];

    const applySettings = () => {
        root.style.setProperty('--tc-scale', settings.size);
        root.style.setProperty('--tc-opacity', settings.opacity);
        root.classList.toggle('left-handed', settings.leftHanded);
        saveSettings(settings);
    };

    // ---------------------------------------------------------- joystick
    const zone = document.createElement('div');
    zone.id = 'tc-joystick-zone';
    root.appendChild(zone);

    const base = document.createElement('div');
    base.id = 'tc-stick-base';
    const knob = document.createElement('div');
    knob.id = 'tc-stick-knob';
    base.appendChild(knob);
    root.appendChild(base);

    let stickTouchId = null;
    let originX = 0, originY = 0;
    const stickRadius = () => 60 * settings.size;

    const moveKnob = (dx, dy) => {
        const r = stickRadius();
        const dist = Math.hypot(dx, dy);
        const cl = dist > r ? r / dist : 1;
        knob.style.transform = `translate(${dx * cl}px, ${dy * cl}px)`;
    };

    zone.addEventListener('touchstart', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (stickTouchId !== null) return;
        const t = e.changedTouches[0];
        stickTouchId = t.identifier;
        originX = t.clientX;
        originY = t.clientY;
        base.style.left = `${originX}px`;
        base.style.top = `${originY}px`;
        base.style.display = 'block';
        knob.style.transform = 'translate(0px, 0px)';
        buzz();
    }, { passive: false });

    const stickMove = (e) => {
        if (stickTouchId === null) return;
        for (const t of e.changedTouches) {
            if (t.identifier !== stickTouchId) continue;
            const dx = t.clientX - originX;
            const dy = t.clientY - originY;
            moveKnob(dx, dy);
            setMoveFlags(computeJoystickInput(dx, dy, stickRadius()));
        }
    };
    const stickEnd = (e) => {
        if (stickTouchId === null) return;
        for (const t of e.changedTouches) {
            if (t.identifier !== stickTouchId) continue;
            stickTouchId = null;
            base.style.display = 'none';
            clearMoveFlags();
        }
    };
    zone.addEventListener('touchmove', (e) => { e.preventDefault(); stickMove(e); }, { passive: false });
    zone.addEventListener('touchend', stickEnd);
    zone.addEventListener('touchcancel', stickEnd);

    // ----------------------------------------------------- action buttons
    const actions = document.createElement('div');
    actions.id = 'tc-actions';
    root.appendChild(actions);

    // Press-and-hold button driving a document flag; multi-touch safe.
    function holdButton(label, cls, flag, extraDown, extraUp) {
        const btn = document.createElement('div');
        btn.className = `tc-btn ${cls}`;
        // Divs, not <button>s — expose button semantics to screen readers.
        btn.setAttribute('role', 'button');
        btn.setAttribute('aria-label', label);
        btn.innerHTML = `<span>${label}</span>`;
        const touches = new Set();
        heldTouchSets.push(touches);
        btn.addEventListener('touchstart', (e) => {
            e.stopPropagation();
            e.preventDefault();
            for (const t of e.changedTouches) touches.add(t.identifier);
            if (flag) flag.isClicked = true;
            btn.classList.add('pressed');
            buzz();
            extraDown?.();
        }, { passive: false });
        const release = (e) => {
            for (const t of e.changedTouches) touches.delete(t.identifier);
            if (touches.size === 0) {
                if (flag) flag.isClicked = false;
                btn.classList.remove('pressed');
                extraUp?.();
            }
        };
        btn.addEventListener('touchend', release);
        btn.addEventListener('touchcancel', release);
        bindSlideOff(btn, touches,
            () => {
                if (flag) flag.isClicked = true;
                btn.classList.add('pressed');
                buzz();
                extraDown?.();
            },
            () => {
                if (flag) flag.isClicked = false;
                btn.classList.remove('pressed');
                extraUp?.();
            });
        actions.appendChild(btn);
        return btn;
    }

    const releaseAttack = () => {
        try { gameScene()?.player?.leftWeapon?.release(); } catch { /* no player yet */ }
    };
    const releaseAttack2 = () => {
        try { gameScene()?.player?.rightWeapon?.release(); } catch { /* no player yet */ }
    };

    holdButton('JUMP', 'tc-jump', document.jumpButton);
    holdButton('DASH', 'tc-dash', document.dashButton);
    holdButton('ATK', 'tc-attack', document.attackButton, null, releaseAttack);
    // WHIP: fires the Slot 2 (secondary) weapon — desktop uses right-click,
    // which phones don't have. Whip is the typical slot-2 weapon.
    holdButton('WHIP', 'tc-whip', document.attackButton2, null, releaseAttack2);

    // ------------------------------------------------------- pause + menu
    const pauseBtn = document.createElement('div');
    pauseBtn.id = 'tc-pause';
    pauseBtn.setAttribute('role', 'button');
    pauseBtn.setAttribute('aria-label', 'Menu');
    pauseBtn.setAttribute('aria-haspopup', 'true');
    pauseBtn.setAttribute('aria-expanded', 'false');
    pauseBtn.setAttribute('aria-controls', 'tc-menu');
    pauseBtn.innerHTML = '<span>☰</span>';
    root.appendChild(pauseBtn);

    const menu = document.createElement('div');
    menu.id = 'tc-menu';
    menu.innerHTML = '<div class="tc-menu-title">MENU</div>';
    root.appendChild(menu);
    let menuOpen = false;

    const toggleMenu = (open) => {
        menuOpen = open ?? !menuOpen;
        menu.classList.toggle('open', menuOpen);
        pauseBtn.classList.toggle('active', menuOpen);
        pauseBtn.setAttribute('aria-expanded', String(menuOpen));
        buzz();
    };
    pauseBtn.addEventListener('touchstart', (e) => {
        e.stopPropagation(); e.preventDefault(); toggleMenu();
    }, { passive: false });

    function menuButton(label, onTap, hold) {
        const btn = document.createElement('div');
        btn.className = 'tc-menu-btn';
        btn.setAttribute('role', 'button');
        btn.setAttribute('aria-label', label);
        btn.textContent = label;
        if (hold) {
            const touches = new Set();
            heldTouchSets.push(touches);
            btn.addEventListener('touchstart', (e) => {
                e.stopPropagation(); e.preventDefault();
                for (const t of e.changedTouches) touches.add(t.identifier);
                btn.classList.add('pressed');
                onTap(true); buzz();
            }, { passive: false });
            const release = (e) => {
                for (const t of e.changedTouches) touches.delete(t.identifier);
                if (touches.size === 0) { btn.classList.remove('pressed'); onTap(false); }
            };
            btn.addEventListener('touchend', release);
            btn.addEventListener('touchcancel', release);
            bindSlideOff(btn, touches,
                () => { btn.classList.add('pressed'); onTap(true); buzz(); },
                () => { btn.classList.remove('pressed'); onTap(false); });
        } else {
            btn.addEventListener('touchstart', (e) => {
                e.stopPropagation(); e.preventDefault(); buzz(); onTap();
                toggleMenu(false);
            }, { passive: false });
        }
        menu.appendChild(btn);
        return btn;
    }

    // Heal reuses the existing hold-to-heal flag.
    menuButton('Heal', (down) => {
        if (document.healButton) document.healButton.isClicked = down;
    }, true);
    // Hold-capable: press starts interact (vault hold), release ends it.
    menuButton('Interact', (down) => emitGameKey(down ? 'keydown-F' : 'keyup-F'), true);
    menuButton('Inventory', () => {
        const gs = gameScene();
        if (!gs?.invMenu) return;
        // Toggle the DOM panel via its controller.
        if (gs.invMenu.isPanelOpen()) gs.invMenu.closePanel();
        else gs.invMenu.openPanel();
    });
    menuButton('Home', () => emitGameKey('keydown-T'));
    // Player maps: Editor reloads into #editor (game not booted
    // there); Maps opens the Community Maps browser over the game.
    menuButton('Editor', () => {
        navigateWithReload(`${window.location.pathname}#editor`);
    });
    menuButton('Maps', () => openCommunityMaps());
    menuButton('Respawn', () => emitGameKey('keydown-R'));
    menuButton('Settings', () => {
        gameScene()?.scene.get('EscMenu')?.input.keyboard.emit('keydown-ESC');
    });
    menuButton('Spectate', () => {
        const p = gameScene()?.player;
        const others = p?.network?.otherPlayers ? Object.keys(p.network.otherPlayers).length : 0;
        // Desktop LEFT/RIGHT step through players and UP returns to self;
        // touch has a single Spectate button, so it cycles forward and
        // wraps back to your own camera at the end of the list — otherwise
        // a phone user who starts spectating can never get back.
        if (p && p.spectating && p.spectateIndex >= others - 1) {
            p.spectatePlayer(false);
        } else {
            emitGameKey('keydown-RIGHT');
        }
    });
    menuButton('Chat', () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
    });
    // Voice: parity with the desktop key bar's voice-chat join button, which
    // is hidden on touch devices (the whole #kb-section is). Mirrors the
    // joinVoiceChat handler in _basegame.setupWorld: init the mic only if
    // the audio context isn't up yet.
    menuButton('Voice', () => {
        const vc = gameScene()?.network?.voiceChat;
        if (!vc) return;
        if (!vc.audioContext) vc._initMic();
    });

    // ------------------------------------------------- touch settings
    const settingsTitle = document.createElement('div');
    settingsTitle.className = 'tc-menu-title';
    settingsTitle.textContent = 'TOUCH';
    menu.appendChild(settingsTitle);

    function settingRow(label, input) {
        const row = document.createElement('label');
        row.className = 'tc-setting-row';
        row.innerHTML = `<span>${label}</span>`;
        row.appendChild(input);
        // Don't let row taps close the menu or buzz like buttons.
        row.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
        menu.appendChild(row);
        return row;
    }

    const sizeInput = document.createElement('input');
    sizeInput.type = 'range'; sizeInput.min = '0.8'; sizeInput.max = '1.3';
    sizeInput.step = '0.05'; sizeInput.value = settings.size;
    sizeInput.addEventListener('input', () => {
        settings.size = parseFloat(sizeInput.value); applySettings();
    });
    settingRow('Size', sizeInput);

    const opacityInput = document.createElement('input');
    opacityInput.type = 'range'; opacityInput.min = '0.3'; opacityInput.max = '1';
    opacityInput.step = '0.05'; opacityInput.value = settings.opacity;
    opacityInput.addEventListener('input', () => {
        settings.opacity = parseFloat(opacityInput.value); applySettings();
    });
    settingRow('Opacity', opacityInput);

    const handInput = document.createElement('input');
    handInput.type = 'checkbox'; handInput.checked = settings.leftHanded;
    handInput.addEventListener('change', () => {
        settings.leftHanded = handInput.checked; applySettings();
    });
    settingRow('Left-handed', handInput);

    const minimapInput = document.createElement('input');
    minimapInput.type = 'checkbox';
    minimapInput.checked = settings.minimap !== false;
    minimapInput.addEventListener('change', () => {
        settings.minimap = minimapInput.checked; applySettings();
    });
    settingRow('Minimap', minimapInput);

    const minimapSizeInput = document.createElement('input');
    minimapSizeInput.type = 'range'; minimapSizeInput.min = '0.7';
    minimapSizeInput.max = '1.6'; minimapSizeInput.step = '0.1';
    minimapSizeInput.value = settings.minimapSize || 1;
    minimapSizeInput.addEventListener('input', () => {
        settings.minimapSize = parseFloat(minimapSizeInput.value);
        applySettings();
    });
    settingRow('Minimap size', minimapSizeInput);

    // Tapping outside the menu closes it.
    root.addEventListener('touchstart', (e) => {
        if (menuOpen && !menu.contains(e.target) && e.target !== pauseBtn && !pauseBtn.contains(e.target)) {
            toggleMenu(false);
        }
    }, { passive: true });

    // ------------------------------------------ menu-open overlay guard
    // The joystick zone covers the left 45% of the screen (right 45% in
    // left-handed mode) and swallows every tap inside it (preventDefault +
    // stopPropagation), so taps on the Esc menu, Inventory, or chat input
    // can fail while one of them is open. When any of them is open, drop
    // the joystick zone and action buttons out of the pointer path; the
    // pause button and slide-out menu stay live so Inventory can still be
    // closed from touch (its only touch close is the slide-out toggle).
    // Any held inputs are released at the same time, since the overlay
    // stops receiving touchend while blocked.
    const escMenuOpen = () => {
        const em = gameScene()?.scene.get('EscMenu');
        return !!(em && (em.visible || em.scene.isVisible()));
    };
    const chatOpen = () => {
        try { return getChatting(); } catch { return false; }
    };

    const releaseAllInputs = () => {
        stickTouchId = null;
        base.style.display = 'none';
        knob.style.transform = 'translate(0px, 0px)';
        clearMoveFlags();
        for (const f of [document.jumpButton, document.dashButton, document.attackButton, document.attackButton2, document.healButton, document.upButton]) {
            if (f) f.isClicked = false;
        }
        releaseAttack();
        releaseAttack2();
        // Interact is a synthetic key hold (keydown-F/keyup-F above),
        // not a flag: without this, holding Interact at the vault
        // then scrolling away / a panel opening / tab-hiding left
        // the hold running (vault kept depositing, revive kept
        // channeling) with no finger down. stopHold is idempotent,
        // so emitting on every release-all is safe.
        emitGameKey('keyup-F');
        // Forget held touches too (see heldTouchSets above): their
        // touchend may never fire, and a stale id would keep the
        // next press of that button stuck on after lift-off.
        for (const touches of heldTouchSets) touches.clear();
        root.querySelectorAll('.tc-btn.pressed, .tc-menu-btn.pressed')
            .forEach((b) => b.classList.remove('pressed'));
    };

    let overlayBlocked = false;
    const updateOverlayBlock = () => {
        // Scrolled to the card grid: overlay is hidden (CSS), so a
        // held button's touchend may never arrive — release inputs
        // and close the slide-out instead of leaving them stuck.
        if (document.body.classList.contains('conduit-scrolled-away')) {
            if (menuOpen) toggleMenu(false);
            releaseAllInputs();
        }
        // DOM panels (inventory / shard shop / World 3 pick) block the
        // overlay — check the DOM, not the Phaser scenes (domPanels.js).
        const blocked = escMenuOpen() || chatOpen() || isDomPanelOpen();
        if (blocked === overlayBlocked) return;
        overlayBlocked = blocked;
        root.classList.toggle('menu-open', blocked);
        if (blocked) releaseAllInputs();
    };
    // Menus open via synthetic keyboard events, so poll instead of hooking.
    setInterval(updateOverlayBlock, 200);
    updateOverlayBlock();

    // OS notification / app switch / tab hide must never leave Jump/Dash/
    // Move stuck on. Blur + visibilitychange both release everything.
    window.addEventListener('blur', releaseAllInputs);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) releaseAllInputs();
    });

    applySettings();
    return { root, settings, applySettings };
}
