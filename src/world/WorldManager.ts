import type { LightingPreset } from '../core/LightingPresets';
import type { Scene } from '../core/Scene';
import {
  BLOSM_MAP_CONFIG,
  DEFAULT_MAP_MODE,
  type MapMode,
} from '../data/maps/blosmConfig';
import { BlosmMapLoader, type BuiltBlosmWorld } from './BlosmMapLoader';
import {
  OsmMapBuilder,
  type BuiltOsmWorld,
  type OsmMapData,
  type OsmSpawnPoint,
} from './OsmMapBuilder';

export type WorldLoadStatus = 'fallback-grid' | 'loading' | 'loaded' | 'blosm-missing';

const DEFAULT_MAP_PATH = '/assets/maps/bangsaen.json';

/**
 * Manages loading and live-switching between the existing procedural Bangsaen OSM world
 * (`'osm'`) and the experimental Blender/Blosm `.glb` world (`'blosm'`).
 * Gracefully falls back to the flat grid proving ground if any map asset is missing.
 */
export class WorldManager {
  private readonly scene: Scene;
  private activeOsmWorld: BuiltOsmWorld | null = null;
  private activeBlosmWorld: BuiltBlosmWorld | null = null;
  private cachedOsmMapData: OsmMapData | null = null;
  private mapMode: MapMode = DEFAULT_MAP_MODE;
  private status: WorldLoadStatus = 'fallback-grid';
  private loadToken = 0;
  private disposed = false;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  public getMapMode(): MapMode {
    return this.mapMode;
  }

  public getStatus(): WorldLoadStatus {
    return this.status;
  }

  public getMapData(): OsmMapData | null {
    return this.cachedOsmMapData;
  }

  /**
   * Switches between `'osm'` and `'blosm'` maps live while keeping the existing
   * OSM codebase intact and properly disposing the outgoing world's GPU resources.
   */
  public async setMapMode(mode: MapMode, osmUrl = DEFAULT_MAP_PATH): Promise<OsmSpawnPoint | null> {
    if (this.disposed) return null;
    this.mapMode = mode;

    if (mode === 'blosm') {
      return this.loadBlosmMap();
    }
    return this.loadOsmMap(osmUrl);
  }

  /**
   * Loads an offline OSM map JSON file and mounts its 3D geometry into the scene.
   * Returns the recommended spawn point when loaded, or null if falling back to the test grid.
   */
  public async loadOsmMap(url = DEFAULT_MAP_PATH): Promise<OsmSpawnPoint | null> {
    if (this.disposed) return null;
    const token = ++this.loadToken;
    this.mapMode = 'osm';
    this.status = 'loading';

    try {
      const mapData = await this.fetchOsmMapData(url);
      if (this.disposed || token !== this.loadToken || !mapData) {
        if (token === this.loadToken) {
          this.clearWorld();
        }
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
      this.scene.setTestGroundVisible(false);
      this.scene.add(built.group);
      this.status = 'loaded';

      return built.spawn;
    } catch {
      if (token === this.loadToken) {
        this.clearWorld();
      }
      return null;
    }
  }

  /**
   * Loads the experimental Blender (Blosm) `.glb` map via `BlosmMapLoader`.
   * Falls back safely to the flat grid proving ground with a console warning if not present yet.
   */
  public async loadBlosmMap(): Promise<OsmSpawnPoint | null> {
    if (this.disposed) return null;
    const token = ++this.loadToken;
    this.mapMode = 'blosm';
    this.status = 'loading';

    // Keep cached OSM map data loaded quietly so the 2D Minimap stays populated in Blosm mode
    if (!this.cachedOsmMapData) {
      void this.fetchOsmMapData(DEFAULT_MAP_PATH);
    }

    const maxAnisotropy = this.scene.renderer.capabilities.getMaxAnisotropy();
    const built = await BlosmMapLoader.load(BLOSM_MAP_CONFIG, maxAnisotropy);

    if (this.disposed || token !== this.loadToken) {
      built?.dispose();
      return null;
    }

    this.clearWorld();

    if (!built) {
      this.status = 'blosm-missing';
      return {
        x: BLOSM_MAP_CONFIG.spawn.x,
        z: BLOSM_MAP_CONFIG.spawn.z,
        heading: BLOSM_MAP_CONFIG.spawn.heading,
        roadName: BLOSM_MAP_CONFIG.spawn.roadName,
      };
    }

    this.activeBlosmWorld = built;
    this.scene.setTestGroundVisible(false);
    this.scene.add(built.group);
    this.status = 'loaded';

    return built.spawn;
  }

  public clearWorld(): void {
    if (this.activeOsmWorld) {
      this.scene.remove(this.activeOsmWorld.group);
      this.activeOsmWorld.dispose();
      this.activeOsmWorld = null;
    }
    if (this.activeBlosmWorld) {
      this.scene.remove(this.activeBlosmWorld.group);
      this.activeBlosmWorld.dispose();
      this.activeBlosmWorld = null;
    }
    this.scene.setTestGroundVisible(true);
    this.status = 'fallback-grid';
  }

  public update(dt: number): void {
    this.activeOsmWorld?.update(dt);
  }

  /** Syncs ocean Fresnel water shader and streetlight emissive intensity live to the active LightingPreset. */
  public applyLightingPreset(preset: LightingPreset): void {
    this.activeOsmWorld?.applyLightingPreset(preset);
  }

  public dispose(): void {
    this.disposed = true;
    this.loadToken++;
    this.clearWorld();
    this.cachedOsmMapData = null;
  }

  private async fetchOsmMapData(url: string): Promise<OsmMapData | null> {
    if (this.cachedOsmMapData) {
      return this.cachedOsmMapData;
    }

    try {
      const response = await fetch(url);
      if (!response.ok) return null;

      // Guard against Vite dev-server HTML fallback when map JSON hasn't been generated yet
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) return null;

      const mapData = (await response.json()) as OsmMapData;
      if (this.disposed || !mapData || !Array.isArray(mapData.roads)) return null;

      this.cachedOsmMapData = mapData;
      return mapData;
    } catch {
      return null;
    }
  }
}
