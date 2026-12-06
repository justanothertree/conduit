#!/usr/bin/env python3
"""Generate Yodo's five community maps (2026-12-05 batch).

Evan loved the showcase ("The Long Way Through", 3W7238) and asked
for more. Difficulty spread 2 easy / 2 medium / 1 hard:

  portal-practice   easy    portal pairs + switches/doors
  fan-flight-school easy    8-way fans over spike pits
  the-key-maze      medium  keys/doors + moving platforms
  dash-lap          medium  short speedrun, portal skip
  the-long-gauntlet hard    everything, checkpoints per room

Usage: gen_yodo_maps.py [outdir]  (default tools/yodo-maps/)
Writes <slug>.json per map plus manifest.json (title, pitch,
difficulty, and the playtest bot route used by
tools/playtest_yodo_maps.mjs). Every map is clearance-validated
(tools/map_clearance.py) before it is written; publish with
tools/publish_yodo_maps.mjs after a playtest clear.

Design rules: visible walls only, required routes need no flap or
wall-run (wall-climb/momentum are shortcuts, never gates), large
enemies stand on the floor, failsafe fans/steps out of every pit.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from community_mapkit import MapBuilder

F = 48  # main floor row for the 56-tall maps


def portal_practice():
    m = MapBuilder(132, 56)
    # R1 switch -> door
    m.floor(2, 26, F)
    m.spawn(5, F)
    m.sign(4, 42, "PORTAL PRACTICE")
    m.sign(12, 42, "FLIP THE SWITCH")
    m.checkpoint(7, F)
    m.coins(10, 45, 3)
    m.switch(20, F, "a")
    m.divider(27, F)
    m.door(27, F, link="a")
    # R2 portal through a solid wall (no doorway at all)
    m.floor(28, 52, F)
    m.checkpoint(30, F)
    m.sign(31, 42, "WALK INTO THE PORTAL")
    m.portal(46, 45, 1, 2, rotation=0)
    m.wall(53, 6, 51)
    # R3 exit east, ledge switch -> door
    m.floor(54, 78, F)
    m.portal(58, 42, 2, 1, rotation=90)
    m.checkpoint(60, F)
    m.sign(62, 42, "SPEED IN - SPEED OUT")
    m.stairs(64, 46, top_w=6)
    m.switch(73, 42, "b")
    m.coins(71, 39, 3)
    m.divider(79, F)
    m.door(79, F, link="b")
    # R4 fall through a portal, keep your speed
    m.floor(80, 91, F)
    m.checkpoint(82, F)
    m.sign(83, 42, "FALL THROUGH")
    m.fan(93, 51, rotation=0, power=780)  # failsafe back up
    m.portal(98, 50, 3, 4, rotation=0, color="0xFF8800")
    m.floor(104, 129, F)
    m.portal(108, 43, 4, 3, rotation=90, color="0xFF8800")
    m.checkpoint(112, F)
    m.sign(114, 42, "YOU MADE IT")
    m.coins(116, 45, 3)
    m.finish(120, F)
    route = [
        ["goto", 20, F], ["goto", 34, F], ["portal", 46, F],
        ["goto", 63, F], ["goto", 65, 46], ["goto", 68, 44],
        ["goto", 73, 42], ["goto", 86, F], ["portal", 98, 52],
        ["goto", 120, F],
    ]
    return m, route, ()


def fan_flight_school():
    m = MapBuilder(132, 56)
    # Up fan to a ledge
    m.floor(2, 20, F)
    m.spawn(5, F)
    m.sign(4, 42, "FAN FLIGHT SCHOOL")
    m.sign(11, 42, "RIDE THE FAN UP")
    m.checkpoint(7, F)
    m.fan(17, 47, rotation=0, power=760)
    m.platform(21, 39, 11)
    m.coins(23, 36, 3)
    m.checkpoint(25, 39)
    # East fan over a spike pit (steps below as the slow way)
    m.floor(32, 48, F)
    m.checkpoint(34, F)
    m.sign(35, 42, "LEAN EAST - FLY")
    m.fan(46, 47, rotation=90, power=900, duration=400)
    m.spikes(53, 52, width=7)
    m.spikes(60, 52, width=5)
    m.platform(52, 50, 3)
    m.platform(57, 50, 3)
    m.platform(62, 50, 3)
    # Diagonal fan to a high ledge
    m.floor(66, 88, F)
    m.checkpoint(71, F)
    m.sign(72, 42, "DIAGONAL FAN")
    m.fan(84, 47, rotation=45, power=1000, duration=500)
    m.platform(94, 44, 13)
    m.coins(100, 41, 3)
    m.platform(91, 50, 3)
    m.platform(97, 50, 3)
    m.platform(102, 50, 3)
    # Drop to the finish
    m.floor(108, 129, F)
    m.checkpoint(112, F)
    m.sign(114, 42, "YOU MADE IT")
    m.coins(116, 45, 3)
    m.finish(122, F)
    route = [
        ["goto", 17, F, {"pass": True}], ["goto", 26, 39, {"tol": 160}], ["goto", 38, F],
        ["goto", 46, F, {"pass": True, "jumpAt": 43}], ["goto", 75, F], ["goto", 84, F, {"pass": True}],
        ["goto", 100, 44, {"tol": 160}], ["goto", 122, F],
    ]
    return m, route, ()


def the_key_maze():
    m = MapBuilder(138, 56)
    m.rect(0, 37, 137, 37)  # low enclosed ceiling
    # Red key on a ledge -> locked door
    m.floor(2, 22, F)
    m.spawn(5, F)
    m.sign(4, 42, "THE KEY MAZE")
    m.checkpoint(7, F)
    m.stairs(7, 46, top_w=7)
    m.key(16, 40, "red")
    m.divider(23, F)
    m.door(23, F, key="red")
    # Bridge over spikes, blue key ledge
    m.floor(24, 31, F)
    m.checkpoint(26, F)
    m.sign(25, 42, "BRIDGE")
    m.spikes(38, 52, width=8)
    m.platform(32, 48, 13)
    m.floor(45, 58, F)
    m.stairs(45, 46, top_w=5)
    m.key(53, 40, "blue")
    m.divider(59, F)
    m.door(59, F, key="blue")
    # Green key stairs
    m.floor(60, 72, F)
    m.checkpoint(62, F)
    m.sign(61, 42, "GREEN KEY UP THERE")
    m.stairs(73, 46, top_w=7)
    m.key(82, 40, "green")
    m.floor(79, 87, F)
    m.divider(88, F)
    m.door(88, F, key="green")
    # Plate holds the last door; moving platform or bridge below
    m.floor(89, 97, F)
    m.checkpoint(91, F)
    m.sign(90, 42, "PLATE HOLDS 60 SECONDS")
    m.plate(95, F, "p", hold=60)
    m.spikes(104, 52, width=8)
    m.mplatform(102, 48, dx=11, period=12, width=5)
    m.platform(103, 50, 11)
    m.floor(115, 124, F)
    m.divider(125, F)
    m.door(125, F, link="p")
    m.floor(126, 135, F)
    m.checkpoint(128, F)
    m.sign(127, 42, "YOU MADE IT")
    m.finish(132, F)
    route = [
        ["goto", 8, 46], ["goto", 11, 44], ["goto", 16, 42],
        ["goto", 30, F], ["goto", 46, 46], ["goto", 49, 44],
        ["goto", 53, 42], ["goto", 66, F], ["goto", 74, 46],
        ["goto", 77, 44], ["goto", 82, 42, {"tol": 80}],
        ["goto", 93, F], ["goto", 95, F], ["goto", 118, F],
        ["goto", 132, F],
    ]
    return m, route, ()


def dash_lap():
    m = MapBuilder(112, 48)
    f = 40
    m.floor(2, 22, f)
    m.spawn(5, f)
    m.sign(4, 34, "DASH LAP")
    m.sign(11, 34, "RUN - JUMP THE GAPS")
    m.checkpoint(7, f)
    # Gap 1 (step below is the slow way)
    m.spikes(26, 44, width=7)
    m.platform(26, 42, 3)
    m.floor(30, 48, f)
    m.spikes(43, f, width=3)
    # Fan gap; falling in finds the portal skip instead
    m.sign(38, 34, "FAN OR FALL - PORTAL SKIP")
    m.fan(47, 39, rotation=90, power=900, duration=400)
    m.spikes(53, 44, width=7)
    m.platform(50, 42, 3)
    m.portal(54, 42, 1, 2, rotation=0, color="0xFF8800")
    m.floor(58, 80, f)
    m.checkpoint(60, f)
    m.stairs(66, 38, top_w=8)
    # Last gap to the finish (portal exit lands here too)
    m.spikes(82, 44, width=5)
    m.platform(81, 42, 3)
    m.floor(85, 109, f)
    m.portal(89, 27, 2, 1, rotation=90, color="0xFF8800")
    m.sign(92, 34, "FINISH")
    m.coins(88, 37, 3)
    m.finish(98, f)
    route = [
        ["goto", 18, f],
        ["goto", 34, f, {"jumpAt": 21}],
        ["goto", 46, f, {"jumpAt": 39, "pass": True}],
        ["goto", 67, 38, {"tol": 64}], ["goto", 70, 36],
        ["goto", 75, 34],
        ["goto", 98, f, {"jumpAt": 78}],
    ]
    return m, route, ()


def the_long_gauntlet():
    m = MapBuilder(128, 56)
    f = 48
    # R1 timed switch, spikes, door
    m.floor(2, 20, f)
    m.spawn(5, f)
    m.sign(4, 42, "THE LONG GAUNTLET")
    m.checkpoint(7, f)
    m.switch(8, f, "a", duration=9)
    m.spikes(13, f, width=3)
    m.divider(21, f, top=10)
    m.door(21, f, link="a")
    # R2 fan, switch, spitter guarding the door
    m.floor(22, 40, f)
    m.checkpoint(24, f)
    m.sign(23, 42, "FLIP SWITCH")
    m.switch(30, f, "b", duration=30)
    m.divider(41, f, top=10)
    m.door(41, f, link="b")
    # R3 gold key, platform over spikes, locked door
    m.floor(42, 54, f)
    m.checkpoint(44, f)
    m.sign(43, 42, "GOLD KEY - RIDE")
    m.key(50, 46, "gold")
    m.spikes(60, 52, width=8)
    m.mplatform(57, 48, dx=6, period=12, width=5)
    m.platform(57, 50, 9)
    m.floor(65, 70, f)
    m.divider(71, f, top=10)
    m.door(71, f, key="gold")
    # R4 fan to a ledge, portal momentum drop
    m.floor(72, 82, f)
    m.checkpoint(74, f)
    m.sign(73, 42, "FAN - FALL THROUGH")
    m.fan(78, 47, rotation=0, power=760)
    m.platform(82, 38, 5)
    m.portal(92, 50, 1, 2, rotation=0)
    m.floor(98, 116, f)
    m.portal(102, 42, 2, 1, rotation=90)
    m.checkpoint(105, f)
    # R5 plate, spikes, timed door
    m.plate(108, f, "p", hold=12)
    m.spikes(113, f, width=3)
    m.divider(117, f, top=10)
    m.door(117, f, link="p")
    # R6 finish
    m.floor(118, 125, f)
    m.checkpoint(120, f)
    m.finish(122, f)
    route = [
        ["goto", 8, f], ["goto", 26, f, {"jumpAt": 10}],
        ["goto", 30, f, {"tol": 6}], ["wait", 1], ["goto", 46, f],
        ["goto", 50, f], ["goto", 44, f],
        ["waitPlat", 57, "low", 0.02],
        ["goto", 57, 48, {"noNeedUp": True, "tol": 10,
                          "jumpAt": 53, "jumpPower": 300}],
        ["waitPlat", 57, "high", 0.85], ["goto", 76, f],
        ["goto", 78, f, {"pass": True}], ["goto", 84, 38, {"tol": 120}],
        ["portal", 92, 52],
        ["goto", 108, f], ["goto", 120, f, {"jumpAt": 110}],
        ["goto", 122, f],
    ]
    return m, route, ()


MAPS = [
    ("portal-practice", "Portal Practice", "easy",
     "Portal pairs and switches teach momentum, Portal-2 style.",
     portal_practice),
    ("fan-flight-school", "Fan Flight School", "easy",
     "Up, east, diagonal: three fans over spike pits.",
     fan_flight_school),
    ("dash-lap", "Dash Lap", "medium",
     "Short leaderboard sprint with a portal skip under the fan gap.",
     dash_lap),
    ("the-long-gauntlet", "The Long Gauntlet", "hard",
     "Everything at once: timed doors, fans, portals, keys, plates.",
     the_long_gauntlet),
    ("the-key-maze", "The Key Maze", "medium",
     "Three keys, three doors, bridges and a moving platform.",
     the_key_maze),
]


def main():
    outdir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "yodo-maps")
    manifest = []
    for slug, title, difficulty, pitch, builder in MAPS:
        m, route, optional = builder()
        m.write(os.path.join(outdir, slug + ".json"), slug,
                optional_rects=optional)
        manifest.append({
            "slug": slug, "title": title, "author": "Yodo",
            "difficulty": difficulty, "pitch": pitch,
            "file": slug + ".json", "route": route,
        })
    with open(os.path.join(outdir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    print(f"manifest: {len(manifest)} maps in {outdir}")


if __name__ == "__main__":
    main()
