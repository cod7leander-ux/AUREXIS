import { buildDatabase, type GameDatabase } from '../src/data/database';
import { createGameState, relationKey, type GameState } from '../src/world/state';
import { createSimulation, type Simulation } from '../src/sim/simulation';
import { spawnUnit } from '../src/sim/units';
import { latLonToWorld } from '../src/geo/coords';

export function testDb(): GameDatabase {
  const result = buildDatabase();
  if (result.errors.length) throw new Error(`content errors: ${result.errors.join('; ')}`);
  return result.db;
}

export interface TestGame {
  db: GameDatabase;
  state: GameState;
  sim: Simulation;
}

export function newGame(countryId = 'country.usa', db = testDb()): TestGame {
  const state = createGameState(db, { playerCountryId: countryId });
  const sim = createSimulation(db, state);
  sim.setPaused(false);
  return { db, state, sim };
}

export function setWar(state: GameState, a: string, b: string): void {
  state.relations[relationKey(a, b)] = { opinion: -50, status: 'war', sinceDay: 0 };
}

export function setPeace(state: GameState, a: string, b: string): void {
  state.relations[relationKey(a, b)] = { opinion: 0, status: 'neutral', sinceDay: 0 };
}

export function spawnNear(db: GameDatabase, state: GameState, ownerId: string, defId: string, x: number, y: number, ctx?: { rebuildIndices(): void }) {
  const unit = spawnUnit(db, state, ownerId, defId, x, y);
  ctx?.rebuildIndices();
  if (!unit) throw new Error(`failed to spawn ${defId}`);
  return unit;
}

export function cityWorld(db: GameDatabase, cityId: string): { x: number; y: number } {
  const city = db.cities.get(cityId);
  return latLonToWorld({ lat: city.lat, lon: city.lon });
}

export function regionCenter(db: GameDatabase, regionId: string): { x: number; y: number } {
  const anchor = db.regions.get(regionId).anchor;
  return latLonToWorld(anchor);
}

export function countryColors(db: GameDatabase): Map<string, string> {
  return new Map(db.countries.all().map((c) => [c.id, c.color]));
}
