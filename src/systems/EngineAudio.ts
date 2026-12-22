import type { VehicleAudioConfig } from '../data/vehicles/types';

/**
 * Decoupled audio telemetry contract.
 * EngineAudio strictly depends on this telemetry snapshot and VehicleAudioConfig,
 * never on VehiclePhysics or Three.js internals.
 */
export interface EngineAudioTelemetry {
  rpm: number;
  maxRpm: number;
  throttle: number;
  speed: number;
  gearChanged: boolean;
  isDrifting: boolean;
  /** Signed chassis drift angle in degrees (used for smooth tire screech pitch & volume) */
  driftAngle: number;
}

export type AudioPlaybackMode = 'locked' | 'sample' | 'synth';

interface SampleLayer {
  source: AudioBufferSourceNode;
  gain: GainNode;
  baseRpm: number;
}

interface SynthNodes {
  primaryOsc: OscillatorNode;
  subOsc: OscillatorNode;
  primaryGain: GainNode;
  subGain: GainNode;
}

interface ActiveOneShot {
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
}

const WIND_START_SPEED_KMH = 80;
const WIND_MAX_SPEED_KMH = 260;
const BACKFIRE_RPM_RATIO = 0.65;

/**
 * Decoupled Web Audio API engine sound system.
 * - Multi-sample RPM crossfading (idle / mid / high) + procedural synth fallback.
 * - On-load vs off-load low-pass filter modulation.
 * - Turbo spool whine & BOV flutter on gear shifts.
 * - Exhaust backfire / crackle pops on sudden high-RPM throttle lift (> 65% redline).
 * - Speed-reactive bandpass wind noise layer above 80 KM/H + tire drift screech.
 * - Click-free mute / master volume controls and leak-free AudioNode disposal.
 */
export class EngineAudio {
  private readonly config: VehicleAudioConfig;

  private ctx: AudioContext | null = null;
  private mode: AudioPlaybackMode = 'locked';
  private initialized = false;
  private disposed = false;

  // User-controlled mix state
  private muted = false;
  private paused = false;
  private masterVolume: number;

  // Shared master & engine bus nodes
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // Sample mode nodes
  private sampleLayers: { idle: SampleLayer; mid: SampleLayer; high: SampleLayer } | null = null;
  private bovBuffer: AudioBuffer | null = null;

  // Fallback synth nodes
  private synthNodes: SynthNodes | null = null;

  // Auxiliary layers (turbo, drift, wind)
  private noiseBuffer: AudioBuffer | null = null;

  private turboOsc: OscillatorNode | null = null;
  private turboFilter: BiquadFilterNode | null = null;
  private turboGain: GainNode | null = null;

  private driftSource: AudioBufferSourceNode | null = null;
  private driftFilter: BiquadFilterNode | null = null;
  private driftHarmonicFilter: BiquadFilterNode | null = null;
  private driftHarmonicGain: GainNode | null = null;
  private driftLfo: OscillatorNode | null = null;
  private driftLfoGain: GainNode | null = null;
  private driftGain: GainNode | null = null;

  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Track active one-shot bursts (BOV, backfire pops) so dispose() cleans them cleanly
  private readonly activeOneShots = new Set<ActiveOneShot>();

  // Internal audio modulation state
  private boostLevel = 0;
  private smoothedLoad = 0;
  private peakRecentThrottle = 0;
  private lastBovTime = 0;
  private lastBackfireTime = 0;

  constructor(config: VehicleAudioConfig) {
    this.config = config;
    this.masterVolume = this.clamp(config.masterVolume, 0, 1.5);
  }

  public getMode(): AudioPlaybackMode {
    return this.mode;
  }

  private static sharedCtx: AudioContext | null = null;

  private static getSharedAudioContext(): AudioContext | null {
    if (EngineAudio.sharedCtx && EngineAudio.sharedCtx.state !== 'closed') {
      return EngineAudio.sharedCtx;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    EngineAudio.sharedCtx = new AudioCtx();
    return EngineAudio.sharedCtx;
  }

  private readonly handleVisibilityChange = (): void => {
    if (!this.ctx || this.disposed) return;
    if (document.hidden) {
      if (this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    } else if (this.initialized && !this.paused) {
      const state: string = this.ctx.state;
      if (state === 'suspended' || state === 'interrupted') {
        void this.ctx.resume().catch(() => {});
      }
    }
  };

  public isMuted(): boolean {
    return this.muted;
  }

  public getMasterVolume(): number {
    return this.masterVolume;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain();
  }

  /** Silences all continuous loops immediately while paused (Settings / Title / Admin Free-Cam). */
  public setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused && this.ctx && this.ctx.state === 'running') {
      const now = this.ctx.currentTime;
      this.engineGain?.gain.setTargetAtTime(0, now, 0.025);
      this.turboGain?.gain.setTargetAtTime(0, now, 0.025);
      this.windGain?.gain.setTargetAtTime(0, now, 0.025);
      this.driftGain?.gain.setTargetAtTime(0, now, 0.015);
      this.driftHarmonicGain?.gain.setTargetAtTime(0, now, 0.015);
      this.driftLfoGain?.gain.setTargetAtTime(0, now, 0.015);
    }
  }

  public setMasterVolume(vol: number): void {
    this.masterVolume = this.clamp(vol, 0, 1.5);
    this.applyMasterGain();
  }

  /**
   * Unlocks the shared browser AudioContext on the first user gesture, starts the
   * procedural fallback immediately for zero-latency feedback, and attempts
   * to load configured `.wav`/`.mp3` engine samples asynchronously.
   */
  public unlock(): void {
    if (this.disposed) return;

    if (!this.ctx) {
      const shared = EngineAudio.getSharedAudioContext();
      if (!shared) return;
      this.ctx = shared;
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    const state: string = this.ctx.state;
    if (state === 'suspended' || state === 'interrupted') {
      void this.ctx.resume().catch(() => {});
    }

    if (!this.initialized) {
      this.initialized = true;
      this.setupMasterGraph(this.ctx);
      this.startFallbackSynth(this.ctx);
      void this.tryLoadSamples(this.ctx);
    }
  }

  /** Updates engine pitch, crossfades, filter load, turbo, backfire, wind, and drift audio. */
  public update(telemetry: Readonly<EngineAudioTelemetry>, dt: number): void {
    if (
      this.paused ||
      !this.ctx ||
      !this.engineFilter ||
      !this.engineGain ||
      this.ctx.state !== 'running'
    ) {
      return;
    }

    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const now = this.ctx.currentTime;
    const maxRpm = Math.max(telemetry.maxRpm, 1000);
    const rpm = Math.max(telemetry.rpm, 400);
    const rpmRatio = this.clamp(rpm / maxRpm, 0, 1);
    const rpmNorm = this.clamp((rpm - 600) / (maxRpm - 600), 0, 1);
    const throttle = this.clamp(telemetry.throttle, 0, 1);

    // Smooth throttle load for natural filter sweep between on-load & coasting
    this.smoothedLoad += (throttle - this.smoothedLoad) * (1 - Math.exp(-12 * safeDt));

    // On-load (bright, open) vs Off-load (darker, muffled coasting) low-pass modulation
    const offLoadCutoff = 520 + rpmNorm * 1350;
    const onLoadCutoff = 2100 + rpmNorm * 6200;
    const targetCutoff = offLoadCutoff + (onLoadCutoff - offLoadCutoff) * this.smoothedLoad;
    this.engineFilter.frequency.setTargetAtTime(targetCutoff, now, 0.03);
    this.engineFilter.Q.setTargetAtTime(1.1 + this.smoothedLoad * 1.9, now, 0.04);

    // Overall engine level responds to both RPM and throttle load
    const targetEngineGain = (0.38 + rpmNorm * 0.28) * (0.62 + this.smoothedLoad * 0.45);
    this.engineGain.gain.setTargetAtTime(targetEngineGain, now, 0.035);

    if (this.mode === 'sample' && this.sampleLayers) {
      this.updateSampleLayers(rpm, now);
    } else if (this.mode === 'synth' && this.synthNodes) {
      this.updateFallbackSynth(rpm, rpmNorm, now);
    }

    // Turbo spool & BOV flutter on gear shifts
    if (this.config.hasTurbo) {
      this.updateTurbo(rpmNorm, throttle, telemetry.gearChanged, safeDt, now);
    }

    // Exhaust backfire / overrun pops on abrupt throttle lift above 65% redline
    this.updateExhaustBackfire(rpmRatio, throttle, safeDt, now);

    // Multi-band resonant tire screech modulated smoothly by drift angle & speed
    this.updateDriftAudio(telemetry.isDrifting, telemetry.driftAngle, telemetry.speed, now);

    // Aerodynamic wind rush fading in above 80 KM/H
    this.updateWindAudio(telemetry.speed, now);
  }

  /**
   * Stops, disconnects, and releases every Web Audio node cleanly
   * so vehicle switching never leaks audio resources or overlapping loops.
   * Leaves the shared AudioContext alive to avoid exhausting iOS Safari's context limit.
   */
  public dispose(): void {
    this.disposed = true;
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    this.stopFallbackSynth();
    this.stopSampleLayers();
    this.stopAllOneShots();

    // Disconnect and stop turbo layer
    this.safeStopSource(this.turboOsc);
    this.safeDisconnect(this.turboOsc);
    this.safeDisconnect(this.turboFilter);
    this.safeDisconnect(this.turboGain);
    this.turboOsc = null;
    this.turboFilter = null;
    this.turboGain = null;

    // Disconnect and stop tire drift screech layer
    this.safeStopSource(this.driftSource);
    this.safeStopSource(this.driftLfo);
    this.safeDisconnect(this.driftSource);
    this.safeDisconnect(this.driftLfo);
    this.safeDisconnect(this.driftLfoGain);
    this.safeDisconnect(this.driftFilter);
    this.safeDisconnect(this.driftHarmonicFilter);
    this.safeDisconnect(this.driftHarmonicGain);
    this.safeDisconnect(this.driftGain);
    this.driftSource = null;
    this.driftLfo = null;
    this.driftLfoGain = null;
    this.driftFilter = null;
    this.driftHarmonicFilter = null;
    this.driftHarmonicGain = null;
    this.driftGain = null;

    // Disconnect and stop wind noise layer
    this.safeStopSource(this.windSource);
    this.safeDisconnect(this.windSource);
    this.safeDisconnect(this.windFilter);
    this.safeDisconnect(this.windGain);
    this.windSource = null;
    this.windFilter = null;
    this.windGain = null;

    // Disconnect shared engine & master bus nodes
    this.safeDisconnect(this.engineFilter);
    this.safeDisconnect(this.engineGain);
    this.safeDisconnect(this.compressor);
    this.safeDisconnect(this.masterGain);
    this.engineFilter = null;
    this.engineGain = null;
    this.compressor = null;
    this.masterGain = null;

    this.noiseBuffer = null;
    this.bovBuffer = null;
    this.ctx = null;

    this.initialized = false;
    this.mode = 'locked';
  }

  private applyMasterGain(): void {
    if (!this.masterGain || !this.ctx) return;
    const targetGain = this.muted ? 0 : this.masterVolume * 0.45;
    if (this.ctx.state === 'running') {
      this.masterGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.02);
    } else {
      this.masterGain.gain.value = targetGain;
    }
  }

  private setupMasterGraph(ctx: AudioContext): void {
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.masterVolume * 0.45;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -12;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.005;
    this.compressor.release.value = 0.12;

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 900;
    this.engineFilter.Q.value = 1.4;

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.001;

    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.compressor);
    this.compressor.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    // Pre-generate shared white noise buffer for wind, tire screech, backfire & procedural BOV
    this.noiseBuffer = this.createNoiseBuffer(ctx, 2.5);
    this.setupDriftLayer(ctx);
    this.setupWindLayer(ctx);

    if (this.config.hasTurbo) {
      this.setupTurboSpoolLayer(ctx);
    }
  }

  private setupTurboSpoolLayer(ctx: AudioContext): void {
    if (!this.masterGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 1400;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2400;
    filter.Q.value = 3.0;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start();

    this.turboOsc = osc;
    this.turboFilter = filter;
    this.turboGain = gain;
  }

  private setupDriftLayer(ctx: AudioContext): void {
    if (!this.masterGain || !this.noiseBuffer) return;

    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;

    // Primary resonant rubber screech band (~1.0 - 1.9 kHz)
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1120;
    filter.Q.value = 8.5;

    // Secondary high-frequency harmonic squeal (~2.1 - 3.1 kHz) for realistic flexing tire howl
    const harmonicFilter = ctx.createBiquadFilter();
    harmonicFilter.type = 'bandpass';
    harmonicFilter.frequency.value = 2280;
    harmonicFilter.Q.value = 11.0;

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0;

    // Subtle organic pitch shimmer so sustained drifts don't sound static
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 7.2;

    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    source.connect(filter);
    source.connect(harmonicFilter);
    filter.connect(gain);
    harmonicFilter.connect(harmonicGain);
    harmonicGain.connect(this.masterGain);
    gain.connect(this.masterGain);

    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfoGain.connect(harmonicFilter.frequency);

    source.start();
    lfo.start();

    this.driftSource = source;
    this.driftFilter = filter;
    this.driftHarmonicFilter = harmonicFilter;
    this.driftHarmonicGain = harmonicGain;
    this.driftLfo = lfo;
    this.driftLfoGain = lfoGain;
    this.driftGain = gain;
  }

  private setupWindLayer(ctx: AudioContext): void {
    if (!this.masterGain || !this.noiseBuffer) return;

    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.85;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    source.start();

    this.windSource = source;
    this.windFilter = filter;
    this.windGain = gain;
  }

  private startFallbackSynth(ctx: AudioContext): void {
    if (!this.engineFilter || this.synthNodes) return;

    const primaryOsc = ctx.createOscillator();
    primaryOsc.type = 'sawtooth';
    primaryOsc.frequency.value = 45;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 22.5;

    const primaryGain = ctx.createGain();
    primaryGain.gain.value = 0.55;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.65;

    primaryOsc.connect(primaryGain);
    subOsc.connect(subGain);
    primaryGain.connect(this.engineFilter);
    subGain.connect(this.engineFilter);

    primaryOsc.start();
    subOsc.start();

    this.synthNodes = { primaryOsc, subOsc, primaryGain, subGain };
    this.mode = 'synth';
  }

  private stopFallbackSynth(): void {
    if (!this.synthNodes) return;
    const { primaryOsc, subOsc, primaryGain, subGain } = this.synthNodes;
    this.safeStopSource(primaryOsc);
    this.safeStopSource(subOsc);
    this.safeDisconnect(primaryOsc);
    this.safeDisconnect(subOsc);
    this.safeDisconnect(primaryGain);
    this.safeDisconnect(subGain);
    this.synthNodes = null;
  }

  private async tryLoadSamples(ctx: AudioContext): Promise<void> {
    const { samples, baseRpms } = this.config;

    const [idleBuf, midBuf, highBuf, bovBuf] = await Promise.all([
      this.fetchAndDecodeAudio(ctx, samples.idle),
      this.fetchAndDecodeAudio(ctx, samples.mid),
      this.fetchAndDecodeAudio(ctx, samples.high),
      samples.bov ? this.fetchAndDecodeAudio(ctx, samples.bov) : Promise.resolve(null),
    ]);

    if (this.disposed || this.ctx !== ctx || !this.engineFilter) return;

    if (bovBuf) {
      this.bovBuffer = bovBuf;
    }

    if (!idleBuf || !midBuf || !highBuf) {
      // Keep running clean procedural fallback synth when samples are not yet provided
      return;
    }

    this.stopFallbackSynth();

    this.sampleLayers = {
      idle: this.createSampleLayer(ctx, idleBuf, baseRpms.idle),
      mid: this.createSampleLayer(ctx, midBuf, baseRpms.mid),
      high: this.createSampleLayer(ctx, highBuf, baseRpms.high),
    };
    this.mode = 'sample';
  }

  private createSampleLayer(
    ctx: AudioContext,
    buffer: AudioBuffer,
    baseRpm: number,
  ): SampleLayer {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    source.connect(gain);
    if (this.engineFilter) {
      gain.connect(this.engineFilter);
    }
    source.start();

    return { source, gain, baseRpm: Math.max(baseRpm, 300) };
  }

  private stopSampleLayers(): void {
    if (!this.sampleLayers) return;
    const layers = [this.sampleLayers.idle, this.sampleLayers.mid, this.sampleLayers.high];
    for (const layer of layers) {
      this.safeStopSource(layer.source);
      this.safeDisconnect(layer.source);
      this.safeDisconnect(layer.gain);
    }
    this.sampleLayers = null;
  }

  private async fetchAndDecodeAudio(
    ctx: AudioContext,
    url: string,
  ): Promise<AudioBuffer | null> {
    try {
      const response = await fetch(url);
      if (!response.ok) return null;

      // Guard against SPA/Vite fallback returning index.html for missing assets
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        return null;
      }

      const arrayBuffer = await response.arrayBuffer();
      if (this.disposed || arrayBuffer.byteLength < 64) return null;

      return await ctx.decodeAudioData(arrayBuffer);
    } catch {
      return null;
    }
  }

  private updateSampleLayers(rpm: number, now: number): void {
    if (!this.sampleLayers) return;
    const { idle, mid, high } = this.sampleLayers;

    let idleWeight = 0;
    let midWeight = 0;
    let highWeight = 0;

    if (rpm <= idle.baseRpm) {
      idleWeight = 1;
    } else if (rpm < mid.baseRpm) {
      const t = (rpm - idle.baseRpm) / Math.max(mid.baseRpm - idle.baseRpm, 1);
      idleWeight = Math.cos(t * Math.PI * 0.5);
      midWeight = Math.sin(t * Math.PI * 0.5);
    } else if (rpm < high.baseRpm) {
      const t = (rpm - mid.baseRpm) / Math.max(high.baseRpm - mid.baseRpm, 1);
      midWeight = Math.cos(t * Math.PI * 0.5);
      highWeight = Math.sin(t * Math.PI * 0.5);
    } else {
      highWeight = 1;
    }

    idle.gain.gain.setTargetAtTime(idleWeight, now, 0.03);
    mid.gain.gain.setTargetAtTime(midWeight, now, 0.03);
    high.gain.gain.setTargetAtTime(highWeight, now, 0.03);

    idle.source.playbackRate.setTargetAtTime(this.clamp(rpm / idle.baseRpm, 0.4, 2.4), now, 0.025);
    mid.source.playbackRate.setTargetAtTime(this.clamp(rpm / mid.baseRpm, 0.4, 2.4), now, 0.025);
    high.source.playbackRate.setTargetAtTime(this.clamp(rpm / high.baseRpm, 0.4, 2.4), now, 0.025);
  }

  private updateFallbackSynth(rpm: number, rpmNorm: number, now: number): void {
    if (!this.synthNodes) return;

    const cylinders = this.config.cylinders ?? 4;
    const fundamentalHz = Math.max((rpm / 60) * (cylinders * 0.5), 24);

    this.synthNodes.primaryOsc.frequency.setTargetAtTime(fundamentalHz, now, 0.02);
    this.synthNodes.subOsc.frequency.setTargetAtTime(fundamentalHz * 0.5, now, 0.02);

    const primaryLevel = 0.42 + rpmNorm * 0.32 + this.smoothedLoad * 0.22;
    const subLevel = 0.72 - rpmNorm * 0.22;
    this.synthNodes.primaryGain.gain.setTargetAtTime(primaryLevel, now, 0.03);
    this.synthNodes.subGain.gain.setTargetAtTime(subLevel, now, 0.03);
  }

  private updateTurbo(
    rpmNorm: number,
    throttle: number,
    gearChanged: boolean,
    dt: number,
    now: number,
  ): void {
    const targetBoost = throttle > 0.25 && rpmNorm > 0.22 ? throttle * rpmNorm : 0;
    const boostRate = targetBoost > this.boostLevel ? 3.5 : 5.5;
    this.boostLevel += (targetBoost - this.boostLevel) * (1 - Math.exp(-boostRate * dt));

    if (this.turboOsc && this.turboGain) {
      const spoolFreq = 1600 + this.boostLevel * 3200 + rpmNorm * 1100;
      this.turboOsc.frequency.setTargetAtTime(spoolFreq, now, 0.04);
      this.turboGain.gain.setTargetAtTime(this.boostLevel * 0.045, now, 0.05);
    }

    if (gearChanged && this.boostLevel > 0.22 && now - this.lastBovTime > 0.25) {
      this.lastBovTime = now;
      this.triggerBovFlutter(this.boostLevel, now);
      this.boostLevel *= 0.25;
    }
  }

  /**
   * Detects sudden throttle lift above 65% redline RPM and fires a randomized
   * sequence of 1–3 crisp exhaust backfire pops/crackles.
   */
  private updateExhaustBackfire(
    rpmRatio: number,
    throttle: number,
    dt: number,
    now: number,
  ): void {
    // Track short-term peak throttle so a sharp release from high load is detected cleanly
    if (throttle > this.peakRecentThrottle) {
      this.peakRecentThrottle = throttle;
    } else {
      this.peakRecentThrottle = Math.max(0, this.peakRecentThrottle - dt * 2.2);
    }

    const abruptLift = this.peakRecentThrottle > 0.55 && throttle < 0.16;
    if (abruptLift && rpmRatio >= BACKFIRE_RPM_RATIO && now - this.lastBackfireTime > 0.55) {
      this.lastBackfireTime = now;
      this.peakRecentThrottle = 0;

      // Probabilistic firing (82% chance) with 1-3 staggered crackle pops
      if (Math.random() < 0.82) {
        const popCount = 1 + Math.floor(Math.random() * 3);
        let delay = 0.03 + Math.random() * 0.05;
        for (let i = 0; i < popCount; i++) {
          const strength = (0.65 + Math.random() * 0.35) * (1 - i * 0.16);
          this.scheduleBackfirePop(now + delay, strength);
          delay += 0.055 + Math.random() * 0.095;
        }
      }
    }
  }

  private scheduleBackfirePop(startTime: number, strength: number): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer) return;

    const duration = 0.055 + Math.random() * 0.045;

    // Sharp exhaust crack (bandpass-filtered noise impulse)
    const noiseSource = this.ctx.createBufferSource();
    noiseSource.buffer = this.noiseBuffer;

    const crackFilter = this.ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    crackFilter.frequency.setValueAtTime(620 + Math.random() * 520, startTime);
    crackFilter.Q.value = 1.6;

    const crackGain = this.ctx.createGain();
    const crackPeak = 0.42 * strength;
    crackGain.gain.setValueAtTime(0.0001, startTime);
    crackGain.gain.linearRampToValueAtTime(crackPeak, startTime + 0.004);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    // Low-end muffler thump (fast pitch-drop sine/triangle burst)
    const thumpOsc = this.ctx.createOscillator();
    thumpOsc.type = 'triangle';
    thumpOsc.frequency.setValueAtTime(165 + Math.random() * 45, startTime);
    thumpOsc.frequency.exponentialRampToValueAtTime(42, startTime + duration);

    const thumpGain = this.ctx.createGain();
    const thumpPeak = 0.36 * strength;
    thumpGain.gain.setValueAtTime(0.0001, startTime);
    thumpGain.gain.linearRampToValueAtTime(thumpPeak, startTime + 0.003);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    noiseSource.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(this.compressor);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(this.compressor);

    const record: ActiveOneShot = {
      sources: [noiseSource, thumpOsc],
      nodes: [noiseSource, crackFilter, crackGain, thumpOsc, thumpGain],
    };
    this.activeOneShots.add(record);

    noiseSource.onended = () => {
      this.cleanupOneShot(record);
    };

    const offset = Math.random() * 1.4;
    noiseSource.start(startTime, offset, duration + 0.02);
    thumpOsc.start(startTime);
    thumpOsc.stop(startTime + duration + 0.02);
  }

  private triggerBovFlutter(intensity: number, now: number): void {
    if (!this.ctx || !this.masterGain) return;

    if (this.bovBuffer) {
      const source = this.ctx.createBufferSource();
      source.buffer = this.bovBuffer;
      const gain = this.ctx.createGain();
      gain.gain.value = this.clamp(intensity * 0.55, 0.15, 0.65);
      source.connect(gain);
      gain.connect(this.masterGain);

      const record: ActiveOneShot = {
        sources: [source],
        nodes: [source, gain],
      };
      this.activeOneShots.add(record);
      source.onended = () => this.cleanupOneShot(record);
      source.start(now);
      return;
    }

    if (!this.noiseBuffer) return;

    const duration = 0.28;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400 + intensity * 1200, now);
    filter.frequency.exponentialRampToValueAtTime(950, now + duration);
    filter.Q.value = 5.5;

    const gain = this.ctx.createGain();
    const peak = 0.18 * this.clamp(intensity, 0.3, 1.0);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.02);
    gain.gain.linearRampToValueAtTime(peak * 0.2, now + 0.07);
    gain.gain.linearRampToValueAtTime(peak * 0.72, now + 0.11);
    gain.gain.linearRampToValueAtTime(peak * 0.15, now + 0.17);
    gain.gain.linearRampToValueAtTime(peak * 0.42, now + 0.21);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    const record: ActiveOneShot = {
      sources: [source],
      nodes: [source, filter, gain],
    };
    this.activeOneShots.add(record);
    source.onended = () => this.cleanupOneShot(record);

    source.start(now);
    source.stop(now + duration + 0.02);
  }

  private updateDriftAudio(
    isDrifting: boolean,
    driftAngleDeg: number,
    speedKmh: number,
    now: number,
  ): void {
    if (!this.driftGain || !this.driftFilter) return;

    // Immediately hush tire screech when paused or nearly stationary
    if (this.paused || speedKmh < 8) {
      this.driftGain.gain.setTargetAtTime(0, now, 0.015);
      this.driftHarmonicGain?.gain.setTargetAtTime(0, now, 0.015);
      this.driftLfoGain?.gain.setTargetAtTime(0, now, 0.02);
      return;
    }

    const absAngle = Math.abs(driftAngleDeg);
    const angleNorm = this.clamp((absAngle - 5.5) / 38, 0, 1);
    const speedNorm = this.clamp((speedKmh - 12) / 88, 0, 1);
    const active = isDrifting && absAngle >= 5.5;

    const intensity = active
      ? Math.pow(angleNorm, 0.82) * (0.3 + speedNorm * 0.7)
      : 0;

    const targetGain = intensity * 0.165;
    const targetHarmonicGain = intensity * intensity * 0.072;
    const targetBaseFreq = 1080 + speedNorm * 460 + angleNorm * 380;
    const targetHarmFreq = 2160 + speedNorm * 580 + angleNorm * 480;
    const targetLfoDepth = active ? 28 + intensity * 72 : 0;

    const ampTimeConst = active ? 0.06 : 0.115;
    this.driftGain.gain.setTargetAtTime(targetGain, now, ampTimeConst);
    this.driftHarmonicGain?.gain.setTargetAtTime(targetHarmonicGain, now, ampTimeConst);
    this.driftFilter.frequency.setTargetAtTime(targetBaseFreq, now, 0.075);
    this.driftHarmonicFilter?.frequency.setTargetAtTime(targetHarmFreq, now, 0.075);
    this.driftLfoGain?.gain.setTargetAtTime(targetLfoDepth, now, 0.06);
  }

  /**
   * Aerodynamic wind rush layer that remains silent below 80 KM/H
   * and gradually rises in volume and brightness at highway/high speeds.
   */
  private updateWindAudio(speedKmh: number, now: number): void {
    if (!this.windGain || !this.windFilter) return;

    const windNorm = this.clamp(
      (speedKmh - WIND_START_SPEED_KMH) / (WIND_MAX_SPEED_KMH - WIND_START_SPEED_KMH),
      0,
      1,
    );
    // Quadratic ramp feels natural as aerodynamic drag scales with v^2
    const targetGain = windNorm * windNorm * 0.26;
    const targetFreq = 320 + windNorm * 820;

    this.windGain.gain.setTargetAtTime(targetGain, now, 0.09);
    this.windFilter.frequency.setTargetAtTime(targetFreq, now, 0.09);
  }

  private cleanupOneShot(record: ActiveOneShot): void {
    if (!this.activeOneShots.has(record)) return;
    this.activeOneShots.delete(record);
    for (const node of record.nodes) {
      this.safeDisconnect(node);
    }
  }

  private stopAllOneShots(): void {
    for (const record of Array.from(this.activeOneShots)) {
      for (const src of record.sources) {
        src.onended = null;
        this.safeStopSource(src);
      }
      for (const node of record.nodes) {
        this.safeDisconnect(node);
      }
    }
    this.activeOneShots.clear();
  }

  private safeStopSource(source: AudioScheduledSourceNode | null): void {
    if (!source) return;
    try {
      source.stop();
    } catch {
      // Ignore already-stopped or unstarted nodes
    }
  }

  private safeDisconnect(node: AudioNode | null): void {
    if (!node) return;
    try {
      node.disconnect();
    } catch {
      // Ignore already-disconnected nodes
    }
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleCount = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
  }
}
