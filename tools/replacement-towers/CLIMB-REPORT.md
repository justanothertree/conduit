# Replacement towers — bot climb report (Item 8)

Smarter bot in `tools/playtest_yodo_maps.mjs`: `--climb` (or a
manifest entry with no route) plans a full tower route from map
geometry — every switchback tier, both boss fights, finish — and
drives only real input flags (left/right/jump/up/dash, touch
attack, mouse-aim pointer). Planned maneuvers use existing
physics only: flap at apex/falling-short, wall jump off a pressed
wall, laser-flicker wait + dash, spike dash, heal when low,
boss-objective reading (Ritualist next node, Duelist strike box,
Sniper sweep gap, Rememberer keep-moving), tap-fire to avoid
weapon spam cooldown. No movement/physics code changed; no map
published, republished, hidden, or deleted.

Best height per tower across runs (feet row reached; lower =
higher; climbed = spawn tier row − best row):

| Tower | Size | Spawn tier | Top tier | Best row | Climbed | Outcome |
|---|---|---|---|---|---|---|
| The Long Climb | 76x350 | 345 | 37 | 197 | 148/308 | died fighting Duelist (mid) |
| Lava Triangles Rising | 76x322 | 317 | 37 | 195 | 122/280 | died fighting Choreographer (mid) |
| Pressure Tower | 76x392 | 387 | 37 | 352 | 35/350 | goto timeout low in tower |
| The Long Sightline | 76x336 | 331 | 37 | 209 | 122/294 | died fighting Duelist (mid) |
| Upside Downstairs | 76x364 | 359 | 37 | 237 | 122/322 | mid Choreographer fight, run stopped |
| Mote Ascent | 76x322 | 317 | 37 | 195 | 122/280 | died fighting Ritualist (mid) |
| Hall of Masks | 76x336 | 331 | 37 | 288 | 43/294 | bridge goto timeout |
| The Route Rebuilt | 76x392 | 387 | 37 | 209 | 178/350 | died fighting Rememberer (mid, boss 340→233) |

No tower cleared top to bottom yet: the bot now climbs the real
route to the mid arena on five towers (previously portal-chain /
mid-arena only on the old geometry), but boss punish-window DPS
and survival are not yet enough to kill a mid boss, so the top
halves remain clearance + BFS + lint verified, not bot-verified.
Run-to-run variance is high (enemy knockback, bridge landings);
several runs died or timed out low in a tower the bot had
previously climbed past.

## Part C update (2026-12-15)

Bot fixes: kite always-vulnerable contact bosses at 320-400px
(tower-lane WIP, preserved), goto needUp jump only when
horizontal progress stalls (walk through arena floor doorways
instead of bonking the wall), heal backs away from contact
threats, heal at hp17 when rich.

The Long Climb now kills the mid Duelist (boss7 360->0, three
separate attempts) and climbs the top half: best highestRow 58
(top tier 37), died at 16,65 to a wisp contact chain during a
heal (pre-fix); later attempts died at 40,177 (projectile
chain, pre-heal-trigger-fix) and 40,149. No full tower clear
yet — top boss (Sentinel) not yet reached. Towers remain
local, unpublished, Evan decides.
