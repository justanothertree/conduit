// Maker's-playground tools for the level editor (Pillar 3):
// region copy/paste/flip, modular room stamps, the starter
// blueprint, the design overlay (jump reach / blind drops /
// enemy aggro+LOS), ghost-run analysis, and the clearance
// overlay computation. Pure JS, no DOM, no Phaser: every
// function takes plain Tiled map JSON, so tools/test_editor.mjs
// drives them in node and editor.js only wires UI + undo
// snapshots around them. Nothing here touches movement/physics
// (the jump constants below are read-only observations of the
// shipped jump, used only to draw indicators), and nothing here
// publishes anything: stamps/blueprint/paste are local editing
// aids, publishing still requires a beat-it playtest clear.

import { generateProcMap } from '../things/procgen.js';

export const EDITOR_TILE = 32;
const TILE_LAYERS = ['layer1', 'walls', 'layer2', 'walls2'];
const STONE_GID = 157;
const LAVA_GID = 329;

// Directional objects store aim in Tiled `rotation`; the arrow
// direction (screen degrees, 0 = right, clockwise) is rotation +
// offset. Mirror of DIRECTIONAL in editor.js (duplicated so this
// module stays importable without the DOM editor).
const DIR_OFFSET = { spawnBooster: -90, spawnLaser: 0, spawnPortal: -90 };

const clone = (v) => JSON.parse(JSON.stringify(v));
const layerOf = (map, name) => map.layers.find((l) => l.name === name);
const objectsOf = (map) => layerOf(map, 'objects')?.objects ?? [];
const propOf = (o, n) => (o.properties || []).find((p) => p.name === n);
const setProp = (o, n, type, value) => {
    o.properties = (o.properties || []).filter((p) => p.name !== n);
    o.properties.push({ name: n, type, value });
};

// ---------- clearance overlay (moved from editor.js) ----------

// Returns a Map of "x,y" -> 'headroom' | 'step' | 'shaft'.
// Body 40.25x87.5px: headroom rule needs 87.5 + 32 = 119.5px clear
// above a surface = 4 empty tiles. Stair rise rule: <= 2 tiles, so a
// neighbouring surface 3-5 tiles higher is a broken step (higher than
// that is a cliff/wall, not a step). A 1-tile-wide slot is narrower
// than the 40.25px body — the player physically doesn't fit.
export function computeClearance(map) {
    const { width: w, height: h } = map;
    const data = (name) => map.layers.find((l) => l.name === name)?.data ?? [];
    const walls = data('walls');
    const walls2 = data('walls2');
    const solid = (x, y) => {
        if (y >= h) return true;           // world floor
        if (x < 0 || x >= w) return true;  // world walls
        if (y < 0) return false;           // open sky
        const i = y * w + x;
        return !!(walls[i] || walls2[i]);
    };
    const isSurface = (x, y) =>
        x >= 0 && x < w && y >= 0 && y < h
        && !!walls[y * w + x] && !solid(x, y - 1);

    const flags = new Map();
    for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
            if (!isSurface(x, y)) continue;
            let clear = 0;
            while (clear < 4 && !solid(x, y - 1 - clear)) clear++;
            if (clear < 4) flags.set(`${x},${y}`, 'headroom');
            if (solid(x - 1, y - 1) && solid(x + 1, y - 1)
                && solid(x - 1, y - 2) && solid(x + 1, y - 2)) {
                flags.set(`${x},${y}`, 'shaft');
            }
            for (const nx of [x - 1, x + 1]) {
                for (let rise = 3; rise <= 5; rise++) {
                    let open = true;
                    for (let dy = 1; dy <= rise; dy++) {
                        if (solid(x, y - dy)) { open = false; break; }
                    }
                    if (open && isSurface(nx, y - rise)) {
                        const key = `${nx},${y - rise}`;
                        if (!flags.has(key)) flags.set(key, 'step');
                    }
                }
            }
        }
    }
    return flags;
}

// ---------- region copy / paste / flip ----------

// Normalise a drag rect (any corner order, may exceed the map)
// to an in-bounds {x, y, w, h} tile rect, or null if empty.
export function normalizeRect(map, rect) {
    if (!rect) return null;
    const x0 = Math.max(0, Math.min(rect.x0, rect.x1));
    const y0 = Math.max(0, Math.min(rect.y0, rect.y1));
    const x1 = Math.min(map.width - 1, Math.max(rect.x0, rect.x1));
    const y1 = Math.min(map.height - 1, Math.max(rect.y0, rect.y1));
    if (x1 < x0 || y1 < y0) return null;
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Snapshot a tile rect as a clipboard: every tile layer's cells
// (zeros included — paste overwrites the whole rect, so what you
// copied is exactly what lands) plus deep-cloned objects whose
// centre falls inside, positions relative to the rect origin.
export function extractRegion(map, rect) {
    const r = normalizeRect(map, rect);
    if (!r) return null;
    const layers = {};
    for (const name of TILE_LAYERS) {
        const data = layerOf(map, name)?.data ?? [];
        const cells = new Array(r.w * r.h).fill(0);
        for (let y = 0; y < r.h; y++) {
            for (let x = 0; x < r.w; x++) {
                cells[y * r.w + x] = data[(r.y + y) * map.width + r.x + x] >>> 0; // unsigned: flip flags
            }
        }
        layers[name] = cells;
    }
    const objects = objectsOf(map)
        .filter((o) => o.x >= r.x * EDITOR_TILE
            && o.x < (r.x + r.w) * EDITOR_TILE
            && o.y >= r.y * EDITOR_TILE
            && o.y < (r.y + r.h) * EDITOR_TILE)
        .map((o) => {
            const c = clone(o);
            c.x -= r.x * EDITOR_TILE;
            c.y -= r.y * EDITOR_TILE;
            return c;
        });
    return { w: r.w, h: r.h, layers, objects };
}

// Mirror one object's aim/travel for a flip. Directional aim is
// mirrored as a screen angle; a moving platform's travel vector
// flips its matching component. Links/ids are untouched here —
// a flip in place keeps the same objects, so their wiring must
// keep pointing at each other.
function flipObjectAim(obj, axis) {
    if (obj.name in DIR_OFFSET) {
        const arrow = (obj.rotation || 0) + DIR_OFFSET[obj.name];
        const mirrored = axis === 'h' ? 180 - arrow : -arrow;
        let rot = ((mirrored - DIR_OFFSET[obj.name]) % 360 + 360) % 360;
        if (rot > 180) rot -= 360;
        obj.rotation = rot;
    }
    if (obj.name === 'spawnMovingPlatform') {
        const key = axis === 'h' ? 'dx' : 'dy';
        const p = propOf(obj, key);
        if (p && Number.isFinite(p.value)) p.value = -p.value;
    }
}

// Flip a clipboard in hand (before pasting). Tile flip flags
// toggle so decor art mirrors too; object centres mirror inside
// the clipboard bounds.
export function flipClipboard(clip, axis) {
    if (!clip) return clip;
    const flag = axis === 'h' ? 0x80000000 : 0x40000000;
    for (const name of TILE_LAYERS) {
        const src = clip.layers[name];
        const out = new Array(clip.w * clip.h).fill(0);
        for (let y = 0; y < clip.h; y++) {
            for (let x = 0; x < clip.w; x++) {
                const sx = axis === 'h' ? clip.w - 1 - x : x;
                const sy = axis === 'v' ? clip.h - 1 - y : y;
                const gid = src[sy * clip.w + sx] >>> 0;
                out[y * clip.w + x] = gid ? ((gid ^ flag) >>> 0) : 0;
            }
        }
        clip.layers[name] = out;
    }
    for (const o of clip.objects) {
        if (axis === 'h') o.x = clip.w * EDITOR_TILE - o.x;
        else o.y = clip.h * EDITOR_TILE - o.y;
        flipObjectAim(o, axis);
    }
    return clip;
}

// Flip a region of the map in place (tiles + objects). Objects
// whose centre is inside move; objects outside are untouched
// even if they overlap the edge — centre-in is the same rule
// copy uses, so flip/copy/paste agree on what "in" means.
export function flipRegion(map, rect, axis) {
    const r = normalizeRect(map, rect);
    if (!r) return false;
    const clip = extractRegion(map, rect);
    flipClipboard(clip, axis);
    for (const name of TILE_LAYERS) {
        const data = layerOf(map, name).data;
        for (let y = 0; y < r.h; y++) {
            for (let x = 0; x < r.w; x++) {
                data[(r.y + y) * map.width + r.x + x] =
                    clip.layers[name][y * r.w + x];
            }
        }
    }
    const objs = objectsOf(map);
    const inside = new Set(objs.filter((o) =>
        o.x >= r.x * EDITOR_TILE && o.x < (r.x + r.w) * EDITOR_TILE
        && o.y >= r.y * EDITOR_TILE && o.y < (r.y + r.h) * EDITOR_TILE));
    // extractRegion cloned in map order, so zip by position.
    const moved = [...inside];
    clip.objects.forEach((c, i) => {
        const o = moved[i];
        if (!o) return;
        o.x = c.x + r.x * EDITOR_TILE;
        o.y = c.y + r.y * EDITOR_TILE;
        o.rotation = c.rotation;
        if (c.properties) o.properties = c.properties;
    });
    return true;
}

// Insert cloned objects into the map with wiring made sane:
// fresh object ids; link/key ids remapped as a group (a pasted
// switch+door pair links to itself, never to the originals, and
// never collides with an existing link); portal index/otherPortal
// pairs reallocated consecutively (an unpaired portal reserves
// its pair slot, matching palette placement); checkpoint indices
// continue after the current max; shard ids get fresh custom-N;
// a pasted spawn/finish replaces the existing one (same rule as
// placing from the palette). In race mode enemy/boss objects are
// stripped and counted instead of landing illegally.
// objs: clones with absolute px positions already set.
function insertObjects(map, objs, { race = false, enemyNames = new Set() } = {}) {
    const existing = objectsOf(map);
    let stripped = 0;
    let movedSingleton = 0;
    const incoming = [];
    for (const o of objs) {
        if (race && enemyNames.has(o.name)) { stripped++; continue; }
        incoming.push(o);
    }
    for (const name of ['spawnPlayer', 'spawnFinishLine']) {
        const inc = incoming.filter((o) => o.name === name);
        if (!inc.length) continue;
        // Keep only the first incoming singleton; drop the old
        // one(s) so the map never grows a second spawn/finish.
        for (let i = existing.length - 1; i >= 0; i--) {
            if (existing[i].name === name) {
                existing.splice(i, 1);
                movedSingleton++;
            }
        }
        for (const extra of inc.slice(1)) {
            incoming.splice(incoming.indexOf(extra), 1);
            stripped++;
        }
    }

    const usedLinks = new Set(existing.flatMap((o) =>
        (o.properties || [])
            .filter((p) => p.name === 'link' || p.name === 'key')
            .map((p) => String(p.value))));
    const linkMap = new Map();
    const freshLink = (base) => {
        const clean = String(base).replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 24)
            || 'link';
        let candidate = clean;
        let n = 2;
        while (usedLinks.has(candidate)) candidate = `${clean}-${n++}`;
        usedLinks.add(candidate);
        return candidate;
    };
    for (const o of incoming) {
        for (const key of ['link', 'key']) {
            const p = propOf(o, key);
            if (!p || !p.value) continue;
            const old = String(p.value);
            if (!linkMap.has(old)) linkMap.set(old, freshLink(old));
            p.value = linkMap.get(old);
        }
    }

    const portals = incoming.filter((o) => o.name === 'spawnPortal');
    if (portals.length) {
        let next = Math.max(0, ...existing
            .filter((o) => o.name === 'spawnPortal')
            .map((o) => Number(propOf(o, 'index')?.value) || 0)) + 1;
        if (next % 2 === 0) next++; // pairs start on odd indices
        const assigned = new Map(); // old index -> new index
        for (const o of portals) {
            const oldIndex = Number(propOf(o, 'index')?.value) || 0;
            if (oldIndex && assigned.has(oldIndex)) continue;
            const partner = portals.find((q) => q !== o
                && (Number(propOf(q, 'index')?.value) || 0)
                    === (Number(propOf(o, 'otherPortal')?.value) || -1)
                && (Number(propOf(q, 'otherPortal')?.value) || 0) === oldIndex);
            assigned.set(oldIndex, next);
            if (partner) {
                assigned.set(Number(propOf(partner, 'index')?.value) || 0,
                    next + 1);
            }
            next += 2;
        }
        for (const o of portals) {
            const oldIndex = Number(propOf(o, 'index')?.value) || 0;
            const oldOther = Number(propOf(o, 'otherPortal')?.value) || 0;
            const mine = assigned.get(oldIndex);
            setProp(o, 'index', 'int', mine);
            setProp(o, 'otherPortal', 'int',
                assigned.get(oldOther) ?? (mine % 2 === 1 ? mine + 1 : mine - 1));
        }
    }

    let nextCheckpoint = Math.max(-1, ...existing
        .filter((o) => o.name === 'spawnCheckpoint')
        .map((o) => Number(propOf(o, 'index')?.value) || 0)) + 1;
    const usedShardIds = new Set(existing.flatMap((o) =>
        (o.properties || []).filter((p) => p.name === 'id')
            .map((p) => String(p.value))));
    for (const o of incoming) {
        o.id = map.nextobjectid++;
        if (o.name === 'spawnCheckpoint') {
            setProp(o, 'index', 'int', nextCheckpoint++);
        } else if (o.name === 'spawnShard') {
            let n = 1;
            while (usedShardIds.has(`custom-${n}`)) n++;
            usedShardIds.add(`custom-${n}`);
            setProp(o, 'id', 'string', `custom-${n}`);
        }
        existing.push(o);
    }
    return { added: incoming.length, stripped, movedSingleton };
}

// Paste a clipboard with its top-left at tile (tx, ty). Tiles
// overwrite the full rect (clipped at map edges); objects land
// at their relative centres, wiring remapped by insertObjects.
// Caller pushes the undo snapshot first.
export function pasteRegion(map, clip, tx, ty, opts = {}) {
    if (!clip) return { added: 0, stripped: 0, tiles: 0 };
    let tiles = 0;
    for (const name of TILE_LAYERS) {
        const data = layerOf(map, name).data;
        for (let y = 0; y < clip.h; y++) {
            for (let x = 0; x < clip.w; x++) {
                const mx = tx + x;
                const my = ty + y;
                if (mx < 0 || my < 0 || mx >= map.width || my >= map.height) {
                    continue;
                }
                data[my * map.width + mx] = clip.layers[name][y * clip.w + x];
                tiles++;
            }
        }
    }
    const objs = clip.objects.map((o) => {
        const c = clone(o);
        c.x += tx * EDITOR_TILE;
        c.y += ty * EDITOR_TILE;
        return c;
    }).filter((o) => o.x >= 0 && o.y >= 0
        && o.x < map.width * EDITOR_TILE && o.y < map.height * EDITOR_TILE);
    const res = insertObjects(map, objs, opts);
    return { ...res, tiles };
}

// ---------- modular room stamps ----------

// A stamp is a sparse tile list + object list in local tile
// coords. Empty cells leave existing terrain alone (a stamp
// merges into what you have; erase/paint after placement to
// taste — everything lands as ordinary tiles/objects). Geometry
// follows the standing clearance rules: filled steps rise <= 2
// with tread >= 3, slabs sit >= 5 above the floor (4+ clear
// tiles under them, cliff edge instead of a broken 3-5 step),
// entry gaps keep 5 clear rows, no 1-tile shafts. Verified by
// tools/test_editor.mjs: a stamp on an empty map produces zero
// clearance flags.
function stampBuilder(w, h) {
    const tiles = [];   // [layer, x, y, gid]
    const objects = []; // {name, tx, ty, props, rotation, text}
    const rect = (layer, x, y, rw, rh, gid = STONE_GID) => {
        for (let j = 0; j < rh; j++) {
            for (let i = 0; i < rw; i++) tiles.push([layer, x + i, y + j, gid]);
        }
    };
    const floor = (x, rw, y = h - 1) => rect('walls', x, y, rw, 1);
    // Filled step block: top surface at topY, solid down to the
    // floor row, so no low-headroom floor hides underneath it.
    const step = (x, rw, topY) => rect('walls', x, topY, rw, h - 1 - topY);
    const slab = (x, rw, y) => rect('walls', x, y, rw, 1);
    const obj = (name, tx, ty, props = null, rotation = 0, text = null) =>
        objects.push({ name, tx, ty, props, rotation, text });
    const prop = (name, type, value) => ({ name, type, value });
    return { w, h, tiles, objects, rect, floor, step, slab, obj, prop };
}

function buildArena() {
    const s = stampBuilder(28, 15);
    s.floor(0, 28);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 27, 3, 1, 6); // hanging side walls, 5-row entry gaps
    s.step(2, 3, 12); s.step(5, 3, 10);
    s.slab(8, 12, 8);
    s.rect('walls', 8, 9, 1, 5); s.rect('walls', 19, 9, 1, 5); // slab supports
    s.step(20, 3, 10); s.step(23, 3, 12);
    s.obj('spawnCheckpoint', 1, 13, [s.prop('index', 'int', 0)]);
    s.obj('spawnDuck', 10, 13);
    s.obj('spawnTick', 18, 13);
    s.obj('spawnTurret', 13, 7);
    s.obj('spawnShard', 14, 6, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [11, 13, 15, 17]) s.obj('spawnCoin', x, 6);
    return s;
}

function buildClimb() {
    const s = stampBuilder(24, 22);
    s.floor(0, 24);
    s.step(1, 3, 19); s.step(4, 3, 17);
    s.slab(7, 6, 15);
    s.rect('walls', 7, 16, 1, 5); // slab support
    s.rect('walls', 10, 13, 3, 2);          // step block on the slab
    s.rect('walls', 7, 11, 3, 4);           // next flight, back left
    s.slab(1, 6, 9);
    s.rect('walls', 1, 7, 3, 2);
    s.rect('walls', 4, 5, 3, 4);
    s.slab(7, 8, 3);                        // summit
    s.obj('spawnCheckpoint', 8, 14, [s.prop('index', 'int', 0)]);
    s.obj('spawnDuck', 18, 20);
    s.obj('spawnBat', 16, 6);
    s.obj('spawnShard', 13, 2, [s.prop('id', 'string', 'custom-1')]);
    for (const [x, y] of [[5, 16], [3, 8], [9, 2], [11, 2]]) {
        s.obj('spawnCoin', x, y);
    }
    return s;
}

function buildSwitchGate() {
    const s = stampBuilder(28, 14);
    s.floor(0, 28);
    s.rect('walls', 16, 3, 1, 6);           // barrier above the door
    s.obj('spawnCheckpoint', 3, 12, [s.prop('index', 'int', 0)]);
    s.obj('spawnSwitch', 6, 12, [
        s.prop('link', 'string', 'gate'), s.prop('duration', 'int', 0)]);
    s.obj('spawnText', 6, 9, null, 0, 'HIT THE SWITCH');
    s.obj('spawnDoor', 16, 12, [
        s.prop('link', 'string', 'gate'), s.prop('height', 'int', 4)]);
    s.step(17, 3, 11); s.step(20, 3, 9);
    s.slab(23, 5, 7);
    s.rect('walls', 23, 8, 1, 5); // slab support
    s.obj('spawnDuck', 19, 12);
    s.obj('spawnShard', 25, 6, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [21, 23, 25]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildGauntlet() {
    const s = stampBuilder(32, 14);
    s.floor(0, 8);
    s.rect('walls2', 8, 13, 6, 1, LAVA_GID);
    s.floor(14, 6);
    s.rect('walls2', 20, 13, 6, 1, LAVA_GID);
    s.floor(26, 6);
    s.obj('spawnCheckpoint', 2, 12, [s.prop('index', 'int', 0)]);
    s.obj('spawnCrumbleFloor', 10, 12, [
        s.prop('width', 'int', 4), s.prop('delay', 'int', 1),
        s.prop('respawn', 'int', 3)]);
    s.obj('spawnSpikes', 16, 12, [
        s.prop('width', 'int', 2), s.prop('damage', 'int', 5)]);
    s.obj('spawnMovingPlatform', 21, 11, [
        s.prop('dx', 'int', 4), s.prop('dy', 'int', 0),
        s.prop('period', 'int', 6), s.prop('width', 'int', 3)]);
    s.obj('spawnLaser', 29, 7, [
        s.prop('length', 'int', 160), s.prop('index', 'int', 1),
        s.prop('doesFlicker', 'bool', true), s.prop('start', 'int', 0),
        s.prop('onTime', 'int', 2600), s.prop('offTime', 'int', 1400)], 90);
    s.obj('spawnShard', 23, 8, [s.prop('id', 'string', 'custom-1')]);
    for (const [x, y] of [[10, 10], [16, 10], [23, 10]]) {
        s.obj('spawnCoin', x, y);
    }
    return s;
}

function buildBossRoom() {
    const s = stampBuilder(34, 16);
    s.floor(0, 34);
    s.rect('walls', 0, 2, 1, 8); s.rect('walls', 33, 2, 1, 8);
    s.step(3, 3, 13); s.step(6, 3, 11);
    s.slab(9, 6, 9);
    s.slab(19, 6, 9);
    s.rect('walls', 9, 10, 1, 5); s.rect('walls', 24, 10, 1, 5); // slab supports
    s.step(25, 3, 11); s.step(28, 3, 13);
    s.obj('spawnCheckpoint', 2, 14, [s.prop('index', 'int', 0)]);
    s.obj('spawnBoss20', 17, 13);
    s.obj('spawnText', 17, 3, null, 0, 'BOSS');
    s.obj('spawnShard', 16, 8, [s.prop('id', 'string', 'custom-1')]);
    for (const [x, y] of [[11, 8], [13, 8], [21, 8], [23, 8]]) {
        s.obj('spawnCoin', x, y);
    }
    return s;
}

// ---------- encounter templates (Milestone 4 + B) ----------
// Prebuilt encounter rooms, same stamp machinery: everything
// lands as ordinary tiles/objects (wired links, encounter
// waves, ambush zones, encounter modules), so old maps, server
// validation caps and the beat-it-to-publish rule are
// untouched. Co-op templates place a real spawnCoopModule
// (Milestone B): the together-window / plates / lantern /
// shield logic runs in the map, solo-scaled alone and
// split-role with a partner, and clearing drives the exit
// door's wire. Numbers (waves, timers) provisional.

function buildAmbushRoom() {
    const s = stampBuilder(28, 14);
    s.floor(0, 28);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 27, 3, 1, 6);
    s.rect('walls', 24, 3, 1, 6); // barrier above the exit door
    s.step(3, 3, 11);
    s.slab(11, 6, 7);
    s.rect('walls', 11, 8, 1, 5); // slab support
    s.step(20, 3, 11);
    s.obj('spawnCheckpoint', 2, 12, [s.prop('index', 'int', 0)]);
    s.obj('spawnAmbushTrigger', 13, 9, [
        s.prop('link', 'string', 'ambush'),
        s.prop('width', 'int', 20), s.prop('height', 'int', 10)]);
    s.obj('spawnDuck', 9, 12);
    s.obj('spawnTick', 16, 12);
    s.obj('spawnSpitter', 20, 10);
    s.obj('spawnText', 13, 4, null, 0, 'CLEAR THE AMBUSH');
    s.obj('spawnDoor', 24, 12, [
        s.prop('link', 'string', 'ambush'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 14, 6, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [12, 14, 16]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildEncounterWaves() {
    const s = stampBuilder(32, 15);
    s.floor(0, 32);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 31, 3, 1, 6);
    s.rect('walls', 30, 3, 1, 6); // barrier above the exit door
    s.step(2, 3, 12); s.step(5, 3, 10);
    s.slab(8, 6, 8);
    s.rect('walls', 8, 9, 1, 5); // slab support
    s.slab(18, 6, 8);
    s.rect('walls', 23, 9, 1, 5); // slab support
    s.step(24, 3, 10); s.step(27, 3, 12);
    s.obj('spawnCheckpoint', 1, 13, [s.prop('index', 'int', 0)]);
    s.obj('spawnEncounterZone', 16, 9, [
        s.prop('link', 'string', 'waves'),
        s.prop('width', 'int', 24), s.prop('height', 'int', 10),
        s.prop('waves', 'string', 'duck:3;tick:2,spitter:1;kite:1,duck:2')]);
    s.obj('spawnText', 16, 4, null, 0, 'CLEAR THE WAVES');
    s.obj('spawnDoor', 30, 13, [
        s.prop('link', 'string', 'waves'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 16, 6, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [15, 16, 17]) s.obj('spawnCoin', x, 12);
    return s;
}

function buildBossArena(spawn = 'spawnBoss31', sign = 'BOSS ARENA') {
    const s = stampBuilder(36, 16);
    s.floor(0, 36);
    s.rect('walls', 0, 2, 1, 8); s.rect('walls', 35, 2, 1, 8);
    s.step(3, 3, 13); s.step(6, 3, 11);
    s.slab(9, 6, 9);
    s.rect('walls', 9, 10, 1, 5); // slab support
    s.slab(21, 6, 9);
    s.rect('walls', 26, 10, 1, 5); // slab support
    s.step(27, 3, 11); s.step(30, 3, 13);
    s.obj('spawnCheckpoint', 2, 14, [s.prop('index', 'int', 0)]);
    s.obj(spawn, 18, 13);
    s.obj('spawnText', 18, 3, null, 0, sign);
    s.obj('spawnShard', 18, 7, [s.prop('id', 'string', 'custom-1')]);
    for (const [x, y] of [[11, 8], [13, 8], [23, 8], [25, 8]]) {
        s.obj('spawnCoin', x, y);
    }
    return s;
}

function buildTimedCorridor() {
    const s = stampBuilder(32, 13);
    s.floor(0, 32);
    s.rect('walls', 14, 2, 1, 6); // barrier above the timed door
    s.step(27, 3, 10);
    s.obj('spawnCheckpoint', 2, 11, [s.prop('index', 'int', 0)]);
    s.obj('spawnSwitch', 5, 11, [
        s.prop('link', 'string', 'timer'), s.prop('duration', 'int', 8)]);
    s.obj('spawnText', 5, 8, null, 0, 'HIT IT AND RUN');
    s.obj('spawnDoor', 14, 11, [
        s.prop('link', 'string', 'timer'), s.prop('height', 'int', 4)]);
    s.obj('spawnSpikes', 18, 11, [
        s.prop('width', 'int', 3), s.prop('damage', 'int', 5)]);
    s.obj('spawnLaser', 22, 6, [
        s.prop('length', 'int', 160), s.prop('index', 'int', 1),
        s.prop('doesFlicker', 'bool', true), s.prop('start', 'int', 0),
        s.prop('onTime', 'int', 2600), s.prop('offTime', 'int', 1400)], 90);
    s.obj('spawnCrumbleFloor', 25, 11, [
        s.prop('width', 'int', 3), s.prop('delay', 'int', 1),
        s.prop('respawn', 'int', 3)]);
    s.obj('spawnDuck', 20, 11);
    s.obj('spawnShard', 28, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [16, 20, 24]) s.obj('spawnCoin', x, 9);
    return s;
}

function buildSpawnerTrap() {
    const s = stampBuilder(26, 13);
    s.floor(0, 26);
    s.rect('walls', 0, 3, 1, 5); s.rect('walls', 25, 3, 1, 5);
    s.step(3, 3, 10);
    s.slab(17, 6, 6);
    s.rect('walls', 22, 7, 1, 5); // slab support
    s.obj('spawnCheckpoint', 2, 11, [s.prop('index', 'int', 0)]);
    s.obj('spawnPressurePlate', 8, 11, [
        s.prop('link', 'string', 'trap'), s.prop('hold', 'int', 2)]);
    s.obj('spawnSpawner', 13, 8, [
        s.prop('link', 'string', 'trap'),
        s.prop('enemy', 'string', 'tick'),
        s.prop('count', 'int', 3),
        s.prop('interval', 'float', 0.8)]);
    s.obj('spawnText', 8, 8, null, 0, 'STEP ON THE PLATE');
    s.obj('spawnDuck', 15, 11);
    s.obj('spawnSpikes', 19, 11, [
        s.prop('width', 'int', 2), s.prop('damage', 'int', 5)]);
    s.obj('spawnShard', 20, 5, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [10, 12, 14]) s.obj('spawnCoin', x, 10);
    return s;
}

// Shared ledge pair for the co-op set-pieces: slabs row 9 with
// two-step approaches (rise <= 2 each) from the centre.
function coopLedges(s, floorY) {
    // Slab 6 above the floor (diff 5 reads as a broken step to
    // the clearance overlay); supports on the inner edges so
    // the approach steps never sit beside bare floor.
    s.slab(3, 7, 8);
    s.rect('walls', 9, 9, 1, floorY - 9);
    s.slab(s.w - 10, 7, 8);
    s.rect('walls', s.w - 10, 9, 1, floorY - 9);
    s.step(10, 3, 10);
    s.step(s.w - 13, 3, 10);
}

// Module object for a stamp room: rect centred on (tx, ty),
// sized in tiles, wired to the room's exit door link.
function moduleObj(s, tx, ty, moduleKey, link, wTiles, hTiles,
    boss = null) {
    s.obj('spawnCoopModule', tx, ty, [
        s.prop('module', 'string', moduleKey),
        ...(boss ? [s.prop('boss', 'string', boss)] : []),
        s.prop('link', 'string', link),
        s.prop('width', 'int', wTiles),
        s.prop('height', 'int', hTiles),
    ]);
}

function buildCoopTwinBells() {
    const s = stampBuilder(32, 15);
    s.floor(0, 32);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(16, 3, 12);
    s.rect('walls', 30, 3, 1, 6); // barrier above the exit door
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 16, 8, 'twinBells', 'bells', 28, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST BELL');
    s.obj('spawnText', 25, 4, null, 0, 'EAST BELL');
    s.obj('spawnText', 16, 2, null, 0, 'DROP BOTH BELLS TOGETHER');
    s.obj('spawnDoor', 30, 13, [
        s.prop('link', 'string', 'bells'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 16, 8, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [15, 17]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCoopCrossfirePlates() {
    const s = stampBuilder(36, 15);
    s.floor(0, 36);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(20, 3, 12);
    s.rect('walls', 34, 3, 1, 6); // barrier above the exit door
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    // The module owns the plates (floor pads at both ends),
    // the solo latch and the adds; clearing opens the door.
    moduleObj(s, 18, 8, 'crossfirePlates', 'plates', 32, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST PLATE');
    s.obj('spawnText', 29, 4, null, 0, 'EAST PLATE');
    s.obj('spawnText', 18, 2, null, 0, 'HOLD BOTH PLATES');
    s.obj('spawnDoor', 34, 13, [
        s.prop('link', 'string', 'plates'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 9, [s.prop('id', 'string', 'custom-1')]);
    return s;
}

function buildCoopLanternEscort() {
    const s = stampBuilder(40, 13);
    s.floor(0, 40);
    s.step(6, 3, 10); s.step(9, 3, 8);
    s.slab(12, 6, 6);
    s.rect('walls', 12, 7, 1, 5); // slab support
    s.step(22, 3, 10); s.step(25, 3, 8);
    s.slab(28, 6, 6);
    s.rect('walls', 28, 7, 1, 5); // slab support
    s.rect('walls', 38, 2, 1, 5); // barrier above the exit door
    s.obj('spawnCheckpoint', 2, 11, [s.prop('index', 'int', 0)]);
    moduleObj(s, 20, 6, 'lanternEscort', 'lantern', 36, 10);
    s.obj('spawnText', 5, 7, null, 0, 'ESCORT THE LANTERN EAST');
    s.obj('spawnText', 30, 3, null, 0, 'GUARD THE LANTERN');
    s.obj('spawnDoor', 38, 11, [
        s.prop('link', 'string', 'lantern'),
        s.prop('height', 'int', 4)]);
    s.obj('spawnCrumbleFloor', 20, 11, [
        s.prop('width', 'int', 3), s.prop('delay', 'int', 1),
        s.prop('respawn', 'int', 3)]);
    s.obj('spawnShard', 15, 5, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [8, 14, 20, 26, 32, 38]) s.obj('spawnCoin', x, 10);
    return s;
}

function buildCoopDividedChoir() {
    const s = stampBuilder(36, 16);
    s.floor(0, 36);
    s.slab(3, 7, 9);
    s.rect('walls', 9, 10, 1, 5); // inner-edge support
    s.slab(26, 7, 9);
    s.rect('walls', 26, 10, 1, 5); // inner-edge support
    s.step(10, 3, 11); s.step(13, 3, 13);
    s.step(20, 3, 13); s.step(23, 3, 11);
    s.rect('walls', 34, 3, 1, 6); // barrier above the exit door
    s.obj('spawnCheckpoint', 2, 14, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 9, 'dividedChoir', 'choir', 32, 12);
    s.obj('spawnText', 6, 5, null, 0, 'WEST CONDUIT');
    s.obj('spawnText', 29, 5, null, 0, 'EAST CONDUIT');
    s.obj('spawnText', 18, 3, null, 0, 'BREAK BOTH CONDUITS');
    s.obj('spawnDoor', 34, 14, [
        s.prop('link', 'string', 'choir'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 6, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [16, 20]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildBossModule(bossKey = 'boss31', sign = 'BOSS MODULE') {
    const s = stampBuilder(36, 16);
    s.floor(0, 36);
    s.rect('walls', 0, 2, 1, 8); s.rect('walls', 35, 2, 1, 8);
    s.step(3, 3, 13); s.step(6, 3, 11);
    s.slab(9, 6, 9);
    s.rect('walls', 9, 10, 1, 5); // slab support
    s.slab(21, 6, 9);
    s.rect('walls', 26, 10, 1, 5); // slab support
    s.step(27, 3, 11); s.step(30, 3, 13);
    s.rect('walls', 34, 3, 1, 6); // barrier above the exit door
    s.obj('spawnCheckpoint', 2, 14, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 9, 'boss', 'bossmod', 32, 12, bossKey);
    s.obj('spawnText', 18, 3, null, 0, sign);
    s.obj('spawnDoor', 34, 14, [
        s.prop('link', 'string', 'bossmod'),
        s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 7, [s.prop('id', 'string', 'custom-1')]);
    for (const [x, y] of [[11, 8], [13, 8], [23, 8], [25, 8]]) {
        s.obj('spawnCoin', x, y);
    }
    return s;
}

function buildCoopTorchRelay() {
    const s = stampBuilder(36, 15);
    s.floor(0, 36);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(20, 3, 12);
    s.rect('walls', 34, 3, 1, 6);
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 8, 'torchRelay', 'relay', 32, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST TORCH');
    s.obj('spawnText', 29, 4, null, 0, 'EAST TORCH');
    s.obj('spawnText', 18, 2, null, 0, 'CARRY THE TORCH PLATE TO PLATE');
    s.obj('spawnDoor', 34, 13, [
        s.prop('link', 'string', 'relay'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [14, 18, 22]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCoopWardSiege() {
    const s = stampBuilder(36, 15);
    s.floor(0, 36);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(20, 3, 12);
    s.rect('walls', 34, 3, 1, 6);
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 8, 'wardSiege', 'ward', 32, 12);
    s.obj('spawnText', 18, 4, null, 0, 'WARD — HOLD THE RING');
    s.obj('spawnText', 6, 4, null, 0, 'HUNTER');
    s.obj('spawnText', 29, 4, null, 0, 'HUNTER');
    s.obj('spawnDoor', 34, 13, [
        s.prop('link', 'string', 'ward'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [10, 26]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCoopMirrorHunt() {
    const s = stampBuilder(32, 15);
    s.floor(0, 32);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(16, 3, 12);
    s.rect('walls', 30, 3, 1, 6);
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 16, 8, 'mirrorHunt', 'mirror', 28, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST MIRROR');
    s.obj('spawnText', 25, 4, null, 0, 'EAST MIRROR');
    s.obj('spawnText', 16, 2, null, 0, 'ONLY THE LIT MIRROR CAN BE HURT');
    s.obj('spawnDoor', 30, 13, [
        s.prop('link', 'string', 'mirror'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 16, 8, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [15, 17]) s.obj('spawnCoin', x, 11);
    return s;
}

// Milestone E: snap-squad waves + elite yard for the
// Milestone C enemies (gimbal/plumb/trestle/abacus). Same
// clearance-clean geometry as encounter-waves / ambush-room;
// the signs name each verb so the room teaches itself.
function buildSnapSquad() {
    const s = stampBuilder(32, 15);
    s.floor(0, 32);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 31, 3, 1, 6);
    s.rect('walls', 30, 3, 1, 6); // barrier above the exit door
    s.step(2, 3, 12); s.step(5, 3, 10);
    s.slab(8, 6, 8);
    s.rect('walls', 8, 9, 1, 5); // slab support
    s.slab(18, 6, 8);
    s.rect('walls', 23, 9, 1, 5); // slab support
    s.step(24, 3, 10); s.step(27, 3, 12);
    s.obj('spawnCheckpoint', 1, 13, [s.prop('index', 'int', 0)]);
    s.obj('spawnEncounterZone', 16, 9, [
        s.prop('link', 'string', 'snap'),
        s.prop('width', 'int', 24), s.prop('height', 'int', 10),
        s.prop('waves', 'string',
            'gimbal:1,plumb:1;abacus:2;trestle:1,gimbal:1')]);
    s.obj('spawnText', 16, 4, null, 0,
        'HOLD THE CENTRE — STAY GROUNDED');
    s.obj('spawnDoor', 30, 13, [
        s.prop('link', 'string', 'snap'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 16, 6, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [15, 16, 17]) s.obj('spawnCoin', x, 12);
    return s;
}

function buildEliteYard() {
    const s = stampBuilder(32, 14);
    s.floor(0, 32);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 31, 3, 1, 6);
    s.rect('walls', 28, 3, 1, 6); // barrier above the exit door
    s.step(3, 3, 11);
    s.slab(11, 7, 7);
    s.rect('walls', 11, 8, 1, 5); // slab support
    s.step(21, 3, 11);
    s.obj('spawnCheckpoint', 2, 12, [s.prop('index', 'int', 0)]);
    s.obj('spawnAmbushTrigger', 15, 9, [
        s.prop('link', 'string', 'yard'),
        s.prop('width', 'int', 22), s.prop('height', 'int', 10)]);
    s.obj('spawnGimbal', 9, 12);
    s.obj('spawnPlumb', 14, 12);
    s.obj('spawnAbacus', 19, 12);
    s.obj('spawnTrestle', 24, 12);
    s.obj('spawnText', 15, 4, null, 0,
        'ELITE YARD — CLEAR ALL FOUR');
    s.obj('spawnDoor', 28, 12, [
        s.prop('link', 'string', 'yard'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 14, 5, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [13, 15, 17]) s.obj('spawnCoin', x, 11);
    return s;
}

// Milestone B co-op templates: same clearance-clean geometry
// as crossfire/torch stamps; signs name the split roles.
function buildCoopSignalPlates() {
    const s = stampBuilder(36, 15);
    s.floor(0, 36);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(20, 3, 12);
    s.rect('walls', 34, 3, 1, 6);
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 8, 'signalPlates', 'signal', 32, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST SIGNAL');
    s.obj('spawnText', 29, 4, null, 0, 'EAST SIGNAL');
    s.obj('spawnText', 18, 2, null, 0, 'ONLY THE LIT PLATE CHARGES');
    s.obj('spawnDoor', 34, 13, [
        s.prop('link', 'string', 'signal'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [14, 18, 22]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCoopVaultRelay() {
    const s = stampBuilder(36, 15);
    s.floor(0, 36);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(20, 3, 12);
    s.rect('walls', 34, 3, 1, 6);
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 8, 'vaultRelay', 'vault', 32, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST VAULT');
    s.obj('spawnText', 29, 4, null, 0, 'EAST VAULT');
    s.obj('spawnText', 18, 2, null, 0,
        'CARRY THE KEY — PARTNER RECEIVES');
    s.obj('spawnDoor', 34, 13, [
        s.prop('link', 'string', 'vault'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [14, 18, 22]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCoopSeesawPlates() {
    const s = stampBuilder(36, 15);
    s.floor(0, 36);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(20, 3, 12);
    s.rect('walls', 34, 3, 1, 6);
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 8, 'seesawPlates', 'seesaw', 32, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST BEAM');
    s.obj('spawnText', 29, 4, null, 0, 'EAST BEAM');
    s.obj('spawnText', 18, 2, null, 0,
        'EXACTLY ONE PLATE HELD CHARGES');
    s.obj('spawnDoor', 34, 13, [
        s.prop('link', 'string', 'seesaw'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [14, 18, 22]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCoopEmberRelay() {
    const s = stampBuilder(36, 15);
    s.floor(0, 36);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(20, 3, 12);
    s.rect('walls', 34, 3, 1, 6);
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 8, 'emberRelay', 'ember', 32, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST EMBER');
    s.obj('spawnText', 29, 4, null, 0, 'EAST EMBER');
    s.obj('spawnText', 18, 2, null, 0,
        'CARRY THE EMBER — PARTNER ANCHORS SOURCE');
    s.obj('spawnDoor', 34, 13, [
        s.prop('link', 'string', 'ember'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [14, 18, 22]) s.obj('spawnCoin', x, 11);
    return s;
}

// Milestone B enemy yard: pennant/sluice/trowel/kiln ambush,
// same geometry as elite-yard.
function buildKilnYard() {
    const s = stampBuilder(32, 14);
    s.floor(0, 32);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 31, 3, 1, 6);
    s.rect('walls', 28, 3, 1, 6);
    s.step(3, 3, 11);
    s.slab(11, 7, 7);
    s.rect('walls', 11, 8, 1, 5);
    s.step(21, 3, 11);
    s.obj('spawnCheckpoint', 2, 12, [s.prop('index', 'int', 0)]);
    s.obj('spawnAmbushTrigger', 15, 9, [
        s.prop('link', 'string', 'kilnyard'),
        s.prop('width', 'int', 22), s.prop('height', 'int', 10)]);
    s.obj('spawnPennant', 9, 10);
    s.obj('spawnSluice', 14, 12);
    s.obj('spawnTrowel', 19, 12);
    s.obj('spawnKiln', 24, 12);
    s.obj('spawnText', 15, 4, null, 0,
        'KILN YARD — CLEAR ALL FOUR');
    s.obj('spawnDoor', 28, 12, [
        s.prop('link', 'string', 'kilnyard'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 14, 5, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [13, 15, 17]) s.obj('spawnCoin', x, 11);
    return s;
}

// Dec 29 enemy yard: bellows/quill/moth/cistern ambush,
// same clearance-clean geometry as kiln-yard.
function buildCisternYard() {
    const s = stampBuilder(32, 14);
    s.floor(0, 32);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 31, 3, 1, 6);
    s.rect('walls', 28, 3, 1, 6);
    s.step(3, 3, 11);
    s.slab(11, 7, 7);
    s.rect('walls', 11, 8, 1, 5);
    s.step(21, 3, 11);
    s.obj('spawnCheckpoint', 2, 12, [s.prop('index', 'int', 0)]);
    s.obj('spawnAmbushTrigger', 15, 9, [
        s.prop('link', 'string', 'cisternyard'),
        s.prop('width', 'int', 22), s.prop('height', 'int', 10)]);
    s.obj('spawnBellows', 9, 10);
    s.obj('spawnQuill', 14, 12);
    s.obj('spawnMoth', 19, 10);
    s.obj('spawnCistern', 24, 12);
    s.obj('spawnText', 15, 4, null, 0,
        'CISTERN YARD — CLEAR ALL FOUR');
    s.obj('spawnDoor', 28, 12, [
        s.prop('link', 'string', 'cisternyard'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 14, 5, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [13, 15, 17]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCartYard() {
    const s = stampBuilder(32, 14);
    s.floor(0, 32);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 31, 3, 1, 6);
    s.rect('walls', 28, 3, 1, 6);
    s.step(3, 3, 11);
    s.slab(11, 7, 7);
    s.rect('walls', 11, 8, 1, 5);
    s.step(21, 3, 11);
    s.obj('spawnCheckpoint', 2, 12, [s.prop('index', 'int', 0)]);
    s.obj('spawnAmbushTrigger', 15, 9, [
        s.prop('link', 'string', 'cartyard'),
        s.prop('width', 'int', 22), s.prop('height', 'int', 10)]);
    s.obj('spawnFunnel', 9, 10);
    s.obj('spawnSickle', 14, 12);
    s.obj('spawnBeacon', 19, 10);
    s.obj('spawnCart', 24, 12);
    s.obj('spawnText', 15, 4, null, 0,
        'CART YARD — CLEAR ALL FOUR');
    s.obj('spawnDoor', 28, 12, [
        s.prop('link', 'string', 'cartyard'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 14, 5, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [13, 15, 17]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCoopBeaconPlates() {
    const s = stampBuilder(36, 15);
    s.floor(0, 36);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(20, 3, 12);
    s.rect('walls', 34, 3, 1, 6);
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 8, 'beaconPlates', 'beacon', 32, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST BEACON');
    s.obj('spawnText', 29, 4, null, 0, 'EAST BEACON');
    s.obj('spawnText', 18, 2, null, 0,
        'HOLD THE LIT BEACON — CHARGE DECAYS');
    s.obj('spawnDoor', 34, 13, [
        s.prop('link', 'string', 'beacon'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [14, 18, 22]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCoopShadowRelay() {
    const s = stampBuilder(36, 15);
    s.floor(0, 36);
    coopLedges(s, 14);
    s.step(13, 3, 12); s.step(20, 3, 12);
    s.rect('walls', 34, 3, 1, 6);
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 18, 8, 'shadowRelay', 'shadow', 32, 12);
    s.obj('spawnText', 6, 4, null, 0, 'WEST SHADOW');
    s.obj('spawnText', 29, 4, null, 0, 'EAST SHADOW');
    s.obj('spawnText', 18, 2, null, 0,
        'CARRY IT — PARTNER STAYS OFF THE PLATES');
    s.obj('spawnDoor', 34, 13, [
        s.prop('link', 'string', 'shadow'), s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 18, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [14, 18, 22]) s.obj('spawnCoin', x, 11);
    return s;
}

// Milestone C templates: kiln-squad waves + mixed elite yard
// (snap + kiln enemies together), and a two-module co-op
// relay (Signal Plates into Vault Relay, each module wired
// to its own exit door — module cap is 4, this uses 2).
function buildKilnSquad() {
    const s = stampBuilder(32, 15);
    s.floor(0, 32);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 31, 3, 1, 6);
    s.rect('walls', 30, 3, 1, 6);
    s.step(2, 3, 12); s.step(5, 3, 10);
    s.slab(8, 6, 8);
    s.rect('walls', 8, 9, 1, 5);
    s.slab(18, 6, 8);
    s.rect('walls', 23, 9, 1, 5);
    s.step(24, 3, 10); s.step(27, 3, 12);
    s.obj('spawnCheckpoint', 1, 13, [s.prop('index', 'int', 0)]);
    s.obj('spawnEncounterZone', 16, 9, [
        s.prop('link', 'string', 'kilnsquad'),
        s.prop('width', 'int', 24), s.prop('height', 'int', 10),
        s.prop('waves', 'string',
            'pennant:1,sluice:1;trowel:2;kiln:1,pennant:1')]);
    s.obj('spawnText', 16, 4, null, 0,
        'STAY GROUNDED — MIND THE SHELVES');
    s.obj('spawnDoor', 30, 13, [
        s.prop('link', 'string', 'kilnsquad'),
        s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 16, 6, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [15, 16, 17]) s.obj('spawnCoin', x, 12);
    return s;
}

function buildMixedEliteYard() {
    // Elite-yard geometry (clearance-clean), snap + kiln
    // enemies together in one ambush.
    const s = stampBuilder(32, 14);
    s.floor(0, 32);
    s.rect('walls', 0, 3, 1, 6); s.rect('walls', 31, 3, 1, 6);
    s.rect('walls', 28, 3, 1, 6); // barrier above the exit door
    s.step(3, 3, 11);
    s.slab(11, 7, 7);
    s.rect('walls', 11, 8, 1, 5); // slab support
    s.step(21, 3, 11);
    s.obj('spawnCheckpoint', 2, 12, [s.prop('index', 'int', 0)]);
    s.obj('spawnAmbushTrigger', 15, 9, [
        s.prop('link', 'string', 'mixedyard'),
        s.prop('width', 'int', 22), s.prop('height', 'int', 10)]);
    s.obj('spawnGimbal', 7, 12);
    s.obj('spawnPennant', 10, 10);
    s.obj('spawnPlumb', 13, 12);
    s.obj('spawnTrowel', 16, 12);
    s.obj('spawnTrestle', 19, 12);
    s.obj('spawnKiln', 25, 12);
    s.obj('spawnText', 15, 4, null, 0,
        'MIXED YARD — SNAP + KILN, CLEAR ALL SIX');
    s.obj('spawnDoor', 28, 12, [
        s.prop('link', 'string', 'mixedyard'),
        s.prop('height', 'int', 4)]);
    s.obj('spawnShard', 14, 5, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [13, 15, 17]) s.obj('spawnCoin', x, 11);
    return s;
}

function buildCoopSignalVaultDuo() {
    // Flat relay floor, full-height barriers over both
    // doors so neither module can be skipped by jumping
    // the door; each module's clear link drives its door.
    const s = stampBuilder(72, 15);
    s.floor(0, 72);
    s.rect('walls', 33, 0, 1, 10); // barrier above door 1
    s.rect('walls', 68, 0, 1, 10); // barrier above door 2
    s.obj('spawnCheckpoint', 2, 13, [s.prop('index', 'int', 0)]);
    moduleObj(s, 17, 8, 'signalPlates', 'signalduo', 32, 12);
    moduleObj(s, 52, 8, 'vaultRelay', 'vaultduo', 32, 12);
    s.obj('spawnText', 17, 2, null, 0,
        'ONLY THE LIT PLATE CHARGES');
    s.obj('spawnText', 52, 2, null, 0,
        'CARRY THE KEY — PARTNER RECEIVES');
    s.obj('spawnDoor', 33, 13, [
        s.prop('link', 'string', 'signalduo'),
        s.prop('height', 'int', 4)]);
    s.obj('spawnDoor', 68, 13, [
        s.prop('link', 'string', 'vaultduo'),
        s.prop('height', 'int', 4)]);
    s.obj('spawnCheckpoint', 36, 13,
        [s.prop('index', 'int', 1)]);
    s.obj('spawnShard', 52, 9, [s.prop('id', 'string', 'custom-1')]);
    for (const x of [15, 19, 50, 54]) s.obj('spawnCoin', x, 11);
    return s;
}


export const STAMPS = [
    { id: 'arena', label: 'Combat arena', kind: 'room',
        blurb: 'fight room with ledges + shard', build: buildArena },
    { id: 'climb', label: 'Vertical climb', kind: 'room',
        blurb: 'switchback climb to a shard', build: buildClimb },
    { id: 'switch-gate', label: 'Switch gate', kind: 'encounter',
        blurb: 'lever opens a wired door', build: buildSwitchGate },
    { id: 'gauntlet', label: 'Hazard gauntlet', kind: 'room',
        blurb: 'lava, crumble, spikes, laser', build: buildGauntlet },
    { id: 'boss-room', label: 'Boss room', kind: 'encounter',
        blurb: 'Clockwright arena', build: buildBossRoom },
    { id: 'ambush-room', label: 'Ambush room', kind: 'encounter',
        blurb: 'clear the zone to open the exit door',
        build: buildAmbushRoom },
    { id: 'encounter-waves', label: 'Encounter waves', kind: 'encounter',
        blurb: 'locked arena, 3 waves, wired exit',
        build: buildEncounterWaves },
    { id: 'boss-arena', label: 'Boss arena', kind: 'encounter',
        blurb: 'wide Cartographer arena', build: buildBossArena },
    { id: 'timed-corridor', label: 'Timed corridor', kind: 'encounter',
        blurb: '8s switch, then run the hazards',
        build: buildTimedCorridor },
    { id: 'spawner-trap', label: 'Spawner trap', kind: 'encounter',
        blurb: 'plate wakes a wired spawner', build: buildSpawnerTrap },
    { id: 'coop-twin-bells', label: 'Co-op: Twin Bells', kind: 'coop',
        encounter: 'twinBells',
        blurb: 'real module: split bells, together-window, wired exit',
        build: buildCoopTwinBells },
    { id: 'coop-crossfire-plates', label: 'Co-op: Crossfire Plates',
        kind: 'coop', encounter: 'crossfirePlates',
        blurb: 'real module: hold both plates (solo latch), wired exit',
        build: buildCoopCrossfirePlates },
    { id: 'coop-lantern-escort', label: 'Co-op: Lantern Escort',
        kind: 'coop', encounter: 'lanternEscort',
        blurb: 'real module: escort the lantern east, wired exit',
        build: buildCoopLanternEscort },
    { id: 'coop-divided-choir', label: 'Co-op: Divided Choir',
        kind: 'coop', encounter: 'dividedChoir',
        blurb: 'real module: break conduits, drop the shield, wired exit',
        build: buildCoopDividedChoir },
    { id: 'coop-torch-relay', label: 'Co-op: Torch Relay',
        kind: 'coop', encounter: 'torchRelay',
        blurb: 'real module: carry the torch plate to plate, wired exit',
        build: buildCoopTorchRelay },
    { id: 'coop-ward-siege', label: 'Co-op: Ward Siege',
        kind: 'coop', encounter: 'wardSiege',
        blurb: 'real module: hold the ward ring, hunt adds, wired exit',
        build: buildCoopWardSiege },
    { id: 'coop-mirror-hunt', label: 'Co-op: Mirror Hunt',
        kind: 'coop', encounter: 'mirrorHunt',
        blurb: 'real module: one lit mirror swaps sides, wired exit',
        build: buildCoopMirrorHunt },
    { id: 'boss-module', label: 'Boss module', kind: 'encounter',
        blurb: 'real module: Cartographer fight, gates lock, wired exit',
        build: buildBossModule },
    // Milestone E: Milestone C bosses/enemies as templates.
    { id: 'boss-arena-harrow', label: 'Boss arena: Harrow',
        kind: 'encounter',
        blurb: 'wide Harrow arena — diagonal furrows, stand between them',
        build: () => buildBossArena('spawnBoss34', 'THE HARROW') },
    { id: 'boss-arena-sievewright', label: 'Boss arena: Sievewright',
        kind: 'encounter',
        blurb: 'wide Sievewright arena — lattice mesh, stay in a cell grounded',
        build: () => buildBossArena('spawnBoss35', 'THE SIEVEWRIGHT') },
    { id: 'boss-arena-anchorwright', label: 'Boss arena: Anchorwright',
        kind: 'encounter',
        blurb: 'wide Anchorwright arena — anchor discs, centre low / grounded high',
        build: () => buildBossArena('spawnBoss36', 'THE ANCHORWRIGHT') },
    { id: 'boss-module-harrow', label: 'Boss module: Harrow',
        kind: 'encounter',
        blurb: 'real module: Harrow fight, gates lock, wired exit',
        build: () => buildBossModule('boss34', 'HARROW MODULE') },
    { id: 'boss-module-sievewright', label: 'Boss module: Sievewright',
        kind: 'encounter',
        blurb: 'real module: Sievewright fight, gates lock, wired exit',
        build: () => buildBossModule('boss35', 'SIEVEWRIGHT MODULE') },
    { id: 'boss-module-anchorwright', label: 'Boss module: Anchorwright',
        kind: 'encounter',
        blurb: 'real module: Anchorwright fight, gates lock, wired exit',
        build: () => buildBossModule('boss36', 'ANCHORWRIGHT MODULE') },
    { id: 'snap-squad', label: 'Snap squad waves', kind: 'encounter',
        blurb: 'locked arena, 3 waves of gimbal/plumb/abacus/trestle, wired exit',
        build: buildSnapSquad },
    { id: 'elite-yard', label: 'Elite yard', kind: 'encounter',
        blurb: 'ambush yard: gimbal + plumb + abacus + trestle, wired exit',
        build: buildEliteYard },
    // Milestone B templates.
    { id: 'coop-signal-plates', label: 'Co-op: Signal Plates',
        kind: 'coop', encounter: 'signalPlates',
        blurb: 'real module: one lit plate swaps sides, wired exit',
        build: buildCoopSignalPlates },
    { id: 'coop-vault-relay', label: 'Co-op: Vault Relay',
        kind: 'coop', encounter: 'vaultRelay',
        blurb: 'real module: carry the key, partner receives, wired exit',
        build: buildCoopVaultRelay },
    { id: 'coop-seesaw-plates', label: 'Co-op: Seesaw Plates',
        kind: 'coop', encounter: 'seesawPlates',
        blurb: 'real module: exactly one plate held charges, wired exit',
        build: buildCoopSeesawPlates },
    { id: 'coop-ember-relay', label: 'Co-op: Ember Relay',
        kind: 'coop', encounter: 'emberRelay',
        blurb: 'real module: carry the ember, partner anchors source, wired exit',
        build: buildCoopEmberRelay },
    { id: 'boss-arena-turnstile', label: 'Boss arena: Turnstile',
        kind: 'encounter',
        blurb: 'wide Turnstile arena — corner blocks, safe cross lane',
        build: () => buildBossArena('spawnBoss37', 'THE TURNSTILE') },
    { id: 'boss-arena-combwright', label: 'Boss arena: Combwright',
        kind: 'encounter',
        blurb: 'wide Combwright arena — long/short teeth, short tooth safe',
        build: () => buildBossArena('spawnBoss38', 'THE COMBWRIGHT') },
    { id: 'boss-arena-aureole', label: 'Boss arena: Aureole',
        kind: 'encounter',
        blurb: 'wide Aureole arena — halo ring, inside or outside',
        build: () => buildBossArena('spawnBoss39', 'THE AUREOLE') },
    { id: 'boss-module-turnstile', label: 'Boss module: Turnstile',
        kind: 'encounter',
        blurb: 'real module: Turnstile fight, gates lock, wired exit',
        build: () => buildBossModule('boss37', 'TURNSTILE MODULE') },
    { id: 'boss-module-combwright', label: 'Boss module: Combwright',
        kind: 'encounter',
        blurb: 'real module: Combwright fight, gates lock, wired exit',
        build: () => buildBossModule('boss38', 'COMBWRIGHT MODULE') },
    { id: 'boss-module-aureole', label: 'Boss module: Aureole',
        kind: 'encounter',
        blurb: 'real module: Aureole fight, gates lock, wired exit',
        build: () => buildBossModule('boss39', 'AUREOLE MODULE') },
    { id: 'kiln-yard', label: 'Kiln yard', kind: 'encounter',
        blurb: 'ambush yard: pennant + sluice + trowel + kiln, wired exit',
        build: buildKilnYard },
    { id: 'boss-arena-sundial', label: 'Boss arena: Sundial',
        kind: 'encounter',
        blurb: 'wide Sundial arena — shadow bars, stand between',
        build: () => buildBossArena('spawnBoss40', 'THE SUNDIAL') },
    { id: 'boss-arena-tidegate', label: 'Boss arena: Tidegate',
        kind: 'encounter',
        blurb: 'wide Tidegate arena — tide bands, green stratum',
        build: () => buildBossArena('spawnBoss41', 'THE TIDEGATE') },
    { id: 'boss-arena-foundry', label: 'Boss arena: Foundry',
        kind: 'encounter',
        blurb: 'wide Foundry arena — crucible pools, stand between',
        build: () => buildBossArena('spawnBoss42', 'THE FOUNDRY') },
    { id: 'boss-module-sundial', label: 'Boss module: Sundial',
        kind: 'encounter',
        blurb: 'real module: Sundial fight, gates lock, wired exit',
        build: () => buildBossModule('boss40', 'SUNDIAL MODULE') },
    { id: 'boss-module-tidegate', label: 'Boss module: Tidegate',
        kind: 'encounter',
        blurb: 'real module: Tidegate fight, gates lock, wired exit',
        build: () => buildBossModule('boss41', 'TIDEGATE MODULE') },
    { id: 'boss-module-foundry', label: 'Boss module: Foundry',
        kind: 'encounter',
        blurb: 'real module: Foundry fight, gates lock, wired exit',
        build: () => buildBossModule('boss42', 'FOUNDRY MODULE') },
    { id: 'cistern-yard', label: 'Cistern yard', kind: 'encounter',
        blurb: 'ambush yard: bellows + quill + moth + cistern, wired exit',
        build: buildCisternYard },
    { id: 'boss-arena-meridian', label: 'Boss arena: Meridian',
        kind: 'encounter',
        blurb: 'wide Meridian arena — closing walls, green gap',
        build: () => buildBossArena('spawnBoss43', 'THE MERIDIAN') },
    { id: 'boss-arena-greenhouse', label: 'Boss arena: Greenhouse',
        kind: 'encounter',
        blurb: 'wide Greenhouse arena — vine columns, stand between',
        build: () => buildBossArena('spawnBoss44', 'THE GREENHOUSE') },
    { id: 'boss-arena-observatory', label: 'Boss arena: Observatory',
        kind: 'encounter',
        blurb: 'wide Observatory arena — star steps, floor pocket',
        build: () => buildBossArena('spawnBoss45', 'THE OBSERVATORY') },
    { id: 'boss-module-meridian', label: 'Boss module: Meridian',
        kind: 'encounter',
        blurb: 'real module: Meridian fight, gates lock, wired exit',
        build: () => buildBossModule('boss43', 'MERIDIAN MODULE') },
    { id: 'boss-module-greenhouse', label: 'Boss module: Greenhouse',
        kind: 'encounter',
        blurb: 'real module: Greenhouse fight, gates lock, wired exit',
        build: () => buildBossModule('boss44', 'GREENHOUSE MODULE') },
    { id: 'boss-module-observatory', label: 'Boss module: Observatory',
        kind: 'encounter',
        blurb: 'real module: Observatory fight, gates lock, wired exit',
        build: () => buildBossModule('boss45', 'OBSERVATORY MODULE') },
    { id: 'cart-yard', label: 'Cart yard', kind: 'encounter',
        blurb: 'ambush yard: funnel + sickle + beacon + cart, wired exit',
        build: buildCartYard },
    { id: 'coop-beacon-plates', label: 'Co-op: Beacon Plates',
        kind: 'coop', encounter: 'beaconPlates',
        blurb: 'real module: lit beacon charges, decay when dropped, wired exit',
        build: buildCoopBeaconPlates },
    { id: 'coop-shadow-relay', label: 'Co-op: Shadow Relay',
        kind: 'coop', encounter: 'shadowRelay',
        blurb: 'real module: carry it, partner stays off plates, wired exit',
        build: buildCoopShadowRelay },
    // Milestone C templates.
    { id: 'kiln-squad', label: 'Kiln squad waves',
        kind: 'encounter',
        blurb: 'locked arena, 3 waves of pennant/sluice/trowel/kiln, wired exit',
        build: buildKilnSquad },
    { id: 'mixed-elite-yard', label: 'Mixed elite yard',
        kind: 'encounter',
        blurb: 'ambush yard: snap + kiln elites together, wired exit',
        build: buildMixedEliteYard },
    { id: 'coop-signal-vault-duo',
        label: 'Co-op: Signal → Vault duo', kind: 'coop',
        encounter: 'signalPlates',
        blurb: 'two real modules in sequence: Signal Plates, then Vault Relay, each wired',
        build: buildCoopSignalVaultDuo },
];

export function stampSpec(id) {
    const stamp = STAMPS.find((s) => s.id === id);
    if (!stamp) return null;
    const { w, h, tiles, objects } = stamp.build();
    return {
        id, label: stamp.label, kind: stamp.kind,
        blurb: stamp.blurb, w, h, tiles, objects,
    };
}

// Why a 90° rotation is refused for this spec, or null.
// Encounter modules must stay 12-40 tiles wide x 6-20 tall
// (server mapValidation): rotating a 28x12 module template
// swaps it to 12x28, which the server rejects at publish —
// so the editor blocks the rotation up front with the
// reason instead of placing an unpublishable map. Flips
// and 180° keep the dims and stay allowed.
export function moduleRotationBlock(spec) {
    const mod = spec?.objects?.find(
        (o) => o.name === 'spawnCoopModule');
    if (!mod) return null;
    const wp = mod.props
        ? propOf({ properties: mod.props }, 'width') : null;
    const hp = mod.props
        ? propOf({ properties: mod.props }, 'height') : null;
    const mw = Number.isFinite(wp?.value) ? wp.value : 28;
    const mh = Number.isFinite(hp?.value) ? hp.value : 12;
    return `can't rotate 90°: the encounter module would `
        + `become ${mh}×${mw} tiles, but modules must be `
        + '12–40 wide × 6–20 tall — flip it instead';
}

// Flip/rotate a template spec before placing (preview shows
// the transformed footprint). Canonical order: flips first,
// then 90-degree clockwise rotations. Tile flip flags toggle
// for flips; tile art cannot rotate in Tiled (flip flags
// only), so rotated decor keeps its orientation — geometry
// and objects rotate exactly. Directional aim and moving-
// platform travel transform with the room. Pure: input spec
// is not mutated.
export function transformSpec(spec, transform = {}) {
    if (!spec) return null;
    const flipH = !!transform.flipH;
    const flipV = !!transform.flipV;
    let rot = ((transform.rot | 0) % 4 + 4) % 4;
    // Odd (90°/270°) rotation of a module-bearing spec is
    // blocked (moduleRotationBlock): drop to the nearest
    // even rotation so no caller can place invalid module
    // dims, and flag it for the UI reason.
    const rotationBlocked = rot % 2 === 1
        ? moduleRotationBlock(spec) : null;
    if (rotationBlocked) rot -= 1;
    let { w, h } = spec;
    let tiles = spec.tiles.map(([layer, x, y, gid]) => [layer, x, y, gid]);
    let objects = clone(spec.objects);
    const flipTiles = (axis) => {
        const flag = axis === 'h' ? 0x80000000 : 0x40000000;
        tiles = tiles.map(([layer, x, y, gid]) => [
            layer,
            axis === 'h' ? w - 1 - x : x,
            axis === 'v' ? h - 1 - y : y,
            gid ? ((gid ^ flag) >>> 0) : 0,
        ]);
        for (const o of objects) {
            if (axis === 'h') o.tx = w - 1 - o.tx;
            else o.ty = h - 1 - o.ty;
            const shim = {
                name: o.name, rotation: o.rotation || 0,
                properties: o.props ? clone(o.props) : undefined,
            };
            flipObjectAim(shim, axis);
            o.rotation = shim.rotation;
            if (shim.properties) o.props = shim.properties;
        }
    };
    if (flipH) flipTiles('h');
    if (flipV) flipTiles('v');
    for (let i = 0; i < rot; i++) {
        tiles = tiles.map(([layer, x, y, gid]) => [layer, h - 1 - y, x, gid]);
        for (const o of objects) {
            const nx = h - 1 - o.ty;
            o.ty = o.tx;
            o.tx = nx;
            if (o.name in DIR_OFFSET) {
                o.rotation = ((o.rotation || 0) + 90) % 360;
                if (o.rotation > 180) o.rotation -= 360;
            }
            if ((o.name === 'spawnCoopModule'
                || o.name === 'spawnEncounterZone'
                || o.name === 'spawnAmbushTrigger') && o.props) {
                const wp = propOf({ properties: o.props }, 'width');
                const hp = propOf({ properties: o.props }, 'height');
                if (wp && hp && Number.isFinite(wp.value)
                    && Number.isFinite(hp.value)) {
                    [wp.value, hp.value] = [hp.value, wp.value];
                }
            }
            if (o.name === 'spawnMovingPlatform' && o.props) {
                const dx = propOf({ properties: o.props }, 'dx');
                const dy = propOf({ properties: o.props }, 'dy');
                if (dx && dy
                    && Number.isFinite(dx.value)
                    && Number.isFinite(dy.value)) {
                    const vx = dx.value;
                    dx.value = -dy.value;
                    dy.value = vx;
                }
            }
        }
        [w, h] = [h, w];
    }
    return { ...spec, w, h, tiles, objects,
        ...(rotationBlocked ? { rotationBlocked } : {}) };
}

// Place a template spec (built-in stamp or user template)
// with its top-left at tile (tx, ty). Stone clears lava at
// the same cell and vice versa (a tile is never both).
// Objects go through insertObjects, so links/checkpoints/
// shards are renumbered fresh and race mode strips enemies/
// bosses. Caller pushes the undo snapshot first.
export function applyTemplateSpec(map, rawSpec, tx, ty, opts = {}) {
    const spec = transformSpec(rawSpec, opts.transform);
    if (!spec) return null;
    let tiles = 0;
    for (const [layer, x, y, gid] of spec.tiles) {
        const mx = tx + x;
        const my = ty + y;
        if (mx < 0 || my < 0 || mx >= map.width || my >= map.height) continue;
        layerOf(map, layer).data[my * map.width + mx] = gid;
        if (layer === 'walls') layerOf(map, 'walls2').data[my * map.width + mx] = 0;
        if (layer === 'walls2') layerOf(map, 'walls').data[my * map.width + mx] = 0;
        tiles++;
    }
    const objs = spec.objects.map((o) => {
        const obj = {
            height: EDITOR_TILE, id: 0, name: o.name,
            rotation: o.rotation || 0, type: '', visible: true,
            width: EDITOR_TILE,
            x: (tx + o.tx) * EDITOR_TILE + EDITOR_TILE / 2,
            y: (ty + o.ty) * EDITOR_TILE + EDITOR_TILE / 2,
        };
        if (o.props) obj.properties = clone(o.props);
        if (o.text) obj.text = { text: o.text, wrap: true };
        return obj;
    }).filter((o) => o.x >= 0 && o.y >= 0
        && o.x < map.width * EDITOR_TILE && o.y < map.height * EDITOR_TILE);
    const res = insertObjects(map, objs, opts);
    return { ...res, tiles, label: spec.label, w: spec.w, h: spec.h };
}

export function applyStamp(map, id, tx, ty, opts = {}) {
    const spec = stampSpec(id);
    if (!spec) return null;
    return applyTemplateSpec(map, spec, tx, ty, opts);
}

// ---------- user templates (save a selection, local only) ----------
// A region clipboard becomes a reusable template spec: sparse
// tiles (empty cells merge into existing terrain, stamp-style,
// unlike paste which overwrites) + objects in tile coords.
// Stored in localStorage by editor.js as versioned JSON;
// everything read back is sanitized here with caps/allowlists
// because localStorage is untrusted input like any shared map.
// User text (template name, sign text) is clamped and stripped
// of <> and only ever rendered via textContent in the editor.

export const USER_TEMPLATE_CAPS = {
    count: 12, w: 64, h: 64, tiles: 8192, objects: 256,
    name: 32, props: 12, text: 200,
};

export function clipboardToSpec(clip, label = 'My template') {
    if (!clip) return null;
    const tiles = [];
    for (const layer of TILE_LAYERS) {
        const cells = clip.layers[layer] ?? [];
        for (let y = 0; y < clip.h; y++) {
            for (let x = 0; x < clip.w; x++) {
                const gid = cells[y * clip.w + x] >>> 0;
                if (gid) tiles.push([layer, x, y, gid]);
            }
        }
    }
    const objects = clip.objects.map((o) => {
        const out = {
            name: o.name,
            tx: (o.x - EDITOR_TILE / 2) / EDITOR_TILE,
            ty: (o.y - EDITOR_TILE / 2) / EDITOR_TILE,
            rotation: o.rotation || 0,
        };
        if (o.properties) out.props = clone(o.properties);
        if (o.text?.text) out.text = String(o.text.text);
        return out;
    });
    return {
        id: null, label, kind: 'user',
        w: clip.w, h: clip.h, tiles, objects,
    };
}

const cleanUserText = (v, max) => String(v ?? '')
    .replace(/[<>]/g, '').trim().slice(0, max);

// Sanitize one raw user template. allowedNames = palette spawn
// names (editor.js owns the registry). Returns a spec-shaped
// template {id, label, kind:'user', w, h, tiles, objects} or
// null when the shape is unusable; individual bad tiles/
// objects/props are dropped, counts capped.
export function sanitizeUserTemplate(raw, allowedNames) {
    if (!raw || typeof raw !== 'object') return null;
    const w = Math.floor(raw.w);
    const h = Math.floor(raw.h);
    if (!Number.isInteger(w) || !Number.isInteger(h)
        || w < 1 || h < 1
        || w > USER_TEMPLATE_CAPS.w || h > USER_TEMPLATE_CAPS.h) {
        return null;
    }
    const label = cleanUserText(raw.label ?? raw.name,
        USER_TEMPLATE_CAPS.name) || 'My template';
    const id = cleanUserText(raw.id, 40)
        .replace(/[^A-Za-z0-9_-]/g, '') || null;
    const tiles = [];
    for (const t of (Array.isArray(raw.tiles) ? raw.tiles : [])
        .slice(0, USER_TEMPLATE_CAPS.tiles)) {
        if (!Array.isArray(t) || t.length !== 4) continue;
        const [layer, x, y, gidRaw] = t;
        if (!TILE_LAYERS.includes(layer)) continue;
        if (!Number.isInteger(x) || !Number.isInteger(y)
            || x < 0 || y < 0 || x >= w || y >= h) continue;
        const gid = gidRaw >>> 0;
        const base = gid & 0x1fffffff;
        if (base < 1 || base > 900) continue;
        tiles.push([layer, x, y, gid]);
    }
    const objects = [];
    for (const o of (Array.isArray(raw.objects) ? raw.objects : [])
        .slice(0, USER_TEMPLATE_CAPS.objects)) {
        if (!o || typeof o !== 'object') continue;
        if (!allowedNames?.has(o.name)) continue;
        if (!Number.isFinite(o.tx) || !Number.isFinite(o.ty)
            || o.tx < -2 || o.ty < -2
            || o.tx > w + 2 || o.ty > h + 2) continue;
        const out = {
            name: o.name,
            tx: Math.round(o.tx * 100) / 100,
            ty: Math.round(o.ty * 100) / 100,
            rotation: Number.isFinite(o.rotation)
                ? Math.max(-360, Math.min(360, o.rotation)) : 0,
        };
        if (Array.isArray(o.props)) {
            const props = [];
            for (const p of o.props.slice(0, USER_TEMPLATE_CAPS.props)) {
                if (!p || typeof p.name !== 'string'
                    || !p.name || p.name.length > 32) continue;
                const v = p.value;
                const ok = typeof v === 'boolean'
                    || (Number.isFinite(v)
                        && Math.abs(v) <= 100000)
                    || (typeof v === 'string' && v.length <= 128
                        && !/[<>]/.test(v));
                if (!ok) continue;
                props.push({
                    name: p.name,
                    type: ['string', 'int', 'float', 'bool']
                        .includes(p.type) ? p.type : 'string',
                    value: v,
                });
            }
            if (props.length) out.props = props;
        }
        if (typeof o.text === 'string' && o.text) {
            out.text = cleanUserText(o.text, USER_TEMPLATE_CAPS.text);
        }
        objects.push(out);
    }
    if (!tiles.length && !objects.length) return null;
    return { id, label, kind: 'user', w, h, tiles, objects };
}

// Versioned localStorage envelope: {v:1, templates:[...]}.
// Parse is total: corrupt/foreign data yields [].
export function parseUserTemplates(json, allowedNames) {
    try {
        const raw = typeof json === 'string' ? JSON.parse(json) : json;
        if (!raw || raw.v !== 1 || !Array.isArray(raw.templates)) {
            return [];
        }
        return raw.templates
            .slice(0, USER_TEMPLATE_CAPS.count)
            .map((t) => sanitizeUserTemplate(t, allowedNames))
            .filter(Boolean);
    } catch {
        return [];
    }
}

export function serializeUserTemplates(templates) {
    return JSON.stringify({
        v: 1,
        templates: (templates ?? [])
            .slice(0, USER_TEMPLATE_CAPS.count)
            .map((t) => ({
                id: t.id, label: t.label, w: t.w, h: t.h,
                tiles: t.tiles, objects: t.objects,
            })),
    });
}

// ---------- starter blueprint ----------

// One-click editable skeleton: a procgen map (serpentine chunk
// route, spawn, checkpoints, finish, hazards, enemies) from a
// deterministic seed, handed over as ordinary tiles/objects to
// carve up. Same seed = same blueprint on every client. The
// caller replaces the current map (undo keeps it) and the
// beat-it-to-publish rule applies unchanged.
export function generateStarterBlueprint(seed = 'starter-1') {
    const clean = String(seed || 'starter-1').trim().slice(0, 40)
        || 'starter-1';
    const map = generateProcMap(clean);
    const sign = objectsOf(map).find((o) => o.name === 'spawnText');
    if (sign) {
        sign.text = {
            text: `STARTER BLUEPRINT ${clean} — make it yours`,
            wrap: true,
        };
    }
    return map;
}

// ---------- design overlay ----------

// Aggro/attack ranges read from the enemy classes (px). The
// base chase gate is 450px with |dy| < 80 and LOS (see
// _baseEnemy.js); ranged/charge classes carry their own range
// fields. Bosses are exempt from the LOS initiation gate and
// fight arena-wide, so they get a wide ring, labelled as such
// in the UI. Unknown enemies fall back to the base chase range.
export const AGGRO_RANGES = {
    spawnTurret: 750, spawnSpitter: 520, spawnNeedler: 900,
    spawnCharger: 380, spawnPercher: 460,
};
export const AGGRO_DEFAULT = 450;
export const AGGRO_BOSS = 640;
const isBossName = (name) => /spawnBoss|spawnMiniboss/.test(name);

// Jump envelope, observed from the shipped jump (rise 144.5px,
// run speed 250px/s): a surface up to 4 tiles higher is
// landable within 4 columns, same/lower surfaces within 6-7
// columns. Indicator only — flap/wall-run routes are not
// modelled, so "unreachable" means "no plain jump gets here".
const JUMP_RISE = 4;
const JUMP_DX_UP = 4;
const JUMP_DX_FLAT = 6;
const JUMP_DX_DROP = 7;
const BLIND_DROP_TILES = 8;
const AGGRO_CAP = 80;

// Toggleable design overlay data. Computed on demand (toggle /
// debounced edit), never per frame; the renderer culls to the
// viewport. enemyNames is the editor's ENEMY_SPAWN_NAMES set so
// the palette registry stays the single source of truth.
export function computeDesignOverlay(map, enemyNames = new Set()) {
    const { width: w, height: h } = map;
    const walls = layerOf(map, 'walls')?.data ?? [];
    const walls2 = layerOf(map, 'walls2')?.data ?? [];
    const solid = (x, y) => {
        if (y >= h || x < 0 || x >= w) return true;
        if (y < 0) return false;
        return !!(walls[y * w + x] || walls2[y * w + x]);
    };
    const wallOnly = (x, y) =>
        x >= 0 && x < w && y >= 0 && y < h && !!walls[y * w + x];

    // Standable surfaces: stone with body room above (>= 3 clear
    // tiles; the clearance overlay separately wants 4).
    const surfacesByCol = Array.from({ length: w }, () => []);
    const surfaces = [];
    for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
            if (!wallOnly(x, y) || solid(x, y - 1)) continue;
            let clear = 0;
            while (clear < 3 && !solid(x, y - 1 - clear)) clear++;
            if (clear < 3) continue;
            const s = { x, y };
            surfaces.push(s);
            surfacesByCol[x].push(s);
        }
    }

    // Reach BFS from the surface under the spawn.
    const reach = new Set();
    const spawn = objectsOf(map).find((o) => o.name === 'spawnPlayer');
    if (spawn && surfaces.length) {
        const sx = Math.floor(spawn.x / EDITOR_TILE);
        const sy = Math.floor(spawn.y / EDITOR_TILE);
        let start = null;
        for (let y = sy; y < h && !start; y++) {
            start = surfacesByCol[sx]?.find((s) => s.y >= y) ?? null;
        }
        if (!start) {
            start = surfaces.reduce((best, s) =>
                Math.hypot(s.x - sx, s.y - sy)
                    < Math.hypot(best.x - sx, best.y - sy) ? s : best);
        }
        const queue = [start];
        reach.add(`${start.x},${start.y}`);
        while (queue.length) {
            const cur = queue.pop();
            for (let dx = -JUMP_DX_DROP; dx <= JUMP_DX_DROP; dx++) {
                const col = surfacesByCol[cur.x + dx];
                if (!col) continue;
                for (const s of col) {
                    const key = `${s.x},${s.y}`;
                    if (reach.has(key)) continue;
                    const rise = cur.y - s.y;
                    const adx = Math.abs(dx);
                    const ok = rise > 0
                        ? rise <= JUMP_RISE && adx <= JUMP_DX_UP
                        : rise === 0 ? adx <= JUMP_DX_FLAT
                            : adx <= JUMP_DX_DROP;
                    // Walking sideways along a floor is dx=1, rise=0.
                    if (ok) { reach.add(key); queue.push(s); }
                }
            }
        }
    }
    const unreachable = surfaces.filter((s) => !reach.has(`${s.x},${s.y}`));

    // Blind drops: a surface edge you can walk off where the
    // fall is deep (> 8 tiles to the next solid), into lava
    // from height, or out of the world — the landing is off the
    // bottom of a phone screen when you commit.
    const blindDrops = [];
    const seenDrop = new Set();
    for (const s of surfaces) {
        for (const dx of [-1, 1]) {
            const nx = s.x + dx;
            if (nx < 0 || nx >= w) continue;
            if (solid(nx, s.y - 1) || solid(nx, s.y - 2)) continue;
            // A surface at about this level next door = walkable.
            if (surfacesByCol[nx].some((t) => Math.abs(t.y - s.y) <= 2)) {
                continue;
            }
            let landing = 'void';
            let drop = h - s.y;
            for (let y = s.y; y < h; y++) {
                if (walls2[y * w + nx]) { landing = 'lava'; drop = y - s.y; break; }
                if (walls[y * w + nx]) { landing = 'deep'; drop = y - s.y; break; }
            }
            const blind = landing === 'void' || drop > BLIND_DROP_TILES
                || (landing === 'lava' && drop >= 6);
            const key = `${nx},${s.y}`;
            if (blind && !seenDrop.has(key)) {
                seenDrop.add(key);
                blindDrops.push({ x: nx, y: s.y, drop, landing });
            }
        }
    }

    // Aggro/LOS cones: raycast 24 directions from each placed
    // enemy/boss, truncated by `walls` tiles only (the LOS rule:
    // lava does not block sight). Capped for phone perf; the
    // count of skipped enemies is reported, never silent.
    const enemies = objectsOf(map).filter((o) => enemyNames.has(o.name));
    const aggro = [];
    for (const o of enemies.slice(0, AGGRO_CAP)) {
        const boss = isBossName(o.name);
        const range = boss ? AGGRO_BOSS
            : (AGGRO_RANGES[o.name] ?? AGGRO_DEFAULT);
        const polygon = [];
        for (let i = 0; i < 24; i++) {
            const a = i / 24 * Math.PI * 2;
            let d = range;
            for (let step = 16; step <= range; step += 16) {
                const px = o.x + Math.cos(a) * step;
                const py = o.y + Math.sin(a) * step;
                if (wallOnly(Math.floor(px / EDITOR_TILE),
                    Math.floor(py / EDITOR_TILE))) {
                    d = Math.max(0, step - 16);
                    break;
                }
            }
            polygon.push([o.x + Math.cos(a) * d, o.y + Math.sin(a) * d]);
        }
        aggro.push({ name: o.name, x: o.x, y: o.y, range, boss, polygon });
    }

    return {
        reach, unreachable, blindDrops, aggro,
        aggroSkipped: Math.max(0, enemies.length - AGGRO_CAP),
        surfaceCount: surfaces.length,
    };
}

// ---------- ghost-run analysis ----------

// The play-test ghost is sampled at 10Hz: entries are [x, y],
// null (pen lift: teleport/respawn/cursor start), or ['d', x, y]
// (explicit death marker written by EditorLevel on a death
// restart). Analysis marks death points and slowdowns — windows
// where 2 seconds of samples barely move (stuck, fighting, or
// reading the room) — so edit mode can highlight where the run
// hurt. Legacy ghosts (no 'd' markers) infer a death/teleport
// from a null break with a > 400px jump across it.
export function analyzeGhost(points) {
    const deaths = [];
    const slowdowns = [];
    let samples = 0;
    let segment = []; // {x, y, index}
    const flushSegment = () => {
        if (segment.length >= 20) {
            const windows = [];
            for (let i = 0; i + 19 < segment.length; i++) {
                const a = segment[i];
                const b = segment[i + 19];
                if (Math.hypot(b.x - a.x, b.y - a.y) < 48) windows.push(i);
            }
            // Cluster overlapping slow windows into one highlight.
            let cluster = null;
            const pushCluster = () => {
                if (!cluster) return;
                const mid = segment[Math.floor(
                    (cluster.start + cluster.end + 19) / 2)];
                slowdowns.push({
                    x: mid.x, y: mid.y,
                    seconds: Math.round(
                        (cluster.end + 19 - cluster.start) / 10 * 10) / 10,
                    index: mid.index,
                });
                cluster = null;
            };
            for (const i of windows) {
                if (cluster && i <= cluster.end + 20) cluster.end = i;
                else { pushCluster(); cluster = { start: i, end: i }; }
            }
            pushCluster();
        }
        segment = [];
    };
    let lastSample = null;   // last [x, y] seen, across breaks
    let afterBreak = false;
    (points || []).forEach((pt, index) => {
        if (Array.isArray(pt) && pt[0] === 'd'
            && Number.isFinite(pt[1]) && Number.isFinite(pt[2])) {
            deaths.push({ x: pt[1], y: pt[2], index, inferred: false });
            return;
        }
        if (!Array.isArray(pt) || !Number.isFinite(pt[0])
            || !Number.isFinite(pt[1])) {
            flushSegment();
            afterBreak = true;
            return;
        }
        if (afterBreak && lastSample
            && Math.hypot(pt[0] - lastSample[0], pt[1] - lastSample[1]) > 400
            && !deaths.some((d) => Math.hypot(
                d.x - lastSample[0], d.y - lastSample[1]) < 2)) {
            deaths.push({
                x: lastSample[0], y: lastSample[1], index, inferred: true,
            });
        }
        afterBreak = false;
        samples++;
        segment.push({ x: pt[0], y: pt[1], index });
        lastSample = pt;
    });
    flushSegment();
    return { deaths, slowdowns, samples };
}

// ---------- Editor Studio (Pillar 5): wiring, encounters,
// biomes, flow stats ----------
//
// Wiring model: the shipped signal bus (puzzlePieces.js) already
// persists a `link` string property on switches/plates/doors and
// syncs it host-authoritatively. Studio extends the same link to
// more pieces instead of inventing a second format:
//   sources (drive a link ON): spawnSwitch, spawnPressurePlate,
//     spawnAmbushTrigger (enemies in its zone all dead),
//     spawnEncounterZone (waves cleared)
//   targets (react to a link): spawnDoor (gate), spawnSpawner
//     (emits enemies on the rising edge), spawnSpikes /
//     spawnLaser (hazard live only while ON, `invert` flips).
// A wire is just "source and target share a link id", so old maps,
// paste link-remapping and the MP puzzle snapshot all keep working.

export const WIRE_SOURCES = new Set([
    'spawnSwitch', 'spawnPressurePlate',
    'spawnAmbushTrigger', 'spawnEncounterZone',
    'spawnCoopModule', // drives its link ON when cleared
]);
export const WIRE_TARGETS = new Set([
    'spawnDoor', 'spawnSpawner', 'spawnSpikes', 'spawnLaser',
]);
// Pieces that spawn/track enemies: banned from race maps exactly
// like enemy spawns (mirrors in editor.js / _basegame.js /
// server/mapValidation.js).
export const STUDIO_RACE_BANNED = new Set([
    'spawnSpawner', 'spawnAmbushTrigger', 'spawnEncounterZone',
    'spawnCoopModule',
]);

// Encounter module keys (spawnCoopModule `module` prop) and
// caps. Mirrors of MODULE_KEYS / MODULE_BOSS_BEARING in
// coopEncounters.js and the server allowlist in
// server/mapValidation.js — audited by tools/test_editor.mjs.
export const MODULE_KEYS = [
    'twinBells', 'crossfirePlates', 'lanternEscort',
    'dividedChoir', 'torchRelay', 'wardSiege', 'mirrorHunt',
    'signalPlates', 'vaultRelay', 'seesawPlates', 'emberRelay',
    'beaconPlates', 'shadowRelay', 'boss',
];
export const MODULE_BOSS_BEARING = new Set(['dividedChoir', 'boss']);
export const MODULE_CAPS = { modules: 4, bossBearing: 2 };

// Short enemy type names a spawner / encounter wave may name.
// Mirror of the runtime table in puzzlePieces.js (WIRE_ENEMY_TYPES)
// and the server allowlist in mapValidation.js — keep in sync;
// tools/test_editor.mjs audits the three lists against each other.
export const WIRE_ENEMY_TYPES = [
    'duck', 'bat', 'charger', 'bomber', 'turret', 'spitter',
    'swarmer', 'splitter', 'harrier', 'aegis', 'wisp', 'needler',
    'percher', 'serpent', 'bellcrab', 'strider', 'spool', 'cinder',
    'tick', 'gloam', 'clapper', 'mirrorling', 'latch', 'sunman',
    'kite', 'anvil', 'metronome', 'prism', 'urchin',
    'gimbal', 'plumb', 'trestle', 'abacus',
    'pennant', 'sluice', 'trowel', 'kiln', 'bellows', 'quill', 'cistern', 'moth',
    'funnel', 'sickle', 'beacon', 'cart',
];
export const WIRE_BOSS_TYPES = [
    'boss', 'miniboss',
    ...Array.from({ length: 44 }, (_, i) => `boss${i + 2}`),
];
const WIRE_ENEMY_SET = new Set(WIRE_ENEMY_TYPES);
const WIRE_BOSS_SET = new Set(WIRE_BOSS_TYPES);
export const isWireEnemyType = (t) => WIRE_ENEMY_SET.has(t);
export const isWireBossType = (t) => WIRE_BOSS_SET.has(t);

// Encounter caps (server enforces the same numbers).
export const ENCOUNTER_CAPS = {
    waves: 5, perWave: 12, total: 30, bosses: 2,
    zones: 8, spawners: 32, ambushes: 16,
    modules: 4, bossModules: 2,
};

// Parse a waves spec "duck:3,turret;tick:2" (';' = next wave,
// ',' = group, ':n' = count, default 1) into
// [[{type, count, boss}], ...]. Returns {waves, total, bosses}
// or {error}. Untrusted input: strict allowlist + caps, no eval,
// unknown tokens are an error, never silently dropped.
export function parseEncounterWaves(spec) {
    if (typeof spec !== 'string' || !spec.trim()) {
        return { error: 'waves spec is empty' };
    }
    if (spec.length > 128) return { error: 'waves spec too long (max 128 chars)' };
    const waveStrs = spec.split(';').map((s) => s.trim()).filter(Boolean);
    if (!waveStrs.length) return { error: 'waves spec is empty' };
    if (waveStrs.length > ENCOUNTER_CAPS.waves) {
        return { error: `too many waves (max ${ENCOUNTER_CAPS.waves})` };
    }
    const waves = [];
    let total = 0;
    let bosses = 0;
    for (const waveStr of waveStrs) {
        const wave = [];
        let waveTotal = 0;
        for (const token of waveStr.split(',').map((s) => s.trim()).filter(Boolean)) {
            const m = token.match(/^([a-z][a-z0-9]*)(?::(\d{1,2}))?$/);
            if (!m) return { error: `bad wave token "${token.slice(0, 24)}"` };
            const type = m[1];
            const boss = isWireBossType(type);
            if (!boss && !isWireEnemyType(type)) {
                return { error: `unknown enemy type "${type.slice(0, 24)}"` };
            }
            const count = m[2] === undefined ? 1 : Number(m[2]);
            if (!Number.isInteger(count) || count < 1 || count > ENCOUNTER_CAPS.perWave) {
                return { error: `count for ${type} must be 1..${ENCOUNTER_CAPS.perWave}` };
            }
            if (boss && count > 1) return { error: `boss ${type} count must be 1` };
            wave.push({ type, count, boss });
            waveTotal += count;
            total += count;
            if (boss) bosses += count;
        }
        if (!wave.length) return { error: 'empty wave in spec' };
        if (waveTotal > ENCOUNTER_CAPS.perWave) {
            return { error: `wave too big (max ${ENCOUNTER_CAPS.perWave} enemies)` };
        }
        waves.push(wave);
    }
    if (total > ENCOUNTER_CAPS.total) {
        return { error: `too many enemies total (max ${ENCOUNTER_CAPS.total})` };
    }
    if (bosses > ENCOUNTER_CAPS.bosses) {
        return { error: `too many bosses (max ${ENCOUNTER_CAPS.bosses})` };
    }
    return { waves, total, bosses };
}

export function formatEncounterWaves(waves) {
    return waves.map((wave) => wave
        .map(({ type, count }) => (count > 1 ? `${type}:${count}` : type))
        .join(',')).join(';');
}

const linkProp = (o) => propOf(o, 'link')?.value;
const cleanLink = (v) => String(v ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);

// Every wire in the map, grouped by link: sources drive it,
// targets react. Unlinked pieces (no/empty link) are skipped —
// a door with no link still defaults to 'a' at runtime, which the
// editor validation warns about separately.
export function listWires(map) {
    const byLink = new Map();
    for (const o of objectsOf(map)) {
        const isSource = WIRE_SOURCES.has(o.name);
        const isTarget = WIRE_TARGETS.has(o.name);
        if (!isSource && !isTarget) continue;
        const link = cleanLink(linkProp(o));
        if (!link) continue;
        if (!byLink.has(link)) {
            byLink.set(link, { link, sources: [], targets: [] });
        }
        byLink.get(link)[isSource ? 'sources' : 'targets'].push(o);
    }
    return [...byLink.values()];
}

// Link colour: same hash + palette as puzzlePieces.linkColor, so
// the editor wire matches the in-game link label colour.
const LINK_COLORS_CSS = ['#38bdf8', '#f472b6', '#facc15', '#4ade80',
    '#a78bfa', '#fb923c', '#2dd4bf', '#f87171'];
export function wireColor(link) {
    let h = 0;
    for (const c of String(link)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return LINK_COLORS_CSS[h % LINK_COLORS_CSS.length];
}

// Wire a source object to a target object (by object id). The
// pair ends up sharing one link: the source's existing link wins
// (so wiring a second gate to a switch joins its circuit), else
// the target's, else a fresh wire-N that collides with nothing.
// Wiring a key door converts it to a link door (key prop removed)
// — the caller surfaces that in the status line. Returns
// {link, convertedKeyDoor} or {error}. Caller pushes undo first.
export function wireObjects(map, sourceId, targetId) {
    const objs = objectsOf(map);
    const source = objs.find((o) => o.id === sourceId);
    const target = objs.find((o) => o.id === targetId);
    if (!source || !target) return { error: 'wire endpoints not found' };
    if (source === target) return { error: 'cannot wire an object to itself' };
    if (!WIRE_SOURCES.has(source.name)) {
        return { error: `${source.name} cannot drive a wire` };
    }
    if (!WIRE_TARGETS.has(target.name)) {
        return { error: `${target.name} cannot receive a wire` };
    }
    let link = cleanLink(linkProp(source)) || cleanLink(linkProp(target));
    if (!link) {
        const used = new Set(objs.flatMap((o) =>
            (o.properties || [])
                .filter((p) => p.name === 'link' || p.name === 'key')
                .map((p) => String(p.value))));
        let n = 1;
        while (used.has(`wire-${n}`)) n++;
        link = `wire-${n}`;
    }
    setProp(source, 'link', 'string', link);
    let convertedKeyDoor = false;
    if (target.name === 'spawnDoor' && propOf(target, 'key')?.value) {
        target.properties = (target.properties || [])
            .filter((p) => p.name !== 'key');
        convertedKeyDoor = true;
    }
    setProp(target, 'link', 'string', link);
    return { link, convertedKeyDoor };
}

// Remove an object's link (and a door's key is left alone —
// unwiring a key door keeps it a key door). Returns true if a
// link was removed. Caller pushes undo first.
export function unwireObject(map, objectId) {
    const obj = objectsOf(map).find((o) => o.id === objectId);
    if (!obj || !propOf(obj, 'link')) return false;
    obj.properties = obj.properties.filter((p) => p.name !== 'link');
    if (!obj.properties.length) delete obj.properties;
    return true;
}

// ---------- biome themes + auto-trim ----------

// One-click themes. Geometry-preserving by construction: applyBiome
// only rewrites the gid of existing full-coverage wall tiles (same
// cells solid, flip flags kept) and autoTrim only writes the
// non-colliding decor layer (layer2). Wall gids are shipped-map
// full-coverage tiles (verified coverage 1.0 on the tilesheet);
// trim gids are partial-coverage decor from shipped layer2 use.
export const BIOMES = {
    ruins: {
        label: 'Ruins', walls: [157, 158, 186], trim: 218,
        blurb: 'weathered stone, moss trim',
    },
    crystal: {
        label: 'Crystal', walls: [182, 183, 270], trim: 95,
        blurb: 'deep blue stone, shard trim',
    },
    clockwork: {
        label: 'Clockwork', walls: [211, 212, 244], trim: 73,
        blurb: 'brass-brown stone, gear-grass trim',
    },
    ember: {
        label: 'Ember', walls: [98, 99, 100], trim: 241,
        blurb: 'kiln-orange stone, ash trim',
    },
    void: {
        label: 'Void', walls: [282, 279, 487], trim: 125,
        blurb: 'near-black stone, cold trim',
    },
};
export const BIOME_IDS = Object.keys(BIOMES);
// Full-coverage wall gids a biome pass may re-skin. Anything else
// (grass tops, edges, lava, hand-picked art) is left exactly as
// placed — the pass must never eat deliberate tile art.
const RESKINNABLE_WALL_GIDS = new Set([
    98, 99, 100, 101, 155, 157, 158, 182, 183, 185, 186,
    198, 199, 200, 211, 212, 213, 244, 270, 279, 282, 487,
]);
const TRIM_GIDS = new Set(Object.values(BIOMES).map((b) => b.trim));

export function mapBiome(map) {
    const prop = (Array.isArray(map.properties) ? map.properties : [])
        .find((p) => p?.name === 'biome');
    return BIOMES[prop?.value] ? prop.value : null;
}

function setMapBiome(map, biomeId) {
    const props = (Array.isArray(map.properties) ? map.properties : [])
        .filter((p) => p?.name !== 'biome');
    props.push({ name: 'biome', type: 'string', value: biomeId });
    map.properties = props;
}

// Deterministic per-cell pick so re-applying a biome is stable
// (same map in = same map out, no shimmer between applies).
const cellHash = (x, y) => {
    let h = (x * 374761393 + y * 668265263) >>> 0;
    h = (h ^ (h >> 13)) >>> 0;
    return h;
};

// Apply a biome: record it on the map and re-skin plain wall
// tiles. Returns {changed} tile count, or null for a bad id.
// Caller pushes undo first.
export function applyBiome(map, biomeId) {
    const biome = BIOMES[biomeId];
    if (!biome) return null;
    setMapBiome(map, biomeId);
    const walls = layerOf(map, 'walls')?.data ?? [];
    let changed = 0;
    for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
            const i = y * map.width + x;
            const raw = walls[i] >>> 0;
            const gid = raw & 0x1fffffff;
            if (!RESKINNABLE_WALL_GIDS.has(gid)) continue;
            const pick = biome.walls[cellHash(x, y) % biome.walls.length];
            const next = ((raw & ~0x1fffffff) | pick) >>> 0;
            if (next !== raw) { walls[i] = next; changed++; }
        }
    }
    return { changed, biome: biomeId };
}

// Auto-trim / decor pass: sparse decor tufts on top of wall
// surfaces (layer2 cell above a wall whose above-cell is empty),
// deterministic hash pattern (~1 in 3 surface cells). Only writes
// empty layer2 cells or cells holding another biome's trim gid,
// so hand-placed decor survives and switching biomes re-trims.
// Geometry-preserving: layer2 never collides. Returns {changed}.
export function autoTrimDecor(map, biomeId) {
    const biome = BIOMES[biomeId ?? mapBiome(map) ?? 'ruins'];
    if (!biome) return null;
    const walls = layerOf(map, 'walls')?.data ?? [];
    const walls2 = layerOf(map, 'walls2')?.data ?? [];
    const decorLayer = layerOf(map, 'layer2');
    if (!decorLayer) return null;
    const decor = decorLayer.data;
    let changed = 0;
    for (let y = 1; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
            const i = y * map.width + x;
            const above = (y - 1) * map.width + x;
            const isSurface = walls[i] && !walls[above] && !walls2[above];
            const existing = decor[above] & 0x1fffffff;
            if (!isSurface) {
                // Trim left floating by later edits: clear only
                // our own trim gids, never user decor.
                if (TRIM_GIDS.has(existing) && !walls[above]) {
                    decor[above] = 0;
                    changed++;
                }
                continue;
            }
            if (cellHash(x, y) % 3 !== 0) {
                if (TRIM_GIDS.has(existing)) { decor[above] = 0; changed++; }
                continue;
            }
            if (existing && !TRIM_GIDS.has(existing)) continue;
            if (decor[above] !== biome.trim) {
                decor[above] = biome.trim;
                changed++;
            }
        }
    }
    return { changed, biome: biomeId ?? mapBiome(map) ?? 'ruins' };
}

// ---------- live flow / difficulty stats ----------

// Flow HUD numbers. The reachability half reuses the design
// overlay's plain-jump model (walk / fall / one ground jump —
// flap and wall-run routes are NOT modelled, and the UI labels
// it as such). Clear-time is a rough planning estimate, not a
// promise: route distance at run speed + per-enemy/boss/door
// allowances. Pure + cheap enough for the debounced edit tick.
export function computeFlowStats(map, enemyNames = new Set()) {
    const objs = objectsOf(map);
    const overlay = computeDesignOverlay(map, enemyNames);
    const enemies = objs.filter((o) => enemyNames.has(o.name));
    const bosses = enemies.filter((o) => isBossName(o.name));
    const doors = objs.filter((o) => o.name === 'spawnDoor');
    const checkpoints = objs.filter((o) => o.name === 'spawnCheckpoint');
    const spawn = objs.find((o) => o.name === 'spawnPlayer');
    const finish = objs.find((o) => o.name === 'spawnFinishLine');

    // Route length: spawn->finish straight-line is a floor; the
    // reachable-surface span is a better proxy for a winding map.
    let routeTiles = 0;
    if (spawn && finish) {
        routeTiles = Math.hypot(finish.x - spawn.x, finish.y - spawn.y)
            / EDITOR_TILE;
    }
    const RUN_TILES_PER_SEC = 250 / EDITOR_TILE; // shipped run speed
    const estSeconds = Math.round(
        routeTiles / RUN_TILES_PER_SEC * 1.6   // winding/jump factor
        + (enemies.length - bosses.length) * 2.5
        + bosses.length * 25
        + doors.length * 3
        + objs.filter((o) => o.name === 'spawnEncounterZone').length * 20);

    // Enemy density: per 100 standable surface tiles, plus the
    // hottest 20x12-tile window (a spike the average hides).
    const density = overlay.surfaceCount
        ? Math.round(enemies.length / overlay.surfaceCount * 1000) / 10
        : 0;
    let hottest = 0;
    const WIN_W = 20;
    const WIN_H = 12;
    for (const o of enemies) {
        const n = enemies.filter((q) =>
            Math.abs(q.x - o.x) <= WIN_W * EDITOR_TILE / 2
            && Math.abs(q.y - o.y) <= WIN_H * EDITOR_TILE / 2).length;
        if (n > hottest) hottest = n;
    }

    const warnings = [];
    if (!spawn) warnings.push('no spawn placed');
    if (!finish) warnings.push('no finish placed');
    if (overlay.blindDrops.length) {
        warnings.push(`${overlay.blindDrops.length} blind drop`
            + `${overlay.blindDrops.length === 1 ? '' : 's'} (landing off-screen)`);
    }
    if (overlay.unreachable.length) {
        warnings.push(`${overlay.unreachable.length} surface`
            + `${overlay.unreachable.length === 1 ? '' : 's'} unreachable `
            + 'by plain jump (flap/wall-run not modelled)');
    }
    if (hottest >= 8) {
        warnings.push(`enemy spike: ${hottest} in one screen-ish window`);
    }
    if (routeTiles > 120 && checkpoints.length === 0) {
        warnings.push('long route with no checkpoint');
    }
    const wires = listWires(map);
    for (const wire of wires) {
        if (wire.targets.length && !wire.sources.length) {
            warnings.push(`wire "${wire.link}" has targets but no source`);
        }
        if (wire.sources.length && !wire.targets.length) {
            warnings.push(`wire "${wire.link}" drives nothing`);
        }
    }
    return {
        estSeconds,
        routeTiles: Math.round(routeTiles),
        enemyCount: enemies.length,
        bossCount: bosses.length,
        densityPer100Surfaces: density,
        hottestWindow: hottest,
        blindDrops: overlay.blindDrops.length,
        unreachableSurfaces: overlay.unreachable.length,
        surfaceCount: overlay.surfaceCount,
        warnings,
        model: 'plain-jump (walk/fall/one jump; no flap/wall-run)',
    };
}
