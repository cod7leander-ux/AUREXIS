import { clamp } from '../core/util';
import { dist } from '../core/util';
import { indexToGrid, gridToWorld } from '../geo/coords';
import type { GameContext } from './context';
import type { Domain, SensorDef } from '../data/schema';
import type { SensorContact } from '../world/state';

/**
 * Sensors, radar and fog of war.
 *
 * Player visibility is a per-cell grid (0 unknown / 1 remembered / 2 visible).
 * AI countries keep contact lists instead of the full grid. All detection is
 * data-driven: unit/building sensor references + vision range, modified by
 * stealth, weather visibility and technology.
 */

interface Source {
  x: number;
  y: number;
  ownerId: string;
  sensors: SensorDef[];
}

function collectSources(ctx: GameContext, countryId: string): Source[] {
  const state = ctx.state;
  const sources: Source[] = [];
  for (const unit of state.units) {
    if (unit.ownerId !== countryId || unit.status === 'destroyed') continue;
    const def = ctx.db.units.get(unit.defId);
    const sensors: SensorDef[] = [];
    for (const sid of def.sensorIds) {
      const s = ctx.db.sensors.tryGet(sid);
      if (s) sensors.push(s);
    }
    // Organic visual detection from the platform itself.
    sensors.push({
      id: 'sensor.visual.implicit',
      nameKey: 'sensor.visual',
      type: 'visual',
      rangeKm: def.visionKm,
      detect: { land: 0.7, air: 0.5, sea: 0.6 },
    });
    sources.push({ x: unit.x, y: unit.y, ownerId: countryId, sensors });
  }
  for (const building of state.buildings) {
    if (building.ownerId !== countryId || !building.active) continue;
    const def = ctx.db.buildings.get(building.defId);
    const city = building.cityId ? state.cities[building.cityId] : undefined;
    if (!city) continue;
    const cell = ctx.db.cityCell.get(city.id);
    if (cell === undefined) continue;
    const p = ctx.db.map.cellCenter(cell);
    const sensors: SensorDef[] = [];
    for (const sid of def.sensorIds ?? []) {
      const s = ctx.db.sensors.tryGet(sid);
      if (s) sensors.push(s);
    }
    if (def.detectionKm > 0) {
      sensors.push({
        id: `sensor.static.${building.defId}`,
        nameKey: 'sensor.static',
        type: 'radar',
        rangeKm: def.detectionKm,
        detect: { land: 0.55, air: 0.8, sea: 0.5 },
      });
    }
    if (sensors.length > 0) sources.push({ x: p.x, y: p.y, ownerId: countryId, sensors });
  }
  return sources;
}

function weatherVisibility(ctx: GameContext, x: number, y: number): number {
  const idx = ctx.db.map.regionIndexAtCell(ctx.db.map.cellIndexOfWorld({ x, y }));
  if (idx < 0) return 1;
  const regionId = ctx.db.regionOrder[idx];
  const w = regionId ? ctx.state.weather[regionId] : undefined;
  return w ? w.visibility : 1;
}

/** Full sensor update for every country. Called on a scheduler cadence. */
export function updateSensors(ctx: GameContext): void {
  const state = ctx.state;
  const player = state.playerCountryId;
  updateCountrySensors(ctx, player, true);

  let offset = 0;
  for (const countryId of ctx.db.countryOrder) {
    if (countryId === player) continue;
    offset++;
    if ((state.clock.tick + offset) % 60 !== 0) continue;
    updateCountrySensors(ctx, countryId, false);
  }
}

function updateCountrySensors(ctx: GameContext, countryId: string, withVisibility: boolean): void {
  const state = ctx.state;
  const country = state.countries[countryId];
  if (!country) return;
  const sources = collectSources(ctx, countryId);
  const detectMod = 1 + country.modifiers.detection;
  const contacts: SensorContact[] = [];
  const seen = new Map<number, SensorContact>();

  for (const enemy of state.units) {
    if (enemy.ownerId === countryId || enemy.status === 'destroyed') continue;
    const def = ctx.db.units.get(enemy.defId);
    let detected = false;
    for (const source of sources) {
      if (detected) break;
      const vis = weatherVisibility(ctx, enemy.x, enemy.y);
      for (const sensor of source.sensors) {
        if (detected) break;
        const base = sensor.detect[def.domain];
        if (base <= 0) continue;
        const range = sensor.rangeKm * detectMod * vis;
        if (dist(source.x, source.y, enemy.x, enemy.y) > range) continue;
        const counter = sensor.counterStealth ?? 0;
        const stealthFactor = clamp(1 - def.stealth * (1.6 - counter), 0.08, 1);
        const chance = clamp(base * stealthFactor * (0.6 + 0.4 * vis) * detectMod, 0.02, 0.99);
        if (ctx.rng.chance(chance)) detected = true;
      }
    }
    if (detected) {
      const contact: SensorContact = {
        unitId: enemy.id,
        x: enemy.x,
        y: enemy.y,
        tick: state.clock.tick,
        domain: def.domain as Domain,
      };
      seen.set(enemy.id, contact);
    }
  }

  // Retain older contacts as "last known" for up to 12 hours.
  const previous = withVisibility ? state.fog.contacts : state.ai[countryId]?.contacts ?? [];
  for (const contact of previous) {
    if (seen.has(contact.unitId)) continue;
    if (state.clock.tick - contact.tick > 720) continue;
    seen.set(contact.unitId, contact);
  }
  contacts.push(...seen.values());

  if (withVisibility) {
    state.fog.contacts = contacts;
    state.fog.lastSensorTick = state.clock.tick;
    updateVisibilityGrid(ctx, sources, countryId, detectMod);
  } else {
    const ai = state.ai[countryId];
    if (ai) ai.contacts = contacts;
  }
  void countryId;
}

function updateVisibilityGrid(ctx: GameContext, sources: Source[], countryId: string, detectMod: number): void {
  const state = ctx.state;
  const grid = state.fog.visibility;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === 2) grid[i] = 1;
  }
  const map = ctx.db.map;
  for (const source of sources) {
    for (const sensor of source.sensors) {
      const sonarOnly = sensor.type === 'sonar';
      const range = sensor.rangeKm * detectMod;
      const cellRange = Math.ceil(range / Math.min(map.grid.cellWidthKm, map.grid.cellHeightKm));
      const start = map.cellIndexOfWorld({ x: source.x, y: source.y });
      const startGrid = indexToGrid(start, map.grid);
      for (let dy = -cellRange; dy <= cellRange; dy++) {
        for (let dx = -cellRange; dx <= cellRange; dx++) {
          const col = startGrid.col + dx;
          const row = startGrid.row + dy;
          if (col < 0 || row < 0 || col >= map.grid.cols || row >= map.grid.rows) continue;
          const cell = row * map.grid.cols + col;
          if (grid[cell] === 2) continue;
          if (sonarOnly && !map.terrainAtCell(cell).passableSea) continue;
          const center = gridToWorld(col, row, map.grid);
          if (dist(center.x, center.y, source.x, source.y) > range) continue;
          grid[cell] = 2;
        }
      }
    }
  }
  void countryId;
}

export function isCellVisible(ctx: GameContext, x: number, y: number): boolean {
  const cell = ctx.db.map.cellIndexOfWorld({ x, y });
  return cell >= 0 && ctx.state.fog.visibility[cell] === 2;
}

export function isCellKnown(ctx: GameContext, x: number, y: number): boolean {
  const cell = ctx.db.map.cellIndexOfWorld({ x, y });
  return cell >= 0 && (ctx.state.fog.visibility[cell] ?? 0) > 0;
}

/** Latest contact for a unit id, if known to the player. */
export function playerContact(ctx: GameContext, unitId: number): SensorContact | undefined {
  return ctx.state.fog.contacts.find((c) => c.unitId === unitId);
}

export function contactFor(ctx: GameContext, countryId: string, unitId: number): SensorContact | undefined {
  if (countryId === ctx.state.playerCountryId) return playerContact(ctx, unitId);
  return ctx.state.ai[countryId]?.contacts.find((c) => c.unitId === unitId);
}
