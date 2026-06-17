import { SensoryProfile } from './sensoryProfile';

/**
 * AudioManager — a fully procedural Web Audio synth for Collapse-mode feedback.
 *
 * There are no audio asset files: every sound is built from oscillators, noise
 * buffers, filters, a waveshaper (distortion) and a feedback delay (echo). This
 * keeps the applet self-contained and lets each sound be parameterised by the
 * per-difficulty SensoryProfile.
 *
 * It is pure feedback — it reads nothing from and writes nothing to game logic,
 * the solver, or the generator. Callers just fire events (fold, merge, …).
 *
 * Browser autoplay policy requires the AudioContext to start from a user
 * gesture, so the graph is created lazily and `resume()` should be called from
 * the first interaction (hover/click).
 */
type Osc = OscillatorType;

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private comp: DynamicsCompressorNode | null = null;
  private _muted = false;
  private readonly _volume = 0.6;

  get muted(): boolean {
    return this._muted;
  }

  private ensure(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC: typeof AudioContext | undefined =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      // A gentle compressor keeps stacked layers from clipping/harshness.
      this.comp = this.ctx.createDynamicsCompressor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this._muted ? 0 : this._volume;
      this.master.connect(this.comp);
      this.comp.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** Call from a user gesture so the AudioContext is allowed to make sound. */
  resume(): void {
    const ctx = this.ensure();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  }

  setMuted(m: boolean): void {
    this._muted = m;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(m ? 0 : this._volume, this.ctx.currentTime, 0.01);
    }
  }

  // -------------------------------------------------------------------------
  // Synth primitives
  // -------------------------------------------------------------------------

  private now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  /** A short exponential AD envelope (no sustain — these are one-shots). */
  private envGain(start: number, peak: number, attack: number, decay: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + attack + decay);
    return g;
  }

  private makeNoise(dur: number): AudioBufferSourceNode {
    const ctx = this.ctx!;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    return src;
  }

  /** A soft-clipping waveshaper for grit/instability (amount 0–1). */
  private shaper(amount: number): WaveShaperNode {
    const ws = this.ctx!.createWaveShaper();
    const n = 256;
    const curve = new Float32Array(n);
    const k = amount * 120;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }
    ws.curve = curve;
    ws.oversample = '2x';
    return ws;
  }

  /** A single enveloped oscillator blip. */
  private blip(freq: number, when: number, dur: number, type: Osc, gain: number, dest: AudioNode, detune = 0): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, when);
    if (detune) osc.detune.setValueAtTime(detune, when);
    const g = this.envGain(when, gain, 0.004, dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(when);
    osc.stop(when + dur + 0.06);
  }

  // -------------------------------------------------------------------------
  // Game-event sounds
  // -------------------------------------------------------------------------

  /**
   * Piece-placement click. Collapse mode is fold-only so this is unused there,
   * but it completes the AudioManager API (Classic mode could call it). Pitch
   * varies per shape index.
   */
  placement(shapeIndex = 0): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    this.resume();
    const t = this.now() + 0.001;
    const base = 320 + (shapeIndex % 8) * 26;
    this.blip(base, t, 0.06, 'triangle', 0.22, this.master);
    this.blip(base * 2, t, 0.025, 'sine', 0.07, this.master); // click overtone
  }

  /**
   * Fold activation. Easy/Normal: a clean filtered-noise whoosh. Hard/Expert:
   * extra detuned tonal layers + a rising tension tone + light distortion/echo.
   * Insane: heavy distortion, wide detune and a multi-tap echo → unstable.
   */
  fold(p: SensoryProfile): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    this.resume();
    const t = this.now() + 0.001;

    // Build the (optional) echo + distortion bus the layers feed into.
    let dest: AudioNode = this.master;
    if (p.foldEcho > 0) {
      const delay = ctx.createDelay(0.5);
      delay.delayTime.value = 0.13;
      const fb = ctx.createGain();
      fb.gain.value = Math.min(0.65, p.foldEcho);
      const wet = ctx.createGain();
      wet.gain.value = p.foldEcho;
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(wet);
      wet.connect(this.master);
      const pre = ctx.createGain();
      pre.connect(this.master); // dry
      pre.connect(delay); // wet
      dest = pre;
    }
    if (p.foldDistortion > 0) {
      const ws = this.shaper(p.foldDistortion);
      ws.connect(dest);
      dest = ws;
    }

    // Whoosh: white noise swept through a band of lowpass.
    const noise = this.makeNoise(0.55);
    const bp = ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.18);
    bp.frequency.exponentialRampToValueAtTime(500, t + 0.45);
    const ng = this.envGain(t, 0.22, 0.02, 0.45);
    noise.connect(bp);
    bp.connect(ng);
    ng.connect(dest);
    noise.start(t);
    noise.stop(t + 0.6);

    // Tonal layers, optionally rising (tension) and detuned (instability).
    const baseFreq = 180 * p.masterTone;
    for (let i = 0; i < p.foldLayers; i++) {
      const f = baseFreq * (1 + i * 0.5);
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sawtooth' : 'sine';
      osc.detune.setValueAtTime((Math.random() * 2 - 1) * p.foldDetune, t);
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.linearRampToValueAtTime(f * (1 + 0.6 * p.foldRise), t + 0.4);
      const g = this.envGain(t, 0.05 + 0.1 / p.foldLayers, 0.03, 0.42);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.5);
    }
  }

  /**
   * Collapse/merge — a satisfying pop/click CHAIN. Base pitch rises with the
   * number of merges; each pop in the chain steps up; the combo stacks harmonic
   * layers (a fifth, then an octave) that grow with the combo count.
   */
  merge(count: number, combo: number, p: SensoryProfile): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    this.resume();
    const t0 = this.now() + 0.001;
    const n = Math.max(1, count);
    const base = (300 + Math.min(n, 12) * 30) * p.masterTone;
    const pops = Math.min(n, 16);
    for (let i = 0; i < pops; i++) {
      const when = t0 + i * 0.045;
      const f = base * Math.pow(2, i / 12); // rising chain
      this.blip(f, when, 0.07, 'triangle', 0.16, this.master);
      if (combo >= 1) this.blip(f * 1.5, when, 0.06, 'sine', 0.04 + Math.min(combo, 6) * 0.012, this.master);
      if (combo >= 3) this.blip(f * 2, when, 0.05, 'sine', 0.03 + Math.min(combo, 6) * 0.008, this.master);
    }
  }

  /**
   * Low-quality / no-progress move. NOT an error beep — a muted, lowpassed tone
   * that sags and never resolves (an "incomplete" feeling).
   */
  badMove(p: SensoryProfile): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    this.resume();
    const t = this.now() + 0.001;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    lp.connect(this.master);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180 * p.masterTone, t);
    osc.frequency.linearRampToValueAtTime(140 * p.masterTone, t + 0.18);
    const g = this.envGain(t, 0.14, 0.02, 0.22);
    osc.connect(g);
    g.connect(lp);
    osc.start(t);
    osc.stop(t + 0.32);
  }

  /** Progressive combo rhythm layer — gains body (hat, then bass) as combo grows. */
  comboStep(n: number, p: SensoryProfile): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    this.resume();
    const t = this.now() + 0.001;
    this.blip((600 + n * 40) * p.masterTone, t, 0.04, 'square', 0.05, this.master);
    if (n >= 2) {
      const noise = this.makeNoise(0.06);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6000;
      const g = this.envGain(t, 0.05, 0.002, 0.05);
      noise.connect(hp);
      hp.connect(g);
      g.connect(this.master);
      noise.start(t);
      noise.stop(t + 0.09);
    }
    if (n >= 4) this.blip(110 * p.masterTone, t, 0.12, 'sine', 0.1, this.master);
  }

  /** Victory arpeggio + pad. */
  win(p: SensoryProfile): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    this.resume();
    const t = this.now() + 0.001;
    const root = 392 * p.masterTone; // G
    [1, 1.25, 1.5, 2].forEach((m, i) => this.blip(root * m, t + i * 0.09, 0.3, 'triangle', 0.16, this.master!));
    this.blip(root, t, 0.7, 'sine', 0.07, this.master);
    this.blip(root * 1.5, t, 0.7, 'sine', 0.05, this.master);
  }

  /** Down/loss cue (used by the obstacle-tier stuck screen if it appears). */
  lose(p: SensoryProfile): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    this.resume();
    const t = this.now() + 0.001;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    lp.connect(this.master);
    const root = 330 * p.masterTone;
    [1, 0.84, 0.67].forEach((m, i) => this.blip(root * m, t + i * 0.14, 0.4, 'sawtooth', 0.12, lp));
  }
}
