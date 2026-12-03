#!/usr/bin/env python3
"""Generate public/assets/tilemapWorld3.json — the WORLD 3 level for Conduit.

WORLD 3 is the third World 1 stage: a tall tower climb ending in a
vertical boss arena. Same combat grammar as World 1/2, three NEW enemy
types that force build choices:

  * Aegis — a steel-plated walker (20 HP) whose frontal shield absorbs
    every direct hit from the front. It turns slowly (1.2s turn
    cooldown), so the counter is single-target BURST: dash behind it
    and land heavy hits in the rear window before it turns. Chip
    builds (aura ticks, low-damage throws) can't kill it in one window.
  * Wisp — a phase flier (10 HP) that drifts intangible for ~2.5s, then
    goes solid for ~1.2s to fire one slow heavy bolt — and takes DOUBLE
    damage while solid. The counter is COOLDOWN: fast attackers get two
    throws per solid window, slow builds get one.
  * Needler — a stationary sniper (8 HP) perched on high ledges the
    player can never stand on, firing fast aimed needles at 900px
    range. The counter is RANGED: shurikans / dark orbs / aura — a
    melee-only build can never touch it (unlike the Harrier, which a
    melee build can catch mid-dive).

The boss is THE SENTINEL (see src/things/enemyBoss3.js): a 700-HP
clockwork guardian in a tall vertical arena, 2 phases — skyfall rain
columns with shifting gaps, then faster rain plus a slam leap with
ground shockwaves. Its loot is 2 shards + CardScythe.

Movement calibration (read from the player code, not changed):
  full held jump ~= 125px (~4 tiles), dash speed 900, wall jump exists.
  Design rule: stair steps rise <= 2 tiles (a full jump is ~4, so 2 is
  a casual hop), horizontal gaps <= 6 (dashable).

Layout (tiles, 32px; map is 100x120, y grows downward):
  A  Base camp    x  6-38, floor y=108   spawn, checkpoint 0, duck,
                                          aegis, swarmer pack, secret hop
  B  Tower climb  x  6-58, y=60-108       switchback staircase, rises of
                                          exactly 2, gaps <= 2; landings
                                          hold aegis / spitter / turret;
                                          checkpoint 1 at the top landing
  C  Wisp gallery x  8-54, y=28-58       zigzag staircase up a shaft
                                          (2 up, 4 across), 3 wisps, a
                                          needler on the wall; checkpoint
                                          2 on the top floor
  D  Boss arena   x 40-88, y= 8-29       tall vertical arena (20 tiles
                                          high): floor y=28, ceiling y=8,
                                          side platforms at y=20 and
                                          y=14, the Sentinel at mid-arena,
                                          checkpoint 3 outside the doorway
                                          on the top floor (the quick-run
                                          checkpoint: from here the boss +
                                          dais is a ~1-2 minute leg), a wisp
                                          + a needler inside, dash buff at
                                          the entry
  E  Dais / vault x 80-88, y=26          raised 2 tiles above the arena
                                          floor, sealed by the boss's arena
                                          lock until the Sentinel dies:
                                          finish line, Home return portal,
                                          card, last shard

Four checkpoints split the run into ~1-minute legs so a phone run takes
~4-5 minutes, like World 1/2 — and checkpoint 3 sits at the arena door,
so a session can end in 5 minutes from there.

Layers match the other maps: layer1 (empty — the nebula sky shows
through), layer2 (background accents in Krazay17's tilemap2 style —
braziers, pots, grass, moss, bushes, tech blocks, never colliding),
objects, walls (stone 157, collides), walls2 (lava 329/330,
fire damage — none in this level, the tower is stone, not lava).
Tileset "tilesheet" (32px tiles).
"""
import json
import sys
from collections import deque

W, H = 100, 120
STONE = 157

walls = [0] * (W * H)
walls2 = [0] * (W * H)
layer1 = [0] * (W * H)
layer2 = [0] * (W * H)


def set_tile(layer, x, y, gid):
    if 0 <= x < W and 0 <= y < H:
        layer[y * W + x] = gid


def rect(layer, x0, y0, x1, y1, gid):
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            set_tile(layer, x, y, gid)


def platform(x, y, w, gid=STONE):
    rect(walls, x, y, x + w - 1, y, gid)


# ---------------------------------------------------------------- objects
objects = []
_next_id = [1]


def prop(name, ptype, value):
    return {"name": name, "type": ptype, "value": value}


def add(name, tx, ty, w=32, h=32, props=None, rotation=0, text=None):
    obj = {
        "height": h,
        "id": _next_id[0],
        "name": name,
        "rotation": rotation,
        "type": "",
        "visible": True,
        "width": w,
        "x": tx * 32,
        "y": ty * 32,
    }
    _next_id[0] += 1
    if props:
        obj["properties"] = props
    if text is not None:
        obj["text"] = {"text": text, "wrap": True}
    objects.append(obj)
    return obj


def coin(tx, ty, float_=False):
    add("spawnCoin", tx, ty,
        props=[prop("float", "bool", True)] if float_ else None)


def coin_line(x0, y0, x1, y1, n, float_=False):
    for i in range(n):
        t = i / max(n - 1, 1)
        coin(round(x0 + (x1 - x0) * t), round(y0 + (y1 - y0) * t), float_)


_shard_n = [0]


def shard(tx, ty):
    _shard_n[0] += 1
    add("spawnShard", tx, ty,
        props=[prop("id", "string", f"w3-{_shard_n[0]:02d}")])


_ckpt_n = [0]


def checkpoint(tx, ty):
    add("spawnCheckpoint", tx, ty,
        props=[prop("index", "int", _ckpt_n[0])])
    _ckpt_n[0] += 1


# ================================================================ geometry
# borders + foundation (the whole bottom is solid so a fall in the tower
# always lands somewhere re-climbable, never in a void)
rect(walls, 0, 0, 1, H - 1, STONE)
rect(walls, 98, 0, 99, H - 1, STONE)
rect(walls, 6, 108, 99, H - 1, STONE)

# ---- A: base camp (floor top y=108)
add("spawnPlayer", 12, 104)
add("spawnText", 10, 99, text="WORLD 3")
checkpoint(16, 104)                      # checkpoint 0: the start
add("spawnDuck", 22, 104)
add("spawnAegis", 32, 104)               # first aegis: the shield teaches
                                         # itself — frontal hits flash, rear
                                         # hits land
add("spawnSwarmer", 25, 104)             # swarmer pack: west end of camp
platform(7, 105, 3)                      # secret hop (rise 3 from the
                                         # floor — a full jump, on purpose)
platform(30, 105, 5)                     # aegis perch platform
for i in range(9, 37, 2):
    if i != 25:  # the swarmer pack spawns at (25, 104)
        coin(i, 104)
shard(32, 101)                           # w3-01: over the aegis perch
shard(8, 101)                            # w3-02: above the secret hop

# ---- B: tower climb — switchback staircase, every rise exactly 2,
# every horizontal gap <= 2. Shaft walls keep falls inside the tower.
# Rise 2 (was 3): Yaya's phone pass found the 3-rises a pixel-perfect
# squeeze on every step ("one too short"). Treads overlap 2-3 tiles so
# each leg fits the shaft — hop at each step, don't walk into the
# overhang.
rect(walls, 6, 58, 6, 107, STONE)        # west shaft wall
# East shaft wall runs the full height: stopping at row 58 left a
# notch over the gallery wall's top (col 54 ends row 57) that a
# wall-run could climb over into the empty east side, no way back.
rect(walls, 58, 28, 58, 107, STONE)      # east shaft wall
# Leg 1, up-right (camp floor -> landing 1)
platform(40, 106, 5)
platform(42, 104, 5)
platform(45, 102, 5)
platform(47, 100, 5)
platform(50, 98, 5)
platform(52, 96, 5)                      # landing 1
add("spawnAegis", 54, 92)                # aegis on landing 1
platform(56, 90, 2)                      # needler perch, landing 1
add("spawnNeedler", 56, 86)              # needler 1: over the landing
coin_line(41, 103, 53, 95, 5)
shard(53, 92)                            # w3-03: over landing 1
# Leg 2, up-left
platform(48, 94, 5)
platform(45, 92, 5)
platform(42, 90, 5)
platform(39, 88, 5)
platform(36, 86, 5)
platform(32, 84, 6)                      # landing 2
add("spawnSpitter", 34, 80)              # spitter on landing 2
coin_line(47, 91, 34, 81, 5)
shard(32, 80)                            # w3-04: over landing 2
# Leg 3, up-right
platform(38, 82, 5)
platform(41, 80, 5)
platform(44, 78, 5)
platform(47, 76, 5)
platform(50, 74, 5)
platform(52, 72, 6)                      # landing 3
add("spawnAegis", 54, 68)                # aegis on landing 3
coin_line(39, 79, 52, 69, 5)
shard(52, 68)                            # w3-05: over landing 3
# Leg 4, up-left
platform(46, 70, 5)
platform(43, 68, 5)
platform(40, 66, 5)
platform(37, 64, 5)
platform(34, 62, 5)
platform(28, 60, 10)                     # top landing
add("spawnTurret", 35, 56)               # turret guards the gallery entry
coin_line(45, 67, 30, 57, 5)
shard(30, 56)                            # w3-06: over the top landing
checkpoint(32, 56)                       # checkpoint 1: climb done

# ---- C: wisp gallery — zigzag staircase up the shaft (2 up, 4 across),
# shaft walls keep the climb inside. The top step lands EAST of the top
# floor (x42-46): the old top step (24,33) sat directly under the floor
# with 1 tile of headroom, so it was unstandable and the floor — and the
# Sentinel — unreachable. From the east step it's a clean rise-2 hop
# left onto the floor.
# West gallery wall runs to the arena ceiling row: stopping at row 28
# left it 2 tiles above the top floor, so a hop left fell out of the
# tower.
rect(walls, 8, 8, 8, 57, STONE)          # west gallery wall
rect(walls, 54, 28, 54, 57, STONE)       # east gallery wall
for (px, py) in [(24, 58), (16, 56), (24, 54), (16, 52), (24, 50),
                 (16, 48), (24, 46), (16, 44), (24, 42), (16, 40),
                 (24, 38), (16, 36), (12, 34), (8, 32)]:
    platform(px, py, 5)
add("spawnWisp", 32, 47)                 # wisp 1: mid-gallery
add("spawnWisp", 20, 38)                 # wisp 2: upper gallery
add("spawnWisp", 14, 30)                 # wisp 3: near the top
platform(52, 44, 2)                      # needler perch, gallery wall
add("spawnNeedler", 52, 40)              # needler 2: over the gallery
coin_line(25, 55, 11, 31, 8)
shard(18, 46)                            # w3-07: mid-gallery
shard(18, 26)                            # w3-08: over the top floor
# Top floor (gallery exit / antechamber approach). It sits at rows
# 30-31, two below the arena floor, and its west edge (x16) lines up
# with the zigzag's west steps: the climb exits WEST around the
# floor's end — (12,34), then (8,32) against the west wall — and hops
# east onto the floor. The earlier attempts put the last step EAST of
# the floor (x42): the arena floor's west corner (rows 28-29) bonked
# every hop onto the top floor, and any step under the floor was
# unstandable (the old top step sat under it with 1 tile of headroom,
# which is what stranded the Sentinel in the first place).
rect(walls, 16, 30, 40, 31, STONE)
checkpoint(26, 26)                       # checkpoint 2: gallery done
shard(38, 26)                            # w3-09: by the arena door
add("spawnText", 36, 25, text="THE SENTINEL AWAITS - JUMP UP THROUGH THE DOOR")
checkpoint(36, 26)                       # checkpoint 3: OUTSIDE the doorway
                                         # on the top floor (x=1152) — the
                                         # quick-run checkpoint. It used to
                                         # sit inside the arena (44,24);
                                         # with the lock sealing the door,
                                         # respawning inside a sealed arena
                                         # (or skipping the door entirely)
                                         # was the wrong side of it.

# ---- D: boss arena — tall vertical room, floor y=28, ceiling y=8.
# The left wall has a ground doorway (rows 26-27 open) off the top
# floor, two below the arena floor — jump up through it; the right
# wall is solid. Side platforms at y=20 and y=14 give the fight its
# verticality (rain-dodge heights, slam arcs).
rect(walls, 40, 28, 88, 29, STONE)       # arena floor
rect(walls, 40, 8, 40, 25, STONE)        # west wall (doorway rows 26-27)
rect(walls, 88, 8, 88, 29, STONE)        # east wall
rect(walls, 40, 8, 88, 8, STONE)         # ceiling
platform(48, 20, 6)
platform(60, 14, 6)
platform(72, 20, 6)
add("spawnBoss3", 64, 24)                # THE SENTINEL, mid-arena
add("spawnWisp", 56, 16)                 # wisp 4: inside the arena
add("spawnNeedler", 74, 16)              # needler 3: on the east platform
add("spawnDashBuff", 46, 24)             # dash buff at the arena entry
for i in range(44, 78, 2):
    if i not in (46, 64):  # dash buff, the Sentinel
        coin(i, 24)
shard(50, 24)                            # w3-10: over the arena floor,
                                         # just inside the door — grabbed
                                         # with a jump mid-fight
shard(68, 24)                            # w3-11: mid-arena, same height

# ---- E: dais / vault — raised 2 tiles above the arena floor at its
# east end, sealed by the boss's arena lock until the Sentinel dies.
rect(walls, 80, 26, 88, 27, STONE)
add("spawnFinishLine", 84, 22)
add("spawnCard", 85, 20, props=[prop("float", "bool", True)])
for i in range(81, 88, 2):
    coin(i, 22)
shard(82, 22)                            # w3-12: the dais

# ================================================================ decoration
import random
rng = random.Random(20261201)  # deterministic — regen is byte-identical

reserved = {(o["x"] // 32, o["y"] // 32) for o in objects}


def open_air(x, y):
    return (0 <= x < W and 0 <= y < H
            and walls[y * W + x] == 0 and walls2[y * W + x] == 0
            and (x, y) not in reserved)


def accent(x, y, gid):
    if open_air(x, y):
        set_tile(layer2, x, y, gid)


BRAZIER, POT, BUSH, MOSS = 241, 274, 465, 218
TUFTS = [43, 44, 73, 74]

for (x, y) in [(9, 100), (38, 100), (26, 53), (38, 63), (18, 22),
               (44, 16), (70, 16)]:
    accent(x, y, BRAZIER)

for (x, y) in [(7, 107), (37, 107), (56, 95), (33, 83), (53, 71),
               (29, 59), (17, 29), (39, 29), (41, 27), (87, 27)]:
    accent(x, y, POT)

for (x, y) in [(10, 107), (20, 107), (35, 107),
               (20, 29), (26, 29), (34, 29)]:
    accent(x, y, rng.choice(TUFTS))

for (x, y) in [(41, 105), (46, 101), (51, 97),
               (47, 91), (42, 89), (37, 85),
               (40, 81), (45, 77), (51, 73),
               (45, 69), (40, 65), (35, 61),
               (25, 57), (17, 53), (25, 49), (17, 45)]:
    accent(x, y, MOSS)

accent(7, 107, BUSH)
accent(38, 107, BUSH)
accent(38, 29, BUSH)

# ================================================================ assemble
layers = []
lid = [1]


def tilelayer(name, data):
    layers.append({
        "data": data, "height": H, "id": lid[0], "name": name,
        "opacity": 1, "type": "tilelayer", "visible": True,
        "width": W, "x": 0, "y": 0,
    })
    lid[0] += 1


tilelayer("layer1", layer1)
tilelayer("layer2", layer2)
layers.append({
    "draworder": "topdown", "id": lid[0], "name": "objects",
    "objects": objects, "opacity": 1, "type": "objectgroup",
    "visible": True, "x": 0, "y": 0,
})
lid[0] += 1
tilelayer("walls", walls)
tilelayer("walls2", walls2)

m = {
    "compressionlevel": -1, "height": H, "infinite": False,
    "layers": layers, "nextlayerid": lid[0], "nextobjectid": _next_id[0],
    "orientation": "orthogonal", "renderorder": "right-down",
    "tiledversion": "1.10.2", "tileheight": 32, "tilewidth": 32,
    "tilesets": [{
        "columns": 30, "firstgid": 1, "image": "tilesheet.png",
        "imageheight": 960, "imagewidth": 960, "margin": 0,
        "name": "tilesheet", "spacing": 0, "tilecount": 900,
        "tileheight": 32, "tilewidth": 32,
    }],
    "type": "map", "version": "1.10", "width": W,
}

out = "public/assets/tilemapWorld3.json"
with open(out, "w") as f:
    json.dump(m, f)
print(f"wrote {out}: {len(objects)} objects, {_shard_n[0]} shards, "
      f"{_ckpt_n[0]} checkpoints")

# ---- validation
errors = []
names = {o["name"] for o in objects}
KNOWN = {"spawnPlayer", "spawnCoin", "spawnDuck", "spawnBat", "spawnSunman",
         "spawnBoss", "spawnBoss2", "spawnBoss3", "spawnMiniboss", "spawnShard",
         "spawnCard", "spawnBooster", "spawnDashBuff", "spawnPortal",
         "spawnSourceBlock", "spawnFinishLine", "spawnText", "spawnTurret",
         "spawnCharger", "spawnBomber", "spawnSwarmer", "spawnSpitter",
         "spawnSplitter", "spawnHarrier", "spawnCheckpoint",
         "spawnAegis", "spawnWisp", "spawnNeedler"}
for n in names - KNOWN:
    errors.append(f"unknown spawn name: {n}")
for o in objects:
    if not (0 <= o["x"] < W * 32 and 0 <= o["y"] < H * 32):
        errors.append(f"object out of bounds: {o['name']} at {o['x']},{o['y']}")
    if o["name"] in ("spawnDuck", "spawnSunman", "spawnBoss2", "spawnBoss3",
                     "spawnPlayer", "spawnSourceBlock", "spawnTurret",
                     "spawnCharger", "spawnSwarmer", "spawnSpitter",
                     "spawnSplitter", "spawnAegis"):
        tx, ty = int(o["x"] // 32), int(o["y"] // 32)
        if walls[ty * W + tx] != 0:
            errors.append(f"{o['name']} inside solid wall at tile {tx},{ty}")
        # Ground types stand on solid ground: solid ground within 6
        # tiles below the spawn (they spawn a few tiles up and fall,
        # like World 2's splitter 4 above its floor) — or the enemy
        # falls to the foundation on spawn.
        if ty + 1 < H and not any(
                walls[(ty + d) * W + tx] != 0 for d in range(1, 7)):
            errors.append(f"{o['name']} has no ground below at tile {tx},{ty}")
ids = [p["value"] for o in objects if o["name"] == "spawnShard"
       for p in o.get("properties", []) if p["name"] == "id"]
if len(ids) != 12 or len(set(ids)) != 12:
    errors.append(f"shard ids wrong: {ids}")
if sorted(ids) != [f"w3-{i:02d}" for i in range(1, 13)]:
    errors.append(f"shard ids not w3-01..w3-12: {sorted(ids)}")
ckpt_idx = sorted(p["value"] for o in objects if o["name"] == "spawnCheckpoint"
                  for p in o.get("properties", []) if p["name"] == "index")
if ckpt_idx != [0, 1, 2, 3]:
    errors.append(f"checkpoint indexes wrong: {ckpt_idx}")
counts = {}
for o in objects:
    counts[o["name"]] = counts.get(o["name"], 0) + 1
for req in ["spawnPlayer", "spawnFinishLine", "spawnBoss3"]:
    if counts.get(req, 0) != 1:
        errors.append(f"expected 1 {req}, got {counts.get(req, 0)}")
for name, want in [("spawnAegis", 3), ("spawnNeedler", 3),
                   ("spawnWisp", 4), ("spawnDuck", 1),
                   ("spawnSwarmer", 1), ("spawnSpitter", 1),
                   ("spawnTurret", 1), ("spawnCheckpoint", 4),
                   ("spawnDashBuff", 1)]:
    if counts.get(name, 0) != want:
        errors.append(f"expected {want} {name}, got {counts.get(name, 0)}")
new_tiles = [(o["name"], o["x"] // 32, o["y"] // 32)
             for o in objects if o["name"] in ("spawnAegis", "spawnNeedler",
                                               "spawnWisp", "spawnTurret",
                                               "spawnSpitter", "spawnBoss3",
                                               "spawnCheckpoint")]
other_tiles = {(o["x"] // 32, o["y"] // 32)
               for o in objects if o["name"] not in ("spawnAegis", "spawnNeedler",
                                                     "spawnWisp", "spawnTurret",
                                                     "spawnSpitter", "spawnBoss3",
                                                     "spawnCheckpoint")}
for name, tx, ty in new_tiles:
    if (tx, ty) in other_tiles:
        errors.append(f"{name} overlaps an existing object at tile {tx},{ty}")

# ---- traversal reachability: BFS over standable tiles (empty tile with
# solid below AND empty above — an honest 2-tile body). Edges: walk to
# an adjacent standable tile, jump up <= 2 tiles and <= 6 across with a
# clear arc, fall any distance <= 7 per step (longer falls chain through
# the platforms below). Every checkpoint, the finish line, and the boss
# floor must be reachable from the spawn, and every shard must sit <= 3
# tiles above a standable tile (a full jump is ~4 tiles, so 3 is a clean
# grab).
#
# The old check skipped headroom and the arc, which is how the broken
# gallery top passed validation: its top step counted as standable
# (empty tile, solid below) while the player's head was inside the top
# floor, and jumps straight up through that floor counted as reachable.
def solid(tx, ty):
    return 0 <= tx < W and 0 <= ty < H and walls[ty * W + tx] != 0


def standable(tx, ty):
    return (0 <= tx < W and 0 <= ty < H and walls[ty * W + tx] == 0
            and ty + 1 < H and walls[(ty + 1) * W + tx] != 0
            and ty - 1 >= 0 and walls[(ty - 1) * W + tx] == 0)


def arc_clear(x0, y0, x1, y1):
    # Straight-line jump arc for a 2-tile body. The head row must be
    # clear all the way (a ceiling bonk blocks the jump); feet-row cells
    # count only above the landing level (at or below it the feet are
    # landing on the destination platform, not hitting a wall).
    steps = max(abs(x1 - x0), abs(y1 - y0), 1)
    for i in range(1, steps):
        x = round(x0 + (x1 - x0) * i / steps)
        y = round(y0 + (y1 - y0) * i / steps)
        if solid(x, y - 1):
            return False
        if y < y1 and solid(x, y):
            return False
    return True


spawn = next(o for o in objects if o["name"] == "spawnPlayer")
sx, sy = spawn["x"] // 32, spawn["y"] // 32
# The spawn floats 4 above the floor: start the BFS on the floor below it.
start = None
for dy in range(0, 8):
    if standable(sx, sy + dy):
        start = (sx, sy + dy)
        break
if start is None:
    errors.append(f"spawn has no standable tile below it at {sx},{sy}")
else:
    seen = {start}
    q = deque([start])
    while q:
        x, y = q.popleft()
        # Jump up <= 2 and <= 6 across, or fall <= 7 per step (longer
        # falls chain through the platforms below); walking is the
        # dx <= 1, dy == 0 case of the same range.
        for nx in range(x - 6, x + 7):
            for ny in range(y - 2, y + 8):
                if (nx, ny) in seen or not standable(nx, ny):
                    continue
                if not arc_clear(x, y, nx, ny):
                    continue
                seen.add((nx, ny))
                q.append((nx, ny))
    for o in objects:
        if o["name"] in ("spawnCheckpoint", "spawnFinishLine", "spawnBoss3"):
            tx, ty = o["x"] // 32, o["y"] // 32
            # The object floats a few tiles above its floor: the
            # standable tile below it (within 4) is what must be reached.
            ok = any((tx, ty + d) in seen for d in range(0, 5))
            if not ok:
                errors.append(f"{o['name']} at {tx},{ty} unreachable from spawn")
        if o["name"] == "spawnShard":
            tx, ty = o["x"] // 32, o["y"] // 32
            ok = any(standable(tx + dx, ty + d)
                     for dx in (-2, -1, 0, 1, 2) for d in range(0, 4))
            if not ok:
                errors.append(f"shard at {tx},{ty} has no standable tile "
                              "within 3 below it")

print("object counts:", sorted(counts.items()))
if errors:
    print("ERRORS:")
    for e in errors:
        print(" -", e)
    sys.exit(1)
print("validation OK")
