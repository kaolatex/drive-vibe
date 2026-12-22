import type { LightingPreset } from '../core/LightingPresets';
import type { Scene } from '../core/Scene';
import {
  buildAlpinePassWorld,
  type AlpineLobbyPoses,
  type BuiltAlpinePassWorld,
} from '../maps/alpinePass';
import type { GroundHeightSampler } from '../systems/VehiclePhysics';
import {
  OsmMapBuilder,
  type BuiltOsmWorld,
  type OsmMapData,
  type OsmSpawnPoint,
} from './OsmMapBuilder';

export type WorldLoadStatus = 'fallback-grid' | 'loading' | 'loaded';
export type ActiveWorldKind = 'none' | 'alpine' | 'osm';

const DEFAULT_MAP_PATH = '/assets/maps/bangsaen.json';

/**
 * Manages loading both procedural/spline worlds (Swiss Alpine Pass) and offline OSM datasets
 * (Bangsaen Coast), cleanly disposing the previous world before mounting the next one.
 */
export class WorldManager {
  private readonly scene: Scene;
  private activeOsmWorld: BuiltOsmWorld | null = null;
  private activeAlpineWorld: BuiltAlpinePassWorld | null = null;
  private activeMapData: OsmMapData | null = null;
  private activeKind: ActiveWorldKind = 'none';
  private status: WorldLoadStatus = 'fallback-grid';
  private disposed = false;
  private loadToken = 0;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public getStatus(): WorldLoadStatus {
    return this.status;
  }

  public getActiveKind(): ActiveWorldKind {
    return this.activeKind;
  }

  public getMapData(): OsmMapData | null {
    return this.activeMapData;
  }

  public getAlpinePoses(): AlpineLobbyPoses | null {
    return this.activeAlpineWorld?.lobbyPoses ?? null;
  }

  /** Returns a ground-height & surface-normal sampler when on elevated terrain (null on flat OSM maps). */
  public getGroundSampler(): GroundHeightSampler | null {
    if (!this.activeAlpineWorld) return null;
    const alpine = this.activeAlpineWorld;
    return (x, z, hintY) => alpine.sampleGround(x, z, hintY);
  }

  /** Builds and mounts the Swiss Alpine Pass 3-Layer Depth world synchronously. */
  public loadAlpinePass(): AlpineLobbyPoses | null {
    if (this.disposed) return null;
    this.loadToken += 1;
    this.status = 'loading';
    this.clearWorld();

    const maxAnisotropy = this.scene.renderer.capabilities.getMaxAnisotropy();
    const built = buildAlpinePassWorld(maxAnisotropy, this.scene.getLightingPreset());
    this.activeAlpineWorld = built;
    this.activeMapData = built.minimapData;
    this.activeKind = 'alpine';
    this.scene.setMapAtmosphere('alpine');
    this.scene.setTestGroundVisible(false);
    this.scene.add(built.group);
    this.status = 'loaded';

    return built.lobbyPoses;
  }

  public getAlpineStats(): {
    roadKm: number;
    pines: number;
    grassTufts: number;
    wildflowers: number;
    chalets: number;
    boulders: number;
  } | null {
    return this.activeAlpineWorld?.stats ?? null;
  }

  /**
   * Loads an offline OSM map JSON file and mounts its 3D geometry into the scene.
   * Returns the recommended spawn point when loaded, or null if falling back to the test grid.
   */
  public async loadOsmMap(url = DEFAULT_MAP_PATH): Promise<OsmSpawnPoint | null> {
    if (this.disposed) return null;
    const token = ++this.loadToken;
    this.status = 'loading';

    try {
      const response = await fetch(url);
      if (this.disposed || token !== this.loadToken) return null;
      if (!response.ok) {
        this.status = 'fallback-grid';
        return null;
      }

      // Guard against Vite dev-server HTML fallback when map JSON hasn't been generated yet
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) {
        this.status = 'fallback-grid';
        return null;
      }

      const mapData = (await response.json()) as OsmMapData;
      if (this.disposed || token !== this.loadToken) return null;
      if (!mapData || !Array.isArray(mapData.roads)) {
        this.status = 'fallback-grid';
        return null;
      }

      const maxAnisotropy = this.scene.renderer.capabilities.getMaxAnisotropy();
      const built = OsmMapBuilder.build(mapData, maxAnisotropy, this.scene.getLightingPreset());

      if (this.disposed || token !== this.loadToken) {
        built.dispose();
        return null;
      }

      this.clearWorld();
      this.activeOsmWorld = built;
      this.activeMapData = mapData;
      this.activeKind = 'osm';
      this.scene.setMapAtmosphere('default');
      this.scene.setTestGroundVisible(false);
      this.scene.add(built.group);
      this.status = 'loaded';

      return built.spawn;
    } catch {
      if (!this.disposed && token === this.loadToken) {
        this.status = 'fallback-grid';
      }
      return null;
    }
  }

  public clearWorld(): void {
    this.loadToken += 1;
    if (this.activeOsmWorld) {
      this.scene.remove(this.activeOsmWorld.group);
      this.activeOsmWorld.dispose();
      this.activeOsmWorld = null;
    }
    if (this.activeAlpineWorld) {
      this.scene.remove(this.activeAlpineWorld.group);
      this.activeAlpineWorld.dispose();
      this.activeAlpineWorld = null;
    }
    this.activeMapData = null;
    this.activeKind = 'none';
    this.scene.setTestGroundVisible(true);
    this.status = 'fallback-grid';
  }

  public update(dt: number, cameraPos?: import('three').Vector3): void {
    this.activeOsmWorld?.update(dt);
    this.activeAlpineWorld?.update(dt, cameraPos);
  }

  /** Syncs shaders and lighting-dependent world materials to the active LightingPreset. */
  public applyLightingPreset(preset: LightingPreset): void {
    this.activeOsmWorld?.applyLightingPreset(preset);
    this.activeAlpineWorld?.applyLightingPreset(preset);
  }

  /** Streams live continuous Dynamic Time-of-Day sun vector, color & twilight lamp glow into the active world. */
  public syncDynamicAtmosphere(
    sunDir: import('three').Vector3,
    sunColorHex: number,
    nightGlowFactor: number,
  ): void {
    this.activeAlpineWorld?.syncDynamicAtmosphere(sunDir, sunColorHex, nightGlowFactor);
  }

  public dispose(): void {
    this.disposed = true;
    this.loadToken += 1;
    this.clearWorld();
  }
}
