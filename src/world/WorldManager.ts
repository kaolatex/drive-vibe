import type { LightingPreset } from '../core/LightingPresets';
import type { Scene } from '../core/Scene';
import {
  OsmMapBuilder,
  type BuiltOsmWorld,
  type OsmMapData,
  type OsmSpawnPoint,
} from './OsmMapBuilder';

export type WorldLoadStatus = 'fallback-grid' | 'loading' | 'loaded';

const DEFAULT_MAP_PATH = '/assets/maps/bangsaen.json';

/**
 * Manages loading offline OSM map datasets and mounting them into the Three.js Scene.
 * Gracefully falls back to the flat grid proving ground if the map JSON is missing or invalid.
 */
export class WorldManager {
  private readonly scene: Scene;
  private activeWorld: BuiltOsmWorld | null = null;
  private activeMapData: OsmMapData | null = null;
  private status: WorldLoadStatus = 'fallback-grid';
  private disposed = false;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public getStatus(): WorldLoadStatus {
    return this.status;
  }

  public getMapData(): OsmMapData | null {
    return this.activeMapData;
  }

  /**
   * Loads an offline OSM map JSON file and mounts its 3D geometry into the scene.
   * Returns the recommended spawn point when loaded, or null if falling back to the test grid.
   */
  public async loadOsmMap(url = DEFAULT_MAP_PATH): Promise<OsmSpawnPoint | null> {
    if (this.disposed) return null;
    this.status = 'loading';

    try {
      const response = await fetch(url);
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
      if (this.disposed || !mapData || !Array.isArray(mapData.roads)) {
        this.status = 'fallback-grid';
        return null;
      }

      const maxAnisotropy = this.scene.renderer.capabilities.getMaxAnisotropy();
      const built = OsmMapBuilder.build(mapData, maxAnisotropy, this.scene.getLightingPreset());

      if (this.disposed) {
        built.dispose();
        return null;
      }

      this.clearWorld();
      this.activeWorld = built;
      this.activeMapData = mapData;
      this.scene.setTestGroundVisible(false);
      this.scene.add(built.group);
      this.status = 'loaded';

      return built.spawn;
    } catch {
      this.status = 'fallback-grid';
      return null;
    }
  }

  public clearWorld(): void {
    if (!this.activeWorld) return;
    this.scene.remove(this.activeWorld.group);
    this.activeWorld.dispose();
    this.activeWorld = null;
    this.activeMapData = null;
    this.scene.setTestGroundVisible(true);
    this.status = 'fallback-grid';
  }

  public update(dt: number): void {
    this.activeWorld?.update(dt);
  }

  /** Syncs ocean Fresnel water shader and streetlight emissive intensity live to the active LightingPreset. */
  public applyLightingPreset(preset: LightingPreset): void {
    this.activeWorld?.applyLightingPreset(preset);
  }

  public dispose(): void {
    this.disposed = true;
    this.clearWorld();
  }
}
