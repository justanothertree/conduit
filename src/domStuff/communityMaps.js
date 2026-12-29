// communityMaps.js — shareable player maps: API client, Community
// Maps browser panel, Home entry buttons, finish leaderboard panel.
// Also the Daily Map panel/finish (item 6): same panel shapes, the
// map derived client-side from the UTC date seed (procgen.js),
// best times from /api/daily.
//
// Server contract (Evan's Render server; Supabase behind it, service
// key server-side only — nothing secret ever reaches this client):
//   POST /api/maps {title, author, map, playtestClearTime?} -> 201 {code}
//   GET  /api/maps?sort=new|plays              -> {maps:[{...,mode}]}
//   GET  /api/maps/:code                       -> {code,title,author,map,mode,...}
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
import { activateModal, closeModalById } from './domPanels.js';
import {
    dailyProcSeed, dailyDateKey, msUntilNextDaily,
    formatDailyCountdown, dailyThemeForDateKey,
} from '../things/procgen.js';
import {
    dailyBoardErrorMessage, createErrorDeduper,
} from './dailyBoard.js';
// PB ghost toggle (pbGhost.js is Phaser/GameManager-free, so
// the editor import path stays clean).
import { pbGhostEnabled, setPbGhostEnabled }
    from '../things/pbGhost.js';

export const COMMUNITY_META_KEY = 'conduit-community-map';
// Beat-it-to-publish: editor playtest stores {fingerprint, time}
// here on a clean spawn->finish clear; Publish unlocks only while
// the fingerprint still matches the map being edited.
export const EDITOR_CLEAR_KEY = 'conduit-editor-playtest-clear';

// Map mode from the Tiled custom property (absent = 'adventure';
// 'race' = no enemies/bosses, 'boss' allowed). Mirrors
// readMapMode in server/mapValidation.js; unknown values read as
// adventure here (the server rejects them at publish).
export function mapMode(map) {
    const prop = Array.isArray(map?.properties)
        ? map.properties.find((p) => p?.name === 'mode') : null;
    return prop?.value === 'race' || prop?.value === 'boss'
        ? prop.value : 'adventure';
}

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
    // Mode affects play (race drops enemies), so switching it
    // re-locks publish. Only non-adventure is spelled out, keeping
    // existing adventure fingerprints (and clears) valid.
    const mode = mapMode(map);
    const text = JSON.stringify({
        width: map?.width, height: map?.height, layers,
        ...(mode !== 'adventure' ? { mode } : {}),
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

// A hung connection (dead Render instance, captive-portal wifi)
// otherwise leaves every caller spinning forever — worst on a share
// link, where main.js blocks boot behind fetchMap and the loading
// screen never resolves or errors. 45s is generous enough for a
// Render cold start; past that, fail with a plain message the
// callers already know how to show. Publish is deduped server-side,
// so retrying after a timeout cannot mint a duplicate map.
const API_TIMEOUT_MS = 45000;

async function api(path, options = {}) {
    const controller = typeof AbortController === 'function'
        ? new AbortController() : null;
    const timer = controller
        ? setTimeout(() => controller.abort(), API_TIMEOUT_MS) : null;
    let res;
    let data = null;
    try {
        res = await fetch(apiBase() + path, {
            ...options,
            ...(controller ? { signal: controller.signal } : {}),
            headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        });
        // Timer stays armed while the body parses: a response that
        // sends headers then stalls is the same hang.
        try { data = await res.json(); } catch (e) {
            if (controller?.signal.aborted) throw e;
            /* non-JSON body */
        }
    } catch (e) {
        if (controller?.signal.aborted) {
            throw new Error('The map server took too long to answer. '
                + 'Check your connection and try again.');
        }
        throw new Error('Could not reach the map server. Try again in a bit.');
    } finally {
        if (timer) clearTimeout(timer);
    }
    if (!res.ok) {
        const err = new Error(
            (data && typeof data.error === 'string' && data.error)
            || `Map server error (HTTP ${res.status}).`);
        // Callers that must tell one failure from another (the
        // Daily board's unconfigured 503 vs a generic outage)
        // read these; the message alone is not proof.
        err.status = res.status;
        if (data && typeof data.code === 'string') err.code = data.code;
        throw err;
    }
    // DELETE /api/maps/:code answers a bare 204 (soft-hide, no
    // body) — that IS success. Without this, deleting your own map
    // hid it server-side, then threw "unexpected response" here:
    // the row stayed, the token stayed, and a retry 404'd because
    // the map was already hidden.
    if (res.status === 204) return {};
    // Every other endpoint answers with a JSON object. A 200 that
    // isn't one (captive-portal/proxy HTML, truncated body) would
    // otherwise reach destructuring callers as null and surface as
    // a raw TypeError instead of a message they know how to show.
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('The map server sent an unexpected response. '
            + 'Try again in a bit.');
    }
    return data;
}

// Author delete tokens, saved per code at publish (D1). The token
// is a secret: localStorage only, never rendered or logged.
const MAP_TOKENS_KEY = 'conduit-map-tokens';
// A corrupted store that parses to a non-object (string, number,
// array) must not swallow the next token: assigning a named key to
// it throws or is dropped by JSON.stringify. Start fresh instead.
function readMapTokens() {
    try {
        const all = JSON.parse(localStorage.getItem(MAP_TOKENS_KEY));
        return all && typeof all === 'object' && !Array.isArray(all)
            ? all : {};
    } catch { return {}; }
}
export function mapDeleteToken(code) {
    const token = readMapTokens()[code];
    return typeof token === 'string' ? token : null;
}
function saveMapDeleteToken(code, token) {
    if (!code || !token) return;
    try {
        const all = readMapTokens();
        all[code] = token;
        localStorage.setItem(MAP_TOKENS_KEY, JSON.stringify(all));
    } catch { /* delete just won't be offered */ }
}
export async function deleteMap(code) {
    const token = mapDeleteToken(code);
    if (!token) throw new Error('No delete token for this map in this browser.');
    const res = await api(`/api/maps/${encodeURIComponent(code)}`, {
        method: 'DELETE', headers: { 'X-Delete-Token': token },
    }).catch((e) => { throw e; });
    try {
        const all = readMapTokens();
        delete all[code];
        localStorage.setItem(MAP_TOKENS_KEY, JSON.stringify(all));
    } catch { /* ignore */ }
    return res;
}

export async function publishMap(title, author, map, playtestClearTime) {
    const data = await api('/api/maps', {
        method: 'POST',
        body: JSON.stringify({
            title: String(title).slice(0, TITLE_MAX),
            author: String(author).slice(0, NAME_MAX),
            map,
            ...(Number.isFinite(playtestClearTime)
                ? { playtestClearTime } : {}),
        }),
    });
    saveMapDeleteToken(data?.code, data?.deleteToken);
    return data;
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

// Daily Map board. The map needs no fetch (date seed, procgen.js);
// only the shared best-times board does. daily_times is live on
// Supabase; if a fresh environment has not run the migration the
// server answers 503 daily_board_unavailable and the board
// degrades to local-best-only (dailyBoard.js decides when that
// specific message may show, and dedupes it within a panel).
export function fetchDaily(date) {
    return api(date ? `/api/daily?date=${encodeURIComponent(date)}`
        : '/api/daily');
}

export function submitDailyTime(name, time, date) {
    return api('/api/daily/times', {
        method: 'POST',
        body: JSON.stringify({
            name: String(name).slice(0, NAME_MAX), time, date,
        }),
    });
}

// Local daily bests {YYYY-MM-DD: seconds}, this device only — the
// fallback that keeps a finish meaningful while the shared board
// is unavailable, and the "your best today" line either way.
const DAILY_BEST_KEY = 'conduit-daily-best';

function readDailyBests() {
    try {
        const all = JSON.parse(localStorage.getItem(DAILY_BEST_KEY));
        return all && typeof all === 'object' && !Array.isArray(all)
            ? all : {};
    } catch { return {}; }
}

export function dailyLocalBest(date = dailyDateKey()) {
    const t = Number(readDailyBests()[date]);
    return Number.isFinite(t) && t > 0 ? t : null;
}

// Record a finish; returns {best, isNew}. Keeps the newest 62
// days so the store stays tiny.
export function recordDailyLocalBest(date, time) {
    const t = Math.round(Number(time) * 100) / 100;
    const prev = dailyLocalBest(date);
    if (!Number.isFinite(t) || t <= 0) return { best: prev, isNew: false };
    if (prev !== null && t >= prev) return { best: prev, isNew: false };
    try {
        const all = readDailyBests();
        all[date] = t;
        for (const key of Object.keys(all).sort().slice(0, -62)) {
            delete all[key];
        }
        localStorage.setItem(DAILY_BEST_KEY, JSON.stringify(all));
    } catch { /* storage blocked: best just won't persist */ }
    return { best: t, isNew: true };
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
    // The stash is the only channel to EditorLevel on a share link,
    // so a quota/blocked-storage throw must surface as a plain
    // message, not the browser's raw DOMException text.
    try {
        localStorage.setItem(PLAYMAP_KEY, JSON.stringify(data.map));
        localStorage.setItem(COMMUNITY_META_KEY, JSON.stringify({
            code, title: data.title ?? '', author: data.author ?? '',
        }));
    } catch {
        throw new Error('Could not save this map to browser storage. '
            + 'Free up space or allow site storage, then reload.');
    }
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

// --------------------------------------------------------- Daily Map

export function closeDailyMap(restoreFocus = true) {
    return closeModalById('daily-map', restoreFocus);
}

// Daily Map entry panel: today's date/seed, countdown to the UTC
// rollover, your local best, a big Play button, and the shared
// best-times board. Board fetch failure (migration not run yet,
// server down) degrades to a note — Play never depends on it.
export function openDailyMap(openerOverride) {
    const previousOpener = closeDailyMap(false);
    const root = el('div');
    root.id = 'daily-map';
    const backdrop = el('div', 'cm-backdrop');
    const panel = el('div', 'cm-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Daily Map');
    let closePanel = () => closeDailyMap();
    let countdownTimer = null;

    const head = el('div', 'cm-head');
    head.appendChild(el('span', 'cm-title', 'DAILY MAP'));
    const closeBtn = el('button', 'cm-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.addEventListener('click', () => closePanel());
    head.appendChild(closeBtn);
    panel.appendChild(head);

    const meta = el('div', 'cm-daily-meta');
    const countdown = el('div', 'cm-daily-countdown');
    // Today's seeded theme/mutators (Pillar 4): roster, hazard
    // surge, finish-gate mini-encounter, featured challenge.
    const themeBox = el('div', 'cm-daily-theme');
    const bestLine = el('div', 'cm-daily-best');
    const playBtn = el('button', 'cm-daily-play', "Play today's map");
    playBtn.type = 'button';
    playBtn.addEventListener('click', () => {
        // Seed computed at tap time, so a panel left open across
        // UTC midnight still launches the current day's map.
        navigateWithReload(
            `${window.location.pathname}#proc=${dailyProcSeed()}`);
    });
    // PB ghost toggle: persisted, shared with the Boss Arena
    // menu. Panel-only — no extra in-run HUD on a 360px phone.
    const ghostBtn = el('button', 'cm-daily-ghost');
    ghostBtn.type = 'button';
    const renderGhostBtn = () => {
        const on = pbGhostEnabled();
        ghostBtn.textContent = `👻 PB ghost replay: ${on ? 'ON' : 'OFF'}`
            + ' (visual only)';
        ghostBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    };
    ghostBtn.addEventListener('click', () => {
        setPbGhostEnabled(!pbGhostEnabled());
        renderGhostBtn();
    });
    renderGhostBtn();
    const boardHead = el('div', 'cm-daily-board-head', "Today's best times");
    const boardBox = el('div', 'cm-body');
    const actions = el('div', 'cm-actions');
    const refreshBtn = el('button', 'cm-action', 'Refresh board');
    refreshBtn.type = 'button';
    actions.appendChild(refreshBtn);
    panel.append(meta, countdown, themeBox, bestLine, playBtn,
        ghostBtn, boardHead, boardBox, actions);
    root.append(backdrop, panel);
    document.body.appendChild(root);
    backdrop.addEventListener('click', () => closePanel());
    closePanel = activateModal(root, panel,
        openerOverride || previousOpener,
        () => { if (countdownTimer) clearInterval(countdownTimer); });

    let shownDate = dailyDateKey();
    let requestSeq = 0;

    async function loadBoard() {
        const date = dailyDateKey();
        shownDate = date;
        meta.textContent = `${date} · same map for everyone today`;
        const theme = dailyThemeForDateKey(date);
        themeBox.replaceChildren(...(theme ? theme.lines : [])
            .map((line) => el('div', 'cm-daily-theme-line', line)));
        const best = dailyLocalBest(date);
        bestLine.textContent = best !== null
            ? `Your best today: ${formatTime(best)}`
            : 'No finish yet today — set the pace.';
        const seq = ++requestSeq;
        boardBox.setAttribute('aria-busy', 'true');
        boardBox.replaceChildren(
            el('div', 'cm-note', 'Loading board…'));
        try {
            const data = await fetchDaily(date);
            if (seq !== requestSeq || !root.isConnected) return;
            boardBox.replaceChildren(timesList(data.times));
        } catch (err) {
            if (seq !== requestSeq || !root.isConnected) return;
            const node = el('div', 'cm-note cm-error',
                dailyBoardErrorMessage(err));
            node.setAttribute('role', 'status');
            boardBox.replaceChildren(node);
        } finally {
            boardBox.removeAttribute('aria-busy');
        }
    }
    refreshBtn.addEventListener('click', loadBoard);

    function tick() {
        countdown.textContent = 'New map in '
            + `${formatDailyCountdown(msUntilNextDaily())} (UTC)`;
        // Rolled over while open: new day, new board.
        if (dailyDateKey() !== shownDate) loadBoard();
    }
    loadBoard();
    tick();
    countdownTimer = setInterval(tick, 1000);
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
    const raceOnlyBtn = el('button', 'cm-sort', 'Race only');
    // Daily Map: today's #proc seed (same map for everyone,
    // derived client-side) + countdown + best-times board.
    const dailyBtn = el('button', 'cm-sort', 'Daily Map');
    sortNew.type = sortPlays.type = raceOnlyBtn.type = dailyBtn.type = 'button';
    sortNew.setAttribute('aria-pressed', 'true');
    sortPlays.setAttribute('aria-pressed', 'false');
    raceOnlyBtn.setAttribute('aria-pressed', 'false');
    dailyBtn.addEventListener('click', () => {
        openDailyMap(closePanel(false));
    });
    controls.append(sortNew, sortPlays, raceOnlyBtn, dailyBtn);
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
    let raceOnly = false;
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
    raceOnlyBtn.addEventListener('click', () => {
        raceOnly = !raceOnly;
        raceOnlyBtn.classList.toggle('cm-sort-active', raceOnly);
        raceOnlyBtn.setAttribute('aria-pressed', String(raceOnly));
        load();
    });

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
        // Mode badge (race/boss; adventure is the unmarked default).
        // List rows carry mode; a searched map falls back to its JSON.
        const mode = entry?.mode === 'race' || entry?.mode === 'boss'
            ? entry.mode : mapMode(entry?.map);
        if (mode !== 'adventure') {
            const badge = el('span', '', mode.toUpperCase());
            badge.style.cssText = 'flex:none;font-size:11px;font-weight:800;'
                + 'letter-spacing:1px;color:#66ffee;border:1px solid #66ffee;'
                + 'border-radius:999px;padding:1px 7px;';
            const titleRow = el('span');
            titleRow.style.cssText = 'display:flex;align-items:center;'
                + 'gap:8px;max-width:100%;';
            titleRow.append(titleLine, badge);
            main.append(titleRow, metaLine);
        } else {
            main.append(titleLine, metaLine);
        }
        main.addEventListener('click', async () => {
            main.disabled = true;
            titleLine.textContent = 'Loading…';
            try {
                const data = await fetchMap(entry.code);
                // Panel closed while loading = intent withdrawn;
                // don't yank the player into the map anyway (same
                // isConnected guard load()/search() already use).
                if (!root.isConnected) return;
                playCommunityMap(entry.code, data);
            } catch (err) {
                if (!root.isConnected) return;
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
                if (!root.isConnected) return;
                timesBox.replaceChildren(timesList(times));
            } catch (err) {
                if (!root.isConnected) return;
                timesBox.replaceChildren(note(err.message, true));
            }
        });
        row.append(main, timesBtn);
        if (mapDeleteToken(entry.code)) {
            const delBtn = el('button', 'cm-row-delete', 'Delete');
            delBtn.type = 'button';
            let armed = false;
            let delError = null;
            delBtn.addEventListener('click', async () => {
                if (!armed) {
                    armed = true;
                    delBtn.textContent = 'Remove for everyone?';
                    return;
                }
                delBtn.disabled = true;
                try {
                    await deleteMap(entry.code);
                    if (!root.isConnected) return;
                    row.replaceChildren(note('Map removed.'));
                } catch (err) {
                    if (!root.isConnected) return;
                    delBtn.disabled = false;
                    armed = false;
                    delBtn.textContent = 'Delete';
                    // Replace, never stack: each retry used to append
                    // another error note under the row.
                    delError?.remove();
                    delError = note(err.message, true);
                    row.appendChild(delError);
                }
            });
            row.appendChild(delBtn);
        }
        row.appendChild(timesBox);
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
            // Race filter is client-side over the listed page.
            const shown = raceOnly
                ? (maps ?? []).filter((m) => m?.mode === 'race')
                : (maps ?? []);
            if (!shown.length) {
                body.replaceChildren(note(raceOnly
                    ? 'No race maps yet. Build one in the Editor and Publish it!'
                    : 'No community maps yet. Build one in the Editor and Publish it!'));
                return;
            }
            body.replaceChildren(...shown.map(mapRow));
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
    const dailyBtn = el('button', 'cm-home-btn', 'Daily Map');
    const editorBtn = el('button', 'cm-home-btn', 'Editor');
    const mapsBtn = el('button', 'cm-home-btn', 'Community Maps');
    dailyBtn.type = editorBtn.type = mapsBtn.type = 'button';
    dailyBtn.addEventListener('click', () => openDailyMap());
    editorBtn.addEventListener('click', () => {
        navigateWithReload(`${window.location.pathname}#editor`);
    });
    mapsBtn.addEventListener('click', () => openCommunityMaps());
    wrap.append(dailyBtn, editorBtn, mapsBtn);
    document.body.appendChild(wrap);
    scene.events.once('shutdown', () => wrap.remove());
}

// ------------------------------------------------------ finish panel

// Shown when a timed run finishes (community map or Daily Map):
// your time, name + submit (auto-submits when a name is already
// saved), top-50 board, and Play again / second action / Home
// exits. onSubmit(name, time) and loadBoardTimes() -> times[] are
// the per-board hooks; extraLine is an optional node under the
// time (daily best + countdown), onClose its cleanup.
function showTimedFinishPanel({
    title, time, onPlayAgain, onSubmit, loadBoardTimes,
    extraLine, secondAction, onClose,
}) {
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

    panel.appendChild(el('div', 'cm-finish-map', String(title)));
    panel.appendChild(el('div', 'cm-finish-time', formatTime(time)));
    if (extraLine) panel.appendChild(extraLine);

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
    const secondBtn = el('button', 'cm-action', secondAction.label);
    const homeBtn = el('button', 'cm-action', 'Home');
    againBtn.type = secondBtn.type = homeBtn.type = 'button';
    againBtn.addEventListener('click', () => { closePanel(); onPlayAgain?.(); });
    secondBtn.addEventListener('click', () => secondAction.onClick(closePanel));
    homeBtn.addEventListener('click', () => {
        closePanel(false);
        window.location.href = window.location.pathname;
    });
    actions.append(againBtn, secondBtn, homeBtn);
    panel.appendChild(actions);

    root.append(backdrop, panel);
    document.body.appendChild(root);
    backdrop.addEventListener('click', () => closePanel());
    closePanel = activateModal(root, panel, previousOpener, onClose);

    let submitted = false;
    // Submit + board load race each other; the same failure must
    // not print twice in one panel (the duplicated Daily
    // "not set up yet" note). First surface claims the message.
    const errorDeduper = createErrorDeduper();
    async function refreshBoard() {
        boardBox.setAttribute('aria-busy', 'true');
        try {
            const times = await loadBoardTimes();
            if (root.isConnected) boardBox.replaceChildren(timesList(times));
        } catch (err) {
            if (root.isConnected) {
                const message = dailyBoardErrorMessage(err);
                const node = el('div', 'cm-note cm-error',
                    errorDeduper.claim(message)
                        ? message : 'No board to show yet.');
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
            await onSubmit(name, Math.round(time * 100) / 100);
            status.textContent = 'Time submitted.';
            await refreshBoard();
        } catch (err) {
            submitted = false;
            submitBtn.disabled = false;
            const message = dailyBoardErrorMessage(err);
            status.textContent = errorDeduper.claim(message)
                ? message : 'Not submitted — board unavailable.';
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

// Community-map finish: per-map leaderboard (EditorLevel).
export function showFinishPanel({ code, title, time, onPlayAgain }) {
    showTimedFinishPanel({
        title: title || code,
        time,
        onPlayAgain,
        onSubmit: (name, t) => submitTime(code, name, t),
        loadBoardTimes: async () => (await fetchTimes(code)).times,
        secondAction: {
            label: 'Community Maps',
            // Keep the original opener so closing the browser
            // returns focus there, not to this panel's button.
            onClick: (closePanel) => openCommunityMaps(closePanel(false)),
        },
    });
}

// Daily Map finish: local best is recorded first (it survives a
// missing/unreachable shared board), then the shared board submit
// + today's best times, with the rollover countdown ticking.
export function showDailyFinishPanel({ date, time, onPlayAgain,
    featuredLine }) {
    const { best, isNew } = recordDailyLocalBest(date, time);
    const extraLine = el('div', 'cm-daily-best');
    const renderExtra = () => {
        extraLine.textContent = (isNew
            ? `New personal best today: ${formatTime(best)}`
            : `Your best today: ${formatTime(best)}`)
            + ' · new map in '
            + `${formatDailyCountdown(msUntilNextDaily())} (UTC)`
            + (featuredLine ? ` · ${featuredLine}` : '');
    };
    renderExtra();
    const timer = setInterval(renderExtra, 1000);
    showTimedFinishPanel({
        title: `Daily Map · ${date}`,
        time,
        onPlayAgain,
        extraLine,
        onClose: () => clearInterval(timer),
        onSubmit: (name, t) => submitDailyTime(name, t, date),
        loadBoardTimes: async () => (await fetchDaily(date)).times,
        secondAction: {
            label: 'Daily Map',
            onClick: (closePanel) => openDailyMap(closePanel(false)),
        },
    });
}
