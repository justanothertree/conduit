#!/usr/bin/env python3
"""Generate the showcase puzzle map "The Long Way Through".

A long handmade-style community map chaining the interaction pieces
(puzzlePieces.js) into puzzle rooms, Portal-2-in-2D grammar:

  R1 switch -> door            R5 fan shaft -> ledge switch -> door
  R2 pressure plate (hold)     R6 portal momentum drop
  R3 key on a ledge -> lock    R7 timed switch, spikes + turret, finish
  R4 moving platform over a spike pit

190x64 tiles. Validated with tools/map_clearance.py (body-box sim;
doors passable geometry, platform path = bridge, portal/fan =
traversal edges) and the publish validator
(server/mapValidation.js). Usage: gen_showcase.py [output.json]
(default: tools/showcase-map.json next to this script; it is a
community map, not a shipped level). Publish with
tools/publish_showcase.mjs, which regenerates it from here.
"""
import json
import os
import sys

W, H = 190, 64
STONE = 157
LAVA = 329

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


objects = []
_next_id = [1]


def prop(name, ptype, value):
    return {"name": name, "type": ptype, "value": value}


def add(name, tx, ty, w=32, h=32, props=None, rotation=0, text=None):
    """Corner coords (shipped-map convention for most objects)."""
    obj = {"height": h, "id": _next_id[0], "name": name,
           "rotation": rotation, "type": "", "visible": True,
           "width": w, "x": tx * 32, "y": ty * 32}
    _next_id[0] += 1
    if props:
        obj["properties"] = props
    if text is not None:
        obj["text"] = {"text": text, "wrap": True}
    objects.append(obj)
    return obj


def addc(name, tx, ty, w=32, h=32, props=None, rotation=0):
    """Centre coords (interaction pieces + portal + fan)."""
    obj = add(name, tx, ty, w, h, props, rotation)
    obj["x"] += 16
    obj["y"] += 16
    return obj


_ckpt = [0]


def checkpoint(tx, ty):
    add("spawnCheckpoint", tx, ty,
        props=[prop("index", "int", _ckpt[0])])
    _ckpt[0] += 1


def sign(tx, ty, text):
    add("spawnText", tx, ty, text=text)


def coin_line(x0, y, n):
    for i in range(n):
        add("spawnCoin", x0 + i * 2, y, props=[prop("float", "bool", True)])


def divider(x, floor_row):
    """Room wall with a 4-tile doorway gap above floor_row."""
    rect(walls, x, 12, x, floor_row - 5, STONE)
    rect(walls, x, floor_row, x, 59, STONE)


def door(x, floor_row, link=None, key=None):
    props = [prop("height", "int", 4)]
    if key:
        props.append(prop("key", "string", key))
    else:
        props.append(prop("link", "string", link))
    addc("spawnDoor", x, floor_row - 1, props=props)


# ================================================================ shell
rect(walls, 0, 0, W - 1, 1, STONE)          # ceiling
rect(walls, 0, 60, W - 1, H - 1, STONE)     # foundation
rect(walls, 0, 0, 1, H - 1, STONE)
rect(walls, W - 2, 0, W - 1, H - 1, STONE)

# ---- R1: switch -> door (x2-24, floor 56)
rect(walls, 2, 56, 24, 59, STONE)
add("spawnPlayer", 5, 52)
sign(4, 50, "THE LONG WAY THROUGH")
sign(13, 50, "FLIP THE SWITCH")
checkpoint(7, 54)
addc("spawnSwitch", 18, 55, props=[prop("link", "string", "a")])
coin_line(10, 53, 4)
divider(25, 56)
door(25, 56, link="a")

# ---- R2: pressure plate with hold (x26-48, floor 56)
rect(walls, 26, 56, 48, 59, STONE)
checkpoint(28, 54)
sign(30, 50, "STAND ON THE PLATE - IT HOLDS A FEW SECONDS")
addc("spawnPressurePlate", 36, 55,
     props=[prop("link", "string", "b"), prop("hold", "int", 3)])
add("spawnDuck", 44, 54)
divider(49, 56)
door(49, 56, link="b")

# ---- R3: key ledge -> locked door (x50-74, floor 56)
rect(walls, 50, 56, 74, 59, STONE)
checkpoint(52, 54)
sign(53, 50, "THE KEY IS UP THERE")
platform(54, 54, 3)
platform(57, 52, 3)
platform(60, 50, 6)
addc("spawnKey", 62, 48, props=[prop("link", "string", "gold")])
add("spawnDuck", 68, 54)
add("spawnSpitter", 71, 54)
coin_line(61, 47, 3)
divider(75, 56)
door(75, 56, key="gold")

# ---- R4: moving platform over spike pit (x76-104, floor 56)
rect(walls, 76, 56, 83, 59, STONE)
rect(walls, 98, 56, 104, 59, STONE)
checkpoint(78, 54)
sign(77, 50, "RIDE THE PLATFORM")
# pit floor row 60 is foundation; spikes + a step back up west side
addc("spawnSpikes", 90, 59,
     props=[prop("width", "int", 8), prop("damage", "int", 5)])
platform(84, 58, 3)
addc("spawnMovingPlatform", 85, 54,
     props=[prop("dx", "int", 11), prop("dy", "int", 0),
            prop("period", "int", 7), prop("width", "int", 3)])
add("spawnTurret", 101, 54)
coin_line(87, 51, 5)

# ---- R5: fan shaft -> ledge switch -> door (x105-126, floor 56)
rect(walls, 105, 56, 126, 59, STONE)
checkpoint(107, 54)
sign(108, 50, "RIDE THE FAN UP")
addc("spawnBooster", 116, 55,
     props=[prop("power", "int", 720), prop("duration", "int", 300)])
platform(120, 46, 7)                        # east ledge
addc("spawnSwitch", 122, 45, props=[prop("link", "string", "c")])
add("spawnWisp", 111, 50)
coin_line(114, 48, 3)
divider(127, 46)
door(127, 46, link="c")

# ---- R6: portal momentum drop (x128-158, upper floor 46)
rect(walls, 128, 46, 136, 59, STONE)        # west upper block
checkpoint(130, 44)
sign(129, 40, "FALL THROUGH - KEEP YOUR SPEED")
# pit x137-149 down to foundation; failsafe fan back up west side
addc("spawnBooster", 138, 59,
     props=[prop("power", "int", 780), prop("duration", "int", 300)])
addc("spawnPortal", 142, 57, w=64, h=46,
     props=[prop("color", "string", "0x0000FF"),
            prop("index", "int", 1), prop("otherPortal", "int", 2)])
rect(walls, 150, 48, 158, 59, STONE)        # landing block
addc("spawnPortal", 152, 44, w=64, h=46, rotation=90,
     props=[prop("color", "string", "0x0000FF"),
            prop("index", "int", 2), prop("otherPortal", "int", 1)])
checkpoint(155, 46)
coin_line(151, 45, 3)

# ---- R7: timed switch run (x159-178, floor 48) + finish
rect(walls, 159, 48, 178, 59, STONE)
sign(160, 42, "TIMED DOOR - GO")
addc("spawnSwitch", 161, 47,
     props=[prop("link", "string", "d"), prop("duration", "int", 10)])
addc("spawnSpikes", 167, 47,
     props=[prop("width", "int", 4), prop("damage", "int", 5)])
add("spawnTurret", 174, 46)
add("spawnDuck", 171, 46)
divider(179, 48)
door(179, 48, link="d")
rect(walls, 180, 48, 187, 59, STONE)
checkpoint(181, 46)
sign(182, 42, "YOU MADE IT")
add("spawnFinishLine", 184, 46)
add("spawnShard", 185, 44,
    props=[prop("id", "string", "showcase-1")])
coin_line(180, 45, 3)

# ================================================================ assemble
layers = []
lid = [1]


def tilelayer(name, data):
    layers.append({"data": data, "height": H, "id": lid[0], "name": name,
                   "opacity": 1, "type": "tilelayer", "visible": True,
                   "width": W, "x": 0, "y": 0})
    lid[0] += 1


tilelayer("layer1", layer1)
tilelayer("layer2", layer2)
layers.append({"draworder": "topdown", "id": lid[0], "name": "objects",
               "objects": objects, "opacity": 1, "type": "objectgroup",
               "visible": True, "x": 0, "y": 0})
lid[0] += 1
tilelayer("walls", walls)
tilelayer("walls2", walls2)

m = {
    "compressionlevel": -1, "height": H, "infinite": False,
    "layers": layers, "nextlayerid": lid[0],
    "nextobjectid": _next_id[0], "orientation": "orthogonal",
    "renderorder": "right-down", "tiledversion": "1.10.2",
    "tileheight": 32, "tilewidth": 32,
    "tilesets": [{"columns": 30, "firstgid": 1, "image": "tilesheet.png",
                  "imageheight": 960, "imagewidth": 960, "margin": 0,
                  "name": "tilesheet", "spacing": 0, "tilecount": 900,
                  "tileheight": 32, "tilewidth": 32}],
    "type": "map", "version": "1.10", "width": W,
}

out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "showcase-map.json")
os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
with open(out, "w") as f:
    json.dump(m, f)
print(f"wrote {out}: {len(objects)} objects, {_ckpt[0]} checkpoints, "
      f"{os.path.getsize(out) // 1024} KB")

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import map_clearance
errors = map_clearance.validate(m, label="showcase")
counts = {}
for o in objects:
    counts[o["name"]] = counts.get(o["name"], 0) + 1
print("object counts:", sorted(counts.items()))
if errors:
    print("ERRORS:")
    for e in errors:
        print(" -", e)
    sys.exit(1)
print("clearance validation OK")
