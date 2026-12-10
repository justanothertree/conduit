import './keyBindsStyle.css';
import { isDomPanelOpen } from './domPanels.js';

let kbGrid = null;
let hidden = false;

// Global listeners registered ONCE at module level over a Set of
// live buttons (was: window mouseup/blur + document
// visibilitychange/keydown/keyup per button, never removed --
// settings buttons are recreated per scene, so listeners and
// stale closures accumulated). Entries whose button left the DOM
// are pruned on registration and on every dispatch.
const liveButtons = new Set();
let globalListenersReady = false;

function pruneLiveButtons() {
    for (const entry of liveButtons) {
        if (!entry.button.isConnected) liveButtons.delete(entry);
    }
}

function registerLiveButton(entry) {
    pruneLiveButtons();
    liveButtons.add(entry);
    if (globalListenersReady) return;
    globalListenersReady = true;

    document.addEventListener('keydown', (e) => {
        // Key repeat would re-fire callbacks ~30x/sec (the '/'
        // Hide button would flicker); DOM panels and text fields
        // must not fire mirrored keys. Keyup stays unguarded.
        if (e.repeat) return;
        if (isDomPanelOpen()) return;
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
            || el.tagName === 'SELECT' || el.isContentEditable)) return;
        pruneLiveButtons();
        for (const entry of liveButtons) {
            if (entry.key === e.code) entry.active?.();
        }
    });
    document.addEventListener('keyup', (e) => {
        pruneLiveButtons();
        for (const entry of liveButtons) {
            if (entry.key === e.code) entry.inActive?.();
        }
    });
    window.addEventListener('mouseup', () => {
        pruneLiveButtons();
        for (const entry of liveButtons) entry.inActive?.();
    });
    const releaseAll = () => {
        pruneLiveButtons();
        for (const entry of liveButtons) entry.releaseAll?.();
    };
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) releaseAll();
    });
}

export function setupKeybindWindow() {
    const section = document.getElementById('kb-section');

    kbGrid = document.createElement('div');
    kbGrid.className = 'kb-grid';
    kbGrid.id = 'keyboard-grid'; // targeted by the safe-area rule in index.html

    kbGrid.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
    })

    // Touch mirror of the mousedown handler above: taps landing on the gaps
    // between buttons behave exactly like desktop clicks — stopPropagation
    // keeps them from reaching the document-level chat blur, and
    // preventDefault suppresses the browser's synthesized mouse events.
    kbGrid.addEventListener('touchstart', (e) => {
        e.stopPropagation();
        e.preventDefault();
    }, { passive: false })

    section.appendChild(kbGrid);

    const hideUI = () => {
        if (hidden) {
            kbGrid.style.display = 'grid';
        } else {
            kbGrid.style.display = 'none';
        }
        hidden = !hidden;
    }
    addButton('KeyUnpressed', 'Slash', 'Hide', 2, 11, undefined, '/', hideUI);
}

export function addButton(imgSrc, key, action = 'Interact', row = 1, col = 1, wid = '60px', labelOverride, callback) {
    const button = document.createElement('div');
    button.className = 'kb-button';
    button.style.width = wid;
    button.dataset.action = action;
    // Divs, not <button>s — expose button semantics to screen readers, the
    // same as the touch controls (Day 47). The label names the action and
    // the key it mirrors, matching the visible key + action text. No
    // tabindex: the action is already keyboard-operable via the mirrored key.
    const displayKey = labelOverride || key.replace('Key', '');
    button.setAttribute('role', 'button');
    button.setAttribute('aria-label', `${action} (${displayKey})`);

    button.style.gridRow = row;
    button.style.gridColumn = col;

    const img = document.createElement('img');
    img.className = 'kb-image';
    img.src = `assets/${imgSrc}.png`;
    img.alt = ''; // decorative — the button's aria-label carries the meaning
    img.draggable = false; // press-and-move must not start a native image drag

    const label = document.createElement('div');
    label.className = 'kb-label';
    label.textContent = displayKey;

    const info = document.createElement('div');
    info.className = 'kb-info';
    info.textContent = action;

    button.appendChild(img);
    button.appendChild(label);
    button.appendChild(info);
    kbGrid.appendChild(button);

    let activeButton = null;
    const active = () => {
        // Already pressed (second finger, or key + click together):
        // don't re-fire the callback — the '/' Hide button would
        // toggle the whole bar back on the second touchstart.
        if (activeButton) return;
        activeButton = { img, label };
        img.src = 'assets/KeyPressed.png';
        label.style.transform = 'translate(-50%, -60%)';
        button.isClicked = true;
        callback?.();
    }
    const inActive = () => {
        if (activeButton) {
            activeButton.img.src = 'assets/KeyUnpressed.png';
            activeButton.label.style.transform = 'translate(-50%, -95%)';
            button.isClicked = false;
            activeButton = null;
        }
    }

    button.addEventListener('mousedown', (e) => {
        active?.();
    });

    // --- Touch support (multi-touch): each finger tracked by identifier so
    // holding Left with one thumb while tapping Jump with another works.
    const activeTouches = new Set();
    button.addEventListener('touchstart', (e) => {
        e.preventDefault(); // suppress compat mouse events + scroll/zoom
        for (const t of e.changedTouches) activeTouches.add(t.identifier);
        active?.();
    }, { passive: false });
    const releaseTouch = (e) => {
        for (const t of e.changedTouches) activeTouches.delete(t.identifier);
        if (activeTouches.size === 0) inActive?.();
    };
    button.addEventListener('touchend', releaseTouch);
    button.addEventListener('touchcancel', releaseTouch);

    // Lost keyup (window blur / tab hidden while held) would leave
    // activeButton latched and the button dead until reload.
    const releaseAll = () => { activeTouches.clear(); inActive?.(); };
    registerLiveButton({ button, key, active, inActive, releaseAll });

    return button;
}

export function addSettingsButton(callbackActive, callbackInActive, texture = 'SettingsButton', col = 13, row = 2) {
    const button = document.createElement('div');
    button.className = 'kb-button';

    button.style.gridRow = row;
    button.style.gridColumn = col;

    const img = document.createElement('img');
    img.className = 'kb-settingsimage';
    img.src = 'assets/' + texture + '.png';
    img.alt = ''; // decorative — the button's aria-label carries the meaning
    img.draggable = false; // press-and-move must not start a native image drag

    button.appendChild(img);
    kbGrid.appendChild(button);

    button.dataset.action = texture;
    // Same button semantics as addButton above. The label comes from the
    // texture name ('SettingsButton' -> 'Settings', 'VoiceButton' ->
    // 'Voice'). The debug button passes no texture, so it inherits the
    // default 'Settings' label — same as its dataset.action already does.
    button.setAttribute('role', 'button');
    button.setAttribute('aria-label', texture.replace(/Button$/, ''));

    // Pressed guard, same as addButton: a second finger (or key +
    // click) on an already-pressed button must not re-fire the
    // callback — Settings would toggle twice and cancel itself,
    // Voice would join twice.
    let pressed = false;
    const active = () => {
        if (pressed) return;
        pressed = true;
        img.src = 'assets/' + texture + 'Press' + '.png';
        callbackActive?.();
    }

    const inActive = () => {
        if (!pressed) return;
        pressed = false;
        img.src = 'assets/' + texture + '.png';
        callbackInActive?.();
    }

    button.addEventListener('mousedown', (e) => {
        active();
    })
    // Release on window mouseup, not just the button: press, drag
    // off, and let go used to leave the pressed image latched.

    // Touch mirrors of the mouse handlers above (same pattern as addButton):
    // preventDefault suppresses the browser's synthesized mouse events, so a
    // tap fires the callback once, with no tap delay or scroll/zoom gesture.
    // Fingers tracked by identifier so lifting one of two fingers
    // doesn't release the press early.
    const activeTouches = new Set();
    button.addEventListener('touchstart', (e) => {
        e.preventDefault();
        for (const t of e.changedTouches) activeTouches.add(t.identifier);
        active();
    }, { passive: false });
    const releaseTouch = (e) => {
        e.preventDefault();
        for (const t of e.changedTouches) activeTouches.delete(t.identifier);
        if (activeTouches.size === 0) inActive();
    };
    button.addEventListener('touchend', releaseTouch, { passive: false });
    button.addEventListener('touchcancel', releaseTouch, { passive: false });

    // Lost mouseup/touchend (window blur / tab hidden while held)
    // would leave the button latched pressed, same as addButton.
    const releaseAll = () => { activeTouches.clear(); inActive(); };
    registerLiveButton({ button, active, inActive, releaseAll });

    return button;
}