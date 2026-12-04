#!/usr/bin/env python3
"""Render a map area PNG with player body box + jump arc overlay.

Yaya's rule (2026-12-03): after any map change, render the changed
area with the player box and its jump arc drawn on it, so the fit
can be seen before pushing.

Usage:
  python3 tools/render_map_area.py <tilemap.json> <out.png> \
      <x0> <y0> <x1> <y1> [box_tx box_ty]
Tiles are drawn at 16px each. The optional box position is the tile
the player stands on; the arc is a full ground jump (rise 144.5px,
run 250px/s, gravity 720) in both directions.
"""
import json
import math
import sys

sys.path.insert(0, "tools")
import map_clearance as mc

from PIL import Image, ImageDraw

TILE = 32
SCALE = 0.5  # px per game px in the render


def render(path, out, x0, y0, x1, y1, box=None):
    tilemap = json.load(open(path))
    body_w, body_h = mc.player_body(".")
    sim = mc.MapSim(tilemap, body_w, body_h)
    w = int((x1 - x0 + 1) * TILE * SCALE)
    h = int((y1 - y0 + 1) * TILE * SCALE)
    img = Image.new("RGB", (w, h), (16, 18, 32))
    d = ImageDraw.Draw(img)

    def px(gx, gy):
        return ((gx - x0 * TILE) * SCALE, (gy - y0 * TILE) * SCALE)

    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            if sim.solid[ty][tx]:
                a = px(tx * TILE, ty * TILE)
                b = px((tx + 1) * TILE, (ty + 1) * TILE)
                d.rectangle([a, b], fill=(120, 130, 160),
                            outline=(70, 78, 105))
    # grid
    for tx in range(x0, x1 + 2):
        a = px(tx * TILE, y0 * TILE)
        b = px(tx * TILE, (y1 + 1) * TILE)
        d.line([a, b], fill=(40, 44, 64))
    for ty in range(y0, y1 + 2):
        a = px(x0 * TILE, ty * TILE)
        b = px((x1 + 1) * TILE, ty * TILE)
        d.line([a, b], fill=(40, 44, 64))

    # objects
    colors = {"spawnCheckpoint": (80, 220, 120), "spawnShard": (80, 220, 240),
              "spawnPlayer": (255, 220, 80), "spawnBoss3": (255, 80, 80),
              "spawnFinishLine": (255, 255, 255)}
    for o in sim.objects:
        tx, ty = o["x"] // TILE, o["y"] // TILE
        if x0 <= tx <= x1 and y0 <= ty <= y1:
            c = colors.get(o["name"], (200, 160, 220))
            a = px(o["x"] + 6, o["y"] + 6)
            b = px(o["x"] + 26, o["y"] + 26)
            d.ellipse([a, b], fill=c)

    if box:
        bx, by = box  # tile the player stands on (feet at its top)
        feet = by * TILE
        cx = bx * TILE + TILE / 2
        # jump arcs both directions (body center path)
        vy0 = -math.sqrt(2 * mc.GRAVITY * mc.JUMP_RISE)
        for vx in (-mc.RUN_SPEED, mc.RUN_SPEED):
            pts = []
            t = 0.0
            while t < 1.6:
                gx = cx + vx * t
                gy = feet - body_h / 2 + vy0 * t + 0.5 * mc.GRAVITY * t * t
                pts.append(px(gx, gy))
                t += 0.02
            d.line(pts, fill=(255, 200, 60), width=2)
        # body box + headroom rule line (body + 1 tile above feet)
        a = px(cx - body_w / 2, feet - body_h)
        b = px(cx + body_w / 2, feet)
        d.rectangle([a, b], outline=(255, 90, 90), width=3)
        hy = px(cx - body_w, feet - body_h - TILE)[1]
        d.line([(a[0] - 14, hy), (b[0] + 14, hy)], fill=(255, 90, 90), width=1)
    img.save(out)
    print(f"wrote {out} {w}x{h}")


if __name__ == "__main__":
    path, out = sys.argv[1], sys.argv[2]
    x0, y0, x1, y1 = (int(v) for v in sys.argv[3:7])
    box = tuple(int(v) for v in sys.argv[7:9]) if len(sys.argv) > 8 else None
    render(path, out, x0, y0, x1, y1, box)
