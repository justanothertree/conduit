import Duck from "./enemyDuck.js"
import Bat from "./enemyBat.js"
import Boss from "./enemyBoss.js"
import Boss2 from "./enemyBoss2.js"
import Boss3 from "./enemyBoss3.js"
import Boss4 from "./enemyBoss4.js"
import Boss5 from "./enemyBoss5.js"
import Boss6 from "./enemyBoss6.js"
import Boss7 from "./enemyBoss7.js"
import Boss8 from "./enemyBoss8.js"
import Boss9 from "./enemyBoss9.js"
import Boss10 from "./enemyBoss10.js"
import Boss11 from "./enemyBoss11.js"
import Boss12, { Boss12Body } from "./enemyBoss12.js";
import Boss13 from "./enemyBoss13.js"
import Boss14 from "./enemyBoss14.js"
import Boss15 from "./enemyBoss15.js"
import Percher from "./enemyPercher.js"
import Serpent from "./enemySerpent.js"
import Boss16 from "./enemyBoss16.js"
import Bellcrab from "./enemyBellcrab.js"
import Boss17 from "./enemyBoss17.js"
import Strider from "./enemyStrider.js"
import Boss18 from "./enemyBoss18.js"
import Spool from "./enemySpool.js"
import Boss19 from "./enemyBoss19.js"
import Cinder from "./enemyCinder.js"
import Boss20 from "./enemyBoss20.js"
import Tick from "./enemyTick.js"
import Boss21 from "./enemyBoss21.js"
import Gloam from "./enemyGloam.js"
import Boss22 from "./enemyBoss22.js"
import Clapper from "./enemyClapper.js"
import Boss23 from "./enemyBoss23.js"
import Mirrorling from "./enemyMirrorling.js"
import Boss24 from "./enemyBoss24.js"
import Boss25 from "./enemyBoss25.js"
import Boss26 from "./enemyBoss26.js"
import Boss27 from "./enemyBoss27.js"
import Boss28 from "./enemyBoss28.js"
import Boss29 from "./enemyBoss29.js"
import Boss30 from "./enemyBoss30.js"
import Latch from "./enemyLatch.js"
import Boss31 from "./enemyBoss31.js"
import Boss32 from "./enemyBoss32.js"
import Boss33 from "./enemyBoss33.js"
import Kite from "./enemyKite.js"
import Anvil from "./enemyAnvil.js"
import Metronome from "./enemyMetronome.js"
import Prism from "./enemyPrism.js"
import Urchin from "./enemyUrchin.js"
import Boss34 from "./enemyBoss34.js"
import Boss35 from "./enemyBoss35.js"
import Boss36 from "./enemyBoss36.js"
import Gimbal from "./enemyGimbal.js"
import Plumb from "./enemyPlumb.js"
import Trestle from "./enemyTrestle.js"
import Abacus from "./enemyAbacus.js"
import Boss37 from "./enemyBoss37.js"
import Boss38 from "./enemyBoss38.js"
import Boss39 from "./enemyBoss39.js"
import Pennant from "./enemyPennant.js"
import Sluice from "./enemySluice.js"
import Trowel from "./enemyTrowel.js"
import Kiln from "./enemyKiln.js"
import Boss40 from "./enemyBoss40.js"
import Boss41 from "./enemyBoss41.js"
import Boss42 from "./enemyBoss42.js"
import Bellows from "./enemyBellows.js"
import Quill from "./enemyQuill.js"
import Cistern from "./enemyCistern.js"
import Moth from "./enemyMoth.js"
import Boss43 from "./enemyBoss43.js"
import Boss44 from "./enemyBoss44.js"
import Boss45 from "./enemyBoss45.js"
import Funnel from "./enemyFunnel.js"
import Sickle from "./enemySickle.js"
import Beacon from "./enemyBeacon.js"
import Cart from "./enemyCart.js"
import Checkpoint from "./checkpoint.js"
import Turret from "./enemyTurret.js"
import Charger from "./enemyCharger.js"
import Bomber from "./enemyBomber.js"
import Miniboss from "./enemyMiniboss.js"
import Swarmer from "./enemySwarmer.js";
import Spitter from "./enemySpitter.js";
import Splitter from "./enemySplitter.js";
import Harrier from "./enemyHarrier.js"
import Aegis from "./enemyAegis.js"
import Wisp from "./enemyWisp.js"
import Needler from "./enemyNeedler.js";
import SunMan from "./enemySunman.js";
import Coin, { COIN_BOUNCE } from "./coin.js";
import Booster from "./booster.js";
import DashBuff from "./dashBuff.js";
import { getProperty } from "../myFunctions.js";
import Portal from "./portal.js";
import FinishLine from "./finishLine.js";
import LaserSprite from "../weapons/laserSprite.js";
import CardPickup from "./cardPickup.js";
import Shard from "./shard.js";
import GameManager from "./GameManager.js";
import { BESTIARY_BY_KEY, recordBestiaryKill } from "./bestiary.js";
import { onWavePerkKill } from "./wavePerkRuntime.js";
import { spawnDeathBurst } from "./combatFeel.js";
import { playCombatCue } from "./combatAudio.js";
import {
    PuzzleSwitch, PressurePlate, PuzzleDoor, MovingPlatform,
    PuzzleKey, SpikeTrap, CrumbleFloor,
    EnemySpawner, AmbushTrigger, EncounterZone, CoopModule,
} from "./puzzlePieces.js";

// The 23 physics groups, one table row each: [property, classType,
// group options, collision handler, zap, walls]. Shared by
// setupGroups (creation) and getGroups (collision wiring) — see the
// comment there.
const GROUP_DEFS = [
    ['batGroup', Bat, { allowGravity: false, bounce: .9 }, 'enemyHit', true, true],
    ['sunmanGroup', SunMan, { runChildUpdate: true, allowGravity: false }, 'enemyHit', true, false],
    ['duckGroup', Duck, {}, 'enemyHit', true, true],
    ['bossGroup', Boss, {}, 'enemyHit', true, true],
    ['boss2Group', Boss2, {}, 'enemyHit', true, true],
    ['boss3Group', Boss3, {}, 'enemyHit', true, true],
    // The Architect floats: no gravity and walls=false (no tilemap /
    // walkable collision), so it can't snag on terrain and passes
    // through its own pylons (which live in walkableGroup).
    ['boss4Group', Boss4, { allowGravity: false }, 'enemyHit', true, false],
    // The Choreographer and the Ritualist float the same way (their
    // sliding walls / node ledges live in walkableGroup and they pass
    // through them). The Duelist walks: gravity + tile collision, with
    // a small 56x100 body so it can't wedge.
    ['boss5Group', Boss5, { allowGravity: false }, 'enemyHit', true, false],
    ['boss6Group', Boss6, { allowGravity: false }, 'enemyHit', true, false],
    ['boss7Group', Boss7, {}, 'enemyHit', true, true],
    // The Rememberer floats like the Architect (no gravity/walls).
    ['boss8Group', Boss8, { allowGravity: false }, 'enemyHit', true, false],
    // Yalo bosses 9-13 (Sniper, Flip, Swarm Conductor, Decoy,
    // Reshuffler) all float: no gravity, walls=false, so their own
    // walkableGroup ledges/slabs block players but never the boss.
    ['boss9Group', Boss9, { allowGravity: false }, 'enemyHit', true, false],
    ['boss10Group', Boss10, { allowGravity: false }, 'enemyHit', true, false],
    ['boss11Group', Boss11, { allowGravity: false }, 'enemyHit', true, false],
    ['boss12Group', Boss12, { allowGravity: false }, 'enemyHit', true, false],
    // Decoy troupe bodies (D4c): real child bodies, float like the boss.
    ['boss12bGroup', Boss12Body, { allowGravity: false }, 'enemyHit', true, false],
    ['boss13Group', Boss13, { allowGravity: false }, 'enemyHit', true, false],
    // The Counterweight floats on its chain like bosses 9-13.
    ['boss14Group', Boss14, { allowGravity: false }, 'enemyHit', true, false],
    // Percher: no gravity (perch/dive/return are scripted), walls
    // on so the dive thuds into terrain.
    ['percherGroup', Percher, { allowGravity: false }, 'enemyHit', true, true],
    // Floodwarden floats on its chains like the Counterweight.
    ['boss15Group', Boss15, { allowGravity: false }, 'enemyHit', true, false],
    // Coil Serpent: gravity ground enemy, walls on so the lunge
    // thuds into terrain and lands.
    ['serpentGroup', Serpent, {}, 'enemyHit', true, true],
    // Bellwright floats on its chains like the Floodwarden.
    ['boss16Group', Boss16, { allowGravity: false }, 'enemyHit', true, false],
    // Bellcrab: gravity ground enemy, walls on so it plants on floors.
    ['bellcrabGroup', Bellcrab, {}, 'enemyHit', true, true],
    // Orrery floats on its chain like the Bellwright.
    ['boss17Group', Boss17, { allowGravity: false }, 'enemyHit', true, false],
    // Strider: gravity ground enemy, walls on so it plants on floors.
    ['striderGroup', Strider, {}, 'enemyHit', true, true],
    // Loomweaver floats on its chains like the Orrery.
    ['boss18Group', Boss18, { allowGravity: false }, 'enemyHit', true, false],
    // Spool: gravity ground enemy, walls on so it plants on floors.
    ['spoolGroup', Spool, {}, 'enemyHit', true, true],
    // Glasswright floats on its chains like the Loomweaver.
    ['boss19Group', Boss19, { allowGravity: false }, 'enemyHit', true, false],
    // Cinder: gravity ground enemy, walls on so it plants on floors.
    ['cinderGroup', Cinder, {}, 'enemyHit', true, true],
    // Clockwright floats on its chains like the Glasswright.
    ['boss20Group', Boss20, { allowGravity: false }, 'enemyHit', true, false],
    // Tick: gravity ground enemy, walls on so it plants on floors.
    ['tickGroup', Tick, {}, 'enemyHit', true, true],
    // Lamplighter floats on its chains like the Clockwright.
    ['boss21Group', Boss21, { allowGravity: false }, 'enemyHit', true, false],
    // Gloam: gravity ground enemy, walls on so it plants on floors.
    ['gloamGroup', Gloam, {}, 'enemyHit', true, true],
    // Tollkeeper floats on its chains like the Lamplighter.
    ['boss22Group', Boss22, { allowGravity: false }, 'enemyHit', true, false],
    // Clapper: gravity ground enemy, walls on so it plants on floors.
    ['clapperGroup', Clapper, {}, 'enemyHit', true, true],
    // Mirrorwright floats on its chains like the Tollkeeper.
    ['boss23Group', Boss23, { allowGravity: false }, 'enemyHit', true, false],
    // Mirrorling: gravity ground enemy, walls on so it plants on floors.
    ['mirrorlingGroup', Mirrorling, {}, 'enemyHit', true, true],
    // Gatewright floats on its chains like the Mirrorwright.
    ['boss24Group', Boss24, { allowGravity: false }, 'enemyHit', true, false],
    ['boss25Group', Boss25, { allowGravity: false }, 'enemyHit', true, false],
    ['boss26Group', Boss26, { allowGravity: false }, 'enemyHit', true, false],
    ['boss27Group', Boss27, { allowGravity: false }, 'enemyHit', true, false],
    ['boss28Group', Boss28, { allowGravity: false }, 'enemyHit', true, false],
    ['boss29Group', Boss29, { allowGravity: false }, 'enemyHit', true, false],
    ['boss30Group', Boss30, { allowGravity: false }, 'enemyHit', true, false],
    // Latch: gravity ground enemy, walls on so it plants on floors.
    ['latchGroup', Latch, {}, 'enemyHit', true, true],
    ['boss31Group', Boss31, { allowGravity: false }, 'enemyHit', true, false],
    ['boss32Group', Boss32, { allowGravity: false }, 'enemyHit', true, false],
    ['boss33Group', Boss33, { allowGravity: false }, 'enemyHit', true, false],
    ['kiteGroup', Kite, { allowGravity: false }, 'enemyHit', true, true],
    ['anvilGroup', Anvil, {}, 'enemyHit', true, true],
    ['metronomeGroup', Metronome, {}, 'enemyHit', true, true],
    ['prismGroup', Prism, {}, 'enemyHit', true, true],
    ['urchinGroup', Urchin, {}, 'enemyHit', true, true],
    ['boss34Group', Boss34, { allowGravity: false }, 'enemyHit', true, false],
    ['boss35Group', Boss35, { allowGravity: false }, 'enemyHit', true, false],
    ['boss36Group', Boss36, { allowGravity: false }, 'enemyHit', true, false],
    ['gimbalGroup', Gimbal, { allowGravity: false }, 'enemyHit', true, true],
    ['plumbGroup', Plumb, {}, 'enemyHit', true, true],
    ['trestleGroup', Trestle, {}, 'enemyHit', true, true],
    ['abacusGroup', Abacus, {}, 'enemyHit', true, true],
    ['boss37Group', Boss37, { allowGravity: false }, 'enemyHit', true, false],
    ['boss38Group', Boss38, { allowGravity: false }, 'enemyHit', true, false],
    ['boss39Group', Boss39, { allowGravity: false }, 'enemyHit', true, false],
    ['pennantGroup', Pennant, { allowGravity: false }, 'enemyHit', true, true],
    ['sluiceGroup', Sluice, {}, 'enemyHit', true, true],
    ['trowelGroup', Trowel, {}, 'enemyHit', true, true],
    ['kilnGroup', Kiln, {}, 'enemyHit', true, true],
    ['boss40Group', Boss40, { allowGravity: false }, 'enemyHit', true, false],
    ['boss41Group', Boss41, { allowGravity: false }, 'enemyHit', true, false],
    ['boss42Group', Boss42, { allowGravity: false }, 'enemyHit', true, false],
    ['bellowsGroup', Bellows, { allowGravity: false }, 'enemyHit', true, true],
    ['quillGroup', Quill, { allowGravity: false }, 'enemyHit', true, true],
    ['cisternGroup', Cistern, {}, 'enemyHit', true, true],
    ['mothGroup', Moth, { allowGravity: false }, 'enemyHit', true, true],
    ['boss43Group', Boss43, { allowGravity: false }, 'enemyHit', true, false],
    ['boss44Group', Boss44, { allowGravity: false }, 'enemyHit', true, false],
    ['boss45Group', Boss45, { allowGravity: false }, 'enemyHit', true, false],
    ['funnelGroup', Funnel, { allowGravity: false }, 'enemyHit', true, true],
    ['sickleGroup', Sickle, { allowGravity: false }, 'enemyHit', true, true],
    ['beaconGroup', Beacon, { allowGravity: false }, 'enemyHit', true, true],
    ['cartGroup', Cart, { allowGravity: false }, 'enemyHit', true, true],
    ['turretGroup', Turret, { allowGravity: false, immovable: true }, 'enemyHit', true, true],
    ['chargerGroup', Charger, {}, 'enemyHit', true, true],
    ['bomberGroup', Bomber, { allowGravity: false }, 'enemyHit', true, true],
    ['minibossGroup', Miniboss, { allowGravity: false }, 'enemyHit', true, true],
    ['swarmerGroup', Swarmer, {}, 'enemyHit', true, true],
    ['spitterGroup', Spitter, {}, 'enemyHit', true, true],
    ['splitterGroup', Splitter, {}, 'enemyHit', true, true],
    ['harrierGroup', Harrier, { allowGravity: false }, 'enemyHit', true, true],
    ['aegisGroup', Aegis, {}, 'enemyHit', true, true],
    ['wispGroup', Wisp, { allowGravity: false }, 'enemyHit', true, true],
    ['needlerGroup', Needler, { allowGravity: false, immovable: true }, 'enemyHit', true, true],
    ['bulletGroup', null, { allowGravity: false }, 'bulletHit', false, false],
    ['softBulletGroup', null, { allowGravity: false }, 'bulletHit', false, false],
    ['itemGroup', null, {}, 'itemHit', false, true],
    ['cardGroup', null, {}, 'itemHit', false, true],
    ['staticItemGroup', null, { allowGravity: false, immovable: true }, 'itemHit', false, false],
    ['pvpGroup', null, { allowGravity: false, immovable: true }, 'enemyHit', false, false],
];

// Remote-puppet dispatch table for SpawnManager.spawnRemote: [type,
// spawn method, whether the spawn takes a health argument]. See the
// comment on spawnRemote.
const REMOTE_SPAWNS = [
    ['duck', 'spawnDuck', true],
    ['bat', 'spawnBat', true],
    ['sunman', 'spawnSunMan', true],
    ['turret', 'spawnTurret', true],
    ['charger', 'spawnCharger', true],
    ['bomber', 'spawnBomber', true],
    ['spitter', 'spawnSpitter', true],
    ['splitter', 'spawnSplitter', true],
    ['harrier', 'spawnHarrier', true],
    ['aegis', 'spawnAegis', true],
    ['wisp', 'spawnWisp', true],
    ['needler', 'spawnNeedler', true],
    ['boss', 'spawnBoss', false],
    ['boss2', 'spawnBoss2', false],
    ['boss3', 'spawnBoss3', false],
    ['boss4', 'spawnBoss4', false],
    ['boss5', 'spawnBoss5', false],
    ['boss6', 'spawnBoss6', false],
    ['boss7', 'spawnBoss7', false],
    ['boss8', 'spawnBoss8', false],
    ['boss9', 'spawnBoss9', false],
    ['boss10', 'spawnBoss10', false],
    ['boss11', 'spawnBoss11', false],
    ['boss12', 'spawnBoss12', false],
    ['boss12b', 'spawnBoss12Body', true],
    ['boss13', 'spawnBoss13', false],
    ['boss14', 'spawnBoss14', false],
    ['percher', 'spawnPercher', true],
    ['boss15', 'spawnBoss15', false],
    ['serpent', 'spawnSerpent', true],
    ['boss16', 'spawnBoss16', false],
    ['bellcrab', 'spawnBellcrab', true],
    ['boss17', 'spawnBoss17', false],
    ['strider', 'spawnStrider', true],
    ['boss18', 'spawnBoss18', false],
    ['spool', 'spawnSpool', true],
    ['boss19', 'spawnBoss19', false],
    ['cinder', 'spawnCinder', true],
    ['boss20', 'spawnBoss20', false],
    ['tick', 'spawnTick', true],
    ['boss21', 'spawnBoss21', false],
    ['gloam', 'spawnGloam', true],
    ['boss22', 'spawnBoss22', false],
    ['clapper', 'spawnClapper', true],
    ['boss23', 'spawnBoss23', false],
    ['mirrorling', 'spawnMirrorling', true],
    ['boss24', 'spawnBoss24', false],
    ['boss25', 'spawnBoss25', false],
    ['boss26', 'spawnBoss26', false],
    ['boss27', 'spawnBoss27', false],
    ['boss28', 'spawnBoss28', false],
    ['boss29', 'spawnBoss29', false],
    ['boss30', 'spawnBoss30', false],
    ['latch', 'spawnLatch', true],
    ['boss31', 'spawnBoss31', false],
    ['boss32', 'spawnBoss32', false],
    ['boss33', 'spawnBoss33', false],
    ['kite', 'spawnKite', true],
    ['anvil', 'spawnAnvil', true],
    ['metronome', 'spawnMetronome', true],
    ['prism', 'spawnPrism', true],
    ['urchin', 'spawnUrchin', true],
    ['boss34', 'spawnBoss34', false],
    ['boss35', 'spawnBoss35', false],
    ['boss36', 'spawnBoss36', false],
    ['gimbal', 'spawnGimbal', true],
    ['plumb', 'spawnPlumb', true],
    ['trestle', 'spawnTrestle', true],
    ['abacus', 'spawnAbacus', true],
    ['boss37', 'spawnBoss37', false],
    ['boss38', 'spawnBoss38', false],
    ['boss39', 'spawnBoss39', false],
    ['pennant', 'spawnPennant', true],
    ['sluice', 'spawnSluice', true],
    ['trowel', 'spawnTrowel', true],
    ['kiln', 'spawnKiln', true],
    ['boss40', 'spawnBoss40', false],
    ['boss41', 'spawnBoss41', false],
    ['boss42', 'spawnBoss42', false],
    ['bellows', 'spawnBellows', true],
    ['quill', 'spawnQuill', true],
    ['cistern', 'spawnCistern', true],
    ['moth', 'spawnMoth', true],
    ['boss43', 'spawnBoss43', false],
    ['boss44', 'spawnBoss44', false],
    ['boss45', 'spawnBoss45', false],
    ['funnel', 'spawnFunnel', true],
    ['sickle', 'spawnSickle', true],
    ['beacon', 'spawnBeacon', true],
    ['cart', 'spawnCart', true],
    ['miniboss', 'spawnMiniboss', false],
];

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
        this.hookBestiaryDeath(enemy);
        return enemy;
    }

    // Bestiary + death-burst hook (Pillar 5): die() is the one
    // death choke point every enemy/boss funnels through —
    // solo/host via applyDamage, guests via the puppet die()
    // NetworkManager drives from the host's death broadcast
    // (seen-alive gate), bosses via their own die() overrides
    // (none call super, so a BaseEnemy.die hook would miss
    // them; wrapping the instance method here catches all).
    // Wrapped once per pooled object; _bestiaryCounted (reset
    // in activate) makes it once per LIFE, so a double die()
    // or a pooled reuse can never double-count or skip.
    // Credit policy + editor exclusion: see bestiary.js.
    hookBestiaryDeath(enemy) {
        if (!enemy || enemy._bestiaryDieHooked) return;
        enemy._bestiaryDieHooked = true;
        const origDie = enemy.die;
        enemy.die = function (player) {
            const scene = this.scene;
            const key = this.netType ?? this.name;
            const entry = BESTIARY_BY_KEY[key];
            if (entry && !this._bestiaryCounted) {
                this._bestiaryCounted = true;
                // Wave Draft Pick kill credit (shield-on-kill /
                // siphon): same every-client-present policy as
                // bestiary credit below; inert outside wave runs
                // (scene.wavePerks gate in the runtime).
                onWavePerkKill(scene);
                // Death burst for every client present, editor
                // included (visual only). Colour from the book.
                // Splitter gets the big burst too (Pillar 7): it
                // is the bulky classic and two swarmers pop out
                // of the same point.
                spawnDeathBurst(scene, this.x, this.y,
                    parseInt(entry.color.slice(1), 16),
                    entry.kind === 'boss' || key === 'splitter');
                // Procedural death pop under the burst, and the
                // no-hit chime when a boss dies on a clean fight
                // clock (same took-hit tracking the bestiary
                // badge uses; every client present judges its
                // own player, guests included).
                playCombatCue(scene, 'deathPop',
                    { big: entry.kind === 'boss' });
                if (entry.kind === 'boss'
                    && this._bestiaryFightStartAt != null
                    && !this._bestiaryTookHit) {
                    playCombatCue(scene, 'noHitChime');
                }
                const untrusted = scene?.editorPlaytest
                    && !scene?.bossArena;
                if (!untrusted) {
                    const opts = {};
                    if (entry.kind === 'boss'
                        && this._bestiaryRecordTime !== false
                        && this._bestiaryFightStartAt != null) {
                        opts.ms = performance.now()
                            - this._bestiaryFightStartAt;
                        opts.noHit = !this._bestiaryTookHit;
                    }
                    if (recordBestiaryKill(GameManager.flags, key, opts)) {
                        GameManager.save();
                    }
                }
            }
            return origDie.call(this, player);
        };
    }

    // Spawn (or re-activate from the pool) a remote puppet for a host
    // state entry whose netId has no live local enemy. Routes through
    // the normal spawn functions with isRemote=true, so pooled reuse,
    // hitboxes and init all behave — only the AI stays off (see
    // BaseEnemy.setRemote / the per-class preUpdate gates). The host's
    // netId is threaded through as `id` so the puppet registers under
    // exactly the id the host broadcasts.
    // Remote-puppet dispatch, one table row each: [type, spawn
    // method, whether the spawn takes a health argument]. The three
    // bosses don't take health (their HP comes from the Tiled object
    // / class max), so they pass isRemote in that slot instead. The
    // swarmer is special — one tilemap object is THREE enemies (see
    // below) — and stays a hand-written case.
    spawnRemote(type, x, y, hp, netId = null) {
        if (type === 'swarmer') {
            // Swarmers are one tilemap object for THREE enemies: a pack
            // spawn centered on a member's current position would give
            // the siblings wrong ids. Spawn one member, under the
            // entry's exact netId, per host entry instead.
            return this.spawnSwarmerMember(netId, x, y, hp);
        }
        const row = REMOTE_SPAWNS.find(([t]) => t === type);
        if (!row) return null;
        const [, method, takesHealth] = row;
        return takesHealth
            ? this[method](x, y, null, hp, true, netId)
            : this[method](x, y, null, true, netId);
    }

    // Host-side wired spawn (Editor Studio spawner/encounter):
    // like spawnRemote but a REAL local enemy (isRemote=false)
    // under a caller-chosen unique netId, so the host broadcast
    // puppets it on guests. Type must be a REMOTE_SPAWNS row (or
    // 'swarmer', whose pack spawn registers each member).
    spawnWired(type, x, y, netId) {
        if (type === 'swarmer') {
            return this._spawnPooledEnemy(
                this.swarmerGroup, Swarmer, 'swarmer', x, y, 3, false, netId);
        }
        const row = REMOTE_SPAWNS.find(([t]) => t === type);
        if (!row) return null;
        const [, method, takesHealth] = row;
        return takesHealth
            ? this[method](x, y, null, undefined, false, netId)
            : this[method](x, y, null, false, netId);
    }

    // One swarmer pack member, for the remote path only (see
    // spawnRemote): the local tilemap path still uses spawnSwarmer's
    // pack of three.
    spawnSwarmerMember(netId, x, y, hp = 3) {
        return this._spawnPooledEnemy(this.swarmerGroup, Swarmer, 'swarmer', x, y, hp, true, netId);
    }

    // The 23 physics groups, one table row each: [property, classType,
    // group options, collision handler, zap, walls]. setupGroups and
    // getGroups both read this table — one list, so the two can never
    // drift apart. Same groups, same options, same creation order as
    // the old setupGroups table; getGroups returns the same 23 rows
    // (miniboss now sits after bomber, matching setupGroups — the
    // registration order of independent colliders/overlaps has no
    // gameplay effect). Groups without a class (bullets, items,
    // cards, statics, pvp) pass no classType, exactly as before.
    setupGroups(scene) {
        for (const [prop, Cls, opts] of GROUP_DEFS) {
            this[prop] = this.scene.physics.add.group({
                ...(Cls ? { classType: Cls } : {}),
                ...opts,
            });
        }
        this.pvpGroup.name = 'pvpGroup';

        scene.physics.add.collider(this.sunmanGroup, this.sunmanGroup);
    }

    getGroups() {
        return GROUP_DEFS.map(([prop, , , handler, zap, walls]) => ({
            group: this[prop], handler, zap, walls,
        }));
    }

    // Pooled single-enemy spawn, shared by the turret-family classes
    // (turret, charger, bomber, spitter, splitter, harrier) and the
    // swarmer: reuse an inactive pool member when one is available, else
    // create fresh. Either way the enemy is activate()d + init()ed and
    // registered under its netId. The fresh path must activate too — the
    // constructor can't scale the hitbox before Group.add creates the
    // body, so without this a fresh spawn kept its unscaled hitbox and
    // skipped its opening pause (see the Day-53-batch fix in spawnTurret).
    // The homing family (bat/sunman, via the homing flag) shares this
    // shape with two differences, both preserved here: isRemote is set
    // BEFORE init() (init() only starts the homing timer for local
    // enemies), and a fresh member is NOT activate()d — the old homing
    // path never did (their constructors set position/health and init()
    // scales the hitbox). setRemote is deliberately NOT called here for
    // the rest: registerNetEnemy runs the transition after init() (see
    // its comment).
    _spawnPooledEnemy(group, Cls, type, x, y, health, isRemote = false, id = null, homing = false) {
        let enemy = group.getFirst(false);
        if (enemy && enemy.activate(x, y, health)) {
            if (homing) enemy.setRemote(isRemote);
            enemy.init();
        } else {
            // Create new if no usable pooled enemy
            enemy = new Cls(this.scene, x, y, health);
            group.add(enemy);
            if (!homing) enemy.activate(x, y, health);
            if (homing) enemy.setRemote(isRemote);
            enemy.init();
        }
        return this.registerNetEnemy(enemy, type, x, y, isRemote, id);
    }

    // Boss spawns share one shape too: health from the Tiled object (or
    // the class max), rematch from the bounty flag, pooled via group.get
    // (which creates a member when the pool is empty), then
    // registerNetEnemy. The create() fallback only runs when activate()
    // refuses the pooled member. Rematch: after the first kill the
    // bounty flag is set, so any later spawn (level re-entry, or the
    // arena re-entry trigger armed in die()) is hard mode — faster
    // volleys, faster bullets.
    _spawnBoss(group, type, x, y, obj, maxHealth, rewardFlag, isRemote = false, id = null) {
        const props = getProperty(obj);
        const health = props?.health ?? maxHealth;
        // Boss Arena always normal mode (comparable practice/rush
        // times); campaign spawns go rematch-hard after first kill.
        const rematch = this.scene.bossArena
            ? false : !!GameManager.flags[rewardFlag];
        let boss = group.get(x, y);
        if (boss) {
            if (!boss.activate(x, y, health, rematch)) {
                boss = group.create();
                boss.activate(x, y, health, rematch);
            }
        }
        return this.registerNetEnemy(boss, type, x, y, isRemote, id);
    }

    // Bat/sunman pass homing=true: isRemote is set before init() and
    // a fresh member skips activate() — see _spawnPooledEnemy.
    spawnBat(x, y, obj, health, isRemote = false, id = null) {
        return this._spawnPooledEnemy(this.batGroup, Bat, 'bat', x, y, health, isRemote, id, true);
    }

    spawnSunMan(x, y, obj, health = 3, isRemote = false, id = null) {
        return this._spawnPooledEnemy(this.sunmanGroup, SunMan, 'sunman', x, y, health, isRemote, id, true);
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
        return this._spawnBoss(this.bossGroup, 'boss', x, y, obj, Boss.MAX_HEALTH, 'bossRewardPaid', isRemote, id);
    }

    // World 1 boss: the Iron Warden (Boss2 class, 3 distinct phases —
    // sweep rows / burst+ring / pinwheel+slam). A per-run set piece
    // guarding the World 1 arena — unlike regular ducks it does not
    // respawn.
    spawnBoss2(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss2Group, 'boss2', x, y, obj, Boss2.MAX_HEALTH, 'boss2RewardPaid', isRemote, id);
    }

    // World 3 boss: the Sentinel (Boss3 class, 2 phases — skyfall rain
    // / slam leap). A per-run set piece guarding the tall vertical
    // arena at the top of the tower — unlike regular ducks it does not
    // respawn.
    spawnBoss3(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss3Group, 'boss3', x, y, obj, Boss3.MAX_HEALTH, 'boss3RewardPaid', isRemote, id);
    }

    // The Architect (Boss4 class, 3 phases — pylons it phases through
    // but the player can climb, ground surge, phase dive). Editor /
    // community-map boss; a per-run set piece like the others.
    spawnBoss4(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss4Group, 'boss4', x, y, obj, Boss4.MAX_HEALTH, 'boss4RewardPaid', isRemote, id);
    }

    // The Choreographer (Boss5 — sliding hurdle/gate walls it phases
    // through, spike strips at the arena edges, exposed after each
    // pattern). Editor / community-map boss.
    spawnBoss5(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss5Group, 'boss5', x, y, obj, Boss5.MAX_HEALTH, 'boss5RewardPaid', isRemote, id);
    }

    // The Ritualist (Boss6 — shielded until four nodes are tripped in
    // order; floor shockwaves between trips). Editor / community boss.
    spawnBoss6(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss6Group, 'boss6', x, y, obj, Boss6.MAX_HEALTH, 'boss6RewardPaid', isRemote, id);
    }

    // The Duelist (Boss7 — telegraphed melee strings, punish window
    // only after a full string). Editor / community-map boss.
    spawnBoss7(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss7Group, 'boss7', x, y, obj, Boss7.MAX_HEALTH, 'boss7RewardPaid', isRemote, id);
    }

    // The Rememberer (Boss8 — echo orbs burst where the player stood
    // seconds ago; descends shield-down to punish). Editor/community.
    spawnBoss8(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss8Group, 'boss8', x, y, obj, Boss8.MAX_HEALTH, 'boss8RewardPaid', isRemote, id);
    }

    // The Sniper (laser-curtain waves, pops out on the reset beat). Editor/community.
    spawnBoss9(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss9Group, 'boss9', x, y, obj, Boss9.MAX_HEALTH, 'boss9RewardPaid', isRemote, id);
    }

    // The Flip (mirrors its ledges + lava line top-to-bottom). Editor/community.
    spawnBoss10(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss10Group, 'boss10', x, y, obj, Boss10.MAX_HEALTH, 'boss10RewardPaid', isRemote, id);
    }

    // The Swarm Conductor (summons real mobs; shielded while they live). Editor/community.
    spawnBoss11(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss11Group, 'boss11', x, y, obj, Boss11.MAX_HEALTH, 'boss11RewardPaid', isRemote, id);
    }

    // The Decoy (troupe of real bodies, one shared HP pool). Editor/community.
    spawnBoss12(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss12Group, 'boss12', x, y, obj, Boss12.MAX_HEALTH, 'boss12RewardPaid', isRemote, id);
    }

    // One Decoy troupe body (D4c). Pooled like a regular enemy; health
    // mirrors the shared pool for the wire, damage forwards to the
    // controller. Reuses a live body already registered under the id
    // (host failover: puppet bodies wake and the new host re-scatters).
    spawnBoss12Body(x, y, obj, health = Boss12.MAX_HEALTH, isRemote = false, id = null) {
        const existing = id ? this.netEnemies.get(id) : null;
        if (existing && existing.active && !existing.dead) {
            existing.activate(x, y, health);
            return this.registerNetEnemy(existing, 'boss12b', x, y, isRemote, id);
        }
        return this._spawnPooledEnemy(this.boss12bGroup, Boss12Body, 'boss12b', x, y, health, isRemote, id);
    }

    // Host-side boss summon (D4b): one real mob under a stable netId so
    // the host broadcast carries it and non-hosts puppet it. Local spawn
    // (isRemote=false) — only the host ever calls this.
    spawnSummoned(type, x, y, health, netId) {
        const table = {
            swarmer: [this.swarmerGroup, Swarmer],
            spitter: [this.spitterGroup, Spitter],
            needler: [this.needlerGroup, Needler],
        };
        const row = table[type];
        if (!row) return null;
        return this._spawnPooledEnemy(row[0], row[1], type, x, y, health, false, netId);
    }

    // The Reshuffler (rebuilds the route, seals the old entry). Editor/community.
    spawnBoss13(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss13Group, 'boss13', x, y, obj, Boss13.MAX_HEALTH, 'boss13RewardPaid', isRemote, id);
    }

    // The Counterweight (World 6 vertical arena: swing bands + drop).
    spawnBoss14(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss14Group, 'boss14', x, y, obj, Boss14.MAX_HEALTH, 'boss14RewardPaid', isRemote, id);
    }

    // The Floodwarden (World 7 vertical arena: tide lines + core window).
    spawnBoss15(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss15Group, 'boss15', x, y, obj, Boss15.MAX_HEALTH, 'boss15RewardPaid', isRemote, id);
    }

    // The Bellwright (World 8 wide hall: resonance columns + core window).
    spawnBoss16(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss16Group, 'boss16', x, y, obj, Boss16.MAX_HEALTH, 'boss16RewardPaid', isRemote, id);
    }

    // The Orrery (World 9 high gallery: orbiting moons + eclipse window).
    spawnBoss17(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss17Group, 'boss17', x, y, obj, Boss17.MAX_HEALTH, 'boss17RewardPaid', isRemote, id);
    }

    // The Loomweaver (World 10 braid end: snapping warp threads + shuttle window).
    spawnBoss18(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss18Group, 'boss18', x, y, obj, Boss18.MAX_HEALTH, 'boss18RewardPaid', isRemote, id);
    }

    // The Glasswright (Boss Arena/editor: ring bands + kiln window, no relic).
    spawnBoss19(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss19Group, 'boss19', x, y, obj, Boss19.MAX_HEALTH, 'boss19RewardPaid', isRemote, id);
    }

    // The Clockwright (Boss Arena/editor: sweeping hand + wound-down window, no relic).
    spawnBoss20(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss20Group, 'boss20', x, y, obj, Boss20.MAX_HEALTH, 'boss20RewardPaid', isRemote, id);
    }

    // The Lamplighter (Boss Arena/editor: safe light pool + lens window, no relic).
    spawnBoss21(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss21Group, 'boss21', x, y, obj, Boss21.MAX_HEALTH, 'boss21RewardPaid', isRemote, id);
    }

    // The Tollkeeper (Boss Arena/editor: gapped arc bands + bell window, no relic).
    spawnBoss22(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss22Group, 'boss22', x, y, obj, Boss22.MAX_HEALTH, 'boss22RewardPaid', isRemote, id);
    }

    // The Mirrorwright (Boss Arena/editor: slash + mirrored echo + mirror window, no relic).
    spawnBoss23(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss23Group, 'boss23', x, y, obj, Boss23.MAX_HEALTH, 'boss23RewardPaid', isRemote, id);
    }

    // The Gatewright (Boss Arena/editor: gapped gate bands + raised-gate window, no relic).
    spawnBoss24(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss24Group, 'boss24', x, y, obj, Boss24.MAX_HEALTH, 'boss24RewardPaid', isRemote, id);
    }
    spawnBoss25(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss25Group, 'boss25', x, y, obj, Boss25.MAX_HEALTH, 'boss25RewardPaid', isRemote, id);
    }
    spawnBoss26(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss26Group, 'boss26', x, y, obj, Boss26.MAX_HEALTH, 'boss26RewardPaid', isRemote, id);
    }
    spawnBoss27(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss27Group, 'boss27', x, y, obj, Boss27.MAX_HEALTH, 'boss27RewardPaid', isRemote, id);
    }
    spawnBoss28(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss28Group, 'boss28', x, y, obj, Boss28.MAX_HEALTH, 'boss28RewardPaid', isRemote, id);
    }
    spawnBoss29(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss29Group, 'boss29', x, y, obj, Boss29.MAX_HEALTH, 'boss29RewardPaid', isRemote, id);
    }
    spawnBoss30(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss30Group, 'boss30', x, y, obj, Boss30.MAX_HEALTH, 'boss30RewardPaid', isRemote, id);
    }
    // The Cartographer (Boss Arena/editor: safe meridian column, no relic).
    spawnBoss31(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss31Group, 'boss31', x, y, obj, Boss31.MAX_HEALTH, 'boss31RewardPaid', isRemote, id);
    }
    // The Archivist (Boss Arena/editor: shelf-height bands, no relic).
    spawnBoss32(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss32Group, 'boss32', x, y, obj, Boss32.MAX_HEALTH, 'boss32RewardPaid', isRemote, id);
    }
    // The Prismarch (Boss Arena/editor: diamond blast zones, no relic).
    spawnBoss33(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss33Group, 'boss33', x, y, obj, Boss33.MAX_HEALTH, 'boss33RewardPaid', isRemote, id);
    }
    // The Harrow (Boss Arena/editor: diagonal furrows, no relic).
    spawnBoss34(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss34Group, 'boss34', x, y, obj, Boss34.MAX_HEALTH, 'boss34RewardPaid', isRemote, id);
    }
    // The Sievewright (Boss Arena/editor: lattice mesh, no relic).
    spawnBoss35(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss35Group, 'boss35', x, y, obj, Boss35.MAX_HEALTH, 'boss35RewardPaid', isRemote, id);
    }
    // The Anchorwright (Boss Arena/editor: anchor discs, no relic).
    spawnBoss36(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss36Group, 'boss36', x, y, obj, Boss36.MAX_HEALTH, 'boss36RewardPaid', isRemote, id);
    }
    // The Turnstile (Boss Arena/editor: safe cross lane, no relic).
    spawnBoss37(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss37Group, 'boss37', x, y, obj, Boss37.MAX_HEALTH, 'boss37RewardPaid', isRemote, id);
    }
    // The Combwright (Boss Arena/editor: long/short teeth, no relic).
    spawnBoss38(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss38Group, 'boss38', x, y, obj, Boss38.MAX_HEALTH, 'boss38RewardPaid', isRemote, id);
    }
    // The Aureole (Boss Arena/editor: halo ring, no relic).
    spawnBoss39(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss39Group, 'boss39', x, y, obj, Boss39.MAX_HEALTH, 'boss39RewardPaid', isRemote, id);
    }
    spawnBoss40(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss40Group, 'boss40', x, y, obj, Boss40.MAX_HEALTH, 'boss40RewardPaid', isRemote, id);
    }
    spawnBoss41(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss41Group, 'boss41', x, y, obj, Boss41.MAX_HEALTH, 'boss41RewardPaid', isRemote, id);
    }
    spawnBoss42(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss42Group, 'boss42', x, y, obj, Boss42.MAX_HEALTH, 'boss42RewardPaid', isRemote, id);
    }

    // World 1 mini-boss: the Bombardier (Miniboss class, 2 phases —
    // bomb spreads, then aimed fans). A per-run set piece guarding the
    // antechamber before the Iron Warden — unlike regular bombers it does
    // not respawn.
    spawnMiniboss(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.minibossGroup, 'miniboss', x, y, obj, Miniboss.MAX_HEALTH, 'minibossRewardPaid', isRemote, id);
    }

    // World 1 checkpoint marker: records a per-run respawn point
    // (Checkpoint class). Static markers — recreated on every scene
    // create, no pooling.
    spawnCheckpoint(x, y, obj) {
        const props = getProperty(obj);
        new Checkpoint(this.scene, x, y, props?.index ?? 0);
    }

    // Coins and dash buffs come back 45s after pickup, so a level's
    // pickups are never permanently gone. The respawned pickup
    // re-registers its own listener, so the cycle repeats.
    _respawnPickupAfter(thing, respawn) {
        thing.once('pickup', () => {
            this.scene.time.delayedCall(45000, respawn);
        });
    }

    spawnCoin(x, y, obj) {
        const coin = new Coin(this.scene, x, y);
        const props = getProperty(obj);

        this.itemGroup.add(coin);
        coin.setMaxVelocity(800, 800);
        coin.setBounce(COIN_BOUNCE);
        coin.setScale(.2);
        // Spin slow enough to read as rotation, not strobe (was
        // 400-1000ms/rev on an oval egg). Coin owns the tween so
        // settle can stop it and a hit can recreate it at the
        // same speed (restart() on the removed tween is dead —
        // see coin.js startSpin).
        coin.startSpin(Phaser.Math.Between(1400, 2200));
        if (props?.float) {
            coin.body.allowGravity = false;
        }

        this._respawnPickupAfter(coin, () => this.spawnCoin(x, y, obj));

        return coin;
    }

    // Flowline shard pickup. Already-found shards never re-spawn — the
    // id check against GameManager.collectedItems keeps them found
    // across runs (the save system persists that array).
    spawnShard(x, y, obj) {
        const props = getProperty(obj);
        const id = props?.id ?? `flow-${Math.round(x)}-${Math.round(y)}`;
        // Editor play-test: shards always spawn (collecting one there
        // never records it — see shard.js), so a real w3-xx id in an
        // imported map can't hide or mark the real shard.
        if (!this.scene.editorPlaytest
            && GameManager.collectedItems.includes(id)) return null;
        const shard = new Shard(this.scene, x, y, obj);
        // Static group (no tile collision), like the dash buff: the
        // hover tween owns the shard's y, and a tile collider fighting
        // the tween is the two-places glitch class. Player/weapon
        // overlap wiring covers every spawn group either way.
        this.staticItemGroup.add(shard);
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

    // Pooled-enemy spawn with the health override from the Tiled
    // object: the six pooled wrappers (turret, charger, bomber,
    // spitter, splitter, harrier) all read props?.health ?? health
    // the same way. The swarmer pack and the single-split spawn pass
    // their health straight to _spawnPooledEnemy, so they stay direct.
    _spawnPooledFromProps(group, Cls, type, x, y, obj, health, isRemote = false, id = null) {
        const props = getProperty(obj);
        return this._spawnPooledEnemy(group, Cls, type, x, y, props?.health ?? health, isRemote, id);
    }

    // Flowline ranged turret: stationary emplacement that fires aimed
    // fireballs on a timer (Turret class). Pooled like the bat. Replaces the
    // old ad-hoc spawnTurret, which was never called from any tilemap.
    spawnTurret(x, y, obj, health = 25, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.turretGroup, Turret, 'turret', x, y, obj, health, isRemote, id);
    }

    // Flowline shielded charger: armored duck that dashes at the player
    // (Charger class). Pooled like the bat.
    spawnCharger(x, y, obj, health = 30, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.chargerGroup, Charger, 'charger', x, y, obj, health, isRemote, id);
    }

    // World 1 flying bomber: hovers above the fight and drops explosives
    // straight down (Bomber class). Pooled like the turret/charger.
    spawnBomber(x, y, obj, health = 15, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.bomberGroup, Bomber, 'bomber', x, y, obj, health, isRemote, id);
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
        return this._spawnPooledFromProps(this.spitterGroup, Spitter, 'spitter', x, y, obj, health, isRemote, id);
    }

    // World 2 bulky splitter: slow emerald duck that splits into two
    // swarmers on death (Splitter class). Pooled like the turret/charger.
    spawnSplitter(x, y, obj, health = 40, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.splitterGroup, Splitter, 'splitter', x, y, obj, health, isRemote, id);
    }

    // World 2 diving harrier: cyan bat that hovers out of melee reach
    // and dives at the player (Harrier class). Pooled like the bomber.
    spawnHarrier(x, y, obj, health = 14, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.harrierGroup, Harrier, 'harrier', x, y, obj, health, isRemote, id);
    }

    // World 3 shield-bearer: purple bat with a frontal shield that never
    // drops, turning slowly (Aegis class). Pooled like the splitter.
    spawnAegis(x, y, obj, health = 20, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.aegisGroup, Aegis, 'aegis', x, y, obj, health, isRemote, id);
    }

    // World 3 ghost: cyan bat that drifts intangible, then goes solid and
    // takes double damage (Wisp class). Pooled like the harrier.
    spawnWisp(x, y, obj, health = 10, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.wispGroup, Wisp, 'wisp', x, y, obj, health, isRemote, id);
    }

    // World 3 sniper: orange bat on a ledge the player can never stand
    // on, firing fast aimed needles (Needler class). Pooled like the turret.
    spawnNeedler(x, y, obj, health = 8, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.needlerGroup, Needler, 'needler', x, y, obj, health, isRemote, id);
    }

    // World 6 gargoyle: statue on a ledge, telegraphed dive, slow
    // climb back (Percher class). Pooled like the harrier.
    spawnPercher(x, y, obj, health = 16, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.percherGroup, Percher, 'percher', x, y, obj, health, isRemote, id);
    }

    // World 7 hooded serpent: rears, telegraphed arc lunge, coil
    // recoil (Serpent class). Pooled like the percher.
    spawnSerpent(x, y, obj, health = 20, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.serpentGroup, Serpent, 'serpent', x, y, obj, health, isRemote, id);
    }

    // World 8 bell-shelled crab: raised-claw windup, floor
    // shockwaves both ways, recoil punish window (Bellcrab class).
    spawnBellcrab(x, y, obj, health = 24, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.bellcrabGroup, Bellcrab, 'bellcrab', x, y, obj, health, isRemote, id);
    }

    // World 9 tripod star-globe: marked column, falling star
    // shard, recoil punish window (Strider class).
    spawnStrider(x, y, obj, health = 26, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.striderGroup, Strider, 'strider', x, y, obj, health, isRemote, id);
    }

    // World 10 thread spool: dashed thread line, snap, recoil
    // punish window (Spool class).
    spawnSpool(x, y, obj, health = 24, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.spoolGroup, Spool, 'spool', x, y, obj, health, isRemote, id);
    }

    // Glasswright signature enemy: dashed ring, ignite, recoil
    // punish window (Cinder class).
    spawnCinder(x, y, obj, health = 22, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.cinderGroup, Cinder, 'cinder', x, y, obj, health, isRemote, id);
    }

    // Clockwright signature enemy: dashed wedge, snap, recoil
    // punish window (Tick class).
    spawnTick(x, y, obj, health = 24, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.tickGroup, Tick, 'tick', x, y, obj, health, isRemote, id);
    }

    // Lamplighter signature enemy: dashed shadow lane, snap,
    // recoil punish window (Gloam class).
    spawnGloam(x, y, obj, health = 20, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.gloamGroup, Gloam, 'gloam', x, y, obj, health, isRemote, id);
    }

    // Tollkeeper signature enemy: dashed arc band, snap, recoil
    // punish window (Clapper class).
    spawnClapper(x, y, obj, health = 24, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.clapperGroup, Clapper, 'clapper', x, y, obj, health, isRemote, id);
    }

    // Mirrorwright signature enemy: dashed column + mirrored
    // echo column, recoil punish window (Mirrorling class).
    spawnMirrorling(x, y, obj, health = 22, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.mirrorlingGroup, Mirrorling, 'mirrorling', x, y, obj, health, isRemote, id);
    }

    // Gatewright signature enemy: dashed head-height bar, snap,
    // recoil punish window (Latch class).
    spawnLatch(x, y, obj, health = 24, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.latchGroup, Latch, 'latch', x, y, obj, health, isRemote, id);
    }
    spawnKite(x, y, obj, health = 20, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.kiteGroup, Kite, 'kite', x, y, obj, health, isRemote, id);
    }
    spawnAnvil(x, y, obj, health = 36, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.anvilGroup, Anvil, 'anvil', x, y, obj, health, isRemote, id);
    }
    spawnMetronome(x, y, obj, health = 24, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.metronomeGroup, Metronome, 'metronome', x, y, obj, health, isRemote, id);
    }
    spawnPrism(x, y, obj, health = 22, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.prismGroup, Prism, 'prism', x, y, obj, health, isRemote, id);
    }
    spawnUrchin(x, y, obj, health = 28, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.urchinGroup, Urchin, 'urchin', x, y, obj, health, isRemote, id);
    }
    spawnGimbal(x, y, obj, health = 22, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.gimbalGroup, Gimbal, 'gimbal', x, y, obj, health, isRemote, id);
    }
    spawnPlumb(x, y, obj, health = 24, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.plumbGroup, Plumb, 'plumb', x, y, obj, health, isRemote, id);
    }
    spawnTrestle(x, y, obj, health = 34, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.trestleGroup, Trestle, 'trestle', x, y, obj, health, isRemote, id);
    }
    spawnAbacus(x, y, obj, health = 26, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.abacusGroup, Abacus, 'abacus', x, y, obj, health, isRemote, id);
    }
    spawnPennant(x, y, obj, health = 20, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.pennantGroup, Pennant, 'pennant', x, y, obj, health, isRemote, id);
    }
    spawnSluice(x, y, obj, health = 26, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.sluiceGroup, Sluice, 'sluice', x, y, obj, health, isRemote, id);
    }
    spawnTrowel(x, y, obj, health = 24, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.trowelGroup, Trowel, 'trowel', x, y, obj, health, isRemote, id);
    }
    spawnKiln(x, y, obj, health = 38, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.kilnGroup, Kiln, 'kiln', x, y, obj, health, isRemote, id);
    }
    spawnBellows(x, y, obj, health = 22, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.bellowsGroup, Bellows, 'bellows', x, y, obj, health, isRemote, id);
    }
    spawnQuill(x, y, obj, health = 18, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.quillGroup, Quill, 'quill', x, y, obj, health, isRemote, id);
    }
    spawnCistern(x, y, obj, health = 40, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.cisternGroup, Cistern, 'cistern', x, y, obj, health, isRemote, id);
    }
    spawnMoth(x, y, obj, health = 20, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.mothGroup, Moth, 'moth', x, y, obj, health, isRemote, id);
    }
    spawnBoss43(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss43Group, 'boss43', x, y, obj, Boss43.MAX_HEALTH, 'boss43RewardPaid', isRemote, id);
    }
    spawnBoss44(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss44Group, 'boss44', x, y, obj, Boss44.MAX_HEALTH, 'boss44RewardPaid', isRemote, id);
    }
    spawnBoss45(x, y, obj, isRemote = false, id = null) {
        return this._spawnBoss(this.boss45Group, 'boss45', x, y, obj, Boss45.MAX_HEALTH, 'boss45RewardPaid', isRemote, id);
    }
    spawnFunnel(x, y, obj, health = 20, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.funnelGroup, Funnel, 'funnel', x, y, obj, health, isRemote, id);
    }
    spawnSickle(x, y, obj, health = 24, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.sickleGroup, Sickle, 'sickle', x, y, obj, health, isRemote, id);
    }
    spawnBeacon(x, y, obj, health = 26, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.beaconGroup, Beacon, 'beacon', x, y, obj, health, isRemote, id);
    }
    spawnCart(x, y, obj, health = 40, isRemote = false, id = null) {
        return this._spawnPooledFromProps(this.cartGroup, Cart, 'cart', x, y, obj, health, isRemote, id);
    }

    // One swarmer, for the splitter's death split (see Splitter.die):
    // the pack spawn makes three, the split needs exactly one per side.
    // Local (host) spawn — the remote path has spawnSwarmerMember.
    spawnSwarmerSingle(x, y, health = 3) {
        return this._spawnPooledEnemy(this.swarmerGroup, Swarmer, 'swarmer', x, y, health, false);
    }

    // Static (non-physics) item spawn: construct the thing and add it
    // to the static item group. The booster, portal, finish line, and
    // dash buff all share this shape — only the class differs.
    _spawnStatic(Cls, x, y, obj) {
        const thing = new Cls(this.scene, x, y, obj);
        this.staticItemGroup.add(thing);
        return thing;
    }

    spawnBooster(x, y, obj) {
        this._spawnStatic(Booster, x, y, obj);
    }

    // Dash buff: a static item like the booster (see _spawnStatic),
    // plus the 45s pickup respawn. DashBuff's constructor takes
    // (scene, x, y) and ignores the obj _spawnStatic passes.
    spawnDashBuff(x, y, obj) {
        const dashBuff = this._spawnStatic(DashBuff, x, y, obj);

        this._respawnPickupAfter(dashBuff, () => this.spawnDashBuff(x, y, obj));
    }

    spawnPortal(x, y, obj) {
        this._spawnStatic(Portal, x, y, obj);
    }

    spawnFinishLine(x, y, obj) {
        this._spawnStatic(FinishLine, x, y, obj);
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
            delay: 5000, // check every 5 seconds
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

    // The laser self-registers — LaserSprite's constructor calls
    // scene.add.existing — so there is no local to keep.
    spawnLaser(x, y, obj) {
        new LaserSprite(this.scene, x, y, this.player, obj);
    }

    // scene.add.text already adds the text to the display list, so
    // there is no local to keep.
    spawnText(x, y, obj) {
        this.scene.add.text(x, y, obj.text?.text ?? '', {
            fontStyle: 'bold',
            fontSize: '20px',
            color: '#FFFFFF',
        }).setScrollFactor(1);
    }

    // Interaction pieces (puzzlePieces.js): signal-linked switches,
    // plates, doors, moving platforms, keys, spikes. Self-registering
    // like the laser; property schema lives in puzzlePieces.js.
    spawnSwitch(x, y, obj) { new PuzzleSwitch(this.scene, x, y, obj); }
    spawnPressurePlate(x, y, obj) { new PressurePlate(this.scene, x, y, obj); }
    spawnDoor(x, y, obj) { new PuzzleDoor(this.scene, x, y, obj); }
    spawnMovingPlatform(x, y, obj) { new MovingPlatform(this.scene, x, y, obj); }
    spawnKey(x, y, obj) { new PuzzleKey(this.scene, x, y, obj); }
    spawnSpikes(x, y, obj) { new SpikeTrap(this.scene, x, y, obj); }
    spawnCrumbleFloor(x, y, obj) { new CrumbleFloor(this.scene, x, y, obj); }
    // Editor Studio pieces (puzzlePieces.js).
    spawnSpawner(x, y, obj) { new EnemySpawner(this.scene, x, y, obj); }
    spawnAmbushTrigger(x, y, obj) { new AmbushTrigger(this.scene, x, y, obj); }
    spawnEncounterZone(x, y, obj) { new EncounterZone(this.scene, x, y, obj); }
    // Encounter module (Milestone B): co-op/boss module anchored
    // to its rect; schema + rules in puzzlePieces.js.
    spawnCoopModule(x, y, obj) { new CoopModule(this.scene, x, y, obj); }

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