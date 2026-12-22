import * as THREE from 'three';
import { Camera, type LobbySceneId } from '../core/Camera';
import { Engine } from '../core/Engine';
import { Input, type FreeCamInputState } from '../core/Input';
import type { LightingPresetId } from '../core/LightingPresets';
import { Scene, type GraphicsQuality } from '../core/Scene';
import { DEFAULT_MAP_ID, getMapConfig, MAP_CATALOG } from '../data/maps';
import { DEFAULT_VEHICLE_ID, getVehicleConfig, listVehicles } from '../data/vehicles';
import { Vehicle } from '../entities/Vehicle';
import { DriftEffects } from '../systems/DriftEffects';
import {
  PhoneControllerHost,
  type PhoneConnectionStatus,
} from '../systems/PhoneController';
import { HUD, type HudTelemetry, type HudVehicleOption, type ScreenMode } from '../ui/HUD';
import { Minimap, type MinimapTelemetry } from '../ui/Minimap';
import { WorldManager } from '../world/WorldManager';

const IDLE_FREECAM_INPUT: Readonly<FreeCamInputState> = {
  forward: 0,
  right: 0,
  vertical: 0,
  boost: false,
};

// Hero showcase spot on Bangsaen Sai 1 directly in front of Bangsaen Roundabout Monument
const BANGSAEN_ROUNDABOUT_POS = new THREE.Vector3(130.27, 0, -69.97);
const BANGSAEN_SHOWCASE_POS = new THREE.Vector3(86.2, 0, -64.6);
const BANGSAEN_SHOWCASE_HEADING = Math.atan2(15.4, -10.6);

const FPS_COUNTER_STORAGE_KEY = 'drivevibe_fps_counter';
const FPS_HUD_UPDATE_INTERVAL_SEC = 0.4;

function loadFpsCounterPref(): boolean {
  try {
    return window.localStorage.getItem(FPS_COUNTER_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveFpsCounterPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(FPS_COUNTER_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return coarse || navigator.maxTouchPoints > 1;
}

export function bootGame(): void {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('Root #app container not found.');
  }

  const scene = new Scene(container);
  const worldManager = new WorldManager(scene);
  const input = new Input();
  const camera = new Camera(scene.renderer.domElement);

  let screenMode: ScreenMode = 'title';
  let selectedMapId = DEFAULT_MAP_ID;
  let audioUnlocked = false;
  let audioMuted = false;
  let masterVolume = 1.0;
  let mobileGuiEnabled = detectTouchDevice();
  let fpsCounterEnabled = loadFpsCounterPref();
  let graphicsQuality: GraphicsQuality = scene.getGraphicsQuality();
  let mapLoaded = false;

  // Wireless Phone Controller Host (Beta) — feeds analog packets directly into Input.ts
  let phoneHostStatus: PhoneConnectionStatus = 'DISCONNECTED';
  let phoneRoomCode = '';
  const phoneHost = new PhoneControllerHost({
    onStatusChange: (status, roomCode) => {
      phoneHostStatus = status;
      phoneRoomCode = roomCode;
      if (status !== 'CONNECTED') {
        input.clearExternalInput();
      }
      minimap.setMobileLayout(mobileGuiEnabled && status !== 'CONNECTED');
    },
    onInput: (packet) => {
      input.setExternalInput(packet);
    },
  });

  // Start in real-time Title Screen showcase mode
  camera.setTitleShowcase(true);

  let activeVehicle = new Vehicle(getVehicleConfig(DEFAULT_VEHICLE_ID));
  activeVehicle.setAudioMasterVolume(masterVolume);
  scene.add(activeVehicle.root);

  const driftEffects = new DriftEffects();
  scene.add(driftEffects.root);

  const syncVehicleGroundSampler = (): void => {
    activeVehicle.setGroundSampler(worldManager.getGroundSampler());
  };

  const placeVehicleAtShowcase = (): void => {
    const alpinePoses = worldManager.getAlpinePoses();
    if (alpinePoses) {
      const s = alpinePoses.spawn;
      activeVehicle.setPose(new THREE.Vector3(s.x, s.y, s.z), s.heading);
      camera.snapToHeading(s.heading);
      return;
    }
    if (mapLoaded) {
      activeVehicle.setPose(BANGSAEN_SHOWCASE_POS, BANGSAEN_SHOWCASE_HEADING);
      camera.snapToHeading(BANGSAEN_SHOWCASE_HEADING);
    } else {
      activeVehicle.setPose(new THREE.Vector3(0, 0, 0), 0);
      camera.snapToHeading(0);
    }
  };

  const minimap = new Minimap(container, {
    onTeleport: (target) => {
      const sampler = worldManager.getGroundSampler();
      const y = sampler ? sampler(target.x, target.z).height : 0;
      const dest = new THREE.Vector3(target.x, y, target.z);
      activeVehicle.setPose(dest, target.heading);
      driftEffects.breakMarks();
      camera.snapToHeading(target.heading);
      if (camera.isAdminMode()) {
        camera.teleportAdminNear(dest, target.heading);
      }
    },
    onExpandedChange: (expanded) => {
      if (expanded && camera.isPointerLocked()) {
        camera.exitPointerLock();
      }
    },
  });
  minimap.setVisible(false);
  minimap.setMobileLayout(mobileGuiEnabled);

  let mapSwitchToken = 0;

  const loadSelectedMap = async (mapId: string): Promise<void> => {
    const cfg = getMapConfig(mapId);
    if (!cfg.playable) return;
    const token = ++mapSwitchToken;

    if (cfg.kind === 'alpine') {
      const poses = worldManager.loadAlpinePass();
      if (token !== mapSwitchToken || !poses) return;
      selectedMapId = cfg.id;
      const mapData = worldManager.getMapData();
      if (mapData) {
        minimap.setMapData(mapData);
        mapLoaded = true;
      }
      syncVehicleGroundSampler();
      activeVehicle.setPose(
        new THREE.Vector3(poses.spawn.x, poses.spawn.y, poses.spawn.z),
        poses.spawn.heading,
      );
      driftEffects.reset();
      camera.snapToHeading(poses.spawn.heading);
      return;
    }

    const spawn = await worldManager.loadOsmMap(cfg.osmPath);
    if (token !== mapSwitchToken || !spawn) return;
    selectedMapId = cfg.id;
    const mapData = worldManager.getMapData();
    if (mapData) {
      minimap.setMapData(mapData);
      mapLoaded = true;
    }
    syncVehicleGroundSampler();
    activeVehicle.setPose(BANGSAEN_SHOWCASE_POS, BANGSAEN_SHOWCASE_HEADING);
    driftEffects.reset();
    camera.snapToHeading(BANGSAEN_SHOWCASE_HEADING);
  };

  // Boot immediately into the flagship LIVE map (`alpine-pass` — Swiss Alpine Pass)
  void loadSelectedMap(DEFAULT_MAP_ID);

  const switchVehicle = (vehicleId: string): void => {
    if (vehicleId === activeVehicle.config.id) return;

    const prevState = activeVehicle.getPhysicsState();
    const spawnPos = prevState.position.clone();
    const spawnHeading = prevState.heading;

    // Fully remove and dispose previous vehicle (Geometry, Material, Texture & AudioNodes)
    scene.remove(activeVehicle.root);
    activeVehicle.dispose();

    const nextVehicle = new Vehicle(getVehicleConfig(vehicleId));
    nextVehicle.setGroundSampler(worldManager.getGroundSampler());
    nextVehicle.setEnvironmentNightFactor(scene.getNightGlowFactor());
    nextVehicle.setPose(spawnPos, spawnHeading);
    nextVehicle.setAudioMuted(audioMuted);
    nextVehicle.setAudioMasterVolume(masterVolume);
    if (audioUnlocked) {
      nextVehicle.unlockAudio();
    }

    activeVehicle = nextVehicle;
    scene.add(activeVehicle.root);
    driftEffects.breakMarks();
  };

  const setLightingPreset = (presetId: LightingPresetId): void => {
    scene.setAutoTimeCycle(false, false);
    const preset = scene.setLightingPreset(presetId);
    worldManager.applyLightingPreset(preset);
    activeVehicle.setEnvironmentNightFactor(scene.getNightGlowFactor());
  };

  const setAutoTimeCycle = (enabled: boolean): void => {
    scene.setAutoTimeCycle(enabled);
    if (!enabled) {
      worldManager.applyLightingPreset(scene.getLightingPreset());
      activeVehicle.setEnvironmentNightFactor(scene.getNightGlowFactor());
    }
  };

  const toggleMute = (): void => {
    audioMuted = !audioMuted;
    activeVehicle.setAudioMuted(audioMuted);
  };

  const setMasterVolume = (volume: number): void => {
    masterVolume = THREE.MathUtils.clamp(volume, 0, 1);
    activeVehicle.setAudioMasterVolume(masterVolume);
    if (masterVolume > 0 && audioMuted) {
      audioMuted = false;
      activeVehicle.setAudioMuted(false);
    }
  };

  const enterPlayingMode = (): void => {
    if (screenMode === 'playing') return;
    screenMode = 'playing';
    audioUnlocked = true;
    activeVehicle.unlockAudio();

    const phys = activeVehicle.getPhysicsState();
    camera.transitionFromTitleToChase(phys.heading);
    minimap.setVisible(true);
    minimap.setMobileLayout(mobileGuiEnabled && phoneHostStatus !== 'CONNECTED');
  };

  const returnToTitleScreen = (targetScene: LobbySceneId = 'showcase'): void => {
    screenMode = 'title';
    input.clearTouchControls();
    minimap.setExpanded(false);
    minimap.setVisible(false);
    camera.setLobbyScene(targetScene);
    camera.setTitleShowcase(true);
    driftEffects.reset();
    placeVehicleAtShowcase();
  };

  const vehicleOptions: HudVehicleOption[] = listVehicles().map((v) => {
    const p = v.physics;
    const torqueToWeight = p.maxTorque / Math.max(p.mass, 100);
    const accelRating = Math.round(THREE.MathUtils.clamp((torqueToWeight / 0.62) * 100, 38, 98));
    const topGear = p.gearRatios[p.gearRatios.length - 1] ?? 1.0;
    const estTopKmh =
      ((p.redlineRpm / (topGear * p.finalDrive)) / 60) *
      (2 * Math.PI * v.model.wheelRadius) *
      3.6;
    const topSpeedRating = Math.round(THREE.MathUtils.clamp((estTopKmh / 320) * 100, 42, 98));
    const handlingRating = Math.round(THREE.MathUtils.clamp(((p.grip - 0.7) / 0.7) * 100, 45, 96));

    return {
      id: v.id,
      name: v.name,
      category: v.category,
      massKg: p.mass,
      maxTorqueNm: p.maxTorque,
      redlineRpm: p.redlineRpm,
      driveType: p.driveType,
      gears: p.gearRatios.length,
      accelRating,
      topSpeedRating,
      handlingRating,
    };
  });

  const hud = new HUD(container, vehicleOptions, MAP_CATALOG, {
    onPlay: enterPlayingMode,
    onBackToTitle: () => returnToTitleScreen('showcase'),
    onOpenGarage: () => returnToTitleScreen('garage'),
    onSettingsOpenChange: (open) => {
      if (screenMode === 'playing') {
        minimap.setVisible(!open);
      }
      if (open) {
        input.clearTouchControls();
        if (camera.isPointerLocked()) {
          camera.exitPointerLock();
        }
        if (minimap.isExpanded()) {
          minimap.setExpanded(false);
        }
      }
    },
    onSelectVehicle: switchVehicle,
    onSelectMap: (mapId) => {
      if (mapId !== selectedMapId) {
        void loadSelectedMap(mapId);
      }
    },
    onSelectLobbyScene: (sceneId: LobbySceneId) => {
      camera.setLobbyScene(sceneId);
    },
    onSelectLighting: setLightingPreset,
    onToggleAutoTimeCycle: setAutoTimeCycle,
    onToggleFpsCounter: (enabled) => {
      fpsCounterEnabled = enabled;
      saveFpsCounterPref(enabled);
    },
    onToggleMute: toggleMute,
    onMasterVolumeChange: setMasterVolume,
    onTogglePointerLock: () => {
      if (screenMode === 'playing') {
        camera.togglePointerLock();
      }
    },
    onToggleAdminMode: () => {
      if (screenMode === 'playing') {
        camera.toggleAdminMode();
      }
    },
    onToggleMobileGui: (enabled) => {
      mobileGuiEnabled = enabled;
      if (!enabled) {
        input.clearTouchControls();
      }
      minimap.setMobileLayout(enabled && phoneHostStatus !== 'CONNECTED');
    },
    onTogglePhoneHost: (enabled) => {
      if (enabled) {
        phoneHost.start();
      } else {
        phoneHost.stop();
        input.clearExternalInput();
      }
    },
    onSelectGraphicsQuality: (quality) => {
      graphicsQuality = quality;
      scene.setGraphicsQuality(quality);
    },
    onTouchControl: (control, active) => {
      input.setTouchControl(control, active);
    },
  });

  // Unlock Web Audio API cleanly on first user interaction
  input.onFirstInteraction(() => {
    audioUnlocked = true;
    activeVehicle.unlockAudio();
  });

  // In-game hotkeys (ignored on Title Screen or while Settings Modal is open)
  input.onCameraToggle(() => {
    if (screenMode === 'playing' && !hud.isSettingsOpen() && !camera.isAdminMode()) {
      camera.toggleMode();
    }
  });

  input.onAdminToggle(() => {
    if (screenMode === 'playing' && !hud.isSettingsOpen()) {
      camera.toggleAdminMode();
    }
  });

  input.onMapToggle(() => {
    if (screenMode === 'playing' && !hud.isSettingsOpen()) {
      minimap.toggleExpanded();
    }
  });

  // Escape priority: close Update Log -> close Expanded Map -> close Settings -> open Settings (when playing & unlocked)
  input.onEscape(() => {
    if (hud.isChangelogOpen()) {
      hud.setChangelogOpen(false);
      return;
    }
    if (minimap.isExpanded()) {
      minimap.setExpanded(false);
      return;
    }
    if (hud.isSettingsOpen()) {
      hud.setSettingsOpen(false);
      return;
    }
    if (screenMode === 'playing' && !camera.isPointerLocked()) {
      hud.setSettingsOpen(true);
    }
  });

  // Reusable HUD & Minimap telemetry payloads (zero per-frame allocations)
  const hudTelemetry: HudTelemetry = {
    screenMode,
    lobbyScene: camera.getLobbyScene(),
    selectedMapId,
    selectedMapName: getMapConfig(selectedMapId).name,
    vehicleId: activeVehicle.config.id,
    vehicleName: activeVehicle.config.name,
    vehicleCategory: activeVehicle.config.category,
    speedKmh: 0,
    gearDisplay: '1',
    rpm: activeVehicle.config.physics.idleRpm,
    maxRpm: activeVehicle.config.physics.redlineRpm,
    isDrifting: false,
    driftAngle: 0,
    isMuted: audioMuted,
    masterVolume,
    isPointerLocked: camera.isPointerLocked(),
    isAdminMode: camera.isAdminMode(),
    adminFlySpeed: camera.getAdminFlySpeed(),
    lightingPreset: scene.getLightingPreset().id,
    autoTimeCycle: scene.isAutoTimeCycle(),
    fpsCounterEnabled,
    fpsValue: 60,
    frameTimeMs: 16.7,
    drawCalls: 0,
    mobileGuiEnabled,
    minimapExpanded: minimap.isExpanded(),
    phoneHostStatus,
    phoneRoomCode,
    graphicsQuality,
  };

  const minimapTelemetry: MinimapTelemetry = {
    vehicle: { x: 0, z: 0, heading: 0 },
    adminCam: { x: 0, z: 0, heading: 0 },
    isAdminMode: false,
  };

  let smoothedFps = 60;
  let fpsAccumSec = 0;
  let fpsAccumFrames = 0;
  let hudSampleFps = 60;
  let hudSampleFrameMs = 16.7;
  let hudSampleDrawCalls = 0;

  const engine = new Engine({
    onFixedUpdate: (fixedDt) => {
      // Suspend driving physics controls on Title Screen, in Settings, in Admin Free-Cam, or Expanded Map
      if (
        screenMode !== 'playing' ||
        hud.isSettingsOpen() ||
        hud.isChangelogOpen() ||
        camera.isAdminMode() ||
        minimap.isExpanded()
      ) {
        return;
      }
      activeVehicle.fixedUpdate(input.getState(), fixedDt);
    },
    onRenderUpdate: (dt, alpha) => {
      if (dt > 0.0005 && dt < 0.5) {
        smoothedFps = THREE.MathUtils.lerp(smoothedFps, 1 / dt, 0.12);
        fpsAccumSec += dt;
        fpsAccumFrames += 1;
        if (fpsAccumSec >= FPS_HUD_UPDATE_INTERVAL_SEC) {
          hudSampleFps = fpsAccumFrames / fpsAccumSec;
          hudSampleFrameMs = (fpsAccumSec / fpsAccumFrames) * 1000;
          hudSampleDrawCalls = scene.renderer.info.render.calls;
          fpsAccumSec = 0;
          fpsAccumFrames = 0;
        }
      }

      const cycleState = scene.updateTimeCycle(dt);
      if (cycleState.active) {
        worldManager.syncDynamicAtmosphere(
          cycleState.sunDir,
          cycleState.sunColorHex,
          cycleState.nightGlowFactor,
        );
      }
      activeVehicle.setEnvironmentNightFactor(cycleState.nightGlowFactor);

      const isAdmin = camera.isAdminMode();
      const simPaused =
        screenMode !== 'playing' ||
        hud.isSettingsOpen() ||
        hud.isChangelogOpen() ||
        isAdmin ||
        minimap.isExpanded();

      activeVehicle.setAudioPaused(simPaused);
      activeVehicle.update(dt, alpha);

      const camTarget = activeVehicle.getCameraTarget();

      if (screenMode === 'title') {
        const alpinePoses = worldManager.getAlpinePoses();
        camera.updateTitleShowcase(
          camTarget,
          !alpinePoses && mapLoaded ? BANGSAEN_ROUNDABOUT_POS : null,
          dt,
          alpinePoses,
        );
        scene.updateShadowFocus(camTarget.position);
      } else if (isAdmin) {
        const freezeFly = minimap.isExpanded() || hud.isSettingsOpen() || hud.isChangelogOpen();
        camera.updateAdminFreeCam(
          freezeFly ? IDLE_FREECAM_INPUT : input.getFreeCamState(),
          dt,
        );
        scene.updateShadowFocus(camera.camera.position);
      } else {
        camera.update(camTarget, dt);
        scene.updateShadowFocus(camTarget.position);
      }

      worldManager.update(dt, camera.camera.position);

      const phys = activeVehicle.getPhysicsState();
      driftEffects.update(
        phys,
        activeVehicle.config,
        worldManager.getGroundSampler(),
        dt,
        cycleState.nightGlowFactor,
        simPaused,
      );

      hudTelemetry.screenMode = screenMode;
      hudTelemetry.lobbyScene = camera.getLobbyScene();
      hudTelemetry.selectedMapId = selectedMapId;
      hudTelemetry.selectedMapName = getMapConfig(selectedMapId).name;
      hudTelemetry.vehicleId = activeVehicle.config.id;
      hudTelemetry.vehicleName = activeVehicle.config.name;
      hudTelemetry.vehicleCategory = activeVehicle.config.category;
      hudTelemetry.speedKmh = phys.speedKmh;
      hudTelemetry.gearDisplay = phys.gearDisplay;
      hudTelemetry.rpm = phys.rpm;
      hudTelemetry.maxRpm = phys.maxRpm;
      hudTelemetry.isDrifting = phys.isDrifting;
      hudTelemetry.driftAngle = phys.driftAngle;
      hudTelemetry.isMuted = audioMuted;
      hudTelemetry.masterVolume = masterVolume;
      hudTelemetry.isPointerLocked = camera.isPointerLocked();
      hudTelemetry.isAdminMode = isAdmin;
      hudTelemetry.adminFlySpeed = camera.getAdminFlySpeed();
      hudTelemetry.lightingPreset = scene.getLightingPreset().id;
      hudTelemetry.autoTimeCycle = scene.isAutoTimeCycle();
      hudTelemetry.fpsCounterEnabled = fpsCounterEnabled;
      hudTelemetry.fpsValue = hudSampleFps;
      hudTelemetry.frameTimeMs = hudSampleFrameMs;
      hudTelemetry.drawCalls = hudSampleDrawCalls;
      hudTelemetry.mobileGuiEnabled = mobileGuiEnabled;
      hudTelemetry.minimapExpanded = minimap.isExpanded();
      hudTelemetry.phoneHostStatus = phoneHostStatus;
      hudTelemetry.phoneRoomCode = phoneRoomCode;
      hudTelemetry.graphicsQuality = graphicsQuality;
      hud.update(hudTelemetry);

      // 2-Way Telemetry Stream (~25 Hz throttled internally in PhoneControllerHost; zero duplicate physics!)
      phoneHost.sendTelemetry(
        phys.speedKmh,
        phys.rpm,
        phys.maxRpm,
        phys.gearDisplay,
        phys.isDrifting,
        phys.driftAngle,
        activeVehicle.config.name,
      );

      if (screenMode === 'playing') {
        minimapTelemetry.vehicle.x = phys.position.x;
        minimapTelemetry.vehicle.z = phys.position.z;
        minimapTelemetry.vehicle.heading = phys.heading;
        if (minimapTelemetry.adminCam) {
          minimapTelemetry.adminCam.x = camera.camera.position.x;
          minimapTelemetry.adminCam.z = camera.camera.position.z;
          minimapTelemetry.adminCam.heading = camera.getAdminHeading();
        }
        minimapTelemetry.isAdminMode = isAdmin;
        minimap.update(minimapTelemetry);
      }

      scene.render(camera.camera);
    },
    onResize: (width, height) => {
      scene.resize(width, height);
      camera.resize(width, height);
      minimap.resize();
    },
  });

  engine.start();

  // Lightweight QA / telemetry bridge for route, map & FPS verification (zero runtime overhead)
  (
    window as unknown as {
      __DRIVE_VIBE_QA__?: {
        play: () => void;
        switchVehicle: (vehicleId: string) => void;
        switchMap: (mapId: string) => Promise<void>;
        teleport: (x: number, z: number, headingRad: number) => void;
        setAerialCamera: (x: number, y: number, z: number, yaw: number, pitch: number) => void;
        exitAerialCamera: () => void;
        setLighting: (presetId: LightingPresetId) => void;
        setAutoTimeCycle: (enabled: boolean) => void;
        getStats: () => {
          fps: number;
          calls: number;
          triangles: number;
          geometries: number;
          textures: number;
          screenMode: ScreenMode;
          mapId: string;
          alpineStats: ReturnType<typeof worldManager.getAlpineStats>;
          vehicleId: string;
          modelStatus: string;
          pos: { x: number; y: number; z: number };
          heading: number;
          speedKmh: number;
          isDrifting: boolean;
          driftAngle: number;
        };
      };
    }
  ).__DRIVE_VIBE_QA__ = {
    play: () => {
      enterPlayingMode();
    },
    switchVehicle: (vehicleId: string) => {
      switchVehicle(vehicleId);
    },
    switchMap: (mapId: string) => loadSelectedMap(mapId),
    teleport: (x: number, z: number, headingRad: number) => {
      const sampler = worldManager.getGroundSampler();
      const y = sampler ? sampler(x, z).height : 0;
      const dest = new THREE.Vector3(x, y, z);
      activeVehicle.setPose(dest, headingRad);
      driftEffects.breakMarks();
      camera.snapToHeading(headingRad);
      if (camera.isAdminMode()) {
        camera.teleportAdminNear(dest, headingRad);
      }
    },
    setAerialCamera: (x: number, y: number, z: number, yaw: number, pitch: number) => {
      camera.setAdminPose(x, y, z, yaw, pitch);
    },
    exitAerialCamera: () => {
      camera.setAdminMode(false);
    },
    setLighting: (presetId: LightingPresetId) => {
      setLightingPreset(presetId);
    },
    setAutoTimeCycle: (enabled: boolean) => {
      setAutoTimeCycle(enabled);
    },
    getStats: () => {
      const phys = activeVehicle.getPhysicsState();
      const info = scene.renderer.info;
      return {
        fps: Math.round(smoothedFps * 10) / 10,
        calls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        screenMode,
        mapId: selectedMapId,
        alpineStats: worldManager.getAlpineStats(),
        vehicleId: activeVehicle.config.id,
        modelStatus: activeVehicle.getModelStatus(),
        pos: {
          x: Math.round(phys.position.x * 100) / 100,
          y: Math.round(phys.position.y * 100) / 100,
          z: Math.round(phys.position.z * 100) / 100,
        },
        heading: Math.round(phys.heading * 1000) / 1000,
        speedKmh: Math.round(phys.speedKmh * 10) / 10,
        isDrifting: phys.isDrifting,
        driftAngle: Math.round(phys.driftAngle * 10) / 10,
      };
    },
  };

  // Clean shutdown on HMR or page unload (including iOS Safari pagehide)
  let cleanedUp = false;
  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    phoneHost.dispose();
    engine.dispose();
    driftEffects.dispose();
    activeVehicle.dispose();
    worldManager.dispose();
    minimap.dispose();
    camera.dispose();
    input.dispose();
    hud.dispose();
    scene.dispose();
  };
  window.addEventListener('beforeunload', cleanup);
  window.addEventListener('pagehide', cleanup);
}
