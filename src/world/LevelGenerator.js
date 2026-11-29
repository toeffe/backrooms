import { SeededRandom } from '../core/Random.js';
import { mixLevelSeed, pickChunkExit, zoneAt } from './Levels.js';
import { FURNITURE_CAP, decayName, propSize } from './propCatalog.js';
import { applyLandmarks } from './Landmarks.js';
import {
  applyUtilityHeights,
  placeLayoutRooms,
  stampColumns,
  stampPitPockets,
  stampPipes,
  stampTrench,
} from './layouts.js';

// The Backrooms are generated on an infinite grid of "cells". Each cell is
// CELL_SIZE units wide/deep. A cell is either a room-interior, a wall, a
// doorway, or a corridor segment. We generate chunks of cells lazily as the
// player approaches them, using a seeded hash per-cell so the layout is
// stable (revisited areas look the same).

export const CELL_SIZE = 5; // meters per grid cell — larger rooms, less cramped
export const CHUNK_CELLS = 14; // cells per chunk edge (~70m per chunk)
export const CEILING_H = 2.75; // classic Level 0 — uniform
export const WALL = 1;
export const FLOOR = 0;
export const DOOR = 2;

function hashCell(seed, cx, cy) {
  // deterministic per-cell hash independent of generation order
  let h = seed ^ (cx * 374761393) ^ (cy * 668265263);
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/** Door row on the shared vertical edge between (leftCx, cy) and (leftCx+1, cy). */
function ewDoorY(seed, leftCx, cy, size) {
  return 2 + Math.floor(hashCell(seed ^ 0xa5a51e, leftCx, cy) * (size - 4));
}

/** Door column on the shared horizontal edge between (cx, topCy) and (cx, topCy+1). */
function nsDoorX(seed, cx, topCy, size) {
  return 2 + Math.floor(hashCell(seed ^ 0x5a5a0d, cx, topCy) * (size - 4));
}

function carveFloor(cells, ceilingHeight, idx, size, x, y) {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  cells[idx(x, y)] = FLOOR;
  ceilingHeight[idx(x, y)] = CEILING_H;
}

function carveL(cells, ceilingHeight, idx, size, x0, y0, x1, y1, wide) {
  let x = x0, y = y0;
  while (x !== x1) {
    carveFloor(cells, ceilingHeight, idx, size, x, y);
    if (wide) carveFloor(cells, ceilingHeight, idx, size, x, y + 1);
    x += x < x1 ? 1 : -1;
  }
  while (y !== y1) {
    carveFloor(cells, ceilingHeight, idx, size, x, y);
    if (wide) carveFloor(cells, ceilingHeight, idx, size, x + 1, y);
    y += y < y1 ? 1 : -1;
  }
  carveFloor(cells, ceilingHeight, idx, size, x1, y1);
}

function nearestFloor(cells, idx, size, sx, sy) {
  let best = null;
  let bestD = Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (cells[idx(x, y)] !== FLOOR) continue;
      const d = Math.abs(x - sx) + Math.abs(y - sy);
      if (d === 0) continue;
      if (d < bestD) {
        bestD = d;
        best = { x, y };
      }
    }
  }
  return best;
}

function connectFloorComponents(cells, ceilingHeight, idx, size, wide = true) {
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const components = () => {
    const seen = new Uint8Array(size * size);
    const comps = [];
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] !== FLOOR || seen[i]) continue;
      const list = [];
      const st = [i];
      seen[i] = 1;
      while (st.length) {
        const p = st.pop();
        list.push(p);
        const x = p % size;
        const y = (p / size) | 0;
        for (const [dx, dy] of dirs) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          const ni = ny * size + nx;
          if (cells[ni] === FLOOR && !seen[ni]) {
            seen[ni] = 1;
            st.push(ni);
          }
        }
      }
      comps.push(list);
    }
    comps.sort((a, b) => b.length - a.length);
    return comps;
  };

  for (let guard = 0; guard < 24; guard++) {
    const comps = components();
    if (comps.length <= 1) return;
    const a = comps[0][0];
    const b = comps[1][0];
    carveL(
      cells, ceilingHeight, idx, size,
      a % size, (a / size) | 0,
      b % size, (b / size) | 0,
      wide
    );
  }
}

function vendingOnWall(room, edge) {
  let fx, fy, rot;
  if (edge === 0) { fx = room.x + 0.4; fy = room.y + room.d * 0.5; rot = Math.PI / 2; }
  else if (edge === 1) { fx = room.x + room.w - 0.4; fy = room.y + room.d * 0.5; rot = -Math.PI / 2; }
  else if (edge === 2) { fx = room.x + room.w * 0.5; fy = room.y + 0.4; rot = 0; }
  else { fx = room.x + room.w * 0.5; fy = room.y + room.d - 0.4; rot = Math.PI; }
  return { x: fx, y: fy, type: 'vending', rot };
}

function applyZoneFringe(cells, ceilingHeight, idx, size, zone, cx, cy, seed, levelId) {
  const fringe = new Float32Array(size * size);
  const fringeZone = new Array(size * size).fill('');
  const amount = 0.35;
  const sample = (ncx, ncy) => {
    const nz = zoneAt(seed, ncx, ncy, levelId);
    if (!nz || nz.id === zone.id) return null;
    const mid = (nz.ceiling.min + nz.ceiling.max) * 0.5;
    return { id: nz.id, mid };
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (cells[idx(x, y)] !== FLOOR) continue;
      const edgeX = x === 0 ? -1 : (x === size - 1 ? 1 : 0);
      const edgeY = y === 0 ? -1 : (y === size - 1 ? 1 : 0);
      if (!edgeX && !edgeY) continue;
      const hits = [];
      if (edgeX) {
        const hit = sample(cx + edgeX, cy);
        if (hit) hits.push(hit);
      }
      if (edgeY) {
        const hit = sample(cx, cy + edgeY);
        if (hit) hits.push(hit);
      }
      if (!hits.length) continue;
      const i = idx(x, y);
      const cur = ceilingHeight[i];
      let mid = 0;
      let pick = hits[0];
      let best = -1;
      for (const hit of hits) {
        mid += hit.mid;
        const d = Math.abs(hit.mid - cur);
        if (d >= best) {
          best = d;
          pick = hit;
        }
      }
      mid /= hits.length;
      ceilingHeight[i] = cur + (mid - cur) * amount;
      fringe[i] = amount;
      fringeZone[i] = pick.id;
    }
  }
  return { fringe, fringeZone };
}

function applyZoneCeiling(cells, ceilingHeight, idx, size, zone, rng) {
  const min = zone.ceiling.min;
  const max = zone.ceiling.max;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (cells[idx(x, y)] !== FLOOR) continue;
      ceilingHeight[idx(x, y)] = min === max ? min : min + (max - min) * rng.next();
    }
  }
}

function stampPuddles(cells, idx, size, rng, n) {
  const puddles = [];
  const used = new Set();
  let tries = 0;
  while (puddles.length < n && tries < n * 16) {
    tries++;
    const x = rng.int(1, size - 2);
    const y = rng.int(1, size - 2);
    const key = `${x},${y}`;
    if (used.has(key) || cells[idx(x, y)] !== FLOOR) continue;
    used.add(key);
    puddles.push({ x, y, s: rng.range(0.5, 0.92) });
  }
  return puddles;
}

function stampMold(cells, idx, size, rng) {
  const mold = [];
  const dirs = [
    { dx: 0, dy: -1, nx: 0, nz: -1 },
    { dx: 0, dy: 1, nx: 0, nz: 1 },
    { dx: -1, dy: 0, nx: -1, nz: 0 },
    { dx: 1, dy: 0, nx: 1, nz: 0 },
  ];
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      if (cells[idx(x, y)] !== FLOOR) continue;
      if (!rng.chance(0.22)) continue;
      const walls = dirs.filter((d) => {
        const nx = x + d.dx;
        const ny = y + d.dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) return true;
        return cells[idx(nx, ny)] === WALL;
      });
      if (!walls.length) continue;
      const w = rng.pick(walls);
      mold.push({
        x, y,
        nx: w.nx, nz: w.nz,
        w: rng.range(0.45, 1.2),
        h: rng.range(0.32, 0.9),
        yOff: rng.range(0.06, 0.38),
      });
    }
  }
  return mold;
}

function stampDeadPlants(cells, furniture, idx, size, rng, n) {
  let placed = 0;
  let tries = 0;
  while (placed < n && tries < 50) {
    tries++;
    const x = rng.int(2, size - 3);
    const y = rng.int(2, size - 3);
    if (cells[idx(x, y)] !== FLOOR) continue;
    furniture.push({
      x: x + 0.45 + rng.range(0, 0.1),
      y: y + 0.45 + rng.range(0, 0.1),
      type: 'plantDead',
      rot: rng.range(0, Math.PI * 2),
    });
    placed++;
  }
}

function opensTwoByTwo(cells, idx, size, x, y) {
  const FLOOR_ID = FLOOR;
  for (const [ox, oy] of [[-1, -1], [-1, 0], [0, -1], [0, 0]]) {
    const x0 = x + ox;
    const y0 = y + oy;
    if (x0 < 0 || y0 < 0 || x0 >= size - 1 || y0 >= size - 1) continue;
    let n = 1;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        if (x0 + dx === x && y0 + dy === y) continue;
        if (cells[idx(x0 + dx, y0 + dy)] === FLOOR_ID) n++;
      }
    }
    if (n === 4) return true;
  }
  return false;
}

function carveOneWideMaze(cells, ceilingHeight, idx, size, rng) {
  let x = rng.int(2, size - 3);
  let y = rng.int(2, size - 3);
  carveFloor(cells, ceilingHeight, idx, size, x, y);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let i = 0; i < 140; i++) {
    const [dx, dy] = rng.pick(dirs);
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 1 || ny < 1 || nx > size - 2 || ny > size - 2) continue;
    if (opensTwoByTwo(cells, idx, size, nx, ny)) continue;
    carveFloor(cells, ceilingHeight, idx, size, nx, ny);
    x = nx;
    y = ny;
  }
  for (let j = 0; j < 10; j++) {
    const sx = rng.int(1, size - 2);
    const sy = rng.int(1, size - 2);
    if (cells[idx(sx, sy)] !== FLOOR) continue;
    const [dx, dy] = rng.pick(dirs);
    const nx = sx + dx;
    const ny = sy + dy;
    if (nx < 1 || ny < 1 || nx > size - 2 || ny > size - 2) continue;
    if (opensTwoByTwo(cells, idx, size, nx, ny)) continue;
    carveFloor(cells, ceilingHeight, idx, size, nx, ny);
  }
}

const EXIT_DIRS = [
  { yaw: 0, dx: 0, dy: 1 },
  { yaw: Math.PI, dx: 0, dy: -1 },
  { yaw: Math.PI / 2, dx: 1, dy: 0 },
  { yaw: -Math.PI / 2, dx: -1, dy: 0 },
];

function placeExitCell(cells, idx, size, columns, pockets, trenches, rng) {
  const blocked = new Set();
  for (const c of columns) blocked.add(`${c.x},${c.y}`);
  for (const p of pockets) blocked.add(`${p.x},${p.y}`);
  for (const t of trenches) blocked.add(`${t.x},${t.y}`);
  const mid = size / 2;
  const candidates = [];
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      if (cells[idx(x, y)] !== FLOOR) continue;
      if (blocked.has(`${x},${y}`)) continue;
      for (const dir of EXIT_DIRS) {
        const ax = x + dir.dx;
        const ay = y + dir.dy;
        const bx = x - dir.dx;
        const by = y - dir.dy;
        if (ax < 0 || ay < 0 || ax >= size || ay >= size) continue;
        if (bx < 0 || by < 0 || bx >= size || by >= size) continue;
        if (cells[idx(ax, ay)] === FLOOR) continue;
        if (cells[idx(bx, by)] !== FLOOR) continue;
        candidates.push({
          x, y, yaw: dir.yaw,
          d: Math.abs(x - mid) + Math.abs(y - mid),
        });
        break;
      }
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.d - b.d);
  const pool = candidates.slice(0, Math.min(8, candidates.length));
  return rng.pick(pool);
}

function stampScatteredProps(cells, idx, size, furniture, exits, columns, pockets, trenches, rooms, zone, rng) {
  const blocked = new Set();
  for (const c of columns) blocked.add(`${c.x},${c.y}`);
  for (const p of pockets) blocked.add(`${p.x},${p.y}`);
  for (const t of trenches) blocked.add(`${t.x},${t.y}`);
  for (const e of exits) blocked.add(`${e.lx},${e.ly}`);
  for (const f of furniture) blocked.add(`${Math.floor(f.x)},${Math.floor(f.y)}`);
  const colAt = new Set(columns.map((c) => `${c.x},${c.y}`));

  const weightedPick = (pool) => {
    if (!pool.length) return null;
    let sum = 0;
    for (const p of pool) sum += Math.max(0, p.weight || 0);
    if (sum <= 0) return pool[0].id;
    let t = rng.range(0, sum);
    for (const p of pool) {
      t -= Math.max(0, p.weight || 0);
      if (t <= 0) return p.id;
    }
    return pool[pool.length - 1].id;
  };
  const propRadius = (type) => (propSize(type) === 'wide' ? 1.05 : 0.62);
  const isFloorCell = (x, y) => x >= 0 && y >= 0 && x < size && y < size && cells[idx(x, y)] === FLOOR;
  const faceAt = (x, y) => {
    const faces = [];
    const consider = (dx, dy, rot) => {
      const nx = x + dx;
      const ny = y + dy;
      const solid = !isFloorCell(nx, ny) || colAt.has(`${nx},${ny}`);
      if (solid) faces.push({ dx, dy, rot });
    };
    consider(-1, 0, Math.PI / 2);
    consider(1, 0, -Math.PI / 2);
    consider(0, -1, Math.PI);
    consider(0, 1, 0);
    return faces;
  };

  const layoutProfile = () => {
    const clutter = [
      { id: 'cardboardBoxClosed', weight: 1.1 },
      { id: 'cardboardBoxOpen', weight: 1.1 },
      { id: 'trashcan', weight: 0.9 },
      { id: 'plantSmall1', weight: 1.0 },
      { id: 'plantSmall2', weight: 1.0 },
      { id: 'radio', weight: 0.55 },
      { id: 'speaker', weight: 0.5 },
      { id: 'lampSquareTable', weight: 0.4 },
    ];
    const seating = [
      { id: 'chair', weight: 1.0 },
      { id: 'chairCushion', weight: 1.0 },
      { id: 'chairRounded', weight: 0.75 },
      { id: 'stoolBar', weight: 0.65 },
      { id: 'bench', weight: 0.55 },
    ];
    const centerPool = [
      { id: 'table', weight: 1.0 },
      { id: 'tableRound', weight: 0.65 },
      { id: 'tableCoffee', weight: 0.85 },
      { id: 'desk', weight: 0.55 },
    ];
    if (zone.layout === 'utility') {
      return {
        budget: 8,
        clusterBudget: 1,
        minPoisson: 1.7,
        centerPool: [{ id: 'kitchenCabinet', weight: 0.7 }, { id: 'washer', weight: 0.55 }],
        wallPool: [...seating, { id: 'valve', weight: 0.7 }, { id: 'kitchenFridgeSmall', weight: 0.45 }],
        scatterPool: [...clutter, { id: 'valve', weight: 0.35 }],
        clusters: [{ anchor: 'kitchenCabinet', around: ['stoolBar', 'cardboardBoxClosed'] }],
      };
    }
    if (zone.layout === 'onewide' || zone.layout === 'tight' || zone.layout === 'pits') {
      return {
        budget: zone.layout === 'onewide' ? 5 : 7,
        clusterBudget: 1,
        minPoisson: 1.9,
        centerPool: [{ id: 'tableCoffee', weight: 0.8 }, { id: 'sideTable', weight: 0.7 }],
        wallPool: [...seating, ...clutter],
        scatterPool: [...clutter, ...seating],
        clusters: [{ anchor: 'tableCoffee', around: ['chair', 'chairCushion'] }],
      };
    }
    if (zone.layout === 'manila' || zone.layout === 'pillars' || zone.layout === 'open') {
      return {
        budget: zone.layout === 'open' ? 10 : 9,
        clusterBudget: 2,
        minPoisson: 2.0,
        centerPool,
        wallPool: [...seating, { id: 'bookcaseOpen', weight: 0.6 }, { id: 'bookcaseClosed', weight: 0.4 }, { id: 'coatRackStanding', weight: 0.35 }],
        scatterPool: [...clutter, { id: 'plant', weight: 0.7 }, { id: 'lampRoundFloor', weight: 0.35 }],
        clusters: [
          { anchor: 'table', around: ['chair', 'chair', 'chairCushion'] },
          { anchor: 'tableRound', around: ['chairRounded', 'chair'] },
        ],
      };
    }
    return {
      budget: 8,
      clusterBudget: 1,
      minPoisson: 1.8,
      centerPool,
      wallPool: [...seating, ...clutter],
      scatterPool: clutter,
      clusters: [{ anchor: 'tableCoffee', around: ['chair'] }],
    };
  };

  const profile = layoutProfile();
  const walkway = new Set();
  for (const e of exits) {
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) walkway.add(`${e.lx + ox},${e.ly + oy}`);
    }
  }

  const centerCandidates = [];
  for (const room of rooms) {
    if (room.w * room.d < 16) continue;
    const cx = Math.floor(room.x + room.w / 2);
    const cy = Math.floor(room.y + room.d / 2);
    if (!isFloorCell(cx, cy)) continue;
    if (blocked.has(`${cx},${cy}`) || walkway.has(`${cx},${cy}`)) continue;
    centerCandidates.push({ x: cx, y: cy, face: null, zoneTag: 'center' });
  }

  const wallCandidates = [];
  const openCandidates = [];
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const key = `${x},${y}`;
      if (!isFloorCell(x, y)) continue;
      if (blocked.has(key) || walkway.has(key)) continue;
      const faces = faceAt(x, y);
      if (faces.length) wallCandidates.push({ x, y, face: faces[0], zoneTag: 'wall' });
      else openCandidates.push({ x, y, face: null, zoneTag: 'open' });
    }
  }

  const accepted = [];
  const occupied = [];
  const debug = { layout: zone.layout, accepted: [], rejected: [] };
  const collides = (x, y, type) => {
    const r = propRadius(type);
    for (const occ of occupied) {
      if (Math.hypot(occ.x - x, occ.y - y) < occ.r + r) return true;
    }
    return false;
  };
  const placeAt = (spot, type, rot = null, push = 0.34) => {
    const face = spot.face;
    const px = spot.x + 0.5 + (face ? face.dx * push : 0);
    const py = spot.y + 0.5 + (face ? face.dy * push : 0);
    if (collides(px, py, type)) {
      debug.rejected.push({ x: px, y: py, reason: 'overlap' });
      return false;
    }
    const finalType = zone.decay ? decayName(type) : type;
    const yaw = rot != null ? rot : (face ? face.rot : rng.range(0, Math.PI * 2));
    furniture.push({ x: px, y: py, type: finalType, rot: yaw });
    occupied.push({ x: px, y: py, r: propRadius(type) });
    accepted.push({ x: spot.x, y: spot.y });
    blocked.add(`${spot.x},${spot.y}`);
    debug.accepted.push({ x: px, y: py, type: finalType, zoneTag: spot.zoneTag });
    return true;
  };
  const shuffled = (list) => {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  };

  // Cluster-first: coherent anchor and secondary objects.
  let clusterCount = 0;
  for (const center of shuffled(centerCandidates)) {
    if (clusterCount >= profile.clusterBudget) break;
    if (furniture.length >= FURNITURE_CAP || furniture.length >= profile.budget) break;
    const tpl = rng.pick(profile.clusters);
    if (!tpl) continue;
    if (!placeAt(center, tpl.anchor, 0, 0)) continue;
    clusterCount++;
    const base = rng.range(0, Math.PI * 2);
    const around = tpl.around || [];
    for (let i = 0; i < around.length; i++) {
      if (furniture.length >= FURNITURE_CAP || furniture.length >= profile.budget) break;
      const a = base + (i / Math.max(1, around.length)) * Math.PI * 2;
      const tx = Math.round(center.x + Math.sin(a) * 1.1);
      const ty = Math.round(center.y + Math.cos(a) * 1.1);
      if (!isFloorCell(tx, ty)) continue;
      if (blocked.has(`${tx},${ty}`) || walkway.has(`${tx},${ty}`)) continue;
      const faces = faceAt(tx, ty);
      const s = { x: tx, y: ty, face: faces[0] || null, zoneTag: 'cluster' };
      placeAt(s, around[i], s.face ? s.face.rot : base + Math.PI);
    }
  }

  // Wall-biased placement for furniture that should align to walls.
  for (const spot of shuffled(wallCandidates)) {
    if (furniture.length >= FURNITURE_CAP || furniture.length >= profile.budget) break;
    const type = weightedPick(profile.wallPool);
    if (!type) continue;
    if (propSize(type) === 'wide' && zone.layout !== 'open' && zone.layout !== 'manila' && zone.layout !== 'pillars') continue;
    placeAt(spot, type, spot.face ? spot.face.rot : null, 0.36);
  }

  // Poisson-like scatter for organic clutter in open spaces.
  for (const spot of shuffled(openCandidates)) {
    if (furniture.length >= FURNITURE_CAP || furniture.length >= profile.budget) break;
    if (accepted.some((p) => Math.hypot(p.x - spot.x, p.y - spot.y) < profile.minPoisson)) continue;
    const type = weightedPick(profile.scatterPool);
    if (!type || propSize(type) === 'wide') continue;
    placeAt(spot, type, rng.range(0, Math.PI * 2), 0.12);
  }
  return debug;
}

function pickExitYaw(cells, idx, size, x, y) {
  const opts = [
    { yaw: 0, dx: 0, dy: 1 },
    { yaw: Math.PI, dx: 0, dy: -1 },
    { yaw: Math.PI / 2, dx: 1, dy: 0 },
    { yaw: -Math.PI / 2, dx: -1, dy: 0 },
  ];
  let best = opts[0];
  let bestScore = -1;
  for (const o of opts) {
    const bx = x - o.dx;
    const by = y - o.dy;
    const fx = x + o.dx;
    const fy = y + o.dy;
    const behindOk = bx >= 0 && by >= 0 && bx < size && by < size && cells[idx(bx, by)] === FLOOR;
    const aheadFloor = fx >= 0 && fy >= 0 && fx < size && fy < size && cells[idx(fx, fy)] === FLOOR;
    if (!behindOk) continue;
    const score = 2 + (aheadFloor ? 0 : 1);
    if (score > bestScore) {
      bestScore = score;
      best = o;
    }
  }
  return best.yaw;
}

export class LevelGenerator {
  constructor(seed = 1337, levelId = 0) {
    this.worldSeed = seed >>> 0;
    this.chunks = new Map(); // "cx,cy" -> chunk data
    this.overrides = new Map(); // "gx,gy" -> cell value
    this.layout = null;
    this.setLevel(levelId, false);
  }

  setLevel(levelId, clear = true) {
    this.levelId = Number.isFinite(levelId) ? levelId : 0;
    this.seed = mixLevelSeed(this.worldSeed, this.levelId);
    if (clear) {
      this.chunks.clear();
      this.overrides.clear();
    }
  }

  chunkKey(cx, cy) { return `${cx},${cy}`; }

  worldToChunk(wx, wz) {
    const gx = Math.floor(wx / CELL_SIZE);
    const gy = Math.floor(wz / CELL_SIZE);
    return {
      cx: Math.floor(gx / CHUNK_CELLS),
      cy: Math.floor(gy / CHUNK_CELLS),
      gx, gy
    };
  }

  // Generates (or returns cached) chunk: a grid of cell types plus room
  // metadata (ceiling height variation, furniture spawn points, etc).
  getChunk(cx, cy) {
    const key = this.chunkKey(cx, cy);
    if (this.chunks.has(key)) return this.chunks.get(key);

    const rng = new SeededRandom((this.seed ^ (cx * 92821) ^ (cy * 68917)) >>> 0);
    const zone = zoneAt(this.seed, cx, cy, this.levelId);
    const tight = zone.layout === 'tight';
    const manila = zone.layout === 'manila';
    const pillars = zone.layout === 'pillars';
    const onewide = zone.layout === 'onewide';
    const pits = zone.layout === 'pits';
    const utility = zone.layout === 'utility';
    const hall = manila || pillars;
    const size = CHUNK_CELLS;
    const cells = new Uint8Array(size * size).fill(WALL);
    const ceilingHeight = new Float32Array(size * size).fill(CEILING_H);
    const furniture = [];
    const lights = [];
    let placedHero = false;

    const idx = (x, y) => y * size + x;

    const rooms = placeLayoutRooms(zone.layout, rng, size, zone.ceiling.max);

    // Chunk (0,0) — reliable open starting room
    if (cx === 0 && cy === 0) {
      const sx = Math.floor(size / 2) - 3;
      const sy = Math.floor(size / 2) - 3;
      rooms.unshift({ x: sx, y: sy, w: 6, d: 6, h: CEILING_H });
    }

    for (const room of rooms) {
      for (let y = room.y; y < room.y + room.d; y++) {
        for (let x = room.x; x < room.x + room.w; x++) {
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          cells[idx(x, y)] = FLOOR;
          ceilingHeight[idx(x, y)] = CEILING_H;
        }
      }

      // Occasional internal wall pillar / partial divider for visual interest
      // and to break long sightlines (classic liminal anxiety).
      // Skip for the forced spawn room in chunk 0,0 so the start is open.
      const isSpawnRoom = (cx === 0 && cy === 0 && room.w === 6 && room.d === 6 &&
        room.x === Math.floor(size / 2) - 3 && room.y === Math.floor(size / 2) - 3);
      if (!hall && !onewide && !pits && !utility && !isSpawnRoom && room.w >= 5 && room.d >= 5 && rng.chance(0.3)) {
        const px = room.x + 1 + rng.int(0, Math.max(0, room.w - 3));
        const py = room.y + 1 + rng.int(0, Math.max(0, room.d - 3));
        const pw = rng.int(1, 2);
        const pd = rng.int(1, 2);
        for (let yy = py; yy < py + pd && yy < room.y + room.d - 1; yy++) {
          for (let xx = px; xx < px + pw && xx < room.x + room.w - 1; xx++) {
            cells[idx(xx, yy)] = WALL;
          }
        }
      }

      const area = room.w * room.d;
      if (isSpawnRoom) {
        if (this.levelId === 0) {
          furniture.push({
            x: room.x + room.w * 0.5,
            y: room.y + 0.32,
            type: 'chair',
            rot: 0,
            facingWall: true,
          });
        }
        continue;
      }

      // Almost empty — original Level 0 has no furniture. Rare dead vending as a landmark.
      if (hall || onewide || pits || utility) continue;
      if (!placedHero && (area >= 24 && rng.chance(0.045))) {
        placedHero = true;
        furniture.push(vendingOnWall(room, rng.int(0, 3)));
      }
    }

    // Connect rooms with corridors
    for (let i = 1; i < rooms.length; i++) {
      const a = rooms[i - 1];
      const b = rooms[i];
      carveL(
        cells, ceilingHeight, idx, size,
        Math.floor(a.x + a.w / 2), Math.floor(a.y + a.d / 2),
        Math.floor(b.x + b.w / 2), Math.floor(b.y + b.d / 2),
        rng.chance(onewide ? 0 : tight ? 0.08 : 0.3)
      );
    }

    if (onewide) carveOneWideMaze(cells, ceilingHeight, idx, size, rng);

    const interiors = [];
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        if (cells[idx(x, y)] === FLOOR) interiors.push({ x, y });
      }
    }

    // Shared-edge doors: both chunks hash the SAME boundary so they meet.
    const doors = [
      { dir: 'E', x: size - 1, y: ewDoorY(this.seed, cx, cy, size) },
      { dir: 'W', x: 0, y: ewDoorY(this.seed, cx - 1, cy, size) },
      { dir: 'S', x: nsDoorX(this.seed, cx, cy, size), y: size - 1 },
      { dir: 'N', x: nsDoorX(this.seed, cx, cy - 1, size), y: 0 },
    ];
    for (const d of doors) {
      if (onewide) {
        carveFloor(cells, ceilingHeight, idx, size, d.x, d.y);
        if (d.dir === 'E') carveFloor(cells, ceilingHeight, idx, size, size - 2, d.y);
        else if (d.dir === 'W') carveFloor(cells, ceilingHeight, idx, size, 1, d.y);
        else if (d.dir === 'S') carveFloor(cells, ceilingHeight, idx, size, d.x, size - 2);
        else carveFloor(cells, ceilingHeight, idx, size, d.x, 1);
      } else if (d.dir === 'E' || d.dir === 'W') {
        const x0 = d.dir === 'E' ? size - 3 : 0;
        const x1 = d.dir === 'E' ? size : 3;
        for (let x = x0; x < x1; x++) {
          carveFloor(cells, ceilingHeight, idx, size, x, d.y);
          carveFloor(cells, ceilingHeight, idx, size, x, d.y + 1);
        }
      } else {
        const y0 = d.dir === 'S' ? size - 3 : 0;
        const y1 = d.dir === 'S' ? size : 3;
        for (let y = y0; y < y1; y++) {
          carveFloor(cells, ceilingHeight, idx, size, d.x, y);
          carveFloor(cells, ceilingHeight, idx, size, d.x + 1, y);
        }
      }
      const innerX = d.dir === 'E' ? size - 3 : d.dir === 'W' ? 2 : d.x;
      const innerY = d.dir === 'S' ? size - 3 : d.dir === 'N' ? 2 : d.y;
      let target = null;
      let bestD = Infinity;
      for (const p of interiors) {
        const dist = Math.abs(p.x - innerX) + Math.abs(p.y - innerY);
        if (dist < bestD) { bestD = dist; target = p; }
      }
      if (target) {
        carveL(cells, ceilingHeight, idx, size, innerX, innerY, target.x, target.y, !onewide);
      }
    }

    connectFloorComponents(cells, ceilingHeight, idx, size, !onewide);

    // Extra irregular alcoves and dead-end pockets for unsettling asymmetry
    const alcoveN = hall ? 0 : onewide ? rng.int(5, 9) : tight ? rng.int(1, 3) : rng.int(2, 5);
    for (let i = 0; i < alcoveN; i++) {
      const x = rng.int(1, size - 2);
      const y = rng.int(1, size - 2);
      if (cells[idx(x, y)] === FLOOR) {
        const dx = rng.pick([-1, 1, 0, 0]);
        const dy = dx === 0 ? rng.pick([-1, 1]) : 0;
        const nx = x + dx, ny = y + dy;
        if (nx > 0 && ny > 0 && nx < size - 1 && ny < size - 1) {
          if (onewide && opensTwoByTwo(cells, idx, size, nx, ny)) continue;
          cells[idx(nx, ny)] = FLOOR;
          ceilingHeight[idx(nx, ny)] = CEILING_H;
          if (!onewide && rng.chance(0.4)) {
            const nx2 = nx + dx, ny2 = ny + dy;
            if (nx2 > 0 && ny2 > 0 && nx2 < size - 1 && ny2 < size - 1) {
              cells[idx(nx2, ny2)] = FLOOR;
              ceilingHeight[idx(nx2, ny2)] = CEILING_H;
            }
          }
        }
      }
    }

    applyZoneCeiling(cells, ceilingHeight, idx, size, zone, rng);
    if (utility) applyUtilityHeights(cells, ceilingHeight, idx, size, rooms);
    const fringeData = applyZoneFringe(
      cells, ceilingHeight, idx, size, zone, cx, cy, this.seed, this.levelId
    );

    const columns = pillars ? stampColumns(cells, idx, size) : [];
    const pockets = pits ? stampPitPockets(cells, idx, size, rng, rng.int(4, 7)) : [];
    const trenches = utility ? stampTrench(cells, idx, size, rng) : [];
    const pipes = utility ? stampPipes(cells, idx, size, rng) : [];
    if (utility && trenches.length) {
      const t0 = trenches[Math.floor(trenches.length / 2)];
      furniture.push({
        x: t0.x + 0.35,
        y: t0.y + 0.2,
        type: 'valve',
        rot: t0.axis === 'x' ? 0 : Math.PI / 2,
      });
      if (trenches.length > 5) {
        const t1 = trenches[trenches.length - 2];
        furniture.push({
          x: t1.x + 0.2,
          y: t1.y + 0.35,
          type: 'valve',
          rot: rng.range(0, Math.PI),
        });
      }
    }
    if (pits && pockets.length && rng.chance(0.55)) {
      const p = pockets[0];
      furniture.push({
        x: p.x + 0.1,
        y: p.y + 0.8,
        type: 'chair',
        rot: rng.range(0, Math.PI * 2),
      });
    }

    let zoneAlmond = null;
    if (manila) {
      const arx = Math.floor(cx / 2) * 2;
      const ary = Math.floor(cy / 2) * 2;
      if (cx === arx && cy === ary) {
        furniture.push({ x: size / 2, y: size / 2, type: 'table', rot: 0 });
        furniture.push({ x: size / 2, y: size / 2 - 0.42, type: 'chair', rot: 0 });
      }
    }

    const puddles = zone.water
      ? stampPuddles(cells, idx, size, rng, rng.int(onewide ? 8 : 4, onewide ? 14 : 10))
      : [];
    const mold = zone.decay ? stampMold(cells, idx, size, rng) : [];
    if (zone.decay) stampDeadPlants(cells, furniture, idx, size, rng, rng.int(1, 2));

    const exits = [];
    const spec = pickChunkExit(this.seed, this.levelId, cx, cy);
    if (spec) {
      const cell = placeExitCell(cells, idx, size, columns, pockets, trenches, rng);
      if (cell) {
        exits.push({
          lx: cell.x,
          ly: cell.y,
          toLevel: spec.toLevel,
          kind: spec.kind,
          dir: spec.dir,
          yaw: cell.yaw != null ? cell.yaw : pickExitYaw(cells, idx, size, cell.x, cell.y),
        });
      }
    }
    const exitAt = new Set(exits.map((e) => `${e.lx},${e.ly}`));

    // Drop-ceiling fluorescent grid — receding trays like the original photo.
    // Meshes only; realtime lights stay in the shared pool of 8.
    const MAX_LIGHTS = 28;
    const skip = zone.lights.skip ?? 0.12;
    const brokenChance = zone.lights.broken ?? 0.08;
    const flickerChance = zone.lights.flicker ?? 0.14;
    const maxWorking = zone.lights.maxWorking ?? Infinity;
    let spawnDeadKey = null;
    if (cx === 0 && cy === 0 && rooms[0]) {
      const sr = rooms[0];
      spawnDeadKey = `${Math.floor(sr.x + sr.w / 2)},${Math.floor(sr.y + sr.d / 2)}`;
    }
    for (let y = 1; y < size - 1 && lights.length < MAX_LIGHTS; y += 2) {
      for (let x = 1; x < size - 1 && lights.length < MAX_LIGHTS; x += 2) {
        if (cells[idx(x, y)] !== FLOOR) continue;
        if (columns.some((c) => c.x === x && c.y === y)) continue;
        if (pockets.some((p) => p.x === x && p.y === y)) continue;
        if (exitAt.has(`${x},${y}`)) continue;
        if (rng.chance(skip)) continue;
        const key = `${x},${y}`;
        const isSpawnDead = key === spawnDeadKey;
        lights.push({
          x: x + 0.5,
          y: y + 0.5,
          flicker: !isSpawnDead && rng.chance(flickerChance),
          broken: isSpawnDead || rng.chance(brokenChance),
        });
      }
    }
    if (spawnDeadKey && !lights.some((l) => l.broken)) {
      const sr = rooms[0];
      lights.push({
        x: sr.x + sr.w / 2,
        y: sr.y + sr.d / 2,
        flicker: false,
        broken: true,
      });
    }
    if (Number.isFinite(maxWorking)) {
      const working = lights.filter((l) => !l.broken);
      while (working.length > maxWorking) {
        const pick = working.splice(rng.int(0, working.length - 1), 1)[0];
        pick.broken = true;
        pick.flicker = false;
      }
    }

    const placementDebug = stampScatteredProps(
      cells, idx, size, furniture, exits, columns, pockets, trenches, rooms, zone, rng
    );

    const chunk = {
      cx, cy, size, cells, ceilingHeight, furniture, lights, rooms,
      zone, puddles, mold, zoneAlmond, columns, pockets, trenches, pipes,
      exits, levelId: this.levelId,
      fringe: fringeData.fringe,
      fringeZone: fringeData.fringeZone,
      placementDebug,
    };
    applyLandmarks(chunk, rng);
    this.chunks.set(key, chunk);
    return chunk;
  }

  prune(cx, cy, radius = 3, pinKeys = null) {
    for (const key of [...this.chunks.keys()]) {
      if (pinKeys && pinKeys.has(key)) continue;
      const comma = key.indexOf(',');
      const ccx = Number(key.slice(0, comma));
      const ccy = Number(key.slice(comma + 1));
      if (Math.max(Math.abs(ccx - cx), Math.abs(ccy - cy)) > radius) this.chunks.delete(key);
    }
  }

  getCell(gx, gy) {
    const ov = this.overrides.get(`${gx},${gy}`);
    if (ov !== undefined) return ov;
    const cx = Math.floor(gx / CHUNK_CELLS);
    const cy = Math.floor(gy / CHUNK_CELLS);
    const chunk = this.getChunk(cx, cy);
    const lx = ((gx % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS;
    const ly = ((gy % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS;
    return chunk.cells[ly * CHUNK_CELLS + lx];
  }

  getCeilingHeight(gx, gy) {
    const cx = Math.floor(gx / CHUNK_CELLS);
    const cy = Math.floor(gy / CHUNK_CELLS);
    const chunk = this.getChunk(cx, cy);
    const lx = ((gx % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS;
    const ly = ((gy % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS;
    const h = chunk.ceilingHeight[ly * CHUNK_CELLS + lx];
    return h > 0.1 ? h : CEILING_H;
  }

  setOverride(gx, gy, value) {
    this.overrides.set(`${gx},${gy}`, value);
  }

  clearOverride(gx, gy) {
    this.overrides.delete(`${gx},${gy}`);
  }

  isWalkable(gx, gy) {
    return this.getCell(gx, gy) !== WALL;
  }

  cellCenterWorld(gx, gy) {
    return { x: gx * CELL_SIZE + CELL_SIZE / 2, z: gy * CELL_SIZE + CELL_SIZE / 2 };
  }
}
