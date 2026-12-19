#!/usr/bin/env python3
"""Generate public/assets/tilemapWorld9.json — WORLD 9 for Conduit.

Hand-designed FROM SCRATCH (skeleton reuse was one-time; this
topology shares nothing with W6/W7/W8): a RIDGE crossing — camp
high in the west, descend terraces to a valley floor, climb a
solid staircase ridge to a peak, descend to THE ORRERY (boss17)
in a tall arena, moons sweeping a telegraphed elliptical orbit,
eclipse core window. 160x88 tiles, Krazay17 style, built
around UNDULATION then TIMING:
  A west camp (Strider tutorial: sidestep the marked column)
  -> B descending terraces -> C valley floor (timed gate, key
  behind it) -> D ridge staircase (rise 2 / tread 3) -> E peak
  + descent -> F Orrery arena (key door, checkpoint inside) ->
  dais east. No portals in-level. 12 w9 shards, 4 checkpoints.
  Required route is walk/fall/ground-jump only; descents are
  falls, the ridge climb is rise<=2 / tread>=3, secret perch
  hops are clearance-optional rects. Decor (layer2) from day
  one, same Worlds 1-3 accent style as W6/W7/W8.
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
    add("spawnShard",tx,ty,[prop("id","string",f"w9-{_shard[0]:02d}")])
_ck=[0]
def checkpoint(tx,ty):
    add("spawnCheckpoint",tx,ty,[prop("index","int",_ck[0])]); _ck[0]+=1
def coins(x0,x1,y,step=2):
    for x in range(x0,x1+1,step): add("spawnCoin",x,y)

# shell: borders + ceiling caps (no wall-run shaft out)
rect(walls,0,0,1,H-1,STONE); rect(walls,W-2,0,W-1,H-1,STONE)
rect(walls,0,0,W-1,1,STONE)
rect(walls,2,84,W-3,87,STONE)          # foundation
rect(walls2,27,83,45,83,LAVA)          # lava under the descent
rect(walls2,105,83,117,83,LAVA)        # lava under the arena approach

# A west camp floor y58
rect(walls,2,58,26,61,STONE)
add("spawnPlayer",10,54); add("spawnText",9,53,text="WORLD 9")
checkpoint(14,55); add("spawnDuck",18,55); add("spawnStrider",23,55)
add("spawnText",17,52,text="STRIDERS MARK - SIDESTEP")
coins(12,25,55)
platform(4,54,5); shard(6,51)          # rise-4 perch (optional)

# B descending terraces eastward (drop 4, gap 1)
platform(28,62,5); add("spawnNeedler",30,59); shard(32,59)
platform(34,66,5); shard(36,63); coins(35,38,63)
platform(40,70,5); add("spawnPercher",42,67); shard(44,67)

# C valley floor y74: checkpoint, timed gate, key behind it
rect(walls,46,74,68,83,STONE)
checkpoint(49,71); shard(47,70); add("spawnBellcrab",53,71); add("spawnStrider",58,71)
coins(47,60,71)
add("spawnSwitch",61,71,[prop("link","string","stargate"),
    prop("duration","float",8)])
add("spawnText",59,69,text="TIMED GATE - RUN")
rect(walls,64,60,64,69,STONE)          # wall above the timed door
add("spawnDoor",64,73,[prop("link","string","stargate"),
    prop("height","int",4)])
add("spawnKey",66,71,[prop("link","string","w9key")])
shard(67,70)

# D ridge staircase: solid steps rise 2 / tread 3 to the peak
for i in range(9):
    x = 70 + i * 3; top = 72 - i * 2
    rect(walls,x,top,x+2,83,STONE)
coins(71,95,63,4)
# sky branch over the ridge (optional rise-4 hops from the peak)
platform(90,50,5); platform(82,46,5); platform(74,42,5)
shard(76,39); coins(75,93,39,3); add("spawnNeedler",84,43)
add("spawnHarrier",90,52)

# E peak y54 + descent to the arena approach
rect(walls,98,54,104,57,STONE)
checkpoint(100,51); add("spawnSplitter",103,51); shard(101,50)
add("spawnHarrier",101,47)  # Part 2 mixed room: splitter on the peak, harrier above
platform(106,58,5); add("spawnStrider",108,55); coins(106,110,55)
platform(112,64,6); shard(114,61)  # flush with arena floor: walk through the doorway
add("spawnText",108,52,text="THE ORRERY AWAITS")

# F Orrery arena: tall hall x119-152, floor y64, ceiling y34,
# key-door divider west (rows 60-63), exit doorway east at
# floor level (rows 60-63) onto the dais. Moons sweep an
# ellipse (boss17 orbitRX/RY); side ledges are shard perches
# (rise 4, optional) and moon-safe spots.
rect(walls,118,64,157,83,STONE)        # arena + dais floor block
rect(walls,118,34,154,35,STONE)        # ceiling
rect(walls,118,36,118,59,STONE)        # divider (doorway rows 60-63)
rect(walls,153,36,153,59,STONE)        # east wall (doorway rows 60-63)
add("spawnDoor",118,63,[prop("link","string","w9key"),
    prop("key","string","w9key"),prop("height","int",4)])
checkpoint(121,61)
platform(123,60,5); shard(125,57)
platform(143,60,5); shard(145,57)
add("spawnBoss17",135,56)              # clear probe column to floor; low spawn so map_lint's arena-block zone covers the floor route
coins(126,146,61,4)
# dais east at floor level
add("spawnFinishLine",155,60)
add("spawnCard",156,58,[prop("float","bool",True)])
shard(154,61)

# ================================================================ decoration
# layer2 background accents in Krazay17's Worlds 1-3 style:
# sparse hand-placed braziers / pots / tufts / moss / bushes,
# layer1 empty so the sky stays dominant. Pure background —
# setupTileMap only collides walls/walls2. open_air() guards
# every placement against walls, lava and object tiles; arena
# accents sit in high corners / on ledge tops, clear of the
# orbit path's read.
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
# hanging braziers: galleries, bays, arena corners, dais
for (x, y) in [(12, 48), (36, 58), (56, 64), (82, 50), (101, 44),
               (123, 40), (148, 40), (155, 52)]:
    accent(x, y, BRAZIER)
# pots on floors / platform tops
for (x, y) in [(4, 57), (47, 73), (99, 53), (120, 63), (151, 63)]:
    accent(x, y, POT)
# grass tufts along the galleries and bridges
for (x, y) in [(3, 57), (16, 57), (29, 61), (41, 69), (50, 73),
               (62, 73), (98, 53), (107, 57), (113, 63), (130, 63),
               (140, 63), (157, 63)]:
    accent(x, y, rng.choice(TUFTS))
# moss on platform / ledge tops
for (x, y) in [(5, 53),                            # perch
               (124, 59), (144, 59),               # arena ledges
               (71, 71), (92, 57)]:                # ridge steps
    accent(x, y, MOSS)
# bushes at zone seams
for (x, y) in [(26, 57), (68, 73), (104, 53)]:
    accent(x, y, BUSH)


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
out="public/assets/tilemapWorld9.json"
json.dump(m,open(out,"w"))
print(f"wrote {out}: {len(objects)} objects, {_shard[0]} shards, {_ck[0]} checkpoints")
errors=[]
if _shard[0]!=12: errors.append(f"shards {_shard[0]}")
if _ck[0]!=4: errors.append(f"checkpoints {_ck[0]}")
names=[o["name"] for o in objects]
for req in ["spawnPlayer","spawnFinishLine","spawnBoss17","spawnKey"]:
    if names.count(req)!=1: errors.append(req)
if names.count("spawnDoor")!=2: errors.append("doors")
if names.count("spawnStrider")!=3: errors.append("striders")
if "spawnPortal" in names: errors.append("portal present")
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__))))
import map_clearance
OPTIONAL=[(3,50,10,54),(73,38,95,50),(122,56,148,60),(63,59,65,61)]  # last: timed-door wall top, reachable only by dropping off the sky branch
errors+=map_clearance.validate(m,optional_rects=OPTIONAL,label="tilemapWorld9")
json.dump({"optional_rects":OPTIONAL},open("public/assets/tilemapWorld9.clearance.json","w"))
if errors:
    print("ERRORS:"); [print(" -",e) for e in errors]; sys.exit(1)
print("validation OK")
