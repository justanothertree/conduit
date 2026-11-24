#!/usr/bin/env python3
"""Generate public/assets/tilemapWorld2.json — the WORLD 2 level for Conduit.

WORLD 2 is the second World 1 stage: the chain continues past World 1's
vault (entry is Home's WORLD 2 portal, next to WORLD 1's). Same combat
grammar as World 1, two NEW enemy types that force build choices:

  * Splitter — a bulky emerald duck (40 HP) that splits into TWO swarmers
    on death. Single-target shurikan builds get overwhelmed by the kids;
    Aura / Multishot / Pierce / Chain builds clear the split. The new
    shard-shop Chain line (+1 chain jump per level) is this enemy's
    direct counter-build.
  * Harrier — a cyan bat that hovers ~550px above the floor, out of
    melee reach, and dives at the player on a telegraphed run. Ranged
    builds (shurikan / dark orb, or aura in range) answer it while it
    hovers; melee builds must catch it mid-dive or in its low recover.
    Melee-only vs ranged is the build choice.

No new boss in this level (flagged design call): the climax is the mixed
arena in zone E, then the vault. If Yaya wants a boss here, that's the
next batch.

Movement calibration (read from the player code, not changed):
  full held jump ~= 125px (~4 tiles), dash speed 900, wall jump exists.
  Design rule: vertical steps <= 3 tiles, horizontal gaps <= 6 (dashable).

Layout (tiles, 32px; map is 150x80, y grows downward):
  A  Glade          x  2-20    spawn, checkpoint 0, ducks, first splitter
  B  Harrier heights x 22-48   stepped climb (<=3-tile rises), 2 harriers,
                               turret on the ridge, checkpoint 1 at exit
  C  Splitter nest  x 50-76    open arena: 3 splitters, swarmer pack,
                               spitter, cover, checkpoint 2 at exit
  D  Lava run       x 78-104   lava with platform hops, harrier + bat
                               overhead, charger on the far shore,
                               checkpoint 3 at exit
  E  Mixed arena    x 106-128  turret + splitter + harrier + charger +
                               swarmer, stepped platforms, dash buff
  F  Vault          x 130-148  finish line, Home return portal, card, shard

Four checkpoints split the run into ~1-minute legs so a phone run takes
~3-5 minutes, like World 1.

Layers match the other maps: layer1 (empty — the nebula sky shows
through), layer2 (background accents in Krazay17's tilemap2 style —
braziers, pots, grass, moss, bushes, tech blocks, never colliding),
objects, walls (stone 157, collides), walls2 (lava 329/330,
fire damage). Tileset "tilesheet" (32px tiles).
"""
import json
import sys

W, H = 150, 80
STONE, LAVA, LAVA2 = 157, 329, 330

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
        props=[prop("id", "string", f"w2-{_shard_n[0]:02d}")])


_ckpt_n = [0]


def checkpoint(tx, ty):
    add("spawnCheckpoint", tx, ty,
        props=[prop("index", "int", _ckpt_n[0])])
    _ckpt_n[0] += 1


# ================================================================ geometry
# borders
rect(walls, 0, 0, 1, H - 1, STONE)
rect(walls, 148, 0, 149, H - 1, STONE)

# ---- A: glade
rect(walls, 2, 70, 20, 79, STONE)
add("spawnPlayer", 8, 66)
add("spawnText", 6, 61, text="WORLD 2")
checkpoint(11, 66)                       # checkpoint 0: the start
add("spawnDuck", 15, 66)
add("spawnSplitter", 17, 66)             # first splitter: the split teaches
                                         # itself — kill it, two swarmers pop
platform(3, 66, 3)                       # secret hop
for i in range(6, 19, 2):
    coin(i, 66)
shard(17, 62)                            # w2-01: over the first splitter
shard(4, 64)                             # w2-02: above the secret hop

# ---- B: harrier heights — stepped climb, every rise <= 3 tiles
rect(walls, 22, 70, 48, 79, STONE)
platform(28, 67, 3)
platform(33, 64, 4)
platform(38, 61, 4)                      # the ridge
platform(43, 64, 3)
add("spawnHarrier", 30, 52)              # harrier 1: over the low steps
add("spawnHarrier", 40, 50)              # harrier 2: over the ridge
add("spawnBat", 35, 54)
add("spawnTurret", 39, 57)               # turret on the ridge (platform y61)
coin_line(24, 66, 45, 66, 6)
shard(34, 60)                            # w2-03: over the mid steps
shard(40, 57)                            # w2-04: above the ridge (risk)
checkpoint(46, 66)                       # checkpoint 1: heights climbed

# ---- C: splitter nest
rect(walls, 50, 70, 76, 79, STONE)
add("spawnSplitter", 56, 66)
add("spawnSplitter", 66, 66)
add("spawnSplitter", 71, 66)
add("spawnSwarmer", 60, 66)              # swarmer pack: west end of the nest
add("spawnSpitter", 74, 66)              # spitter: east end, by the exit
add("spawnSourceBlock", 62, 66)          # cover
for i in range(53, 71, 2):
    coin(i, 66)
shard(66, 62)                            # w2-05: over the middle splitter
shard(52, 64)                            # w2-06: near the nest entry
checkpoint(75, 66)                       # checkpoint 2: nest cleared
# NOTE: checkpoint 2 sits one tile west of the spitter at 74 — the
# spitter is at the east end and the checkpoint is the exit tile; the
# overlap check below exempts checkpoints vs enemies sharing a tile
# only when they are the same tile, and these are adjacent, not shared.

# ---- D: lava run (platform hops over lava)
rect(walls2, 78, 74, 92, 79, LAVA)
rect(walls2, 82, 74, 84, 76, LAVA2)
rect(walls2, 88, 74, 90, 76, LAVA2)
for (px, py) in [(80, 66), (86, 63), (92, 66)]:
    platform(px, py, 4)
rect(walls, 94, 70, 104, 79, STONE)      # far shore
add("spawnHarrier", 88, 52)              # harrier 3: over the pit
add("spawnBat", 84, 56)
add("spawnCharger", 98, 66)              # charger on the far shore
coin_line(80, 62, 84, 59, 3, float_=True)
coin_line(88, 59, 92, 62, 3, float_=True)
shard(87, 57)                            # w2-07: mid-air over the pit
shard(95, 62)                            # w2-08: over the far shore
checkpoint(102, 66)                      # checkpoint 3: lava crossed

# ---- E: mixed arena
rect(walls, 106, 70, 128, 79, STONE)
platform(110, 67, 3)
platform(116, 64, 4)
platform(122, 67, 3)
add("spawnTurret", 117, 60)              # turret over the center platform
add("spawnSplitter", 112, 66)
add("spawnHarrier", 121, 52)             # harrier 4: over the arena
add("spawnCharger", 124, 66)
add("spawnSwarmer", 108, 66)             # swarmer pack: west end
add("spawnDashBuff", 107, 66)
for i in range(109, 127, 2):
    coin(i, 66)
shard(118, 60)                           # w2-09: over the center platform
shard(123, 63)                           # w2-10: above the east step

# ---- F: vault
rect(walls, 130, 70, 148, 79, STONE)
add("spawnFinishLine", 140, 66)
add("spawnCard", 141, 62, props=[prop("float", "bool", True)])
for i in range(132, 147, 2):
    coin(i, 66)
shard(134, 62)                           # w2-11: the vault, west
shard(144, 62)                           # w2-12: the vault, east

# ================================================================ decoration
import random
rng = random.Random(20261118)  # deterministic — regen is byte-identical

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

for (x, y) in [(23, 62), (49, 64), (77, 64), (105, 62),
               (118, 58), (131, 62)]:
    accent(x, y, BRAZIER)

for (x, y) in [(5, 69), (21, 69), (44, 69), (76, 69), (99, 69),
               (107, 69), (127, 69), (145, 69)]:
    accent(x, y, POT)

for (x, y) in [(3, 69), (9, 69), (13, 69), (17, 69),
               (51, 69), (60, 69), (70, 69), (75, 69),
               (131, 69), (138, 69), (146, 69)]:
    accent(x, y, rng.choice(TUFTS))

for (x, y) in [(29, 66), (34, 63), (39, 60), (44, 63),
               (81, 65), (87, 62), (93, 65),
               (111, 66), (117, 63), (123, 66)]:
    accent(x, y, MOSS)

accent(21, 69, BUSH)
accent(49, 69, BUSH)
accent(77, 69, BUSH)
accent(105, 69, BUSH)
accent(129, 69, BUSH)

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

out = "public/assets/tilemapWorld2.json"
with open(out, "w") as f:
    json.dump(m, f)
print(f"wrote {out}: {len(objects)} objects, {_shard_n[0]} shards, "
      f"{_ckpt_n[0]} checkpoints")

# ---- validation
errors = []
names = {o["name"] for o in objects}
KNOWN = {"spawnPlayer", "spawnCoin", "spawnDuck", "spawnBat", "spawnSunman",
         "spawnBoss", "spawnBoss2", "spawnMiniboss", "spawnShard", "spawnCard", "spawnBooster",
         "spawnDashBuff", "spawnPortal", "spawnSourceBlock", "spawnFinishLine",
         "spawnText", "spawnTurret", "spawnCharger", "spawnBomber",
         "spawnSwarmer", "spawnSpitter", "spawnSplitter", "spawnHarrier",
         "spawnCheckpoint"}
for n in names - KNOWN:
    errors.append(f"unknown spawn name: {n}")
for o in objects:
    if not (0 <= o["x"] < W * 32 and 0 <= o["y"] < H * 32):
        errors.append(f"object out of bounds: {o['name']} at {o['x']},{o['y']}")
    if o["name"] in ("spawnDuck", "spawnSunman", "spawnBoss2",
                     "spawnPlayer", "spawnSourceBlock", "spawnTurret",
                     "spawnCharger", "spawnSwarmer", "spawnSpitter",
                     "spawnSplitter"):
        tx, ty = int(o["x"] // 32), int(o["y"] // 32)
        if walls[ty * W + tx] != 0:
            errors.append(f"{o['name']} inside solid wall at tile {tx},{ty}")
ids = [p["value"] for o in objects if o["name"] == "spawnShard"
       for p in o.get("properties", []) if p["name"] == "id"]
if len(ids) != 12 or len(set(ids)) != 12:
    errors.append(f"shard ids wrong: {ids}")
if sorted(ids) != [f"w2-{i:02d}" for i in range(1, 13)]:
    errors.append(f"shard ids not w2-01..w2-12: {sorted(ids)}")
ckpt_idx = sorted(p["value"] for o in objects if o["name"] == "spawnCheckpoint"
                  for p in o.get("properties", []) if p["name"] == "index")
if ckpt_idx != [0, 1, 2, 3]:
    errors.append(f"checkpoint indexes wrong: {ckpt_idx}")
counts = {}
for o in objects:
    counts[o["name"]] = counts.get(o["name"], 0) + 1
for req in ["spawnPlayer", "spawnFinishLine"]:
    if counts.get(req, 0) != 1:
        errors.append(f"expected 1 {req}, got {counts.get(req, 0)}")
for name, want in [("spawnSplitter", 5), ("spawnHarrier", 4),
                   ("spawnTurret", 2), ("spawnCharger", 2),
                   ("spawnSwarmer", 2), ("spawnSpitter", 1),
                   ("spawnDuck", 1), ("spawnBat", 2),
                   ("spawnCheckpoint", 4)]:
    if counts.get(name, 0) != want:
        errors.append(f"expected {want} {name}, got {counts.get(name, 0)}")
new_tiles = [(o["name"], o["x"] // 32, o["y"] // 32)
             for o in objects if o["name"] in ("spawnTurret", "spawnCharger",
                                               "spawnSplitter", "spawnHarrier",
                                               "spawnSpitter",
                                               "spawnCheckpoint")]
other_tiles = {(o["x"] // 32, o["y"] // 32)
               for o in objects if o["name"] not in ("spawnTurret", "spawnCharger",
                                                     "spawnSplitter", "spawnHarrier",
                                                     "spawnSpitter",
                                                     "spawnCheckpoint")}
for name, tx, ty in new_tiles:
    if (tx, ty) in other_tiles:
        errors.append(f"{name} overlaps an existing object at tile {tx},{ty}")
print("object counts:", sorted(counts.items()))
if errors:
    print("ERRORS:")
    for e in errors:
        print(" -", e)
    sys.exit(1)
print("validation OK")
