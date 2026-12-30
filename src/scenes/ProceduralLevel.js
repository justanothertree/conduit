import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";
import {
    generateProcMap, dailyDateFromSeed, dailyThemeForSeed,
    featuredRecognition, PROC_AGGRO_CAP_PX, procLayout,
    CHUNK_H,
} from "../things/procgen.js";
import {
    decideDailyEntry, finishDailyRun, dailyRunElapsed,
} from "../things/dailyRun.js";
import { showDailyFinishPanel, dailyLocalBest }
    from "../domStuff/communityMaps.js";
import { loadTouchSettings } from "../domStuff/TouchControls.js";
import { PbGhostSession, dailyMapPbGhostKey }
    from "../things/pbGhost.js";
import { TimeTrialRecorder, TimeTrialGhost }
    from "../things/timeTrialGhost.js";
import { runRelicOffer, applyRunDraftPick, runDraftCardDef,
    sanitizeRunRelics, finaleDraftOffer, applyFinaleDraftPick,
    finaleDraftCardDef, sanitizeRunWeapon }
    from "../things/runDraft.js";
import { equippedRelics } from "../things/relics.js";
import { showDraftPanel, hideDraftPanel }
    from "../domStuff/draftPanel.js";

// Procedural run scene (#proc=SEED, Part 19 D3 C5). The map is
// derived from the seed alone, so every client builds the
// identical map; mob netIds follow tile positions, so host sync
// works with no extra messages. Registered only on the #proc
// route (main.js), like EditorLevel. Pickups never persist
// (editorPlaytest protections).
//
// Daily Map (item 6): a seed of the form daily-YYYY-MM-DD is that
// UTC day's map — identical for every player — and its finish
// goes to the daily best-times board (finishLine routes here via
// this.dailyMap). Ordinary proc seeds keep the old behavior:
// depth/time per seed, no board.
const TILEMAP_KEY = 'proceduralLevelMap';
let preRunSnapshot = null;
let preRunFields = null;
const SNAPSHOT_FIELDS = ['power', 'upgrades', 'collectedItems', 'cards', 'bestRuns', 'flags'];

// Daily run state, module-level so a death-restart (scene restart)
// keeps the race clock running from the original spawn — dying
// costs time instead of resetting it, same as community runs
// (EditorLevel.communityRun). Entry decisions (continue vs fresh)
// live in things/dailyRun.js: a fresh clock ALWAYS clears the
// checkpoint, so post-finish death/R can never pair a 0.00s timer
// with a late checkpoint respawn (the timer exploit).
let dailyRun = null;

// PB ghost session for the Daily Map run (pbGhost.js):
// module-level like dailyRun so the recording + shadow
// survive the death-restart scene rebuild on the same clock.
// Ordinary proc seeds never build one (inert), and neither
// do race/community maps (EditorLevel, untouched). The
// ghost store is its own localStorage record — bestRuns/
// flags are snapshot-restored on shutdown and would wipe it.
let dailyPbGhost = null;

// Run-relic draft state (Milestone 2, runDraft.js): module-
// level keyed by seed so a death-restart (scene rebuild)
// keeps the run's picks and claimed draft points, exactly
// like dailyRun above. A different seed starts a fresh draft
// run. Picks are owner-local (each client drafts its own —
// procs are owner-local in synergyRuntime.js), never saved,
// and the Daily Map never drafts at all (leaderboard map:
// excluded, not cosmetic).
let procDraftRun = null;
const PROC_DRAFT_DEPTHS = [0.38, 0.72]; // provisional

export function procSeedFromHash(hash = window.location.hash) {
    const match = hash.match(/^#proc=([A-Za-z0-9_-]{1,32})$/);
    return match ? match[1] : null;
}

export default class ProceduralLevel extends BaseGame {
    constructor() {
        super('ProceduralLevel');
        this.editorPlaytest = true;
    }

    create() {
        const seed = procSeedFromHash() ?? 'daily';
        this.procSeed = seed;
        const dailyDate = dailyDateFromSeed(seed);
        this.dailyMap = dailyDate
            ? { date: dailyDate, seed, theme: dailyThemeForSeed(seed) }
            : null;
        let continuingRun = false;
        // Fresh daily run => spawn at the map spawn, never at a
        // checkpoint inherited from a finished/previous run.
        this.dailyFreshRun = false;
        if (this.dailyMap) {
            const entry = decideDailyEntry(
                dailyRun, seed, performance.now());
            dailyRun = entry.run;
            continuingRun = entry.continuing;
            if (entry.clearCheckpoint) {
                this.dailyFreshRun = true;
                GameManager.checkpoint = null;
                GameManager.useLastLocation = false;
            }
        }
        if (!preRunSnapshot) {
            // Non-Daily runs also snapshot the loadout: the
            // finale draft weapon is run-scoped (Milestone B),
            // so the real weapons restore on shutdown and the
            // shutdown save() persists the originals, never the
            // draft pick. Daily has no finale draft and keeps
            // its old weapon behaviour.
            preRunFields = this.dailyMap ? SNAPSHOT_FIELDS
                : [...SNAPSHOT_FIELDS, 'weapons'];
            preRunSnapshot = Object.fromEntries(preRunFields.map(
                (f) => [f, JSON.parse(JSON.stringify(GameManager[f]))]));
        }
        GameManager.saveSuppressed = true;
        // Daily theme/mutators HUD chip (Pillar 4): announced
        // in-run as well as on the Daily card; removed on
        // shutdown so it never leaks into other scenes.
        if (this.dailyMap?.theme) {
            installDailyThemeHud(this.dailyMap.theme);
        }
        this.events.once('shutdown', () => {
            removeDailyThemeHud();
            // Suppress the Escape auto-pick: leaving the scene
            // is not a pick. The point is claimed only on pick
            // (Milestone A fix 4), so an unpicked hand stays
            // pending in procDraftRun and reopens after a
            // death-restart rebuilds the scene.
            this._draftOpen = false;
            this._procDraftOffer = null;
            this._procDraftPoint = null;
            hideDraftPanel('proc-draft-panel');
            // Leaving closes the draft run: re-entering the
            // same seed later is a fresh run (Dec 29 fix 4).
            // A death/R restart keeps picks: respawnPlayer is
            // wrapped below to set an explicit restart marker
            // BEFORE the restart (Dec 30 fix 2), so a slow
            // rebuild can never drop picks the way the old
            // 10-frame window could.
            if (procDraftRun && !procDraftRun.restartExpected) {
                procDraftRun.closed = true;
            }
            removeProcDraftHud();
            for (const f of preRunFields ?? SNAPSHOT_FIELDS) {
                GameManager[f] = JSON.parse(JSON.stringify(preRunSnapshot[f]));
            }
            preRunFields = null;
            // Clear it: the next procedural run must snapshot
            // fresh state, not restore this stale one.
            preRunSnapshot = null;
            GameManager.saveSuppressed = false;
            GameManager.save();
        });
        // Consume the explicit restart marker (fix 2): this
        // create() is the rebuild it announced, however long
        // it took. A closed run with no marker stays closed.
        if (procDraftRun?.restartExpected) {
            procDraftRun.restartExpected = false;
            procDraftRun.closed = false;
        }
        if (!procDraftRun || procDraftRun.seed !== seed
            || procDraftRun.closed || this.dailyMap) {
            procDraftRun = { seed, runRelics: [], claimed: [],
                pendingPoint: null, finaleClaimed: false,
                finalePending: false, runWeapon: null };
        }
        this.runWeapon = this.dailyMap ? null
            : sanitizeRunWeapon(procDraftRun.runWeapon);
        this.runRelics = this.dailyMap
            ? [] : sanitizeRunRelics(procDraftRun.runRelics);
        this._draftOpen = false;
        this._procDraftPoint = null;
        // Cache the route height once per scene build: the
        // draft tick used to re-derive the whole proc layout
        // every frame just to compare depth fractions.
        this._procRouteH = (procLayout(seed).archetype.rows
            * CHUNK_H + 2) * 32;
        const map = generateProcMap(seed);
        if (this.cache.tilemap.exists(TILEMAP_KEY)) {
            this.cache.tilemap.remove(TILEMAP_KEY);
        }
        this.cache.tilemap.add(TILEMAP_KEY, {
            format: Phaser.Tilemaps.Formats.TILED_JSON,
            data: map,
        });
        this.setupLevel({
            world: [0, 0, map.width * 32, map.height * 32],
            tilemap: TILEMAP_KEY,
            music: 'music1',
        });
        // On-screen fights (Milestone 5): cap long-range enemy
        // initiation at PROC_AGGRO_CAP_PX in procgen only
        // (needler/turret/harrier/spitter fire/dive ranges in
        // the wild reach 520-900px, off a phone screen; every
        // initiation is already LOS-gated, so no through-wall
        // aggro). Clamping the spawned instances persists
        // through pooling (ranges are constructor-set) and is
        // re-applied on every scene rebuild; guests' puppets
        // never run AI, the host's clamp governs the fight.
        for (const enemy of
            this.spawnManager?.netEnemies?.values() ?? []) {
            if (enemy.fireRange > PROC_AGGRO_CAP_PX) {
                enemy.fireRange = PROC_AGGRO_CAP_PX;
            }
            if (enemy.diveRange > PROC_AGGRO_CAP_PX) {
                enemy.diveRange = PROC_AGGRO_CAP_PX;
            }
        }
        if (!this.playerSpawned) {
            GameManager.useLastLocation = false;
            this.spawnPlayer(96, 96);
        }
        // Explicit draft-restart marker (Dec 30 fix 2):
        // respawnPlayer is the single choke point for death
        // respawn and R restart (Player.js untouched). Mark
        // the run before it restarts the scene; leaving any
        // other way closes the run in shutdown above.
        if (this.player && !this.player._draftRestartWrapped) {
            this.player._draftRestartWrapped = true;
            const respawnPlayer =
                this.player.respawnPlayer.bind(this.player);
            this.player.respawnPlayer = () => {
                if (procDraftRun && !this.player.downed) {
                    procDraftRun.restartExpected = true;
                }
                respawnPlayer();
            };
        }
        // Death/respawn restarts the scene and setupRaceTimer zeroed
        // the clock; put back the elapsed daily-run time.
        if (continuingRun && this.raceTimer) {
            this.raceTime = dailyRunElapsed(dailyRun, performance.now());
            this.raceTimeText?.setText(this.raceTime.toFixed(2));
        }
        // PB ghost: a fresh run records from spawn and races
        // today's stored best; a death-continuing run keeps
        // its session (same clock). A continuing run with no
        // session (should not happen — sessions are
        // module-level) still races the shadow but does not
        // record: a late-start recording would be out of sync
        // and must never replace the ghost.
        if (this.dailyMap) {
            const key = dailyMapPbGhostKey(this.dailyMap.date);
            if (!continuingRun || !dailyPbGhost
                || dailyPbGhost.key !== key) {
                dailyPbGhost?.cancel();
                dailyPbGhost = key ? new PbGhostSession({
                    scene: this,
                    key,
                    clock: () => (typeof this.raceTime === 'number'
                        ? this.raceTime : null),
                    Recorder: TimeTrialRecorder,
                    Ghost: TimeTrialGhost,
                    record: !continuingRun,
                }) : null;
            } else {
                dailyPbGhost.scene = this;
            }
        } else {
            dailyPbGhost?.cancel();
            dailyPbGhost = null;
            // Restore the run-relic HUD chip after a
            // death-restart (shutdown removed it; picks live
            // in procDraftRun) and reopen an unpicked draft
            // hand left pending by the death (fix 4). Daily
            // never drafts and never shows the chip.
            // Finale weapon carry (Milestone B): the player is
            // rebuilt per create() equipping the snapshot
            // loadout, so re-equip the run weapon into Slot 2.
            if (this.runWeapon && this.player
                && GameManager.weapons.right !== this.runWeapon) {
                this.player.equipWeapon(this.runWeapon, 1);
            }
            installProcDraftHud(this.runRelics, this.runWeapon);
            const pending = procDraftRun?.pendingPoint;
            if (procDraftRun?.finalePending
                && !procDraftRun.finaleClaimed) {
                this.openFinaleDraft();
            } else if (Number.isInteger(pending)
                && !procDraftRun.claimed.includes(pending)) {
                this.openProcDraft(pending);
            }
        }
    }

    update(time, delta) {
        super.update(time, delta);
        if (this.dailyMap) dailyPbGhost?.tick();
        else this.tickProcDraft();
    }

    // Depth-milestone draft points: crossing 38% / 72% of the
    // map's depth offers a pick-1-of-3 run-relic hand. The
    // panel is pause-safe via _pickPanelInvuln (World 3 pick
    // precedent — lingering enemies/projectiles cannot punish
    // reading the cards); Escape auto-picks the first card so
    // a draft point can never soft-lock the run.
    tickProcDraft() {
        if (this._draftOpen || !this.player?.alive) return;
        // Draft depth is measured against the ROUTE height,
        // not the world height: the optional finale annex
        // below the route (Milestone 5) must not push the
        // draft points deeper into the run. Height is cached
        // in create() (fix 4).
        const worldH = this._procRouteH
            ?? (procLayout(this.procSeed).archetype.rows
                * CHUNK_H + 2) * 32;
        if (!procDraftRun) return;
        // An unpicked pending hand reopens here too (covers a
        // death that somehow rebuilt without create()'s
        // reopen, e.g. respawn-in-place paths).
        if (procDraftRun.finalePending
            && !procDraftRun.finaleClaimed) {
            this.openFinaleDraft();
            return;
        }
        if (Number.isInteger(procDraftRun.pendingPoint)
            && !procDraftRun.claimed
                .includes(procDraftRun.pendingPoint)) {
            this.openProcDraft(procDraftRun.pendingPoint);
            return;
        }
        const point = PROC_DRAFT_DEPTHS.findIndex(
            (frac, i) => !procDraftRun.claimed.includes(i)
                && this.player.y >= frac * worldH);
        if (point < 0) return;
        // Claim on PICK, not panel-open (fix 4): opening only
        // marks the point pending, so dying with the panel up
        // does not burn the draft.
        procDraftRun.pendingPoint = point;
        this.openProcDraft(point);
    }

    openProcDraft(point) {
        const offer = runRelicOffer({
            equipped: equippedRelics().map((r) => r.key),
            runRelics: this.runRelics,
            seedKey: this.procSeed,
            point,
        });
        this._draftOpen = true;
        this._procDraftOffer = offer;
        this._procDraftPoint = point;
        if (procDraftRun) procDraftRun.pendingPoint = point;
        if (this.player) this.player._pickPanelInvuln = true;
        showDraftPanel({
            id: 'proc-draft-panel',
            ariaLabel: 'Run relic draft pick',
            title: 'DRAFT PICK \u2014 CHOOSE 1 RELIC',
            sub: 'A run relic for this procedural run only '
                + '(never saved, no ownership). Trigger relics '
                + 'only \u2014 no passive stacking, no movement '
                + 'effects. Your pick is yours alone in co-op.',
            cards: offer.map((key) => {
                const def = runDraftCardDef(key);
                return { key, icon: def.icon, name: def.name,
                    desc: def.desc,
                    foot: def.relic ? 'run relic \u2014 this run only'
                        : 'one-time' };
            }),
            canPick: true,
            onPick: (key) => this.pickProcDraft(key),
            onEscape: () => {
                if (this._draftOpen && this._procDraftOffer) {
                    this.pickProcDraft(this._procDraftOffer[0]);
                }
            },
            footer: this.runRelics.length
                ? `Active: ${this.runRelics.join(' \u00b7 ')}`
                : 'No run relics yet',
        });
    }

    pickProcDraft(key) {
        if (!this._draftOpen) return false;
        const isFinale = this._procDraftPoint === 'finale';
        const applied = isFinale
            ? applyFinaleDraftPick(this.runRelics, key)
            : applyRunDraftPick(this.runRelics, key);
        if (!applied) return false;
        this.runRelics = applied.runRelics;
        if (applied.weapon) {
            this.runWeapon = applied.weapon;
            this.player?.equipWeapon?.(applied.weapon, 1);
        }
        if (procDraftRun) {
            procDraftRun.runRelics = applied.runRelics;
            if (isFinale) {
                procDraftRun.finaleClaimed = true;
                procDraftRun.finalePending = false;
                procDraftRun.runWeapon = this.runWeapon;
            }
            // Claim the point now that a pick landed (fix 4).
            const point = this._procDraftPoint
                ?? procDraftRun.pendingPoint;
            if (Number.isInteger(point)
                && !procDraftRun.claimed.includes(point)) {
                procDraftRun.claimed.push(point);
            }
            if (!isFinale) procDraftRun.pendingPoint = null;
        }
        this._procDraftPoint = null;
        if (applied.consumable === 'draft_heal') {
            this.player?.adjustHealth?.(25);
        } else if (applied.consumable === 'draft_rally') {
            this.player?.adjustHealth?.(50);
        } else if (applied.consumable === 'draft_feast') {
            this.player?.adjustHealth?.(100);
        }
        this._draftOpen = false;
        this._procDraftOffer = null;
        hideDraftPanel('proc-draft-panel');
        if (this.player) this.player._pickPanelInvuln = false;
        installProcDraftHud(this.runRelics, this.runWeapon);
        return true;
    }

    // Finale module cleared (puzzlePieces.CoopModule hook,
    // host and guest alike): grant the finale draft hand for
    // the rest of this run. Daily excluded — no draft, relics
    // inert, the finale stays a pure optional fight there.
    // Claim on pick like the depth drafts: dying with the
    // panel up reopens it after the restart.
    onCoopModuleCleared(piece) {
        if (this.dailyMap || !piece?.finale) return;
        if (!procDraftRun || procDraftRun.finaleClaimed) return;
        procDraftRun.finalePending = true;
        if (!this._draftOpen) this.openFinaleDraft();
    }

    openFinaleDraft() {
        if (this.dailyMap || this._draftOpen) return;
        const offer = finaleDraftOffer({
            equipped: equippedRelics().map((r) => r.key),
            runRelics: this.runRelics,
            weapons: [GameManager.weapons.left,
                GameManager.weapons.right],
            seedKey: this.procSeed,
        });
        this._draftOpen = true;
        this._procDraftOffer = offer;
        this._procDraftPoint = 'finale';
        if (this.player) this.player._pickPanelInvuln = true;
        showDraftPanel({
            id: 'proc-draft-panel',
            ariaLabel: 'Finale draft pick',
            title: 'FINALE CLEAR \u2014 CHOOSE 1',
            sub: 'The finale draft carries into the rest of '
                + 'this run only (never saved, no ownership): '
                + 'a run weapon for Slot 2, a run relic, or a '
                + 'heal. Your pick is yours alone in co-op.',
            cards: offer.map((key) => {
                const def = finaleDraftCardDef(key);
                return { key, icon: def.icon, name: def.name,
                    desc: def.desc,
                    foot: def.weapon ? 'run weapon \u2014 Slot 2, this run only'
                        : def.relic ? 'run relic \u2014 this run only'
                            : 'one-time' };
            }),
            canPick: true,
            onPick: (key) => this.pickProcDraft(key),
            onEscape: () => {
                if (this._draftOpen && this._procDraftOffer) {
                    this.pickProcDraft(this._procDraftOffer[0]);
                }
            },
            footer: this.runRelics.length
                ? `Active: ${this.runRelics.join(' \u00b7 ')}`
                : 'No run relics yet',
        });
    }

    // Finish line reached on the Daily Map (finishLine.js routes
    // here instead of the score boards): local best + shared board.
    onDailyFinish(time) {
        if (!this.dailyMap || !finishDailyRun(dailyRun)) return;
        // PB ghost: replace only when this finish beats the
        // local daily best (the same verdict
        // recordDailyLocalBest reaches inside the finish
        // panel, rounded the same way). Slower finishes and
        // partial/death-abandoned runs never overwrite.
        const rounded = Math.round(Number(time) * 100) / 100;
        const prevBest = dailyLocalBest(this.dailyMap.date);
        dailyPbGhost?.finish(Math.round(time * 1000),
            Number.isFinite(rounded) && rounded > 0
            && (prevBest === null || rounded < prevBest));
        dailyPbGhost = null;
        // A finished run owns no respawn point: clear it now so a
        // post-finish death/R starts a genuine fresh run from the
        // map spawn (decideDailyEntry also clears on re-entry).
        GameManager.checkpoint = null;
        GameManager.useLastLocation = false;
        // Featured weapon/relic challenge: recognition only.
        // Relics stay inert on Daily (relics.js gate); equipping
        // the featured gear earns a mark on the finish panel and
        // changes nothing about the run itself.
        const featured = featuredRecognition(
            this.dailyMap.theme, GameManager.weapons,
            GameManager.upgrades?.relics?.equipped);
        showDailyFinishPanel({
            date: this.dailyMap.date,
            time,
            featuredLine: featured?.line ?? null,
            onPlayAgain: () => this.restartDailyRun(),
        });
    }

    // Explicit restart (button / Play again): fresh clock, fresh
    // checkpoint. Replaying today's map is unlimited — the board
    // keeps each player's best.
    restartDailyRun() {
        dailyRun = null;
        // Abandoned run: shadow down, recording discarded —
        // a partial run never replaces the stored ghost.
        dailyPbGhost?.cancel();
        dailyPbGhost = null;
        GameManager.checkpoint = null;
        GameManager.useLastLocation = false;
        this.scene.restart();
    }

    spawnPlayer(x, y) {
        // Belt and braces with the checkpoint clear in create():
        // a fresh daily run never spawns at a checkpoint, even if
        // one was recorded between create() and the tilemap spawn
        // dispatch.
        const cp = this.dailyFreshRun ? null : GameManager.checkpoint;
        if (cp && cp.scene === 'ProceduralLevel') {
            super.spawnPlayer(cp.x, cp.y);
            return;
        }
        super.spawnPlayer(x, y);
    }
}

// Daily theme HUD chip: non-interactive, capped width so it
// wraps inside a 360px phone viewport instead of overflowing
// or covering touch controls. Placement is computed from the
// active touch/minimap scales: the old fixed top:48/right:10
// slot overlapped the touch pause button (top 10..88 at scale
// 1.3) and, in landscape, the minimap (top 84) — the chip is
// ~54px tall, so it ran 48..102 over both. Now it sits below
// the minimap (mirroring minimap.js's size + short-landscape
// cap and minimap.css's narrow top), shifted clear of the
// action cluster in short landscape; minimap disabled drops
// it below the pause button instead. Re-placed on resize
// (rotation moves the minimap between its narrow/wide slots).
let dailyChipResize = null;
function placeDailyThemeHud(chip) {
    const settings = loadTouchSettings();
    const narrow = window.innerWidth <= 520;
    const pauseBottom = Math.round(10 + 60 * settings.size);
    let top;
    if (settings.minimap === false) {
        top = pauseBottom + 8;
    } else {
        let mapH = Math.round(132 * settings.minimapSize);
        if (window.innerHeight < 520) {
            mapH = Math.min(mapH,
                Math.max(72, window.innerHeight - 294));
        }
        top = (narrow ? 184 : 84) + mapH + 8;
    }
    chip.style.top = `calc(env(safe-area-inset-top, 0px) + ${top}px)`;
    // Short landscape: the action cluster (210*size wide, 12px
    // off its edge) owns the bottom corner the chip would land
    // in below the minimap — shift inboard of it, on whichever
    // side the cluster sits (left-handed flips it).
    const short = window.innerHeight < 520;
    const inboard = short
        ? Math.round(12 + 210 * settings.size) + 8 : 10;
    if (short && settings.leftHanded) {
        chip.style.left =
            `calc(env(safe-area-inset-left, 0px) + ${inboard}px)`;
        chip.style.right = 'auto';
    } else {
        chip.style.right =
            `calc(env(safe-area-inset-right, 0px) + ${inboard}px)`;
        chip.style.left = 'auto';
    }
    chip.style.maxWidth = short ? 'min(42vw, 320px)' : 'min(62vw, 320px)';
}
function installDailyThemeHud(theme) {
    removeDailyThemeHud();
    const chip = document.createElement('div');
    chip.id = 'daily-theme-hud';
    chip.textContent = theme.hudLine;
    chip.style.cssText = [
        'position:fixed',
        'z-index:15', // below corner buttons/panels
        'padding:8px 10px',
        'font:600 13px/1.4 system-ui, sans-serif',
        'color:#d7e6f5',
        'background:rgba(20,20,32,.82)',
        'border:1px solid rgba(102,255,238,.5)',
        'border-radius:10px',
        'pointer-events:none',
        'overflow-wrap:break-word',
    ].join(';');
    document.body.appendChild(chip);
    placeDailyThemeHud(chip);
    dailyChipResize = () => placeDailyThemeHud(chip);
    window.addEventListener('resize', dailyChipResize);
}

function removeDailyThemeHud() {
    if (dailyChipResize) {
        window.removeEventListener('resize', dailyChipResize);
        dailyChipResize = null;
    }
    document.getElementById('daily-theme-hud')?.remove();
}

// Daily-run exits, same shape as EditorLevel's community buttons:
// plain DOM so they stay tappable above the canvas and touch
// controls; 44px+ targets, safe-area aware. Home is a full reload
// (saved-area boot lands on Home); Restart starts a fresh clock —
// death/respawn keeps the clock, this resets it.
function cornerButton(id, label, top, onClick) {
    if (document.getElementById(id)) return;
    const btn = document.createElement('button');
    btn.id = id;
    btn.type = 'button';
    btn.className = 'conduit-inline-btn';
    btn.textContent = label;
    btn.style.cssText = [
        'position:fixed',
        `top:calc(env(safe-area-inset-top, 0px) + ${top}px)`,
        'left:calc(env(safe-area-inset-left, 0px) + 10px)',
        'z-index:16', // below DOM panels (20): finish panel covers these
        'min-height:44px',
        'padding:10px 16px',
        'font:600 15px system-ui, sans-serif',
        'color:#fff',
        'background:rgba(20,20,32,.85)',
        'border:2px solid #66ffee',
        'border-radius:10px',
        'cursor:pointer',
        'touch-action:manipulation',
    ].join(';');
    btn.addEventListener('click', onClick);
    document.body.appendChild(btn);
}

export function installDailyMapButtons() {
    cornerButton('daily-home-btn', '\u2190 Home', 10, () => {
        window.location.href = window.location.pathname;
    });
    cornerButton('daily-restart-btn', 'Restart', 62, () => {
        document.activeGameScene?.restartDailyRun?.();
    });
}

// Run-relic HUD chip: non-interactive, capped width for a
// 360px phone, top-left clear of the minimap/pause cluster.
function installProcDraftHud(runRelics, runWeapon = null) {
    removeProcDraftHud();
    if (!runRelics?.length && !runWeapon) return;
    const chip = document.createElement('div');
    chip.id = 'proc-draft-hud';
    const parts = (runRelics ?? [])
        .map((k) => '\u25c6 '
            + (runDraftCardDef(`runrelic_${k}`)?.name ?? k));
    if (runWeapon) {
        parts.push('\u2694 '
            + (finaleDraftCardDef(`runweapon_${runWeapon}`)?.name
                ?? runWeapon));
    }
    chip.textContent = parts.join(' \u00b7 ');
    chip.style.cssText = [
        'position:fixed',
        'top:calc(env(safe-area-inset-top, 0px) + 10px)',
        'left:calc(env(safe-area-inset-left, 0px) + 10px)',
        'z-index:15',
        'max-width:min(52vw,320px)',
        'padding:6px 10px',
        'font:600 12px/1.4 system-ui, sans-serif',
        'color:#d7e6f5',
        'background:rgba(20,20,32,.82)',
        'border:1px solid rgba(132,204,22,.55)',
        'border-radius:10px',
        'pointer-events:none',
        'overflow-wrap:anywhere',
    ].join(';');
    document.body.appendChild(chip);
}

function removeProcDraftHud() {
    document.getElementById('proc-draft-hud')?.remove();
}
