import * as THREE from 'three';
import { LevelGenerator, CELL_SIZE, CHUNK_CELLS, WALL } from './LevelGenerator.js';
import { ChunkMesher, paintBakeTree } from './ChunkMesher.js';
import { buildChunkParts } from './chunkBuild.js';
import { buildMaterials } from './Materials.js';
import { PropPlacementSystem } from './PropPlacementSystem.js';
import {
  ELEVATOR, elevatorCenter, elevatorInside, elevatorShaftBoxes, elevatorWalls, localOffset, yawToLocal,
} from './Levels.js';
import { FURNITURE_CAP, furnitureYaw, propFootprint } from './PropLibrary.js';

function pushOutOfAabb(px, pz, box, r) {
  const { minX, maxX, minZ, maxZ } = box;
  if (maxX - minX < 0.01 || maxZ - minZ < 0.01) return null;
  const closestX = Math.max(minX, Math.min(px, maxX));
  const closestZ = Math.max(minZ, Math.min(pz, maxZ));
  const dx = px - closestX;
  const dz = pz - closestZ;
  const distSq = dx * dx + dz * dz;
  if (distSq >= r * r) return null;
  if (distSq > 1e-10) {
    const dist = Math.sqrt(distSq);
    const overlap = r - dist;
    return { x: px + (dx / dist) * overlap, z: pz + (dz / dist) * overlap };
  }
  const toLeft = px - minX;
  const toRight = maxX - px;
  const toTop = pz - minZ;
  const toBottom = maxZ - pz;
  const minPen = Math.min(toLeft, toRight, toTop, toBottom);
  if (minPen === toLeft) return { x: minX - r, z: pz };
  if (minPen === toRight) return { x: maxX + r, z: pz };
  if (minPen === toTop) return { x: px, z: minZ - r };
  return { x: px, z: maxZ + r };
}

const STREAM_RADIUS = 1; // 3x3 — keeps load light
const MAX_CHUNK_BUILDS_PER_FRAME = 1;
// One PointLight for optional flicker. Room lighting is vertex-baked
// onto walls/floor so fixtures do not "turn on" when the player walks near them.
const LIGHT_POOL_SIZE = 1;

export class World {
  constructor(scene, seed = 1337, levelId = 0) {
    this.scene = scene;
    this.generator = new LevelGenerator(seed, levelId);
    this.materials = buildMaterials();
    this.mesher = new ChunkMesher(this.materials, seed, this.generator);
    this.loaded = new Map();
    this.root = new THREE.Group();
    this.root.name = 'world-root';
    scene.add(this.root);
    this.clock = 0;
    this.currentChunk = { cx: Infinity, cy: Infinity };
    this._pendingChunks = [];
    this._allLightPoints = [];
    this.lastComputeMs = 0;
    this.lastUploadMs = 0;
    this.lastMeshMs = 0;
    this._meshEpoch = 0;
    this._workerBusy = false;
    this._meshInFlight = null;
    this._readyMesh = null;
    this._worker = null;
    this._workerOk = false;
    try {
      this._worker = new Worker(new URL('./chunkWorker.js', import.meta.url), { type: 'module' });
      this._workerOk = true;
      this._worker.onmessage = (ev) => this._onMeshResult(ev.data);
      this._worker.onerror = (err) => {
        console.warn('[world] chunk worker failed', err.message || err);
        this._failWorker();
      };
    } catch (err) {
      console.warn('[world] chunk worker unavailable', err.message || err);
      this._workerOk = false;
    }
    this._directorFlicker = 0;
    this._chunkLoadedCbs = [];
    this._chunkUnloadedCbs = [];
    this.runtimeDecorEnabled = false;
    this.runtimeDecorCallback = null;

    this.lightPool = [];
    for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
      const pl = new THREE.PointLight(0xfff4c2, 0, 22, 1.15);
      pl.castShadow = false;
      pl.userData.baseIntensity = 4;
      pl.userData.targetIntensity = 0;
      scene.add(pl);
      this.lightPool.push(pl);
    }
  }

  update(playerPos, dt) {
    this.clock += dt;
    const { cx, cy } = this.generator.worldToChunk(playerPos.x, playerPos.z);
    if (cx !== this.currentChunk.cx || cy !== this.currentChunk.cy) {
      this.currentChunk = { cx, cy };
      this.streamAround(cx, cy);
    }
    this._buildPendingChunks();
    this._updateLightPool(playerPos, dt);
    this._tickElevatorDoors(dt);
  }

  onChunkLoaded(fn) {
    this._chunkLoadedCbs.push(fn);
    return () => {
      const i = this._chunkLoadedCbs.indexOf(fn);
      if (i >= 0) this._chunkLoadedCbs.splice(i, 1);
    };
  }

  onChunkUnloaded(fn) {
    this._chunkUnloadedCbs.push(fn);
    return () => {
      const i = this._chunkUnloadedCbs.indexOf(fn);
      if (i >= 0) this._chunkUnloadedCbs.splice(i, 1);
    };
  }

  _fireChunkLoaded(chunk, cx, cy) {
    for (const fn of this._chunkLoadedCbs.slice()) fn({ chunk, cx, cy });
  }

  _fireChunkUnloaded(cx, cy, chunk) {
    for (const fn of this._chunkUnloadedCbs.slice()) fn({ chunk, cx, cy });
  }

  get levelId() {
    return this.generator.levelId ?? 0;
  }

  switchLevel(levelId) {
    const id = Number.isFinite(levelId) ? levelId : 0;
    for (const key of [...this.loaded.keys()]) this._unloadKey(key);
    this.generator.setLevel(id);
    this._pendingChunks = [];
    this._meshEpoch++;
    this._readyMesh = null;
    if (this._meshInFlight) this._meshInFlight.drop = true;
    this.currentChunk = { cx: Infinity, cy: Infinity };
    this._allLightPoints = [];
    for (const pl of this.lightPool) pl.intensity = 0;
  }

  elevatorAt(wx, wz) {
    const gx = Math.floor(wx / CELL_SIZE);
    const gy = Math.floor(wz / CELL_SIZE);
    const pcx = Math.floor(gx / CHUNK_CELLS);
    const pcy = Math.floor(gy / CHUNK_CELLS);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.generator.chunks.get(`${pcx + dx},${pcy + dy}`);
        if (!chunk?.exits?.length) continue;
        const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
        const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
        for (const e of chunk.exits) {
          const cellX = originX + (e.lx + 0.5) * CELL_SIZE;
          const cellZ = originZ + (e.ly + 0.5) * CELL_SIZE;
          const center = elevatorCenter(cellX, cellZ, e.yaw || 0, CELL_SIZE);
          const local = yawToLocal(wx - center.x, wz - center.z, e.yaw || 0);
          if (!elevatorInside(local.lx, local.lz)) continue;
          return { ...e, wx: center.x, wz: center.z, cx: chunk.cx, cy: chunk.cy };
        }
      }
    }
    return null;
  }

  startElevatorClose(wx, wz) {
    const hit = this.elevatorAt(wx, wz);
    if (!hit) return;
    for (const entry of this.loaded.values()) {
      entry.group.traverse((obj) => {
        if (!obj.userData?.elevator) return;
        if (Math.hypot(obj.position.x - hit.wx, obj.position.z - hit.wz) > 0.5) return;
        obj.userData.closing = true;
      });
    }
  }

  findElevatorDoor(fromLevel, preferCx = 0, preferCy = 0) {
    const want = Number(fromLevel);
    const list = [];
    const consider = (cx, cy) => {
      const chunk = this.generator.getChunk(cx, cy);
      const e = chunk.exits && chunk.exits[0];
      if (!e || e.toLevel !== want) return;
      const same = cx === preferCx && cy === preferCy ? -100 : 0;
      list.push({
        e, cx, cy,
        score: same + Math.abs(cx - preferCx) + Math.abs(cy - preferCy),
      });
    };
    consider(preferCx, preferCy);
    for (const [cx, cy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) consider(cx, cy);
    if (!list.length) {
      for (let r = 2; r <= 4 && !list.length; r++) {
        for (let cy = -r; cy <= r; cy++) {
          for (let cx = -r; cx <= r; cx++) {
            if (Math.abs(cx) !== r && Math.abs(cy) !== r) continue;
            consider(cx, cy);
          }
        }
      }
    }
    if (!list.length) return null;
    list.sort((a, b) => a.score - b.score);
    const pick = list[0];
    const yaw = pick.e.yaw || 0;
    const cellX = pick.cx * CHUNK_CELLS * CELL_SIZE + (pick.e.lx + 0.5) * CELL_SIZE;
    const cellZ = pick.cy * CHUNK_CELLS * CELL_SIZE + (pick.e.ly + 0.5) * CELL_SIZE;
    const center = elevatorCenter(cellX, cellZ, yaw, CELL_SIZE);
    const wx = center.x;
    const wz = center.z;
    let dist = ELEVATOR.depth / 2 + 0.95;
    let off = localOffset(0, -dist, yaw);
    let x = wx + off.x;
    let z = wz + off.z;
    if (!this.isWalkable(x, z)) {
      dist += 2.2;
      off = localOffset(0, -dist, yaw);
      x = wx + off.x;
      z = wz + off.z;
    }
    const resolved = this.resolveCollision({ x, z }, 0.35);
    return { x: resolved.x, z: resolved.z, yaw };
  }

  _tickElevatorDoors(dt) {
    for (const entry of this.loaded.values()) {
      entry.group.traverse((obj) => {
        const data = obj.userData;
        if (!data?.closing) return;
        data.slide = Math.min(1, (data.slide || 0) + dt / 0.4);
        const s = data.slide;
        if (data.doorL) data.doorL.position.x = data.openL + (data.closedL - data.openL) * s;
        if (data.doorR) data.doorR.position.x = data.openR + (data.closedR - data.openR) * s;
      });
    }
  }

  _unloadKey(key) {
    const entry = this.loaded.get(key);
    if (!entry) return;
    const [cx, cy] = key.split(',').map(Number);
    this.root.remove(entry.group);
    disposeGroup(entry.group);
    this.loaded.delete(key);
    this._fireChunkUnloaded(cx, cy, entry.chunk);
  }

  streamAround(cx, cy) {
    const needed = new Set();
    for (let dy = -STREAM_RADIUS; dy <= STREAM_RADIUS; dy++) {
      for (let dx = -STREAM_RADIUS; dx <= STREAM_RADIUS; dx++) {
        needed.add(`${cx + dx},${cy + dy}`);
      }
    }
    for (const key of [...this.loaded.keys()]) {
      if (!needed.has(key)) this._unloadKey(key);
    }
    this._pendingChunks = this._pendingChunks.filter((k) => needed.has(k) && !this.loaded.has(k));

    const missing = [];
    for (const key of needed) {
      if (this.loaded.has(key)) continue;
      if (this._pendingChunks.includes(key)) continue;
      const [ccx, ccy] = key.split(',').map(Number);
      missing.push({ key, dist: Math.abs(ccx - cx) + Math.abs(ccy - cy) });
    }
    missing.sort((a, b) => a.dist - b.dist);
    for (const m of missing) this._pendingChunks.push(m.key);

    if (this._readyMesh && !needed.has(this._readyMesh.key)) this._readyMesh = null;
    if (this._meshInFlight && !needed.has(this._meshInFlight.key)) this._meshInFlight.drop = true;

    const pin = new Set(this.loaded.keys());
    for (const k of this._pendingChunks) pin.add(k);
    if (this._meshInFlight) pin.add(this._meshInFlight.key);
    if (this._readyMesh) pin.add(this._readyMesh.key);
    this.generator.prune(cx, cy, 3, pin);

    // Bootstrap: mesh the player's chunk immediately (one chunk only)
    if (this.loaded.size === 0 && this._pendingChunks.length) {
      this._startMesh(this._pendingChunks.shift(), true);
      this._presentReady();
    }
  }

  _buildPendingChunks() {
    if (this._readyMesh) this._presentReady();
    if (this._workerBusy || this._meshInFlight) return;
    while (this._pendingChunks.length) {
      const key = this._pendingChunks[0];
      if (this.loaded.has(key)) {
        this._pendingChunks.shift();
        continue;
      }
      this._pendingChunks.shift();
      this._startMesh(key, !this._workerOk);
      if (this._readyMesh) this._presentReady();
      return;
    }
  }

  _startMesh(key, sync) {
    const [ccx, ccy] = key.split(',').map(Number);
    // Neighbor DATA first so doorway faces are not sealed with fake walls.
    this.generator.getChunk(ccx - 1, ccy);
    this.generator.getChunk(ccx + 1, ccy);
    this.generator.getChunk(ccx, ccy - 1);
    this.generator.getChunk(ccx, ccy + 1);
    if (this.loaded.has(key)) this._unloadKey(key);

    const chunk = this.generator.getChunk(ccx, ccy);
    const t0 = performance.now();
    const payload = this.mesher.prepare(chunk);
    if (sync || !this._workerOk || !this._worker) {
      const parts = buildChunkParts(payload);
      this._readyMesh = {
        key,
        chunk,
        parts,
        lights: payload.lights,
        computeMs: performance.now() - t0,
        epoch: this._meshEpoch,
      };
      return;
    }
    this._workerBusy = true;
    this._meshInFlight = {
      key,
      chunk,
      lights: payload.lights,
      epoch: this._meshEpoch,
      drop: false,
    };
    this._worker.postMessage({ type: 'build', key, epoch: this._meshEpoch, payload });
  }

  _onMeshResult(msg) {
    this._workerBusy = false;
    const job = this._meshInFlight;
    this._meshInFlight = null;
    if (!msg || msg.epoch !== this._meshEpoch || !job || job.key !== msg.key || job.drop) return;
    if (msg.type === 'error') {
      console.warn('[world] chunk build failed', msg.message);
      const payload = this.mesher.prepare(job.chunk);
      this._readyMesh = {
        key: job.key,
        chunk: job.chunk,
        parts: buildChunkParts(payload),
        lights: job.lights,
        computeMs: 0,
        epoch: job.epoch,
      };
      return;
    }
    this._readyMesh = {
      key: job.key,
      chunk: job.chunk,
      parts: msg.parts,
      lights: job.lights,
      computeMs: msg.computeMs || 0,
      epoch: job.epoch,
    };
  }

  _presentReady() {
    const job = this._readyMesh;
    if (!job) return;
    this._readyMesh = null;
    if (job.epoch !== this._meshEpoch) return;
    if (this.loaded.has(job.key)) return;
    const t0 = performance.now();
    const built = this.mesher.assemble(job.chunk, job.parts, job.lights);
    this.lastUploadMs = performance.now() - t0;
    this.lastComputeMs = job.computeMs || 0;
    this.lastMeshMs = this.lastComputeMs + this.lastUploadMs;
    built.chunk = job.chunk;
    this.root.add(built.group);
    this.loaded.set(job.key, built);
    if (this.runtimeDecorEnabled && this.runtimeDecorCallback) {
      this.runtimeDecorCallback({ world: this, chunk: job.chunk, group: built.group });
    }
    const [cx, cy] = job.key.split(',').map(Number);
    this._fireChunkLoaded(job.chunk, cx, cy);
    this._rebuildLightPointList();
  }

  _failWorker() {
    this._workerOk = false;
    if (this._worker) {
      try { this._worker.terminate(); } catch (_) { /* already gone */ }
      this._worker = null;
    }
    const job = this._meshInFlight;
    this._meshInFlight = null;
    this._workerBusy = false;
    if (!job || job.drop || job.epoch !== this._meshEpoch) return;
    const t0 = performance.now();
    const payload = this.mesher.prepare(job.chunk);
    this._readyMesh = {
      key: job.key,
      chunk: job.chunk,
      parts: buildChunkParts(payload),
      lights: job.lights || payload.lights,
      computeMs: performance.now() - t0,
      epoch: job.epoch,
    };
  }

  _rebuildLightPointList() {
    this._allLightPoints = [];
    for (const entry of this.loaded.values()) {
      if (entry.lightPoints) this._allLightPoints.push(...entry.lightPoints);
    }
  }

  _updateLightPool(playerPos, dt) {
    const pl = this.lightPool[0];
    if (!pl) return;
    let target = 0;
    if (this._directorFlicker > 0) {
      const near = this.nearestWorkingLight(playerPos);
      if (near) {
        pl.position.set(near.x, near.y, near.z);
        target = pl.userData.baseIntensity * (Math.sin(this.clock * 40) > 0 ? 0.15 : 1);
      }
      this._directorFlicker -= dt;
    }
    pl.userData.targetIntensity = target;
    const k = 1 - Math.exp(-10 * (dt || 0.016));
    pl.intensity += (target - pl.intensity) * k;
  }

  flickerNearest() {
    this._directorFlicker = 0.55;
  }

  nearestWorkingLight(pos) {
    let best = null;
    let bestD = Infinity;
    for (const p of this._allLightPoints) {
      const d = (p.x - pos.x) * (p.x - pos.x) + (p.z - pos.z) * (p.z - pos.z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (!best) return null;
    return { x: best.x, y: best.y, z: best.z, dist: Math.sqrt(bestD), flicker: best.flicker };
  }

  paintBakeObject(obj) {
    paintBakeTree(obj, this._allLightPoints);
  }

  createPropPlacementSystem(config = {}) {
    return new PropPlacementSystem({
      scene: this.scene,
      surfaceMeshes: this.getPlacementSurfaceMeshes(),
      zones: this.getPlacementZones(),
      ...config,
    });
  }

  configureRuntimeDecor({ enabled = false, callback = null } = {}) {
    this.runtimeDecorEnabled = !!enabled;
    this.runtimeDecorCallback = typeof callback === 'function' ? callback : null;
  }

  getPlacementSurfaceMeshes() {
    const out = [];
    this.root.traverse((obj) => {
      if (!obj.isMesh) return;
      const mat = obj.material;
      if (mat?.transparent && mat.opacity < 0.6) return;
      out.push(obj);
    });
    return out;
  }

  getPlacementZones() {
    const perZone = new Map();
    for (const entry of this.loaded.values()) {
      const chunk = entry.chunk;
      if (!chunk) continue;
      const zoneId = chunk.zone?.id || 'default';
      const min = new THREE.Vector3(
        chunk.cx * CHUNK_CELLS * CELL_SIZE,
        -0.5,
        chunk.cy * CHUNK_CELLS * CELL_SIZE,
      );
      const max = new THREE.Vector3(
        (chunk.cx + 1) * CHUNK_CELLS * CELL_SIZE,
        6.5,
        (chunk.cy + 1) * CHUNK_CELLS * CELL_SIZE,
      );
      const box = new THREE.Box3(min, max);
      if (!perZone.has(zoneId)) perZone.set(zoneId, box);
      else perZone.get(zoneId).union(box);
    }
    const zones = {};
    for (const [id, bounds] of perZone.entries()) {
      zones[id] = { id, bounds };
    }
    return zones;
  }

  getPlacementDebugSnapshot() {
    const out = [];
    for (const entry of this.loaded.values()) {
      const chunk = entry.chunk;
      if (!chunk?.placementDebug) continue;
      out.push({
        cx: chunk.cx,
        cy: chunk.cy,
        zone: chunk.zone?.id || 'unknown',
        debug: chunk.placementDebug,
      });
    }
    return out;
  }

  nearestPocket(wx, wz) {
    let best = null;
    let bestEdge = Infinity;
    for (const entry of this.loaded.values()) {
      const chunk = entry.chunk;
      if (!chunk?.pockets?.length) continue;
      const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
      const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
      for (const p of chunk.pockets) {
        const x = originX + (p.x + 0.5) * CELL_SIZE;
        const z = originZ + (p.y + 0.5) * CELL_SIZE;
        const dist = Math.hypot(wx - x, wz - z);
        const hw = p.hw ?? 1.3;
        const edgeDist = dist - hw;
        if (edgeDist < bestEdge) {
          bestEdge = edgeDist;
          best = { x, z, hw, deep: p.deep ?? 5, dist, edgeDist };
        }
      }
    }
    return best;
  }

  rebuildChunk(cx, cy) {
    const key = `${cx},${cy}`;
    if (!this.loaded.has(key)) return;
    this._unloadKey(key);
    this._startMesh(key, true);
    this._presentReady();
  }

  applyCellOverride(gx, gy, value) {
    this.generator.setOverride(gx, gy, value);
    const cx = Math.floor(gx / CHUNK_CELLS);
    const cy = Math.floor(gy / CHUNK_CELLS);
    const chunk = this.generator.chunks.get(`${cx},${cy}`);
    if (chunk) {
      const lx = ((gx % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS;
      const ly = ((gy % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS;
      chunk.cells[ly * CHUNK_CELLS + lx] = value;
    }
    if (this.loaded.has(`${cx},${cy}`)) this.rebuildChunk(cx, cy);
  }

  breakLightAt(wx, wz) {
    let best = null;
    let bestD = Infinity;
    for (const entry of this.loaded.values()) {
      const chunk = entry.chunk;
      if (!chunk?.lights) continue;
      const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
      const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
      for (const l of chunk.lights) {
        if (l.broken) continue;
        const x = originX + l.x * CELL_SIZE;
        const z = originZ + l.y * CELL_SIZE;
        const d = (x - wx) * (x - wx) + (z - wz) * (z - wz);
        if (d < bestD) {
          bestD = d;
          best = { l, chunk };
        }
      }
    }
    if (!best) return false;
    best.l.broken = true;
    this.rebuildChunk(best.chunk.cx, best.chunk.cy);
    return true;
  }

  breakFarLight(pgx, pgy, minCells = 6) {
    const px = pgx * CELL_SIZE + CELL_SIZE / 2;
    const pz = pgy * CELL_SIZE + CELL_SIZE / 2;
    let best = null;
    let bestScore = -1;
    for (const entry of this.loaded.values()) {
      const chunk = entry.chunk;
      if (!chunk?.lights) continue;
      const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
      const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
      for (const l of chunk.lights) {
        if (l.broken) continue;
        const x = originX + l.x * CELL_SIZE;
        const z = originZ + l.y * CELL_SIZE;
        const dist = Math.hypot(x - px, z - pz);
        if (dist < minCells * CELL_SIZE) continue;
        if (dist > bestScore) {
          bestScore = dist;
          best = { l, chunk };
        }
      }
    }
    if (!best) return false;
    best.l.broken = true;
    this.rebuildChunk(best.chunk.cx, best.chunk.cy);
    return true;
  }

  trySealCell(gx, gy) {
    const cx = Math.floor(gx / CHUNK_CELLS);
    const cy = Math.floor(gy / CHUNK_CELLS);
    if (!this.generator.chunks.has(`${cx},${cy}`)) return false;
    if (this.generator.getCell(gx, gy) === WALL) return false;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const nbs = dirs.filter(([dx, dy]) => this.generator.isWalkable(gx + dx, gy + dy));
    if (nbs.length < 1 || nbs.length > 2) return false;
    for (const [dx, dy] of nbs) {
      const nx = gx + dx, ny = gy + dy;
      let other = 0;
      for (const [ox, oy] of dirs) {
        if (nx + ox === gx && ny + oy === gy) continue;
        if (this.generator.isWalkable(nx + ox, ny + oy)) other++;
      }
      if (other < 1) return false;
    }
    this.applyCellOverride(gx, gy, WALL);
    return true;
  }

  sealFarAlcove(pgx, pgy, minDist = 6) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const entry of this.loaded.values()) {
      const chunk = entry.chunk;
      if (!chunk) continue;
      const size = chunk.size;
      for (let y = 1; y < size - 1; y++) {
        for (let x = 1; x < size - 1; x++) {
          if (chunk.cells[y * size + x] === WALL) continue;
          const gx = chunk.cx * CHUNK_CELLS + x;
          const gy = chunk.cy * CHUNK_CELLS + y;
          if (Math.hypot(gx - pgx, gy - pgy) < minDist) continue;
          let n = 0;
          for (const [dx, dy] of dirs) {
            if (this.generator.isWalkable(gx + dx, gy + dy)) n++;
          }
          if (n === 1 && this.trySealCell(gx, gy)) return true;
        }
      }
    }
    return false;
  }

  dispose() {
    this._meshEpoch++;
    this._meshInFlight = null;
    this._readyMesh = null;
    this._workerBusy = false;
    if (this._worker) {
      try { this._worker.terminate(); } catch (_) { /* already gone */ }
      this._worker = null;
    }
    this._workerOk = false;
    for (const key of [...this.loaded.keys()]) this._unloadKey(key);
    for (const pl of this.lightPool) {
      this.scene.remove(pl);
    }
    this.scene.remove(this.root);
    this._chunkLoadedCbs = [];
    this._chunkUnloadedCbs = [];
  }

  isWalkableLoaded(wx, wz) {
    const gx = Math.floor(wx / CELL_SIZE);
    const gy = Math.floor(wz / CELL_SIZE);
    const cx = Math.floor(gx / CHUNK_CELLS);
    const cy = Math.floor(gy / CHUNK_CELLS);
    const key = `${cx},${cy}`;
    if (!this.generator.chunks.has(key)) return false;
    const chunk = this.generator.chunks.get(key);
    const lx = ((gx % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS;
    const ly = ((gy % CHUNK_CELLS) + CHUNK_CELLS) % CHUNK_CELLS;
    return chunk.cells[ly * CHUNK_CELLS + lx] !== WALL
      && !this._hitsColumn(wx, wz, 0.32)
      && !this._hitsPocket(wx, wz, 0.32);
  }

  _hitsColumn(wx, wz, extraR = 0) {
    const gx = Math.floor(wx / CELL_SIZE);
    const gy = Math.floor(wz / CELL_SIZE);
    const pcx = Math.floor(gx / CHUNK_CELLS);
    const pcy = Math.floor(gy / CHUNK_CELLS);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.generator.chunks.get(`${pcx + dx},${pcy + dy}`);
        if (!chunk || !chunk.columns || !chunk.columns.length) continue;
        const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
        const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
        for (const col of chunk.columns) {
          const cx = originX + (col.x + 0.5) * CELL_SIZE;
          const cz = originZ + (col.y + 0.5) * CELL_SIZE;
          const hw = (col.hw ?? 0.42) + extraR;
          if (Math.abs(wx - cx) <= hw && Math.abs(wz - cz) <= hw) return true;
        }
      }
    }
    return false;
  }

  _hitsPocket(wx, wz, extraR = 0) {
    const gx = Math.floor(wx / CELL_SIZE);
    const gy = Math.floor(wz / CELL_SIZE);
    const pcx = Math.floor(gx / CHUNK_CELLS);
    const pcy = Math.floor(gy / CHUNK_CELLS);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.generator.chunks.get(`${pcx + dx},${pcy + dy}`);
        if (!chunk || !chunk.pockets || !chunk.pockets.length) continue;
        const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
        const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
        for (const p of chunk.pockets) {
          const cx = originX + (p.x + 0.5) * CELL_SIZE;
          const cz = originZ + (p.y + 0.5) * CELL_SIZE;
          const hw = (p.hw ?? 1.3) + extraR;
          if (Math.abs(wx - cx) <= hw && Math.abs(wz - cz) <= hw) return true;
        }
      }
    }
    return false;
  }

  _separateColumns(px, pz, r) {
    const gx = Math.floor(px / CELL_SIZE);
    const gy = Math.floor(pz / CELL_SIZE);
    const pcx = Math.floor(gx / CHUNK_CELLS);
    const pcy = Math.floor(gy / CHUNK_CELLS);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.generator.chunks.get(`${pcx + dx},${pcy + dy}`);
        if (!chunk || !chunk.columns || !chunk.columns.length) continue;
        const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
        const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
        for (const col of chunk.columns) {
          const cx = originX + (col.x + 0.5) * CELL_SIZE;
          const cz = originZ + (col.y + 0.5) * CELL_SIZE;
          const hw = col.hw ?? 0.42;
          const minX = cx - hw, maxX = cx + hw;
          const minZ = cz - hw, maxZ = cz + hw;
          const closestX = Math.max(minX, Math.min(px, maxX));
          const closestZ = Math.max(minZ, Math.min(pz, maxZ));
          const ddx = px - closestX;
          const ddz = pz - closestZ;
          const distSq = ddx * ddx + ddz * ddz;
          if (distSq >= r * r) continue;
          if (distSq > 1e-10) {
            const dist = Math.sqrt(distSq);
            const overlap = r - dist;
            px += (ddx / dist) * overlap;
            pz += (ddz / dist) * overlap;
          } else {
            const toLeft = px - minX, toRight = maxX - px;
            const toTop = pz - minZ, toBottom = maxZ - pz;
            const minPen = Math.min(toLeft, toRight, toTop, toBottom);
            if (minPen === toLeft) px = minX - r;
            else if (minPen === toRight) px = maxX + r;
            else if (minPen === toTop) pz = minZ - r;
            else pz = maxZ + r;
          }
        }
      }
    }
    return { x: px, z: pz };
  }

  _separatePockets(px, pz, r) {
    const gx = Math.floor(px / CELL_SIZE);
    const gy = Math.floor(pz / CELL_SIZE);
    const pcx = Math.floor(gx / CHUNK_CELLS);
    const pcy = Math.floor(gy / CHUNK_CELLS);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.generator.chunks.get(`${pcx + dx},${pcy + dy}`);
        if (!chunk || !chunk.pockets || !chunk.pockets.length) continue;
        const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
        const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
        for (const p of chunk.pockets) {
          const cx = originX + (p.x + 0.5) * CELL_SIZE;
          const cz = originZ + (p.y + 0.5) * CELL_SIZE;
          const hw = p.hw ?? 1.3;
          const minX = cx - hw, maxX = cx + hw;
          const minZ = cz - hw, maxZ = cz + hw;
          const closestX = Math.max(minX, Math.min(px, maxX));
          const closestZ = Math.max(minZ, Math.min(pz, maxZ));
          const ddx = px - closestX;
          const ddz = pz - closestZ;
          const distSq = ddx * ddx + ddz * ddz;
          if (distSq >= r * r) continue;
          if (distSq > 1e-10) {
            const dist = Math.sqrt(distSq);
            const overlap = r - dist;
            px += (ddx / dist) * overlap;
            pz += (ddz / dist) * overlap;
          } else {
            const toLeft = px - minX, toRight = maxX - px;
            const toTop = pz - minZ, toBottom = maxZ - pz;
            const minPen = Math.min(toLeft, toRight, toTop, toBottom);
            if (minPen === toLeft) px = minX - r;
            else if (minPen === toRight) px = maxX + r;
            else if (minPen === toTop) pz = minZ - r;
            else pz = maxZ + r;
          }
        }
      }
    }
    return { x: px, z: pz };
  }

  _solidBoxes(gx, gy) {
    const minX = gx * CELL_SIZE;
    const minZ = gy * CELL_SIZE;
    const full = { minX, maxX: minX + CELL_SIZE, minZ, maxZ: minZ + CELL_SIZE };
    const ccx = Math.floor(gx / CHUNK_CELLS);
    const ccy = Math.floor(gy / CHUNK_CELLS);
    const chunk = this.generator.chunks.get(`${ccx},${ccy}`);
    if (!chunk?.exits?.length) return [full];
    const lx = gx - ccx * CHUNK_CELLS;
    const ly = gy - ccy * CHUNK_CELLS;
    for (const e of chunk.exits) {
      const dx = Math.round(Math.sin(e.yaw || 0));
      const dy = Math.round(Math.cos(e.yaw || 0));
      if (e.lx + dx !== lx || e.ly + dy !== ly) continue;
      return elevatorShaftBoxes(minX, minZ, dx, dy, CELL_SIZE);
    }
    return [full];
  }

  resolveCollision(pos, radius) {
    const r = radius + 0.06;
    const separate = (px, pz) => {
      const gx = Math.floor(px / CELL_SIZE);
      const gy = Math.floor(pz / CELL_SIZE);
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const cx = gx + ox;
          const cy = gy + oy;
          if (this.generator.isWalkable(cx, cy)) continue;
          const boxes = this._solidBoxes(cx, cy);
          for (const box of boxes) {
            const next = pushOutOfAabb(px, pz, box, r);
            if (next) { px = next.x; pz = next.z; }
          }
        }
      }
      return { x: px, z: pz };
    };
    let p = separate(pos.x, pos.z);
    p = separate(p.x, p.z);
    p = this._separateColumns(p.x, p.z, r);
    p = this._separateColumns(p.x, p.z, r);
    p = this._separatePockets(p.x, p.z, r);
    p = this._separatePockets(p.x, p.z, r);
    p = this._separateFurniture(p.x, p.z, r);
    p = this._separateFurniture(p.x, p.z, r);
    p = this._separateElevators(p.x, p.z, r);
    p = this._separateElevators(p.x, p.z, r);
    return p;
  }

  _separateFurniture(px, pz, r) {
    const gx = Math.floor(px / CELL_SIZE);
    const gy = Math.floor(pz / CELL_SIZE);
    const pcx = Math.floor(gx / CHUNK_CELLS);
    const pcy = Math.floor(gy / CHUNK_CELLS);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.generator.chunks.get(`${pcx + dx},${pcy + dy}`);
        const furniture = chunk?.furniture;
        if (!furniture?.length) continue;
        const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
        const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
        const n = Math.min(furniture.length, FURNITURE_CAP);
        for (let i = 0; i < n; i++) {
          const f = furniture[i];
          const fp = propFootprint(f.type);
          const yaw = furnitureYaw(this.mesher.seed, chunk.cx, chunk.cy, furniture, i);
          const next = pushCircleFromOBB(
            px, pz,
            originX + f.x * CELL_SIZE,
            originZ + f.y * CELL_SIZE,
            yaw, fp.w / 2, fp.d / 2, r,
          );
          if (next) { px = next.x; pz = next.z; }
        }
      }
    }
    return { x: px, z: pz };
  }

  _separateElevators(px, pz, r) {
    const gx = Math.floor(px / CELL_SIZE);
    const gy = Math.floor(pz / CELL_SIZE);
    const pcx = Math.floor(gx / CHUNK_CELLS);
    const pcy = Math.floor(gy / CHUNK_CELLS);
    const walls = elevatorWalls();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.generator.chunks.get(`${pcx + dx},${pcy + dy}`);
        if (!chunk?.exits?.length) continue;
        const originX = chunk.cx * CHUNK_CELLS * CELL_SIZE;
        const originZ = chunk.cy * CHUNK_CELLS * CELL_SIZE;
        for (const e of chunk.exits) {
          const yaw = e.yaw || 0;
          const center = elevatorCenter(
            originX + (e.lx + 0.5) * CELL_SIZE,
            originZ + (e.ly + 0.5) * CELL_SIZE,
            yaw,
            CELL_SIZE,
          );
          const cabX = center.x;
          const cabZ = center.z;
          for (const wall of walls) {
            const off = localOffset(wall.lx, wall.lz, yaw);
            const next = pushCircleFromOBB(
              px, pz, cabX + off.x, cabZ + off.z, yaw, wall.hw, wall.hd, r,
            );
            if (next) { px = next.x; pz = next.z; }
          }
        }
      }
    }
    return { x: px, z: pz };
  }

  isWalkable(wx, wz) {
    const gx = Math.floor(wx / CELL_SIZE);
    const gy = Math.floor(wz / CELL_SIZE);
    return this.generator.isWalkable(gx, gy);
  }

  // Tight spawn search — only force-generate chunk (0,0)
  findSpawn() {
    this.generator.getChunk(0, 0);
    const isGood = (gx, gy) => {
      if (!this.generator.isWalkable(gx, gy)) return false;
      let open = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (this.generator.isWalkable(gx + dx, gy + dy)) open++;
        }
      }
      return open >= 3;
    };
    for (let r = 0; r < 16; r++) {
      for (let gy = -r; gy <= r; gy++) {
        for (let gx = -r; gx <= r; gx++) {
          if (r > 0 && Math.abs(gx) !== r && Math.abs(gy) !== r) continue;
          if (isGood(gx, gy)) {
            const c = this.generator.cellCenterWorld(gx, gy);
            return new THREE.Vector3(c.x, 0, c.z);
          }
        }
      }
    }
    const c = this.generator.cellCenterWorld(6, 6);
    return new THREE.Vector3(c.x, 0, c.z);
  }
}

function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry && !obj.geometry.userData?.shared) obj.geometry.dispose();
    const mat = obj.material;
    if (mat?.userData?.owned) {
      mat.map?.dispose();
      mat.dispose();
    }
  });
}

function pushCircleFromOBB(px, pz, cx, cz, yaw, hw, hd, r) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const dx = px - cx;
  const dz = pz - cz;
  let lx = dx * c - dz * s;
  let lz = dx * s + dz * c;
  const closestX = Math.max(-hw, Math.min(lx, hw));
  const closestZ = Math.max(-hd, Math.min(lz, hd));
  const ddx = lx - closestX;
  const ddz = lz - closestZ;
  const distSq = ddx * ddx + ddz * ddz;
  if (distSq >= r * r) return null;
  if (distSq > 1e-10) {
    const dist = Math.sqrt(distSq);
    const overlap = r - dist;
    lx += (ddx / dist) * overlap;
    lz += (ddz / dist) * overlap;
  } else {
    const toLeft = lx + hw;
    const toRight = hw - lx;
    const toTop = lz + hd;
    const toBottom = hd - lz;
    const minPen = Math.min(toLeft, toRight, toTop, toBottom);
    if (minPen === toLeft) lx = -hw - r;
    else if (minPen === toRight) lx = hw + r;
    else if (minPen === toTop) lz = -hd - r;
    else lz = hd + r;
  }
  return {
    x: cx + (lx * c + lz * s),
    z: cz + (-lx * s + lz * c),
  };
}
