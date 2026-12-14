import * as THREE from 'three';
import {
  addPart,
  addRBox,
  addSpherePart,
  addTube,
  mergeParts,
  setGeometryColor,
} from './utils.js';

function triangleGeo(a, b, c) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0.5, 1, 1, 0], 2));
  g.setIndex([0, 1, 2]);
  g.computeVertexNormals();
  return g;
}

/* ================================================================== *
 *  Windmill
 * ================================================================== */

export function createWindmill(mats) {
  const group = new THREE.Group();

  // stone plinth + tower
  const stoneParts = [];
  const plinth = new THREE.CylinderGeometry(1.5, 1.62, 0.55, 12);
  addPart(stoneParts, plinth, [0, 0.275, 0]);
  plinth.dispose();
  const stone = new THREE.Mesh(mergeParts(stoneParts), mats.stone);
  stone.castShadow = true;
  stone.receiveShadow = true;
  group.add(stone);

  const towerParts = [];
  const tower = new THREE.CylinderGeometry(0.82, 1.36, 4.8, 12, 1, false);
  addPart(towerParts, tower, [0, 2.95, 0]);
  tower.dispose();
  const skirt = new THREE.CylinderGeometry(0.98, 0.9, 0.25, 12);
  addPart(towerParts, skirt, [0, 5.44, 0]);
  skirt.dispose();
  const towerMesh = new THREE.Mesh(mergeParts(towerParts), mats.plaster);
  towerMesh.castShadow = true;
  towerMesh.receiveShadow = true;
  group.add(towerMesh);

  // roof cap
  const roofParts = [];
  const roof = new THREE.ConeGeometry(1.12, 1.45, 12);
  addPart(roofParts, roof, [0, 6.22, 0]);
  roof.dispose();
  const roofMesh = new THREE.Mesh(mergeParts(roofParts), mats.roof);
  roofMesh.castShadow = true;
  group.add(roofMesh);
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), mats.brass);
  finial.position.y = 7.02;
  group.add(finial);

  // timber belt
  const beltParts = [];
  const belt = new THREE.TorusGeometry(0.87, 0.07, 6, 16);
  addPart(beltParts, belt, [0, 5.25, 0], [Math.PI / 2, 0, 0]);
  belt.dispose();
  const beltMesh = new THREE.Mesh(mergeParts(beltParts), mats.timber);
  beltMesh.castShadow = true;
  group.add(beltMesh);

  // door + steps
  const doorParts = [];
  addRBox(doorParts, 0.74, 1.32, 0.14, [0, 1.22, -1.25], [0, 0, 0], 0.11, 3);
  const door = new THREE.Mesh(mergeParts(doorParts), mats.timber);
  door.castShadow = true;
  group.add(door);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), mats.brass);
  knob.position.set(0.22, 1.15, -1.34);
  group.add(knob);
  const stepParts = [];
  addRBox(stepParts, 1.3, 0.2, 0.65, [0, 0.1, -1.55], [0, 0, 0], 0.06, 2);
  addRBox(stepParts, 1.5, 0.18, 0.75, [0, 0.27, -1.36], [0, 0, 0], 0.05, 2);
  const steps = new THREE.Mesh(mergeParts(stepParts), mats.stone);
  steps.receiveShadow = true;
  group.add(steps);

  // windows
  const frameParts = [];
  const paneParts = [];
  for (const [x, y, z, w, h, rotY] of [
    [0.45, 3.5, -0.985, 0.46, 0.56, 0.2],
    [-0.42, 4.25, -0.87, 0.4, 0.5, 0.2],
    [1.05, 3.15, 0.3, 0.44, 0.54, 1.27],
  ]) {
    addRBox(frameParts, w + 0.13, h + 0.13, 0.1, [x, y, z], [0, rotY, 0], 0.04, 2);
    addRBox(paneParts, w, h, 0.06, [x * 1.01, y, z - 0.055], [0, rotY, 0], 0.02, 1);
  }
  const frames = new THREE.Mesh(mergeParts(frameParts), mats.timber);
  frames.castShadow = true;
  group.add(frames);
  const panes = new THREE.Mesh(mergeParts(paneParts), mats.windowGlass);
  group.add(panes);

  // rotating sails
  const rotor = new THREE.Group();
  rotor.position.set(0, 5.28, -1.08);
  group.add(rotor);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.32, 12), mats.brass);
  hub.rotation.x = Math.PI / 2;
  hub.position.z = -0.06;
  hub.castShadow = true;
  rotor.add(hub);

  const frameParts2 = [];
  const sailParts = [];
  const armFrame = [];
  const armSail = [];
  addRBox(armFrame, 0.14, 3.3, 0.11, [0, 1.95, 0], [0, 0, 0], 0.035, 2);
  for (let i = 0; i < 7; i++) {
    const y = 0.65 + i * 0.43;
    addRBox(armFrame, 0.92, 0.055, 0.055, [0.36, y, 0.02], [0, 0, 0], 0.015, 1);
  }
  addRBox(armFrame, 0.055, 2.9, 0.055, [0.8, 2.0, 0.02], [0, 0, 0], 0.015, 1);
  addRBox(armSail, 0.66, 2.72, 0.035, [0.42, 2.0, 0.055], [0, 0, 0], 0.015, 1);
  for (let k = 0; k < 4; k++) {
    const ang = (k * Math.PI) / 2;
    for (const g of armFrame) addPart(frameParts2, g, [0, 0, 0], [0, 0, ang]);
    for (const g of armSail) addPart(sailParts, g, [0, 0, 0], [0, 0, ang]);
  }
  for (const g of armFrame) g.dispose();
  for (const g of armSail) g.dispose();
  const frameMesh = new THREE.Mesh(mergeParts(frameParts2), mats.timber);
  frameMesh.castShadow = true;
  rotor.add(frameMesh);
  const sailMesh = new THREE.Mesh(mergeParts(sailParts), mats.sail);
  sailMesh.castShadow = true;
  rotor.add(sailMesh);

  group.userData.rotor = rotor;
  group.userData.rotorSpeed = 0.7 + (Math.abs(Math.sin(group.id)) * 0.2);
  return group;
}

/* ================================================================== *
 *  Cottage
 * ================================================================== */

export function createCottage(mats, smokeTexture) {
  const group = new THREE.Group();
  const W = 1.7;
  const H = 2.5;
  const D = 2.0;
  const RISE = 1.35;

  // plaster walls + gables
  const plasterParts = [];
  addRBox(plasterParts, W * 2, H, D * 2, [0, H * 0.5, 0], [0, 0, 0], 0.045, 2);
  const front = triangleGeo([-W, H, -D], [0, H + RISE, -D], [W, H, -D]);
  const back = triangleGeo([-W, H, D], [W, H, D], [0, H + RISE, D]);
  plasterParts.push(front, back);
  const walls = new THREE.Mesh(mergeParts(plasterParts), mats.plaster);
  walls.castShadow = true;
  walls.receiveShadow = true;
  group.add(walls);

  // stone plinth
  const plinthParts = [];
  addRBox(plinthParts, W * 2 + 0.25, 0.55, D * 2 + 0.25, [0, 0.275, 0], [0, 0, 0], 0.05, 2);
  const plinth = new THREE.Mesh(mergeParts(plinthParts), mats.stone);
  plinth.receiveShadow = true;
  group.add(plinth);

  // timber frame
  const timbers = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addRBox(timbers, 0.16, H, 0.16, [sx * (W - 0.03), H * 0.5, sz * (D - 0.03)], [0, 0, 0], 0.03, 1);
    }
  }
  addRBox(timbers, W * 2 + 0.1, 0.16, 0.13, [0, H - 0.06, -D - 0.005], [0, 0, 0], 0.03, 1);
  addRBox(timbers, W * 2 + 0.1, 0.16, 0.13, [0, H - 0.06, D + 0.005], [0, 0, 0], 0.03, 1);
  addRBox(timbers, 0.13, 0.16, D * 2, [W + 0.005, H - 0.06, 0], [0, 0, 0], 0.03, 1);
  addRBox(timbers, 0.13, 0.16, D * 2, [-W - 0.005, H - 0.06, 0], [0, 0, 0], 0.03, 1);
  // diagonal braces on the front
  addRBox(timbers, 0.13, 2.2, 0.1, [-0.95, 1.55, -D - 0.055], [0, 0, -0.42], 0.025, 1);
  addRBox(timbers, 0.13, 2.2, 0.1, [0.95, 1.55, -D - 0.055], [0, 0, 0.42], 0.025, 1);
  addRBox(timbers, 0.12, RISE * 1.25, 0.12, [0, H + RISE * 0.5 - 0.02, -D - 0.04], [0, 0, 0], 0.03, 1);
  const timber = new THREE.Mesh(mergeParts(timbers), mats.timber);
  timber.castShadow = true;
  group.add(timber);

  // roof
  const slope = Math.hypot(W + 0.28, RISE);
  const angle = Math.atan2(RISE, W + 0.28);
  const roofLen = slope + 0.2;
  const roofParts = [];
  for (const side of [-1, 1]) {
    const cx = side * ((W + 0.28) * 0.5 + 0.04);
    const cy = H + RISE * 0.5 + 0.08;
    addRBox(roofParts, roofLen, 0.16, D * 2 + 0.65, [cx, cy, 0], [0, 0, -side * angle], 0.055, 2);
  }
  const ridge = new THREE.CylinderGeometry(0.105, 0.105, D * 2 + 0.7, 8);
  addPart(roofParts, ridge, [0, H + RISE + 0.14, 0], [Math.PI / 2, 0, 0]);
  ridge.dispose();
  const roof = new THREE.Mesh(mergeParts(roofParts), mats.roof);
  roof.castShadow = true;
  roof.receiveShadow = true;
  group.add(roof);

  // chimney
  const chimneyParts = [];
  addRBox(chimneyParts, 0.52, 1.9, 0.52, [0.86, 3.95, 0.86], [0, 0, 0], 0.04, 2);
  addRBox(chimneyParts, 0.68, 0.16, 0.68, [0.86, 4.92, 0.86], [0, 0, 0], 0.05, 2);
  const chimney = new THREE.Mesh(mergeParts(chimneyParts), mats.stone);
  chimney.castShadow = true;
  group.add(chimney);
  const chimneyPot = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.32, 10), mats.terracotta);
  chimneyPot.position.set(0.86, 5.12, 0.86);
  group.add(chimneyPot);

  // door
  const doorParts = [];
  addRBox(doorParts, 0.9, 1.5, 0.14, [0.66, 1.16, -D - 0.04], [0, 0, 0], 0.2, 3);
  const door = new THREE.Mesh(mergeParts(doorParts), mats.woodDark);
  door.castShadow = true;
  group.add(door);
  const doorknob = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), mats.brass);
  doorknob.position.set(0.94, 1.12, -D - 0.125);
  group.add(doorknob);
  const stepParts = [];
  addRBox(stepParts, 1.35, 0.22, 0.65, [0.66, 0.11, -D - 0.36], [0, 0, 0], 0.06, 2);
  const step = new THREE.Mesh(mergeParts(stepParts), mats.stone);
  step.receiveShadow = true;
  group.add(step);

  // windows (warm panes + frames)
  const paneParts = [];
  const winFrameParts = [];
  const addWindow = (x, y, z, w, h, ry = 0, mullions = true) => {
    addRBox(paneParts, w, h, 0.05, [x, y, z], [0, ry, 0], 0.02, 1);
    addRBox(winFrameParts, w + 0.15, 0.1, 0.1, [x, y + h * 0.5 + 0.04, z - 0.03 * Math.cos(ry)], [0, ry, 0], 0.025, 1);
    addRBox(winFrameParts, w + 0.15, 0.1, 0.1, [x, y - h * 0.5 - 0.04, z - 0.03 * Math.cos(ry)], [0, ry, 0], 0.025, 1);
    addRBox(winFrameParts, 0.1, h, 0.1, [x - (w * 0.5 + 0.03) * Math.cos(ry), y, z + (w * 0.5 + 0.03) * Math.sin(ry) - 0.03 * Math.cos(ry)], [0, ry, 0], 0.025, 1);
    addRBox(winFrameParts, 0.1, h, 0.1, [x + (w * 0.5 + 0.03) * Math.cos(ry), y, z - (w * 0.5 + 0.03) * Math.sin(ry) - 0.03 * Math.cos(ry)], [0, ry, 0], 0.025, 1);
    if (mullions) {
      addRBox(winFrameParts, 0.055, h, 0.07, [x, y, z - 0.035 * Math.cos(ry)], [0, ry, 0], 0.012, 1);
      addRBox(winFrameParts, w, 0.055, 0.07, [x, y, z - 0.035 * Math.cos(ry)], [0, ry, 0], 0.012, 1);
    }
  };
  addWindow(-0.72, 1.52, -D - 0.04, 0.72, 0.68);
  addWindow(W + 0.045, 1.5, 0.6, 0.72, 0.68, Math.PI / 2);
  addWindow(-W - 0.045, 1.5, -0.5, 0.72, 0.68, Math.PI / 2);
  addWindow(0, 1.95, D + 0.045, 0.7, 0.68, Math.PI);
  const panes = new THREE.Mesh(mergeParts(paneParts), mats.windowGlass);
  group.add(panes);
  const winFrames = new THREE.Mesh(mergeParts(winFrameParts), mats.timber);
  group.add(winFrames);

  // flower box under front window
  const boxParts = [];
  addRBox(boxParts, 1.0, 0.22, 0.28, [-0.72, 1.05, -D - 0.24], [0, 0, 0], 0.04, 2);
  const flowerBox = new THREE.Mesh(mergeParts(boxParts), mats.wood);
  flowerBox.castShadow = true;
  group.add(flowerBox);
  const bloomGeo = new THREE.SphereGeometry(0.085, 7, 5);
  const blooms = [];
  const bloomColors = ['#f08b9c', '#ffd166', '#f6ede0', '#ef8a5b', '#d497e0', '#f08b9c', '#ffd166'];
  for (let i = 0; i < 7; i++) {
    const g = bloomGeo.clone();
    setGeometryColor(g, (_x, _y, _z, c) => c.set(bloomColors[i]));
    addPart(blooms, g, [-1.12 + i * 0.13, 1.2 + (i % 2) * 0.05, -D - 0.27 + (i % 3) * 0.035]);
    g.dispose();
  }
  bloomGeo.dispose();
  const flowerMesh = new THREE.Mesh(mergeParts(blooms), mats.flowers);
  group.add(flowerMesh);

  // smoke sprites
  const smoke = [];
  if (smokeTexture) {
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTexture,
        color: 0xf4ece4,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(0.86, 5.5 + i * 0.6, 0.86);
      sprite.scale.set(0.6, 0.6, 1);
      group.add(sprite);
      smoke.push({ sprite, mat, phase: i / 3 });
    }
  }
  group.userData.smoke = smoke;
  return group;
}

/* ================================================================== *
 *  Lantern post
 * ================================================================== */

export function createLantern(mats, side, glowTexture, glowMaterial) {
  const group = new THREE.Group();
  const woodParts = [];
  addRBox(woodParts, 0.15, 2.85, 0.15, [0, 1.42, 0], [0, 0, 0], 0.035, 2);
  addRBox(woodParts, 0.86, 0.13, 0.13, [-side * 0.4, 2.72, 0], [0, 0, 0], 0.035, 2);
  addTube(woodParts, [0, 2.25, 0.0], [-side * 0.56, 2.67, 0], 0.045, 6);
  addRBox(woodParts, 0.2, 0.1, 0.2, [0, 2.9, 0], [0, 0, 0], 0.04, 2);
  const wood = new THREE.Mesh(mergeParts(woodParts), mats.timber);
  wood.castShadow = true;
  wood.receiveShadow = true;
  group.add(wood);

  const metalParts = [];
  const lx = -side * 0.7;
  addTube(metalParts, [lx, 2.66, 0], [lx, 2.54, 0], 0.026, 6);
  addRBox(metalParts, 0.24, 0.045, 0.24, [lx, 2.23, 0], [0, 0, 0], 0.015, 1);
  const cap = new THREE.ConeGeometry(0.19, 0.16, 4);
  addPart(metalParts, cap, [lx, 2.55, 0], [0, Math.PI / 4, 0]);
  cap.dispose();
  const metal = new THREE.Mesh(mergeParts(metalParts), mats.brass);
  metal.castShadow = true;
  group.add(metal);

  const glassParts = [];
  addRBox(glassParts, 0.185, 0.25, 0.185, [lx, 2.38, 0], [0, 0, 0], 0.015, 1);
  const glass = new THREE.Mesh(mergeParts(glassParts), mats.lampGlass);
  group.add(glass);

  const halo = new THREE.Sprite(glowMaterial);
  halo.scale.set(1.08, 1.08, 1);
  halo.position.set(lx, 2.38, 0);
  group.add(halo);

  return group;
}
