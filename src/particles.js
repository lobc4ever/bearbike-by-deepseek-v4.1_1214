import * as THREE from 'three';
import { clamp, mulberry32, TAU } from './utils.js';

/* ================================================================== *
 *  PointPool — a CPU-simulated, pooled point-sprite system used for
 *  dust puffs, collectible sparkles and boost embers.
 * ================================================================== */

const vertexShader = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  uniform float uPixelRatio;
  uniform float uScale;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(aSize * uScale * uPixelRatio / max(0.6, -mv.z), 0.0, 180.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uShape;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    float a = smoothstep(0.5, 0.02, d);
    if (uShape > 0.5) {
      // four-point sparkle
      float sx = max(0.0, 1.0 - abs(p.x) * 13.0) * max(0.0, 1.0 - abs(p.y) * 2.05);
      float sy = max(0.0, 1.0 - abs(p.y) * 13.0) * max(0.0, 1.0 - abs(p.x) * 2.05);
      float star = max(sx, sy);
      a = max(a * 0.65, star);
      a += 0.25 * smoothstep(0.18, 0.0, d);
    }
    if (a * vAlpha < 0.004) discard;
    gl_FragColor = vec4(vColor, a * vAlpha);
  }
`;

export class PointPool {
  constructor(scene, max, { additive = true, sparkle = false } = {}) {
    this.max = max;
    this.cursor = 0;
    this.positions = new Float32Array(max * 3);
    this.velocities = new Float32Array(max * 3);
    this.colors = new Float32Array(max * 3);
    this.sizes = new Float32Array(max);
    this.alphas = new Float32Array(max);
    this.baseSizes = new Float32Array(max);
    this.endSizes = new Float32Array(max);
    this.baseAlphas = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.gravity = new Float32Array(max);
    this.drag = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.uniforms = {
      uPixelRatio: { value: 1 },
      uScale: { value: 900 },
      uShape: { value: sparkle ? 1 : 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    scene.add(this.points);
  }

  emit(position, velocity, color, opts = {}) {
    const { size = 0.2, endSize = 0, life = 0.8, gravity = 0, drag = 1.2, alpha = 1 } = opts;
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.positions[i3] = position.x;
    this.positions[i3 + 1] = position.y;
    this.positions[i3 + 2] = position.z;
    this.velocities[i3] = velocity.x;
    this.velocities[i3 + 1] = velocity.y;
    this.velocities[i3 + 2] = velocity.z;
    this.colors[i3] = color.r;
    this.colors[i3 + 1] = color.g;
    this.colors[i3 + 2] = color.b;
    this.baseSizes[i] = size;
    this.endSizes[i] = endSize;
    this.sizes[i] = size;
    this.baseAlphas[i] = alpha;
    this.alphas[i] = alpha;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.gravity[i] = gravity;
    this.drag[i] = drag;
  }

  update(dt) {
    const { positions, velocities, life, maxLife, sizes, baseSizes, endSizes, alphas, baseAlphas, gravity, drag } = this;
    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) {
        if (alphas[i] !== 0) {
          alphas[i] = 0;
          sizes[i] = 0;
          any = true;
        }
        continue;
      }
      any = true;
      life[i] -= dt;
      if (life[i] <= 0) {
        alphas[i] = 0;
        sizes[i] = 0;
        continue;
      }
      const i3 = i * 3;
      const dr = Math.exp(-drag[i] * dt);
      velocities[i3] *= dr;
      velocities[i3 + 1] = velocities[i3 + 1] * dr + gravity[i] * dt;
      velocities[i3 + 2] *= dr;
      positions[i3] += velocities[i3] * dt;
      positions[i3 + 1] += velocities[i3 + 1] * dt;
      positions[i3 + 2] += velocities[i3 + 2] * dt;
      const k = clamp(life[i] / maxLife[i], 0, 1);
      sizes[i] = endSizes[i] + (baseSizes[i] - endSizes[i]) * k;
      // fade in fast at birth, fade out smoothly at death
      const t = 1 - k;
      const fadeIn = clamp(t / 0.08, 0, 1);
      alphas[i] = baseAlphas[i] * fadeIn * Math.pow(k, 0.7);
    }
    if (any) {
      const g = this.points.geometry;
      g.attributes.position.needsUpdate = true;
      g.attributes.aColor.needsUpdate = true;
      g.attributes.aSize.needsUpdate = true;
      g.attributes.aAlpha.needsUpdate = true;
    }
  }

  clear() {
    this.life.fill(0);
    this.alphas.fill(0);
    this.sizes.fill(0);
    const g = this.points.geometry;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aAlpha.needsUpdate = true;
  }

  setView(pixelRatio, scale) {
    this.uniforms.uPixelRatio.value = pixelRatio;
    this.uniforms.uScale.value = scale;
  }
}

/* ================================================================== *
 *  FireflySwarm — wandering warm lights around the rider at dusk/night
 * ================================================================== */

export class FireflySwarm {
  constructor(scene, count = 46) {
    this.count = count;
    const rng = mulberry32(8675309);
    this.data = [];
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);
    const rand = (a, b) => a + (b - a) * rng();
    for (let i = 0; i < count; i++) {
      this.data.push({
        x: rand(-18, 18),
        y: rand(0.7, 5.2),
        z: rand(-22, 12),
        ox: rand(0, TAU),
        oy: rand(0, TAU),
        oz: rand(0, TAU),
        vx: rand(-0.25, 0.25),
        vz: rand(-0.25, 0.25),
        speed: rand(0.35, 0.85),
      });
      phases[i] = rng();
      sizes[i] = 0.045 + rng() * 0.06;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    this.uniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: 1 },
      uScale: { value: 900 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float aPhase;
        attribute float aSize;
        uniform float uTime;
        uniform float uPixelRatio;
        uniform float uScale;
        varying float vPulse;
        void main() {
          vPulse = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (1.1 + aPhase * 1.8) + aPhase * 44.0), 1.6);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aSize * (0.75 + 0.5 * vPulse) * uScale * uPixelRatio / max(0.8, -mv.z), 0.0, 40.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying float vPulse;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float d = length(p);
          float core = smoothstep(0.16, 0.0, d);
          float glow = smoothstep(0.5, 0.05, d) * 0.55;
          float a = (core + glow) * vPulse * uOpacity;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vec3(1.95, 1.32, 0.42), a * 0.85);
        }
      `,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 9;
    scene.add(this.points);
    this.positions = positions;
    this._seeded = false;
  }

  resetAround(x, z) {
    for (const d of this.data) {
      d.x = x + (Math.random() - 0.5) * 36;
      d.z = z + (Math.random() - 0.5) * 34;
      d.y = 0.7 + Math.random() * 4.4;
    }
    this._seeded = true;
  }

  update(dt, t, centerX, centerZ, opacity, speed) {
    this.uniforms.uTime.value = t;
    this.uniforms.uOpacity.value = opacity;
    this.points.visible = opacity > 0.01;
    if (!this.points.visible) return;
    if (!this._seeded) {
      this.resetAround(centerX, centerZ);
    }
    const pos = this.positions;
    for (let i = 0; i < this.count; i++) {
      const d = this.data[i];
      // wander around an anchor that drifts with the rider, wrapping in a box
      d.x += (d.vx + Math.sin(t * d.speed + d.ox) * 0.35 - speed * 0.0) * dt;
      d.z += (d.vz + Math.cos(t * d.speed * 0.8 + d.oz) * 0.35) * dt;
      d.y += Math.sin(t * d.speed * 1.3 + d.oy) * 0.22 * dt;
      // wrap relative to the rider
      let dx = d.x - centerX;
      let dz = d.z - centerZ;
      if (dx > 19) d.x -= 38;
      else if (dx < -19) d.x += 38;
      if (dz > 20) d.z -= 40;
      else if (dz < -20) d.z += 40;
      if (d.y < 0.5) d.y = 0.6;
      if (d.y > 6.5) d.y = 6.4;
      pos[i * 3] = d.x;
      pos[i * 3 + 1] = d.y + Math.sin(t * 1.4 + d.oy) * 0.22;
      pos[i * 3 + 2] = d.z;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }

  setView(pixelRatio, scale) {
    this.uniforms.uPixelRatio.value = pixelRatio;
    this.uniforms.uScale.value = scale;
  }
}
