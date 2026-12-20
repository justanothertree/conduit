#!/usr/bin/env python3
"""Generate public/assets/tilemapWorld5.json — WORLD 5 for Conduit.

Hand-designed (not procgen): a long sprawling eastward route in
Krazay17's style, 196x88 tiles, with real branches:
  A camp -> B switch causeway (main) with a lower lava/key branch
  and an upper shard branch -> C arena flats behind a key door ->
  D Reshuffler arena -> dais.
Mechanic woven through: switches + key doors (puzzlePieces.js) —
a latching switch opens the causeway gate; the key sits in the
lower branch and opens the flats gate, so the branch is required.
No portals at all, so nothing skips danger. Boss: THE RESHUFFLER
(boss13, no human fight on record) in a sealed arena sized near
its 1472px reference width; finish/dais east of it. 12 w5 shards,
4 checkpoints. Stairs rise <=2, treads >=6, headroom >=7 rows.
Decor (layer2) added 2026-12-15, same Worlds 1-3 accent style
as the World 6 art pass; geometry unchanged.
"""
import json, sys, os
W, H = 196, 88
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
    add("spawnShard",tx,ty,[prop("id","string",f"w5-{_shard[0]:02d}")])
_ck=[0]
def checkpoint(tx,ty):
    add("spawnCheckpoint",tx,ty,[prop("index","int",_ck[0])]); _ck[0]+=1
def coins(x0,x1,y,step=2):
    for x in range(x0,x1+1,step): add("spawnCoin",x,y)
def switch(link,tx,ty):
    add("spawnSwitch",tx,ty,[prop("link","string",link),
        prop("duration","float",0)])
def door(link,tx,ty,height=5):
    add("spawnDoor",tx,ty,[prop("link","string",link),
        prop("height","int",height)])

# shell: borders + ceiling caps (no wall-run shaft out)
rect(walls,0,0,1,H-1,STONE); rect(walls,W-2,0,W-1,H-1,STONE)
rect(walls,0,0,W-1,1,STONE)
rect(walls,2,84,W-3,87,STONE)          # foundation / lower branch floor

# A camp floor y70
rect(walls,2,70,30,83,STONE)
add("spawnPlayer",8,66); add("spawnText",7,65,text="WORLD 5")
checkpoint(12,67); add("spawnDuck",20,67); add("spawnCharger",26,67)
coins(14,28,67); shard(28,64)
platform(4,62,6); shard(6,59)          # camp secret hop
add("spawnText",22,65,text="SWITCHES OPEN DOORS - KEYS TOO")

# stairs up to causeway y64 (contiguous steps, no notch pit)
platform(31,68,7); platform(38,66,6)
# B causeway islands y64, narrow mid-gap platforms
rect(walls,44,64,57,65,STONE)
platform(60,64,3); rect(walls,66,64,79,65,STONE)
platform(82,64,3); rect(walls,88,64,101,65,STONE)
# gate1: switch on island 1, door in a wall column on island 2
switch("gate1",52,61)
rect(walls,72,40,72,58,STONE)          # wall above door (rows 59-63)
door("gate1",72,63)
add("spawnSpitter",55,61); add("spawnSwarmer",76,60)
add("spawnSpitter",70,61)  # Part 2 mixed room: spit cover over the swarm island
add("spawnTurret",96,61); checkpoint(92,61); coins(46,56,61)
add("spawnHarrier",99,57)  # Mixed room: turret crossfire + harrier dive on the east island
shard(61,60); shard(68,60); shard(98,60)
# lower branch: lava floor under causeway, key at east end,
# stairs back up to the flats (west of the key door)
rect(walls2,46,83,58,83,LAVA); rect(walls2,70,83,82,83,LAVA)
add("spawnBat",52,78); add("spawnBomber",64,80); add("spawnDuck",76,80)
add("spawnKey",86,80,[prop("link","string","w5key")])
shard(60,79); shard(90,79); coins(48,90,81,3)
platform(94,82,6); platform(98,80,6); platform(102,78,6)  # rejoin climb
# upper branch over the flats (optional; drops west of key door)
platform(110,68,6); platform(115,64,6); platform(120,60,6)
add("spawnNeedler",121,57); add("spawnHarrier",124,57)
add("spawnWisp",118,53); shard(116,57); coins(112,124,57,4)

# C flats: descend east from causeway
platform(103,68,6); platform(106,72,6)
rect(walls,108,76,140,83,STONE)
checkpoint(112,73); add("spawnAegis",118,73); add("spawnSplitter",122,73)
coins(109,124,73); shard(120,70)
# key door: wall column x126, door rows 71-75 (key in lower branch)
rect(walls,126,52,126,70,STONE)
add("spawnDoor",126,75,[prop("link","string","w5key"),
    prop("key","string","w5key"),prop("height","int",5)])
add("spawnSpitter",131,73); shard(133,70)
# arena entry
checkpoint(137,73); add("spawnDashBuff",139,73)
add("spawnText",136,71,text="THE RESHUFFLER AWAITS")

# D Reshuffler arena x142-186 floor y76, ceiling y50, divider doorway
rect(walls,141,50,193,51,STONE)        # ceiling
rect(walls,141,52,141,71,STONE)        # divider (doorway rows 72-75)
rect(walls,187,52,187,83,STONE)        # east wall
rect(walls,141,76,186,83,STONE)        # arena floor
add("spawnBoss13",164,68)
coins(146,176,73,3); shard(150,65)
# dais east, raised 2
rect(walls,180,74,186,75,STONE)
add("spawnFinishLine",183,70)
add("spawnCard",185,68,[prop("float","bool",True)])
shard(181,71)

# ================================================================ decoration
# layer2 background accents in Krazay17's Worlds 1-3 style (see
# gen_world1.py decoration / the World 6 art pass): sparse
# hand-placed braziers / pots / tufts / moss / bushes, layer1
# empty so the sky stays dominant. Pure background — setupTileMap
# only collides walls/walls2, so decor cannot affect gameplay.
# open_air() guards every placement against walls, lava and object
# tiles. Switch/door/key tiles stay bare so the puzzle read is
# clean; in the Reshuffler arena only high-corner braziers and
# floor-corner accents, clear of the shuffle telegraphs.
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
# hanging braziers: camp, causeway ends, upper branch, flats, arena corners, dais
for (x, y) in [(16, 58), (47, 56), (90, 56), (112, 58), (134, 64),
               (146, 54), (182, 54), (190, 64)]:
    accent(x, y, BRAZIER)
# pots on floors / island tops
for (x, y) in [(5, 69), (17, 69), (45, 63), (67, 63), (89, 63),
               (42, 83), (109, 75), (123, 75), (129, 75), (144, 75)]:
    accent(x, y, POT)
# grass tufts along camp, causeway, lower branch, flats, arena east corner
for (x, y) in [(3, 69), (23, 69), (50, 63), (74, 63), (78, 63), (99, 63),
               (38, 83), (62, 83), (92, 83), (114, 75), (134, 75), (178, 75)]:
    accent(x, y, rng.choice(TUFTS))
# moss on stair / platform tops
for (x, y) in [(8, 61), (32, 67), (39, 65),              # camp hop + stairs
               (61, 63), (83, 63),                       # causeway mid platforms
               (95, 81), (99, 79), (103, 77),            # lower rejoin climb
               (111, 67), (116, 63), (125, 59),          # upper branch
               (104, 67), (107, 71)]:                    # descent to flats
    accent(x, y, MOSS)
# bushes at zone seams
for (x, y) in [(29, 69), (101, 63), (140, 75), (186, 73)]:
    accent(x, y, BUSH)
EXPECTED_DECOR = 47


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
out="public/assets/tilemapWorld5.json"
json.dump(m,open(out,"w"))
accents=sum(1 for v in layer2 if v)
print(f"wrote {out}: {len(objects)} objects, {_shard[0]} shards, {_ck[0]} checkpoints, {accents} decor accents")
errors=[]
if accents!=EXPECTED_DECOR: errors.append(f"decor accents {accents} != {EXPECTED_DECOR}")
if _shard[0]!=12: errors.append(f"shards {_shard[0]}")
if _ck[0]!=4: errors.append(f"checkpoints {_ck[0]}")
names=[o["name"] for o in objects]
for req in ["spawnPlayer","spawnFinishLine","spawnBoss13","spawnKey"]:
    if names.count(req)!=1: errors.append(req)
if names.count("spawnDoor")!=2: errors.append("doors")
if "spawnPortal" in names: errors.append("portal present")
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__))))
import map_clearance
OPTIONAL=[(4,62,9,62),(105,50,135,75),(142,52,193,75)]
errors+=map_clearance.validate(m,optional_rects=OPTIONAL,label="tilemapWorld5")
json.dump({"optional_rects":OPTIONAL},open("public/assets/tilemapWorld5.clearance.json","w"))
if errors:
    print("ERRORS:"); [print(" -",e) for e in errors]; sys.exit(1)
print("validation OK")
