import * as THREE from 'three';

const boxes = new Map();
const cylinders = new Map();
let _unitBox = null;
let _unitCyl = null;
let _tube = null;

function tagShared(geo) {
  geo.userData = { shared: true };
  const n = geo.attributes.position.count;
  if (!geo.getAttribute('color')) {
    const c = new Float32Array(n * 3);
    c.fill(1);
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  if (!geo.getAttribute('fringeTint')) {
    const f = new Float32Array(n * 3);
    f.fill(1);
    geo.setAttribute('fringeTint', new THREE.BufferAttribute(f, 3));
  }
  return geo;
}

function keyOf(...parts) {
  return parts.map((n) => Number(n).toFixed(4)).join(':');
}

export function sharedBox(w, h, d) {
  const key = keyOf(w, h, d);
  let geo = boxes.get(key);
  if (!geo) {
    geo = tagShared(new THREE.BoxGeometry(w, h, d));
    boxes.set(key, geo);
  }
  return geo;
}

export function sharedCylinder(rt, rb, height, segments) {
  const key = keyOf(rt, rb, height, segments);
  let geo = cylinders.get(key);
  if (!geo) {
    geo = tagShared(new THREE.CylinderGeometry(rt, rb, height, segments));
    cylinders.set(key, geo);
  }
  return geo;
}

export function unitBox() {
  if (!_unitBox) _unitBox = tagShared(new THREE.BoxGeometry(1, 1, 1));
  return _unitBox;
}

export function unitCylinder() {
  if (!_unitCyl) _unitCyl = tagShared(new THREE.CylinderGeometry(1, 1, 1, 6));
  return _unitCyl;
}

export function tubeGeometry() {
  if (!_tube) {
    const geo = new THREE.CylinderGeometry(0.045, 0.045, 1.12, 8);
    geo.rotateZ(Math.PI / 2);
    _tube = tagShared(geo);
  }
  return _tube;
}
