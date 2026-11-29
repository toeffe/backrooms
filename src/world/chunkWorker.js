import { buildChunkParts } from './chunkBuild.js';

function collectTransfers(parts, out) {
  const seen = new Set();
  const take = (arr) => {
    if (!arr || !arr.buffer || seen.has(arr.buffer)) return;
    seen.add(arr.buffer);
    out.push(arr.buffer);
  };
  for (const surf of parts.surfaces || []) {
    take(surf.position);
    take(surf.normal);
    take(surf.uv);
    take(surf.color);
    take(surf.fringe);
    take(surf.index);
  }
}

self.onmessage = (ev) => {
  const msg = ev.data;
  if (!msg || msg.type !== 'build') return;
  const t0 = performance.now();
  try {
    const parts = buildChunkParts(msg.payload);
    const transfers = [];
    collectTransfers(parts, transfers);
    self.postMessage({
      type: 'built',
      key: msg.key,
      epoch: msg.epoch,
      parts,
      computeMs: performance.now() - t0,
    }, transfers);
  } catch (err) {
    self.postMessage({
      type: 'error',
      key: msg.key,
      epoch: msg.epoch,
      message: String(err && err.message ? err.message : err),
    });
  }
};
