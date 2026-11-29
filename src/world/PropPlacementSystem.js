import * as THREE from 'three';

const TMP_V3_A = new THREE.Vector3();
const TMP_V3_B = new THREE.Vector3();
const TMP_V3_C = new THREE.Vector3();
const TMP_Q = new THREE.Quaternion();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

function rngFloat(rng) {
  return typeof rng === 'function' ? rng() : Math.random();
}

function rngRange(rng, min, max) {
  return min + (max - min) * rngFloat(rng);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function distanceXZ(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.hypot(dx, dz);
}

function quatFromUpAndForward(normal, forwardHint) {
  const up = TMP_V3_A.copy(normal).normalize();
  const fwd = TMP_V3_B.copy(forwardHint || new THREE.Vector3(0, 0, 1));
  fwd.addScaledVector(up, -fwd.dot(up));
  if (fwd.lengthSq() < 1e-6) {
    fwd.set(1, 0, 0).addScaledVector(up, -up.x).normalize();
  } else {
    fwd.normalize();
  }
  const right = TMP_V3_C.crossVectors(fwd, up).normalize();
  const basis = new THREE.Matrix4().makeBasis(right, up, fwd);
  return TMP_Q.setFromRotationMatrix(basis).clone();
}

function boundsFromZone(zone) {
  if (zone.bounds?.isBox3) return zone.bounds.clone();
  if (Array.isArray(zone.bounds) && zone.bounds.length === 2) {
    return new THREE.Box3(zone.bounds[0].clone(), zone.bounds[1].clone());
  }
  if (zone.min && zone.max) return new THREE.Box3(zone.min.clone(), zone.max.clone());
  throw new Error(`Zone "${zone.id || 'unknown'}" is missing bounds`);
}

export class PropPlacementSystem {
  constructor(config = {}) {
    this.scene = config.scene || null;
    this.surfaceMeshes = config.surfaceMeshes || [];
    this.propSets = config.propSets || {};
    this.zones = config.zones || {};
    this.clearAreas = config.clearAreas || [];
    this.walkwaySegments = config.walkwaySegments || [];
    this.spawnPoints = config.spawnPoints || [];
    this.interactivePoints = config.interactivePoints || [];
    this.playerPath = config.playerPath || [];
    this.propFactory = config.propFactory || null;
    this.propRadiusResolver = config.propRadiusResolver || (() => 0.5);
    this.zonePropRules = config.zonePropRules || {};
    this.rng = config.rng || Math.random;
    this.maxPlacementAttempts = config.maxPlacementAttempts ?? 60;
    this.maxPoissonAttempts = config.maxPoissonAttempts ?? 24;

    this.raycaster = new THREE.Raycaster();
    this.placed = [];
    this.debug = {
      enabled: !!config.debug?.enabled,
      root: new THREE.Group(),
      materials: {
        accepted: new THREE.MeshBasicMaterial({ color: 0x22cc66, wireframe: true }),
        rejected: new THREE.MeshBasicMaterial({ color: 0xcc3344, wireframe: true }),
        zone: new THREE.LineBasicMaterial({ color: 0x4488ff }),
      },
    };
    this.debug.root.name = 'prop-placement-debug';
    if (this.debug.enabled && this.scene) this.scene.add(this.debug.root);
    if (this.debug.enabled) this._drawZoneBounds();
  }

  setSurfaceMeshes(meshes) {
    this.surfaceMeshes = meshes || [];
  }

  setZones(zones) {
    this.zones = zones || {};
    if (this.debug.enabled) {
      this._clearDebug();
      this._drawZoneBounds();
    }
  }

  clearPlaced() {
    this.placed = [];
    this._clearDebugMarkers();
  }

  pickPropForZone(zoneId) {
    const rule = this.zonePropRules[zoneId];
    if (!rule || !rule.length) return null;
    const sum = rule.reduce((acc, item) => acc + (item.weight || 0), 0);
    if (sum <= 0) return rule[0]?.type || null;
    let t = rngRange(this.rng, 0, sum);
    for (const item of rule) {
      t -= item.weight || 0;
      if (t <= 0) return item.type;
    }
    return rule[rule.length - 1].type;
  }

  placeScattered(propType, zoneId, density = 0.04, minSpacing = 1.5, options = {}) {
    const zone = this._zoneOrThrow(zoneId);
    const bounds = boundsFromZone(zone);
    const area = Math.max(0.0001, (bounds.max.x - bounds.min.x) * (bounds.max.z - bounds.min.z));
    const target = Math.max(1, Math.floor(area * density));
    const points = this._poissonSample(zone, minSpacing, target, options);
    const out = [];
    for (const p of points) {
      const type = propType || this.pickPropForZone(zoneId);
      if (!type) continue;
      const placed = this._tryPlaceType(type, zone, p, options);
      if (placed) out.push(placed);
    }
    return out;
  }

  placeCluster(anchorType, surroundingTypes = [], zoneId, options = {}) {
    const zone = this._zoneOrThrow(zoneId);
    const anchorSample = this._findValidSample(zone, options, null);
    if (!anchorSample) return null;

    const cluster = [];
    const anchor = this._tryPlaceType(anchorType, zone, anchorSample, {
      ...options,
      forceWallAlignment: !!options.anchorFacesWall,
    });
    if (!anchor) return null;
    cluster.push(anchor);

    const radial = options.clusterRadius ?? 1.8;
    const gap = options.clusterGap ?? 0.2;
    const startAngle = rngRange(this.rng, 0, Math.PI * 2);
    for (let i = 0; i < surroundingTypes.length; i++) {
      const type = surroundingTypes[i];
      const angle = startAngle + (i / Math.max(1, surroundingTypes.length)) * Math.PI * 2;
      const r = radial + rngRange(this.rng, -0.25, 0.25);
      const wanted = new THREE.Vector3(
        anchor.position.x + Math.cos(angle) * r,
        anchor.position.y + 2,
        anchor.position.z + Math.sin(angle) * r,
      );
      const sample = this._projectToSurface(wanted, zone);
      if (!sample) continue;
      const placed = this._tryPlaceType(type, zone, sample, {
        ...options,
        minClearance: (options.minClearance ?? 0) + gap,
      });
      if (placed) cluster.push(placed);
    }

    return cluster;
  }

  _zoneOrThrow(zoneId) {
    const zone = this.zones[zoneId];
    if (!zone) throw new Error(`Unknown zone "${zoneId}"`);
    return zone;
  }

  _poissonSample(zone, radius, targetCount, options) {
    const bounds = boundsFromZone(zone);
    const w = bounds.max.x - bounds.min.x;
    const h = bounds.max.z - bounds.min.z;
    const cell = radius / Math.sqrt(2);
    const cols = Math.max(1, Math.ceil(w / cell));
    const rows = Math.max(1, Math.ceil(h / cell));
    const grid = new Array(cols * rows).fill(null);
    const samples = [];
    const active = [];

    const toGrid = (x, z) => ({
      gx: clamp(Math.floor((x - bounds.min.x) / cell), 0, cols - 1),
      gz: clamp(Math.floor((z - bounds.min.z) / cell), 0, rows - 1),
    });

    const fits = (p) => {
      const g = toGrid(p.x, p.z);
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = g.gx + dx;
          const nz = g.gz + dz;
          if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
          const n = grid[nz * cols + nx];
          if (!n) continue;
          if (distanceXZ(n, p) < radius) return false;
        }
      }
      return true;
    };

    const addPoint = (p) => {
      const g = toGrid(p.x, p.z);
      grid[g.gz * cols + g.gx] = p;
      samples.push(p);
      active.push(p);
    };

    const seed = this._findValidSample(zone, options, null);
    if (!seed) return samples;
    addPoint(seed.position.clone());

    while (active.length && samples.length < targetCount) {
      const idx = Math.floor(rngFloat(this.rng) * active.length);
      const center = active[idx];
      let found = false;
      for (let i = 0; i < this.maxPoissonAttempts; i++) {
        const a = rngRange(this.rng, 0, Math.PI * 2);
        const rr = radius * (1 + rngFloat(this.rng));
        const x = center.x + Math.cos(a) * rr;
        const z = center.z + Math.sin(a) * rr;
        if (x < bounds.min.x || x > bounds.max.x || z < bounds.min.z || z > bounds.max.z) continue;
        const wanted = new THREE.Vector3(x, bounds.max.y + 3, z);
        const sample = this._projectToSurface(wanted, zone);
        if (!sample) continue;
        const p = sample.position;
        if (!fits(p)) continue;
        if (!this._isAllowedInZone(zone, p, options)) continue;
        addPoint(p.clone());
        found = true;
        break;
      }
      if (!found) active.splice(idx, 1);
    }

    return samples;
  }

  _findValidSample(zone, options, nearPos) {
    for (let i = 0; i < this.maxPlacementAttempts; i++) {
      const wanted = nearPos ? nearPos.clone() : this._sampleZonePoint(zone);
      const sample = this._projectToSurface(wanted, zone);
      if (!sample) continue;
      if (!this._isAllowedInZone(zone, sample.position, options)) continue;
      return sample;
    }
    return null;
  }

  _sampleZonePoint(zone) {
    const b = boundsFromZone(zone);
    return new THREE.Vector3(
      rngRange(this.rng, b.min.x, b.max.x),
      b.max.y + 3,
      rngRange(this.rng, b.min.z, b.max.z),
    );
  }

  _projectToSurface(abovePoint, zone) {
    if (!this.surfaceMeshes.length) return null;
    this.raycaster.set(abovePoint, new THREE.Vector3(0, -1, 0));
    this.raycaster.far = 300;
    const hits = this.raycaster.intersectObjects(this.surfaceMeshes, true);
    if (!hits.length) return null;
    for (const hit of hits) {
      if (!hit.point) continue;
      if (!this._pointInBounds(hit.point, boundsFromZone(zone))) continue;
      const n = hit.face?.normal
        ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
        : WORLD_UP.clone();
      return { position: hit.point.clone(), normal: n, hit };
    }
    return null;
  }

  _pointInBounds(point, bounds) {
    return point.x >= bounds.min.x && point.x <= bounds.max.x
      && point.z >= bounds.min.z && point.z <= bounds.max.z;
  }

  _isAllowedInZone(zone, point, options) {
    if (typeof zone.mask === 'function' && !zone.mask(point)) return false;
    const avoidR = options.keepClearRadius ?? zone.keepClearRadius ?? 0;
    if (avoidR > 0 && this._blockedByCriticalSpace(point, avoidR)) return false;
    if (this._insideAnyClearArea(point, options.minClearance ?? 0)) return false;
    return true;
  }

  _blockedByCriticalSpace(point, radius) {
    for (const p of this.spawnPoints) {
      if (distanceXZ(point, p) < radius) return true;
    }
    for (const p of this.interactivePoints) {
      if (distanceXZ(point, p) < radius) return true;
    }
    for (const segment of this.walkwaySegments) {
      const d = this._distanceToSegmentXZ(point, segment.a, segment.b);
      if (d < (segment.clearance ?? radius)) return true;
    }
    for (const p of this.playerPath) {
      if (distanceXZ(point, p) < radius) return true;
    }
    return false;
  }

  _distanceToSegmentXZ(p, a, b) {
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const apx = p.x - a.x;
    const apz = p.z - a.z;
    const d = abx * abx + abz * abz;
    if (d < 1e-6) return Math.hypot(apx, apz);
    const t = clamp((apx * abx + apz * abz) / d, 0, 1);
    const qx = a.x + abx * t;
    const qz = a.z + abz * t;
    return Math.hypot(p.x - qx, p.z - qz);
  }

  _insideAnyClearArea(point, extra) {
    for (const area of this.clearAreas) {
      const r = (area.radius || 0) + extra;
      if (distanceXZ(point, area.center) < r) return true;
    }
    return false;
  }

  _tryPlaceType(type, zone, sampleInput, options) {
    const sample = sampleInput?.normal
      ? sampleInput
      : { position: sampleInput.clone(), normal: WORLD_UP.clone() };
    const radius = this.propRadiusResolver(type);
    const clearance = options.minClearance ?? 0;
    const totalRadius = radius + clearance;
    if (this._hasPropCollision(sample.position, totalRadius)) {
      this._markRejected(sample.position, totalRadius);
      return null;
    }
    if (this._blockedByCriticalSpace(sample.position, totalRadius)) {
      this._markRejected(sample.position, totalRadius);
      return null;
    }

    const yaw = this._resolveYaw(type, zone, options, sample.position, sample.normal);
    const quat = quatFromUpAndForward(
      sample.normal,
      new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
    );
    const rec = {
      type,
      zoneId: zone.id,
      position: sample.position.clone(),
      normal: sample.normal.clone(),
      quaternion: quat,
      yaw,
      radius,
      object: null,
    };

    if (this.propFactory) {
      const obj = this.propFactory(type);
      if (obj) {
        obj.position.copy(rec.position);
        obj.quaternion.copy(rec.quaternion);
        rec.object = obj;
      }
    }
    this.placed.push(rec);
    this._markAccepted(sample.position, totalRadius);
    return rec;
  }

  _resolveYaw(type, zone, options, position, normal) {
    if (options.forceYaw != null) return options.forceYaw;
    const rule = options.rotationRules?.[type] || zone.rotationRules?.[type] || null;
    if (rule?.mode === 'wall' || options.forceWallAlignment) {
      const hint = this._estimateWallDirection(position, normal);
      const wallYaw = Math.atan2(hint.x, hint.z);
      const jitter = rule?.jitter ?? 0.16;
      return wallYaw + rngRange(this.rng, -jitter, jitter);
    }
    const min = rule?.min ?? 0;
    const max = rule?.max ?? Math.PI * 2;
    return rngRange(this.rng, min, max);
  }

  _estimateWallDirection(pos, normal) {
    const tangent = new THREE.Vector3(1, 0, 0).cross(normal).normalize();
    if (tangent.lengthSq() < 1e-5) tangent.set(0, 0, 1);
    if (!this.surfaceMeshes.length) return tangent;

    const left = pos.clone().addScaledVector(tangent, -0.5).addScaledVector(normal, 0.4);
    const right = pos.clone().addScaledVector(tangent, 0.5).addScaledVector(normal, 0.4);
    const l = this._projectToSurface(left, { id: 'tmp', bounds: this._globalBounds() });
    const r = this._projectToSurface(right, { id: 'tmp', bounds: this._globalBounds() });
    if (l && r) return r.position.clone().sub(l.position).normalize();
    return tangent;
  }

  _globalBounds() {
    const b = new THREE.Box3();
    for (const z of Object.values(this.zones)) b.union(boundsFromZone(z));
    return b;
  }

  _hasPropCollision(position, radius) {
    for (const p of this.placed) {
      const min = p.radius + radius;
      if (distanceXZ(position, p.position) < min) return true;
    }
    return false;
  }

  _clearDebug() {
    this._clearDebugMarkers();
    this._drawZoneBounds();
  }

  _clearDebugMarkers() {
    for (let i = this.debug.root.children.length - 1; i >= 0; i--) {
      const c = this.debug.root.children[i];
      if (c.userData?.zoneHelper) continue;
      this.debug.root.remove(c);
    }
  }

  _drawZoneBounds() {
    if (!this.debug.enabled) return;
    for (const zone of Object.values(this.zones)) {
      const box = boundsFromZone(zone);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y || 0.2, size.z));
      const line = new THREE.LineSegments(geo, this.debug.materials.zone);
      line.position.copy(center);
      line.userData.zoneHelper = true;
      this.debug.root.add(line);
    }
  }

  _markAccepted(position, radius) {
    if (!this.debug.enabled) return;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.08, radius), 8, 6),
      this.debug.materials.accepted,
    );
    mesh.position.copy(position);
    this.debug.root.add(mesh);
  }

  _markRejected(position, radius) {
    if (!this.debug.enabled) return;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.08, radius), 8, 6),
      this.debug.materials.rejected,
    );
    mesh.position.copy(position);
    this.debug.root.add(mesh);
  }
}
