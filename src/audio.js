/**
 * Bear & Breeze — a tiny generative soundtrack and foley engine.
 * Everything you hear is synthesised live with the Web Audio API:
 * no audio files, no network requests.
 */

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

const PROGRESSION = [
  { bass: 48, pad: [52, 55, 59, 62, 64], pluck: [60, 64, 67, 71, 74, 76, 79, 83] }, // Cmaj9
  { bass: 45, pad: [45, 52, 55, 60, 64], pluck: [57, 60, 64, 67, 69, 72, 76, 81] }, // Am7
  { bass: 41, pad: [41, 48, 52, 57, 60, 64], pluck: [53, 57, 60, 64, 65, 69, 72, 77] }, // Fmaj7
  { bass: 43, pad: [43, 50, 55, 59, 62, 64], pluck: [55, 59, 62, 64, 67, 71, 74, 79] }, // G6/9
  { bass: 48, pad: [48, 52, 55, 59, 62], pluck: [60, 64, 67, 71, 72, 76, 79, 84] }, // Cmaj9
  { bass: 40, pad: [40, 47, 52, 55, 59, 62], pluck: [52, 55, 59, 62, 64, 67, 71, 76] }, // Em7
  { bass: 41, pad: [41, 48, 52, 57, 60, 64], pluck: [53, 57, 60, 64, 69, 72, 77, 81] }, // Fmaj7
  { bass: 43, pad: [43, 50, 55, 57, 60, 62], pluck: [55, 59, 62, 64, 67, 69, 74, 79] }, // G7sus / G6
];

const PATTERNS = [
  [0, null, 2, 4, null, 3, null, 1],
  [1, null, 3, null, 5, 4, null, 2],
  [0, null, 1, 3, null, 4, 2, null],
  [2, 3, null, 4, null, 5, null, 1],
  [null, 2, 4, null, 3, null, 5, 4],
  [0, null, 2, null, 1, 4, null, 3],
  [3, null, 4, 2, null, 5, null, 1],
  [0, null, 1, null, 2, 3, 4, null],
];

const STEPS_PER_BAR = 8;
const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.muted = false;
    this.masterTarget = 0.82;
    this.bpm = 80;
    this.stepDur = 60 / this.bpm / 2;
    this.barDur = this.stepDur * STEPS_PER_BAR;
    this.step = 0;
    this.nextStepTime = 0;
    this.birdTimer = 3;
    this.tickTimer = 0;
    this.ambient = { wind: 0 };
  }

  _init() {
    if (this.ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      const comp = (this.compressor = ctx.createDynamicsCompressor());
      comp.threshold.value = -16;
      comp.knee.value = 22;
      comp.ratio.value = 3.2;
      comp.attack.value = 0.006;
      comp.release.value = 0.24;
      this.master.connect(comp);
      comp.connect(ctx.destination);

      this.busMusic = ctx.createGain();
      this.busMusic.gain.value = 0.58;
      this.busMusic.connect(this.master);
      this.busSfx = ctx.createGain();
      this.busSfx.gain.value = 0.8;
      this.busSfx.connect(this.master);

      // ---- reverb
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this._makeImpulse(2.9, 2.5);
      this.reverbSend = ctx.createGain();
      this.reverbSend.gain.value = 0.34;
      const reverbOut = ctx.createGain();
      reverbOut.gain.value = 0.72;
      this.reverbSend.connect(this.reverb);
      this.reverb.connect(reverbOut);
      reverbOut.connect(this.master);

      // ---- tempo delay for plucks
      this.delay = ctx.createDelay(1.0);
      this.delay.delayTime.value = this.stepDur * 1.5;
      this.delayFeedback = ctx.createGain();
      this.delayFeedback.gain.value = 0.28;
      this.delayFilter = ctx.createBiquadFilter();
      this.delayFilter.type = 'lowpass';
      this.delayFilter.frequency.value = 2300;
      this.delayIn = ctx.createGain();
      this.delayIn.gain.value = 1;
      this.delayOut = ctx.createGain();
      this.delayOut.gain.value = 0.22;
      this.delayIn.connect(this.delay);
      this.delay.connect(this.delayFilter);
      this.delayFilter.connect(this.delayFeedback);
      this.delayFeedback.connect(this.delay);
      this.delayFilter.connect(this.delayOut);
      this.delayOut.connect(this.busMusic);
      this.delayOut.connect(this.reverbSend);

      // ---- shared noise buffer
      this.noiseBuffer = this._makeNoise(2.5);

      // ---- wind
      this.windSrc = ctx.createBufferSource();
      this.windSrc.buffer = this.noiseBuffer;
      this.windSrc.loop = true;
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 420;
      this.windFilter.Q.value = 0.55;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0.0;
      this.windSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.master);
      this.windSrc.start();

      // ---- rain
      this.rainSrc = ctx.createBufferSource();
      this.rainSrc.buffer = this.noiseBuffer;
      this.rainSrc.loop = true;
      this.rainFilter = ctx.createBiquadFilter();
      this.rainFilter.type = 'highpass';
      this.rainFilter.frequency.value = 1400;
      this.rainGain = ctx.createGain();
      this.rainGain.gain.value = 0;
      this.rainSrc.connect(this.rainFilter);
      this.rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.master);
      this.rainSrc.start();

      this.nextStepTime = ctx.currentTime + 0.15;
      this.step = 0;
      return true;
    } catch (err) {
      console.warn('Audio unavailable:', err);
      this.ctx = null;
      return false;
    }
  }

  _makeImpulse(seconds, decay) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buffer = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const white = Math.random() * 2 - 1;
        lp += (white - lp) * 0.38;
        const env = Math.pow(1 - t, decay) * (1 - Math.exp(-i / 180));
        data[i] = lp * env;
      }
    }
    return buffer;
  }

  _makeNoise(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.32 + white * 0.68;
      data[i] = last;
    }
    return buffer;
  }

  /* ---------------------------------------------------------------- *
   *  Public controls
   * ---------------------------------------------------------------- */

  start() {
    if (!this._init()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this.started = true;
    this.muted = false;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.masterTarget, now, 0.45);
    if (this.nextStepTime < now - 0.2) {
      this.nextStepTime = now + 0.12;
    }
  }

  setMuted(muted) {
    if (!this._init()) return;
    if (this.ctx.state === 'suspended' && !muted) this.ctx.resume().catch(() => {});
    this.started = true;
    this.muted = muted;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(muted ? 0 : this.masterTarget, now, 0.16);
  }

  get running() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /* ---------------------------------------------------------------- *
   *  Generators
   * ---------------------------------------------------------------- */

  _schedulePad(time, notes, dur) {
    const ctx = this.ctx;
    const out = ctx.createGain();
    const peak = 0.042;
    out.gain.setValueAtTime(0.0001, time);
    out.gain.linearRampToValueAtTime(peak, time + Math.min(1.4, dur * 0.4));
    out.gain.setValueAtTime(peak, time + dur - 0.35);
    out.gain.linearRampToValueAtTime(0.0001, time + dur + 1.25);
    out.connect(this.busMusic);
    out.connect(this.reverbSend);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1500;
    filter.Q.value = 0.3;
    filter.connect(out);
    const tEnd = time + dur + 1.4;
    notes.forEach((midi, i) => {
      const freq = midiToFreq(midi);
      const voiceGain = 0.5 / Math.sqrt(notes.length / 4);
      const a = ctx.createOscillator();
      a.type = 'triangle';
      a.frequency.value = freq;
      a.detune.value = -4 - i * 0.7;
      const ag = ctx.createGain();
      ag.gain.value = 0.6 * voiceGain;
      a.connect(ag);
      ag.connect(filter);
      a.start(time);
      a.stop(tEnd);
      const b = ctx.createOscillator();
      b.type = 'sine';
      b.frequency.value = freq;
      b.detune.value = 5 + i * 0.6;
      const bg = ctx.createGain();
      bg.gain.value = 0.55 * voiceGain;
      b.connect(bg);
      bg.connect(filter);
      b.start(time);
      b.stop(tEnd);
    });
  }

  _scheduleBass(time, midi, dur) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = midiToFreq(midi);
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = midiToFreq(midi + 12);
    const g = ctx.createGain();
    const g2 = ctx.createGain();
    const out = ctx.createGain();
    g.gain.value = 0.75;
    g2.gain.value = 0.14;
    out.gain.setValueAtTime(0.0001, time);
    out.gain.linearRampToValueAtTime(0.14, time + 0.06);
    out.gain.exponentialRampToValueAtTime(0.0001, time + dur * 0.98);
    osc.connect(g);
    g.connect(out);
    osc2.connect(g2);
    g2.connect(out);
    out.connect(this.busMusic);
    osc.start(time);
    osc.stop(time + dur + 0.1);
    osc2.start(time);
    osc2.stop(time + dur + 0.1);
  }

  _pluck(freq, time, gain = 0.11, pan = 0, dest = null) {
    const ctx = this.ctx;
    if (!ctx) return;
    const out = ctx.createGain();
    out.gain.value = 1;
    let last = out;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      out.connect(p);
      last = p;
    }
    last.connect(dest || this.busMusic);
    last.connect(this.reverbSend);

    const make = (type, mult, level, decay, detune = 0) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq * mult;
      osc.detune.value = detune;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(gain * level, time + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, time + decay);
      osc.connect(g);
      g.connect(out);
      osc.start(time);
      osc.stop(time + decay + 0.05);
    };
    make('sine', 1, 1.0, 1.15);
    make('triangle', 2, 0.2, 0.55, 3);
    make('sine', 3.01, 0.06, 0.28);
    // soft mallet click
    const click = ctx.createOscillator();
    click.type = 'square';
    click.frequency.value = freq * 5;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(gain * 0.05, time);
    cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.03);
    click.connect(cg);
    cg.connect(out);
    click.start(time);
    click.stop(time + 0.04);
  }

  _scheduleStep(step, time) {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const sb = step % STEPS_PER_BAR;
    const chord = PROGRESSION[bar % PROGRESSION.length];
    if (sb === 0) {
      this._schedulePad(time, chord.pad, this.barDur);
      this._scheduleBass(time, chord.bass, this.barDur);
    }
    const pattern = PATTERNS[bar % PATTERNS.length];
    const deg = pattern[sb];
    if (deg !== null && deg !== undefined) {
      const pool = chord.pluck;
      const midi = pool[Math.min(deg, pool.length - 1)];
      const vel = (sb === 0 ? 0.115 : sb % 2 === 0 ? 0.095 : 0.075) * (0.85 + Math.random() * 0.3);
      const pan = Math.sin(step * 1.37) * 0.35;
      const delayBoost = 1.0;
      this._pluck(midiToFreq(midi), time + (Math.random() - 0.5) * 0.012, vel, pan);
      // occasional high twinkle
      if (sb === 4 || (sb === 7 && bar % 2 === 0)) {
        this._pluck(midiToFreq(midi + 12), time + 0.006, vel * 0.26 * delayBoost, -pan * 0.8);
      }
    }
  }

  _scheduleMusic() {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (this.nextStepTime < now - 0.35) {
      this.nextStepTime = now + 0.1;
    }
    const ahead = now + 0.28;
    let guard = 0;
    while (this.nextStepTime < ahead && guard < 24) {
      this._scheduleStep(this.step, this.nextStepTime);
      this.step++;
      this.nextStepTime += this.stepDur;
      guard++;
    }
  }

  /* ---------------------------------------------------------------- *
   *  Foley
   * ---------------------------------------------------------------- */

  bell() {
    const ctx = this.ctx;
    if (!ctx || !this.started) return;
    const t0 = ctx.currentTime + 0.02;
    const base = 2093;
    const partials = [
      [1, 0.22, 1.4],
      [2.76, 0.13, 0.95],
      [5.4, 0.07, 0.65],
      [8.93, 0.035, 0.42],
    ];
    for (const [delay, amp] of [
      [0, 1],
      [0.17, 0.72],
    ]) {
      const t = t0 + delay;
      for (const [ratio, level, decay] of partials) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = base * ratio * (1 + (Math.random() - 0.5) * 0.004);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(level * amp, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
        osc.connect(g);
        g.connect(this.busSfx);
        g.connect(this.reverbSend);
        osc.start(t);
        osc.stop(t + decay + 0.05);
      }
    }
  }

  chime(index = 0) {
    const ctx = this.ctx;
    if (!ctx || !this.started) return;
    const now = ctx.currentTime + 0.01;
    const step = PENTATONIC[index % PENTATONIC.length];
    const octave = Math.floor(index / PENTATONIC.length) % 2;
    const midi = 72 + step + octave * 12;
    const pan = Math.sin(index * 2.1) * 0.4;
    this._pluck(midiToFreq(midi), now, 0.2, pan, this.busSfx);
    this._pluck(midiToFreq(midi + 12), now + 0.035, 0.075, -pan, this.busSfx);
    // shimmering high partials
    for (const [mult, level, decay] of [
      [2.0, 0.04, 0.7],
      [4.02, 0.018, 0.4],
    ]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = midiToFreq(midi) * mult;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(level, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      osc.connect(g);
      g.connect(this.busSfx);
      g.connect(this.reverbSend);
      osc.start(now);
      osc.stop(now + decay + 0.05);
    }
  }

  whoosh() {
    const ctx = this.ctx;
    if (!ctx || !this.started) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 1.2;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(260, now);
    filter.frequency.exponentialRampToValueAtTime(1900, now + 0.24);
    filter.frequency.exponentialRampToValueAtTime(520, now + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.16);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.busSfx);
    g.connect(this.reverbSend);
    src.start(now);
    src.stop(now + 0.7);
  }

  _tick() {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const offset = Math.random() * 1.6;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2400 + Math.random() * 700;
    filter.Q.value = 3.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.busSfx);
    src.start(now, offset, 0.04);
  }

  _bird() {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime + 0.02;
    const base = 2300 + Math.random() * 1500;
    const notes = 2 + Math.floor(Math.random() * 3);
    let panner = null;
    let dest = this.busSfx;
    if (ctx.createStereoPanner) {
      panner = ctx.createStereoPanner();
      panner.pan.value = (Math.random() - 0.5) * 1.5;
      panner.connect(this.busSfx);
      panner.connect(this.reverbSend);
      dest = panner;
    }
    for (let i = 0; i < notes; i++) {
      const t = now + i * (0.1 + Math.random() * 0.06);
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const f0 = base * (0.9 + Math.random() * 0.25);
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f0 * (1.18 + Math.random() * 0.2), t + 0.055);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.96, t + 0.13);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.028, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.2);
    }
  }

  /* ---------------------------------------------------------------- *
   *  Per-frame ambience
   * ---------------------------------------------------------------- */

  update(dt, params) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    this._scheduleMusic();

    // wind follows speed
    const speedNorm = Math.max(0, Math.min(1.6, params.speedNorm || 0));
    const boost = params.boost ? 1.35 : 1;
    const windTarget = 0.012 + speedNorm * 0.085 * boost;
    this.windGain.gain.setTargetAtTime(windTarget, now, 0.25);
    this.windFilter.frequency.setTargetAtTime(300 + speedNorm * 680, now, 0.3);
    this.windFilter.Q.setTargetAtTime(0.55 + speedNorm * 0.25, now, 0.3);

    // rain bed
    const rainTarget = params.rain ? 0.075 : 0.0;
    this.rainGain.gain.setTargetAtTime(rainTarget, now, 0.7);
    this.rainFilter.frequency.setTargetAtTime(1500 - speedNorm * 260, now, 0.4);

    // birds in fair daytime weather
    if (params.daylight > 0.55 && !params.rain && !params.night) {
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this._bird();
        this.birdTimer = 2.6 + Math.random() * 5.5;
      }
    } else {
      this.birdTimer = Math.min(this.birdTimer, 1.4);
    }

    // freewheel ticks while coasting
    if (!params.pedaling && (params.speed || 0) > 0.7) {
      this.tickTimer -= dt;
      if (this.tickTimer <= 0) {
        this._tick();
        this.tickTimer = 1 / (4.5 + (params.speed || 0) * 1.05);
      }
    } else {
      this.tickTimer = 0;
    }
  }
}
