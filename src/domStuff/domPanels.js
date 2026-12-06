// domPanels.js — the DOM overlay panels (inventory, shard shop,
// World 3 pick panel) and the one place that enumerates them.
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
    'community-maps', 'community-finish'];

// Is any DOM panel open? `exceptId` ignores one panel — the C key
// opens the inventory, so it must not block on the inventory itself,
// only on the shop / pick panel stacking underneath it.
export function isDomPanelOpen(exceptId) {
    return DOM_PANEL_IDS.some(
        (id) => id !== exceptId && !!document.getElementById(id));
}
