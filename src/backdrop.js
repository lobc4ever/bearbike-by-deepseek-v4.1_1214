import * as THREE from 'three';
import {
  addPart,
  addRBox,
  addSpherePart,
  addTube,
  clamp,
  makeCanvasTexture,
  mergeParts,
  mulberry32,
  randomRange,
  seedFrom,
  setGeometryColor,
  TAU,
} from './utils.js';

/* ------------------------------------------------------------------ *
 *  Environment reflection map (equirectangular canvas -> PMREM)
 * ------------------------------------------------------------------ */

export function createEnvironmentMap(renderer, env) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const css = (c) => c.getStyle();
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, css(env.skyTop));
  grad.addColorStop(0.42, css(env.skyHorizon));
  grad.addColorStop(0.52, css(env.skyBottom));
  grad.addColorStop(1, css(env.fogColor));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // sun / moon blob
  const dir = env.sunDir;
  const u = 0.5 + Math.atan2(dir.x, -dir.z) / TAU;
  const v = 0.5 - Math.asin(clamp(dir.y, -1, 1)) / Math.PI;
  const sx = u * 512;
  const sy = v * 256;
  for (const ox of [-512, 0, 512]) {
    const g = ctx.createRadialGradient(sx + ox, sy, 0, sx + ox, sy, 96);
    g.addColorStop(0, 'rgba(255,248,232,0.98)');
    g.addColorStop(0.1, css(env.sunColor));
    g.addColorStop(0.4, 'rgba(255,220,170,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx + ox - 100, sy - 100, 200, 200);
  }
  // warm ground bounce
  const g2 = ctx.createLinearGradient(0, 130, 0, 256);
  g2.addColorStop(0, 'rgba(0,0,0,0)');
  g2.addColorStop(1, css(env.groundFar));
  ctx.fillStyle = g2;
  ctx.fillRect(0, 128, 512, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromEquirectangular(tex);
  tex.dispose();
  pmrem.dispose();
  return rt;
}

/* ------------------------------------------------------------------ *
 *  Backdrop: sky dome, stars, mountains, clouds, balloons, birds,
 *  floating far ground disc. Everything here follows the camera so it
 *  feels infinitely far away.
 * ------------------------------------------------------------------ */

export class Backdrop {
  constructor(scene, textures) {
    this.scene = scene;
    this.textures = textures;
    this.root = new THREE.Group();
    this.root.name = 'Backdrop';
    scene.add(this.root);
    this.skyRoot = new THREE.Group();
    this.skyRoot.name = 'Sky';
    scene.add(this.skyRoot);

    this._buildMaterials();
    this._buildSky();
    this._buildStars();
    this._buildMountains();
    this._buildClouds();
    this._buildGround();
    this._buildBalloons();
    this._buildBirds();
  }

  _basic(color = 0xffffff, opts = {}) {
    return new THREE.MeshBasicMaterial({ color, fog: false, ...opts });
  }

  _buildMaterials() {
    this.matFar = this._basic(0xffffff, { vertexColors: true, transparent: true });
    this.matMid = this._basic(0xffffff, { vertexColors: true, transparent: true });
    this.matNear = this._basic(0xffffff, { vertexColors: true, transparent: true });
    this.matSnowFar = this._basic(0xffffff, { vertexColors: true, transparent: true });
    this.matSnowMid = this._basic(0xffffff, { vertexColors: true, transparent: true });
    this.cloudLightMat = this._basic(0xffffff, { transparent: true, opacity: 0.92, depthWrite: false });
    this.cloudDarkMat = this._basic(0xffffff, { transparent: true, opacity: 0.9, depthWrite: false });
    this.groundMat = new THREE.MeshBasicMaterial({ color: 0x6f8c56 });
    this.birdMat = this._basic(0x3d4354, { side: THREE.DoubleSide });
    this.balloonTextures = [
      this._makeBalloonTexture(['#e4604a', '#f4e3c5', '#1f8580', '#f1c35b', '#f4e3c5', '#d85547']),
      this._makeBalloonTexture(['#1f8580', '#f1c35b', '#f4e3c5', '#e4604a', '#2b9a8f', '#f4e3c5']),
    ];
    this.balloonMats = this.balloonTextures.map((map) =>
      this._basic(0xffffff, { map, side: THREE.DoubleSide })
    );
    this.balloonBasketMat = new THREE.MeshStandardMaterial({ color: 0x9a6a3e, roughness: 0.9, fog: false });
    this.balloonRopeMat = new THREE.LineBasicMaterial({ color: 0x5a4433, transparent: true, opacity: 0.8, fog: false });
  }

  _makeBalloonTexture(colors) {
    return makeCanvasTexture(
      256,
      256,
      (ctx, w, h) => {
        const n = colors.length;
        const sw = w / n;
        for (let i = 0; i < n; i++) {
          ctx.fillStyle = colors[i];
          ctx.fillRect(i * sw, 0, sw + 1, h);
          ctx.fillStyle = 'rgba(0,0,0,0.10)';
          ctx.fillRect(i * sw, 0, 2, h);
          ctx.fillStyle = 'rgba(255,255,255,0.10)';
          ctx.fillRect(i * sw + sw * 0.35, 0, sw * 0.2, h);
        }
        // cream diamond band
        ctx.fillStyle = 'rgba(247,228,194,0.92)';
        ctx.fillRect(0, h * 0.5, w, h * 0.075);
        ctx.fillStyle = 'rgba(100,42,30,0.25)';
        ctx.fillRect(0, h * 0.575, w, 3);
        ctx.fillStyle = 'rgba(90,40,25,0.35)';
        ctx.fillRect(0, h * 0.035, w, 5);
      },
      { srgb: true, wrap: false, anisotropy: 4 }
    );
  }

  /* ------------------------------------------------ sky dome */

  _buildSky() {
    this.skyUniforms = {
      uTop: { value: new THREE.Color('#2f7fd4') },
      uHorizon: { value: new THREE.Color('#ffe3bd') },
      uBottom: { value: new THREE.Color('#f2c7a1') },
      uSunDir: { value: new THREE.Vector3(-0.48, 0.62, -0.62).normalize() },
      uSunColor: { value: new THREE.Color('#fff0cf') },
      uSunDisc: { value: 1.0 },
      uSunGlow: { value: 0.55 },
      uSunSize: { value: 1.0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uBottom;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunDisc;
        uniform float uSunGlow;
        uniform float uSunSize;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.56));
          col = mix(uBottom, col, smoothstep(-0.13, 0.025, h));
          float sd = max(dot(d, uSunDir), 0.0);
          float sz = 0.05 * uSunSize;
          float disc = smoothstep(cos(sz * 1.12), cos(sz * 0.7), sd);
          float halo = pow(sd, 38.0) * 0.34 + pow(sd, 260.0) * 0.85;
          col += uSunColor * (disc * 2.3 + halo) * uSunDisc;
          float band = exp(-abs(h) * 10.0) * pow(sd, 2.5) * 0.3;
          col += uSunColor * band * uSunGlow;
          // faint high wispy bands for painterly depth
          float wisp = sin(d.x * 11.0 + d.z * 7.0) * sin(d.z * 13.0 - d.x * 5.0);
          wisp = smoothstep(0.3, 0.9, wisp) * smoothstep(0.08, 0.4, h) * 0.035;
          col += uHorizon * wisp;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(720, 40, 24), mat);
    dome.renderOrder = -100;
    dome.frustumCulled = false;
    this.skyDome = dome;
    this.skyRoot.add(dome);
  }

  _buildStars() {
    const count = 640;
    const rng = mulberry32(424242);
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const u = rng();
      const v = rng() * 0.94 + 0.04;
      const theta = u * TAU;
      const phi = Math.acos(1 - v); // upper hemisphere biased
      const r = 660;
      positions[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      positions[i * 3 + 1] = Math.cos(phi) * r;
      positions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
      phases[i] = rng();
      sizes[i] = 1.2 + Math.pow(rng(), 3) * 4.2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    this.starUniforms = {
      uOpacity: { value: 0 },
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.starUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      vertexShader: /* glsl */ `
        attribute float aPhase;
        attribute float aSize;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vTw;
        void main() {
          vTw = 0.55 + 0.45 * sin(uTime * (1.2 + aPhase * 1.9) + aPhase * 31.0);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uPixelRatio * (0.75 + 0.45 * vTw);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying float vTw;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float d = length(p);
          float a = smoothstep(0.5, 0.06, d);
          float tw = 0.65 + 0.35 * vTw;
          gl_FragColor = vec4(vec3(1.55, 1.48, 1.3) * tw, a * uOpacity * tw);
        }
      `,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = -90;
    this.starPoints = points;
    this.skyRoot.add(points);
  }

  /* ------------------------------------------------ mountains */

  _buildMountains() {
    this.mountainLayers = [];
    const specs = [
      {
        name: 'far',
        seed: 11,
        count: 30,
        radius: 430,
        spread: 42,
        baseR: 82,
        hMin: 58,
        hMax: 108,
        segMin: 6,
        segMax: 8,
        yBase: -18,
        snow: this.matSnowFar,
        snowProb: 0.85,
        mat: this.matFar,
      },
      {
        name: 'mid',
        seed: 23,
        count: 28,
        radius: 318,
        spread: 34,
        baseR: 58,
        hMin: 38,
        hMax: 76,
        segMin: 5,
        segMax: 7,
        yBase: -12,
        snow: this.matSnowMid,
        snowProb: 0.65,
        mat: this.matMid,
      },
      {
        name: 'near',
        seed: 37,
        count: 34,
        radius: 226,
        spread: 26,
        baseR: 34,
        hMin: 13,
        hMax: 31,
        segMin: 5,
        segMax: 6,
        yBase: -8,
        snow: null,
        snowProb: 0,
        mat: this.matNear,
      },
    ];
    for (const spec of specs) {
      const rng = mulberry32(seedFrom(spec.seed, 991));
      const rockParts = [];
      const snowParts = [];
      for (let i = 0; i < spec.count; i++) {
        const a = (i / spec.count) * TAU + (rng() - 0.5) * 0.24;
        const rr = spec.radius + (rng() - 0.5) * spec.spread;
        const R = spec.baseR * (0.68 + rng() * 0.65);
        const h = spec.hMin + rng() * (spec.hMax - spec.hMin);
        const seg = spec.segMin + Math.floor(rng() * (spec.segMax - spec.segMin + 1));
        const geo = new THREE.ConeGeometry(R, h, seg, 1, false);
        geo.rotateY(rng() * TAU);
        const cx = Math.cos(a) * rr;
        const cz = Math.sin(a) * rr;
        geo.translate(cx, spec.yBase + h * 0.5, cz);
        // RGBA vertex colours: vertical gradient + alpha fade at the base
        const pos = geo.attributes.position;
        const colors = new Float32Array(pos.count * 4);
        const tint = 0.86 + rng() * 0.2;
        for (let vi = 0; vi < pos.count; vi++) {
          const t = clamp((pos.getY(vi) - spec.yBase) / h, 0, 1);
          const shade = tint * (0.8 + 0.34 * t);
          colors[vi * 4] = shade * (0.96 + rng() * 0.05);
          colors[vi * 4 + 1] = shade;
          colors[vi * 4 + 2] = shade;
          const alpha = clamp((t - 0.03) / 0.34, 0, 1);
          colors[vi * 4 + 3] = alpha * 0.97;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
        rockParts.push(geo);

        if (spec.snow && rng() < spec.snowProb) {
          const hs = h * (0.25 + rng() * 0.1);
          const Rs = R * (hs / h) * 1.1;
          const snowGeo = new THREE.ConeGeometry(Rs, hs, seg, 1, false);
          snowGeo.rotateY(rng() * TAU);
          const apex = spec.yBase + h;
          snowGeo.translate(cx, apex - hs * 0.56, cz);
          // alpha fade at snow line
          const sp = snowGeo.attributes.position;
          const sc = new Float32Array(sp.count * 4);
          for (let vi = 0; vi < sp.count; vi++) {
            const t = clamp((sp.getY(vi) - (apex - hs)) / hs, 0, 1);
            const shade = 0.88 + 0.16 * t;
            sc[vi * 4] = shade;
            sc[vi * 4 + 1] = shade;
            sc[vi * 4 + 2] = shade;
            sc[vi * 4 + 3] = clamp((t - 0.04) / 0.3, 0, 1);
          }
          snowGeo.setAttribute('color', new THREE.BufferAttribute(sc, 4));
          snowParts.push(snowGeo);
        }
      }
      const rockGeo = mergePartsRGBA(rockParts);
      const rock = new THREE.Mesh(rockGeo, spec.mat);
      rock.renderOrder = -50 + this.mountainLayers.length;
      rock.frustumCulled = false;
      this.root.add(rock);
      let snow = null;
      if (snowParts.length) {
        const snowGeo = mergePartsRGBA(snowParts);
        snow = new THREE.Mesh(snowGeo, spec.snow);
        snow.renderOrder = rock.renderOrder + 0.1;
        snow.frustumCulled = false;
        this.root.add(snow);
      }
      this.mountainLayers.push({ spec, rock, snow });
    }
  }

  /* ------------------------------------------------ clouds */

  _buildClouds() {
    this.cloudGroup = new THREE.Group();
    this.root.add(this.cloudGroup);
    const rng = mulberry32(778899);
    const lightParts = [];
    const darkParts = [];
    const blob = new THREE.IcosahedronGeometry(1, 2);
    const cloudCount = 10;
    for (let i = 0; i < cloudCount; i++) {
      const a = (i / cloudCount) * TAU + (rng() - 0.5) * 0.45;
      const radius = 255 + rng() * 190;
      const y = 46 + rng() * 58;
      const cx = Math.cos(a) * radius;
      const cz = Math.sin(a) * radius;
      const size = 18 + rng() * 21;
      const n = 4 + Math.floor(rng() * 3);
      for (let k = 0; k < n; k++) {
        const ox = (k - (n - 1) / 2) * (size * 0.7) + (rng() - 0.5) * size * 0.5;
        const oy = (rng() - 0.5) * size * 0.22 + (k === Math.floor(n / 2) ? size * 0.13 : 0);
        const oz = (rng() - 0.5) * size * 0.5;
        const sc = size * (0.55 + rng() * 0.42);
        addSpherePart(lightParts, 1, [cx + ox, y + oy, cz + oz], [sc, sc * 0.42, sc * 0.72], 14, 10);
      }
      for (let k = 0; k < 3; k++) {
        const ox = (rng() - 0.5) * size * 1.8;
        const oz = (rng() - 0.5) * size * 0.7;
        const sc = size * (0.42 + rng() * 0.3);
        addSpherePart(darkParts, 1, [cx + ox, y - size * 0.14 + (rng() - 0.5) * 4, cz + oz + size * 0.08], [sc, sc * 0.32, sc * 0.62], 12, 8);
      }
    }
    blob.dispose();
    const light = new THREE.Mesh(mergeParts(lightParts), this.cloudLightMat);
    light.frustumCulled = false;
    light.renderOrder = -40;
    const dark = new THREE.Mesh(mergeParts(darkParts), this.cloudDarkMat);
    dark.frustumCulled = false;
    dark.renderOrder = -39;
    this.cloudGroup.add(light, dark);
  }

  /* ------------------------------------------------ far ground disc */

  _buildGround() {
    const geo = new THREE.CircleGeometry(700, 64);
    geo.rotateX(-Math.PI / 2);
    this.ground = new THREE.Mesh(geo, this.groundMat);
    this.ground.position.y = -0.55;
    this.ground.frustumCulled = false;
    this.root.add(this.ground);
  }

  /* ------------------------------------------------ hot-air balloons */

  _buildBalloons() {
    this.balloons = [];
    const profile = [
      [0.26, 0],
      [0.46, 0.18],
      [0.8, 0.55],
      [1.14, 1.15],
      [1.34, 1.95],
      [1.34, 2.7],
      [1.15, 3.3],
      [0.78, 3.78],
      [0.35, 4.02],
      [0.01, 4.08],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const envGeo = new THREE.LatheGeometry(profile, 28);
    const configs = [
      { tex: 0, pos: [12, 12.5, -62], scale: 1.18, phase: 0.4, tilt: 0.08 },
      { tex: 1, pos: [-32, 15.5, -94], scale: 1.0, phase: 2.1, tilt: -0.1 },
      { tex: 0, pos: [46, 21, -142], scale: 0.85, phase: 3.6, tilt: 0.05 },
      { tex: 1, pos: [-86, 17, -48], scale: 0.8, phase: 5.0, tilt: -0.06 },
    ];
    for (const cfg of configs) {
      const group = new THREE.Group();
      const env = new THREE.Mesh(envGeo, this.balloonMats[cfg.tex]);
      env.position.y = 1.15;
      env.frustumCulled = false;
      group.add(env);
      // basket
      const basket = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.4, 0.52), this.balloonBasketMat);
      basket.position.y = 0.05;
      group.add(basket);
      const rim = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.08, 0.6), this.balloonBasketMat);
      rim.position.y = 0.27;
      group.add(rim);
      // ropes
      const pts = [];
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        pts.push(sx * 0.24, 0.25, sz * 0.24);
        pts.push(sx * 0.2, 1.12, sz * 0.2);
      }
      const ropeGeo = new THREE.BufferGeometry();
      ropeGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const ropes = new THREE.LineSegments(ropeGeo, this.balloonRopeMat);
      group.add(ropes);
      group.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
      group.scale.setScalar(cfg.scale);
      group.rotation.y = cfg.phase;
      group.rotation.z = cfg.tilt;
      group.frustumCulled = false;
      this.root.add(group);
      this.balloons.push({ group, baseY: cfg.pos[1], baseX: cfg.pos[0], phase: cfg.phase, tilt: cfg.tilt });
    }
  }

  /* ------------------------------------------------ birds */

  _buildBirds() {
    this.birds = [];
    const rightWing = new THREE.BufferGeometry();
    rightWing.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0, 0.16, 0, 0, -0.16, 0.72, 0.06, -0.02, 0, 0, -0.16, 0.72, 0.06, -0.02, 0.34, 0.02, -0.08], 3)
    );
    rightWing.computeVertexNormals();
    const leftWing = rightWing.clone();
    leftWing.scale(-1, 1, 1);
    // faces flip with negative scale; material is double sided.
    const bodyGeo = new THREE.SphereGeometry(0.11, 7, 5);
    bodyGeo.scale(0.65, 0.55, 1.5);
    const rng = mulberry32(5577);
    for (let i = 0; i < 6; i++) {
      const group = new THREE.Group();
      const wingL = new THREE.Mesh(leftWing, this.birdMat);
      const wingR = new THREE.Mesh(rightWing, this.birdMat);
      const body = new THREE.Mesh(bodyGeo, this.birdMat);
      group.add(wingL, wingR, body);
      const scale = 1.3 + rng() * 0.9;
      group.scale.setScalar(scale);
      const orbit = {
        cx: (rng() - 0.5) * 90 + (i % 2 === 0 ? -22 : 26),
        cy: 28 + rng() * 18,
        cz: -55 - rng() * 55,
        radius: 8 + rng() * 12,
        speed: (0.18 + rng() * 0.12) * (rng() > 0.5 ? 1 : -1),
        phase: rng() * TAU,
        flap: 4.2 + rng() * 2.4,
      };
      this.birds.push({ group, wingL, wingR, orbit });
      this.root.add(group);
    }
  }

  /* ------------------------------------------------ apply mood */

  applyEnv(env) {
    const u = this.skyUniforms;
    u.uTop.value.copy(env.skyTop);
    u.uHorizon.value.copy(env.skyHorizon);
    u.uBottom.value.copy(env.skyBottom);
    u.uSunDir.value.copy(env.sunDir);
    u.uSunColor.value.copy(env.sunColor);
    u.uSunDisc.value = env.sunDisc;
    u.uSunGlow.value = env.sunGlow;
    u.uSunSize.value = env.sunSize;

    this.starUniforms.uOpacity.value = env.starOpacity;
    this.starPoints.visible = env.starOpacity > 0.015;

    for (const layer of this.mountainLayers) {
      if (layer.spec.name === 'far') layer.rock.material.color.copy(env.mountainFar);
      else if (layer.spec.name === 'mid') layer.rock.material.color.copy(env.mountainMid);
      else layer.rock.material.color.copy(env.mountainNear);
    }
    this.matSnowFar.color.copy(env.snowColor).lerp(env.mountainFar, 0.15);
    this.matSnowMid.color.copy(env.snowColor).lerp(env.mountainMid, 0.18);

    this.cloudLightMat.color.copy(env.cloudColor);
    this.cloudDarkMat.color.copy(env.cloudShade);
    this.groundMat.color.copy(env.groundFar);

    // balloons dim slightly at night
    const nightK = clamp((env.lantern - 0.15) / 1.9, 0, 1);
    for (const mat of this.balloonMats) {
      mat.color.setRGB(1 - nightK * 0.5, 1 - nightK * 0.42, 1 - nightK * 0.2);
    }
    this.balloonBasketMat.color.setRGB(0.6 - nightK * 0.3, 0.41 - nightK * 0.2, 0.24 - nightK * 0.1);
    this.birdMat.color.copy(env.cloudShade).lerp(env.mountainNear, 0.55);
  }

  update(dt, t, camera, env, pixelRatio) {
    this.skyRoot.position.copy(camera.position);
    this.root.position.set(camera.position.x, 0, camera.position.z);
    this.skyUniforms.uSunDir.value.copy(env.sunDir);
    this.starUniforms.uTime.value = t;
    this.starUniforms.uPixelRatio.value = pixelRatio;
    this.starPoints.rotation.y = t * 0.002;

    this.cloudGroup.rotation.y += dt * 0.0035;
    for (const b of this.balloons) {
      b.group.position.y = b.baseY + Math.sin(t * 0.24 + b.phase) * 1.3;
      b.group.position.x = b.baseX + Math.sin(t * 0.11 + b.phase) * 2.2;
      b.group.rotation.y += dt * 0.035;
      b.group.rotation.z = b.tilt + Math.sin(t * 0.4 + b.phase) * 0.025;
    }
    for (const bird of this.birds) {
      const o = bird.orbit;
      const a = o.phase + t * o.speed;
      bird.group.position.set(o.cx + Math.cos(a) * o.radius, o.cy + Math.sin(t * 0.5 + o.phase) * 1.3, o.cz + Math.sin(a) * o.radius);
      bird.group.rotation.y = -a + (o.speed > 0 ? 0 : Math.PI);
      bird.group.rotation.z = o.speed > 0 ? -0.18 : 0.18;
      const flap = Math.sin(t * o.flap + o.phase) * 0.62;
      bird.wingL.rotation.z = -flap;
      bird.wingR.rotation.z = flap;
    }
  }
}

/** merge geometries that already carry RGBA vertex colours (keeps the 4 channels) */
function mergePartsRGBA(parts) {
  // BufferGeometryUtils.mergeGeometries handles RGBA color attributes as-is.
  return mergeParts(parts);
}
