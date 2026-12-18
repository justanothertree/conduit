import { addButton, setupKeybindWindow } from "../domStuff/KeyBinds.js";
import { isTouchDevice, setupTouchControls } from "../domStuff/TouchControls.js";
import { BOMBARDIER_DATA_URI, IRON_WARDEN_DATA_URI, SENTINEL_DATA_URI } from "../assets/bossSprites.js";
import GameManager from "../things/GameManager.js";

export default class Preloader extends Phaser.Scene {
    constructor() {
        super('Preloader');
    }

    preload() {
        // Dead loads removed (Day 60) — each key below was verified to have
        // zero references anywhere in src/index.html/tools or the tilemaps,
        // so they only cost boot download time (~2.9MB, mostly RedSky1/2):
        // redsky1, redsky2, door0, platformwide, platformtall, bottomplat,
        // duckman, portal0, portal1 (Home's `portal1` is a portalData key,
        // not this texture — all Home portals use the 'portal3'
        // spritesheet), largeplatform, greenSpark, pickup3, pickup4,
        // pickup5, pickup8 (card sounds only ever use pickup/pickup2/
        // pickup6/pickup7; 'pickup3' appears only in cardPickup.js's
        // always-true detune condition). The files stay in public/assets,
        // unreferenced — same as pickup9.wav today.
        this.load.spritesheet('conduitLogo', 'assets/ConduitLogoEdit.png', {
            frameWidth: 512,
            frameHeight: 256
        });
        this.load.on('filecomplete-spritesheet-conduitLogo', () => {
            this.loadingLogo();
        });


        this.load.image('redsky0', 'assets/RedSky0.webp');
        this.load.image('bat', 'assets/BatEnemy.png');
        // Boss art ships as data URIs (see src/assets/bossSprites.js) —
        // snapshot pushes carry text only, so the PNG files can't ride along.
        this.load.image('warden', IRON_WARDEN_DATA_URI);
        this.load.image('bombardier', BOMBARDIER_DATA_URI);
        this.load.image('sentinel', SENTINEL_DATA_URI);
        this.load.image('purplesky0', 'assets/PurpleSky0.webp');
        this.load.image('tilesheet', 'assets/tilesheet.png');
        this.load.image('bullet', 'assets/bullet.png');
        this.load.image('duck', 'assets/DuckFloaty.png');
        this.load.image('damagescreenflash', 'assets/DamageScreenFlash1.webp');
        this.load.image('purplesky1', 'assets/PurpleSky1.webp');
        this.load.image('purplesky2', 'assets/PurpleSky2.webp');
        this.load.image('skybluestreaks', 'assets/SkyBlueStreaks.webp');
        this.load.image('shurikan', 'assets/shurikan.png');
        this.load.image('shurikanicon', 'assets/shurikan.png');
        this.load.image('coin', 'assets/SourceCoin.png');
        this.load.image('platform', 'assets/platform.png');
        this.load.image('whipicon', 'assets/WhipIcon.png');
        this.load.image('swordicon', 'assets/SwordIcon.png');
        this.load.image('darkorbicon', 'assets/DarkOrbIcon.png');
        this.load.image('zap', 'assets/Zap.png');
        this.load.image('auraicon', 'assets/AuraIcon.png');
        this.load.image('auraicondesat', 'assets/AuraIconDesat.png');
        // The aura weapon's slot name is 'zap', so the weapon-icon bar looks up
        // the 'zapicon' texture (setWeaponIcon builds name + 'icon'). Without it,
        // Phaser renders the green __MISSING texture if the aura is ever re-equipped.
        this.load.image('zapicon', 'assets/AuraIcon.png');
        this.load.image('turret', 'assets/TurretPlatform.png');
        this.load.image('finishline', 'assets/finishLine.png');
        this.load.image('devilTable', 'assets/DevilTable.png');
        this.load.image('potion', 'assets/Potion.png');
        this.load.image('vault', 'assets/Vault.png');
        this.load.image('greenFlame', 'assets/GreenFlame.png');
        this.load.image('sourceOrb', 'assets/SourceOrb.png');
        this.load.image('CardDaily', 'assets/CardDaily.png');
        this.load.image('CardSapling', 'assets/CardSapling.png');
        this.load.image('CardCrystal', 'assets/CardCrystal.png');
        this.load.image('CardFireball', 'assets/CardFireball.png');
        this.load.image('CardTorch', 'assets/CardTorch.png');
        this.load.image('CardFalcion', 'assets/CardFalcion.png');
        this.load.image('CardPistol', 'assets/CardPistol.png');
        this.load.image('CardScytheYang', 'assets/CardScytheYang.png');
        this.load.image('CardScythe', 'assets/CardScythe.png');

        this.load.audio('music0', 'assets/music0.mp3');
        this.load.audio('music1', 'assets/music1.mp3');
        this.load.audio('music2', 'assets/music2.mp3');
        this.load.audio('energysound', 'assets/EnergySound.wav');
        this.load.audio('playerHit', 'assets/PlayerGotHit.wav');
        this.load.audio('shurikanthrow', 'assets/Whip1.wav');
        this.load.audio('shurikanhit', 'assets/shurikan.wav');
        this.load.audio('pickup', 'assets/SuccessBeep.wav');
        this.load.audio('pickup2', 'assets/pickup2.wav');
        this.load.audio('pickup6', 'assets/pickup6.wav');
        this.load.audio('pickup7', 'assets/pickup7.wav');
        this.load.audio('clinksound', 'assets/Clink1.wav');
        this.load.audio('clinksound2', 'assets/Clink2.wav');
        this.load.audio('shopInteract', 'assets/shopInteract.wav');
        this.load.audio('shopInteractFinish', 'assets/shopInteractFinish.wav');
        this.load.audio('shopInteractStart', 'assets/shopInteractStart.wav');

        this.load.tilemapTiledJSON('tilemapHome', 'assets/tilemapHome.json');
        this.load.tilemapTiledJSON('tilemap1', 'assets/tilemap1.json');
        this.load.tilemapTiledJSON('tilemap2', 'assets/tilemap2.json');
        this.load.tilemapTiledJSON('tilemap3', 'assets/tilemap3.json');
        this.load.tilemapTiledJSON('tilemap4', 'assets/tilemap4.json');
        this.load.tilemapTiledJSON('tilemap5', 'assets/tilemap5.json');
        this.load.tilemapTiledJSON('tilemap6', 'assets/tilemap6.json');
        this.load.tilemapTiledJSON('tilemap7', 'assets/tilemap7.json');
        this.load.tilemapTiledJSON('tilemap8', 'assets/tilemap8.json');
        this.load.tilemapTiledJSON('tilemapYaya1', 'assets/tilemapYaya1.json');
        this.load.tilemapTiledJSON('tilemapFlow', 'assets/tilemapFlow.json');
        this.load.tilemapTiledJSON('tilemapWorld1', 'assets/tilemapWorld1.json');
        this.load.tilemapTiledJSON('tilemapWorld2', 'assets/tilemapWorld2.json');
        this.load.tilemapTiledJSON('tilemapWorld3', 'assets/tilemapWorld3.json');
        this.load.tilemapTiledJSON('tilemapWorld4', 'assets/tilemapWorld4.json');
        this.load.tilemapTiledJSON('tilemapWorld5', 'assets/tilemapWorld5.json');
        this.load.tilemapTiledJSON('tilemapWorld6', 'assets/tilemapWorld6.json');
        this.load.tilemapTiledJSON('tilemapWorld7', 'assets/tilemapWorld7.json');
        this.load.tilemapTiledJSON('tilemapWorld8', 'assets/tilemapWorld8.json');
        this.load.tilemapTiledJSON('tilemapWorld9', 'assets/tilemapWorld9.json');
        this.load.tilemapTiledJSON('tilemapWorld10', 'assets/tilemapWorld10.json');


        this.load.spritesheet('devilMan', 'assets/DevilMan.png', {
            frameWidth: 1224,
            frameHeight: 1701,
        });
        this.load.spritesheet('portal3', 'assets/greenPortal.png', {
            frameWidth: 1024,
            frameHeight: 1024,
        });
        this.load.spritesheet('dudesheet', 'assets/DudeSheet.png', {
            frameWidth: 256,
            frameHeight: 256,
        });
        this.load.spritesheet('sword', 'assets/SwordSheet.png', {
            frameWidth: 512,
            frameHeight: 512,
        });
        this.load.spritesheet('booster', 'assets/booster.png', {
            frameWidth: 512,
            frameHeight: 512,
        });
        this.load.spritesheet('boxsheet', 'assets/BoxSheet.png', {
            frameWidth: 64,
            frameHeight: 64,
        });
        this.load.spritesheet('darkorb', 'assets/DarkOrbSheet.png', {
            frameWidth: 128,
            frameHeight: 128,
        });
        this.load.spritesheet('whip', 'assets/Whip.png', {
            frameWidth: 512,
            frameHeight: 512,
        });
        this.load.spritesheet('aura', 'assets/Aura.webp', {
            frameWidth: 256,
            frameHeight: 256,
        });
        this.load.spritesheet('swordwave', 'assets/SwordWave.png', {
            frameWidth: 512,
            frameHeight: 1024,
        });
        this.load.spritesheet('sunsheet', 'assets/SunSheet.png', {
            frameHeight: 256,
            frameWidth: 256
        });
        this.load.spritesheet('fireballsheet', 'assets/FireballSheet.png', {
            frameWidth: 66,
            frameHeight: 26
        });
        this.load.spritesheet('portalsheet', 'assets/portalSheet.png', {
            frameWidth: 512,
            frameHeight: 256
        });
    }

    create() {
        GameManager.load();

        window.secretDevMode = function () {
            GameManager.flags.devmode = !GameManager.flags.devmode;
            console.log(GameManager.flags.devmode);
        }

        setupKeybindWindow();
        document.healButton = addButton('KeyUnpressed', 'KeyW', 'Heal', 1, 2);
        document.crouchButton = addButton('KeyUnpressed', 'KeyS', 'Crouch', 2, 2);
        document.leftButton = addButton('KeyUnpressed', 'KeyA', 'Left', 2, 1);
        document.rightButton = addButton('KeyUnpressed', 'KeyD', 'Right', 2, 3);
        document.dashButton = addButton('KeyUnpressed', 'ShiftLeft', 'Dash', 2, 4, '100px', 'Shift');
        document.jumpButton = addButton('KeyUnpressed', 'Space', 'Jump', 2, 6, '140px');
        document.interactButton = addButton('KeyUnpressed', 'KeyF', 'Interact', 2, 9);
        document.invButton = addButton('KeyUnpressed', 'KeyC', 'Inventory', 2, 10);
        document.homeButton = addButton('KeyUnpressed', 'KeyT', 'Home', 1, 11);
        document.respawnButton = addButton('KeyUnpressed', 'KeyR', 'Respawn', 1, 10);
        document.settingsButton = addButton('KeyUnpressed', 'Escape', 'Settings', 1, 9, '65px', 'Esc');

        // Phone-first touch controls replace the keyboard key bar on touch
        // devices; desktop keeps the kb-grid exactly as-is. Runs after the
        // document.*Button flags exist so the touch UI can drive them.
        if (isTouchDevice()) {
            document.getElementById('kb-section').style.display = 'none';
            setupTouchControls();
        }

        // ?scene=LevelName jumps straight into a level (level testing,
        // phone pass) instead of the saved area. Only real level scenes
        // are accepted — a mistyped or invalid name would otherwise jump
        // into a non-level scene (or leave the player on a blank screen),
        // so unknown names fall back to the saved area as before.
        // A param jump also clears any saved position so the player spawns
        // at the level's start rather than a stale saved position (this is
        // what lets Flowline's race timer start properly).
        //
        // Derived from the scenes actually registered in the game config
        // (see main.js): everything except the boot/UI shells is a level,
        // so adding a new level scene can't be forgotten here.
        const UI_SCENES = new Set(['Boot', 'Preloader', 'PlayerUI', 'Inventory', 'EscMenu']);
        const LEVEL_SCENES = Object.keys(this.game.scene.keys)
            .filter((key) => !UI_SCENES.has(key));
        const sceneParam = new URLSearchParams(window.location.search).get('scene');
        const paramIsLevel = sceneParam && LEVEL_SCENES.includes(sceneParam);
        // The saved area gets the same validation as the URL param: a
        // hand-edited (or stale, post-rename) save can point at a scene
        // that was never registered, and scene.start on an unknown key
        // leaves the player on a blank preloader screen — the same
        // failure Day 31 fixed for the param. Fall back to Home and
        // clear the saved position, so the bad value self-heals instead
        // of blank-screening every boot.
        const savedIsLevel = LEVEL_SCENES.includes(GameManager.area);
        if (!paramIsLevel && !savedIsLevel) {
            GameManager.area = 'Home';
            GameManager.useLastLocation = false;
            GameManager.save();
        }
        const startScene = paramIsLevel ? sceneParam : GameManager.area;
        if (paramIsLevel) {
            GameManager.useLastLocation = false;
            // A param jump starts a fresh run — clear any per-run World 1
            // checkpoint so the player spawns at the level's start.
            GameManager.checkpoint = null;
            GameManager.save();
        }
        this.scene.start(startScene);
    }

    loadingLogo() {

        const { width, height } = this.cameras.main;

        const logo = this.add.sprite(width / 2, height / 2, 'conduitLogo', 0);
        logo.setOrigin(.5, .5);

        const text = this.add.text(width/2, height/1.5, 'Loading..', {
            color:'white',
            fontSize: '24px'
        });

        const lerp = (a, b, c) => {
            return Math.trunc(a + (b - a) * c);
        }
        this.load.on('progress', (v) => {
            logo.setFrame(lerp(0, 12, v));
            text.text = Math.trunc(v * 100) + '%';
        })
    }
}