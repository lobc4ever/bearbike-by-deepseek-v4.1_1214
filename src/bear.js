import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { WHEEL_RADIUS } from './config.js';
import {
  addPart,
  addRBox,
  addSpherePart,
  addTube,
  clamp,
  damp,
  makeCanvasTexture,
  mergeParts,
  mulberry32,
  pick,
  randomRange,
  setGeometryColor,
  smoothstep,
  TAU,
} from './utils.js';

/* ------------------------------------------------------------------ *
 *  Rig constants (all in bike-root space; forward is -Z)
 * ------------------------------------------------------------------ */

const R = WHEEL_RADIUS; // 0.72
const FRONT_Z = -1.12;
const REAR_Z = 1.12;
const BB = new THREE.Vector3(0, 0.68, 0.24);
const CRANK_LEN = 0.3;
const FRONT_PIVOT = new THREE.Vector3(0, 1.1, -0.8);
const TORSO_PIVOT = new THREE.Vector3(0, 1.67, 0.46);
const GRIP_LOCAL = {
  L: new THREE.Vector3(-0.365, 1.765, -0.445),
  R: new THREE.Vector3(0.365, 1.765, -0.445),
};
const SHOULDER_LOCAL = {
  L: new THREE.Vector3(-0.36, 0.62, -0.08),
  R: new THREE.Vector3(0.36, 0.62, -0.08),
};
const HIP_LOCAL = {
  L: new THREE.Vector3(-0.21, 1.67, 0.47),
  R: new THREE.Vector3(0.21, 1.67, 0.47),
};
const ARM_L1 = 0.5;
const ARM_L2 = 0.48;
const LEG_L1 = 0.72;
const LEG_L2 = 0.65;
const SCARF_POINTS = 16;

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _dir = new THREE.Vector3();

/* ------------------------------------------------------------------ *
 *  Tiny helpers
 * ------------------------------------------------------------------ */

function rotateYPoint(local, pivot, angle, out) {
  const dx = local.x - pivot.x;
  const dz = local.z - pivot.z;
  const cs = Math.cos(angle);
  const sn = Math.sin(angle);
  out.set(pivot.x + dx * cs + dz * sn, local.y, pivot.z - dx * sn + dz * cs);
  return out;
}

/** Analytic two-bone IK. Writes elbow position to outB and clamped wrist to outC. */
function solveTwoBone(a, c, l1, l2, pole, outB, outC) {
  _dir.subVectors(c, a);
  let d = _dir.length();
  if (d < 1e-5) {
    _dir.set(0, -1, 0);
    d = 1e-5;
  } else {
    _dir.divideScalar(d);
  }
  const maxD = l1 + l2 - 0.004;
  const minD = Math.abs(l1 - l2) + 0.004;
  const cd = clamp(d, minD, maxD);
  outC.copy(a).addScaledVector(_dir, cd);
  const x = (l1 * l1 - l2 * l2 + cd * cd) / (2 * cd);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  _pole.copy(pole);
  _pole.addScaledVector(_dir, -_pole.dot(_dir));
  if (_pole.lengthSq() < 1e-6) _pole.set(0, 1, 0).addScaledVector(_dir, -_dir.y);
  _pole.normalize();
  outB.copy(a).addScaledVector(_dir, x).addScaledVector(_pole, h);
  return outC;
}

function orientBone(mesh, a, b) {
  _e.subVectors(b, a);
  const len = _e.length();
  mesh.position.copy(a).addScaledVector(_e, 0.5);
  if (len > 1e-5) {
    _e.divideScalar(len);
    mesh.quaternion.setFromUnitVectors(UP, _e);
  }
}

function capsuleGeo(length, radius) {
  return new THREE.CapsuleGeometry(radius, Math.max(0.02, length - radius * 1.2), 4, 12);
}

/* ------------------------------------------------------------------ *
 *  Little flower bouquet builder (used in both baskets)
 * ------------------------------------------------------------------ */

function buildBouquet(seed, palette, opts = {}) {
  const { count = 5, spread = 0.18, height = 0.42, scale = 1 } = opts;
  const rng = mulberry32(seed);
  const group = new THREE.Group();

  const stemParts = [];
  const petalParts = [];
  const centerParts = [];

  const stemMat = new THREE.MeshStandardMaterial({ color: 0x5d8a41, roughness: 0.9 });
  const centerMat = new THREE.MeshStandardMaterial({ color: 0xffcf4a, roughness: 0.7 });
  const petalMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  const petalBase = new THREE.SphereGeometry(0.06, 8, 6);
  const centerBase = new THREE.SphereGeometry(0.034, 8, 6);
  const leafBase = new THREE.SphereGeometry(0.07, 8, 5);

  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + rng() * 0.7;
    const rr = spread * (0.35 + rng() * 0.75);
    const h = height * (0.72 + rng() * 0.4);
    const tx = Math.cos(a) * rr;
    const tz = Math.sin(a) * rr * 0.72;
    const tx2 = tx * 0.5;
    const tz2 = tz * 0.5;
    // stem (slightly curved via two segments)
    addTube(stemParts, [0, 0, 0], [tx2, h * 0.55, tz2], 0.014 * scale, 5, 0.012 * scale);
    addTube(stemParts, [tx2, h * 0.55, tz2], [tx, h, tz], 0.012 * scale, 5, 0.01 * scale);
    // leaf
    const leafA = a + 1.2 + rng();
    addPart(
      stemParts,
      leafBase,
      [tx2 + Math.cos(leafA) * 0.06, h * 0.5, tz2 + Math.sin(leafA) * 0.04],
      [0.5, leafA, 0.7],
      [0.85 * scale, 0.28 * scale, 0.42 * scale]
    );
    // petals
    const col = new THREE.Color(pick(rng, palette));
    const flowerSize = (0.85 + rng() * 0.45) * scale;
    const petals = 5 + (rng() > 0.6 ? 1 : 0);
    const spin = rng() * TAU;
    for (let p = 0; p < petals; p++) {
      const pa = spin + (p / petals) * TAU;
      const g = petalBase.clone();
      g.scale(flowerSize * 1.1, flowerSize * 0.5, flowerSize * 0.72);
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(tx + Math.cos(pa) * 0.075 * flowerSize, h + 0.01, tz + Math.sin(pa) * 0.075 * flowerSize),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0.15, pa, 0)),
        new THREE.Vector3(1, 1, 1)
      );
      g.applyMatrix4(m);
      setGeometryColor(g, (_x, _y, _z, c) => c.copy(col).offsetHSL(0, 0, (rng() - 0.5) * 0.06));
      petalParts.push(g);
    }
    const cg = centerBase.clone();
    cg.scale(flowerSize, flowerSize, flowerSize);
    addPart(centerParts, cg, [tx, h + 0.06 * flowerSize, tz], [0, 0, 0]);
    cg.dispose();
  }
  petalBase.dispose();
  centerBase.dispose();
  leafBase.dispose();

  const stems = new THREE.Mesh(mergeParts(stemParts), stemMat);
  stems.castShadow = true;
  group.add(stems);
  const petals = new THREE.Mesh(mergeParts(petalParts), petalMat);
  petals.castShadow = true;
  group.add(petals);
  const centers = new THREE.Mesh(mergeParts(centerParts), centerMat);
  group.add(centers);
  return group;
}

/* ================================================================== *
 *  BearRider
 * ================================================================== */

export class BearRider {
  constructor(textures, renderer) {
    this.textures = textures;
    this.renderer = renderer;
    this.root = new THREE.Group();
    this.root.name = 'BearRider';
    this.root.rotation.order = 'YXZ';

    // dynamic state
    this.wheelAngle = -0.6;
    this.crankAngle = -0.4;
    this.blinkT = 0;
    this.nextBlink = 2.4;
    this.bellTime = 0;
    this.mouthOpen = 0;
    this.nightAmount = 0.2;
    this.earPulse = 0;
    this._buildMaterials();
    this._buildBike();
    this._buildBear();
  }

  /* ---------------------------------------------------------------- */

  _mat(color, options = {}) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.0, ...options });
    if (this.renderer) m.envMapIntensity = options.envMapIntensity ?? 0.85;
    return m;
  }

  _buildMaterials() {
    const tx = this.textures;
    const M = (this.mats = {});

    M.frame = new THREE.MeshPhysicalMaterial({
      color: 0x1c817c,
      roughness: 0.3,
      metalness: 0.28,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.0,
    });
    M.cream = new THREE.MeshPhysicalMaterial({
      color: 0xf0dcb8,
      roughness: 0.4,
      metalness: 0.05,
      clearcoat: 0.45,
      clearcoatRoughness: 0.25,
      envMapIntensity: 0.7,
    });
    M.brass = new THREE.MeshStandardMaterial({ color: 0xd9ad5e, roughness: 0.26, metalness: 0.92, envMapIntensity: 1.25 });
    M.steel = new THREE.MeshStandardMaterial({ color: 0x9ba1a6, roughness: 0.34, metalness: 0.9, envMapIntensity: 1.15 });
    M.darkSteel = new THREE.MeshStandardMaterial({ color: 0x3a3b3f, roughness: 0.42, metalness: 0.8, envMapIntensity: 0.9 });
    M.rubber = new THREE.MeshStandardMaterial({ color: 0x2b2725, roughness: 0.95, metalness: 0.0 });
    M.leather = this._mat(0x8a552f, { roughness: 0.62, metalness: 0.02, map: tx.leather, bumpMap: tx.leather, bumpScale: 0.008 });
    M.leatherDark = this._mat(0x5a3620, { roughness: 0.66, metalness: 0.02, map: tx.leather });
    M.wood = this._mat(0xb98c5c, { roughness: 0.8, map: tx.wood });
    M.wicker = this._mat(0xffffff, { roughness: 0.86, map: tx.wicker, bumpMap: tx.wicker, bumpScale: 0.02 });
    M.flowerGreen = M.flowerGreen || new THREE.MeshStandardMaterial({ color: 0x5d8a41, roughness: 0.9 });
    M.flowerCenter = new THREE.MeshStandardMaterial({ color: 0xffcf4a, roughness: 0.7 });
    M.flowerPetals = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
    M.baguette = this._mat(0xd9a35d, { roughness: 0.82, map: tx.wood });
    M.jar = this._mat(0xf1c14e, { roughness: 0.35, metalness: 0.1, emissive: 0x6a3c00, emissiveIntensity: 0.12 });
    M.jarLid = this._mat(0x7d5a3c, { roughness: 0.7, map: tx.wood });
    M.lampLens = new THREE.MeshStandardMaterial({
      color: 0xfff1d1,
      roughness: 0.15,
      metalness: 0.0,
      emissive: 0xffc777,
      emissiveIntensity: 0.3,
    });
    M.tailLight = new THREE.MeshStandardMaterial({
      color: 0xd83a2b,
      roughness: 0.3,
      emissive: 0xff2a16,
      emissiveIntensity: 0.35,
    });

    // bear fur
    M.fur = new THREE.MeshStandardMaterial({
      color: 0xb36c3d,
      roughness: 0.94,
      metalness: 0,
      map: tx.fur,
      bumpMap: tx.furBump,
      bumpScale: 0.018,
      envMapIntensity: 0.45,
    });
    M.furCream = new THREE.MeshStandardMaterial({
      color: 0xf3d9ae,
      roughness: 0.95,
      map: tx.fur,
      bumpMap: tx.furBump,
      bumpScale: 0.012,
      envMapIntensity: 0.4,
    });
    M.furDark = new THREE.MeshStandardMaterial({
      color: 0x7d4a29,
      roughness: 0.95,
      map: tx.fur,
      bumpMap: tx.furBump,
      bumpScale: 0.016,
      envMapIntensity: 0.35,
    });
    M.earInner = new THREE.MeshStandardMaterial({ color: 0xe3a58a, roughness: 0.9 });
    M.nose = new THREE.MeshPhysicalMaterial({ color: 0x2a1a12, roughness: 0.22, clearcoat: 1.0, clearcoatRoughness: 0.15 });
    M.eye = new THREE.MeshPhysicalMaterial({ color: 0x120c09, roughness: 0.08, clearcoat: 1.0, clearcoatRoughness: 0.04 });
    M.eyeShine = new THREE.MeshBasicMaterial({ color: 0xffffff });
    M.mouth = new THREE.MeshStandardMaterial({ color: 0x3a2117, roughness: 0.8 });
    M.tongue = new THREE.MeshStandardMaterial({ color: 0xe8847e, roughness: 0.7 });
    M.blush = new THREE.MeshBasicMaterial({ color: 0xff8d84, transparent: true, opacity: 0.42, depthWrite: false });
    M.scarf = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tx.scarf,
      roughness: 0.94,
      side: THREE.DoubleSide,
      envMapIntensity: 0.35,
    });
    M.scarfNeck = new THREE.MeshStandardMaterial({
      color: 0xd95638,
      roughness: 0.95,
      map: tx.fur,
      bumpMap: tx.furBump,
      bumpScale: 0.02,
    });
    M.scarfTrim = new THREE.MeshStandardMaterial({ color: 0xf4e2c2, roughness: 0.95 });
  }

  /* ================================================================ *
   *  BICYCLE
   * ================================================================ */

  _makeWheelGeometry() {
    if (this._wheelGeos) return this._wheelGeos;

    // --- tyre + tread knobs
    const tyreParts = [];
    const tyre = new THREE.TorusGeometry(0.64, 0.08, 12, 48);
    addPart(tyreParts, tyre, [0, 0, 0], [0, Math.PI / 2, 0]);
    const knob = new THREE.BoxGeometry(0.155, 0.052, 0.08);
    const knobs = 34;
    for (let i = 0; i < knobs; i++) {
      const a = (i / knobs) * TAU;
      addPart(
        tyreParts,
        knob,
        [0, Math.cos(a) * 0.704, Math.sin(a) * 0.704],
        [a, 0, 0]
      );
    }
    tyre.dispose();
    knob.dispose();
    const tyreGeo = mergeParts(tyreParts);

    // --- brass rim + hub
    const rimParts = [];
    const rim = new THREE.TorusGeometry(0.555, 0.028, 8, 48);
    addPart(rimParts, rim, [0, 0, 0], [0, Math.PI / 2, 0]);
    const hub = new THREE.CylinderGeometry(0.062, 0.062, 0.24, 12);
    addPart(rimParts, hub, [0, 0, 0], [0, 0, Math.PI / 2]);
    const flange = new THREE.CylinderGeometry(0.036, 0.036, 0.3, 10);
    addPart(rimParts, flange, [0, 0, 0], [0, 0, Math.PI / 2]);
    rim.dispose();
    hub.dispose();
    flange.dispose();
    const rimGeo = mergeParts(rimParts);

    // --- spokes
    const spokeParts = [];
    const spokeCount = 18;
    for (let i = 0; i < spokeCount; i++) {
      const a = (i / spokeCount) * TAU;
      const side = i % 2 === 0 ? 0.075 : -0.075;
      addTube(
        spokeParts,
        [side, Math.cos(a + 0.32) * 0.075, Math.sin(a + 0.32) * 0.075],
        [0, Math.cos(a) * 0.55, Math.sin(a) * 0.55],
        0.0065,
        5
      );
    }
    const spokeGeo = mergeParts(spokeParts);

    this._wheelGeos = { tyreGeo, rimGeo, spokeGeo };
    return this._wheelGeos;
  }

  _makeWheel() {
    const { tyreGeo, rimGeo, spokeGeo } = this._makeWheelGeometry();
    const wheel = new THREE.Group();
    const tyre = new THREE.Mesh(tyreGeo, this.mats.rubber);
    tyre.castShadow = true;
    tyre.receiveShadow = true;
    const rim = new THREE.Mesh(rimGeo, this.mats.brass);
    rim.castShadow = true;
    const spokes = new THREE.Mesh(spokeGeo, this.mats.steel);
    spokes.castShadow = true;
    wheel.add(tyre, rim, spokes);
    return wheel;
  }

  _buildBike() {
    const root = this.root;
    const M = this.mats;

    /* ---------------- frame (teal tubes) ---------------- */
    const seatCluster = [0, 1.33, 0.42];
    const headTop = [0, 1.42, -0.72];
    const headBottom = [0, 1.08, -0.8];
    const bb = [BB.x, BB.y, BB.z];
    const rearHub = [0, R, REAR_Z];

    const frameParts = [];
    addTube(frameParts, seatCluster, headTop, 0.048, 10);
    addTube(frameParts, bb, headBottom, 0.056, 10);
    addTube(frameParts, bb, seatCluster, 0.05, 10);
    addTube(frameParts, [headBottom[0], headBottom[1] - 0.03, headBottom[2] - 0.01], [headTop[0], headTop[1] + 0.04, headTop[2] - 0.015], 0.064, 10);
    addTube(frameParts, [-0.1, BB.y, BB.z], [-0.115, R, REAR_Z], 0.027, 8);
    addTube(frameParts, [0.1, BB.y, BB.z], [0.115, R, REAR_Z], 0.027, 8);
    addTube(frameParts, [-0.045, 1.32, 0.43], [-0.115, R + 0.02, REAR_Z], 0.025, 8);
    addTube(frameParts, [0.045, 1.32, 0.43], [0.115, R + 0.02, REAR_Z], 0.025, 8);
    addSpherePart(frameParts, 0.07, seatCluster, [1, 1, 1], 12, 8);
    addSpherePart(frameParts, 0.075, [headTop[0], headTop[1] + 0.03, headTop[2] - 0.01], [1, 1, 1], 12, 8);
    addSpherePart(frameParts, 0.075, [headBottom[0], headBottom[1] - 0.02, headBottom[2] - 0.005], [1, 1, 1], 12, 8);
    const frameMesh = new THREE.Mesh(mergeParts(frameParts), M.frame);
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    root.add(frameMesh);

    /* ---------------- brass lugs, cups, chain, rack ---------------- */
    const brassParts = [];
    const bbShell = new THREE.CylinderGeometry(0.085, 0.085, 0.25, 14);
    addPart(brassParts, bbShell, bb, [0, 0, Math.PI / 2]);
    bbShell.dispose();
    const seatPost = new THREE.CylinderGeometry(0.028, 0.028, 0.2, 10);
    addPart(brassParts, seatPost, [0, 1.43, 0.49], [0.28, 0, 0]);
    seatPost.dispose();
    // head tube badge
    addSpherePart(brassParts, 0.052, [0, 1.25, -0.79], [1, 1.15, 0.35], 10, 8);
    // rack rails
    for (const s of [-1, 1]) {
      addTube(brassParts, [s * 0.105, 1.53, 0.8], [s * 0.135, 1.53, 1.46], 0.017, 7);
      addTube(brassParts, [s * 0.085, R + 0.02, REAR_Z], [s * 0.125, 1.51, 1.37], 0.015, 7);
    }
    addTube(brassParts, [-0.135, 1.53, 1.45], [0.135, 1.53, 1.45], 0.017, 7);
    addTube(brassParts, [-0.11, 1.53, 0.86], [0.11, 1.53, 0.86], 0.017, 7);
    // tail light
    const tailLight = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 8), M.tailLight);
    tailLight.scale.set(1, 1, 0.6);
    tailLight.position.set(0, 1.53, 1.495);
    root.add(tailLight);
    this.tailLight = tailLight;
    const brassMesh = new THREE.Mesh(mergeParts(brassParts), M.brass);
    brassMesh.castShadow = true;
    root.add(brassMesh);

    // rack wooden slats
    const slatParts = [];
    for (let i = 0; i < 4; i++) {
      addRBox(slatParts, 0.085, 0.028, 0.62, [-0.09 + i * 0.06, 1.535, 1.12], [0, 0, 0], 0.012, 1);
    }
    const slatMesh = new THREE.Mesh(mergeParts(slatParts), M.wood);
    slatMesh.castShadow = true;
    slatMesh.receiveShadow = true;
    root.add(slatMesh);

    // chain + rear cog
    const steelParts = [];
    const cog = new THREE.CylinderGeometry(0.082, 0.082, 0.035, 14);
    addPart(steelParts, cog, [0.105, R, REAR_Z], [0, 0, Math.PI / 2]);
    cog.dispose();
    addTube(steelParts, [0.105, BB.y + 0.17, BB.z], [0.105, R + 0.078, REAR_Z], 0.015, 6);
    addTube(steelParts, [0.105, BB.y - 0.17, BB.z], [0.105, R - 0.078, REAR_Z], 0.015, 6);
    // rear rack stays
    const steelMesh = new THREE.Mesh(mergeParts(steelParts), M.darkSteel);
    steelMesh.castShadow = true;
    root.add(steelMesh);

    // chain guard — slim teal disc behind chainring
    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.024, 6, 28), M.brass);
    guard.rotation.y = Math.PI / 2;
    guard.position.set(0.07, BB.y, BB.z);
    root.add(guard);

    /* ---------------- saddle ---------------- */
    const saddleParts = [];
    addRBox(saddleParts, 0.37, 0.095, 0.38, [0, 1.5, 0.6], [0, 0, 0], 0.085, 3);
    addRBox(saddleParts, 0.16, 0.08, 0.32, [0, 1.505, 0.31], [0, 0, 0], 0.06, 3);
    const saddle = new THREE.Mesh(mergeParts(saddleParts), M.leather);
    saddle.castShadow = true;
    saddle.receiveShadow = true;
    root.add(saddle);
    const rivetGeo = new THREE.SphereGeometry(0.017, 6, 5);
    for (let i = 0; i < 4; i++) {
      const rivet = new THREE.Mesh(rivetGeo, M.brass);
      const a = -0.55 + (i / 3) * 1.1;
      rivet.position.set(Math.sin(a) * 0.17, 1.492, 0.782 - Math.abs(Math.sin(a)) * 0.025);
      root.add(rivet);
    }

    /* ---------------- fenders ---------------- */
    const fenderGeo = new THREE.TorusGeometry(0.755, 0.038, 8, 34, Math.PI + 0.48);
    fenderGeo.rotateY(Math.PI / 2);
    fenderGeo.rotateX(-0.3);
    const rearFender = new THREE.Mesh(fenderGeo, M.cream);
    rearFender.position.set(0, R, REAR_Z);
    rearFender.castShadow = true;
    root.add(rearFender);

    // fender stripes (thin inlaid arcs)
    const stripeGeo = new THREE.TorusGeometry(0.788, 0.012, 5, 32, Math.PI + 0.34);
    stripeGeo.rotateY(Math.PI / 2);
    stripeGeo.rotateX(-0.35);
    const rearStripe = new THREE.Mesh(stripeGeo, M.frame);
    rearStripe.position.set(0, R, REAR_Z);
    root.add(rearStripe);

    // fender stays
    const stayParts = [];
    for (const s of [-1, 1]) {
      addTube(stayParts, [s * 0.1, R, REAR_Z], [s * 0.04, R + 0.42, REAR_Z + 0.62], 0.009, 5);
      addTube(stayParts, [s * 0.1, R, REAR_Z], [s * 0.04, R + 0.74, REAR_Z - 0.04], 0.009, 5);
    }
    const stays = new THREE.Mesh(mergeParts(stayParts), M.steel);
    root.add(stays);

    /* ---------------- wheels ---------------- */
    this.wheelF = this._makeWheel();
    this.wheelR = this._makeWheel();
    this.wheelR.position.set(0, R, REAR_Z);
    root.add(this.wheelR);

    /* ---------------- rear crate ---------------- */
    const crate = this._buildCrate();
    crate.position.set(0, 1.55, 1.13);
    root.add(crate);

    /* ---------------- rear light halo ---------------- */
    const haloMat = new THREE.SpriteMaterial({
      map: this.textures.glow,
      color: new THREE.Color(1.6, 0.32, 0.16),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.35,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.set(0.36, 0.36, 1);
    halo.position.set(0, 1.53, 1.51);
    root.add(halo);
    this.tailHalo = halo;
    this.tailHaloMat = haloMat;

    /* ================= front assembly ================= */
    const front = new THREE.Group();
    front.position.copy(FRONT_PIVOT);
    // geometry inside this group uses normal bike coordinates, so offset children by -pivot
    // by wrapping everything in an inner group placed at -pivot.
    const inner = new THREE.Group();
    inner.position.copy(FRONT_PIVOT).negate();
    front.add(inner);
    this.frontAssembly = front;
    this.frontInner = inner;
    root.add(front);

    this.wheelF.position.set(0, R, FRONT_Z);
    inner.add(this.wheelF);

    const forkParts = [];
    for (const s of [-1, 1]) {
      addTube(forkParts, [s * 0.085, 1.055, -0.84], [s * 0.09, 0.74, -1.13], 0.03, 8);
      addTube(forkParts, [s * 0.09, 0.74, -1.13], [s * 0.09, R, FRONT_Z], 0.022, 8);
    }
    addTube(forkParts, [0, 1.1, -0.8], [0, 1.69, -0.7], 0.032, 8);
    addRBox(forkParts, 0.26, 0.055, 0.075, [0, 1.035, -0.855], [0.35, 0, 0], 0.025, 2);
    const forkMesh = new THREE.Mesh(mergeParts(forkParts), M.frame);
    forkMesh.castShadow = true;
    inner.add(forkMesh);

    // fork crown + stem hardware
    const forkBrass = [];
    addSpherePart(forkBrass, 0.055, [0, 1.08, -0.82], [1, 1, 1], 10, 8);
    const clamp = new THREE.CylinderGeometry(0.05, 0.05, 0.12, 10);
    addPart(forkBrass, clamp, [0, 1.69, -0.7], [0, 0, Math.PI / 2]);
    clamp.dispose();
    addTube(forkBrass, [-0.13, 1.69, -0.7], [0.13, 1.69, -0.7], 0.028, 8);
    const forkBrassMesh = new THREE.Mesh(mergeParts(forkBrass), M.brass);
    inner.add(forkBrassMesh);

    // handlebars
    const barCurve = (side) =>
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 1.69, -0.7),
        new THREE.Vector3(side * 0.16, 1.722, -0.712),
        new THREE.Vector3(side * 0.29, 1.752, -0.675),
        new THREE.Vector3(side * 0.355, 1.765, -0.585),
        new THREE.Vector3(side * 0.365, 1.765, -0.43),
      ]);
    for (const side of [-1, 1]) {
      const bar = new THREE.Mesh(new THREE.TubeGeometry(barCurve(side), 20, 0.024, 8, false), M.steel);
      bar.castShadow = true;
      inner.add(bar);
      const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.13, 4, 10), M.leatherDark);
      grip.rotation.x = Math.PI / 2;
      grip.position.set(side * 0.365, 1.765, -0.45);
      grip.castShadow = true;
      inner.add(grip);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 7), M.brass);
      cap.position.set(side * 0.365, 1.765, -0.372);
      inner.add(cap);
      // brake lever
      const leverParts = [];
      addTube(leverParts, [side * 0.29, 1.75, -0.69], [side * 0.33, 1.715, -0.53], 0.011, 6);
      addTube(leverParts, [side * 0.33, 1.715, -0.53], [side * 0.35, 1.685, -0.43], 0.012, 6);
      const lever = new THREE.Mesh(mergeParts(leverParts), M.steel);
      inner.add(lever);
    }

    // front fender
    const frontFender = new THREE.Mesh(fenderGeo, M.cream);
    frontFender.position.set(0, R, FRONT_Z);
    frontFender.castShadow = true;
    inner.add(frontFender);
    const frontStripe = new THREE.Mesh(stripeGeo, M.frame);
    frontStripe.position.set(0, R, FRONT_Z);
    inner.add(frontStripe);
    const frontStayParts = [];
    for (const s of [-1, 1]) {
      addTube(frontStayParts, [s * 0.09, R, FRONT_Z], [s * 0.04, R + 0.74, FRONT_Z + 0.04], 0.009, 5);
      addTube(frontStayParts, [s * 0.09, R, FRONT_Z], [s * 0.04, R + 0.43, FRONT_Z - 0.61], 0.009, 5);
    }
    inner.add(new THREE.Mesh(mergeParts(frontStayParts), M.steel));

    /* ---------------- front basket ---------------- */
    const basket = this._buildBasket();
    basket.position.set(0, 1.7, -1.08);
    inner.add(basket);

    /* ---------------- bell ---------------- */
    const bellGroup = new THREE.Group();
    bellGroup.position.set(-0.235, 1.795, -0.69);
    const bellDome = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 10, 0, TAU, 0, Math.PI * 0.62), M.brass);
    bellDome.scale.set(1, 0.85, 1);
    bellGroup.add(bellDome);
    const bellKnob = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), M.brass);
    bellKnob.position.y = 0.07;
    bellGroup.add(bellKnob);
    this.bellGroup = bellGroup;
    this.bellBaseY = 1.795;
    inner.add(bellGroup);

    /* ---------------- headlamp ---------------- */
    const lampGroup = new THREE.Group();
    lampGroup.position.set(0, 1.48, -1.36);
    const lampHousingGeo = new THREE.CylinderGeometry(0.1, 0.078, 0.15, 16);
    lampHousingGeo.rotateX(Math.PI / 2);
    const lampHousing = new THREE.Mesh(lampHousingGeo, M.brass);
    lampHousing.position.z = -0.02;
    lampGroup.add(lampHousing);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.086, 16, 10), M.lampLens);
    lens.scale.set(1, 1, 0.32);
    lens.position.z = -0.105;
    this.lampLens = lens;
    lampGroup.add(lens);
    const lampRim = new THREE.Mesh(new THREE.TorusGeometry(0.092, 0.016, 8, 20), M.brass);
    lampRim.position.z = -0.098;
    lampGroup.add(lampRim);
    const lampHaloMat = new THREE.SpriteMaterial({
      map: this.textures.glow,
      color: new THREE.Color(1.65, 1.18, 0.62),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.03,
    });
    const lampHalo = new THREE.Sprite(lampHaloMat);
    lampHalo.scale.set(0.72, 0.72, 1);
    lampHalo.position.z = -0.18;
    lampGroup.add(lampHalo);
    this.lampHalo = lampHalo;
    this.lampHaloMat = lampHaloMat;
    inner.add(lampGroup);

    const spot = new THREE.SpotLight(0xffd08a, 0, 24, 0.5, 0.75, 1.4);
    spot.position.set(0, 1.48, -1.44);
    const spotTarget = new THREE.Object3D();
    spotTarget.position.set(0, 0.15, -8);
    inner.add(spotTarget);
    spot.target = spotTarget;
    inner.add(spot);
    this.headlamp = spot;

    /* ---------------- crankset ---------------- */
    const crankParts = [];
    const chainring = new THREE.TorusGeometry(0.17, 0.024, 8, 34);
    addPart(crankParts, chainring, [0.105, 0, 0], [0, Math.PI / 2, 0]);
    chainring.dispose();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + 0.2;
      addTube(crankParts, [0.105, 0, 0], [0.105, Math.cos(a) * 0.165, Math.sin(a) * 0.165], 0.02, 6);
    }
    addRBox(crankParts, 0.042, CRANK_LEN + 0.035, 0.06, [0.135, CRANK_LEN * 0.5, 0], [0, 0, 0], 0.02, 2);
    addRBox(crankParts, 0.042, CRANK_LEN + 0.035, 0.06, [-0.135, -CRANK_LEN * 0.5, 0], [0, 0, 0], 0.02, 2);
    const crankGroup = new THREE.Group();
    crankGroup.position.copy(BB);
    const crankMesh = new THREE.Mesh(mergeParts(crankParts), M.steel);
    crankMesh.castShadow = true;
    crankGroup.add(crankMesh);
    root.add(crankGroup);
    this.crankGroup = crankGroup;

    // pedals (positioned each frame)
    const pedalParts = [];
    addRBox(pedalParts, 0.25, 0.045, 0.14, [0, 0, 0], [0, 0, 0], 0.018, 2);
    addRBox(pedalParts, 0.16, 0.02, 0.05, [0, 0.032, 0.045], [0, 0, 0], 0.008, 1);
    addRBox(pedalParts, 0.16, 0.02, 0.05, [0, 0.032, -0.045], [0, 0, 0], 0.008, 1);
    const pedalGeo = mergeParts(pedalParts);
    this.pedalL = new THREE.Mesh(pedalGeo, M.darkSteel);
    this.pedalR = new THREE.Mesh(pedalGeo, M.darkSteel);
    this.pedalL.castShadow = this.pedalR.castShadow = true;
    root.add(this.pedalL, this.pedalR);

    // small reflector on rear
    const reflector = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.015), M.tailLight);
    reflector.position.set(0, 0.86, 1.395);
    reflector.rotation.x = -0.25;
    root.add(reflector);
  }

  _buildCrate() {
    const M = this.mats;
    const crate = new THREE.Group();
    const w = 0.5;
    const h = 0.3;
    const d = 0.4;
    const wall = 0.035;
    const parts = [];
    // bottom
    addRBox(parts, w, wall, d, [0, wall * 0.5, 0], [0, 0, 0], 0.012, 1);
    // long sides
    addRBox(parts, w, h, wall, [0, h * 0.5, d * 0.5 - wall * 0.5], [0, 0, 0], 0.02, 2);
    addRBox(parts, w, h, wall, [0, h * 0.5, -d * 0.5 + wall * 0.5], [0, 0, 0], 0.02, 2);
    // short sides
    addRBox(parts, wall, h, d - wall * 1.6, [w * 0.5 - wall * 0.5, h * 0.5, 0], [0, 0, 0], 0.02, 2);
    addRBox(parts, wall, h, d - wall * 1.6, [-w * 0.5 + wall * 0.5, h * 0.5, 0], [0, 0, 0], 0.02, 2);
    const walls = new THREE.Mesh(mergeParts(parts), M.wicker);
    walls.castShadow = true;
    walls.receiveShadow = true;
    crate.add(walls);

    // leather straps
    const strapParts = [];
    addRBox(strapParts, 0.05, h + 0.02, 0.018, [0.11, h * 0.5, d * 0.5 + 0.006], [0, 0, 0], 0.006, 1);
    addRBox(strapParts, 0.05, h + 0.02, 0.018, [-0.11, h * 0.5, d * 0.5 + 0.006], [0, 0, 0], 0.006, 1);
    addRBox(strapParts, 0.05, 0.018, d, [0.11, h + 0.006, 0], [0, 0, 0], 0.006, 1);
    addRBox(strapParts, 0.05, 0.018, d, [-0.11, h + 0.006, 0], [0, 0, 0], 0.006, 1);
    const straps = new THREE.Mesh(mergeParts(strapParts), M.leatherDark);
    crate.add(straps);

    // flowers poking out
    const bouquet = buildBouquet(9001, ['#ee6f88', '#f9c64d', '#f5e7d2', '#ee7d4f', '#b884d8'], {
      count: 5,
      spread: 0.17,
      height: 0.42,
      scale: 0.95,
    });
    bouquet.position.set(0.02, 0.12, -0.02);
    crate.add(bouquet);

    // baguette
    const bag = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.3, 4, 10), M.baguette);
    bag.position.set(-0.12, 0.31, 0.08);
    bag.rotation.set(0.18, 0.3, -0.38);
    bag.castShadow = true;
    crate.add(bag);

    // honey jar
    const jarGroup = new THREE.Group();
    jarGroup.position.set(0.14, 0.13, 0.07);
    const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.055, 0.12, 12), M.jar);
    jar.castShadow = true;
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.035, 12), M.jarLid);
    lid.position.y = 0.075;
    const label = new THREE.Mesh(new THREE.CylinderGeometry(0.063, 0.061, 0.045, 12, 1, true), M.cream);
    label.position.y = 0.005;
    jarGroup.add(jar, lid, label);
    crate.add(jarGroup);

    // cloth peeking over rim
    const cloth = new THREE.Mesh(new RoundedCloth(), M.scarfNeck);
    cloth.position.set(-0.14, 0.17, -0.15);
    cloth.rotation.set(0.2, 0.4, 0.15);
    crate.add(cloth);
    return crate;
  }

  _buildBasket() {
    const M = this.mats;
    const basket = new THREE.Group();
    const w = 0.5;
    const h = 0.27;
    const d = 0.34;
    const wall = 0.03;
    const parts = [];
    addRBox(parts, w, wall, d, [0, wall * 0.5, 0], [0, 0, 0], 0.012, 1);
    addRBox(parts, w, h, wall, [0, h * 0.5, d * 0.5 - wall * 0.5], [0.04, 0, 0], 0.018, 2);
    addRBox(parts, w, h, wall, [0, h * 0.5, -d * 0.5 + wall * 0.5], [-0.04, 0, 0], 0.018, 2);
    addRBox(parts, wall, h, d - wall * 1.4, [w * 0.5 - wall * 0.5, h * 0.5, 0], [0, 0, 0.04], 0.018, 2);
    addRBox(parts, wall, h, d - wall * 1.4, [-w * 0.5 + wall * 0.5, h * 0.5, 0], [0, 0, -0.04], 0.018, 2);
    const walls = new THREE.Mesh(mergeParts(parts), M.wicker);
    walls.castShadow = true;
    basket.add(walls);

    // brass rim
    const rimParts = [];
    // top edge frame built from slim boxes
    addRBox(rimParts, w + 0.015, 0.025, 0.035, [0, h + 0.005, d * 0.5 - 0.017], [0, 0, 0], 0.012, 1);
    addRBox(rimParts, w + 0.015, 0.025, 0.035, [0, h + 0.005, -d * 0.5 + 0.017], [0, 0, 0], 0.012, 1);
    addRBox(rimParts, 0.035, 0.025, d - 0.03, [w * 0.5 - 0.017, h + 0.005, 0], [0, 0, 0], 0.012, 1);
    addRBox(rimParts, 0.035, 0.025, d - 0.03, [-w * 0.5 + 0.017, h + 0.005, 0], [0, 0, 0], 0.012, 1);
    const rim = new THREE.Mesh(mergeParts(rimParts), M.brass);
    rim.castShadow = true;
    basket.add(rim);

    // support struts down to fork
    const strutParts = [];
    addTube(strutParts, [-0.16, 0.01, 0.08], [-0.1, -0.46, 0.2], 0.012, 6);
    addTube(strutParts, [0.16, 0.01, 0.08], [0.1, -0.46, 0.2], 0.012, 6);
    const struts = new THREE.Mesh(mergeParts(strutParts), M.brass);
    basket.add(struts);

    // flowers + baguette + honey jar
    const bouquet = buildBouquet(4407, ['#ee6f8a', '#f9c64d', '#f6ead6', '#ee7b4f', '#86b3ea', '#f29bb8'], {
      count: 7,
      spread: 0.19,
      height: 0.46,
      scale: 1.0,
    });
    bouquet.position.set(-0.03, 0.13, 0.02);
    basket.add(bouquet);

    const stems = [];
    const stemBase = new THREE.CylinderGeometry(0.02, 0.024, 0.25, 6);
    addPart(stems, stemBase, [0.12, 0.34, 0.04], [0.15, 0, -0.34]);
    stemBase.dispose();
    const bag = new THREE.Mesh(mergeParts(stems), M.baguette);
    bag.castShadow = true;
    basket.add(bag);

    const greens = [];
    const leafType = new THREE.ConeGeometry(0.055, 0.2, 5);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + 0.4;
      addPart(greens, leafType, [Math.cos(a) * 0.15, 0.27, Math.sin(a) * 0.09 + 0.02], [0.45 + Math.sin(a) * 0.3, a, 0.5]);
    }
    leafType.dispose();
    const leafMesh = new THREE.Mesh(mergeParts(greens), M.frame);
    basket.add(leafMesh);
    return basket;
  }

  /* ================================================================ *
   *  BEAR
   * ================================================================ */

  _buildBear() {
    const root = this.root;
    const M = this.mats;

    /* ---------------- pelvis + tail (static under torso) ---------------- */
    const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.36, 20, 14), M.fur);
    pelvis.scale.set(1.04, 0.8, 1.0);
    pelvis.position.set(0, 1.69, 0.46);
    pelvis.castShadow = true;
    root.add(pelvis);

    const tailParts = [];
    addSpherePart(tailParts, 0.13, [0, 1.74, 0.84], [1, 1, 0.9], 12, 9);
    addSpherePart(tailParts, 0.075, [0.02, 1.79, 0.91], [1, 1, 1], 10, 8);
    const tail = new THREE.Mesh(mergeParts(tailParts), M.furDark);
    tail.castShadow = true;
    root.add(tail);

    /* ---------------- torso ---------------- */
    const torso = new THREE.Group();
    torso.position.copy(TORSO_PIVOT);
    torso.rotation.x = -0.4;
    this.torsoGroup = torso;
    root.add(torso);

    const profile = [
      [0.17, 0.0],
      [0.3, 0.05],
      [0.4, 0.16],
      [0.455, 0.33],
      [0.45, 0.5],
      [0.4, 0.67],
      [0.31, 0.81],
      [0.17, 0.9],
      [0.0, 0.94],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const bodyGeo = new THREE.LatheGeometry(profile, 24);
    bodyGeo.scale(1, 1, 0.88);
    bodyGeo.computeVertexNormals();
    // UV scale for fur
    const uv = bodyGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 1.4);
    }
    const body = new THREE.Mesh(bodyGeo, M.fur);
    body.castShadow = true;
    body.receiveShadow = true;
    torso.add(body);

    // cream belly
    const bellyGeo = new THREE.SphereGeometry(1, 24, 18);
    const belly = new THREE.Mesh(bellyGeo, M.furCream);
    belly.scale.set(0.32, 0.37, 0.105);
    belly.position.set(0, 0.39, -0.33);
    torso.add(belly);
    // chest fluff
    const fluffParts = [];
    const fluffCone = new THREE.ConeGeometry(0.075, 0.17, 6);
    addPart(fluffParts, fluffCone, [0, 0.63, -0.29], [0.35, 0, 0.0], [1, 1.1, 0.6]);
    addPart(fluffParts, fluffCone, [-0.09, 0.58, -0.31], [0.4, 0, 0.35], [0.8, 0.9, 0.55]);
    addPart(fluffParts, fluffCone, [0.09, 0.58, -0.31], [0.4, 0, -0.35], [0.8, 0.9, 0.55]);
    fluffCone.dispose();
    const fluff = new THREE.Mesh(mergeParts(fluffParts), M.furCream);
    torso.add(fluff);

    // shoulder patches (for readability/seam hiding)
    const shoulderParts = [];
    addSpherePart(shoulderParts, 0.2, [-0.34, 0.6, -0.04], [1, 1, 1], 14, 10);
    addSpherePart(shoulderParts, 0.2, [0.34, 0.6, -0.04], [1, 1, 1], 14, 10);
    const shoulders = new THREE.Mesh(mergeParts(shoulderParts), M.fur);
    shoulders.castShadow = true;
    torso.add(shoulders);

    /* ---------------- scarf wrap ---------------- */
    const scarfWrapGeo = new THREE.TorusGeometry(0.27, 0.075, 12, 28);
    scarfWrapGeo.rotateX(Math.PI / 2);
    scarfWrapGeo.scale(1.02, 1.15, 0.94);
    const scarfWrap = new THREE.Mesh(scarfWrapGeo, M.scarfNeck);
    scarfWrap.position.set(0, 0.845, -0.005);
    scarfWrap.castShadow = true;
    torso.add(scarfWrap);
    const trimGeo = new THREE.TorusGeometry(0.278, 0.02, 8, 28);
    trimGeo.rotateX(Math.PI / 2);
    trimGeo.scale(1.02, 1.15, 0.94);
    const trim = new THREE.Mesh(trimGeo, M.scarfTrim);
    trim.position.set(0, 0.845, -0.005);
    torso.add(trim);
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 9), M.scarfNeck);
    knot.position.set(0, 0.855, 0.285);
    knot.scale.set(1.05, 0.9, 0.8);
    knot.castShadow = true;
    torso.add(knot);

    /* ---------------- head ---------------- */
    const head = new THREE.Group();
    head.position.set(0, 0.82, -0.02);
    this.headGroup = head;
    torso.add(head);

    // skull + tufts
    const skullParts = [];
    addSpherePart(skullParts, 0.43, [0, 0.31, -0.04], [1.03, 0.96, 0.93], 28, 20);
    const tuft = new THREE.ConeGeometry(0.065, 0.17, 6);
    addPart(skullParts, tuft, [-0.065, 0.705, -0.015], [0.25, 0, 0.34], [1, 1, 0.75]);
    addPart(skullParts, tuft, [0.0, 0.728, -0.01], [0.32, 0, 0], [1.0, 0.98, 0.75]);
    addPart(skullParts, tuft, [0.075, 0.7, -0.02], [0.25, 0, -0.38], [0.95, 0.98, 0.75]);
    // cheek fluff
    addPart(skullParts, tuft, [-0.425, 0.27, 0.01], [0.2, 0.0, 1.25], [0.9, 0.95, 0.55]);
    addPart(skullParts, tuft, [-0.41, 0.2, 0.02], [0.2, 0.0, 1.55], [0.78, 0.8, 0.5]);
    addPart(skullParts, tuft, [0.425, 0.27, 0.01], [0.2, 0.0, -1.25], [0.9, 0.95, 0.55]);
    addPart(skullParts, tuft, [0.41, 0.2, 0.02], [0.2, 0.0, -1.55], [0.78, 0.8, 0.5]);
    tuft.dispose();
    const skull = new THREE.Mesh(mergeParts(skullParts), M.fur);
    skull.castShadow = true;
    skull.receiveShadow = true;
    head.add(skull);

    // ears
    this.earGroups = [];
    for (const side of [-1, 1]) {
      const ear = new THREE.Group();
      ear.position.set(side * 0.275, 0.565, 0.0);
      const outer = new THREE.Mesh(new THREE.SphereGeometry(0.152, 16, 12), M.fur);
      outer.position.set(side * 0.045, 0.055, 0.0);
      outer.scale.set(1, 1, 0.58);
      outer.castShadow = true;
      const inner = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), M.earInner);
      inner.position.set(side * 0.05, 0.052, -0.066);
      inner.scale.set(1, 1, 0.35);
      ear.add(outer, inner);
      ear.userData.side = side;
      ear.userData.baseZ = side * 0.22;
      ear.rotation.z = ear.userData.baseZ;
      head.add(ear);
      this.earGroups.push(ear);
    }

    // muzzle
    const muzzleParts = [];
    addSpherePart(muzzleParts, 0.22, [0, 0.228, -0.36], [1.08, 0.86, 0.82], 22, 16);
    // chin / cheek pads
    addSpherePart(muzzleParts, 0.12, [-0.115, 0.17, -0.36], [1.05, 0.85, 0.72], 14, 10);
    addSpherePart(muzzleParts, 0.12, [0.115, 0.17, -0.36], [1.05, 0.85, 0.72], 14, 10);
    const muzzle = new THREE.Mesh(mergeParts(muzzleParts), M.furCream);
    muzzle.castShadow = true;
    head.add(muzzle);

    // nose
    const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), M.nose);
    nose.scale.set(0.108, 0.078, 0.07);
    nose.position.set(0, 0.29, -0.545);
    head.add(nose);
    const noseShine = new THREE.Mesh(new THREE.SphereGeometry(0.021, 8, 6), M.eyeShine);
    noseShine.scale.set(1.2, 0.7, 0.5);
    noseShine.position.set(-0.032, 0.315, -0.602);
    head.add(noseShine);

    // smile line
    const smileCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.115, 0.175, -0.482),
      new THREE.Vector3(-0.07, 0.145, -0.523),
      new THREE.Vector3(0, 0.17, -0.542),
      new THREE.Vector3(0.07, 0.145, -0.523),
      new THREE.Vector3(0.115, 0.175, -0.482),
    ]);
    const smile = new THREE.Mesh(new THREE.TubeGeometry(smileCurve, 22, 0.012, 6, false), M.mouth);
    head.add(smile);
    this.smileMesh = smile;

    // open mouth (only shown while boosting / delighted)
    const openMouth = new THREE.Group();
    openMouth.position.set(0, 0.185, -0.515);
    const mouthShape = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), M.mouth);
    mouthShape.scale.set(0.078, 0.058, 0.034);
    openMouth.add(mouthShape);
    const tongue = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), M.tongue);
    tongue.scale.set(0.048, 0.03, 0.025);
    tongue.position.set(0, -0.024, -0.012);
    openMouth.add(tongue);
    openMouth.visible = false;
    head.add(openMouth);
    this.openMouth = openMouth;

    // eyes
    this.eyeGroups = [];
    const eyeGeo = new THREE.SphereGeometry(0.063, 18, 14);
    const shineGeo = new THREE.SphereGeometry(0.019, 8, 6);
    const shineSmallGeo = new THREE.SphereGeometry(0.009, 6, 5);
    for (const side of [-1, 1]) {
      const eye = new THREE.Group();
      eye.position.set(side * 0.175, 0.392, -0.39);
      const ball = new THREE.Mesh(eyeGeo, M.eye);
      ball.scale.set(1, 1.14, 0.62);
      const shine = new THREE.Mesh(shineGeo, M.eyeShine);
      shine.position.set(-0.02, 0.024, -0.036);
      const shineSmall = new THREE.Mesh(shineSmallGeo, M.eyeShine);
      shineSmall.position.set(0.021, -0.011, -0.038);
      eye.add(ball, shine, shineSmall);
      eye.userData.side = side;
      head.add(eye);
      this.eyeGroups.push(eye);
    }

    // eyebrows
    this.eyebrowGroups = [];
    for (const side of [-1, 1]) {
      const brow = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.03, 0.035, 2, 0.014), M.furDark);
      brow.position.set(side * 0.18, 0.51, -0.365);
      brow.rotation.set(-0.25, side * -0.25, -side * 0.2);
      head.add(brow);
      this.eyebrowGroups.push(brow);
    }

    // blush
    for (const side of [-1, 1]) {
      const blush = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8), M.blush);
      blush.scale.set(0.078, 0.048, 0.012);
      blush.position.set(side * 0.29, 0.275, -0.352);
      blush.rotation.y = side * -0.55;
      head.add(blush);
    }

    /* ---------------- limbs ---------------- */
    this.armUpper = {};
    this.armLower = {};
    this.paw = {};
    this.legUpper = {};
    this.legLower = {};
    this.foot = {};

    const armUpperGeo = capsuleGeo(ARM_L1, 0.145);
    const armLowerGeo = capsuleGeo(ARM_L2, 0.13);
    const legUpperGeo = capsuleGeo(LEG_L1, 0.185);
    const legLowerGeo = capsuleGeo(LEG_L2, 0.15);

    const pawParts = [];
    addSpherePart(pawParts, 0.15, [0, 0, -0.03], [1.02, 0.95, 1.1], 16, 12);
    addSpherePart(pawParts, 0.055, [-0.075, 0.02, -0.155], [1, 1, 1.15], 10, 8);
    addSpherePart(pawParts, 0.055, [0, 0.03, -0.17], [1, 1, 1.15], 10, 8);
    addSpherePart(pawParts, 0.055, [0.075, 0.02, -0.155], [1, 1, 1.15], 10, 8);
    const pawGeo = mergeParts(pawParts);

    const footParts = [];
    addSpherePart(footParts, 0.18, [0, 0, 0], [1.02, 0.6, 1.55], 18, 12);
    addSpherePart(footParts, 0.065, [-0.095, -0.035, -0.25], [1, 0.8, 1], 10, 8);
    addSpherePart(footParts, 0.07, [0, -0.035, -0.275], [1, 0.8, 1], 10, 8);
    addSpherePart(footParts, 0.065, [0.095, -0.035, -0.25], [1, 0.8, 1], 10, 8);
    const footGeo = mergeParts(footParts);

    for (const side of ['L', 'R']) {
      this.armUpper[side] = new THREE.Mesh(armUpperGeo, M.fur);
      this.armLower[side] = new THREE.Mesh(armLowerGeo, M.fur);
      this.legUpper[side] = new THREE.Mesh(legUpperGeo, M.fur);
      this.legLower[side] = new THREE.Mesh(legLowerGeo, M.fur);
      this.paw[side] = new THREE.Mesh(pawGeo, M.furDark);
      this.foot[side] = new THREE.Mesh(footGeo, M.furDark);
      for (const mesh of [
        this.armUpper[side],
        this.armLower[side],
        this.legUpper[side],
        this.legLower[side],
        this.paw[side],
        this.foot[side],
      ]) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        root.add(mesh);
      }
    }
    // little cream palm pads on the feet (subtle)
    for (const side of ['L', 'R']) {
      const pad = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), M.furCream);
      pad.scale.set(0.11, 0.025, 0.13);
      pad.position.set(0, -0.045, -0.02);
      this.foot[side].add(pad);
    }

    /* ---------------- dynamic scarf tails ---------------- */
    this.scarfTails = [];
    for (let j = 0; j < 2; j++) {
      const geo = new THREE.BufferGeometry();
      const positions = new Float32Array(SCARF_POINTS * 2 * 3);
      const uvs = new Float32Array(SCARF_POINTS * 2 * 2);
      const indices = [];
      for (let i = 0; i < SCARF_POINTS; i++) {
        uvs[i * 4 + 0] = 0;
        uvs[i * 4 + 1] = i / (SCARF_POINTS - 1);
        uvs[i * 4 + 2] = 1;
        uvs[i * 4 + 3] = i / (SCARF_POINTS - 1);
        if (i < SCARF_POINTS - 1) {
          const a = i * 2;
          indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      const mat = M.scarf.clone();
      mat.map = this.textures.scarf.clone();
      mat.map.repeat.set(1, j === 0 ? 1.0 : 0.78);
      mat.map.offset.x = j * 0.23;
      mat.map.needsUpdate = true;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      root.add(mesh);
      this.scarfTails.push(mesh);
    }

    this._lastState = {
      speed: 0,
      speedNorm: 0,
      steerInput: 0,
      steerAngle: 0,
      udot: 0,
      pedaling: true,
      boost: false,
      brake: false,
      x: 0,
      z: 0,
      y: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
    };
  }

  /* ================================================================ *
   *  Per-frame update
   * ================================================================ */

  update(dt, t, state) {
    this._lastState = state;
    const root = this.root;

    // overall transform
    root.position.set(state.x, state.y, state.z);
    root.rotation.y = state.yaw;
    root.rotation.x = state.pitch;
    root.rotation.z = state.roll;

    // wheel spin
    this.wheelAngle -= (state.speed / R) * dt;
    this.wheelF.rotation.x = this.wheelAngle;
    this.wheelR.rotation.x = this.wheelAngle;

    // crank / pedal spin
    if (state.pedaling) {
      const cadence = (state.speed / R) * 0.43 + 0.35;
      this.crankAngle -= cadence * dt;
    }
    this.crankGroup.rotation.x = this.crankAngle;

    const ca = Math.cos(this.crankAngle);
    const sa = Math.sin(this.crankAngle);
    const crankPhase = this.crankAngle;

    // pedals
    const pedalR = pedalRScratch.set(0.275, BB.y + CRANK_LEN * ca, BB.z + CRANK_LEN * sa);
    const pedalL = pedalLScratch.set(-0.275, BB.y - CRANK_LEN * ca, BB.z - CRANK_LEN * sa);
    this.pedalR.position.copy(pedalR);
    this.pedalL.position.copy(pedalL);
    const pedalTilt = Math.sin(this.crankAngle) * 0.14;
    this.pedalR.rotation.x = pedalTilt;
    this.pedalL.rotation.x = -pedalTilt;

    // steering
    this.frontAssembly.rotation.y = state.steerAngle;

    // blink timer
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) {
      this.blinkT = 0.16;
      this.nextBlink = 2.2 + Math.random() * 3.2;
    }
    let blink = 0;
    if (this.blinkT > 0) {
      this.blinkT -= dt;
      const p = 1 - clamp(this.blinkT / 0.16, 0, 1);
      blink = Math.sin(p * Math.PI);
    }
    const eyeScale = 1 - blink * 0.9;
    for (const eye of this.eyeGroups) eye.scale.y = eyeScale;

    // bell & mouth timers
    if (this.bellTime > 0) this.bellTime = Math.max(0, this.bellTime - dt);
    if (this.earPulse > 0) this.earPulse = Math.max(0, this.earPulse - dt * 2.5);
    const bellPulse = this.bellTime > 0 ? this.bellTime / 0.65 : 0;
    const happy = state.boost ? 1 : bellPulse > 0.2 ? 0.55 : 0;
    this.mouthOpen = damp(this.mouthOpen, happy, 10, dt);
    const open = this.mouthOpen;
    this.smileMesh.visible = open < 0.25;
    this.openMouth.visible = open >= 0.25;
    if (this.openMouth.visible) {
      const k = smoothstep(0.2, 1, open);
      this.openMouth.scale.set(0.85 + 0.15 * k, 0.55 + 0.55 * k, 1);
    }
    // torso motion
    const speedNorm = state.speedNorm;
    const energy = state.pedaling ? 1 : 0.25;
    const rock = Math.sin(crankPhase) * 0.05 * energy + state.steerInput * 0.09;
    const bob = 0.016 * Math.abs(Math.sin(crankPhase)) * energy + Math.sin(t * 1.7) * 0.005;
    const leanBoost = state.boost ? -0.07 : 0;
    const leanAccel = clamp((state.speed - 4.8) * 0.016, 0, 0.09) * -1;
    const brakeLean = state.brake ? 0.055 : 0;
    const torsoRotX = -0.4 + leanBoost + leanAccel + brakeLean + Math.sin(crankPhase * 2) * 0.012 * energy;
    this.torsoGroup.position.y = TORSO_PIVOT.y + bob;
    this.torsoGroup.rotation.x = torsoRotX;
    this.torsoGroup.rotation.z = rock;
    this.torsoGroup.rotation.y = -state.steerInput * 0.07 + Math.sin(crankPhase) * 0.025 * energy;
    this.torsoGroup.updateMatrix();

    // grip positions after steering
    const gripR = rotateYPoint(GRIP_LOCAL.R, FRONT_PIVOT, state.steerAngle, gripRScratch);
    const gripL = rotateYPoint(GRIP_LOCAL.L, FRONT_PIVOT, state.steerAngle, gripLScratch);

    // shoulder positions
    const shR = shRScratch.copy(SHOULDER_LOCAL.R).applyMatrix4(this.torsoGroup.matrix);
    const shL = shLScratch.copy(SHOULDER_LOCAL.L).applyMatrix4(this.torsoGroup.matrix);

    // arm IK
    for (const side of ['R', 'L']) {
      const shoulder = side === 'R' ? shR : shL;
      const grip = side === 'R' ? gripR : gripL;
      elbowScratch.set(grip.x, grip.y + 0.012, grip.z + 0.015);
      _pole.set(side === 'R' ? 0.95 : -0.95, -0.35, 0.55);
      solveTwoBone(shoulder, elbowScratch, ARM_L1, ARM_L2, _pole, elbowPos, wristPos);
      orientBone(this.armUpper[side], shoulder, elbowPos);
      orientBone(this.armLower[side], elbowPos, wristPos);
      const paw = this.paw[side];
      paw.position.copy(grip);
      paw.position.y += 0.008;
      paw.rotation.set(-0.15, 0, side === 'R' ? -0.1 : 0.1);
    }

    // leg IK targets
    const footTargetRc = ankleScratchR.set(pedalR.x, pedalR.y + 0.105, pedalR.z + 0.05);
    const footTargetLc = ankleScratchL.set(pedalL.x, pedalL.y + 0.105, pedalL.z + 0.05);

    for (const side of ['R', 'L']) {
      const hip = side === 'R' ? HIP_LOCAL.R : HIP_LOCAL.L;
      const target = side === 'R' ? footTargetRc : footTargetLc;
      _pole.set(side === 'R' ? 0.24 : -0.24, 0.1, -1.0);
      solveTwoBone(hip, target, LEG_L1, LEG_L2, _pole, elbowPos, wristPos);
      orientBone(this.legUpper[side], hip, elbowPos);
      orientBone(this.legLower[side], elbowPos, wristPos);
      const pedal = side === 'R' ? pedalR : pedalL;
      const foot = this.foot[side];
      foot.position.set(pedal.x, pedal.y + 0.085, pedal.z - 0.055);
      foot.rotation.set(-0.06 + Math.sin(crankPhase + (side === 'R' ? 0 : Math.PI)) * 0.16, side === 'R' ? -0.06 : 0.06, 0);
    }

    // head
    const idleLook = state.speed < 0.4 ? Math.sin(t * 0.55) * 0.28 : Math.sin(t * 0.35) * 0.04;
    const headPitch =
      -0.03 + Math.sin(crankPhase * 2) * 0.02 * energy - (state.boost ? 0.07 : 0) + (state.brake ? -0.04 : 0) + Math.sin(t * 0.8) * 0.012;
    const headYaw = state.steerInput * 0.28 + idleLook + Math.sin(t * 0.27) * 0.03;
    const headRoll = -state.steerInput * 0.12 - rock * 0.55 + Math.sin(t * 0.6) * 0.015;
    this.headGroup.position.y = 0.82 + bob * 0.9;
    this.headGroup.rotation.x = -torsoRotX + headPitch;
    this.headGroup.rotation.y = headYaw;
    this.headGroup.rotation.z = headRoll - (bellPulse > 0 ? Math.sin(bellPulse * 14) * 0.05 : 0);
    // ears
    const earWiggle = state.boost ? 0.08 : 0.025;
    for (const ear of this.earGroups) {
      const side = ear.userData.side;
      ear.rotation.z = ear.userData.baseZ + Math.sin(t * 3.1 + side) * earWiggle + (bellPulse > 0 ? Math.sin(t * 30) * 0.1 * bellPulse : 0);
      ear.rotation.x = Math.sin(t * 2.3 + side * 0.7) * 0.035 + (state.boost ? -0.18 : 0);
    }
    // eyebrows
    for (const brow of this.eyebrowGroups) {
      const side = brow.position.x > 0 ? 1 : -1;
      brow.position.y = 0.51 + (state.boost ? 0.035 : 0) + Math.sin(crankPhase * 2) * 0.006;
      brow.rotation.z = -side * (0.2 - (state.boost ? 0.12 : 0) + (state.brake ? 0.08 : 0));
    }
    // bell jiggle
    if (this.bellGroup) {
      this.bellGroup.rotation.z = bellPulse > 0 ? Math.sin(t * 46) * 0.25 * bellPulse : 0;
      this.bellGroup.rotation.x = bellPulse > 0 ? Math.cos(t * 39) * 0.12 * bellPulse : 0;
    }

    // rotate ears/head order update not needed for shoulder anchor

    // scarf anchor comes from torso matrix
    const anchor = scarfAnchorScratch.set(0, 0.83, 0.265).applyMatrix4(this.torsoGroup.matrix);
    this._updateScarf(dt, t, speedNorm, state, anchor);

    // night lights
    this._applyNight(state.speed);
  }

  _updateScarf(dt, t, speedNorm, state, anchor) {
    const tails = this.scarfTails;
    const stream = clamp((state.speed || 0) / 9.5, 0, 1.15) + (state.boost ? 0.22 : 0);
    const flow = Math.min(1.1, stream);
    for (let j = 0; j < tails.length; j++) {
      const mesh = tails[j];
      const geo = mesh.geometry;
      const pos = geo.attributes.position;
      const L = j === 0 ? 1.08 : 0.78;
      const width = j === 0 ? 0.225 : 0.175;
      const phase = j * 1.8 + 0.4;
      const sideOffset = j === 0 ? -0.035 : 0.05;
      const sweep = j === 0 ? -0.2 : -0.1;
      const extend = 0.46 + 0.58 * Math.min(1.08, flow);
      const lift = (0.12 + 0.24 * Math.min(1.05, flow)) * L;
      const droop = (0.72 - 0.46 * Math.min(1.05, flow)) * L;
      const waveFreq = 2.8 + 4.6 * flow;
      for (let i = 0; i < SCARF_POINTS; i++) {
        const u = i / (SCARF_POINTS - 1);
        const wave = Math.sin(u * 6.2 - t * waveFreq + phase) * (0.035 + 0.15 * u * (0.35 + flow));
        const wave2 = Math.sin(u * 3.8 - t * waveFreq * 0.6 + phase * 1.7) * 0.075 * u * (0.3 + flow);
        const x = anchor.x + sideOffset + sweep * u * u + wave + wave2;
        const y = anchor.y - droop * Math.pow(u, 1.5) + lift * u + wave * 0.5 + Math.sin(t * 5.1 + u * 4 + phase) * 0.018 * u;
        const z = anchor.z + u * L * extend;
        const twist = Math.sin(t * 2.1 + u * 4.2 + phase) * 0.28 * (0.2 + Math.min(1, flow));
        const halfW = width * 0.5 * (1 - 0.16 * u);
        const sx = Math.cos(twist) * halfW;
        const sy = Math.sin(twist) * halfW;
        const idx = i * 6;
        pos.array[idx] = x - sx;
        pos.array[idx + 1] = y - sy;
        pos.array[idx + 2] = z + 0.015 * Math.sin(u * 8 + phase);
        pos.array[idx + 3] = x + sx;
        pos.array[idx + 4] = y + sy;
        pos.array[idx + 5] = z - 0.015 * Math.sin(u * 8 + phase);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
    }
  }

  _applyNight() {
    const a = this.nightAmount;
    if (this.lampLens) {
      this.lampLens.material.emissiveIntensity = 0.28 + a * 2.5;
    }
    if (this.headlamp) this.headlamp.intensity = a * 22;
    if (this.lampHaloMat) this.lampHaloMat.opacity = 0.015 + a * 0.3;
    if (this.lampHalo) this.lampHalo.scale.setScalar(0.66 + a * 0.18);
    if (this.tailHaloMat) this.tailHaloMat.opacity = 0.12 + a * 0.32;
    if (this.tailHalo) this.tailHalo.scale.setScalar(0.3 + a * 0.12);
    if (this.tailLight) this.tailLight.material.emissiveIntensity = 0.3 + a * 1.35;
  }

  setNight(amount) {
    this.nightAmount = amount;
  }

  ringBell() {
    this.bellTime = 0.65;
    this.earPulse = 1;
  }
}

// module-level scratch objects used inside update so limbs don't allocate
const elbowScratch = new THREE.Vector3();
const elbowPos = new THREE.Vector3();
const wristPos = new THREE.Vector3();
const ankleScratchR = new THREE.Vector3();
const ankleScratchL = new THREE.Vector3();
const scarfAnchorScratch = new THREE.Vector3();
const pedalRScratch = new THREE.Vector3();
const pedalLScratch = new THREE.Vector3();
const gripRScratch = new THREE.Vector3();
const gripLScratch = new THREE.Vector3();
const shRScratch = new THREE.Vector3();
const shLScratch = new THREE.Vector3();

/** tiny rounded piece of cloth used in the crate */
class RoundedCloth extends THREE.SphereGeometry {
  constructor() {
    super(0.15, 12, 8);
    this.scale(1.0, 0.75, 0.8);
  }
}
