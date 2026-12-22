/**
 * Shared DRY Multi-Touch & Sliding-Steer Pointer Controller for Drive Vibe.
 * Reused across both In-Game Mobile Touch GUI (`HUD.ts`) and Wireless Smartphone Cockpit
 * (`PhoneControllerView.ts`) to guarantee consistent ergonomics, independent multi-touch
 * `pointerId` tracking, seamless sliding across Left/Right steer pads, and zero stuck pedals.
 */
export interface TouchPadControllerOptions<TKey extends string> {
  onChange: (key: TKey, active: boolean) => void;
}

interface ActivePointerEntry<TKey extends string> {
  key: TKey;
  btn: HTMLButtonElement;
  slidingGroup?: SlidingGroupRecord<TKey>;
}

interface SlidingGroupRecord<TKey extends string> {
  container: HTMLElement;
  buttons: Array<{ key: TKey; el: HTMLButtonElement }>;
}

export class TouchPadController<TKey extends string> {
  private readonly onChange: (key: TKey, active: boolean) => void;
  private readonly activePointers = new Map<number, ActivePointerEntry<TKey>>();
  private readonly boundButtons = new Map<HTMLButtonElement, TKey>();
  private readonly slidingGroups: SlidingGroupRecord<TKey>[] = [];
  private readonly buttonToSlidingGroup = new Map<HTMLButtonElement, SlidingGroupRecord<TKey>>();
  private readonly keyActiveState = new Map<TKey, boolean>();

  constructor(options: TouchPadControllerOptions<TKey>) {
    this.onChange = options.onChange;
    window.addEventListener('blur', this.handleWindowReset);
    window.addEventListener('pagehide', this.handleWindowReset);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  /**
   * Binds standard independent multi-touch buttons (e.g., GAS, BRK, HB) with per-pointerId capture.
   */
  public bindButtons(buttons: readonly HTMLButtonElement[], dataAttr: string): void {
    for (const btn of buttons) {
      const key = btn.dataset[dataAttr] as TKey | undefined;
      if (!key) continue;
      this.boundButtons.set(btn, key);
      btn.addEventListener('pointerdown', this.handleButtonDown);
      btn.addEventListener('pointerup', this.handlePointerEnd);
      btn.addEventListener('pointercancel', this.handlePointerEnd);
      btn.addEventListener('lostpointercapture', this.handlePointerEnd);
      btn.addEventListener('contextmenu', this.preventContextMenu);
    }
  }

  /**
   * Binds a Left/Right steering button cluster with seamless Sliding Touch:
   * dragging a single thumb horizontally from ◄ across to ► switches steering direction smoothly
   * without lifting the finger (matching CarX Street / GRID Autosport ergonomics).
   */
  public bindSlidingSteerGroup(
    container: HTMLElement,
    buttons: readonly HTMLButtonElement[],
    dataAttr: string,
  ): void {
    const entries: Array<{ key: TKey; el: HTMLButtonElement }> = [];
    for (const el of buttons) {
      const key = el.dataset[dataAttr] as TKey | undefined;
      if (!key) continue;
      entries.push({ key, el });
    }
    if (entries.length === 0) return;

    const record: SlidingGroupRecord<TKey> = { container, buttons: entries };
    this.slidingGroups.push(record);

    for (const item of entries) {
      this.boundButtons.set(item.el, item.key);
      this.buttonToSlidingGroup.set(item.el, record);
      item.el.addEventListener('pointerdown', this.handleSlidingDown);
      item.el.addEventListener('pointermove', this.handleSlidingMove);
      item.el.addEventListener('pointerup', this.handlePointerEnd);
      item.el.addEventListener('pointercancel', this.handlePointerEnd);
      item.el.addEventListener('lostpointercapture', this.handlePointerEnd);
      item.el.addEventListener('contextmenu', this.preventContextMenu);
    }
  }

  public isActive(key: TKey): boolean {
    return this.keyActiveState.get(key) === true;
  }

  /** Immediately releases every active pointer & emits `false` for all pressed controls (zero stuck throttle). */
  public releaseAll(): void {
    if (this.activePointers.size === 0 && this.keyActiveState.size === 0) return;

    for (const entry of this.activePointers.values()) {
      entry.btn.classList.remove('is-pressed');
    }
    this.activePointers.clear();

    for (const [key, wasActive] of this.keyActiveState) {
      if (wasActive) {
        this.keyActiveState.set(key, false);
        this.onChange(key, false);
      }
    }
    for (const group of this.slidingGroups) {
      for (const item of group.buttons) {
        item.el.classList.remove('is-pressed');
      }
    }
  }

  public dispose(): void {
    this.releaseAll();
    window.removeEventListener('blur', this.handleWindowReset);
    window.removeEventListener('pagehide', this.handleWindowReset);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    for (const btn of this.boundButtons.keys()) {
      btn.removeEventListener('pointerdown', this.handleButtonDown);
      btn.removeEventListener('pointerdown', this.handleSlidingDown);
      btn.removeEventListener('pointermove', this.handleSlidingMove);
      btn.removeEventListener('pointerup', this.handlePointerEnd);
      btn.removeEventListener('pointercancel', this.handlePointerEnd);
      btn.removeEventListener('lostpointercapture', this.handlePointerEnd);
      btn.removeEventListener('contextmenu', this.preventContextMenu);
    }

    this.boundButtons.clear();
    this.buttonToSlidingGroup.clear();
    this.slidingGroups.length = 0;
    this.keyActiveState.clear();
  }

  private syncKeyStates(): void {
    const activeSet = new Set<TKey>();
    for (const entry of this.activePointers.values()) {
      activeSet.add(entry.key);
    }

    // Update pressed visual classes across all bound buttons
    for (const [btn, key] of this.boundButtons) {
      btn.classList.toggle('is-pressed', activeSet.has(key));
    }

    // Emit state transitions only when a key's boolean state actually flips
    const allKeys = new Set<TKey>([...this.keyActiveState.keys(), ...activeSet]);
    for (const key of allKeys) {
      const next = activeSet.has(key);
      const prev = this.keyActiveState.get(key) === true;
      if (next !== prev) {
        this.keyActiveState.set(key, next);
        this.onChange(key, next);
      }
    }
  }

  /** Hit-tests `(clientX, clientY)` against a sliding steering cluster with generous outer thumb padding. */
  private hitTestSlidingGroup(
    group: SlidingGroupRecord<TKey>,
    clientX: number,
    clientY: number,
  ): { key: TKey; el: HTMLButtonElement } | null {
    const padY = 36;
    const padX = 24;
    let closest: { key: TKey; el: HTMLButtonElement } | null = null;
    let closestDistX = Infinity;

    for (const item of group.buttons) {
      const rect = item.el.getBoundingClientRect();
      if (clientY < rect.top - padY || clientY > rect.bottom + padY) continue;
      if (clientX >= rect.left - 8 && clientX <= rect.right + 8) {
        return item;
      }
      if (clientX >= rect.left - padX && clientX <= rect.right + padX) {
        const cx = (rect.left + rect.right) * 0.5;
        const d = Math.abs(clientX - cx);
        if (d < closestDistX) {
          closestDistX = d;
          closest = item;
        }
      }
    }
    return closest;
  }

  private readonly handleButtonDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const btn = event.currentTarget;
    if (!(btn instanceof HTMLButtonElement)) return;
    const key = this.boundButtons.get(btn);
    if (!key) return;

    event.preventDefault();
    try {
      btn.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events
    }

    this.activePointers.set(event.pointerId, { key, btn });
    this.syncKeyStates();
  };

  private readonly handleSlidingDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const btn = event.currentTarget;
    if (!(btn instanceof HTMLButtonElement)) return;
    const key = this.boundButtons.get(btn);
    const group = this.buttonToSlidingGroup.get(btn);
    if (!key || !group) return;

    event.preventDefault();
    try {
      btn.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events
    }

    this.activePointers.set(event.pointerId, { key, btn, slidingGroup: group });
    this.syncKeyStates();
  };

  private readonly handleSlidingMove = (event: PointerEvent): void => {
    const entry = this.activePointers.get(event.pointerId);
    if (!entry || !entry.slidingGroup) return;

    event.preventDefault();
    const hit = this.hitTestSlidingGroup(entry.slidingGroup, event.clientX, event.clientY);
    if (hit && hit.key !== entry.key) {
      entry.key = hit.key;
      entry.btn = hit.el;
      this.syncKeyStates();
    }
  };

  private readonly handlePointerEnd = (event: PointerEvent): void => {
    if (!this.activePointers.has(event.pointerId)) return;
    this.activePointers.delete(event.pointerId);
    this.syncKeyStates();
  };

  private readonly handleWindowReset = (): void => {
    this.releaseAll();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.releaseAll();
    }
  };

  private readonly preventContextMenu = (event: Event): void => {
    event.preventDefault();
  };
}
