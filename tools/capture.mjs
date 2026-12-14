/**
 * Dev-only helper: drives headless Chrome over CDP to take screenshots and
 * exercise the page. Requires Chrome installed. Not part of the shipped site.
 *
 *   node tools/capture.mjs [scenario ...]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, '.shots');
fs.mkdirSync(SHOTS, { recursive: true });

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9333;
const BASE = process.env.CAPTURE_BASE || 'http://127.0.0.1:5173/';
const SHOT_PREFIX = process.env.CAPTURE_PREFIX || '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch (e) {
      /* retry */
    }
    await sleep(250);
  }
  throw new Error('Chrome debugging endpoint did not come up');
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        }
      } else {
        this.events.push(msg);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = false) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (res.exceptionDetails) {
      throw new Error('eval failed: ' + JSON.stringify(res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    }
    return res.result?.value;
  }
  async shot(name) {
    const res = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = path.join(SHOTS, SHOT_PREFIX + name);
    fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
    console.log('shot:', file);
    return file;
  }
  async setViewport(width, height, mobile = false, deviceScaleFactor = 1) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile,
      screenWidth: width,
      screenHeight: height,
    });
    if (mobile) {
      await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    } else {
      await this.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    }
  }
  async navigate(url) {
    await this.send('Page.navigate', { url });
  }
  async waitFor(expr, timeout = 40000, interval = 300) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        const v = await this.eval(expr);
        if (v) return v;
      } catch (e) {
        /* retry */
      }
      await sleep(interval);
    }
    throw new Error('waitFor timeout: ' + expr);
  }
  errors() {
    const out = [];
    for (const e of this.events) {
      if (e.method === 'Runtime.exceptionThrown') {
        out.push('EXCEPTION: ' + (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text));
      } else if (e.method === 'Runtime.consoleAPICalled' && (e.params.type === 'error' || e.params.type === 'warning')) {
        out.push(`CONSOLE.${e.params.type}: ` + e.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      } else if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') {
        out.push('LOG.error: ' + e.params.entry.text + ' ' + (e.params.entry.url || ''));
      }
    }
    return out;
  }
}

async function launch() {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bear-chrome-'));
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${userDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--disable-gpu-sandbox',
      '--no-sandbox',
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );
  const target = await getTarget();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Log.enable');
  return { cdp, chrome, userDir };
}

const scenarios = {
  async welcome(cdp) {
    await cdp.setViewport(1440, 900);
    await cdp.navigate(BASE + '?fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1400);
    await settle(cdp, 2.0);
    await cdp.shot('welcome-1440.png');
  },
  async hero(cdp) {
    await cdp.setViewport(1440, 900);
    await cdp.navigate(BASE + '?autostart=1&fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1400);
    await settle(cdp, 2.0);
    await cdp.shot('hero-day-1440.png');
  },
  async cameras(cdp) {
    await cdp.setViewport(1440, 900);
    await cdp.navigate(BASE + '?autostart=1&fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1200);
    await settle(cdp, 1.0);
    await cdp.eval('__BEAR__.setCameraMode(1); true');
    await settle(cdp, 2.6);
    await cdp.shot('cam-side-day.png');
    await cdp.eval('__BEAR__.setCameraMode(2); true');
    await settle(cdp, 2.6);
    await cdp.shot('cam-aerial-day.png');
  },
  async closeup(cdp) {
    await cdp.setViewport(1280, 900);
    await cdp.navigate(BASE + '?autostart=1&fixed=1&cam=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1200);
    await settle(cdp, 0.8);
    await cdp.eval('__BEAR__.cam.userDist = -2.2; __BEAR__.cam.userPitch = -0.03; __BEAR__.cam.recentering = false; true');
    await settle(cdp, 0.6);
    await cdp.shot('closeup-side-day.png');
    await cdp.eval('__BEAR__.cam.userYaw = 1.68; __BEAR__.cam.userDist = -3.3; __BEAR__.cam.userPitch = -0.07; __BEAR__.cam.recentering = false; true');
    await settle(cdp, 0.6);
    await cdp.shot('closeup-front-day.png');
  },
  async moods(cdp) {
    await cdp.setViewport(1440, 900);
    await cdp.navigate(BASE + '?autostart=1&fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1200);
    await settle(cdp, 0.8);
    const jobs = [
      ['dusk', 'clear', 'mood-dusk.png'],
      ['night', 'clear', 'mood-night.png'],
      ['day', 'petals', 'mood-petals.png'],
      ['day', 'rain', 'mood-rain.png'],
      ['dusk', 'rain', 'mood-dusk-rain.png'],
      ['night', 'petals', 'mood-night-petals.png'],
    ];
    for (const [time, weather, file] of jobs) {
      await cdp.eval(`__BEAR__.setTime('${time}'); __BEAR__.setWeather('${weather}'); true`);
      await settle(cdp, 3.0);
      await cdp.shot(file);
    }
  },
  async mobile(cdp) {
    await cdp.setViewport(390, 844, true, 1);
    await cdp.navigate(BASE + '?fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1400);
    await settle(cdp, 1.5);
    await cdp.shot('mobile-welcome.png');
    await cdp.eval('__BEAR__.startRide(); __BEAR__.advance(1.2); __BEAR__.renderOnce(); true');
    await sleep(1000);
    await cdp.shot('mobile-hud.png');
  },
  async interactions(cdp) {
    await cdp.setViewport(1280, 800);
    await cdp.navigate(BASE + '?autostart=1&fixed=1&cam=0');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(900);
    await settle(cdp, 0.4);
    const report = {};
    report.initial = await cdp.eval('({v: __BEAR__.state.v, s: __BEAR__.state.s, u: __BEAR__.state.u, acorns: __BEAR__.state.acornCount})');
    // hold W + D
    await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyW'})); window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyD'})); true");
    await settle(cdp, 1.8);
    report.afterWD = await cdp.eval('({v: __BEAR__.state.v, s: __BEAR__.state.s, u: __BEAR__.state.u, accel: __BEAR__.state.accelerate})');
    // add boost
    await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown',{code:'ShiftLeft'})); true");
    await settle(cdp, 1.5);
    report.afterBoost = await cdp.eval('({v: __BEAR__.state.v, u: __BEAR__.state.u, boost: __BEAR__.state.boostActive, pitch: __BEAR__.state.pitch})');
    await cdp.shot('interaction-boost.png');
    // release and brake
    await cdp.eval("window.dispatchEvent(new KeyboardEvent('keyup',{code:'ShiftLeft'})); window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyD'})); window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyS'})); true");
    await settle(cdp, 0.6);
    report.afterBrake = await cdp.eval('({v: __BEAR__.state.v, brake: __BEAR__.state.brake})');
    await cdp.eval("window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyS'})); window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyW'})); true");
    await settle(cdp, 2.2);
    report.afterRelease = await cdp.eval('({v: __BEAR__.state.v, pedaling: __BEAR__.state.pedaling})');
    // force-collect the next acorn by lining up with it
    await cdp.eval("(() => { const w = __BEAR__.world; const it = w.items[0]; if (!it) return null; __BEAR__.state.u = it.u; return {u: it.u, s: it.s}; })()");
    await cdp.eval('(() => { const st = __BEAR__.state; st.u = __BEAR__.world.items[0].u; st.udot = 0; __BEAR__.advance(4.2); __BEAR__.renderOnce(); return true; })()');
    report.afterCollect = await cdp.eval('({acorns: __BEAR__.state.acornCount, combo: __BEAR__.state.combo, items: __BEAR__.world.items.length})');
    await sleep(250);
    await cdp.shot('interaction-collect.png');
    // ring bell and check no errors
    await cdp.eval('__BEAR__.ringBell(); __BEAR__.advance(0.2); __BEAR__.renderOnce(); true');
    await sleep(250);
    await cdp.shot('interaction-end.png');
    // camera drag via synthetic pointer events
    await cdp.eval("(() => { const c = document.getElementById('scene'); const mk = (type, x, y) => new PointerEvent(type, {pointerId: 7, pointerType: 'mouse', button: 0, buttons: 1, clientX: x, clientY: y, bubbles: true}); c.dispatchEvent(mk('pointerdown', 600, 400)); c.dispatchEvent(mk('pointermove', 760, 430)); c.dispatchEvent(mk('pointerup', 760, 430)); return {yaw: __BEAR__.cam.userYaw, pitch: __BEAR__.cam.userPitch}; })()");
    await settle(cdp, 0.2);
    report.afterDrag = await cdp.eval('({yaw: __BEAR__.cam.userYaw, pitch: __BEAR__.cam.userPitch})');
    // UI buttons / audio start
    report.ui = await cdp.eval("(() => { document.querySelector('[data-time=\"dusk\"]').click(); document.querySelector('[data-weather=\"rain\"]').click(); return {time: __BEAR__.state.timeKey, weather: __BEAR__.state.weatherKey}; })()");
    await cdp.eval('__BEAR__.advance(2.0); __BEAR__.renderOnce(); true');
    await cdp.shot('interaction-rain.png');
    await cdp.eval("document.getElementById('sound-btn').click(); true");
    await sleep(900);
    report.audio = await cdp.eval(
      `(async () => {
        const a = __BEAR__.audio;
        if (!a.ctx) return { started: a.started, hasCtx: false };
        const params = { speedNorm: 0.3, speed: 4.6, pedaling: true, boost: false, rain: false, daylight: 1, night: false };
        const an = a.ctx.createAnalyser();
        an.fftSize = 2048;
        const sink = a.ctx.createGain();
        sink.gain.value = 0.0001;
        an.connect(sink);
        sink.connect(a.ctx.destination);
        a.master.connect(an);
        for (let r = 0; r < 4; r++) {
          a.update(0.05, params);
          await new Promise((res) => setTimeout(res, 300));
        }
        a.update(0.05, params);
        return await new Promise((res) => setTimeout(() => {
          const arr = new Float32Array(an.fftSize);
          an.getFloatTimeDomainData(arr);
          let rms = Math.sqrt(arr.reduce((s, v) => s + v * v, 0) / arr.length);
          res({ started: a.started, muted: a.muted, state: a.ctx.state, step: a.step, rms: Math.round(rms * 10000) / 10000 });
        }, 250));
      })()`,
      true
    );
    // postcard download
    const dlDir = path.join(SHOTS, 'downloads');
    fs.rmSync(dlDir, { recursive: true, force: true });
    fs.mkdirSync(dlDir, { recursive: true });
    try {
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true });
    } catch (e) {
      try {
        await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir });
      } catch (err) {
        console.log('download behavior not available');
      }
    }
    await cdp.eval("document.getElementById('postcard-btn').click(); true");
    await sleep(2200);
    report.postcardToast = await cdp.eval("document.getElementById('toast').textContent");
    report.downloads = fs.readdirSync(dlDir).map((f) => ({ name: f, bytes: fs.statSync(path.join(dlDir, f)).size }));
    report.renderInfo = await cdp.eval('({ calls: __BEAR__.renderer.info.render.calls, triangles: __BEAR__.renderer.info.render.triangles, geometries: __BEAR__.renderer.info.memory.geometries, textures: __BEAR__.renderer.info.memory.textures })');
    report.errors = cdp.errors();
    console.log(JSON.stringify(report, null, 2));
  },
  async audiocheck(cdp) {
    await cdp.setViewport(1024, 640);
    await cdp.navigate(BASE + '?autostart=1&fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(800);
    const report = await cdp.eval(
      `(async () => {
        const a = __BEAR__.audio;
        const params = { speedNorm: 0.3, speed: 4.6, pedaling: true, boost: false, rain: false, daylight: 1, night: false };
        a.start();
        await new Promise(r => setTimeout(r, 350));
        const ctx = a.ctx;
        const an = ctx.createAnalyser();
        an.fftSize = 4096;
        const sink = ctx.createGain();
        sink.gain.value = 0.0001;
        an.connect(sink);
        sink.connect(ctx.destination);
        a.master.connect(an);
        const snapshots = [];
        for (let i = 0; i < 6; i++) {
          a.update(0.05, params);
          a.bell();
          await new Promise(r => setTimeout(r, 350));
          a.update(0.05, params);
          const arr = new Float32Array(an.fftSize);
          an.getFloatTimeDomainData(arr);
          let rms = Math.sqrt(arr.reduce((s, v) => s + v * v, 0) / arr.length);
          let peak = 0;
          for (const v of arr) peak = Math.max(peak, Math.abs(v));
          snapshots.push({ t: Math.round(ctx.currentTime * 100) / 100, step: a.step, rms: Math.round(rms * 10000) / 10000, peak: Math.round(peak * 1000) / 1000 });
        }
        // independent oscillator sanity check
        const osc = ctx.createOscillator();
        osc.frequency.value = 660;
        const og = ctx.createGain();
        og.gain.value = 0.2;
        osc.connect(og);
        og.connect(an);
        osc.start();
        await new Promise(r => setTimeout(r, 250));
        const arr2 = new Float32Array(an.fftSize);
        an.getFloatTimeDomainData(arr2);
        let rms2 = Math.sqrt(arr2.reduce((s, v) => s + v * v, 0) / arr2.length);
        osc.stop();
        return { state: ctx.state, started: a.started, muted: a.muted, step: a.step, currentTime: Math.round(ctx.currentTime * 100) / 100, master: a.master.gain.value, snapshots, oscRms: Math.round(rms2 * 1000) / 1000 };
      })()`,
      true
    );
    console.log(JSON.stringify(report, null, 2));
    console.log('errors:', cdp.errors().slice(-5));
    await cdp.shot('audiocheck.png');
  },
  async welcomeflow(cdp) {
    await cdp.setViewport(1440, 900);
    await cdp.navigate(BASE + '?fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1400);
    const before = await cdp.eval("(() => { const r = document.getElementById('start-btn').getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2); return { started: __BEAR__.state.started, el: el && (el.id || el.className || el.tagName), rect: {x: r.left + r.width/2, y: r.top + r.height/2} }; })()");
    // real mouse click on the CTA button
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: before.rect.x, y: before.rect.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: before.rect.x, y: before.rect.y, button: 'left', clickCount: 1 });
    await sleep(900);
    const after = await cdp.eval("({ started: __BEAR__.state.started, audioStarted: __BEAR__.audio.started, audioState: __BEAR__.audio.ctx && __BEAR__.audio.ctx.state, welcomeHidden: document.getElementById('welcome').classList.contains('is-hidden'), appStarted: document.getElementById('app').classList.contains('is-started'), soundOff: document.getElementById('sound-btn').classList.contains('is-off') })");
    // drag the canvas with real mouse input
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1000, y: 520, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1120, y: 560, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1120, y: 560, button: 'left', clickCount: 1 });
    await sleep(300);
    const drag = await cdp.eval('({ yaw: __BEAR__.cam.userYaw, pitch: __BEAR__.cam.userPitch })');
    // keyboard: C cycles camera, Space rings bell (via real key events)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyC', key: 'c', windowsVirtualKeyCode: 67 });
    await sleep(200);
    const camMode = await cdp.eval('__BEAR__.state.camMode');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Space', key: ' ', windowsVirtualKeyCode: 32 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Space', key: ' ', windowsVirtualKeyCode: 32 });
    await sleep(200);
    const bellTime = await cdp.eval('__BEAR__.rider.bellTime');
    console.log(JSON.stringify({ before, after, drag, camMode, bellTime, errors: cdp.errors() }, null, 2));
    await cdp.eval('__BEAR__.advance(1.2); __BEAR__.renderOnce(); true');
    await sleep(400);
    await cdp.shot('welcome-after-start.png');
  },
  async comboflow(cdp) {
    await cdp.setViewport(1024, 700);
    await cdp.navigate(BASE + '?autostart=1&fixed=1&cam=0');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(800);
    const report = await cdp.eval(
      `(() => {
        const B = __BEAR__;
        const log = [];
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
        B.advance(1.5);
        for (let n = 0; n < 4; n++) {
          const it = B.world.items.find((i) => i.s > B.state.s + 0.6);
          if (!it) { log.push({ none: true }); break; }
          B.state.u = it.u;
          B.state.udot = 0;
          const dist = it.s - B.state.s + 0.9;
          B.advance(dist / Math.max(B.state.v, 5) + 0.08);
          log.push({ n, u: it.u, s: it.s, acorns: B.state.acornCount, combo: B.state.combo, timer: Math.round(B.state.comboTimer * 100) / 100, chip: document.getElementById('combo-chip').classList.contains('is-visible'), chipText: document.getElementById('combo-num').textContent, toast: document.getElementById('collect-toast').textContent, speed: Math.round(B.state.v * 10) / 10 });
        }
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
        B.renderOnce();
        return log;
      })()`
    );
    console.log(JSON.stringify(report, null, 2));
    await sleep(300);
    await cdp.shot('comboflow.png');
    console.log('errors:', cdp.errors().slice(-5));
  },
  async landscape(cdp) {
    await cdp.setViewport(844, 390, true, 1);
    await cdp.navigate(BASE + '?fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1400);
    await settle(cdp, 1.2);
    await cdp.shot('landscape-welcome.png');
    await cdp.eval('__BEAR__.startRide(); __BEAR__.advance(1.0); __BEAR__.renderOnce(); true');
    await sleep(900);
    await cdp.shot('landscape-hud.png');
    console.log('errors:', cdp.errors().slice(-5));
  },
  async tablet(cdp) {
    await cdp.setViewport(820, 1180, true, 1);
    await cdp.navigate(BASE + '?fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1400);
    await settle(cdp, 1.2);
    await cdp.shot('tablet-welcome.png');
    await cdp.eval('__BEAR__.startRide(); __BEAR__.advance(1.0); __BEAR__.renderOnce(); true');
    await sleep(900);
    await cdp.shot('tablet-hud.png');
    console.log('errors:', cdp.errors().slice(-5));
  },
  async nearcheck(cdp) {
    await cdp.setViewport(1440, 900);
    await cdp.navigate(BASE + '?fixed=1');
    await cdp.waitFor("window.__BEAR__ && document.getElementById('loading').classList.contains('is-hidden')");
    await sleep(1400);
    await settle(cdp, 2.0);
    const info = await cdp.eval(
      `(() => {
        const B = __BEAR__;
        const out = [];
        for (const chunk of B.world.chunks.values()) {
          for (const p of chunk.userData.nearProps || []) {
            const d = Math.hypot(p.position.x - B.camera.position.x, p.position.z - B.camera.position.z);
            if (d < 12) out.push({ d: Math.round(d * 100) / 100, scale: Math.round(p.scale.x * 100) / 100, vis: p.visible, px: Math.round(p.position.x), pz: Math.round(p.position.z) });
          }
        }
        return { cam: { x: Math.round(B.camera.position.x * 100) / 100, y: Math.round(B.camera.position.y * 100) / 100, z: Math.round(B.camera.position.z * 100) / 100 }, bike: { x: Math.round(B.state.x * 100) / 100, z: Math.round(B.state.z * 100) / 100 }, props: out.sort((a,b)=>a.d-b.d) };
      })()`
    );
    console.log(JSON.stringify(info, null, 2));
  },
};

async function settle(cdp, seconds = 1.5) {
  await cdp.eval(`__BEAR__.advance(${seconds}); __BEAR__.renderOnce(); true`);
  await sleep(340);
}
async function main() {
  const requested = process.argv.slice(2);
  const names = requested.length ? requested : ['hero'];
  const { cdp, chrome } = await launch();
  try {
    for (const name of names) {
      if (!scenarios[name]) {
        console.error('unknown scenario', name);
        continue;
      }
      console.log('\n=== scenario:', name, '===');
      const before = cdp.events.length;
      try {
        await scenarios[name](cdp);
      } catch (err) {
        console.error('scenario failed:', err.message);
        try {
          await cdp.shot(`error-${name}.png`);
        } catch (e) {
          /* ignore */
        }
      }
      const errs = cdp.errors();
      if (errs.length) {
        console.log('--- console/errors so far ---');
        for (const e of errs.slice(-12)) console.log(e);
      }
    }
  } finally {
    try {
      chrome.kill();
    } catch (e) {
      /* ignore */
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
