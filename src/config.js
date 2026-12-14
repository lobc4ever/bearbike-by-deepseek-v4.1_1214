import * as THREE from 'three';

/* ------------------------------------------------------------------ *
 *  Track geometry
 *  The bike always travels toward -Z. "s" is distance travelled along
 *  the road (so world z = -s); "u" is the lateral offset from the
 *  road centre line, positive to the right.
 * ------------------------------------------------------------------ */

export const TRACK = {
  roadHalf: 2.95,
  shoulderHalf: 4.35,
  laneLimit: 2.05,
  chunkLength: 24,
};

export const WHEEL_RADIUS = 0.72;
export const WHEEL_BASE = 2.24;
export const RIDER_START_S = 4;

/** Smooth, gently winding centre line. */
export function centerX(s) {
  return (
    11.5 * Math.sin(s * 0.017) +
    4.2 * Math.sin(s * 0.041 + 0.6) +
    1.4 * Math.sin(s * 0.0093 + 2.0)
  );
}

export function centerDX(s) {
  return (
    11.5 * 0.017 * Math.cos(s * 0.017) +
    4.2 * 0.041 * Math.cos(s * 0.041 + 0.6) +
    1.4 * 0.0093 * Math.cos(s * 0.0093 + 2.0)
  );
}

/**
 * Sample a point on the track. Fills (and returns) `out`.
 * out = { x, y, z, yaw, rx, rz } where (rx, rz) is the right vector.
 */
export function sampleTrack(s, u = 0, y = 0, out = {}) {
  const dx = centerDX(s);
  const inv = 1 / Math.sqrt(1 + dx * dx);
  // right vector in the XZ plane
  const rx = inv;
  const rz = dx * inv;
  out.x = centerX(s) + rx * u;
  out.y = y;
  out.z = -s + rz * u;
  out.yaw = Math.atan2(-dx, 1);
  out.rx = rx;
  out.rz = rz;
  return out;
}

export function trackPoint(s, u = 0, y = 0, target = new THREE.Vector3()) {
  return target.set(sampleTrack(s, u, y, _trackScratch).x, y, _trackScratch.z);
}

const _trackScratch = {};
const _trackA = new THREE.Vector3();
const _trackB = new THREE.Vector3();

/** Unit vector along the road at s (towards -Z). */
export function trackForward(s) {
  const dx = centerDX(s);
  const inv = 1 / Math.sqrt(1 + dx * dx);
  return _trackA.set(dx * inv, 0, -inv);
}

/** Unit vector pointing to the right of the road at s. */
export function trackRight(s) {
  const dx = centerDX(s);
  const inv = 1 / Math.sqrt(1 + dx * dx);
  return _trackB.set(inv, 0, dx * inv);
}

/* ------------------------------------------------------------------ *
 *  Moods
 *  Each preset is a complete lighting / atmosphere recipe. Rain and
 *  petal weather are derived from these in world.js.
 * ------------------------------------------------------------------ */

const dir = (x, y, z) => new THREE.Vector3(x, y, z).normalize();

export const ENV_PRESETS = {
  day: {
    name: '晴昼',
    skyTop: '#2674cc',
    skyHorizon: '#ffd9ac',
    skyBottom: '#eeb98d',
    sunDir: dir(-0.48, 0.62, -0.62),
    sunColor: '#fff0cf',
    sunSize: 1.0,
    sunDisc: 1.05,
    sunGlow: 0.55,
    keyColor: '#ffefd0',
    keyIntensity: 3.15,
    fillColor: '#c8ddff',
    fillIntensity: 0.92,
    fillDir: dir(0.5, 0.35, 0.8),
    hemiSky: '#b4d6ff',
    hemiGround: '#6f7d48',
    hemiIntensity: 1.0,
    fogColor: '#f0cba4',
    fogNear: 76,
    fogFar: 265,
    exposure: 0.98,
    bloomStrength: 0.24,
    bloomRadius: 0.54,
    bloomThreshold: 0.9,
    cloudColor: '#fff4e4',
    cloudShade: '#e9d4c2',
    mountainFar: '#9fb7d6',
    mountainMid: '#7f9dbe',
    mountainNear: '#628b98',
    snowColor: '#fff6ea',
    groundFar: '#5c7a49',
    starOpacity: 0,
    fireflyOpacity: 0,
    lantern: 0.12,
    glowColor: '#ffd28c',
    lampColor: '#fff0d0',
    windowGlow: 0.25,
    rainOpacity: 0,
    petalOpacity: 0,
    wetness: 0,
    flash: 0,
  },
  dusk: {
    name: '暮色',
    skyTop: '#3b3d92',
    skyHorizon: '#ff9a6b',
    skyBottom: '#d36968',
    sunDir: dir(-0.62, 0.13, -0.77),
    sunColor: '#ffb05e',
    sunSize: 1.38,
    sunDisc: 1.25,
    sunGlow: 0.95,
    keyColor: '#ffac6e',
    keyIntensity: 2.8,
    fillColor: '#ffc9a8',
    fillIntensity: 0.66,
    fillDir: dir(0.46, 0.38, 0.8),
    hemiSky: '#ffb48c',
    hemiGround: '#4e405c',
    hemiIntensity: 0.92,
    fogColor: '#e18f75',
    fogNear: 54,
    fogFar: 220,
    exposure: 1.04,
    bloomStrength: 0.4,
    bloomRadius: 0.64,
    bloomThreshold: 0.82,
    cloudColor: '#ffc3a3',
    cloudShade: '#9a668c',
    mountainFar: '#7c6ba3',
    mountainMid: '#8d608d',
    mountainNear: '#6d5379',
    snowColor: '#ffd0ae',
    groundFar: '#5f5a5c',
    starOpacity: 0.22,
    fireflyOpacity: 0.42,
    lantern: 0.95,
    glowColor: '#ffb15f',
    lampColor: '#ffdca2',
    windowGlow: 1.15,
    rainOpacity: 0,
    petalOpacity: 0,
    wetness: 0,
    flash: 0,
  },
  night: {
    name: '星夜',
    skyTop: '#060b24',
    skyHorizon: '#1e2d5a',
    skyBottom: '#0b122c',
    sunDir: dir(-0.3, 0.52, -0.8),
    sunColor: '#a9c4ff',
    sunSize: 1.1,
    sunDisc: 0.78,
    sunGlow: 0.42,
    keyColor: '#abc4ff',
    keyIntensity: 1.7,
    fillColor: '#8093dc',
    fillIntensity: 0.72,
    fillDir: dir(0.88, 0.25, -0.4),
    hemiSky: '#41558c',
    hemiGround: '#121b34',
    hemiIntensity: 1.0,
    fogColor: '#111c3e',
    fogNear: 48,
    fogFar: 205,
    exposure: 1.12,
    bloomStrength: 0.52,
    bloomRadius: 0.66,
    bloomThreshold: 0.8,
    cloudColor: '#2c3a68',
    cloudShade: '#141b3b',
    mountainFar: '#1c2547',
    mountainMid: '#182240',
    mountainNear: '#162c3c',
    snowColor: '#8ea2d8',
    groundFar: '#111a2e',
    starOpacity: 1,
    fireflyOpacity: 1,
    lantern: 1.9,
    glowColor: '#ffb767',
    lampColor: '#ffe0ab',
    windowGlow: 1.7,
    rainOpacity: 0,
    petalOpacity: 0,
    wetness: 0,
    flash: 0,
  },
};

export const WEATHER_PRESETS = {
  clear: { name: '晴', label: '晴朗' },
  petals: { name: '花', label: '花瓣风' },
  rain: { name: '雨', label: '细雨' },
};
