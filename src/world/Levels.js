import { ZONES, zoneAt as zoneAtLevel0, hash2 } from './Zones.js';

export const LEVELS = {
  0: {
    id: 0,
    key: 'level0',
    short: 'Level 0',
    label: 'Level 0 — The Lobby',
    fog: 0xc4b070,
    fogDensity: 0.018,
    ambient: 0xd4c078,
    hemiSky: 0xf0e0a0,
    hemiGround: 0x8a7030,
  },
  1: {
    id: 1,
    key: 'level1',
    short: 'Level 1',
    label: 'Level 1 — Habitable Zone',
    fog: 0x8a8a88,
    fogDensity: 0.014,
    ambient: 0x9aa0a8,
    hemiSky: 0xc8cdd4,
    hemiGround: 0x4a4e52,
  },
  2: {
    id: 2,
    key: 'level2',
    short: 'Level 2',
    label: 'Level 2 — Pipe Dreams',
    fog: 0x3a4238,
    fogDensity: 0.022,
    ambient: 0x4a5248,
    hemiSky: 0x6a7468,
    hemiGround: 0x1a2218,
  },
};

export const LEVEL_IDS = [0, 1, 2];

export function getLevel(id) {
  const n = Number(id);
  return LEVELS[n] || LEVELS[0];
}

export function otherLevelIds(levelId) {
  return LEVEL_IDS.filter((id) => id !== levelId);
}

export function mixLevelSeed(worldSeed, levelId) {
  return (worldSeed ^ ((levelId + 1) * 0x9e3779b9)) >>> 0;
}

/** Cab size shared by the mesh and the collision walls. Door faces local -Z, shaft extends local +Z into the wall. */
export const ELEVATOR = {
  width: 1.64,
  depth: 1.62,
  height: 2.05,
  wall: 0.07,
  doorGap: 1.5,
  frame: 0.12,
  holePad: 0.08,
  shell: 0.28,
};

/** Local cab frame. The wallpaper sits 2 cm in front of the door plane; the shell starts behind that plane and overlaps the cut. */
export function elevatorShell() {
  const door = -ELEVATOR.depth / 2;
  const wallZ = door - 0.02;
  const inner = ELEVATOR.doorGap / 2;
  const hole = inner + ELEVATOR.holePad;
  const thick = ELEVATOR.shell;
  return {
    door,
    wallZ,
    inner,
    hole,
    thick,
    shellZ0: wallZ + 0.055,
    backZ: ELEVATOR.depth / 2 - ELEVATOR.wall,
  };
}

export function yawToLocal(dx, dz, yaw) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { lx: dx * c - dz * s, lz: dx * s + dz * c };
}

export function localOffset(lx, lz, yaw) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: lx * c + lz * s, z: -lx * s + lz * c };
}

/** World position of the cab center. The door plane sits 2 cm inside the wall face, so the frame bites the wallpaper. */
export function elevatorCenter(cellX, cellZ, yaw, cellSize) {
  const shift = cellSize / 2 + 0.02 + ELEVATOR.depth / 2;
  const off = localOffset(0, shift, yaw);
  return { x: cellX + off.x, z: cellZ + off.z };
}

/**
 * Solid pieces of a wall cell that holds an elevator shaft.
 * The doorway notch is the gap between them, from the shared face back to the cab's rear wall.
 * dx,dy is the step from the floor cell into this wall cell.
 */
export function elevatorShaftBoxes(cellX, cellZ, dx, dy, cellSize = 5) {
  const minX = cellX;
  const maxX = cellX + cellSize;
  const minZ = cellZ;
  const maxZ = cellZ + cellSize;
  const half = ELEVATOR.doorGap / 2;
  const depth = ELEVATOR.depth + 0.02 - ELEVATOR.wall;
  const boxes = [];
  if (dx !== 0) {
    const face = dx > 0 ? minX : maxX;
    const end = face + dx * depth;
    const z0 = (minZ + maxZ) / 2 - half;
    const z1 = z0 + half * 2;
    const backLo = Math.min(end, dx > 0 ? maxX : minX);
    const backHi = Math.max(end, dx > 0 ? maxX : minX);
    boxes.push({ minX: backLo, maxX: backHi, minZ, maxZ });
    const sideLo = Math.min(face, end);
    const sideHi = Math.max(face, end);
    boxes.push({ minX: sideLo, maxX: sideHi, minZ, maxZ: z0 });
    boxes.push({ minX: sideLo, maxX: sideHi, minZ: z1, maxZ });
  } else if (dy !== 0) {
    const face = dy > 0 ? minZ : maxZ;
    const end = face + dy * depth;
    const x0 = (minX + maxX) / 2 - half;
    const x1 = x0 + half * 2;
    const backLo = Math.min(end, dy > 0 ? maxZ : minZ);
    const backHi = Math.max(end, dy > 0 ? maxZ : minZ);
    boxes.push({ minX, maxX, minZ: backLo, maxZ: backHi });
    const sideLo = Math.min(face, end);
    const sideHi = Math.max(face, end);
    boxes.push({ minX, maxX: x0, minZ: sideLo, maxZ: sideHi });
    boxes.push({ minX: x1, maxX, minZ: sideLo, maxZ: sideHi });
  }
  return boxes;
}

export function elevatorInside(lx, lz) {
  const halfW = ELEVATOR.doorGap / 2 - 0.06;
  const front = -ELEVATOR.depth / 2 - 0.55;
  const back = ELEVATOR.depth / 2 - ELEVATOR.wall - 0.06;
  return Math.abs(lx) < halfW && lz > front && lz < back;
}

export function elevatorWalls() {
  const D = ELEVATOR.depth;
  const t = ELEVATOR.wall;
  const frame = ELEVATOR.frame;
  const s = elevatorShell();
  const sideLen = Math.max(0.2, s.backZ - s.shellZ0);
  const sideZ = (s.shellZ0 + s.backZ) / 2;
  const sideX = s.inner + s.thick / 2;
  const jambZ = s.wallZ - 0.04;
  const colStart = s.inner - 0.02;
  const colEnd = s.hole + 0.24;
  const colX = (colStart + colEnd) / 2;
  const colW = colEnd - colStart;
  const colZ = s.wallZ + 0.014;
  return [
    { lx: 0, lz: D / 2 - t / 2, hw: s.inner + s.thick, hd: t / 2 },
    { lx: -sideX, lz: sideZ, hw: s.thick / 2, hd: sideLen / 2 },
    { lx: sideX, lz: sideZ, hw: s.thick / 2, hd: sideLen / 2 },
    { lx: -(s.inner + frame / 2), lz: jambZ, hw: frame / 2, hd: frame / 2 },
    { lx: s.inner + frame / 2, lz: jambZ, hw: frame / 2, hd: frame / 2 },
    { lx: -colX, lz: colZ, hw: colW / 2, hd: 0.012 },
    { lx: colX, lz: colZ, hw: colW / 2, hd: 0.012 },
  ];
}

export function zoneAt(seed, cx, cy, levelId = 0) {
  if (levelId === 1) return zoneAtLevel1(seed, cx, cy);
  if (levelId === 2) return zoneAtLevel2(seed, cx, cy);
  return zoneAtLevel0(seed, cx, cy);
}

function zoneAtLevel1(seed, cx, cy) {
  if (cx === 0 && cy === 0) return ZONES.habitable;
  const rx = Math.floor(cx / 2);
  const ry = Math.floor(cy / 2);
  const h = hash2(seed, rx, ry);
  return h < 0.38 ? ZONES.storage : ZONES.habitable;
}

function zoneAtLevel2(seed, cx, cy) {
  if (cx === 0 && cy === 0) return ZONES.pipes;
  const rx = Math.floor(cx / 2);
  const ry = Math.floor(cy / 2);
  const h = hash2(seed, rx, ry);
  return h < 0.42 ? ZONES.boiler : ZONES.pipes;
}

/**
 * Seeded exit for a chunk. Spawn (0,0) has none. Cardinal neighbors of spawn
 * always have one, cycling the other levels. Farther chunks: ~18% chance.
 */
export function pickChunkExit(seed, levelId, cx, cy) {
  if (cx === 0 && cy === 0) return null;
  const others = otherLevelIds(levelId);
  if (!others.length) return null;
  const manhattan = Math.abs(cx) + Math.abs(cy);
  if (manhattan === 1) {
    const i = cx !== 0 ? (cx > 0 ? 0 : 2) : (cy > 0 ? 3 : 1);
    return {
      toLevel: others[i % others.length],
      kind: i % 2 === 0 ? 'stairs' : 'ramp',
      dir: i % 2 === 0 ? 'up' : 'down',
    };
  }
  if (hash2(seed ^ 0x51e71, cx, cy) >= 0.18) return null;
  const destH = hash2(seed ^ 0xde57, cx, cy);
  const kindH = hash2(seed ^ 0x51ed, cx, cy);
  const dirH = hash2(seed ^ 0xa11d, cx, cy);
  return {
    toLevel: others[Math.floor(destH * others.length) % others.length],
    kind: kindH < 0.5 ? 'stairs' : 'ramp',
    dir: dirH < 0.5 ? 'up' : 'down',
  };
}
