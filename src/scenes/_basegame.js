import Player from '../things/Player.js';
import NetworkManager from '../things/NetworkManager.js';
import GameManager from '../things/GameManager.js';
import SpawnManager from '../things/_spawnmanager.js';
import { TimeTrialRecorder, TimeTrialGhost, bestRunForStart, startKeyFor, TRIAL_MAX_STARTS } from '../things/timeTrialGhost.js';
import WeaponGroup from '../weapons/WeaponGroup.js';
import SoundUtil from '../things/soundUtils.js';
import ScoreBoard from '../things/scoreBoard.js';
import { setupIconGrid, setupReleaseButton, setupSortButton } from '../domStuff/IconGrid.js';
import { chatNetwork, setScene } from '../domStuff/Chat.js';
import { addSettingsButton } from '../domStuff/KeyBinds.js';
import { isDomPanelOpen } from '../domStuff/domPanels.js';
import { changeCollision } from '../myFunctions.js';
import { spawnWallSpark } from '../things/combatFeel.js';

// Object names a tilemap may dispatch to spawn methods. Maps are
// untrusted input (editor imports, shared maps): dispatching any
// obj.name would let a map call scene/spawnManager internals
// ("scene", "constructor", "cleanupScene", ...) and break the boot.
// Fixed list: the editor's OBJECT_TYPES plus every name the shipped
// maps use. Anything else is skipped silently.
const SPAWN_ALLOWLIST = new Set([
  'spawnAegis', 'spawnBat', 'spawnBomber', 'spawnBooster', 'spawnBoss',
  'spawnBoss2', 'spawnBoss3', 'spawnBoss4', 'spawnBoss5', 'spawnBoss6',
  'spawnBoss7', 'spawnBoss8', 'spawnBoss9', 'spawnBoss10', 'spawnBoss11', 'spawnBoss12', 'spawnBoss13', 'spawnBoss14', 'spawnBoss15', 'spawnBoss16', 'spawnBoss17', 'spawnBoss18', 'spawnBoss19', 'spawnBoss20', 'spawnBoss21', 'spawnBoss22', 'spawnBoss23', 'spawnBoss24', 'spawnBoss25', 'spawnBoss26', 'spawnBoss27', 'spawnBoss28', 'spawnBoss29', 'spawnBoss30', 'spawnBoss31', 'spawnBoss32', 'spawnBoss33', 'spawnBoss34', 'spawnBoss35', 'spawnBoss36', 'spawnBoss37', 'spawnBoss38', 'spawnBoss39', 'spawnBoss40', 'spawnBoss41', 'spawnBoss42', 'spawnBoss43', 'spawnBoss44', 'spawnBoss45', 'spawnBellcrab', 'spawnStrider', 'spawnSpool', 'spawnCinder', 'spawnTick', 'spawnGloam', 'spawnClapper', 'spawnMirrorling', 'spawnLatch', 'spawnKite', 'spawnAnvil', 'spawnMetronome', 'spawnPrism', 'spawnUrchin', 'spawnGimbal', 'spawnPlumb', 'spawnTrestle', 'spawnAbacus', 'spawnPennant', 'spawnSluice', 'spawnTrowel', 'spawnKiln', 'spawnBellows', 'spawnQuill', 'spawnCistern', 'spawnMoth', 'spawnFunnel', 'spawnSickle', 'spawnBeacon', 'spawnCart', 'spawnCard', 'spawnCharger',
  'spawnCheckpoint', 'spawnCoin', 'spawnDashBuff', 'spawnDuck',
  'spawnFinishLine', 'spawnHarrier', 'spawnLaser', 'spawnMiniboss',
  'spawnNeedler', 'spawnPercher', 'spawnPlayer', 'spawnPortal', 'spawnSerpent', 'spawnShard',
  'spawnSourceBlock', 'spawnSpitter', 'spawnSplitter', 'spawnSunman',
  'spawnSwarmer', 'spawnText', 'spawnTurret', 'spawnWisp',
  // Interaction pieces (puzzlePieces.js).
  'spawnSwitch', 'spawnPressurePlate', 'spawnDoor',
  'spawnMovingPlatform', 'spawnKey', 'spawnSpikes', 'spawnCrumbleFloor',
  // Editor Studio pieces (puzzlePieces.js).
  'spawnSpawner', 'spawnAmbushTrigger', 'spawnEncounterZone',
  // Encounter module (Milestone B, puzzlePieces.js).
  'spawnCoopModule',
]);

// Enemy/boss spawns skipped on race maps (map mode property
// 'race'; see server/mapValidation.js ENEMY_SPAWN_NAMES — keep in
// sync). The server rejects these in race maps at publish; this
// gate covers editor playtest/imports that never hit the server.
const ENEMY_SPAWN_NAMES = new Set([
  'spawnDuck', 'spawnBat', 'spawnCharger', 'spawnBomber',
  'spawnTurret', 'spawnSpitter', 'spawnSwarmer', 'spawnSplitter',
  'spawnHarrier', 'spawnAegis', 'spawnWisp', 'spawnNeedler', 'spawnPercher', 'spawnSerpent', 'spawnBellcrab', 'spawnStrider', 'spawnSpool', 'spawnCinder',
  'spawnTick', 'spawnGloam', 'spawnClapper', 'spawnMirrorling', 'spawnLatch',
  'spawnKite', 'spawnAnvil', 'spawnMetronome', 'spawnPrism', 'spawnUrchin',
  'spawnGimbal', 'spawnPlumb', 'spawnTrestle', 'spawnAbacus',
  'spawnPennant', 'spawnSluice', 'spawnTrowel', 'spawnKiln', 'spawnBellows', 'spawnQuill', 'spawnCistern', 'spawnMoth', 'spawnFunnel', 'spawnSickle', 'spawnBeacon', 'spawnCart',
  'spawnSunman', 'spawnMiniboss',
  'spawnBoss', 'spawnBoss2', 'spawnBoss3', 'spawnBoss4', 'spawnBoss5',
  'spawnBoss6', 'spawnBoss7', 'spawnBoss8', 'spawnBoss9', 'spawnBoss10',
  'spawnBoss11', 'spawnBoss12', 'spawnBoss13', 'spawnBoss14', 'spawnBoss15', 'spawnBoss16', 'spawnBoss17', 'spawnBoss18', 'spawnBoss19', 'spawnBoss20', 'spawnBoss21', 'spawnBoss22', 'spawnBoss23', 'spawnBoss24', 'spawnBoss25', 'spawnBoss26', 'spawnBoss27', 'spawnBoss28', 'spawnBoss29', 'spawnBoss30', 'spawnBoss31', 'spawnBoss32', 'spawnBoss33', 'spawnBoss34', 'spawnBoss35', 'spawnBoss36', 'spawnBoss37', 'spawnBoss38', 'spawnBoss39', 'spawnBoss40', 'spawnBoss41', 'spawnBoss42', 'spawnBoss43', 'spawnBoss44', 'spawnBoss45',
]);

// Editor Studio pieces that spawn/track enemies: race-banned like
// enemy spawns (mirror of STUDIO_RACE_BANNED in editorTools.js /
// server/mapValidation.js).
const STUDIO_RACE_BANNED = new Set([
  'spawnSpawner', 'spawnAmbushTrigger', 'spawnEncounterZone',
  // Every module spawns enemies (boss-bearing or not), so all
  // modules are race-banned like encounter zones.
  'spawnCoopModule',
]);

export default class BaseGame extends Phaser.Scene {
  constructor(key) {
    super(key);
    this.key = key;
  }

  // Time-trial ghost (see things/timeTrialGhost.js): off by default;
  // timed levels (LevelFlow, World1) opt in. The ghost is a local
  // personal-best replay — no server, no multiplayer.
  trialEnabled = false;

  preload() {
    this.loadingBar();
  }

  update(time, delta) {
    if (this.player && this.playerSpawned) this.player.handleInput(time, delta);
    // Record the run at 10Hz while the race clock is running. Cheap:
    // a few arithmetic ops + one array push per sample boundary.
    if (this.trialRecording && !this.trialFinished && this.raceTimer
      && typeof this.raceTime === 'number' && this.player) {
      this.trialRecording.sample(this.raceTime);
    }
  }
  // One call for the standard level boot sequence every level scene
  // repeats in create(): sky, world bounds, player, groups, tilemap,
  // collisions, music, network — in that order. Each level passes only
  // what differs from the defaults; per-level extras still run in the
  // level's own create() afterwards (Home's portals/shop, the shard
  // levels' return portal). The two hooks exist for Level1, the one
  // level whose extras interleave with the sequence: its extra sky
  // images sit between setupSky and setupWorld (display-list order —
  // they must stay under the tilemap layers and the player sprite),
  // and enemyTimers sits between setupMusic and setupNet.
  setupLevel({ sky, world = [0, 0, 6400, 12800], player, tilemap = 'tilemap1', music, afterSky, beforeNet } = {}) {
    this.setupSky(sky);
    afterSky?.();
    this.setupWorld(...world);
    this.setupPlayer(...(player ?? []));
    this.setupGroups();
    this.setupTileMap(tilemap);
    this.setupCollisions();
    this.setupMusic(music);
    beforeNet?.();
    this.setupNet();
  }

  setupWorld(xleft = 0, ytop = 0, width = 6400, height = 12800) {
    GameManager.load();
    this.physics.world.setBounds(xleft, ytop, width, height);
    this.bounds = this.physics.world.bounds;
    this.cameras.main.setBounds(xleft, ytop, width, height);

    this.network = new NetworkManager(this);
    this.spawnManager = new SpawnManager(this);

    // The touch menu is DOM-side and needs the current game scene to reach
    // the scenes' keyboard plugins (menu actions emit the same key events
    // the desktop keys fire). Replace-not-stack: cleared on shutdown.
    document.activeGameScene = this;
    this.events.once('shutdown', () => {
        if (document.activeGameScene === this) document.activeGameScene = null;
    });

    const joinVoiceChat = () => {
      if (!this.network.voiceChat.audioContext) {
        this.network.voiceChat._initMic();
      }
    }
    // The DOM button bar is global and outlives levels, but setupWorld runs on
    // every level load — replace (not stack) the per-level voice/debug
    // buttons. Their callbacks close over the current scene, so they can't be
    // created just once; removing the previous pair first keeps buttons and
    // their listeners from piling up unboundedly. (Same convention as the
    // Preloader's document.*Button refs.)
    document.voiceButton?.remove();
    document.debugButton?.remove();
    document.voiceButton = addSettingsButton(joinVoiceChat, null, 'VoiceButton', 15);
    document.debugButton = addSettingsButton(()=> {
      console.log(this.game.scene.getScenes())
    }, undefined, undefined, 17, 2)


    // The window 'beforeunload' listener is global, but setupWorld runs on
    // every level load — without removal the save-on-exit handlers would
    // stack, firing (and saving) N times on tab close after N level visits.
    // Register with a named handler and remove it when the scene shuts down,
    // the same replace-not-stack convention as the other per-level listeners
    // (Day 14/16/19). Phaser emits 'shutdown' on scene.start transitions.
    const saveOnUnload = () => {
      GameManager.area = this.key;
      GameManager.location.x = this.player.x;
      GameManager.location.y = this.player.y;
      GameManager.useLastLocation = true;
      GameManager.save();
    };
    window.addEventListener('beforeunload', saveOnUnload);
    this.events.once('shutdown', () => {
      window.removeEventListener('beforeunload', saveOnUnload);
    });

    this.events.once('shutdown', () => {
      this.cleanupScene();
    }, this);
    this.events.once('destroy', () => {
      this.cleanupScene();
    }, this);
  }

  setupNet() {

    this.network.refreshScene(this);
    // Level entry re-syncs with the new scene key (the Player
    // constructor already fired one sync, but it is 500ms-throttled,
    // so this is a no-op when that one just went out — and it covers
    // a refresh without a fresh Player). The scene field is what
    // re-elects the host for this level.
    this.player?.syncNetwork();
    chatNetwork();
    setScene(this);
  }

  setupSky({ sky1 = 'purplesky0', sky2 = true, sky3 = true } = {}) {
    this.sky1 = this.add.image(this.scale.width / 2, this.scale.height / 2, sky1)
      .setOrigin(.5).setDisplaySize(this.scale.width, this.scale.height).setScrollFactor(0);

    if (sky2) this.sky2 = this.add.image(1000, 1200, 'purplesky1').setScale(1).setScrollFactor(.2).setOrigin(.5, .5);
    if (sky3) this.sky3 = this.add.image(2400, 2000, 'purplesky2').setScale(1).setScrollFactor(.6).setOrigin(.5, .5);

    // setupSky runs on every level load but the ScaleManager is global, so a
    // plain .on() would stack one resizeSky per visited level — dead scenes'
    // handlers would keep firing on every window resize, touching destroyed
    // images. Replace (not stack), same as the DOM handlers in IconGrid.
    this.scale.off('resize', this.resizeSky, this);
    this.scale.on('resize', this.resizeSky, this);
    // The off() above only dedupes THIS scene's handler (off matches on
    // context), so other levels' handlers survived their scenes' shutdown:
    // Systems.shutdown() never touches the ScaleManager, while the
    // DisplayList shutdown destroys the sky images those handlers still
    // reference — after N visited levels a resize fired N handlers, N-1
    // of them on destroyed images. Drop this scene's handler on shutdown
    // so a resize only ever reaches live scenes (same convention as
    // EscMenu's fitMenu cleanup).
    this.events.once('shutdown', () => this.scale.off('resize', this.resizeSky, this));
  }

  resizeSky(gameSize) {
    const width = gameSize.width;
    const height = gameSize.height;
    this.sky1.setPosition(width / 2, height / 2);
    this.sky1.setDisplaySize(this.scale.width, this.scale.height);
  }

  setupCards() {
    const clickIcon = (icon, imgElement) => {
      if (icon.locked) return;
      this.player.updateMoney(icon.money);

      // Remove the clicked card by index
      const index = GameManager.cards.indexOf(icon);
      if (index !== -1) {
        GameManager.cards.splice(index, 1);
        GameManager.save();
      }
    };


    const icons = GameManager.cards;

    //phaser making the icongrid
    this.iconGrid = setupIconGrid('icon-grid', icons, clickIcon, this);

  }


  setupPlayer(x = 111, y = 111) {
    const locationX = GameManager.useLastLocation ? GameManager.location.x : x;
    const locationY = GameManager.useLastLocation ? GameManager.location.y : y;

    this.player = new Player(this, locationX, locationY);
    if (this.spawnManager) {
      this.spawnManager.player = this.player;
    }
    if (GameManager.useLastLocation) {
      this.playerSpawned = true;
    }
    this.cameras.main.startFollow(this.player, false, .05, .05);

    this.cardSetupTimer = null;
    this.setupCards();
    const releaseUnlockedCards = () => {
      const unlockedCards = GameManager.cards.filter(icon => !icon.locked);
      let totalMoney = 0;
      unlockedCards.forEach(icon => {
        totalMoney += icon.money;
      });
      this.player.updateMoney(totalMoney);
      // Remove all unlocked cards
      GameManager.cards = GameManager.cards.filter(icon => icon.locked);
      GameManager.save();
      this.setupCards(); // Refresh the icon grid
    }
    this.releaseButton = setupReleaseButton(releaseUnlockedCards);

    const sortCards = () => {
      GameManager.cards.sort((a, b) => b.money - a.money);
      this.setupCards(); // Refresh the icon grid
    };
    this.sortButton = setupSortButton(sortCards);


    if (this.network.voiceChat) {
      this.network.voiceChat.setPlayerGetter(() => {
        return { x: this.player.x, y: this.player.y };
      });
    }


    if (!this.scene.isActive('Inventory')) {
      this.scene.launch('Inventory', { player: this.player });
      this.invMenu = this.scene.get('Inventory');
    } else {
      this.invMenu = this.scene.get('Inventory');
      this.invMenu.init({ player: this.player });
    }

    // Inventory is a DOM panel now (see Inventory.js). Toggle via its
    // controller; never scene.setActive(false) — deactivating makes the
    // isActive check above re-run create() without shutdown on the next
    // respawn/portal, stacking keyboard listeners.
    const openInv = () => {
      this.invMenu.openPanel();
    }

    const closeInv = () => {
      this.invMenu.closePanel();
    }
    this.input.keyboard.on('keydown-C', (e) => {
      // Ignore key repeat: holding C re-fires keydown ~30x/sec and each
      // one re-opens/re-renders the DOM panel, making it unusable.
      // Undefined-safe: some menu paths emit without an event object.
      if (e?.repeat) return;
      // Don't stack the inventory on top of the shard shop / pick
      // panel (the inventory itself is excepted — C re-open is a
      // re-render).
      if (isDomPanelOpen('inventory-panel')) return;
      openInv?.();
    });
    this.input.keyboard.on('keyup-C', () => {
      closeInv?.();
    });

    if (!this.scene.isActive('PlayerUI')) {
      this.scene.launch('PlayerUI', { player: this.player, gameScene: this });
      this.playerUI = this.scene.get('PlayerUI');
    } else {
      this.playerUI = this.scene.get('PlayerUI');
      this.playerUI.init({ player: this.player, gameScene: this });
    }
    if (!this.scene.isActive('EscMenu')) {
      this.scene.launch('EscMenu', { gameScene: this, playerUI: this.playerUI });
      this.escMenu = this.scene.get('EscMenu');
    } else {
      this.escMenu = this.scene.get('EscMenu');
      this.escMenu.init({ gameScene: this, playerUI: this.playerUI })
    }
  }

  spawnPlayer(x, y) {
    if (!GameManager.useLastLocation) {
      this.setupRaceTimer();
      this.cameras.main.startFollow(this.player, false, 1, 1);
      this.player.setPosition(x, y);
      this.cameras.main.startFollow(this.player, false, .05, .05);
      GameManager.location.x = x;
      GameManager.location.y = y;
      GameManager.useLastLocation = true;
      this.playerSpawned = true;
    }
  }

  setupTileMap(tilemap = 'tilemap1', tilesheet = 'tilesheet') {
    if (this.tilemap) return;
    this.tilemap = this.make.tilemap({ key: tilemap });
    this.tileset = this.tilemap.addTilesetImage(tilesheet, tilesheet);
    this.layer1 = this.tilemap.createLayer('layer1', this.tileset, 0, 0);
    this.walls = this.tilemap.createLayer('walls', this.tileset, 0, 0);
    this.layer2 = this.tilemap.createLayer('layer2', this.tileset, 0, 0);
    this.walls2 = this.tilemap.createLayer('walls2', this.tileset, 0, 0);

    if (this.walls && this.walls2) {
      this.walls.setCollisionByExclusion([-1]); // excludes only empty tiles
      this.walls2.setCollisionByExclusion([-1]); // excludes only empty tiles

      this.tilemapColliders = [
        { walls: this.walls, handler: 'touchWall' },
        { walls: this.walls2, handler: 'touchFireWall' },
      ];
    }

    if (!this.tilemap) return;

    this.tileObjects = this.tilemap.getObjectLayer('objects');
    if (!this.tileObjects) return;
    // Map mode: Tiled custom property, absent = 'adventure'.
    // Phaser passes the raw properties array through.
    const modeProp = Array.isArray(this.tilemap.properties)
      ? this.tilemap.properties.find(p => p?.name === 'mode') : null;
    this.mapMode = typeof modeProp?.value === 'string'
      ? modeProp.value : 'adventure';
    this.tileObjects.objects.forEach(obj => {
      if (!SPAWN_ALLOWLIST.has(obj.name)) return;
      if (this.mapMode === 'race' && (ENEMY_SPAWN_NAMES.has(obj.name)
        || STUDIO_RACE_BANNED.has(obj.name))) return;
      const onManager = typeof this.spawnManager[obj.name] === 'function';
      const fn = onManager ? this.spawnManager[obj.name] : this[obj.name];
      if (typeof fn === 'function') {
        fn.call(onManager ? this.spawnManager : this, obj.x, obj.y, obj);
      }
    });

  }

  cleanupScene() {
    if (this.layer1) { this.layer1.destroy(); this.layer1 = null; }
    if (this.layer2) { this.layer2.destroy(); this.layer2 = null; }
    if (this.walls) { this.walls.destroy(); this.walls = null; }
    if (this.walls2) { this.walls2.destroy(); this.walls2 = null; }

    if (this.tilemap) { this.tilemap.destroy(); this.tilemap = null; }

    // The portal group is destroyed on shutdown too — clear the reference
    // so a restarted scene never reuses a dead one (same class as the
    // trialGhost nulling above; the World 1 crash came from reusing it).
    this.portals = null;

    // The ghost is a display-list child, so shutdown destroys it anyway;
    // clear the references so a restarted scene never reuses a dead one.
    this.trialGhost = null;
    this.trialRecording = null;
  }

  setupGroups() {
    this.weaponGroup = new WeaponGroup(this, this.player);
    this.spawnManager.setupGroups(this);
    this.walkableGroup = this.physics.add.group({ allowGravity: false, immovable: true });
    this.interactGroup = [];

    const spawnGroups = this.spawnManager.getGroups();

    this.attackableGroups = [
      { group: this.walkableGroup, handler: 'platformHit', zap: false },
      ...spawnGroups,
    ]

    this.walkingGroups = [
      { group: this.physics.add.group({ runChildUpdate: true }).add(this.player) },
      ...spawnGroups.filter(({ walls }) => walls ?? true),
    ]
  }

  setupCollisions() {
    const spawnGroups = this.spawnManager.getGroups();

    this.attackableGroups.forEach(({ group, handler }) =>
      this.weaponOverlap = this.physics.add.overlap(group, this.weaponGroup, (target, weapon) => {
        weapon[handler]?.(target);
      },
        null,
        this
      ));

    spawnGroups.forEach(({ group }) =>
      this.enemyOverlap = this.physics.add.overlap(this.player, group, (player, entity) => {
        entity.playerCollide?.(player);
      }, null, this));


    this.walkingGroups.forEach(({ group }) =>
      this.walkCollider = this.physics.add.collider(group, this.walkableGroup, (entity, wall) => {
        entity.touchWall?.(wall);
      }, null, this));

    // TileMap wall collisions
    if (this.tilemapColliders?.length) {
      this.tilemapColliders.forEach(({ walls, handler }) => {
        // Phaser tilemap process callbacks receive (sprite, tile)
        // regardless of collider argument order — naming these
        // (wall, weapon) meant touchWall/ignoreWall were read off
        // the tile, so projectiles only stopped by separation and
        // the sword wave's wall pass-through never engaged.
        this.tileCollider1 = this.physics.add.collider(walls, this.weaponGroup, null, (weapon, wall) => {
          weapon[handler]?.(wall);

          if (weapon.ignoreWall) {
            return false;
          }
          return true;
        }, this);

        this.walkingGroups.forEach(({ group }) =>
          this.tileCollider2 = this.physics.add.collider(group, walls, (entity, wall) => {
            entity[handler]?.(wall);
          }, null, this));
      });
    }

    this.weaponWalkableCollider = this.physics.add.collider(this.weaponGroup, this.walkableGroup);

    // LOS rule (combatFeel.js): enemy fireballs die on solid tile
    // walls with a spark — cover works both ways. Only the `walls`
    // layer blocks shots; lava (walls2) and boss energy slabs
    // (walkableGroup) do not. Guest copies of host shots are local
    // bullets in the same group, so they stop at the same walls.
    if (this.walls) {
      const bulletWall = (bullet) => {
        if (!bullet?.active) return;
        spawnWallSpark(this, bullet.x, bullet.y);
        bullet.destroy();
      };
      this.physics.add.collider(this.spawnManager.softBulletGroup, this.walls, bulletWall);
      this.physics.add.collider(this.spawnManager.bulletGroup, this.walls, bulletWall);
    }


  }

  setupMusic(key) {
    SoundUtil.setup(this, key, GameManager.volume.music ?? 1);

    this.sound.pauseOnBlur = false;
    this.sfx = {};

    // setupMusic runs on every level load, but Phaser's Systems.shutdown()
    // only emits 'shutdown' — it never removes listeners (only destroy()
    // does), so a plain .on() would stack one sfx-cleanup handler per
    // visited level on the same scene instance. .once() self-removes after
    // firing, same replace-not-stack convention as the other per-level
    // listeners (Days 14/19/20).
    this.events.once('shutdown', () => {
      for (const key in this.sfx) {
        this.sfx[key].forEach(sound => {
          sound.stop();
          sound.destroy();
        });
      }
      this.sfx = {};
    });

  }

  loadingBar() {
    // Create a progress bar background
    const { width, height } = this.cameras.main;
    const barWidth = 300;
    const barHeight = 30;
    const barX = (width - barWidth) / 2;
    const barY = (height - barHeight) / 2;

    const progressBarBg = this.add.graphics();
    progressBarBg.fillStyle(0x222222, 1);
    progressBarBg.fillRect(barX, barY, barWidth, barHeight);

    const progressBar = this.add.graphics();

    // Optional: Add text
    const loadingText = this.add.text(width / 2, barY - 40, 'Loading...', {
      fontSize: '20px',
      fill: '#ffffff'
    }).setOrigin(0.5);

    // Listen to loading progress
    this.load.on('progress', (value) => {
      progressBar.clear();
      progressBar.fillStyle(0xffffff, 1);
      progressBar.fillRect(barX, barY, barWidth * value, barHeight);
      if (value === 1) {
        loadingText.destroy();
        progressBar.clear();
      }
    });
  }

  spawnSunman(x, y) {
    this.spawnManager.spawnSunMan(x, y, 10)
  }

  setupRaceTimer() {
    this.raceTime = 0;
    if (this.raceTimeText) this.raceTimeText.destroy();
    this.raceTimeText = this.add.text(this.scale.width, 0, this.raceTime, {
      fontSize: '44px',
    })
      .setOrigin(1, 0)
      .setScrollFactor(0);
    if (this.raceTimer) {
      this.time.removeEvent(this.raceTimer);
    }
    this.raceTimer = this.time.addEvent({
      delay: 10,
      loop: true,
      callback: () => {
        this.raceTime += .01;
        this.raceTimeText?.setText(this.raceTime.toFixed(2));
      },
    })
    // A fresh race clock means a fresh run: restart the recording and
    // the ghost replay with it (death restarts the scene, so this also
    // resets the ghost on respawn).
    this.startTrialRun();
  }

  // Time-trial ghost lifecycle (no-op unless the level opted in).
  startTrialRun() {
    this.stopTrialGhost();
    this.trialRecording = null;
    this.trialFinished = false;
    if (!this.trialEnabled || !this.player) return;
    this.trialRecording = new TimeTrialRecorder(this);
    // Only show the ghost when this run starts where a stored best
    // started — World 1 respawns at checkpoints, so a best leg only
    // replays from its own checkpoint (bestRunForStart picks the best
    // for THIS start point, within tolerance).
    const found = bestRunForStart(GameManager.bestRuns?.[this.key], this.player.x, this.player.y);
    if (found) {
      this.trialGhost = new TimeTrialGhost(this, found.run);
    }
  }

  stopTrialGhost() {
    if (this.trialGhost) {
      this.trialGhost.destroy();
      this.trialGhost = null;
    }
  }

  // Called by the finish line (and the World 1/2 vault portals) with the
  // final race time. Saves the recording when it beats the stored best
  // for this run's start point.
  onTrialFinish(time) {
    if (!this.trialEnabled || this.trialFinished) return;
    this.trialFinished = true;
    const recording = this.trialRecording;
    this.trialRecording = null;
    this.stopTrialGhost();
    if (!recording || typeof time !== 'number' || !Number.isFinite(time) || time <= 0) return;
    const run = recording.toBestRun(Math.round(time * 100) / 100);
    if (!run) return; // capped run: recording incomplete, keep the old best
    // One best per start point: this run only ever competes with the
    // best from ITS start, so a fast checkpoint leg can never
    // overwrite the full-run best (or any other leg's best).
    GameManager.bestRuns ??= {};
    const levelBest = GameManager.bestRuns[this.key] ?? (GameManager.bestRuns[this.key] = {});
    const key = startKeyFor(run.startX, run.startY);
    const prev = bestRunForStart(levelBest, run.startX, run.startY);
    if (prev && time >= prev.run.time) return;
    // A within-tolerance match under a different key is the same
    // start point (a spawn that moved a few px between versions):
    // drop the old key so one start never holds two bests.
    if (prev && prev.key !== key) delete levelBest[prev.key];
    // Bound the save: a level only has a handful of starts, so a new
    // start past the cap is dropped rather than evicting a best.
    if (!levelBest[key] && Object.keys(levelBest).length >= TRIAL_MAX_STARTS) return;
    levelBest[key] = run;
    GameManager.save();
    // Small fanfare at the finish: floating "NEW BEST!" that fades out.
    const label = this.add.text(this.player.x, this.player.y - 90, 'NEW BEST!', {
      fontSize: '24px',
      color: '#66ffee',
      fontStyle: 'bold',
    }).setOrigin(0.5);
    label.setDepth(9);
    this.tweens.add({
      targets: label,
      y: label.y - 40,
      alpha: 0,
      duration: 1600,
      onComplete: () => label.destroy(),
    });
  }

  // Home return portal, shared by the three shard levels (LevelFlow,
  // World1, World2): a 'portal3' sprite that takes the player back to
  // Home, with a 'HOME' label in the portal's tint 80px above it. The
  // portal's 140px box sits 40px above the floor, so walking in on foot
  // triggers it — same gap as the Home portals.
  //
  // isFinish: in World 1/2 the vault portal IS the level's finish (the
  // finish-line object sits past it and the portal's box is reached
  // first), so entering records the run before leaving. Flowline's
  // finish line sits before its portal, so its portal is just the way
  // home and doesn't record.
  setupReturnPortal(x, y, tint, isFinish = false) {
    // ALWAYS build a fresh group: Phaser destroys the old one on scene
    // shutdown, so reusing it across a restart (death -> respawnPlayer
    // -> scene.restart, or leaving and coming back) hands .create() a
    // group whose scene is undefined, and the sprite constructor throws
    // "Cannot read properties of undefined (reading 'sys')" — Josh's
    // 2026-11-14 crash, reproduced headless. Every other per-run group
    // (weaponGroup, walkableGroup, spawn groups) is rebuilt in
    // setupGroups on every create(); portals are no different.
    this.portals = this.physics.add.staticGroup();
    const portal = this.portals.create(x, y, 'portal3')
        .setScale(.2)
        .play('portal3')
        .setTint(tint);
    portal.targetScene = 'Home';
    changeCollision(portal, 140, 140);

    // One-shot guard, same as Home's portals: the overlap fires every
    // physics step while the player stands in it, and each firing
    // queues stop + start — without the flag a double overlap could
    // boot two scenes at once (the Home portal freeze, 2026-11-14).
    // Reset on every scene entry (setupReturnPortal runs in create()).
    this._portalTransitioning = false;
    this.physics.add.overlap(this.player, this.portals, (player, p) => {
        if (this._portalTransitioning || player.downed) return;
        if (p.targetScene && this.scene.key !== p.targetScene) {
            this._portalTransitioning = true;
            // The vault portal is this level's finish: record the run
            // before leaving. Idempotent with the finish line (whichever
            // fires first wins; the second is a no-op).
            if (isFinish) this.onTrialFinish?.(this.raceTime);
            GameManager.useLastLocation = false;
            GameManager.save();
            this.scene.start(p.targetScene);
        }
    });

    this.add.text(x, y - 80, 'HOME', {
        fontSize: '18px',
        color: '#' + tint.toString(16).padStart(6, '0').toUpperCase(),
        fontStyle: 'bold',
    }).setOrigin(.5);
  }

  // Called by Shard pickups (via scene.onShardCollected?.()). The counter
  // and banner live in PlayerUI now; the reward is a one-time 500-money
  // completion bonus the first time all of the level's shards are found.
  // Per-level pieces ride on fields the level sets in its constructor:
  // shardTotal (12), levelShardsFound() (the level's id prefix), and
  // shardCompleteFlag (the GameManager.flags key — 'flowComplete' /
  // 'world1Complete' / 'world2Complete'). The flags persist through the
  // save now (GameManager's flags sanitizer keeps all three completion
  // flags), so the 500 bonus pays once ever.
  //
  // The levelShardsFound guard is for scenes with no shards (Home and
  // the other non-shard scenes inherit this method too): a shard
  // collected there is just a HUD refresh, never a crash or a bonus.
  onShardCollected() {
    this.playerUI?.updateShardHud?.();
    const found = this.levelShardsFound?.() ?? 0;
    if (found >= this.shardTotal && !GameManager.flags[this.shardCompleteFlag]) {
        GameManager.flags[this.shardCompleteFlag] = true;
        // Through updateMoney (not a raw +=) so the gold UI updates.
        this.player.updateMoney(500);
        GameManager.save();
        this.playerUI?.showShardBanner?.();
        const cam = this.cameras.main;
        for (let i = 0; i < 5; i++) {
            this.spawnManager.spawnCard(
                cam.scrollX + cam.width / 2 + (Math.random() * 240 - 120),
                cam.scrollY + cam.height / 2 - 120);
        }
    }
  }

  updateScoreBoard(data) {
    if (!this.scoreBoard) {
      this.scoreBoard = {};
    }

    if (!data) return;

    data.forEach(obj => {
      switch (obj.level) {
        case this.key:
          let x = this.finishLine?.x ?? 0;
          let y = this.finishLine?.y ?? 0;
          // recreate scoreboard
          if (this.scoreBoard[obj.level]) {
            this.scoreBoard[obj.level].destroy();
          }

          const board = new ScoreBoard(this, x + 135, y - 125, obj.scores);
          this.add.existing(board);
          this.scoreBoard[obj.level] = board;
          break;
        default:
          break;
      }
    })
  }
}