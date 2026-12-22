export interface EngineCallbacks {
  /** Deterministic fixed-timestep update for physics simulation. */
  onFixedUpdate: (fixedDt: number) => void;
  /** Variable-timestep update for visuals, camera, audio, HUD, and rendering. */
  onRenderUpdate: (dt: number, alpha: number) => void;
  /** Invoked whenever the viewport dimensions change. */
  onResize?: (width: number, height: number) => void;
}

export interface EngineOptions {
  /** Fixed simulation timestep in seconds (default: 1 / 60). */
  fixedTimestep?: number;
  /** Upper bound for frame deltaTime in seconds to prevent spiral-of-death on tab switch (default: 0.1). */
  maxDeltaTime?: number;
  /** Maximum physics sub-steps executed per rendered frame (default: 5). */
  maxSubSteps?: number;
}

/**
 * Core game loop implementing a fixed-timestep accumulator for physics,
 * deltaTime clamping, and responsive viewport resize handling.
 */
export class Engine {
  private readonly callbacks: EngineCallbacks;
  private readonly fixedTimestep: number;
  private readonly maxDeltaTime: number;
  private readonly maxSubSteps: number;

  private rafId: number | null = null;
  private running = false;
  private lastTimestamp = 0;
  private accumulator = 0;

  constructor(callbacks: EngineCallbacks, options: EngineOptions = {}) {
    this.callbacks = callbacks;
    this.fixedTimestep = options.fixedTimestep ?? 1 / 60;
    this.maxDeltaTime = options.maxDeltaTime ?? 0.05;
    this.maxSubSteps = options.maxSubSteps ?? 5;

    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTimestamp = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private readonly tick = (timestamp: number): void => {
    if (!this.running) return;

    const rawDt = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;

    // Clamp delta time to keep simulation stable after tab switch or frame hiccups
    const dt = Math.min(Math.max(rawDt, 0), this.maxDeltaTime);
    this.accumulator += dt;

    let steps = 0;
    while (this.accumulator >= this.fixedTimestep && steps < this.maxSubSteps) {
      this.callbacks.onFixedUpdate(this.fixedTimestep);
      this.accumulator -= this.fixedTimestep;
      steps++;
    }

    // Discard excess accumulated time if we hit the substep cap
    if (steps >= this.maxSubSteps) {
      this.accumulator = 0;
    }

    const alpha = this.accumulator / this.fixedTimestep;
    this.callbacks.onRenderUpdate(dt, alpha);

    this.rafId = requestAnimationFrame(this.tick);
  };

  private readonly handleResize = (): void => {
    this.callbacks.onResize?.(window.innerWidth, window.innerHeight);
  };

  private readonly handleVisibilityChange = (): void => {
    if (!document.hidden) {
      this.lastTimestamp = performance.now();
      this.accumulator = 0;
    }
  };
}
