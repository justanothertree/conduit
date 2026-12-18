# World bot clears (Part C)

Bot: tools/playtest_yodo_maps.mjs real input flags, routes from
tools/plan_world_route.py (BFS/Dijkstra standable-cell planner,
heal+fight at boss). Local copies only, nothing published.

| World | Result | Evidence |
|---|---|---|
| World 10 | **CLEAR 242.32s** (attempt 1) | traversed braid, killed THE LOOMWEAVER (boss18), finish banner |
| World 4 | not cleared | goto 67,66 timeout both attempts (planner waypoint unreachable by bot) |
| World 5 | not cleared | goto 62,64 timeout both attempts (same) |
| World 6 | not attempted | planner: no BFS path key->finish under its movement model |
| World 7 | not attempted | planner: no BFS path key->finish (W6 skeleton) |
| World 8 | not cleared | died 57,83; goto 31,28 timeout |
| World 9 | not cleared | died 42,75 / 42,82 en route (valley) |
| Hub | all portals reached | tools/test_hub.mjs bot routes incl. World 10 alcove |

Worlds 4-9 failures are bot/planner limits, not map verdicts:
smoke boots every world and drives every boss window, and the
clearance validator proves spawn->finish reachability.
