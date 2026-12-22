import {
  CarFront,
  Compass,
  Gamepad2,
  Globe,
  Home,
  type IconNode,
  Map as MapIcon,
  Monitor,
  Settings,
  Volume2,
  Wrench,
  X,
} from 'lucide';
import QRCode from 'qrcode';
import { LOBBY_SCENE_ORDER, type LobbySceneId } from '../core/Camera';
import type { TouchControlKey } from '../core/Input';
import { LIGHTING_PRESET_ORDER, type LightingPresetId } from '../core/LightingPresets';
import type { GraphicsQuality } from '../core/Scene';
import {
  CHANGELOG_RELEASES,
  getLatestChangelogRelease,
  markChangelogSeen,
  shouldShowChangelogOnBoot,
  type ChangelogRelease,
} from '../data/changelog';
import type { MapConfig } from '../data/maps';
import {
  buildControllerUrl,
  PEER_ID_PREFIX,
  type PhoneConnectionStatus,
} from '../systems/PhoneController';
import { TouchPadController } from './TouchPadController';

export type ScreenMode = 'title' | 'playing';
export type LobbyTab = 'home' | 'garage' | 'maps';
export type SettingsTab = 'display' | 'audio' | 'controls' | 'session';

export interface HudVehicleOption {
  id: string;
  name: string;
  category: string;
  massKg: number;
  maxTorqueNm: number;
  redlineRpm: number;
  driveType: string;
  gears: number;
  accelRating: number;
  topSpeedRating: number;
  handlingRating: number;
}

export interface HudCallbacks {
  onPlay?: () => void;
  onBackToTitle?: () => void;
  onOpenGarage?: () => void;
  onSettingsOpenChange?: (open: boolean) => void;
  onSelectVehicle?: (vehicleId: string) => void;
  onSelectMap?: (mapId: string) => void;
  onSelectLobbyScene?: (scene: LobbySceneId) => void;
  onSelectLighting?: (preset: LightingPresetId) => void;
  onToggleAutoTimeCycle?: (enabled: boolean) => void;
  onToggleFpsCounter?: (enabled: boolean) => void;
  onToggleMute?: () => void;
  onMasterVolumeChange?: (volume: number) => void;
  onTogglePointerLock?: () => void;
  onToggleAdminMode?: () => void;
  onToggleMobileGui?: (enabled: boolean) => void;
  onTogglePhoneHost?: (enabled: boolean) => void;
  onSelectGraphicsQuality?: (quality: GraphicsQuality) => void;
  onTouchControl?: (control: TouchControlKey, active: boolean) => void;
}

export interface HudTelemetry {
  screenMode: ScreenMode;
  lobbyScene: LobbySceneId;
  selectedMapId: string;
  selectedMapName: string;
  vehicleId: string;
  vehicleName: string;
  vehicleCategory: string;
  speedKmh: number;
  gearDisplay: string;
  rpm: number;
  maxRpm: number;
  isDrifting: boolean;
  driftAngle: number;
  isMuted: boolean;
  masterVolume: number;
  isPointerLocked: boolean;
  isAdminMode: boolean;
  adminFlySpeed: number;
  lightingPreset: LightingPresetId;
  autoTimeCycle: boolean;
  fpsCounterEnabled: boolean;
  fpsValue: number;
  frameTimeMs: number;
  drawCalls: number;
  mobileGuiEnabled: boolean;
  minimapExpanded: boolean;
  phoneHostStatus: PhoneConnectionStatus;
  phoneRoomCode: string;
  graphicsQuality: GraphicsQuality;
}

const APP_VERSION_LABEL = `v${__APP_VERSION__}`;

const GRAPHICS_OPTIONS: readonly { id: GraphicsQuality; label: string }[] = [
  { id: 'low', label: 'LOW' },
  { id: 'med', label: 'MED' },
  { id: 'high', label: 'HIGH' },
];

const LOBBY_SCENE_LABELS_BY_KIND: Record<'alpine' | 'osm', Record<LobbySceneId, string>> = {
  alpine: {
    showcase: '01 PASS HERO',
    garage: '02 GARAGE',
    roundabout: '03 OVERVIEW',
    beachfront: '04 HAIRPINS',
  },
  osm: {
    showcase: '01 SHOWCASE',
    garage: '02 GARAGE',
    roundabout: '03 ROUNDABOUT',
    beachfront: '04 BEACHFRONT',
  },
};

function renderLucideIcon(node: IconNode, size = 15, strokeWidth = 1.9): string {
  const inner = node
    .map(([tag, attrs]) => {
      const attrStr = Object.entries(attrs)
        .map(([k, v]) => `${k}="${String(v)}"`)
        .join(' ');
      return `<${tag} ${attrStr}/>`;
    })
    .join('');
  return `<svg class="ui-icon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

const HOME_SVG = renderLucideIcon(Home, 15);
const CAR_SVG = renderLucideIcon(CarFront, 15);
const MAP_SVG = renderLucideIcon(MapIcon, 15);
const GLOBE_SVG = renderLucideIcon(Globe, 15);
const GEAR_SVG = renderLucideIcon(Settings, 15);
const MONITOR_SVG = renderLucideIcon(Monitor, 16);
const VOLUME_SVG = renderLucideIcon(Volume2, 16);
const GAMEPAD_SVG = renderLucideIcon(Gamepad2, 16);
const COMPASS_SVG = renderLucideIcon(Compass, 16);
const WRENCH_SVG = renderLucideIcon(Wrench, 14);
const CLOSE_SVG = renderLucideIcon(X, 26, 2.2);

/**
 * Drive Vibe v0.2 Unified Lobby & Monochrome Telemetry Controller:
 * - Unified Multi-Scene Live 3D Lobby (`HOME`, `GARAGE` w/ 360° orbit + Tuning Coming Soon,
 *   `MAPS` Roadmap Selection, disabled `ONLINE` Coming Soon, integrated `SETTINGS`, and live
 *   4-Scene camera switcher bar)
 * - Clean In-Game HUD (top-right Vehicle Quick-Cycle + Settings, bottom-right Speed/Gear/RPM)
 * - Unified Settings Modal (Vehicle, Lighting, Audio/Volume, No Cursor, Admin Free-Cam, Mobile GUI, Graphics, Back to Lobby)
 * - Multi-touch Mobile GUI overlay with safe-area support
 */
export class HUD {
  private readonly root: HTMLDivElement;
  private readonly callbacks: HudCallbacks;
  private readonly vehicleMap = new Map<string, HudVehicleOption>();
  private readonly mapConfigMap = new Map<string, MapConfig>();

  // Unified Lobby elements
  private readonly lobbyLayerEl: HTMLElement;
  private readonly lobbyVignetteEl: HTMLElement;
  private readonly lobbyVersionBtn: HTMLButtonElement;
  private readonly lobbyNavButtons = new Map<LobbyTab, HTMLButtonElement>();
  private readonly lobbyViewPanels = new Map<LobbyTab, HTMLElement>();
  private readonly lobbyTopSettingsBtn: HTMLButtonElement;
  private readonly lobbyHomeDriveBtn: HTMLButtonElement;
  private readonly lobbyHomeGarageBtn: HTMLButtonElement;
  private readonly lobbyHomeMapsBtn: HTMLButtonElement;
  private readonly lobbyGarageDriveBtn: HTMLButtonElement;
  private readonly lobbyMapsDriveBtn: HTMLButtonElement;
  private readonly lobbyHomeVehicleEl: HTMLElement;
  private readonly lobbyHomeVehicleCatEl: HTMLElement;
  private readonly lobbyHomeEyebrowEl: HTMLElement;
  private readonly lobbyHomeMapKickerEl: HTMLElement;
  private readonly lobbyHomeMapEl: HTMLElement;
  private readonly lobbyHomeMapSubEl: HTMLElement;
  private readonly settingsMapStatusDescEl: HTMLElement;
  private readonly settingsMapStatusValEl: HTMLElement;
  private readonly garageVehicleListEl: HTMLElement;
  private readonly garageOrbitHintEl: HTMLElement;
  private readonly garageSpecNameEl: HTMLElement;
  private readonly garageSpecCatEl: HTMLElement;
  private readonly garageSpecMassEl: HTMLElement;
  private readonly garageSpecTorqueEl: HTMLElement;
  private readonly garageSpecRedlineEl: HTMLElement;
  private readonly garageSpecDriveEl: HTMLElement;
  private readonly garageBarAccelEl: HTMLElement;
  private readonly garageBarSpeedEl: HTMLElement;
  private readonly garageBarHandlingEl: HTMLElement;
  private readonly mapsListEl: HTMLElement;
  private readonly mapInfoEyebrowEl: HTMLElement;
  private readonly mapInfoRegionEl: HTMLElement;
  private readonly mapInfoNameEl: HTMLElement;
  private readonly mapInfoStatusEl: HTMLElement;
  private readonly mapInfoDescEl: HTMLElement;
  private readonly mapInfoTagsEl: HTMLElement;
  private readonly lobbySceneBarEl: HTMLElement;

  private readonly garageVehicleButtonMap = new Map<string, HTMLButtonElement>();
  private readonly mapCardButtonMap = new Map<string, HTMLButtonElement>();
  private readonly lobbySceneButtonMap = new Map<LobbySceneId, HTMLButtonElement>();

  // Minimal In-Game HUD elements
  private readonly inGameLayerEl: HTMLElement;
  private readonly fpsChipEl: HTMLElement;
  private readonly fpsValueEl: HTMLElement;
  private readonly frameMsValueEl: HTMLElement;
  private readonly drawCallsValueEl: HTMLElement;
  private readonly settingsTriggerBtn: HTMLButtonElement;
  private readonly adminPillEl: HTMLElement;
  private readonly speedValueEl: HTMLElement;
  private readonly gearValueEl: HTMLElement;
  private readonly rpmValueEl: HTMLElement;
  private readonly rpmFillEl: HTMLElement;
  private readonly driftBadgeEl: HTMLElement;
  private readonly telemetryBoxEl: HTMLElement;

  // Unified Settings Overlay elements (Forza Horizon-inspired slanted tabs, full-screen blur, zero vehicle duplication)
  private readonly settingsBackdropEl: HTMLElement;
  private readonly settingsCloseBtn: HTMLButtonElement;
  private readonly settingsGarageBtn: HTMLButtonElement;
  private readonly backToTitleBtn: HTMLButtonElement;
  private readonly settingsTabButtons = new Map<SettingsTab, HTMLButtonElement>();
  private readonly settingsTabPanels = new Map<SettingsTab, HTMLElement>();
  private readonly settingsSessionInGameEl: HTMLElement;
  private readonly settingsSessionLobbyEl: HTMLElement;
  private readonly settingsVersionBtn: HTMLButtonElement;
  private readonly lightingGroupEl: HTMLElement;
  private readonly timeCycleBtn: HTMLButtonElement;
  private readonly fpsCounterBtn: HTMLButtonElement;
  private readonly graphicsGroupEl: HTMLElement;
  private readonly muteToggleBtn: HTMLButtonElement;
  private readonly volumeSliderEl: HTMLInputElement;
  private readonly volumeValueEl: HTMLElement;
  private readonly pointerLockBtn: HTMLButtonElement;
  private readonly adminModeBtn: HTMLButtonElement;
  private readonly mobileGuiBtn: HTMLButtonElement;
  private readonly phoneHostBtn: HTMLButtonElement;
  private readonly phonePairCardEl: HTMLElement;
  private readonly phoneStatusBadgeEl: HTMLElement;
  private readonly phoneRoomCodeEl: HTMLElement;
  private readonly phonePeerIdEl: HTMLElement;
  private readonly phoneQrCanvasEl: HTMLCanvasElement;

  private readonly lightingButtonMap = new Map<LightingPresetId, HTMLButtonElement>();
  private readonly graphicsButtonMap = new Map<GraphicsQuality, HTMLButtonElement>();

  // Update Log / Patch Notes Pop-up elements
  private readonly changelogBackdropEl: HTMLElement;
  private readonly changelogCloseBtn: HTMLButtonElement;
  private readonly changelogAckBtn: HTMLButtonElement;
  private readonly changelogTabsEl: HTMLElement;
  private readonly changelogHeadingEl: HTMLElement;
  private readonly changelogSubEl: HTMLElement;
  private readonly changelogDateEl: HTMLElement;
  private readonly changelogListEl: HTMLElement;
  private readonly changelogTabButtonMap = new Map<string, HTMLButtonElement>();

  // Multi-touch Mobile GUI elements & shared DRY pointer controller
  private readonly touchLayerEl: HTMLElement;
  private readonly touchController: TouchPadController<TouchControlKey>;

  // State caches to minimize per-frame DOM writes
  private activeLobbyTab: LobbyTab = 'home';
  private activeSettingsTab: SettingsTab = 'display';
  private activeChangelogVersion = getLatestChangelogRelease().version;
  private settingsOpen = false;
  private changelogOpen = false;
  private lastScreenMode: ScreenMode | null = null;
  private lastLobbyScene: LobbySceneId | null = null;
  private lastSelectedMapId = '';
  private lastSelectedMapName = '';
  private lastVehicleId = '';
  private lastVehicleName = '';
  private lastVehicleCategory = '';
  private lastSpeedText = '';
  private lastGearText = '';
  private lastRpmText = '';
  private lastRpmQuantized = -1;
  private lastDrifting = false;
  private lastRedline = false;
  private lastMuted: boolean | null = null;
  private lastVolumePct = -1;
  private lastPointerLocked: boolean | null = null;
  private lastAdminMode: boolean | null = null;
  private lastAdminSpeed = -1;
  private lastLightingPreset: LightingPresetId | null = null;
  private lastAutoTimeCycle: boolean | null = null;
  private lastFpsCounterEnabled: boolean | null = null;
  private lastFpsDisplay = '';
  private lastFrameMsDisplay = '';
  private lastDrawCallsDisplay = '';
  private lastMobileGui: boolean | null = null;
  private lastMinimapExpanded = false;
  private lastPhoneHostStatus: PhoneConnectionStatus | null = null;
  private lastPhoneRoomCode = '';
  private lastGraphicsQuality: GraphicsQuality | null = null;

  constructor(
    container: HTMLElement,
    vehicles: readonly HudVehicleOption[],
    maps: readonly MapConfig[],
    callbacks: HudCallbacks = {},
  ) {
    this.callbacks = callbacks;
    for (const v of vehicles) {
      this.vehicleMap.set(v.id, v);
    }
    for (const m of maps) {
      this.mapConfigMap.set(m.id, m);
    }

    this.root = document.createElement('div');
    this.root.className = 'ui-root';
    this.root.innerHTML = `
      <!-- 1. UNIFIED MULTI-SCENE LIVE 3D LOBBY (v0.2) -->
      <section class="lobby-screen" data-ui="lobby-screen" aria-label="Drive Vibe Lobby">
        <div class="lobby-vignette" data-ui="lobby-vignette"></div>

        <!-- Top Navigation Bar -->
        <header class="lobby-topbar">
          <div class="lobby-brand">
            <span class="lobby-brand-mark">DRIVE VIBE</span>
            <button
              type="button"
              class="lobby-version-pill"
              data-ui="lobby-version-btn"
              title="ดู Update Log / Patch Notes"
              aria-label="Open Update Log for ${APP_VERSION_LABEL}"
            >${APP_VERSION_LABEL}</button>
          </div>

          <nav class="lobby-nav" aria-label="Lobby navigation">
            <button type="button" class="lobby-nav-btn is-active" data-lobby-tab="home">
              ${HOME_SVG}
              <span>HOME</span>
            </button>
            <button type="button" class="lobby-nav-btn" data-lobby-tab="garage">
              ${CAR_SVG}
              <span>GARAGE</span>
            </button>
            <button type="button" class="lobby-nav-btn" data-lobby-tab="maps">
              ${MAP_SVG}
              <span>MAPS</span>
            </button>
            <button
              type="button"
              class="lobby-nav-btn is-disabled"
              disabled
              aria-disabled="true"
              title="Online multiplayer coming soon"
            >
              ${GLOBE_SVG}
              <span>ONLINE</span>
              <span class="lobby-soon-chip">เร็วๆ นี้</span>
            </button>
            <button type="button" class="lobby-nav-btn" data-ui="lobby-settings-btn">
              ${GEAR_SVG}
              <span>SETTINGS</span>
            </button>
          </nav>
        </header>

        <!-- TAB 1: HOME HERO VIEW -->
        <div class="lobby-view lobby-view-home" data-lobby-view="home">
          <div class="lobby-hero-card">
            <div class="lobby-eyebrow" data-ui="lobby-home-eyebrow">SWITZERLAND · ALPS</div>
            <h1 class="lobby-logo">DRIVE<br/>VIBE</h1>
            <div class="lobby-divider"></div>

            <div class="lobby-status-strip">
              <div class="lobby-status-cell">
                <span class="lobby-status-kicker">VEHICLE</span>
                <span class="lobby-status-val" data-ui="lobby-home-vehicle">—</span>
                <span class="lobby-status-sub" data-ui="lobby-home-vehicle-cat">—</span>
              </div>
              <div class="lobby-status-cell">
                <span class="lobby-status-kicker" data-ui="lobby-home-map-kicker">MAP · FLAGSHIP</span>
                <span class="lobby-status-val" data-ui="lobby-home-map">—</span>
                <span class="lobby-status-sub" data-ui="lobby-home-map-sub">LIVE</span>
              </div>
            </div>

            <div class="lobby-hero-actions">
              <button type="button" class="lobby-btn lobby-btn-primary" data-ui="lobby-home-drive">
                <span>DRIVE NOW</span>
                <span aria-hidden="true">→</span>
              </button>
              <div class="lobby-hero-subactions">
                <button type="button" class="lobby-btn lobby-btn-secondary" data-ui="lobby-home-garage">
                  <span>GARAGE</span>
                </button>
                <button type="button" class="lobby-btn lobby-btn-secondary" data-ui="lobby-home-maps">
                  <span>SELECT MAP</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- TAB 2: GARAGE (TRANSPARENT SPLIT SHOWROOM — Center 3D Vehicle Unobstructed, Scales to 100+ Vehicles) -->
        <div class="lobby-view lobby-view-garage" data-lobby-view="garage" hidden>
          <!-- Top-Left Floating Translucent Spec Overlay (Minimal Text, Zero Heavy Box) -->
          <aside class="garage-float-specs" aria-label="Selected vehicle specifications">
            <div class="panel-subtabs garage-subtabs" role="tablist">
              <button type="button" class="panel-subtab is-active" role="tab" aria-selected="true">
                ${CAR_SVG}
                <span>VEHICLES</span>
              </button>
              <button
                type="button"
                class="panel-subtab is-disabled"
                disabled
                aria-disabled="true"
                title="Tuning & Customization coming soon"
              >
                ${WRENCH_SVG}
                <span>TUNING</span>
                <span class="lobby-soon-chip">เร็วๆ นี้</span>
              </button>
            </div>

            <div class="garage-hero-info">
              <span class="garage-specs-cat" data-ui="garage-spec-cat">—</span>
              <h2 class="garage-specs-name" data-ui="garage-spec-name">—</h2>
            </div>

            <div class="garage-specs-strip">
              <div class="spec-cell">
                <span class="spec-label">MASS</span>
                <span class="spec-val" data-ui="garage-spec-mass">—</span>
              </div>
              <div class="spec-cell">
                <span class="spec-label">TORQUE</span>
                <span class="spec-val" data-ui="garage-spec-torque">—</span>
              </div>
              <div class="spec-cell">
                <span class="spec-label">REDLINE</span>
                <span class="spec-val" data-ui="garage-spec-redline">—</span>
              </div>
              <div class="spec-cell">
                <span class="spec-label">DRIVE</span>
                <span class="spec-val" data-ui="garage-spec-drive">—</span>
              </div>
            </div>

            <div class="garage-bars">
              <div class="spec-bar-row">
                <span class="spec-bar-label">ACCEL</span>
                <div class="spec-bar-track"><div class="spec-bar-fill" data-ui="garage-bar-accel"></div></div>
              </div>
              <div class="spec-bar-row">
                <span class="spec-bar-label">SPEED</span>
                <div class="spec-bar-track"><div class="spec-bar-fill" data-ui="garage-bar-speed"></div></div>
              </div>
              <div class="spec-bar-row">
                <span class="spec-bar-label">GRIP</span>
                <div class="spec-bar-track"><div class="spec-bar-fill" data-ui="garage-bar-handling"></div></div>
              </div>
            </div>
          </aside>

          <!-- Top-Right Subtle Orbit Interaction Hint -->
          <div class="garage-orbit-hint" data-ui="garage-orbit-hint">
            DRAG 360° · SCROLL ZOOM
          </div>

          <!-- Bottom Docked Scalable Horizontal Vehicle Rail + Single Primary CTA -->
          <div class="garage-bottom-dock">
            <div class="garage-vehicle-rail" data-ui="garage-vehicle-list" role="group" aria-label="Vehicle selection"></div>
            <button type="button" class="lobby-btn lobby-btn-primary garage-drive-btn" data-ui="lobby-garage-drive">
              <span>DRIVE</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>

        <!-- TAB 3: MAP SELECTION (TRANSPARENT SPLIT LAYOUT — Aerial 3D View Unobstructed, Scales to 50+ Maps) -->
        <div class="lobby-view lobby-view-maps" data-lobby-view="maps" hidden>
          <!-- Top-Left Floating Translucent Selected Map Info -->
          <aside class="maps-float-info" aria-label="Selected map details">
            <div class="maps-info-top">
              <span class="maps-info-eyebrow" data-ui="map-info-eyebrow">FLAGSHIP · LIVE</span>
              <span class="map-status-badge" data-ui="map-info-status">—</span>
            </div>
            <div class="maps-hero-info">
              <span class="maps-info-region" data-ui="map-info-region">—</span>
              <h2 class="maps-info-name" data-ui="map-info-name">—</h2>
            </div>
            <p class="maps-info-desc" data-ui="map-info-desc">—</p>
            <div class="map-card-tags" data-ui="map-info-tags"></div>
          </aside>

          <!-- Bottom Docked Scalable Horizontal Map Rail + Single Primary CTA -->
          <div class="maps-bottom-dock">
            <div class="maps-rail" data-ui="maps-list" role="group" aria-label="Available and roadmap maps"></div>
            <button type="button" class="lobby-btn lobby-btn-primary maps-drive-btn" data-ui="lobby-maps-drive">
              <span>START DRIVING</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>

        <!-- Bottom Multi-Scene Camera Switcher Bar -->
        <footer class="lobby-bottombar">
          <div class="lobby-scene-bar" data-ui="lobby-scene-bar" role="group" aria-label="Lobby live camera scenes"></div>
          <div class="lobby-footer-meta">LIVE 3D ENGINE · ${APP_VERSION_LABEL}</div>
        </footer>
      </section>

      <!-- 2. ULTRA-CLEAN IN-GAME HUD (Low Foveal Load — Telemetry + Menu Only) -->
      <div class="hud-overlay" data-ui="ingame-hud" hidden>
        <div class="hud-top-right">
          <div class="hud-top-right-row">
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
          <div class="hud-fps-chip" data-ui="fps-chip" hidden aria-label="Performance metrics">
            <span class="hud-fps-item">
              <span class="hud-fps-val" data-hud="fps-val">60</span>
              <span class="hud-fps-label">FPS</span>
            </span>
            <span class="hud-fps-item">
              <span class="hud-fps-val" data-hud="frame-ms">16.7</span>
              <span class="hud-fps-label">MS</span>
            </span>
            <span class="hud-fps-item">
              <span class="hud-fps-val" data-hud="draw-calls">0</span>
              <span class="hud-fps-label">DRAW</span>
            </span>
          </div>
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

      <!-- 3. MULTI-TOUCH MOBILE GUI OVERLAY (CarX / GRID Ergonomics · Sliding Steer + Split Pedals) -->
      <div class="mobile-controls" data-ui="mobile-controls" hidden aria-label="Touch driving controls">
        <div class="mobile-cluster mobile-cluster-left" data-ui="mobile-steer-cluster">
          <button type="button" class="touch-pad touch-steer" data-touch="left" aria-label="Steer left">◄</button>
          <button type="button" class="touch-pad touch-steer" data-touch="right" aria-label="Steer right">►</button>
        </div>
        <div class="mobile-cluster mobile-cluster-right">
          <button type="button" class="touch-pad touch-hb" data-touch="handbrake" aria-label="Handbrake">
            <span class="touch-pad-main">HB</span>
            <span class="touch-pad-sub">DRIFT</span>
          </button>
          <div class="mobile-pedal-pair">
            <button type="button" class="touch-pad touch-brake" data-touch="brake" aria-label="Brake or Reverse">
              <span class="touch-pad-main">BRK</span>
              <span class="touch-pad-sub">REV</span>
            </button>
            <button type="button" class="touch-pad touch-gas" data-touch="throttle" aria-label="Accelerate">
              <span class="touch-pad-main">GAS</span>
              <span class="touch-pad-sub">DRIVE</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 4. FULL-SCREEN AAA SLANTED SETTINGS OVERLAY (Forza Horizon-inspired) -->
      <div class="settings-backdrop" data-ui="settings-backdrop" hidden>
        <div class="settings-stage" role="dialog" aria-modal="true" aria-label="Drive Vibe Settings">
          <div class="settings-topbar">
            <nav class="settings-tab-row" role="tablist" aria-label="Settings categories">
              <button
                type="button"
                class="fh-tab is-active"
                role="tab"
                data-settings-tab="display"
                aria-selected="true"
                style="--i:0"
              >
                <span class="fh-tab-label">${MONITOR_SVG}<span>DISPLAY</span></span>
              </button>
              <button
                type="button"
                class="fh-tab"
                role="tab"
                data-settings-tab="audio"
                aria-selected="false"
                style="--i:1"
              >
                <span class="fh-tab-label">${VOLUME_SVG}<span>AUDIO</span></span>
              </button>
              <button
                type="button"
                class="fh-tab"
                role="tab"
                data-settings-tab="controls"
                aria-selected="false"
                style="--i:2"
              >
                <span class="fh-tab-label">${GAMEPAD_SVG}<span>CONTROLS</span></span>
              </button>
              <button
                type="button"
                class="fh-tab"
                role="tab"
                data-settings-tab="session"
                aria-selected="false"
                style="--i:3"
              >
                <span class="fh-tab-label">${COMPASS_SVG}<span>SESSION</span></span>
              </button>
            </nav>

            <button
              type="button"
              class="settings-x-btn"
              data-ui="settings-close"
              aria-label="Close Settings (Esc)"
              title="Close (Esc)"
            >
              ${CLOSE_SVG}
            </button>
          </div>

          <div class="settings-subhead">
            <span class="settings-kicker">DRIVE VIBE · ${APP_VERSION_LABEL}</span>
            <span class="settings-subhead-hint">ESC CLOSE · Q / E SWITCH TAB</span>
          </div>

          <div class="settings-panels">
            <!-- TAB 1: DISPLAY -->
            <div class="settings-list" data-settings-panel="display" role="tabpanel">
              <div class="fh-row" style="--r:0">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Lighting &amp; Environment</span>
                  <span class="fh-row-desc">บรรยากาศแสง ท้องฟ้า HD และเงารอบฉาก</span>
                </div>
                <div class="settings-segmented" data-ui="settings-lighting" role="group" aria-label="Select lighting preset"></div>
              </div>

              <div class="fh-row" style="--r:1">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Auto Time Cycle</span>
                  <span class="fh-row-desc">ไหลเปลี่ยนบรรยากาศแสง เช้า · กลางวัน · พระอาทิตย์ตก อัตโนมัติขณะขับกินลม</span>
                </div>
                <button type="button" class="settings-toggle-btn" data-ui="settings-time-cycle" aria-pressed="false">
                  AUTO TIME: OFF
                </button>
              </div>

              <div class="fh-row" style="--r:2">
                <div class="fh-row-meta">
                  <span class="fh-row-title">FPS Counter</span>
                  <span class="fh-row-desc">แสดงตัวเลข FPS, frame time (ms) และจำนวน Draw calls มุมจอบน</span>
                </div>
                <button type="button" class="settings-toggle-btn" data-ui="settings-fps-counter" aria-pressed="false">
                  FPS COUNTER: OFF
                </button>
              </div>

              <div class="fh-row" style="--r:3">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Graphics Quality</span>
                  <span class="fh-row-desc">ปรับคุณภาพเงา MSAA และ Bloom เพื่อคุมเฟรมเรต</span>
                </div>
                <div class="settings-segmented" data-ui="settings-graphics" role="group" aria-label="Select graphics quality"></div>
              </div>
            </div>

            <!-- TAB 2: AUDIO -->
            <div class="settings-list" data-settings-panel="audio" role="tabpanel" hidden>
              <div class="fh-row" style="--r:0">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Sound Output</span>
                  <span class="fh-row-desc">เปิดหรือปิดเสียงเครื่องยนต์ ยาง และลมทั้งหมด</span>
                </div>
                <button type="button" class="settings-toggle-btn" data-ui="settings-mute" aria-pressed="false">
                  SOUND: ON
                </button>
              </div>

              <div class="fh-row" style="--r:1">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Master Volume</span>
                  <span class="fh-row-desc">ระดับความดังหลักของระบบเสียง</span>
                </div>
                <div class="fh-slider-wrap">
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
                  <span class="settings-value-readout" data-ui="volume-value">100%</span>
                </div>
              </div>
            </div>

            <!-- TAB 3: CONTROLS -->
            <div class="settings-list" data-settings-panel="controls" role="tabpanel" hidden>
              <div class="fh-row" style="--r:0">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Mouse Free-Look (No Cursor)</span>
                  <span class="fh-row-desc">ซ่อนเคอร์เซอร์และหันมุมกล้องรอบรถด้วยเมาส์</span>
                </div>
                <button type="button" class="settings-toggle-btn" data-ui="settings-cursor" aria-pressed="false">
                  NO CURSOR: OFF
                </button>
              </div>

              <div class="fh-row" style="--r:1">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Admin Free-Cam</span>
                  <span class="fh-row-desc">โหมดบินสำรวจแมพอย่างอิสระ (WASD · Q/E · Shift)</span>
                </div>
                <button type="button" class="settings-toggle-btn" data-ui="settings-admin" aria-pressed="false">
                  ADMIN FREE-CAM: OFF
                </button>
              </div>

              <div class="fh-row" style="--r:2">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Mobile Touch GUI</span>
                  <span class="fh-row-desc">แสดงปุ่มสัมผัสหน้าจอสำหรับมือถือหรือแท็บเล็ต</span>
                </div>
                <button type="button" class="settings-toggle-btn" data-ui="settings-mobile" aria-pressed="false">
                  MOBILE GUI: OFF
                </button>
              </div>

              <div class="fh-row fh-row-phone" style="--r:3">
                <div class="fh-row-meta">
                  <span class="fh-row-title fh-title-with-badge">
                    <span>PHONE CONTROLLER</span>
                    <span class="phone-beta-badge">BETA</span>
                  </span>
                  <span class="fh-row-desc">ใช้มือถือเป็นพวงมาลัยไร้สายควบคุมเกมบน PC แบบเรียลไทม์ผ่าน WebRTC</span>
                </div>
                <div class="phone-row-actions">
                  <span class="phone-status-pill is-disconnected" data-ui="phone-status">DISCONNECTED</span>
                  <button type="button" class="settings-toggle-btn" data-ui="settings-phone-host" aria-pressed="false">
                    PHONE HOST: OFF
                  </button>
                </div>
              </div>

              <div class="fh-phone-card" data-ui="phone-pair-card" hidden>
                <div class="fh-phone-card-info">
                  <span class="fh-phone-kicker">SCAN QR OR ENTER ROOM CODE ON MOBILE</span>
                  <div class="fh-phone-code-row">
                    <span class="fh-phone-code" data-ui="phone-room-code">----</span>
                    <span class="fh-phone-peer-id" data-ui="phone-peer-id">${PEER_ID_PREFIX}----</span>
                  </div>
                  <p class="fh-phone-hint">เปิดกล้องมือถือสแกน QR Code เพื่อเปิดหน้าจอพวงมาลัยไร้สาย พร้อมหน้าปัดความเร็ว-เกียร์-รอบเครื่องแบบเรียลไทม์</p>
                </div>
                <div class="fh-phone-qr-frame">
                  <canvas class="fh-phone-qr-canvas" data-ui="phone-qr-canvas" width="132" height="132"></canvas>
                </div>
              </div>

              <div class="fh-row fh-row-static" style="--r:4">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Keybindings</span>
                  <span class="fh-row-desc">ปุ่มควบคุมหลักบนคีย์บอร์ด</span>
                </div>
                <div class="fh-keyhints">
                  <span><kbd>WASD</kbd> DRIVE</span>
                  <span><kbd>SPACE</kbd> HANDBRAKE</span>
                  <span><kbd>C</kbd> CAMERA</span>
                  <span><kbd>M</kbd> MAP</span>
                  <span><kbd>F</kbd> FREE-CAM</span>
                </div>
              </div>
            </div>

            <!-- TAB 4: SESSION -->
            <div class="settings-list" data-settings-panel="session" role="tabpanel" hidden>
              <div class="settings-session-group" data-ui="settings-session-ingame" hidden>
                <div class="fh-row" style="--r:0">
                  <div class="fh-row-meta">
                    <span class="fh-row-title">Open 3D Garage</span>
                    <span class="fh-row-desc">เข้าโชว์รูมเพื่อสลับรถหรือดูสเปก (R35 · S1000RR · S15)</span>
                  </div>
                  <button type="button" class="settings-action-btn" data-ui="settings-garage">
                    GARAGE →
                  </button>
                </div>

                <div class="fh-row" style="--r:1">
                  <div class="fh-row-meta">
                    <span class="fh-row-title">Return to Lobby</span>
                    <span class="fh-row-desc">กลับไปหน้าแรกเพื่อเลือกแผนที่หรือซีน 3D</span>
                  </div>
                  <button type="button" class="settings-action-btn" data-ui="back-to-title">
                    ← LOBBY
                  </button>
                </div>
              </div>

              <div class="settings-session-group" data-ui="settings-session-lobby">
                <div class="fh-row fh-row-static" style="--r:0">
                  <div class="fh-row-meta">
                    <span class="fh-row-title">Active Map Status</span>
                    <span class="fh-row-desc" data-ui="settings-map-status-desc">—</span>
                  </div>
                  <span class="fh-row-value" data-ui="settings-map-status-val">—</span>
                </div>
              </div>

              <div class="fh-row" style="--r:2">
                <div class="fh-row-meta">
                  <span class="fh-row-title">Drive Vibe Build</span>
                  <span class="fh-row-desc">เวอร์ชันปัจจุบัน · กดเพื่อดูรายการอัปเดต (Update Log)</span>
                </div>
                <button
                  type="button"
                  class="settings-action-btn settings-version-btn"
                  data-ui="settings-version-btn"
                  title="ดู Update Log / Patch Notes"
                  aria-label="Open Update Log for ${APP_VERSION_LABEL}"
                >
                  ${APP_VERSION_LABEL} · LOG →
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 5. UPDATE LOG / PATCH NOTES POP-UP (Drive Vibe v0.2 Glass Theme) -->
      <div class="changelog-backdrop" data-ui="changelog-backdrop" hidden>
        <div class="changelog-modal" role="dialog" aria-modal="true" aria-label="Drive Vibe Update Log">
          <header class="changelog-header">
            <div class="changelog-header-top">
              <div class="changelog-kicker-row">
                <span class="changelog-kicker">UPDATE LOG · PATCH NOTES</span>
                <span class="changelog-date" data-ui="changelog-date">—</span>
              </div>
              <button
                type="button"
                class="settings-x-btn changelog-x-btn"
                data-ui="changelog-close"
                aria-label="Close Update Log (Esc)"
                title="Close (Esc)"
              >
                ${CLOSE_SVG}
              </button>
            </div>

            <div class="changelog-version-tabs" data-ui="changelog-tabs" role="tablist" aria-label="Release versions"></div>

            <div class="changelog-title-block">
              <h2 class="changelog-heading" data-ui="changelog-heading">—</h2>
              <p class="changelog-subtitle" data-ui="changelog-subtitle">—</p>
            </div>
          </header>

          <div class="changelog-body" data-ui="changelog-list"></div>

          <footer class="changelog-footer">
            <span class="changelog-esc-hint">ESC OR CLICK OUTSIDE TO CLOSE</span>
            <button type="button" class="lobby-btn lobby-btn-primary changelog-ack-btn" data-ui="changelog-ack">
              <span>เริ่มลุยเลย</span>
              <span aria-hidden="true">→</span>
            </button>
          </footer>
        </div>
      </div>
    `;

    container.appendChild(this.root);

    // Bind Lobby DOM references
    this.lobbyLayerEl = this.query('[data-ui="lobby-screen"]');
    this.lobbyVignetteEl = this.query('[data-ui="lobby-vignette"]');
    this.lobbyVersionBtn = this.query('[data-ui="lobby-version-btn"]') as HTMLButtonElement;
    for (const tab of ['home', 'garage', 'maps'] as const) {
      this.lobbyNavButtons.set(
        tab,
        this.query(`[data-lobby-tab="${tab}"]`) as HTMLButtonElement,
      );
      this.lobbyViewPanels.set(tab, this.query(`[data-lobby-view="${tab}"]`));
    }
    this.lobbyTopSettingsBtn = this.query('[data-ui="lobby-settings-btn"]') as HTMLButtonElement;
    this.lobbyHomeDriveBtn = this.query('[data-ui="lobby-home-drive"]') as HTMLButtonElement;
    this.lobbyHomeGarageBtn = this.query('[data-ui="lobby-home-garage"]') as HTMLButtonElement;
    this.lobbyHomeMapsBtn = this.query('[data-ui="lobby-home-maps"]') as HTMLButtonElement;
    this.lobbyGarageDriveBtn = this.query('[data-ui="lobby-garage-drive"]') as HTMLButtonElement;
    this.lobbyMapsDriveBtn = this.query('[data-ui="lobby-maps-drive"]') as HTMLButtonElement;
    this.lobbyHomeVehicleEl = this.query('[data-ui="lobby-home-vehicle"]');
    this.lobbyHomeVehicleCatEl = this.query('[data-ui="lobby-home-vehicle-cat"]');
    this.lobbyHomeEyebrowEl = this.query('[data-ui="lobby-home-eyebrow"]');
    this.lobbyHomeMapKickerEl = this.query('[data-ui="lobby-home-map-kicker"]');
    this.lobbyHomeMapEl = this.query('[data-ui="lobby-home-map"]');
    this.lobbyHomeMapSubEl = this.query('[data-ui="lobby-home-map-sub"]');
    this.settingsMapStatusDescEl = this.query('[data-ui="settings-map-status-desc"]');
    this.settingsMapStatusValEl = this.query('[data-ui="settings-map-status-val"]');
    this.garageVehicleListEl = this.query('[data-ui="garage-vehicle-list"]');
    this.garageOrbitHintEl = this.query('[data-ui="garage-orbit-hint"]');
    this.garageSpecNameEl = this.query('[data-ui="garage-spec-name"]');
    this.garageSpecCatEl = this.query('[data-ui="garage-spec-cat"]');
    this.garageSpecMassEl = this.query('[data-ui="garage-spec-mass"]');
    this.garageSpecTorqueEl = this.query('[data-ui="garage-spec-torque"]');
    this.garageSpecRedlineEl = this.query('[data-ui="garage-spec-redline"]');
    this.garageSpecDriveEl = this.query('[data-ui="garage-spec-drive"]');
    this.garageBarAccelEl = this.query('[data-ui="garage-bar-accel"]');
    this.garageBarSpeedEl = this.query('[data-ui="garage-bar-speed"]');
    this.garageBarHandlingEl = this.query('[data-ui="garage-bar-handling"]');
    this.mapsListEl = this.query('[data-ui="maps-list"]');
    this.mapInfoEyebrowEl = this.query('[data-ui="map-info-eyebrow"]');
    this.mapInfoRegionEl = this.query('[data-ui="map-info-region"]');
    this.mapInfoNameEl = this.query('[data-ui="map-info-name"]');
    this.mapInfoStatusEl = this.query('[data-ui="map-info-status"]');
    this.mapInfoDescEl = this.query('[data-ui="map-info-desc"]');
    this.mapInfoTagsEl = this.query('[data-ui="map-info-tags"]');
    this.lobbySceneBarEl = this.query('[data-ui="lobby-scene-bar"]');

    // Bind In-Game & Settings DOM references
    this.inGameLayerEl = this.query('[data-ui="ingame-hud"]');
    this.fpsChipEl = this.query('[data-ui="fps-chip"]');
    this.fpsValueEl = this.query('[data-hud="fps-val"]');
    this.frameMsValueEl = this.query('[data-hud="frame-ms"]');
    this.drawCallsValueEl = this.query('[data-hud="draw-calls"]');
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
    this.settingsGarageBtn = this.query('[data-ui="settings-garage"]') as HTMLButtonElement;
    this.backToTitleBtn = this.query('[data-ui="back-to-title"]') as HTMLButtonElement;
    this.settingsSessionInGameEl = this.query('[data-ui="settings-session-ingame"]');
    this.settingsSessionLobbyEl = this.query('[data-ui="settings-session-lobby"]');
    this.settingsVersionBtn = this.query('[data-ui="settings-version-btn"]') as HTMLButtonElement;
    for (const tab of ['display', 'audio', 'controls', 'session'] as const) {
      this.settingsTabButtons.set(
        tab,
        this.query(`[data-settings-tab="${tab}"]`) as HTMLButtonElement,
      );
      this.settingsTabPanels.set(tab, this.query(`[data-settings-panel="${tab}"]`));
    }
    this.lightingGroupEl = this.query('[data-ui="settings-lighting"]');
    this.timeCycleBtn = this.query('[data-ui="settings-time-cycle"]') as HTMLButtonElement;
    this.fpsCounterBtn = this.query('[data-ui="settings-fps-counter"]') as HTMLButtonElement;
    this.graphicsGroupEl = this.query('[data-ui="settings-graphics"]');
    this.muteToggleBtn = this.query('[data-ui="settings-mute"]') as HTMLButtonElement;
    this.volumeSliderEl = this.query('[data-ui="volume-slider"]') as HTMLInputElement;
    this.volumeValueEl = this.query('[data-ui="volume-value"]');
    this.pointerLockBtn = this.query('[data-ui="settings-cursor"]') as HTMLButtonElement;
    this.adminModeBtn = this.query('[data-ui="settings-admin"]') as HTMLButtonElement;
    this.mobileGuiBtn = this.query('[data-ui="settings-mobile"]') as HTMLButtonElement;
    this.phoneHostBtn = this.query('[data-ui="settings-phone-host"]') as HTMLButtonElement;
    this.phonePairCardEl = this.query('[data-ui="phone-pair-card"]');
    this.phoneStatusBadgeEl = this.query('[data-ui="phone-status"]');
    this.phoneRoomCodeEl = this.query('[data-ui="phone-room-code"]');
    this.phonePeerIdEl = this.query('[data-ui="phone-peer-id"]');
    this.phoneQrCanvasEl = this.query('[data-ui="phone-qr-canvas"]') as HTMLCanvasElement;
    this.changelogBackdropEl = this.query('[data-ui="changelog-backdrop"]');
    this.changelogCloseBtn = this.query('[data-ui="changelog-close"]') as HTMLButtonElement;
    this.changelogAckBtn = this.query('[data-ui="changelog-ack"]') as HTMLButtonElement;
    this.changelogTabsEl = this.query('[data-ui="changelog-tabs"]');
    this.changelogHeadingEl = this.query('[data-ui="changelog-heading"]');
    this.changelogSubEl = this.query('[data-ui="changelog-subtitle"]');
    this.changelogDateEl = this.query('[data-ui="changelog-date"]');
    this.changelogListEl = this.query('[data-ui="changelog-list"]');
    this.touchLayerEl = this.query('[data-ui="mobile-controls"]');
    this.touchController = new TouchPadController<TouchControlKey>({
      onChange: (control, active) => {
        this.callbacks.onTouchControl?.(control, active);
      },
    });

    this.populateVehicleButtons(vehicles);
    this.populateMapCards(maps);
    this.populateLobbySceneButtons();
    this.populateLightingButtons();
    this.populateGraphicsButtons();
    this.populateChangelogTabs();
    this.renderChangelogRelease(this.activeChangelogVersion);
    this.bindTouchButtons();

    // Wire Lobby listeners
    for (const [, btn] of this.lobbyNavButtons) {
      btn.addEventListener('click', this.handleLobbyTabClick);
    }
    this.lobbyVersionBtn.addEventListener('click', this.handleOpenChangelogClick);
    this.settingsVersionBtn.addEventListener('click', this.handleOpenChangelogClick);
    this.changelogCloseBtn.addEventListener('click', this.handleCloseChangelogClick);
    this.changelogAckBtn.addEventListener('click', this.handleCloseChangelogClick);
    this.changelogBackdropEl.addEventListener('click', this.handleChangelogBackdropClick);
    this.lobbyTopSettingsBtn.addEventListener('click', this.handleOpenSettingsClick);
    this.lobbyHomeDriveBtn.addEventListener('click', this.handlePlayClick);
    this.lobbyGarageDriveBtn.addEventListener('click', this.handlePlayClick);
    this.lobbyMapsDriveBtn.addEventListener('click', this.handlePlayClick);
    this.lobbyHomeGarageBtn.addEventListener('click', this.handleGoToGarageClick);
    this.lobbyHomeMapsBtn.addEventListener('click', this.handleGoToMapsClick);

    // Wire In-Game & Settings listeners
    for (const [, btn] of this.settingsTabButtons) {
      btn.addEventListener('click', this.handleSettingsTabClick);
    }
    window.addEventListener('keydown', this.handleSettingsKeydown);
    this.settingsTriggerBtn.addEventListener('click', this.handleOpenSettingsClick);
    this.settingsCloseBtn.addEventListener('click', this.handleCloseSettingsClick);
    this.settingsBackdropEl.addEventListener('click', this.handleBackdropClick);
    this.settingsGarageBtn.addEventListener('click', this.handleOpenGarageFromSettings);
    this.backToTitleBtn.addEventListener('click', this.handleBackToTitleClick);
    this.muteToggleBtn.addEventListener('click', this.handleMuteClick);
    this.timeCycleBtn.addEventListener('click', this.handleTimeCycleClick);
    this.fpsCounterBtn.addEventListener('click', this.handleFpsCounterClick);
    this.volumeSliderEl.addEventListener('input', this.handleVolumeInput);
    this.pointerLockBtn.addEventListener('click', this.handlePointerLockClick);
    this.adminModeBtn.addEventListener('click', this.handleAdminClick);
    this.mobileGuiBtn.addEventListener('click', this.handleMobileGuiClick);
    this.phoneHostBtn.addEventListener('click', this.handlePhoneHostClick);

    // Show Update Log pop-up automatically once per new version (tracked in localStorage)
    if (shouldShowChangelogOnBoot()) {
      this.setChangelogOpen(true);
    }
  }

  public getLobbyTab(): LobbyTab {
    return this.activeLobbyTab;
  }

  public setLobbyTab(tab: LobbyTab, syncCamera = true): void {
    this.activeLobbyTab = tab;
    for (const [id, btn] of this.lobbyNavButtons) {
      const active = id === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-current', active ? 'page' : 'false');
    }
    for (const [id, panel] of this.lobbyViewPanels) {
      panel.hidden = id !== tab;
    }

    // Lighten the vignette in Garage & Maps so the 3D vehicle and aerial map shine crisply
    this.lobbyVignetteEl.classList.toggle('is-subtle', tab !== 'home');

    if (syncCamera) {
      const targetScene: LobbySceneId =
        tab === 'garage' ? 'garage' : tab === 'maps' ? 'roundabout' : 'showcase';
      this.callbacks.onSelectLobbyScene?.(targetScene);
    }
  }

  public setSettingsTab(tab: SettingsTab): void {
    this.activeSettingsTab = tab;
    for (const [id, btn] of this.settingsTabButtons) {
      const active = id === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    for (const [id, panel] of this.settingsTabPanels) {
      if (id === tab) {
        panel.hidden = false;
        // Re-trigger staggered spring slide-in animation cleanly on tab switch
        panel.classList.remove('is-animating');
        void panel.offsetWidth;
        panel.classList.add('is-animating');
      } else {
        panel.hidden = true;
        panel.classList.remove('is-animating');
      }
    }
  }

  public isSettingsOpen(): boolean {
    return this.settingsOpen;
  }

  public isChangelogOpen(): boolean {
    return this.changelogOpen;
  }

  public setChangelogOpen(open: boolean): void {
    if (this.changelogOpen === open) return;
    this.changelogOpen = open;
    this.changelogBackdropEl.hidden = !open;
    if (open) {
      this.activeChangelogVersion = getLatestChangelogRelease().version;
      this.renderChangelogRelease(this.activeChangelogVersion);
      this.changelogBackdropEl.classList.remove('is-open');
      void this.changelogBackdropEl.offsetWidth;
      this.changelogBackdropEl.classList.add('is-open');
    } else {
      this.changelogBackdropEl.classList.remove('is-open');
      markChangelogSeen(getLatestChangelogRelease().version);
    }
    this.syncTouchOverlayVisibility();
  }

  public setSettingsOpen(open: boolean): void {
    if (this.settingsOpen === open) return;
    this.settingsOpen = open;
    this.settingsBackdropEl.hidden = !open;
    if (open) {
      this.releaseAllTouchPointers();
      // Re-trigger kinetic pop-in animation for tabs and active panel rows
      this.settingsBackdropEl.classList.remove('is-open');
      void this.settingsBackdropEl.offsetWidth;
      this.settingsBackdropEl.classList.add('is-open');
      this.setSettingsTab(this.activeSettingsTab);
    } else {
      this.settingsBackdropEl.classList.remove('is-open');
    }
    this.syncTouchOverlayVisibility();
    this.callbacks.onSettingsOpenChange?.(open);
  }

  public toggleSettings(): void {
    this.setSettingsOpen(!this.settingsOpen);
  }

  public update(data: Readonly<HudTelemetry>): void {
    // 1. Screen mode visibility (Unified Lobby vs In-Game HUD)
    if (data.screenMode !== this.lastScreenMode) {
      this.lastScreenMode = data.screenMode;
      const isLobby = data.screenMode === 'title';
      this.lobbyLayerEl.hidden = !isLobby;
      this.inGameLayerEl.hidden = isLobby;
      this.settingsSessionInGameEl.hidden = isLobby;
      this.settingsSessionLobbyEl.hidden = !isLobby;
      if (isLobby) {
        this.releaseAllTouchPointers();
      }
      this.syncTouchOverlayVisibility();
    }

    // 2. Multi-Scene Lobby active indicator
    if (data.lobbyScene !== this.lastLobbyScene) {
      this.lastLobbyScene = data.lobbyScene;
      for (const [id, btn] of this.lobbySceneButtonMap) {
        const active = id === data.lobbyScene;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
      this.garageOrbitHintEl.hidden = data.lobbyScene !== 'garage';
    }

    // 3. Selected Map highlight
    if (data.selectedMapId !== this.lastSelectedMapId) {
      this.lastSelectedMapId = data.selectedMapId;
      for (const [id, btn] of this.mapCardButtonMap) {
        const active = id === data.selectedMapId;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
      this.updateMapInfoOverlay(data.selectedMapId);
    }
    if (data.selectedMapName !== this.lastSelectedMapName) {
      this.lastSelectedMapName = data.selectedMapName;
      this.lobbyHomeMapEl.textContent = data.selectedMapName;
    }

    // 4. Vehicle name, category & live Garage Spec Sheet
    if (data.vehicleName !== this.lastVehicleName) {
      this.lastVehicleName = data.vehicleName;
      this.lobbyHomeVehicleEl.textContent = data.vehicleName;
    }
    if (data.vehicleCategory !== this.lastVehicleCategory) {
      this.lastVehicleCategory = data.vehicleCategory;
      this.lobbyHomeVehicleCatEl.textContent = data.vehicleCategory;
    }

    if (data.vehicleId !== this.lastVehicleId) {
      this.lastVehicleId = data.vehicleId;
      for (const [id, btn] of this.garageVehicleButtonMap) {
        const active = id === data.vehicleId;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
      this.updateGarageSpecSheet(data.vehicleId);
    }

    // 5. Settings Modal state sync
    if (
      data.lightingPreset !== this.lastLightingPreset ||
      data.autoTimeCycle !== this.lastAutoTimeCycle
    ) {
      this.lastLightingPreset = data.lightingPreset;
      this.lastAutoTimeCycle = data.autoTimeCycle;
      for (const [id, btn] of this.lightingButtonMap) {
        const active = !data.autoTimeCycle && id === data.lightingPreset;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
      this.timeCycleBtn.textContent = data.autoTimeCycle ? 'AUTO TIME: ON' : 'AUTO TIME: OFF';
      this.timeCycleBtn.classList.toggle('is-active', data.autoTimeCycle);
      this.timeCycleBtn.setAttribute('aria-pressed', String(data.autoTimeCycle));
    }

    if (data.fpsCounterEnabled !== this.lastFpsCounterEnabled) {
      this.lastFpsCounterEnabled = data.fpsCounterEnabled;
      this.fpsCounterBtn.textContent = data.fpsCounterEnabled
        ? 'FPS COUNTER: ON'
        : 'FPS COUNTER: OFF';
      this.fpsCounterBtn.classList.toggle('is-active', data.fpsCounterEnabled);
      this.fpsCounterBtn.setAttribute('aria-pressed', String(data.fpsCounterEnabled));
      this.fpsChipEl.hidden = !data.fpsCounterEnabled;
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
      this.volumeSliderEl.style.setProperty('--vol-pct', `${volumePct}%`);
      if (Number(this.volumeSliderEl.value) !== volumePct) {
        this.volumeSliderEl.value = String(volumePct);
      }
    }

    if (data.isPointerLocked !== this.lastPointerLocked) {
      this.lastPointerLocked = data.isPointerLocked;
      this.pointerLockBtn.textContent = data.isPointerLocked ? 'NO CURSOR: ON' : 'NO CURSOR: OFF';
      this.pointerLockBtn.classList.toggle('is-active', data.isPointerLocked);
      this.pointerLockBtn.setAttribute('aria-pressed', String(data.isPointerLocked));
    }

    const roundedAdminSpeed = Math.round(data.adminFlySpeed);
    if (data.isAdminMode !== this.lastAdminMode || roundedAdminSpeed !== this.lastAdminSpeed) {
      this.lastAdminMode = data.isAdminMode;
      this.lastAdminSpeed = roundedAdminSpeed;
      this.adminModeBtn.textContent = data.isAdminMode
        ? `ADMIN FREE-CAM: ON (${roundedAdminSpeed} M/S)`
        : 'ADMIN FREE-CAM: OFF';
      this.adminModeBtn.classList.toggle('is-active', data.isAdminMode);
      this.adminModeBtn.setAttribute('aria-pressed', String(data.isAdminMode));
      this.adminPillEl.hidden = !data.isAdminMode;
      if (data.isAdminMode) {
        this.adminPillEl.textContent = `ADMIN FLY (${roundedAdminSpeed} M/S) · F EXIT`;
      }
      this.syncTouchOverlayVisibility();
    }

    if (data.mobileGuiEnabled !== this.lastMobileGui || data.minimapExpanded !== this.lastMinimapExpanded) {
      this.lastMobileGui = data.mobileGuiEnabled;
      this.lastMinimapExpanded = data.minimapExpanded;
      this.mobileGuiBtn.textContent = data.mobileGuiEnabled ? 'MOBILE GUI: ON' : 'MOBILE GUI: OFF';
      this.mobileGuiBtn.classList.toggle('is-active', data.mobileGuiEnabled);
      this.mobileGuiBtn.setAttribute('aria-pressed', String(data.mobileGuiEnabled));
      this.syncTouchOverlayVisibility();
    }

    if (
      data.phoneHostStatus !== this.lastPhoneHostStatus ||
      data.phoneRoomCode !== this.lastPhoneRoomCode
    ) {
      const roomChanged = data.phoneRoomCode !== this.lastPhoneRoomCode;
      this.lastPhoneHostStatus = data.phoneHostStatus;
      this.lastPhoneRoomCode = data.phoneRoomCode;
      this.syncTouchOverlayVisibility();

      const isHostActive = data.phoneHostStatus !== 'DISCONNECTED';
      this.phoneHostBtn.textContent = isHostActive ? 'PHONE HOST: ON' : 'PHONE HOST: OFF';
      this.phoneHostBtn.classList.toggle('is-active', isHostActive);
      this.phoneHostBtn.setAttribute('aria-pressed', String(isHostActive));

      this.phoneStatusBadgeEl.textContent = data.phoneHostStatus;
      this.phoneStatusBadgeEl.classList.toggle(
        'is-disconnected',
        data.phoneHostStatus === 'DISCONNECTED',
      );
      this.phoneStatusBadgeEl.classList.toggle('is-waiting', data.phoneHostStatus === 'WAITING');
      this.phoneStatusBadgeEl.classList.toggle('is-connected', data.phoneHostStatus === 'CONNECTED');

      this.phonePairCardEl.hidden = !isHostActive;
      if (isHostActive && data.phoneRoomCode) {
        this.phoneRoomCodeEl.textContent = data.phoneRoomCode;
        this.phonePeerIdEl.textContent = `${PEER_ID_PREFIX}${data.phoneRoomCode}`;
        if (roomChanged) {
          const url = buildControllerUrl(data.phoneRoomCode);
          void QRCode.toCanvas(this.phoneQrCanvasEl, url, {
            width: 132,
            margin: 1,
            errorCorrectionLevel: 'M',
            color: {
              dark: '#0b0d10',
              light: '#ffffff',
            },
          }).catch(() => {});
        }
      }
    }

    // 6. In-Game Telemetry
    if (data.screenMode !== 'playing') return;

    if (data.fpsCounterEnabled) {
      const fpsText = String(Math.round(data.fpsValue));
      if (fpsText !== this.lastFpsDisplay) {
        this.lastFpsDisplay = fpsText;
        this.fpsValueEl.textContent = fpsText;
      }
      const msText = data.frameTimeMs.toFixed(1);
      if (msText !== this.lastFrameMsDisplay) {
        this.lastFrameMsDisplay = msText;
        this.frameMsValueEl.textContent = msText;
      }
      const drawText = String(data.drawCalls);
      if (drawText !== this.lastDrawCallsDisplay) {
        this.lastDrawCallsDisplay = drawText;
        this.drawCallsValueEl.textContent = drawText;
      }
    }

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
    const rpmQuantized = Math.round(rpmRatio * 500);
    if (rpmQuantized !== this.lastRpmQuantized) {
      this.lastRpmQuantized = rpmQuantized;
      this.rpmFillEl.style.transform = `scaleX(${(rpmQuantized / 500).toFixed(3)})`;
    }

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
    for (const [, btn] of this.lobbyNavButtons) {
      btn.removeEventListener('click', this.handleLobbyTabClick);
    }
    this.lobbyVersionBtn.removeEventListener('click', this.handleOpenChangelogClick);
    this.settingsVersionBtn.removeEventListener('click', this.handleOpenChangelogClick);
    this.changelogCloseBtn.removeEventListener('click', this.handleCloseChangelogClick);
    this.changelogAckBtn.removeEventListener('click', this.handleCloseChangelogClick);
    this.changelogBackdropEl.removeEventListener('click', this.handleChangelogBackdropClick);
    this.changelogTabsEl.removeEventListener('click', this.handleChangelogTabClick);
    this.lobbyTopSettingsBtn.removeEventListener('click', this.handleOpenSettingsClick);
    this.lobbyHomeDriveBtn.removeEventListener('click', this.handlePlayClick);
    this.lobbyGarageDriveBtn.removeEventListener('click', this.handlePlayClick);
    this.lobbyMapsDriveBtn.removeEventListener('click', this.handlePlayClick);
    this.lobbyHomeGarageBtn.removeEventListener('click', this.handleGoToGarageClick);
    this.lobbyHomeMapsBtn.removeEventListener('click', this.handleGoToMapsClick);
    this.garageVehicleListEl.removeEventListener('click', this.handleVehicleClick);
    this.mapsListEl.removeEventListener('click', this.handleMapCardClick);
    this.lobbySceneBarEl.removeEventListener('click', this.handleLobbySceneClick);

    for (const [, btn] of this.settingsTabButtons) {
      btn.removeEventListener('click', this.handleSettingsTabClick);
    }
    window.removeEventListener('keydown', this.handleSettingsKeydown);
    this.settingsTriggerBtn.removeEventListener('click', this.handleOpenSettingsClick);
    this.settingsCloseBtn.removeEventListener('click', this.handleCloseSettingsClick);
    this.settingsBackdropEl.removeEventListener('click', this.handleBackdropClick);
    this.settingsGarageBtn.removeEventListener('click', this.handleOpenGarageFromSettings);
    this.backToTitleBtn.removeEventListener('click', this.handleBackToTitleClick);
    this.muteToggleBtn.removeEventListener('click', this.handleMuteClick);
    this.timeCycleBtn.removeEventListener('click', this.handleTimeCycleClick);
    this.fpsCounterBtn.removeEventListener('click', this.handleFpsCounterClick);
    this.volumeSliderEl.removeEventListener('input', this.handleVolumeInput);
    this.pointerLockBtn.removeEventListener('click', this.handlePointerLockClick);
    this.adminModeBtn.removeEventListener('click', this.handleAdminClick);
    this.mobileGuiBtn.removeEventListener('click', this.handleMobileGuiClick);
    this.phoneHostBtn.removeEventListener('click', this.handlePhoneHostClick);
    this.lightingGroupEl.removeEventListener('click', this.handleLightingClick);
    this.graphicsGroupEl.removeEventListener('click', this.handleGraphicsClick);

    this.touchController.dispose();

    this.garageVehicleButtonMap.clear();
    this.mapCardButtonMap.clear();
    this.lobbySceneButtonMap.clear();
    this.lightingButtonMap.clear();
    this.graphicsButtonMap.clear();
    this.changelogTabButtonMap.clear();
    this.root.remove();
  }

  private updateGarageSpecSheet(vehicleId: string): void {
    const v = this.vehicleMap.get(vehicleId);
    if (!v) return;
    this.garageSpecNameEl.textContent = v.name;
    this.garageSpecCatEl.textContent = v.category;
    this.garageSpecMassEl.textContent = `${v.massKg} KG`;
    this.garageSpecTorqueEl.textContent = `${v.maxTorqueNm} NM`;
    this.garageSpecRedlineEl.textContent = `${v.redlineRpm.toLocaleString()} RPM`;
    this.garageSpecDriveEl.textContent = `${v.driveType} · ${v.gears}G`;
    this.garageBarAccelEl.style.width = `${v.accelRating}%`;
    this.garageBarSpeedEl.style.width = `${v.topSpeedRating}%`;
    this.garageBarHandlingEl.style.width = `${v.handlingRating}%`;
  }

  private populateVehicleButtons(vehicles: readonly HudVehicleOption[]): void {
    this.garageVehicleListEl.textContent = '';
    this.garageVehicleButtonMap.clear();

    for (const vehicle of vehicles) {
      // Compact slanted horizontal Garage card (scales cleanly from 3 to 100+ vehicles)
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'garage-vehicle-card';
      card.dataset.vehicleId = vehicle.id;
      card.setAttribute('aria-pressed', 'false');
      card.innerHTML = `
        <span class="garage-card-inner">
          <span class="garage-card-top">
            <span class="garage-card-drive">${vehicle.driveType}</span>
            <span class="garage-card-gears">${vehicle.gears}G</span>
          </span>
          <span class="garage-card-name">${vehicle.name}</span>
        </span>
      `;
      this.garageVehicleListEl.appendChild(card);
      this.garageVehicleButtonMap.set(vehicle.id, card);
    }

    this.garageVehicleListEl.addEventListener('click', this.handleVehicleClick);
  }

  private updateMapInfoOverlay(mapId: string): void {
    const m = this.mapConfigMap.get(mapId);
    if (!m) return;
    const isLive = m.status === 'live';
    this.mapInfoEyebrowEl.textContent = m.category;
    this.mapInfoRegionEl.textContent = m.region;
    this.mapInfoNameEl.textContent = m.name;
    this.mapInfoStatusEl.textContent = m.statusLabel;
    this.mapInfoStatusEl.classList.toggle('is-live', isLive);
    this.mapInfoStatusEl.classList.toggle('is-dev', !isLive);
    this.mapInfoDescEl.textContent = m.description;
    this.mapInfoTagsEl.innerHTML = m.highlights
      .map((tag) => `<span class="map-tag">${tag}</span>`)
      .join('');

    this.lobbyHomeEyebrowEl.textContent = m.region;
    this.lobbyHomeMapKickerEl.textContent = isLive ? 'MAP · FLAGSHIP' : 'MAP · กำลังพัฒนา';
    this.lobbyHomeMapSubEl.textContent = isLive ? m.statusLabel : 'กำลังพัฒนา · IN DEV';
    this.settingsMapStatusDescEl.textContent = `${m.name} · ${m.region}`;
    this.settingsMapStatusValEl.textContent = isLive ? m.statusLabel : 'กำลังพัฒนา (IN DEV)';

    const labels = LOBBY_SCENE_LABELS_BY_KIND[m.kind];
    for (const [id, btn] of this.lobbySceneButtonMap) {
      const span = btn.querySelector('span');
      if (span) span.textContent = labels[id];
    }
  }

  private populateMapCards(maps: readonly MapConfig[]): void {
    this.mapsListEl.textContent = '';
    this.mapCardButtonMap.clear();

    for (const m of maps) {
      const isLive = m.status === 'live';
      // Compact slanted horizontal Map card (scales cleanly from 2 to 50+ maps)
      const card = document.createElement('button');
      card.type = 'button';
      card.className = m.playable ? 'map-rail-card' : 'map-rail-card is-disabled';
      card.dataset.mapId = m.id;
      card.disabled = !m.playable;
      card.setAttribute('aria-disabled', String(!m.playable));
      card.setAttribute('aria-pressed', 'false');

      card.innerHTML = `
        <span class="map-rail-inner">
          <span class="map-rail-top">
            <span class="map-rail-region">${m.region}</span>
            <span class="map-rail-dot ${isLive ? 'is-live' : 'is-dev'}">${m.statusLabel}</span>
          </span>
          <span class="map-rail-name">${m.name}</span>
        </span>
      `;

      this.mapsListEl.appendChild(card);
      this.mapCardButtonMap.set(m.id, card);
    }

    this.mapsListEl.addEventListener('click', this.handleMapCardClick);
  }

  private populateLobbySceneButtons(): void {
    this.lobbySceneBarEl.textContent = '';
    this.lobbySceneButtonMap.clear();
    const initialLabels = LOBBY_SCENE_LABELS_BY_KIND.alpine;
    for (const id of LOBBY_SCENE_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lobby-scene-btn';
      btn.dataset.lobbyScene = id;
      btn.innerHTML = `<span>${initialLabels[id]}</span>`;
      btn.setAttribute('aria-pressed', 'false');
      this.lobbySceneBarEl.appendChild(btn);
      this.lobbySceneButtonMap.set(id, btn);
    }
    this.lobbySceneBarEl.addEventListener('click', this.handleLobbySceneClick);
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

  private populateChangelogTabs(): void {
    this.changelogTabsEl.textContent = '';
    this.changelogTabButtonMap.clear();
    for (const release of CHANGELOG_RELEASES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'changelog-ver-tab';
      btn.dataset.changelogVer = release.version;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', 'false');
      btn.innerHTML = `<span>${release.version}</span>`;
      this.changelogTabsEl.appendChild(btn);
      this.changelogTabButtonMap.set(release.version, btn);
    }
    this.changelogTabsEl.addEventListener('click', this.handleChangelogTabClick);
  }

  private renderChangelogRelease(version: string): void {
    const release: ChangelogRelease =
      CHANGELOG_RELEASES.find((r) => r.version === version) ?? getLatestChangelogRelease();
    this.activeChangelogVersion = release.version;

    for (const [ver, btn] of this.changelogTabButtonMap) {
      const active = ver === release.version;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }

    this.changelogHeadingEl.textContent = `${release.version} — ${release.title}`;
    this.changelogSubEl.textContent = release.subtitle;
    this.changelogDateEl.textContent = release.date;

    const groupMeta: ReadonlyArray<{
      badge: ChangelogRelease['items'][number]['badge'];
      label: string;
    }> = [
      { badge: 'NEW', label: 'NEW FEATURES' },
      { badge: 'BETA', label: 'BETA' },
      { badge: 'IMPROVED', label: 'IMPROVED & FIXES' },
      { badge: 'ROADMAP', label: 'ROADMAP' },
    ];

    let animIdx = 0;
    this.changelogListEl.innerHTML = groupMeta
      .map(({ badge, label }) => {
        const grouped = release.items.filter((item) => item.badge === badge);
        if (grouped.length === 0) return '';
        const slug = badge.toLowerCase();
        const rowsHtml = grouped
          .map(
            (item) => `
              <article class="changelog-item is-${slug}" style="--r:${animIdx++}">
                <span class="changelog-badge is-${slug}">${item.badge}</span>
                <div class="changelog-item-copy">
                  <h3 class="changelog-item-title">${item.title}</h3>
                  <p class="changelog-item-desc">${item.description}</p>
                </div>
              </article>
            `,
          )
          .join('');

        return `
          <section class="changelog-group is-${slug}">
            <header class="changelog-group-header">
              <span class="changelog-group-title">${label}</span>
              <span class="changelog-group-count">${grouped.length}</span>
            </header>
            <div class="changelog-group-list">${rowsHtml}</div>
          </section>
        `;
      })
      .join('');
  }

  private bindTouchButtons(): void {
    const steerCluster = this.touchLayerEl.querySelector<HTMLElement>('[data-ui="mobile-steer-cluster"]');
    const steerButtons = Array.from(
      this.touchLayerEl.querySelectorAll<HTMLButtonElement>('[data-touch="left"], [data-touch="right"]'),
    );
    if (steerCluster && steerButtons.length > 0) {
      this.touchController.bindSlidingSteerGroup(steerCluster, steerButtons, 'touch');
    }

    const pedalButtons = Array.from(
      this.touchLayerEl.querySelectorAll<HTMLButtonElement>(
        '[data-touch="throttle"], [data-touch="brake"], [data-touch="handbrake"]',
      ),
    );
    this.touchController.bindButtons(pedalButtons, 'touch');
  }

  private syncTouchOverlayVisibility(): void {
    const showTouch =
      this.lastScreenMode === 'playing' &&
      Boolean(this.lastMobileGui) &&
      !this.settingsOpen &&
      !this.changelogOpen &&
      !this.lastAdminMode &&
      !this.lastMinimapExpanded &&
      this.lastPhoneHostStatus !== 'CONNECTED';
    this.touchLayerEl.hidden = !showTouch;
    this.telemetryBoxEl.classList.toggle('is-mobile-lifted', showTouch);
    if (!showTouch) {
      this.releaseAllTouchPointers();
    }
  }

  private releaseAllTouchPointers(): void {
    this.touchController.releaseAll();
  }

  private readonly handleLobbyTabClick = (event: MouseEvent): void => {
    const btn = event.currentTarget;
    if (!(btn instanceof HTMLButtonElement)) return;
    btn.blur();
    const tab = btn.dataset.lobbyTab as LobbyTab | undefined;
    if (tab) this.setLobbyTab(tab, true);
  };

  private readonly handleGoToGarageClick = (): void => {
    this.lobbyHomeGarageBtn.blur();
    this.setLobbyTab('garage', true);
  };

  private readonly handleGoToMapsClick = (): void => {
    this.lobbyHomeMapsBtn.blur();
    this.setLobbyTab('maps', true);
  };

  private readonly handleLobbySceneClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const btn = target.closest<HTMLButtonElement>('[data-lobby-scene]');
    if (!btn) return;
    btn.blur();
    const scene = btn.dataset.lobbyScene as LobbySceneId | undefined;
    if (scene) this.callbacks.onSelectLobbyScene?.(scene);
  };

  private readonly handleMapCardClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const btn = target.closest<HTMLButtonElement>('[data-map-id]');
    if (!btn || btn.disabled) return;
    btn.blur();
    const id = btn.dataset.mapId;
    if (id) this.callbacks.onSelectMap?.(id);
  };

  private readonly handlePlayClick = (): void => {
    this.setSettingsOpen(false);
    this.callbacks.onPlay?.();
  };

  private readonly handleSettingsTabClick = (event: MouseEvent): void => {
    const btn = event.currentTarget;
    if (!(btn instanceof HTMLButtonElement)) return;
    btn.blur();
    const tab = btn.dataset.settingsTab as SettingsTab | undefined;
    if (tab && tab !== this.activeSettingsTab) {
      this.setSettingsTab(tab);
    }
  };

  private readonly handleSettingsKeydown = (event: KeyboardEvent): void => {
    if (
      !this.settingsOpen ||
      this.changelogOpen ||
      event.repeat ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return;
    }
    const order: readonly SettingsTab[] = ['display', 'audio', 'controls', 'session'];
    const idx = order.indexOf(this.activeSettingsTab);
    if (event.key === 'q' || event.key === 'Q' || event.key === '[') {
      this.setSettingsTab(order[(idx - 1 + order.length) % order.length]);
    } else if (event.key === 'e' || event.key === 'E' || event.key === ']') {
      this.setSettingsTab(order[(idx + 1) % order.length]);
    }
  };

  private readonly handleOpenSettingsClick = (): void => {
    this.lobbyTopSettingsBtn.blur();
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

  private readonly handleOpenGarageFromSettings = (): void => {
    this.settingsGarageBtn.blur();
    this.setSettingsOpen(false);
    this.setLobbyTab('garage', true);
    this.callbacks.onOpenGarage?.();
  };

  private readonly handleBackToTitleClick = (): void => {
    this.backToTitleBtn.blur();
    this.setSettingsOpen(false);
    this.setLobbyTab('home', true);
    this.callbacks.onBackToTitle?.();
  };

  private readonly handleVehicleClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const btn = target.closest<HTMLButtonElement>('[data-vehicle-id]');
    if (!btn) return;
    btn.blur();
    const id = btn.dataset.vehicleId;
    if (id) this.callbacks.onSelectVehicle?.(id);
  };

  private readonly handleLightingClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    target.blur();
    const id = target.dataset.lightingId as LightingPresetId | undefined;
    if (id) this.callbacks.onSelectLighting?.(id);
  };

  private readonly handleTimeCycleClick = (): void => {
    this.timeCycleBtn.blur();
    this.callbacks.onToggleAutoTimeCycle?.(!this.lastAutoTimeCycle);
  };

  private readonly handleFpsCounterClick = (): void => {
    this.fpsCounterBtn.blur();
    this.callbacks.onToggleFpsCounter?.(!this.lastFpsCounterEnabled);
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
    const raw = Math.min(Math.max(Number(this.volumeSliderEl.value), 0), 100);
    this.volumeSliderEl.style.setProperty('--vol-pct', `${raw}%`);
    this.callbacks.onMasterVolumeChange?.(raw / 100);
  };

  private readonly handlePointerLockClick = (): void => {
    this.pointerLockBtn.blur();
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

  private readonly handlePhoneHostClick = (): void => {
    this.phoneHostBtn.blur();
    const currentlyActive =
      this.lastPhoneHostStatus !== null && this.lastPhoneHostStatus !== 'DISCONNECTED';
    this.callbacks.onTogglePhoneHost?.(!currentlyActive);
  };

  private readonly handleOpenChangelogClick = (): void => {
    this.lobbyVersionBtn.blur();
    this.settingsVersionBtn.blur();
    this.setChangelogOpen(true);
  };

  private readonly handleCloseChangelogClick = (): void => {
    this.changelogCloseBtn.blur();
    this.changelogAckBtn.blur();
    this.setChangelogOpen(false);
  };

  private readonly handleChangelogBackdropClick = (event: MouseEvent): void => {
    if (event.target === this.changelogBackdropEl) {
      this.setChangelogOpen(false);
    }
  };

  private readonly handleChangelogTabClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const btn = target.closest<HTMLButtonElement>('[data-changelog-ver]');
    if (!btn) return;
    btn.blur();
    const ver = btn.dataset.changelogVer;
    if (ver) {
      this.renderChangelogRelease(ver);
    }
  };

  private query(selector: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(selector);
    if (!el) {
      throw new Error(`HUD element missing: ${selector}`);
    }
    return el;
  }
}
