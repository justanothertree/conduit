#!/usr/bin/env python3
"""Five big Josh-style towers for bosses 9-13 (2026-12-07).

One long sprawling climb per new boss: 76-wide switchback tiers,
no portals (Part 19 anti-skip geometry), five biome
zones with enemy type/density scaling by height, an earlier boss
mid-tower, and the new boss in the top arena with the finish
beyond its exit lock. Bot verification climbs to the mid arena (intro + locks); no fake boss kills, no
clear times attached. Publish relies on BFS reachability.

Usage: gen_boss9_maps.py [outdir]  (default tools/boss9-maps/)
Playtest: node tools/playtest_yodo_maps.mjs tools/boss9-maps
Publish:  node tools/publish_boss9_maps.mjs --maps-dir tools/boss9-maps
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_tall_maps import Tall, W


def sniper():
    return Tall(
        336, "THE LONG SIGHTLINE", "spawnBoss7", "spawnBoss9",
        zone_gids=[157, 282, 182, 212, 186],
        zone_names=["DUST FOOT", "SLATE SIGHTS", "BRICK RANGE",
                    "RUST CROSSHAIR", "EMBER PERCH"],
        zone_enemies=[
            ["spawnDuck", "spawnBat"],
            ["spawnSpitter", "spawnBat"],
            ["spawnSpitter", "spawnCharger"],
            ["spawnNeedler", "spawnSpitter", "spawnHarrier"],
            ["spawnNeedler", "spawnAegis", "spawnHarrier"],
        ],
        zone_density=[0, 1, 1, 1, 1],
        route_mode="top", seed=400, calm_start=3, laser_zone=4, spike_zone=4)


def flip():
    return Tall(
        364, "UPSIDE DOWNSTAIRS", "spawnBoss5", "spawnBoss10",
        lava=True,
        zone_gids=[282, 157, 186, 182, 212],
        zone_names=["SLATE CELLAR", "STONE TURN", "EMBER FLIP",
                    "BRICK INVERT", "RUST CEILING"],
        zone_enemies=[
            ["spawnBat", "spawnDuck"],
            ["spawnCharger", "spawnBat"],
            ["spawnBomber", "spawnSplitter"],
            ["spawnHarrier", "spawnWisp"],
            ["spawnWisp", "spawnNeedler", "spawnHarrier"],
        ],
        zone_density=[0, 1, 1, 1, 1],
        route_mode="top", seed=505, calm_start=3, laser_zone=4, spike_zone=3,
        mid_frac=0.33)


def conductor():
    return Tall(
        322, "MOTE ASCENT", "spawnBoss6", "spawnBoss11",
        zone_gids=[182, 157, 282, 186, 212],
        zone_names=["BRICK NEST", "STONE SWARM", "SLATE STRINGS",
                    "EMBER PACK", "RUST CHOIR"],
        zone_enemies=[
            ["spawnSwarmer", "spawnDuck"],
            ["spawnSwarmer", "spawnBat"],
            ["spawnSplitter", "spawnSwarmer", "spawnBomber"],
            ["spawnSwarmer", "spawnHarrier", "spawnSplitter"],
            ["spawnWisp", "spawnSwarmer", "spawnAegis"],
        ],
        zone_density=[0, 1, 2, 2, 2],
        route_mode="top", seed=606, calm_start=3, laser_zone=4, spike_zone=4)


def decoy():
    return Tall(
        336, "HALL OF MASKS", "spawnBoss4", "spawnBoss12",
        zone_gids=[212, 186, 157, 282, 182],
        zone_names=["RUST FOYER", "EMBER MIRROR", "STONE MASKS",
                    "SLATE DOUBLES", "BRICK GLINT"],
        zone_enemies=[
            ["spawnDuck", "spawnWisp"],
            ["spawnBat", "spawnCharger"],
            ["spawnWisp", "spawnSplitter"],
            ["spawnAegis", "spawnWisp", "spawnSpitter"],
            ["spawnNeedler", "spawnWisp", "spawnAegis"],
        ],
        zone_density=[0, 1, 1, 1, 1],
        route_mode="top", seed=401, calm_start=3, laser_zone=4, spike_zone=4)


def reshuffler():
    return Tall(
        392, "THE ROUTE REBUILT", "spawnBoss8", "spawnBoss13",
        zone_gids=[186, 212, 282, 157, 182],
        zone_names=["EMBER DRAFT", "RUST ROUTE", "SLATE SEAL",
                    "STONE PAD", "BRICK FINAL"],
        zone_enemies=[
            ["spawnDuck", "spawnBat"],
            ["spawnCharger", "spawnSwarmer"],
            ["spawnSplitter", "spawnSpitter"],
            ["spawnAegis", "spawnHarrier"],
            ["spawnNeedler", "spawnWisp", "spawnAegis"],
        ],
        zone_density=[0, 1, 1, 2, 2],
        route_mode="top", seed=405, calm_start=3, laser_zone=4, spike_zone=4,
        mid_frac=0.46)


MAPS = [
    ("the-long-sightline", "The Long Sightline", "hard",
     "76x336 portal tower, laser biomes, Duelist mid-way, "
     "the Sniper at the perch.", sniper),
    ("upside-downstairs", "Upside Downstairs", "hard",
     "76x364 lava tower that keeps turning over, Choreographer "
     "mid-way, the Flip at the ceiling.", flip),
    ("mote-ascent", "Mote Ascent", "hard",
     "76x322 swarm-dense climb, Ritualist mid-way, the Swarm "
     "Conductor conducting at the top.", conductor),
    ("hall-of-masks", "Hall of Masks", "hard",
     "76x336 mirror-biome tower, Architect mid-way, the Decoy "
     "waiting among its doubles.", decoy),
    ("the-route-rebuilt", "The Route Rebuilt", "hard",
     "76x392 tallest portal climb, Rememberer mid-way, the "
     "Reshuffler rebuilding the crown.", reshuffler),
]


def main():
    outdir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "boss9-maps")
    manifest = []
    for slug, title, difficulty, pitch, builder in MAPS:
        b = builder()
        b.m.write(os.path.join(outdir, slug + ".json"), slug)
        manifest.append({
            "slug": slug, "title": title, "author": "Yodo",
            "difficulty": difficulty, "pitch": pitch,
            "file": slug + ".json", "route": b.route,
            "size": f"{W}x{b.H}",
            "tiers": b.n, "midBoss": b.mid_boss,
            "topBoss": b.top_boss,
            "spawnRow": b.tiers[0], "midRow": b.tiers[b.mid_idx],
            "seed": b.seed, "topology": b.topology,
            "archetypes": b.archetypes,
        })
    with open(os.path.join(outdir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    print(f"manifest: {len(manifest)} maps in {outdir}")


if __name__ == "__main__":
    main()
