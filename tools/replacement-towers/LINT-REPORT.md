# Replacement towers — side-by-side lint report (Item 6)

Regenerated 2026-12-09 with the fixed anti-skip generator (`tools/gen_tall_maps.py` + `tools/gen_boss9_maps.py`). **Local only, NOT published.** Live versions fetched read-only from Evan's server (`GET /api/maps/:code`) for comparison; nothing republished, hidden, or deleted. Evan decides whether these replace the live maps.

All 8 replacements: clearance OK at generation, `tools/map_lint.mjs` clean, validator structure OK, BFS finish reachable (walk/fall/one ground jump model). No portals (pairs are two-way, so a return portal is a forward shortcut), full-width slabs with offset notch, overhang ledges cap wall faces at 9 tiles.

| Map (live code) | Size | Version | Lint | Max wall face | Portals | Shortest path | Danger exposure (portal/walk) | Objects |
|---|---|---|---|---|---|---|---|---|
| The Long Climb (63SMAR) | 76x350 | live | 1 FAIL | 343 | 18 | 138 | 32/53 | 173 |
| The Long Climb (63SMAR) | 76x350 | replacement | OK | 9 | 0 | 300 | 59/59 | 150 |
| Lava Triangles Rising (XE8T88) | 76x322 | live | 3 FAIL | 315 | 18 | 67 | 27/99 | 163 |
| Lava Triangles Rising (XE8T88) | 76x322 | replacement | OK | 9 | 0 | 279 | 102/102 | 137 |
| Pressure Tower (JM8U2G) | 76x392 | live | 2 FAIL | 386 | 22 | 129 | 35/79 | 216 |
| Pressure Tower (JM8U2G) | 76x392 | replacement | OK | 9 | 0 | 340 | 86/86 | 188 |
| The Long Sightline (YGPSW4) | 76x336 | live | 3 FAIL | 330 | 20 | 58 | 9/23 | 142 |
| The Long Sightline (YGPSW4) | 76x336 | replacement | OK | 9 | 0 | 287 | 33/33 | 121 |
| Upside Downstairs (9JFP3U) | 76x364 | live | 3 FAIL | 358 | 24 | 37 | 13/85 | 162 |
| Upside Downstairs (9JFP3U) | 76x364 | replacement | OK | 9 | 0 | 315 | 84/84 | 126 |
| Mote Ascent (CY3GFD) | 76x322 | live | 3 FAIL | 315 | 20 | 45 | 10/33 | 148 |
| Mote Ascent (CY3GFD) | 76x322 | replacement | OK | 9 | 0 | 274 | 46/46 | 132 |
| Hall of Masks (JTVBXB) | 76x336 | live | 3 FAIL | 330 | 20 | 58 | 9/23 | 142 |
| Hall of Masks (JTVBXB) | 76x336 | replacement | OK | 9 | 0 | 288 | 33/33 | 117 |
| The Route Rebuilt (QFCETS) | 76x392 | live | 3 FAIL | 386 | 24 | 61 | 13/37 | 177 |
| The Route Rebuilt (QFCETS) | 76x392 | replacement | OK | 9 | 0 | 338 | 44/44 | 148 |

## Live lint failures (all fixed in replacements)

### The Long Climb (63SMAR)
- 2 wall-run shaft(s); worst column 2 rows 2..344 passes 23 slabs
- Replacement: lint OK, BFS reachable in 128ms local, bosses spawnBoss7+spawnBoss3, 23 checkpoints.

### Lava Triangles Rising (XE8T88)
- 2 wall-run shaft(s); worst column 2 rows 2..316 passes 23 slabs
- portal path danger exposure 27 < 60% of walking 99
- spawnBoss5 arena bypassable (finish reachable with arena blocked)
- Replacement: lint OK, BFS reachable in 187ms local, bosses spawnBoss5+spawnBoss8, 21 checkpoints.

### Pressure Tower (JM8U2G)
- 2 wall-run shaft(s); worst column 73 rows 2..387 passes 28 slabs
- portal path danger exposure 35 < 60% of walking 79
- Replacement: lint OK, BFS reachable in 66ms local, bosses spawnBoss6+spawnBoss4, 26 checkpoints.

### The Long Sightline (YGPSW4)
- 2 wall-run shaft(s); worst column 73 rows 2..331 passes 25 slabs
- portal path danger exposure 9 < 60% of walking 23
- spawnBoss7 arena bypassable (finish reachable with arena blocked)
- Replacement: lint OK, BFS reachable in 62ms local, bosses spawnBoss7+spawnBoss9, 22 checkpoints.

### Upside Downstairs (9JFP3U)
- 2 wall-run shaft(s); worst column 73 rows 2..359 passes 28 slabs
- portal path danger exposure 13 < 60% of walking 85
- spawnBoss5 arena bypassable (finish reachable with arena blocked)
- Replacement: lint OK, BFS reachable in 58ms local, bosses spawnBoss5+spawnBoss10, 24 checkpoints.

### Mote Ascent (CY3GFD)
- 2 wall-run shaft(s); worst column 2 rows 2..316 passes 23 slabs
- portal path danger exposure 10 < 60% of walking 33
- spawnBoss6 arena bypassable (finish reachable with arena blocked)
- Replacement: lint OK, BFS reachable in 30ms local, bosses spawnBoss6+spawnBoss11, 21 checkpoints.

### Hall of Masks (JTVBXB)
- 2 wall-run shaft(s); worst column 73 rows 2..331 passes 25 slabs
- portal path danger exposure 9 < 60% of walking 23
- spawnBoss4 arena bypassable (finish reachable with arena blocked)
- Replacement: lint OK, BFS reachable in 29ms local, bosses spawnBoss4+spawnBoss12, 22 checkpoints.

### The Route Rebuilt (QFCETS)
- 2 wall-run shaft(s); worst column 73 rows 2..387 passes 30 slabs
- portal path danger exposure 13 < 60% of walking 37
- spawnBoss8 arena bypassable (finish reachable with arena blocked)
- Replacement: lint OK, BFS reachable in 32ms local, bosses spawnBoss8+spawnBoss13, 26 checkpoints.

## Gaps

- No human/phone pass on replacements; bot route climbs to mid arena only (generator route), top half clearance + BFS + lint verified.
- Lint graph is a tile approximation (walk/fall/jump), not a physics bot.
- Replacement difficulty/HP untuned; seeded archetype variety only, same switchback topology.
