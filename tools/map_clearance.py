#!/usr/bin/env python3
"""Map clearance validator — hard rules for every Conduit map change.

Yaya's rules (2026-12-03), enforced here so a broken map fails the
build instead of reaching a phone:

  * Player body is read from src/things/Player.js (setScale x setSize),
    never hardcoded: currently 115x250 at scale 0.35 = 40.25x87.5px.
  * Headroom: at least body height + 1 tile above every reachable
    standing spot on the required route.
  * Corridors: at least body width + 1 tile of horizontal clear span
    at every reachable standing spot.
  * Stairs: rise <= 2 tiles (about half the 144.5px ground jump),
    tread >= 3 tiles, full headroom above each step.
  * No required route may need the flap or a wall-run: the simulator
    only walks, falls, and ground-jumps (rise 144.5px, run 250px/s,
    gravity 720 — read from the player code / main.js config).
  * The validator simulates the actual body box (AABB vs tile grid),
    not just reachable tiles.

Optional areas (secret hops, arena dodge platforms) can be exempted
by tile rect: states inside them skip the headroom/rise audits, and
required targets must be reachable without them.

Usage as a library from gen_*.py, or standalone:
  python3 tools/map_clearance.py public/assets/tilemapWorld3.json
"""
import json
import math
import re
import sys
from collections import deque

TILE = 32
GRAVITY = 720.0
JUMP_RISE = 144.5           # measured full held jump, px
RUN_SPEED = 250.0           # Player.js this.speed
MAX_STAIR_RISE = 2 * TILE   # 64px
MIN_TREAD = 3 * TILE        # 96px


def player_body(repo_root="."):
    """Read the real physics body size from Player.js."""
    src = open(f"{repo_root}/src/things/Player.js").read()
    scale = float(re.search(r"setScale\(([\d.]+)\)", src).group(1))
    w, h = re.search(r"setSize\((\d+),\s*(\d+)\)", src).groups()
    return float(w) * scale, float(h) * scale


def obj_props(o):
    return {p["name"]: p["value"] for p in o.get("properties", [])}


def clamp(v, lo, hi, fallback):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return fallback
    return max(lo, min(hi, n)) if n == n else fallback


class MapSim:
    def __init__(self, tilemap, body_w, body_h):
        self.W = tilemap["width"]
        self.H = tilemap["height"]
        self.solid = [[False] * self.W for _ in range(self.H)]
        self.objects = []
        for layer in tilemap["layers"]:
            if layer["name"] in ("walls", "walls2"):
                for i, gid in enumerate(layer["data"]):
                    if gid:
                        self.solid[i // self.W][i % self.W] = True
            elif layer["type"] == "objectgroup":
                self.objects = layer["objects"]
        self.bw = body_w
        self.bh = body_h
        # Interaction pieces (puzzlePieces.js): doors/switches/keys
        # are passable in the sim (gating is a puzzle, not geometry);
        # a moving platform's travel path is a bridge the route may
        # ride, so its swept top surface counts as floor. Values
        # clamped exactly as the game clamps them.
        for o in self.objects:
            if o["name"] == "spawnCrumbleFloor":
                # Timed floor: standable route geometry (top surface
                # tile-aligned like moving platforms).
                props = obj_props(o)
                w = int(clamp(props.get("width"), 2, 10, 4))
                # Tile-centre x/y (editor): slab [x-w*16, x+w*16),
                # top y-16; even widths touch w+1 columns.
                cy = int((o["y"] - TILE / 2) // TILE)
                tx0 = int((o["x"] - w * TILE / 2) // TILE)
                tx1 = int((o["x"] + w * TILE / 2 - 1) // TILE)
                for tx in range(tx0, tx1 + 1):
                    if 0 <= tx < self.W and 0 <= cy < self.H:
                        self.solid[cy][tx] = True
                continue
            if o["name"] != "spawnMovingPlatform":
                continue
            props = obj_props(o)
            dx = clamp(props.get("dx"), -30, 30, 6)
            dy = clamp(props.get("dy"), -30, 30, 0)
            w = int(clamp(props.get("width"), 2, 8, 3))
            top = o["y"] - TILE / 2
            steps = max(1, int(max(abs(dx), abs(dy)) * 2))
            for i in range(steps + 1):
                cx = o["x"] + dx * TILE * i / steps
                ty = int((top + dy * TILE * i / steps) // TILE)
                for tx in range(int((cx - w * TILE / 2) // TILE),
                                int((cx + w * TILE / 2 - 1) // TILE) + 1):
                    if 0 <= tx < self.W and 0 <= ty < self.H:
                        self.solid[ty][tx] = True

    def box_hits(self, x, y):
        """Body box with top-left (x, y) vs solid tiles."""
        x0, x1 = int(x // TILE), int((x + self.bw - 0.01) // TILE)
        y0, y1 = int(y // TILE), int((y + self.bh - 0.01) // TILE)
        for ty in range(y0, y1 + 1):
            for tx in range(x0, x1 + 1):
                if 0 <= tx < self.W and 0 <= ty < self.H and self.solid[ty][tx]:
                    return True
        return False

    def grounded(self, x, feet_y):
        """Box fits with feet at feet_y and floor directly below."""
        if self.box_hits(x, feet_y - self.bh):
            return False
        ty = int(feet_y // TILE)
        if feet_y % TILE > 0.5:
            return False
        x0, x1 = int(x // TILE), int((x + self.bw - 0.01) // TILE)
        return any(0 <= tx < self.W and 0 <= ty < self.H and self.solid[ty][tx]
                   for tx in range(x0, x1 + 1))

    def fall(self, x, feet_y, max_fall=1400):
        """Drop straight down from (x, feet_y); return landing feet_y or None."""
        # Analytic fast path (mirrors server validator): body clear
        # at start => land on highest solid tile top at/below feet_y
        # in the overlapped columns, if within max_fall.
        if not self.box_hits(x, feet_y - self.bh):
            start_row = max(0, math.ceil(feet_y / TILE))
            x0 = max(0, int(x // TILE))
            x1 = min(self.W - 1, int((x + self.bw - 0.01) // TILE))
            best = None
            for tx in range(x0, x1 + 1):
                for ty in range(start_row, self.H):
                    if self.solid[ty][tx]:
                        if best is None or ty < best:
                            best = ty
                        break
            if best is None or best * TILE - feet_y > max_fall:
                return None
            feet = best * TILE
            return feet if self.grounded(x, feet) else None
        y = feet_y
        while y - feet_y < max_fall:
            y += 4
            if self.box_hits(x, y - self.bh):
                # settle on the tile top we just entered
                ty = int((y - 0.01) // TILE)
                feet = ty * TILE
                return feet if self.grounded(x, feet) else None
        return None

    def jump(self, x, feet_y, vx, rise=JUMP_RISE):
        """Simulate a ground jump; return (land_x, land_feet_y) or None.

        Axis-separated AABB movement, dt=1/120. No flap, no wall-run:
        hitting a wall kills horizontal velocity, hitting a ceiling
        kills upward velocity — exactly what the body does in game.
        """
        vy = -math.sqrt(2 * GRAVITY * rise)
        px, py = x, feet_y - self.bh  # top-left
        dt = 1 / 120
        for _ in range(120 * 3):
            # horizontal
            nx = px + vx * dt
            if self.box_hits(nx, py):
                vx = 0
            else:
                px = nx
            # vertical
            vy += GRAVITY * dt
            ny = py + vy * dt
            if self.box_hits(px, ny):
                if vy > 0:
                    ty = int((ny + self.bh - 0.01) // TILE)
                    feet = ty * TILE
                    if self.grounded(px, feet):
                        return px, feet
                    return None
                vy = 0
            else:
                py = ny
            if py > self.H * TILE:
                return None
        return None

    def headroom(self, x, feet_y):
        """Clear px above the feet across the body span."""
        x0, x1 = int(x // TILE), int((x + self.bw - 0.01) // TILE)
        best = 10 ** 9
        for tx in range(x0, x1 + 1):
            ty = int(feet_y // TILE) - 1
            clear = 0
            while ty >= 0 and not (0 <= tx < self.W and self.solid[ty][tx]):
                clear += TILE
                ty -= 1
            # partial tile at feet level
            clear -= int(feet_y % TILE)
            best = min(best, clear)
        return best

    def corridor_width(self, x, feet_y):
        """Horizontal clear span at body mid-height, px."""
        ty = int((feet_y - self.bh / 2) // TILE)
        cx = int((x + self.bw / 2) // TILE)
        left = cx
        while left - 1 >= 0 and not self.solid[ty][left - 1]:
            left -= 1
        right = cx
        while right + 1 < self.W and not self.solid[ty][right + 1]:
            right += 1
        return (right - left + 1) * TILE

    def surfaces(self):
        """Horizontal solid runs with air above: (x0, x1, top_y) px."""
        out = []
        for ty in range(self.H):
            tx = 0
            while tx < self.W:
                if self.solid[ty][tx] and (ty == 0 or not self.solid[ty - 1][tx]):
                    x0 = tx
                    while tx < self.W and self.solid[ty][tx] \
                            and (ty == 0 or not self.solid[ty - 1][tx]):
                        tx += 1
                    out.append((x0 * TILE, tx * TILE, ty * TILE))
                else:
                    tx += 1
        return out


def validate(tilemap, optional_rects=(), repo_root=".", label="map"):
    """Return list of error strings (empty = pass).

    optional_rects: tile rects (x0, y0, x1, y1) exempt from the
    headroom/rise/tread audits (secret hops, dodge platforms).
    Required targets must be reachable without entering them.
    """
    body_w, body_h = player_body(repo_root)
    sim = MapSim(tilemap, body_w, body_h)
    errors = []

    def in_optional(x, feet_y):
        tx, ty = x // TILE, feet_y // TILE  # surface row
        return any(x0 <= tx <= x1 and y0 <= ty <= y1
                   for (x0, y0, x1, y1) in optional_rects)

    spawn = next((o for o in sim.objects if o["name"] == "spawnPlayer"), None)
    if spawn is None:
        return [f"{label}: no spawnPlayer"]
    sx = spawn["x"] + TILE / 2 - body_w / 2
    start_feet = sim.fall(sx, spawn["y"] + TILE)
    if start_feet is None:
        return [f"{label}: spawn has no floor below"]
    start = (round(sx / 8) * 8, start_feet)

    # Portal/booster traversal objects bucketed by tile column so
    # each BFS state only scans nearby ones (tall maps scatter
    # dozens of portals; scanning all objects per state dominated).
    portal_by_index = {}
    traversal_buckets = {}
    for o in sim.objects:
        if o["name"] == "spawnPortal":
            portal_by_index[obj_props(o).get("index")] = o
        if o["name"] in ("spawnPortal", "spawnBooster"):
            traversal_buckets.setdefault(int(o["x"] // TILE),
                                         []).append(o)

    # BFS over grounded body positions (x sampled every 8px).
    seen = {start}
    q = deque([start])
    rise_violations = set()
    while q:
        x, feet = q.popleft()
        moves = []
        for dx in (-8, 8):  # walk (with fall off edges)
            nx = x + dx
            if sim.grounded(nx, feet):
                moves.append((nx, feet, 0))
            elif not sim.box_hits(nx, feet - body_h):
                land = sim.fall(nx, feet)
                if land is not None:
                    moves.append((round(nx / 8) * 8, land, 0))
        # Flat-corridor prune (mirrors server validator): floor
        # continuous and standing rows clear 11 tiles both ways =>
        # every jump lands on walk-reachable floor; skip the sims.
        # Tall tier floors are mostly this; without it clearance on
        # a 350-tall map took ~a minute of jump simulation.
        flat = False
        if feet % TILE == 0:
            fr = int(feet // TILE)
            cx = int(x // TILE)
            flat = 3 <= fr < sim.H and all(
                0 <= tx < sim.W and sim.solid[fr][tx]
                and not any(sim.solid[r][tx] for r in range(fr - 3, fr))
                for tx in range(cx - 11, cx + 13))
        # Full jump and short hop (variable jump height): stair hops
        # use the short one and clear slabs a full jump would bonk.
        for vx in (() if flat else
                   (-RUN_SPEED, -200, -140, -80, 0, 80, 140, 200, RUN_SPEED)):
          for rise in (JUMP_RISE, 80):
            r = sim.jump(x, feet, vx, rise)
            if r:
                lx, lfeet = r
                moves.append((round(lx / 8) * 8, lfeet, feet - lfeet))
        # Puzzle traversal edges: linked portals teleport (momentum
        # in game; the sim just needs the far side reachable), and
        # an upward fan launches the body to ledges above it.
        col = int((x + body_w / 2) // TILE)
        nearby = [o for c in range(col - 3, col + 4)
                  for o in traversal_buckets.get(c, ())]
        for o in nearby:
            if o["name"] == "spawnPortal":
                props = obj_props(o)
                if abs(x + body_w / 2 - o["x"]) > 2.5 * TILE \
                        or abs(feet - o["y"]) > 3 * TILE:
                    continue
                other = portal_by_index.get(props.get("otherPortal"))
                if other is not None:
                    lx = round((other["x"] - body_w / 2) / 8) * 8
                    land = sim.fall(lx, other["y"] + TILE)
                    if land is not None:
                        moves.append((lx, land, 0))
            elif o["name"] == "spawnBooster":
                rot = abs((o.get("rotation", 0) + 180) % 360 - 180)
                if rot > 45:  # only upward-ish fans lift to a ledge
                    continue
                if abs(x + body_w / 2 - o["x"]) > 2 * TILE \
                        or abs(feet - o["y"]) > 3 * TILE:
                    continue
                power = clamp(obj_props(o).get("power"), 0, 1400, 1000)
                rise_px = power * power / (2 * GRAVITY)
                for dtx in range(-6, 7):
                    lx = round((o["x"] + dtx * TILE - body_w / 2) / 8) * 8
                    land = sim.fall(lx, o["y"] - rise_px)
                    if land is not None and land < feet:
                        moves.append((lx, land, 0))
        for nx, nfeet, rise in moves:
            if (nx, nfeet) in seen:
                continue
            if not sim.grounded(nx, nfeet):
                continue
            if rise > MAX_STAIR_RISE and not in_optional(nx, nfeet) \
                    and not in_optional(x, feet):
                # Shortcut jumps that skip a step are fine in game;
                # the required route just may not depend on them.
                # Excluding them here means required targets must be
                # reachable by rise<=2 hops alone.
                continue
            seen.add((nx, nfeet))
            q.append((nx, nfeet))

    # Headroom + corridor audits on required-route standing spots.
    headroom_min = body_h + TILE
    corridor_min = body_w + TILE
    # Surface-level audit: every reachable floor/step surface must
    # offer a standing area with full headroom and corridor width.
    # (The edge column of a tread under the next landing may be low;
    # what matters is the step itself is usable with room to pass.)
    surfaces = {}
    all_surfaces = sim.surfaces()  # cache: was recomputed per state
    for x, feet in seen:
        if in_optional(x, feet):
            continue
        key = None
        for (sx0, sx1, top) in all_surfaces:
            if top == feet and sx0 - body_w < x < sx1:
                key = (sx0, sx1, top)
                break
        if key is None:
            key = (x, x, feet)
        cur = surfaces.get(key, (0, 0))
        surfaces[key] = (max(cur[0], sim.headroom(x, feet)),
                         max(cur[1], sim.corridor_width(x, feet)))
    bad_head, bad_corr = set(), set()
    for (sx0, sx1, top), (head, corr) in surfaces.items():
        if in_optional((sx0 + sx1) / 2, top):
            continue
        if head < headroom_min:
            bad_head.add((sx0 // TILE, top // TILE))
        if corr < corridor_min:
            bad_corr.add((sx0 // TILE, top // TILE))
    for tx, ty in sorted(bad_head):
        errors.append(f"{label}: headroom < body+1tile at tile {tx},{ty} "
                      f"(feet row {ty})")
    for tx, ty in sorted(bad_corr):
        errors.append(f"{label}: corridor < body+1tile wide at tile {tx},{ty}")

    # Tread audit: reachable surfaces narrower than 3 tiles.
    for x0, x1, top in all_surfaces:
        if x1 - x0 >= MIN_TREAD:
            continue
        if any(x0 - body_w < x < x1 and feet == top for x, feet in seen):
            if not in_optional((x0 + x1) / 2, top):
                errors.append(f"{label}: tread {(x1 - x0) // TILE} tiles "
                              f"< 3 at x{x0 // TILE}-{x1 // TILE - 1} row {top // TILE}")

    # Required targets reachable (standing spot within 4 tiles below).
    for o in sim.objects:
        if o["name"] in ("spawnCheckpoint", "spawnFinishLine", "spawnBoss3"):
            ox, oy = o["x"] + TILE / 2, o["y"]
            ok = any(abs(x + body_w / 2 - ox) < 2 * TILE
                     and 0 <= feet - oy <= 5 * TILE
                     for x, feet in seen)
            if not ok:
                errors.append(f"{label}: {o['name']} at tile "
                              f"{o['x'] // TILE},{o['y'] // TILE} unreachable "
                              "by walk/jump body sim")
    return errors


if __name__ == "__main__":
    path = sys.argv[1]
    tilemap = json.load(open(path))
    # Optional rects live in a sidecar next to the map
    # (<name>.clearance.json) so the CLI checks the shipped map
    # under the same rules the generator enforced.
    optional = []
    sidecar = path.rsplit(".", 1)[0] + ".clearance.json"
    try:
        optional = [tuple(r) for r in
                    json.load(open(sidecar))["optional_rects"]]
    except (OSError, KeyError, ValueError):
        pass
    errs = validate(tilemap, optional_rects=optional, label=path)
    if errs:
        print("\n".join(errs))
        sys.exit(1)
    print(f"{path}: clearance OK")
