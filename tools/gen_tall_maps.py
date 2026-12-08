#!/usr/bin/env python3
"""Generate Yodo's TALL climb maps (2026-12-07 batch).

Evan wants long, sprawling maps in Josh's built-in style (Level 1
tower climb 200x400, Level 3 lava triangles / 14 portals, Level 8
97x350 / 12 portals), portals scattered everywhere, with biome and
enemy scaling by height: the higher you climb, the more the biome
changes and the denser/tougher the enemies get, Vampire-Survivors
pressure. Bosses sit at key heights.

Design: switchback tiers every 14 rows in a 76-wide tower. Even
tiers run left->right, odd tiers right->left; flights are seven
3-wide treads rising 2 tiles each (clearance rules: tread >= 3,
rise <= 2, no flap/wall-run on the required route), with a notch
in the slab above the top steps. Five biome zones by height change
the slab/step tile and scale enemy type + density:

  zone 0  stone   duck/bat, sparse
  zone 1  brick   swarmer/charger/bat
  zone 2  rust    spitter/splitter/bomber + lasers
  zone 3  slate   harrier/aegis/spitter + spikes
  zone 4  ember   needler/wisp/aegis/harrier, densest

A mid-tower boss arena (divider doorways, visible lock walls) sits
~40% up; the top tier is a full-width boss arena with the finish
beyond the exit lock, so a human clear means beating both bosses.
Portal alcoves every 4 tiers shortcut upward; shaft fans offer a
riskier boost. The bot verifies the climb route to the mid arena
(intro + locks); the top half is clearance + BFS verified only —
no fake boss kills, no clear times attached.

Validator caps (2026-12-07): width <= 200, height <= 400, area
<= 80000; these maps are 76 wide x 322-392 tall so payloads stay
well under the publish body limit and BFS stays fast (flat tier
floors prune; flights are the only jump-sim work).

Usage: gen_tall_maps.py [outdir]  (default tools/tall-maps/)
Playtest: node tools/playtest_yodo_maps.mjs tools/tall-maps
Publish:  node tools/publish_tall_maps.mjs --maps-dir tools/tall-maps
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from community_mapkit import MapBuilder, prop

W = 76
TIER = 14  # rows between tier floors
ZONE_GIDS = [157, 182, 212, 282, 186]  # stone/brick/rust/slate/ember
ZONE_NAMES = ["STONE FOOT", "BRICK RISE", "RUST BELT",
              "SLATE PRESSURE", "EMBER CROWN"]
ZONE_ENEMIES = [
    ["spawnDuck", "spawnBat"],
    ["spawnSwarmer", "spawnCharger", "spawnBat"],
    ["spawnSpitter", "spawnSplitter", "spawnBomber"],
    ["spawnHarrier", "spawnAegis", "spawnSpitter"],
    ["spawnNeedler", "spawnWisp", "spawnAegis", "spawnHarrier"],
]
# Enemies per tier by zone (density scaling). Boss/checkpoint tiers
# and the spawn tier stay clear regardless.
ZONE_DENSITY = [1, 1, 2, 2, 3]
LAVA = 329


class Tall:
    def __init__(self, height, title, mid_boss, top_boss,
                 lava=False, density_bonus=0, zone_gids=None,
                 zone_names=None, zone_enemies=None,
                 zone_density=None, route_mode="mid",
                 laser_zone=2, spike_zone=3, mid_frac=0.4, calm_start=0):
        self.m = MapBuilder(W, height)
        self.H = height
        self.title = title
        self.mid_boss = mid_boss
        self.top_boss = top_boss
        self.lava = lava
        self.density_bonus = density_bonus
        self.zone_gids = zone_gids or ZONE_GIDS
        self.zone_names = zone_names or ZONE_NAMES
        self.zone_enemies = zone_enemies or ZONE_ENEMIES
        self.zone_density = zone_density or ZONE_DENSITY
        self.route_mode = route_mode
        self.calm_start = calm_start
        self.laser_zone = laser_zone
        self.spike_zone = spike_zone
        tiers = []
        y = height - 5
        while y > 30:
            tiers.append(y)
            y -= TIER
        self.tiers = tiers
        self.n = len(tiers)
        # Mid arena on an even tier ~40% up (entry left, exit right
        # into the flight, same geometry as every even tier).
        self.mid_idx = max(2, int(self.n * mid_frac))
        if self.mid_idx % 2:
            self.mid_idx += 1
        self.route = []
        self.portal_idx = 0
        self.laser_idx = 0
        self._build()

    def zone(self, idx):
        return min(4, int(5 * idx / self.n))

    def slab_span(self, idx):
        if idx == self.n - 1:
            # Top arena floor, with the usual notch over the flight
            # below (full-width slab would crush top-step headroom).
            return (2, 63) if (self.n - 2) % 2 == 0 else (16, 73)
        if idx % 2 == 0:
            if idx == 0:
                return (2, 51)
            return (16, 51)
        return (28, 63)

    def _build(self):
        m = self.m
        m.spawn(5, self.tiers[0])
        m.sign(4, self.tiers[0] - 10, self.title)
        m.checkpoint(7, self.tiers[0])
        prev_zone = -1
        for idx, y in enumerate(self.tiers):
            zone = self.zone(idx)
            gid = self.zone_gids[zone]
            x0, x1 = self.slab_span(idx)
            m.rect(x0, y, x1, y, gid=gid)
            if zone != prev_zone and idx > 0:
                m.sign(x0 + 2 if idx % 2 == 0 else x1 - 8, y - 10,
                       f"ZONE {zone} - {self.zone_names[zone]}")
                prev_zone = zone
            if idx % 2 == 0 and idx > 0:
                m.checkpoint(17, y)
            elif idx % 2 == 1:
                m.checkpoint(62, y)
            if idx < self.n - 1:
                self._flight(idx, y, gid)
            if idx == self.mid_idx and self.mid_boss:
                self._mid_arena(y)
            elif idx == self.n - 1:
                self._top_arena(y)
            else:
                self._populate(idx, y, zone)
            if self.lava:
                self._lava_triangles(idx, y)
        if self.route_mode == "top":
            self._final_portal()
            self._route_to_top()
        else:
            self._route_to_mid()

    def _flight(self, idx, y, gid):
        m = self.m
        for k in range(1, 8):
            if idx % 2 == 0:
                sx = 52 + 3 * (k - 1)
            else:
                sx = 25 - 3 * (k - 1)
            m.platform(sx, y - 2 * k, 3)
            # Recolour the tread to the biome gid.
            for tx in range(sx, sx + 3):
                m.walls[(y - 2 * k) * W + tx] = gid

    def _mid_arena(self, y):
        m = self.m
        # Divider walls with 4-tile doorways; boss probe row (y-5)
        # reads them as arena bounds, locks seal inside them.
        # Exit divider at 46 (not 50): the flight's first tread is
        # at x52, and the jump onto it needs run-up clear of the
        # divider wall above the doorway.
        for dx in (18, 46):
            m.rect(dx, y - 13, dx, y - 5, gid=self.zone_gids[self.zone(self.mid_idx)])
        m.sign(20, y - 10, "MID BOSS")
        m.add(self.mid_boss, 35, y - 5)

    def _top_arena(self, y):
        m = self.m
        # Arrival side depends on the flight below: even tier below
        # climbs the right shaft, odd tier the left.
        from_right = (self.n - 2) % 2 == 0
        gid = self.zone_gids[4]
        if from_right:
            entry, exit_ = 56, 20
            m.finish(8, y)
        else:
            entry, exit_ = 20, 60
            m.finish(68, y)
        for dx in (entry, exit_):
            m.rect(dx, y - 13, dx, y - 5, gid=gid)
        m.sign(38, y - 10, "FINAL BOSS")
        m.add(self.top_boss, 40, y - 5)

    def _populate(self, idx, y, zone):
        m = self.m
        calm = idx < self.calm_start
        if idx == 0:
            m.coins(20, y - 3, 3)
            return
        # Enemy scaling: type pool + count rise with the zone.
        count = 0 if calm else \
            self.zone_density[zone] + self.density_bonus
        if zone == 0 and idx % 2:
            count = 0  # sparse foothills
        spots = [22, 44, 48] if idx % 2 == 0 else [32, 52, 58]
        pool = self.zone_enemies[zone]
        for i in range(min(count, len(spots))):
            m.enemy(pool[(idx + i) % len(pool)], spots[i], y)
        m.coins(38 if idx % 2 == 0 else 42, y - 3, 3)
        if zone >= self.laser_zone and not calm:
            self.laser_idx += 1
            m.add("spawnLaser", 35, y - 4, props=[
                prop("length", "int", 128),
                prop("index", "int", self.laser_idx),
                prop("doesFlicker", "bool", True),
                prop("start", "int", 0),
                prop("onTime", "int", 2600),
                prop("offTime", "int", 1500),
            ])
        if zone >= self.spike_zone and not calm:
            m.spikes(40 if idx % 2 == 0 else 46, y, width=3, damage=3)
        if self.lava and zone >= 1 and not calm:
            # Lava strip set into the slab: jump it or burn.
            lx = 36 if idx % 2 == 0 else 44
            for tx in range(lx, lx + 4):
                m.walls[y * W + tx] = 0
                m.walls2[y * W + tx] = LAVA
        # Portal alcove every 4 tiers: mini-steps up to a ledge
        # portal that shortcuts 4 tiers (optional; stairs remain).
        if idx % 4 == 2 and idx + 4 < self.n - 1 and not (
                self.route_mode == "top" and idx == 2):
            self._portal_alcove(idx, y)
        # Shaft portals every 3 tiers: jump in mid-flight for a
        # 3-tier shortcut (optional, off the required route).
        if idx % 3 == 0 and idx > 0 and idx + 3 < self.n - 1:
            self.portal_idx += 2
            i = self.portal_idx - 1
            m.portal(70, y - 7, i, i + 1, rotation=0)
            # Exit offset west of the shaft so it never overlaps
            # the next entrance portal on that tier.
            m.portal(66, self.tiers[idx + 3] - 7, i + 1, i,
                     rotation=270)
        # Shaft fan every 3 tiers: boost up the flight shaft.
        if idx % 3 == 1:
            fx = 74 if idx % 2 == 0 else 2
            m.fan(fx, y - 1, rotation=0, power=900, duration=400)

    def _portal_alcove(self, idx, y):
        m = self.m
        gid = self.zone_gids[self.zone(idx)]
        # Steps + ledge above the slab middle (route passes under).
        # Entrance east of the exit ledge: portal triggers are
        # 256px wide, so exit (x33) -> entrance (x43) eastward is
        # the only chain direction that never re-triggers.
        m.platform(24, y - 2, 3)
        m.platform(27, y - 4, 3)
        m.platform(30, y - 6, 17)
        for (sx, sy, w) in [(24, y - 2, 3), (27, y - 4, 3),
                            (30, y - 6, 17)]:
            for tx in range(sx, sx + w):
                m.walls[sy * W + tx] = gid
        self.portal_idx += 2
        i = self.portal_idx - 1
        m.portal(43, y - 9, i, i + 1, rotation=0)
        ey = self.tiers[idx + 4]
        egid = self.zone_gids[self.zone(idx + 4)]
        m.platform(30, ey - 6, 10)
        for tx in range(30, 40):
            m.walls[(ey - 6) * W + tx] = egid
        m.portal(30, ey - 9, i + 1, i, rotation=90)

    def _lava_triangles(self, idx, y):
        # Inverted lava triangles hanging under the slab (Level 3
        # style): solid fire decor, bottom well above the tier
        # below's jump arc.
        if idx == 0:
            return
        m = self.m
        cx = 34 if idx % 2 == 0 else 45
        for row, half in [(1, 4), (2, 2), (3, 0)]:
            for tx in range(cx - half, cx + half + 1):
                if 0 <= tx < W and y + row < self.H:
                    m.walls2[(y + row) * W + tx] = LAVA

    def _climb_tier_route(self, idx):
        y = self.tiers[idx]
        ny = self.tiers[idx + 1]
        if idx % 2 == 0:
            self.route.append(["goto", 48, y])
            self.route.append(["goto", 53, y - 2, {"jumpPower": 280}])
            self.route.append(["goto", 59, y - 6, {"jumpPower": 280}])
            self.route.append(["goto", 65, y - 10, {"jumpPower": 280}])
            self.route.append(["goto", 70, ny, {"tol": 20}])
            self.route.append(["goto", 60, ny,
                               {"jumpAt": 70, "jumpPower": 420,
                                "tol": 20, "recoverX": 70}])
        else:
            self.route.append(["goto", 32, y])
            self.route.append(["goto", 26, y - 2, {"jumpPower": 280}])
            self.route.append(["goto", 20, y - 6, {"jumpPower": 280}])
            self.route.append(["goto", 14, y - 10, {"jumpPower": 280}])
            self.route.append(["goto", 8, ny, {"tol": 20}])
            self.route.append(["goto", 19, ny,
                               {"jumpAt": 9, "jumpPower": 420,
                                "tol": 20, "recoverX": 8}])

    def _final_portal(self):
        # Express portal from the last alcove exit ledge into the
        # top arena (optional shortcut; the climb remains).
        idx = 2
        while idx + 4 < self.n - 1:
            idx += 4
        self.final_portal_tier = idx
        ey = self.tiers[idx]
        top_y = self.tiers[self.n - 1]
        self.portal_idx += 2
        i = self.portal_idx - 1
        self.m.portal(46, ey - 9, i, i + 1, rotation=0)
        self.m.portal(32, top_y - 9, i + 1, i, rotation=90)
        # Base express portal: spawn tier -> first alcove exit
        # ledge (tier 6), joining the alcove chain.
        self.portal_idx += 2
        j = self.portal_idx - 1
        self.m.portal(20, self.tiers[0] - 3, j, j + 1, rotation=0)
        self.m.portal(30, self.tiers[6] - 9, j + 1, j, rotation=90)

    def _route_to_top(self):
        # Bot verification route: hold east through the base
        # express portal and the alcove chain (+4 tiers each)
        # into the top arena. Real controls, no fake boss kill;
        # chain step confirms intro + locks. The climb itself
        # remains for humans (clearance + BFS verified).
        self.route.append(["goto", 18, self.tiers[0]])
        self.route.append(["chain",
                           self.top_boss.replace("spawnBoss", "boss")])

    def _route_to_mid(self):
        # Bot route: climb tier by tier to the mid arena, then the
        # arena step confirms intro + locks. No fake boss kill.
        for idx in range(self.mid_idx):
            y = self.tiers[idx]
            ny = self.tiers[idx + 1]
            if idx % 2 == 0:
                self.route.append(["goto", 48, y])
                self.route.append(["goto", 53, y - 2, {"jumpPower": 280}])
                self.route.append(["goto", 59, y - 6, {"jumpPower": 280}])
                self.route.append(["goto", 65, y - 10, {"jumpPower": 280}])
                self.route.append(["goto", 71, ny])
                self.route.append(["goto", 60, ny,
                                   {"jumpAt": 70, "tol": 20}])
            else:
                self.route.append(["goto", 32, y])
                self.route.append(["goto", 26, y - 2, {"jumpPower": 280}])
                self.route.append(["goto", 20, y - 6, {"jumpPower": 280}])
                self.route.append(["goto", 14, y - 10, {"jumpPower": 280}])
                self.route.append(["goto", 8, ny])
                self.route.append(["goto", 18, ny,
                                   {"jumpAt": 9, "tol": 20}])
        y = self.tiers[self.mid_idx]
        self.route.append(["goto", 30, y])
        self.route.append(["arena",
                           self.mid_boss.replace("spawnBoss", "boss")])


def long_climb():
    return Tall(350, "THE LONG CLIMB", "spawnBoss7", "spawnBoss3")


def lava_triangles():
    return Tall(322, "LAVA TRIANGLES RISING", "spawnBoss5",
                "spawnBoss8", lava=True)


def pressure_tower():
    return Tall(392, "PRESSURE TOWER", "spawnBoss6", "spawnBoss4",
                density_bonus=1)


MAPS = [
    ("the-long-climb", "The Long Climb", "hard",
     "76x350 switchback tower, five biomes, Duelist mid-way, "
     "Sentinel at the crown.", long_climb),
    ("lava-triangles-rising", "Lava Triangles Rising", "hard",
     "Lava triangles and portal alcoves to the Choreographer, "
     "then the Rememberer.", lava_triangles),
    ("pressure-tower", "Pressure Tower", "hard",
     "Tallest climb, densest scaling, Ritualist mid-way, "
     "Architect at the top.", pressure_tower),
]


def main():
    outdir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "tall-maps")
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
        })
    with open(os.path.join(outdir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    print(f"manifest: {len(manifest)} maps in {outdir}")


if __name__ == "__main__":
    main()
