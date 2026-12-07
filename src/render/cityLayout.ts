/**
 * City building layout for the tactical zoom level.
 *
 * The renderer used to place buildings on a fixed square grid at one shared
 * size, so a city read as a row of identical tiles rather than a compound.
 * This module replaces that layout with:
 *
 * - concentric rings with deterministic jitter, so sites look organic;
 * - a vertical squash, so the compound reads as ground rather than a wall;
 * - per-category footprints, so an airbase dominates a radar post;
 * - painter's algorithm depth sorting, so southern structures overlap the
 *   ones behind them;
 * - ground shadows and service aprons tying the structures to the terrain.
 *
 * This file is deliberately free of renderer/DOM imports so the unit tests can
 * import it in the Node environment. The prototype patch lives in
 * cityLayoutInstall.ts. Presentation only: gameplay, saves and simulation are
 * untouched.
 */

const TAU = Math.PI * 2;

/** Vertical squash of the compound, so the site reads as ground plan. */
const GROUND_SQUASH = 0.62;

/** Deterministic 0..1 hash, local copy so this module imports nothing. */
function hash2(x: number, y: number, seed = 0): number {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + seed * 2147483647;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

export interface BuildingSlot {
  /** Offset from the city centre, in screen pixels. */
  x: number;
  y: number;
  /** Index into the city's building list. */
  index: number;
}

/** Stable 32-bit hash of a city id, so a city always lays out the same way. */
export function seedOf(cityId: string): number {
  let h = 2166136261;
  for (let i = 0; i < cityId.length; i++) {
    h ^= cityId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100000;
}

/**
 * Relative footprint of a facility. Airfields and yards need room; sensor and
 * launcher posts are small. Keyed on the definition id so new facilities are
 * covered without a second catalogue to maintain.
 */
export function footprintScale(defId: string): number {
  const id = defId.toLowerCase();
  if (id.includes('airbase') || id.includes('airfield')) return 1.52;
  if (id.includes('shipyard') || id.includes('naval') || id.includes('port')) return 1.4;
  if (id.includes('factory') || id.includes('refinery') || id.includes('power')) return 1.3;
  if (id.includes('barracks') || id.includes('logistics') || id.includes('depot')) return 1.1;
  if (id.includes('radar') || id.includes('sam') || id.includes('comms') || id.includes('intel')) return 0.82;
  if (id.includes('hq') || id.includes('command')) return 1.18;
  return 1;
}

/**
 * Deterministic placement for one city's buildings. Ring 0 holds the single
 * anchor structure; each further ring holds five more at a growing radius.
 * The result is sorted back to front so overlapping structures read correctly.
 */
export function cityBuildingLayout(cityId: string, count: number, scale: number): BuildingSlot[] {
  if (count <= 0) return [];
  const seed = seedOf(cityId);
  const slots: BuildingSlot[] = [];
  let index = 0;
  let ring = 0;
  while (index < count) {
    if (ring === 0) {
      // The anchor sits exactly on the city centre. Computing it through
      // cos/sin with a zero radius can produce -0, which breaks strict
      // equality checks and gains nothing visually.
      slots.push({ x: 0, y: 0, index });
      index++;
      ring++;
      continue;
    }
    const inRing = ring * 5;
    const spin = hash2(seed, ring, 215) * TAU;
    for (let k = 0; k < inRing && index < count; k++, index++) {
      const base = (k / inRing) * TAU;
      const jitter = (hash2(seed + index, ring, 211) - 0.5) * (TAU / inRing) * 0.66;
      const radius = (24 + ring * 31 + (hash2(index, seed + ring, 213) - 0.5) * 13) * scale;
      const a = base + jitter + spin;
      slots.push({
        x: Math.cos(a) * radius,
        y: Math.sin(a) * radius * GROUND_SQUASH,
        index,
      });
    }
    ring++;
  }
  // Painter's algorithm: structures lower on screen are nearer the camera.
  slots.sort((a, b) => a.y - b.y);
  return slots;
}

/** Radius of the compound's ground plate for a given building count. */
export function compoundRadius(count: number, scale: number): number {
  const rings = count <= 1 ? 0 : Math.ceil((count - 1) / 5);
  return (62 + rings * 31) * scale;
}

interface BuildingEntry {
  defId: string;
  constructionHoursLeft: number;
}

/** The slice of the renderer this module needs; keeps the file import-free. */
export interface RendererInternals {
  ctx: CanvasRenderingContext2D;
  db: { buildings: { tryGet(id: string): { id: string; visualAssetId: string } | undefined } };
  assets: { image(id: string): CanvasImageSource | null | undefined };
  buildingsByCity: Map<string, BuildingEntry[]>;
  stats: { drawCalls: number };
}

/** Draw one city's compound. Returns how many structures were drawn. */
export function paintCityCompound(
  self: RendererInternals,
  cityId: string,
  x: number,
  y: number,
  scale: number,
): number {
  const ctx = self.ctx;
  const buildings = self.buildingsByCity.get(cityId);
  const count = buildings?.length ?? 0;
  ctx.save();
  ctx.translate(x, y);

  // Ground plate: cleared, graded land under the compound.
  const plate = compoundRadius(count, scale);
  ctx.fillStyle = 'rgba(48, 52, 46, 0.15)';
  ctx.beginPath();
  ctx.ellipse(0, 0, plate, plate * GROUND_SQUASH * 1.18, 0, 0, TAU);
  ctx.fill();

  if (!buildings || count === 0) {
    ctx.restore();
    return 0;
  }

  const slots = cityBuildingLayout(cityId, count, scale);

  // Service aprons: faint tracks from the centre out to the outer ring, so the
  // compound reads as connected infrastructure instead of scattered props.
  ctx.strokeStyle = 'rgba(176, 168, 144, 0.16)';
  ctx.lineWidth = Math.max(1, 4 * scale);
  ctx.lineCap = 'round';
  for (const slot of slots) {
    if (slot.x === 0 && slot.y === 0) continue;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(slot.x, slot.y);
    ctx.stroke();
  }

  let drawn = 0;
  for (const slot of slots) {
    const building = buildings[slot.index];
    if (!building) continue;
    const def = self.db.buildings.tryGet(building.defId);
    if (!def) continue;
    const size = 31 * footprintScale(def.id) * scale;
    const bx = slot.x;
    const by = slot.y;

    // Contact shadow, offset with the terrain light direction.
    ctx.fillStyle = 'rgba(6, 10, 12, 0.36)';
    ctx.beginPath();
    ctx.ellipse(bx + size * 0.14, by + size * 0.2, size * 0.52, size * 0.3, 0, 0, TAU);
    ctx.fill();

    const img = self.assets.image(def.visualAssetId);
    if (img) {
      ctx.drawImage(img, bx - size / 2, by - size / 2, size, size);
    } else {
      ctx.fillStyle = '#8d8676';
      ctx.fillRect(bx - size / 2, by - size / 2, size, size);
      ctx.fillStyle = '#b8b09c';
      ctx.fillRect(bx - size / 2, by - size / 2, size, size * 0.4);
    }

    if (building.constructionHoursLeft > 0) {
      // Under construction: a survey outline, not an opaque blue slab.
      ctx.save();
      ctx.strokeStyle = 'rgba(127, 214, 255, 0.85)';
      ctx.lineWidth = Math.max(1, 1.6 * scale);
      ctx.setLineDash([6 * scale, 5 * scale]);
      ctx.strokeRect(bx - size / 2, by - size / 2, size, size);
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(127, 214, 255, 0.16)';
      ctx.fillRect(bx - size / 2, by - size / 2, size, size);
      ctx.restore();
    }
    drawn++;
    self.stats.drawCalls++;
  }
  ctx.restore();
  return drawn;
}
