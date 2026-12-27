// domPanels.js — the DOM overlay panels (inventory, shard shop,
// World 3 pick panel, World 6 mod panel) and the one place that
// enumerates them.
//
// While any of these is open, game input pauses: per-frame input
// (playerInput), the touch overlay (TouchControls), the Esc-menu
// toggle (EscMenu), the discrete action keys (F/T/R in Player,
// C in _basegame), chat's Enter (Chat), the key-bar mirrors
// (KeyBinds), and the minimap's M (minimap) all check here instead
// of hand-listing the ids —
// the hand-listed copies drifted (the pick panel was missing from
// two of them, and the discrete keys were never gated at all, so
// T/R could transition the scene and strand a panel over the next
// one). A future panel only needs its id added here.
export const DOM_PANEL_IDS = ['inventory-panel', 'shard-shop', 'world3-pick',
    'world6-mod', 'community-maps', 'community-finish', 'loadout-panel',
    'daily-map', 'boss-arena-menu', 'bestiary-panel',
    'wave-draft-panel', 'proc-draft-panel'];

// Is any DOM panel open? `exceptId` ignores one panel — the C key
// opens the inventory, so it must not block on the inventory itself,
// only on the shop / pick panel stacking underneath it.
export function isDomPanelOpen(exceptId) {
    return DOM_PANEL_IDS.some(
        (id) => id !== exceptId && !!document.getElementById(id));
}

// ------------------------------------------------------------ modals
//
// Every DOM panel above is modal: while one is open, game input
// pauses (isDomPanelOpen) and EscMenu deliberately leaves Escape to
// the panel's own listener. activateModal is the shared lifecycle:
// aria-modal, focus the dialog on open, trap Tab inside it, Escape
// closes, focus returns to whatever opened it, and onClose runs
// exactly once on every exit path (Escape, close button, backdrop,
// scene shutdown) so panel-specific cleanup (e.g. the pick panel's
// invulnerability flag) cannot be skipped. A stack (not one handler
// per panel acting blindly) so only the topmost panel answers a key.
// (Moved here from communityMaps.js, where it was built for the
// browser/finish panels, so inventory / shard shop / pick panel
// share the same behavior instead of hand-rolling Escape only.)

const modalStack = [];

function focusableIn(panel) {
    return [...panel.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), '
        + 'select:not([disabled]), textarea:not([disabled]), '
        + 'a[href], [tabindex]:not([tabindex="-1"])',
    )].filter((el) => !el.hidden && el.getClientRects().length > 0);
}

// Returns close(restoreFocus = true), which also hands back the
// opener element so a panel-to-panel transition (finish -> browser)
// can keep returning focus to the original opener.
// opts.restoreFocusOnEscape (default true): panels that close
// straight into gameplay (Boss Arena menu) pass false — focus
// back on the opener button would eat the next Space/Enter
// (jump) as a button press and reopen the panel.
export function activateModal(root, panel, openerOverride, onClose,
    opts = {}) {
    panel.setAttribute('aria-modal', 'true');
    panel.tabIndex = -1;
    const opener = openerOverride
        || (document.activeElement instanceof HTMLElement
            ? document.activeElement : null);
    const entry = { root, closed: false };
    entry.close = (restoreFocus = true) => {
        if (entry.closed) return opener;
        entry.closed = true;
        document.removeEventListener('keydown', entry.onKeyDown, true);
        const i = modalStack.indexOf(entry);
        if (i >= 0) modalStack.splice(i, 1);
        root.remove();
        onClose?.();
        if (restoreFocus && opener?.isConnected && !root.contains(opener)) {
            opener.focus({ preventScroll: true });
        }
        return opener;
    };
    entry.onKeyDown = (e) => {
        if (modalStack[modalStack.length - 1] !== entry) return;
        if (e.key === 'Escape') {
            if (e.repeat) return;
            // Capture + stopImmediatePropagation: the key must not
            // reach Phaser's keydown-ESC (Settings) or the chat
            // Escape handler behind the panel. Removing the panel
            // first would also un-gate EscMenu's isDomPanelOpen
            // check if the event kept travelling.
            e.preventDefault();
            e.stopImmediatePropagation();
            entry.close(opts.restoreFocusOnEscape !== false);
            return;
        }
        if (e.key !== 'Tab') return;
        const items = focusableIn(panel);
        if (!items.length) {
            e.preventDefault();
            panel.focus({ preventScroll: true });
            return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === panel
            || !panel.contains(active))) {
            e.preventDefault();
            e.stopImmediatePropagation();
            last.focus({ preventScroll: true });
        } else if (!e.shiftKey && (active === last || active === panel
            || !panel.contains(active))) {
            e.preventDefault();
            e.stopImmediatePropagation();
            first.focus({ preventScroll: true });
        }
    };
    modalStack.push(entry);
    document.addEventListener('keydown', entry.onKeyDown, true);
    // Focus the dialog itself, not a control: screen readers announce
    // its label, no button is one Enter away from firing, and on
    // phones no input grabs focus and pops the keyboard.
    panel.focus({ preventScroll: true });
    return entry.close;
}

// Close the modal panel with this root id (running its onClose and
// restoring focus). Returns the opener element, or null if no such
// panel was open. A root with no modal entry (should not happen —
// every panel activates on open) is removed plainly as a backstop.
export function closeModalById(id, restoreFocus = true) {
    const root = document.getElementById(id);
    if (!root) return null;
    const entry = modalStack.find((e) => e.root === root);
    if (entry) return entry.close(restoreFocus);
    root.remove();
    return null;
}
