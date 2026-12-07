#!/usr/bin/env python3
"""Generate Yodo's BIG boss maps (2026-12-06 batch).

Evan wants maps sized like World 1-3, not the small community maps.
Yalo is publishing one big map per new boss as NewTestGuy; these are
Yodo's different takes, author Yodo:

  the-long-blueprint  Architect (boss4)    build-site route
  curtain-call-road   Choreographer (boss5) theatre road
  pilgrims-circuit    Ritualist (boss6)    shrine circuit
  the-long-approach   Duelist (boss7)      speed approach
  where-you-stood     Rememberer (boss8)   finale, longest route

Validator width cap is 200 tiles, so "big" = 196-198 wide x 64-72
tall with six/seven enclosed sections before a ~50-tile boss arena
(finish room beyond the arena exit). Corridor sections keep
the publish validator's BFS fast (aim <400ms local; the live
budget is 1.5s and a timeout is a hard 400). Few portals/fans per
map for the same reason. Required routes need no flap/wall-run;
wall-climb shafts and whip lines are optional coin alcoves.

Usage: gen_big_maps.py [outdir]  (default tools/big-maps/)
Playtest: node tools/playtest_yodo_maps.mjs tools/big-maps
Publish:  node tools/publish_big_maps.mjs --maps-dir tools/big-maps
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from community_mapkit import MapBuilder, prop

CEIL = 28  # corridor ceiling row (arena shares it: 24-tile headroom)


class Big:
    """Section builder: cursor x, floor row F, route steps for bot."""

    def __init__(self, width, height, floor_row, title):
        self.m = MapBuilder(width, height)
        self.W, self.H, self.F = width, height, floor_row
        self.m.rect(0, CEIL, width - 1, CEIL)
        self.x = 2
        self.route = []
        self.portal_idx = 0
        self.laser_idx = 0
        self.m.spawn(5, self.F)
        self.m.sign(4, self.F - 10, title)
        self.m.checkpoint(7, self.F)

    def floor_to(self, x1):
        self.m.floor(self.x, x1, self.F)
        self.x = x1 + 1
        return self

    def goto(self, tx, ty=None, **opts):
        step = ["goto", tx, ty if ty is not None else self.F]
        if opts:
            step.append(opts)
        self.route.append(step)
        return self

    def divider_door(self, link=None, key=None):
        """Wall at cursor with a puzzle door in the doorway."""
        m, F = self.m, self.F
        m.divider(self.x, F, top=CEIL)
        m.door(self.x, F, link=link, key=key)
        self.x += 1
        return self

    def laser(self, tx, ty, length=192, rotation=0):
        self.laser_idx += 1
        self.m.add("spawnLaser", tx, ty, rotation=rotation, props=[
            prop("length", "int", length),
            prop("index", "int", self.laser_idx),
            prop("doesFlicker", "bool", True),
            prop("start", "int", 0),
            prop("onTime", "int", 2600),
            prop("offTime", "int", 1500),
        ])
        return self

    def whip_line(self, x0):
        """Optional high coin line (whip/wall-climb alcove)."""
        self.m.platform(x0, self.F - 12, 3)
        self.m.platform(x0 + 6, self.F - 14, 3)
        self.m.coins(x0, self.F - 15, 3)
        self.m.sign(x0, self.F - 9, "WHIP LINE")
        return self

    # --- section kinds (each ~26-28 tiles, cursor advances) --------
    def sec_switch_door(self, link, sign):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 19)
        m.sign(x + 2, F - 10, sign)
        m.coins(x + 4, F - 3, 3)
        m.switch(x + 14, F, link)
        self.goto(x + 14)
        self.divider_door(link=link)
        self.goto(self.x + 2)
        m.checkpoint(self.x + 1, F)
        return self

    def sec_key_stairs(self, key, sign):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 19)
        m.sign(x + 2, F - 10, sign)
        m.stairs(x + 4, F - 2, top_w=6)
        m.key(x + 13, F - 8, key)
        self.goto(x + 5, F - 2).goto(x + 8, F - 4).goto(x + 13, F - 6)
        self.divider_door(key=key)
        self.goto(self.x + 2)
        m.checkpoint(self.x + 1, F)
        return self

    def sec_plate_spikes(self, link, sign):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 19)
        m.sign(x + 2, F - 10, sign)
        m.plate(x + 5, F, link, hold=30)
        m.spikes(x + 10, F, width=3, damage=3)
        m.spikes(x + 15, F, width=3, damage=3)
        self.goto(x + 5).goto(x + 18, jumpAt=x + 8)
        self.divider_door(link=link)
        self.goto(self.x + 2)
        m.checkpoint(self.x + 1, F)
        return self

    def sec_fan_ledge(self, sign, diagonal=False):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 9)
        m.sign(x + 2, F - 10, sign)
        if diagonal:
            m.fan(x + 8, F - 1, rotation=45, power=1000, duration=500)
            m.platform(x + 12, F - 6, 9)
            self.goto(x + 8, **{"pass": True})
        else:
            m.fan(x + 8, F - 1, rotation=0, power=780)
            m.platform(x + 9, F - 7, 10)
            self.goto(x + 8, **{"pass": True})
        # Drop back to the main floor and continue.
        self.x = x + 10
        self.floor_to(x + 20)
        self.goto(x + 19)
        m.checkpoint(x + 18, F)
        return self

    def sec_portal_wall(self, sign):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 11)
        m.sign(x + 2, F - 10, sign)
        self.portal_idx += 2
        i = self.portal_idx - 1
        m.portal(x + 9, F - 3, i, i + 1, rotation=0)
        m.wall(x + 12, CEIL, F + 4)  # solid: portal is the only way
        self.x = x + 13
        self.floor_to(x + 21)
        m.portal(x + 16, F - 6, i + 1, i, rotation=90)
        self.route.append(["portal", x + 9, F])
        self.goto(x + 20)
        m.checkpoint(x + 19, F)
        return self

    def sec_platform_bridge(self, sign):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 6)
        m.sign(x + 2, F - 10, sign)
        # Spike pit: moving platform above, static bridge below.
        m.spikes(x + 11, F + 4, width=8)
        m.mplatform(x + 8, F, dx=8, period=12, width=5)
        m.platform(x + 8, F + 2, 11)
        self.x = x + 19
        self.floor_to(x + 20)
        self.goto(x + 19)
        m.checkpoint(x + 18, F)
        return self

    def sec_laser_run(self, sign):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 20)
        m.sign(x + 2, F - 10, sign)
        self.laser(x + 6, F - 4, length=128)
        self.laser(x + 14, F - 4, length=128)
        m.coins(x + 8, F - 3, 3)
        self.goto(x + 19)
        m.checkpoint(x + 18, F)
        return self

    def sec_gap_hops(self, sign):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 7)
        m.sign(x + 2, F - 10, sign)
        m.spikes(x + 10, F + 4, width=5)
        m.platform(x + 8, F + 2, 6)
        self.x = x + 13
        self.floor_to(x + 20)
        m.spikes(x + 17, F, width=3)
        self.goto(x + 19, jumpAt=x + 6)
        m.checkpoint(x + 18, F)
        return self

    def sec_timed_sprint(self, link, sign):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 19)
        m.sign(x + 2, F - 10, sign)
        m.switch(x + 4, F, link, duration=14)
        m.spikes(x + 9, F, width=3, damage=3)
        m.spikes(x + 14, F, width=3, damage=3)
        self.goto(x + 4, tol=6).goto(x + 18, jumpAt=x + 7)
        self.divider_door(link=link)
        self.goto(self.x + 2)
        m.checkpoint(self.x + 1, F)
        return self

    def sec_enemy_hall(self, sign, enemy="spawnDuck"):
        m, F, x = self.m, self.F, self.x
        self.floor_to(x + 20)
        m.sign(x + 2, F - 10, sign)
        m.enemy(enemy, x + 11, F)
        m.coins(x + 5, F - 3, 3)
        self.whip_line(x + 13)
        self.goto(x + 19)
        m.checkpoint(x + 18, F)
        return self

    def arena(self, boss, sign):
        """Divider doorway, boss arena, exit doorway, finish room.

        The boss seals both doorways; killing it drops the locks and
        the finish pole sits in the room beyond — a human clear
        means beating the boss. The bot verifies the route to the
        arena plus intro/lock (see playtest arena step); it does
        not fake a boss kill.
        """
        m, F = self.m, self.F
        m.divider(self.x, F, top=CEIL)
        door_x = self.x
        self.x += 1
        arena_x0 = self.x
        exit_x = self.W - 14
        self.floor_to(self.W - 3)
        m.divider(exit_x, F, top=CEIL)
        m.sign(arena_x0 + 2, F - 10, sign)
        m.checkpoint(arena_x0 + 2, F)
        boss_x = arena_x0 + max(10, (exit_x - arena_x0) // 2)
        m.add(boss, boss_x, F - 5)
        m.finish(self.W - 7, F)
        self.goto(door_x + 9)
        self.route.append(["arena", boss.replace("spawnBoss", "boss")])
        return self


def blueprint():
    b = Big(196, 64, 52, "THE LONG BLUEPRINT")
    b.floor_to(19).goto(18)
    b.sec_switch_door("a", "FLIP IT - SITE OFFICE")
    b.sec_key_stairs("brass", "BRASS KEY ON THE SCAFFOLD")
    b.sec_fan_ledge("FAN SHAFT")
    b.sec_portal_wall("PORTAL THROUGH THE HOARDING")
    b.sec_platform_bridge("CRANE PLATFORM")
    b.sec_laser_run("LASER SURVEY LINE")
    b.arena("spawnBoss4", "THE ARCHITECT")
    return b


def curtain():
    b = Big(196, 64, 52, "CURTAIN CALL ROAD")
    b.floor_to(19).goto(18)
    b.sec_timed_sprint("a", "CUE THE DOOR - RUN")
    b.sec_gap_hops("ORCHESTRA PIT")
    b.sec_plate_spikes("p", "STAND ON THE MARK")
    b.sec_fan_ledge("FLY TO THE BALCONY", diagonal=True)
    b.sec_key_stairs("stage", "STAGE KEY UPSTAIRS")
    b.sec_portal_wall("TRAPDOOR PORTAL")
    b.arena("spawnBoss5", "THE CHOREOGRAPHER")
    return b


def pilgrim():
    b = Big(196, 64, 52, "PILGRIM'S CIRCUIT")
    b.floor_to(19).goto(18)
    b.sec_laser_run("CANDLE LASERS")
    b.sec_key_stairs("shrine", "SHRINE KEY")
    b.sec_platform_bridge("BRIDGE OF BELLS")
    b.sec_switch_door("a", "RING THE SWITCH")
    b.sec_fan_ledge("INCENSE FAN")
    b.sec_enemy_hall("GUARDIAN HALL", enemy="spawnSwarmer")
    b.arena("spawnBoss6", "THE RITUALIST")
    return b


def approach():
    b = Big(196, 64, 52, "THE LONG APPROACH")
    b.floor_to(19).goto(18)
    b.sec_gap_hops("FIRST CUT")
    b.sec_timed_sprint("a", "BEAT THE GATE")
    b.sec_portal_wall("DUELLING PORTAL")
    b.sec_laser_run("BLADE LASERS")
    b.sec_key_stairs("honor", "KEY OF HONOR")
    b.sec_fan_ledge("LEAPING FAN", diagonal=True)
    b.arena("spawnBoss7", "THE DUELIST")
    return b


def finale():
    b = Big(198, 72, 60, "WHERE YOU STOOD")
    b.floor_to(13).goto(12)
    b.sec_switch_door("a", "IT REMEMBERS THE SWITCH")
    b.sec_gap_hops("ECHO PIT")
    b.sec_key_stairs("memory", "KEY OF MEMORY")
    b.sec_portal_wall("PORTAL OF YESTERDAY")
    b.sec_plate_spikes("p", "STAND WHERE YOU STOOD")
    b.sec_fan_ledge("LAST FAN")
    b.sec_laser_run("FINAL LASERS")
    b.arena("spawnBoss8", "THE REMEMBERER - KEEP MOVING")
    return b


MAPS = [
    ("the-long-blueprint", "The Long Blueprint", "hard",
     "Six build-site sections to the Architect's arena.",
     blueprint),
    ("curtain-call-road", "Curtain Call Road", "hard",
     "Theatre road of cues and pits to the Choreographer.",
     curtain),
    ("pilgrims-circuit", "Pilgrim's Circuit", "hard",
     "Shrine circuit of lasers and bells to the Ritualist.",
     pilgrim),
    ("the-long-approach", "The Long Approach", "hard",
     "Speed approach of cuts and gates to the Duelist.",
     approach),
    ("where-you-stood", "Where You Stood", "finale",
     "The longest route yet, ending with the Rememberer.",
     finale),
]


def main():
    outdir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "big-maps")
    manifest = []
    for slug, title, difficulty, pitch, builder in MAPS:
        b = builder()
        b.m.write(os.path.join(outdir, slug + ".json"), slug)
        manifest.append({
            "slug": slug, "title": title, "author": "Yodo",
            "difficulty": difficulty, "pitch": pitch,
            "file": slug + ".json", "route": b.route,
            "size": f"{b.W}x{b.H}",
        })
    with open(os.path.join(outdir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    print(f"manifest: {len(manifest)} maps in {outdir}")


if __name__ == "__main__":
    main()
