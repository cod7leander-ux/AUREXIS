import { clamp } from '../core/util';
import type { GameContext } from './context';
import type { CountryWarehouseState, WarehouseResourceState } from '../world/state';

export const WAREHOUSE_RESOURCES = ['fuel', 'ammunition', 'materials'] as const;
export type WarehouseResourceId = (typeof WAREHOUSE_RESOURCES)[number];

const RESOURCE_WEIGHTS: Record<WarehouseResourceId, number> = {
  fuel: 0.42,
  ammunition: 0.38,
  materials: 0.2,
};

function emptyResource(): WarehouseResourceState {
  return {
    capacity: 0,
    stored: 0,
    throughputPerHour: 0,
    usedThisHour: 0,
  };
}

export function ensureWarehouseState(ctx: GameContext, countryId: string): CountryWarehouseState {
  ctx.state.warehouse ??= {};
  let warehouse = ctx.state.warehouse[countryId];
  if (!warehouse) {
    warehouse = {
      countryId,
      resources: {},
      totalCapacity: 0,
      efficiency: 1,
      lastUpdatedTick: -1,
    };
    ctx.state.warehouse[countryId] = warehouse;
  }
  for (const rid of WAREHOUSE_RESOURCES) warehouse.resources[rid] ??= emptyResource();
  return warehouse;
}

function countryDepotBase(ctx: GameContext, countryId: string): number {
  let capacity = 800;
  for (const city of Object.values(ctx.state.cities)) {
    if (city.ownerId !== countryId) continue;
    if (city.supplyHub) capacity += 1200 + city.economy * 5;
    if (city.isCapital) capacity += 900;
  }
  for (const building of ctx.state.buildings) {
    if (!building.active || building.ownerId !== countryId) continue;
    const def = ctx.db.buildings.tryGet(building.defId);
    if (!def) continue;
    if (def.supplyOutput > 0) capacity += def.supplyOutput * 110;
    if (def.category === 'industrial') capacity += 450;
  }
  return Math.max(500, capacity);
}

/**
 * Dedicated storage contributed by finished facilities, per resource.
 *
 * Facility definitions declare what they physically hold (a fuel depot stores
 * fuel, an ammunition depot stores ammunition, a resource depot stores a mix).
 * This is deliberately separate from the general depot network: a specialised
 * depot should raise the resource it was built for, not everything at once.
 */
export function facilityStorageBonus(
  ctx: GameContext,
  countryId: string,
): Record<WarehouseResourceId, number> {
  const bonus: Record<WarehouseResourceId, number> = { fuel: 0, ammunition: 0, materials: 0 };
  for (const building of ctx.state.buildings) {
    if (!building.active || building.ownerId !== countryId) continue;
    if (building.constructionHoursLeft > 0) continue;
    const def = ctx.db.buildings.tryGet(building.defId);
    if (!def) continue;
    for (const rid of WAREHOUSE_RESOURCES) {
      const amount = def.storage?.[rid] ?? 0;
      if (amount > 0) bonus[rid] += amount;
    }
  }
  return bonus;
}

export function updateCountryWarehouse(ctx: GameContext, countryId: string): CountryWarehouseState {
  const country = ctx.state.countries[countryId];
  const warehouse = ensureWarehouseState(ctx, countryId);
  if (!country) return warehouse;

  const logistics = country.modifiers.logistics ?? 0;
  const efficiency = clamp(1 + logistics, 0.45, 1.75);
  const networkCapacity = Math.round(countryDepotBase(ctx, countryId) * efficiency);
  const storage = facilityStorageBonus(ctx, countryId);
  const storageTotal = storage.fuel + storage.ammunition + storage.materials;

  warehouse.totalCapacity = networkCapacity + Math.round(storageTotal * efficiency);
  warehouse.efficiency = efficiency;
  warehouse.lastUpdatedTick = ctx.state.clock.tick;

  for (const rid of WAREHOUSE_RESOURCES) {
    // General network share plus whatever this country built specifically for
    // this resource, so dedicated depots are a real strategic investment.
    const capacity =
      Math.round(networkCapacity * RESOURCE_WEIGHTS[rid]) + Math.round(storage[rid] * efficiency);
    const available = Math.max(0, country.resources[rid] ?? 0);
    const resource = warehouse.resources[rid] ?? emptyResource();
    resource.capacity = capacity;
    resource.stored = Math.min(available, capacity);
    resource.throughputPerHour = Math.max(20, Math.round(capacity * 0.09 * efficiency));
    resource.usedThisHour = 0;
    warehouse.resources[rid] = resource;
  }

  return warehouse;
}

/** Hourly warehouse tick: recompute depot capacity and reset issue throughput. */
export function updateWarehouse(ctx: GameContext): void {
  ctx.state.warehouse ??= {};
  for (const countryId of Object.keys(ctx.state.countries)) updateCountryWarehouse(ctx, countryId);
}

/**
 * Issue resources through operational depots.
 *
 * The national resource pool remains the source of truth, but units can only
 * draw as much as the warehouse network can stage and move during this hour.
 */
export function withdrawWarehouseResource(
  ctx: GameContext,
  countryId: string,
  resourceId: WarehouseResourceId,
  requested: number,
): number {
  if (requested <= 0) return 0;
  const country = ctx.state.countries[countryId];
  if (!country) return 0;
  const warehouse = ensureWarehouseState(ctx, countryId);
  if (warehouse.totalCapacity <= 0) updateCountryWarehouse(ctx, countryId);
  const resource = warehouse.resources[resourceId] ?? emptyResource();
  warehouse.resources[resourceId] = resource;

  const nationalStock = Math.max(0, country.resources[resourceId] ?? 0);
  const hourlyLeft = Math.max(0, resource.throughputPerHour - resource.usedThisHour);
  const stagedLeft = Math.max(0, resource.stored);
  const issued = Math.min(requested, nationalStock, hourlyLeft, stagedLeft);
  if (issued <= 0) return 0;

  resource.usedThisHour += issued;
  resource.stored = Math.max(0, resource.stored - issued);
  country.resources[resourceId] = nationalStock - issued;
  return issued;
}
