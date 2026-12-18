#!/usr/bin/env python3
"""Plan a bot route through a campaign world tilemap (Part C).

The tower planner in playtest_yodo_maps.mjs only understands
switchback towers. Campaign worlds are horizontal, so this
plans spawn -> key -> finish with a standable-cell BFS
(walk / fall / jump rise<=4 with flap headroom, doors passable,
lava impassable), compresses the path to goto waypoints, and
inserts heal+fight at the path point nearest each boss.
Output: tools/world-bot/manifest.json routes for
playtest_yodo_maps.mjs (real input flags only; this just plans
where to go, like a human reading the map).

Usage: python3 tools/plan_world_route.py [4 5 6 7 8 9 10]
"""
import json, sys, os
from collections import deque

REPO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")


def plan(n):
    m = json.load(open(f"{REPO}/public/assets/tilemapWorld{n}.json"))
    W, H = m["width"], m["height"]
    solid = [[False] * W for _ in range(H)]
    lava = [[False] * W for _ in range(H)]
    objs = []
    for layer in m["layers"]:
        if layer["name"] in ("walls", "walls2"):
            for i, gid in enumerate(layer["data"]):
                if gid:
                    solid[i // W][i % W] = True
                    if gid == 329:
                        lava[i // W][i % W] = True
        elif layer["type"] == "objectgroup":
            objs = layer["objects"]
    by_name = {}
    for o in objs:
        by_name.setdefault(o["name"], []).append(o)
        if o["name"] == "spawnCrumbleFloor":
            solid[o["y"] // 32][o["x"] // 32] = True

    def empty(x, y):
        return 0 <= x < W and 0 <= y < H and not solid[y][x]

    def standable(x, y):
        # Feet cell y (empty), floor below, 3 tiles headroom,
        # never standing in/on lava.
        return (empty(x, y) and empty(x, y - 1) and empty(x, y - 2)
                and 0 <= y + 1 < H and solid[y + 1][x]
                and not lava[y + 1][x] and not lava[y][x])

    def drop(x, y):
        while y + 1 < H and not standable(x, y):
            if solid[y][x]:
                return None
            y += 1
        return (x, y) if standable(x, y) else None

    def neighbours(x, y):
        out = []
        for dx in (-1, 1):
            nx = x + dx
            if standable(nx, y):
                out.append(((nx, y), 1))
            elif empty(nx, y) and empty(nx, y - 1):
                d = drop(nx, y)
                if d and d[1] > y:
                    out.append((d, 2))
        # Jumps: rise<=4, run<=6 (ground jump + flap; dash
        # sections in W4-W9 need the run).
        for dx in range(-6, 7):
            for dy in range(-4, 7):
                if dx == 0 and dy == 0:
                    continue
                nx, ny = x + dx, y + dy
                if not standable(nx, ny):
                    continue
                # Arc clearance: columns above start/target and
                # every intermediate column at apex height, so
                # the jump cannot clip through a wall corner.
                apex = min(y, ny) - 2
                if all(empty(x, y - k) for k in range(1, 5)) and \
                   all(empty(nx, ny - k) for k in range(1, 5)) and \
                   all(empty(cx, apex) and empty(cx, apex + 1)
                       for cx in range(min(x, nx), max(x, nx) + 1)):
                    out.append(((nx, ny), 12))
        return out

    def bfs(start, goal):
        # Dijkstra: walking is cheap, jumps expensive, so the
        # route follows floors like a player instead of chaining
        # max-range jumps through walls.
        import heapq
        dist = {start: 0}
        prev = {start: None}
        q = [(0, start)]
        while q:
            d, cur = heapq.heappop(q)
            if d > dist.get(cur, 1 << 30):
                continue
            if cur == goal:
                path = []
                while cur is not None:
                    path.append(cur)
                    cur = prev[cur]
                return path[::-1]
            for nb, cost in neighbours(*cur):
                nd = d + cost
                if nd < dist.get(nb, 1 << 30):
                    dist[nb] = nd
                    prev[nb] = cur
                    heapq.heappush(q, (nd, nb))
        return None

    def cell_of(o):
        return drop(o["x"] // 32, o["y"] // 32)

    spawn = cell_of(by_name["spawnPlayer"][0])
    finish_o = by_name["spawnFinishLine"][0]
    finish = cell_of(finish_o)
    if not spawn or not finish:
        return None, "spawn/finish not standable"
    # Nearest standable to finish if the exact cell fails BFS.
    waypoints = [spawn]
    keys = by_name.get("spawnKey", [])
    for k in keys:
        kc = cell_of(k)
        if kc:
            waypoints.append(kc)
    waypoints.append(finish)
    path = []
    for a, b in zip(waypoints, waypoints[1:]):
        seg = bfs(a, b)
        if not seg:
            return None, f"no BFS path {a} -> {b}"
        path += seg[1:] if path else seg

    bosses = [(o["name"].replace("spawnBoss", "boss") or "boss",
               o["x"] // 32, o["y"] // 32)
              for o in objs if o["name"].startswith("spawnBoss")]
    # Compress: keep direction/level changes + every 6 tiles.
    route = [["attack", 1]]
    fight_at = {}
    for name, bx, by in bosses:
        idx = min(range(len(path)),
                  key=lambda i: abs(path[i][0] - bx) + abs(path[i][1] - by))
        fight_at[idx] = name
    last = None
    for i, (x, y) in enumerate(path):
        if i in fight_at:
            route.append(["heal"])
            route.append(["goto", x, y + 1])
            route.append(["fight", fight_at[i]])
            last = (x, y)
            continue
        if last is None or y != last[1] or abs(x - last[0]) >= 4 \
                or i == len(path) - 1:
            route.append(["goto", x, y + 1])
            last = (x, y)
    return route, f"{len(path)} cells, {len(route)} steps, bosses={bosses}"


def main():
    worlds = [int(a) for a in sys.argv[1:]] or list(range(4, 11))
    entries = []
    for n in worlds:
        route, info = plan(n)
        print(f"world{n}: {info}" + ("" if route else "  <-- NO ROUTE"))
        if route:
            entries.append({
                "slug": f"world{n}", "title": f"World {n}",
                "file": f"world{n}.json", "route": route,
                "note": "Local bot-clear attempt copy of the shipped "
                        "tilemap. NOT published.",
            })
    os.makedirs(f"{REPO}/tools/world-bot", exist_ok=True)
    import shutil
    for e in entries:
        n = e["slug"].replace("world", "")
        shutil.copy(f"{REPO}/public/assets/tilemapWorld{n}.json",
                    f"{REPO}/tools/world-bot/world{n}.json")
    json.dump(entries, open(f"{REPO}/tools/world-bot/manifest.json", "w"),
              indent=1)
    print(f"wrote tools/world-bot/manifest.json ({len(entries)} worlds)")


if __name__ == "__main__":
    main()
