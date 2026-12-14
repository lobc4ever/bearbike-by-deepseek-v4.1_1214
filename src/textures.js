import * as THREE from 'three';
import { makeCanvasTexture, makeGlowTexture, makeStarTexture, mulberry32 } from './utils.js';

/**
 * Every surface in the experience is painted procedurally at runtime —
 * no image files, no network requests.
 */
export function createTextures() {
  /* ---------------- fur (grayscale, multiplied by fur colour) ---------------- */
  const drawFur = (ctx, w, h) => {
    const rng = mulberry32(481516);
    ctx.fillStyle = '#f2f0ec';
    ctx.fillRect(0, 0, w, h);
    // soft mottling
    for (let i = 0; i < 90; i++) {
      const x = rng() * w;
      const y = rng() * h;
      const r = 12 + rng() * 34;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const dark = rng() > 0.5;
      g.addColorStop(0, dark ? 'rgba(70,45,25,0.06)' : 'rgba(255,255,255,0.10)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // fur strokes
    for (let i = 0; i < 5200; i++) {
      const x = rng() * w;
      const y = rng() * h;
      const len = 3 + rng() * 8;
      const lean = (rng() - 0.5) * 3;
      const a = 0.04 + rng() * 0.13;
      ctx.strokeStyle = rng() > 0.45 ? `rgba(55,32,15,${a})` : `rgba(255,248,232,${a * 0.9})`;
      ctx.lineWidth = 0.7 + rng() * 0.9;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + lean, y + len * 0.5, x + lean * 0.4, y + len);
      ctx.stroke();
    }
  };
  const fur = makeCanvasTexture(256, 256, drawFur, { repeatX: 3, repeatY: 2.4 });
  const furBump = makeCanvasTexture(256, 256, drawFur, { srgb: false, repeatX: 3, repeatY: 2.4 });

  /* ---------------- leather ---------------- */
  const leather = makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      const rng = mulberry32(9921);
      ctx.fillStyle = '#e9e2d8';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 1400; i++) {
        const x = rng() * w;
        const y = rng() * h;
        const r = 0.6 + rng() * 1.8;
        ctx.fillStyle = rng() > 0.5 ? 'rgba(60,35,18,0.10)' : 'rgba(255,240,220,0.08)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    { repeatX: 2, repeatY: 2 }
  );

  /* ---------------- wood grain ---------------- */
  const wood = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const rng = mulberry32(7321);
      ctx.fillStyle = '#d2a36d';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 70; i++) {
        const y = rng() * h;
        const amp = 1.5 + rng() * 4;
        const phase = rng() * 10;
        ctx.strokeStyle = rng() > 0.4 ? `rgba(94,58,28,${0.10 + rng() * 0.22})` : `rgba(255,225,175,${0.10 + rng() * 0.15})`;
        ctx.lineWidth = 0.6 + rng() * 2.3;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const yy = y + Math.sin(x * 0.035 + phase) * amp + Math.sin(x * 0.011 + phase * 2) * amp * 0.7;
          if (x === 0) ctx.moveTo(x, yy);
          else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
      // knot
      ctx.strokeStyle = 'rgba(90,55,25,0.28)';
      for (let k = 0; k < 4; k++) {
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(178, 92, 5 + k * 4, 2.5 + k * 2.6, 0.25, 0, Math.PI * 2);
        ctx.stroke();
      }
    },
    { repeatX: 1, repeatY: 1 }
  );

  /* ---------------- wicker weave ---------------- */
  const wicker = makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      const cell = 16;
      ctx.fillStyle = '#7d5228';
      ctx.fillRect(0, 0, w, h);
      for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
          const even = (row + col) % 2 === 0;
          const x = col * cell + 1.5;
          const y = row * cell + 1.5;
          const sw = cell - 3;
          const grad = even
            ? ctx.createLinearGradient(0, y, 0, y + sw)
            : ctx.createLinearGradient(x, 0, x + sw, 0);
          grad.addColorStop(0, '#a97640');
          grad.addColorStop(0.45, '#e2b878');
          grad.addColorStop(1, '#b8874d');
          ctx.fillStyle = grad;
          ctx.beginPath();
          const r = 4;
          if (even) ctx.roundRect(x, y, sw, sw, r);
          else ctx.roundRect(x + 1, y - 1, sw - 2, sw + 2, r);
          ctx.fill();
        }
      }
    },
    { repeatX: 2, repeatY: 2 }
  );

  /* ---------------- striped scarf ---------------- */
  const scarf = makeCanvasTexture(
    64,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#e05738';
      ctx.fillRect(0, 0, w, h);
      // knit ribs
      for (let x = 0; x < w; x += 4) {
        ctx.fillStyle = 'rgba(70,15,10,0.10)';
        ctx.fillRect(x, 0, 1.4, h);
        ctx.fillStyle = 'rgba(255,215,180,0.08)';
        ctx.fillRect(x + 2, 0, 1, h);
      }
      // cream bands
      const bands = [
        [34, 62],
        [120, 140],
        [190, 212],
      ];
      for (const [y0, y1] of bands) {
        ctx.fillStyle = '#f6e6c8';
        ctx.fillRect(0, y0, w, y1 - y0);
        ctx.fillStyle = 'rgba(160,64,45,0.65)';
        ctx.fillRect(0, y0 + 4, w, 2.5);
        ctx.fillRect(0, y1 - 6.5, w, 2.5);
        for (let x = 2; x < w; x += 8) {
          ctx.fillStyle = 'rgba(196,100,70,0.28)';
          ctx.fillRect(x, y0 + 9, 3, y1 - y0 - 18);
        }
      }
    },
    { repeatX: 1, repeatY: 1, anisotropy: 4 }
  );

  /* ---------------- road surface (grayscale, tinted by material) ---------------- */
  const road = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const rng = mulberry32(30303);
      ctx.fillStyle = '#f1efeb';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 60; i++) {
        const x = rng() * w;
        const y = rng() * h;
        const r = 14 + rng() * 40;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        const dark = rng() > 0.5;
        g.addColorStop(0, dark ? 'rgba(80,72,65,0.10)' : 'rgba(255,255,255,0.14)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      for (let i = 0; i < 2400; i++) {
        const x = rng() * w;
        const y = rng() * h;
        const r = 0.4 + rng() * 1.5;
        const a = 0.04 + rng() * 0.12;
        ctx.fillStyle = rng() > 0.45 ? `rgba(45,38,32,${a})` : `rgba(255,250,240,${a})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        // wrapped copies for seamlessness
        if (x < 4) { ctx.beginPath(); ctx.arc(x + w, y, r, 0, Math.PI * 2); ctx.fill(); }
        if (y < 4) { ctx.beginPath(); ctx.arc(x, y + h, r, 0, Math.PI * 2); ctx.fill(); }
      }
      // a few hairline cracks
      ctx.strokeStyle = 'rgba(60,52,45,0.13)';
      ctx.lineWidth = 0.8;
      for (let c = 0; c < 3; c++) {
        let x = 30 + rng() * (w - 60);
        let y = 20 + rng() * (h - 40);
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let k = 0; k < 5; k++) {
          x += (rng() - 0.5) * 26;
          y += 5 + rng() * 14;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    },
    { repeatX: 1, repeatY: 1 }
  );

  /* ---------------- soft cloud / smoke sprite ---------------- */
  const smoke = makeCanvasTexture(
    128,
    128,
    (ctx, w, h) => {
      const g = ctx.createRadialGradient(w * 0.5, h * 0.52, 2, w * 0.5, h * 0.52, w * 0.46);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.42)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },
    { srgb: false, wrap: false, anisotropy: 1 }
  );

  const glow = makeGlowTexture();
  const star = makeStarTexture();
  for (const t of [glow, star]) {
    t.colorSpace = THREE.NoColorSpace;
  }

  /* ---------------- painterly grass detail (tinted by vertex colours) ---------------- */
  const grass = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const rng = mulberry32(551122);
      ctx.fillStyle = '#f1f1ea';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 68; i++) {
        const x = rng() * w;
        const y = rng() * h;
        const r = 14 + rng() * 34;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, rng() > 0.5 ? 'rgba(60,72,44,0.09)' : 'rgba(255,255,236,0.15)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        for (const ox of [-w, 0, w]) {
          for (const oy of [-h, 0, h]) {
            if (x + ox + r < 0 || x + ox - r > w || y + oy + r < 0 || y + oy - r > h) continue;
            ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
          }
        }
      }
      for (let i = 0; i < 2500; i++) {
        const x = rng() * w;
        const y = rng() * h;
        const len = 2 + rng() * 5;
        const lean = (rng() - 0.5) * 3.5;
        const a = 0.04 + rng() * 0.1;
        ctx.strokeStyle = rng() > 0.4 ? `rgba(42,58,32,${a})` : `rgba(255,255,238,${a * 0.85})`;
        ctx.lineWidth = 0.7 + rng() * 0.9;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + lean, y - len);
        ctx.stroke();
        if (x < 4) {
          ctx.beginPath();
          ctx.moveTo(x + w, y);
          ctx.lineTo(x + w + lean, y - len);
          ctx.stroke();
        }
        if (y < 4) {
          ctx.beginPath();
          ctx.moveTo(x, y + h);
          ctx.lineTo(x + lean, y + h - len);
          ctx.stroke();
        }
      }
    },
    { repeatX: 1, repeatY: 1, anisotropy: 8 }
  );

  return { fur, furBump, leather, wood, wicker, scarf, road, grass, smoke, glow, star };
}
