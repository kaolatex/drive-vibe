import type { TouchControlKey } from '../core/Input';
import { LIGHTING_PRESET_ORDER, type LightingPresetId } from '../core/LightingPresets';
import type { GraphicsQuality } from '../core/Scene';
import { MAP_MODE_ORDER, type MapMode } from '../data/maps/blosmConfig';
import type { WorldLoadStatus } from '../world/WorldManager';

export type ScreenMode = 'title' | 'playing';

export interface HudVehicleOption {
  id: string;
  name: string;
  category: string;
}

export interface HudCallbacks {
  onPlay?: () => void;
  onBackToTitle?: () => void;
  onSettingsOpenChange?: (open: boolean) => void;
  onSelectVehicle?: (vehicleId: string) => void;
  onSelectLighting?: (preset: LightingPresetId) => void;
  onSelectMapMode?: (mode: MapMode) => void;
  onToggleMute?: () => void;
  onMasterVolumeChange?: (volume: number) => void;
  onTogglePointerLock?: () => void;
  onToggleAdminMode?: () => void;
  onToggleMobileGui?: (enabled: boolean) => void;
  onSelectGraphicsQuality?: (quality: GraphicsQuality) => void;
  onTouchControl?: (control: TouchControlKey, active: boolean) => void;
}

export interface HudTelemetry {
  screenMode: ScreenMode;
  vehicleId: string;
  vehicleName: string;
  vehicleCategory: string;
  speedKmh: number;
  gearDisplay: string;
  rpm: number;
  maxRpm: number;
  isDrifting: boolean;
  isMuted: boolean;
  masterVolume: number;
  isPointerLocked: boolean;
  isAdminMode: boolean;
  adminFlySpeed: number;
  lightingPreset: LightingPresetId;
  mapMode: MapMode;
  worldStatus: WorldLoadStatus;
  mobileGuiEnabled: boolean;
  graphicsQuality: GraphicsQuality;
}

const APP_VERSION_LABEL = `v${__APP_VERSION__}`;

const GRAPHICS_OPTIONS: readonly { id: GraphicsQuality; label: string }[] = [
  { id: 'low', label: 'LOW' },
  { id: 'med', label: 'MED' },
  { id: 'high', label: 'HIGH' },
];

const GEAR_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v2.4M12 19.1v2.4M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M2.5 12h2.4M19.1 12h2.4M4.9 19.1l1.7-1.7M17.4 6.6l1.7-1.7"/></svg>`;

/**
 * Minimalist Monochrome UI & Telemetry Controller:
 * - Real-time Title Screen (`DRIVE VIBE`, `PLAY`, disabled `ONLINE` w/ Coming Soon badge, `SETTINGS`)
 * - Ultra-clean In-Game HUD (bottom-right telemetry cluster + top-right Settings gear button only)
 * - Unified Settings Modal (Vehicle, Lighting, Audio/Volume, No Cursor, Admin Free-Cam, Mobile GUI, Graphics, Back to Title)
 * - Multi-touch Mobile GUI overlay with safe-area support and zero scroll/zoom interference
 */
export class HUD {
  private readonly root: HTMLDivElement;
  private readonly callbacks: HudCallbacks;

  // Title Screen elements
  private readonly titleLayerEl: HTMLElement;
  private readonly titlePlayBtn: HTMLButtonElement;
  private readonly titleSettingsBtn: HTMLButtonElement;
  private readonly titleVehicleNameEl: HTMLElement;
  private readonly titleVehicleMetaEl: HTMLElement;

  // Minimal In-Game HUD elements
  private readonly inGameLayerEl: HTMLElement;
  private readonly settingsTriggerBtn: HTMLButtonElement;
  private readonly adminPillEl: HTMLElement;
  private readonly speedValueEl: HTMLElement;
  private readonly gearValueEl: HTMLElement;
  private readonly rpmValueEl: HTMLElement;
  private readonly rpmFillEl: HTMLElement;
  private readonly driftBadgeEl: HTMLElement;
  private readonly telemetryBoxEl: HTMLElement;

  // Unified Settings Modal elements
  private readonly settingsBackdropEl: HTMLElement;
  private readonly settingsCloseBtn: HTMLButtonElement;
  private readonly backToTitleBtn: HTMLButtonElement;
  private readonly vehicleGroupEl: HTMLElement;
  private readonly lightingGroupEl: HTMLElement;
  private readonly mapModeGroupEl: HTMLElement;
  private readonly mapStatusEl: HTMLElement;
  private readonly graphicsGroupEl: HTMLElement;
  private readonly muteToggleBtn: HTMLButtonElement;
  private readonly volumeSliderEl: HTMLInputElement;
  private readonly volumeValueEl: HTMLElement;
  private readonly pointerLockBtn: HTMLButtonElement;
  private readonly adminModeBtn: HTMLButtonElement;
  private readonly mobileGuiBtn: HTMLButtonElement;

  private readonly vehicleButtonMap = new Map<string, HTMLButtonElement>();
  private readonly lightingButtonMap = new Map<LightingPresetId, HTMLButtonElement>();
  private readonly mapModeButtonMap = new Map<MapMode, HTMLButtonElement>();
  private readonly graphicsButtonMap = new Map<GraphicsQuality, HTMLButtonElement>();

  // Multi-touch Mobile GUI elements & active pointer tracking
  private readonly touchLayerEl: HTMLElement;
  private readonly touchButtonElements: HTMLButtonElement[] = [];
  private readonly activePointers = new Map<number, { control: TouchControlKey; btn: HTMLButtonElement }>();

  // State caches to minimize per-frame DOM writes
  private settingsOpen = false;
  private lastScreenMode: ScreenMode | null = null;
  private lastVehicleId = '';
  private lastVehicleName = '';
  private lastVehicleCategory = '';
  private lastSpeedText = '';
  private lastGearText = '';
  private lastRpmText = '';
  private lastDrifting = false;
  private lastRedline = false;
  private lastMuted: boolean | null = null;
  private lastVolumePct = -1;
  private lastPointerLocked: boolean | null = null;
  private lastAdminMode: boolean | null = null;
  private lastAdminSpeed = -1;
  private lastLightingPreset: LightingPresetId | null = null;
  private lastMapMode: MapMode | null = null;
  private lastWorldStatus: WorldLoadStatus | null = null;
  private lastMobileGui: boolean | null = null;
  private lastGraphicsQuality: GraphicsQuality | null = null;

  constructor(
    container: HTMLElement,
    vehicles: readonly HudVehicleOption[],
    callbacks: HudCallbacks = {},
  ) {
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'ui-root';
    this.root.innerHTML = `
      <!-- 1. REAL-TIME TITLE SCREEN OVERLAY -->
      <section class="title-screen" data-ui="title-screen" aria-label="Drive Vibe Title Screen">
        <div class="title-vignette"></div>
        <div class="title-panel">
          <div class="title-eyebrow">BANGSAEN COAST · CHONBURI</div>
          <h1 class="title-logo">DRIVE<br/>VIBE</h1>
          <div class="title-divider"></div>

          <nav class="title-menu" aria-label="Main menu">
            <button type="button" class="title-btn title-btn-primary" data-ui="play-btn">
              <span class="title-btn-label">PLAY</span>
              <span class="title-btn-arrow">→</span>
            </button>

            <button
              type="button"
              class="title-btn title-btn-disabled"
              disabled
              aria-disabled="true"
              title="Online multiplayer coming soon"
            >
              <span class="title-btn-label">ONLINE</span>
              <span class="title-soon-badge">COMING SOON · เร็วๆ นี้</span>
            </button>

            <button type="button" class="title-btn title-btn-secondary" data-ui="title-settings-btn">
              <span class="title-btn-label">SETTINGS</span>
              <span class="title-btn-icon">${GEAR_SVG}</span>
            </button>
          </nav>
        </div>

        <div class="title-showcase-tag">
          <span class="title-showcase-kicker">SHOWCASE VEHICLE</span>
          <span class="title-showcase-name" data-ui="title-vehicle-name">—</span>
          <span class="title-showcase-meta" data-ui="title-vehicle-meta">—</span>
        </div>

        <div class="title-version">${APP_VERSION_LABEL}</div>
      </section>

      <!-- 2. ULTRA-CLEAN IN-GAME HUD -->
      <div class="hud-overlay" data-ui="ingame-hud" hidden>
        <div class="hud-top-right">
          <div class="hud-admin-pill" data-ui="admin-pill" hidden>ADMIN FLY · F TO EXIT</div>
          <button
            type="button"
            class="hud-settings-btn"
            data-ui="settings-trigger"
            aria-label="Open Settings"
            title="Settings (Esc)"
          >
            ${GEAR_SVG}
            <span class="hud-settings-label">SETTINGS</span>
          </button>
        </div>

        <div class="hud-bottom-right" data-ui="telemetry-box">
          <div class="hud-top-telemetry">
            <div class="hud-speed-block">
              <span class="hud-speed-value" data-hud="speed">0</span>
              <span class="hud-speed-unit">KM/H</span>
            </div>
            <div class="hud-gear-block">
              <span class="hud-gear-label">GEAR</span>
              <span class="hud-gear-value" data-hud="gear">1</span>
            </div>
          </div>

          <div class="hud-rpm-section">
            <div class="hud-rpm-bar">
              <div class="hud-rpm-fill" data-hud="rpm-fill"></div>
              <div class="hud-rpm-redline-mark"></div>
            </div>
            <div class="hud-rpm-footer">
              <span class="hud-rpm-value" data-hud="rpm">850 RPM</span>
              <span class="hud-drift-badge" data-hud="drift">DRIFT</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 3. MULTI-TOUCH MOBILE GUI OVERLAY -->
      <div class="mobile-controls" data-ui="mobile-controls" hidden aria-label="Touch driving controls">
        <div class="mobile-cluster mobile-cluster-left">
          <button type="button" class="touch-pad touch-steer" data-touch="left" aria-label="Steer left">◄</button>
          <button type="button" class="touch-pad touch-steer" data-touch="right" aria-label="Steer right">►</button>
        </div>
        <div class="mobile-cluster mobile-cluster-right">
          <button type="button" class="touch-pad touch-hb" data-touch="handbrake" aria-label="Handbrake">HB</button>
          <button type="button" class="touch-pad touch-brake" data-touch="brake" aria-label="Brake or Reverse">BRK</button>
          <button type="button" class="touch-pad touch-gas" data-touch="throttle" aria-label="Accelerate">GAS</button>
        </div>
      </div>

      <!-- 4. UNIFIED SETTINGS MODAL -->
      <div class="settings-backdrop" data-ui="settings-backdrop" hidden>
        <div class="settings-modal" role="dialog" aria-modal="true" aria-label="Drive Vibe Settings">
          <header class="settings-header">
            <div class="settings-title-wrap">
              <span class="settings-eyebrow">DRIVE VIBE · ${APP_VERSION_LABEL}</span>
              <h2 class="settings-title">SETTINGS</h2>
            </div>
            <button type="button" class="settings-close-btn" data-ui="settings-close" aria-label="Close Settings">
              CLOSE · ESC
            </button>
          </header>

          <div class="settings-body">
            <div class="settings-section">
              <div class="settings-label">VEHICLE</div>
              <div class="settings-segmented" data-ui="settings-vehicles" role="group" aria-label="Select vehicle"></div>
            </div>

            <div class="settings-section">
              <div class="settings-label">LIGHTING / ENVIRONMENT</div>
              <div class="settings-segmented" data-ui="settings-lighting" role="group" aria-label="Select lighting preset"></div>
            </div>

            <div class="settings-section">
              <div class="settings-label-row">
                <span class="settings-label">MAP SOURCE (EXPERIMENTAL)</span>
                <span class="settings-value-readout" data-ui="map-status">OSM</span>
              </div>
              <div class="settings-segmented" data-ui="settings-map-mode" role="group" aria-label="Select map source"></div>
            </div>

            <div class="settings-section">
              <div class="settings-label-row">
                <span class="settings-label">AUDIO</span>
                <span class="settings-value-readout" data-ui="volume-value">100%</span>
              </div>
              <div class="settings-audio-row">
                <button type="button" class="settings-toggle-btn" data-ui="settings-mute" aria-pressed="false">
                  SOUND: ON
                </button>
                <input
                  type="range"
                  class="settings-slider"
                  data-ui="volume-slider"
                  min="0"
                  max="100"
                  step="1"
                  value="100"
                  aria-label="Master Volume"
                />
              </div>
            </div>

            <div class="settings-section">
              <div class="settings-label">CAMERA &amp; CONTROLS</div>
              <div class="settings-toggle-grid">
                <button type="button" class="settings-toggle-btn" data-ui="settings-cursor" aria-pressed="false">
                  NO CURSOR: OFF
                </button>
                <button type="button" class="settings-toggle-btn" data-ui="settings-admin" aria-pressed="false">
                  ADMIN FREE-CAM: OFF
                </button>
              </div>
            </div>

            <div class="settings-section">
              <div class="settings-label">MOBILE / TOUCH</div>
              <button type="button" class="settings-toggle-btn settings-toggle-full" data-ui="settings-mobile" aria-pressed="false">
                MOBILE GUI: OFF
              </button>
            </div>

            <div class="settings-section">
              <div class="settings-label">GRAPHICS QUALITY</div>
              <div class="settings-segmented" data-ui="settings-graphics" role="group" aria-label="Select graphics quality"></div>
            </div>
          </div>

          <footer class="settings-footer">
            <button type="button" class="settings-footer-btn settings-back-btn" data-ui="back-to-title" hidden>
              ← BACK TO TITLE
            </button>
            <span class="settings-shortcuts-hint">C CAM · M MAP · F ADMIN · ESC MENU</span>
          </footer>
        </div>
      </div>
    `;

    container.appendChild(this.root);

    // Bind DOM references
    this.titleLayerEl = this.query('[data-ui="title-screen"]');
    this.titlePlayBtn = this.query('[data-ui="play-btn"]') as HTMLButtonElement;
    this.titleSettingsBtn = this.query('[data-ui="title-settings-btn"]') as HTMLButtonElement;
    this.titleVehicleNameEl = this.query('[data-ui="title-vehicle-name"]');
    this.titleVehicleMetaEl = this.query('[data-ui="title-vehicle-meta"]');

    this.inGameLayerEl = this.query('[data-ui="ingame-hud"]');
    this.settingsTriggerBtn = this.query('[data-ui="settings-trigger"]') as HTMLButtonElement;
    this.adminPillEl = this.query('[data-ui="admin-pill"]');
    this.telemetryBoxEl = this.query('[data-ui="telemetry-box"]');
    this.speedValueEl = this.query('[data-hud="speed"]');
    this.gearValueEl = this.query('[data-hud="gear"]');
    this.rpmValueEl = this.query('[data-hud="rpm"]');
    this.rpmFillEl = this.query('[data-hud="rpm-fill"]');
    this.driftBadgeEl = this.query('[data-hud="drift"]');

    this.settingsBackdropEl = this.query('[data-ui="settings-backdrop"]');
    this.settingsCloseBtn = this.query('[data-ui="settings-close"]') as HTMLButtonElement;
    this.backToTitleBtn = this.query('[data-ui="back-to-title"]') as HTMLButtonElement;
    this.vehicleGroupEl = this.query('[data-ui="settings-vehicles"]');
    this.lightingGroupEl = this.query('[data-ui="settings-lighting"]');
    this.mapModeGroupEl = this.query('[data-ui="settings-map-mode"]');
    this.mapStatusEl = this.query('[data-ui="map-status"]');
    this.graphicsGroupEl = this.query('[data-ui="settings-graphics"]');
    this.muteToggleBtn = this.query('[data-ui="settings-mute"]') as HTMLButtonElement;
    this.volumeSliderEl = this.query('[data-ui="volume-slider"]') as HTMLInputElement;
    this.volumeValueEl = this.query('[data-ui="volume-value"]');
    this.pointerLockBtn = this.query('[data-ui="settings-cursor"]') as HTMLButtonElement;
    this.adminModeBtn = this.query('[data-ui="settings-admin"]') as HTMLButtonElement;
    this.mobileGuiBtn = this.query('[data-ui="settings-mobile"]') as HTMLButtonElement;
    this.touchLayerEl = this.query('[data-ui="mobile-controls"]');

    this.populateVehicleButtons(vehicles);
    this.populateLightingButtons();
    this.populateMapModeButtons();
    this.populateGraphicsButtons();
    this.bindTouchButtons();

    this.titlePlayBtn.addEventListener('click', this.handlePlayClick);
    this.titleSettingsBtn.addEventListener('click', this.handleOpenSettingsClick);
    this.settingsTriggerBtn.addEventListener('click', this.handleOpenSettingsClick);
    this.settingsCloseBtn.addEventListener('click', this.handleCloseSettingsClick);
    this.settingsBackdropEl.addEventListener('click', this.handleBackdropClick);
    this.backToTitleBtn.addEventListener('click', this.handleBackToTitleClick);
    this.muteToggleBtn.addEventListener('click', this.handleMuteClick);
    this.volumeSliderEl.addEventListener('input', this.handleVolumeInput);
    this.pointerLockBtn.addEventListener('click', this.handlePointerLockClick);
    this.adminModeBtn.addEventListener('click', this.handleAdminClick);
    this.mobileGuiBtn.addEventListener('click', this.handleMobileGuiClick);
  }

  public isSettingsOpen(): boolean {
    return this.settingsOpen;
  }

  public setSettingsOpen(open: boolean): void {
    if (this.settingsOpen === open) return;
    this.settingsOpen = open;
    this.settingsBackdropEl.hidden = !open;
    if (open) {
      this.releaseAllTouchPointers();
    }
    this.syncTouchOverlayVisibility();
    this.callbacks.onSettingsOpenChange?.(open);
  }

  public toggleSettings(): void {
    this.setSettingsOpen(!this.settingsOpen);
  }

  public update(data: Readonly<HudTelemetry>): void {
    // 1. Screen mode visibility (Title Screen vs In-Game HUD)
    if (data.screenMode !== this.lastScreenMode) {
      this.lastScreenMode = data.screenMode;
      const isTitle = data.screenMode === 'title';
      this.titleLayerEl.hidden = !isTitle;
      this.inGameLayerEl.hidden = isTitle;
      this.backToTitleBtn.hidden = isTitle;
      if (isTitle) {
        this.releaseAllTouchPointers();
      }
      this.syncTouchOverlayVisibility();
    }

    // 2. Title Showcase vehicle badge
    if (data.vehicleName !== this.lastVehicleName) {
      this.lastVehicleName = data.vehicleName;
      this.titleVehicleNameEl.textContent = data.vehicleName;
    }
    if (data.vehicleCategory !== this.lastVehicleCategory) {
      this.lastVehicleCategory = data.vehicleCategory;
      this.titleVehicleMetaEl.textContent = data.vehicleCategory;
    }

    // 3. Settings Modal selections
    if (data.vehicleId !== this.lastVehicleId) {
      this.lastVehicleId = data.vehicleId;
      for (const [id, btn] of this.vehicleButtonMap) {
        const active = id === data.vehicleId;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }

    if (data.lightingPreset !== this.lastLightingPreset) {
      this.lastLightingPreset = data.lightingPreset;
      for (const [id, btn] of this.lightingButtonMap) {
        const active = id === data.lightingPreset;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }

    if (data.mapMode !== this.lastMapMode || data.worldStatus !== this.lastWorldStatus) {
      this.lastMapMode = data.mapMode;
      this.lastWorldStatus = data.worldStatus;
      for (const [mode, btn] of this.mapModeButtonMap) {
        const active = mode === data.mapMode;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
      this.mapStatusEl.textContent =
        data.worldStatus === 'loading'
          ? 'LOADING...'
          : data.worldStatus === 'blosm-missing'
            ? 'NO GLB · GRID FALLBACK'
            : data.worldStatus === 'fallback-grid'
              ? 'GRID FALLBACK'
              : data.mapMode.toUpperCase();
    }

    if (data.graphicsQuality !== this.lastGraphicsQuality) {
      this.lastGraphicsQuality = data.graphicsQuality;
      for (const [id, btn] of this.graphicsButtonMap) {
        const active = id === data.graphicsQuality;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }

    if (data.isMuted !== this.lastMuted) {
      this.lastMuted = data.isMuted;
      this.muteToggleBtn.textContent = data.isMuted ? 'SOUND: MUTED' : 'SOUND: ON';
      this.muteToggleBtn.classList.toggle('is-muted', data.isMuted);
      this.muteToggleBtn.classList.toggle('is-active', !data.isMuted);
      this.muteToggleBtn.setAttribute('aria-pressed', String(!data.isMuted));
    }

    const volumePct = Math.round(data.masterVolume * 100);
    if (volumePct !== this.lastVolumePct) {
      this.lastVolumePct = volumePct;
      this.volumeValueEl.textContent = `${volumePct}%`;
      if (Number(this.volumeSliderEl.value) !== volumePct) {
        this.volumeSliderEl.value = String(volumePct);
      }
    }

    if (data.isPointerLocked !== this.lastPointerLocked) {
      this.lastPointerLocked = data.isPointerLocked;
      this.pointerLockBtn.textContent = data.isPointerLocked
        ? 'NO CURSOR: ON'
        : 'NO CURSOR: OFF';
      this.pointerLockBtn.classList.toggle('is-active', data.isPointerLocked);
      this.pointerLockBtn.setAttribute('aria-pressed', String(data.isPointerLocked));
    }

    if (data.isAdminMode !== this.lastAdminMode || Math.round(data.adminFlySpeed) !== this.lastAdminSpeed) {
      this.lastAdminMode = data.isAdminMode;
      this.lastAdminSpeed = Math.round(data.adminFlySpeed);
      this.adminModeBtn.textContent = data.isAdminMode
        ? 'ADMIN FREE-CAM: ON'
        : 'ADMIN FREE-CAM: OFF';
      this.adminModeBtn.classList.toggle('is-active', data.isAdminMode);
      this.adminModeBtn.setAttribute('aria-pressed', String(data.isAdminMode));
      this.adminPillEl.hidden = !data.isAdminMode;
      if (data.isAdminMode) {
        this.adminPillEl.textContent = `ADMIN FLY (${this.lastAdminSpeed} M/S) · F EXIT`;
      }
    }

    if (data.mobileGuiEnabled !== this.lastMobileGui) {
      this.lastMobileGui = data.mobileGuiEnabled;
      this.mobileGuiBtn.textContent = data.mobileGuiEnabled
        ? 'MOBILE GUI: ON'
        : 'MOBILE GUI: OFF';
      this.mobileGuiBtn.classList.toggle('is-active', data.mobileGuiEnabled);
      this.mobileGuiBtn.setAttribute('aria-pressed', String(data.mobileGuiEnabled));
      this.telemetryBoxEl.classList.toggle('is-mobile-lifted', data.mobileGuiEnabled);
      if (!data.mobileGuiEnabled) {
        this.releaseAllTouchPointers();
      }
      this.syncTouchOverlayVisibility();
    }

    // 4. In-Game Telemetry (only update DOM when visible & value changed)
    if (data.screenMode !== 'playing') return;

    const speedText = String(Math.round(data.speedKmh));
    if (speedText !== this.lastSpeedText) {
      this.lastSpeedText = speedText;
      this.speedValueEl.textContent = speedText;
    }

    if (data.gearDisplay !== this.lastGearText) {
      this.lastGearText = data.gearDisplay;
      this.gearValueEl.textContent = data.gearDisplay;
    }

    const rpmRounded = Math.round(data.rpm / 10) * 10;
    const rpmText = `${rpmRounded} RPM`;
    if (rpmText !== this.lastRpmText) {
      this.lastRpmText = rpmText;
      this.rpmValueEl.textContent = rpmText;
    }

    const rpmRatio = Math.min(Math.max(data.rpm / Math.max(data.maxRpm, 1), 0), 1);
    this.rpmFillEl.style.transform = `scaleX(${rpmRatio.toFixed(4)})`;

    const isRedline = rpmRatio >= 0.88;
    if (isRedline !== this.lastRedline) {
      this.lastRedline = isRedline;
      this.rpmFillEl.classList.toggle('is-redline', isRedline);
    }

    if (data.isDrifting !== this.lastDrifting) {
      this.lastDrifting = data.isDrifting;
      this.driftBadgeEl.classList.toggle('is-active', data.isDrifting);
    }
  }

  public dispose(): void {
    this.releaseAllTouchPointers();
    this.titlePlayBtn.removeEventListener('click', this.handlePlayClick);
    this.titleSettingsBtn.removeEventListener('click', this.handleOpenSettingsClick);
    this.settingsTriggerBtn.removeEventListener('click', this.handleOpenSettingsClick);
    this.settingsCloseBtn.removeEventListener('click', this.handleCloseSettingsClick);
    this.settingsBackdropEl.removeEventListener('click', this.handleBackdropClick);
    this.backToTitleBtn.removeEventListener('click', this.handleBackToTitleClick);
    this.muteToggleBtn.removeEventListener('click', this.handleMuteClick);
    this.volumeSliderEl.removeEventListener('input', this.handleVolumeInput);
    this.pointerLockBtn.removeEventListener('click', this.handlePointerLockClick);
    this.adminModeBtn.removeEventListener('click', this.handleAdminClick);
    this.mobileGuiBtn.removeEventListener('click', this.handleMobileGuiClick);
    this.vehicleGroupEl.removeEventListener('click', this.handleVehicleClick);
    this.lightingGroupEl.removeEventListener('click', this.handleLightingClick);
    this.mapModeGroupEl.removeEventListener('click', this.handleMapModeClick);
    this.graphicsGroupEl.removeEventListener('click', this.handleGraphicsClick);

    for (const btn of this.touchButtonElements) {
      btn.removeEventListener('pointerdown', this.handleTouchPointerDown);
      btn.removeEventListener('pointerup', this.handleTouchPointerUp);
      btn.removeEventListener('pointercancel', this.handleTouchPointerUp);
      btn.removeEventListener('lostpointercapture', this.handleTouchPointerUp);
      btn.removeEventListener('contextmenu', this.preventContextMenu);
    }

    this.vehicleButtonMap.clear();
    this.lightingButtonMap.clear();
    this.mapModeButtonMap.clear();
    this.graphicsButtonMap.clear();
    this.touchButtonElements.length = 0;
    this.root.remove();
  }

  private populateVehicleButtons(vehicles: readonly HudVehicleOption[]): void {
    this.vehicleGroupEl.textContent = '';
    this.vehicleButtonMap.clear();
    for (const vehicle of vehicles) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-seg-btn';
      btn.dataset.vehicleId = vehicle.id;
      btn.textContent = vehicle.name;
      btn.title = `${vehicle.name} — ${vehicle.category}`;
      btn.setAttribute('aria-pressed', 'false');
      this.vehicleGroupEl.appendChild(btn);
      this.vehicleButtonMap.set(vehicle.id, btn);
    }
    this.vehicleGroupEl.addEventListener('click', this.handleVehicleClick);
  }

  private populateLightingButtons(): void {
    this.lightingGroupEl.textContent = '';
    this.lightingButtonMap.clear();
    for (const id of LIGHTING_PRESET_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-seg-btn';
      btn.dataset.lightingId = id;
      btn.textContent = id.toUpperCase();
      btn.setAttribute('aria-pressed', 'false');
      this.lightingGroupEl.appendChild(btn);
      this.lightingButtonMap.set(id, btn);
    }
    this.lightingGroupEl.addEventListener('click', this.handleLightingClick);
  }

  private populateMapModeButtons(): void {
    this.mapModeGroupEl.textContent = '';
    this.mapModeButtonMap.clear();
    for (const mode of MAP_MODE_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-seg-btn';
      btn.dataset.mapMode = mode;
      btn.textContent = mode.toUpperCase();
      btn.setAttribute('aria-pressed', 'false');
      this.mapModeGroupEl.appendChild(btn);
      this.mapModeButtonMap.set(mode, btn);
    }
    this.mapModeGroupEl.addEventListener('click', this.handleMapModeClick);
  }

  private populateGraphicsButtons(): void {
    this.graphicsGroupEl.textContent = '';
    this.graphicsButtonMap.clear();
    for (const opt of GRAPHICS_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'settings-seg-btn';
      btn.dataset.qualityId = opt.id;
      btn.textContent = opt.label;
      btn.setAttribute('aria-pressed', 'false');
      this.graphicsGroupEl.appendChild(btn);
      this.graphicsButtonMap.set(opt.id, btn);
    }
    this.graphicsGroupEl.addEventListener('click', this.handleGraphicsClick);
  }

  private bindTouchButtons(): void {
    const buttons = this.touchLayerEl.querySelectorAll<HTMLButtonElement>('[data-touch]');
    for (const btn of buttons) {
      btn.addEventListener('pointerdown', this.handleTouchPointerDown);
      btn.addEventListener('pointerup', this.handleTouchPointerUp);
      btn.addEventListener('pointercancel', this.handleTouchPointerUp);
      btn.addEventListener('lostpointercapture', this.handleTouchPointerUp);
      btn.addEventListener('contextmenu', this.preventContextMenu);
      this.touchButtonElements.push(btn);
    }
  }

  private syncTouchOverlayVisibility(): void {
    const visible =
      this.lastScreenMode === 'playing' &&
      Boolean(this.lastMobileGui) &&
      !this.settingsOpen;
    this.touchLayerEl.hidden = !visible;
  }

  private releaseAllTouchPointers(): void {
    if (this.activePointers.size === 0) return;
    const controlsToReset = new Set<TouchControlKey>();
    for (const entry of this.activePointers.values()) {
      entry.btn.classList.remove('is-pressed');
      controlsToReset.add(entry.control);
    }
    this.activePointers.clear();
    for (const control of controlsToReset) {
      this.callbacks.onTouchControl?.(control, false);
    }
  }

  private isControlStillHeld(control: TouchControlKey): boolean {
    for (const entry of this.activePointers.values()) {
      if (entry.control === control) return true;
    }
    return false;
  }

  private readonly handleTouchPointerDown = (event: PointerEvent): void => {
    const btn = event.currentTarget;
    if (!(btn instanceof HTMLButtonElement)) return;
    const control = btn.dataset.touch as TouchControlKey | undefined;
    if (!control) return;

    event.preventDefault();
    try {
      btn.setPointerCapture(event.pointerId);
    } catch {
      // Ignore pointer capture errors on synthetic events
    }

    this.activePointers.set(event.pointerId, { control, btn });
    btn.classList.add('is-pressed');
    this.callbacks.onTouchControl?.(control, true);
  };

  private readonly handleTouchPointerUp = (event: PointerEvent): void => {
    const entry = this.activePointers.get(event.pointerId);
    if (!entry) return;

    this.activePointers.delete(event.pointerId);
    if (!this.isControlStillHeld(entry.control)) {
      entry.btn.classList.remove('is-pressed');
      this.callbacks.onTouchControl?.(entry.control, false);
    }
  };

  private readonly preventContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private readonly handlePlayClick = (): void => {
    this.titlePlayBtn.blur();
    this.setSettingsOpen(false);
    this.callbacks.onPlay?.();
  };

  private readonly handleOpenSettingsClick = (): void => {
    this.titleSettingsBtn.blur();
    this.settingsTriggerBtn.blur();
    this.setSettingsOpen(true);
  };

  private readonly handleCloseSettingsClick = (): void => {
    this.settingsCloseBtn.blur();
    this.setSettingsOpen(false);
  };

  private readonly handleBackdropClick = (event: MouseEvent): void => {
    if (event.target === this.settingsBackdropEl) {
      this.setSettingsOpen(false);
    }
  };

  private readonly handleBackToTitleClick = (): void => {
    this.backToTitleBtn.blur();
    this.setSettingsOpen(false);
    this.callbacks.onBackToTitle?.();
  };

  private readonly handleVehicleClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    target.blur();
    const id = target.dataset.vehicleId;
    if (id) this.callbacks.onSelectVehicle?.(id);
  };

  private readonly handleLightingClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    target.blur();
    const id = target.dataset.lightingId as LightingPresetId | undefined;
    if (id) this.callbacks.onSelectLighting?.(id);
  };

  private readonly handleMapModeClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    target.blur();
    const mode = target.dataset.mapMode as MapMode | undefined;
    if (mode) this.callbacks.onSelectMapMode?.(mode);
  };

  private readonly handleGraphicsClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    target.blur();
    const id = target.dataset.qualityId as GraphicsQuality | undefined;
    if (id) this.callbacks.onSelectGraphicsQuality?.(id);
  };

  private readonly handleMuteClick = (): void => {
    this.muteToggleBtn.blur();
    this.callbacks.onToggleMute?.();
  };

  private readonly handleVolumeInput = (): void => {
    const vol = Math.min(Math.max(Number(this.volumeSliderEl.value) / 100, 0), 1);
    this.callbacks.onMasterVolumeChange?.(vol);
  };

  private readonly handlePointerLockClick = (): void => {
    this.pointerLockBtn.blur();
    // Close settings modal cleanly before engaging Pointer Lock so cursor locks to canvas
    if (!this.lastPointerLocked) {
      this.setSettingsOpen(false);
    }
    this.callbacks.onTogglePointerLock?.();
  };

  private readonly handleAdminClick = (): void => {
    this.adminModeBtn.blur();
    this.callbacks.onToggleAdminMode?.();
  };

  private readonly handleMobileGuiClick = (): void => {
    this.mobileGuiBtn.blur();
    this.callbacks.onToggleMobileGui?.(!this.lastMobileGui);
  };

  private query(selector: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(selector);
    if (!el) {
      throw new Error(`HUD element missing: ${selector}`);
    }
    return el;
  }
}
