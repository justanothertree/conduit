#!/usr/bin/env python3
"""Three hand-built race maps (item 4, 2026-12-09) — LOCAL ONLY.

Race mode (map property mode='race'): no mobs, no bosses, clean
lines and lava timing in the style of Home's race maps (Level 2
back-and-forth lava jumps, Level 3 lava triangles, Level 4 dash
buffs). Authored layouts, not procedural. Saved locally for Evan
to review; DO NOT publish without his yes.

  ember-switchback  lava hops, a climb, a dash flat, fan finish
  lava-metronome    moving-platform timing over a lava lake
  triangle-descent  long descending line under lava triangles

Usage: gen_race_maps.py [outdir]  (default tools/race-maps/)
Writes <slug>.json + manifest.json (bot route for
tools/playtest_yodo_maps.mjs). Clearance-validated before write;
lint with tools/map_lint.mjs.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from community_mapkit import MapBuilder, prop

LAVA = 329


def race(m):
    m.properties = [prop("mode", "string", "race")]
    return m


def lava(m, x0, x1, row):
    for x in range(x0, x1 + 1):
        m.walls2[row * m.W + x] = LAVA


def dash(m, tx, ty):
    m.add("spawnDashBuff", tx, ty)


def ember_switchback():
    m = race(MapBuilder(160, 48))
    F = 40
    m.floor(2, 24, F)
    m.spawn(5, F)
    m.sign(4, 34, "EMBER SWITCHBACK")
    m.checkpoint(7, F)
    m.coins(12, 37, 3)
    # Lava hops up to the high flat.
    lava(m, 25, 38, 43)
    m.platform(27, 40, 4)
    m.platform(33, 38, 4)
    m.floor(39, 58, 36)
    m.checkpoint(41, 36)
    dash(m, 50, 34)
    m.coins(52, 33, 3)
    # Drop to the low flat, spike strip on the line.
    lava(m, 59, 61, 43)
    m.platform(60, 39, 3)
    m.floor(62, 80, 42)
    m.checkpoint(64, 42)
    m.spikes(70, 42, width=4)
    # Stairs back up.
    m.platform(82, 40, 3)
    m.platform(85, 38, 3)
    m.floor(88, 106, 36)
    m.checkpoint(90, 36)
    dash(m, 98, 34)
    # Second lava crossing, higher line.
    lava(m, 107, 122, 43)
    m.platform(109, 36, 4)
    m.platform(115, 34, 4)
    m.platform(120, 36, 3)
    m.floor(123, 142, 38)
    m.checkpoint(125, 38)
    # East fan over the last lava to the finish.
    lava(m, 143, 150, 43)
    m.fan(140, 37, rotation=90, power=900, duration=400)
    m.floor(151, 157, 38)
    m.finish(154, 38)
    route = [
        ["goto", 22, F, {"jumpAt": 23}],
        ["goto", 28, 40, {"jumpAt": 29}],
        ["goto", 34, 38, {"jumpAt": 35}],
        ["goto", 45, 36],
        ["goto", 66, 42, {"jumpAt": 57}],
        ["goto", 78, 42],
        ["goto", 83, 40], ["goto", 86, 38], ["goto", 95, 36],
        ["goto", 110, 36, {"jumpAt": 105}],
        ["goto", 116, 34, {"jumpAt": 111}],
        ["goto", 121, 36, {"jumpAt": 117}],
        ["goto", 130, 38, {"jumpAt": 121}],
        ["goto", 141, 38, {"pass": True}],
        ["goto", 154, 38],
    ]
    return m, route, ()


def lava_metronome():
    m = race(MapBuilder(150, 48))
    F = 40
    m.floor(2, 22, F)
    m.spawn(5, F)
    m.sign(4, 34, "LAVA METRONOME")
    m.checkpoint(7, F)
    # Ride 1: horizontal platform over the lake.
    lava(m, 23, 37, 43)
    m.mplatform(25, 40, dx=8, period=6, width=4)
    m.floor(38, 52, F)
    m.checkpoint(40, F)
    m.coins(44, 37, 3)
    # Stair hops up to the high ledge (clearance sim cannot
    # credit a vertical platform ride, so the climb is geometry).
    lava(m, 53, 61, 43)
    m.platform(54, 38, 4)
    m.platform(59, 36, 3)
    m.floor(62, 80, 34)
    m.checkpoint(64, 34)
    dash(m, 72, 32)
    # Drop line over lava to the mid island.
    lava(m, 81, 95, 43)
    m.platform(83, 36, 4)
    m.platform(89, 38, 4)
    m.floor(96, 110, F)
    m.checkpoint(98, F)
    # Ride 3: horizontal, then fan finish.
    lava(m, 111, 125, 43)
    m.mplatform(113, 40, dx=8, period=5, width=4)
    m.floor(126, 147, F)
    m.checkpoint(128, F)
    m.coins(134, 37, 3)
    m.finish(142, F)
    route = [
        ["goto", 20, F],
        ["waitPlat", 25, "low", 0.05],
        ["goto", 25, 40, {"noNeedUp": True, "tol": 10,
                          "jumpAt": 22}],
        ["waitPlat", 25, "high", 0.85],
        ["goto", 45, F],
        ["goto", 50, F, {"jumpAt": 51}],
        ["goto", 55, 38, {"jumpAt": 56}],
        ["goto", 60, 36, {"jumpAt": 60}],
        ["goto", 70, 34],
        ["goto", 84, 36, {"jumpAt": 79}],
        ["goto", 90, 38, {"jumpAt": 85}],
        ["goto", 102, F, {"jumpAt": 91}],
        ["goto", 108, F],
        ["waitPlat", 113, "low", 0.05],
        ["goto", 113, 40, {"noNeedUp": True, "tol": 10,
                           "jumpAt": 110}],
        ["waitPlat", 113, "high", 0.85],
        ["goto", 142, F],
    ]
    return m, route, ()


def triangle_descent():
    m = race(MapBuilder(170, 56))
    lava(m, 2, 167, 51)
    # Start high, descend east in one clean line.
    m.floor(2, 20, 16)
    # floor() fills to foundation; carve the drop shaft back out
    # so the descent is over lava, not a solid block.
    for y in range(17, 51):
        for x in range(2, 21):
            m.walls[y * m.W + x] = 0
    m.rect(2, 16, 20, 16)
    m.spawn(5, 16)
    m.sign(4, 10, "TRIANGLE DESCENT")
    m.checkpoint(7, 16)
    dash(m, 14, 14)
    steps = [  # (x, row, width) descending platforms
        (24, 19, 6), (34, 22, 6), (44, 25, 6), (54, 28, 6),
        (64, 31, 6), (74, 34, 6), (84, 37, 6), (94, 40, 6),
        (104, 43, 6), (114, 45, 8),
    ]
    for x, row, w in steps:
        m.platform(x, row, w)
        # Lava triangle hanging well above the line (Level 3 style).
        cx = x + w // 2
        for dy, half in [(0, 3), (1, 2), (2, 1), (3, 0)]:
            lava(m, cx - half, cx + half, row - 14 + dy)
    m.checkpoint(66, 31)
    m.checkpoint(96, 40)
    dash(m, 56, 26)
    dash(m, 106, 41)
    m.coins(36, 19, 3)
    m.coins(86, 34, 3)
    # Low flat to the finish, one spike strip on the line.
    m.rect(126, 45, 167, 45)
    m.checkpoint(128, 45)
    m.spikes(140, 45, width=4)
    m.finish(158, 45)
    route = [["goto", 18, 16]]
    for x, row, w in steps:
        route.append(["goto", x + w // 2, row,
                      {"jumpAt": x - 4}])
    route += [["goto", 132, 45, {"jumpAt": 120}],
              ["goto", 158, 45]]
    return m, route, ()


MAPS = [
    ("ember-switchback", "Ember Switchback", "medium",
     "Lava hops, a climb, a dash flat and a fan finish.",
     ember_switchback),
    ("lava-metronome", "Lava Metronome", "medium",
     "Moving-platform timing over a lava lake. Ride the beat.",
     lava_metronome),
    ("triangle-descent", "Triangle Descent", "easy",
     "One long descending line under the lava triangles.",
     triangle_descent),
]


def main():
    outdir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "race-maps")
    manifest = []
    for slug, title, difficulty, pitch, builder in MAPS:
        m, route, optional = builder()
        m.write(os.path.join(outdir, slug + ".json"), slug,
                optional_rects=optional)
        manifest.append({
            "slug": slug, "title": title, "author": "Yodo",
            "difficulty": difficulty, "pitch": pitch,
            "mode": "race", "file": slug + ".json",
            "route": route,
        })
    with open(os.path.join(outdir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    print(f"manifest: {len(manifest)} race maps in {outdir} "
          "(local only, not published)")


if __name__ == "__main__":
    main()
