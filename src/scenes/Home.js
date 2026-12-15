import BaseGame from './_basegame.js'
import GameManager from '../things/GameManager.js';
import { changeCollision } from '../myFunctions.js';
import ScoreBoard from '../things/scoreBoard.js';
import Shop from '../things/shop.js';
import ShardShop from '../things/shardShop.js';
import Vault from '../things/vault.js';
import { installHomeMapButtons } from '../domStuff/communityMaps.js';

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

        this.network.socket.emit('highScoreRequest');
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
            // Flowline — movement showcase level
            portalFlow: {
                x: 2500,
                y: 1500,
                tex: 'portal3',
                tint: 0x7CFC00,
                targetScene: 'LevelFlow',
            },
            // World 1 — combat-forward level. Burnt orange, on the west
            // end of the spawn plaza: the old spot (1500, 1200) floated
            // in open sky ~2900px above the floor with no platform under
            // it, unreachable on foot. The plaza top here is y=3200, so
            // the portal sits 110px above it — the same gap the other
            // portals sit above their platforms — and walking west from
            // spawn (3200, 3150) walks straight into it. 1618px from
            // Flowline's lime portal (2500, 1500), so the two can never
            // overlap the player at once — see the freeze note below.
            portalWorld1: {
                x: 2800,
                y: 3090,
                tex: 'portal3',
                tint: 0xFF6600,
                targetScene: 'World1',
            },
            // World 2 — the second World 1 stage. Deep sky blue, west
            // of the World 1 portal on the same plaza top (y=3200):
            // 1100px from it, so the two 140px portal boxes can never
            // overlap the player at once (see the freeze note below),
            // and 530px east of the devil shop — clear of his 150px
            // interact radius. Walking west from spawn (3200, 3150)
            // passes World 1's portal first, then World 2's.
            portalWorld2: {
                x: 1700,
                y: 3090,
                tex: 'portal3',
                tint: 0x00BFFF,
                targetScene: 'World2',
            },
            // World 3 — the tower climb. Rose-pink, at the west end of
            // the same plaza top (y=3200): 1100px west of the World 2
            // portal, so the two 140px boxes can never overlap the
            // player at once (see the freeze note below). The spot was
            // checked against tilemapHome.json: no objects within 400px,
            // no solid tiles in rows 94-98 above it, floor solid at
            // rows 99-100 — the east side of the plaza was rejected
            // instead (a solid structure sits at x~130, rows 95-97).
            portalWorld3: {
                x: 600,
                y: 3090,
                tex: 'portal3',
                tint: 0xFF2D78,
                targetScene: 'World3',
            },
            // World 4 — crumble causeway + Sniper. Amber, east of
            // spawn on plaza floor (top y=3200), 600px east of
            // World 1 portal so 140px boxes never overlap.
            portalWorld4: {
                x: 3400,
                y: 3090,
                tex: 'portal3',
                tint: 0xF59E0B,
                targetScene: 'World4',
            },
            // World 5 — switch/key doors + Reshuffler. Teal, between
            // the World 3 and World 2 portals on the same y=3090
            // line: 550px from each, so 140px boxes never overlap.
            portalWorld5: {
                x: 1150,
                y: 3090,
                tex: 'portal3',
                tint: 0x2dd4bf,
                targetScene: 'World5',
            },
            // World 6 — Percher terraces + Counterweight. Violet,
            // east of spawn on the lower floor (top y=3360) below
            // the plaza edge: walking east off the plaza drops you
            // in front of it. 304px from the World 4 portal with
            // 160px of vertical separation, so the 140px boxes
            // never overlap the player at once. Checked against
            // tilemapHome.json: floor solid rows 105-106, headroom
            // rows 97-104 under the row-95 platform.
            portalWorld6: {
                x: 3650,
                y: 3250,
                tex: 'portal3',
                tint: 0xa78bfa,
                targetScene: 'World6',
            },
            // World 7 — Coil Serpents + Floodwarden. Cyan, on the
            // plaza top (y=3200) between the World 5 (1150) and
            // World 2 (1700) portals: 275px from each, so the
            // 140px boxes leave 135px gaps a 115px player body
            // cannot span two at once (see the freeze note below).
            // Checked against tilemapHome.json: floor solid rows
            // 100-101 under it, headroom open above; its
            // scoreboard needs a custom offset (BOARD_OFFSETS).
            portalWorld7: {
                x: 1425,
                y: 3090,
                tex: 'portal3',
                tint: 0x22d3ee,
                targetScene: 'World7',
            },
            // World 8 — Bellcrabs + Bellwright. Bell gold, on the
            // same y=3090 line between the World 3 (600) and
            // World 5 (1150) portals: 275px from each, the same
            // spacing World 7 uses between its neighbours, so the
            // 140px boxes leave 135px gaps a player body cannot
            // span two at once (see the freeze note below). Its
            // scoreboard hangs above its own portal like World
            // 7's (BOARD_OFFSETS) — the default east offset would
            // cover the World 5 portal, the west offset World 3's.
            portalWorld8: {
                x: 875,
                y: 3090,
                tex: 'portal3',
                tint: 0xfacc15,
                targetScene: 'World8',
            },
            // World 9 — Striders + Orrery. Starlight silver, east
            // of the World 6 portal on the same lower floor (top
            // y=3360, portal 110 above it): 300px from World 6
            // (3650,3250), so the 140px boxes leave a 160px gap a
            // player body cannot span two at once. Checked
            // against tilemapHome.json: floor solid rows 105-109
            // at x~3950, the row-95 platform underside (3104)
            // above it clears the label (3170); its scoreboard
            // gets a wider east offset (BOARD_OFFSETS) so the
            // board text clears the portal sprite, not just its
            // 140px box.
            portalWorld9: {
                x: 3950,
                y: 3250,
                tex: 'portal3',
                tint: 0xe2e8f0,
                targetScene: 'World9',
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

        // Labels so the two new portals read as separate destinations,
        // not one blur (same treatment as the 'HOME' return-portal labels).
        this.add.text(2500, 1420, 'FLOWLINE', {
            fontSize: '18px',
            color: '#7CFC00',
            fontStyle: 'bold',
        }).setOrigin(.5);
        this.add.text(2800, 3010, 'WORLD 1', {
            fontSize: '18px',
            color: '#FF6600',
            fontStyle: 'bold',
        }).setOrigin(.5);
        this.add.text(1700, 3010, 'WORLD 2', {
            fontSize: '18px',
            color: '#00BFFF',
            fontStyle: 'bold',
        }).setOrigin(.5);
        this.add.text(600, 3010, 'WORLD 3', {
            fontSize: '18px',
            color: '#FF2D78',
            fontStyle: 'bold',
        }).setOrigin(.5);
        this.add.text(3400, 3010, 'WORLD 4', {
            fontSize: '18px',
            color: '#F59E0B',
            fontStyle: 'bold',
        }).setOrigin(.5);
        this.add.text(1150, 3010, 'WORLD 5', {
            fontSize: '18px',
            color: '#2dd4bf',
            fontStyle: 'bold',
        }).setOrigin(.5);
        this.add.text(3650, 3170, 'WORLD 6', {
            fontSize: '18px',
            color: '#a78bfa',
            fontStyle: 'bold',
        }).setOrigin(.5);
        this.add.text(1425, 3010, 'WORLD 7', {
            fontSize: '18px',
            color: '#22d3ee',
            fontStyle: 'bold',
        }).setOrigin(.5);
        this.add.text(875, 3010, 'WORLD 8', {
            fontSize: '18px',
            color: '#facc15',
            fontStyle: 'bold',
        }).setOrigin(.5);
        this.add.text(3950, 3170, 'WORLD 9', {
            fontSize: '18px',
            color: '#e2e8f0',
            fontStyle: 'bold',
        }).setOrigin(.5);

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
            // portalY-125..+125. Two boards need their own offset:
            // World 4's default span (3500-3700 x 2965-3215) sat
            // over the WORLD 6 label (3650,3170) and the top of
            // its portal below the plaza edge — raised so its
            // bottom (3090) clears both. World 6's default bottom
            // (3375) sank 15px into its floor (top y=3360) —
            // raised 20px to sit 5px above the floor, still below
            // the row-95 platform underside (3104) east of it.
            // World 7 sits between the World 5 and World 2
            // portals: the default east offset would cover the
            // World 2 portal (1700,3090) and the west offset the
            // World 5 portal (1150,3090), so its board hangs
            // above its own portal instead (1325-1525 x
            // 2705-2955) — clear of the WORLD 7 label (3010),
            // the World 5 board top (2965) and both neighbours.
            // World 8 (875,3090) between World 3 and World 5 gets
            // the same treatment: board 775-975 x 2705-2955,
            // clear of the WORLD 8 label (3010), the World 3
            // board (700-900 x 2965-3215) and the World 5 board
            // (1250-1450 x 2965-3215). World 9 (3950,3250) takes
            // a wider east offset: board 4120-4320 x
            // 3125-3375, clear of the World 6 board (3750-3950 x
            // 3105-3355), its own label (3950,3170), the portal
            // sprite (screenshot-checked: the default +100 offset
            // put board text over the sprite's east edge) and the
            // row-95 platform underside (3104).
            const BOARD_OFFSETS = {
                World4: [100, -250],
                World6: [100, -145],
                World7: [-100, -385],
                World8: [-100, -385],
                World9: [170, -125],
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
