import { bmwS1000rr } from './bmwS1000rr';
import { defaultCar } from './defaultCar';
import { gtrR35 } from './gtrR35';
import type { VehicleConfig } from './types';

export type {
  DriveType,
  VehicleAudioBaseRpms,
  VehicleAudioConfig,
  VehicleAudioSamples,
  VehicleConfig,
  VehicleLightsConfig,
  VehicleModelConfig,
  VehiclePhysicsConfig,
  WheelMeshNames,
} from './types';

export const DEFAULT_VEHICLE_ID = gtrR35.id;

const vehicleRegistry = new Map<string, VehicleConfig>([
  [gtrR35.id, gtrR35],
  [bmwS1000rr.id, bmwS1000rr],
  [defaultCar.id, defaultCar],
]);

/** Register a new vehicle configuration at runtime or during module initialization. */
export function registerVehicle(config: VehicleConfig): void {
  vehicleRegistry.set(config.id, config);
}

/** Retrieve a vehicle configuration by ID, throwing a clear error if unknown. */
export function getVehicleConfig(id: string): VehicleConfig {
  const config = vehicleRegistry.get(id);
  if (!config) {
    const available = Array.from(vehicleRegistry.keys()).join(', ');
    throw new Error(`Unknown vehicle ID "${id}". Available vehicles: [${available}]`);
  }
  return config;
}

/** List all registered vehicle configurations. */
export function listVehicles(): VehicleConfig[] {
  return Array.from(vehicleRegistry.values());
}

/** Check whether a vehicle ID exists in the registry. */
export function hasVehicle(id: string): boolean {
  return vehicleRegistry.has(id);
}

export { vehicleRegistry };
