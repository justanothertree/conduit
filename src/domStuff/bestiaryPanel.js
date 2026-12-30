// Bestiary modal (Pillar 5): every enemy/boss silhouette
// (code-drawn SVG, no art assets), its signature counter tip,
// personal kill count, and for bosses the fastest kill + no-hit
// badge. Opened from the Hub button row and the Boss Arena
// menu. A modal like every other DOM panel (domPanels.js):
// game input pauses behind it, Escape closes, Tab traps,
// focus returns to the opener, a full-screen backdrop swallows
// outside taps (the Hub row / Arena button stay unreachable
// beside the card), and the opening scene shutting down closes
// it so it can never strand over the next scene gating input.
// Search + kind filter because the roster is 43 entries; the
// list scrolls internally so a 360px phone never has to scroll
// the page behind it.
import './bestiaryPanel.css';
import GameManager from '../things/GameManager.js';
import { formatTenthsMs } from '../things/timeFormat.js';
import { activateModal, closeModalById } from './domPanels.js';
import { BESTIARY, sanitizeBestiary, masteryFor, masterySummary,
    weaknessFor, MASTERY_EMBLEM } from '../things/bestiary.js';

// Silhouette shapes, 48x48 viewBox, single-path fills. Drawn
// from each enemy's readable outline (duck body, bat wings,
// bell dome, clock dial...) — silhouette first, detail never:
// at 44px on a phone the outline IS the identification.
const ICON_PATHS = {
    duck: 'M8 34c0-6 5-10 11-10l2-8c1-4 8-4 9 1l6 2-6 3c1 8-4 14-12 14H8z M14 34l-4 6h10l-2-6z',
    duckling: 'M14 32c0-5 4-8 8-8l2-6c1-3 6-3 7 1l5 2-5 2c0 6-4 11-10 11h-7z M18 32l-3 5h8l-2-5z',
    bat: 'M24 14l3 4c6-5 13-6 17-4-3 2-4 5-3 9-4-3-8-3-11 0l-2 9h-8l-2-9c-3-3-7-3-11 0 1-4 0-7-3-9 4-2 11-1 17 4z',
    sun: 'M24 4l3 8 8-4-3 8 9 2-7 6 6 7-9-1 1 9-8-5-5 8-2-9-9 3 4-8-9-3 8-5-5-7 9 2z M24 17a7 7 0 1 0 0 14 7 7 0 0 0 0-14z',
    turret: 'M18 40V26l-6-4 4-6 4 3V10h8v9l10-6 3 5-13 8v14z M12 40h24v4H12z',
    'shield-duck': 'M6 30c0-6 5-10 11-10l2-8c1-4 8-4 9 1l5 2-5 3c0 5-2 9-6 12z M34 10l8 3v10c0 8-4 14-8 17-4-3-8-9-8-17V13z',
    bomber: 'M24 12l3 4c6-5 13-6 17-4-3 2-4 5-3 9-4-3-8-3-11 0l-1 5h-10l-1-5c-3-3-7-3-11 0 1-4 0-7-3-9 4-2 11-1 17 4z M20 34h8l-1 8a3 3 0 0 1-6 0z',
    spitter: 'M8 34c0-6 5-10 11-10l2-8c1-4 8-4 9 1l9 3-9 4c1 7-4 12-12 12H8z M38 30a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    splitter: 'M6 36c0-8 7-13 14-13l3-10c1-5 10-5 11 1l7 3-7 4c1 9-6 16-16 16H6z M30 30l8-6 2 8-8 4z M36 38l8-2-2 8-7-2z',
    harrier: 'M24 8l4 6c7-6 14-7 18-5-4 2-5 6-4 10-4-4-9-4-13-1l-5 14-5-14c-4-3-9-3-13 1 1-4 0-8-4-10 4-2 11-1 18 5z',
    aegis: 'M10 16c4-6 10-8 14-6l2 6c5 0 9 3 12 7-4-1-7 0-9 3l-2 10H19l-2-10c-3-3-7-4-11-3 1-3 2-5 4-7z M24 4l10 4v12c0 10-5 17-10 21C19 37 14 30 14 20V8z',
    wisp: 'M24 4c8 0 13 7 13 16v18l-6-5-7 5-7-5-6 5V20c0-9 5-16 13-16z M18 18a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M30 18a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    needler: 'M14 34l6-14-4-8 6 4 4-8 3 9 8-3-4 8 6 6-9 1-2 9-6-7-8 3z M34 8l10-4-3 10z',
    percher: 'M14 8l4 6c2-2 8-2 10 0l4-6 2 10c4 2 7 7 7 13l-6-2c0 6-4 11-11 11S13 35 13 29l-6 2c0-6 3-11 7-13z M18 20h4v4h-4z M26 20h4v4h-4z',
    serpent: 'M24 4c7 3 11 9 11 16l-6 2c4 2 6 6 6 10H13c0-6 4-10 9-12l-5-3c0-6 3-11 7-13z M24 12a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    bellcrab: 'M24 6c8 0 13 7 14 16l6 4-2 6-7-3c-1 3-4 5-7 5h-8c-3 0-6-2-7-5l-7 3-2-6 6-4C11 13 16 6 24 6z M18 30h4v8h-4z M26 30h4v8h-4z',
    strider: 'M24 4a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M22 22h4l8 20h-6l-4-12-4 12h-6l6-14-8 10h-6z',
    spool: 'M14 6h20v6H14z M17 12h14l3 12-3 12H17l-3-12z M14 36h20v6H14z',
    cinder: 'M12 14l-4-8 9 4c2-2 12-2 14 0l9-4-4 8c4 4 6 10 5 16H7c-1-6 1-12 5-16z M24 20a6 6 0 1 0 0 12 6 6 0 0 0 0-12z',
    tick: 'M20 4h8v6h-8z M14 12h20l4 26H10z M24 16l8 14h-5l-5-9-4 9h-5z',
    gloam: 'M4 30c6-10 14-15 20-15s14 5 20 15c-5 2-8 6-9 10l-5-6-6 6-5-6-5 6c-1-4-4-8-10-10z M17 26a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M28 26a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    bombardier: 'M24 6l4 5c7-5 14-6 18-4-3 3-4 6-3 10-4-3-9-3-12 0l-1 6h-12l-1-6c-3-3-8-3-12 0 1-4 0-7-3-10 4-2 11-1 18 4z M17 32h14l-2 10a5 5 0 0 1-10 0z',
    guardian: 'M6 38c0-9 8-15 17-15l3-12c1-6 12-6 13 1l9 4-9 5c1 10-7 18-19 18H6z M16 38l-5 7h13l-3-7z',
    warden: 'M14 42V18l4-10h12l4 10v24h-7V28h-6v14z M10 18h28v6H10z M21 12h6v4h-6z',
    sentinel: 'M24 4l6 10h10l-6 8 8 6-11 2 2 12-9-7-9 7 2-12-11-2 8-6-6-8h10z M24 18a6 6 0 1 0 0 12 6 6 0 0 0 0-12z',
    architect: 'M24 4l5 12 13-3-8 10 10 8-13 1 3 12-10-8-10 8 3-12-13-1 10-8-8-10 13 3z M24 19a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
    choreographer: 'M6 40V22l10-6v24z M20 40V10l10 6v24z M34 40V18l8 4v18z M4 40h40v4H4z',
    ritualist: 'M24 6a14 14 0 1 0 0 28 14 14 0 0 0 0-28z M24 14a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M8 38h6v6H8z M34 38h6v6h-6z M21 40h6v6h-6z',
    duelist: 'M30 4l4 4-16 22-6 2 2-6z M12 34l8-2 2 8-8 2z M34 30l8 10-6 4-8-10z',
    rememberer: 'M24 8a12 12 0 1 0 0 24 12 12 0 0 0 0-24z M8 36a5 5 0 1 0 0 10 5 5 0 0 0 0-10z M36 34a6 6 0 1 0 0 12 6 6 0 0 0 0-12z',
    sniper: 'M24 6a14 14 0 1 0 0 28 14 14 0 0 0 0-28z M24 14a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M22 2h4v10h-4z M22 28h4v12h-4z M2 18h12v4H2z M34 18h12v4H34z',
    flip: 'M14 6l10 10L14 26V16H6V6z M34 42L24 32l10-10v10h8v10z',
    conductor: 'M28 4l4 3L20 24l-4-3z M10 30c4-4 10-4 14 0l6 8H4z M30 26l8-4 4 8-9 3z',
    decoy: 'M16 8c6 0 10 5 10 12S22 32 16 32 6 27 6 20 10 8 16 8z M32 14c6 0 10 5 10 12s-4 12-10 12-10-5-10-12 4-12 10-12z M12 18h3v3h-3z M19 18h3v3h-3z M28 24h3v3h-3z M35 24h3v3h-3z',
    reshuffler: 'M6 38h14v6H6z M14 26h14v6H14z M22 14h14v6H22z M34 4l8 8-8 2z',
    counterweight: 'M22 2h4v14h-4z M24 16l12 14c0 8-5 14-12 14S12 38 12 30z',
    floodwarden: 'M24 8a14 14 0 1 0 0 28 14 14 0 0 0 0-28z M24 16a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M4 40c5-4 10-4 15 0s10 4 15 0 8-3 10-1v6H4z',
    bellwright: 'M24 4h6v6c7 3 11 10 12 20l3 8H3l3-8c1-10 5-17 12-20V4z M18 40h12a6 6 0 0 1-12 0z',
    orrery: 'M24 16a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M4 30c8-12 32-16 40-12-2 10-14 20-28 22C9 41 4 37 4 30z M40 8a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
    loomweaver: 'M8 4h4v40H8z M36 4h4v40h-4z M12 10l24 8-24 8 24 8 M12 38l24-8',
    glasswright: 'M16 6h16l4 10c6 4 8 12 5 20H7C4 28 6 20 12 16z M24 22a7 7 0 1 0 0 14 7 7 0 0 0 0-14z',
    clockwright: 'M24 4a20 20 0 1 0 0 40 20 20 0 0 0 0-40z M22 12h4v12l10 6-2 4-12-7z',
    lamplighter: 'M18 6h12l4 8H14z M16 16h16l3 26H13z M24 22a6 6 0 1 0 0 12 6 6 0 0 0 0-12z',
    clapper: 'M20 4h8v6h-8z M24 10c7 0 12 6 13 16l4 8H7l4-8c1-10 6-16 13-16z M18 38a6 6 0 1 0 12 0 6 6 0 0 0-12 0z',
    mirrorling: 'M24 4c8 0 14 8 14 18S32 40 24 40 10 32 10 22 16 4 24 4z M18 34L32 12l3 2L21 36z M20 42h8v4h-8z',
    latch: 'M14 20v-6a10 10 0 0 1 20 0v6h-6v-6a4 4 0 0 0-8 0v6z M10 20h28v24H10z M24 28a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
    tollkeeper: 'M18 2h12v6H18z M24 8c9 0 15 7 16 20l4 10H4l4-10c1-13 7-20 16-20z M17 40a7 7 0 1 0 14 0 7 7 0 0 0-14 0z',
    mirrorwright: 'M24 2c9 0 16 10 16 22S33 46 24 46 8 36 8 24 15 2 24 2z M15 38L35 10l3 3L18 41z',
    gatewright: 'M6 4h36v6H6z M8 10h6v34H8z M34 10h6v34h-6z M18 10h4v24l-2 6-2-6z M26 10h4v24l-2 6-2-6z',
    checkerking: 'M14 14l4-8 6 6 6-6 4 8z M12 18h24v6H12z M14 28h8v8h-8z M26 28h8v8h-8z M14 40h20v4H14z',
    moonkeeper: 'M32 4a20 20 0 1 0 12 32A16 16 0 0 1 32 4z M36 10l2 5 5 2-5 2-2 5-2-5-5-2 5-2z',
    carouselle: 'M24 4l14 10H10z M22 14h4v26h-4z M10 40h28v4H10z M14 18h4v10h-4z M30 18h4v10h-4z',
    furnaceheart: 'M24 44S8 32 8 20a9 9 0 0 1 16-6 9 9 0 0 1 16 6c0 12-16 24-16 24z M24 34c-4-4-6-7-6-10a6 6 0 0 1 12 0c0 3-2 6-6 10z',
    starweaver: 'M24 4l4 12 12-4-8 10 10 8-13 1 3 12-8-10-8 10 3-12-13-1 10-8-8-10 12 4z',
    examiner: 'M24 8l20 8-20 8L4 16z M14 22v10c0 4 20 4 20 0V22l-10 4z M42 18v12h4V18z',
    kite: 'M24 4l14 16-14 22L10 20z M24 42l-4 4h8z',
    anvil: 'M6 14h36l-8 8H30v8h8v10H10V30h8v-8H10z',
    metronome: 'M24 4l14 40H10z M24 34L34 14l4 2-8 20z',
    prism: 'M24 4l16 24-16 16L8 28z',
    urchin: 'M24 6l3 10 9-6-4 10 11-2-8 8 10 4-11 3 6 9-11-4 1 10-7-8-6 8 1-10-11 4 6-9-11-3 10-4-8-8 11 2-4-10 9 6z',
    cartographer: 'M6 16c8-6 28-6 36 0l-4 6H10z M16 10h16v8H16z M12 28h24v14H12z M24 30v10M18 35h12',
    archivist: 'M12 8h24v8H12z M10 18h28v8H10z M12 28h24v8H12z M14 38h20v6H14z',
    prismarch: 'M24 2l18 26-18 18L6 28z M24 2v44M6 28h36',
    gimbal: 'M24 4a20 20 0 1 0 0 40 20 20 0 0 0 0-40z M24 12a12 12 0 1 0 0 24 12 12 0 0 0 0-24z M21 21h6v6h-6z',
    plumb: 'M22 2h4v14h-4z M12 16h24l-12 30z',
    trestle: 'M24 4l18 40h-8L24 24 14 44H6z M12 30h24v5H12z',
    abacus: 'M8 4h6v40H8z M34 4h6v40h-6z M8 4h32v6H8z M8 38h32v6H8z M16 16a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M26 16a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M21 26a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    harrow: 'M6 8l22 18-4 6L8 16z M4 34h40v6H4z M8 40l4 6 4-6M20 40l4 6 4-6M32 40l4 6 4-6',
    sievewright: 'M24 3a21 21 0 1 0 0 42 21 21 0 0 0 0-42z M14 10h4v28h-4z M30 10h4v28h-4z M10 18h28v4H10z M10 28h28v4H10z',
    anchorwright: 'M21 2h6v8h-6z M8 12h32v6H8z M21 12h6v22h-6z M6 24l8 4-4 10c6 6 22 6 28 0l-4-10 8-4-2 14c-8 10-24 10-32 0z',
    pennant: 'M12 2h5v44h-5z M17 4l26 9-26 9z',
    sluice: 'M6 4h36v8H6z M8 12h8v32H8z M32 12h8v32h-8z M18 24h12v5H18z M18 34h12v5H18z',
    trowel: 'M20 2h8v8h-8z M22 10h4v18h-4z M4 34l20-8 20 8-20 10z',
    kiln: 'M28 2h8v14h-8z M10 44c-4-14 2-26 14-26s18 12 14 26z M18 44c0-7 3-11 6-15 3 4 6 8 6 15z',
    bellows: 'M6 8l26 16L6 40z M32 18h10v12H32z',
    quill: 'M38 4C24 8 12 22 8 40l-2 6 6-2C30 40 42 26 44 8z M10 40C18 28 28 18 38 10l-4 4C26 22 18 30 12 42z',
    cistern: 'M10 10h28v6H10z M13 16h22v28H13z M19 22v16M24 22v16M29 22v16h-3V22z',
    moth: 'M22 18C14 6 4 6 4 16c0 8 10 10 18 6z M26 18c8-12 18-12 18-2 0 8-10 10-18 6z M21 16h6v24h-6z',
    funnel: 'M6 6h36l-14 18v14h-8V24z',
    sickle: 'M36 4C18 8 8 22 10 40l6 2C15 26 24 14 40 10z M30 34l10 8-4 5-10-8z',
    beacon: 'M20 18h8v26h-8z M14 6h20l-4 10H18z M6 14l8 4-8 4z M42 14l-8 4 8 4z',
    cart: 'M6 12h36l-5 22H12z M14 40a5 5 0 1 0 0.1 0z M34 40a5 5 0 1 0 0.1 0z',
    turnstile: 'M8 4h8v40H8z M32 4h8v40h-8z M8 4h32v7H8z M24 18l3 10 10 3-10 3-3 10-3-10-10-3 10-3z',
    combwright: 'M4 6h40v9H4z M8 15h6v26l-3 5-3-5z M20 15h6v16l-3 5-3-5z M32 15h6v26l-3 5-3-5z',
    aureole: 'M24 3a21 21 0 1 0 0 42 21 21 0 0 0 0-42z M24 12a12 12 0 1 1 0 24 12 12 0 0 1 0-24z M21 20h6v8h-6z',
    sundial: 'M24 4l4 10h-8z M8 40l16-24 16 24z M6 44h36v-4H6z',
    tidegate: 'M8 6h6v38H8z M34 6h6v38h-6z M8 6h32v6H8z M14 30c4-5 8-5 10 0 2-5 6-5 10 0v6H14z',
    foundry: 'M18 4h12v10H18z M10 20h28l-4 24H14z M17 32c2-6 12-6 14 0-2 4-12 4-14 0z',
    meridian: 'M8 4h10v40H8z M30 4h10v40H30z M22 4h4v40h-4z',
    greenhouse: 'M24 4l18 16v24H6V20z M24 10v34 M14 16v28 M34 16v28',
    observatory: 'M8 30a16 14 0 0 1 32 0z M6 30h36v14H6z M28 18l12-12 4 4-12 12z',
};

function silhouette(entry, felled) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('width', '48');
    svg.setAttribute('height', '48');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'flex:0 0 48px;display:block';
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICON_PATHS[entry.icon] ?? ICON_PATHS.duck);
    // Unfelled entries read as a dark silhouette; the first kill
    // lights the entry in its own colour.
    path.setAttribute('fill', felled ? entry.color : '#3a3a52');
    svg.appendChild(path);
    return svg;
}

const fmtMs = formatTenthsMs;

export function openBestiary(opener = null, scene = null) {
    closeModalById('bestiary-panel', false);
    const record = sanitizeBestiary(GameManager.flags?.bestiary);
    const felledCount = BESTIARY.filter((e) => (record.kills[e.key] ?? 0) > 0).length;

    // Root carries the panel id (isDomPanelOpen / closeModalById
    // key on it); the dialog card sits inside over the backdrop.
    const root = document.createElement('div');
    root.id = 'bestiary-panel';
    const backdrop = document.createElement('div');
    backdrop.className = 'be-backdrop';
    const panel = document.createElement('div');
    panel.className = 'be-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Bestiary');
    root.append(backdrop, panel);

    const title = document.createElement('div');
    title.textContent = 'BESTIARY';
    title.style.cssText = 'font-size:22px;font-weight:800;text-align:center';
    const mastery = masterySummary(record);
    const sub = document.createElement('div');
    sub.textContent = `${felledCount}/${BESTIARY.length} felled`
        + (record.waveBest ? ` · Wave survival best: wave ${record.waveBest} cleared` : '')
        + ` · Mastery 🥇×${mastery.counts.gold} 🥈×${mastery.counts.silver} 🥉×${mastery.counts.bronze}`
        + (mastery.titles.length
            ? ` · ♛ ${mastery.titles[mastery.titles.length - 1]}` : '')
        + '. Bronze unlocks weakness callouts; 3 Gold unlocks '
        + 'FAR DUO, 6 Gold OVERCLOCKED+ (Arena challenges). '
        + 'Co-op kills credit everyone present; editor-map kills do not count.';
    sub.style.cssText = 'text-align:center;opacity:.85;font-size:13px;margin:4px 0 10px';
    panel.append(title, sub);

    // Search + kind filter (43 entries is a scroll, not a glance).
    const controls = document.createElement('div');
    controls.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px';
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Search name, role, place…';
    search.setAttribute('aria-label', 'Search the bestiary');
    search.style.cssText = [
        'flex:1 1 160px', 'min-height:48px', 'min-width:0',
        'padding:10px 12px', 'box-sizing:border-box',
        // 16px: iOS Safari auto-zooms the page on focus below that.
        'font:600 16px system-ui,sans-serif', 'color:#fff',
        'background:#26263a', 'border:2px solid #55557a',
        'border-radius:10px',
    ].join(';');
    controls.appendChild(search);
    let kindFilter = 'all';
    const filterBtns = [];
    for (const [kind, label] of [['all', 'ALL'], ['enemy', 'ENEMIES'], ['boss', 'BOSSES']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.dataset.kind = kind;
        b.style.cssText = [
            'min-height:48px', 'padding:10px 12px', 'box-sizing:border-box',
            'font:700 14px system-ui,sans-serif', 'color:#fff',
            'background:#26263a', 'border:2px solid #55557a',
            'border-radius:10px', 'cursor:pointer',
            'touch-action:manipulation',
        ].join(';');
        b.addEventListener('click', () => {
            kindFilter = kind;
            paintFilters();
            renderList();
        });
        filterBtns.push(b);
        controls.appendChild(b);
    }
    const paintFilters = () => {
        for (const b of filterBtns) {
            const active = b.dataset.kind === kindFilter;
            b.setAttribute('aria-pressed', active ? 'true' : 'false');
            b.style.background = active ? '#7c2d12' : '#26263a';
            b.style.borderColor = active ? '#ffd76a' : '#55557a';
        }
    };
    panel.appendChild(controls);

    const list = document.createElement('div');
    list.id = 'bestiary-list';
    list.style.cssText = 'overflow-y:auto;min-height:0;padding-right:2px';
    panel.appendChild(list);

    const renderList = () => {
        const q = search.value.trim().toLowerCase();
        list.textContent = '';
        let shown = 0;
        for (const entry of BESTIARY) {
            if (kindFilter !== 'all' && entry.kind !== kindFilter) continue;
            if (q && !`${entry.name} ${entry.role} ${entry.where} ${entry.tip} ${weaknessFor(entry.key) ?? ''}`
                .toLowerCase().includes(q)) continue;
            shown++;
            const kills = record.kills[entry.key] ?? 0;
            const row = document.createElement('div');
            row.dataset.bestiaryKey = entry.key;
            row.style.cssText = [
                'display:flex', 'gap:12px', 'align-items:flex-start',
                'padding:10px 8px', 'border-top:1px solid #33334d',
                kills ? '' : 'opacity:.75',
            ].join(';');
            row.appendChild(silhouette(entry, kills > 0));
            const body = document.createElement('div');
            body.style.cssText = 'min-width:0;flex:1';
            const m = masteryFor(record, entry.key);
            const head = document.createElement('div');
            head.style.cssText = 'font-weight:800;font-size:16px;overflow-wrap:anywhere';
            head.textContent = entry.name
                + (m.tier ? ` ${MASTERY_EMBLEM[m.tier]} ${m.tier.toUpperCase()}` : '');
            const meta = document.createElement('div');
            meta.style.cssText = 'font-size:13px;opacity:.85;margin:2px 0';
            const fastest = entry.kind === 'boss'
                ? fmtMs(record.fastestMs[entry.key]) : null;
            meta.textContent = `${entry.role} · ${entry.where}`
                + ` · Kills: ${kills}`
                + (entry.kind === 'boss'
                    ? ` · Fastest: ${fastest ?? '—'}`
                        + (record.noHit[entry.key] ? ' · ★ NO-HIT' : '')
                    : '');
            const tip = document.createElement('div');
            tip.style.cssText = 'font-size:14px;line-height:1.35';
            tip.textContent = entry.tip;
            // Mastery progress + weakness callout (Bronze+).
            const prog = document.createElement('div');
            prog.className = 'be-mastery';
            prog.style.cssText = 'font-size:13px;opacity:.9;margin-top:2px';
            if (!m.next) {
                prog.textContent = '🥇 Gold mastery complete.';
            } else if (entry.kind === 'enemy') {
                prog.textContent = `Next: ${MASTERY_EMBLEM[m.next.tier]} `
                    + `${m.next.tier} in ${m.next.killsNeeded} more kills.`;
            } else {
                prog.textContent = `Next: ${MASTERY_EMBLEM[m.next.tier]} `
                    + `${m.next.tier}`
                    + (m.next.killsNeeded
                        ? ` — ${m.next.killsNeeded} more kills` : '')
                    + (m.next.fastMs
                        ? `, fastest ≤${Math.round(m.next.fastMs / 1000)}s`
                            + (m.next.fastMet ? ' ✓' : '') : '')
                    + (m.next.noHitNeeded ? ', no-hit clear' : '')
                    + '.';
            }
            const weak = document.createElement('div');
            weak.className = 'be-weakness';
            weak.style.cssText = 'font-size:14px;line-height:1.35;'
                + 'margin-top:2px;color:#67e8f9';
            weak.textContent = m.tier
                ? `Weakness: ${weaknessFor(entry.key)}`
                : 'Weakness: 🔒 Bronze mastery unlocks this callout.';
            body.append(head, meta, tip, prog, weak);
            row.appendChild(body);
            list.appendChild(row);
        }
        if (!shown) {
            const none = document.createElement('div');
            none.textContent = 'Nothing matches that search.';
            none.style.cssText = 'text-align:center;opacity:.85;padding:18px 0';
            list.appendChild(none);
        }
    };
    search.addEventListener('input', renderList);
    paintFilters();
    renderList();

    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'CLOSE';
    close.style.cssText = [
        'display:block', 'width:100%', 'min-height:48px',
        'margin:12px 0 0', 'padding:10px 14px', 'box-sizing:border-box',
        'font:700 16px system-ui,sans-serif', 'color:#fff',
        'background:#26263a', 'border:2px solid #55557a',
        'border-radius:10px', 'cursor:pointer',
        'touch-action:manipulation', 'flex:0 0 auto',
    ].join(';');
    close.addEventListener('click', () => closeModalById('bestiary-panel'));
    panel.appendChild(close);
    backdrop.addEventListener('click',
        () => closeModalById('bestiary-panel'));

    // Scene shutdown closes the panel (loadout-panel pattern):
    // without it, a host-started fight or a scene transition
    // under an open Bestiary strands it over the next scene,
    // where DOM_PANEL_IDS membership gates game input. Normal
    // closes unregister the listener instead of stacking it.
    let shutdownHandler = null;
    if (scene?.events) {
        shutdownHandler = () => {
            shutdownHandler = null;
            closeModalById('bestiary-panel', false);
        };
        scene.events.once('shutdown', shutdownHandler);
    }

    document.body.appendChild(root);
    activateModal(root, panel, opener, () => {
        if (shutdownHandler) {
            scene.events?.off('shutdown', shutdownHandler);
            shutdownHandler = null;
        }
    });
    return root;
}
