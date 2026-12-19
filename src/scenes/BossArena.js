import BaseGame from "./_basegame.js";
import GameManager from "../things/GameManager.js";
import { activateModal, closeModalById } from "../domStuff/domPanels.js";

// BOSS ARENA / BOSS RUSH (Part 2). One generic arena reusing the
// existing boss classes through SpawnManager, entered from the
// hub's BOSS ARENA portal (west hall). Practice: pick any of the
// seven, fight it alone, menu returns on the kill. Gauntlet: the
// same seven in order against a running timer, local best saved.
// (The Glasswright joined as the seventh boss; a best set against
// the old six-boss rush is kept as-is and is simply harder to beat
// now — provisional, flagged for Evan/Yaya.)
//
// Policies (provisional, flagged for Evan/Yaya):
//   * Loadout as-is: relics work (campaign-wide by design),
//     World 6/7 weapon mods stay inert outside their worlds.
//     The gauntlet best is a local personal best, not a board,
//     so loadout differences only compete with yourself.
//   * No rewards and no death penalty in here: bounty/card/loot
//     are suppressed (scene.bossArena guards in _baseEnemy), and
//     money + entry health are snapshotted and restored on every
//     scene shutdown, so a practice death cannot wipe Source the
//     way Player.Died does in the campaign, and entering cannot
//     farm a heal. Gauntlet best (flags.bossRushBestMs) is the
//     one thing that persists out.
//   * Bosses always spawn in normal mode (never rematch-hard),
//     so practice and gauntlet times are comparable run to run.
//   * Full heal on entry and between gauntlet bosses; the timer
//     is the challenge. Death restarts the scene, respawns the
//     current boss, and the gauntlet clock keeps running.
//   * Multiplayer: host-authoritative like everywhere else. The
//     host picks; guests get the boss as a puppet with synced
//     telegraph constructs and cannot start a competing fight.
const TILEMAP_KEY = 'bossArenaMap';
const BOSS_X = 1024, BOSS_Y = 896; // tile (32,28), clear probe column
export const ARENA_BOSSES = [
    { key: 'boss9', method: 'spawnBoss9', label: 'THE SNIPER' },
    { key: 'boss14', method: 'spawnBoss14', label: 'THE COUNTERWEIGHT' },
    { key: 'boss15', method: 'spawnBoss15', label: 'THE FLOODWARDEN' },
    { key: 'boss16', method: 'spawnBoss16', label: 'THE BELLWRIGHT' },
    { key: 'boss17', method: 'spawnBoss17', label: 'THE ORRERY' },
    { key: 'boss18', method: 'spawnBoss18', label: 'THE LOOMWEAVER' },
    { key: 'boss19', method: 'spawnBoss19', label: 'THE GLASSWRIGHT' },
];

// Run state survives the death-restart (module-level, like the
// Daily Map run). Cleared on exit / gauntlet finish / practice kill.
let run = null; // {mode, index, startedAt}
let snapshot = null; // {money, health} restored on shutdown

function fmtMs(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '--:--';
    const s = ms / 1000;
    return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

// Generic arena geometry, generated like ProceduralLevel's map so
// every client builds the identical room (netIds follow the spawn
// point). Lobby west with the HOME portal, divider with a 4-tile
// doorway, 34x32-tile arena (the boss worlds' arenas are 29-35
// wide, 25-33 tall), side ledges at floor-4 and a centre-west
// ledge at floor-7 for the Sniper's low window. Clearance:
// doorway 4 high, ledge rises 4 are optional hops (the required
// route lobby->arena->lobby is flat walk), headroom everywhere
// is the full arena height.
function buildArenaMap() {
    const W = 56, H = 44, STONE = 157;
    const walls = new Array(W * H).fill(0);
    const layer2 = new Array(W * H).fill(0);
    const rect = (layer, x0, y0, x1, y1, gid) => {
        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) layer[y * W + x] = gid;
    };
    rect(walls, 0, 0, 1, H - 1, STONE);
    rect(walls, W - 2, 0, W - 1, H - 1, STONE);
    rect(walls, 0, 0, W - 1, 1, STONE);
    rect(walls, 2, 36, 51, 39, STONE);       // lobby + arena floor
    rect(walls, 2, 40, W - 3, H - 1, STONE); // foundation
    rect(walls, 14, 2, 49, 3, STONE);        // arena ceiling
    rect(walls, 14, 4, 14, 31, STONE);       // divider (doorway 32-35)
    rect(walls, 49, 4, 49, 35, STONE);       // east wall
    rect(walls, 18, 32, 22, 32, STONE);      // west ledge floor-4
    rect(walls, 41, 32, 45, 32, STONE);      // east ledge floor-4
    rect(walls, 26, 29, 31, 29, STONE);      // centre-west ledge floor-7
    // Decor accents (layer2, Worlds 8-10 style gids), clear of the
    // boss probe column (x32) and the doorway.
    for (const [x, y, gid] of [[6, 33, 241], [10, 33, 218], [20, 30, 274],
        [28, 27, 73], [36, 30, 241], [43, 30, 218], [47, 33, 274],
        [16, 10, 43], [47, 10, 44], [32, 6, 465]]) {
        layer2[y * W + x] = gid;
    }
    let nextId = 1;
    const objects = [{
        height: 32, id: nextId++, name: 'spawnPlayer', rotation: 0,
        type: '', visible: true, width: 32, x: 8 * 32, y: 33 * 32,
    }, {
        height: 32, id: nextId++, name: 'spawnText', rotation: 0,
        type: '', visible: true, width: 32, x: 4 * 32, y: 30 * 32,
        text: { text: 'BOSS ARENA', wrap: true },
    }];
    const layer = (id, name, data) => ({
        data, height: H, id, name, opacity: 1, type: 'tilelayer',
        visible: true, width: W, x: 0, y: 0,
    });
    return {
        compressionlevel: -1, height: H, infinite: false,
        layers: [
            layer(1, 'layer1', new Array(W * H).fill(0)),
            layer(2, 'layer2', layer2),
            {
                draworder: 'topdown', id: 3, name: 'objects', objects,
                opacity: 1, type: 'objectgroup', visible: true, x: 0, y: 0,
            },
            layer(4, 'walls', walls),
            layer(5, 'walls2', new Array(W * H).fill(0)),
        ],
        nextlayerid: 6, nextobjectid: nextId, orientation: 'orthogonal',
        properties: [{ name: 'mode', type: 'string', value: 'adventure' }],
        renderorder: 'right-down', tiledversion: '1.10.2',
        tileheight: 32, tilewidth: 32,
        tilesets: [{
            columns: 30, firstgid: 1, image: 'tilesheet.png',
            imageheight: 960, imagewidth: 960, margin: 0,
            name: 'tilesheet', spacing: 0, tilecount: 900,
            tileheight: 32, tilewidth: 32,
        }],
        type: 'map', version: '1.10', width: W,
    };
}

export default class BossArena extends BaseGame {
    constructor() {
        super('BossArena');
        this.editorPlaytest = true; // pickups/flags never persist
        this.bossArena = true;      // reward/rematch guards
    }

    create() {
        // Snapshot BEFORE setup: setupPlayer reads stats.health.
        snapshot = {
            money: GameManager.power.money,
            health: GameManager.stats.health,
        };
        this.events.once('shutdown', () => {
            this.teardownMenu();
            if (snapshot) {
                GameManager.power.money = snapshot.money;
                GameManager.stats.health = snapshot.health;
                GameManager.save();
            }
        });
        const map = buildArenaMap();
        if (this.cache.tilemap.exists(TILEMAP_KEY)) {
            this.cache.tilemap.remove(TILEMAP_KEY);
        }
        this.cache.tilemap.add(TILEMAP_KEY, {
            format: Phaser.Tilemaps.Formats.TILED_JSON, data: map,
        });
        GameManager.useLastLocation = false;
        this.setupLevel({
            world: [0, 0, map.width * 32, map.height * 32],
            tilemap: TILEMAP_KEY,
            music: 'music1',
        });
        // HOME portal in the lobby (floor top y=1152).
        this.setupReturnPortal(96, 1042, 0xffd76a, false);
        // Entry heal (restored to entry health on exit, see header).
        this.player.health = this.player.healthMax;
        GameManager.stats.health = this.player.healthMax;

        this.timerText = this.add.text(this.scale.width / 2, 12, '', {
            fontSize: '26px', color: '#ffd76a', fontStyle: 'bold',
            stroke: '#000000', strokeThickness: 5,
        }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(2000);

        // Fresh entry (hub portal / menu exit last time) clears a
        // stale run; only a death-restart resumes it.
        if (run && !run.resuming) run = null;
        if (run) run.resuming = false;
        this.player.once('playerdied', () => { if (run) run.resuming = true; });
        this.buildMenu();
        if (run) {
            // Death restart mid-run: same boss, clock still running.
            this.hideMenu();
            this.spawnCurrent();
        } else {
            this.showMenu();
        }
    }

    update(time, delta) {
        super.update(time, delta);
        if (run?.mode === 'gauntlet' && this.timerText) {
            this.timerText.setText(
                `${run.index + 1}/${ARENA_BOSSES.length}  ${fmtMs(performance.now() - run.startedAt)}`);
        } else if (this.timerText?.text) {
            this.timerText.setText('');
        }
        // Guest menu sync: when the host's boss arrives as a
        // puppet, get the menu out of the way; when it dies and
        // no local run owns the flow, bring the menu back.
        const bossActive = [...(this.spawnManager?.netEnemies.values() ?? [])]
            .some((e) => e.active && !e.dead && /^boss/.test(e.netType ?? ''));
        if (bossActive) {
            this._arenaFighting = true;
            if (this.menuPanel?.isConnected) this.hideMenu();
        } else if (this._arenaFighting && !run && !this.canPick()) {
            this._arenaFighting = false;
            this.showMenu();
        }
    }

    // Guests never start a fight: the host's boss arrives as a
    // puppet. Solo/offline isHost() is true.
    canPick() {
        const net = this.network;
        if (!net?.socket?.connected) return true;
        const othersHere = Object.values(net.otherPlayers ?? {})
            .some((p) => p?.myData?.scene === 'BossArena');
        return !othersHere || net.isHost();
    }

    startPractice(index) {
        if (!this.canPick()) return;
        if (this.currentBoss?.active && !this.currentBoss.dead) return;
        if (run?.mode === 'gauntlet') return;
        run = { mode: 'practice', index, startedAt: performance.now() };
        this.hideMenu();
        this.spawnCurrent();
    }

    startGauntlet() {
        if (!this.canPick()) return;
        if (this.currentBoss?.active && !this.currentBoss.dead) return;
        if (run?.mode === 'gauntlet') return;
        run = { mode: 'gauntlet', index: 0, startedAt: performance.now() };
        this.player.health = this.player.healthMax;
        this.hideMenu();
        this.banner('BOSS RUSH — 7 BOSSES');
        this.spawnCurrent();
    }

    spawnCurrent() {
        const def = ARENA_BOSSES[run.index];
        const boss = this.spawnManager[def.method](BOSS_X, BOSS_Y);
        this.currentBoss = boss;
        if (!boss) return;
        const onDie = () => this.onBossKilled(def);
        boss.once('die', onDie);
        this.events.once('shutdown', () => boss.off?.('die', onDie));
    }

    onBossKilled(def) {
        if (!run) return;
        if (run.mode === 'practice') {
            this.banner(`${def.label} DOWN`);
            run = null;
            this.time.delayedCall(1200, () => this.showMenu());
            return;
        }
        run.index++;
        if (run.index >= ARENA_BOSSES.length) {
            const ms = Math.round(performance.now() - run.startedAt);
            const best = GameManager.flags.bossRushBestMs || 0;
            const isBest = !best || ms < best;
            if (isBest) {
                GameManager.flags.bossRushBestMs = ms;
                GameManager.save();
            }
            this.banner(`RUSH CLEAR ${fmtMs(ms)}${isBest ? ' — NEW BEST' : ''}`);
            run = null;
            this.time.delayedCall(1600, () => this.showMenu());
            return;
        }
        this.banner(`${def.label} DOWN — ${run.index + 1}/${ARENA_BOSSES.length}`);
        this.player.health = this.player.healthMax;
        // Host/solo spawns the next; a guest waits for the puppet.
        if (this.canPick()) {
            this.time.delayedCall(2200, () => { if (run) this.spawnCurrent(); });
        }
    }

    banner(text) {
        const t = this.add.text(this.scale.width / 2, this.scale.height * 0.24,
            text, {
                fontSize: '30px', color: '#ffd76a', fontStyle: 'bold',
                stroke: '#000000', strokeThickness: 7,
            }).setOrigin(0.5).setScrollFactor(0).setDepth(2000);
        this.tweens.add({
            targets: t, alpha: 0, delay: 1400, duration: 600,
            onComplete: () => t.destroy(),
        });
    }

    exitToHub() {
        run = null;
        GameManager.useLastLocation = false;
        this.scene.start('Home');
    }

    // ---- DOM menu (44px+ targets, phone-first) ----
    // A modal like every other DOM panel (domPanels.js): while it
    // is open, game input / touch overlay / Esc-settings / chat
    // Enter pause behind it, Escape closes it, and Tab stays
    // inside. It is only in the DOM while open — isDomPanelOpen
    // keys on presence, so a display:none panel would gate input
    // for the whole fight.
    buildMenu() {
        this.teardownMenu();
        const panel = document.createElement('div');
        panel.id = 'boss-arena-menu';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Boss Arena');
        panel.style.cssText = [
            'position:fixed', 'left:50%', 'top:50%',
            'transform:translate(-50%,-50%)', 'z-index:18',
            'width:min(92vw,420px)', 'max-height:88vh', 'overflow-y:auto',
            'box-sizing:border-box', 'padding:16px',
            'background:rgba(16,16,28,.94)', 'border:2px solid #ffd76a',
            'border-radius:14px', 'color:#fff',
            'font:600 15px system-ui,sans-serif',
        ].join(';');
        const title = document.createElement('div');
        title.textContent = 'BOSS ARENA';
        title.style.cssText = 'font-size:22px;font-weight:800;text-align:center;margin-bottom:4px';
        const note = document.createElement('div');
        const best = GameManager.flags.bossRushBestMs || 0;
        note.textContent = this.canPick()
            ? `Practice one boss, or rush all seven. Relics on, mods off, no rewards, no death penalty.${best ? ` Rush best ${fmtMs(best)}.` : ''}`
            : 'The host picks the boss — yours arrives synced.';
        note.style.cssText = 'text-align:center;opacity:.85;margin-bottom:12px;font-size:13px';
        panel.append(title, note);
        const btn = (label, onClick, accent) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = label;
            b.style.cssText = [
                'display:block', 'width:100%', 'min-height:48px',
                'margin:6px 0', 'padding:10px 14px', 'box-sizing:border-box',
                'font:700 16px system-ui,sans-serif', 'color:#fff',
                `background:${accent ? '#7c2d12' : '#26263a'}`,
                `border:2px solid ${accent ? '#ffd76a' : '#55557a'}`,
                'border-radius:10px', 'cursor:pointer',
                'touch-action:manipulation',
            ].join(';');
            b.addEventListener('click', onClick);
            panel.appendChild(b);
            return b;
        };
        ARENA_BOSSES.forEach((def, i) => {
            btn(def.label, () => this.startPractice(i));
        });
        btn(`BOSS RUSH — ALL SEVEN${best ? ` (best ${fmtMs(best)})` : ''}`,
            () => this.startGauntlet(), true);
        btn('EXIT TO HUB', () => this.exitToHub());
        // Phones have no Escape key: without this the menu could
        // only be left by picking a fight or exiting to the hub.
        btn('CLOSE', () => this.hideMenu());
        this.menuPanel = panel;

        const menuBtn = document.createElement('button');
        menuBtn.id = 'boss-arena-menubtn';
        menuBtn.type = 'button';
        menuBtn.textContent = 'Arena';
        menuBtn.style.cssText = [
            'position:fixed',
            'top:calc(env(safe-area-inset-top, 0px) + 10px)',
            'right:calc(env(safe-area-inset-right, 0px) + 10px)',
            'z-index:16', 'min-height:44px', 'min-width:44px',
            'padding:10px 14px', 'font:600 15px system-ui,sans-serif',
            'color:#fff', 'background:rgba(20,20,32,.85)',
            'border:2px solid #ffd76a', 'border-radius:10px',
            'cursor:pointer', 'touch-action:manipulation',
        ].join(';');
        menuBtn.setAttribute('aria-haspopup', 'dialog');
        menuBtn.setAttribute('aria-controls', 'boss-arena-menu');
        menuBtn.setAttribute('aria-expanded', 'false');
        menuBtn.addEventListener('click', () => {
            if (this.menuPanel?.isConnected) this.hideMenu();
            else this.showMenu();
        });
        document.body.appendChild(menuBtn);
        this.menuBtn = menuBtn;
    }

    showMenu() {
        // Rebuild so best time / host state are fresh. The rebuild
        // replaces the Arena button, so map a focused old button
        // to its replacement as the modal's focus-return target.
        const openerWasMenuBtn = document.activeElement === this.menuBtn;
        const opener = !openerWasMenuBtn
            && document.activeElement instanceof HTMLElement
            && document.activeElement !== document.body
            ? document.activeElement : null;
        this.buildMenu();
        document.body.appendChild(this.menuPanel);
        this.menuBtn.setAttribute('aria-expanded', 'true');
        activateModal(this.menuPanel, this.menuPanel,
            openerWasMenuBtn ? this.menuBtn : opener, () => {
                this.menuPanel = null;
                this.menuBtn?.setAttribute('aria-expanded', 'false');
            });
    }

    hideMenu() {
        // No focus restore: the fight starts right after this on
        // the pick paths, and a refocused Arena button would eat
        // the next Space (jump) as a button press.
        closeModalById('boss-arena-menu', false);
        this.menuPanel = null;
        this.menuBtn?.setAttribute('aria-expanded', 'false');
    }

    teardownMenu() {
        closeModalById('boss-arena-menu', false);
        this.menuPanel = null;
        this.menuBtn?.remove();
        this.menuBtn = null;
    }
}
