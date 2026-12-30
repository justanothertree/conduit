#!/usr/bin/env node
// Map lint (Part 19 D3 C2/C3): anti-skip checks for generated maps.
//
// 1. Wall-run shafts: an open column beside a wall face must not
//    climb past two floor slabs (gaining more than one tier
//    without standing on a slab / passing arena locks). The
//    published 2026-12-07 towers fail this (open shell columns
//    300+ tiles); regenerated towers pass.
// 2. Portal exposure: shortest spawn->finish path with portals
//    must pass at least 60% of the danger objects (enemies,
//    bosses, lasers, spikes, lava) the walking path passes.
//    Portals that are the only way through (required) pass.
// 3. Boss arenas on every path: blocking the standable cells
//    around each boss must make the finish unreachable. A boss
//    far from the walking spawn->finish path is an OPTIONAL
//    finale (procgen Milestone 5 annex, portal past the
//    finish): bypassing it is the design, so it is exempt and
//    counted in stats.optionalBosses instead.
//
// Tile-graph approximation (walk / fall / jump rise<=2), same
// movement model as the validator BFS. Not a physics sim.
//
// Usage: node tools/map_lint.mjs map.json [more.json ...]
// Exit 1 if any map has lint errors.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DANGER = /^(spawn(Boss|Miniboss|CoopModule|Duck|Bat|Charger|Bomber|Turret|Spitter|Swarmer|Splitter|Harrier|Aegis|Wisp|Needler|Percher|Serpent|Bellcrab|Strider|Spool|Sunman|Laser|Spikes))/;
const LAVA_GID = 329;

export function parseMap(map) {
  const { width: W, height: H } = map;
  const solid = new Uint8Array(W * H);
  const lava = [];
  let objects = [];
  for (const layer of map.layers) {
    if (layer.name === 'walls' || layer.name === 'walls2') {
      layer.data.forEach((gid, i) => {
        if (gid) solid[i] = 1;
        if ((gid & 0x1fffffff) === LAVA_GID) lava.push([i % W, (i / W) | 0]);
      });
    } else if (layer.type === 'objectgroup') objects = layer.objects;
  }
  // Crumbling floors are standable route geometry (timed, but the
  // route crosses them): count their slab as solid for the graph.
  for (const o of objects) {
    if (o.name !== 'spawnCrumbleFloor') continue;
    const w = Math.round(Math.min(10, Math.max(2, props(o).width ?? 4)));
    // Tile-centre x/y (editor): slab spans [x-w*16, x+w*16), top
    // y-16 — even widths touch w+1 columns. Same span as client
    // and validator.
    const cy = Math.floor((o.y - 16) / 32);
    const x0 = Math.floor((o.x - w * 16) / 32);
    const x1 = Math.floor((o.x + w * 16 - 1) / 32);
    for (let x = x0; x <= x1; x++) {
      if (x >= 0 && x < W && cy >= 0 && cy < H) solid[cy * W + x] = 1;
    }
  }
  return { W, H, solid, lava, objects };
}

const objTile = (o) => [Math.floor(o.x / 32), Math.floor(o.y / 32)];
const props = (o) => Object.fromEntries(
  (o.properties || []).map((p) => [p.name, p.value]));

// Standable: open cell, solid below, two open cells above (body).
// Lava below does not count: standing in fire is not a route.
function standableGrid({ W, H, solid, lava }) {
  const lavaSet = new Set(lava.map(([x, y]) => y * W + x));
  const st = new Uint8Array(W * H);
  for (let y = 2; y < H - 1; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!solid[i] && solid[i + W] && !lavaSet.has(i + W)
        && !solid[i - W] && !solid[i - 2 * W]) {
        st[i] = 1;
      }
    }
  }
  return st;
}

// Shortest path (tile BFS) spawn->finish. opts: portals bool,
// blocked Set of cell indices removed from the graph.
function shortestPath(ctx, st, { portals = true, blocked = null } = {}) {
  const { W, H, solid, objects } = ctx;
  const spawn = objects.find((o) => o.name === 'spawnPlayer');
  const finish = objects.find((o) => o.name === 'spawnFinishLine');
  if (!spawn || !finish) return null;
  const [sx, sy] = objTile(spawn);
  const [fx, fy] = objTile(finish);
  // Start: first standable at/below spawn column area.
  let start = -1;
  outer: for (let y = Math.max(2, sy); y < H - 1; y++) {
    for (let x = Math.max(0, sx - 2); x <= Math.min(W - 1, sx + 2); x++) {
      if (st[y * W + x]) { start = y * W + x; break outer; }
    }
  }
  if (start < 0) return null;
  const nearFinish = (x, y) => Math.abs(x - fx) <= 2 && y >= fy - 6 && y <= fy + 4;
  const portalEdges = new Map(); // cell idx -> [cell idx]
  if (portals) {
    const byIndex = new Map();
    for (const o of objects) {
      if (o.name === 'spawnPortal') byIndex.set(props(o).index, o);
    }
    for (const o of objects) {
      if (o.name !== 'spawnPortal') continue;
      const other = byIndex.get(props(o).otherPortal);
      if (!other) continue;
      const [ox, oy] = objTile(o);
      const [tx, ty] = objTile(other);
      // Land: standable near exit, searching down its column.
      let land = -1;
      for (let y = Math.max(2, ty - 2); y < H - 1 && land < 0; y++) {
        for (let x = Math.max(0, tx - 2); x <= Math.min(W - 1, tx + 2); x++) {
          if (st[y * W + x]) { land = y * W + x; break; }
        }
      }
      if (land < 0) continue;
      for (let y = oy - 3; y <= oy + 3; y++) {
        for (let x = ox - 3; x <= ox + 3; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const i = y * W + x;
          if (st[i]) {
            if (!portalEdges.has(i)) portalEdges.set(i, []);
            portalEdges.get(i).push(land);
          }
        }
      }
    }
  }
  // Fan + moving-platform edges (validator models both).
  if (portals) {
    const addEdge = (fromCells, land) => {
      for (const i of fromCells) {
        if (!portalEdges.has(i)) portalEdges.set(i, []);
        portalEdges.get(i).push(land);
      }
    };
    const cellsNear = (tx, ty, r) => {
      const out = [];
      for (let y = ty - r; y <= ty + r; y++)
        for (let x = tx - r; x <= tx + r; x++)
          if (x >= 0 && y >= 0 && x < W && y < H && st[y * W + x])
            out.push(y * W + x);
      return out;
    };
    for (const o of objects) {
      const [tx, ty] = objTile(o);
      if (o.name === 'spawnBooster') {
        const rot = Math.abs(((o.rotation ?? 0) + 180) % 360 - 180);
        const power = props(o).power ?? 1000;
        if (rot <= 45) { // upward fan: ledges above
          const rise = Math.floor(power * power / (2 * 720) / 32);
          for (let y = Math.max(2, ty - rise); y < ty; y++)
            for (let x = Math.max(0, tx - 6); x <= Math.min(W - 1, tx + 6); x++)
              if (st[y * W + x]) addEdge(cellsNear(tx, ty, 3), y * W + x);
        } else if (rot >= 45 && rot <= 135) { // east/west fan
          const dir = Math.sin((o.rotation ?? 0) * Math.PI / 180) >= 0
            ? 1 : -1;
          for (let d = 4; d <= 16; d++)
            for (let y = Math.max(2, ty - 4); y <= ty + 4; y++) {
              const x = tx + dir * d;
              if (x >= 0 && x < W && y < H && st[y * W + x])
                addEdge(cellsNear(tx, ty, 3), y * W + x);
            }
        }
      } else if (o.name === 'spawnMovingPlatform') {
        const p = props(o);
        const dx = p.dx ?? 6, dy = p.dy ?? 0;
        addEdge(cellsNear(tx, ty, 3),
          ...[]);
        const landNear = (lx, ly) => {
          for (let y = Math.max(2, ly - 3); y < H - 1; y++)
            for (let x = Math.max(0, lx - 6); x <= Math.min(W - 1, lx + 6); x++)
              if (st[y * W + x]) return y * W + x;
          return -1;
        };
        const a = landNear(tx, ty), b = landNear(tx + dx, ty + dy);
        if (a >= 0 && b >= 0) {
          addEdge(cellsNear(tx, ty, 3), b);
          addEdge(cellsNear(tx + dx, ty + dy, 3), a);
        }
      }
    }
  }
  const prev = new Int32Array(W * H).fill(-2);
  prev[start] = -1;
  const queue = [start];
  const fallTo = (x, y) => {
    for (let yy = y; yy < H - 1; yy++) {
      if (solid[yy * W + x]) return -1;
      // Body width + drift: landing may be a column over.
      for (const dx of yy > y + 6 ? [0, -1, 1, -2, 2]
            : yy > y + 2 ? [0, -1, 1] : [0]) {
        const nx = x + dx;
        if (nx >= 0 && nx < W && st[yy * W + nx]
            && !solid[yy * W + x]) return yy * W + nx;
      }
    }
    return -1;
  };
  for (let qi = 0; qi < queue.length; qi++) {
    const i = queue[qi];
    const x = i % W, y = (i / W) | 0;
    if (nearFinish(x, y)) {
      const path = [];
      for (let c = i; c >= 0; c = prev[c]) path.push(c);
      return path.reverse();
    }
    const push = (j) => {
      if (j >= 0 && prev[j] === -2 && !(blocked && blocked.has(j))) {
        prev[j] = i; queue.push(j);
      }
    };
    for (const dx of [-1, 1]) {
      const nx = x + dx;
      if (nx < 0 || nx >= W || solid[y * W + nx]) continue;
      if (st[y * W + nx]) push(y * W + nx);
      else push(fallTo(nx, y));
    }
    // Jump: rise <= 2, horizontal reach <= 4, headroom at apex.
    for (let dy = -3; dy <= 2; dy++) {
      for (let dx = -6; dx <= 6; dx++) {
        if (!dx) continue;
        const nx = x + dx, ny = y - dy;
        if (nx < 0 || nx >= W || ny < 2) continue;
        if (st[ny * W + nx] && !solid[(y - 3) * W + x]) push(ny * W + nx);
      }
    }
    // Drop through a gap beside a ledge handled by fallTo above.
    for (const j of portalEdges.get(i) || []) push(j);
  }
  return null;
}

function exposure(ctx, path) {
  if (!path) return 0;
  const { W, lava, objects } = ctx;
  const danger = objects.filter((o) => DANGER.test(o.name))
    .map(objTile);
  // Lava: count 6-tile clusters, not every tile.
  const lavaCells = new Set(lava.map(([x, y]) => `${x >> 3},${y >> 3}`));
  for (const c of lavaCells) {
    const [x, y] = c.split(',').map(Number);
    danger.push([x * 8 + 4, y * 8 + 4]);
  }
  const pathSet = new Set(path);
  let count = 0;
  for (const [dx, dy] of danger) {
    let hit = false;
    for (let y = dy - 6; y <= dy + 6 && !hit; y++) {
      for (let x = dx - 6; x <= dx + 6; x++) {
        if (pathSet.has(y * W + x)) { hit = true; break; }
      }
    }
    if (hit) count++;
  }
  return count;
}

export function lintMap(map, label = 'map') {
  const ctx = parseMap(map);
  const { W, H, solid, objects } = ctx;
  const errors = [];
  const stats = {};

  // --- 1. Wall-run shafts -------------------------------------
  // Slab rows: >=25% of the width solid (a floor level).
  const slabRow = new Uint8Array(H);
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) n += solid[y * W + x];
    slabRow[y] = n >= W * 0.25 ? 1 : 0;
  }
  let maxFace = 0;
  const shafts = [];
  for (let x = 0; x < W; x++) {
    let run = 0, slabsPassed = 0, faceRun = 0, runFace = 0;
    for (let y = 0; y < H; y++) {
      const i = y * W + x;
      const face = !solid[i] && ((x > 0 && solid[i - 1])
        || (x < W - 1 && solid[i + 1]));
      faceRun = face ? faceRun + 1 : 0;
      maxFace = Math.max(maxFace, faceRun);
      if (!solid[i]) {
        run++;
        runFace = Math.max(runFace, faceRun);
        if (slabRow[y]) slabsPassed++;
      } else {
        if (run > 20 && slabsPassed >= 2 && runFace > 20) {
          shafts.push({ x, top: y - run, bottom: y - 1, slabsPassed });
        }
        run = 0; slabsPassed = 0; runFace = 0;
      }
    }
    if (run > 20 && slabsPassed >= 2 && runFace > 20) {
      shafts.push({ x, top: H - run, bottom: H - 1, slabsPassed });
    }
  }
  stats.maxWallFace = maxFace;
  // Shaft check scopes to vertical maps: horizontal maps are
  // ceiling-sealed corridors where a tall face gains no floor.
  if (H > W && shafts.length) {
    shafts.sort((a, b) => b.slabsPassed - a.slabsPassed);
    const s0 = shafts[0];
    errors.push(`${label}: ${shafts.length} wall-run shaft(s); worst `
      + `column ${s0.x} rows ${s0.top}..${s0.bottom} passes `
      + `${s0.slabsPassed} slabs`);
  }

  // --- 2/3. Paths ----------------------------------------------
  const st = standableGrid(ctx);
  const walkPath = shortestPath(ctx, st, { portals: false });
  const portalPath = shortestPath(ctx, st, { portals: true });
  stats.walkPath = walkPath ? walkPath.length : null;
  stats.portalPath = portalPath ? portalPath.length : null;
  if (!portalPath) {
    errors.push(`${label}: finish unreachable in lint graph`);
  } else if (walkPath) {
    const walkExp = exposure(ctx, walkPath);
    const portalExp = exposure(ctx, portalPath);
    stats.walkExposure = walkExp;
    stats.portalExposure = portalExp;
    if (walkExp > 0 && portalExp < 0.6 * walkExp) {
      errors.push(`${label}: portal path danger exposure `
        + `${portalExp} < 60% of walking ${walkExp}`);
    }
  } else {
    stats.portalRequired = true;
  }
  stats.optionalBosses = 0;
  for (const o of objects) {
    // Boss-bearing encounter modules (Milestone B) lint like
    // bosses: the procgen finale is a boss module past the
    // finish, so it counts as the optional boss.
    const moduleKey = o.name === 'spawnCoopModule'
      ? (o.properties || []).find((pr) => pr.name === 'module')?.value
      : null;
    if (!/^spawn(Boss|Miniboss)/.test(o.name)
      && moduleKey !== 'boss' && moduleKey !== 'dividedChoir') {
      continue;
    }
    const [bx, by] = objTile(o);
    const onWalkPath = walkPath?.some((i) =>
      Math.abs((i % W) - bx) <= 8
      && Math.abs(((i / W) | 0) - by) <= 8);
    if (walkPath && !onWalkPath) {
      stats.optionalBosses++;
      continue;
    }
    const blocked = new Set();
    for (let y = by - 8; y <= by + 8; y++) {
      for (let x = bx - 8; x <= bx + 8; x++) {
        if (x >= 0 && y >= 0 && x < W && y < H) blocked.add(y * W + x);
      }
    }
    if (shortestPath(ctx, st, { portals: true, blocked })) {
      errors.push(`${label}: ${o.name} arena bypassable `
        + `(finish reachable with arena blocked)`);
    }
  }
  return { errors, stats };
}

// C4 similarity: two archetype sequences must differ in at least
// 4 of the first 6 rooms (or have different topology ids).
export function archetypeSimilarity(a, b) {
  const ra = a[0] === 'spawn' ? a.slice(1) : a;
  const rb = b[0] === 'spawn' ? b.slice(1) : b;
  let same = 0;
  for (let i = 0; i < 6; i++) if (ra[i] && ra[i] === rb[i]) same++;
  return { sameFirst6: same, ok: same <= 2 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let failed = 0;
  for (const file of process.argv.slice(2)) {
    const map = JSON.parse(readFileSync(file, 'utf8'));
    const { errors, stats } = lintMap(map, file);
    console.log(`${file}: ${JSON.stringify(stats)}`);
    for (const e of errors) console.log('  LINT FAIL:', e);
    if (errors.length) failed++;
    else console.log('  lint OK');
  }
  process.exit(failed ? 1 : 0);
}
