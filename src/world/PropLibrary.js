import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/addons/loaders/GLTFLoader.js';
import { SeededRandom } from '../core/Random.js';
import { CLOTH, FURNITURE_CAP, METAL, PROP_SPECS } from './propCatalog.js';

export { FURNITURE_CAP };

const FALLBACK = {
  chair: { w: 0.5, d: 0.5 },
  table: { w: 1.28, d: 0.78 },
  vending: { w: 0.95, d: 0.78 },
  plant: { w: 0.46, d: 0.46 },
  plantDead: { w: 0.46, d: 0.46 },
  valve: { w: 0.32, d: 0.32 },
  shelf: { w: 1.35, d: 0.42 },
  cooler: { w: 0.42, d: 0.4 },
  mattress: { w: 1.6, d: 0.9 },
  cabinet: { w: 0.85, d: 0.52 },
};

const templates = new Map();
let loading = null;

function modelUrl(file) {
  return new URL(file, import.meta.url).href;
}

function fitScene(scene, height) {
  const root = new THREE.Group();
  root.add(scene);
  root.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  const scale = size.y > 1e-4 ? height / size.y : 1;
  scene.scale.setScalar(scale);
  scene.updateMatrixWorld(true);
  const fitted = new THREE.Box3().setFromObject(root);
  const center = fitted.getCenter(new THREE.Vector3());
  scene.position.x -= center.x;
  scene.position.z -= center.z;
  scene.position.y -= fitted.min.y;
  scene.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    obj.geometry.userData.shared = true;
    obj.castShadow = false;
    obj.receiveShadow = false;
  });
  const box = new THREE.Box3().setFromObject(root);
  root.userData.modelProp = true;
  return {
    object: root,
    footprint: {
      w: Math.max(0.2, box.max.x - box.min.x),
      d: Math.max(0.2, box.max.z - box.min.z),
    },
  };
}

function applyPalette(entry, palette) {
  const object = entry.object.clone(true);
  let hits = 0;
  const keys = Object.keys(palette).sort((a, b) => b.length - a.length);
  object.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    const next = list.map((src) => {
      const mat = src.clone();
      const name = mat.name || '';
      for (const key of keys) {
        if (name === key && mat.color) {
          mat.color.setHex(palette[key]);
          hits += 1;
          break;
        }
      }
      return mat;
    });
    obj.material = Array.isArray(obj.material) ? next : next[0];
  });
  if (!hits) return null;
  object.userData.modelProp = true;
  return { object, footprint: entry.footprint };
}

function deaden(plant) {
  const object = plant.object.clone(true);
  object.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    const next = list.map((src) => {
      const mat = src.clone();
      if (mat.color) {
        const plantish = (src.name || '').toLowerCase().includes('plant') || mat.color.g > mat.color.r * 1.15;
        if (plantish) mat.color.setRGB(0.32, 0.24, 0.12);
        else mat.color.multiplyScalar(0.7);
      }
      return mat;
    });
    obj.material = Array.isArray(obj.material) ? next : next[0];
  });
  object.userData.modelProp = true;
  return { object, footprint: plant.footprint };
}

export function preloadProps() {
  if (loading) return loading;
  const loader = new GLTFLoader();
  loading = Promise.all(PROP_SPECS.map(async (spec) => {
    try {
      const gltf = await loader.loadAsync(modelUrl(spec.file));
      const fitted = fitScene(gltf.scene, spec.height);
      templates.set(spec.id, fitted);
      const palettes = spec.tint === 'cloth' ? CLOTH : spec.tint === 'metal' ? METAL : null;
      if (palettes) {
        for (const [key, palette] of Object.entries(palettes)) {
          const painted = applyPalette(fitted, palette);
          if (painted) templates.set(`${spec.id}_${key}`, painted);
        }
      }
      if (spec.dead) {
        templates.set(spec.id === 'plant' ? 'plantDead' : `${spec.id}Dead`, deaden(fitted));
      }
    } catch (err) {
      console.warn('prop missing', spec.id, err);
    }
  }));
  return loading;
}

export function cloneProp(type) {
  const entry = templates.get(type);
  if (!entry) return null;
  const group = entry.object.clone(true);
  group.userData.modelProp = true;
  return group;
}

export function propFootprint(type) {
  const entry = templates.get(type);
  if (entry?.footprint) return entry.footprint;
  return FALLBACK[type] || { w: 0.55, d: 0.45 };
}

/** Same yaw the mesher applies, including the RNG skips when rot is already set. */
export function furnitureYaw(worldSeed, cx, cy, furniture, index) {
  const rng = new SeededRandom((worldSeed ^ (cx * 92821) ^ (cy * 68917) ^ 0xABCDEF) >>> 0);
  const n = Math.min(furniture.length, FURNITURE_CAP);
  let yaw = 0;
  for (let i = 0; i < n; i++) {
    const f = furniture[i];
    const rot = f.rot != null ? f.rot : rng.range(0, Math.PI * 2);
    if (i === index) yaw = rot;
  }
  return yaw;
}
