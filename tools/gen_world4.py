#!/usr/bin/env python3
"""Generate public/assets/tilemapWorld4.json — WORLD 4 for Conduit.

Hand-designed (not procgen): a long sprawling eastward route in
Krazay17's style, 176x88 tiles, with real branches:
  A camp -> B crumble causeway (main) with an upper branch and a
  lower lava-floor branch rejoining at the east island -> C arena
  flats with an upper branch -> D Sniper arena -> dais.
New mechanic woven through: timed crumbling floors
(spawnCrumbleFloor, puzzlePieces.js) — stand, shake, drop, reform.
No portals at all, so nothing skips danger. Boss: THE SNIPER
(boss9) in a sealed arena; finish/dais east of it. 12 w4 shards,
4 checkpoints. Stairs rise <=2, treads >=6, headroom >=7 rows.
Decor (layer2) added 2026-12-15, same Worlds 1-3 accent style
as the World 6 art pass; geometry unchanged.
"""
import json, sys, os
W, H = 176, 88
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
    add("spawnShard",tx,ty,[prop("id","string",f"w4-{_shard[0]:02d}")])
_ck=[0]
def checkpoint(tx,ty):
    add("spawnCheckpoint",tx,ty,[prop("index","int",_ck[0])]); _ck[0]+=1
def crumble(cx,ty,width=7,delay=0.9):
    # Tile-CENTRE x/y, the editor convention CrumbleFloor expects
    # (top = y-16 = ty*32, flush with neighbouring floor row ty).
    # add() emits tile-edge coords, so shift this object +16/+16.
    add("spawnCrumbleFloor",cx,ty,[prop("width","int",width),
        prop("delay","float",delay),prop("respawn","float",3)])
    objects[-1]["x"]+=16; objects[-1]["y"]+=16
def coins(x0,x1,y,step=2):
    for x in range(x0,x1+1,step): add("spawnCoin",x,y)

# shell: borders + ceiling caps (no wall-run shaft out)
rect(walls,0,0,1,H-1,STONE); rect(walls,W-2,0,W-1,H-1,STONE)
rect(walls,0,0,W-1,1,STONE)
rect(walls,2,84,W-3,87,STONE)          # foundation / lower branch floor

# A camp floor y76
rect(walls,2,76,30,83,STONE)
add("spawnPlayer",8,72); add("spawnText",7,71,text="WORLD 4")
checkpoint(12,73); add("spawnDuck",20,73); add("spawnCharger",26,73)
coins(14,28,73); shard(28,70)
platform(4,68,6); shard(6,65)          # camp secret hop
add("spawnText",24,71,text="AMBER FLOORS CRUMBLE - KEEP MOVING")

# stairs up to causeway y70
platform(32,74,6); platform(38,72,6)
# B causeway islands y70 + crumble bridges (gaps 7 wide, bridge 7:
# width 6 left 16px holes at both ends of each bridge)
rect(walls,44,70,57,71,STONE)
crumble(61,70); rect(walls,65,70,72,71,STONE)
crumble(76,70); rect(walls,80,70,93,71,STONE)
add("spawnSpitter",52,67); add("spawnSwarmer",69,66)
add("spawnTurret",88,67); checkpoint(84,67); coins(46,56,67)
add("spawnHarrier",91,63)  # Part 2 mixed room: turret crossfire + harrier dive
shard(61,66); shard(90,66)
# lower branch: lava floor under causeway, stairs back up east
rect(walls2,46,83,58,83,LAVA); rect(walls2,70,83,82,83,LAVA)
add("spawnBomber",64,80); add("spawnDuck",76,80); shard(64,79)
add("spawnCharger",70,80)  # Mixed room: charger dash under the bomber, duck east
coins(48,90,81,3)
platform(86,82,6); platform(90,80,6); platform(94,78,6)  # rejoin climb
# upper branch over causeway (optional; rise-4 hops, ground jump
# is ~4.5 tiles — clearance-optional rects below; rejoins C flats)
platform(65,66,6); platform(72,62,12); platform(85,58,6)
platform(92,54,14)
add("spawnNeedler",76,59); add("spawnHarrier",96,51)
add("spawnWisp",102,51); shard(80,59); shard(100,51); coins(74,104,59,4)

# C flats: descend east
platform(95,72,6); platform(101,74,6)
rect(walls,107,76,131,83,STONE)
checkpoint(110,73); add("spawnAegis",118,73); add("spawnSplitter",124,73)
add("spawnSpitter",129,73); coins(109,130,73); shard(122,70)
# upper branch over flats, drops at arena entry (west of divider)
platform(108,72,6); platform(114,68,6); platform(121,64,12)
crumble(130,66,7,0.7)                  # crumble exit over entry
add("spawnHarrier",124,61); add("spawnNeedler",130,61)
shard(126,61); shard(116,65); coins(110,132,61,4)
# arena entry
rect(walls,132,76,137,83,STONE)
checkpoint(134,73); add("spawnDashBuff",136,73)
add("spawnText",133,71,text="THE SNIPER AWAITS")

# D Sniper arena x138-168 floor y76, ceiling y50, divider doorway
rect(walls,138,50,173,51,STONE)        # ceiling
rect(walls,138,52,138,71,STONE)        # divider (doorway rows 72-75)
rect(walls,169,52,169,83,STONE)        # east wall
rect(walls,138,76,168,83,STONE)        # arena floor
platform(146,68,8); platform(158,68,8) # dodge ledges
add("spawnBoss9",154,70)
coins(142,164,73,3); shard(150,65)
# dais east, raised 2
rect(walls,164,74,168,75,STONE)
add("spawnFinishLine",166,70)
add("spawnCard",167,68,[prop("float","bool",True)])
shard(165,71)

# ================================================================ decoration
# layer2 background accents in Krazay17's Worlds 1-3 style (see
# gen_world1.py decoration / the World 6 art pass): sparse
# hand-placed braziers / pots / tufts / moss / bushes, layer1
# empty so the sky stays dominant. Pure background — setupTileMap
# only collides walls/walls2, so decor cannot affect gameplay.
# open_air() guards every placement against walls, lava and object
# tiles. Nothing sits on/above the crumble bridges (their amber
# read stays clean), in the Sniper arena only high-corner braziers,
# ledge-edge moss and one west-corner pot, clear of the aim line.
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
# hanging braziers: camp, causeway, under the upper branch, flats, arena corners, dais
for (x, y) in [(18, 64), (48, 62), (97, 64), (112, 60),
               (142, 54), (164, 54), (171, 62)]:
    accent(x, y, BRAZIER)
# pots on floors / island tops (never on a crumble bridge)
for (x, y) in [(5, 75), (17, 75), (45, 69), (66, 69), (81, 69),
               (44, 83), (108, 75), (128, 75), (140, 75)]:
    accent(x, y, POT)
# grass tufts along camp, causeway, lower branch, flats
for (x, y) in [(3, 75), (23, 75), (50, 69), (71, 69), (92, 69),
               (40, 83), (84, 83), (100, 83), (115, 75), (126, 75)]:
    accent(x, y, rng.choice(TUFTS))
# moss on stair / platform / arena-ledge tops
for (x, y) in [(8, 67), (33, 73), (39, 71),              # camp hop + stairs
               (66, 65), (73, 61), (86, 57), (93, 53),   # upper branch
               (86, 81), (91, 79), (95, 77),             # lower rejoin climb
               (96, 71), (102, 73),                      # descent to flats
               (109, 71), (115, 67), (122, 63),          # flats upper branch
               (147, 67), (159, 67)]:                    # arena dodge ledges
    accent(x, y, MOSS)
# bushes at zone seams
for (x, y) in [(29, 75), (131, 75), (137, 75)]:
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
out="public/assets/tilemapWorld4.json"
json.dump(m,open(out,"w"))
accents=sum(1 for v in layer2 if v)
print(f"wrote {out}: {len(objects)} objects, {_shard[0]} shards, {_ck[0]} checkpoints, {accents} decor accents")
errors=[]
if accents!=EXPECTED_DECOR: errors.append(f"decor accents {accents} != {EXPECTED_DECOR}")
if _shard[0]!=12: errors.append(f"shards {_shard[0]}")
if _ck[0]!=4: errors.append(f"checkpoints {_ck[0]}")
names=[o["name"] for o in objects]
for req in ["spawnPlayer","spawnFinishLine","spawnBoss9"]:
    if names.count(req)!=1: errors.append(req)
if "spawnPortal" in names: errors.append("portal present")
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__))))
import map_clearance
OPTIONAL=[(4,68,9,68),(146,68,153,68),(158,68,165,68),(60,40,110,70),(105,55,135,75)]
errors+=map_clearance.validate(m,optional_rects=OPTIONAL,label="tilemapWorld4")
json.dump({"optional_rects":OPTIONAL},open("public/assets/tilemapWorld4.clearance.json","w"))
if errors:
    print("ERRORS:"); [print(" -",e) for e in errors]; sys.exit(1)
print("validation OK")
