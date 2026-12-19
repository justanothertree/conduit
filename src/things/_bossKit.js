import BaseEnemy from "./_baseEnemy.js";
import { playSound } from "./soundUtils.js";

// Shared plumbing for the Yalo bosses 9-13 (Sniper, Flip, Swarm
// Conductor, Decoy, Reshuffler). Plain functions that take the boss,
// so each boss file still reads top-to-bottom like the Architect /
// Choreographer / Rememberer do. Nothing here touches the player's
// movement code: hazards only ever call the existing
// player.TakeDamage() (its normal knockback), and the one relocation
// helper (liftPlayerTo) is a plain setPosition used only to keep a
// player out of freshly-built geometry.

// Arena from the tilemap: floor under the spawn point, the first solid
// column left/right at mid height, ceiling above. Same probe as the
// Rememberer (boss8).
export function computeArena(boss, sx, sy) {
    const walls = boss.scene.walls;
    const solid = (px, py) => { const t = walls?.getTileAtWorldXY(px, py); return !!(t && t.index !== -1); };
    let ground = null;
    if (walls) for (let py = sy; py < sy + 1200; py += 8) {
        if (solid(sx, py)) { ground = walls.getTileAtWorldXY(sx, py).pixelY; break; }
    }
    boss.groundTop = ground ?? (sy + 200);
    const probeY = boss.groundTop - 160;
    let left = sx - 560, right = sx + 560;
    if (walls) {
        for (let px = sx; px > sx - 1400; px -= 32) if (solid(px, probeY)) { left = walls.getTileAtWorldXY(px, probeY).pixelX + 32; break; }
        for (let px = sx; px < sx + 1400; px += 32) if (solid(px, probeY)) { right = walls.getTileAtWorldXY(px, probeY).pixelX; break; }
    }
    let ceil = boss.groundTop - 640;
    if (walls) for (let py = boss.groundTop - 96; py > boss.groundTop - 900; py -= 32) {
        if (solid(sx, py)) { ceil = walls.getTileAtWorldXY(sx, py).pixelY + 32; break; }
    }
    boss.arenaLeft = left;
    boss.arenaRight = right;
    boss.ceilingY = ceil;
}

// Energy walls over the arena's left/right edge (lockBossArena rects).
export function introLockRects(boss) {
    if (!boss.arenaRight) return [];
    const h = boss.groundTop - boss.ceilingY;
    return [
        { x: boss.arenaLeft, y: boss.ceilingY, w: 32, h },
        { x: boss.arenaRight - 32, y: boss.ceilingY, w: 32, h },
    ];
}

// A few tiles inside the room, so the lock wall never lands on the player.
export function insideTrigger(boss) {
    const p = boss.player;
    return !!(p && boss.arenaRight && p.x > boss.arenaLeft + 96 && p.x < boss.arenaRight - 96
        && p.y >= boss.ceilingY && p.y <= boss.groundTop + 16);
}

export function note(boss, ev, extra = {}) {
    if (boss.log.length > 600) boss.log.shift();
    boss.log.push({ t: Math.round(boss.scene.time.now), ev, ...extra });
}

export function driftTo(boss, tx, ty, speed) {
    const dx = tx - boss.x, dy = ty - boss.y;
    const d = Math.hypot(dx, dy) || 1;
    const v = Math.min(speed, d * 4);
    boss.setVelocity(dx / d * v, dy / d * v);
    boss.flipX = dx < -4 ? true : dx > 4 ? false : boss.flipX;
}

// Keep a floating boss inside its room (they have no tile collision).
export function clampToArena(boss, pad = 48) {
    if (!boss.arenaRight) return;
    const x = Phaser.Math.Clamp(boss.x, boss.arenaLeft + pad, boss.arenaRight - pad);
    const y = Phaser.Math.Clamp(boss.y, boss.ceilingY + pad, boss.groundTop - 40);
    if (x !== boss.x || y !== boss.y) { boss.setPosition(x, y); boss.body?.reset(x, y); }
}

export function playerBox(p) {
    const b = p?.body;
    if (!b) return null;
    return { l: b.left, r: b.right, t: b.top, b: b.bottom, cx: (b.left + b.right) / 2, cy: (b.top + b.bottom) / 2 };
}

export function rectHitsPlayer(p, x0, y0, x1, y1, inset = 4) {
    const q = playerBox(p);
    if (!q || p.alive === false) return false;
    return q.r - inset > x0 && q.l + inset < x1 && q.b - inset > y0 && q.t + inset < y1;
}

export function circleHitsPlayer(p, cx, cy, r) {
    const q = playerBox(p);
    if (!q || p.alive === false) return false;
    const nx = Phaser.Math.Clamp(cx, q.l + 4, q.r - 4);
    const ny = Phaser.Math.Clamp(cy, q.t + 4, q.b - 4);
    return Math.hypot(cx - nx, cy - ny) < r;
}

// Damage the LOCAL player through the normal TakeDamage path, at most
// once per `cd` ms per hazard key (every client judges only itself).
export function hurt(boss, key, dirX, dmg, cd = 600, vy = -420) {
    const p = boss.player;
    if (!p?.body || p.alive === false) return false;
    const now = boss.scene.time.now;
    boss._hurtAt ??= {};
    if (now - (boss._hurtAt[key] ?? -1e9) < cd) return false;
    boss._hurtAt[key] = now;
    const ok = p.TakeDamage(dirX * 380, vy, dmg, 400) !== false;
    if (ok && boss.stats) { boss.stats.hits = (boss.stats.hits ?? 0) + 1; }
    if (ok && boss.log) note(boss, 'hit', { key });
    return ok;
}

export function guardSpark(boss, color = 0xffffff) {
    const now = boss.scene?.time?.now ?? 0;
    if (now - (boss._lastGuard ?? -1e9) < 250) return;
    boss._lastGuard = now;
    if (boss.stats) boss.stats.guarded = (boss.stats.guarded ?? 0) + 1;
    // Guarded-hit confirmation: metallic clink, distinct from the
    // landed-hit tick, so "shielded" reads by ear too.
    playSound(boss.scene, 'clinksound', { volume: 0.3, detune: -400 });
    const s = boss.scene.add.star(boss.x + (boss.flipX ? -30 : 30), boss.y, 5, 6, 14, color).setDepth(871);
    boss.scene.tweens.add({ targets: s, scale: 1.6, alpha: 0, duration: 200, onComplete: () => s.destroy() });
}

export function floatText(boss, text, color = '#ffffff', dy = -100) {
    const t = boss.scene.add.text(boss.x, boss.y + dy, text, {
        fontSize: '20px', color, fontStyle: 'bold', stroke: '#000000', strokeThickness: 5,
    }).setOrigin(0.5).setDepth(870);
    boss.scene.tweens.add({ targets: t, y: t.y - 30, alpha: 0, delay: 700, duration: 500, onComplete: () => t.destroy() });
}

// ---------- boss-built solid blocks ----------
// Energy-striped tileSprites. A block starts as a GHOST (outline, no
// body); solidify() adds it to the scene's walkableGroup (immovable,
// no gravity) — it then blocks players and walking enemies, while the
// floating bosses (walls=false groups) pass straight through. A block
// never turns solid on top of a player: solidify() refuses and the
// caller retries next frame (ghost-until-clear, the Choreographer rule).

export function makeBlock(boss, x, y, w, h, color, kind = 'slab') {
    BaseEnemy.ensureArenaWallTexture(boss.scene);
    const blk = boss.scene.add.tileSprite(x, y, w, h, 'arenaWallEnergy')
        .setOrigin(0, 0).setTint(color).setAlpha(0.28).setDepth(840);
    blk.bx = x; blk.by = y; blk.bw = w; blk.bh = h;
    blk.kind = kind;
    blk.state = 'ghost';
    blk.outline = boss.scene.add.graphics().setDepth(841);
    blk.outline.lineStyle(3, color, 0.95).strokeRect(x, y, w, h);
    boss.scene.tweens.add({ targets: [blk, blk.outline], alpha: { from: 0.9, to: 0.25 }, duration: 160, yoyo: true, repeat: -1 });
    return blk;
}

export function blockOverlapsPlayers(boss, blk, pad = 2) {
    let hit = false;
    boss.forEachLivePlayer((p) => {
        const b = p.body;
        const l = b ? b.left : p.x - 20, r = b ? b.right : p.x + 20;
        const t = b ? b.top : p.y - 44, bt = b ? b.bottom : p.y + 44;
        if (r > blk.bx - pad && l < blk.bx + blk.bw + pad && bt > blk.by - pad && t < blk.by + blk.bh + pad) hit = true;
    });
    return hit;
}

export function solidify(boss, blk) {
    if (!blk?.active || blk.state === 'solid') return true;
    if (blockOverlapsPlayers(boss, blk)) return false;
    const scene = boss.scene;
    scene.tweens.killTweensOf(blk);
    if (blk.outline) { scene.tweens.killTweensOf(blk.outline); blk.outline.destroy(); blk.outline = null; }
    blk.setAlpha(0.95);
    if (scene.walkableGroup) {
        scene.walkableGroup.add(blk);
        blk.body.setImmovable(true);
        blk.body.setAllowGravity(false);
        blk.body.reset(blk.bx, blk.by);
    }
    blk.state = 'solid';
    return true;
}

export function removeBlock(blk, fast = false) {
    if (!blk?.active || blk.state === 'gone') return;
    blk.state = 'gone';
    const scene = blk.scene;
    if (blk.body) { blk.body.setVelocity(0, 0); blk.body.enable = false; }
    if (blk.outline) { scene?.tweens?.killTweensOf(blk.outline); blk.outline.destroy(); blk.outline = null; }
    if (!scene || fast || !scene.sys?.isActive()) { scene?.tweens?.killTweensOf(blk); blk.destroy(); return; }
    scene.tweens.killTweensOf(blk);
    scene.tweens.add({ targets: blk, alpha: 0, duration: 220, onComplete: () => blk.destroy() });
}

// Put a player on top of a surface (feet at `topY`) at x — used only
// when a hazard is about to appear where the player stands.
export function liftPlayerTo(p, x, topY) {
    if (!p?.body) return;
    const halfH = p.body.height / 2;
    const offY = p.body.center.y - p.y;
    const ny = topY - halfH - offY - 1;
    p.setPosition(x, ny);
    p.body.reset(x, ny);
}

// Guest constructs-row expiry, split by row state (boss15/16/17:
// state 0 telegraph, state 1 live/damaging). Telegraph rows are
// constant for their whole window and delta sync sends them
// once, so they get the long expiry (teleMs) covering the window
// on that single packet. Live rows must NOT inherit that: if the
// host's end-of-attack empty rows drop, a long expiry keeps
// judging damage from a hazard that no longer exists (phantom
// damage). Live expiry is the row's own constant duration +
// ~200ms margin (liveMs), counted from FIRST sight of that exact
// row set — an identical full-snapshot refresh does not extend
// it, or the ~1s snapshot would push expiry ~1s past the real
// end. Moving live rows (boss15 rise/recede, boss17 moons)
// change every broadcast, so each change starts a fresh window;
// their liveMs is a refresh-gap budget, not the attack length.
export function syncRemoteRowExpiry(boss, rows, teleMs, liveMs) {
    const now = boss.scene?.time?.now ?? 0;
    const tele = rows.filter((r) => r[3] === 0);
    const live = rows.filter((r) => r[3] === 1);
    if (tele.length) boss.remoteTeleUntil = now + teleMs;
    if (!live.length) {
        boss._remoteLiveKey = null;
        boss.remoteLiveUntil = 0;
        return;
    }
    const key = JSON.stringify(live);
    if (key !== boss._remoteLiveKey) {
        boss._remoteLiveKey = key;
        boss.remoteLiveUntil = now + liveMs;
    }
}

// The guest rows still within their expiry, split by state.
// Expired live rows are dropped here so tickRemoteConstructs
// neither draws nor judges them.
export function liveRemoteRows(boss) {
    const now = boss.scene?.time?.now ?? 0;
    const rows = boss.remoteRows ?? [];
    return {
        tele: now <= (boss.remoteTeleUntil ?? 0)
            ? rows.filter((r) => r[3] === 0) : [],
        live: now <= (boss.remoteLiveUntil ?? 0)
            ? rows.filter((r) => r[3] === 1) : [],
    };
}

export function clearRemoteRowExpiry(boss) {
    boss.remoteTeleUntil = 0;
    boss.remoteLiveUntil = 0;
    boss._remoteLiveKey = null;
}
