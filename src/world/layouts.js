import { CEILING_H, FLOOR } from './LevelGenerator.js';

/** Room placement for one layout. RNG call order matches the old getChunk loop. */
export function placeLayoutRooms(layout, rng, size, ceilingMax) {
  const rooms = [];
  const tight = layout === 'tight';
  const hall = layout === 'manila' || layout === 'pillars';
  const onewide = layout === 'onewide';
  const pits = layout === 'pits';
  const utility = layout === 'utility';

  if (hall) {
    rooms.push({ x: 1, y: 1, w: size - 2, d: size - 2, h: ceilingMax });
  }
  const roomCount = tight ? rng.int(3, 5) : rng.int(5, 9);
  const attempts = roomCount * 10;
  for (let a = 0; a < attempts && rooms.length < roomCount && !hall && !onewide; a++) {
    const kind = rng.next();
    let w, d;
    if (tight) {
      if (kind < 0.22) {
        w = rng.int(3, 5);
        d = rng.int(3, 5);
      } else if (rng.chance(0.5)) {
        w = rng.int(2, 3);
        d = rng.int(6, 11);
      } else {
        w = rng.int(6, 11);
        d = rng.int(2, 3);
      }
    } else if (pits) {
      w = rng.int(5, 10);
      d = rng.int(5, 10);
    } else if (utility) {
      if (kind < 0.62) {
        if (rng.chance(0.5)) {
          w = rng.int(2, 4);
          d = rng.int(7, 12);
        } else {
          w = rng.int(7, 12);
          d = rng.int(2, 4);
        }
      } else {
        w = rng.int(4, 7);
        d = rng.int(4, 7);
      }
    } else if (kind < 0.5) {
      w = rng.int(4, 8);
      d = rng.int(4, 8);
    } else if (kind < 0.78) {
      if (rng.chance(0.5)) {
        w = rng.int(2, 4);
        d = rng.int(6, 11);
      } else {
        w = rng.int(6, 11);
        d = rng.int(2, 4);
      }
    } else {
      w = rng.int(2, 3);
      d = rng.int(2, 3);
    }
    if (w >= size - 2 || d >= size - 2) continue;
    const x = rng.int(1, size - w - 1);
    const y = rng.int(1, size - d - 1);

    let overlaps = false;
    for (const r of rooms) {
      if (x < r.x + r.w + 1 && x + w + 1 > r.x &&
          y < r.y + r.d + 1 && y + d + 1 > r.y) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;
    rooms.push({ x, y, w, d, h: CEILING_H });
  }

  while (!hall && !onewide && rooms.length < (tight ? 2 : 3)) {
    const w = tight ? rng.int(2, 4) : rng.int(4, 6);
    const d = tight ? rng.int(2, 4) : rng.int(4, 6);
    const x = rng.int(1, size - w - 1);
    const y = rng.int(1, size - d - 1);
    rooms.push({ x, y, w, d, h: CEILING_H });
  }
  return rooms;
}

export function applyUtilityHeights(cells, ceilingHeight, idx, size, rooms) {
  const tall = (x, y) => {
    for (const r of rooms) {
      if (r.w * r.d < 18) continue;
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.d) return true;
    }
    return false;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (cells[idx(x, y)] !== FLOOR) continue;
      ceilingHeight[idx(x, y)] = tall(x, y) ? 3.2 : 2.2;
    }
  }
}

export function stampColumns(cells, idx, size) {
  const columns = [];
  for (let y = 3; y <= size - 4; y += 3) {
    for (let x = 3; x <= size - 4; x += 3) {
      if (cells[idx(x, y)] !== FLOOR) continue;
      columns.push({ x, y, hw: 0.42 });
    }
  }
  return columns;
}

export function stampPitPockets(cells, idx, size, rng, n) {
  const pockets = [];
  const used = new Set();
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let tries = 0;
  while (pockets.length < n && tries < n * 40) {
    tries++;
    const x = rng.int(3, size - 4);
    const y = rng.int(3, size - 4);
    const key = `${x},${y}`;
    if (used.has(key) || cells[idx(x, y)] !== FLOOR) continue;
    let nFloor = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (cells[idx(x + dx, y + dy)] === FLOOR) nFloor++;
      }
    }
    if (nFloor < 8) continue;
    let near = false;
    for (const p of pockets) {
      if (Math.abs(p.x - x) + Math.abs(p.y - y) < 3) {
        near = true;
        break;
      }
    }
    if (near) continue;
    used.add(key);
    const gash = rng.chance(0.32);
    const hw = gash ? rng.range(1.55, 1.75) : rng.range(1.15, 1.42);
    const deep = rng.range(4.4, 6.8);
    pockets.push({ x, y, hw, deep, gash });
    if (!gash) continue;
    const [dx, dy] = rng.pick(dirs);
    const x2 = x + dx;
    const y2 = y + dy;
    if (x2 < 3 || y2 < 3 || x2 > size - 4 || y2 > size - 4) continue;
    if (cells[idx(x2, y2)] !== FLOOR) continue;
    const k2 = `${x2},${y2}`;
    if (used.has(k2)) continue;
    used.add(k2);
    pockets.push({ x: x2, y: y2, hw, deep, gash: true });
  }
  return pockets;
}

export function stampTrench(cells, idx, size, rng) {
  const out = [];
  const axis = rng.chance(0.5) ? 'x' : 'z';
  for (let attempt = 0; attempt < 8 && out.length < 4; attempt++) {
    out.length = 0;
    const fixed = rng.int(3, size - 4);
    for (let i = 2; i < size - 2; i++) {
      const x = axis === 'x' ? i : fixed;
      const y = axis === 'x' ? fixed : i;
      if (cells[idx(x, y)] === FLOOR) out.push({ x, y, axis });
    }
  }
  return out.length >= 4 ? out : [];
}

export function stampPipes(cells, idx, size, rng) {
  const pipes = [];
  const flushRun = (axis, b, run) => {
    if (run.length < 3) return;
    pipes.push({
      kind: 'run',
      axis,
      b,
      a0: run[0],
      a1: run[run.length - 1],
      yOff: rng.range(0.16, 0.42),
      r: rng.range(0.055, 0.1),
      off: rng.range(-0.35, 0.35),
    });
  };
  for (let k = 0; k < rng.int(3, 5); k++) {
    const y = rng.int(2, size - 3);
    let run = [];
    for (let x = 1; x < size - 1; x++) {
      if (cells[idx(x, y)] === FLOOR) run.push(x);
      else {
        flushRun('x', y, run);
        run = [];
      }
    }
    flushRun('x', y, run);
  }
  for (let k = 0; k < rng.int(2, 4); k++) {
    const x = rng.int(2, size - 3);
    let run = [];
    for (let y = 1; y < size - 1; y++) {
      if (cells[idx(x, y)] === FLOOR) run.push(y);
      else {
        flushRun('z', x, run);
        run = [];
      }
    }
    flushRun('z', x, run);
  }
  let risers = 0;
  let tries = 0;
  while (risers < rng.int(2, 4) && tries < 40) {
    tries++;
    const x = rng.int(2, size - 3);
    const y = rng.int(2, size - 3);
    if (cells[idx(x, y)] !== FLOOR) continue;
    pipes.push({ kind: 'riser', x, y, r: rng.range(0.05, 0.08) });
    risers++;
  }
  return pipes;
}
