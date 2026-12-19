#!/usr/bin/env python3
"""Hub rethink generator — rebuilds tilemapHome.json from the
snapshot of Krazay17's original (tools/hub_original.json).

Design (Evan: the previous patchwork — bolted-on basement slab,
detached wings, crouch undercroft, 25-tile drop shaft — is gone).
One cohesive home radiating from Josh's core, all on the 32px grid,
his brick 282 + layer2 decor (685 window / 533 trim / 794 floor
trim / 625 fill, all tiles he already used):

  * WEST HALL (Worlds 1-6): a single tall hall west of the core at
    his lower-floor level (floor top y=3360, continuous with his
    floor), roofed at row 85 like the east wing, six numbered bays
    (W1 nearest the core, W6 at the west end) divided by hanging
    arch pilasters you walk under, solid plinth foundation below,
    bell-tower landmark over the west end. Entry through doorway
    cuts in his west wall (x50-51) and column (x58-59).
  * EAST HALL (Worlds 7-10 + Flowline): a full-height lower hall
    east of the core on his row-128 slab (floor top y=4096) —
    704px of headroom under its ceiling, no crouching, no drop
    shaft (the old x116-120 shaft cut is filled back; his tiles
    there are restored). Reached by a GRAND STAIR descending east
    from his own floor gap x97-102 (tread 3 tiles, rise 2 tiles,
    solid stair mass with a 128px-headroom service corridor under
    it to his old undercroft / portal7), through an arch doorway
    in his column x131-132. Five bays eastward, Flowline in a
    wide arch-framed end bay as the finale landmark.
  * EAST GALLERY above the east hall (floor top y=3040, his
    row-95 platform extended east, roofed at row 85 to match the
    west hall): bay rooms with arch doorways, his portal8 inside,
    entered through a doorway cut in his column x138-139.
  * Stairwell at the west end (opening x4-5 west of W6,
    tread-3/rise-2 steps east in the plinth, slab corridor east
    under the flight) to Josh's old undercroft / portal7;
    return loop east to the east hall + grand stair.
  * East steps x107-112 on the spawn platform up toward his
    row-95 platform / gallery. Return to spawn from the lower
    floor is the approved flap hop onto his 160px spawn ledge
    (a stair there would block the lower corridor).
  * Every required route is walk / fall / ground-jump only
    (rise <= 2 tiles, tread >= 3, headroom >= body + 1 tile on
    new geometry; the only sub-128px headroom left is Josh's own
    under-platform stretch and undercroft underside, flagged in
    the report). No one-way drops on required routes.

Rules enforced here:
  * His tiles are never removed or changed except the explicit
    DOORWAY_CUTS below (2 wide x 4 high = 128px headroom, player
    body 40.25x87.5px; the east-hall cut removes only row 124,
    rows 125-127 under his column were already open).
  * New tiles only land on empty cells; merging into an existing
    solid cell keeps his gid untouched.
  * Locator/spawnPlayer/all objects copied through unchanged.

Usage: python3 tools/gen_hub.py [--check]
"""
import json
import sys

REPO = __file__.rsplit("/tools/", 1)[0]
TILEMAP = f"{REPO}/public/assets/tilemapHome.json"
SNAPSHOT = f"{REPO}/tools/hub_original.json"

BRICK = 282                      # his only wall tile
BRICK_V = 0xA0000000 | 282       # rotated variant he uses on walls
WINDOW = 685                     # layer2 decor he uses in the hill
TRIM = 533                       # layer2 decor trim row
FLOOR_TRIM = 794                 # layer2 floor trim (his row 104)
FILL = 625                       # layer2 interior fill (his hill)

# The ONLY removals of his tiles: doorway holes, 2 wide x 4 high.
DOORWAY_CUTS = (
    [(x, y) for x in (50, 51) for y in (101, 102, 103, 104)]    # west wall -> west hall
    + [(x, y) for x in (58, 59) for y in (101, 102, 103, 104)]  # column -> shops corridor
    + [(x, 124) for x in (131, 132)]                            # column -> east hall (125-127 already open)
    + [(x, y) for x in (138, 139) for y in (91, 92, 93, 94)]    # column -> east gallery
)

# Portal bay centres (tile x), mirrored in Home.js portalData.
WEST_BAYS = [43, 36, 29, 22, 15, 8]        # W1..W6, east -> west
EAST_BAYS = [144, 154, 164, 174, 184]      # W7..W10, Flowline
# (Flowline bay stops short of Josh's spawnPortal pair object at
# x6255 on the slab, which teleports to the top of the east wall.)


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

    def bay_decor(cx, floor_row):
        """Window behind the portal + floor trim, per bay."""
        for x in (cx - 1, cx):
            for y in (floor_row - 7, floor_row - 6):
                put("layer2", x, y, WINDOW)

    # ================= WEST HALL (W1-W6, floor top 3360) =========
    rect("walls", 4, 49, 105, 106)              # hall floor (his level)
    rect("walls", 52, 57, 105, 106)             # pocket floor to shops corridor
    rect("walls", 4, 49, 107, 127, BRICK_V)     # solid plinth to his slab
    rect("walls", 2, 3, 86, 104, BRICK_V)       # west end wall
    rect("walls", 3, 51, 85, 85)                # roof (merges into his hill)
    rect("walls", 11, 49, 84, 84)               # parapet
    # Bell-tower landmark over the west end (decor, no entry).
    rect("walls", 4, 5, 76, 84, BRICK_V)
    rect("walls", 9, 10, 76, 84, BRICK_V)
    rect("walls", 3, 11, 75, 75)                # tower cap
    for x in (6, 7):
        for y in (79, 80):
            put("layer2", x, y, WINDOW)
    rect("layer2", 6, 8, 76, 84, FILL)          # tower face fill
    # Hanging arch pilasters between bays (walk under: bottom
    # 3168, headroom 192px above the hall floor).
    for bx in (11, 18, 25, 32, 39):
        rect("walls", bx, bx + 1, 86, 98, BRICK_V)
    for cx in WEST_BAYS:
        bay_decor(cx, 105)
        put("layer2", cx, 112, WINDOW)          # plinth window
    # Stairwell at the west end down to Josh's old undercroft
    # (portal7): floor opening x4-5 west of the W6 bay (no portal
    # box above it, thoroughfare to W6 does not cross it),
    # tread-3/rise-2 steps descending east in the plinth to his
    # slab, then a 128px corridor east through the plinth under
    # the flight. Return loop is east through the undercroft to
    # the east hall + grand stair. Carving only removes our
    # floor/plinth tiles.
    def carve(x0, x1, y0, y1):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                layers["walls"][y * W + x] = 0
    carve(4, 5, 105, 108)                       # opening + channel
    for k in range(10):
        x0 = 4 + 3 * k
        top_row = 109 + 2 * k                   # top 3488 + 64k
        carve(x0, x0 + 2, 107, top_row - 1)     # channel above step
        rect("walls", x0, x0 + 2, top_row, top_row + 1)
        rect("walls", x0, x0 + 2, top_row + 2, 123, BRICK_V)
    carve(34, 49, 124, 127)                     # plinth corridor east
    rect("layer2", 6, 49, 104, 104, FLOOR_TRIM)
    rect("layer2", 6, 49, 87, 87, TRIM)         # trim under roof beam
    rect("layer2", 6, 49, 108, 108, TRIM)       # plinth trim

    # (No plaza steps west of the spawn platform: a stair there
    # blocks the lower corridor east-west and its top step is a
    # 192px wall from the east side. Josh's spawn platform is a
    # 160px ledge over the lower floor — the approved mid-air
    # flap hop back up to it is the return, corridor stays open.)
    # East steps on the spawn platform -> jump east to his row-95
    # platform (top 3040); the gap x113-118 east of them stays
    # open as the drop to the lower floor / tutorial corridor.
    rect("walls", 105, 108, 98, 99)             # step top 3136
    rect("walls", 109, 112, 96, 97)             # step top 3072

    # ================= GRAND STAIR (plaza gap -> east hall) ======
    # Descends east from his floor gap x97-102: tread 3, rise 2,
    # 11 steps from floor 3360 to his slab 4096. Solid mass under
    # the flight east of x102, with a service corridor (rows
    # 124-127, 128px headroom) under it to his old undercroft.
    for k in range(11):
        x0 = 97 + 3 * k
        top_row = 107 + 2 * k                   # top 3424 + 64k
        rect("walls", x0, x0 + 2, top_row, top_row + 1)
        if k >= 2:
            rect("walls", x0, x0 + 2, top_row + 2, 123, BRICK_V)

    # ================= EAST HALL (W7-W10 + Flowline) =============
    # Ceiling = gallery floor (top 3040); hall floor is his slab
    # (top 4096): 1056px tall, pilasters hang to 3552.
    rect("walls", 140, 197, 95, 96)             # ceiling / gallery floor
    rect("walls", 140, 197, 85, 85)             # gallery roof (west height)
    rect("walls", 196, 197, 86, 94, BRICK_V)    # gallery east end wall
    for bx in (149, 159, 169, 179, 188):
        rect("walls", bx, bx + 1, 86, 90, BRICK_V)    # gallery columns
        rect("walls", bx, bx + 1, 97, 110, BRICK_V)   # hall pilasters
        # gallery arch doorway gap rows 91-94 (128px) between them
    rect("walls", 195, 196, 97, 110, BRICK_V)   # east end arch pilaster
    for cx in EAST_BAYS:
        bay_decor(cx, 128)
    rect("layer2", 133, 197, 127, 127, FLOOR_TRIM)
    rect("layer2", 140, 197, 87, 87, TRIM)      # gallery trim under roof
    rect("layer2", 140, 197, 98, 98, TRIM)      # hall trim under ceiling
    for cx in EAST_BAYS:                        # gallery windows
        put("layer2", cx, 92, WINDOW)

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
