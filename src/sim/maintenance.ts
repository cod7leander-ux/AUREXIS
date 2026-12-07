import { clamp } from '../core/util';
import type { GameContext } from './context';
import type { UnitState } from '../world/state';
import { withdrawWarehouseResource } from './warehouse';

export const MAINTENANCE_CENTER_ID = 'building.maintenance_center';

/** A local workshop is worth more than a distant national maintenance node. */
const LOCAL_CENTER_BONUS = 0.35;
const NETWORK_CENTER_BONUS = 0.08;
const MAX_NETWORK_CENTERS = 5;
const MAX_REPAIR_MULTIPLIER = 2.6;

/** Material spent per hit point restored. Kept deliberately modest. */
const MATERIALS_PER_HP = 0.045;

function activeMaintenanceCenters(ctx: GameContext, countryId: string) {
  return ctx.state.buildings.filter(
    (building) =>
      building.ownerId === countryId &&
      building.defId === MAINTENANCE_CENTER_ID &&
      building.active &&
      building.hp > 0,
  );
}

/**
 * Repair multiplier supplied by the owner's active maintenance network.
 *
 * A center in the same city/region contributes +35%; other national centers
 * contribute +8% each, capped to avoid runaway stacking. With no center the
 * multiplier is exactly 1, preserving pre-facility gameplay.
 */
export function maintenanceRepairMultiplier(ctx: GameContext, unit: UnitState): number {
  const centers = activeMaintenanceCenters(ctx, unit.ownerId);
  if (centers.length === 0) return 1;

  let local = 0;
  for (const center of centers) {
    if (
      (unit.baseCityId && center.cityId === unit.baseCityId) ||
      (unit.regionId && center.regionId === unit.regionId)
    ) {
      local++;
    }
  }
  const network = Math.min(MAX_NETWORK_CENTERS, Math.max(0, centers.length - local));
  return clamp(1 + local * LOCAL_CENTER_BONUS + network * NETWORK_CENTER_BONUS, 1, MAX_REPAIR_MULTIPLIER);
}

/**
 * Repair one supplied unit for an hourly logistics tick.
 *
 * The configured daily rate is converted to an hourly HP fraction. The
 * maintenance multiplier increases that target, but all repaired HP must be
 * backed by warehouse materials. Returns the HP actually restored.
 */
export function repairSuppliedUnit(ctx: GameContext, unit: UnitState, supply: number): number {
  if (unit.status === 'destroyed' || unit.hp >= unit.maxHp || supply <= 0) return 0;

  const configuredDailyRate = ctx.db.config.tuning.repairRatePerDay;
  const dailyRate = Number.isFinite(configuredDailyRate) && configuredDailyRate > 0 ? configuredDailyRate : 0.35;
  const multiplier = maintenanceRepairMultiplier(ctx, unit);
  const targetHp = Math.min(unit.maxHp - unit.hp, unit.maxHp * (dailyRate / 24) * clamp(supply, 0, 1) * multiplier);
  if (targetHp <= 0) return 0;

  const requiredMaterials = targetHp * MATERIALS_PER_HP;
  const issuedMaterials = withdrawWarehouseResource(ctx, unit.ownerId, 'materials', requiredMaterials);
  const materialRatio = requiredMaterials > 0 ? clamp(issuedMaterials / requiredMaterials, 0, 1) : 1;
  const repairedHp = targetHp * materialRatio;
  unit.hp = Math.min(unit.maxHp, unit.hp + repairedHp);
  return repairedHp;
}
