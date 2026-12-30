// draftPanel.js — shared pick-1-of-3 draft modal (Milestone 2).
//
// One card UI for the Wave Survival draft (BossArena) and the
// procgen run-relic draft (ProceduralLevel): 3 cards, 44px+
// targets, phone-first (cards stack on narrow, row on wide),
// dvh-capped panel that scrolls instead of overflowing a
// 360-390px portrait or short landscape viewport. Escape
// semantics belong to the caller (wave host auto-picks the
// first card so the run never strands; procgen auto-picks
// too — a draft point must never soft-lock a run). Number
// keys pick too (1 = first card, …): Tab+Enter already works
// via the modal trap, but a draft is a three-way choice and
// one keypress is the keyboard path players expect.
import { activateModal, closeModalById } from "./domPanels.js";

// showDraftPanel({ id, ariaLabel, title, sub, cards, canPick,
//   onPick, onEscape, footer })
// cards: [{ key, icon, name, desc, foot }]
export function showDraftPanel({ id, ariaLabel, title, sub,
    cards, canPick = true, onPick, onEscape, footer = '' }) {
    closeModalById(id, false);
    document.getElementById(id)?.remove();
    const panel = document.createElement('div');
    panel.id = id;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', ariaLabel);
    panel.style.cssText = [
        'position:fixed',
        // Safe-area aware centring (Milestone A fix 11):
        // shift by half the inset asymmetry (landscape notch
        // on one side) and size inside the safe viewport.
        'left:calc(50% + (env(safe-area-inset-left, 0px)'
            + ' - env(safe-area-inset-right, 0px)) / 2)',
        'top:calc(50% + (env(safe-area-inset-top, 0px)'
            + ' - env(safe-area-inset-bottom, 0px)) / 2)',
        'transform:translate(-50%,-50%)', 'z-index:20',
        'width:min(calc(100vw'
            + ' - env(safe-area-inset-left, 0px)'
            + ' - env(safe-area-inset-right, 0px) - 16px),640px)',
        'max-height:calc(100vh'
            + ' - env(safe-area-inset-top, 0px)'
            + ' - env(safe-area-inset-bottom, 0px) - 16px)',
        'max-height:calc(100dvh'
            + ' - env(safe-area-inset-top, 0px)'
            + ' - env(safe-area-inset-bottom, 0px) - 16px)',
        'overflow-y:auto', 'box-sizing:border-box',
        'padding:16px', 'background:rgba(16,16,28,.96)',
        'border:2px solid #67e8f9', 'border-radius:14px',
        'color:#fff', 'font:600 15px system-ui,sans-serif',
    ].join(';');
    const titleEl = document.createElement('div');
    titleEl.textContent = title;
    titleEl.style.cssText = 'font-size:20px;font-weight:800;'
        + 'text-align:center;margin-bottom:4px';
    const subEl = document.createElement('div');
    subEl.textContent = sub;
    subEl.style.cssText = 'text-align:center;opacity:.85;'
        + 'font-size:13px;margin-bottom:12px';
    panel.append(titleEl, subEl);
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;gap:8px;'
        + 'grid-template-columns:repeat(auto-fit,minmax(150px,1fr))';
    const touchLike = window.matchMedia?.('(pointer: coarse)')?.matches
        || navigator.maxTouchPoints > 0;
    cards.forEach((card, i) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'wave-draft-card';
        el.dataset.perkKey = card.key;
        el.disabled = !canPick;
        if (canPick && i < 9) {
            el.setAttribute('aria-keyshortcuts', String(i + 1));
        }
        el.textContent = `${canPick && i < 9 && !touchLike ? `[${i + 1}] ` : ''}`
            + `${card.icon} ${card.name}\n${card.desc}`
            + (card.foot ? `\n(${card.foot})` : '');
        el.style.cssText = [
            'min-height:110px', 'padding:12px',
            'box-sizing:border-box',
            'font:600 14px system-ui,sans-serif', 'color:#fff',
            'background:#26263a', 'border:2px solid #67e8f9',
            'border-radius:12px', 'cursor:pointer',
            'touch-action:manipulation', 'white-space:pre-line',
            'text-align:left', 'overflow-wrap:anywhere',
            canPick ? '' : 'opacity:.75;cursor:default',
        ].join(';');
        if (canPick) {
            el.addEventListener('click', () => onPick?.(card.key));
        }
        grid.appendChild(el);
    });
    if (canPick) {
        // Listener lives on the panel element, so it dies with
        // the panel on every close path — no document-level
        // handler to leak or to fire behind another modal.
        // Focus stays inside via the modal Tab trap, so
        // keydowns bubble here from the panel or a card.
        panel.addEventListener('keydown', (e) => {
            if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.target.matches?.(
                'input, select, textarea, [contenteditable]')) return;
            const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
            const card = m && cards[Number(m[1]) - 1];
            if (!card) return;
            e.preventDefault();
            onPick?.(card.key);
        });
    }
    panel.appendChild(grid);
    if (footer) {
        const foot = document.createElement('div');
        foot.textContent = footer;
        foot.style.cssText = 'text-align:center;opacity:.85;'
            + 'font-size:13px;margin-top:10px;overflow-wrap:anywhere';
        panel.appendChild(foot);
    }
    document.body.appendChild(panel);
    activateModal(panel, panel, null, () => onEscape?.(),
        { restoreFocusOnEscape: false });
    return panel;
}

export function hideDraftPanel(id) {
    closeModalById(id, false);
    document.getElementById(id)?.remove();
}
