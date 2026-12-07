#!/usr/bin/env python3
"""Test arenas for the Choreographer (boss5), Ritualist (boss6),
Duelist (boss7), and Yalo bosses 9-13 (Sniper, Flip, Swarm Conductor,
Decoy, Reshuffler). Same shell as the Architect's arena: 72x30 tiles,
antechamber (cols 2-11) -> 4-high doorway -> open arena (x 448..1920,
floor top y=864, ceiling y=64) -> doorway -> finish room. The boss
seals both doorways with energy walls at the intro.

Usage: python3 tools/boss_arenas/gen_boss_arenas.py  (writes *.json here)
Load one in the editor: Import, or localStorage 'conduit-editor-playmap'."""
import json, os
W, H = 72, 30
HERE = os.path.dirname(os.path.abspath(__file__))

def build(boss, label):
    walls = [0] * (W * H)
    def solid(x, y):
        if 0 <= x < W and 0 <= y < H: walls[y * W + x] = 157
    for x in range(W):
        for y in (0, 1, 27, 28, 29): solid(x, y)
    for y in range(H):
        for x in (0, 1, 70, 71): solid(x, y)
    for y in range(2, 23):
        for x in (12, 13, 60, 61): solid(x, y)
    layer = lambda i, n, d: dict(data=d, height=H, id=i, name=n, opacity=1, type='tilelayer', visible=True, width=W, x=0, y=0)
    objs = [
        dict(height=32, id=1, name='spawnPlayer', rotation=0, type='', visible=True, width=32, x=5 * 32 + 16, y=26 * 32 + 16),
        dict(height=32, id=2, name=boss, rotation=0, type='', visible=True, width=32, x=37 * 32 + 16, y=22 * 32 + 16),
        dict(height=32, id=3, name='spawnText', rotation=0, type='', visible=True, width=32, x=3 * 32, y=22 * 32,
             text=dict(text=label, wrap=True)),
        dict(height=32, id=4, name='spawnFinishLine', rotation=0, type='', visible=True, width=32, x=66 * 32 + 16, y=25 * 32),
    ]
    return dict(compressionlevel=-1, height=H, infinite=False, nextlayerid=6, nextobjectid=5, orientation='orthogonal',
                renderorder='right-down', tiledversion='1.10.2', tileheight=32, tilewidth=32, type='map', version='1.10', width=W,
                layers=[layer(1, 'layer1', [0] * (W * H)), layer(2, 'layer2', [0] * (W * H)),
                        dict(draworder='topdown', id=3, name='objects', opacity=1, type='objectgroup', visible=True, x=0, y=0, objects=objs),
                        layer(4, 'walls', walls), layer(5, 'walls2', [0] * (W * H))],
                tilesets=[dict(columns=30, firstgid=1, image='tilesheet.png', imageheight=960, imagewidth=960, margin=0,
                               name='tilesheet', spacing=0, tilecount=900, tileheight=32, tilewidth=32)])

for boss, name, label in [('spawnBoss5', 'boss5-choreographer', 'CHOREOGRAPHER TEST ARENA'),
                          ('spawnBoss6', 'boss6-ritualist', 'RITUALIST TEST ARENA'),
                          ('spawnBoss7', 'boss7-duelist', 'DUELIST TEST ARENA'),
                          ('spawnBoss9', 'boss9-sniper', 'SNIPER TEST ARENA'),
                          ('spawnBoss10', 'boss10-flip', 'FLIP TEST ARENA'),
                          ('spawnBoss11', 'boss11-conductor', 'SWARM CONDUCTOR TEST ARENA'),
                          ('spawnBoss12', 'boss12-decoy', 'DECOY TEST ARENA'),
                          ('spawnBoss13', 'boss13-reshuffler', 'RESHUFFLER TEST ARENA')]:
    m = build(boss, label)
    json.dump(m, open(os.path.join(HERE, name + '.json'), 'w'), separators=(',', ':'))
    # editor variant: spawn inside the arena, no boss (placed via the editor UI)
    m2 = json.loads(json.dumps(m))
    m2['layers'][2]['objects'] = [o for o in m2['layers'][2]['objects'] if o['name'] in ('spawnPlayer', 'spawnFinishLine')]
    m2['layers'][2]['objects'][0]['x'] = 16 * 32 + 16
    json.dump(m2, open(os.path.join(HERE, name + '-editor.json'), 'w'), separators=(',', ':'))
print('ok')
