#!/usr/bin/env python3
"""Generate public/assets/tilemapWorld10.json — WORLD 10 for Conduit.

Hand-designed FROM SCRATCH (no W6/W7/W8/W9 skeleton): the BRAID —
two channels, upper and lower, weaving over and under each other
west to east, built around CROSSING then TIMING:
  A upper camp (Spool tutorial: step off the thread line)
  -> drop to B lower channel (key at its east end)
  -> solid staircase up to C upper gallery
  -> drop to D lower channel (timed gate)
  -> key door into THE LOOMWEAVER (boss18) arena: dashed warp
     threads snap solid, stand where no thread is, strike the
     shuttle core when it drops -> dais east.
184x76 tiles, Krazay17 style. No portals in-level. 12 w10
shards, 4 checkpoints (last inside the arena doorway).
Required route is walk/fall/ground-jump only: drops are falls,
the staircase is rise<=2 / tread>=3, secret perch hops are
clearance-optional rects. Decor (layer2) from day one, same
Worlds 1-3 accent style as W6-W9.
"""
import json, sys, os
W, H = 184, 76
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
    add("spawnShard",tx,ty,[prop("id","string",f"w10-{_shard[0]:02d}")])
_ck=[0]
def checkpoint(tx,ty):
    add("spawnCheckpoint",tx,ty,[prop("index","int",_ck[0])]); _ck[0]+=1
def coins(x0,x1,y,step=2):
    for x in range(x0,x1+1,step): add("spawnCoin",x,y)

# shell: borders + ceiling caps (no wall-run shaft out)
rect(walls,0,0,1,H-1,STONE); rect(walls,W-2,0,W-1,H-1,STONE)
rect(walls,0,0,W-1,1,STONE)
rect(walls,2,72,W-3,75,STONE)          # foundation
rect(walls2,2,71,W-3,71,LAVA)          # lava skin: pits are not a route

# A upper camp floor y30
rect(walls,2,30,30,33,STONE)
add("spawnPlayer",10,26); add("spawnText",9,25,text="WORLD 10")
checkpoint(12,27); add("spawnDuck",17,27); add("spawnSpool",22,27)
add("spawnText",16,24,text="SPOOLS SNAP - STEP OFF THE LINE")
coins(10,29,27)
platform(4,26,5); shard(6,23)          # rise-4 perch (optional)
shard(27,26)

# B lower channel floor y52 (drop gap x31-37 from A), key east
rect(walls,28,52,62,55,STONE)
checkpoint(33,49); shard(30,48)
add("spawnSerpent",44,49); add("spawnSpool",54,49)
coins(34,58,49)
add("spawnKey",60,49,[prop("link","string","w10key")])
shard(48,48)

# staircase: solid steps rise 2 / tread 3, B floor -> C gallery
for i in range(11):
    x = 63 + i * 3; top = 50 - i * 2
    rect(walls,x,top,x+2,71,STONE)
coins(66,93,41,4)
shard(80,36)                           # jump grab over the steps
add("spawnHarrier",84,28)

# C upper gallery floor y30
rect(walls,96,30,124,33,STONE)
checkpoint(99,27); add("spawnPercher",108,27); add("spawnSpool",113,27)  # Mixed room: spool thread overlaps the percher dive (was 118, a separate drill)
coins(100,123,27)
shard(104,26); shard(122,26)

# D lower channel floor y52 (drop gap x125-131 from C):
# timed gate, then the arena key door
rect(walls,122,52,146,55,STONE)
shard(124,48); add("spawnBellcrab",134,49); shard(138,48)
add("spawnSpool",129,49)  # Part 2 mixed room: spool diagonal + bellcrab wave
coins(126,141,49)
add("spawnSwitch",140,49,[prop("link","string","loomgate"),
    prop("duration","float",8)])
add("spawnText",137,47,text="TIMED GATE - RUN")
rect(walls,144,34,144,47,STONE)        # wall above the timed door
add("spawnDoor",144,51,[prop("link","string","loomgate"),
    prop("height","int",4)])

# E Loomweaver arena: hall x148-175, floor y52, ceiling y18,
# key-door divider west (doorway rows 48-51), exit doorway east
# at floor level onto the dais. Threads chord wall to wall
# (boss18 patterns); side ledges are shard perches (rise 4,
# optional) and thread-safe spots in the shallow pattern.
rect(walls,147,52,181,71,STONE)        # arena + dais floor block
rect(walls,147,18,181,19,STONE)        # ceiling
rect(walls,147,20,147,47,STONE)        # divider (doorway rows 48-51)
rect(walls,176,20,176,47,STONE)        # east wall (doorway rows 48-51)
add("spawnDoor",147,51,[prop("link","string","w10key"),
    prop("key","string","w10key"),prop("height","int",4)])
checkpoint(150,49)
platform(152,48,5); shard(154,45)
platform(166,48,5); shard(168,45)
add("spawnBoss18",162,44)              # clear probe column to floor; low spawn so map_lint's arena-block zone covers the floor route
coins(155,172,49,4)
add("spawnText",155,40,text="THE LOOMWEAVER AWAITS")
# dais east at floor level
add("spawnFinishLine",179,48)
add("spawnCard",180,46,[prop("float","bool",True)])
shard(177,49)

# ================================================================ decoration
# layer2 background accents in Krazay17's Worlds 1-3 style:
# sparse hand-placed braziers / pots / tufts / moss / bushes,
# layer1 empty so the sky stays dominant. Pure background —
# setupTileMap only collides walls/walls2. open_air() guards
# every placement against walls, lava and object tiles; arena
# accents sit in high corners / on ledge tops, clear of the
# thread patterns' read.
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
for (x, y) in [(12, 20), (45, 40), (78, 24), (110, 20),
               (133, 40), (152, 24), (172, 24), (179, 40)]:
    accent(x, y, BRAZIER)
for (x, y) in [(3, 29), (29, 51), (97, 29), (123, 51),
               (149, 51), (174, 51)]:
    accent(x, y, POT)
for (x, y) in [(14, 29), (25, 29), (38, 51), (57, 51),
               (102, 29), (115, 29), (128, 51), (142, 51),
               (158, 51), (164, 51), (181, 51)]:
    accent(x, y, rng.choice(TUFTS))
for (x, y) in [(5, 25),                            # perch
               (153, 47), (167, 47),               # arena ledges
               (70, 45), (90, 33)]:                # staircase steps
    accent(x, y, MOSS)
for (x, y) in [(30, 29), (62, 51), (124, 29)]:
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
out="public/assets/tilemapWorld10.json"
json.dump(m,open(out,"w"))
print(f"wrote {out}: {len(objects)} objects, {_shard[0]} shards, {_ck[0]} checkpoints")
errors=[]
if _shard[0]!=12: errors.append(f"shards {_shard[0]}")
if _ck[0]!=4: errors.append(f"checkpoints {_ck[0]}")
names=[o["name"] for o in objects]
for req in ["spawnPlayer","spawnFinishLine","spawnBoss18","spawnKey"]:
    if names.count(req)!=1: errors.append(req)
if names.count("spawnDoor")!=2: errors.append("doors")
if names.count("spawnSpool")!=4: errors.append("spools")
if "spawnPortal" in names: errors.append("portal present")
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__))))
import map_clearance
OPTIONAL=[(3,22,10,26),(151,44,172,48),(142,30,146,34)]  # perch, arena ledges, timed-door wall top (drop from C)
errors+=map_clearance.validate(m,optional_rects=OPTIONAL,label="tilemapWorld10")
json.dump({"optional_rects":OPTIONAL},open("public/assets/tilemapWorld10.clearance.json","w"))
if errors:
    print("ERRORS:"); [print(" -",e) for e in errors]; sys.exit(1)
print("validation OK")
