// communityMaps.js — shareable player maps: API client, Community
// Maps browser panel, Home entry buttons, finish leaderboard panel.
//
// Server contract (Evan's Render server; Supabase behind it, service
// key server-side only — nothing secret ever reaches this client):
//   POST /api/maps {title, author, map, playtestClearTime?} -> 201 {code}
//   GET  /api/maps?sort=new|plays              -> {maps:[...]}
//   GET  /api/maps/:code                       -> {code,title,author,map,...}
//   POST /api/maps/:code/play                  -> {ok:true}
//   POST /api/maps/:code/times {name, time}    -> 201 {ok:true}
//   GET  /api/maps/:code/times                 -> {times:[...]} top 50
//
// Maps are untrusted input end to end: every user string (title,
// author, player name, server error) is rendered with textContent,
// never innerHTML. Length caps mirror the server's (title 60,
// author/name 24).
//
// This module deliberately does not import GameManager/Phaser: the
// editor (#editor, game not booted) imports the publish helper too.

import './communityMaps.css';

export const COMMUNITY_META_KEY = 'conduit-community-map';
// Beat-it-to-publish: editor playtest stores {fingerprint, time}
// here on a clean spawn->finish clear; Publish unlocks only while
// the fingerprint still matches the map being edited.
export const EDITOR_CLEAR_KEY = 'conduit-editor-playtest-clear';

// Canonical fingerprint of the parts of a map that affect play
// (geometry + objects), stable across editor normalize/autosave
// round-trips. Two FNV-1a passes; this gates a UI unlock, it is
// not a security boundary (the server flags unverifiable maps).
export function mapFingerprint(map) {
    const layers = (map?.layers ?? []).map((l) => ({
        name: l.name, type: l.type,
        data: Array.isArray(l.data) ? l.data : undefined,
        objects: Array.isArray(l.objects) ? l.objects.map((o) => ({
            name: o.name, x: o.x, y: o.y, rotation: o.rotation ?? 0,
            width: o.width, height: o.height,
            properties: o.properties, text: o.text,
        })) : undefined,
    }));
    const text = JSON.stringify({
        width: map?.width, height: map?.height, layers,
    });
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    }
    return `${text.length}-${h1.toString(16)}-${h2.toString(16)}`;
}

export function editorPlaytestClear(map) {
    try {
        const clear = JSON.parse(localStorage.getItem(EDITOR_CLEAR_KEY));
        if (clear && clear.fingerprint === mapFingerprint(map)
            && Number.isFinite(clear.time) && clear.time > 0) {
            return clear;
        }
    } catch { /* no clear recorded */ }
    return null;
}
const PLAYMAP_KEY = 'conduit-editor-playmap'; // must match EditorLevel.js
const STASH_FLAG_KEY = 'conduit-community-stashed';
export const TITLE_MAX = 60;
export const NAME_MAX = 24;

// API base: the game server's https origin, derived from the same
// VITE_SERVER_URL the socket uses (wss->https, ws->http).
export function apiBase() {
    const raw = import.meta.env.VITE_SERVER_URL;
    if (raw) {
        try {
            const url = new URL(raw.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:'));
            return url.origin;
        } catch { /* fall through to the default */ }
    }
    return 'https://webconduit-server-w2e3.onrender.com';
}

async function api(path, options = {}) {
    let res;
    try {
        res = await fetch(apiBase() + path, {
            ...options,
            headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        });
    } catch {
        throw new Error('Could not reach the map server. Try again in a bit.');
    }
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON body */ }
    if (!res.ok) {
        throw new Error(
            (data && typeof data.error === 'string' && data.error)
            || `Map server error (HTTP ${res.status}).`);
    }
    return data;
}

export function publishMap(title, author, map, playtestClearTime) {
    return api('/api/maps', {
        method: 'POST',
        body: JSON.stringify({
            title: String(title).slice(0, TITLE_MAX),
            author: String(author).slice(0, NAME_MAX),
            map,
            ...(Number.isFinite(playtestClearTime)
                ? { playtestClearTime } : {}),
        }),
    });
}

export function listMaps(sort = 'new') {
    return api(`/api/maps?sort=${sort === 'plays' ? 'plays' : 'new'}`);
}

export function fetchMap(code) {
    return api(`/api/maps/${encodeURIComponent(code)}`);
}

export function recordPlay(code) {
    return api(`/api/maps/${encodeURIComponent(code)}/play`, { method: 'POST', body: '{}' });
}

export function submitTime(code, name, time) {
    return api(`/api/maps/${encodeURIComponent(code)}/times`, {
        method: 'POST',
        body: JSON.stringify({ name: String(name).slice(0, NAME_MAX), time }),
    });
}

export function fetchTimes(code) {
    return api(`/api/maps/${encodeURIComponent(code)}/times`);
}

export function shareLink(code) {
    return `${window.location.origin}${window.location.pathname}#map=${code}`;
}

// Navigate to a route main.js only reads at page load (#editor,
// #map=CODE). Assigning location.href when only the hash changes is
// a same-document navigation — no reload, main.js never re-runs,
// and the button looks dead (Home's Editor button from the bare
// pathname; picking another map from the finish panel, where the
// URL is already ?scene=EditorLevel#map=OLD). Force the reload in
// that case; a target that also changes path/query reloads on its
// own.
export function navigateWithReload(target) {
    const url = new URL(target, window.location.href);
    const here = window.location;
    if (url.origin === here.origin && url.pathname === here.pathname
        && url.search === here.search) {
        if (url.hash !== here.hash) here.hash = url.hash;
        here.reload();
        return;
    }
    here.href = url.href;
}

// Player name from the save file, without importing GameManager
// (the editor page has no game booted). '' when unset/unreadable.
export function savedPlayerName() {
    try {
        const save = JSON.parse(localStorage.getItem('webConduitSave'));
        const name = save?.name?.text;
        return typeof name === 'string' ? name.slice(0, NAME_MAX) : '';
    } catch {
        return '';
    }
}

// Stash a fetched map for EditorLevel and navigate to its share
// route. The session flag lets main.js skip re-fetching the map we
// just downloaded; a later reload of #map=CODE fetches fresh.
export function playCommunityMap(code, data) {
    try {
        localStorage.setItem(PLAYMAP_KEY, JSON.stringify(data.map));
        localStorage.setItem(COMMUNITY_META_KEY, JSON.stringify({
            code, title: data.title ?? '', author: data.author ?? '',
        }));
        sessionStorage.setItem(STASH_FLAG_KEY, code);
    } catch {
        // Storage full/blocked: still navigate — main.js will fetch.
    }
    navigateWithReload(
        `${window.location.pathname}?scene=EditorLevel#map=${encodeURIComponent(code)}`);
}

// Consume the just-stashed flag (main.js): true when the playmap
// stash already holds this code's map from playCommunityMap.
export function consumeStashFlag(code) {
    try {
        const flag = sessionStorage.getItem(STASH_FLAG_KEY);
        sessionStorage.removeItem(STASH_FLAG_KEY);
        return flag === code;
    } catch {
        return false;
    }
}

export function stashFetchedMap(code, data) {
    localStorage.setItem(PLAYMAP_KEY, JSON.stringify(data.map));
    localStorage.setItem(COMMUNITY_META_KEY, JSON.stringify({
        code, title: data.title ?? '', author: data.author ?? '',
    }));
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function formatDate(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

export function formatTime(seconds) {
    const t = Number(seconds);
    if (!Number.isFinite(t)) return '--';
    if (t < 60) return `${t.toFixed(2)}s`;
    const m = Math.floor(t / 60);
    return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`;
}

// Leaderboard list (top 50) as DOM. Shared by the browser rows and
// the finish panel. All names via textContent.
function timesList(times) {
    const list = el('ol', 'cm-times');
    if (!times?.length) {
        list.appendChild(el('li', 'cm-times-empty', 'No times yet — be the first.'));
        return list;
    }
    times.slice(0, 50).forEach((entry, i) => {
        const row = el('li', 'cm-time-row');
        row.append(
            el('span', 'cm-time-rank', `${i + 1}.`),
            el('span', 'cm-time-name', String(entry?.name ?? '')),
            el('span', 'cm-time-value', formatTime(entry?.time)),
        );
        list.appendChild(row);
    });
    return list;
}

// ------------------------------------------------------------ modals
//
// The browser and finish panels are modal: while one is open, game
// input pauses (domPanels.js) and EscMenu deliberately leaves Escape
// to the panel's own listener. That listener used to not exist, so
// Escape did nothing, focus stayed behind the panel, and Tab walked
// the page underneath. activateModal is the shared lifecycle: focus
// the dialog on open, trap Tab inside it, Escape closes, and focus
// returns to whatever opened it. A stack (not one handler per panel
// acting blindly) so only the topmost panel answers a key.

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
function activateModal(root, panel, openerOverride) {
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
            entry.close();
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

function closeModalById(id, restoreFocus = true) {
    const root = document.getElementById(id);
    if (!root) return null;
    const entry = modalStack.find((e) => e.root === root);
    if (entry) return entry.close(restoreFocus);
    root.remove();
    return null;
}

// ------------------------------------------------------------ browser

export function closeCommunityMaps(restoreFocus = true) {
    return closeModalById('community-maps', restoreFocus);
}

export function openCommunityMaps(openerOverride) {
    const previousOpener = closeCommunityMaps(false);
    const root = el('div');
    root.id = 'community-maps';
    const backdrop = el('div', 'cm-backdrop');
    const panel = el('div', 'cm-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Community Maps');
    let closePanel = () => closeCommunityMaps();

    const head = el('div', 'cm-head');
    head.appendChild(el('span', 'cm-title', 'COMMUNITY MAPS'));
    const closeBtn = el('button', 'cm-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.addEventListener('click', () => closePanel());
    head.appendChild(closeBtn);
    panel.appendChild(head);

    // Sort toggle + search by code.
    const controls = el('div', 'cm-controls');
    const sortNew = el('button', 'cm-sort cm-sort-active', 'Newest');
    const sortPlays = el('button', 'cm-sort', 'Most played');
    sortNew.type = sortPlays.type = 'button';
    sortNew.setAttribute('aria-pressed', 'true');
    sortPlays.setAttribute('aria-pressed', 'false');
    controls.append(sortNew, sortPlays);
    panel.appendChild(controls);

    const searchRow = el('div', 'cm-search');
    const searchInput = el('input', 'cm-search-input');
    searchInput.type = 'text';
    searchInput.placeholder = 'Map code';
    searchInput.maxLength = 12;
    searchInput.autocapitalize = 'characters';
    searchInput.setAttribute('aria-label', 'Search by map code');
    const searchBtn = el('button', 'cm-search-btn', 'Find');
    searchBtn.type = 'button';
    searchRow.append(searchInput, searchBtn);
    panel.appendChild(searchRow);

    const body = el('div', 'cm-body');
    panel.appendChild(body);
    root.append(backdrop, panel);
    document.body.appendChild(root);
    backdrop.addEventListener('click', () => closePanel());
    closePanel = activateModal(root, panel, openerOverride || previousOpener);

    let sort = 'new';
    let requestSeq = 0;
    let rowSeq = 0;

    function setSort(next) {
        sort = next;
        sortNew.classList.toggle('cm-sort-active', sort === 'new');
        sortPlays.classList.toggle('cm-sort-active', sort === 'plays');
        sortNew.setAttribute('aria-pressed', String(sort === 'new'));
        sortPlays.setAttribute('aria-pressed', String(sort === 'plays'));
        load();
    }
    sortNew.addEventListener('click', () => setSort('new'));
    sortPlays.addEventListener('click', () => setSort('plays'));

    // Loading / empty / error notes announce themselves; the map
    // rows themselves stay out of the live region.
    function note(message, isError = false) {
        const node = el('div', isError ? 'cm-note cm-error' : 'cm-note', message);
        node.setAttribute('role', 'status');
        return node;
    }

    function mapRow(entry) {
        const row = el('div', 'cm-row');
        const main = el('button', 'cm-row-main');
        main.type = 'button';
        const titleLine = el('span', 'cm-row-title', String(entry?.title ?? 'Untitled'));
        const metaLine = el('span', 'cm-row-meta',
            `by ${String(entry?.author ?? '?')} · ${Number(entry?.plays) || 0} plays`
            + ` · ${formatDate(entry?.created_at)} · ${String(entry?.code ?? '')}`);
        main.append(titleLine, metaLine);
        main.addEventListener('click', async () => {
            main.disabled = true;
            titleLine.textContent = 'Loading…';
            try {
                const data = await fetchMap(entry.code);
                playCommunityMap(entry.code, data);
            } catch (err) {
                main.disabled = false;
                titleLine.textContent = String(entry?.title ?? 'Untitled');
                showError(err.message);
            }
        });
        const timesBtn = el('button', 'cm-row-times', 'Times');
        timesBtn.type = 'button';
        const timesBox = el('div', 'cm-row-times-box');
        timesBox.id = `cm-times-${++rowSeq}`;
        timesBox.hidden = true;
        timesBtn.setAttribute('aria-expanded', 'false');
        timesBtn.setAttribute('aria-controls', timesBox.id);
        timesBtn.addEventListener('click', async () => {
            if (!timesBox.hidden) {
                timesBox.hidden = true;
                timesBtn.setAttribute('aria-expanded', 'false');
                return;
            }
            timesBox.hidden = false;
            timesBtn.setAttribute('aria-expanded', 'true');
            timesBox.replaceChildren(note('Loading times…'));
            try {
                const { times } = await fetchTimes(entry.code);
                timesBox.replaceChildren(timesList(times));
            } catch (err) {
                timesBox.replaceChildren(note(err.message, true));
            }
        });
        row.append(main, timesBtn, timesBox);
        return row;
    }

    function showError(message) {
        body.removeAttribute('aria-busy');
        body.replaceChildren(note(message, true));
    }

    async function load() {
        const seq = ++requestSeq;
        body.setAttribute('aria-busy', 'true');
        body.replaceChildren(note('Loading maps…'));
        try {
            const { maps } = await listMaps(sort);
            if (seq !== requestSeq || !root.isConnected) return;
            body.removeAttribute('aria-busy');
            if (!maps?.length) {
                body.replaceChildren(note(
                    'No community maps yet. Build one in the Editor and Publish it!'));
                return;
            }
            body.replaceChildren(...maps.map(mapRow));
        } catch (err) {
            if (seq !== requestSeq || !root.isConnected) return;
            showError(err.message);
        }
    }

    async function search() {
        const code = searchInput.value.trim().toUpperCase();
        if (!code) return;
        const seq = ++requestSeq;
        body.setAttribute('aria-busy', 'true');
        body.replaceChildren(note(`Looking up ${code}…`));
        try {
            const data = await fetchMap(code);
            if (seq !== requestSeq || !root.isConnected) return;
            body.removeAttribute('aria-busy');
            body.replaceChildren(mapRow(data));
        } catch (err) {
            if (seq !== requestSeq || !root.isConnected) return;
            showError(err.message);
        }
    }
    searchBtn.addEventListener('click', search);
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') search();
    });

    load();
}

// ------------------------------------------------------- Home buttons

// Editor / Community Maps entry points over Home. DOM (not Phaser)
// so they are 44px+ tappable on phones; removed on Home shutdown so
// they never float over a level.
export function installHomeMapButtons(scene) {
    document.getElementById('home-map-buttons')?.remove();
    const wrap = el('div');
    wrap.id = 'home-map-buttons';
    const editorBtn = el('button', 'cm-home-btn', 'Editor');
    const mapsBtn = el('button', 'cm-home-btn', 'Community Maps');
    editorBtn.type = mapsBtn.type = 'button';
    editorBtn.addEventListener('click', () => {
        navigateWithReload(`${window.location.pathname}#editor`);
    });
    mapsBtn.addEventListener('click', () => openCommunityMaps());
    wrap.append(editorBtn, mapsBtn);
    document.body.appendChild(wrap);
    scene.events.once('shutdown', () => wrap.remove());
}

// ------------------------------------------------------ finish panel

// Shown when a community run finishes: your time, name + submit
// (auto-submits when a name is already saved), top-50 board, and
// Play again / Community Maps / Home exits.
export function showFinishPanel({ code, title, time, onPlayAgain }) {
    const previousOpener = closeModalById('community-finish', false);
    const root = el('div');
    root.id = 'community-finish';
    const backdrop = el('div', 'cm-backdrop');
    const panel = el('div', 'cm-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Map finished');
    let closePanel = () => closeModalById('community-finish');

    const head = el('div', 'cm-head');
    head.appendChild(el('span', 'cm-title', 'FINISH!'));
    const closeBtn = el('button', 'cm-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.addEventListener('click', () => closePanel());
    head.appendChild(closeBtn);
    panel.appendChild(head);

    panel.appendChild(el('div', 'cm-finish-map', String(title || code)));
    panel.appendChild(el('div', 'cm-finish-time', formatTime(time)));

    const nameRow = el('div', 'cm-search');
    const nameInput = el('input', 'cm-search-input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Your name';
    nameInput.maxLength = NAME_MAX;
    nameInput.value = savedPlayerName();
    nameInput.setAttribute('aria-label', 'Your name for the leaderboard');
    const submitBtn = el('button', 'cm-search-btn', 'Submit time');
    submitBtn.type = 'button';
    nameRow.append(nameInput, submitBtn);
    panel.appendChild(nameRow);

    const status = el('div', 'cm-note');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('aria-atomic', 'true');
    panel.appendChild(status);
    const boardBox = el('div', 'cm-body');
    panel.appendChild(boardBox);

    const actions = el('div', 'cm-actions');
    const againBtn = el('button', 'cm-action', 'Play again');
    const mapsBtn = el('button', 'cm-action', 'Community Maps');
    const homeBtn = el('button', 'cm-action', 'Home');
    againBtn.type = mapsBtn.type = homeBtn.type = 'button';
    againBtn.addEventListener('click', () => { closePanel(); onPlayAgain?.(); });
    mapsBtn.addEventListener('click', () => {
        // Keep the original opener so closing the browser returns
        // focus there, not to this panel's removed button.
        openCommunityMaps(closePanel(false));
    });
    homeBtn.addEventListener('click', () => {
        closePanel(false);
        window.location.href = window.location.pathname;
    });
    actions.append(againBtn, mapsBtn, homeBtn);
    panel.appendChild(actions);

    root.append(backdrop, panel);
    document.body.appendChild(root);
    backdrop.addEventListener('click', () => closePanel());
    closePanel = activateModal(root, panel, previousOpener);

    let submitted = false;
    async function refreshBoard() {
        boardBox.setAttribute('aria-busy', 'true');
        try {
            const { times } = await fetchTimes(code);
            if (root.isConnected) boardBox.replaceChildren(timesList(times));
        } catch (err) {
            if (root.isConnected) {
                const node = el('div', 'cm-note cm-error', err.message);
                node.setAttribute('role', 'status');
                boardBox.replaceChildren(node);
            }
        } finally {
            boardBox.removeAttribute('aria-busy');
        }
    }
    async function submit() {
        if (submitted) return;
        const name = nameInput.value.trim().slice(0, NAME_MAX);
        if (!name) {
            status.textContent = 'Enter a name to submit your time.';
            status.classList.add('cm-error');
            return;
        }
        submitted = true;
        submitBtn.disabled = true;
        status.classList.remove('cm-error');
        status.textContent = 'Submitting…';
        try {
            await submitTime(code, name, Math.round(time * 100) / 100);
            status.textContent = 'Time submitted.';
            await refreshBoard();
        } catch (err) {
            submitted = false;
            submitBtn.disabled = false;
            status.textContent = err.message;
            status.classList.add('cm-error');
        }
    }
    submitBtn.addEventListener('click', submit);
    nameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            submit();
        }
    });
    refreshBoard();
    // A saved name submits straight away; no name waits for the
    // player to type one (the prompt-if-unset case).
    if (nameInput.value.trim()) submit();
}
