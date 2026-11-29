import * as THREE from 'three';
import { CELL_SIZE, CHUNK_CELLS, WALL, CEILING_H } from './LevelGenerator.js';
import { ELEVATOR, elevatorCenter, elevatorShell } from './Levels.js';
import { buildChunkParts } from './chunkBuild.js';
import { getPropBuilder } from './Landmarks.js';
import { FURNITURE_CAP, cloneProp, furnitureYaw } from './PropLibrary.js';
import { sharedBox, sharedCylinder, tubeGeometry, unitBox, unitCylinder } from './Props.js';

const INSTANCE_GEO = {
  column: unitBox,
  columnCap: unitBox,
  pipe: unitCylinder,
  riser: unitCylinder,
  trayOn: unitBox,
  trayOff: unitBox,
  tubeOn: tubeGeometry,
  tubeOff: tubeGeometry,
  diffuserOn: unitBox,
  pitVoid: unitBox,
  pitLip: unitBox,
  pitBar: unitBox,
};

export class ChunkMesher {
  constructor(materials, seed, generator) {
    this.materials = materials;
    this.seed = seed;
    this.generator = generator;
    this._dummy = new THREE.Object3D();
    this._color = new THREE.Color();
  }

  build(chunk) {
    const payload = this.prepare(chunk);
    return this.assemble(chunk, buildChunkParts(payload), payload.lights);
  }

  prepare(chunk) {
    const size = chunk.size;
    const stride = size + 2;
    const walk = new Uint8Array(stride * stride);
    const ceil = new Float32Array(stride * stride);
    const gen = this.generator;
    for (let y = -1; y <= size; y++) {
      for (let x = -1; x <= size; x++) {
        const i = (y + 1) * stride + (x + 1);
        if (x >= 0 && y >= 0 && x < size && y < size) {
          walk[i] = chunk.cells[y * size + x] !== WALL ? 1 : 0;
          ceil[i] = chunk.ceilingHeight[y * size + x];
        } else if (gen) {
          const gx = chunk.cx * CHUNK_CELLS + x;
          const gy = chunk.cy * CHUNK_CELLS + y;
          const ok = gen.isWalkable(gx, gy);
          walk[i] = ok ? 1 : 0;
          ceil[i] = ok ? gen.getCeilingHeight(gx, gy) : 0;
        }
      }
    }
    const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
    const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
    const cellH = (x, y) => {
      const v = chunk.ceilingHeight[y * size + x];
      return v > 0 ? v : CEILING_H;
    };
    return {
      chunk: packChunk(chunk),
      border: { stride, walk, ceil },
      lights: collectBakeLights(chunk, gen, originX, originZ, cellH),
    };
  }

  assemble(chunk, parts, bakeLights = null) {
    const group = new THREE.Group();
    group.name = `chunk_${chunk.cx}_${chunk.cy}`;
    const mats = this.materials;
    const zoneId = parts.zoneId || chunk.zone?.id || 'lobby';
    const zoneMats = (mats.zones && mats.zones[zoneId]) || mats.zones?.lobby || mats;
    const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
    const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;

    for (const surf of parts.surfaces || []) {
      const mat = surfaceMat(surf.slot, mats, zoneMats);
      if (!mat) continue;
      const mesh = surfaceMesh(surf, mat);
      if (surf.slot === 'wall') mat.side = THREE.DoubleSide;
      if (surf.slot === 'puddle' || surf.slot === 'mold' || surf.slot === 'trench') mesh.renderOrder = 2;
      group.add(mesh);
    }

    const inst = parts.instances || {};
    const specs = {
      column: { mat: zoneMats.column || mats.column || mats.woodDark, bake: true },
      columnCap: { mat: mats.tray || mats.woodDark, bake: true },
      pipe: { mat: mats.pipe || mats.metal, bake: true },
      riser: { mat: mats.pipeDark || mats.metalDead, bake: true },
      trayOn: { mat: mats.lightOnTray || mats.lightOn, bake: false },
      trayOff: { mat: mats.tray, bake: true },
      tubeOn: { mat: mats.lightOn, bake: false },
      tubeOff: { mat: mats.lightOff, bake: true },
      diffuserOn: { mat: mats.lightOn, bake: false },
      pitVoid: { mat: mats.voidWell, bake: false },
      pitLip: { mat: mats.woodDark, bake: true },
      pitBar: { mat: mats.tray || mats.metal, bake: true },
    };
    for (const slot of Object.keys(specs)) {
      const spec = specs[slot];
      this._addInstances(group, INSTANCE_GEO[slot](), spec.mat, inst[slot], spec.bake);
    }

    const furnGroup = new THREE.Group();
    const modelGroup = new THREE.Group();
    const furniture = chunk.furniture || [];
    const maxProps = Math.min(furniture.length, FURNITURE_CAP);
    for (let i = 0; i < maxProps; i++) {
      const f = furniture[i];
      const prop = makeProp(f.type, mats);
      prop.position.set(originX + f.x * CELL_SIZE, 0, originZ + f.y * CELL_SIZE);
      prop.rotation.y = furnitureYaw(this.seed, chunk.cx, chunk.cy, furniture, i);
      if (prop.userData.modelProp) modelGroup.add(prop);
      else furnGroup.add(prop);
    }
    group.add(modelGroup);
    group.add(furnGroup);
    furnGroup.updateMatrixWorld(true);
    const lights = bakeLights || [];
    paintBakeTree(furnGroup, lights);

    if (chunk.exits) {
      for (const e of chunk.exits) {
        const cellX = originX + e.lx * CELL_SIZE + CELL_SIZE / 2;
        const cellZ = originZ + e.ly * CELL_SIZE + CELL_SIZE / 2;
        const center = elevatorCenter(cellX, cellZ, e.yaw || 0, CELL_SIZE);
        const ceil = chunk.ceilingHeight?.[e.ly * chunk.size + e.lx] || CEILING_H;
        const fixture = makeElevator(center.x, center.z, e, ceil);
        group.add(fixture);
      }
    }

    return { group, lightRig: group, furnGroup, lightPoints: parts.lightPoints || [] };
  }

  _addInstances(group, geo, mat, items, bake) {
    if (!geo || !mat || !items || !items.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    const dummy = this._dummy;
    const color = this._color;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.px, it.py, it.pz);
      dummy.quaternion.set(it.qx, it.qy, it.qz, it.qw);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (bake) {
        const b = it.bake ?? 1;
        color.setRGB(b, b, b);
        mesh.setColorAt(i, color);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (bake && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  }
}

function packChunk(chunk) {
  return {
    cx: chunk.cx,
    cy: chunk.cy,
    size: chunk.size,
    cells: new Uint8Array(chunk.cells),
    ceilingHeight: new Float32Array(chunk.ceilingHeight),
    fringe: chunk.fringe ? new Float32Array(chunk.fringe) : null,
    fringeZone: chunk.fringeZone ? chunk.fringeZone.slice() : null,
    lights: chunk.lights || [],
    puddles: chunk.puddles || [],
    mold: chunk.mold || [],
    columns: chunk.columns || [],
    pockets: chunk.pockets || [],
    trenches: chunk.trenches || [],
    pipes: chunk.pipes || [],
    exits: chunk.exits || [],
    zoneId: chunk.zone?.id || 'lobby',
  };
}

function surfaceMat(slot, mats, zoneMats) {
  switch (slot) {
    case 'floor': return zoneMats.carpet;
    case 'ceiling': return zoneMats.ceiling;
    case 'wall': return zoneMats.wallpaper;
    case 'trim': return mats.trim;
    case 'crown': return mats.woodDark;
    case 'jamb': return mats.trim;
    case 'puddle': return mats.puddle;
    case 'mold': return mats.mold;
    case 'trench': return mats.trenchWater;
    default: return null;
  }
}

function surfaceMesh(surf, mat) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(surf.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(surf.normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(surf.uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(surf.color, 3));
  geo.setAttribute('fringeTint', new THREE.BufferAttribute(surf.fringe, 3));
  geo.setIndex(new THREE.BufferAttribute(surf.index, 1));
  return new THREE.Mesh(geo, mat);
}

function collectBakeLights(chunk, gen, originX, originZ, cellH) {
  const out = [];
  const add = (ch, ox, oz) => {
    if (!ch || !ch.lights) return;
    const size = ch.size;
    const hfn = (x, y) => {
      const v = ch.ceilingHeight && ch.ceilingHeight[y * size + x];
      return v > 0 ? v : CEILING_H;
    };
    for (const l of ch.lights) {
      if (l.broken) continue;
      const lx = Math.min(size - 1, Math.max(0, Math.floor(l.x)));
      const ly = Math.min(size - 1, Math.max(0, Math.floor(l.y)));
      out.push({
        x: ox + l.x * CELL_SIZE,
        y: (ch === chunk ? cellH(lx, ly) : hfn(lx, ly)) - 0.22,
        z: oz + l.y * CELL_SIZE,
      });
    }
  };
  add(chunk, originX, originZ);
  if (gen) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nb = gen.getChunk(chunk.cx + dx, chunk.cy + dy);
        add(nb, (chunk.cx + dx) * CHUNK_CELLS * CELL_SIZE, (chunk.cy + dy) * CHUNK_CELLS * CELL_SIZE);
      }
    }
  }
  return out;
}

function ownedBasic(color, map) {
  const mat = new THREE.MeshBasicMaterial({ color, map: map || null });
  mat.userData.owned = true;
  return mat;
}

let cabMats = null;
function cabMaterials() {
  if (cabMats) return cabMats;
  cabMats = {
    shell: new THREE.MeshStandardMaterial({ color: 0x24282c, metalness: 0.35, roughness: 0.62 }),
    frame: new THREE.MeshStandardMaterial({
      color: 0x8d969e, metalness: 0.62, roughness: 0.28, emissive: 0x1c2228, emissiveIntensity: 0.55,
    }),
    inside: new THREE.MeshStandardMaterial({ color: 0x141618, metalness: 0.12, roughness: 0.78 }),
    floor: new THREE.MeshStandardMaterial({ color: 0x101214, metalness: 0.08, roughness: 0.9 }),
    rail: new THREE.MeshStandardMaterial({ color: 0xb7c0c6, metalness: 0.75, roughness: 0.22 }),
  };
  return cabMats;
}

function levelSign(levelId) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#141618';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#e6d48a';
  ctx.font = 'bold 40px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`L${levelId}`, 128, 34);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(sharedBox(0.42, 0.12, 0.02), ownedBasic(0xffffff, tex));
  return mesh;
}

function makeElevator(wx, wz, exit, ceilH) {
  const g = new THREE.Group();
  g.position.set(wx, 0, wz);
  g.rotation.y = exit.yaw || 0;
  g.userData.elevator = true;
  const mat = cabMaterials();
  const s = elevatorShell();
  const roomH = Number.isFinite(ceilH) && ceilH > 1.7 ? ceilH : ELEVATOR.height;
  const H = Math.min(ELEVATOR.height, roomH - 0.05);
  const holeTop = H - 0.22;
  const panelW = s.inner - 0.02;

  const add = (w, h, d, material, x, y, z) => {
    const mesh = new THREE.Mesh(sharedBox(w, h, d), material);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };

  const sideLen = s.backZ - s.shellZ0;
  const sideZ = (s.shellZ0 + s.backZ) / 2;
  const sideX = s.inner + s.thick / 2;
  add(s.thick, H, sideLen, mat.inside, -sideX, H / 2, sideZ);
  add(s.thick, H, sideLen, mat.inside, sideX, H / 2, sideZ);
  const backT = ELEVATOR.wall + 0.04;
  add((s.inner + s.thick) * 2, H, backT, mat.inside, 0, H / 2, ELEVATOR.depth / 2 - backT / 2);
  const span = (s.hole + 0.16) * 2;
  const floorLen = ELEVATOR.depth / 2 - backT - s.shellZ0;
  add(span, 0.05, floorLen, mat.floor, 0, 0.025, s.shellZ0 + floorLen / 2);
  add(span, 0.08, floorLen, mat.shell, 0, H - 0.07, s.shellZ0 + floorLen / 2);

  const colZ = s.wallZ + 0.014;
  const colStart = s.inner - 0.02;
  const colEnd = s.hole + 0.24;
  const colW = colEnd - colStart;
  const colX = (colStart + colEnd) / 2;
  const colH = holeTop + 0.08;
  add(colW, colH, 0.024, mat.inside, -colX, colH / 2, colZ);
  add(colW, colH, 0.024, mat.inside, colX, colH / 2, colZ);
  add(s.hole * 2 + 0.48, 0.18, 0.024, mat.inside, 0, holeTop + 0.03, colZ);
  const lipZ0 = s.wallZ - 0.05;
  const lipZ1 = s.shellZ0 + 0.02;
  add(s.inner * 2 - 0.06, 0.03, lipZ1 - lipZ0, mat.floor, 0, 0.015, (lipZ0 + lipZ1) / 2);

  const frame = ELEVATOR.frame;
  const jambH = H - 0.04;
  const jambZ = s.wallZ - 0.04;
  const jambW = 0.1;
  const jambX = s.inner + jambW / 2;
  add(jambW, jambH, frame, mat.frame, -jambX, jambH / 2, jambZ);
  add(jambW, jambH, frame, mat.frame, jambX, jambH / 2, jambZ);
  add(s.inner * 2 + jambW * 2 - 0.04, 0.09, frame, mat.frame, 0, H - 0.09, jambZ);
  add(s.inner * 2 + jambW * 2 - 0.04, 0.035, frame, mat.frame, 0, 0.018, jambZ);

  const doorZ = s.wallZ + 0.04;
  const park = s.hole + 0.03 + panelW / 2;
  const openL = -park;
  const closedL = -panelW / 2;
  const openR = park;
  const closedR = panelW / 2;
  const doorL = add(panelW, H - 0.2, 0.016, mat.shell, openL, (H - 0.2) / 2 + 0.04, doorZ);
  const doorR = add(panelW, H - 0.2, 0.016, mat.shell, openR, (H - 0.2) / 2 + 0.04, doorZ);
  add(s.inner * 2 - 0.3, 0.035, 0.035, mat.rail, 0, 0.95, s.backZ - 0.06);
  const lamp = new THREE.Mesh(sharedBox(0.42, 0.02, 0.18), ownedBasic(0xfff4c2));
  lamp.position.set(0, H - 0.14, sideZ);
  g.add(lamp);

  const button = new THREE.Mesh(sharedBox(0.08, 0.08, 0.02), ownedBasic(0xf0c84a));
  button.position.set(jambX + 0.1, 1.15, jambZ - frame / 2 - 0.01);
  g.add(button);

  const sign = levelSign(exit.toLevel);
  sign.position.set(0, H - 0.2, jambZ - frame / 2 - 0.01);
  g.add(sign);

  g.userData.doorL = doorL;
  g.userData.doorR = doorR;
  g.userData.openL = openL;
  g.userData.closedL = closedL;
  g.userData.openR = openR;
  g.userData.closedR = closedR;
  g.userData.slide = 0;
  return g;
}

function makeProp(type, mats) {
  const custom = getPropBuilder(type);
  if (custom) {
    const built = custom(mats);
    if (built) return built;
  }
  const model = cloneProp(type);
  if (model) return model;
  const g = new THREE.Group();
  const box = (w, h, d, mat) => new THREE.Mesh(sharedBox(w, h, d), mat);
  const cyl = (rt, rb, h, seg, mat) => new THREE.Mesh(sharedCylinder(rt, rb, h, seg), mat);
  switch (type) {
    case 'chair': {
      const seat = box(0.46, 0.06, 0.46, mats.wood);
      seat.position.y = 0.42;
      const back = box(0.46, 0.52, 0.06, mats.wood);
      back.position.set(0, 0.68, -0.2);
      g.add(seat, back);
      for (const [lx, lz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) {
        const leg = box(0.05, 0.4, 0.05, mats.woodDark);
        leg.position.set(lx, 0.2, lz);
        g.add(leg);
      }
      break;
    }
    case 'shelf': {
      const frame = box(1.35, 1.7, 0.08, mats.woodDark);
      frame.position.set(0, 0.85, -0.14);
      g.add(frame);
      for (let i = 0; i < 4; i++) {
        const board = box(1.32, 0.04, 0.36, mats.wood);
        board.position.set(0, 0.22 + i * 0.42, 0);
        g.add(board);
      }
      break;
    }
    case 'cooler': {
      const body = box(0.4, 1.12, 0.38, mats.cooler);
      body.position.y = 0.56;
      const bottle = cyl(0.07, 0.08, 0.28, 8, mats.plastic);
      bottle.position.set(0, 1.22, 0);
      g.add(body, bottle);
      break;
    }
    case 'table': {
      const top = box(1.28, 0.06, 0.78, mats.wood);
      top.position.y = 0.72;
      g.add(top);
      for (const [lx, lz] of [[-0.55, -0.32], [0.55, -0.32], [-0.55, 0.32], [0.55, 0.32]]) {
        const leg = box(0.06, 0.7, 0.06, mats.woodDark);
        leg.position.set(lx, 0.35, lz);
        g.add(leg);
      }
      break;
    }
    case 'vending': {
      const body = box(0.95, 1.85, 0.72, mats.metalDead);
      body.position.y = 0.925;
      const glass = box(0.72, 1.1, 0.04, mats.glassDead);
      glass.position.set(0, 1.15, 0.37);
      const kick = box(0.95, 0.22, 0.74, mats.metal);
      kick.position.y = 0.11;
      const btn = box(0.18, 0.4, 0.05, mats.metal);
      btn.position.set(0.32, 0.55, 0.38);
      g.add(body, glass, kick, btn);
      break;
    }
    case 'mattress': {
      const m = box(1.6, 0.18, 0.9, mats.mattress);
      m.position.y = 0.09;
      g.add(m);
      break;
    }
    case 'cabinet': {
      const c = box(0.85, 1.35, 0.48, mats.wood);
      c.position.y = 0.67;
      const door = box(0.36, 1.1, 0.04, mats.woodDark);
      door.position.set(-0.18, 0.7, 0.26);
      g.add(c, door);
      break;
    }
    case 'plant': {
      const pot = cyl(0.12, 0.14, 0.18, 8, mats.woodDark);
      pot.position.y = 0.09;
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 6), mats.foliage);
      leaf.position.y = 0.38;
      g.add(pot, leaf);
      break;
    }
    case 'plantDead': {
      const pot = cyl(0.11, 0.13, 0.16, 8, mats.woodDark);
      pot.position.y = 0.08;
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 5), mats.foliageDead || mats.woodDark);
      leaf.position.set(0.06, 0.22, 0.02);
      leaf.scale.set(1.1, 0.45, 0.85);
      leaf.rotation.z = 0.55;
      g.add(pot, leaf);
      break;
    }
    case 'valve': {
      const pipeMat = mats.pipeDark || mats.metal;
      const stand = cyl(0.07, 0.09, 0.55, 6, pipeMat);
      stand.position.y = 0.28;
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.025, 6, 10), mats.metal || pipeMat);
      wheel.position.y = 0.62;
      wheel.rotation.x = Math.PI / 2;
      const hub = cyl(0.035, 0.035, 0.08, 6, pipeMat);
      hub.position.y = 0.62;
      g.add(stand, wheel, hub);
      break;
    }
    default: {
      const fallback = box(0.55, 0.42, 0.45, mats.wood);
      fallback.position.y = 0.21;
      g.add(fallback);
    }
  }
  return g;
}

export function paintBakeTree(root, lights) {
  if (!root) return;
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const mat = obj.material;
    if (!mat || mat.isMeshBasicMaterial) return;
    const src = obj.geometry;
    if (!src?.attributes?.position) return;
    const shared = !!src.userData?.shared;
    const geo = src.clone();
    geo.userData = { shared: false };
    obj.geometry = geo;
    if (!shared) src.dispose();
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      const b = bakeAt(v.x, v.y, v.z, lights);
      const o = i * 3;
      col[o] = b;
      col[o + 1] = b;
      col[o + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const fringe = new Float32Array(pos.count * 3);
    fringe.fill(1);
    geo.setAttribute('fringeTint', new THREE.BufferAttribute(fringe, 3));
  });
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
