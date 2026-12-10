#!/usr/bin/env python3
"""Shared builder for generated community maps (gen_*.py scripts).

Same conventions as gen_showcase.py: 32px tiles, stone gid 157,
layers layer1/layer2/objects/walls/walls2, interaction pieces and
portal/fan objects centred on their placement tile (addc), most
other objects at tile corners (add). Shell: 2-tile ceiling, 4-tile
foundation, 2-tile side walls. Visible tiles only — no invisible
blockers anywhere in generated maps.
"""
import json
import os
import sys

STONE = 157


def prop(name, ptype, value):
    return {"name": name, "type": ptype, "value": value}


class MapBuilder:
    def __init__(self, width, height):
        self.W, self.H = width, height
        self.walls = [0] * (width * height)
        self.walls2 = [0] * (width * height)
        self.layer1 = [0] * (width * height)
        self.layer2 = [0] * (width * height)
        self.objects = []
        self.properties = []  # Tiled map properties (e.g. mode)
        self._next_id = 1
        self._ckpt = 0
        # Shell.
        self.rect(0, 0, width - 1, 1)
        self.rect(0, height - 4, width - 1, height - 1)
        self.rect(0, 0, 1, height - 1)
        self.rect(width - 2, 0, width - 1, height - 1)

    # --- tiles -----------------------------------------------------
    def set_tile(self, x, y, gid=STONE):
        if 0 <= x < self.W and 0 <= y < self.H:
            self.walls[y * self.W + x] = gid

    def rect(self, x0, y0, x1, y1, gid=STONE):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.set_tile(x, y, gid)

    def floor(self, x0, x1, row):
        """Solid block from row down to the foundation."""
        self.rect(x0, row, x1, self.H - 5)

    def platform(self, x, y, w):
        self.rect(x, y, x + w - 1, y)

    def stairs(self, x, y, top_w=7):
        """Two 3-wide steps rising 2 tiles each, then a landing.

        (x, y) is the first step; landing top is y-4.
        """
        self.platform(x, y, 3)
        self.platform(x + 3, y - 2, 3)
        self.platform(x + 6, y - 4, top_w)

    def divider(self, x, floor_row, top=6):
        """Room wall with a 4-tile doorway gap above floor_row."""
        self.rect(x, top, x, floor_row - 5)
        self.rect(x, floor_row, x, self.H - 5)

    def wall(self, x, top, bottom):
        self.rect(x, top, x, bottom)

    # --- objects ---------------------------------------------------
    def add(self, name, tx, ty, w=32, h=32, props=None, rotation=0,
            text=None):
        obj = {"height": h, "id": self._next_id, "name": name,
               "rotation": rotation, "type": "", "visible": True,
               "width": w, "x": tx * 32, "y": ty * 32}
        self._next_id += 1
        if props:
            obj["properties"] = props
        if text is not None:
            obj["text"] = {"text": text, "wrap": True}
        self.objects.append(obj)
        return obj

    def addc(self, name, tx, ty, w=32, h=32, props=None, rotation=0):
        """Centre coords (interaction pieces + portal + fan)."""
        obj = self.add(name, tx, ty, w, h, props, rotation)
        obj["x"] += 16
        obj["y"] += 16
        return obj

    def spawn(self, tx, floor_row):
        self.add("spawnPlayer", tx, floor_row - 4)

    def finish(self, tx, floor_row):
        self.add("spawnFinishLine", tx, floor_row - 2)

    def checkpoint(self, tx, floor_row):
        self.add("spawnCheckpoint", tx, floor_row - 2,
                 props=[prop("index", "int", self._ckpt)])
        self._ckpt += 1

    def sign(self, tx, ty, text):
        self.add("spawnText", tx, ty, text=text)

    def coins(self, x0, y, n):
        for i in range(n):
            self.add("spawnCoin", x0 + i * 2, y,
                     props=[prop("float", "bool", True)])

    def enemy(self, name, tx, floor_row):
        """Floor-standing enemy (feet on floor_row)."""
        self.add(name, tx, floor_row - 2)

    def door(self, x, floor_row, link=None, key=None, height=4):
        props = [prop("height", "int", height)]
        if key:
            props.append(prop("key", "string", key))
        else:
            props.append(prop("link", "string", link))
        self.addc("spawnDoor", x, floor_row - 1, props=props)

    def switch(self, tx, floor_row, link, duration=0):
        props = [prop("link", "string", link)]
        if duration:
            props.append(prop("duration", "int", duration))
        self.addc("spawnSwitch", tx, floor_row - 1, props=props)

    def plate(self, tx, floor_row, link, hold=3):
        self.addc("spawnPressurePlate", tx, floor_row - 1,
                  props=[prop("link", "string", link),
                         prop("hold", "int", hold)])

    def key(self, tx, ty, link):
        self.addc("spawnKey", tx, ty,
                  props=[prop("link", "string", link)])

    def spikes(self, tx, floor_row, width=4, damage=5):
        self.addc("spawnSpikes", tx, floor_row - 1,
                  props=[prop("width", "int", width),
                         prop("damage", "int", damage)])

    def mplatform(self, tx, ty, dx=0, dy=0, period=7, width=3, phase=0):
        props = [prop("dx", "int", dx), prop("dy", "int", dy),
                 prop("period", "int", period),
                 prop("width", "int", width)]
        if phase:
            props.append(prop("phase", "float", phase))
        self.addc("spawnMovingPlatform", tx, ty, props=props)

    def fan(self, tx, ty, rotation=0, power=760, duration=300):
        """Booster. rotation: 0 up, 45 NE, 90 east (8-way)."""
        self.addc("spawnBooster", tx, ty, rotation=rotation,
                  props=[prop("power", "int", power),
                         prop("duration", "int", duration)])

    def portal(self, tx, ty, index, other, rotation=0,
               color="0x0000FF"):
        """Portal. Exit direction from rotation: 0 up, 90 east."""
        self.addc("spawnPortal", tx, ty, w=64, h=46, rotation=rotation,
                  props=[prop("color", "string", color),
                         prop("index", "int", index),
                         prop("otherPortal", "int", other)])

    # --- assemble --------------------------------------------------
    def build(self):
        layers = []
        lid = [1]

        def tilelayer(name, data):
            layers.append({"data": data, "height": self.H, "id": lid[0],
                           "name": name, "opacity": 1,
                           "type": "tilelayer", "visible": True,
                           "width": self.W, "x": 0, "y": 0})
            lid[0] += 1

        tilelayer("layer1", self.layer1)
        tilelayer("layer2", self.layer2)
        layers.append({"draworder": "topdown", "id": lid[0],
                       "name": "objects", "objects": self.objects,
                       "opacity": 1, "type": "objectgroup",
                       "visible": True, "x": 0, "y": 0})
        lid[0] += 1
        tilelayer("walls", self.walls)
        tilelayer("walls2", self.walls2)
        extra = ({"properties": self.properties}
                 if self.properties else {})
        return {**extra,
            "compressionlevel": -1, "height": self.H,
            "infinite": False, "layers": layers,
            "nextlayerid": lid[0], "nextobjectid": self._next_id,
            "orientation": "orthogonal",
            "renderorder": "right-down", "tiledversion": "1.10.2",
            "tileheight": 32, "tilewidth": 32,
            "tilesets": [{"columns": 30, "firstgid": 1,
                          "image": "tilesheet.png",
                          "imageheight": 960, "imagewidth": 960,
                          "margin": 0, "name": "tilesheet",
                          "spacing": 0, "tilecount": 900,
                          "tileheight": 32, "tilewidth": 32}],
            "type": "map", "version": "1.10", "width": self.W,
        }

    def write(self, path, label, optional_rects=()):
        """Build, run the clearance validator, write JSON. Exits
        nonzero on clearance errors so a broken map never ships."""
        m = self.build()
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import map_clearance
        repo = os.path.dirname(os.path.dirname(
            os.path.abspath(__file__)))
        errors = map_clearance.validate(
            m, optional_rects=optional_rects, repo_root=repo,
            label=label)
        if errors:
            print(f"{label}: CLEARANCE ERRORS:")
            for e in errors:
                print(" -", e)
            raise SystemExit(1)
        os.makedirs(os.path.dirname(os.path.abspath(path)),
                    exist_ok=True)
        with open(path, "w") as f:
            json.dump(m, f)
        print(f"{label}: wrote {path} ({self.W}x{self.H}, "
              f"{len(self.objects)} objects, {self._ckpt} checkpoints, "
              f"{os.path.getsize(path) // 1024} KB) clearance OK")
        return m
