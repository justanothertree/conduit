import BaseGame from './_basegame.js'
import GameManager from '../things/GameManager.js';
import { changeCollision } from '../myFunctions.js';
import ScoreBoard from '../things/scoreBoard.js';
import Shop from '../things/shop.js';
import ShardShop from '../things/shardShop.js';
import Vault from '../things/vault.js';
import { installHomeMapButtons } from '../domStuff/communityMaps.js';
import { openBestiary } from '../domStuff/bestiaryPanel.js';

export default class Home extends BaseGame {
    constructor() {
        super('Home');
    }

    create() {
        this.setupLevel({
            world: [0, 0, 6400, 6400],
            player: [3200, 3150],
            tilemap: 'tilemapHome',
        });

        this.setupPortals();
        this.setupShop();
        this.setupShardShop();
        this.spawnBonusCard();
        this.setupVault();
        installHomeMapButtons(this);
        this.installBestiaryButton();

        this.network.socket.emit('highScoreRequest');
    }

    // Bestiary entry (Pillar 5): fourth button in the Home row
    // (same 48px cm-home-btn target; the narrow-portrait column
    // stacks it under the map buttons). Installed here, not in
    // communityMaps.js, which deliberately never imports
    // GameManager — the panel reads the save record.
    installBestiaryButton() {
        const wrap = document.getElementById('home-map-buttons');
        if (!wrap || document.getElementById('home-bestiary-btn')) return;
        const btn = document.createElement('button');
        btn.id = 'home-bestiary-btn';
        btn.type = 'button';
        btn.className = 'cm-home-btn';
        btn.textContent = 'Bestiary';
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.addEventListener('click', () => openBestiary(btn, this));
        wrap.appendChild(btn);
    }

    update(time, delta) {
        super.update(time, delta);
    }

    setupVault() {
        this.vault = new Vault(this, 1956, 3310);
    }

    setupPortals() {
        this.portals = this.physics.add.staticGroup();

        if (!this.anims.get('portal3')) {
            this.anims.create({
                key: 'portal3',
                frameRate: 6,
                frames: this.anims.generateFrameNumbers('portal3', { start: 0, end: 5 }),
                repeat: -1,
            });
        }

        this.portalData = {
            // Tower climb Enemies
            portal1: {
                x: 3200,
                y: 2650,
                tex: 'portal3',
                tint: 0xFF0000,
                targetScene: 'Level1',
            },
            // First race map, back and forth lava jumps
            portal2: {
                x: 3850,
                y: 2400,
                tex: 'portal3',
                tint: 0xFFBB00,
                targetScene: 'Level2',
            },
            // Lava triangles
            portal3: {
                x: 2050,
                y: 2050,
                tex: 'portal3',
                tint: 0x00FFFF,
                targetScene: 'Level3',
            },
            // Blue coin lava slam
            portal4: {
                x: 1070,
                y: 1860,
                tex: 'portal3',
                tint: 0x0000FF,
                targetScene: 'Level4',
            },
            // Tutorial
            portal5: {
                x: 3980,
                y: 3260,
                tex: 'portal3',
                tint: 0xFFFFFF,
                targetScene: 'Level5',
            },
            // Dont know yet New map
            portal6: {
                x: 3142,
                y: 1184,
                tex: 'portal3',
                tint: 0xFF00FF,
                targetScene: 'Level6',
            },
            // Dont know yet New map
            portal7: {
                x: 2290,
                y: 3750,
                tex: 'portal3',
                tint: 0x8800FF,
                targetScene: 'Level7',
            },
            // Dont know yet New map
            portal8: {
                x: 4590,
                y: 2976,
                tex: 'portal3',
                tint: 0xFFFF44,
                targetScene: 'Level8',
            },
            // Yaya map
            portalYaya1: {
                x: 3350,
                y: 2100,
                tex: 'portal3',
                tint: 0x00FF00,
                targetScene: 'LevelYaya1',
            },
            // Hub-rethink portals (tools/gen_hub.py geometry):
            // WEST HALL Worlds 1-6 at floorY 3360 (W1 nearest the
            // core, W6 at the west end), EAST HALL Worlds 7-10 +
            // Flowline at floorY 4096 (Flowline in the wide arch
            // end bay). Each centre is 160px above its hall floor,
            // so the thoroughfare passes under the 140px box and a
            // jump enters it; label 80px above centre, brazier at
            // brazierX on the same floor. Krazay17's nine portals
            // above keep their original positions.
            portalWorld1: {
                x: 1392, y: 3200, floorY: 3360, brazierX: 1464,
                label: 'WORLD 1',
                tex: 'portal3', tint: 0xFF6600, targetScene: 'World1',
            },
            portalWorld2: {
                x: 1168, y: 3200, floorY: 3360, brazierX: 1240,
                label: 'WORLD 2',
                tex: 'portal3', tint: 0x00BFFF, targetScene: 'World2',
            },
            portalWorld3: {
                x: 944, y: 3200, floorY: 3360, brazierX: 1016,
                label: 'WORLD 3',
                tex: 'portal3', tint: 0xFF2D78, targetScene: 'World3',
            },
            portalWorld4: {
                x: 720, y: 3200, floorY: 3360, brazierX: 792,
                label: 'WORLD 4',
                tex: 'portal3', tint: 0xF59E0B, targetScene: 'World4',
            },
            portalWorld5: {
                x: 496, y: 3200, floorY: 3360, brazierX: 568,
                label: 'WORLD 5',
                tex: 'portal3', tint: 0x2dd4bf, targetScene: 'World5',
            },
            portalWorld6: {
                x: 272, y: 3200, floorY: 3360, brazierX: 344,
                label: 'WORLD 6',
                tex: 'portal3', tint: 0xa78bfa, targetScene: 'World6',
            },
            // Boss Arena: west hall, east of World 1 between the
            // two columns (box clear of solid, floor 3360 like the
            // west bays, thoroughfare passes under). Additive —
            // Josh's portals/spawn untouched.
            portalBossArena: {
                x: 1760, y: 3200, floorY: 3360, brazierX: 1688,
                label: 'BOSS ARENA',
                tex: 'portal3', tint: 0xffd76a, targetScene: 'BossArena',
            },
            portalWorld7: {
                x: 4624, y: 3936, floorY: 4096, brazierX: 4720,
                label: 'WORLD 7',
                tex: 'portal3', tint: 0x22d3ee, targetScene: 'World7',
            },
            portalWorld8: {
                x: 4944, y: 3936, floorY: 4096, brazierX: 5040,
                label: 'WORLD 8',
                tex: 'portal3', tint: 0xfacc15, targetScene: 'World8',
            },
            portalWorld9: {
                x: 5264, y: 3936, floorY: 4096, brazierX: 5360,
                label: 'WORLD 9',
                tex: 'portal3', tint: 0xe2e8f0, targetScene: 'World9',
            },
            portalWorld10: {
                x: 5584, y: 3936, floorY: 4096, brazierX: 5680,
                label: 'WORLD 10',
                tex: 'portal3', tint: 0xf472b6, targetScene: 'World10',
            },
            // Flowline — wide arch-framed end bay of the east hall,
            // reached by the grand stair + flat hall floor (walk /
            // fall / ground-jump only, no step up to the portal).
            portalFlow: {
                x: 5904, y: 3936, floorY: 4096, brazierX: 5818,
                label: 'FLOWLINE',
                tex: 'portal3', tint: 0x7CFC00, targetScene: 'LevelFlow',
            },
        }

        Object.entries(this.portalData).forEach(([key, data]) => {
            const portal = this.portals.create(data.x, data.y, data.tex)
                .setScale(.2)
                .play(data.tex)
                .setTint(data.tint);

            portal.targetScene = data.targetScene;
            changeCollision(portal, 140, 140);
        });

        // Sign label + brazier for each hub-restoration portal, so
        // every alcove reads as its own destination. The label sits
        // 80px above the portal centre; the brazier flame is tinted
        // to match the portal.
        Object.values(this.portalData).forEach((data) => {
            if (!data.label) return;
            this.add.text(data.x, data.y - 80, data.label, {
                fontSize: '18px',
                color: `#${data.tint.toString(16).padStart(6, '0')}`,
                fontStyle: 'bold',
            }).setOrigin(.5).setDepth(6);
            const g = this.add.graphics().setDepth(5);
            g.fillStyle(0x2a2a3a, 1);
            g.fillRect(data.brazierX - 6, data.floorY - 34, 12, 34);
            g.fillStyle(0x4a3a2a, 1);
            g.fillTriangle(data.brazierX - 18, data.floorY - 34,
                data.brazierX + 18, data.floorY - 34,
                data.brazierX, data.floorY - 16);
            const flame = this.add.sprite(data.brazierX, data.floorY - 52, 'greenFlame')
                .setScale(.65).setTint(data.tint).setDepth(6);
            this.tweens.add({
                targets: flame, scaleY: .78, duration: 420,
                yoyo: true, repeat: -1, ease: 'Sine.easeInOut',
            });
        });

        // Hall signage / landmarks so the branching reads at a
        // glance from spawn and at each hall mouth. Positions are
        // checked against every label/scoreboard rect in
        // tools/test_hub.mjs (SIGNS mirror below).
        const SIGNS = [
            [2600, 3000, '< WEST HALL'],
            [3700, 3000, 'EAST HALL >'],
            [1392, 2780, 'WEST HALL - WORLDS 1-6'],
            [4624, 3480, 'EAST HALL - WORLDS 7-10 + FLOWLINE'],
            [5600, 2780, 'EAST GALLERY'],
            [160, 3520, 'OLD WING'],
            [5904, 3480, 'FLOWLINE'],
        ];
        SIGNS.forEach(([sx, sy, text]) => {
            this.add.text(sx, sy, text, {
                fontSize: '18px', color: '#ffffff', fontStyle: 'bold',
                stroke: '#000000', strokeThickness: 4,
            }).setOrigin(.5).setDepth(6);
        });
        // Second brazier flanking the Flowline end bay.
        const flowFlame = this.add.sprite(6000, 4096 - 52, 'greenFlame')
            .setScale(.65).setTint(0x7CFC00).setDepth(6);
        this.tweens.add({
            targets: flowFlame, scaleY: .78, duration: 420,
            yoyo: true, repeat: -1, ease: 'Sine.easeInOut',
        });

        // One-shot transition guard — reset on every Home entry
        // (setupPortals runs in create()).
        //
        // ROOT CAUSE of the portal freeze (found 2026-11-14): this overlap
        // callback fires every physics step while the player stands in a
        // portal, and each firing queues stop(Home) + start(target) — see
        // Phaser's ScenePlugin.start, which queues BOTH ops. With the old
        // portal pair 200px apart, a 115px-wide player body overlapped
        // BOTH 140px boxes at once, so one step queued TWO starts:
        // stop Home, start LevelFlow, stop Home (no-op), start World1.
        // The second start's paired stop targets Home, never LevelFlow —
        // so BOTH level scenes booted and ran at once: two physics
        // worlds, two players, two tilemaps, and the shared UI scenes
        // (PlayerUI/EscMenu/Inventory) re-init'd to the second player
        // mid-flight. On a phone that reads as a hard freeze. The flag
        // makes the first overlap win and ignores the rest; spreading
        // the portals 1000px+ apart (with distinct tints and labels)
        // makes the double overlap geometrically impossible too.
        this._portalTransitioning = false;
        this.physics.add.overlap(this.player, this.portals, (player, portal) => {
            if (this._portalTransitioning || player.downed) return;
            if (portal.targetScene && this.scene.key !== portal.targetScene) {
                this._portalTransitioning = true;
                GameManager.useLastLocation = false;
                // Leaving Home for a level starts a fresh run — clear any
                // per-run World 1 checkpoint so the player spawns at the
                // level's start, not a stale mid-level checkpoint.
                GameManager.checkpoint = null;
                GameManager.save();
                this.scene.start(portal.targetScene);
            }
        });

    }

    updateScoreBoard(data) {
        // Prototype-free map + unknown levels ignored: a stored
        // __proto__ board used to make this throw on every score
        // update (scoreBoard['__proto__'] resolved to the prototype,
        // which has no destroy()). The server drops such keys now;
        // this is the client-side belt to those braces.
        if (!this.scoreBoard) this.scoreBoard = Object.create(null);

        data.forEach(obj => {
            let x = 0;
            let y = 0;
            let known = true;

            switch (obj.level) {
                case 'Home':
                    x = 5200;
                    y = 250;
                    break;
                case 'LevelFlow':
                    x = this.portalData['portalFlow'].x;
                    y = this.portalData['portalFlow'].y;
                    break;
                case 'World1':
                    x = this.portalData['portalWorld1'].x;
                    y = this.portalData['portalWorld1'].y;
                    break;
                case 'World2':
                    x = this.portalData['portalWorld2'].x;
                    y = this.portalData['portalWorld2'].y;
                    break;
                case 'World3':
                    x = this.portalData['portalWorld3'].x;
                    y = this.portalData['portalWorld3'].y;
                    break;
                case 'World4':
                    x = this.portalData['portalWorld4'].x;
                    y = this.portalData['portalWorld4'].y;
                    break;
                case 'World5':
                    x = this.portalData['portalWorld5'].x;
                    y = this.portalData['portalWorld5'].y;
                    break;
                case 'World6':
                    x = this.portalData['portalWorld6'].x;
                    y = this.portalData['portalWorld6'].y;
                    break;
                case 'BossArena':
                    x = this.portalData['portalBossArena'].x;
                    y = this.portalData['portalBossArena'].y;
                    break;
                case 'World7':
                    x = this.portalData['portalWorld7'].x;
                    y = this.portalData['portalWorld7'].y;
                    break;
                case 'World8':
                    x = this.portalData['portalWorld8'].x;
                    y = this.portalData['portalWorld8'].y;
                    break;
                case 'World9':
                    x = this.portalData['portalWorld9'].x;
                    y = this.portalData['portalWorld9'].y;
                    break;
                case 'World10':
                    x = this.portalData['portalWorld10'].x;
                    y = this.portalData['portalWorld10'].y;
                    break;
                case 'Level2':
                    x = this.portalData['portal2'].x;
                    y = this.portalData['portal2'].y;
                    break;
                case 'Level3':
                    x = this.portalData['portal3'].x;
                    y = this.portalData['portal3'].y;
                    break;
                case 'Level4':
                    x = this.portalData['portal4'].x;
                    y = this.portalData['portal4'].y;
                    break;
                case 'Level5':
                    x = this.portalData['portal5'].x;
                    y = this.portalData['portal5'].y;
                    break;
                case 'Level6':
                    x = this.portalData['portal6'].x;
                    y = this.portalData['portal6'].y;
                    break;
                case 'Level7':
                    x = this.portalData['portal7'].x;
                    y = this.portalData['portal7'].y;
                    break;
                case 'Level8':
                    x = this.portalData['portal8'].x;
                    y = this.portalData['portal8'].y;
                    break;
                case 'LevelYaya1':
                    x = this.portalData['portalYaya1'].x;
                    y = this.portalData['portalYaya1'].y;
                    break;
                default:
                    known = false;
            }
            if (!known) return;

            // recreate scoreboard
            if (this.scoreBoard[obj.level]) {
                this.scoreBoard[obj.level].destroy();
            }

            // Board is 200x250 from its origin (scoreBoard.js), so
            // the default (+100,-125) spans portalX+100..+300 by
            // portalY-125..+125. Hub portals hang their boards
            // above their own bay (-100,-385: spans portalX-100..
            // +100 by portalY-385..-135, clear of the label at
            // portalY-80; bay spacing >= 224px keeps boards apart).
            // tools/test_hub.mjs checks every label/board/sign
            // pair for overlap.
            const BOARD_OFFSETS = {
                LevelFlow: [-100, -385],
                World1: [-100, -385],
                World2: [-100, -385],
                World3: [-100, -385],
                World4: [-100, -385],
                World5: [-100, -385],
                World6: [-100, -385],
                BossArena: [-100, -385],
                World7: [-100, -385],
                World8: [-100, -385],
                World9: [-100, -385],
                World10: [-100, -385],
            };
            const [offX, offY] = BOARD_OFFSETS[obj.level] ?? [100, -125];
            const board = new ScoreBoard(this, x + offX, y + offY, obj.scores);
            this.add.existing(board);
            this.scoreBoard[obj.level] = board;
        });
    }

    spawnBonusCard() {
        if (!this.player) return;
        const claimedToday = GameManager.flags.bonusCard >= startOfToday();

        if (!claimedToday) {
            const bonusCard = this.spawnManager.spawnCard(
                2900, 3100, null, 'CardDaily', 100000
            );

            // Cache “real” collision
            const originalCollide = bonusCard.playerCollide.bind(bonusCard);

            bonusCard.playerCollide = (player) => {
                // Stamp *this* midnight so “today” is locked in even if
                // the player crosses midnight before you can save.
                GameManager.flags.bonusCard = startOfToday();
                GameManager.save();

                return originalCollide(player);
            };
        }
    }


    setupShop() {
        this.shop = new Shop(this, 2230, 3200);
        this.add.existing(this.shop);
    }

    // Shard upgrade shop: a keeper crystal east of the devil shop (far
    // enough that the 150px interact radius doesn't overlap his).
    setupShardShop() {
        this.shardShop = new ShardShop(this, 2450, 3200);
        this.add.existing(this.shardShop);
    }
}

// Milliseconds since epoch for local midnight at the start of *today*
function startOfToday() {
    const d = new Date();      // now, local time
    d.setHours(0, 0, 0, 0);    // hard-reset to 00:00:00.000
    return d.getTime();        // ↩︎ ms since 1970-01-01 UTC
}
