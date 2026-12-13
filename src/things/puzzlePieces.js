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
        }
        if (state === null) continue;
        const row = { id: piece.netId, kind: piece.netKind, state };
        if (piece.netKind === 'switch' && piece.on && piece.offAt) {
            row.t = Math.max(0, Math.round(piece.offAt - scene.time.now));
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
        piece?.applyNetState?.(row.state, t);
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
export class SpikeTrap {
    constructor(scene, x, y, obj) {
        const props = getProperty(obj) ?? {};
        this.scene = scene;
        this.damage = Math.round(clampNum(props.damage, 1, 20, 5));
        register(scene, this);
        const widthTiles = Math.round(clampNum(props.width, 1, 8, 1));
        const w = widthTiles * TILE;
        const floorY = y + TILE / 2;
        this.gfx = scene.add.graphics().setDepth(4);
        const g = this.gfx;
        g.fillStyle(0x475569, 1).fillRect(-w / 2, -4, w, 4);
        g.fillStyle(0xcbd5e1, 1);
        for (let sx = -w / 2; sx < w / 2; sx += 16) {
            g.fillTriangle(sx, -4, sx + 16, -4, sx + 8, -26);
        }
        g.fillStyle(0xef4444, 0.9);
        for (let sx = -w / 2 + 4; sx < w / 2; sx += 32) {
            g.fillCircle(sx, -6, 2.5);
        }
        this.gfx.setPosition(x, floorY);
        this.zone = scene.add.zone(x, floorY - 12, w, 24);
        scene.physics.add.existing(this.zone, true);
        this.overlap = scene.physics.add.overlap(scene.player, this.zone,
            (player) => {
                const dir = player.x < x ? -1 : 1;
                player.TakeDamage?.(dir * 350, -550, this.damage, 600);
            });
        scene.events.once('shutdown', () => {
            this.gfx.destroy(); this.zone.destroy(); this.overlap.destroy();
        });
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
