import GameManager from "../things/GameManager.js";
import NetworkManager from "../things/NetworkManager.js";
import { getRank } from "../things/RankSystem.js";
import { isTouchDevice, loadTouchSettings } from "../domStuff/TouchControls.js";
import { minimapBox } from "../domStuff/minimap.js";
import { activeSynergyName } from "../things/synergyRuntime.js";

// Reads env(safe-area-inset-*) — 0 on devices without a notch. The
// Phaser canvas is full-bleed (viewport-fit=cover), so HUD elements
// can sit under a notch / home bar: the left HUD column (score /
// shard counter / health bar) in landscape, and the boss edge-
// indicator strips (boss14-17) on whichever edge they hug. Cached;
// resetSafeAreaCache() runs on resize since rotating the phone
// changes which edge has the inset.
let _safeInsetsCache = null;
export function safeAreaInsets() {
    if (_safeInsetsCache !== null) return _safeInsetsCache;
    const insets = { top: 0, right: 0, bottom: 0, left: 0 };
    try {
        // One probe per side: a fixed 0x0 box with both left and
        // right set is over-constrained (right loses in LTR), so
        // each side is measured on its own. Unsupported browsers
        // ignore the env() assignment and keep the 0 offset.
        for (const side of ['top', 'right', 'bottom', 'left']) {
            const probe = document.createElement('div');
            probe.style.cssText = 'position:fixed;width:0;height:0;visibility:hidden;pointer-events:none;';
            probe.style[side] = `env(safe-area-inset-${side}, 0px)`;
            document.body.appendChild(probe);
            const r = probe.getBoundingClientRect();
            insets[side] = side === 'left' ? r.left
                : side === 'top' ? r.top
                : side === 'right' ? window.innerWidth - r.right
                : window.innerHeight - r.bottom;
            probe.remove();
        }
        for (const side of Object.keys(insets)) {
            if (!Number.isFinite(insets[side]) || insets[side] < 0) {
                insets[side] = 0;
            }
        }
    } catch { /* keep zeros */ }
    _safeInsetsCache = insets;
    return insets;
}
export function safeAreaLeft() {
    return safeAreaInsets().left;
}
function resetSafeAreaCache() {
    _safeInsetsCache = null;
}

// Height of the touch action-button cluster (#tc-actions in
// touchControls.css: 190px tall, 16px off the bottom, scaled by the touch
// Size setting) plus a margin. Used to lift the Slot 2 weapon icon above
// the buttons on touch devices; 0 on desktop.
// Boss Arena menu button footprint (DOM, BossArena.js
// placeMenuBtn), or null outside the arena. Boss-bar layout
// clears it like the minimap.
function arenaBtnBox() {
    const el = document.getElementById('boss-arena-menubtn');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width) return null;
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
}

function touchClusterLift() {
    if (!isTouchDevice()) return 0;
    // Clamped reader: a raw size here bypassed TouchControls' clamp,
    // so a corrupted blob could lift the icon far off-screen.
    return Math.ceil(16 + 190 * loadTouchSettings().size) + 8;
}

export default class PlayerUI extends Phaser.Scene {
    constructor() {
        super('PlayerUI');
        this.player = null;
        this.gameScene = null;
    }
    init(data) {
        // init runs on every level load (setupPlayer re-calls it manually
        // when PlayerUI is already active), so each call hands this scene a
        // fresh player — but the previous player's handlers were never
        // detached, leaving orphaned listeners on every discarded player.
        // Replace (not stack), same convention as Inventory's Day 23 fix:
        // detach from the old player first, then subscribe to the new one.
        if (this.player && this._healthHandler) {
            this.player.off('updateHealth', this._healthHandler);
        }
        if (this.player && this._moneyHandler) {
            this.player.off('moneyChanged', this._moneyHandler);
        }
        this.player = data.player;
        this.gameScene = data.gameScene;
        this.player.playerUI = this;

        this.healthBoxUpdate(this.player.health, this.player.healthMax);
        this._healthHandler = (health, max) => {
            this.healthBoxUpdate(health, max)
        };
        this._moneyHandler = (v) => {
            const money = GameManager.power.money
            if (this.scoreText) this.scoreText.text = 'Source: ' + (money) + '\n' + getRank(money);
        };
        this.player.on('updateHealth', this._healthHandler);
        this.player.on('moneyChanged', this._moneyHandler);
        // A leftover boss bar from a previous level must not survive a restart.
        this.duoBarsActive = false;
        this.hideBossBar();
        // Same for the shard HUD: shard levels rebuild it below, other
        // levels show nothing.
        this.hideShardHud();
        this.setupShardHud();
    }

    create() {
        // Editor play-test snap-back stops this scene (it otherwise
        // lives forever, re-init'd per level): display objects from
        // the previous run were destroyed on shutdown, so every
        // cached reference must go or setWeaponIcon/healthBoxUpdate
        // touch dead objects ('sys' of undefined). Nulling here —
        // before init's handlers can fire — makes stop/start safe.
        this.leftWeaponIcon = null;
        this.rightWeaponIcon = null;
        this.leftWeaponBox = null;
        this.rightWeaponBox = null;
        this.synergyBadge = null;
        this._synergyBadgeName = undefined;
        this.scoreText = null;
        this.fpsText = null;
        this.healthBg = null;
        this.healthBox = null;
        this.textBox = null;
        this._cdLeft = undefined;
        this._cdRight = undefined;
        this.events.once('shutdown', () => {
            this.leftWeaponIcon = null;
            this.rightWeaponIcon = null;
            this.leftWeaponBox = null;
            this.rightWeaponBox = null;
            this.synergyBadge = null;
            this.scoreText = null;
            this.fpsText = null;
            this.healthBg = null;
            this.healthBox = null;
            this.textBox = null;
            this.scale.off('resize', this.resizeUI, this);
        });
        this.visible = true;
        this.chatting = false;
        this.playerList = [];
        this.network = NetworkManager.instance;
        this.playerHealthBGMap = {};
        this.playerHealthMap = {};
        this.playerTextMap = {}; // Object to hold playerId => textObject

        this.setWeaponIcon(this.player.leftWeapon.name, 0);
        // Slot 2 can be empty — same null class as the WHIP/pointer fixes
        // (Player.js guards this.rightWeapon in its hot paths).
        if (this.player.rightWeapon) {
            this.setWeaponIcon(this.player.rightWeapon.name, 1);
        }

        this.leftWeaponBox = this.add.graphics().setDepth(1);
        this.rightWeaponBox = this.add.graphics().setDepth(1);

        // Synergy badge (Pillar 2): a small bottom-center pill
        // naming the active pair synergy; flashes the proc name
        // on a proc. Sized for 360px portrait: 12px text, capped
        // width via wordWrap, clear of both weapon icons (48px
        // each side) and lifted above the touch cluster on touch
        // devices like the Slot 2 icon.
        this.synergyBadge = this.add.text(
            this.scale.width / 2,
            this.scale.height - 6 - touchClusterLift(), '', {
                fontSize: '12px', color: '#facc15',
                fontStyle: 'bold', align: 'center',
                backgroundColor: 'rgba(10,10,20,0.72)',
                padding: { x: 8, y: 3 },
                stroke: '#000000', strokeThickness: 3,
                wordWrap: { width: 220 },
            }).setOrigin(0.5, 1).setScrollFactor(0).setDepth(1000);
        this._synergyBadgeName = undefined;
        this._synergyFlashUntil = 0;



        this.fpsText = this.add.text(0, 0, '', { font: '24px Courier' });
        this.fpsText.setScrollFactor(0);
        this.time.addEvent({
            delay: 200,
            loop: true,
            callback: () => {
                let hardwareAccellWarning = '';
                if (this.game.loop.actualFps < 30) {
                    hardwareAccellWarning = '   TURN ON HARDWARE ACCELERATION!!';
                    this.fpsText.setColor('#FF0000');
                }
                this.fpsText.setText(`FPS: ${Math.floor(this.game.loop.actualFps)}` + hardwareAccellWarning
                    + '\nLoc: ' + Math.round(this.player.x) + ', ' + Math.round(this.player.y));
            }
        });

        this.scoreText = this.add.text(this.hudLeft() + 10, 50, 'Source: ' + GameManager.power.money + '\n' + getRank(GameManager.power.money), {
            fontSize: '32px',
            color: '#4fffff'
        });
        this.scoreText.setScrollFactor(0);


        this.textBoxX = this.scale.width / 2
        this.textBoxY = this.scale.height / 2 + 100;

        this.scale.on('resize', this.resizeUI, this);

        this.time.addEvent({
            delay: 1000,
            loop: true,
            callback: () => this.updatePlayerList()
        });
        this.network.on('healthChanged', () => {
            this.updatePlayerList();
        })

    }

    update() {
        super.update();
        this.cooldownRed(true);
        this.cooldownRed(false);
        this.updateBossBar();
        this.updateSynergyBadge();
    }

    // Badge shows the active pair synergy name; a proc flash
    // (flashSynergyBadge) overrides it briefly. Cheap: only
    // touches the text object when the shown string changes.
    updateSynergyBadge() {
        if (!this.synergyBadge?.active) return;
        const flashing = this.time.now < (this._synergyFlashUntil ?? 0);
        const name = flashing ? this._synergyFlashName
            : activeSynergyName(this.gameScene);
        if (name === this._synergyBadgeName) return;
        this._synergyBadgeName = name;
        this.synergyBadge.setText(name ? `✦ ${name}` : '');
        this.synergyBadge.setVisible(!!name);
        this.synergyBadge.setColor(flashing ? '#ffffff' : '#facc15');
    }

    flashSynergyBadge(name) {
        if (!this.synergyBadge?.active || !name) return;
        this._synergyFlashName = name;
        this._synergyFlashUntil = this.time.now + 1400;
        this._synergyBadgeName = undefined; // force redraw
        this.updateSynergyBadge();
        this.tweens.killTweensOf(this.synergyBadge);
        this.synergyBadge.setScale(1.25);
        this.tweens.add({
            targets: this.synergyBadge, scale: 1, duration: 260,
            ease: 'Cubic.easeOut',
        });
    }

    // Left HUD column x offset: score text, shard counter, and health
    // bar all clear a landscape notch via the safe-area probe. 0 on
    // notch-less devices, so Josh's layout is unchanged there.
    hudLeft() {
        return safeAreaLeft();
    }

    // ---- Boss HP bar: big, top-center, only visible while a boss fight is
    // live. The boss calls showBossBar on activate and hideBossBar on
    // death/deactivate; update() keeps the fill current and drops the bar
    // if the boss is gone.
    //
    // Narrow screens: the 60px touch pause button sits top-right, so the
    // bar centers in the space left of it instead of true center (where
    // it would render underneath the button). Desktop widths keep cx at
    // true center — unchanged.
    bossBarCx() {
        return this.bossBarLayout().cx;
    }

    bossBarW() {
        return this.bossBarLayout().w;
    }

    // Bar center + width together, because the minimap (top-right
    // DOM overlay) can claim part of the top band: when its box
    // reaches into the bar's vertical range, the bar fits in the
    // space left of it instead of sliding underneath. Narrow
    // portrait puts the minimap below the health bar (top 184), so
    // it never constrains the bar there; wide desktop spans clear
    // it entirely and keep the original layout.
    bossBarLayout() {
        const w = this.scale.width;
        let cx = w < 520 ? (w - 84) / 2 : w / 2;
        let bw = Math.min(600, w < 520 ? w - 84 : w - 40);
        const box = minimapBox();
        if (box && box.top < 180 && cx + bw / 2 > box.left - 8) {
            const right = box.left - 8;
            bw = Math.min(bw, right - 20);
            cx = 20 + bw / 2;
        }
        // Same for the Boss Arena menu button (top row, wide):
        // the bar fits left of it instead of under it.
        const btn = arenaBtnBox();
        if (btn && btn.top < 180 && cx + bw / 2 > btn.left - 8) {
            const right = btn.left - 8;
            bw = Math.min(bw, right - 20);
            cx = 20 + bw / 2;
        }
        return { cx, w: Math.max(80, bw) };
    }

    // Place the bar relative to the actual HUD text bounds, not a
    // width breakpoint: wherever the bar's horizontal span overlaps
    // the FPS/Loc debug text or the Source/title line, it drops
    // below the lowest overlapping text (label included). Wide
    // desktop spans clear both and keep the original y. The race
    // timer (game scene, top-right, 44px) is accounted by its
    // known box: right-aligned, ~52px tall.
    bossBarY(cx, w) {
        let y = 28;
        const left = cx - w / 2;
        const right = cx + w / 2;
        const boxes = [];
        for (const t of [this.fpsText, this.scoreText]) {
            if (t?.getBounds) boxes.push(t.getBounds());
        }
        boxes.push({ left: this.scale.width - 220, right: this.scale.width, bottom: 52 });
        // Minimap footprint, when it reaches into the bar's band
        // (bossBarLayout already shrinks the bar clear of it; this
        // is the belt-and-braces drop-below if they still overlap).
        const box = minimapBox();
        if (box && box.top < 180) boxes.push(box);
        const btn = arenaBtnBox();
        if (btn && btn.top < 180) boxes.push(btn);
        for (const b of boxes) {
            if (b.right > left && b.left < right) {
                y = Math.max(y, b.bottom + 34);
            }
        }
        return y;
    }

    // ---- Boss edge-indicator strips (boss14-17): screen-space
    // telegraph strips hugging an edge when the hazard is
    // off-camera. Their fixed offsets (y=72, x=26, top y=21)
    // crossed the boss bar / top HUD on narrow screens and
    // ignored notches, so the geometry lives here next to the
    // bar layout it must clear. Strip is 10px thick with
    // chevrons reaching 22px toward the hazard edge from the
    // strip centre; every centre below keeps strip + chevrons
    // inside the safe area and clear of the boss bar.
    safeAreaInsets() { return safeAreaInsets(); }

    // Centre y for a top strip: below the boss bar (bar bottom
    // + chevron reach + margin), never inside the top inset.
    // Computed from the bar LAYOUT even when no bar is shown, so
    // the strip does not jump when the bar appears/disappears.
    edgeStripTop() {
        const { cx, w } = this.bossBarLayout();
        const barBottom = this.bossBarY(cx, w) + 11;
        return Math.max(safeAreaInsets().top + 27, barBottom + 28);
    }

    // Centre y for a bottom strip: the old H-72, pushed up past
    // a home-bar inset when there is one.
    edgeStripBottom() {
        return this.scale.height
            - Math.max(72, safeAreaInsets().bottom + 27);
    }

    // Centre x for left/right strips: the old 26px, pushed in
    // past a landscape notch when there is one.
    edgeStripLeft() {
        return Math.max(26, safeAreaInsets().left + 24);
    }

    edgeStripRight() {
        return this.scale.width
            - Math.max(26, safeAreaInsets().right + 24);
    }

    // Tag-Team Duo (Arena 3.0): BossArena owns a stacked dual
    // DOM bar pair while two arena bosses are live. While it is
    // up, the single canvas bar stays down so the two never
    // stack on each other; showBossBar returns false and the
    // boss's per-frame bar check retries, so the survivor's
    // single bar returns on its own when the duo ends.
    setDuoBarsActive(active) {
        this.duoBarsActive = !!active;
        if (this.duoBarsActive) this.hideBossBar();
    }

    showBossBar(boss, label = 'BOSS') {
        if (this.duoBarsActive) return false;
        // Two bosses can be live at once (the Bombardier sits ~544px
        // from the Iron Warden, both inside the 900px bar range): only
        // the nearest active boss owns the bar, so the Warden's bar
        // can't take over the mini-boss fight. Returns whether this boss
        // owns the bar now — callers keep their barVisible flag in sync
        // with it. A dead owner's bar never blocks a live boss.
        if (this._boss && this._boss !== boss) {
            const curDead = this._boss.dead;
            const curD = this._boss.distanceToPlayer?.() ?? Infinity;
            const newD = boss.distanceToPlayer?.() ?? Infinity;
            if (!curDead && newD >= curD) return false;
        }
        if (this._boss === boss) return true;
        this._destroyBossBar();
        this._boss = boss;
        const w = this.bossBarW();
        const cx = this.bossBarCx();
        const barY = this.bossBarY(cx, w);
        this.bossBarBg = this.add.rectangle(cx, barY, w, 22, 0x000000, 0.7)
            .setScrollFactor(0).setDepth(1000);
        this.bossBar = this.add.rectangle(cx - (w - 4) / 2, barY, w - 4, 16, 0xcc22cc, 1)
            .setOrigin(0, 0.5).setScrollFactor(0).setDepth(1001);
        this.bossBarWidth = w - 4;
        this.bossText = this.add.text(cx, barY - 22, label, {
            fontSize: '18px',
            color: '#ff66ff',
            fontStyle: 'bold',
            stroke: '#000000',
            strokeThickness: 4,
        }).setOrigin(0.5, 0).setScrollFactor(0).setDepth(1001);
        this.updateBossBar();
        return true;
    }

    updateBossBar() {
        if (this.duoBarsActive) {
            if (this._boss) this.hideBossBar();
            return;
        }
        if (!this._boss || this._boss.dead || !this.bossBar) {
            if (this._boss) this.hideBossBar();
            return;
        }
        const frac = Phaser.Math.Clamp(this._boss.health / this._boss.maxHealth, 0, 1);
        this.bossBar.setScale(frac, 1);
    }

    hideBossBar(boss) {
        // A boss only hides the bar it owns: the Bombardier's death
        // used to hide the Warden's bar mid-fight. A no-arg call (level
        // init, or the dead-owner sweep in updateBossBar) still clears
        // unconditionally.
        if (boss && this._boss && this._boss !== boss) return;
        this._boss = null;
        this._destroyBossBar();
    }

    _destroyBossBar() {
        this.bossBarBg?.destroy();
        this.bossBar?.destroy();
        this.bossText?.destroy();
        this.bossBarBg = null;
        this.bossBar = null;
        this.bossText = null;
    }

    // ---- Shard counter + completion banner (Flowline). Levels with
    // collectible shards set `shardTotal` and `levelShardsFound()` on the
    // game scene (LevelFlow does); every other level shows nothing. The
    // data model is untouched — counts still come from
    // GameManager.collectedItems.
    setupShardHud() {
        const gs = this.gameScene;
        this.shardTotal = gs?.shardTotal ?? 0;
        if (!this.shardTotal) return;
        const found = gs.levelShardsFound?.() ?? 0;
        // Left HUD column: score (y=50, two 32px lines ends ~130), health
        // bar (y=150, 25 tall ends at 175) — so the counter sits BELOW the
        // bar at y=186 instead of overlapping it. "◆ 12/12" at 22px is
        // ~100px wide, fits a 360px screen. The x clears a landscape notch
        // via hudLeft() (0 on notch-less devices).
        this.shardText = this.add.text(this.hudLeft() + 12, 186, `◆ ${found}/${this.shardTotal}`, {
            fontSize: '22px',
            color: '#00ffff',
            fontStyle: 'bold',
            stroke: '#003333',
            strokeThickness: 4,
        }).setScrollFactor(0).setDepth(1000);
    }

    updateShardHud() {
        if (!this.shardText) return;
        const found = this.gameScene?.levelShardsFound?.() ?? 0;
        this.shardText.setText(`◆ ${found}/${this.shardTotal}`);
    }

    hideShardHud() {
        this.shardText?.destroy();
        this.shardText = null;
        this.shardBanner?.destroy();
        this.shardBanner = null;
        this.shardTotal = 0;
    }

    // "FLOWLINE COMPLETE!" — centered (clear of notch/cutout edges), sized
    // to fit a 360px phone, fades out after a few seconds. Levels with
    // their own completion text set `shardBannerText` on the game scene
    // (World1 does); Flowline's label is the default.
    showShardBanner() {
        this.shardBanner?.destroy();
        const w = this.scale.width, h = this.scale.height;
        const size = Math.max(20, Math.min(36, Math.floor(w / 12)));
        const label = this.gameScene?.shardBannerText ?? 'FLOWLINE COMPLETE!';
        this.shardBanner = this.add.text(w / 2, h * 0.35, label, {
            fontSize: `${size}px`,
            color: '#ffff00',
            fontStyle: 'bold',
            stroke: '#000000',
            strokeThickness: 6,
        }).setOrigin(.5).setScrollFactor(0).setDepth(1001);
        this.tweens.add({
            targets: this.shardBanner,
            alpha: 0,
            delay: 2500,
            duration: 900,
            onComplete: () => {
                this.shardBanner?.destroy();
                this.shardBanner = null;
            },
        });
    }

    resizeUI(gamesize) {
        const { width, height } = gamesize;
        // Rotation can move the notch to a different edge — recompute.
        resetSafeAreaCache();
        // The cooldown overlay is drawn in absolute icon coordinates, so
        // a resize moves the icons out from under the cached fill —
        // force both slots to redraw on the next frame.
        this._cdLeft = undefined;
        this._cdRight = undefined;
        if (this.scoreText) this.scoreText.x = this.hudLeft() + 10;
        if (this.shardText) this.shardText.x = this.hudLeft() + 12;
        if (this.healthBg) this.healthBg.x = this.hudLeft();
        if (this.healthBox) this.healthBox.x = this.hudLeft();
        if (!this.leftWeaponBox || !this.leftWeaponIcon || !this.rightWeaponBox || !this.rightWeaponIcon) return;
        this.leftWeaponBox.y = height;
        this.leftWeaponIcon.y = height;
        this.rightWeaponBox.x = width;
        // Touch: the Slot 2 icon lives above the action-button cluster
        // (see touchClusterLift); desktop keeps it bottom-right.
        this.rightWeaponBox.y = height - touchClusterLift();
        this.rightWeaponIcon.x = width;
        this.rightWeaponIcon.y = height - touchClusterLift();
        this.textBoxX = width / 2;
        this.textBoxY = height / 2 + 100;
        if (this.synergyBadge) {
            this.synergyBadge.setPosition(width / 2,
                height - 6 - touchClusterLift());
        }
        // Keep the boss bar fitted if the window/phone rotates
        // mid-fight: center, width, AND height all recalculate
        // (portrait<->landscape changes which HUD text the bar must
        // drop below, and where the minimap sits).
        if (this.bossBarBg && this.bossBar) {
            const { cx, w: bw } = this.bossBarLayout();
            const barY = this.bossBarY(cx, bw);
            this.bossBarBg.setPosition(cx, barY).setSize(bw, 22);
            this.bossBarWidth = bw - 4;
            this.bossBar.setPosition(cx - this.bossBarWidth / 2, barY)
                .setSize(this.bossBarWidth, 16);
            if (this.bossText) this.bossText.setPosition(cx, barY - 22);
            this.updateBossBar();
        }
    }

    setWeaponIcon(name = 'shurikan', slot = 0) {
        const icon = name + 'icon'
        if (slot === 0) {
            if (!this.leftWeaponIcon) {
                this.leftWeaponIcon = this.add.image(0, this.scale.height, icon).setOrigin(0, 1).setScale(.5);
            } else {
                this.leftWeaponIcon.setTexture(icon)
            }
        } else {
            if (!this.rightWeaponIcon) {
                // Touch: lift the Slot 2 icon above the action-button
                // cluster, which otherwise covers it (see
                // touchClusterLift). Desktop keeps it bottom-right.
                this.rightWeaponIcon = this.add.image(this.scale.width, this.scale.height - touchClusterLift(), icon).setOrigin(1, 1).setScale(.5);
            } else {
                this.rightWeaponIcon.setTexture(icon)
            }
        }
    }

    cooldownRed(left) {
        const weaponBox = left ? this.leftWeaponBox : this.rightWeaponBox;
        const weaponIcon = left ? this.leftWeaponIcon : this.rightWeaponIcon;
        // Slot 2 can be empty; this runs every frame, so guard before touching.
        const weapon = left ? this.player.leftWeapon : this.player.rightWeapon;
        if (!weaponIcon || !weapon) return;
        // cdProgress is undefined until the first shot — treat as 0 (ready,
        // empty overlay), same as the comparisons below used to.
        const cdProgress = weapon.cdProgress ?? 0;
        const ready = cdProgress > .95;
        // This runs every frame but the overlay only moves while cooling
        // down, so redraw only when something visible changed: a different
        // weapon (a swap also changes the icon the fill is measured
        // against), the ready/clear state flipping, or the fill moving by
        // more than ~0.1px. The steady states (ready / never fired) draw
        // once and then stop marking the Graphics dirty every frame.
        const cache = left ? (this._cdLeft ??= {}) : (this._cdRight ??= {});
        if (cache.weapon === weapon && cache.ready === ready
            && Math.abs(cdProgress - cache.progress) < 0.002) return;
        cache.weapon = weapon;
        cache.ready = ready;
        cache.progress = cdProgress;
        if (ready) {
            weaponBox.clear();
            return;
        }
        weaponBox.clear();

        if (cdProgress > 0) {
            const fillHeight = cdProgress * weaponIcon.displayHeight;

            // fillX is based on the weapon icon origin
            const fillX = left
                ? weaponIcon.x
                : weaponIcon.x - weaponIcon.displayWidth;

            const fillY = weaponIcon.y - fillHeight;

            weaponBox.fillStyle(0xff0000, 0.5);
            weaponBox.fillRect(fillX, fillY, weaponIcon.displayWidth, fillHeight);
        }
    }

    openTextChat() {
        if (this.chatting) return;
        this.player.chatting = true;

        this.chatting = true;
        this.events.emit('chatting');

        if (!this.cache.html.exists('textchat')) {
            this.textBox = this.add.dom(this.textBoxX, this.textBoxY).createFromHTML(`
            <input 
            type="text" 
            id="textchat" 
            name="textchat" 
            placeholder="Chat.."
            maxlength="200"
            aria-label="Chat message"
            autocomplete="off"
            enterkeyhint="send"
            style="font-size: 20px; width: 300px; padding: 5px;" />
        `);
        } else {
            this.textBox = this.add.dom(this.textBoxX, this.textBoxY).createFromCache('textchat');
        }

        const input = this.textBox.node?.querySelector('#textchat');
        if (!input) {
            console.error('Input element not found!');
            // The chat never opened, so release the player too — without
            // this, player.chatting stays true and playerHandleInput
            // freezes all movement until the next scene restart.
            this.player.chatting = false;
            this.chatting = false;
            this.events.emit('doneChatting');
            return;
        }

        input.focus();
        this.inputFocused = true;
    }


    closeTextChat(message) {
        this.player.chatting = false;
        if (this.textBox) {
            this.textBox.destroy();
            this.textBox = null;
            this.inputFocused = false;
        }
        this.chatting = false;

        if (!message) return;

        this.player.makeChatBubble(message);


    }

    updatePlayerList() {
        const otherPlayers = this.network.otherPlayers;
        if (!otherPlayers) return;

        const activeIds = new Set();

        Object.entries(otherPlayers).forEach(([id, player], index) => {
            const playerId = String(id); // ensure string consistency
            // Rows start at y=220, not 200: the shard counter sits at
            // y=186 (~22px tall, ends ~208) in shard levels, and the
            // first row used to overlap it when other players were online.
            const yloc = index * 50 + 220;
            activeIds.add(playerId);
            if (this.playerHealthMap[playerId]) {
                const healthObj = this.playerHealthMap[playerId];
                const playerHealth = player.health || 0;
                const playerHealthMax = player.healthMax || 1; // Avoid division by zero
                const percentHealth = playerHealth / playerHealthMax;
                healthObj.width = percentHealth * 200;
            } else {
                const healthBG = this.add.rectangle(0, yloc, 200, 25, 0x000000, .7).setOrigin(0, 0);
                const healthObj = this.add.rectangle(0, yloc, 200, 25, 0x007700).setOrigin(0, 0);
                this.playerHealthMap[playerId] = healthObj;
                this.playerHealthBGMap[playerId] = healthBG;
            }

            if (this.playerTextMap[playerId]) {
                const textObj = this.playerTextMap[playerId];
                textObj.setText(player.nameText + ' - ' + player.money);
                textObj.setY(yloc);
                textObj.setColor(player.nameColor);
            } else {
                const textObj = this.add.text(0, yloc, player.nameText + ' - ' + player.money, {
                    fontSize: '25px',
                    fill: '#FFFFFF',
                    shadow: {
                        offsetX: -1,
                        offsetY: 1,
                        color: '#111111',
                        blur: true,
                        stroke: true,
                    }
                });
                this.playerTextMap[playerId] = textObj;
            }
        });

        // Clean up any removed players' text
        for (const id in this.playerTextMap) {
            if (!activeIds.has(id)) {
                this.playerTextMap[id]?.destroy();
                delete this.playerTextMap[id];
                this.playerHealthMap[id]?.destroy();
                delete this.playerHealthMap[id];
                this.playerHealthBGMap[id]?.destroy();
                delete this.playerHealthBGMap[id];
            }
        }
    }

    healthBoxUpdate(health, max) {
        // hx shifts the bar clear of a landscape notch (hudLeft); the
        // Graphics object is drawn at local coords and shifted via .x so
        // the per-frame fill math below stays unchanged.
        const hx = this.hudLeft();
        if (!this.healthBg) {
            this.healthBg = this.add.rectangle(0, 150, 300, 25, 0x000000, .8).setDepth(1).setOrigin(0, 0);
            this.healthBg.x = hx;
        }
        if (!this.healthBox) {
            this.healthBox = this.add.graphics().setDepth(2).fillStyle('0x00FF00', 1);
            this.healthBox.fillRect(0, 150, 300, 25);
            this.healthBox.x = hx;
        }
        const percentHealth = health / max;
        this.healthBox.clear();
        this.healthBox.fillStyle(0x00FF00, 1);
        this.healthBox.fillRect(0, 150, 300 * percentHealth, 25);
    }

}

