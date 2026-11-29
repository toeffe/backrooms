/**
 * Narrative hooks. The sandbox ships with nothing registered, so chunk
 * seeds stay put. Register before the world generates chunks.
 *
 * registerLandmark({ id, when(chunk), place(chunk, rng) })
 * registerProp(type, (mats) => THREE.Group)
 */

const landmarks = [];
const propBuilders = new Map();

export function registerLandmark(def) {
  if (!def || !def.place) return;
  landmarks.push(def);
}

export function registerProp(type, buildFn) {
  if (!type || typeof buildFn !== 'function') return;
  propBuilders.set(type, buildFn);
}

export function getPropBuilder(type) {
  return propBuilders.get(type) || null;
}

export function applyLandmarks(chunk, rng) {
  for (const def of landmarks) {
    if (def.when && !def.when(chunk)) continue;
    def.place(chunk, rng);
  }
}
