import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/* ------------------------------------------------------------------ *
 *  Scalar helpers
 * ------------------------------------------------------------------ */

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const saturate = (v) => clamp(v, 0, 1);
export const smoothstep = (a, b, x) => {
  const t = saturate((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const damp = (current, target, lambda, dt) =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));
export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
export const easeInOutSine = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);
export const TAU = Math.PI * 2;

export function dampAngle(current, target, lambda, dt) {
  let delta = ((target - current + Math.PI) % TAU + TAU) % TAU - Math.PI;
  return current + delta * (1 - Math.exp(-lambda * dt));
}

/* ------------------------------------------------------------------ *
 *  Deterministic randomness and value noise
 * ------------------------------------------------------------------ */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFrom(...ints) {
  let h = 2166136261;
  for (let i = 0; i < ints.length; i++) {
    h ^= ints[i] | 0;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function hash2(ix, iy) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function valueNoise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

export function fbm2(x, y, octaves = 3) {
  let value = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise2(fx, fy);
    norm += amp;
    fx = fx * 2.03 + 17.3;
    fy = fy * 2.03 - 9.7;
    amp *= 0.5;
  }
  return value / norm;
}

export function pick(rng, array) {
  return array[Math.floor(rng() * array.length) % array.length];
}

export function randomRange(rng, a, b) {
  return a + (b - a) * rng();
}

/* ------------------------------------------------------------------ *
 *  Canvas textures
 * ------------------------------------------------------------------ */

export function makeCanvasTexture(width, height, draw, opts = {}) {
  const { srgb = true, repeatX = 1, repeatY = 1, wrap = true, anisotropy = 8 } = opts;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (wrap) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/* ------------------------------------------------------------------ *
 *  Geometry helpers
 * ------------------------------------------------------------------ */

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const _e1 = new THREE.Euler();
const _s1 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
export const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
export const ONE = new THREE.Vector3(1, 1, 1);

export function asVec(a) {
  return Array.isArray(a) ? _v1.set(a[0], a[1], a[2]) : _v1.copy(a);
}

/** Push a transformed clone of `geometry` onto `list` for merging. */
export function addPart(list, geometry, position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1]) {
  const g = geometry.clone();
  _v2.set(position[0], position[1], position[2]);
  _e1.set(rotation[0], rotation[1], rotation[2]);
  _q1.setFromEuler(_e1);
  _s1.set(scale[0], scale[1], scale[2]);
  _m1.compose(_v2, _q1, _s1);
  g.applyMatrix4(_m1);
  list.push(g);
  return g;
}

export function mergeParts(parts) {
  const filtered = [];
  for (const g of parts) {
    if (!g) continue;
    filtered.push(g.index ? g.toNonIndexed() : g);
  }
  // dispose intermediates that were converted, keep caller-owned originals unaffected
  const merged = mergeGeometries(filtered, false);
  for (const g of filtered) g.dispose();
  for (const g of parts) if (g && g.dispose) g.dispose();
  if (!merged) throw new Error('mergeParts: incompatible geometries');
  return merged;
}

/**
 * Add a cylinder spanning A -> B to `list`.
 * Note: `rStart` is the radius at A and `rEnd` the radius at B.
 */
export function addTube(list, a, b, rStart, radialSegments = 8, rEnd = rStart) {
  const A = asVec(a).clone();
  const B = B_VEC.copy(Array.isArray(b) ? _v3.set(b[0], b[1], b[2]) : b);
  const d = DIR_VEC.subVectors(B, A);
  const len = d.length();
  if (len < 1e-5) return null;
  const g = new THREE.CylinderGeometry(rEnd, rStart, len, radialSegments, 1, false);
  _q1.setFromUnitVectors(UP, d.normalize());
  _v2.copy(A).addScaledVector(d, len * 0.5);
  _m1.compose(_v2, _q1, ONE);
  g.applyMatrix4(_m1);
  list.push(g);
  return g;
}
const B_VEC = new THREE.Vector3();
const DIR_VEC = new THREE.Vector3();

/** Push a rounded box onto a parts list (or return geometry when list omitted). */
export function addRBox(list, w, h, d, pos = [0, 0, 0], rot = [0, 0, 0], radius = 0.03, segments = 2) {
  const g = new RoundedBoxGeometry(w, h, d, segments, Math.min(radius, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
  if (!list) return g;
  addPart(list, g, pos, rot);
  g.dispose();
  return null;
}

export function addSpherePart(list, radius, pos, scale = [1, 1, 1], widthSeg = 14, heightSeg = 10) {
  const g = new THREE.SphereGeometry(radius, widthSeg, heightSeg);
  addPart(list, g, pos, [0, 0, 0], scale);
  g.dispose();
}

/** Merge helper that creates an unlit vertex-coloured geometry for a ribbon. */
export function setGeometryColor(geo, fn) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    fn(pos.getX(i), pos.getY(i), pos.getZ(i), c, i);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Set castShadow / receiveShadow on an object tree. */
export function setShadows(obj, cast = true, receive = true) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
  return obj;
}

/** Convert a CSS hex string into a THREE.Color without allocating repeatedly. */
export function color(hex) {
  return new THREE.Color(hex);
}

/** Soft radial glow texture, white so it can be tinted. */
export function makeGlowTexture(strength = 1) {
  return makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, `rgba(255,255,255,${1 * strength})`);
      g.addColorStop(0.22, `rgba(255,255,255,${0.72 * strength})`);
      g.addColorStop(0.55, `rgba(255,255,255,${0.2 * strength})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },
    { srgb: false, wrap: false, anisotropy: 1 }
  );
}

/** Four-point sparkle texture for collectible glints. */
export function makeStarTexture() {
  return makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 26);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.65)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((i * Math.PI) / 2);
        ctx.beginPath();
        ctx.moveTo(0, -58);
        ctx.quadraticCurveTo(5, -10, 9, 0);
        ctx.quadraticCurveTo(5, 10, 0, 58);
        ctx.quadraticCurveTo(-5, 10, -9, 0);
        ctx.quadraticCurveTo(-5, -10, 0, -58);
        ctx.fill();
        ctx.restore();
      }
    },
    { srgb: false, wrap: false, anisotropy: 1 }
  );
}

export function lerpAngle(a, b, t) {
  let d = ((b - a + Math.PI) % TAU + TAU) % TAU - Math.PI;
  return a + d * t;
}

