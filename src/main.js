import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { createTextures } from './textures.js';
import { World } from './world.js';
import { BearRider } from './bear.js';
import { AudioEngine } from './audio.js';
import { clamp, damp } from './utils.js';
import { sampleTrack, RIDER_START_S, TRACK, ENV_PRESETS, WEATHER_PRESETS } from './config.js';

/* ================================================================== *
 *  DOM shortcuts
 * ================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const DEG2RAD = Math.PI / 180;

const appEl = $('#app');
const loadingEl = $('#loading');
const welcomeEl = $('#welcome');
const startBtn = $('#start-btn');
const soundBtn = $('#sound-btn');
const bellBtn = $('#bell-btn');
const postcardBtn = $('#postcard-btn');
const speedCard = $('.speed-card');
const speedNumEl = $('#speed-num');
const speedRingEl = $('#speed-ring');
const distanceEl = $('#distance');
const modeTextEl = $('#riding-mode');
const acornCountEl = $('#acorn-count');
const scorePill = $('#score-pill');
const comboEl = $('#combo-chip');
const comboNumEl = $('#combo-num');
const collectToastEl = $('#collect-toast');
const toastEl = $('#toast');
const gaugeCircumference = 2 * Math.PI * 34;

const params = new URLSearchParams(window.location.search);
const FIXED_QUALITY = params.get('fixed') === '1';
const INITIAL_TIME = ENV_PRESETS[params.get('time')] ? params.get('time') : 'day';
const INITIAL_WEATHER = WEATHER_PRESETS[params.get('weather')] ? params.get('weather') : 'clear';
const INITIAL_CAM = [0, 1, 2].includes(Number(params.get('cam'))) ? Number(params.get('cam')) : 0;
const AUTOSTART = params.get('autostart') === '1';

/* ================================================================== *
 *  Small utilities
 * ================================================================== */

function showToast(text, ms = 2200) {
  toastEl.textContent = text;
  toastEl.classList.add('is-visible');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toastEl.classList.remove('is-visible'), ms);
}

function showFatal(message) {
  loadingEl.classList.add('is-error');
  const note = $('#loading-note');
  if (note) note.textContent = message;
  const bar = $('#loading-bar');
  if (bar) bar.style.display = 'none';
}

function popElement(el) {
  el.classList.remove('bump');
  // restart the animation
  void el.offsetWidth;
  el.classList.add('bump');
}

/* ================================================================== *
 *  Post-processing
 * ================================================================== */

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.36 },
    uGrain: { value: 0.032 },
    uLift: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;
    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      vec2 q = vUv - 0.5;
      q.x *= 1.08;
      float d = length(q);
      float vig = smoothstep(0.78, 0.24, d);
      col *= mix(1.0, vig, uVignette);
      // richer storybook colour
      float luma0 = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma0), col, 1.09);
      // gentle filmic contrast
      col = mix(col, smoothstep(0.0, 1.0, col), 0.16);
      // very light warm wash in the highlights, cool in the shadows
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col += vec3(0.012, 0.006, -0.006) * smoothstep(0.55, 1.0, luma);
      col += vec3(-0.006, 0.0, 0.01) * (1.0 - smoothstep(0.0, 0.4, luma));
      float n = hash(gl_FragCoord.xy + fract(uTime * 0.37) * 173.0) - 0.5;
      col += n * uGrain;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

/* ================================================================== *
 *  App
 * ================================================================== */

async function init() {
  if (!window.WebGLRenderingContext) {
    showFatal('当前浏览器不支持 WebGL，请换用较新的 Chrome、Edge 或 Safari。');
    return;
  }

  const stage = $('#stage');
  const canvas = $('#scene');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    console.error(err);
    showFatal('无法启动 WebGL 渲染器，请检查浏览器硬件加速设置后重试。');
    return;
  }

  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const isSmallScreen = window.innerWidth < 820;
  let pixelRatio = Math.min(window.devicePixelRatio || 1, FIXED_QUALITY ? 2 : coarsePointer || isSmallScreen ? 1.5 : 1.8);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(stage.clientWidth || window.innerWidth, stage.clientHeight || window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, (stage.clientWidth || window.innerWidth) / (stage.clientHeight || window.innerHeight), 0.1, 1800);
  scene.add(camera);

  const textures = createTextures();
  const world = new World(scene, renderer, textures);
  if (coarsePointer || isSmallScreen) {
    world.keyLight.shadow.mapSize.set(1024, 1024);
  }
  world.setMood(INITIAL_TIME, INITIAL_WEATHER, true);
  world.reset(RIDER_START_S);

  const rider = new BearRider(textures, renderer);
  scene.add(rider.root);

  /* ---------------- post-processing chain ---------------- */
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const samples = renderer.capabilities.isWebGL2 ? (coarsePointer || isSmallScreen ? 2 : 4) : 0;
  const renderTarget = new THREE.WebGLRenderTarget(size.x, size.y, {
    type: THREE.HalfFloatType,
    samples,
    depthBuffer: true,
    stencilBuffer: false,
  });
  const composer = new EffectComposer(renderer, renderTarget);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.34, 0.62, 0.86);
  const outputPass = new OutputPass();
  const gradePass = new ShaderPass(GradeShader);
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);
  composer.addPass(gradePass);

  const audio = new AudioEngine();

  /* ================================================================ *
   *  State
   * ================================================================ */

  const CRUISE = 4.6;
  const PEDAL_MAX = 10.6;
  const BOOST_MAX = 15.2;
  const LANE_LIMIT = TRACK.laneLimit;

  const state = {
    started: false,
    s: RIDER_START_S,
    u: 0,
    v: 4.6,
    udot: 0,
    steer: 0,
    steerAngle: 0,
    pitch: 0,
    roll: 0,
    bob: 0,
    yaw: 0,
    x: 0,
    z: 0,
    y: 0.09,
    speedNorm: 0,
    accelerate: false,
    brake: false,
    boostHeld: false,
    boostActive: false,
    pedaling: true,
    acornCount: 0,
    combo: 0,
    comboTimer: 0,
    timeKey: INITIAL_TIME,
    weatherKey: INITIAL_WEATHER,
    camMode: INITIAL_CAM,
    elapsed: 0,
    lastChimeAt: -10,
    prevBoostActive: false,
    rideStartS: RIDER_START_S,
  };

  const playerInfo = {
    s: state.s,
    u: state.u,
    x: 0,
    z: 0,
    yaw: 0,
    speed: state.v,
    speedNorm: 0,
    boost: false,
    brake: false,
    pedaling: true,
    forwardX: 0,
    forwardZ: -1,
  };

  const riderState = {
    x: 0,
    y: 0.09,
    z: -state.s,
    yaw: 0,
    pitch: 0,
    roll: 0,
    speed: state.v,
    speedNorm: 0,
    steerInput: 0,
    steerAngle: 0,
    udot: 0,
    pedaling: true,
    boost: false,
    brake: false,
  };

  /* ================================================================ *
   *  Camera rig
   * ================================================================ */

  const CAM_PRESETS = [
    { yaw: 0.48, pitch: 0.205, dist: 9.1, targetY: 2.04, targetZ: -0.58, lookAhead: 0.42, sway: 0.065 },
    { yaw: 1.42, pitch: 0.125, dist: 8.0, targetY: 2.02, targetZ: -0.48, lookAhead: 0.1, sway: 0.025 },
    { yaw: -0.48, pitch: 0.29, dist: 15.0, targetY: 1.8, targetZ: -1.4, lookAhead: 1.7, sway: 0.04 },
  ];

  const cam = {
    baseYaw: CAM_PRESETS[INITIAL_CAM].yaw,
    basePitch: CAM_PRESETS[INITIAL_CAM].pitch,
    baseDist: CAM_PRESETS[INITIAL_CAM].dist,
    targetY: CAM_PRESETS[INITIAL_CAM].targetY,
    targetZ: CAM_PRESETS[INITIAL_CAM].targetZ,
    lookAhead: CAM_PRESETS[INITIAL_CAM].lookAhead,
    sway: CAM_PRESETS[INITIAL_CAM].sway,
    userYaw: 0,
    userPitch: 0,
    userDist: 0,
    recentering: false,
    look: new THREE.Vector3(0, 2.1, 0),
    lookInit: false,
    fov: 42,
    welcomeMix: 1,
    time: 0,
    safeDist: 999,
  };

  let drag = null;

  function beginDrag(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    cam.recentering = false;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      /* ignore */
    }
    canvas.classList.add('is-dragging');
  }
  function moveDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    cam.userYaw = clamp(cam.userYaw - dx * 0.0052, -2.8, 2.8);
    cam.userPitch = clamp(cam.userPitch + dy * 0.0031, -0.42, 0.55);
  }
  function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    drag = null;
    canvas.classList.remove('is-dragging');
  }
  canvas.addEventListener('pointerdown', beginDrag);
  canvas.addEventListener('pointermove', moveDrag);
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', () => {
    cam.recentering = true;
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!state.started) return;
      e.preventDefault();
      cam.userDist = clamp(cam.userDist + e.deltaY * 0.0028, -3.4, 5.6);
      cam.recentering = false;
    },
    { passive: false }
  );

  function setCameraMode(index) {
    if (!Number.isFinite(index)) index = 0;
    state.camMode = ((index % CAM_PRESETS.length) + CAM_PRESETS.length) % CAM_PRESETS.length;
    cam.recentering = true;
    for (const btn of $$('.cam-btn[data-cam]')) {
      const active = Number(btn.dataset.cam) === state.camMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function firstFrameOk() {
    const p0 = sampleTrack(state.s, state.u, 0, {});
    state.x = p0.x;
    state.z = p0.z;
    state.yaw = p0.yaw;
    cam.lookInit = false;
  }
  firstFrameOk();

  function updateCamera(dt, t) {
    const target = CAM_PRESETS[state.camMode];
    const k = 1 - Math.exp(-2.8 * dt);
    cam.baseYaw += (target.yaw - cam.baseYaw) * k;
    cam.basePitch += (target.pitch - cam.basePitch) * k;
    cam.baseDist += (target.dist - cam.baseDist) * k;
    cam.targetY += (target.targetY - cam.targetY) * k;
    cam.targetZ += (target.targetZ - cam.targetZ) * k;
    cam.lookAhead += (target.lookAhead - cam.lookAhead) * k;
    cam.sway += (target.sway - cam.sway) * k;

    if (cam.recentering) {
      cam.userYaw = damp(cam.userYaw, 0, 4.5, dt);
      cam.userPitch = damp(cam.userPitch, 0, 4.5, dt);
      cam.userDist = damp(cam.userDist, 0, 4.5, dt);
      if (Math.abs(cam.userYaw) < 0.001 && Math.abs(cam.userPitch) < 0.001 && Math.abs(cam.userDist) < 0.002) {
        cam.userYaw = 0;
        cam.userPitch = 0;
        cam.userDist = 0;
        cam.recentering = false;
      }
    }

    cam.welcomeMix = damp(cam.welcomeMix, state.started ? 0 : 1, 1.5, dt);

    const aspect = camera.aspect;
    const narrow = aspect < 0.78;
    const aspectScale = clamp(0.8 / aspect, 1, 1.45);
    const sway = Math.sin(t * 0.19) * cam.sway;
    const welcome = cam.welcomeMix;
    const yawBase = (cam.baseYaw + cam.userYaw) * (narrow ? 0.85 : 1);
    const yaw = yawBase + sway + Math.sin(t * 0.1) * 0.15 * welcome + 0.05 * welcome;
    const pitch = clamp(cam.basePitch + cam.userPitch + Math.sin(t * 0.093) * 0.03 * welcome, 0.035, 1.08);
    const boostK = state.boostActive ? 1 : 0;
    const dist = Math.max(4.0, (cam.baseDist + cam.userDist) * aspectScale * (1 + 0.04 * welcome + 0.045 * boostK));
    const speedNorm = state.speedNorm;
    const lookZ = cam.targetZ - cam.lookAhead * (0.25 + 0.75 * speedNorm) - 0.3 * boostK;

    const sinB = Math.sin(state.yaw);
    const cosB = Math.cos(state.yaw);
    const groundY = state.y;
    const lookX = state.x + sinB * lookZ;
    const lookY = groundY + cam.targetY + 0.06 * welcome;
    const lookZWorld = state.z + cosB * lookZ;
    if (!cam.lookInit) {
      cam.look.set(lookX, lookY, lookZWorld);
      cam.lookInit = true;
    } else {
      const lk = 1 - Math.exp(-16 * dt);
      cam.look.x += (lookX - cam.look.x) * lk;
      cam.look.y += (lookY - cam.look.y) * lk;
      cam.look.z += (lookZWorld - cam.look.z) * lk;
    }

    const cosP = Math.cos(pitch);
    const localX = Math.sin(yaw) * cosP * dist;
    const localY = Math.sin(pitch) * dist + 0.25;
    const localZ = Math.cos(yaw) * cosP * dist;
    const offX = localX * cosB + localZ * sinB;
    const offZ = -localX * sinB + localZ * cosB;

    // pull the camera in if a tree canopy or building sits between it and the rider
    let allowed = dist;
    const dirLen = Math.hypot(offX, localY, offZ) || 1;
    const dirX = offX / dirLen;
    const dirY = localY / dirLen;
    const dirZ = offZ / dirLen;
    for (const chunk of world.chunks.values()) {
      const cols = chunk.userData.colliders;
      if (!cols) continue;
      for (let ci = 0; ci < cols.length; ci++) {
        const s = cols[ci];
        const ox = s.x - cam.look.x;
        const oy = s.y - cam.look.y;
        const oz = s.z - cam.look.z;
        const tca = ox * dirX + oy * dirY + oz * dirZ;
        if (tca < 0.5 || tca > allowed + s.r) continue;
        const d2 = ox * ox + oy * oy + oz * oz - tca * tca;
        const rr = s.r * s.r;
        if (d2 >= rr) continue;
        const t = tca - Math.sqrt(rr - d2);
        if (t > 0.8 && t < allowed) allowed = Math.max(2.9, t - 0.45);
      }
    }
    if (cam.safeDist > 50) cam.safeDist = allowed;
    else if (allowed < cam.safeDist) cam.safeDist = allowed;
    else cam.safeDist = damp(cam.safeDist, allowed, 2.2, dt);
    const scale = Math.min(1, cam.safeDist / dirLen);

    camera.position.set(
      cam.look.x + offX * scale,
      cam.look.y + localY * scale,
      cam.look.z + offZ * scale
    );
    // tiny boost rumble
    if (boostK) {
      camera.position.x += Math.sin(t * 31.0) * 0.016;
      camera.position.y += Math.cos(t * 27.0) * 0.02;
    }
    // while the welcome copy is on screen, slide the camera left so the bear sits right of the text
    const pan = 1.25 * welcome;
    const totalYaw = state.yaw + yaw;
    const rightX = Math.cos(totalYaw);
    const rightZ = -Math.sin(totalYaw);
    camera.position.x -= rightX * pan;
    camera.position.z -= rightZ * pan;
    camera.lookAt(cam.look.x - rightX * pan, cam.look.y, cam.look.z - rightZ * pan);

    const fovTarget = 42 + (narrow ? 6.0 : 0) + speedNorm * 1.6 + boostK * 3.4 + welcome * 1.5;
    cam.fov = damp(cam.fov, fovTarget, 3.2, dt);
    if (Math.abs(camera.fov - cam.fov) > 0.01) {
      camera.fov = cam.fov;
      camera.updateProjectionMatrix();
    }
    world.setProjection(stage.clientHeight || window.innerHeight, camera.fov * DEG2RAD, pixelRatio);
  }

  /* ================================================================ *
   *  Riding physics
   * ================================================================ */

  const keys = new Set();
  const touch = { left: false, right: false, pedal: false, brake: false, boost: false };
  const trackNow = {};

  function roadCrown(u) {
    const k = Math.min(1, Math.abs(u) / 2.95);
    return 0.082 - 0.028 * k * k;
  }

  function updateRiding(dt, t) {
    const left = keys.has('KeyA') || keys.has('ArrowLeft') || touch.left;
    const right = keys.has('KeyD') || keys.has('ArrowRight') || touch.right;
    const accelerateKey = keys.has('KeyW') || keys.has('ArrowUp') || touch.pedal;
    const brakeKey = keys.has('KeyS') || keys.has('ArrowDown') || touch.brake;
    const boostKey = keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.boost;

    state.accelerate = accelerateKey;
    state.brake = brakeKey;
    state.boostHeld = boostKey && !brakeKey;

    if (state.brake) {
      state.v = Math.max(0, state.v - 9.6 * dt);
    } else if (state.boostHeld) {
      state.v = Math.min(BOOST_MAX, state.v + 4.8 * dt);
    } else if (state.accelerate) {
      state.v = Math.min(PEDAL_MAX, state.v + 3.25 * dt);
    } else if (state.v < CRUISE) {
      state.v = Math.min(CRUISE, state.v + 1.75 * dt);
    } else if (state.v > CRUISE) {
      state.v = Math.max(CRUISE, state.v - 1.9 * dt);
    }
    state.v = clamp(state.v, 0, BOOST_MAX);
    state.speedNorm = clamp(state.v / BOOST_MAX, 0, 1);

    const steerInput = (right ? 1 : 0) - (left ? 1 : 0);
    state.steer = damp(state.steer, steerInput, 9.0, dt);
    const authority = clamp(state.v / 3.2, 0, 1) * (0.84 + 0.16 * clamp(state.v / 14, 0, 1));
    const targetUdot = state.steer * 3.15 * authority;
    state.udot = damp(state.udot, targetUdot, 7.2, dt);
    state.u += state.udot * dt;
    if (state.u > LANE_LIMIT) {
      state.u = LANE_LIMIT;
      if (state.udot > 0) state.udot = 0;
    } else if (state.u < -LANE_LIMIT) {
      state.u = -LANE_LIMIT;
      if (state.udot < 0) state.udot = 0;
    }
    state.s += state.v * dt;

    state.pedaling = !state.brake && state.v > 0.06 && (state.accelerate || state.boostHeld || state.v <= CRUISE + 0.1);
    const boostShouldBeActive = state.boostHeld && state.v > 3.0;
    if (boostShouldBeActive && !state.prevBoostActive) {
      audio.whoosh();
    }
    state.prevBoostActive = boostShouldBeActive;
    state.boostActive = boostShouldBeActive;

    // wheelie / nose dive
    let pitchTarget = 0;
    if (state.brake && state.v > 0.5) pitchTarget = -0.055;
    else if (state.boostActive) pitchTarget = 0.155 + Math.sin(t * 7.2) * 0.012;
    else if (state.accelerate && state.v > 6.4) pitchTarget = 0.06;
    state.pitch = damp(state.pitch, pitchTarget, 4.6, dt);

    // banking + balance sway
    const speedFactor = clamp(state.v / 3.0, 0, 1);
    const rollTarget =
      -clamp(state.udot / 3.15, -1, 1) * 0.235 * (0.55 + 0.45 * speedFactor) +
      (state.v < 0.35 ? Math.sin(t * 1.8) * 0.022 : Math.sin(t * 2.1 + state.s * 0.22) * 0.008);
    state.roll = damp(state.roll, rollTarget, 5.6, dt);

    // visual front wheel angle
    const steerTarget = -(state.steer * 0.33 + clamp(state.udot / 3.15, -1, 1) * 0.1) * (0.42 + 0.58 * clamp(state.v / 5, 0, 1));
    state.steerAngle = damp(state.steerAngle, steerTarget, 9.0, dt);

    sampleTrack(state.s, state.u, 0, trackNow);
    state.x = trackNow.x;
    state.z = trackNow.z;
    state.yaw = trackNow.yaw - Math.atan2(state.udot, Math.max(state.v, 1.4));
    state.bob =
      Math.sin(state.s * 2.0 + t * 2.9) * 0.004 * state.speedNorm +
      (state.boostActive ? Math.sin(t * 18.0) * 0.0075 : 0) +
      Math.sin(t * 1.5) * 0.0025;
    state.y = roadCrown(state.u) + 0.008 + state.bob + Math.abs(Math.sin(state.pitch)) * 1.06;

    // fill the shared player / rider structs
    playerInfo.s = state.s;
    playerInfo.u = state.u;
    playerInfo.x = state.x;
    playerInfo.z = state.z;
    playerInfo.yaw = state.yaw;
    playerInfo.speed = state.v;
    playerInfo.speedNorm = state.speedNorm;
    playerInfo.boost = state.boostActive;
    playerInfo.brake = state.brake;
    playerInfo.pedaling = state.pedaling;
    playerInfo.forwardX = -Math.sin(state.yaw);
    playerInfo.forwardZ = -Math.cos(state.yaw);

    riderState.x = state.x;
    riderState.y = state.y;
    riderState.z = state.z;
    riderState.yaw = state.yaw;
    riderState.pitch = state.pitch;
    riderState.roll = state.roll;
    riderState.speed = state.v;
    riderState.speedNorm = state.speedNorm;
    riderState.steerInput = state.steer;
    riderState.steerAngle = state.steerAngle;
    riderState.udot = state.udot;
    riderState.pedaling = state.pedaling;
    riderState.boost = state.boostActive;
    riderState.brake = state.brake;

    // combo timer
    if (state.combo > 0) {
      state.comboTimer -= dt;
      if (state.comboTimer <= 0) {
        state.combo = 0;
        comboEl.classList.remove('is-visible');
      }
    }
  }

  /* ================================================================ *
   *  Collection / rewards
   * ================================================================ */

  world.onCollect = (item) => {
    state.acornCount++;
    if (state.comboTimer > 0) state.combo = Math.min(9, state.combo + 1);
    else state.combo = 1;
    state.comboTimer = 3.2;
    state.lastChimeAt = state.elapsed;
    audio.chime(state.combo - 1 + (state.acornCount % 3));
    acornCountEl.textContent = String(state.acornCount);
    if (state.combo > 1) {
      comboNumEl.textContent = String(state.combo);
      comboEl.classList.add('is-visible');
    } else {
      comboEl.classList.remove('is-visible');
    }
    popElement(acornCountEl);
    popElement(comboEl);
    collectToastEl.textContent = state.combo > 1 ? `＋1 金橡果 · 连击 ×${state.combo}` : '＋1 金橡果';
    collectToastEl.classList.remove('is-visible');
    void collectToastEl.offsetWidth;
    collectToastEl.classList.add('is-visible');
    clearTimeout(world._toastTimer);
    world._toastTimer = setTimeout(() => collectToastEl.classList.remove('is-visible'), 1250);
    // tiny reward nudge
    if (!state.brake && state.v < BOOST_MAX - 0.1) {
      state.v = Math.min(BOOST_MAX, state.v + 0.22);
    }
  };

  /* ================================================================ *
   *  UI wiring
   * ================================================================ */

  function setMoodButtonState() {
    for (const btn of $$('.seg-btn[data-time]')) btn.classList.toggle('is-active', btn.dataset.time === state.timeKey);
    for (const btn of $$('.seg-btn[data-weather]')) btn.classList.toggle('is-active', btn.dataset.weather === state.weatherKey);
  }
  function setTime(key) {
    if (!ENV_PRESETS[key] || state.timeKey === key) return;
    state.timeKey = key;
    world.setMood(state.timeKey, state.weatherKey);
    setMoodButtonState();
  }
  function setWeather(key) {
    if (!WEATHER_PRESETS[key] || state.weatherKey === key) return;
    state.weatherKey = key;
    world.setMood(state.timeKey, state.weatherKey);
    setMoodButtonState();
  }

  function updateSoundUI() {
    const on = audio.started && !audio.muted;
    soundBtn.classList.toggle('is-off', !on);
    soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const use = soundBtn.querySelector('use');
    if (use) use.setAttribute('href', on ? '#ic-volume' : '#ic-volume-off');
    soundBtn.title = on ? '声音：开 (M)' : '开启声音 (M)';
  }

  function ringBell() {
    rider.ringBell();
    audio.bell();
    bellBtn.classList.remove('ringing');
    void bellBtn.offsetWidth;
    bellBtn.classList.add('ringing');
  }

  function toggleSound() {
    if (!audio.started) {
      audio.start();
    } else {
      audio.setMuted(!audio.muted);
    }
    updateSoundUI();
  }

  function startRide() {
    if (state.started) return;
    state.started = true;
    state.rideStartS = state.s;
    appEl.classList.add('is-started');
    welcomeEl.classList.add('is-hidden');
    welcomeEl.setAttribute('aria-hidden', 'true');
    audio.start();
    updateSoundUI();
  }

  /* ---- main loop ---- */

  let last = performance.now();
  let elapsed = 0;
  let loaded = false;
  let perfTime = 0;
  let perfFrames = 0;
  let uiAccum = 0;
  let lastSpeedShown = -1;
  let lastModeShown = '';
  let lastDistanceShown = -1;

  function resize() {
    const w = Math.max(1, stage.clientWidth || window.innerWidth);
    const h = Math.max(1, stage.clientHeight || window.innerHeight);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    world.setPixelRatio(pixelRatio);
    world.setProjection(h, camera.fov * DEG2RAD, pixelRatio);
    updateTouchUI();
  }

  function updateTouchUI() {
    const touchUI = coarsePointer || window.innerWidth < 760;
    appEl.classList.toggle('touch-ui', touchUI);
  }
  window.addEventListener('resize', resize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);

  /* ---- UI events ---- */
  for (const btn of $$('.seg-btn[data-time]')) {
    btn.addEventListener('click', () => {
      setTime(btn.dataset.time);
      btn.blur();
    });
  }
  for (const btn of $$('.seg-btn[data-weather]')) {
    btn.addEventListener('click', () => {
      setWeather(btn.dataset.weather);
      btn.blur();
    });
  }
  for (const btn of $$('.cam-btn[data-cam]')) {
    btn.addEventListener('click', () => {
      setCameraMode(Number(btn.dataset.cam));
      btn.blur();
    });
  }
  soundBtn.addEventListener('click', () => {
    toggleSound();
    soundBtn.blur();
  });
  bellBtn.addEventListener('click', () => {
    ringBell();
    bellBtn.blur();
  });
  if (postcardBtn) {
    postcardBtn.addEventListener('click', () => {
      savePostcard();
      postcardBtn.blur();
    });
  }
  startBtn.addEventListener('click', (e) => {
    startRide();
    startBtn.blur();
  });
  welcomeEl.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' || e.code === 'Space') {
      // let the button's own click fire when it is the target
      if (e.target === startBtn) return;
      e.preventDefault();
      startRide();
    }
  });

  function bindTouchButton(selector, onDown, onUp) {
    for (const el of $$(selector)) {
      const down = (e) => {
        e.preventDefault();
        try {
          el.setPointerCapture(e.pointerId);
        } catch (err) {
          /* ignore */
        }
        el.classList.add('is-pressed');
        onDown();
      };
      const up = (e) => {
        e.preventDefault();
        el.classList.remove('is-pressed');
        if (onUp) onUp();
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }
  bindTouchButton('.touch-btn[data-action="left"]', () => (touch.left = true), () => (touch.left = false));
  bindTouchButton('.touch-btn[data-action="right"]', () => (touch.right = true), () => (touch.right = false));
  bindTouchButton('.touch-btn[data-action="pedal"]', () => (touch.pedal = true), () => (touch.pedal = false));
  bindTouchButton('.touch-btn[data-action="brake"]', () => (touch.brake = true), () => (touch.brake = false));
  bindTouchButton('.touch-btn[data-action="boost"]', () => (touch.boost = true), () => (touch.boost = false));
  bindTouchButton('.touch-btn[data-action="bell"]', () => ringBell(), null);

  /* ---- keyboard ---- */
  const DRIVE_CODES = new Set([
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'ShiftLeft',
    'ShiftRight',
    'Space',
  ]);
  window.addEventListener(
    'keydown',
    (e) => {
      const code = e.code;
      if (!state.started) {
        if (code === 'Enter' || code === 'Space') {
          if (document.activeElement === startBtn && code === 'Space') return;
          e.preventDefault();
          startRide();
        }
        return;
      }
      if (DRIVE_CODES.has(code)) {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        keys.add(code);
        if (e.repeat) return;
        if (code === 'Space') ringBell();
        return;
      }
      if (e.repeat) return;
      if (code === 'KeyC') setCameraMode(state.camMode + 1);
      else if (code === 'KeyM') toggleSound();
      else if (code === 'Digit1') setTime('day');
      else if (code === 'Digit2') setTime('dusk');
      else if (code === 'Digit3') setTime('night');
      else if (code === 'KeyP' && postcardBtn) savePostcard();
    },
    { passive: false }
  );
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });
  window.addEventListener('blur', () => {
    keys.clear();
    touch.left = touch.right = touch.pedal = touch.brake = touch.boost = false;
    endDrag();
  });
  document.addEventListener('visibilitychange', () => {
    if (!audio.ctx) return;
    if (document.hidden) audio.ctx.suspend().catch(() => {});
    else if (state.started) audio.ctx.resume().catch(() => {});
  });

  /* ================================================================ *
   *  Postcard export
   * ================================================================ */

  function roundRectPath(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function drawSpacedText(g, text, x, y, spacing) {
    let cx = x;
    for (const ch of text) {
      g.fillText(ch, cx, y);
      cx += g.measureText(ch).width + spacing;
    }
    return cx;
  }

  function savePostcard() {
    try {
      // Render synchronously so the WebGL framebuffer is fresh for drawImage.
      composer.render(0.016);
      const src = renderer.domElement;
      const W = 1500;
      const H = 1000;
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const g = c.getContext('2d');

      // paper
      const paper = g.createLinearGradient(0, 0, W, H);
      paper.addColorStop(0, '#fbf2e2');
      paper.addColorStop(1, '#f1e1c9');
      g.fillStyle = paper;
      g.fillRect(0, 0, W, H);
      // faint frame lines
      g.strokeStyle = 'rgba(31, 61, 49, 0.14)';
      g.lineWidth = 1;
      roundRectPath(g, 20, 20, W - 40, H - 40, 24);
      g.stroke();

      // photo
      const pad = 36;
      const pw = W - pad * 2;
      const ph = 672;
      const dstAspect = pw / ph;
      const srcAspect = src.width / src.height;
      let sx = 0;
      let sy = 0;
      let sw = src.width;
      let sh = src.height;
      if (srcAspect > dstAspect) {
        sw = src.height * dstAspect;
        sx = (src.width - sw) / 2;
      } else {
        sh = src.width / dstAspect;
        sy = (src.height - sh) / 2;
      }
      g.save();
      roundRectPath(g, pad, pad, pw, ph, 16);
      g.clip();
      g.drawImage(src, sx, sy, sw, sh, pad, pad, pw, ph);
      g.restore();
      g.strokeStyle = 'rgba(255, 255, 255, 0.7)';
      g.lineWidth = 2;
      roundRectPath(g, pad, pad, pw, ph, 16);
      g.stroke();

      // typography
      const ink = '#1c3a30';
      const soft = '#64766b';
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      g.fillStyle = ink;
      g.font = '700 70px "STKaiti","KaiTi","Kaiti SC","Songti SC","SimSun",serif';
      g.fillText('追风小熊', 62, 806);
      g.strokeStyle = '#e8664c';
      g.lineWidth = 5;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(64, 828);
      g.quadraticCurveTo(160, 814, 258, 824);
      g.stroke();
      g.fillStyle = '#c6892f';
      g.font = 'italic 600 21px "Palatino Linotype","Book Antiqua","Palatino","Georgia",serif';
      drawSpacedText(g, 'BEAR & BREEZE', 64, 868, 4.2);
      g.fillStyle = soft;
      g.font = '400 19px "Bahnschrift","Avenir Next","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';
      g.fillText('把傍晚的风、车铃和一路的金橡果，寄给你。', 64, 908);
      g.fillStyle = 'rgba(100, 118, 107, 0.8)';
      g.font = '500 12px "Bahnschrift","Avenir Next","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';
      drawSpacedText(g, 'A THREE.JS STORYBOOK RIDE', 64, 944, 2.6);

      // right-side facts
      g.textAlign = 'right';
      g.fillStyle = ink;
      g.font = '600 24px "Bahnschrift","Avenir Next","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';
      g.fillText(`金橡果 × ${state.acornCount}`, W - 64, 792);
      g.fillStyle = soft;
      g.font = '400 19px "Bahnschrift","Avenir Next","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';
      g.fillText(world.getMoodLabel(), W - 64, 826);
      const now = new Date();
      const dateStr = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
      g.fillText(dateStr, W - 64, 856);
      // coral seal
      g.fillStyle = '#e8664c';
      g.beginPath();
      g.arc(W - 100, 924, 36, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#fff4e2';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 38px "STKaiti","KaiTi","Kaiti SC","Songti SC",serif';
      g.fillText('熊', W - 100, 928);
      g.textBaseline = 'alphabetic';

      const filename = `bear-and-breeze-${dateStr.replaceAll('.', '')}.png`;
      c.toBlob(
        (blob) => {
          if (!blob) {
            showToast('明信片生成失败了，请再试一次');
            return;
          }
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
          showToast('明信片已保存，去下载文件夹看看吧');
        },
        'image/png'
      );
    } catch (err) {
      console.warn(err);
      showToast('明信片生成失败了，请再试一次');
    }
  }

  /* ================================================================ *
   *  UI update
   * ================================================================ */

  function updateUI(dt, t) {
    const mode = state.boostActive ? 'boost' : state.brake && state.v > 0.2 ? 'brake' : state.brake && state.v <= 0.2 ? 'idle' : state.accelerate ? 'fast' : state.v > CRUISE + 0.35 ? 'coast' : state.v < 0.25 ? 'idle' : 'cruise';
    if (mode !== lastModeShown) {
      lastModeShown = mode;
      const labels = {
        boost: '冲刺中',
        brake: '刹车中',
        fast: '加速中',
        coast: '滑行中',
        idle: '停靠中',
        cruise: '自在巡航',
      };
      modeTextEl.textContent = labels[mode];
      speedCard.dataset.mode = mode;
    }
    const kmh = Math.round(state.v * 3.6);
    if (kmh !== lastSpeedShown) {
      lastSpeedShown = kmh;
      speedNumEl.textContent = String(kmh);
    }
    const progress = clamp(state.v / BOOST_MAX, 0, 1);
    if (speedRingEl) speedRingEl.style.strokeDashoffset = String(gaugeCircumference * (1 - progress));

    uiAccum += dt;
    if (uiAccum > 0.12) {
      uiAccum = 0;
      const meters = Math.max(0, state.s - state.rideStartS);
      const km = meters / 1000;
      const shown = Math.floor(km * 100);
      if (shown !== lastDistanceShown) {
        lastDistanceShown = shown;
        distanceEl.textContent = `${(shown / 100).toFixed(2)} km`;
      }
    }
  }

  /* ================================================================ *
   *  Resize
   * ================================================================ */
  resize();
  setMoodButtonState();
  updateSoundUI();
  if (AUTOSTART) {
    state.started = true;
    appEl.classList.add('is-started');
    welcomeEl.classList.add('is-hidden');
    welcomeEl.setAttribute('aria-hidden', 'true');
    cam.welcomeMix = 0;
    updateSoundUI();
  }
  setCameraMode(INITIAL_CAM);
  // allow tests & the curious to peek inside
  window.__BEAR__ = {
    state,
    world,
    rider,
    audio,
    camera,
    renderer,
    composer,
    cam,
    startRide,
    setTime,
    setWeather,
    setCameraMode,
    ringBell,
    savePostcard,
    advance(seconds) {
      let remaining = Math.min(Math.max(0, seconds), 40);
      const step = 1 / 60;
      while (remaining > 1e-4) {
        const dt = Math.min(step, remaining);
        elapsed += dt;
        state.elapsed = elapsed;
        updateRiding(dt, elapsed);
        world.collecting = state.started;
        world.update(dt, elapsed, playerInfo, camera);
        rider.setNight(world.getNightFactor());
        rider.update(dt, elapsed, riderState);
        updateCamera(dt, elapsed);
        updateUI(dt, elapsed);
        remaining -= dt;
      }
    },
    renderOnce() {
      const env = world.env;
      renderer.toneMappingExposure = env.exposure;
      bloomPass.strength = env.bloomStrength;
      bloomPass.radius = env.bloomRadius;
      bloomPass.threshold = env.bloomThreshold;
      gradePass.uniforms.uTime.value = elapsed;
      composer.render(0.016);
    },
  };

  /* ================================================================ *
   *  Frame loop
   * ================================================================ */

  function frame(now) {
    requestAnimationFrame(frame);
    const rawDt = (now - last) / 1000;
    last = now;
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0.001, 0.05);
    elapsed += dt;
    state.elapsed = elapsed;

    updateRiding(dt, elapsed);
    world.collecting = state.started;
    world.update(dt, elapsed, playerInfo, camera);
    rider.setNight(world.getNightFactor());
    rider.update(dt, elapsed, riderState);
    updateCamera(dt, elapsed);
    audio.update(dt, {
      speedNorm: state.speedNorm,
      speed: state.v,
      pedaling: state.pedaling,
      boost: state.boostActive,
      rain: state.weatherKey === 'rain' && world.env.rainOpacity > 0.45,
      daylight: state.timeKey === 'day' ? 1 : state.timeKey === 'dusk' ? 0.5 : 0,
      night: world.getNightFactor() > 0.75,
    });
    updateUI(dt, elapsed);

    // post-processing parameters follow the live environment
    const env = world.env;
    renderer.toneMappingExposure = env.exposure;
    bloomPass.strength = env.bloomStrength;
    bloomPass.radius = env.bloomRadius;
    bloomPass.threshold = env.bloomThreshold;
    gradePass.uniforms.uTime.value = elapsed;
    gradePass.uniforms.uVignette.value = 0.34 + world.getNightFactor() * 0.06;
    composer.render(dt);

    if (!loaded) {
      loaded = true;
      requestAnimationFrame(() => {
        setTimeout(() => {
          loadingEl.classList.add('is-hidden');
          loadingEl.setAttribute('aria-hidden', 'true');
        }, 360);
      });
    }

    // adaptive resolution — quietly protect the frame rate on slower GPUs
    if (!FIXED_QUALITY) {
      perfTime += dt;
      perfFrames++;
      if (perfTime > 3.2) {
        const fps = perfFrames / perfTime;
        if (fps < 38 && pixelRatio > 0.8) {
          pixelRatio = Math.max(0.8, pixelRatio - 0.25);
          resize();
        }
        perfTime = 0;
        perfFrames = 0;
      }
    }
  }

  requestAnimationFrame(frame);
}

init().catch((err) => {
  console.error(err);
  showFatal('加载时遇到了一点问题，请刷新页面重试。');
});
