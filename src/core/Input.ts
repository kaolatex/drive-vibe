export type TouchControlKey = 'left' | 'right' | 'throttle' | 'brake' | 'handbrake';

export interface InputState {
  /** 0..1 forward accelerator input */
  throttle: number;
  /** 0..1 brake / reverse input */
  brake: number;
  /** -1 (right) to +1 (left), matching Three.js +Y yaw rotation */
  steer: number;
  /** Spacebar handbrake state */
  handbrake: boolean;
}

export interface FreeCamInputState {
  /** -1 (backward) to +1 (forward) */
  forward: number;
  /** -1 (left) to +1 (right) */
  right: number;
  /** -1 (down) to +1 (up) */
  vertical: number;
  /** Shift boost multiplier active while flying */
  boost: boolean;
}

type VoidCallback = () => void;

const PREVENT_DEFAULT_CODES = new Set([
  'Space',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

/**
 * Keyboard input handler for vehicle driving, Admin Free-Cam flight,
 * camera/map/admin hotkeys, and first-interaction audio unlocking.
 */
export class Input {
  private readonly pressedCodes = new Set<string>();
  private readonly touchControls: Record<TouchControlKey, boolean> = {
    left: false,
    right: false,
    throttle: false,
    brake: false,
    handbrake: false,
  };
  private readonly cameraToggleListeners = new Set<VoidCallback>();
  private readonly adminToggleListeners = new Set<VoidCallback>();
  private readonly mapToggleListeners = new Set<VoidCallback>();
  private readonly escapeListeners = new Set<VoidCallback>();
  private readonly firstInteractionListeners = new Set<VoidCallback>();
  private hasInteracted = false;

  private readonly state: InputState = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
  };

  private readonly freeCamState: FreeCamInputState = {
    forward: 0,
    right: 0,
    vertical: 0,
    boost: false,
  };

  constructor() {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('blur', this.handleBlur);
  }

  /** Register a listener invoked when the user presses C to cycle camera views. */
  public onCameraToggle(callback: VoidCallback): () => void {
    this.cameraToggleListeners.add(callback);
    return () => this.cameraToggleListeners.delete(callback);
  }

  /** Register a listener invoked when the user presses F or Tab to toggle Admin Free-Cam. */
  public onAdminToggle(callback: VoidCallback): () => void {
    this.adminToggleListeners.add(callback);
    return () => this.adminToggleListeners.delete(callback);
  }

  /** Register a listener invoked when the user presses M to expand/collapse the Minimap. */
  public onMapToggle(callback: VoidCallback): () => void {
    this.mapToggleListeners.add(callback);
    return () => this.mapToggleListeners.delete(callback);
  }

  /** Register a listener invoked when the user presses Escape. */
  public onEscape(callback: VoidCallback): () => void {
    this.escapeListeners.add(callback);
    return () => this.escapeListeners.delete(callback);
  }

  /** Register a one-shot listener triggered on the very first keyboard or pointer gesture. */
  public onFirstInteraction(callback: VoidCallback): () => void {
    if (this.hasInteracted) {
      callback();
      return () => {};
    }
    this.firstInteractionListeners.add(callback);
    return () => this.firstInteractionListeners.delete(callback);
  }

  /** Updates a virtual touch control button into the same unified InputState as keyboard (DRY). */
  public setTouchControl(control: TouchControlKey, active: boolean): void {
    if (active) {
      this.triggerFirstInteraction();
    }
    this.touchControls[control] = active;
  }

  /** Releases all active touch control inputs cleanly (e.g. when opening Settings or returning to Title). */
  public clearTouchControls(): void {
    this.touchControls.left = false;
    this.touchControls.right = false;
    this.touchControls.throttle = false;
    this.touchControls.brake = false;
    this.touchControls.handbrake = false;
  }

  /** Returns the current normalized driving input snapshot (merged keyboard + multi-touch). */
  public getState(): Readonly<InputState> {
    const throttle =
      this.pressedCodes.has('KeyW') ||
      this.pressedCodes.has('ArrowUp') ||
      this.touchControls.throttle
        ? 1
        : 0;
    const brake =
      this.pressedCodes.has('KeyS') ||
      this.pressedCodes.has('ArrowDown') ||
      this.touchControls.brake
        ? 1
        : 0;
    const left =
      this.pressedCodes.has('KeyA') ||
      this.pressedCodes.has('ArrowLeft') ||
      this.touchControls.left
        ? 1
        : 0;
    const right =
      this.pressedCodes.has('KeyD') ||
      this.pressedCodes.has('ArrowRight') ||
      this.touchControls.right
        ? 1
        : 0;

    this.state.throttle = throttle;
    this.state.brake = brake;
    this.state.steer = left - right;
    this.state.handbrake = this.pressedCodes.has('Space') || this.touchControls.handbrake;

    return this.state;
  }

  /**
   * Returns normalized 6-DOF flight controls for Admin Free-Cam:
   * - WASD / Arrows: horizontal flight
   * - Space / Q: ascend
   * - E / Ctrl: descend (holding Shift alone also descends; Shift + movement boosts speed)
   */
  public getFreeCamState(): Readonly<FreeCamInputState> {
    const fwd =
      (this.pressedCodes.has('KeyW') || this.pressedCodes.has('ArrowUp') ? 1 : 0) -
      (this.pressedCodes.has('KeyS') || this.pressedCodes.has('ArrowDown') ? 1 : 0);
    const right =
      (this.pressedCodes.has('KeyD') || this.pressedCodes.has('ArrowRight') ? 1 : 0) -
      (this.pressedCodes.has('KeyA') || this.pressedCodes.has('ArrowLeft') ? 1 : 0);

    const upPressed = this.pressedCodes.has('Space') || this.pressedCodes.has('KeyQ');
    const downKeyPressed =
      this.pressedCodes.has('KeyE') ||
      this.pressedCodes.has('ControlLeft') ||
      this.pressedCodes.has('ControlRight');
    const shiftPressed =
      this.pressedCodes.has('ShiftLeft') || this.pressedCodes.has('ShiftRight');

    const hasDirectionalInput = fwd !== 0 || right !== 0 || upPressed || downKeyPressed;
    const soloShiftDescend = shiftPressed && !hasDirectionalInput;

    this.freeCamState.forward = fwd;
    this.freeCamState.right = right;
    this.freeCamState.vertical = (upPressed ? 1 : 0) - (downKeyPressed || soloShiftDescend ? 1 : 0);
    this.freeCamState.boost = shiftPressed && hasDirectionalInput;

    return this.freeCamState;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('blur', this.handleBlur);
    this.pressedCodes.clear();
    this.cameraToggleListeners.clear();
    this.adminToggleListeners.clear();
    this.mapToggleListeners.clear();
    this.escapeListeners.clear();
    this.firstInteractionListeners.clear();
  }

  private triggerFirstInteraction(): void {
    if (this.hasInteracted) {
      return;
    }
    this.hasInteracted = true;
    for (const listener of this.firstInteractionListeners) {
      listener();
    }
    this.firstInteractionListeners.clear();
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    this.triggerFirstInteraction();

    if (PREVENT_DEFAULT_CODES.has(event.code)) {
      event.preventDefault();
    }

    if (!event.repeat) {
      if (event.code === 'KeyC') {
        for (const listener of this.cameraToggleListeners) listener();
        return;
      }
      if (event.code === 'KeyF' || event.code === 'Tab') {
        for (const listener of this.adminToggleListeners) listener();
        return;
      }
      if (event.code === 'KeyM') {
        for (const listener of this.mapToggleListeners) listener();
        return;
      }
      if (event.code === 'Escape') {
        for (const listener of this.escapeListeners) listener();
        return;
      }
    }

    this.pressedCodes.add(event.code);
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.pressedCodes.delete(event.code);
  };

  private readonly handlePointerDown = (): void => {
    this.triggerFirstInteraction();
  };

  private readonly handleBlur = (): void => {
    this.pressedCodes.clear();
    this.clearTouchControls();
  };
}
