export function hash2(seed, ax, ay) {
  let h = seed ^ (ax * 374761393) ^ (ay * 668265263);
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function isLobbyLocked(_layout, cx, cy) {
  return cx === 0 && cy === 0;
}

function rgbOf(hex) {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

export const ZONE_FRINGE_RGB = {
  lobby: rgbOf(0xc4b070),
  lightsOut: rgbOf(0x8a7540),
  manila: rgbOf(0xf2e8c4),
  pillarHall: rgbOf(0xc4b070),
  tightHalls: rgbOf(0x9a8450),
  pitPockets: rgbOf(0xb89a52),
  utility: rgbOf(0x5a6a52),
  habitable: rgbOf(0x6a6e72),
  storage: rgbOf(0x7a7a74),
  pipes: rgbOf(0x4a5248),
  boiler: rgbOf(0x3a3228),
};

const BED = 0.065;
const WHINE = 0.2;

export const ZONES = {
  lobby: {
    id: 'lobby',
    label: 'Level 0 — The Lobby',
    ceiling: { min: 2.75, max: 2.75 },
    layout: 'open',
    water: false,
    decay: false,
    lights: { skip: 0.12, broken: 0.08, flicker: 0.14, wash: true },
    audio: { bed: BED, whine: WHINE },
  },
  lightsOut: {
    id: 'lightsOut',
    label: 'Level 0 — Lights Out',
    ceiling: { min: 2.15, max: 2.45 },
    layout: 'tight',
    water: true,
    decay: true,
    lights: { skip: 0.22, broken: 0.9, flicker: 0.05, wash: false, maxWorking: 1 },
    audio: { bed: 0.04, whine: 0.045 },
    fogDensity: 0.028,
    exposure: 0.82,
  },
  manila: {
    id: 'manila',
    label: 'Level 0 — Manila Room',
    ceiling: { min: 5.5, max: 5.5 },
    layout: 'manila',
    water: false,
    decay: false,
    lights: { skip: 0.05, broken: 0.02, flicker: 0.03, wash: true },
    audio: { bed: BED, whine: WHINE },
    fogDensity: 0.012,
    exposure: 1.22,
  },
  pillarHall: {
    id: 'pillarHall',
    label: 'Level 0 — Pillar Hall',
    ceiling: { min: 7.5, max: 7.5 },
    layout: 'pillars',
    water: false,
    decay: false,
    lights: { skip: 0.06, broken: 0.05, flicker: 0.1, wash: true },
    audio: { bed: BED, whine: WHINE },
    fogDensity: 0.01,
    exposure: 1.18,
  },
  tightHalls: {
    id: 'tightHalls',
    label: 'Level 0 — Tight Halls',
    ceiling: { min: 2.08, max: 2.18 },
    layout: 'onewide',
    water: true,
    decay: false,
    lights: { skip: 0.18, broken: 0.22, flicker: 0.22, wash: true },
    audio: { bed: 0.04, whine: 0.045 },
    fogDensity: 0.024,
    exposure: 0.92,
  },
  pitPockets: {
    id: 'pitPockets',
    label: 'Level 0 — Pit Pockets',
    ceiling: { min: 2.75, max: 2.75 },
    layout: 'pits',
    water: false,
    decay: false,
    lights: { skip: 0.18, broken: 0.24, flicker: 0.06, wash: true },
    audio: { bed: BED, whine: WHINE },
    fogDensity: 0.02,
    exposure: 1.0,
  },
  utility: {
    id: 'utility',
    label: 'Level 0 — Utility',
    ceiling: { min: 2.2, max: 3.2 },
    layout: 'utility',
    water: false,
    decay: false,
    lights: { skip: 0.1, broken: 0.14, flicker: 0.28, wash: true },
    audio: { bed: 0.2, whine: 0.48 },
    fogDensity: 0.022,
    exposure: 0.96,
  },
  habitable: {
    id: 'habitable',
    label: 'Level 1 — Habitable Zone',
    ceiling: { min: 7.5, max: 7.5 },
    layout: 'pillars',
    water: false,
    decay: false,
    lights: { skip: 0.08, broken: 0.06, flicker: 0.08, wash: true },
    audio: { bed: 0.12, whine: 0.22 },
    fogDensity: 0.011,
    exposure: 1.15,
  },
  storage: {
    id: 'storage',
    label: 'Level 1 — Storage',
    ceiling: { min: 5.5, max: 5.5 },
    layout: 'manila',
    water: false,
    decay: false,
    lights: { skip: 0.06, broken: 0.04, flicker: 0.05, wash: true },
    audio: { bed: 0.12, whine: 0.22 },
    fogDensity: 0.016,
    exposure: 1.05,
  },
  pipes: {
    id: 'pipes',
    label: 'Level 2 — Pipe Dreams',
    ceiling: { min: 2.2, max: 3.2 },
    layout: 'utility',
    water: false,
    decay: false,
    lights: { skip: 0.1, broken: 0.16, flicker: 0.3, wash: true },
    audio: { bed: 0.2, whine: 0.48 },
    fogDensity: 0.026,
    exposure: 0.9,
  },
  boiler: {
    id: 'boiler',
    label: 'Level 2 — Boiler',
    ceiling: { min: 2.15, max: 2.55 },
    layout: 'utility',
    water: true,
    decay: false,
    lights: { skip: 0.16, broken: 0.28, flicker: 0.34, wash: false, maxWorking: 4 },
    audio: { bed: 0.2, whine: 0.48 },
    fogDensity: 0.03,
    exposure: 0.78,
  },
};

export function getZone(id) {
  return ZONES[id] || ZONES.lobby;
}

/** ~2x2 chunk blobs. Spawn chunk stays lobby. */
export function zoneAt(seed, cx, cy, layout = null) {
  if (isLobbyLocked(layout, cx, cy)) return ZONES.lobby;
  const rx = Math.floor(cx / 2);
  const ry = Math.floor(cy / 2);
  // South: Lights-Out. West: Manila. East: Pillar Hall. North: Tight Halls.
  // Southwest: Pit Pockets. Southeast: Utility.
  if (rx === 0 && ry === -1) return ZONES.lightsOut;
  if (rx === -1 && ry === 0) return ZONES.manila;
  if (rx === 1 && ry === 0) return ZONES.pillarHall;
  if (rx === 0 && ry === 1) return ZONES.tightHalls;
  if (rx === -1 && ry === -1) return ZONES.pitPockets;
  if (rx === 1 && ry === -1) return ZONES.utility;
  const h = hash2(seed, rx, ry);
  if (h < 0.18) return ZONES.lightsOut;
  if (h < 0.30) return ZONES.manila;
  if (h < 0.42) return ZONES.pillarHall;
  if (h < 0.54) return ZONES.tightHalls;
  if (h < 0.66) return ZONES.pitPockets;
  if (h < 0.78) return ZONES.utility;
  return ZONES.lobby;
}
