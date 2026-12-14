import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  TRACK,
  ENV_PRESETS,
  WEATHER_PRESETS,
  sampleTrack,
  centerX,
} from './config.js';
import { Backdrop, createEnvironmentMap } from './backdrop.js';
import { createWindmill, createCottage, createLantern } from './structures.js';
import { PointPool, FireflySwarm } from './particles.js';
import {
  addPart,
  addRBox,
  addSpherePart,
  addTube,
  clamp,
  fbm2,
  lerp,
  mergeParts,
  mulberry32,
  seedFrom,
  smoothstep,
  TAU,
} from './utils.js';

/* ================================================================== *
 *  Road / terrain helpers
 * ================================================================== */

const CHUNK_L = TRACK.chunkLength;
const CHUNK_ROWS = 12;
const TERRAIN_COLS = [4.35, 5.1, 6.0, 7.2, 8.7, 10.5, 12.7, 15.3, 18.4, 22.0, 26.0, 30.5, 36.0];
const roadHalf = TRACK.roadHalf;
const shoulderHalf = TRACK.shoulderHalf;

function roadY(u) {
  const a = Math.abs(u);
  if (a <= roadHalf) {
    const k = a / roadHalf;
    return 0.082 - 0.028 * k * k;
  }
  return lerp(0.054, 0.012, smoothstep(roadHalf, shoulderHalf, a));
}

/** Terrain surface height as a function of distance along and lateral offset. */
export function terrainHeight(s, u) {
  const d = Math.abs(u);
  if (d <= shoulderHalf) return 0.012;
  const side = u < 0 ? 31.7 : 7.3;
  const hill =
    smoothstep(shoulderHalf, 33, d) * (0.5 + 3.9 * fbm2(s * 0.026 + side, d * 0.06 + side * 0.27));
  const bumps =
    smoothstep(shoulderHalf, 7.2, d) * 0.3 * (fbm2(s * 0.12 + side * 2.0, d * 0.22 + side) - 0.22);
  return 0.012 + hill + Math.max(0, bumps);
}

function laneSample(s, u, out) {
  return sampleTrack(s, u, 0, out);
}

/* ------------------------------------------------------------------ *
 *  Ribbon builder: indexed grid following the road frame.
 *  uCols must be sorted ascending.
 * ------------------------------------------------------------------ */

function buildRibbon(s0, s1, uCols, rows, yFn, colorFn, uvFn) {
  const cols = uCols.length;
  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  const smp = {};
  const c = new THREE.Color();
  for (let r = 0; r <= rows; r++) {
    const s = s0 + ((s1 - s0) * r) / rows;
    for (let q = 0; q < cols; q++) {
      const u = uCols[q];
      laneSample(s, u, smp);
      const y = yFn(s, u);
      positions.push(smp.x, y, smp.z);
      const uv = uvFn(s, u, q, r);
      uvs.push(uv[0], uv[1]);
      colorFn(s, u, y, c, q, r);
      colors.push(c.r, c.g, c.b);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols - 1; q++) {
      const a = r * cols + q;
      const b = a + 1;
      const c2 = a + cols;
      const d = c2 + 1;
      indices.push(a, b, c2, b, d, c2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* ================================================================== *
 *  Environment (mood) resolution
 * ================================================================== */

const COLOR_KEYS = [
  'skyTop',
  'skyHorizon',
  'skyBottom',
  'sunColor',
  'keyColor',
  'fillColor',
  'hemiSky',
  'hemiGround',
  'fogColor',
  'cloudColor',
  'cloudShade',
  'mountainFar',
  'mountainMid',
  'mountainNear',
  'snowColor',
  'groundFar',
  'glowColor',
  'lampColor',
];
const NUM_KEYS = [
  'sunDisc',
  'sunGlow',
  'sunSize',
  'keyIntensity',
  'fillIntensity',
  'hemiIntensity',
  'fogNear',
  'fogFar',
  'exposure',
  'bloomStrength',
  'bloomRadius',
  'bloomThreshold',
  'starOpacity',
  'fireflyOpacity',
  'lantern',
  'windowGlow',
  'rainOpacity',
  'petalOpacity',
  'wetness',
];

function cloneEnv(src) {
  const out = {};
  for (const k of COLOR_KEYS) out[k] = src[k].clone();
  for (const k of NUM_KEYS) out[k] = src[k];
  out.sunDir = src.sunDir.clone();
  out.fillDir = src.fillDir.clone();
  return out;
}

const RAIN_COLORS = {
  skyTop: '#4a5b6e',
  skyHorizon: '#a9b4bd',
  skyBottom: '#7c8995',
  sunColor: '#dde6ef',
  keyColor: '#d2dce8',
  fillColor: '#b9c8d8',
  hemiSky: '#9fb4c9',
  hemiGround: '#505b4c',
  fogColor: '#94a0a9',
  cloudColor: '#b1bbc4',
  cloudShade: '#7c8995',
  mountainFar: '#93a3b5',
  mountainMid: '#7d8fa1',
  mountainNear: '#667a87',
  snowColor: '#dbe2e8',
  groundFar: '#526356',
};

function resolveEnv(timeKey, weatherKey) {
  const preset = ENV_PRESETS[timeKey];
  const e = {};
  for (const k of COLOR_KEYS) e[k] = new THREE.Color(preset[k]);
  for (const k of NUM_KEYS) e[k] = preset[k];
  e.sunDir = preset.sunDir.clone();
  e.fillDir = preset.fillDir.clone();

  if (weatherKey === 'rain') {
    for (const k of Object.keys(RAIN_COLORS)) e[k].lerp(new THREE.Color(RAIN_COLORS[k]), 0.74);
    e.sunColor.lerp(new THREE.Color('#e3eaf2'), 0.5);
    e.sunDisc *= 0.25;
    e.sunGlow *= 0.3;
    e.sunSize *= 0.7;
    e.keyIntensity *= 0.34;
    e.fillIntensity *= 0.8;
    e.hemiIntensity *= 0.94;
    e.fogNear *= 0.8;
    e.fogFar *= 0.83;
    e.starOpacity *= 0.12;
    e.fireflyOpacity *= 0.1;
    e.lantern *= 1.18;
    e.windowGlow *= 1.2;
    e.exposure *= 1.03;
    e.bloomStrength *= 0.68;
    e.bloomThreshold = Math.max(0.4, e.bloomThreshold - 0.06);
    e.rainOpacity = 1;
    e.petalOpacity = 0;
    e.wetness = 1;
  } else if (weatherKey === 'petals') {
    e.skyHorizon.lerp(new THREE.Color('#ffd6c8'), 0.12);
    e.cloudColor.lerp(new THREE.Color('#fff0ea'), 0.15);
    e.petalOpacity = 1;
    e.rainOpacity = 0;
  }
  return e;
}

function copyEnv(dst, src, k) {
  for (const key of COLOR_KEYS) dst[key].lerp(src[key], k);
  for (const key of NUM_KEYS) dst[key] += (src[key] - dst[key]) * k;
  dst.sunDir.lerp(src.sunDir, k).normalize();
  dst.fillDir.lerp(src.fillDir, k).normalize();
}

/* ================================================================== *
 *  Small helpers
 * ================================================================== */

const _dummy = new THREE.Object3D();
const C = (hex) => new THREE.Color(hex);
const LAMP_OFF_COLOR = new THREE.Color('#7c6d5a');

function makeInstances(geometry, material, items, { cast = true, receive = true } = {}) {
  if (!items.length) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    _dummy.position.copy(it.p);
    _dummy.rotation.set(it.rx || 0, it.ry || 0, it.rz || 0);
    if (typeof it.s === 'number') _dummy.scale.setScalar(it.s);
    else _dummy.scale.copy(it.s);
    _dummy.updateMatrix();
    mesh.setMatrixAt(i, _dummy.matrix);
    if (it.c) mesh.setColorAt(i, it.c);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  mesh.computeBoundingSphere();
  return mesh;
}

/* ================================================================== *
 *  World
 * ================================================================== */

export class World {
  constructor(scene, renderer, textures) {
    this.scene = scene;
    this.renderer = renderer;
    this.textures = textures;
    this.timeKey = 'day';
    this.weatherKey = 'clear';
    this.envMaps = new Map();
    this.envMap = null;
    this.chunks = new Map();
    this.items = [];
    this.itemIndex = 0;
    this.itemCount = 0;
    this.nextItemS = 0;
    this.onCollect = null;
    this.collecting = false;
    this.pixelRatio = renderer.getPixelRatio();
    this.clockT = 0;
    this.collectedTotal = 0;

    this.scene.fog = new THREE.Fog(0xf2d6b5, 58, 225);

    this._buildLights();
    this._buildSharedMaterials();
    this._buildSharedGeometries();
    this.backdrop = new Backdrop(scene, textures);
    this._buildPools();
    this._buildItems();
    this._buildWeather();
    this._buildButterflies();

    this.env = resolveEnv('day', 'clear');
    this.envTarget = cloneEnv(this.env);
    this._applyEnv();
  }

  /* ================================================================ *
   *  Setup: lights
   * ================================================================ */

  _buildLights() {
    this.hemi = new THREE.HemisphereLight(0xbcdcff, 0x78864f, 1.1);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xfff0d2, 3.4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -16;
    key.shadow.camera.right = 16;
    key.shadow.camera.top = 16;
    key.shadow.camera.bottom = -16;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 110;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.035;
    key.shadow.radius = 2.2;
    this.scene.add(key);
    this.scene.add(key.target);
    this.keyLight = key;

    const fill = new THREE.DirectionalLight(0xcfe4ff, 1.0);
    this.scene.add(fill);
    this.scene.add(fill.target);
    this.fillLight = fill;

    // a soft warm bounce light that stands in for the lanterns at dusk and night
    this.heroLight = new THREE.PointLight(0xffc286, 0, 9.0, 2);
    this.scene.add(this.heroLight);
  }

  /* ================================================================ *
   *  Setup: shared materials & geometries for scattered props
   * ================================================================ */

  _buildSharedMaterials() {
    const tx = this.textures;
    const std = (opts) => new THREE.MeshStandardMaterial(opts);

    this.roadMat = std({
      color: 0xffffff,
      map: tx.road,
      vertexColors: true,
      roughness: 0.93,
      metalness: 0.0,
      envMapIntensity: 0.35,
    });
    this.terrainMat = std({
      color: 0xffffff,
      map: tx.grass,
      vertexColors: true,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.25,
    });
    this.foliageMat = std({ color: 0xffffff, roughness: 0.9, metalness: 0.0, flatShading: true, envMapIntensity: 0.3 });
    this.trunkMat = std({ color: 0xffffff, map: tx.wood, roughness: 0.94, metalness: 0.0 });
    this.rockMat = std({ color: 0xffffff, roughness: 0.95, metalness: 0.0, flatShading: true });
    this.flowerMat = std({ color: 0xffffff, roughness: 0.82, metalness: 0.0, flatShading: true, side: THREE.DoubleSide });
    this.curbMat = std({ color: 0xffffff, roughness: 0.9, metalness: 0.0 });
    this.fenceMat = std({ color: 0xcfae86, map: tx.wood, roughness: 0.92 });
    this.grassMat = std({ color: 0xffffff, roughness: 0.92, metalness: 0.0, flatShading: true, side: THREE.DoubleSide });

    this.windowGlass = std({
      color: 0x4a3a2c,
      emissive: 0xffb65c,
      emissiveIntensity: 0.3,
      roughness: 0.32,
      metalness: 0.0,
    });
    this.lampGlass = std({
      color: 0xffe9c2,
      emissive: 0xffc26a,
      emissiveIntensity: 1.0,
      roughness: 0.3,
      metalness: 0.0,
    });
    this.lanternGlowMat = new THREE.SpriteMaterial({
      map: tx.glow,
      color: new THREE.Color(2.2, 1.4, 0.6),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.5,
    });

    this.structMats = {
      stone: std({ color: 0xa19b8b, roughness: 0.95 }),
      plaster: std({ color: 0xf1e1c4, roughness: 0.95 }),
      roof: std({ color: 0xb9573f, roughness: 0.86 }),
      terracotta: std({ color: 0xc26a45, roughness: 0.88 }),
      timber: std({ color: 0x9a7558, map: tx.wood, roughness: 0.9 }),
      wood: std({ color: 0xc2a07a, map: tx.wood, roughness: 0.9 }),
      woodDark: std({ color: 0x87654c, map: tx.wood, roughness: 0.88 }),
      brass: std({ color: 0xd9ad5e, roughness: 0.3, metalness: 0.88, envMapIntensity: 1.1 }),
      sail: std({ color: 0xf4e7ce, roughness: 0.96, side: THREE.DoubleSide }),
      flowers: std({ color: 0xffffff, vertexColors: true, roughness: 0.84 }),
      windowGlass: this.windowGlass,
      lampGlass: this.lampGlass,
    };
  }

  _buildSharedGeometries() {
    const mark = (g) => {
      g.userData.shared = true;
      return g;
    };

    // trunk: unit height from y=0..1
    const trunk = new THREE.CylinderGeometry(0.085, 0.15, 1, 7);
    trunk.translate(0, 0.5, 0);
    this.trunkGeo = mark(trunk);

    // pine: three stacked cones
    const pineParts = [];
    const c1 = new THREE.ConeGeometry(1.24, 1.55, 7);
    addPart(pineParts, c1, [0, 1.34, 0], [0, 0.3, 0]);
    const c2 = new THREE.ConeGeometry(0.98, 1.36, 7);
    addPart(pineParts, c2, [0, 2.15, 0], [0, 0.9, 0]);
    const c3 = new THREE.ConeGeometry(0.7, 1.26, 7);
    addPart(pineParts, c3, [0, 2.92, 0], [0, 0.1, 0]);
    c1.dispose();
    c2.dispose();
    c3.dispose();
    this.pineGeo = mark(mergeParts(pineParts));

    // round canopy: cluster of low-poly blobs
    const roundParts = [];
    const blob = new THREE.IcosahedronGeometry(1, 1);
    addPart(roundParts, blob, [0, 2.02, 0], [0.1, 0.2, 0], [1.24, 1.12, 1.14]);
    addPart(roundParts, blob, [0.82, 1.68, 0.14], [0.4, 0.5, 0.2], [0.82, 0.78, 0.8]);
    addPart(roundParts, blob, [-0.72, 1.74, -0.16], [0.2, 0.2, 0.5], [0.78, 0.72, 0.76]);
    addPart(roundParts, blob, [0.08, 2.62, -0.1], [0.5, 0.1, 0.3], [0.72, 0.62, 0.68]);
    blob.dispose();
    this.roundGeo = mark(mergeParts(roundParts));

    this.bushGeo = mark(new THREE.IcosahedronGeometry(1, 0));
    this.rockGeo = mark(new THREE.IcosahedronGeometry(1, 0));
    this.curbGeo = mark(new RoundedBoxGeometry(0.23, 0.095, 0.4, 2, 0.035));

    // flower stem: unit height with a pair of little leaves
    const stemParts = [];
    addTube(stemParts, [0, 0, 0], [0, 1, 0], 0.026, 5, 0.012);
    const leafGeo = new THREE.ConeGeometry(0.1, 0.26, 4);
    addPart(stemParts, leafGeo, [0.08, 0.42, 0.0], [0, 0, -1.15], [1, 1, 0.32]);
    addPart(stemParts, leafGeo, [-0.07, 0.58, 0.03], [0.2, 1.5, 1.12], [0.9, 0.9, 0.3]);
    leafGeo.dispose();
    this.flowerStemGeo = mark(mergeParts(stemParts));

    // grass tuft: several leaning blades
    const grassParts = [];
    const blade = new THREE.ConeGeometry(0.055, 0.62, 3);
    addPart(grassParts, blade, [0, 0.31, 0], [0, 0.3, 0], [1, 1, 0.5]);
    addPart(grassParts, blade, [0.12, 0.24, 0.06], [0.1, 1.2, 0.32], [0.9, 0.85, 0.5]);
    addPart(grassParts, blade, [-0.13, 0.22, -0.02], [-0.1, 2.1, -0.36], [0.9, 0.8, 0.5]);
    addPart(grassParts, blade, [0.02, 0.2, -0.14], [-0.25, 0.6, 0.1], [0.8, 0.72, 0.5]);
    addPart(grassParts, blade, [-0.04, 0.2, 0.14], [0.28, 2.9, -0.12], [0.82, 0.72, 0.5]);
    blade.dispose();
    this.grassGeo = mark(mergeParts(grassParts));

    // flower head
    const flowerParts = [];
    const petal = new THREE.SphereGeometry(0.075, 7, 5);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      addPart(flowerParts, petal, [Math.cos(a) * 0.09, 0, Math.sin(a) * 0.09], [0, -a, 0.25], [1.0, 0.55, 0.72]);
    }
    addSpherePart(flowerParts, 0.06, [0, 0.04, 0], [1, 0.7, 1], 8, 6);
    petal.dispose();
    this.flowerGeo = mark(mergeParts(flowerParts));
  }

  /* ================================================================ *
   *  Setup: particle pools, items, weather, butterflies
   * ================================================================ */

  _buildPools() {
    this.sparkles = new PointPool(this.scene, 260, { additive: true, sparkle: true });
    this.dust = new PointPool(this.scene, 100, { additive: false, sparkle: false });
    this.fireflies = new FireflySwarm(this.scene, 58);
    this.dustTimer = 0;
    this.trailTimer = 0;
    this.sparkColorA = new THREE.Color().setRGB(1.7, 1.02, 0.3);
    this.sparkColorB = new THREE.Color().setRGB(1.8, 1.36, 0.64);
    this.sparkColorC = new THREE.Color().setRGB(1.5, 0.52, 0.24);
    this.dustColor = new THREE.Color().setRGB(0.55, 0.46, 0.34);
  }

  _buildItems() {
    const nut = new THREE.SphereGeometry(0.19, 16, 12);
    nut.scale(1, 1.18, 1);
    nut.translate(0, -0.02, 0);
    this.acornNutGeo = nut;
    this.acornMat = new THREE.MeshStandardMaterial({
      color: 0xffc552,
      roughness: 0.3,
      metalness: 0.5,
      emissive: 0xff9a1c,
      emissiveIntensity: 0.36,
    });
    const capParts = [];
    const dome = new THREE.SphereGeometry(0.212, 16, 8, 0, TAU, 0, Math.PI * 0.5);
    addPart(capParts, dome, [0, 0.09, 0], [0, 0, 0], [1, 0.72, 1]);
    const stem = new THREE.CylinderGeometry(0.022, 0.03, 0.14, 6);
    addPart(capParts, stem, [0, 0.25, 0], [0.18, 0, 0.1]);
    dome.dispose();
    stem.dispose();
    this.acornCapGeo = mergeParts(capParts);
    this.acornCapMat = new THREE.MeshStandardMaterial({
      color: 0xb57d2f,
      roughness: 0.38,
      metalness: 0.75,
      emissive: 0x6e3a08,
      emissiveIntensity: 0.24,
      flatShading: true,
    });
    this.itemRingGeo = new THREE.TorusGeometry(0.44, 0.016, 8, 44);
    this.itemRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.25, 0.82, 0.28),
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.itemGlowMat = new THREE.SpriteMaterial({
      map: this.textures.glow,
      color: new THREE.Color(1.4, 0.9, 0.32),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.4,
    });
    this.itemStarMat = new THREE.SpriteMaterial({
      map: this.textures.star,
      color: new THREE.Color(1.75, 1.3, 0.6),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.8,
    });
    this.itemGroundMat = new THREE.MeshBasicMaterial({
      map: this.textures.glow,
      color: new THREE.Color(0.95, 0.64, 0.24),
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const plane = new THREE.PlaneGeometry(2.2, 2.2);
    plane.rotateX(-Math.PI / 2);
    this.itemGroundGeo = plane;
  }

  _makeItem(s, index) {
    const lanePattern = [0, 1.3, -1.3, 0, 1.25, -1.25, 0, 1.35, 0.8, -0.8, 1.25, -1.25, 0];
    const lane = lanePattern[index % lanePattern.length];
    const jitter = Math.sin(index * 2.3) * 0.07;
    const u = lane + jitter;
    const group = new THREE.Group();
    const nutGroup = new THREE.Group();
    const nut = new THREE.Mesh(this.acornNutGeo, this.acornMat);
    const cap = new THREE.Mesh(this.acornCapGeo, this.acornCapMat);
    nut.castShadow = true;
    nutGroup.add(nut, cap);
    const ring = new THREE.Mesh(this.itemRingGeo, this.itemRingMat);
    const halo = new THREE.Sprite(this.itemGlowMat);
    halo.scale.set(1.05, 1.05, 1);
    const star = new THREE.Sprite(this.itemStarMat);
    star.scale.set(0.5, 0.5, 1);
    star.position.set(0.22, 0.24, 0.06);
    const ground = new THREE.Mesh(this.itemGroundGeo, this.itemGroundMat);
    ground.position.y = -1.97;
    group.add(ground, halo, ring, nutGroup, star);
    const smp = laneSample(s, u, {});
    group.position.set(smp.x, 2.06, smp.z);
    this.scene.add(group);
    return {
      s,
      u,
      x: smp.x,
      z: smp.z,
      group,
      nutGroup,
      ring,
      star,
      phase: index * 1.7 + 0.3,
      collected: false,
      index,
    };
  }

  _spawnItems(playerS) {
    while (this.nextItemS < playerS + 210 && this.items.length < 14) {
      const idx = this.itemCount++;
      const item = this._makeItem(this.nextItemS, idx);
      this.items.push(item);
      const spacing = 21 + (((idx * 37) % 9) + 1) * 0.8;
      this.nextItemS += spacing;
    }
  }

  /* ================================================================ *
   *  Weather
   * ================================================================ */

  _buildWeather() {
    /* ---- rain ---- */
    this.rainCount = 420;
    const rayData = new Float32Array(this.rainCount * 2 * 3);
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rayData, 3).setUsage(THREE.DynamicDrawUsage));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xcfe2f6,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    this.rainLines.renderOrder = 8;
    this.scene.add(this.rainLines);
    this.rainData = [];
    const rrng = mulberry32(919191);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainData.push({
        x: (rrng() - 0.5) * 34,
        y: rrng() * 16,
        z: (rrng() - 0.5) * 34,
        speed: 20 + rrng() * 9,
        len: 0.5 + rrng() * 0.5,
      });
    }
    this.rainPositions = rayData;

    /* ---- petals ---- */
    this.petalCount = 190;
    const petaGeo = new THREE.CircleGeometry(0.06, 9);
    petaGeo.scale(0.88, 1.32, 1);
    petaGeo.rotateX(-Math.PI / 2 + 0.2);
    this.petalGeo = petaGeo;
    const petalMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    this.petalMesh = new THREE.InstancedMesh(petaGeo, petalMat, this.petalCount);
    this.petalMesh.frustumCulled = false;
    this.petalMesh.visible = false;
    this.petalMesh.castShadow = false;
    const petalPalette = ['#f6b3c2', '#f8c6ce', '#ffe1d6', '#f3a4b6', '#fff1e3', '#f7cdd8', '#ffd7c4'];
    this.petalData = [];
    const prng = mulberry32(121314);
    for (let i = 0; i < this.petalCount; i++) {
      this.petalMesh.setColorAt(i, new THREE.Color(petalPalette[i % petalPalette.length]));
      this.petalData.push({
        x: (prng() - 0.5) * 34,
        y: 0.2 + prng() * 12,
        z: (prng() - 0.5) * 34,
        fall: 0.45 + prng() * 0.6,
        driftX: 0.5 + prng() * 1.3,
        driftZ: -0.2 + prng() * 0.9,
        spinX: 0.8 + prng() * 2.0,
        spinY: 0.5 + prng() * 1.6,
        spinZ: 0.6 + prng() * 1.8,
        rx: prng() * TAU,
        ry: prng() * TAU,
        rz: prng() * TAU,
      scale: 0.5 + prng() * 0.62,
        phase: prng() * TAU,
        wobble: 0.5 + prng() * 1.2,
      });
    }
    this.petalMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.petalMesh);
  }

  /* ================================================================ *
   *  Butterflies
   * ================================================================ */

  _buildButterflies() {
    this.butterflies = [];
    const wingGeo = new THREE.CircleGeometry(0.15, 8);
    wingGeo.rotateX(-Math.PI / 2);
    wingGeo.scale(1.0, 1, 1.35);
    wingGeo.translate(0.12, 0, 0);
    const bodyGeo = new THREE.CapsuleGeometry(0.022, 0.07, 3, 6);
    bodyGeo.rotateX(Math.PI / 2);
    const colors = ['#ffb24d', '#f8e08e', '#f28b82', '#f6f1e6', '#f2a7c4', '#9fd2f0'];
    const rng = mulberry32(60606);
    for (let i = 0; i < 6; i++) {
      const col = new THREE.Color(colors[i % colors.length]);
      const mat = new THREE.MeshStandardMaterial({
        color: col,
        roughness: 0.8,
        metalness: 0,
        side: THREE.DoubleSide,
        emissive: col.clone().multiplyScalar(0.15),
      });
      const group = new THREE.Group();
      const wingR = new THREE.Mesh(wingGeo, mat);
      const wingLPivot = new THREE.Group();
      const wingL = new THREE.Mesh(wingGeo, mat);
      wingL.scale.x = -1;
      wingLPivot.add(wingL);
      const body = new THREE.Mesh(bodyGeo, mat);
      group.add(wingR, wingLPivot, body);
      this.scene.add(group);
      this.butterflies.push({
        group,
        wingR,
        wingL: wingLPivot,
        s: 0,
        lane: 0,
        alt: 0,
        phase: rng() * TAU,
        wobble: 0.6 + rng() * 0.8,
        flap: 9 + rng() * 5,
        side: i % 2 === 0 ? 1 : -1,
        index: i,
      });
    }
    this._butterflySeeded = false;
  }

  _seedButterflies(playerS) {
    for (const b of this.butterflies) {
      b.s = playerS + 6 + b.index * 10 + Math.random() * 6;
      b.lane = b.side * (4.3 + Math.random() * 3.3);
      b.alt = 0.8 + Math.random() * 1.1;
    }
    this._butterflySeeded = true;
  }

  /* ================================================================ *
   *  Reset / chunk streaming
   * ================================================================ */

  reset(startS) {
    for (const chunk of this.chunks.values()) this._disposeChunk(chunk);
    this.chunks.clear();
    for (const item of this.items) this.scene.remove(item.group);
    this.items = [];
    this.itemIndex = 0;
    this.itemCount = 0;
    this.collectedTotal = 0;
    this.nextItemS = startS + 18;
    this.sparkles.clear();
    this.dust.clear();

    const first = Math.floor((startS - 52) / CHUNK_L);
    const last = Math.floor((startS + 280) / CHUNK_L);
    for (let i = first; i <= last; i++) this._ensureChunk(i);
    this._spawnItems(startS);
    this._seedButterflies(startS);
    this.fireflies.resetAround(centerX(startS), -startS);
  }

  _ensureChunk(index) {
    if (this.chunks.has(index)) return this.chunks.get(index);
    const chunk = this._buildChunk(index);
    this.scene.add(chunk);
    this.chunks.set(index, chunk);
    return chunk;
  }

  _disposeChunk(chunk) {
    this.scene.remove(chunk);
    chunk.traverse((o) => {
      if (o.isMesh && o.geometry && !o.geometry.userData.shared) {
        o.geometry.dispose();
      }
      if (o.isSprite && o.material && o.material.userData && o.material.userData.own) {
        o.material.dispose();
      }
    });
  }

  _inLandmark(landmark, s, lat, marginS = 4.0, marginLat = 3.3) {
    if (!landmark) return false;
    if (Math.sign(lat) !== Math.sign(landmark.lat)) return false;
    return Math.abs(s - landmark.s) < marginS && Math.abs(Math.abs(lat) - Math.abs(landmark.lat)) < marginLat;
  }

  /* ================================================================ *
   *  Chunk generation
   * ================================================================ */

  _buildChunk(index) {
    const group = new THREE.Group();
    group.name = `Chunk_${index}`;
    const s0 = index * CHUNK_L;
    const s1 = s0 + CHUNK_L;
    const rng = mulberry32(seedFrom(0xc0ffee, index + 50000));
    const rotors = [];
    const smoke = [];
    const nearProps = [];

    // ---- special landmark for this chunk
    let landmark = null;
    const m9 = ((index % 9) + 9) % 9;
    const cycle = Math.floor((index - m9) / 9);
    if (m9 === 2) {
      const side = (((cycle % 2) + 2) % 2 === 0) ? -1 : 1;
      landmark = {
        type: 'windmill',
        side,
        lat: side * (10.8 + rng() * 2.0),
        s: s0 + 9.5 + rng() * 5,
      };
    } else if (m9 === 6) {
      const side = (((cycle % 2) + 2) % 2 === 0) ? 1 : -1;
      landmark = {
        type: 'cottage',
        side,
        lat: side * (9.4 + rng() * 1.6),
        s: s0 + 8.5 + rng() * 6,
      };
    }

    // ------------------------------------------------------------ road
    {
      const cA = C('#c9b39b');
      const cB = C('#b9a189');
      const sA = C('#8b7759');
      const sB = C('#6d7a52');
      const cDash = C('#f6e9cd');
      const roadParts = [];
      roadParts.push(
        buildRibbon(
          s0,
          s1,
          [-shoulderHalf, -roadHalf, -1.8, 0, 1.8, roadHalf, shoulderHalf],
          CHUNK_ROWS,
          (_s, u) => roadY(u),
          (s, u, _y, c) => {
            const a = Math.abs(u);
            const n = fbm2(s * 0.2 + 3.1, u * 0.37 + 8.7);
            if (a > roadHalf) {
              const edge = smoothstep(shoulderHalf, roadHalf, a);
              c.copy(sB).lerp(sA, n * 0.85 + 0.1);
              c.multiplyScalar(0.86 + 0.16 * edge);
            } else {
              c.copy(cA).lerp(cB, n * 0.8 + 0.1);
              c.lerp(sA, smoothstep(roadHalf - 0.4, roadHalf, a) * 0.55);
              c.multiplyScalar(0.93 + 0.12 * fbm2(s * 0.33, u * 0.5));
            }
          },
          (s, u) => [u / 3.6, s / 3.6]
        )
      );
      for (let k = 0; k < 4; k++) {
        const ds = k * 6 + 1.05;
        const de = ds + 2.15;
        if (de > CHUNK_L - 0.3) continue;
        roadParts.push(
          buildRibbon(
            s0 + ds,
            s0 + de,
            [-0.07, 0.07],
            1,
            () => 0.0905,
            (_s, _u, _y, c) => {
              c.copy(cDash);
            },
            (s, u) => [u, s]
          )
        );
      }
      const road = new THREE.Mesh(mergeParts(roadParts), this.roadMat);
      road.receiveShadow = true;
      group.add(road);
    }

    // ------------------------------------------------------------ curbs
    {
      const curbItems = [];
      const curbColors = [C('#c9baa1'), C('#b9a98f'), C('#d0c0a7'), C('#ab9c84'), C('#c2b197')];
      const count = Math.floor(CHUNK_L / 1.05);
      for (const side of [-1, 1]) {
        for (let k = 0; k < count; k++) {
          if (rng() < 0.24) continue;
          const s = s0 + 0.5 + k * 1.05 + (rng() - 0.5) * 0.1;
          const smp = laneSample(s, side * (3.07 + (rng() - 0.5) * 0.035), {});
          const y = 0.04 + (rng() - 0.5) * 0.01;
          const sc = 0.82 + rng() * 0.26;
          curbItems.push({
            p: new THREE.Vector3(smp.x, y, smp.z),
            ry: smp.yaw + (rng() - 0.5) * 0.22,
            s: new THREE.Vector3(sc, 0.65 + rng() * 0.25, 0.85 + rng() * 0.25),
            c: curbColors[Math.floor(rng() * curbColors.length)],
          });
        }
      }
      const curbs = makeInstances(this.curbGeo, this.curbMat, curbItems, { cast: false, receive: true });
      if (curbs) group.add(curbs);
    }

    // ------------------------------------------------------------ terrain
    {
      const gDark = C('#2f5a34');
      const gMid = C('#4d7c3e');
      const gLight = C('#7b9a47');
      const gGold = C('#a99b4c');
      const gDeep = C('#274733');
      for (const side of [-1, 1]) {
        const cols = side > 0 ? TERRAIN_COLS.slice() : TERRAIN_COLS.slice().reverse().map((d) => -d);
        const geo = buildRibbon(
          s0,
          s1,
          cols,
          CHUNK_ROWS,
          (s, u) => terrainHeight(s, u),
          (s, u, y, c) => {
            const n1 = fbm2(s * 0.045 + (side > 0 ? 40 : 0), u * 0.075 + 13.7);
            const n2 = fbm2(s * 0.12 + 5.5, u * 0.16 + 2.2);
            const d = Math.abs(u);
            c.copy(gMid).lerp(gLight, smoothstep(0.32, 0.78, n1));
            c.lerp(gDark, smoothstep(0.5, 0.9, n2) * 0.55);
            c.lerp(gGold, smoothstep(0.58, 0.88, fbm2(s * 0.021 + 17, u * 0.03 + 51)) * 0.55);
            c.lerp(gDeep, smoothstep(14, 34, d) * 0.42);
            c.multiplyScalar(0.86 + 0.22 * fbm2(s * 0.3 + 9, u * 0.4));
            c.multiplyScalar(1 + smoothstep(0.4, 2.8, y) * 0.08);
          },
          (s, u) => [u * 0.11, s * 0.11]
        );
        const mesh = new THREE.Mesh(geo, this.terrainMat);
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    }

    // ------------------------------------------------------------ tree / prop scatter
    const trunkItems = [];
    const pineItems = [];
    const roundItems = [];
    const bushItems = [];
    const rockItems = [];
    const grassItems = [];
    const flowerItems = [];
    const flowerStemItems = [];
    const colliders = [];

    const pineColors = ['#245c46', '#2d6a4f', '#23534c', '#33704f', '#2b6247', '#3e7552', '#265b40'].map(C);
    const roundColors = ['#4b8446', '#67984f', '#3f7a4c', '#7c9e4d', '#598a50', '#3c6d4d', '#6e954e'].map(C);
    const blossomColors = ['#ef9fb2', '#f5b6c2', '#e98aa4', '#f2be9e', '#f2a9bd'].map(C);
    const autumnColors = ['#dfa04a', '#d4843f', '#e5b256', '#c97438'].map(C);
    const trunkColors = ['#cfc7b8', '#c2b8a6', '#dad2c2', '#b5ab9a'].map(C);
    const bushColors = ['#437a45', '#538d4b', '#63964f', '#b96577', '#d39a46', '#3b6f4c', '#6f9a54'].map(C);
    const rockColors = ['#b3ad9f', '#a39c8e', '#c0b9a9', '#989181', '#ab9d87'].map(C);
    const grassColors = ['#4d8440', '#609547', '#79a04d', '#43773c', '#86a654', '#5d8d4b'].map(C);
    const flowerColors = ['#ef8293', '#ffd166', '#f7eddc', '#ed8c58', '#c38bd8', '#f4a9bd', '#ffe08a', '#f2ebdf'].map(C);

    const smp = {};
    // trees
    for (const side of [-1, 1]) {
      const count = 12 + Math.floor(rng() * 4);
      for (let i = 0; i < count; i++) {
        const s = s0 + rng() * CHUNK_L;
        const d = 10.9 + Math.pow(rng(), 1.08) * 22.2;
        const lat = side * d;
        if (this._inLandmark(landmark, s, lat, 5.6, 4.7)) continue;
        laneSample(s, lat, smp);
        const y = terrainHeight(s, lat);
        const kind = rng() < 0.42 ? 'pine' : 'round';
        const sc = kind === 'pine' ? 1.14 + rng() * 0.92 : 1.04 + rng() * 0.86;
        const trunkH = kind === 'pine' ? sc * 1.35 : sc * 1.75;
        const yaw = rng() * TAU;
        trunkItems.push({
          p: new THREE.Vector3(smp.x, y - 0.1, smp.z),
          ry: yaw,
          s: new THREE.Vector3(sc * 1.32, trunkH, sc * 1.32),
          c: trunkColors[Math.floor(rng() * trunkColors.length)],
        });
        let col;
        if (kind === 'pine') {
          col = pineColors[Math.floor(rng() * pineColors.length)];
        } else {
          const roll = rng();
          if (roll < 0.2 && d < 17) col = blossomColors[Math.floor(rng() * blossomColors.length)];
          else if (roll < 0.26) col = autumnColors[Math.floor(rng() * autumnColors.length)];
          else col = roundColors[Math.floor(rng() * roundColors.length)];
        }
        const item = {
          p: new THREE.Vector3(smp.x, y - 0.04, smp.z),
          rx: (rng() - 0.5) * 0.07,
          ry: yaw,
          rz: (rng() - 0.5) * 0.07,
          s: new THREE.Vector3(sc * (0.92 + rng() * 0.18), sc, sc * (0.92 + rng() * 0.18)),
          c: col,
        };
        if (kind === 'pine') pineItems.push(item);
        else roundItems.push(item);
        if (d < 23) {
          colliders.push({
            x: smp.x,
            y: y + (kind === 'pine' ? 2.05 : 1.85) * sc,
            z: smp.z,
            r: (kind === 'pine' ? 1.2 : 1.42) * sc,
          });
        }
      }
    }

    // small ornamental trees closer to the roadside (they stay below the camera corridor)
    for (const side of [-1, 1]) {
      for (let i = 0; i < 2; i++) {
        const s = s0 + rng() * CHUNK_L;
        const d = 7.9 + rng() * 2.3;
        const lat = side * d;
        if (this._inLandmark(landmark, s, lat, 4.6, 3.8)) continue;
        laneSample(s, lat, smp);
        const y = terrainHeight(s, lat);
        const kind = rng() < 0.3 ? 'pine' : 'round';
        const sc = kind === 'pine' ? 0.72 + rng() * 0.2 : 0.62 + rng() * 0.22;
        const yaw = rng() * TAU;
        const trunkH = kind === 'pine' ? sc * 1.35 : sc * 1.75;
        trunkItems.push({
          p: new THREE.Vector3(smp.x, y - 0.08, smp.z),
          ry: yaw,
          s: new THREE.Vector3(sc * 1.32, trunkH, sc * 1.32),
          c: trunkColors[Math.floor(rng() * trunkColors.length)],
        });
        let col;
        if (kind === 'pine') col = pineColors[Math.floor(rng() * pineColors.length)];
        else {
          const roll = rng();
          if (roll < 0.55) col = blossomColors[Math.floor(rng() * blossomColors.length)];
          else if (roll < 0.75) col = roundColors[Math.floor(rng() * roundColors.length)];
          else col = autumnColors[Math.floor(rng() * autumnColors.length)];
        }
        const item = {
          p: new THREE.Vector3(smp.x, y - 0.04, smp.z),
          rx: (rng() - 0.5) * 0.06,
          ry: yaw,
          rz: (rng() - 0.5) * 0.06,
          s: new THREE.Vector3(sc * (0.94 + rng() * 0.12), sc, sc * (0.94 + rng() * 0.12)),
          c: col,
        };
        if (kind === 'pine') pineItems.push(item);
        else roundItems.push(item);
        colliders.push({
          x: smp.x,
          y: y + (kind === 'pine' ? 2.05 : 1.85) * sc,
          z: smp.z,
          r: (kind === 'pine' ? 1.2 : 1.42) * sc,
        });
      }
    }

    // bushes
    for (let i = 0; i < 18; i++) {
      const side = rng() < 0.5 ? -1 : 1;
      const s = s0 + rng() * CHUNK_L;
      const d = 5.0 + rng() * 6.6;
      const lat = side * d;
      if (this._inLandmark(landmark, s, lat, 3.4, 2.8)) continue;
      laneSample(s, lat, smp);
      const y = terrainHeight(s, lat);
      const sc = 0.38 + rng() * 0.68;
      bushItems.push({
        p: new THREE.Vector3(smp.x, y + sc * 0.38, smp.z),
        rx: (rng() - 0.5) * 0.2,
        ry: rng() * TAU,
        rz: (rng() - 0.5) * 0.2,
        s: new THREE.Vector3(sc * (0.9 + rng() * 0.45), sc * (0.7 + rng() * 0.2), sc * (0.9 + rng() * 0.45)),
        c: bushColors[Math.floor(rng() * bushColors.length)],
      });
    }
    // rocks
    for (let i = 0; i < 12; i++) {
      const side = rng() < 0.5 ? -1 : 1;
      const s = s0 + rng() * CHUNK_L;
      const d = 4.75 + Math.pow(rng(), 1.3) * 9.5;
      const lat = side * d;
      if (this._inLandmark(landmark, s, lat, 3.0, 2.6)) continue;
      laneSample(s, lat, smp);
      const y = terrainHeight(s, lat);
      const big = rng() < 0.18 && d > 7;
      const sc = big ? 0.75 + rng() * 0.55 : 0.16 + rng() * 0.44;
      rockItems.push({
        p: new THREE.Vector3(smp.x, y + sc * 0.26, smp.z),
        rx: rng() * TAU,
        ry: rng() * TAU,
        rz: rng() * TAU,
        s: new THREE.Vector3(sc * (1.0 + rng() * 0.5), sc * (0.62 + rng() * 0.35), sc * (0.85 + rng() * 0.4)),
        c: rockColors[Math.floor(rng() * rockColors.length)],
      });
    }
    // grass tufts
    for (let i = 0; i < 108; i++) {
      const side = rng() < 0.5 ? -1 : 1;
      const s = s0 + rng() * CHUNK_L;
      const d = 4.42 + Math.pow(rng(), 1.22) * 7.2;
      const lat = side * d;
      if (landmark && Math.sign(lat) === Math.sign(landmark.lat) && Math.abs(s - landmark.s) < 2.7 && Math.abs(d - Math.abs(landmark.lat)) < 2.1) continue;
      laneSample(s, lat, smp);
      const y = terrainHeight(s, lat);
      const sc = 0.46 + rng() * 0.58;
      grassItems.push({
        p: new THREE.Vector3(smp.x, y - 0.02, smp.z),
        ry: rng() * TAU,
        rx: (rng() - 0.5) * 0.15,
        s: new THREE.Vector3(sc * (0.85 + rng() * 0.3), sc * (0.8 + rng() * 0.45), sc * (0.85 + rng() * 0.3)),
        c: grassColors[Math.floor(rng() * grassColors.length)],
      });
    }
    // flowers
    for (let i = 0; i < 58; i++) {
      const side = rng() < 0.5 ? -1 : 1;
      const s = s0 + rng() * CHUNK_L;
      const d = 4.45 + Math.pow(rng(), 1.3) * 5.2;
      const lat = side * d;
      if (landmark && Math.sign(lat) === Math.sign(landmark.lat) && Math.abs(s - landmark.s) < 2.7 && Math.abs(d - Math.abs(landmark.lat)) < 2.0) continue;
      laneSample(s, lat, smp);
      const y = terrainHeight(s, lat);
      const sc = 0.72 + rng() * 0.62;
      const stemH = 0.2 + rng() * 0.3;
      const leanX = (rng() - 0.5) * 0.16;
      flowerItems.push({
        p: new THREE.Vector3(smp.x + leanX, y + stemH + 0.01, smp.z),
        rx: (rng() - 0.5) * 0.5,
        ry: rng() * TAU,
        rz: (rng() - 0.5) * 0.5,
        s: sc,
        c: flowerColors[Math.floor(rng() * flowerColors.length)],
      });
      flowerStemItems.push({
        p: new THREE.Vector3(smp.x, y - 0.02, smp.z),
        ry: rng() * TAU,
        rx: (rng() - 0.5) * 0.1,
        rz: (rng() - 0.5) * 0.1,
        s: new THREE.Vector3(0.85 + rng() * 0.25, stemH * (1.0 + rng() * 0.1), 0.85 + rng() * 0.25),
        c: grassColors[Math.floor(rng() * grassColors.length)],
      });
    }

    const add = (mesh) => {
      if (mesh) group.add(mesh);
    };
    add(makeInstances(this.trunkGeo, this.trunkMat, trunkItems, { cast: true, receive: true }));
    add(makeInstances(this.pineGeo, this.foliageMat, pineItems, { cast: true, receive: true }));
    add(makeInstances(this.roundGeo, this.foliageMat, roundItems, { cast: true, receive: true }));
    add(makeInstances(this.bushGeo, this.foliageMat, bushItems, { cast: true, receive: true }));
    add(makeInstances(this.rockGeo, this.rockMat, rockItems, { cast: true, receive: true }));
    add(makeInstances(this.grassGeo, this.grassMat, grassItems, { cast: false, receive: true }));
    add(makeInstances(this.flowerGeo, this.flowerMat, flowerItems, { cast: false, receive: false }));
    add(makeInstances(this.flowerStemGeo, this.grassMat, flowerStemItems, { cast: false, receive: false }));

    // ------------------------------------------------------------ landmark structures
    if (landmark) {
      laneSample(landmark.s, landmark.lat, smp);
      const y = terrainHeight(landmark.s, landmark.lat);
      const dx = -Math.sign(landmark.lat) * smp.rx;
      const dz = -Math.sign(landmark.lat) * smp.rz;
      const faceYaw = Math.atan2(-dx, -dz);
      if (landmark.type === 'windmill') {
        const mill = createWindmill(this.structMats);
        mill.position.set(smp.x, y - 0.12, smp.z);
        mill.rotation.y = faceYaw;
        group.add(mill);
        rotors.push(mill.userData.rotor);
        colliders.push({ x: smp.x, y: y + 3.2, z: smp.z, r: 2.25 });
      } else {
        const cottage = createCottage(this.structMats, this.textures.smoke);
        for (const s of cottage.userData.smoke || []) s.mat.userData.own = true;
        cottage.position.set(smp.x, y - 0.1, smp.z);
        cottage.rotation.y = faceYaw + 0.12 * (rng() - 0.5);
        group.add(cottage);
        if (cottage.userData.smoke) smoke.push(...cottage.userData.smoke);
        colliders.push({ x: smp.x, y: y + 2.3, z: smp.z, r: 3.15 });
      }
    }

    // ------------------------------------------------------------ fence (some chunks)
    if ((((index % 3) + 3) % 3) === 0) {
      const side = ((Math.floor(index / 3) % 2) + 2) % 2 === 0 ? 1 : -1;
      const fence = this._buildFence(s0, s1, side, rng);
      if (fence) group.add(fence);
    }

    // ------------------------------------------------------------ lantern (every other chunk)
    if ((((index % 2) + 2) % 2) === 0) {
      const side = ((Math.floor(index / 2) % 2) + 2) % 2 === 0 ? 1 : -1;
      const ls = s0 + 12;
      const lat = side * 5.72;
      laneSample(ls, lat, smp);
      const ly = terrainHeight(ls, lat);
      const lantern = createLantern(this.structMats, side, this.textures.glow, this.lanternGlowMat);
      lantern.position.set(smp.x, ly - 0.06, smp.z);
      lantern.rotation.y = smp.yaw;
      group.add(lantern);
      nearProps.push(lantern);
    }

    group.userData = { index, rotors, smoke, colliders, nearProps };
    return group;
  }

  _buildFence(s0, s1, side, rng) {
    const parts = [];
    const postCount = 8;
    const postPositions = [];
    const smp = {};
    for (let i = 0; i < postCount; i++) {
      const s = s0 + 0.8 + i * 3.05;
      const lat = side * (5.22 + Math.sin(s * 0.15 + side) * 0.12);
      laneSample(s, lat, smp);
      const y = terrainHeight(s, lat) - 0.08;
      const h = 0.9 + (rng() - 0.5) * 0.09;
      addRBox(parts, 0.16, h, 0.16, [smp.x, y + h * 0.5, smp.z], [0, smp.yaw + (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.05], 0.035, 2);
      postPositions.push({ x: smp.x, y, z: smp.z, h });
    }
    for (let i = 0; i < postPositions.length - 1; i++) {
      const a = postPositions[i];
      const b = postPositions[i + 1];
      for (const level of [0.42, 0.72]) {
        addTube(parts, [a.x, a.y + a.h * level, a.z], [b.x, b.y + b.h * level, b.z], 0.036, 6);
      }
    }
    if (!parts.length) return null;
    const mesh = new THREE.Mesh(mergeParts(parts), this.fenceMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  /* ================================================================ *
   *  Weather update
   * ================================================================ */

  _updateRain(dt, player, camera) {
    const opacity = this.env.rainOpacity;
    if (opacity < 0.015) {
      this.rainLines.visible = false;
      return;
    }
    this.rainLines.visible = true;
    this.rainMat.opacity = opacity * 0.55;
    const cx = camera.position.x;
    const cz = camera.position.z;
    const data = this.rainData;
    const out = this.rainPositions;
    const playerSpeed = player.speed || 0;
    const windX = -1.1;
    const windZ = 1.0 + playerSpeed * 0.22;
    for (let i = 0; i < this.rainCount; i++) {
      const d = data[i];
      d.y -= d.speed * dt;
      d.x += windX * dt;
      d.z += windZ * dt;
      if (d.y < 0) {
        d.y += 16;
        d.x = (Math.random() - 0.5) * 34;
        d.z = (Math.random() - 0.5) * 34;
      }
      if (d.x < -17) d.x += 34;
      if (d.z > 17) d.z -= 34;
      const wx = cx + d.x;
      const wy = d.y;
      const wz = cz + d.z;
      const k = i * 6;
      out[k] = wx;
      out[k + 1] = wy;
      out[k + 2] = wz;
      out[k + 3] = wx - windX * 0.028;
      out[k + 4] = wy + d.len;
      out[k + 5] = wz - windZ * 0.028;
    }
    this.rainLines.geometry.attributes.position.needsUpdate = true;
  }

  _updatePetals(dt, t, player) {
    const opacity = this.env.petalOpacity;
    if (opacity < 0.015) {
      this.petalMesh.visible = false;
      return;
    }
    this.petalMesh.visible = true;
    this.petalMesh.count = Math.max(1, Math.round(opacity * this.petalCount));
    const data = this.petalData;
    const dummy = _dummy;
    for (let i = 0; i < this.petalCount; i++) {
      const p = data[i];
      p.y -= p.fall * dt;
      p.x += (p.driftX + Math.sin(t * p.wobble + p.phase) * 0.5) * dt;
      p.z += (p.driftZ + (player.speed || 0) * 0.5) * dt;
      if (p.y < 0.12) {
        p.y += 12;
        p.x = (Math.random() - 0.5) * 34;
        p.z = (Math.random() - 0.5) * 34;
      }
      if (p.x > 17) p.x -= 34;
      else if (p.x < -17) p.x += 34;
      if (p.z > 17) p.z -= 34;
      else if (p.z < -17) p.z += 34;
      p.rx += p.spinX * dt;
      p.ry += p.spinY * dt;
      p.rz += p.spinZ * dt;
      dummy.position.set(player.x + p.x, p.y, player.z + p.z);
      dummy.rotation.set(p.rx, p.ry, p.rz);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      this.petalMesh.setMatrixAt(i, dummy.matrix);
    }
    this.petalMesh.instanceMatrix.needsUpdate = true;
  }

  _updateButterflies(dt, t, player) {
    const visible = this.env.fireflyOpacity < 0.7 && this.env.rainOpacity < 0.5 && this.env.starOpacity < 0.6;
    const smp = {};
    for (const b of this.butterflies) {
      b.group.visible = visible;
      if (!visible) continue;
      if (b.s < player.s - 7) b.s += 66;
      const s = b.s + Math.sin(t * 0.4 + b.phase) * 1.8;
      const lat = b.lane + Math.sin(t * 0.85 + b.phase) * 1.25;
      laneSample(s, lat, smp);
      const baseY = terrainHeight(s, lat);
      b.group.position.set(smp.x, baseY + b.alt + Math.sin(t * 2.2 + b.phase) * 0.28, smp.z);
      b.group.rotation.y = smp.yaw + Math.sin(t * 0.8 + b.phase) * 0.9;
      b.group.rotation.z = Math.sin(t * 1.6 + b.phase) * 0.15;
      const flap = Math.sin(t * b.flap + b.phase);
      b.wingR.rotation.z = 0.15 + flap * 0.95;
      b.wingL.rotation.z = -0.15 - flap * 0.95;
    }
  }

  /* ================================================================ *
   *  Environment application
   * ================================================================ */

  _getEnvMap(timeKey, weatherKey, target) {
    const key = `${timeKey}:${weatherKey}`;
    let rt = this.envMaps.get(key);
    if (!rt) {
      rt = createEnvironmentMap(this.renderer, target);
      this.envMaps.set(key, rt);
    }
    return rt;
  }

  setMood(timeKey, weatherKey, immediate = false) {
    if (!ENV_PRESETS[timeKey]) timeKey = 'day';
    if (!WEATHER_PRESETS[weatherKey]) weatherKey = 'clear';
    this.timeKey = timeKey;
    this.weatherKey = weatherKey;
    this.envTarget = resolveEnv(timeKey, weatherKey);
    const rt = this._getEnvMap(timeKey, weatherKey, this.envTarget);
    this.envMap = rt;
    this.scene.environment = rt.texture;
    if (immediate) {
      this.env = cloneEnv(this.envTarget);
      this._applyEnv();
    }
  }

  _applyEnv() {
    const e = this.env;
    const fog = this.scene.fog;
    fog.color.copy(e.fogColor);
    fog.near = e.fogNear;
    fog.far = e.fogFar;
    this.hemi.color.copy(e.hemiSky);
    this.hemi.groundColor.copy(e.hemiGround);
    this.hemi.intensity = e.hemiIntensity;
    this.keyLight.color.copy(e.keyColor);
    this.keyLight.intensity = e.keyIntensity;
    this.fillLight.color.copy(e.fillColor);
    this.fillLight.intensity = e.fillIntensity;

    this.roadMat.roughness = lerp(0.93, 0.3, clamp(e.wetness, 0, 1));
    this.roadMat.metalness = e.wetness * 0.24;
    this.roadMat.envMapIntensity = 0.35 + e.wetness * 0.85;

    this.windowGlass.emissiveIntensity = 0.17 + e.windowGlow * 1.35;
    this.windowGlass.emissive.copy(e.glowColor);
    this.lampGlass.emissiveIntensity = 0.4 + e.lantern * 1.12;
    this.lampGlass.emissive.copy(e.lampColor);
    this.lampGlass.color.copy(e.lampColor).lerp(LAMP_OFF_COLOR, 0.68 * (1 - clamp(e.lantern, 0, 1)));

    const g = this.lanternGlowMat;
    g.color.copy(e.glowColor).multiplyScalar(0.65 + e.lantern * 0.5);
    g.opacity = clamp(0.07 + e.lantern * 0.17, 0.07, 0.46);

    this.itemGlowMat.color.copy(e.glowColor).multiplyScalar(1.15 + e.lantern * 0.24);
    this.itemGlowMat.opacity = clamp(0.26 + e.lantern * 0.13, 0.26, 0.52);
    this.itemGroundMat.color.copy(e.glowColor).multiplyScalar(0.68 + e.lantern * 0.1);
    this.itemGroundMat.opacity = clamp(0.1 + e.lantern * 0.045, 0.1, 0.2);
    this.itemRingMat.color.copy(e.glowColor).multiplyScalar(1.15 + e.lantern * 0.22);
    this.itemRingMat.opacity = 0.55;
    this.itemStarMat.color.copy(e.lampColor).multiplyScalar(1.55 + e.lantern * 0.25);
    this.itemStarMat.opacity = 0.75;

    this.backdrop.applyEnv(e);
    this.rainMat.opacity = e.rainOpacity * 0.55;
  }

  /* ================================================================ *
   *  Projection for particles / stars
   * ================================================================ */

  setPixelRatio(pr) {
    this.pixelRatio = pr;
  }

  setProjection(heightCss, fovRad, pixelRatio) {
    this.pixelRatio = pixelRatio;
    const scale = (heightCss * pixelRatio) / (2 * Math.tan(fovRad * 0.5));
    this.sparkles.setView(1, scale);
    this.dust.setView(1, scale);
    this.fireflies.setView(1, scale);
  }

  /* ================================================================ *
   *  Main per-frame update
   * ================================================================ */

  update(dt, t, player, camera) {
    this.clockT = t;

    copyEnv(this.env, this.envTarget, 1 - Math.exp(-dt * 2.0));
    this._applyEnv();

    this.backdrop.update(dt, t, camera, this.env, this.pixelRatio);

    // ---- chunk streaming
    const first = Math.floor((player.s - 54) / CHUNK_L);
    const last = Math.floor((player.s + 280) / CHUNK_L);
    let built = 0;
    for (let i = first; i <= last; i++) {
      if (!this.chunks.has(i) && built < 2) {
        this._ensureChunk(i);
        built++;
      }
    }
    for (const [idx, chunk] of this.chunks) {
      if (idx < first - 2 || idx > last + 3) {
        this._disposeChunk(chunk);
        this.chunks.delete(idx);
      }
    }
    for (const chunk of this.chunks.values()) {
      const ud = chunk.userData;
      if (ud.nearProps) {
        for (const prop of ud.nearProps) {
          const dx = prop.position.x - camera.position.x;
          const dz = prop.position.z - camera.position.z;
          const k = smoothstep(1.2, 2.7, Math.hypot(dx, dz));
          prop.visible = k > 0.02;
          if (prop.visible) prop.scale.setScalar(k);
        }
      }
      if (ud.rotors) {
        for (const rotor of ud.rotors) rotor.rotation.z = -t * 0.72;
      }
      if (ud.smoke) {
        for (const s of ud.smoke) {
          s.phase += dt * 0.18;
          if (s.phase > 1) s.phase -= 1;
          const p = s.phase;
          s.sprite.position.y = 5.42 + p * 2.3;
          s.sprite.position.x = 0.86 + Math.sin(p * 7 + s.sprite.id) * 0.22 + p * 0.35;
          s.sprite.position.z = 0.86 + Math.cos(p * 5 + s.sprite.id) * 0.16;
          const sc = 0.45 + p * 2.0;
          s.sprite.scale.set(sc, sc, 1);
          s.mat.opacity = Math.sin(Math.min(1, p) * Math.PI) * (0.24 + 0.1 * p);
        }
      }
    }

    // ---- sun / fill light follow the rider
    const targetX = player.x + (player.forwardX || 0) * 4.5;
    const targetZ = player.z + (player.forwardZ || -1) * 4.5;
    this.keyLight.target.position.set(targetX, 0.8, targetZ);
    this.keyLight.position.set(
      targetX + this.env.sunDir.x * 46,
      0.8 + Math.max(0.2, this.env.sunDir.y) * 46,
      targetZ + this.env.sunDir.z * 46
    );
    this.fillLight.target.position.set(targetX, 1.4, targetZ);
    this.fillLight.position.set(
      targetX + this.env.fillDir.x * 30,
      1.4 + (this.env.fillDir.y + 0.25) * 30,
      targetZ + this.env.fillDir.z * 30
    );
    const warmK = clamp((this.env.lantern - 0.3) / 1.6, 0, 1);
    this.heroLight.intensity = warmK * 7.8;
    const sinB = Math.sin(player.yaw || 0);
    const cosB = Math.cos(player.yaw || 0);
    this.heroLight.position.set(
      player.x + sinB * -0.5 + cosB * 0.65,
      3.25,
      player.z + cosB * -0.5 - sinB * 0.65
    );

    this._updateItems(dt, t, player);
    this._updateRain(dt, player, camera);
    this._updatePetals(dt, t, player);
    this.fireflies.update(dt, t, player.x, player.z, this.env.fireflyOpacity, player.speed || 0);
    this._updateButterflies(dt, t, player);
    this._updateTrails(dt, t, player);
    this.sparkles.update(dt);
    this.dust.update(dt);
  }

  _updateItems(dt, t, player) {
    this._spawnItems(player.s);
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      const g = item.group;
      const bob = Math.sin(t * 2.0 + item.phase) * 0.13;
      g.position.y = 2.06 + bob;
      item.nutGroup.rotation.y = t * 1.1 + item.phase;
      item.ring.rotation.y = -t * 0.8 + item.phase * 0.5;
      item.ring.rotation.x = 0.25 + Math.sin(t * 0.9 + item.phase) * 0.16;
      const starPulse = 0.75 + Math.sin(t * 3.2 + item.phase) * 0.25;
      item.star.scale.setScalar(0.36 + 0.24 * starPulse);

      const ds = item.s - player.s;
      if (this.collecting && !item.collected && Math.abs(ds) < 1.35 && Math.abs(item.u - player.u) < 0.86) {
        item.collected = true;
        this._burstItem(item, player);
        this.collectedTotal++;
        if (this.onCollect) this.onCollect(item);
        this.scene.remove(g);
        this.items.splice(i, 1);
        continue;
      }
      if (ds < -18) {
        this.scene.remove(g);
        this.items.splice(i, 1);
      }
    }
  }

  _burstItem(item, player) {
    const pos = new THREE.Vector3();
    const vel = new THREE.Vector3();
    const colors = [this.sparkColorA, this.sparkColorB, this.sparkColorC];
    for (let i = 0; i < 26; i++) {
      pos.set(
        item.x + (Math.random() - 0.5) * 0.3,
        2.05 + (Math.random() - 0.5) * 0.3,
        item.z + (Math.random() - 0.5) * 0.3
      );
      const a = Math.random() * TAU;
      const r = 1.4 + Math.random() * 3.4;
      vel.set(Math.cos(a) * r, 1.2 + Math.random() * 3.8, Math.sin(a) * r);
      const col = colors[Math.floor(Math.random() * colors.length)];
      this.sparkles.emit(pos, vel, col, {
        size: 0.1 + Math.random() * 0.12,
        endSize: 0.02,
        life: 0.55 + Math.random() * 0.65,
        gravity: -3.6,
        drag: 2.1,
        alpha: 1,
      });
    }
    for (let i = 0; i < 6; i++) {
      pos.set(item.x + (Math.random() - 0.5) * 0.9, 2.05 + (Math.random() - 0.5) * 0.7, item.z + (Math.random() - 0.5) * 0.9);
      vel.set((Math.random() - 0.5) * 0.8, 0.5 + Math.random() * 0.6, (Math.random() - 0.5) * 0.8);
      this.sparkles.emit(pos, vel, this.sparkColorB, {
        size: 0.22 + Math.random() * 0.15,
        endSize: 0.38,
        life: 0.35 + Math.random() * 0.25,
        gravity: 0,
        drag: 1.5,
        alpha: 0.55,
      });
    }
    const yaw = player.yaw || 0;
    for (let i = 0; i < 5; i++) {
      pos.set(item.x, 1.8 + Math.random() * 0.8, item.z + 0.4);
      vel.set(Math.sin(yaw) * 5 + (Math.random() - 0.5) * 1.5, 0.8 + Math.random(), Math.cos(yaw) * 5 + (Math.random() - 0.5) * 1.5);
      this.sparkles.emit(pos, vel, this.sparkColorA, {
        size: 0.08,
        endSize: 0.02,
        life: 0.5 + Math.random() * 0.3,
        gravity: 0,
        drag: 1.4,
        alpha: 0.9,
      });
    }
  }

  _updateTrails(dt, t, player) {
    const yaw = player.yaw || 0;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const speed = player.speed || 0;
    const speedNorm = player.speedNorm || 0;

    const dusting = (player.pedaling || player.boost) && speed > 0.9 && this.env.rainOpacity < 0.6;
    if (dusting) {
      this.dustTimer -= dt;
      if (this.dustTimer <= 0) {
        this.dustTimer = (player.boost ? 0.05 : 0.095) / (0.7 + speedNorm * 0.9);
        const pos = new THREE.Vector3(
          player.x + sinY * 1.05 + (Math.random() - 0.5) * 0.22,
          0.22 + Math.random() * 0.12,
          player.z + cosY * 1.05 + (Math.random() - 0.5) * 0.22
        );
        const vel = new THREE.Vector3(
          sinY * (0.6 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.7,
          0.35 + Math.random() * 0.5,
          cosY * (0.6 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.7
        );
        this.dust.emit(pos, vel, this.dustColor, {
          size: player.boost ? 0.28 : 0.2,
          endSize: 0.7 + Math.random() * 0.35,
          life: 0.75 + Math.random() * 0.55,
          gravity: 0.28,
          drag: 1.8,
          alpha: player.boost ? 0.25 : 0.18,
        });
      }
    }
    if (player.boost && speed > 4) {
      this.trailTimer -= dt;
      if (this.trailTimer <= 0) {
        this.trailTimer = 0.05;
        for (let i = 0; i < 2; i++) {
          const pos = new THREE.Vector3(
            player.x + sinY * (1.3 + Math.random() * 0.7) + (Math.random() - 0.5) * 0.6,
            1.0 + Math.random() * 2.0,
            player.z + cosY * (1.3 + Math.random() * 0.7) + (Math.random() - 0.5) * 0.6
          );
          const vel = new THREE.Vector3(
            sinY * (2.0 + Math.random() * 2.0) + (Math.random() - 0.5) * 1.2,
            0.3 + Math.random() * 1.3,
            cosY * (2.0 + Math.random() * 2.0) + (Math.random() - 0.5) * 1.2
          );
          const col = Math.random() < 0.3 ? this.sparkColorC : this.sparkColorA;
          this.sparkles.emit(pos, vel, col, {
            size: 0.065 + Math.random() * 0.055,
            endSize: 0.015,
            life: 0.35 + Math.random() * 0.35,
            gravity: -0.4,
            drag: 2.0,
            alpha: 0.82,
          });
        }
      }
    }
  }

  getNightFactor() {
    return clamp((this.env.lantern - 0.35) / 1.6, 0, 1);
  }

  getMoodLabel() {
    return `${ENV_PRESETS[this.timeKey].name} · ${WEATHER_PRESETS[this.weatherKey].label}`;
  }
}
