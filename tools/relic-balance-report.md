# Relic balance simulation (Part C)

Model, not a playtest — assumptions in `tools/relic_balance.mjs`
header (18 DPS baseline, real boss MAX_HEALTH, window duty
cycles, estimated enemy pools/traversal/exposure). All relic
values provisional, Yaya/Evan to tune. Regenerate:
`node tools/relic_balance.mjs --md`.

| World | No-relic clear | Fastest pair | Fastest clear | Δtime | Safest pair | HP margin (base→safest) |
|---|---|---|---|---|---|---|
| Flowline | 165s | sniperlens+floodwardenseal | 148s | -10.2% | counterweightcore+bellwrightchime | 18.0 → 27.0 |
| World 1 | 199s | sniperlens+floodwardenseal | 177s | -10.7% | counterweightcore+bellwrightchime | 15.3 → 24.3 |
| World 2 | 137s | sniperlens+floodwardenseal | 133s | -2.9% | counterweightcore+bellwrightchime | 23.3 → 32.3 |
| World 3 | 232s | sniperlens+floodwardenseal | 206s | -11.0% | counterweightcore+bellwrightchime | 12.2 → 21.2 |
| World 4 | 177s | sniperlens+floodwardenseal | 163s | -8.4% | counterweightcore+bellwrightchime | 18.1 → 27.1 |
| World 5 | 181s | sniperlens+floodwardenseal | 166s | -8.1% | counterweightcore+bellwrightchime | 17.7 → 26.7 |
| World 6 | 216s | sniperlens+floodwardenseal | 195s | -9.5% | counterweightcore+bellwrightchime | 13.9 → 22.9 |
| World 7 | 225s | sniperlens+floodwardenseal | 203s | -9.6% | counterweightcore+bellwrightchime | 13.3 → 22.3 |
| World 8 | 234s | sniperlens+floodwardenseal | 212s | -9.6% | counterweightcore+bellwrightchime | 11.8 → 20.8 |
| World 9 | 237s | sniperlens+floodwardenseal | 214s | -9.8% | counterweightcore+bellwrightchime | 11.4 → 20.4 |
| World 10 | 247s | sniperlens+floodwardenseal | 222s | -9.9% | counterweightcore+bellwrightchime | 10.8 → 19.8 |

45 pairs x 11 worlds simulated. Worst damage pair: sniperlens+floodwardenseal x1.2096 (cap x1.21: OK).
Provisional model — assumptions in the file header; human playtest is the verdict.

Read: the fastest pair in every world is Sniper Lens +
Floodwarden Seal (the x1.2096 damage cap, pinned in
test_relics over all 45 pairs) and it buys only -3% to -11%
clear time — combat is part of the clear, traversal is
relic-invariant. The safest pair (Counterweight Core +
Bellwright Chime, +9 max HP) roughly doubles the HP margin
in late worlds. Economy/card pairs (Flowfeather, Reshuffler
Die, Orrery Ring, Loom Shuttle's money half) trade clear
speed for loot by design. No pair trivializes a world in the
model; the new Loom Shuttle (-5% cd, +8% money) does not move
the damage cap.
