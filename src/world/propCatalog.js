/** Prop ids, files, and tints. No three.js import — the generator can use this at build time. */

export const FURNITURE_CAP = 32;

const MODEL = '../../assets/models/';

export const CLOTH = {
  mustard: { wood: 0xc4a15a, woodDark: 0x8a6230, carpet: 0xd6c36a, plant: 0xa3b85a, lamp: 0xf0d78c },
  olive: { wood: 0x6a6844, woodDark: 0x3c3a24, carpet: 0x7a8450, plant: 0x5c7040, lamp: 0xd7e0a8 },
  ink: { wood: 0x4a4038, woodDark: 0x2a2420, carpet: 0x3e4c55, plant: 0x2c4034, lamp: 0xc8d0d4 },
};

export const METAL = {
  warm: { metal: 0xc2b39a, metalLight: 0xe4d5c2, metalDark: 0x5a4e44, metalMedium: 0x8d7e6c },
  cold: { metal: 0x96a6b0, metalLight: 0xd2dde4, metalDark: 0x3a444c, metalMedium: 0x62707c },
  rust: { metal: 0xa56b42, metalLight: 0xcbb8a4, metalDark: 0x4a3024, metalMedium: 0x7d5844 },
};

/** @type {{ id: string, file: string, height: number, size: 'small'|'wide', tint: 'cloth'|'metal'|null, dead?: boolean }[]} */
export const PROP_SPECS = [
  { id: 'chair', file: `${MODEL}chair.glb`, height: 0.95, size: 'small', tint: 'cloth' },
  { id: 'chairDesk', file: `${MODEL}chairDesk.glb`, height: 0.9, size: 'small', tint: 'cloth' },
  { id: 'chairCushion', file: `${MODEL}chairCushion.glb`, height: 0.9, size: 'small', tint: 'cloth' },
  { id: 'chairRounded', file: `${MODEL}chairRounded.glb`, height: 0.85, size: 'small', tint: 'cloth' },
  { id: 'stoolBar', file: `${MODEL}stoolBar.glb`, height: 0.75, size: 'small', tint: 'cloth' },
  { id: 'bench', file: `${MODEL}bench.glb`, height: 0.48, size: 'small', tint: 'cloth' },
  { id: 'benchCushion', file: `${MODEL}benchCushion.glb`, height: 0.5, size: 'small', tint: 'cloth' },
  { id: 'loungeChair', file: `${MODEL}loungeChair.glb`, height: 0.82, size: 'small', tint: 'cloth' },
  { id: 'table', file: `${MODEL}table.glb`, height: 0.75, size: 'wide', tint: 'cloth' },
  { id: 'tableRound', file: `${MODEL}tableRound.glb`, height: 0.74, size: 'wide', tint: 'cloth' },
  { id: 'tableCoffee', file: `${MODEL}tableCoffee.glb`, height: 0.4, size: 'small', tint: 'cloth' },
  { id: 'desk', file: `${MODEL}desk.glb`, height: 0.75, size: 'wide', tint: 'cloth' },
  { id: 'sideTable', file: `${MODEL}sideTable.glb`, height: 0.55, size: 'small', tint: 'cloth' },
  { id: 'sideTableDrawers', file: `${MODEL}sideTableDrawers.glb`, height: 0.62, size: 'small', tint: 'cloth' },
  { id: 'loungeSofa', file: `${MODEL}loungeSofa.glb`, height: 0.82, size: 'wide', tint: 'cloth' },
  { id: 'bookcaseOpen', file: `${MODEL}bookcaseOpen.glb`, height: 1.7, size: 'small', tint: 'cloth' },
  { id: 'bookcaseClosed', file: `${MODEL}bookcaseClosed.glb`, height: 1.75, size: 'small', tint: 'cloth' },
  { id: 'cabinetTelevision', file: `${MODEL}cabinetTelevision.glb`, height: 0.52, size: 'wide', tint: 'cloth' },
  { id: 'cardboardBoxClosed', file: `${MODEL}cardboardBoxClosed.glb`, height: 0.42, size: 'small', tint: 'cloth' },
  { id: 'cardboardBoxOpen', file: `${MODEL}cardboardBoxOpen.glb`, height: 0.4, size: 'small', tint: 'cloth' },
  { id: 'lampRoundFloor', file: `${MODEL}lampRoundFloor.glb`, height: 1.5, size: 'small', tint: 'cloth' },
  { id: 'lampSquareTable', file: `${MODEL}lampSquareTable.glb`, height: 0.42, size: 'small', tint: 'cloth' },
  { id: 'plant', file: `${MODEL}plant.glb`, height: 0.7, size: 'small', tint: 'cloth', dead: true },
  { id: 'plantSmall1', file: `${MODEL}plantSmall1.glb`, height: 0.38, size: 'small', tint: 'cloth', dead: true },
  { id: 'plantSmall2', file: `${MODEL}plantSmall2.glb`, height: 0.48, size: 'small', tint: 'cloth', dead: true },
  { id: 'coatRackStanding', file: `${MODEL}coatRackStanding.glb`, height: 1.65, size: 'small', tint: 'cloth' },
  { id: 'speaker', file: `${MODEL}speaker.glb`, height: 0.9, size: 'small', tint: 'cloth' },
  { id: 'radio', file: `${MODEL}radio.glb`, height: 0.32, size: 'small', tint: 'cloth' },
  { id: 'kitchenCabinet', file: `${MODEL}kitchenCabinet.glb`, height: 0.92, size: 'small', tint: 'cloth' },
  { id: 'vending', file: `${MODEL}vending/vending.glb`, height: 1.85, size: 'wide', tint: null },
  { id: 'valve', file: `${MODEL}valve/valve.glb`, height: 0.65, size: 'small', tint: null },
  { id: 'computerScreen', file: `${MODEL}computerScreen.glb`, height: 0.42, size: 'small', tint: 'metal' },
  { id: 'televisionModern', file: `${MODEL}televisionModern.glb`, height: 0.62, size: 'small', tint: 'metal' },
  { id: 'trashcan', file: `${MODEL}trashcan.glb`, height: 0.55, size: 'small', tint: 'metal' },
  { id: 'kitchenFridgeSmall', file: `${MODEL}kitchenFridgeSmall.glb`, height: 1.2, size: 'small', tint: 'metal' },
  { id: 'washer', file: `${MODEL}washer.glb`, height: 0.9, size: 'small', tint: 'metal' },
];

const BY_ID = new Map(PROP_SPECS.map((spec) => [spec.id, spec]));

export function propSize(type) {
  const base = String(type).split('_')[0].replace(/Dead$/, '');
  return BY_ID.get(base)?.size || 'small';
}

export function variantNames(id) {
  const spec = BY_ID.get(id);
  if (!spec) return [id];
  const names = [id];
  const palettes = spec.tint === 'cloth' ? CLOTH : spec.tint === 'metal' ? METAL : null;
  if (palettes) for (const key of Object.keys(palettes)) names.push(`${id}_${key}`);
  if (spec.dead) names.push(id === 'plant' ? 'plantDead' : `${id}Dead`);
  return names;
}

export function collectPool(ids, { wide = true } = {}) {
  const out = [];
  for (const id of ids) {
    for (const name of variantNames(id)) {
      if (!wide && propSize(name) === 'wide') continue;
      out.push(name);
    }
  }
  return out;
}

export function decayName(type) {
  if (String(type).endsWith('Dead')) return type;
  const base = String(type).split('_')[0];
  const spec = BY_ID.get(base);
  if (!spec) return type;
  if (spec.dead) return base === 'plant' ? 'plantDead' : `${base}Dead`;
  if (spec.tint === 'cloth') return `${base}_ink`;
  if (spec.tint === 'metal') return `${base}_rust`;
  return base;
}
