import { changeCollision, chooseDudeAnim } from "../myFunctions.js";
import AuraSprite from "../weapons/auraSprite.js";
import ShurikanProjectile from "../weapons/shurikanProjectile.js";
import ChakramProjectile from "../weapons/chakramProjectile.js";
import CoilProjectile from "../weapons/coilProjectile.js";
import ScatterProjectile from "../weapons/scatterProjectile.js";
import { drawArcLine } from "../weapons/voltaicAnchor.js";
import MortarShell, { spawnShockwaveRing, MORTAR }
  from "../weapons/mortarShell.js";
import { ensureWeaponTextures } from "../weapons/weaponTextures.js";
import ZapSprite from "../weapons/zapSprite.js";
import ChatBubble from "./chatBubble.js";
import { getRank } from "./RankSystem.js";

export default class GhostPlayer extends Phaser.GameObjects.Container {
  constructor(scene, id, data = {
    location: { x: 0, y: 0 },
    name: { text: 'Hunter', color: '#ffffff' },
    power: { money: 0, auraLevel: 1 },
  }) {
    super(scene, data.location.x, data.location.y);

    const { location, name, power, stats } = data;
    this.id = id;
    this.myData = data;
    this.money = power.money;
    this.auraLevel = power.auraLevel;
    this.nameText = name.text;
    this.nameColor = name.color;
    this.healthMax = stats.healthMax;
    this.health = stats.health;

    this.prevPos = new Phaser.Math.Vector2(location.x, location.y);
    this.targetPos = new Phaser.Math.Vector2(location.x, location.y);
    this.lerpTimer = 0;
    this.lerpDuration = 15;

    // Add the container itself to the scene's display list
    scene.add.existing(this);

    if (scene.spawnManager.pvpGroup) {
      scene.spawnManager.pvpGroup.add(this);
    }

    changeCollision(this, 40, 90, 0, 0);

    // B6: downed ghosts are F-hold interactables (revive). Only
    // interactable while downed; registered once here, removed in
    // destroy(). Scene may not have interactGroup yet on very
    // early construction — guarded.
    this.isDowned = false;
    this.isInteractable = false;
    this.allowHold = true;
    if (Array.isArray(scene.interactGroup)) scene.interactGroup.push(this);

    this.setDepth(8);

    this.createVisuals();
  }

  preUpdate(time, delta) {
    this.lerpPosition(delta);
    if (this.isDowned) this._drawDownedRing();
  }

  // Bleed-out ring + revive progress, drawn above the body. The
  // bleed fraction is estimated from when this client first saw
  // dn=1 (25s), close enough for a ring.
  _drawDownedRing() {
    if (!this._downedRing) {
      this._downedRing = this.scene.add.graphics().setDepth(4);
      this.add(this._downedRing);
      this._downedText = this.scene.add.text(0, -95, 'DOWNED — hold F', {
        fontSize: '14px', color: '#ff8800', align: 'center',
      }).setOrigin(0.5).setDepth(4);
      this.add(this._downedText);
    }
    const g = this._downedRing;
    g.clear();
    const bleedLeft = Phaser.Math.Clamp(
      1 - (this.scene.time.now - (this._downedSince ?? this.scene.time.now)) / 25000, 0, 1);
    g.lineStyle(4, 0xff8800, 1);
    g.beginPath();
    g.arc(0, -70, 16, -Math.PI / 2, -Math.PI / 2 + bleedLeft * Math.PI * 2, false);
    g.strokePath();
    if (this._reviveProgress > 0) {
      g.lineStyle(4, 0x7dff9a, 1);
      g.beginPath();
      g.arc(0, -70, 22, -Math.PI / 2,
        -Math.PI / 2 + (this._reviveProgress / 2500) * Math.PI * 2, false);
      g.strokePath();
    }
  }

  _clearDownedVisuals() {
    this._downedRing?.clear();
    this._downedRing?.destroy();
    this._downedRing = null;
    this._downedText?.destroy();
    this._downedText = null;
    this._reviveProgress = 0;
  }

  // B6 revive hold: 2.5s of F within ~100px. Cancelled by release
  // (stopHold on keyup-F), moving away, reviver taking damage, or
  // the ghost getting up / dying. Completion asks the server,
  // which validates scene/distance/downed before relaying.
  interact(player) {
    if (!this.isDowned || !player?.alive) return;
    if (Phaser.Math.Distance.Between(player.x, player.y, this.x, this.y) > 110) return;
    this.stopHold();
    this._reviveProgress = 0;
    this._revivePlayer = player;
    this._reviveStartHealth = player.health;
    this._reviveTimer = this.scene.time.addEvent({
      delay: 50, loop: true,
      callback: () => {
        const pl = this._revivePlayer;
        if (!this.isDowned || !pl?.alive || pl.health < this._reviveStartHealth
          || Phaser.Math.Distance.Between(pl.x, pl.y, this.x, this.y) > 120) {
          this.stopHold();
          return;
        }
        this._reviveProgress += 50;
        if (this._reviveProgress >= 2500) {
          this.stopHold();
          this.scene.network?.socket?.emit('reviveRequest', { targetId: this.id });
        }
      },
    });
    this.scene.events.once('shutdown', () => this.stopHold());
  }

  stopHold() {
    this.scene?.time?.removeEvent(this._reviveTimer);
    this._reviveTimer = null;
    this._revivePlayer = null;
    this._reviveProgress = 0;
  }

  createVisuals() {
    // Add auraSprite as a child of the container
    this.auraSprite = new AuraSprite(this.scene, 0, 0, this.auraLevel) // Position (0,0) is container's center
      .setTint(0x00ffff);
    this.auraSprite.setDepth(0); // Lower depth than sprite
    this.add(this.auraSprite);

    // Add sprite as a child of the container
    this.sprite = this.scene.add.sprite(0, 0, 'dudesheet'); // Position (0,0) is container's center
    this.sprite.setScale(0.35);
    this.sprite.setAlpha(0.6);
    this.baseTint = '0x00ffff';
    this.sprite.setTint(0x00ffff);
    this.sprite.setOrigin(0.5, 0.5); // Center the sprite on the container's origin
    this.sprite.setDepth(1); // Higher depth than aura
    this.add(this.sprite);

    const spriteHeight = this.sprite.displayHeight;

    // Add moneyText as a child of the container
    this.moneyText = this.scene.add.text(0, -spriteHeight, getRank(this.money) + '\n' + this.money, {
      fontSize: '12px',
      align: 'center',
      fill: '#00FFFF'
    }).setOrigin(0.5).setDepth(2); // Higher depth than sprite
    this.add(this.moneyText);

    // Add headName as a child of the container
    this.headName = this.scene.add.text(0, -spriteHeight / 1.25, this.nameText, {
      fontSize: '12px',
      align: 'center',
      fill: this.nameColor,
      shadow: {
        offsetX: -1,
        offsetY: 1,
        color: '#222222',
        blur: true,
        stroke: true,
      }
    }).setOrigin(0.5).setDepth(2); // Same depth as money text
    this.add(this.headName);

    // Initialize healthBar graphics object, but don't draw it until updateHealth
    this.healthBar = this.scene.add.graphics();
    this.healthBar.setDepth(3); // Highest depth for now
    this.add(this.healthBar);
  }

  TakeDamage(x, y, damage = 1, stunDuration = 300) {
    if (!Number.isFinite(stunDuration)) stunDuration = 300;
    const id = this.id;
    const data = { x, y, damage, stunDuration, id };
    this.scene.network.socket.emit('pvpDamageRequest', (data));
  }

  lerpPosition(delta) {
    if (!this.sprite) return;

    this.lerpTimer += delta;

    const t = Phaser.Math.Clamp(this.lerpTimer / this.lerpDuration, 0, 1);
    const lerpedX = Phaser.Math.Linear(this.prevPos.x, this.targetPos.x, t);
    const lerpedY = Phaser.Math.Linear(this.prevPos.y, this.targetPos.y, t);

    this.x = lerpedX;
    this.y = lerpedY;

  }

  setGhostState(state) {
    if (!this.sprite) return;
    const { x, y, f, a, c, j, jp, s, h, t, d, w, wj, wr, ws, slam, m, med, dead, dn } = state;
    this.isDowned = !!dn;
    this.isDead = !!dead && !this.isDowned;
    this.isInteractable = this.isDowned;
    if (this.isDowned && !this._downedSince) this._downedSince = this.scene.time.now;
    if (!this.isDowned && this._downedSince) {
      this._downedSince = null;
      this.stopHold();
      this._clearDownedVisuals();
    }
    if (this.prevX === undefined) {
      this.prevX = x;
      this.prevY = y;
    }
    const epsilon = .5;

    this.xv = x - this.prevX;
    this.yv = y - this.prevY;

    if (Math.abs(this.xv) < epsilon) this.xv = 0;
    if (Math.abs(this.yv) < epsilon) this.yv = 0;

    this.prevX = x;
    this.prevY = y;
    this.lerpTimer = 0;
    this.prevPos.set(this.x, this.y);
    this.targetPos.set(x, y);

    this.sprite.flipX = f;

    // Tint first, exactly as before: dead / stunned read red, every
    // other branch restores the cyan base. The old code set the base
    // tint in the dead/t branches' else-clauses — and the dead branch
    // RETURNS, so its else never runs when dead is true: the t
    // branch's else is likewise guarded by !dead, or a dead ghost
    // would end up cyan instead of red. Same calls, same order.
    if (this.isDowned) {
      this.sprite.setTint('0xFF8800');
    } else if (dead) {
      this.sprite.setTint('0xFF0000');
    } else {
      this.sprite.setTint(this.baseTint);
    }
    if (t && !this.isDowned) {
      this.sprite.setTint('0xFF0000');
    } else if (!dead && !this.isDowned) {
      this.sprite.setTint(this.baseTint);
    }

    // The flag → animation chain is shared with Player.animChooser.
    // The ghost plays 'dudejump' once (ignoreIfPlaying), unlike the
    // player, which replays it every frame.
    const branch = chooseDudeAnim(this.sprite, state, true);

    if (branch === 'med') {
      if (!this.meditateEmitter) {
        this.meditateEmitter = this.scene.add.particles(this.x, this.y, 'greenFlame', {
          speed: 100,
          lifespan: 500,
          alpha: .2,
          scale: { start: 1, end: 0 },
          blendMode: 'ADD',
        });
        this.meditateEmitter.setDepth(7);
      } else {
        this.meditateEmitter.setPosition(this.x, this.y)
        this.meditateEmitter.start();
      }
    } else if (branch === 'w' || branch === 'idle') {
      // The old code stopped the emitter in the med branch's else
      // — which only runs when no earlier branch returned, i.e.
      // exactly the walk/idle branches.
      this.meditateEmitter?.stop();
    }
  }

  updateName(text, color) {
    this.nameColor = color;
    this.nameText = text;
    this.headName.setText(this.nameText);
    this.headName.setColor(this.nameColor);
  }

  updateHealth(health, max) {
    this.currentHealth = health;
    this.maxHealth = max;

    const percentHealth = Phaser.Math.Clamp(health / max, 0, 1);

    // Ensure health bar exists, it should be created in createVisuals
    if (!this.healthBar) {
      this.healthBar = this.scene.add.graphics().setDepth(3);
      this.add(this.healthBar);
    }

    this.healthBar.clear();

    const spriteHeight = this.sprite.displayHeight / 1.5;
    const healthBarHeight = 5;
    const healthBarWidth = 50;

    // Calculate Y position relative to headName
    const healthBarY = -spriteHeight;
    const healthBarX = -healthBarWidth / 2; // Centered

    // Background
    this.healthBar.fillStyle(0x000000, 0.8);
    this.healthBar.fillRect(healthBarX, healthBarY, healthBarWidth, healthBarHeight);

    // Foreground
    this.healthBar.fillStyle(0x00FF00, 1);
    this.healthBar.fillRect(healthBarX, healthBarY, healthBarWidth * percentHealth, healthBarHeight);
  }

  updatePower(money, auraLevel) {
    this.money = money;
    this.auraLevel = auraLevel;
    this.auraSprite.setAuraLevel(this.auraLevel);
    this.moneyText.setText(getRank(this.money) + '\n' + this.money);
  }

  syncAll(data) {
    this.myData = data;
    const location = this.myData.location || { x: 0, y: 0 };
    const power = this.myData.power || { money: 0, auraLevel: 1 };
    const name = this.myData.name || { text: 'Hunter', color: '#FFFFFF' };

    this.updateName(name.text, name.color);
    this.updatePower(power.money, power.auraLevel);

    this.x = location.x;
    this.y = location.y;
  }

  getSyncData() {
    return {
      data: this.myData
    };
  }


  destroy() {
    this.stopHold();
    this._clearDownedVisuals();
    if (Array.isArray(this.scene?.interactGroup)) {
      const i = this.scene.interactGroup.indexOf(this);
      if (i >= 0) this.scene.interactGroup.splice(i, 1);
    }
    // Ghost attack FX live on the scene (not on this container) and
    // self-destroy on a timer — but a player leaving mid-swing must not
    // leave a stale sprite behind, so destroy any still tracked here.
    // A ZapSprite's own deactivate timer is removed first: it would
    // otherwise fire after the sprite is destroyed.
    if (this._ghostFx?.length) {
      for (const fx of this._ghostFx) {
        if (!fx) continue;
        if (fx.deactivateTimer) this.scene?.time?.removeEvent(fx.deactivateTimer);
        if (fx.active) fx.destroy();
      }
      this._ghostFx = [];
    }
    if (this.meditateEmitter) {
      this.meditateEmitter.stop();
      this.meditateEmitter.destroy();
    }
    if (this._coilAnchors) {
      for (const id of [...this._coilAnchors.keys()]) {
        this.ghostVoltaicExpire({ anchorId: id });
      }
    }
    if (this._snareBlooms) {
      for (const id of [...this._snareBlooms.keys()]) {
        this.ghostSnareBloomExpire({ snareId: id });
      }
    }
    if (this._galeFx) this.ghostGaleFanEnd({});
    if (this._haloFx) {
      this.ghostMoonHaloExpire({ haloId: this._haloFx.id });
    }
    if (this._sentryFx) {
      this.ghostLanternSentryExpire(
        { sentryId: this._sentryFx.id });
    }
    if (this._starlingFx) {
      this._destroyGhostFx(this._starlingFx.gfx);
      this._starlingFx = null;
    }
    if (this._chimeFx) {
      this.ghostChimeBellExpire({ chimeId: this._chimeFx.id });
    }
    if (this._spoolFx) this.ghostSpoolThreadEnd({});
    if (this._netFx) {
      this.ghostStaticNetExpire({ netId: this._netFx.id });
    }
    if (this._lanceFx) {
      this.ghostEchoLanceExpire({ lanceId: this._lanceFx.id });
    }
    super.destroy();
  }

  // --- Ghost attack visuals (Part 1, display-only) -----------------------
  // Every method renders another player's attack at ~0.5 alpha, never
  // joins weaponGroup or any attackable overlap, never deals damage, and
  // destroys itself after its duration. Anim keys are created here if the
  // local player never equipped the weapon (anims are per-scene, and the
  // weapon constructors only create them for the owner).
  _trackGhostFx(obj) {
    (this._ghostFx ??= []).push(obj);
    return obj;
  }

  _destroyGhostFx(obj) {
    if (!obj) return;
    if (obj === this._darkOrbFx) {
      this._darkOrbFx = null;
      this.scene?.time?.removeEvent(this._darkOrbExpiry);
      this._darkOrbExpiry = null;
      this.scene?.tweens?.killTweensOf(obj);
    }
    if (obj === this._prismChargeFx) {
      this._prismChargeFx = null;
      this.scene?.time?.removeEvent(this._prismChargeExpiry);
      this._prismChargeExpiry = null;
    }
    if (obj.deactivateTimer) this.scene?.time?.removeEvent(obj.deactivateTimer);
    if (obj.active) obj.destroy();
    const i = this._ghostFx?.indexOf(obj);
    if (i >= 0) this._ghostFx.splice(i, 1);
  }

  _destroyGhostFxAfter(obj, ms) {
    this.scene.time.delayedCall(ms, () => this._destroyGhostFx(obj));
  }

  _ensureGhostAnim(key, create) {
    if (!this.scene.anims.get(key)) create();
  }

  ghostSword({ start, direction, angle, wave }) {
    const scene = this.scene;
    if (!scene?.anims) return;
    this._ensureGhostAnim('sword', () => scene.anims.create({
      key: 'sword',
      defaultTextureKey: 'sword',
      duration: 300,
      frames: [{ frame: 0 }, { frame: 1 }, { frame: 2 }, { frame: 2 }, { frame: 3 }, { frame: 4 }, { frame: 5 }],
    }));
    // Local sword sits 70px out from the player along the aim direction.
    const x = start.x + direction.x * 70;
    const y = start.y + direction.y * 70;
    const sword = scene.add.sprite(x, y, 'sword')
      .setScale(0.24).setAngle(angle).setDepth(101).setAlpha(0.5);
    sword.play('sword');
    sword.setFlipY(angle > 90 || angle < -90);
    this._trackGhostFx(sword);
    this._destroyGhostFxAfter(sword, 300);

    if (wave) {
      // A real SwordWave is a WeaponProjectile (weaponGroup + damage), so
      // the ghost wave is a plain sprite tweened along the aim line at
      // the real wave's 400 px/s for its 600ms life — no physics, no hit.
      this._ensureGhostAnim('swordwave', () => scene.anims.create({
        key: 'swordwave',
        defaultTextureKey: 'swordwave',
        duration: 200,
        repeat: -1,
        frames: [{ frame: 0 }, { frame: 1 }],
      }));
      const waveSprite = scene.add.sprite(x, y, 'swordwave')
        .setScale(0.11).setAngle(angle).setDepth(101).setAlpha(0.5);
      waveSprite.play('swordwave');
      waveSprite.setFlipY(angle > 90 || angle < -90);
      this._trackGhostFx(waveSprite);
      scene.tweens.add({
        targets: waveSprite,
        x: x + direction.x * 240,
        y: y + direction.y * 240,
        duration: 600,
        ease: 'Linear',
      });
      this._destroyGhostFxAfter(waveSprite, 600);
    }
  }

  ghostWhip({ start, direction, angle }) {
    const scene = this.scene;
    if (!scene?.anims) return;
    this._ensureGhostAnim('whip', () => scene.anims.create({
      key: 'whip',
      defaultTextureKey: 'whip',
      duration: 150,
      frames: [{ frame: 0 }, { frame: 1 }, { frame: 2 }, { frame: 3 }, { frame: 4 }],
    }));
    // Local whip sits 15px out along the aim direction; the grapple that
    // follows is movement, not an attack visual, so the ghost shows only
    // the 250ms flick.
    const whip = scene.add.sprite(start.x + direction.x * 15, start.y + direction.y * 15, 'whip')
      .setScale(0.48).setOrigin(0, 0.5).setAngle(angle).setDepth(101).setAlpha(0.5);
    whip.play('whip');
    whip.setFlipY(angle > 90 || angle < -90);
    this._trackGhostFx(whip);
    this._destroyGhostFxAfter(whip, 250);
  }

  ghostDarkOrb({ start }) {
    this._ensureDarkOrbFx(start.x, start.y, 0.35);
  }

  // B3: one ghost orb per player, driven by the owner's streamed
  // darkorbState (~10Hz): tween to each reported x/y/scale over
  // 100ms so the curve other players see is the curve that damages
  // them. d=1 plays the detonate look and destroys 200ms later;
  // 3s with no update (owner died / left / disconnected) also
  // destroys it — no orphan sprites.
  _ensureDarkOrbFx(x, y, scale) {
    const scene = this.scene;
    if (!scene?.anims) return null;
    this._ensureGhostAnim('darkorb', () => scene.anims.create({
      key: 'darkorb',
      frames: scene.anims.generateFrameNumbers('darkorb', { start: 0, end: 3 }),
      frameRate: 10,
      repeat: -1,
    }));
    if (this._darkOrbFx?.active) return this._darkOrbFx;
    const orb = scene.add.sprite(x, y, 'darkorb')
      .setScale(scale).setDepth(101).setAlpha(0.5);
    orb.play('darkorb');
    scene.tweens.add({ targets: orb, angle: 360, duration: 2000, repeat: -1, ease: 'Linear' });
    this._trackGhostFx(orb);
    this._darkOrbFx = orb;
    this._armDarkOrbExpiry();
    return orb;
  }

  _armDarkOrbExpiry() {
    const scene = this.scene;
    if (!scene?.time) return;
    scene.time.removeEvent(this._darkOrbExpiry);
    this._darkOrbExpiry = scene.time.delayedCall(3000, () => {
      if (this._darkOrbFx) this._destroyGhostFx(this._darkOrbFx);
    });
  }

  ghostDarkOrbState({ x, y, s, d }) {
    const scene = this.scene;
    if (!scene?.tweens) return;
    const orb = this._ensureDarkOrbFx(x, y, s);
    if (!orb) return;
    scene.tweens.killTweensOf(orb, ['x', 'y', 'scaleX', 'scaleY', 'alpha']);
    if (d !== 1) orb.setAlpha(0.5);
    if (d === 1) {
      scene.time.removeEvent(this._darkOrbExpiry);
      this._darkOrbExpiry = null;
      scene.tweens.add({
        targets: orb, x, y,
        scaleX: s * 1.4, scaleY: s * 1.4, alpha: 0,
        duration: 200, ease: 'Linear',
        onComplete: () => this._destroyGhostFx(orb),
      });
      return;
    }
    this._armDarkOrbExpiry();
    scene.tweens.add({
      targets: orb, x, y, scaleX: s, scaleY: s,
      duration: 100, ease: 'Linear',
    });
  }

  ghostAuraZap({ target }) {
    const scene = this.scene;
    if (!scene) return;
    // ZapSprite draws a line from a player to a target object; the ghost
    // passes a plain {x, y, active: true} endpoint — the remote target
    // may not exist on this client, so coordinates are all we send.
    // Its own 200ms deactivate timer is replaced by our destroy timer
    // (deactivate only hides; the ghost sprite must be destroyed).
    const fakeTarget = { x: target.x, y: target.y, active: true };
    const zap = new ZapSprite(scene, this.x, this.y, this, fakeTarget);
    zap.setAlpha(0.5);
    zap.setDepth(101);
    zap.init(this, fakeTarget);
    if (zap.deactivateTimer) scene.time.removeEvent(zap.deactivateTimer);
    this._trackGhostFx(zap);
    this._destroyGhostFxAfter(zap, 220);
  }

  ghostShurikan(shotInfo) {
    if (!shotInfo || typeof shotInfo !== 'object') return;
    const { start, direction } = shotInfo;
    // Untrusted network data: drop a malformed throw instead of spawning
    // a NaN-velocity projectile or throwing here.
    if (!start || !direction || !Number.isFinite(start.x) || !Number.isFinite(start.y)
      || !Number.isFinite(direction.x) || !Number.isFinite(direction.y)) return;
    const speed = 1000;

    // Chain jumps: the sender's chain count rides the throw (capped 0-5);
    // the ghost projectile chains against THIS client's local enemies via
    // the visual-only path in ShurikanProjectile.enemyHit.
    const chain = Number.isInteger(shotInfo.chain)
      ? Phaser.Math.Clamp(shotInfo.chain, 0, 5) : 0;
    const targets = Number.isInteger(shotInfo.targets)
      ? Phaser.Math.Clamp(shotInfo.targets, 1, 3) : 3;

    // Scalar multiply — no per-shot Vector2 allocation (same pattern as
    // the projectile enemyHit paths). setVelocity only reads the numbers.
    const shurikan = new ShurikanProjectile(this.scene, start.x, start.y, this.scene.player, null, chain, 1, targets, true);
    shurikan.setVelocity(direction.x * speed, direction.y * speed);
    shurikan.setAlpha(.5);
    // Multishot fan: the sender includes the extra velocities, so the
    // whole fan renders — visual-only, like the main ghost shurikan.
    // Senders without the field (stale builds) send none.
    // Extras are untrusted network data (another player's client sends
    // them): cap at 3 and drop anything that isn't a finite x/y pair, so
    // a malformed fan can't throw here or spawn NaN-velocity projectiles.
    const extras = Array.isArray(shotInfo.extras) ? shotInfo.extras.slice(0, 3) : [];
    for (const ev of extras) {
      if (!ev || !Number.isFinite(ev.x) || !Number.isFinite(ev.y)) continue;
      const extra = new ShurikanProjectile(this.scene, start.x, start.y, this.scene.player, null, chain, 1, targets, true);
      extra.setVelocity(ev.x, ev.y);
      extra.setAlpha(.5);
    }
  }

  // Prism Lance charge (Pillar 1): one graphics per ghost,
  // redrawn on each ~10Hz prismCharge packet and expired 350ms
  // after the last one (release/cancel/stun all stop the stream;
  // the beam packet draws the shot itself). Display-only.
  ghostPrismCharge({ start, direction, c }) {
    const scene = this.scene;
    if (!scene?.add) return;
    if (!this._prismChargeFx?.active) {
      this._prismChargeFx = scene.add.graphics().setDepth(102);
      this._trackGhostFx(this._prismChargeFx);
    }
    const g = this._prismChargeFx;
    const color = c >= 1 ? 0xffffff : c >= 0.5 ? 0xe879f9 : 0x22d3ee;
    const mx = start.x + direction.x * 34;
    const my = start.y + direction.y * 34;
    const r = 6 + 14 * c;
    g.clear();
    g.setAlpha(0.65);
    g.lineStyle(2, color, 0.35 + 0.4 * c);
    g.lineBetween(start.x, start.y,
      start.x + direction.x * 180, start.y + direction.y * 180);
    g.fillStyle(color, 0.9);
    g.fillTriangle(mx, my - r, mx - r * 0.6, my, mx + r * 0.6, my);
    g.fillTriangle(mx, my + r, mx - r * 0.6, my, mx + r * 0.6, my);
    g.lineStyle(3, color, 0.9);
    g.strokeCircle(mx, my, r + 10 * (1 - c));
    this._prismChargeSeen = { c, at: scene.time.now };
    scene.time.removeEvent(this._prismChargeExpiry);
    this._prismChargeExpiry = scene.time.delayedCall(350, () => {
      if (this._prismChargeFx) {
        this._destroyGhostFx(this._prismChargeFx);
        this._prismChargeFx = null;
      }
    });
  }

  // Prism beam: the shooter's wall-truncated segments, drawn
  // as-is at ghost alpha and faded like the local beam.
  ghostPrismBeam({ beams, c }) {
    const scene = this.scene;
    if (!scene?.add) return;
    // The charge visual ends where the beam begins.
    if (this._prismChargeFx) {
      scene.time.removeEvent(this._prismChargeExpiry);
      this._destroyGhostFx(this._prismChargeFx);
      this._prismChargeFx = null;
    }
    const g = scene.add.graphics().setDepth(103).setAlpha(0.65);
    const w = 4 + 10 * c;
    for (const b of beams) {
      g.lineStyle(w, 0xe879f9, 0.55);
      g.lineBetween(b.start.x, b.start.y, b.end.x, b.end.y);
      g.lineStyle(Math.max(2, w / 2.5), 0x22d3ee, 0.9);
      g.lineBetween(b.start.x, b.start.y, b.end.x, b.end.y);
      g.lineStyle(2, 0xffffff, 1);
      g.lineBetween(b.start.x, b.start.y, b.end.x, b.end.y);
    }
    this._trackGhostFx(g);
    this._prismBeamSeen = { beams: beams.length, c, at: scene.time.now };
    scene.tweens.add({
      targets: g, alpha: 0, duration: 220, ease: 'Cubic.easeOut',
      onComplete: () => this._destroyGhostFx(g),
    });
  }

  // Returning Chakram: a visual-only copy flies the same arc,
  // bounces, and homes back to this ghost (its catch owner).
  ghostChakram({ start, throws, maxBounces }) {
    const scene = this.scene;
    if (!scene?.physics) return;
    for (const t of throws) {
      const p = new ChakramProjectile(scene, start.x, start.y,
        this, null, {
          visualOnly: true, maxBounces, curveSign: t.curveSign,
        });
      p.throwAt(t.direction);
      p.setAlpha(0.6);
      this._trackGhostFx(p);
      this._chakramSeen = { at: scene.time.now, phase: () => p.phase };
    }
  }


  // Voltaic Coil bolt: visual-only copy of the throw.
  ghostVoltaicCoil({ start, direction }) {
    const scene = this.scene;
    if (!scene?.physics) return;
    ensureWeaponTextures(scene);
    const p = new CoilProjectile(scene, start.x, start.y,
      this, null, { visualOnly: true });
    p.throwAt(direction);
    p.setAlpha(0.6);
    this._trackGhostFx(p);
    this._coilSeen = { at: scene.time.now };
  }

  // Coil anchor marker on this ghost's target. Follows the local
  // puppet by netId when it exists here, else the planted point.
  // Expiry is split: the owner's voltaicExpire ends it, and a
  // local timer at durMs ends it if that packet is lost.
  ghostVoltaicAnchor({ anchorId: id, x, y, netId, durMs }) {
    const scene = this.scene;
    if (!scene?.add) return;
    this._coilAnchors ??= new Map();
    let a = this._coilAnchors.get(id);
    if (!a) {
      const gfx = scene.add.graphics().setDepth(859).setAlpha(0.75);
      this._trackGhostFx(gfx);
      a = { gfx, x, y, netId, expiresAt: 0, durMs };
      this._coilAnchors.set(id, a);
      const tick = () => this._drawGhostAnchor(id);
      a.tick = tick;
      scene.events.on('update', tick);
      a.cleanup = () => scene.events.off('update', tick);
    }
    a.x = x; a.y = y; a.netId = netId; a.durMs = durMs;
    a.expiresAt = scene.time.now + durMs;
    scene.time.removeEvent(a.expiry);
    a.expiry = scene.time.delayedCall(durMs, () =>
      this.ghostVoltaicExpire({ anchorId: id }));
    this._coilAnchorSeen = { id, at: scene.time.now };
    this._drawGhostAnchor(id);
  }

  _drawGhostAnchor(id) {
    const scene = this.scene;
    const a = this._coilAnchors?.get(id);
    if (!a?.gfx?.active) return;
    const host = a.netId
      ? scene.spawnManager?.netEnemies?.get(a.netId) : null;
    const hx = host?.active ? host.x : a.x;
    const hy = host?.active ? host.y : a.y;
    a.hostX = hx; a.hostY = hy;
    const now = scene.time.now;
    const frac = Math.max(0, (a.expiresAt - now) / a.durMs);
    const bob = Math.sin(now / 160) * 3;
    const mx = hx, my = hy - 52 + bob;
    const g = a.gfx;
    g.clear();
    g.lineStyle(2, 0x67e8f9, 0.55);
    g.lineBetween(mx, my + 10, hx, hy - 6);
    g.fillStyle(0x164e63, 1);
    g.fillTriangle(mx, my - 14, mx - 8, my + 6, mx + 8, my + 6);
    g.fillStyle(0x67e8f9, 1);
    g.fillTriangle(mx, my - 14, mx - 8, my + 6, mx, my + 6);
    g.fillStyle(0xffffff, 1);
    g.fillCircle(mx, my - 2, 3);
    g.lineStyle(3, 0x67e8f9, 0.9);
    g.beginPath();
    g.arc(mx, my - 2, 15, -Math.PI / 2,
      -Math.PI / 2 + frac * Math.PI * 2, false);
    g.strokePath();
  }

  // Arc / pulse flash: jagged lines from the anchor host to each
  // side target, brief fade. Pulse (empty `to`) draws a ring
  // burst at the host instead.
  ghostVoltaicArc({ anchorId: id, from, to }, pulse = false) {
    const scene = this.scene;
    if (!scene?.add) return;
    const g = scene.add.graphics().setDepth(859).setAlpha(0.8);
    if (pulse) {
      g.lineStyle(4, 0xa5f3fc, 0.95);
      g.strokeCircle(from.x, from.y, 30);
      g.lineStyle(2, 0xffffff, 0.9);
      g.strokeCircle(from.x, from.y, 18);
      this._coilPulseSeen = { id, at: scene.time.now };
    } else {
      for (const p of to) drawArcLine(g, from.x, from.y, p.x, p.y);
      this._coilArcSeen = { id, targets: to.length, at: scene.time.now };
    }
    this._trackGhostFx(g);
    scene.tweens.add({
      targets: g, alpha: 0, duration: 200, ease: 'Cubic.easeOut',
      onComplete: () => this._destroyGhostFx(g),
    });
  }

  ghostVoltaicExpire({ anchorId: id }) {
    const a = this._coilAnchors?.get(id);
    if (!a) return;
    this._coilAnchors.delete(id);
    this.scene?.time?.removeEvent(a.expiry);
    a.cleanup?.();
    this._destroyGhostFx(a.gfx);
    this._coilExpireSeen = { id, at: this.scene?.time?.now ?? 0 };
  }

  // Echo Mortar shell: visual-only copy flies the same arc,
  // bounces, and arms with the same blink telegraph.
  ghostEchoMortar({ start, velocity, maxBounces, radius }) {
    const scene = this.scene;
    if (!scene?.physics) return;
    ensureWeaponTextures(scene);
    const shell = new MortarShell(scene, start.x, start.y,
      this, null, { visualOnly: true, maxBounces, radius });
    shell.lobAt(velocity);
    shell.setAlpha(0.65);
    this._trackGhostFx(shell);
    this._mortarShell = shell;
    this._mortarSeen = { at: scene.time.now };
  }

  // Mortar detonation: rings drawn at the owner's position
  // (authoritative), echo rings on the same delays. The visual
  // shell is retired here even if its local bounce diverged.
  ghostEchoMortarBoom({ x, y, radius, rings }) {
    const scene = this.scene;
    if (!scene?.add) return;
    if (this._mortarShell?.active) {
      this._destroyGhostFx(this._mortarShell);
    }
    this._mortarShell = null;
    spawnShockwaveRing(scene, x, y,
      { radius, visualOnly: true });
    if (rings >= 2) {
      scene.time.delayedCall(MORTAR.echoDelayMs, () => {
        if (scene.sys?.isActive()) {
          spawnShockwaveRing(scene, x, y,
            { radius, color: 0xfacc15, visualOnly: true });
        }
      });
    }
    if (rings >= 3) {
      scene.time.delayedCall(MORTAR.echoDelayMs * 2, () => {
        if (scene.sys?.isActive()) {
          spawnShockwaveRing(scene, x, y,
            { radius, color: 0xfde68a, visualOnly: true });
        }
      });
    }
    this._mortarBoomSeen = { rings, at: scene.time.now };
  }

  // Cinder Scatter cone: visual-only pellets on the same dirs.
  ghostCinderScatter({ start, dirs }) {
    const scene = this.scene;
    if (!scene?.physics) return;
    ensureWeaponTextures(scene);
    for (const dir of dirs) {
      const p = new ScatterProjectile(scene, start.x, start.y,
        this, null, { visualOnly: true });
      p.throwAt(dir);
      p.setAlpha(0.6);
      this._trackGhostFx(p);
    }
    this._scatterSeen = { pellets: dirs.length, at: scene.time.now };
  }

  // Snare Bloom seed: ring + bud mirror of the owner's plant.
  // Bloom/expire packets end it; a local 12.5s timer ends it
  // if those packets are lost (coil anchor precedent).
  ghostSnareBloom({ snareId: id, x, y, radius, triggerRadius }) {
    const scene = this.scene;
    if (!scene?.add) return;
    this._snareBlooms ??= new Map();
    this.ghostSnareBloomExpire({ snareId: id });
    // Cap remote snares per ghost (Milestone A fix 10): a
    // legit owner holds at most 4 (3 + upgrade B); forged
    // packets with fresh ids must not accumulate update
    // listeners/graphics without bound. Oldest evicted.
    while (this._snareBlooms.size >= 4) {
      const oldest = this._snareBlooms.keys().next().value;
      this.ghostSnareBloomExpire({ snareId: oldest });
    }
    const gfx = scene.add.graphics().setDepth(854).setAlpha(0.8);
    this._trackGhostFx(gfx);
    const draw = () => {
      if (!gfx.active) return;
      const now = scene.time.now;
      gfx.clear();
      gfx.lineStyle(2, 0x84cc16,
        0.55 + 0.2 * Math.sin(now / 220));
      gfx.strokeCircle(x, y, triggerRadius);
      gfx.fillStyle(0x365314, 1);
      gfx.fillCircle(x, y, 11);
      gfx.fillStyle(0xec4899, 1);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + now / 900;
        gfx.fillCircle(x + Math.cos(a) * 10,
          y + Math.sin(a) * 10, 6);
      }
      gfx.fillStyle(0xfde68a, 1);
      gfx.fillCircle(x, y, 4);
    };
    draw();
    scene.events.on('update', draw);
    const entry = {
      gfx, x, y, radius,
      cleanup: () => scene.events.off('update', draw),
      expiry: scene.time.delayedCall(12500, () =>
        this.ghostSnareBloomExpire({ snareId: id })),
    };
    this._snareBlooms.set(id, entry);
    this._snareSeen = { id, at: scene.time.now };
  }

  ghostSnareBloomBloom({ snareId: id, x, y, radius }) {
    const scene = this.scene;
    if (!scene?.add) return;
    this.ghostSnareBloomExpire({ snareId: id });
    const g = scene.add.graphics().setDepth(856).setAlpha(0.85);
    this._trackGhostFx(g);
    const obj = { r: 0 };
    scene.tweens.add({
      targets: obj, r: radius, duration: 260,
      ease: 'Cubic.easeOut',
      onUpdate: () => {
        g.clear();
        g.lineStyle(6, 0xec4899, 0.9);
        g.strokeCircle(x, y, Math.max(1, obj.r));
        g.fillStyle(0x84cc16, 0.14);
        g.fillCircle(x, y, Math.max(1, obj.r));
      },
      onComplete: () => this._destroyGhostFx(g),
    });
    this._snareBloomSeen = { id, at: scene.time.now };
  }

  ghostSnareBloomExpire({ snareId: id }) {
    const a = this._snareBlooms?.get(id);
    if (!a) return;
    this._snareBlooms.delete(id);
    this.scene?.time?.removeEvent(a.expiry);
    a.cleanup?.();
    this._destroyGhostFx(a.gfx);
    this._snareExpireSeen = { id, at: this.scene?.time?.now ?? 0 };
  }

  // Gale Fan cone: streamed wedge mirror of the owner's
  // channel (true range/angle/heat colour). Each packet
  // refreshes a 350ms local expiry, so a lost end packet
  // never strands the cone.
  ghostGaleFan({ start, direction, heat, range, halfAngle }) {
    const scene = this.scene;
    if (!scene?.add) return;
    if (!this._galeFx) {
      const gfx = scene.add.graphics().setDepth(855)
        .setAlpha(0.75);
      this._trackGhostFx(gfx);
      this._galeFx = { gfx };
    }
    const fx = this._galeFx;
    Object.assign(fx, { start, direction, heat, range,
      halfAngle });
    const draw = () => {
      if (!fx.gfx?.active) return;
      const ang = Math.atan2(fx.direction.y, fx.direction.x);
      const hot = Math.max(0, Math.min(100, fx.heat)) / 100;
      const color = hot > 0.75 ? 0xfca5a5
        : hot > 0.45 ? 0xfde68a : 0x7dd3fc;
      fx.gfx.clear();
      fx.gfx.fillStyle(color, 0.12 + 0.08 * hot);
      fx.gfx.slice(fx.start.x, fx.start.y, fx.range,
        ang - fx.halfAngle, ang + fx.halfAngle, false);
      fx.gfx.fillPath();
      fx.gfx.lineStyle(2, color, 0.6);
      fx.gfx.beginPath();
      fx.gfx.arc(fx.start.x, fx.start.y, fx.range,
        ang - fx.halfAngle, ang + fx.halfAngle, false);
      fx.gfx.strokePath();
    };
    draw();
    scene.time.removeEvent(fx.expiry);
    fx.expiry = scene.time.delayedCall(350, () =>
      this.ghostGaleFanEnd({}));
    this._galeSeen = { heat, at: scene.time.now };
  }

  ghostGaleFanEnd() {
    const fx = this._galeFx;
    if (!fx) return;
    this._galeFx = null;
    this.scene?.time?.removeEvent(fx.expiry);
    this._destroyGhostFx(fx.gfx);
    this._galeEndSeen = { at: this.scene?.time?.now ?? 0 };
  }

  // Moon Halo: orbit mirror around this ghost. One halo per
  // ghost (a recast packet replaces the state, never stacks
  // listeners); local expiry at durMs if the expire packet
  // is lost. Angle advances locally at the weapon's rate.
  ghostMoonHalo({ haloId: id, angle, radius, moons, durMs }) {
    const scene = this.scene;
    if (!scene?.add) return;
    if (this._haloFx && this._haloFx.id !== id) {
      this.ghostMoonHaloExpire({ haloId: this._haloFx.id });
    }
    if (!this._haloFx) {
      const gfx = scene.add.graphics().setDepth(855)
        .setAlpha(0.8);
      this._trackGhostFx(gfx);
      const fx = { gfx, id, angle, radius, moons,
        expiresAt: 0, durMs, lastAt: scene.time.now };
      const tick = () => {
        if (!fx.gfx?.active) return;
        if (this.isDead || this.isDowned) {
          this.ghostMoonHaloExpire({ haloId: fx.id });
          return;
        }
        const now = scene.time.now;
        fx.angle += 5.2 * Math.min(100, now - fx.lastAt)
          / 1000;
        fx.lastAt = now;
        const cx = this.x, cy = this.y - 10;
        fx.gfx.clear();
        fx.gfx.lineStyle(2, 0xfde68a, 0.4);
        fx.gfx.strokeCircle(cx, cy, fx.radius);
        for (let i = 0; i < fx.moons; i++) {
          const a = fx.angle + (i / fx.moons) * Math.PI * 2;
          const x = cx + Math.cos(a) * fx.radius;
          const y = cy + Math.sin(a) * fx.radius;
          fx.gfx.fillStyle(0xfde68a, 0.16);
          fx.gfx.fillCircle(x, y, 36);
          fx.gfx.fillStyle(0xfef3c7, 1);
          fx.gfx.fillCircle(x, y, 15);
          fx.gfx.fillStyle(0x1e293b, 1);
          fx.gfx.fillCircle(x - Math.cos(a) * 7,
            y - Math.sin(a) * 7, 12);
        }
      };
      fx.tick = tick;
      fx.cleanup = () => scene.events.off('update', tick);
      scene.events.on('update', tick);
      this._haloFx = fx;
    }
    const fx = this._haloFx;
    fx.angle = angle; fx.radius = radius; fx.moons = moons;
    fx.durMs = durMs;
    fx.expiresAt = scene.time.now + durMs;
    fx.lastAt = scene.time.now;
    scene.time.removeEvent(fx.expiry);
    fx.expiry = scene.time.delayedCall(durMs, () =>
      this.ghostMoonHaloExpire({ haloId: id }));
    fx.tick();
    this._haloSeen = { id, radius, moons, at: scene.time.now };
  }

  ghostMoonHaloExpire({ haloId: id }) {
    const fx = this._haloFx;
    if (!fx || fx.id !== id) return;
    this._haloFx = null;
    this.scene?.time?.removeEvent(fx.expiry);
    fx.cleanup?.();
    this._destroyGhostFx(fx.gfx);
    this._haloExpireSeen = { id,
      at: this.scene?.time?.now ?? 0 };
  }

  // Lantern Sentry: placed-lantern mirror. One lantern per
  // ghost (a relocate packet replaces it); local expiry at
  // durMs if the expire packet is lost. Display-only.
  ghostLanternSentry({ sentryId: id, x, y, radius, durMs }) {
    const scene = this.scene;
    if (!scene?.add) return;
    if (this._sentryFx && this._sentryFx.id !== id) {
      this.ghostLanternSentryExpire(
        { sentryId: this._sentryFx.id });
    }
    if (!this._sentryFx) {
      const gfx = scene.add.graphics().setDepth(854)
        .setAlpha(0.8);
      this._trackGhostFx(gfx);
      const fx = { gfx, id, x, y, radius, durMs,
        expiresAt: 0, lastShot: null };
      const tick = () => {
        if (!fx.gfx?.active) return;
        const now = scene.time.now;
        const frac = Math.max(0, Math.min(1,
          (fx.expiresAt - now) / fx.durMs));
        fx.gfx.clear();
        fx.gfx.lineStyle(2, 0xfbbf24, 0.4);
        fx.gfx.strokeCircle(fx.x, fx.y, fx.radius);
        fx.gfx.lineStyle(4, 0xfbbf24, 0.9);
        fx.gfx.beginPath();
        fx.gfx.arc(fx.x, fx.y, fx.radius, -Math.PI / 2,
          -Math.PI / 2 + frac * Math.PI * 2, false);
        fx.gfx.strokePath();
        if (fx.lastShot && now - fx.lastShot.at < 140) {
          fx.gfx.lineStyle(3, 0xfde68a, 0.9);
          fx.gfx.lineBetween(fx.x, fx.y - 18,
            fx.lastShot.x, fx.lastShot.y);
        }
        fx.gfx.fillStyle(0x44403c, 1);
        fx.gfx.fillRect(fx.x - 4, fx.y - 6, 8, 34);
        fx.gfx.fillStyle(0x78350f, 1);
        fx.gfx.fillRect(fx.x - 13, fx.y - 34, 26, 30);
        fx.gfx.fillStyle(0xfde68a, 1);
        fx.gfx.fillCircle(fx.x, fx.y - 19, 9);
        fx.gfx.fillStyle(0xf59e0b, 1);
        fx.gfx.fillTriangle(fx.x - 16, fx.y - 34,
          fx.x + 16, fx.y - 34, fx.x, fx.y - 48);
      };
      fx.tick = tick;
      fx.cleanup = () => scene.events.off('update', tick);
      scene.events.on('update', tick);
      this._sentryFx = fx;
    }
    const fx = this._sentryFx;
    fx.x = x; fx.y = y; fx.radius = radius; fx.durMs = durMs;
    fx.expiresAt = scene.time.now + durMs;
    scene.time.removeEvent(fx.expiry);
    fx.expiry = scene.time.delayedCall(durMs, () =>
      this.ghostLanternSentryExpire({ sentryId: id }));
    fx.tick();
    this._sentrySeen = { id, radius, at: scene.time.now };
  }

  ghostLanternSentryShot({ from, to }) {
    const scene = this.scene;
    if (!scene?.add) return;
    if (this._sentryFx) {
      this._sentryFx.lastShot = { x: to.x, y: to.y,
        at: scene.time.now };
      this._sentryFx.tick();
    }
    this._sentryShotSeen = { at: scene.time.now };
  }

  ghostLanternSentryExpire({ sentryId: id }) {
    const fx = this._sentryFx;
    if (!fx || fx.id !== id) return;
    this._sentryFx = null;
    this.scene?.time?.removeEvent(fx.expiry);
    fx.cleanup?.();
    this._destroyGhostFx(fx.gfx);
    this._sentryExpireSeen = { id,
      at: this.scene?.time?.now ?? 0 };
  }

  ghostChimeBell({ chimeId: id, x, y, radius, durMs }) {
    const scene = this.scene;
    if (!scene?.add) return;
    this.ghostChimeBellExpire({ chimeId: this._chimeFx?.id });
    const gfx = scene.add.graphics().setDepth(854)
      .setAlpha(0.8);
    this._trackGhostFx(gfx);
    const fx = { gfx, id, x, y, radius,
      startedAt: scene.time.now, durMs };
    const tick = () => {
      if (!fx.gfx?.active) return;
      if (this.isDead || this.isDowned) {
        this.ghostChimeBellExpire({ chimeId: id }); return;
      }
      const frac = Math.min(1,
        (scene.time.now - fx.startedAt) / fx.durMs);
      fx.gfx.clear();
      fx.gfx.lineStyle(2, 0xfde68a, 0.35)
        .strokeCircle(fx.x, fx.y, fx.radius);
      fx.gfx.lineStyle(6, 0xfde68a, 0.9)
        .strokeCircle(fx.x, fx.y,
          Math.max(8, fx.radius * frac));
    };
    fx.tick = tick;
    fx.cleanup = () => scene.events.off('update', tick);
    scene.events.on('update', tick);
    fx.expiry = scene.time.delayedCall(durMs, () =>
      this.ghostChimeBellExpire({ chimeId: id }));
    this._chimeFx = fx;
    tick();
    this._chimeSeen = { id, radius, at: scene.time.now };
  }
  ghostChimeBellExpire({ chimeId: id }) {
    const fx = this._chimeFx;
    if (!fx || (id != null && fx.id !== id)) return;
    this._chimeFx = null;
    this.scene?.time?.removeEvent(fx.expiry);
    fx.cleanup?.();
    this._destroyGhostFx(fx.gfx);
    this._chimeExpireSeen = { id,
      at: this.scene?.time?.now ?? 0 };
  }

  ghostStaticNet({ netId: id, x, y, radius, durMs }) {
    const scene = this.scene;
    if (!scene?.add) return;
    this.ghostStaticNetExpire({ netId: this._netFx?.id });
    const gfx = scene.add.graphics().setDepth(854)
      .setAlpha(0.8);
    this._trackGhostFx(gfx);
    const fx = { gfx, id, x, y, radius,
      startedAt: scene.time.now, durMs };
    const tick = () => {
      if (!fx.gfx?.active) return;
      if (this.isDead || this.isDowned) {
        this.ghostStaticNetExpire({ netId: id }); return;
      }
      fx.gfx.clear();
      fx.gfx.lineStyle(3, 0x67e8f9, 0.85)
        .strokeCircle(fx.x, fx.y, fx.radius);
      fx.gfx.lineStyle(2, 0x67e8f9, 0.4);
      for (let i = -2; i <= 2; i++) {
        const off = i * fx.radius / 3;
        const half = Math.sqrt(Math.max(0,
          fx.radius ** 2 - off ** 2));
        fx.gfx.lineBetween(fx.x - half, fx.y + off,
          fx.x + half, fx.y + off);
        fx.gfx.lineBetween(fx.x + off, fx.y - half,
          fx.x + off, fx.y + half);
      }
    };
    fx.tick = tick;
    fx.cleanup = () => scene.events.off('update', tick);
    scene.events.on('update', tick);
    fx.expiry = scene.time.delayedCall(durMs, () =>
      this.ghostStaticNetExpire({ netId: id }));
    this._netFx = fx;
    tick();
    this._netSeen = { id, radius, at: scene.time.now };
  }
  ghostStaticNetExpire({ netId: id }) {
    const fx = this._netFx;
    if (!fx || (id != null && fx.id !== id)) return;
    this._netFx = null;
    this.scene?.time?.removeEvent(fx.expiry);
    fx.cleanup?.();
    this._destroyGhostFx(fx.gfx);
    this._netExpireSeen = { id,
      at: this.scene?.time?.now ?? 0 };
  }
  ghostEchoLance({ lanceId: id, from, to, durMs }) {
    const scene = this.scene;
    if (!scene?.add) return;
    this.ghostEchoLanceExpire({ lanceId: this._lanceFx?.id });
    const gfx = scene.add.graphics().setDepth(854)
      .setAlpha(0.8);
    this._trackGhostFx(gfx);
    const fx = { gfx, id, from, to,
      startedAt: scene.time.now, durMs };
    const tick = () => {
      if (!fx.gfx?.active) return;
      if (this.isDead || this.isDowned) {
        this.ghostEchoLanceExpire({ lanceId: id }); return;
      }
      const frac = Math.min(1,
        (scene.time.now - fx.startedAt) / fx.durMs);
      fx.gfx.clear();
      fx.gfx.lineStyle(frac > 0.75 ? 9 : 4, 0xede9fe,
        0.4 + 0.55 * frac)
        .lineBetween(fx.from.x, fx.from.y, fx.to.x, fx.to.y);
    };
    fx.tick = tick;
    fx.cleanup = () => scene.events.off('update', tick);
    scene.events.on('update', tick);
    fx.expiry = scene.time.delayedCall(durMs, () =>
      this.ghostEchoLanceExpire({ lanceId: id }));
    this._lanceFx = fx;
    tick();
    this._lanceSeen = { id, at: scene.time.now };
  }
  ghostEchoLanceExpire({ lanceId: id }) {
    const fx = this._lanceFx;
    if (!fx || (id != null && fx.id !== id)) return;
    this._lanceFx = null;
    this.scene?.time?.removeEvent(fx.expiry);
    fx.cleanup?.();
    this._destroyGhostFx(fx.gfx);
    this._lanceExpireSeen = { id,
      at: this.scene?.time?.now ?? 0 };
  }
  ghostSpoolThread({ to }) {
    const scene = this.scene;
    if (!scene?.add) return;
    if (!this._spoolFx) {
      const gfx = scene.add.graphics().setDepth(854)
        .setAlpha(0.8);
      this._trackGhostFx(gfx);
      this._spoolFx = { gfx };
    }
    const fx = this._spoolFx;
    fx.gfx.clear();
    if (to && !this.isDead && !this.isDowned) {
      fx.gfx.lineStyle(4, 0x7dd3fc, 0.9)
        .lineBetween(this.x, this.y - 10, to.x, to.y);
      fx.gfx.fillStyle(0xe0f2fe, 1).fillCircle(to.x, to.y, 8);
    }
    scene.time.removeEvent(fx.expiry);
    fx.expiry = scene.time.delayedCall(350, () =>
      this.ghostSpoolThreadEnd({}));
    this._spoolSeen = { at: scene.time.now };
  }
  ghostSpoolThreadEnd() {
    const fx = this._spoolFx;
    if (!fx) return;
    this._spoolFx = null;
    this.scene?.time?.removeEvent(fx.expiry);
    this._destroyGhostFx(fx.gfx);
    this._spoolEndSeen = { at: this.scene?.time?.now ?? 0 };
  }

  // Starling Volley marks: streamed lock rings (350ms local
  // expiry per packet, gale precedent) + volley shards
  // tweened to their mark points. Display-only.
  ghostStarlingLock({ marks }) {
    const scene = this.scene;
    if (!scene?.add) return;
    if (!this._starlingFx) {
      const gfx = scene.add.graphics().setDepth(856)
        .setAlpha(0.8);
      this._trackGhostFx(gfx);
      this._starlingFx = { gfx };
    }
    const fx = this._starlingFx;
    fx.gfx.clear();
    for (const m of marks) {
      fx.gfx.lineStyle(3, 0xa5b4fc, 0.95);
      fx.gfx.strokeCircle(m.x, m.y, 30);
      fx.gfx.fillStyle(0xa5b4fc, 1);
      fx.gfx.fillCircle(m.x, m.y - 30, 5);
      fx.gfx.lineStyle(1, 0xa5b4fc, 0.35);
      fx.gfx.lineBetween(this.x, this.y - 24, m.x, m.y);
    }
    scene.time.removeEvent(fx.expiry);
    fx.expiry = scene.time.delayedCall(350, () => {
      fx.gfx?.clear();
    });
    this._starlingSeen = { marks: marks.length,
      at: scene.time.now };
  }

  ghostStarlingVolley({ shards }) {
    const scene = this.scene;
    if (!scene?.add) return;
    if (this._starlingFx) this._starlingFx.gfx?.clear();
    for (const sh of shards) {
      const g = scene.add.graphics().setDepth(856)
        .setAlpha(0.8);
      this._trackGhostFx(g);
      const obj = { x: sh.from.x, y: sh.from.y };
      const draw = () => {
        if (!g.active) return;
        const a = Math.atan2(sh.to.y - obj.y,
          sh.to.x - obj.x);
        g.clear();
        g.fillStyle(0xa5b4fc, 0.35);
        g.fillCircle(obj.x, obj.y, 13);
        g.fillStyle(0xe0e7ff, 1);
        g.fillTriangle(
          obj.x + Math.cos(a) * 16, obj.y + Math.sin(a) * 16,
          obj.x + Math.cos(a + 2.5) * 10,
          obj.y + Math.sin(a + 2.5) * 10,
          obj.x + Math.cos(a - 2.5) * 10,
          obj.y + Math.sin(a - 2.5) * 10);
      };
      draw();
      const dist = Math.hypot(sh.to.x - sh.from.x,
        sh.to.y - sh.from.y);
      scene.tweens.add({
        targets: obj, x: sh.to.x, y: sh.to.y,
        duration: Math.max(120, dist / 620 * 1000),
        ease: 'Cubic.easeIn', onUpdate: draw,
        onComplete: () => this._destroyGhostFx(g),
      });
    }
    this._starlingVolleySeen = { shards: shards.length,
      at: scene.time.now };
  }


  makeChatBubble(message) {
    if (!this.chatBubble) {
      this.chatBubble = new ChatBubble(this.scene, 0, -this.sprite.displayHeight / 2 - 60, message);
      this.add(this.chatBubble); // Add chat bubble as a child
      this.chatBubble.setDepth(4);
    } else {
      this.chatBubble.updateMessage(message, this.scene);
    }
  }
}