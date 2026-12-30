// puzzlePieces.js — interaction level objects for handmade puzzle
// maps (Portal-2-in-2D grammar): switches, pressure plates, doors,
// moving platforms, keys/locks, spike hazards. Fans (booster.js) and
// linked portals (portal.js, momentum-preserving) already existed;
// these pieces complete the set and share one signal bus.
//
// Property schema (Tiled object properties; all clamped — maps are
// untrusted input):
//   spawnSwitch        link:str, duration:sec 0=latching toggle,
//                      >0 = timed (auto-off after N sec)
//   spawnPressurePlate link:str, hold:sec kept on after release
//   spawnDoor          link:str, height:tiles (default 4),
//                      invert:bool (starts open), key:str (locked
//                      door: opens permanently for that key id,
//                      ignores link)
//   spawnMovingPlatform dx,dy:tiles travel, period:sec full cycle,
//                      width:tiles (default 3), phase:0..1
//   spawnKey           link:str key id (scene-only, never persists)
//   spawnSpikes        width:tiles, damage (default 5)
//   spawnCrumbleFloor  width:tiles, delay:sec stood-on before it
//                      falls (default 0.9), respawn:sec (default 3)
// Editor Studio (Pillar 5) extends the same link bus:
//   spawnSpawner       link:str, enemy:short type, count:1..8,
//                      interval:sec between spawns — emits on the
//                      link's rising edge (host only; the enemies
//                      broadcast like any host spawn)
//   spawnAmbushTrigger link:str, width/height:tiles — drives its
//                      link ON once every enemy placed inside its
//                      zone is dead (clear-the-zone trigger)
//   spawnEncounterZone link:str (may be empty), width/height:tiles,
//                      waves:"duck:3,turret;boss9" — entering locks
//                      visible side barriers, waves spawn in order,
//                      clearing unlocks and drives the link ON
//   spawnCoopModule    module:twinBells|crossfirePlates|
//                      lanternEscort|dividedChoir|torchRelay|
//                      wardSiege|mirrorHunt|signalPlates|
//                      vaultRelay|boss, boss:wire
//                      boss type (module=boss), link:str (may be
//                      empty), width/height:tiles — a real co-op
//                      / boss encounter module (Milestone B):
//                      entering starts the coopEncounters state
//                      machine anchored to the rect (solo-scaled
//                      alone, split-role with a partner), side
//                      barriers lock while anyone is inside,
//                      clearing unlocks and drives the link ON,
//                      failing unlocks and re-arms once everyone
//                      steps out (never a soft-lock).
//   spawnSpikes/spawnLaser gain optional link + invert: a wired
//                      hazard is live only while its link is ON
//                      (invert: live while OFF). No link = legacy
//                      always-live hazard.
//
// Object x/y is the centre of the placement tile (editor) — for a
// door that is the bottom tile, for a platform the top surface is
// y-16 (tile-aligned so the clearance validator's grounded checks
// line up). Link ids are drawn as coloured labels on every linked
// piece so the wiring is visible in-game, never invisible.
//
// Signals: a link is ON while any source (switch/plate) holds it.
// Keys live only in the scene bus — collecting one in an
// editor/community map writes nothing to the save.
//
// Multiplayer (2026-12-10): host-authoritative like boss state.
// The host broadcasts every piece's state row in its enemy-state
// packet (puzzleSnapshot below, ~12Hz full snapshot, so late
// joiners converge); non-hosts apply rows and route their own
// interactions (switch touch, plate press, key collect, key-door
// unlock, crumble stand) to the host as puzzleInteractRequest.
// Solo/offline the local client is host, so nothing changes.
import { getProperty } from "../myFunctions.js";
import { playSound } from "./soundUtils.js";
import {
    COOP_BY_KEY, MODULE_KEYS, createCoopState, tickCoop,
    setScaled, coopSnapshot, sanitizeCoopSnapshot,
    coopAnchorForRect,
} from "./coopEncounters.js";

const TILE = 32;

function clampNum(v, lo, hi, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, n));
}

function linkId(v, fallback = 'a') {
    const s = String(v ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
    return s || fallback;
}

const LINK_COLORS = [0x38bdf8, 0xf472b6, 0xfacc15, 0x4ade80,
    0xa78bfa, 0xfb923c, 0x2dd4bf, 0xf87171];
function linkColor(link) {
    let h = 0;
    for (const c of link) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return LINK_COLORS[h % LINK_COLORS.length];
}
const cssColor = (n) => `#${n.toString(16).padStart(6, '0')}`;

// --- signal bus ----------------------------------------------------
function getBus(scene) {
    if (scene.puzzleBus) return scene.puzzleBus;
    const bus = {
        sources: new Map(),   // link -> Set(sourceId)
        listeners: new Map(), // link -> Set(fn(on))
        keys: new Set(),
        updaters: new Set(),
        pieces: [],
        keyHud: null,
    };
    scene.puzzleBus = bus;
    const onUpdate = (time, delta) => {
        for (const fn of bus.updaters) fn(time, delta);
    };
    scene.events.on('update', onUpdate);
    scene.events.once('shutdown', () => {
        scene.events.off('update', onUpdate);
        if (scene.puzzleBus === bus) scene.puzzleBus = null;
    });
    return bus;
}

function signalOn(scene, link) {
    return (getBus(scene).sources.get(link)?.size ?? 0) > 0;
}

function setSignal(scene, link, source, on) {
    const bus = getBus(scene);
    let set = bus.sources.get(link);
    if (!set) { set = new Set(); bus.sources.set(link, set); }
    const was = set.size > 0;
    if (on) set.add(source); else set.delete(source);
    const now = set.size > 0;
    if (was !== now) {
        for (const fn of bus.listeners.get(link) ?? []) fn(now);
    }
}

function onSignal(scene, link, fn) {
    const bus = getBus(scene);
    let set = bus.listeners.get(link);
    if (!set) { set = new Set(); bus.listeners.set(link, set); }
    set.add(fn);
    fn(signalOn(scene, link));
}

// Exported for wired hazards outside this module (laserSprite.js):
// subscribe to a link (fires immediately with the current state).
export function onPuzzleSignal(scene, link, fn) {
    onSignal(scene, linkId(link), fn);
}

function refreshKeyHud(scene) {
    const bus = getBus(scene);
    const keys = [...bus.keys];
    if (!keys.length) { bus.keyHud?.setVisible(false); return; }
    if (!bus.keyHud) {
        bus.keyHud = scene.add.text(16, 150, '', {
            fontSize: '18px', color: '#fde68a', fontStyle: 'bold',
            backgroundColor: 'rgba(10,10,20,0.65)', padding: { x: 8, y: 4 },
        }).setScrollFactor(0).setDepth(1000);
    }
    bus.keyHud.setVisible(true)
        .setText(`🗝 ${keys.map((k) => k.slice(0, 8)).join('  ')}`);
}

function linkLabel(scene, x, y, link) {
    return scene.add.text(x, y, link.slice(0, 8), {
        fontSize: '13px', fontStyle: 'bold',
        color: cssColor(linkColor(link)),
        backgroundColor: 'rgba(10,10,20,0.7)', padding: { x: 4, y: 1 },
    }).setOrigin(0.5).setDepth(6);
}

let pieceSeq = 0;
function register(scene, piece, kind = null, x = 0, y = 0) {
    if (kind) {
        piece.netKind = kind;
        piece.netId = `${kind}:${Math.round(x)}:${Math.round(y)}`;
        piece.netX = x;
        piece.netY = y;
    }
    getBus(scene).pieces.push(piece);
}

const isAuthority = (scene) => !scene.network || scene.network.isHost();
function sendInteract(scene, piece, action) {
    scene.network?.socket?.emit('puzzleInteractRequest',
        { id: piece.netId, kind: piece.netKind, action });
}

// Host snapshot rows: {id, kind, state, t?}. State per kind:
// switch/plate/key 0|1, door 0 shut | 1 open | 2 key-unlocked,
// crumble 0 solid | 1 shaking | 2 gone. A timed switch that is on
// also carries t = ms remaining, so guests can run the same
// countdown (and auto-off if the host dies mid-timer).
//
// Cap: 128 rows per packet (~12Hz). A map with more pieces than
// that rotates its window each packet, so every piece still
// syncs within ceil(n/128) packets instead of pieces past the cap
// never syncing at all (the old flat 64 cap).
export const PUZZLE_ROW_CAP = 128;
export function puzzleSnapshot(scene) {
    const bus = scene.puzzleBus;
    const pieces = (bus?.pieces ?? []).filter((p) => p.netId);
    const rows = [];
    const start = pieces.length > PUZZLE_ROW_CAP
        ? (bus._snapOffset ?? 0) % pieces.length : 0;
    if (bus && pieces.length > PUZZLE_ROW_CAP) {
        bus._snapOffset = start + PUZZLE_ROW_CAP;
    }
    for (let i = 0; i < pieces.length && rows.length < PUZZLE_ROW_CAP; i++) {
        const piece = pieces[(start + i) % pieces.length];
        let state = null;
        if (piece.netKind === 'switch' || piece.netKind === 'plate') {
            state = piece.on ? 1 : 0;
        } else if (piece.netKind === 'door') {
            state = piece.unlocked ? 2 : (piece.wantOpen ? 1 : 0);
        } else if (piece.netKind === 'key') {
            state = piece.collected ? 1 : 0;
        } else if (piece.netKind === 'crumble') {
            state = piece.state === 'gone' ? 2
                : piece.state === 'shaking' ? 1 : 0;
        } else if (piece.netKind === 'spawner') {
            state = piece.lit ? 1 : 0;
        } else if (piece.netKind === 'ambush') {
            state = piece.cleared ? 1 : 0;
        } else if (piece.netKind === 'encounter') {
            state = piece.state === 'cleared' ? 2
                : piece.state === 'active' ? 1 : 0;
        } else if (piece.netKind === 'module') {
            state = piece.state === 'cleared' ? 2
                : piece.state === 'active' ? 1 : 0;
        }
        if (state === null) continue;
        const row = { id: piece.netId, kind: piece.netKind, state };
        if (piece.netKind === 'switch' && piece.on && piece.offAt) {
            row.t = Math.max(0, Math.round(piece.offAt - scene.time.now));
        }
        if (piece.netKind === 'encounter') {
            row.t = piece.waveIndex; // wave number rides in t
        }
        if (piece.netKind === 'module') {
            // Rich module snapshot (objective/roles/targets/
            // plates/lantern/shield) rides in m, throttled by
            // the piece to ~3Hz + on phase/message change; the
            // server allowlists/clamps the shape again.
            const m = piece.moduleSnapshotForWire?.();
            if (m) row.m = m;
        }
        rows.push(row);
    }
    return rows;
}

export function applyPuzzleSnapshot(scene, rows) {
    if (!Array.isArray(rows)) return;
    const pieces = scene.puzzleBus?.pieces ?? [];
    for (const row of rows.slice(0, PUZZLE_ROW_CAP)) {
        if (!row || typeof row.id !== 'string' || row.id.length > 48) continue;
        if (!Number.isInteger(row.state) || row.state < 0 || row.state > 2) continue;
        const t = Number.isFinite(row.t)
            ? Math.max(0, Math.min(120000, row.t)) : null;
        const piece = pieces.find((q) => q.netId === row.id
            && q.netKind === row.kind);
        piece?.applyNetState?.(row.state, t,
            row.kind === 'module' ? row.m : undefined);
    }
}

// Host applies a routed non-host interaction. The server stamps
// the sender's last known location (data.x/y); a guest further
// than ~150px from the piece (plus the piece's own half-extent,
// so standing at the end of a wide crumble floor or the top of a
// tall door still counts) is rejected — a forged interact can't
// flip switches across the map. No stamped location (old server)
// = no check, same as before.
export function applyPuzzleInteract(scene, data) {
    const pieces = scene.puzzleBus?.pieces ?? [];
    const piece = pieces.find((q) => q.netId === data.id
        && q.netKind === data.kind);
    if (!piece) return;
    if (Number.isFinite(data.x) && Number.isFinite(data.y)
        && Number.isFinite(piece.netX)) {
        const allowX = 150 + (piece.w ? piece.w / 2 : 0);
        const allowY = 150 + (piece.h ? piece.h / 2 : 0);
        if (Math.abs(data.x - piece.netX) > allowX
            || Math.abs(data.y - piece.netY) > allowY) return;
    }
    const now = scene.time.now;
    if (data.kind === 'switch' && data.action === 'touch') {
        // Guests re-send while standing in the zone (lost/rejected
        // touch recovery); toggle once per entry — a resend gap
        // over 1.2s means they stepped off and back on.
        const gap = now - (piece._guestTouchAt ?? -1e9);
        piece._guestTouchAt = now;
        if (gap > 1200) { piece.armed = true; piece.touch(); }
    } else if (data.kind === 'plate' && data.action === 'press') {
        // Explicit press/release (guests refresh press every
        // 500ms of THEIR game time): the host holds the plate
        // for 3s of ITS game time past the last refresh, so a
        // slower guest clock (loaded phone vs desktop host),
        // packet delay, or a brief host-failover flip can't
        // flicker it. Holds are PER GUEST, keyed by the
        // server-stamped sender: one guest stepping off must not
        // release the plate while another guest still stands on
        // it (the old single remoteUntil did exactly that). A
        // lost release / disconnect still times out in 3s. No
        // sender (old server) falls back to one shared hold.
        const sender = typeof data.sender === 'string' && data.sender
            ? data.sender.slice(0, 64) : 'guest';
        if (!piece.remoteHolds) piece.remoteHolds = new Map();
        if (piece.remoteHolds.has(sender) || piece.remoteHolds.size < 16) {
            piece.remoteHolds.set(sender, now + 3000);
        }
    } else if (data.kind === 'plate' && data.action === 'release') {
        const sender = typeof data.sender === 'string' && data.sender
            ? data.sender.slice(0, 64) : 'guest';
        piece.remoteHolds?.delete(sender);
    } else if (data.kind === 'key' && data.action === 'collect') {
        piece.collect();
    } else if (data.kind === 'door' && data.action === 'unlock') {
        piece.tryUnlock();
    } else if (data.kind === 'crumble' && data.action === 'stand') {
        piece.remoteStoodUntil = now + 450;
    } else if (data.kind === 'encounter' && data.action === 'enter') {
        piece.startEncounter();
    } else if (data.kind === 'module' && data.action === 'enter') {
        piece.startModule();
    }
}

// --- switch ---------------------------------------------------------
export class PuzzleSwitch {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.link = linkId(props.link);
        this.duration = clampNum(props.duration, 0, 120, 0);
        this.source = `switch${pieceSeq++}`;
        this.on = false;
        this.armed = true;
        this.lastTouch = -1e9;
        this.timer = null;
        register(scene, this, 'switch', x, y);

        const color = linkColor(this.link);
        this.gfx = scene.add.graphics().setDepth(5);
        this.draw(color);
        this.gfx.setPosition(x, y);
        this.label = linkLabel(scene, x, y - 44, this.link);
        this.zone = scene.add.zone(x, y, 56, 72);
        scene.physics.add.existing(this.zone, true);
        this.overlap = scene.physics.add.overlap(scene.player, this.zone,
            () => this.touch());
        const bus = getBus(scene);
        const tick = (time) => {
            if (time - this.lastTouch > 200) this.armed = true;
        };
        bus.updaters.add(tick);
        scene.events.once('shutdown', () => {
            bus.updaters.delete(tick);
            this.timer?.remove();
            this.gfx.destroy(); this.label.destroy();
            this.zone.destroy(); this.overlap.destroy();
        });
    }

    draw(color) {
        const g = this.gfx;
        g.clear();
        // Pedestal + lever; lever flips side with state.
        g.fillStyle(0x334155, 1).fillRect(-14, 2, 28, 14);
        g.fillStyle(color, 1).fillRect(-14, -2, 28, 5);
        const tipX = this.on ? 16 : -16;
        g.lineStyle(5, 0xe2e8f0, 1).lineBetween(0, 2, tipX, -26);
        g.fillStyle(this.on ? 0x4ade80 : 0xef4444, 1)
            .fillCircle(tipX, -28, 8);
    }

    touch() {
        this.lastTouch = this.scene.time.now;
        if (!isAuthority(this.scene)) {
            // Re-send while standing in the zone (like plate/key):
            // a single routed touch can be lost or rejected (the
            // host's 150px check reads the server's last known
            // location, up to ~500ms stale), and consuming `armed`
            // on the guest left the switch dead until step-off.
            // The host's own armed gate prevents double-toggles.
            if (this.lastTouch - (this._lastTouchSent ?? 0) > 500) {
                this._lastTouchSent = this.lastTouch;
                sendInteract(this.scene, this, 'touch');
            }
            return;
        }
        if (!this.armed) return;
        this.armed = false;
        if (this.duration > 0) {
            this.setOn(true);
            this.offAt = this.scene.time.now + this.duration * 1000;
            this.timer?.remove();
            this.timer = this.scene.time.delayedCall(
                this.duration * 1000, () => this.setOn(false));
        } else {
            this.setOn(!this.on);
        }
    }

    setOn(on) {
        if (!on) this.offAt = 0;
        if (this.on === on) return;
        this.on = on;
        this.draw(linkColor(this.link));
        playSound(this.scene, 'clinksound', { volume: 0.6 });
        setSignal(this.scene, this.link, this.source, on);
    }

    applyNetState(state, remainingMs = null) {
        this.setOn(state === 1);
        // Timed switch: mirror the host countdown so the guest
        // door closes on time even if host packets stop (host
        // death/failover). Rows arrive ~12Hz; only re-arm when the
        // deadline moved materially, so timer churn stays low.
        if (state === 1 && remainingMs !== null && this.duration > 0) {
            const offAt = this.scene.time.now + remainingMs;
            if (!this.offAt || Math.abs(offAt - this.offAt) > 300) {
                this.offAt = offAt;
                this.timer?.remove();
                this.timer = this.scene.time.delayedCall(
                    Math.max(0, remainingMs), () => this.setOn(false));
            }
        } else if (state === 0) {
            this.timer?.remove();
            this.timer = null;
        }
    }
}

// --- pressure plate ---------------------------------------------------
export class PressurePlate {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.link = linkId(props.link);
        this.hold = clampNum(props.hold, 0, 60, 0);
        this.source = `plate${pieceSeq++}`;
        this.on = false;
        this.pressedUntil = -1e9;
        this.lastTouch = -1e9;
        register(scene, this, 'plate', x, y);

        const color = linkColor(this.link);
        this.gfx = scene.add.graphics().setDepth(4);
        this.draw(color, false);
        this.gfx.setPosition(x, y + 12);
        this.label = linkLabel(scene, x, y - 30, this.link);
        this.zone = scene.add.zone(x, y + 8, 56, 40);
        scene.physics.add.existing(this.zone, true);
        this.overlap = scene.physics.add.overlap(scene.player, this.zone,
            () => { this.lastTouch = scene.time.now; });
        const bus = getBus(scene);
        const tick = (time) => {
            // Local press window 300ms (overlap fires per frame).
            // Remote press is explicit press/release with a 2s
            // refresh timeout (applyPuzzleInteract) — the old
            // re-send-vs-window scheme flickered under clock skew.
            const localPressed = time - this.lastTouch < 300;
            if (!isAuthority(scene)) {
                if (localPressed !== !!this._guestPressed
                    || (localPressed
                        && time - (this._lastPressSent ?? 0) > 500)) {
                    this._guestPressed = localPressed;
                    this._lastPressSent = time;
                    sendInteract(scene, this,
                        localPressed ? 'press' : 'release');
                }
                return;
            }
            // Host's own feet count too (localPressed), alongside
            // each guest's unexpired hold.
            let remotePressed = false;
            if (this.remoteHolds) {
                for (const [sender, until] of this.remoteHolds) {
                    if (time < until) remotePressed = true;
                    else this.remoteHolds.delete(sender);
                }
            }
            const pressed = localPressed || remotePressed;
            if (pressed) this.pressedUntil = time + this.hold * 1000;
            const on = pressed || time < this.pressedUntil;
            if (on !== this.on) {
                this.on = on;
                this.draw(color, on);
                playSound(scene, 'clinksound2', { volume: 0.5 });
                setSignal(scene, this.link, this.source, on);
            }
        };
        bus.updaters.add(tick);
        scene.events.once('shutdown', () => {
            bus.updaters.delete(tick);
            this.gfx.destroy(); this.label.destroy();
            this.zone.destroy(); this.overlap.destroy();
        });
    }

    draw(color, pressed) {
        const g = this.gfx;
        g.clear();
        const drop = pressed ? 5 : 0;
        g.fillStyle(0x1e293b, 1).fillRect(-26, 6, 52, 8);
        g.fillStyle(color, 1).fillRect(-24, -2 + drop, 48, 8);
        g.fillStyle(0xffffff, 0.85).fillRect(-24, -2 + drop, 48, 2);
    }

    applyNetState(state) {
        const on = state === 1;
        if (on === this.on) return;
        this.on = on;
        this.draw(linkColor(this.link), on);
        setSignal(this.scene, this.link, this.source, on);
    }
}

// --- door / gate --------------------------------------------------------
export class PuzzleDoor {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.link = linkId(props.link);
        this.keyId = props.key ? linkId(props.key, '') : '';
        // Real boolean parse: Tiled/imported maps may carry the
        // string "false", which !! would read as true.
        this.invert = props.invert === true || props.invert === 'true'
            || props.invert === 1;
        const heightTiles = Math.round(clampNum(props.height, 2, 12, 4));
        this.w = TILE;
        this.h = heightTiles * TILE;
        this.floorY = y + TILE / 2;       // bottom of placement tile
        this.cx = x;
        this.cy = this.floorY - this.h / 2;
        this.openAmount = 0;              // 0 closed, 1 open
        this.wantOpen = false;
        this.unlocked = false;
        register(scene, this, 'door', x, y);

        const color = linkColor(this.keyId || this.link);
        this.gfx = scene.add.graphics().setDepth(5);
        this.draw(color);
        this.gfx.setPosition(this.cx, this.floorY);
        this.label = linkLabel(scene, this.cx,
            this.floorY - this.h - 14, this.keyId || this.link);
        this.zone = scene.add.zone(this.cx, this.cy, this.w, this.h);
        scene.physics.add.existing(this.zone, true);
        this.collider = scene.physics.add.collider(scene.player, this.zone);
        // Key doors: touching with the key unlocks (consumes it).
        this.keyZone = scene.add.zone(this.cx, this.cy, 96, this.h);
        scene.physics.add.existing(this.keyZone, true);
        this.keyOverlap = scene.physics.add.overlap(
            scene.player, this.keyZone, () => this.tryUnlock());

        if (!this.keyId) {
            // Start in the signal's current state instantly — an
            // inverted door is open at spawn, not solid-looking
            // bars the player can walk through while it animates.
            this.wantOpen = this.invert
                ? !signalOn(scene, this.link) : signalOn(scene, this.link);
            this.openAmount = this.wantOpen ? 1 : 0;
            this.gfx.setY(this.floorY - this.openAmount * this.h);
            this.syncBody();
            onSignal(scene, this.link, (on) => {
                this.wantOpen = this.invert ? !on : on;
                this.animate();
            });
        }
        scene.events.once('shutdown', () => {
            this.destroyed = true;
            this.tween?.stop();
            this.gfx.destroy(); this.label.destroy();
            this.zone.destroy(); this.keyZone.destroy();
            this.collider.destroy(); this.keyOverlap.destroy();
        });
    }

    draw(color) {
        const g = this.gfx;
        g.clear();
        // Barred gate drawn upward from the floor (local y<=0), with
        // link-coloured bands + a lock plate on key doors.
        g.fillStyle(0x1e293b, 0.92).fillRect(-16, -this.h, 32, this.h);
        g.lineStyle(4, 0x94a3b8, 1);
        for (const bx of [-10, 0, 10]) g.lineBetween(bx, -this.h, bx, 0);
        g.fillStyle(color, 1);
        g.fillRect(-16, -this.h, 32, 6);
        g.fillRect(-16, -Math.min(40, this.h - 6), 32, 6);
        if (this.keyId && !this.unlocked) {
            g.fillStyle(0xfacc15, 1).fillCircle(0, -52, 10);
            g.fillStyle(0x1e293b, 1).fillCircle(0, -55, 3.5)
                .fillRect(-2, -55, 4, 8);
        }
    }

    tryUnlock() {
        if (!this.keyId || this.unlocked) return;
        if (!isAuthority(this.scene)) {
            const now = this.scene.time.now;
            if (now - (this._lastUnlockSent ?? 0) > 500) {
                this._lastUnlockSent = now;
                sendInteract(this.scene, this, 'unlock');
            }
            return;
        }
        const bus = getBus(this.scene);
        if (!bus.keys.has(this.keyId)) return;
        bus.keys.delete(this.keyId);
        refreshKeyHud(this.scene);
        this.unlocked = true;
        this.wantOpen = true;
        this.draw(linkColor(this.keyId));
        playSound(this.scene, 'shopInteractFinish', { volume: 0.7 });
        this.animate();
    }

    applyNetState(state) {
        if (state === 2 && this.keyId && !this.unlocked) {
            const bus = getBus(this.scene);
            bus.keys.delete(this.keyId);
            refreshKeyHud(this.scene);
            this.unlocked = true;
            this.draw(linkColor(this.keyId));
        }
        const want = state >= 1;
        if (want !== this.wantOpen) {
            this.wantOpen = want;
            this.animate();
        }
    }

    animate() {
        const target = this.wantOpen ? 1 : 0;
        if (target === this.openAmount && !this.tween?.isPlaying()) return;
        playSound(this.scene, 'energysound', { volume: 0.35 });
        this.tween?.stop();
        this.tween = this.scene.tweens.add({
            targets: this, openAmount: target, duration: 650,
            ease: 'sine.inout',
            onUpdate: () => {
                this.gfx.setY(this.floorY - this.openAmount * this.h);
                this.syncBody();
            },
            onComplete: () => {
                if (!this.wantOpen) this.enableWhenClear();
                else this.syncBody();
            },
        });
    }

    playerInDoorway() {
        const p = this.scene.player;
        return !!(p && Math.abs(p.x - this.cx) < 40
            && p.y > this.floorY - this.h - 40 && p.y < this.floorY + 20);
    }

    // The solid body tracks the visible bars for the whole tween:
    // opening no longer lets the player walk through still-visible
    // bars, and closing bars block as they descend instead of only
    // once fully shut. Fully open parks the body off. The one
    // exception is closing onto the player — never materialise the
    // body on top of them; it enables as soon as they step clear
    // (checked every tween update, then by enableWhenClear).
    syncBody() {
        if (this.destroyed || !this.zone?.body) return;
        if (this.openAmount >= 1
            || (!this.wantOpen && this.playerInDoorway())) {
            this.zone.body.enable = false;
            return;
        }
        this.zone.body.enable = true;
        this.zone.body.reset(this.cx, this.cy - this.openAmount * this.h);
    }

    enableWhenClear() {
        if (this.destroyed) return;
        if (this.playerInDoorway()) {
            this.scene.time.delayedCall(200, () => {
                if (!this.wantOpen) this.enableWhenClear();
            });
            return;
        }
        this.syncBody();
    }
}

// --- moving platform ------------------------------------------------------
export class MovingPlatform {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.dx = clampNum(props.dx, -30, 30, 6) * TILE;
        this.dy = clampNum(props.dy, -30, 30, 0) * TILE;
        this.period = clampNum(props.period, 2, 60, 6) * 1000;
        this.phase = clampNum(props.phase, 0, 1, 0);
        const widthTiles = Math.round(clampNum(props.width, 2, 8, 3));
        this.w = widthTiles * TILE;
        this.h = 16;
        this.topY = y - TILE / 2;         // tile-aligned top surface
        this.startX = x;
        this.startTop = this.topY;
        this.curX = x;
        this.curTop = this.topY;
        this.t0 = scene.time.now;
        register(scene, this);

        this.gfx = scene.add.graphics().setDepth(4);
        const g = this.gfx;
        g.fillStyle(0x334155, 1).fillRect(-this.w / 2, 0, this.w, this.h);
        g.fillStyle(0x38bdf8, 1).fillRect(-this.w / 2, 0, this.w, 4);
        g.fillStyle(0xe2e8f0, 1);
        for (let i = -1; i <= 1; i++) {
            g.fillTriangle(i * 28 - 6, 12, i * 28 + 6, 12, i * 28, 6);
        }
        this.gfx.setPosition(x, this.topY);
        // Dotted travel path so the route is readable.
        this.path = scene.add.graphics().setDepth(2);
        this.path.lineStyle(3, 0x38bdf8, 0.35);
        this.path.lineBetween(x, this.topY + 8,
            x + this.dx, this.topY + this.dy + 8);

        this.zone = scene.add.zone(x, this.topY + this.h / 2, this.w, this.h);
        scene.physics.add.existing(this.zone);
        this.zone.body.setAllowGravity(false);
        this.zone.body.setImmovable(true);
        this.collider = scene.physics.add.collider(scene.player, this.zone);

        const bus = getBus(scene);
        const tick = (time) => this.step(time);
        bus.updaters.add(tick);
        scene.events.once('shutdown', () => {
            bus.updaters.delete(tick);
            this.gfx.destroy(); this.path.destroy();
            this.zone.destroy(); this.collider.destroy();
        });
    }

    step(time) {
        // Ping-pong with eased ends (sine), full cycle = period.
        const t = ((time - this.t0) / this.period + this.phase) % 1;
        const k = 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
        const nx = this.startX + this.dx * k;
        const nTop = this.startTop + this.dy * k;
        const mx = nx - this.curX;
        const my = nTop - this.curTop;
        this.curX = nx;
        this.curTop = nTop;
        this.gfx.setPosition(nx, nTop);
        this.zone.setPosition(nx, nTop + this.h / 2);
        this.zone.body.reset(nx, nTop + this.h / 2);
        // Carry a standing player by the platform's own delta —
        // arcade friction alone doesn't move riders horizontally.
        const p = this.scene.player;
        if (p?.body && Math.abs(p.body.bottom - (nTop - my)) < 14
            && p.x > nx - this.w / 2 - 10 && p.x < nx + this.w / 2 + 10
            && p.body.velocity.y > -60) {
            p.setPosition(p.x + mx, p.y + my);
        }
    }
}

// --- key ------------------------------------------------------------------
export class PuzzleKey {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.link = linkId(props.link, 'key');
        register(scene, this, 'key', x, y);
        const color = linkColor(this.link);
        this.gfx = scene.add.graphics().setDepth(6);
        const g = this.gfx;
        g.lineStyle(5, color, 1).strokeCircle(-8, 0, 9);
        g.lineBetween(1, 0, 18, 0);
        g.lineBetween(12, 0, 12, 8);
        g.lineBetween(18, 0, 18, 10);
        this.gfx.setPosition(x, y);
        this.label = linkLabel(scene, x, y - 30, this.link);
        this.tween = scene.tweens.add({
            targets: [this.gfx, this.label], y: '-=8',
            duration: 900, yoyo: true, repeat: -1, ease: 'sine.inout',
        });
        this.zone = scene.add.zone(x, y, 64, 64);
        scene.physics.add.existing(this.zone, true);
        this.overlap = scene.physics.add.overlap(scene.player, this.zone,
            () => this.collect());
        scene.events.once('shutdown', () => this.destroy());
    }

    collect() {
        if (this.collected) return;
        if (!isAuthority(this.scene)) {
            const now = this.scene.time.now;
            if (now - (this._lastCollectSent ?? 0) > 500) {
                this._lastCollectSent = now;
                sendInteract(this.scene, this, 'collect');
            }
            return;
        }
        this.collected = true;
        const bus = getBus(this.scene);
        bus.keys.add(this.link);
        refreshKeyHud(this.scene);
        playSound(this.scene, 'pickup2', { volume: 0.8 });
        this.destroy();
    }

    applyNetState(state) {
        if (state !== 1 || this.collected) return;
        this.collected = true;
        const bus = getBus(this.scene);
        bus.keys.add(this.link);
        refreshKeyHud(this.scene);
        playSound(this.scene, 'pickup2', { volume: 0.8 });
        this.destroy();
    }

    destroy() {
        this.tween?.stop();
        this.gfx?.destroy(); this.label?.destroy();
        this.zone?.destroy(); this.overlap?.destroy();
        this.gfx = this.label = this.zone = this.overlap = null;
    }
}

// --- spikes -----------------------------------------------------------------
// Optional Studio wiring: with a `link` prop the spikes are live
// only while the link is ON (`invert` = live while OFF, e.g. a
// switch that makes a spike pit safe). Retracted spikes draw as
// low stubs with the link label — the hazard state is always
// readable, never invisible. No link = legacy always-live.
export class SpikeTrap {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.damage = Math.round(clampNum(props.damage, 1, 20, 5));
        this.link = props.link ? linkId(props.link, '') : '';
        this.invert = props.invert === true || props.invert === 'true'
            || props.invert === 1;
        this.live = !this.link || this.invert;
        register(scene, this);
        const widthTiles = Math.round(clampNum(props.width, 1, 8, 1));
        this.w = widthTiles * TILE;
        const floorY = y + TILE / 2;
        this.gfx = scene.add.graphics().setDepth(4);
        this.draw();
        this.gfx.setPosition(x, floorY);
        this.label = this.link
            ? linkLabel(scene, x, floorY - 40, this.link) : null;
        this.zone = scene.add.zone(x, floorY - 12, this.w, 24);
        scene.physics.add.existing(this.zone, true);
        this.overlap = scene.physics.add.overlap(scene.player, this.zone,
            (player) => {
                if (!this.live) return;
                const dir = player.x < x ? -1 : 1;
                player.TakeDamage?.(dir * 350, -550, this.damage, 600);
            });
        if (this.link) {
            onSignal(scene, this.link, (on) => {
                this.live = this.invert ? !on : on;
                this.draw();
            });
        }
        scene.events.once('shutdown', () => {
            this.gfx.destroy(); this.label?.destroy();
            this.zone.destroy(); this.overlap.destroy();
        });
    }

    draw() {
        const g = this.gfx;
        const w = this.w;
        g.clear();
        g.fillStyle(0x475569, 1).fillRect(-w / 2, -4, w, 4);
        if (this.link) {
            g.fillStyle(linkColor(this.link), 1).fillRect(-w / 2, -7, w, 3);
        }
        const spikeH = this.live ? 26 : 8; // retracted stubs when safe
        g.fillStyle(this.live ? 0xcbd5e1 : 0x64748b, 1);
        for (let sx = -w / 2; sx < w / 2; sx += 16) {
            g.fillTriangle(sx, -4, sx + 16, -4, sx + 8, -spikeH);
        }
        if (this.live) {
            g.fillStyle(0xef4444, 0.9);
            for (let sx = -w / 2 + 4; sx < w / 2; sx += 32) {
                g.fillCircle(sx, -6, 2.5);
            }
        }
    }
}

// --- crumbling floor (World 4 mechanic) --------------------------------
// Timed floor: stand on it and it shakes, cracks, then drops away
// after `delay` seconds; reforms after `respawn` seconds. Visible
// cracked amber slab the whole time — never invisible. Host
// simulates; non-hosts report standing and apply host state.
export class CrumbleFloor {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.delay = clampNum(props.delay, 0.4, 5, 0.9) * 1000;
        this.respawn = clampNum(props.respawn, 1, 15, 3) * 1000;
        this.remoteStoodUntil = 0;
        this._lastStandSent = 0;
        register(scene, this, 'crumble', x, y);
        const widthTiles = Math.round(clampNum(props.width, 2, 10, 4));
        this.w = widthTiles * TILE;
        this.h = 16;
        this.topY = y - TILE / 2;         // tile-aligned top surface
        this.state = 'solid';             // solid | shaking | gone
        this.stoodSince = null;
        this.goneAt = null;
        this.gfx = scene.add.graphics().setDepth(4);
        this.draw(0);
        this.gfx.setPosition(x, this.topY);
        this.zone = scene.add.zone(x, this.topY + this.h / 2, this.w, this.h);
        scene.physics.add.existing(this.zone);
        this.zone.body.setAllowGravity(false);
        this.zone.body.setImmovable(true);
        this.collider = scene.physics.add.collider(scene.player, this.zone);
        const bus = getBus(scene);
        const tick = (time) => this.step(time);
        bus.updaters.add(tick);
        scene.events.once('shutdown', () => {
            bus.updaters.delete(tick);
            this.gfx.destroy(); this.zone.destroy(); this.collider.destroy();
        });
    }

    draw(crack) {  // crack 0..1
        const g = this.gfx;
        g.clear();
        g.fillStyle(0x92400e, 1).fillRect(-this.w / 2, 0, this.w, this.h);
        g.fillStyle(0xf59e0b, 1).fillRect(-this.w / 2, 0, this.w, 5);
        g.lineStyle(2, 0x451a03, 0.9);
        const n = 2 + Math.round(crack * 5);
        for (let i = 0; i < n; i++) {
            const cx = -this.w / 2 + (i + 0.5) * (this.w / n);
            g.lineBetween(cx - 6, 2, cx + 4, this.h - 2);
            g.lineBetween(cx + 4, 8, cx + 12, this.h - 2);
        }
    }

    applyNetState(state) {
        if (state === 2 && this.state !== 'gone') {
            this.state = 'gone'; this.goneAt = this.scene.time.now;
            this.zone.body.enable = false;
            this.gfx.setVisible(false);
        } else if (state === 0 && this.state !== 'solid') {
            this.state = 'solid'; this.stoodSince = null;
            this.zone.body.enable = true;
            this.gfx.setVisible(true).setAlpha(1)
                .setPosition(this.zone.x, this.topY);
            this.draw(0);
        } else if (state === 1 && this.state === 'solid') {
            this.state = 'shaking'; this.draw(0.5);
        }
    }

    step(time) {
        const p = this.scene.player;
        if (!isAuthority(this.scene)) {
            // Report standing to the host; host state rows drive
            // shake/gone/reform here (applyNetState).
            const standing = p?.body && p.body.velocity.y > -60
                && Math.abs(p.body.bottom - this.topY) < 14
                && p.x > this.zone.x - this.w / 2 - 8
                && p.x < this.zone.x + this.w / 2 + 8;
            if (standing && time - this._lastStandSent > 200) {
                this._lastStandSent = time;
                sendInteract(this.scene, this, 'stand');
            }
            return;
        }
        if (this.state === 'gone') {
            if (time - this.goneAt >= this.respawn) {
                this.state = 'solid';
                this.stoodSince = null;
                this.zone.body.enable = true;
                this.gfx.setVisible(true).setAlpha(1).setY(this.topY);
                this.draw(0);
            }
            return;
        }
        const standing = (p?.body && p.body.velocity.y > -60
            && Math.abs(p.body.bottom - this.topY) < 14
            && p.x > this.zone.x - this.w / 2 - 8
            && p.x < this.zone.x + this.w / 2 + 8)
            || time < this.remoteStoodUntil;
        if (!standing) {
            if (this.state === 'shaking') {
                this.state = 'solid'; this.stoodSince = null;
                this.gfx.setX(this.zone.x); this.draw(0);
            }
            return;
        }
        if (this.stoodSince === null) {
            this.stoodSince = time; this.state = 'shaking';
        }
        const k = (time - this.stoodSince) / this.delay;
        if (k >= 1) {
            this.state = 'gone'; this.goneAt = time;
            this.zone.body.enable = false;
            this.scene.tweens.add({
                targets: this.gfx, y: this.topY + 90, alpha: 0,
                duration: 350, ease: 'quad.in',
                onComplete: () => this.gfx.setVisible(false),
            });
            playSound(this.scene, 'pickup2', { volume: 0.4, rate: 0.6 });
            return;
        }
        this.draw(k);
        this.gfx.setX(this.zone.x + Math.sin(time / 28) * 2 * k);
    }
}

// --- Editor Studio pieces (Pillar 5) -------------------------------------
// Spawner / ambush trigger / encounter zone. All three ride the
// existing puzzle bus + host-authoritative snapshot (kinds
// spawner/ambush/encounter). Enemies they spawn go through
// SpawnManager.spawnWired with unique netIds, so the host's normal
// enemy broadcast puppets them on guests — no new enemy sync path.
// Guests never spawn/track locally; they apply snapshot state
// (lit emitter, cleared ambush, locked/cleared encounter) and the
// signal that state implies, so wired doors/hazards agree.

// Short enemy/boss type names. Mirror of WIRE_ENEMY_TYPES /
// WIRE_BOSS_TYPES in src/domStuff/editorTools.js and the server
// allowlist in server/mapValidation.js — keep in sync (audited by
// tools/test_editor.mjs).
export const WIRE_ENEMY_TYPES = new Set([
    'duck', 'bat', 'charger', 'bomber', 'turret', 'spitter',
    'swarmer', 'splitter', 'harrier', 'aegis', 'wisp', 'needler',
    'percher', 'serpent', 'bellcrab', 'strider', 'spool', 'cinder',
    'tick', 'gloam', 'clapper', 'mirrorling', 'latch', 'sunman',
    'kite', 'anvil', 'metronome', 'prism', 'urchin',
    'gimbal', 'plumb', 'trestle', 'abacus',
  'pennant', 'sluice', 'trowel', 'kiln', 'bellows', 'quill', 'cistern', 'moth',
  'funnel', 'sickle', 'beacon', 'cart',
]);
export const WIRE_BOSS_TYPES = new Set([
    'boss', 'miniboss',
    ...Array.from({ length: 41 }, (_, i) => `boss${i + 2}`),
]);

// Runtime waves parser: same grammar + caps as
// parseEncounterWaves in editorTools.js, but forgiving — a map
// that slipped past validation degrades to the valid groups
// instead of crashing the scene (maps are untrusted input).
export function parseWavesRuntime(spec) {
    const waves = [];
    let total = 0;
    let bosses = 0;
    for (const waveStr of String(spec ?? '').split(';').slice(0, 5)) {
        const wave = [];
        let waveTotal = 0;
        for (const token of waveStr.split(',')) {
            const m = token.trim().match(/^([a-z][a-z0-9]*)(?::(\d{1,2}))?$/);
            if (!m) continue;
            const type = m[1];
            const boss = WIRE_BOSS_TYPES.has(type);
            if (!boss && !WIRE_ENEMY_TYPES.has(type)) continue;
            let count = m[2] === undefined ? 1 : Number(m[2]);
            count = Math.max(1, Math.min(12, count));
            if (boss) count = 1;
            if (waveTotal + count > 12 || total + count > 30) continue;
            if (boss && bosses + count > 2) continue;
            wave.push({ type, count, boss });
            waveTotal += count;
            total += count;
            if (boss) bosses += count;
        }
        if (wave.length) waves.push(wave);
    }
    return waves;
}

// A tracked enemy counts alive only while it is the same pooled
// object under the same netId, active and not dead. (Pooled reuse
// at a new spawn point changes netId, so a respawned duck can't
// un-clear an ambush.)
const trackedAlive = ({ enemy, netId }) =>
    !!enemy && enemy.active && !enemy.dead && enemy.netId === netId;

function zoneRect(x, y, props, defW, defH, maxW, maxH) {
    const wTiles = Math.round(clampNum(props.width, 2, maxW, defW));
    const hTiles = Math.round(clampNum(props.height, 2, maxH, defH));
    return {
        w: wTiles * TILE, h: hTiles * TILE,
        x0: x - wTiles * TILE / 2, x1: x + wTiles * TILE / 2,
        y0: y - hTiles * TILE / 2, y1: y + hTiles * TILE / 2,
    };
}
const playerInRect = (scene, r, pad = 0) => {
    const p = scene.player;
    return !!p && p.x > r.x0 - pad && p.x < r.x1 + pad
        && p.y > r.y0 - pad && p.y < r.y1 + pad;
};
// Any player (local or a remote ghost) inside the rect.
// Host encounter logic must see the guest stepping in, not
// only its own player (Milestone A fix 6); each client
// computes this from local + otherPlayers, so barrier lock
// state agrees on both screens.
const anyPlayerInRect = (scene, r) => {
    if (playerInRect(scene, r)) return true;
    for (const g of Object.values(
        scene.network?.otherPlayers ?? {})) {
        if (g && Number.isFinite(g.x) && Number.isFinite(g.y)
            && !g.isDowned && !g.isDead
            && g.x > r.x0 && g.x < r.x1
            && g.y > r.y0 && g.y < r.y1) return true;
    }
    return false;
};

// --- enemy spawner (wire target) -----------------------------------------
export class EnemySpawner {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.link = linkId(props.link);
        this.enemyType = WIRE_ENEMY_TYPES.has(props.enemy)
            || WIRE_BOSS_TYPES.has(props.enemy) ? props.enemy : 'duck';
        this.count = Math.round(clampNum(props.count, 1,
            WIRE_BOSS_TYPES.has(this.enemyType) ? 1 : 8, 3));
        this.interval = clampNum(props.interval, 0, 10, 0.8) * 1000;
        this.lit = false;
        this.fireSeq = 0;
        this.timers = [];
        // Spawned/pending tracking for AmbushTrigger (fix 6):
        // an ambush zone containing this spawner must not
        // clear before its intended enemies exist and die.
        this.spawned = [];
        this.pendingSpawns = 0;
        register(scene, this, 'spawner', x, y);
        this.cx = x;
        this.cy = y;
        this.gfx = scene.add.graphics().setDepth(5);
        this.draw();
        this.gfx.setPosition(x, y);
        this.label = linkLabel(scene, x, y - 40,
            `${this.link} ${this.enemyType}x${this.count}`);
        // Rising edge fires (host only). Guests see the lit state
        // via the snapshot row and the enemies via enemy sync.
        onSignal(scene, this.link, (on) => {
            const was = this.lit;
            this.lit = on;
            this.draw();
            if (on && !was && isAuthority(scene)) this.fire();
        });
        scene.events.once('shutdown', () => {
            for (const t of this.timers) t.remove();
            this.gfx.destroy(); this.label.destroy();
        });
    }

    draw() {
        const g = this.gfx;
        const color = linkColor(this.link);
        g.clear();
        // Emitter crate with a mouth; mouth glows while lit.
        g.fillStyle(0x1e293b, 1).fillRect(-18, -18, 36, 36);
        g.lineStyle(3, color, 1).strokeRect(-18, -18, 36, 36);
        g.fillStyle(this.lit ? 0x4ade80 : 0x475569, 1)
            .fillCircle(0, 0, this.lit ? 10 : 7);
        g.fillStyle(color, 1).fillRect(-18, -24, 36, 5);
    }

    fire() {
        const seq = this.fireSeq++;
        playSound(this.scene, 'energysound', { volume: 0.4 });
        for (let i = 0; i < this.count; i++) {
            const spawnOne = () => {
                const dx = (i - (this.count - 1) / 2) * 56;
                const enemy = this.scene.spawnManager?.spawnWired(
                    this.enemyType, this.cx + dx, this.cy - 8,
                    `spawner:${Math.round(this.cx)}:${Math.round(this.cy)}`
                    + `:${seq}:${i}`);
                for (const e of Array.isArray(enemy)
                    ? enemy : [enemy]) {
                    if (e) {
                        this.spawned.push(
                            { enemy: e, netId: e.netId });
                    }
                }
            };
            if (i === 0 || this.interval === 0) spawnOne();
            else {
                this.pendingSpawns++;
                this.timers.push(this.scene.time.delayedCall(
                    this.interval * i, () => {
                        this.pendingSpawns = Math.max(
                            0, this.pendingSpawns - 1);
                        spawnOne();
                    }));
            }
        }
    }

    applyNetState(state) {
        const lit = state === 1;
        if (lit !== this.lit) { this.lit = lit; this.draw(); }
    }
}

// --- ambush trigger (wire source: clear enemies in zone) ------------------
export class AmbushTrigger {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.link = linkId(props.link);
        this.source = `ambush${pieceSeq++}`;
        this.rect = zoneRect(x, y, props, 12, 8, 40, 24);
        this.w = this.rect.w;
        this.h = this.rect.h;
        this.cleared = false;
        this.tracked = null; // snapshot on first tick (see below)
        register(scene, this, 'ambush', x, y);
        this.gfx = scene.add.graphics().setDepth(3);
        this.draw();
        this.label = linkLabel(scene, x, this.rect.y0 + 14,
            `AMBUSH ${this.link}`);
        const bus = getBus(scene);
        const tick = () => this.step();
        bus.updaters.add(tick);
        scene.events.once('shutdown', () => {
            bus.updaters.delete(tick);
            this.gfx.destroy(); this.label.destroy();
        });
    }

    draw() {
        const g = this.gfx;
        const { x0, y0, w, h } = this.rect;
        g.clear();
        const color = this.cleared ? 0x4ade80 : linkColor(this.link);
        g.lineStyle(3, color, this.cleared ? 0.9 : 0.65);
        // Dashed outline: the zone is always visible in play.
        const dash = 18;
        for (let dx = 0; dx < w; dx += dash * 2) {
            g.lineBetween(x0 + dx, y0, Math.min(x0 + dx + dash, x0 + w), y0);
            g.lineBetween(x0 + dx, y0 + h,
                Math.min(x0 + dx + dash, x0 + w), y0 + h);
        }
        for (let dy = 0; dy < h; dy += dash * 2) {
            g.lineBetween(x0, y0 + dy, x0, Math.min(y0 + dy + dash, y0 + h));
            g.lineBetween(x0 + w, y0 + dy, x0 + w,
                Math.min(y0 + dy + dash, y0 + h));
        }
        if (!this.cleared) {
            g.fillStyle(color, 0.05).fillRect(x0, y0, w, h);
        }
    }

    // Spawners physically inside the zone whose enemies are
    // part of this ambush. A spawner wired to the ambush's
    // own output link fires ON clear, so it is excluded —
    // waiting for it would deadlock the trigger.
    intendedSpawners() {
        return (this.scene.puzzleBus?.pieces ?? []).filter(
            (p) => p.netKind === 'spawner'
                && p.link !== this.link
                && p.cx > this.rect.x0 && p.cx < this.rect.x1
                && p.cy > this.rect.y0 && p.cy < this.rect.y1);
    }

    step() {
        if (this.cleared || !isAuthority(this.scene)) return;
        if (!this.tracked) this.tracked = [];
        const adopt = (enemy) => {
            if (!enemy || this.tracked.some(
                (t) => t.enemy === enemy
                    && t.netId === enemy.netId)) return;
            this.tracked.push({ enemy, netId: enemy.netId });
        };
        // Initially-placed enemies inside the zone only
        // (first tick: every placed enemy exists now, dispatch
        // order aside). Later arrivals are NOT adopted: a
        // stray that wanders in (or is knocked in) must not
        // hold the trigger hostage — only this zone's own
        // spawners below add intended enemies after the
        // snapshot.
        const enemies = this._initialSnapshotDone
            ? null : this.scene.spawnManager?.netEnemies;
        this._initialSnapshotDone = true;
        if (enemies) {
            for (const enemy of enemies.values()) {
                // Inclusive bounds: a placed enemy standing
                // on the zone's floor edge (centre exactly on
                // y1) is intended, not a stray.
                if (enemy.active && !enemy.dead
                    && enemy.x >= this.rect.x0
                    && enemy.x <= this.rect.x1
                    && enemy.y >= this.rect.y0
                    && enemy.y <= this.rect.y1) {
                    adopt(enemy);
                }
            }
        }
        // Linked spawners inside the zone: adopt everything
        // they have spawned (even if it walked out), and do
        // not clear while one has yet to fire or still has
        // spawns pending.
        const spawners = this.intendedSpawners();
        for (const sp of spawners) {
            for (const t of sp.spawned ?? []) {
                // Pooled reuse changes netId: only adopt the
                // enemy this spawner actually produced.
                if (t.enemy?.netId === t.netId) adopt(t.enemy);
            }
        }
        // No intended enemies at all: never fires (editor
        // warns). A spawner inside the zone may still add
        // intended enemies; strays never count.
        if (!this.tracked.length) return;
        if (spawners.some((sp) => sp.fireSeq === 0
            || sp.pendingSpawns > 0)) return;
        if (this.tracked.some(trackedAlive)) return;
        this.setCleared();
    }

    setCleared() {
        if (this.cleared) return;
        this.cleared = true;
        this.draw();
        playSound(this.scene, 'shopInteractFinish', { volume: 0.6 });
        setSignal(this.scene, this.link, this.source, true);
    }

    applyNetState(state) {
        if (state === 1) this.setCleared();
    }
}

// --- encounter zone (lockable arena, waves, wire source) ------------------
export class EncounterZone {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.link = props.link ? linkId(props.link, '') : '';
        this.source = `encounter${pieceSeq++}`;
        this.rect = zoneRect(x, y, props, 20, 10, 40, 20);
        this.w = this.rect.w;
        this.h = this.rect.h;
        this.waves = parseWavesRuntime(props.waves);
        if (!this.waves.length) this.waves = [[{ type: 'duck', count: 3 }]];
        this.state = 'idle'; // idle | active | cleared
        this.waveIndex = 0;
        this.tracked = [];
        this.locked = false;
        this._lastEnterSent = 0;
        this._nextWaveAt = 0;
        register(scene, this, 'encounter', x, y);
        this.cx = x;
        this.cy = y;
        this.gfx = scene.add.graphics().setDepth(3);
        this.label = linkLabel(scene, x, this.rect.y0 + 14,
            `ENCOUNTER ${this.waves.length} wave`
            + `${this.waves.length === 1 ? '' : 's'}`
            + (this.link ? ` ${this.link}` : ''));
        this.banner = scene.add.text(x, this.rect.y0 + 44, '', {
            fontSize: '22px', fontStyle: 'bold', color: '#fde68a',
            backgroundColor: 'rgba(10,10,20,0.65)',
            padding: { x: 10, y: 4 },
        }).setOrigin(0.5).setDepth(7).setVisible(false);
        // Side barriers: real physics zones, drawn as barred gates
        // exactly where they block (nothing invisible). Bodies stay
        // disabled until locked.
        this.barriers = [this.rect.x0 + 8, this.rect.x1 - 8].map((bx) => {
            const zone = scene.add.zone(bx, y, 16, this.rect.h);
            scene.physics.add.existing(zone, true);
            zone.body.enable = false;
            const collider = scene.physics.add.collider(scene.player, zone);
            return { zone, collider, x: bx };
        });
        this.draw();
        const bus = getBus(scene);
        const tick = (time) => this.step(time);
        bus.updaters.add(tick);
        scene.events.once('shutdown', () => {
            bus.updaters.delete(tick);
            this.gfx.destroy(); this.label.destroy(); this.banner.destroy();
            for (const b of this.barriers) {
                b.zone.destroy(); b.collider.destroy();
            }
        });
    }

    draw() {
        const g = this.gfx;
        const { x0, y0, w, h } = this.rect;
        g.clear();
        const color = this.state === 'cleared' ? 0x4ade80
            : this.state === 'active' ? 0xef4444 : 0xf59e0b;
        g.lineStyle(3, color, 0.8).strokeRect(x0, y0, w, h);
        if (this.state === 'active') {
            g.fillStyle(color, 0.05).fillRect(x0, y0, w, h);
        }
        if (this.locked) {
            // Barred gates over the barrier bodies.
            for (const b of this.barriers) {
                g.fillStyle(0x1e293b, 0.92).fillRect(b.x - 8, y0, 16, h);
                g.lineStyle(3, 0x94a3b8, 1);
                g.lineBetween(b.x - 4, y0, b.x - 4, y0 + h);
                g.lineBetween(b.x + 4, y0, b.x + 4, y0 + h);
                g.fillStyle(0xef4444, 1);
                g.fillRect(b.x - 8, y0, 16, 6);
                g.fillRect(b.x - 8, y0 + h - 6, 16, 6);
            }
        }
    }

    setLocked(locked) {
        if (this.locked === locked) return;
        this.locked = locked;
        for (const b of this.barriers) b.zone.body.enable = locked;
        this.draw();
    }

    startEncounter() {
        if (this.state !== 'idle') return;
        this.state = 'active';
        this.waveIndex = 0;
        this.spawnWave(0);
        this.draw();
    }

    spawnWave(index) {
        this.waveIndex = index;
        this.tracked = [];
        const wave = this.waves[index] ?? [];
        // Flatten + spread across the zone, above its floor.
        const flat = wave.flatMap(({ type, count }) =>
            Array.from({ length: count }, () => type));
        flat.forEach((type, i) => {
            const fx = flat.length === 1 ? 0.5
                : 0.15 + 0.7 * (i / (flat.length - 1));
            const sx = this.rect.x0 + this.rect.w * fx;
            const sy = this.rect.y1 - 72 - (i % 2) * 48;
            const enemy = this.scene.spawnManager?.spawnWired(
                type, sx, sy,
                `encounter:${Math.round(this.cx)}:${Math.round(this.cy)}`
                + `:w${index}:${i}`);
            // spawnWired may return an array (swarmer pack).
            for (const e of Array.isArray(enemy) ? enemy : [enemy]) {
                if (e) this.tracked.push({ enemy: e, netId: e.netId });
            }
        });
        this.banner.setVisible(true).setText(
            `WAVE ${index + 1}/${this.waves.length}`);
        playSound(this.scene, 'energysound', { volume: 0.5 });
    }

    setCleared() {
        if (this.state === 'cleared') return;
        this.state = 'cleared';
        this.setLocked(false);
        this.banner.setVisible(true).setText('ENCOUNTER CLEARED');
        this.scene.time.delayedCall(2500,
            () => this.banner.setVisible(false));
        playSound(this.scene, 'shopInteractFinish', { volume: 0.7 });
        if (this.link) setSignal(this.scene, this.link, this.source, true);
        this.draw();
    }

    step(time) {
        const inside = playerInRect(this.scene, this.rect);
        // Both players count (Milestone A fix 6): the host
        // starts/locks when the GUEST steps in, not only its
        // own player, and each client derives the same lock
        // state from local + remote positions so barriers
        // sync on both screens.
        const anyInside = anyPlayerInRect(this.scene, this.rect);
        if (!isAuthority(this.scene)) {
            // Guest: ask the host to start when we step in
            // (host also sees our ghost and starts itself;
            // the packet is belt-and-braces for stale ghosts).
            if (this.state === 'idle' && inside
                && time - this._lastEnterSent > 500) {
                this._lastEnterSent = time;
                sendInteract(this.scene, this, 'enter');
            }
            // Locked while anyone is inside; if everyone is
            // out (death/respawn outside) gates reopen — no
            // soft-lock behind barriers nobody can reach.
            this.setLocked(this.state === 'active' && anyInside);
            return;
        }
        if (this.state === 'idle') {
            if (anyInside) this.startEncounter();
            return;
        }
        if (this.state !== 'active') return;
        this.setLocked(anyInside);
        if (this.tracked.some(trackedAlive)) return;
        if (this._nextWaveAt && time < this._nextWaveAt) return;
        if (this.waveIndex + 1 < this.waves.length) {
            if (!this._nextWaveAt) {
                this._nextWaveAt = time + 1200;
                this.banner.setVisible(true).setText('WAVE CLEARED');
                return;
            }
            this._nextWaveAt = 0;
            this.spawnWave(this.waveIndex + 1);
        } else {
            this.setCleared();
        }
    }

    applyNetState(state, waveIndex = null) {
        if (Number.isInteger(waveIndex)) this.waveIndex = waveIndex;
        if (state === 2) { this.setCleared(); return; }
        if (state === 1 && this.state === 'idle') {
            this.state = 'active';
            this.banner.setVisible(true).setText(
                `WAVE ${this.waveIndex + 1}/${this.waves.length}`);
            this.draw();
        } else if (state === 1 && this.state === 'active') {
            this.banner.setVisible(true).setText(
                `WAVE ${this.waveIndex + 1}/${this.waves.length}`);
        }
    }
}

// --- co-op / boss encounter module (Milestone B) ------------------------
// A placeable encounter module: the Arena co-op state machine
// (coopEncounters.js) anchored to this rect, or a single-boss
// fight (module=boss). Runs identically in editor playtest,
// published custom maps and procgen (the finale annex boss is
// one of these). Host-authoritative like every puzzle piece:
// the host ticks the state machine and spawns through
// spawnWired (guests puppet the enemies); the module snapshot
// rides the puzzle rows (kind 'module', field m, ~3Hz) so the
// guest renders the same objective/roles/timer/markers —
// telegraph parity, not a second simulation. Solo entry runs
// the scaled variant; a partner leaving mid-fight flips to
// scaled live (setScaled); the host leaving hands the guest
// the snapshot to adopt. Barriers lock only while someone is
// inside an active module, failure unlocks and re-arms after
// everyone steps out — no soft-lock in any direction.
// Numbers are the Arena encounter numbers (provisional, Evan).
export const MODULE_CAPS = { modules: 4, bossBearing: 2 };

export function sanitizeBossModuleSnapshot(v) {
    if (!v || typeof v !== 'object' || v.key !== 'boss') return null;
    const num = (n, max) => (Number.isFinite(n)
        ? Math.max(0, Math.min(max, n)) : 0);
    return {
        key: 'boss',
        boss: WIRE_BOSS_TYPES.has(v.boss) ? v.boss : 'miniboss',
        phase: ['active', 'success', 'failed'].includes(v.phase)
            ? v.phase : 'active',
        bossHpFrac: num(v.bossHpFrac, 1),
        objective: typeof v.objective === 'string'
            ? v.objective.slice(0, 120) : 'Defeat the boss',
        message: typeof v.message === 'string'
            ? v.message.slice(0, 80) : '',
        messageSeq: Math.floor(num(v.messageSeq, 1e9)),
    };
}

export class CoopModule {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.moduleKey = MODULE_KEYS.includes(props.module)
            ? props.module : null; // unknown module = inert sign
        this.bossType = WIRE_BOSS_TYPES.has(props.boss)
            ? props.boss : 'miniboss';
        this.finale = props.finale === true || props.finale === 1
            || props.finale === 'true';
        this.link = props.link ? linkId(props.link, '') : '';
        this.source = `module${pieceSeq++}`;
        const wTiles = Math.round(clampNum(props.width, 12, 40, 28));
        const hTiles = Math.round(clampNum(props.height, 6, 20, 12));
        this.rect = {
            w: wTiles * TILE, h: hTiles * TILE,
            x0: x - wTiles * TILE / 2, x1: x + wTiles * TILE / 2,
            y0: y - hTiles * TILE / 2, y1: y + hTiles * TILE / 2,
        };
        this.w = this.rect.w;
        this.h = this.rect.h;
        this.cx = x;
        this.cy = y;
        this.anchor = coopAnchorForRect(this.rect);
        this.state = 'idle'; // idle | active | cooldown | cleared
        this.coopState = null;   // host state machine (coop kinds)
        this.guestSnap = null;   // last host snapshot (guest/adopt)
        this.targetEnemies = {};
        this.adds = new Set();
        this.bossEnemy = null;
        this.bossSeenAlive = false;
        this.bossMessageSeq = 0;
        this.locked = false;
        this._lastEnterSent = 0;
        this._snapSeq = 0;
        this._lastSentPhase = '';
        this._flashText = '';
        this._flashUntil = 0;
        register(scene, this, 'module', x, y);
        this.gfx = scene.add.graphics().setDepth(3);
        const def = COOP_BY_KEY[this.moduleKey];
        this.title = this.moduleKey === 'boss'
            ? `BOSS MODULE — ${this.bossType.toUpperCase()}`
            : def ? def.name : 'UNKNOWN MODULE';
        this.label = linkLabel(scene, x, this.rect.y0 + 14,
            `${this.title}${this.link ? ` ${this.link}` : ''}`);
        this.banner = scene.add.text(x, this.rect.y0 + 52, '', {
            fontSize: '19px', fontStyle: 'bold', color: '#fde68a',
            backgroundColor: 'rgba(10,10,20,0.65)',
            padding: { x: 10, y: 4 }, align: 'center',
            wordWrap: { width: Math.min(this.rect.w - 32, 680) },
        }).setOrigin(0.5, 0).setDepth(7).setVisible(false);
        this.markers = [0, 1, 2, 3].map(() => scene.add.text(0, 0, '', {
            fontSize: '15px', fontStyle: 'bold', color: '#ffffff',
            backgroundColor: 'rgba(10,10,20,0.65)',
            padding: { x: 6, y: 2 },
        }).setOrigin(0.5).setDepth(7).setVisible(false));
        this.barriers = [this.rect.x0 + 8, this.rect.x1 - 8].map((bx) => {
            const zone = scene.add.zone(bx, y, 16, this.rect.h);
            scene.physics.add.existing(zone, true);
            zone.body.enable = false;
            const collider = scene.physics.add.collider(scene.player, zone);
            return { zone, collider, x: bx };
        });
        this.draw();
        const bus = getBus(scene);
        const tick = (time, delta) => this.step(time, delta);
        bus.updaters.add(tick);
        scene.events.once('shutdown', () => {
            bus.updaters.delete(tick);
            this.gfx.destroy(); this.label.destroy();
            this.banner.destroy();
            for (const m of this.markers) m.destroy();
            for (const b of this.barriers) {
                b.zone.destroy(); b.collider.destroy();
            }
        });
    }

    get def() { return COOP_BY_KEY[this.moduleKey] ?? null; }

    netPrefix() {
        return `module:${Math.round(this.cx)}:${Math.round(this.cy)}:`;
    }

    // Other players in THIS scene (BossArena.coopOthers shape).
    others() {
        const net = this.scene.network;
        if (!net?.socket?.connected) return [];
        const key = this.scene.scene?.key;
        return Object.values(net.otherPlayers ?? {})
            .filter((p) => p && (!key || !p.myData?.scene
                || p.myData.scene === key));
    }

    coopPresent() { return this.others().length > 0; }

    setLocked(locked) {
        if (this.locked === locked) return;
        this.locked = locked;
        for (const b of this.barriers) b.zone.body.enable = locked;
        this.draw();
    }

    flash(text, time) {
        this._flashText = text;
        this._flashUntil = time + 2600;
    }

    startModule() {
        if (!this.moduleKey || this.state !== 'idle') return false;
        if (!isAuthority(this.scene)) return false;
        this.state = 'active';
        this.targetEnemies = {};
        this.adds = new Set();
        this.bossEnemy = null;
        this.bossSeenAlive = false;
        if (this.moduleKey === 'boss') {
            this.spawnBossModuleBoss(1);
            if (!this.bossEnemy) {
                this.state = 'cooldown';
                this.flash('BOSS FAILED TO SPAWN — STEP OUT TO RESET',
                    this.scene.time.now);
                return false;
            }
            this.flash(`${this.title} — FIGHT`, this.scene.time.now);
        } else {
            const created = createCoopState(this.moduleKey, {
                coop: this.coopPresent(), anchor: this.anchor,
            });
            this.coopState = created.state;
            this.applyEvents(created.events);
            const role = this.def.roles.find(
                (r) => r.key === this.coopState.roles.host);
            this.flash(`${this.def.name} — YOU: ${role?.label ?? ''}`
                + (this.coopState.scaled ? ' (SCALED SOLO)' : ''),
                this.scene.time.now);
        }
        playSound(this.scene, 'energysound', { volume: 0.5 });
        this.draw();
        return true;
    }

    spawnModuleEnemy(type, x, y, suffix, hp = null) {
        const enemy = this.scene.spawnManager?.spawnWired(
            type, x, y, this.netPrefix() + suffix);
        const one = Array.isArray(enemy) ? enemy[0] : enemy;
        if (!one) return null;
        if (hp && hp > 0) {
            one.maxHealth = Math.round(hp);
            one.health = Math.round(hp);
            one.updateHealthBar?.();
        }
        if (type === 'duck') one.off?.('die');
        // Module-owned: no boss rematch trigger on death
        // (the module owns respawn/retry; _baseEnemy checks
        // this stamp, cleared on pooled re-activate).
        one._moduleOwned = true;
        return one;
    }

    spawnBossModuleBoss(hpFrac = 1) {
        const boss = this.spawnModuleEnemy(this.bossType,
            this.anchor.boss.x, this.anchor.boss.y, 'boss');
        this.bossEnemy = boss;
        if (boss && hpFrac < 1) {
            boss.health = Math.max(1,
                Math.floor((boss.maxHealth ?? boss.health) * hpFrac));
            boss.updateHealthBar?.();
        }
        if (boss) this.bossSeenAlive = true;
        return boss;
    }

    // Divided Choir boss: miniboss under a shield wrapper.
    // The miniboss is pooled: store its original TakeDamage
    // once and always wrap THAT, never the previous spawn's
    // wrapper (stacked wrappers kept stale shield closures
    // alive). cleanupEntities/_baseEnemy.activate restore
    // the original, so a pooled reuse outside the module is
    // never shield-gated (BossArena store+restore pattern).
    spawnChoirBoss(hpFrac = 1) {
        const boss = this.spawnModuleEnemy('miniboss',
            this.anchor.boss.x, this.anchor.boss.y, 'boss');
        this.bossEnemy = boss;
        if (!boss) return null;
        if (hpFrac < 1) {
            boss.health = Math.max(1,
                Math.floor((boss.maxHealth ?? boss.health) * hpFrac));
            boss.updateHealthBar?.();
        }
        boss._moduleOrigTakeDamage ??= boss.TakeDamage;
        const orig = boss._moduleOrigTakeDamage;
        boss.TakeDamage = (...args) => {
            if (this.coopState?.shielded && !boss.dead) {
                const now = this.scene.time.now;
                if (now > (this._shieldBannerAt ?? 0)) {
                    this._shieldBannerAt = now + 2500;
                    this.flash('SHIELDED — BREAK THE CONDUITS', now);
                }
                return false;
            }
            return orig.apply(boss, args);
        };
        return boss;
    }

    applyEvents(events) {
        const def = this.def;
        for (const ev of events ?? []) {
            if (ev.type === 'spawnTarget' && def) {
                const target = this.coopState.targets.find(
                    (t) => t.slot === ev.slot);
                if (!target) continue;
                const hp = def.targetHp
                    * (ev.hpFrac ?? target.hpFrac ?? 1);
                const enemy = this.spawnModuleEnemy(
                    def.targetType, target.x, target.y,
                    `target:${ev.slot}`, Math.max(10, hp));
                if (enemy) {
                    this.targetEnemies[ev.slot] = enemy;
                    target.netId = enemy.netId ?? null;
                }
            } else if (ev.type === 'removeTarget') {
                const e = this.targetEnemies[ev.slot];
                if (e?.active && !e.dead) { e._netNoRewardDespawn = true; e.deactivate?.(); }
                delete this.targetEnemies[ev.slot];
            } else if (ev.type === 'spawnBoss') {
                this.spawnChoirBoss(ev.hpFrac ?? 1);
                if (this.coopState) {
                    this.coopState.bossNetId
                        = this.bossEnemy?.netId ?? null;
                }
            } else if (ev.type === 'spawnAdds') {
                ev.types.forEach((type, i) => {
                    const baseX = ev.x ?? (i === 0
                        ? this.anchor.west.x : this.anchor.east.x);
                    const x = Math.max(this.rect.x0 + 64,
                        Math.min(this.rect.x1 - 64,
                            ev.x ? baseX + (i === 0 ? -280 : 280)
                                : baseX));
                    const y = type === 'kite' || type === 'pennant'
                        ? Math.max(this.rect.y0 + 64,
                            this.rect.y1 - 320)
                        : this.rect.y1 - 72;
                    const add = this.spawnModuleEnemy(
                        type, x, y,
                        `add:${this.scene.time.now}:${i}:${type}`);
                    if (add) this.adds.add(add);
                });
            } else if (ev.type === 'message') {
                this.flash(ev.text, this.scene.time.now);
            } else if (ev.type === 'success') {
                this.setCleared();
            } else if (ev.type === 'failed') {
                this.setFailed(ev.reason);
            }
        }
    }

    cleanupEntities() {
        // Leftover entities despawn WITHOUT die(): die()
        // pays the kill bounty and, for bosses, first-kill
        // loot/relic/rematch — a failed (or cleared) module
        // must not pay rewards for enemies nobody killed.
        // deactivate() is the pooled no-reward removal.
        for (const e of [...Object.values(this.targetEnemies),
            ...this.adds]) {
            if (e?.active && !e.dead) {
                e._netNoRewardDespawn = true;
                e.deactivate?.();
            }
        }
        if (this.bossEnemy) {
            const boss = this.bossEnemy;
            if (boss.active && !boss.dead) {
                boss._netNoRewardDespawn = true;
                boss.deactivate?.();
            }
            // Restore the unwrapped TakeDamage for pooled
            // reuse (see spawnChoirBoss).
            if (boss._moduleOrigTakeDamage) {
                boss.TakeDamage = boss._moduleOrigTakeDamage;
            }
        }
        this.targetEnemies = {};
        this.adds = new Set();
        this.bossEnemy = null;
    }

    setCleared() {
        if (this.state === 'cleared') return;
        this.state = 'cleared';
        this.setLocked(false);
        // Leftover adds/targets do not linger past the clear;
        // the boss is already dead on every clear path.
        const boss = this.bossEnemy;
        this.bossEnemy = null;
        this.cleanupEntities();
        this.bossEnemy = boss;
        this.flash(`${this.title} CLEAR`, this.scene.time.now);
        playSound(this.scene, 'shopInteractFinish', { volume: 0.7 });
        if (this.link) setSignal(this.scene, this.link, this.source, true);
        this.draw();
        // Scene hook (procgen finale draft). Host/solo only:
        // guests learn of the clear from the snapshot row and
        // the scene decides what that means for them there.
        this.scene.onCoopModuleCleared?.(this);
    }

    setFailed(reason) {
        if (this.state !== 'active') return;
        this.state = 'cooldown';
        this.setLocked(false);
        this.cleanupEntities();
        this.flash(reason === 'lantern'
            ? 'LANTERN SHATTERED — STEP OUT TO RETRY'
            : reason === 'ward'
                ? 'WARD SHATTERED — STEP OUT TO RETRY'
                : 'TIME UP — STEP OUT TO RETRY',
            this.scene.time.now);
        playSound(this.scene, 'energysound', { volume: 0.35 });
        this.draw();
    }

    // Host left mid-module: the new authority adopts the last
    // guest snapshot (progress/timer/roles carry, entities
    // respawn locally under the same netIds, alone = scaled).
    adoptFromSnapshot() {
        const snap = this.guestSnap;
        if (!snap) return false;
        // Drop the old host's puppets before respawning ours,
        // or frozen remote copies linger beside the real ones.
        const netEnemies = this.scene.spawnManager?.netEnemies;
        if (netEnemies) {
            for (const [id, e] of [...netEnemies]) {
                if (id.startsWith(this.netPrefix())) {
                    e.deactivate?.();
                    if (netEnemies.get(id) === e) netEnemies.delete(id);
                }
            }
        }
        this.targetEnemies = {};
        this.adds = new Set();
        this.bossEnemy = null;
        if (this.moduleKey === 'boss') {
            this.spawnBossModuleBoss(snap.bossHpFrac ?? 1);
            return !!this.bossEnemy;
        }
        const created = createCoopState(this.moduleKey, {
            coop: this.coopPresent(), anchor: this.anchor,
        });
        const state = created.state;
        state.round = snap.round;
        state.timerMs = snap.timerMs;
        state.windowMs = snap.windowMs;
        state.shielded = snap.shielded;
        if (snap.lit) state.lit = snap.lit; // Signal Plates adoption
        state.bossAlive = snap.bossAlive;
        state.bossHpFrac = snap.bossHpFrac;
        state.charge = snap.charge;
        if (state.relay && snap.relay) {
            state.relay = { ...snap.relay };
        }
        state.roles = { ...snap.roles };
        if (state.lantern && snap.lantern) {
            state.lantern.x = snap.lantern.x;
            state.lantern.hp = snap.lantern.hp;
        }
        for (const t of state.targets) {
            const s = snap.targets.find((x) => x.slot === t.slot);
            if (s) {
                t.alive = s.alive;
                t.pending = s.pending;
                t.hpFrac = s.hpFrac;
            }
        }
        this.coopState = state;
        if (!this.coopPresent()) {
            const events = [];
            setScaled(state, events);
            this.applyEvents(events.filter(
                (e) => e.type === 'message'));
        }
        const events = state.targets.filter((t) => t.alive)
            .map((t) => ({ type: 'spawnTarget', slot: t.slot,
                hpFrac: t.hpFrac }));
        if (state.bossAlive) {
            events.push({ type: 'spawnBoss',
                hpFrac: state.bossHpFrac });
        }
        this.applyEvents(events);
        this.flash('HOST LEFT — YOU LEAD (SCALED)',
            this.scene.time.now);
        return true;
    }

    step(time, delta = 16) {
        const inside = playerInRect(this.scene, this.rect);
        const anyInside = anyPlayerInRect(this.scene, this.rect);
        if (!isAuthority(this.scene)) {
            if (this.state === 'idle' && inside && this.moduleKey
                && time - this._lastEnterSent > 500) {
                this._lastEnterSent = time;
                sendInteract(this.scene, this, 'enter');
            }
            // Same lock rule as the host, derived from local +
            // remote positions: barriers agree on both screens,
            // and reopen when everyone is out (no soft-lock).
            this.setLocked(this.state === 'active' && anyInside);
            this.draw();
            return;
        }
        if (this.state === 'idle') {
            if (anyInside && this.startModule()) {
                this.setLocked(anyInside);
            }
            this.draw();
            return;
        }
        if (this.state === 'cooldown') {
            this.setLocked(false);
            if (!anyInside) {
                this.state = 'idle';
                this.coopState = null;
                this.guestSnap = null;
            }
            this.draw();
            return;
        }
        if (this.state !== 'active') { this.draw(); return; }
        // Adoption: authority with a live guest snapshot but no
        // local state machine (host failover).
        if (this.moduleKey !== 'boss' && !this.coopState) {
            if (!this.adoptFromSnapshot()) {
                this.state = 'cooldown';
                this.draw();
                return;
            }
        }
        if (this.moduleKey === 'boss' && !this.bossEnemy
            && this.guestSnap) {
            if (!this.adoptFromSnapshot()) {
                this.state = 'cooldown';
                this.draw();
                return;
            }
        }
        this.setLocked(anyInside);
        if (this.moduleKey === 'boss') {
            const boss = this.bossEnemy;
            if (boss?.active && !boss.dead) this.bossSeenAlive = true;
            if (this.bossSeenAlive
                && (!boss || !boss.active || boss.dead)) {
                this.setCleared();
            }
            this.draw();
            return;
        }
        const state = this.coopState;
        const events = [];
        if (state.coop && !this.coopPresent()) {
            setScaled(state, events);
        }
        const players = [{
            role: state.roles.host,
            x: this.scene.player?.x ?? 0,
            y: this.scene.player?.y ?? 0,
            alive: !!this.scene.player?.alive,
            downed: !!this.scene.player?.downed,
        }];
        for (const ghost of this.others()) {
            players.push({
                role: state.roles.guest,
                x: ghost.x, y: ghost.y,
                alive: !ghost.isDead, downed: !!ghost.isDowned,
            });
        }
        const targets = {};
        for (const t of state.targets) {
            const e = this.targetEnemies[t.slot];
            targets[t.slot] = e ? {
                alive: !!e.active && !e.dead,
                hpFrac: e.health / Math.max(1, e.maxHealth),
                x: e.x, y: e.y, netId: e.netId ?? null,
            } : { alive: false, hpFrac: 0 };
        }
        const adds = [...this.adds].filter((e) => e.active && !e.dead);
        const lanternThreats = state.lantern
            ? adds.filter((e) => Math.hypot(
                e.x - state.lantern.x,
                e.y - state.lantern.y) <= 85).length
            : 0;
        events.push(...tickCoop(state, {
            dtMs: delta, players, targets,
            boss: state.key === 'dividedChoir' ? {
                alive: !!this.bossEnemy?.active
                    && !this.bossEnemy.dead,
                hpFrac: this.bossEnemy
                    ? this.bossEnemy.health
                        / Math.max(1, this.bossEnemy.maxHealth)
                    : 0,
                netId: this.bossEnemy?.netId ?? null,
            } : null,
            addsAlive: adds.length, lanternThreats,
        }));
        this.applyEvents(events);
        this.draw();
    }

    // Wire snapshot for the puzzle row: full module view at
    // ~3Hz, immediately on phase/message change.
    moduleSnapshotForWire() {
        if (this.state !== 'active' && this.state !== 'cooldown') {
            return null;
        }
        let snap = null;
        if (this.moduleKey === 'boss') {
            const boss = this.bossEnemy;
            snap = {
                key: 'boss', boss: this.bossType,
                phase: this.state === 'active' ? 'active' : 'failed',
                bossHpFrac: boss
                    ? Math.max(0, Math.min(1,
                        boss.health / Math.max(1, boss.maxHealth)))
                    : 0,
                objective: 'Defeat the boss — gates open on clear',
                message: this._flashText,
                messageSeq: this.bossMessageSeq,
            };
        } else if (this.coopState) {
            snap = coopSnapshot(this.coopState);
            if (this.state === 'cooldown') snap.phase = 'failed';
        }
        if (!snap) return null;
        this._snapSeq++;
        const phaseKey = `${snap.phase}:${snap.messageSeq}`;
        if (phaseKey !== this._lastSentPhase
            || this._snapSeq % 4 === 0) {
            this._lastSentPhase = phaseKey;
            return snap;
        }
        return null;
    }

    applyNetState(state, t = null, m = undefined) {
        const snap = this.moduleKey === 'boss'
            ? sanitizeBossModuleSnapshot(m)
            : sanitizeCoopSnapshot(m);
        if (snap && snap.key === this.moduleKey) {
            const prevSeq = this.guestSnap?.messageSeq ?? 0;
            this.guestSnap = snap;
            if (snap.message && snap.messageSeq !== prevSeq) {
                this.flash(snap.message, this.scene.time.now);
            }
            if (snap.phase === 'failed') {
                this.state = 'cooldown';
                this.setLocked(false);
            }
        }
        if (state === 2) {
            if (this.state !== 'cleared') {
                this.state = 'cleared';
                this.setLocked(false);
                this.flash(`${this.title} CLEAR`,
                    this.scene.time.now);
                if (this.link) {
                    setSignal(this.scene, this.link, this.source, true);
                }
                this.scene.onCoopModuleCleared?.(this);
            }
        } else if (state === 1) {
            if (this.state === 'idle' || this.state === 'cooldown') {
                this.state = 'active';
            }
        } else if (state === 0 && this.state !== 'cleared') {
            this.state = snap?.phase === 'failed'
                ? 'cooldown' : 'idle';
            this.setLocked(false);
        }
        this.draw();
    }

    // Current view for rendering: host state machine snapshot,
    // guest snapshot, or a boss-module view. One shape, so host
    // and guest draw identical markers/objectives.
    view() {
        if (this.moduleKey === 'boss') {
            if (isAuthority(this.scene) && this.state === 'active') {
                const boss = this.bossEnemy;
                return {
                    key: 'boss', phase: 'active',
                    objective: 'Defeat the boss — gates open on clear',
                    bossHpFrac: boss
                        ? boss.health / Math.max(1, boss.maxHealth)
                        : 0,
                    targets: [], plates: [], lantern: null,
                    shielded: false, progress: boss
                        ? 1 - boss.health
                            / Math.max(1, boss.maxHealth) : 0,
                };
            }
            return this.guestSnap ? {
                ...this.guestSnap, targets: [], plates: [],
                lantern: null, shielded: false,
                progress: 1 - (this.guestSnap.bossHpFrac ?? 1),
            } : null;
        }
        if (isAuthority(this.scene) && this.coopState) {
            return coopSnapshot(this.coopState);
        }
        return this.guestSnap;
    }

    draw() {
        const g = this.gfx;
        if (!g) return;
        // Redraw at ~11Hz: markers/banner do not need 60fps,
        // and the host view snapshot allocates per draw.
        const drawNow = this.scene.time?.now ?? 0;
        if (drawNow - (this._lastDrawAt ?? -1e9) < 90) return;
        this._lastDrawAt = drawNow;
        const { x0, y0, w, h } = this.rect;
        g.clear();
        const color = this.state === 'cleared' ? 0x4ade80
            : this.state === 'active' ? 0xef4444
                : this.moduleKey ? 0x67e8f9 : 0x64748b;
        g.lineStyle(3, color, 0.85).strokeRect(x0, y0, w, h);
        if (this.state === 'active') {
            g.fillStyle(color, 0.05).fillRect(x0, y0, w, h);
        }
        if (this.locked) {
            for (const b of this.barriers) {
                g.fillStyle(0x1e293b, 0.92).fillRect(b.x - 8, y0, 16, h);
                g.lineStyle(3, 0x94a3b8, 1);
                g.lineBetween(b.x - 4, y0, b.x - 4, y0 + h);
                g.lineBetween(b.x + 4, y0, b.x + 4, y0 + h);
                g.fillStyle(0xef4444, 1);
                g.fillRect(b.x - 8, y0, 16, 6);
                g.fillRect(b.x - 8, y0 + h - 6, 16, 6);
            }
        }
        const view = this.state === 'active'
            || this.state === 'cooldown' ? this.view() : null;
        const markerTexts = [];
        if (view) {
            for (const plate of view.plates ?? []) {
                const held = plate.occupied || plate.latchedMs > 0;
                g.fillStyle(held ? 0x4ade80 : 0x334155, 0.95)
                    .fillRect(plate.x - 44, this.rect.y1 - 14, 88, 12);
                g.lineStyle(3, held ? 0x4ade80 : 0xf0abfc, 1)
                    .strokeRect(plate.x - 44, this.rect.y1 - 14, 88, 12);
                markerTexts.push({
                    x: plate.x, y: this.rect.y1 - 34,
                    text: plate.label
                        + (plate.latchedMs > 0 && !plate.occupied
                            ? ` ${(plate.latchedMs / 1000).toFixed(0)}s`
                            : ''),
                });
            }
            for (const target of view.targets ?? []) {
                if (target.pending) {
                    markerTexts.push({
                        x: target.x, y: target.y - 54,
                        text: `${target.label} (sleeping)`,
                    });
                    continue;
                }
                if (!target.alive) continue;
                g.lineStyle(3, 0xfacc15, 0.95)
                    .strokeCircle(target.x, target.y, 34);
                g.fillStyle(0x1e293b, 0.9)
                    .fillRect(target.x - 36, target.y - 58, 72, 9);
                g.fillStyle(0xfacc15, 1)
                    .fillRect(target.x - 36, target.y - 58,
                        72 * Math.max(0, Math.min(1, target.hpFrac)), 9);
                markerTexts.push({
                    x: target.x, y: target.y - 76, text: target.label,
                });
            }
            if (view.lantern) {
                const ring = view.scaled ? 220 : 170;
                g.lineStyle(3, 0xfde68a, 0.8)
                    .strokeCircle(view.lantern.x, view.lantern.y, ring);
                g.fillStyle(0xfde68a, 1)
                    .fillCircle(view.lantern.x, view.lantern.y, 16);
                g.fillStyle(0x1e293b, 0.9)
                    .fillRect(view.lantern.x - 36, view.lantern.y - 44,
                        72, 9);
                g.fillStyle(0x4ade80, 1)
                    .fillRect(view.lantern.x - 36, view.lantern.y - 44,
                        72 * Math.max(0, Math.min(1,
                            view.lantern.hp / 100)), 9);
                markerTexts.push({
                    x: view.lantern.x, y: view.lantern.y - 62,
                    text: view.key === 'wardSiege'
                        ? `WARD ${Math.floor(view.charge ?? 0)}%`
                            + (view.lantern.moving
                                ? ' CHARGING' : ' — HOLD THE RING')
                        : view.lantern.moving
                            ? 'LANTERN MOVING' : 'ESCORT RING',
                });
                if (view.key !== 'wardSiege') {
                    // Goal marker at the east end of the escort.
                    g.lineStyle(3, 0x4ade80, 0.9).strokeRect(
                        this.anchor.lanternGoalX - 24,
                        this.rect.y1 - 96, 48, 96);
                }
            }
            if (view.shielded) {
                g.lineStyle(4, 0x67e8f9, 0.9).strokeCircle(
                    this.anchor.boss.x, this.anchor.boss.y, 84);
                markerTexts.push({
                    x: this.anchor.boss.x, y: this.anchor.boss.y - 104,
                    text: 'SHIELDED — BREAK THE CONDUITS',
                });
            }
        }
        this.markers.forEach((marker, i) => {
            const entry = markerTexts[i];
            if (!entry) { marker.setVisible(false); return; }
            marker.setVisible(true)
                .setPosition(entry.x, entry.y)
                .setText(entry.text);
        });
        // Banner: flash message wins briefly, else the live
        // objective + role + timer (identical host/guest), else
        // the idle invitation with the solo/co-op terms.
        const now = this.scene.time?.now ?? 0;
        let bannerText = '';
        if (now < this._flashUntil && this._flashText) {
            bannerText = this._flashText;
        } else if (view && this.state === 'active') {
            const def = this.def;
            let head = this.title;
            if (def && view.roles) {
                const mine = isAuthority(this.scene)
                    ? view.roles.host : view.roles.guest;
                const role = def.roles.find((r) => r.key === mine);
                head += ` — YOU: ${role?.label ?? mine}`
                    + (view.scaled ? ' (SCALED SOLO)' : '');
            }
            if (Number.isFinite(view.timerMs)) {
                const secs = Math.max(0,
                    Math.ceil(view.timerMs / 1000));
                head += ` · ${Math.floor(secs / 60)}:`
                    + `${String(secs % 60).padStart(2, '0')}`;
            }
            if (view.windowMs != null) {
                head += ` · ⏱ ${(view.windowMs / 1000).toFixed(1)}s`;
            }
            bannerText = `${head}\n${view.objective ?? ''}`;
        } else if (this.state === 'idle' && this.moduleKey) {
            bannerText = this.moduleKey === 'boss'
                ? 'Enter to start the boss fight — gates lock '
                    + 'while you are inside, open on clear'
                : `${this.def.tagline}\nEnter to start — solo runs `
                    + 'the scaled variant, bring a partner for '
                    + 'split roles';
        } else if (this.state === 'cleared') {
            bannerText = `${this.title} CLEAR`;
        }
        if (bannerText) {
            this.banner.setVisible(true).setText(bannerText);
        } else {
            this.banner.setVisible(false);
        }
    }
}
