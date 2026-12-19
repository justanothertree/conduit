#!/usr/bin/env python3
"""Generate public/assets/tilemapWorld7.json — WORLD 7 for Conduit.

Hand-designed (not procgen): a long eastward route in Krazay17's
style, 160x88 tiles (same footprint as World 6, whose proven
skeleton this follows with a mirrored arena and reworked
encounters), built around HEIGHT:
  A camp -> stairs to B terraces (a Percher over the route, Coil
  Serpents owning the flats) -> plate-gate island -> descent to
  C flats behind a key door (key in the lower branch, past a
  timed switch) -> D THE FLOODWARDEN (boss15) in a tall vertical
  shaft arena with staggered ledges up both walls (mirrored vs
  World 6: east ledge first) -> dais at the top east.
Mechanics woven through: pressure plate + hold, timed switch,
key door, Coil Serpents (new enemy), SECOND weapon-mod slot at
checkpoints (world6Mods.js slot 2). No portals in-level, so
nothing skips danger. 12 w7 shards, 4 checkpoints. Main-route
stairs rise <=2, treads >=5; arena ledges rise 3 (ground-jump
climb, clearance-optional rect). Decor (layer2) from the start,
same Worlds 1-3 accent style as the World 6 art pass.
"""
import json, sys, os
W, H = 160, 88
STONE, LAVA = 157, 329
walls=[0]*(W*H); walls2=[0]*(W*H); layer1=[0]*(W*H); layer2=[0]*(W*H)
def rect(layer,x0,y0,x1,y1,gid):
    for y in range(y0,y1+1):
        for x in range(x0,x1+1):
            if 0<=x<W and 0<=y<H: layer[y*W+x]=gid
def platform(x,y,w): rect(walls,x,y,x+w-1,y,STONE)
objects=[]; _id=[1]
def prop(n,t,v): return {"name":n,"type":t,"value":v}
def add(name,tx,ty,props=None,text=None):
    o={"height":32,"id":_id[0],"name":name,"rotation":0,"type":"",
       "visible":True,"width":32,"x":tx*32,"y":ty*32}
    _id[0]+=1
    if props: o["properties"]=props
    if text: o["text"]={"text":text,"wrap":True}
    objects.append(o)
_shard=[0]
def shard(tx,ty):
    _shard[0]+=1
    add("spawnShard",tx,ty,[prop("id","string",f"w7-{_shard[0]:02d}")])
_ck=[0]
def checkpoint(tx,ty):
    add("spawnCheckpoint",tx,ty,[prop("index","int",_ck[0])]); _ck[0]+=1
def coins(x0,x1,y,step=2):
    for x in range(x0,x1+1,step): add("spawnCoin",x,y)

# shell: borders + ceiling caps (no wall-run shaft out)
rect(walls,0,0,1,H-1,STONE); rect(walls,W-2,0,W-1,H-1,STONE)
rect(walls,0,0,W-1,1,STONE)
rect(walls,2,84,W-3,87,STONE)          # foundation / lower branch floor

# A camp floor y76
rect(walls,2,76,30,83,STONE)
add("spawnPlayer",8,72); add("spawnText",7,71,text="WORLD 7")
checkpoint(12,73); add("spawnDuck",19,73); add("spawnSerpent",26,73)
coins(14,28,73); shard(28,70)
platform(3,67,7); shard(6,64)          # camp secret hop
add("spawnText",21,71,text="SERPENTS REAR - JUMP THE ARC")

# stairs up to the terraces y68 (rise 2, tread 6)
platform(32,74,6); platform(38,72,6); platform(44,70,6)
# B terrace 1 (solid block), Percher ledge above the route
rect(walls,50,68,65,83,STONE)
add("spawnSerpent",56,65); add("spawnSpitter",62,65); shard(64,65); coins(51,60,65)
platform(58,62,5); add("spawnPercher",60,59)
# upper branch over the terraces (optional)
platform(51,57,7); platform(61,53,7)
add("spawnNeedler",63,51); shard(66,51)
platform(73,49,6); add("spawnHarrier",75,46); shard(77,46)
coins(53,76,55,4)
# gap x66-69 (drop to the lower branch), then the plate island
rect(walls,70,68,85,69,STONE)
add("spawnPressurePlate",73,65,[prop("link","string","gate7"),
    prop("hold","float",7)])
add("spawnText",71,63,text="PLATE HOLDS THE GATE")
shard(76,64); coins(70,76,65); add("spawnSerpent",79,65)
add("spawnCharger",75,65)  # Part 2 mixed room: serpent arc + charger dash on the plate flat
rect(walls,82,48,82,63,STONE)          # wall above the gate door
add("spawnDoor",82,67,[prop("link","string","gate7"),
    prop("height","int",4)])
checkpoint(84,65)
# descent to the flats, Percher over the drop
platform(87,71,6); add("spawnPercher",92,61)
platform(89,63,6)
# lower branch: lava floor, timed switch, key at the east end,
# stairs back up to the flats (west of the key door)
rect(walls2,70,83,76,83,LAVA)
add("spawnSwitch",68,80,[prop("link","string","lowgate"),
    prop("duration","float",8)])
rect(walls,78,70,78,79,STONE)          # wall above the timed door
add("spawnDoor",78,82,[prop("link","string","lowgate"),
    prop("height","int",3)])
platform(74,76,5); add("spawnPercher",76,73)
shard(70,80); coins(67,84,81,3)
add("spawnKey",82,80,[prop("link","string","w7key")])
platform(84,82,6); platform(87,80,6); platform(90,78,6)

# C flats y76: checkpoint + splitter west of the key door
rect(walls,92,76,117,83,STONE)  # through to the arena divider
checkpoint(96,73); add("spawnSerpent",100,73)
platform(97,67,7); add("spawnWisp",102,61); shard(99,70)
coins(93,102,73)
rect(walls,104,56,104,71,STONE)        # wall above the key door
add("spawnDoor",104,75,[prop("link","string","w7key"),
    prop("key","string","w7key"),prop("height","int",4)])
add("spawnSplitter",108,73); shard(110,70); coins(106,114,73)
checkpoint(113,73); add("spawnDashBuff",115,73)
add("spawnText",110,71,text="THE FLOODWARDEN AWAITS")

# D Floodwarden arena: tall shaft x118-146, floor y76, ceiling
# y42, divider doorway west (rows 72-75), exit doorway east at the
# high ledge (rows 57-60) onto the dais. Ledges rise 3 tiles,
# zigzag W-C-E-C-E, inset from the lock walls.
rect(walls,117,42,149,43,STONE)        # ceiling
rect(walls,117,44,117,71,STONE)        # divider (doorway rows 72-75)
rect(walls,147,44,147,56,STONE)        # east wall above exit
rect(walls,118,76,146,83,STONE)        # arena floor
# Ledges rise 3 tiles (96px — inside the 144px ground jump),
# mirrored vs World 6 (east first). Tide lines (boss15
# TIDE_TIERS 64/160/256/352 above floor) sit between ledge feet
# levels, so each tide tier is safe from the next ledge up:
# 73 -> tier0, 70 -> tier1, 67 -> tier2, 64/61 -> tier3.
platform(138,73,6)                     # east ledge, 3 above floor
platform(129,70,6)                     # centre, 6
platform(120,67,6)                     # west mid tier, 9
platform(129,64,6)                     # centre, 12
platform(138,61,6)                     # east high tier, 15
add("spawnBoss15",127,50)              # clear probe column to floor
coins(121,136,73,3); shard(131,61); shard(122,64)
# dais east at the high-ledge level
rect(walls,147,61,157,83,STONE)
add("spawnFinishLine",154,57)
add("spawnCard",156,55,[prop("float","bool",True)])
shard(151,58); coins(149,156,58)

# ================================================================ decoration
# layer2 background accents in Krazay17's Worlds 1-3 style (see
# gen_world1.py decoration): sparse hand-placed braziers / pots /
# tufts / moss / bushes, layer1 empty so the sky stays dominant.
# Pure background — setupTileMap only collides walls/walls2, so
# decor cannot affect gameplay. open_air() guards every placement
# against walls, lava and object tiles. Re-placed 2026-12-15: the
# first pass inherited World 6's coordinates with the skeleton
# (37/46 identical positions); these are World 7's own, keyed to
# its serpent flats / mirrored ledges, with arena accents only in
# high corners and on ledge edges, clear of the tide-line read.
import random
rng = random.Random(20261215)  # deterministic — regen is byte-identical
reserved = {(o["x"] // 32, o["y"] // 32) for o in objects}
def open_air(x, y):
    return (0 <= x < W and 0 <= y < H
            and walls[y * W + x] == 0 and walls2[y * W + x] == 0
            and (x, y) not in reserved)
def accent(x, y, gid):
    if open_air(x, y): layer2[y * W + x] = gid
BRAZIER, POT, BUSH, MOSS = 241, 274, 465, 218
TUFTS = [43, 44, 73, 74]  # grass tufts / flowering plants
# hanging braziers: camp, terrace mouth, plate island, flats, arena corners, dais
for (x, y) in [(14, 63), (44, 62), (68, 58), (98, 63),
               (121, 47), (145, 47), (149, 52)]:
    accent(x, y, BRAZIER)
# pots on floors / platform tops
for (x, y) in [(4, 75), (22, 75), (53, 67), (80, 67),
               (93, 75), (114, 75), (151, 60)]:
    accent(x, y, POT)
# grass tufts along camp, terraces, plate island, flats, lower branch, dais
for (x, y) in [(16, 75), (27, 75), (58, 67), (64, 67), (75, 67),
               (101, 75), (107, 75), (66, 83), (90, 83), (156, 60)]:
    accent(x, y, rng.choice(TUFTS))
# moss on stair / platform / arena-ledge tops
for (x, y) in [(3, 66), (34, 73), (40, 71), (46, 69),    # camp hop + stairs
               (56, 56), (66, 52), (77, 48),             # upper branch
               (92, 70), (94, 62),                       # descent
               (84, 81), (89, 79), (91, 77),             # lower-branch climb
               (102, 66),                                # flats platform
               (143, 72), (134, 69), (125, 66),          # arena ledges E-C-W
               (129, 63), (138, 60)]:                    # arena ledges C-E
    accent(x, y, MOSS)
# bushes at zone seams
for (x, y) in [(30, 75), (50, 67), (85, 67), (92, 75)]:
    accent(x, y, BUSH)
EXPECTED_DECOR = 46


layers=[]; lid=[1]
def tilelayer(name,data):
    global lid
    layers.append({"data":data,"height":H,"id":lid[0],"name":name,
        "opacity":1,"type":"tilelayer","visible":True,"width":W,"x":0,"y":0})
    lid[0]+=1
tilelayer("layer1",layer1); tilelayer("layer2",layer2)
layers.append({"draworder":"topdown","id":lid[0],"name":"objects",
    "objects":objects,"opacity":1,"type":"objectgroup","visible":True,"x":0,"y":0})
lid[0]+=1; tilelayer("walls",walls); tilelayer("walls2",walls2)
m={"compressionlevel":-1,"height":H,"infinite":False,"layers":layers,
 "nextlayerid":lid[0],"nextobjectid":_id[0],"orientation":"orthogonal",
 "renderorder":"right-down","tiledversion":"1.10.2","tileheight":32,
 "tilewidth":32,"tilesets":[{"columns":30,"firstgid":1,
 "image":"tilesheet.png","imageheight":960,"imagewidth":960,"margin":0,
 "name":"tilesheet","spacing":0,"tilecount":900,"tileheight":32,
 "tilewidth":32}],"type":"map","version":"1.10","width":W}
out="public/assets/tilemapWorld7.json"
json.dump(m,open(out,"w"))
accents=sum(1 for v in layer2 if v)
print(f"wrote {out}: {len(objects)} objects, {_shard[0]} shards, {_ck[0]} checkpoints, {accents} decor accents")
errors=[]
if accents!=EXPECTED_DECOR: errors.append(f"decor accents {accents} != {EXPECTED_DECOR}")
if _shard[0]!=12: errors.append(f"shards {_shard[0]}")
if _ck[0]!=4: errors.append(f"checkpoints {_ck[0]}")
names=[o["name"] for o in objects]
for req in ["spawnPlayer","spawnFinishLine","spawnBoss15","spawnKey"]:
    if names.count(req)!=1: errors.append(req)
if names.count("spawnDoor")!=3: errors.append("doors")
if names.count("spawnSerpent")!=4: errors.append("serpents")
if names.count("spawnPercher")!=3: errors.append("perchers")
if "spawnPortal" in names: errors.append("portal present")
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__))))
import map_clearance
OPTIONAL=[(4,68,9,68),(50,42,92,68),(66,70,92,83),(118,42,157,76)]
errors+=map_clearance.validate(m,optional_rects=OPTIONAL,label="tilemapWorld7")
json.dump({"optional_rects":OPTIONAL},open("public/assets/tilemapWorld7.clearance.json","w"))
if errors:
    print("ERRORS:"); [print(" -",e) for e in errors]; sys.exit(1)
print("validation OK")
