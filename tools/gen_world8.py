#!/usr/bin/env python3
"""Generate public/assets/tilemapWorld8.json — WORLD 8 for Conduit.

Hand-designed FROM SCRATCH (Evan ruled World 7's skeleton reuse
was one-time; this topology shares nothing with W6/W7): a U —
start HIGH, descend, cross the pit, fight in a wide hall.
160x88 tiles, Krazay17 style, built around DESCENT then
POSITION:
  A camp mesa high in the west (Bellcrab tutorial: jump the
  wave) -> B descending terraces eastward (drop 6, gap 2, one
  way down; a lava lower branch catches falls and stairs back
  up) -> C pit floor: timed-switch gate, lava hop, key, key
  door -> D THE BELLWRIGHT (boss16) in a WIDE hall (not a
  shaft): resonance columns toll at marked slots, stand between
  them, hit the cracked core when the bell winches down ->
  dais east at floor level. No portals in-level. 12 w8 shards,
  4 checkpoints. Required route is walk/fall/ground-jump only;
  descent drops are falls, every climb back up is rise<=2 /
  tread>=3 (lower-branch stairs); secret/upper hops are
  clearance-optional rects. Decor (layer2) from day one, same
  Worlds 1-3 accent style as the W6 art pass / W7.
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
    add("spawnShard",tx,ty,[prop("id","string",f"w8-{_shard[0]:02d}")])
_ck=[0]
def checkpoint(tx,ty):
    add("spawnCheckpoint",tx,ty,[prop("index","int",_ck[0])]); _ck[0]+=1
def coins(x0,x1,y,step=2):
    for x in range(x0,x1+1,step): add("spawnCoin",x,y)

# shell: borders + ceiling caps (no wall-run shaft out)
rect(walls,0,0,1,H-1,STONE); rect(walls,W-2,0,W-1,H-1,STONE)
rect(walls,0,0,W-1,1,STONE)
rect(walls,2,84,W-3,87,STONE)          # foundation / lower branch floor

# A camp mesa floor y30, high in the west
rect(walls,2,30,25,35,STONE)
add("spawnPlayer",8,26); add("spawnText",7,25,text="WORLD 8")
checkpoint(12,27); add("spawnDuck",16,27); add("spawnBellcrab",21,27)
coins(14,24,27); shard(24,26)
platform(2,24,5); shard(4,21)          # camp secret hop
add("spawnText",15,25,text="CRABS TOLL - JUMP THE WAVE")

# B descending terraces: drop 6, gap 2, one way down
platform(27,36,7); add("spawnNeedler",30,33); shard(32,33)
platform(36,42,7); coins(37,41,39)
platform(38,36,5); add("spawnPercher",40,33)   # ledge over the route
platform(45,48,7); add("spawnBellcrab",48,45)
platform(54,54,7); checkpoint(56,51); add("spawnSerpent",59,51)
shard(60,51)
platform(63,60,7); add("spawnWisp",66,54); coins(64,68,57)
platform(70,66,6); shard(73,63)
# upper branch over the descent (optional, rise-4 hops)
platform(30,28,6); platform(40,24,6); platform(50,20,6)
add("spawnHarrier",52,17); shard(53,17); coins(32,55,25,5)
add("spawnNeedler",43,21)  # Mixed room: needle cover on the upper branch, harrier dive east
# lower branch: lava catch floor under the descent, stone
# islet with a shard, stairs (rise 2, tread 5) back up to the pit
rect(walls2,26,83,67,83,LAVA)
platform(32,82,5); shard(34,79); coins(28,44,80,4)
platform(58,80,5); platform(63,78,5); platform(66,76,5)
add("spawnBellcrab",61,77)

# C pit floor y74: checkpoint, crab, timed gate, lava hop, key
rect(walls,68,74,146,83,STONE)         # pit + arena floor, one slab
checkpoint(72,71); add("spawnBellcrab",79,71); coins(70,82,71)
add("spawnHarrier",75,66)  # Part 2 mixed room: jump the wave, watch the dive
platform(74,70,5); shard(76,67)        # rise-4 hop (optional)
add("spawnSwitch",84,71,[prop("link","string","tollgate"),
    prop("duration","float",8)])
add("spawnText",82,69,text="TIMED GATE - RUN")
rect(walls,90,58,90,69,STONE)          # wall above the timed door
add("spawnDoor",90,73,[prop("link","string","tollgate"),
    prop("height","int",4)])
rect(walls2,93,73,95,73,LAVA)          # lava hop behind the gate
add("spawnKey",98,71,[prop("link","string","w8key")])
shard(101,71); coins(97,102,71)
rect(walls,104,58,104,69,STONE)        # wall above the key door
add("spawnDoor",104,73,[prop("link","string","w8key"),
    prop("key","string","w8key"),prop("height","int",4)])
checkpoint(107,71); add("spawnSplitter",109,71)
add("spawnDashBuff",110,71)
add("spawnText",106,69,text="THE BELLWRIGHT AWAITS")

# D Bellwright arena: wide hall x113-146, floor y74, ceiling
# y42, divider doorway west (rows 70-73), exit doorway east at
# floor level (rows 70-73) onto the dais. Columns toll at six
# slots across the hall (boss16 slotX); the two low ledges are
# shard perches (rise 4, optional) — they do not dodge columns,
# which run ceiling-to-floor.
rect(walls,112,42,149,43,STONE)        # ceiling
rect(walls,112,44,112,69,STONE)        # divider (doorway rows 70-73)
rect(walls,147,44,147,69,STONE)        # east wall (doorway rows 70-73)
platform(118,70,5); shard(120,67)
platform(138,70,5); shard(140,67)
add("spawnBoss16",130,56)              # clear probe column to floor
coins(121,136,71,3)
# dais east at floor level
rect(walls,147,74,157,83,STONE)
add("spawnFinishLine",154,70)
add("spawnCard",156,68,[prop("float","bool",True)])
shard(151,71); coins(149,156,71)

# ================================================================ decoration
# layer2 background accents in Krazay17's Worlds 1-3 style:
# sparse hand-placed braziers / pots / tufts / moss / bushes,
# layer1 empty so the sky stays dominant. Pure background —
# setupTileMap only collides walls/walls2. open_air() guards
# every placement against walls, lava and object tiles; arena
# accents sit in high corners / on ledge tops, clear of the
# column bands' read.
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
# hanging braziers: camp, descent, pit, arena corners, dais
for (x, y) in [(10, 20), (44, 40), (70, 64), (116, 48), (144, 48), (152, 64)]:
    accent(x, y, BRAZIER)
# pots on floors / platform tops
for (x, y) in [(5, 29), (19, 29), (46, 47), (69, 73), (106, 73), (150, 73)]:
    accent(x, y, POT)
# grass tufts along camp, terraces, pit, dais
for (x, y) in [(4, 29), (14, 29), (23, 29), (28, 35), (37, 41), (55, 53),
               (64, 59), (71, 73), (88, 73), (100, 73), (149, 73), (157, 73)]:
    accent(x, y, rng.choice(TUFTS))
# moss on platform / ledge tops
for (x, y) in [(4, 23), (31, 27), (41, 23), (51, 19),      # secret + upper
               (39, 35), (75, 69),                        # percher ledge, pit perch
               (59, 79), (64, 77),                        # lower stairs
               (119, 69), (139, 69)]:                     # arena ledges
    accent(x, y, MOSS)
# bushes at zone seams
for (x, y) in [(25, 29), (68, 73), (111, 73)]:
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
out="public/assets/tilemapWorld8.json"
json.dump(m,open(out,"w"))
print(f"wrote {out}: {len(objects)} objects, {_shard[0]} shards, {_ck[0]} checkpoints")
errors=[]
if _shard[0]!=12: errors.append(f"shards {_shard[0]}")
if _ck[0]!=4: errors.append(f"checkpoints {_ck[0]}")
names=[o["name"] for o in objects]
for req in ["spawnPlayer","spawnFinishLine","spawnBoss16","spawnKey"]:
    if names.count(req)!=1: errors.append(req)
if names.count("spawnDoor")!=2: errors.append("doors")
if names.count("spawnBellcrab")!=4: errors.append("bellcrabs")
if "spawnPortal" in names: errors.append("portal present")
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__))))
import map_clearance
OPTIONAL=[(2,24,6,24),(28,16,58,30),(26,74,67,83),(73,68,79,70),
          (117,66,143,70)]
errors+=map_clearance.validate(m,optional_rects=OPTIONAL,label="tilemapWorld8")
json.dump({"optional_rects":OPTIONAL},open("public/assets/tilemapWorld8.clearance.json","w"))
if errors:
    print("ERRORS:"); [print(" -",e) for e in errors]; sys.exit(1)
print("validation OK")
