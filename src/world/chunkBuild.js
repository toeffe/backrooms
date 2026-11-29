import { CELL_SIZE, CHUNK_CELLS, WALL, CEILING_H } from './LevelGenerator.js';
import { ELEVATOR, elevatorShell } from './Levels.js';
import { ZONE_FRINGE_RGB } from './Zones.js';

const QI = { qx: 0, qy: 0, qz: 0, qw: 1 };

function qYaw(yaw) {
  const h = yaw * 0.5;
  return { qx: 0, qy: Math.sin(h), qz: 0, qw: Math.cos(h) };
}

function qX(a) {
  const h = a * 0.5;
  return { qx: Math.sin(h), qy: 0, qz: 0, qw: Math.cos(h) };
}

function qZ(a) {
  const h = a * 0.5;
  return { qx: 0, qy: 0, qz: Math.sin(h), qw: Math.cos(h) };
}

function empty() {
  return { pos: [], nrm: [], uv: [], idx: [] };
}

function bucket() {
  return empty();
}

function pushV(s, x, y, z, nx, ny, nz, u, v) {
  s.pos.push(x, y, z);
  s.nrm.push(nx, ny, nz);
  s.uv.push(u, v);
}

function cloneSurf(s) {
  return { pos: s.pos.slice(), nrm: s.nrm.slice(), uv: s.uv.slice(), idx: s.idx.slice() };
}

function translate(s, tx, ty, tz) {
  const p = s.pos;
  for (let i = 0; i < p.length; i += 3) {
    p[i] += tx;
    p[i + 1] += ty;
    p[i + 2] += tz;
  }
  return s;
}

function rotateX(s, a) {
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const p = s.pos;
  const n = s.nrm;
  for (let i = 0; i < p.length; i += 3) {
    const y = p[i + 1];
    const z = p[i + 2];
    p[i + 1] = c * y - sn * z;
    p[i + 2] = sn * y + c * z;
    const ny = n[i + 1];
    const nz = n[i + 2];
    n[i + 1] = c * ny - sn * nz;
    n[i + 2] = sn * ny + c * nz;
  }
  return s;
}

function rotateY(s, a) {
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const p = s.pos;
  const n = s.nrm;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i];
    const z = p[i + 2];
    p[i] = c * x + sn * z;
    p[i + 2] = -sn * x + c * z;
    const nx = n[i];
    const nz = n[i + 2];
    n[i] = c * nx + sn * nz;
    n[i + 2] = -sn * nx + c * nz;
  }
  return s;
}

function append(dst, src) {
  const base = dst.pos.length / 3;
  for (let i = 0; i < src.pos.length; i++) dst.pos.push(src.pos[i]);
  for (let i = 0; i < src.nrm.length; i++) dst.nrm.push(src.nrm[i]);
  for (let i = 0; i < src.uv.length; i++) dst.uv.push(src.uv[i]);
  for (let i = 0; i < src.idx.length; i++) dst.idx.push(src.idx[i] + base);
}

function plane(width, height, widthSegments = 1, heightSegments = 1) {
  const s = empty();
  const gridX = Math.max(1, Math.floor(widthSegments));
  const gridY = Math.max(1, Math.floor(heightSegments));
  const gridX1 = gridX + 1;
  const gridY1 = gridY + 1;
  const segW = width / gridX;
  const segH = height / gridY;
  for (let iy = 0; iy < gridY1; iy++) {
    const y = iy * segH - height / 2;
    for (let ix = 0; ix < gridX1; ix++) {
      const x = ix * segW - width / 2;
      pushV(s, x, -y, 0, 0, 0, 1, ix / gridX, 1 - iy / gridY);
    }
  }
  for (let iy = 0; iy < gridY; iy++) {
    for (let ix = 0; ix < gridX; ix++) {
      const a = ix + gridX1 * iy;
      const b = ix + gridX1 * (iy + 1);
      const c = (ix + 1) + gridX1 * (iy + 1);
      const d = (ix + 1) + gridX1 * iy;
      s.idx.push(a, b, d, b, c, d);
    }
  }
  return s;
}

function buildPlane(u, v, w, udir, vdir, width, height, depth) {
  const s = empty();
  const widthHalf = width / 2;
  const heightHalf = height / 2;
  const depthHalf = depth / 2;
  const vector = { x: 0, y: 0, z: 0 };
  for (let iy = 0; iy < 2; iy++) {
    const y = iy * height - heightHalf;
    for (let ix = 0; ix < 2; ix++) {
      const x = ix * width - widthHalf;
      vector[u] = x * udir;
      vector[v] = y * vdir;
      vector[w] = depthHalf;
      const nxv = { x: 0, y: 0, z: 0 };
      nxv[u] = 0;
      nxv[v] = 0;
      nxv[w] = depth > 0 ? 1 : -1;
      pushV(s, vector.x, vector.y, vector.z, nxv.x, nxv.y, nxv.z, ix, 1 - iy);
    }
  }
  s.idx.push(0, 2, 1, 2, 3, 1);
  return s;
}

function box(w, h, d) {
  const s = empty();
  append(s, buildPlane('z', 'y', 'x', -1, -1, d, h, w));
  append(s, buildPlane('z', 'y', 'x', 1, -1, d, h, -w));
  append(s, buildPlane('x', 'z', 'y', 1, 1, w, d, h));
  append(s, buildPlane('x', 'z', 'y', 1, -1, w, d, -h));
  append(s, buildPlane('x', 'y', 'z', 1, -1, w, h, d));
  append(s, buildPlane('x', 'y', 'z', -1, -1, w, h, -d));
  return s;
}

function boxAt(w, h, d, x, y, z, yaw) {
  const s = box(w, h, d);
  if (yaw) rotateY(s, yaw);
  translate(s, x, y, z);
  return s;
}

function elevatorHole(chunk, x, y, ox, oy, h) {
  for (const e of chunk.exits || []) {
    if (e.lx !== x || e.ly !== y) continue;
    const dx = Math.round(Math.sin(e.yaw || 0));
    const dy = Math.round(Math.cos(e.yaw || 0));
    if (dx !== ox || dy !== oy) continue;
    const cabH = Math.min(ELEVATOR.height, h - 0.05);
    const top = cabH - 0.22;
    if (top < 1.2 || top > h - 0.04) return null;
    return { half: elevatorShell().hole, top };
  }
  return null;
}

function appendDoorWall(wallB, trimB, f, h, hole) {
  const L = Math.hypot(f.x2 - f.x1, f.z2 - f.z1) || 0.001;
  const ux = (f.x2 - f.x1) / L;
  const uz = (f.z2 - f.z1) / L;
  const mx = (f.x1 + f.x2) / 2;
  const mz = (f.z1 + f.z2) / 2;
  const half = Math.min(hole.half, L / 2 - 0.3);
  const leftX = mx - ux * half;
  const leftZ = mz - uz * half;
  const rightX = mx + ux * half;
  const rightZ = mz + uz * half;
  append(wallB, makeWall(f.x1, f.z1, leftX, leftZ, h));
  append(wallB, makeWall(rightX, rightZ, f.x2, f.z2, h));
  append(wallB, makeWall(leftX, leftZ, rightX, rightZ, h - hole.top, hole.top));
  const yaw = Math.atan2(f.x2 - f.x1, f.z2 - f.z1) - Math.PI / 2;
  const ox = -f.nx * 0.0225;
  const oz = -f.nz * 0.0225;
  const side = L / 2 - half;
  append(trimB, boxAt(side, 0.09, 0.045, (f.x1 + leftX) / 2 + ox, 0.045, (f.z1 + leftZ) / 2 + oz, yaw));
  append(trimB, boxAt(side, 0.09, 0.045, (rightX + f.x2) / 2 + ox, 0.045, (rightZ + f.z2) / 2 + oz, yaw));
}

function makeWall(x1, z1, x2, z2, height, y0 = 0) {
  const length = Math.hypot(x2 - x1, z2 - z1) || 0.001;
  const segs = Math.max(2, Math.ceil(length / 1.25));
  const s = plane(length, height, segs, 3);
  translate(s, length / 2, height / 2, 0);
  const angle = Math.atan2(x2 - x1, z2 - z1);
  rotateY(s, angle - Math.PI / 2);
  translate(s, x1, y0, z1);
  return s;
}

function disc(radius, segments) {
  const s = empty();
  pushV(s, 0, 0, 0, 0, 0, 1, 0.5, 0.5);
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    pushV(s, c * radius, sn * radius, 0, 0, 0, 1, c * 0.5 + 0.5, sn * 0.5 + 0.5);
  }
  for (let i = 1; i <= segments; i++) s.idx.push(0, i, i + 1);
  return s;
}

function pushCarpetFrame(dst, fx, fz, hw, y, ceiling) {
  const half = CELL_SIZE / 2;
  const strip = half - hw;
  if (strip < 0.04) return;
  const cx = fx + half;
  const cz = fz + half;
  const rot = ceiling ? Math.PI / 2 : -Math.PI / 2;
  const ns = plane(CELL_SIZE, strip, 2, 1);
  rotateX(ns, rot);
  const n1 = cloneSurf(ns);
  translate(n1, cx, y, cz + hw + strip / 2);
  append(dst, n1);
  translate(ns, cx, y, cz - hw - strip / 2);
  append(dst, ns);
  const ew = plane(strip, CELL_SIZE, 1, 2);
  rotateX(ew, rot);
  const e1 = cloneSurf(ew);
  translate(e1, cx + hw + strip / 2, y, cz);
  append(dst, e1);
  translate(ew, cx - hw - strip / 2, y, cz);
  append(dst, ew);
}

function bakeAt(x, y, z, lights) {
  let e = 0;
  for (const L of lights) {
    const dx = x - L.x;
    const dy = y - L.y;
    const dz = z - L.z;
    const w = 1 / (1 + (dx * dx + dy * dy + dz * dz) * 0.018);
    if (w > e) e = w;
  }
  return e;
}

function fringeAt(x, z, chunk, originX, originZ) {
  if (!chunk.fringe || !chunk.fringeZone) return null;
  const size = chunk.size;
  let lx = Math.floor((x - originX) / CELL_SIZE);
  let ly = Math.floor((z - originZ) / CELL_SIZE);
  if (lx < 0) lx = 0;
  if (ly < 0) ly = 0;
  if (lx >= size) lx = size - 1;
  if (ly >= size) ly = size - 1;
  const i = ly * size + lx;
  const f = chunk.fringe[i];
  if (!f) return null;
  const rgb = ZONE_FRINGE_RGB[chunk.fringeZone[i]];
  if (!rgb) return null;
  return { f, rgb };
}

function packBucket(slot, src, lights, chunk, originX, originZ, useFringe) {
  const n = src.pos.length / 3;
  if (!n) return null;
  const position = new Float32Array(src.pos);
  const normal = new Float32Array(src.nrm);
  const uv = new Float32Array(src.uv);
  const color = new Float32Array(n * 3);
  const fringe = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = position[i * 3];
    const y = position[i * 3 + 1];
    const z = position[i * 3 + 2];
    const b = bakeAt(x, y, z, lights);
    color[i * 3] = b;
    color[i * 3 + 1] = b;
    color[i * 3 + 2] = b;
    let r = 1;
    let g = 1;
    let bl = 1;
    if (useFringe) {
      const t = fringeAt(x, z, chunk, originX, originZ);
      if (t) {
        r = 1 + (t.rgb[0] - 1) * t.f;
        g = 1 + (t.rgb[1] - 1) * t.f;
        bl = 1 + (t.rgb[2] - 1) * t.f;
      }
    }
    fringe[i * 3] = r;
    fringe[i * 3 + 1] = g;
    fringe[i * 3 + 2] = bl;
  }
  return { slot, position, normal, uv, color, fringe, index: new Uint32Array(src.idx) };
}

function inst(list, px, py, pz, sx, sy, sz, q, bake) {
  list.push({
    px, py, pz, sx, sy, sz,
    qx: q.qx, qy: q.qy, qz: q.qz, qw: q.qw,
    bake: bake ?? 1,
  });
}

export function buildChunkParts(input) {
  const chunk = input.chunk;
  const border = input.border;
  const lights = input.lights || [];
  const size = chunk.size;
  const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
  const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
  const cells = chunk.cells;
  const idx = (x, y) => y * size + x;
  const cellH = (x, y) => {
    const v = chunk.ceilingHeight[idx(x, y)];
    return v > 0 ? v : CEILING_H;
  };
  const stride = border.stride;
  const outside = (x, y) => border.walk[(y + 1) * stride + (x + 1)] === 1;
  const outsideCeil = (x, y) => border.ceil[(y + 1) * stride + (x + 1)];
  const isFloor = (x, y) => {
    if (x >= 0 && y >= 0 && x < size && y < size) return cells[idx(x, y)] !== WALL;
    return outside(x, y);
  };
  const neighborCeil = (nx, ny) => {
    if (nx >= 0 && ny >= 0 && nx < size && ny < size) {
      if (cells[idx(nx, ny)] === WALL) return null;
      return cellH(nx, ny);
    }
    if (!outside(nx, ny)) return null;
    const h = outsideCeil(nx, ny);
    return h > 0 ? h : CEILING_H;
  };

  const floorB = bucket();
  const ceilB = bucket();
  const wallB = bucket();
  const trimB = bucket();
  const crownB = bucket();
  const jambB = bucket();
  const puddleB = bucket();
  const moldB = bucket();
  const trenchB = bucket();
  const instances = {
    column: [], columnCap: [], pipe: [], riser: [],
    trayOn: [], trayOff: [], tubeOn: [], tubeOff: [], diffuserOn: [],
    pitVoid: [], pitLip: [], pitBar: [],
  };

  const pocketAt = new Map();
  if (chunk.pockets) {
    for (const p of chunk.pockets) pocketAt.set(`${p.x},${p.y}`, p);
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (cells[idx(x, y)] === WALL) continue;
      const fx = originX + x * CELL_SIZE;
      const fz = originZ + y * CELL_SIZE;
      const h = cellH(x, y);
      const pocket = pocketAt.get(`${x},${y}`);
      if (pocket) {
        pushCarpetFrame(floorB, fx, fz, pocket.hw, 0, false);
        pushCarpetFrame(ceilB, fx, fz, pocket.hw, h, true);
      } else {
        const fg = plane(CELL_SIZE, CELL_SIZE, 4, 4);
        rotateX(fg, -Math.PI / 2);
        translate(fg, fx + CELL_SIZE / 2, 0, fz + CELL_SIZE / 2);
        append(floorB, fg);
        const cg = plane(CELL_SIZE, CELL_SIZE, 4, 4);
        rotateX(cg, Math.PI / 2);
        translate(cg, fx + CELL_SIZE / 2, h, fz + CELL_SIZE / 2);
        append(ceilB, cg);
      }
    }
  }

  const TRIM_H = 0.09;
  const TRIM_D = 0.045;
  const CROWN_H = 0.05;
  const JAMB = 0.08;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (cells[idx(x, y)] === WALL) continue;
      const fx = originX + x * CELL_SIZE;
      const fz = originZ + y * CELL_SIZE;
      const h = cellH(x, y);
      const faces = [
        { open: !isFloor(x, y - 1), ox: 0, oy: -1, x1: fx, z1: fz, x2: fx + CELL_SIZE, z2: fz, nx: 0, nz: -1 },
        { open: !isFloor(x, y + 1), ox: 0, oy: 1, x1: fx + CELL_SIZE, z1: fz + CELL_SIZE, x2: fx, z2: fz + CELL_SIZE, nx: 0, nz: 1 },
        { open: !isFloor(x - 1, y), ox: -1, oy: 0, x1: fx, z1: fz + CELL_SIZE, x2: fx, z2: fz, nx: -1, nz: 0 },
        { open: !isFloor(x + 1, y), ox: 1, oy: 0, x1: fx + CELL_SIZE, z1: fz, x2: fx + CELL_SIZE, z2: fz + CELL_SIZE, nx: 1, nz: 0 },
      ];
      for (const f of faces) {
        const len = Math.hypot(f.x2 - f.x1, f.z2 - f.z1);
        const yaw = Math.atan2(f.x2 - f.x1, f.z2 - f.z1) - Math.PI / 2;
        if (f.open) {
          const hole = elevatorHole(chunk, x, y, f.ox, f.oy, h);
          if (hole) appendDoorWall(wallB, trimB, f, h, hole);
          else append(wallB, makeWall(f.x1, f.z1, f.x2, f.z2, h));
          const ox = -f.nx * (TRIM_D * 0.5);
          const oz = -f.nz * (TRIM_D * 0.5);
          const mx = (f.x1 + f.x2) / 2 + ox;
          const mz = (f.z1 + f.z2) / 2 + oz;
          if (!hole) append(trimB, boxAt(len, TRIM_H, TRIM_D, mx, TRIM_H / 2, mz, yaw));
          append(crownB, boxAt(len, CROWN_H, TRIM_D, mx, h - CROWN_H / 2, mz, yaw));
        } else {
          const nh = neighborCeil(x + f.ox, y + f.oy);
          if (nh == null) continue;
          const drop = h - nh;
          if (drop > 0.04) {
            const inset = 0.06;
            const mx = (f.x1 + f.x2) / 2 - f.nx * inset;
            const mz = (f.z1 + f.z2) / 2 - f.nz * inset;
            append(wallB, boxAt(len, drop, 0.12, mx, nh + drop / 2, mz, yaw));
          }
        }
      }
      if (!isFloor(x, y - 1)) {
        if (!(isFloor(x - 1, y) && !isFloor(x - 1, y - 1))) append(jambB, boxAt(JAMB, h, JAMB, fx, h / 2, fz, 0));
        if (!(isFloor(x + 1, y) && !isFloor(x + 1, y - 1))) append(jambB, boxAt(JAMB, h, JAMB, fx + CELL_SIZE, h / 2, fz, 0));
      }
      if (!isFloor(x, y + 1)) {
        if (!(isFloor(x - 1, y) && !isFloor(x - 1, y + 1))) append(jambB, boxAt(JAMB, h, JAMB, fx, h / 2, fz + CELL_SIZE, 0));
        if (!(isFloor(x + 1, y) && !isFloor(x + 1, y + 1))) append(jambB, boxAt(JAMB, h, JAMB, fx + CELL_SIZE, h / 2, fz + CELL_SIZE, 0));
      }
    }
  }

  const lightPoints = [];
  for (const l of chunk.lights || []) {
    const wx = originX + l.x * CELL_SIZE;
    const wz = originZ + l.y * CELL_SIZE;
    const lx = Math.min(size - 1, Math.max(0, Math.floor(l.x)));
    const ly = Math.min(size - 1, Math.max(0, Math.floor(l.y)));
    const lh = cellH(lx, ly);
    const trayY = lh - 0.06;
    const trayBake = bakeAt(wx, trayY, wz, lights);
    if (l.broken) {
      inst(instances.trayOff, wx, trayY, wz, 1.45, 0.09, 0.48, QI, trayBake);
      inst(instances.tubeOff, wx, trayY - 0.08, wz - 0.08, 1, 1, 1, QI, trayBake);
      inst(instances.tubeOff, wx, trayY - 0.08, wz + 0.08, 1, 1, 1, QI, trayBake);
    } else {
      inst(instances.trayOn, wx, trayY, wz, 1.45, 0.09, 0.48, QI, 1);
      inst(instances.tubeOn, wx, trayY - 0.08, wz - 0.08, 1, 1, 1, QI, 1);
      inst(instances.tubeOn, wx, trayY - 0.08, wz + 0.08, 1, 1, 1, QI, 1);
      inst(instances.diffuserOn, wx, trayY - 0.06, wz, 1.32, 0.05, 0.38, QI, 1);
      lightPoints.push({ x: wx, y: lh - 0.22, z: wz, flicker: !!l.flicker, broken: false });
    }
  }

  for (const col of chunk.columns || []) {
    const wx = originX + (col.x + 0.5) * CELL_SIZE;
    const wz = originZ + (col.y + 0.5) * CELL_SIZE;
    const h = cellH(col.x, col.y);
    const shaftH = Math.max(0.5, h - 0.16);
    inst(instances.column, wx, shaftH / 2, wz, 0.85, shaftH, 0.85, QI, bakeAt(wx, shaftH / 2, wz, lights));
    inst(instances.columnCap, wx, h - 0.08, wz, 1.12, 0.16, 1.12, QI, bakeAt(wx, h - 0.08, wz, lights));
  }

  for (const p of chunk.puddles || []) {
    const s = (p.s || 0.7) * CELL_SIZE;
    const pg = disc(s * 0.5, 10);
    rotateX(pg, -Math.PI / 2);
    translate(pg, originX + (p.x + 0.5) * CELL_SIZE, 0.025, originZ + (p.y + 0.5) * CELL_SIZE);
    append(puddleB, pg);
  }

  for (const m of chunk.mold || []) {
    const cx = originX + (m.x + 0.5) * CELL_SIZE;
    const cz = originZ + (m.y + 0.5) * CELL_SIZE;
    const inset = CELL_SIZE * 0.5 - 0.04;
    const px = cx + m.nx * inset;
    const pz = cz + m.nz * inset;
    const geo = plane(m.w, m.h, 1, 1);
    translate(geo, 0, m.h / 2 + m.yOff, 0);
    rotateY(geo, Math.atan2(-m.nx, -m.nz));
    translate(geo, px, 0, pz);
    append(moldB, geo);
  }

  for (const t of chunk.trenches || []) {
    const alongX = t.axis === 'x';
    const w = alongX ? CELL_SIZE * 0.94 : 1.75;
    const d = alongX ? 1.75 : CELL_SIZE * 0.94;
    const g = plane(w, d, 1, 1);
    rotateX(g, -Math.PI / 2);
    translate(g, originX + (t.x + 0.5) * CELL_SIZE, 0.04, originZ + (t.y + 0.5) * CELL_SIZE);
    append(trenchB, g);
  }

  for (const p of chunk.pipes || []) {
    if (p.kind === 'riser') {
      const wx = originX + (p.x + 0.55) * CELL_SIZE;
      const wz = originZ + (p.y + 0.55) * CELL_SIZE;
      const h = cellH(p.x, p.y);
      const shaft = Math.max(0.7, h - 0.22);
      const r = p.r || 0.06;
      const py = shaft / 2 + 0.06;
      inst(instances.riser, wx, py, wz, r, shaft, r, QI, bakeAt(wx, py, wz, lights));
      continue;
    }
    const off = p.off || 0;
    const r = p.r || 0.07;
    if (p.axis === 'x') {
      const x0 = originX + p.a0 * CELL_SIZE;
      const x1 = originX + (p.a1 + 1) * CELL_SIZE;
      const z = originZ + (p.b + 0.5) * CELL_SIZE + off;
      const midX = (x0 + x1) / 2;
      const len = Math.max(0.8, x1 - x0);
      const mx = Math.min(size - 1, Math.max(0, Math.round((p.a0 + p.a1) / 2)));
      const my = Math.min(size - 1, Math.max(0, p.b));
      const py = cellH(mx, my) - (p.yOff || 0.28);
      inst(instances.pipe, midX, py, z, r, len, r, qZ(Math.PI / 2), bakeAt(midX, py, z, lights));
    } else {
      const z0 = originZ + p.a0 * CELL_SIZE;
      const z1 = originZ + (p.a1 + 1) * CELL_SIZE;
      const x = originX + (p.b + 0.5) * CELL_SIZE + off;
      const midZ = (z0 + z1) / 2;
      const len = Math.max(0.8, z1 - z0);
      const mx = Math.min(size - 1, Math.max(0, p.b));
      const my = Math.min(size - 1, Math.max(0, Math.round((p.a0 + p.a1) / 2)));
      const py = cellH(mx, my) - (p.yOff || 0.28);
      inst(instances.pipe, x, py, midZ, r, len, r, qX(Math.PI / 2), bakeAt(x, py, midZ, lights));
    }
  }

  const lipH = 0.05;
  const lipT = 0.1;
  for (const p of chunk.pockets || []) {
    const wx = originX + (p.x + 0.5) * CELL_SIZE;
    const wz = originZ + (p.y + 0.5) * CELL_SIZE;
    const h = cellH(p.x, p.y);
    const wellW = p.hw * 2;
    const deep = p.deep;
    inst(instances.pitVoid, wx, -deep / 2 - 0.02, wz, wellW, deep, wellW, QI, 1);
    inst(instances.pitVoid, wx, h + 0.55, wz, wellW, 1.15, wellW, QI, 1);
    const lipBake = bakeAt(wx, lipH / 2, wz, lights);
    inst(instances.pitLip, wx, lipH / 2, wz + p.hw + lipT / 2, wellW + lipT * 2, lipH, lipT, QI, lipBake);
    inst(instances.pitLip, wx, lipH / 2, wz - p.hw - lipT / 2, wellW + lipT * 2, lipH, lipT, QI, lipBake);
    inst(instances.pitLip, wx + p.hw + lipT / 2, lipH / 2, wz, lipT, lipH, wellW, QI, lipBake);
    inst(instances.pitLip, wx - p.hw - lipT / 2, lipH / 2, wz, lipT, lipH, wellW, QI, lipBake);
    inst(instances.pitBar, wx, h - 0.08, wz, wellW * 0.55, 0.04, 0.04, qYaw(0.4), bakeAt(wx, h - 0.08, wz, lights));
  }

  const fringeSlots = new Set(['floor', 'ceiling', 'wall']);
  const surfaces = [];
  const raw = [
    ['floor', floorB], ['ceiling', ceilB], ['wall', wallB], ['trim', trimB],
    ['crown', crownB], ['jamb', jambB], ['puddle', puddleB], ['mold', moldB], ['trench', trenchB],
  ];
  for (const [slot, src] of raw) {
    const packed = packBucket(slot, src, lights, chunk, originX, originZ, fringeSlots.has(slot));
    if (packed) surfaces.push(packed);
  }

  return { zoneId: chunk.zoneId, surfaces, instances, lightPoints };
}
