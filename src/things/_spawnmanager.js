import Duck from "./enemyDuck.js"
import Bat from "./enemyBat.js"
import Boss from "./enemyBoss.js"
import Boss2 from "./enemyBoss2.js"
import Checkpoint from "./checkpoint.js"
import Turret from "./enemyTurret.js"
import Charger from "./enemyCharger.js"
import Bomber from "./enemyBomber.js"
import Miniboss from "./enemyMiniboss.js"
import Swarmer from "./enemySwarmer.js";
import Spitter from "./enemySpitter.js";
import Splitter from "./enemySplitter.js";
import Harrier from "./enemyHarrier.js";
import SunMan from "./enemySunman.js";
import Coin from "./coin.js";
import Booster from "./booster.js";
import DashBuff from "./dashBuff.js";
import { getProperty } from "../myFunctions.js";
import Portal from "./portal.js";
import FinishLine from "./finishLine.js";
import LaserSprite from "../weapons/laserSprite.js";
import CardPickup from "./cardPickup.js";
import Shard from "./shard.js";
import GameManager from "./GameManager.js";

export default class SpawnManager {
    static instance;
    constructor(scene, player) {
        SpawnManager.instance = this;
        this.scene = scene;
        this.player = player;
        this.sceneKey = scene.scene.key;
        this.enemyCounter = 0;
        // Part 2 — scene-level netId → enemy registry. Built at spawn
        // time (registerNetEnemy), read by the host's broadcast tick
        // and by the client's state-apply path. Scene-scoped: a new
        // scene gets a new SpawnManager, so no stale cross-scene ids.
        this.netEnemies = new Map();
    }

    // Stable enemy identity (Part 2): the netId derives from the spawn
    // point, so respawns at the same point get the same id on every
    // client and pooled reuse at a different point gets that point's
    // id. Assign on EVERY spawn/activation, never on construction —
    // the constructor doesn't know the spawn point. Also stamps
    // isRemote (spawn functions pass it through) and netType, the
    // canonical lowercase wire type. netIdOverride is the host's id
    // for a puppet (spawnRemote): a re-activated enemy must keep the
    // host's id, NOT derive one from its current position — it has
    // moved since it spawned, and a derived id would disagree with
    // the host and duplicate the puppet. The previous key for the
    // same enemy is dropped first, or one pooled enemy would
    // broadcast twice (once per key).
    registerNetEnemy(enemy, type, x, y, isRemote = false, netIdOverride = null) {
        if (!enemy) return null;
        if (enemy.netId && this.netEnemies.get(enemy.netId) === enemy) {
            this.netEnemies.delete(enemy.netId);
        }
        const netId = netIdOverride ?? `${type}:${Math.round(x)}:${Math.round(y)}`;
        enemy.netId = netId;
        enemy.netType = type;
        if (!enemy.name) enemy.name = type;
        // The remote flag routes through setRemote, never a direct
        // write: a direct write left fresh puppets with gravity on
        // and the 33ms lerp (applyEnemyState's `if (!enemy.isRemote)
        // setRemote(true)` saw the flag already set and skipped the
        // setup), and left ex-puppets respawned locally with puppet
        // setup still parked. Bat/sunman spawns call setRemote
        // before init() (init needs the flag for its homing
        // decision); every other spawn funnels through here, so this
        // is where their transition runs.
        if (isRemote) enemy.setRemote(true);
        else if (enemy.isRemote) enemy.setRemote(false);
        this.netEnemies.set(netId, enemy);
        return enemy;
    }

    // Spawn (or re-activate from the pool) a remote puppet for a host
    // state entry whose netId has no live local enemy. Routes through
    // the normal spawn functions with isRemote=true, so pooled reuse,
    // hitboxes and init all behave — only the AI stays off (see
    // BaseEnemy.setRemote / the per-class preUpdate gates). The host's
    // netId is threaded through as `id` so the puppet registers under
    // exactly the id the host broadcasts.
    spawnRemote(type, x, y, hp, netId = null) {
        switch (type) {
            case 'duck': return this.spawnDuck(x, y, null, hp, true, netId);
            case 'bat': return this.spawnBat(x, y, null, hp, true, netId);
            case 'sunman': return this.spawnSunMan(x, y, null, hp, true, netId);
            case 'turret': return this.spawnTurret(x, y, null, hp, true, netId);
            case 'charger': return this.spawnCharger(x, y, null, hp, true, netId);
            case 'bomber': return this.spawnBomber(x, y, null, hp, true, netId);
            case 'spitter': return this.spawnSpitter(x, y, null, hp, true, netId);
            case 'splitter': return this.spawnSplitter(x, y, null, hp, true, netId);
            case 'harrier': return this.spawnHarrier(x, y, null, hp, true, netId);
            // Swarmers are one tilemap object for THREE enemies: a pack
            // spawn centered on a member's current position would give
            // the siblings wrong ids. Spawn one member, under the
            // entry's exact netId, per host entry instead.
            case 'swarmer': return this.spawnSwarmerMember(netId, x, y, hp);
            case 'boss': return this.spawnBoss(x, y, null, true, netId);
            case 'boss2': return this.spawnBoss2(x, y, null, true, netId);
            case 'miniboss': return this.spawnMiniboss(x, y, null, true, netId);
            default: return null;
        }
    }

    // One swarmer pack member, for the remote path only (see
    // spawnRemote): the local tilemap path still uses spawnSwarmer's
    // pack of three.
    spawnSwarmerMember(netId, x, y, hp = 3) {
        return this._spawnPooledEnemy(this.swarmerGroup, Swarmer, 'swarmer', x, y, hp, true, netId);
    }

    setupGroups(scene) {
        this.batGroup = this.scene.physics.add.group({
            classType: Bat,
            allowGravity: false,
            bounce: .9,
        });
        this.sunmanGroup = this.scene.physics.add.group({
            classType: SunMan,
            runChildUpdate: true,
            allowGravity: false,
        });
        this.duckGroup = this.scene.physics.add.group({
            classType: Duck,
        });
        this.bossGroup = this.scene.physics.add.group({
            classType: Boss,
        });
        this.boss2Group = this.scene.physics.add.group({
            classType: Boss2,
        });
        this.turretGroup = this.scene.physics.add.group({
            classType: Turret,
            allowGravity: false,
            immovable: true,
        });
        this.chargerGroup = this.scene.physics.add.group({
            classType: Charger,
        });
        this.bomberGroup = this.scene.physics.add.group({
            classType: Bomber,
            allowGravity: false,
        });
        this.minibossGroup = this.scene.physics.add.group({
            classType: Miniboss,
            allowGravity: false,
        });
        this.swarmerGroup = this.scene.physics.add.group({
            classType: Swarmer,
        });
        this.spitterGroup = this.scene.physics.add.group({
            classType: Spitter,
        });
        this.splitterGroup = this.scene.physics.add.group({
            classType: Splitter,
        });
        this.harrierGroup = this.scene.physics.add.group({
            classType: Harrier,
            allowGravity: false,
        });
        this.bulletGroup = this.scene.physics.add.group({ allowGravity: false });
        this.softBulletGroup = this.scene.physics.add.group({ allowGravity: false });
        this.itemGroup = this.scene.physics.add.group();
        this.cardGroup = this.scene.physics.add.group();
        this.staticItemGroup = this.scene.physics.add.group({ allowGravity: false, immovable: true });
        this.pvpGroup = this.scene.physics.add.group({ allowGravity: false, immovable: true });
        this.pvpGroup.name = 'pvpGroup';

        scene.physics.add.collider(this.sunmanGroup, this.sunmanGroup);
    }

    getGroups() {
        return [
            { group: this.batGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.sunmanGroup, handler: 'enemyHit', zap: true, walls: false },
            { group: this.duckGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.bossGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.boss2Group, handler: 'enemyHit', zap: true, walls: true },
            { group: this.turretGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.chargerGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.bomberGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.swarmerGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.spitterGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.splitterGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.harrierGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.minibossGroup, handler: 'enemyHit', zap: true, walls: true },
            { group: this.bulletGroup, handler: 'bulletHit', zap: false, walls: false },
            { group: this.softBulletGroup, handler: 'bulletHit', zap: false, walls: false },
            { group: this.itemGroup, handler: 'itemHit', zap: false, walls: true },
            { group: this.cardGroup, handler: 'itemHit', zap: false, walls: true },
            { group: this.staticItemGroup, handler: 'itemHit', zap: false, walls: false },
            { group: this.pvpGroup, handler: 'enemyHit', zap: false, walls: false },
        ];
    }

    // Pooled single-enemy spawn, shared by the turret-family classes
    // (turret, charger, bomber, spitter, splitter, harrier) and the
    // swarmer: reuse an inactive pool member when one is available, else
    // create fresh. Either way the enemy is activate()d + init()ed and
    // registered under its netId. The fresh path must activate too — the
    // constructor can't scale the hitbox before Group.add creates the
    // body, so without this a fresh spawn kept its unscaled hitbox and
    // skipped its opening pause (see the Day-53-batch fix in spawnTurret).
    // setRemote is deliberately NOT called here: bat/sunman need it before
    // init(), but for every other class registerNetEnemy runs the
    // transition after init() (see its comment).
    _spawnPooledEnemy(group, Cls, type, x, y, health, isRemote = false, id = null) {
        let enemy = group.getFirst(false);
        if (enemy && enemy.activate(x, y, health)) {
            enemy.init();
        } else {
            // Create new if no usable pooled enemy
            enemy = new Cls(this.scene, x, y, health);
            group.add(enemy);
            enemy.activate(x, y, health);
            enemy.init();
        }
        return this.registerNetEnemy(enemy, type, x, y, isRemote, id);
    }

    // Boss spawns share one shape too: health from the Tiled object (or
    // the class max), rematch from the bounty flag, pooled via group.get
    // (which creates a member when the pool is empty), then
    // registerNetEnemy. The create() fallback only runs when activate()
    // refuses the pooled member.
    _spawnBoss(group, type, x, y, obj, maxHealth, rematch, isRemote = false, id = null) {
        const props = getProperty(obj);
        const health = props?.health ?? maxHealth;
        let boss = group.get(x, y);
        if (boss) {
            if (!boss.activate(x, y, health, rematch)) {
                boss = group.create();
                boss.activate(x, y, health, rematch);
            }
        }
        return this.registerNetEnemy(boss, type, x, y, isRemote, id);
    }

    spawnBat(x, y, obj, health, isRemote = false, id = null) {
        let bat = this.batGroup.getFirst(false);

        if (bat && bat.activate(x, y, health)) {
            // isRemote must be set BEFORE init(): init() only starts
            // the homing timer for local enemies. Route through
            // setRemote, not a direct write — a direct write leaves
            // the puppet setup (gravity parked, 90ms lerp, AI off)
            // unrun, and registerNetEnemy below would early-return
            // on the already-set flag (see registerNetEnemy).
            bat.setRemote(isRemote);
            bat.init();
            return this.registerNetEnemy(bat, 'bat', x, y, isRemote, id);
        }
        // Create new if no usable bat
        bat = new Bat(this.scene, x, y, health);
        this.batGroup.add(bat);
        bat.setRemote(isRemote);
        bat.init();
        return this.registerNetEnemy(bat, 'bat', x, y, isRemote, id);
    }

    spawnSunMan(x, y, obj, health = 3, isRemote = false, id = null) {
        let sunMan = this.sunmanGroup.getFirstDead(false);

        if (sunMan && sunMan.activate(x, y, health)) {
            // setRemote, not a direct write — see spawnBat: the flag
            // must be set before init(), and the puppet setup must
            // actually run.
            sunMan.setRemote(isRemote);
            sunMan.init();
            return this.registerNetEnemy(sunMan, 'sunman', x, y, isRemote, id);
        }

        // Create new if no usable bat
        sunMan = new SunMan(this.scene, x, y, health);
        this.sunmanGroup.add(sunMan);
        sunMan.setRemote(isRemote);
        sunMan.init();
        return this.registerNetEnemy(sunMan, 'sunman', x, y, isRemote, id);
    }


    spawnDuck(x, y, obj, health = 20, isRemote = false, id = null) {
        let duck = this.duckGroup.get(x, y);
        if (duck) {
            if (!duck.activate(x, y, health)) {
                duck = this.duckGroup.create();
                duck.activate(x, y, health);
            }
        }
        this.respawn(duck, x, y, health, this.spawnDuck.bind(this))
        if (duck) this.registerNetEnemy(duck, 'duck', x, y, isRemote, id);

        return duck;
    }

    // Flowline boss: Conduit's first real boss (Boss class, 2-3 attack phases).
    // A per-run set piece guarding the arena — unlike regular ducks it does
    // not respawn.
    spawnBoss(x, y, obj, isRemote = false, id = null) {
        // Rematch: after the first kill the bounty flag is set, so any
        // later spawn (level re-entry, or the arena re-entry trigger
        // armed in die()) is hard mode — faster volleys, faster bullets.
        return this._spawnBoss(this.bossGroup, 'boss', x, y, obj, Boss.MAX_HEALTH, !!GameManager.flags.bossRewardPaid, isRemote, id);
    }

    // World 1 boss: the Iron Warden (Boss2 class, 3 distinct phases —
    // sweep rows / burst+ring / pinwheel+slam). A per-run set piece
    // guarding the World 1 arena — unlike regular ducks it does not
    // respawn.
    spawnBoss2(x, y, obj, isRemote = false, id = null) {
        // Rematch: after the first kill the bounty flag is set, so any
        // later spawn (level re-entry, or the arena re-entry trigger
        // armed in die()) is hard mode — faster volleys, faster bullets.
        return this._spawnBoss(this.boss2Group, 'boss2', x, y, obj, Boss2.MAX_HEALTH, !!GameManager.flags.boss2RewardPaid, isRemote, id);
    }

    // World 1 mini-boss: the Bombardier (Miniboss class, 2 phases —
    // bomb spreads, then aimed fans). A per-run set piece guarding the
    // antechamber before the Iron Warden — unlike regular bombers it does
    // not respawn.
    spawnMiniboss(x, y, obj, isRemote = false, id = null) {
        // Rematch: after the first kill the bounty flag is set, so any
        // later spawn (level re-entry, or the arena re-entry trigger
        // armed in die()) is hard mode — faster attacks, faster bullets.
        return this._spawnBoss(this.minibossGroup, 'miniboss', x, y, obj, Miniboss.MAX_HEALTH, !!GameManager.flags.minibossRewardPaid, isRemote, id);
    }

    // World 1 checkpoint marker: records a per-run respawn point
    // (Checkpoint class). Static markers — recreated on every scene
    // create, no pooling.
    spawnCheckpoint(x, y, obj) {
        const props = getProperty(obj);
        new Checkpoint(this.scene, x, y, props?.index ?? 0);
    }

    spawnCoin(x, y, obj) {
        const coin = new Coin(this.scene, x, y);
        const props = getProperty(obj);

        this.itemGroup.add(coin);
        coin.setMaxVelocity(800, 800);
        coin.setBounce(.99);
        coin.setScale(.2);
        this.scene.tweens.add({
            targets: coin,
            angle: 360,
            duration: Phaser.Math.Between(400, 1000),
            repeat: -1
        });
        if (props?.float) {
            coin.body.allowGravity = false;
        }

        coin.once('pickup', () => {
            this.scene.time.delayedCall(45000, () => {
                this.spawnCoin(x, y, obj);
            })
        })

        return coin;
    }

    // Flowline shard pickup. Already-found shards never re-spawn — the
    // id check against GameManager.collectedItems keeps them found
    // across runs (the save system persists that array).
    spawnShard(x, y, obj) {
        const props = getProperty(obj);
        const id = props?.id ?? `flow-${Math.round(x)}-${Math.round(y)}`;
        if (GameManager.collectedItems.includes(id)) return null;
        const shard = new Shard(this.scene, x, y, obj);
        this.itemGroup.add(shard);
        return shard;
    }

    spawnSourceBlock(x, y, data) {
        const block = this.scene.walkableGroup.create(x, y, 'boxsheet')
        this.scene.add.existing(block);
        this.scene.physics.add.existing(block);

        if (!this.scene.anims.get('box'))
            this.scene.anims.create({
                key: 'box',
                frames: this.scene.anims.generateFrameNumbers('boxsheet', { start: 0, end: 3 }),
                frameRate: 6,
                repeat: -1,
                yoyo: true,
            })
        block.play('box')
    }

    // Flowline ranged turret: stationary emplacement that fires aimed
    // fireballs on a timer (Turret class). Pooled like the bat. Replaces the
    // old ad-hoc spawnTurret, which was never called from any tilemap.
    spawnTurret(x, y, obj, health = 25, isRemote = false, id = null) {
        const props = getProperty(obj);
        return this._spawnPooledEnemy(this.turretGroup, Turret, 'turret', x, y, props?.health ?? health, isRemote, id);
    }

    // Flowline shielded charger: armored duck that dashes at the player
    // (Charger class). Pooled like the bat.
    spawnCharger(x, y, obj, health = 30, isRemote = false, id = null) {
        const props = getProperty(obj);
        return this._spawnPooledEnemy(this.chargerGroup, Charger, 'charger', x, y, props?.health ?? health, isRemote, id);
    }

    // World 1 flying bomber: hovers above the fight and drops explosives
    // straight down (Bomber class). Pooled like the turret/charger.
    spawnBomber(x, y, obj, health = 15, isRemote = false, id = null) {
        const props = getProperty(obj);
        return this._spawnPooledEnemy(this.bomberGroup, Bomber, 'bomber', x, y, props?.health ?? health, isRemote, id);
    }

    // World 1 swarmer pack: one tilemap object spawns a cluster of three
    // (offsets ±48px, one tile apart), so the map stays readable — one
    // marker per pack — while the fight gets three fast bodies. Pooled
    // like the turret/charger: each swarmer is its own group member.
    spawnSwarmer(x, y, obj, health = 3, isRemote = false, id = null) {
        const props = getProperty(obj);
        health = props?.health ?? health;
        const pack = [];
        for (const dx of [-48, 0, 48]) {
            // Each pack member gets its own netId from its own spawn
            // point — the host and the client both derive the same three
            // ids from the one tilemap object.
            pack.push(this._spawnPooledEnemy(this.swarmerGroup, Swarmer, 'swarmer', x + dx, y, health, isRemote));
        }
        return pack;
    }

    // World 1 walking ranged duck: slow patrol, stops to spit an aimed
    // fireball (Spitter class). Pooled like the turret/charger.
    spawnSpitter(x, y, obj, health = 12, isRemote = false, id = null) {
        const props = getProperty(obj);
        return this._spawnPooledEnemy(this.spitterGroup, Spitter, 'spitter', x, y, props?.health ?? health, isRemote, id);
    }

    // World 2 bulky splitter: slow emerald duck that splits into two
    // swarmers on death (Splitter class). Pooled like the turret/charger.
    spawnSplitter(x, y, obj, health = 40, isRemote = false, id = null) {
        const props = getProperty(obj);
        return this._spawnPooledEnemy(this.splitterGroup, Splitter, 'splitter', x, y, props?.health ?? health, isRemote, id);
    }

    // World 2 diving harrier: cyan bat that hovers out of melee reach
    // and dives at the player (Harrier class). Pooled like the bomber.
    spawnHarrier(x, y, obj, health = 14, isRemote = false, id = null) {
        const props = getProperty(obj);
        return this._spawnPooledEnemy(this.harrierGroup, Harrier, 'harrier', x, y, props?.health ?? health, isRemote, id);
    }

    // One swarmer, for the splitter's death split (see Splitter.die):
    // the pack spawn makes three, the split needs exactly one per side.
    // Local (host) spawn — the remote path has spawnSwarmerMember.
    spawnSwarmerSingle(x, y, health = 3) {
        return this._spawnPooledEnemy(this.swarmerGroup, Swarmer, 'swarmer', x, y, health, false);
    }

    spawnBooster(x, y, obj) {
        const booster = new Booster(this.scene, x, y, obj);
        this.staticItemGroup.add(booster);
    }

    spawnDashBuff(x, y, obj) {
        const dashBuff = new DashBuff(this.scene, x, y);
        this.staticItemGroup.add(dashBuff);

        dashBuff.once('pickup', () => {
            this.scene.time.delayedCall(45000, () => {
                this.spawnDashBuff(x, y, obj);
            })
        })
    }

    spawnPortal(x, y, obj) {
        const newX = x;
        const newY = y;
        const portal = new Portal(this.scene, newX, newY, obj)
        this.staticItemGroup.add(portal);

    }

    spawnFinishLine(x, y, obj) {
        const finish = new FinishLine(this.scene, x, y, obj);
        this.staticItemGroup.add(finish);
    }

    respawn(obj, x, y, health, spawnFunc) {
        if (!obj) return;
        obj.once('die', () => this.armDuckRespawn(obj, x, y, health, spawnFunc));
    }

    // Arm the duck respawn distance-check timer directly, without
    // going through a 'die' event. Item 8: _applyPreservedDead used
    // to call respawn() (a second once('die') listener — spawnDuck
    // already registered one) and then emit('die'), which fired
    // every listener and armed one timer per listener. Arming here
    // keeps exactly one timer per duck: a second arm while one is
    // already pending is a no-op. The timer clears its own slot
    // when it fires the respawn or when the scene shuts down, so
    // the next life can arm a fresh one.
    armDuckRespawn(obj, x, y, health, spawnFunc) {
        if (!obj || obj._duckRespawnTimer) return;
        const checkDistanceTimer = this.scene.time.addEvent({
            delay: 5000, // check every 1 second (adjust if you want)
            callback: () => {
                const dx = this.scene.player.x - x;
                const dy = this.scene.player.y - y;
                const distance = Math.sqrt(dx * dx + dy * dy);

                if (distance > 1200) {
                    this.scene.time.removeEvent(checkDistanceTimer);
                    if (obj._duckRespawnTimer === checkDistanceTimer) {
                        obj._duckRespawnTimer = null;
                    }
                    // Host-driven only (Part 2): a non-host's local
                    // respawn would create an enemy the host doesn't
                    // know about. The host respawns and its state
                    // broadcast brings the puppet back on non-hosts.
                    // Checked at fire time, not registration: if this
                    // client BECOMES host while the timer is pending,
                    // the respawn is legitimately theirs now. And if
                    // a live enemy already holds this spawn point's
                    // netId (host respawned first), don't duplicate it.
                    if (!this.scene.network?.isHost()) return;
                    const netId = `duck:${Math.round(x)}:${Math.round(y)}`;
                    const existing = this.netEnemies.get(netId);
                    if (existing && existing.active && !existing.dead) return;
                    spawnFunc(x, y, health);
                }
            },
            loop: true
        });
        obj._duckRespawnTimer = checkDistanceTimer;
        this.scene.events.once('shutdown', () => {
            this.scene.time.removeEvent(checkDistanceTimer);
            if (obj._duckRespawnTimer === checkDistanceTimer) {
                obj._duckRespawnTimer = null;
            }
        });
    }

    spawnLaser(x, y, obj) {
        const laser = new LaserSprite(this.scene, x, y, this.player, obj)
    }

    spawnText(x, y, obj) {
        const text = this.scene.add.text(x, y, obj.text.text, {
            fontStyle: 'bold',
            fontSize: '20px',
            color: '#FFFFFF',
        }).setScrollFactor(1);
    }

    spawnCard(x, y, obj, type = null, value = null) {
        const props = getProperty(obj);
        const card = new CardPickup(this.scene, x, y, props?.type || type || null, props?.value || value || null);
        this.cardGroup.add(card);
        if (props?.float) {
            card.body.allowGravity = false;
        }

        if(this.cardGroup.getChildren().length > 100) {
            const oldestCard = this.cardGroup.getFirst(true);
            oldestCard?.playerCollide?.(this.player);
            this.cardGroup.remove(oldestCard, true, true);
        }

        return card;
    }
}