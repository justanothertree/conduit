#!/usr/bin/env python3
"""Hub restoration generator — rebuilds tilemapHome.json from the
snapshot of Krazay17's original (tools/hub_original.json; commit
97537dc is absent locally, and per brief the pre-edit file at HEAD
08372a4 was byte-identical to it).

Rules enforced here:
  * His tiles are never removed or changed, except the explicit
    DOORWAY_CUTS below (3-tile-high door holes, player body is
    40.25x87.5px so 96px clears it).
  * New tiles only land on empty cells; merging into an existing
    solid cell keeps his gid untouched.
  * Locator/spawnPlayer/all objects are copied through unchanged.

Design (all 32px grid, his tile 282 brick + layer2 decor 685
window / 533 trim, tapered undersides like his islands):
  * West wing corridor (floor top y=3360, joining his lower
    floor) with floor alcoves for Worlds 3/8/5/7/2/1: each
    portal centre is 160px above the floor, so the thoroughfare
    passes under its 140px box and a jump enters it. Doorway
    cuts in his west wall x50-51 and column x58-59 connect the
    wing; a ledge tower in his style caps the west end.
  * East wing floor (top y=3360) east of the tutorial platform,
    doorway cut in his column x131-132 to a step up to that
    platform, drop gap x174-176 down to the south wing.
  * South undercroft wing on his row-128 slab (floor top
    y=4096), reached by the drop-shaft cut x116-120 rows105-109
    in his east lower floor: World 10 / World 6 / World 4 floor
    alcoves (portals 160px above the floor), the Flowline
    platform (top y=3872, step east, corridor passing under
    it), and the World 9 room at the east end, 1780px east of
    the tutorial portal.

Usage: python3 tools/gen_hub.py [--check]
"""
import json
import sys

REPO = __file__.rsplit("/tools/", 1)[0]
TILEMAP = f"{REPO}/public/assets/tilemapHome.json"
SNAPSHOT = f"{REPO}/tools/hub_original.json"

BRICK = 282                      # his only wall tile
BRICK_V = 0xA0000000 | 282       # rotated variant he uses on walls
BRICK_U = 0xC0000000 | 282       # flipped variant (undersides)
WINDOW = 685                     # layer2 decor he uses in the hill
TRIM = 533                       # layer2 decor trim row

# The ONLY removals of his tiles: doorway holes, 2 wide x 3 high.
DOORWAY_CUTS = (
    [(x, y) for x in (50, 51) for y in (102, 103, 104)]      # west wall -> west wing
    + [(x, y) for x in (58, 59) for y in (102, 103, 104)]    # column -> World 2 pocket
    + [(x, y) for x in (131, 132) for y in (102, 103, 104)]  # column -> tutorial step
    + [(x, y) for x in (116, 117, 118, 119, 120) for y in (105, 106, 107, 108, 109)]  # drop hole -> east undercroft
)


def build():
    snap = json.load(open(SNAPSHOT))
    tilemap = json.load(open(TILEMAP))
    W, H = snap["width"], snap["height"]
    layers = {name: [0] * (W * H) for name in snap["layers"]}
    for name, entries in snap["layers"].items():
        for i, gid in entries:
            layers[name][i] = gid

    added, merged = [], []

    def put(layer, x, y, gid):
        assert 0 <= x < W and 0 <= y < H, (layer, x, y)
        i = y * W + x
        if layers[layer][i]:
            merged.append((layer, x, y, layers[layer][i]))
            return
        layers[layer][i] = gid
        added.append((layer, x, y, gid))

    def rect(layer, x0, x1, y0, y1, gid=BRICK):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                put(layer, x, y, gid)

    def wall(x0, x1, y_top, y_bot=104, door=True):
        """Partition wall with a 3-tile doorway gap at rows 102-104."""
        rect("walls", x0, x1, y_top, 101 if door else y_bot, BRICK_V)
        if not door:
            rect("walls", x0, x1, 102, y_bot, BRICK_V)

    # ---- west wing corridor + tapered underside (his island style)
    rect("walls", 4, 57, 105, 106)
    rect("walls", 6, 55, 107, 107, BRICK_U)
    rect("walls", 8, 53, 108, 108, BRICK_U)
    rect("walls", 10, 51, 109, 109, BRICK_U)
    rect("walls", 12, 49, 110, 110, BRICK_U)

    # ---- ledge tower, west end (wide alternating ledges, rise 64px)
    wall(4, 5, 86, door=False)          # tower west wall
    rect("walls", 3, 5, 85, 85)         # cap slab
    rect("walls", 12, 13, 86, 92, BRICK_V)  # tower east arch (open below)
    rect("walls", 11, 14, 85, 85)
    # Wide alternating ledges up the tower, rise 64px
    for i, (lx0, lx1) in enumerate(((6,10),(9,13),(6,10),(9,13),(6,10),(9,13))):
        rect("walls", lx0, lx1, 103 - 2 * i, 104 - 2 * i)
    rect("walls", 4, 8, 90, 91)         # tower platform (top 2880)
    put("layer2", 4, 92, WINDOW)

    # ---- west floor alcoves W3/W8/W5/W7 (portals in Home.js,
    #      160px above the corridor floor; labels/braziers there)
    # ---- World 2 floor alcove in the pocket west of his column
    # x58-59: portal 160px above the corridor floor, thoroughfare
    # passes under its box, a jump enters it (like W6/W4).
    put("layer2", 53, 100, WINDOW)

    # ---- World 1 floor alcove off the west lower corridor:
    # portal 160px above the floor, thoroughfare passes under
    # its box, a jump enters it. Arches frame the alcove.
    for ax in (68, 77):
        rect("walls", ax, ax + 1, 92, 98, BRICK_V)
        rect("walls", ax - 1, ax + 2, 91, 91)
        put("layer2", ax, 95, WINDOW)
    # ---- stair to his row-95 platform (bridges over tutorial portal)
    rect("walls", 110, 112, 103, 104)   # stair step (top 3296)
    rect("walls", 113, 115, 101, 102)   # stair step (top 3232)
    # (no step at x116-118: it would pin against his platform face;
    # jump east from the x113-115 step to the ledge over tutorial)

    # ---- east wing floor + tutorial step; south undercroft wing
    rect("walls", 133, 173, 105, 106)
    rect("walls", 177, 186, 105, 106)   # drop gap x174-176 to south undercroft
    # South undercroft: corridor on his row-128 slab passes
    # under his tapered underside (bottom 4000 at x131-132).
    # W6/W4 floor alcoves: portals 160px above the floor, the
    # corridor passes under their boxes toward World 9.
    # Flowline platform (top 3872) + step east;
    # corridor passes under the platform toward World 9.
    rect("walls", 155, 159, 121, 122)
    rect("walls", 160, 161, 124, 125)   # step east of platform (top 3968)
    for x in range(155, 160):
        put("layer2", x, 122, TRIM)
    rect("walls", 165, 166, 112, 123, BRICK_V)  # W9 room partition, door 124-127
    put("layer2", 165, 116, WINDOW)
    rect("walls", 186, 187, 105, 127, BRICK_V)
    rect("walls", 133, 135, 104, 104)   # step up to tutorial platform (top 3328)
    # ---- World 10 floor alcove in the south undercroft corridor,
    # west of World 6 (portal in Home.js, 160px above the row-128
    # floor; the thoroughfare to W6/W4/W9 passes under its box).
    # Additive only: an arch cap + trim under his tapered
    # underside and a window behind the portal — no doorway cut
    # needed, the corridor itself is the entry, and none of his
    # tiles are touched (put() merges into his cells unchanged).
    rect("walls", 123, 128, 119, 119)   # alcove arch cap
    for x in range(123, 129):
        put("layer2", x, 120, TRIM)
    put("layer2", 126, 121, WINDOW)
    wall(186, 187, 88, door=False)      # east end wall
    rect("walls", 185, 188, 87, 87)
    put("layer2", 186, 92, WINDOW)

    # ---- doorway cuts in his tiles (the only removals)
    for x, y in DOORWAY_CUTS:
        i = y * W + x
        assert layers["walls"][i], f"cut at {(x, y)} was not solid"
        layers["walls"][i] = 0

    for layer in tilemap["layers"]:
        if layer["type"] == "tilelayer":
            layer["data"] = layers[layer["name"]]
        elif layer["type"] == "objectgroup":
            assert layer["objects"] == snap["objects"], "objects changed!"
    return tilemap, added, merged


if __name__ == "__main__":
    tilemap, added, merged = build()
    print(f"gen_hub: {len(added)} tiles added, {len(merged)} merged into his "
          f"tiles (unchanged), {len(DOORWAY_CUTS)} doorway-cut tiles")
    if "--check" in sys.argv:
        current = json.load(open(TILEMAP))
        same = all(a.get("data") == b.get("data") and a.get("objects") == b.get("objects")
                   for a, b in zip(current["layers"], tilemap["layers"]))
        print("gen_hub: tilemapHome.json", "matches generator output" if same
              else "DIFFERS from generator output")
        sys.exit(0 if same else 1)
    with open(TILEMAP, "w") as f:
        json.dump(tilemap, f)
    print(f"gen_hub: wrote {TILEMAP}")
