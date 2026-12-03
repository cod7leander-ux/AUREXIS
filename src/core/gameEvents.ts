/**
 * Canonical simulation events. Presentation layers (audio, VFX, animation, UI)
 * subscribe to these. Payloads carry logical identifiers, never file paths.
 */
export interface GameEvents {
  'sim:tick': { tick: number; date: string };
  'sim:day': { day: number; date: string };
  'sim:month': { month: number; date: string };
  'sim:paused': { paused: boolean };
  'sim:speed': { speed: number };

  'country:selected': { countryId: string };
  'country:atWar': { a: string; b: string };
  'country:peace': { a: string; b: string };
  'country:bankrupt': { countryId: string };
  'country:occupied': { regionId: string; countryId: string };

  'region:captured': { regionId: string; from: string; to: string };
  'region:contested': { regionId: string; attackers: string[] };
  'region:supplyChanged': { regionId: string; supply: number };

  'city:captured': { cityId: string; from: string; to: string };
  'city:bombed': { cityId: string; damage: number };

  'unit:spawned': { unitId: number; defId: string; ownerId: string };
  'unit:destroyed': { unitId: number; defId: string; ownerId: string; x: number; y: number };
  'unit:ordered': { unitId: number; order: string };
  'unit:arrived': { unitId: number };
  'unit:lowSupply': { unitId: number };
  'unit:engaged': { unitId: number; targetId: number };
  'unit:selected': { unitIds: number[] };

  'combat:volley': {
    attackerId: number;
    targetId: number;
    weaponId: string;
    x: number;
    y: number;
  };
  'combat:hit': { attackerId: number; targetId: number; weaponId: string; damage: number; x: number; y: number };
  'combat:miss': { attackerId: number; targetId: number; weaponId: string; x: number; y: number };

  'weapon:impact': { weaponId: string; x: number; y: number; kind: string };
  'sensor:contact': { countryId: string; targetId: number; x: number; y: number };
  'sensor:lost': { countryId: string; targetId: number };

  'production:queued': { cityId: string; defId: string; kind: string };
  'production:complete': { cityId: string; defId: string; kind: string };
  'production:halted': { cityId: string; defId: string; reason: string };

  'research:started': { countryId: string; techId: string };
  'research:completed': { countryId: string; techId: string };
  'diplomacy:changed': { a: string; b: string; status: string };
  'event:world': { eventId: string; titleKey: string; bodyKey: string; params: Record<string, string | number> };

  'audio:play': { eventId: string; x?: number; y?: number; volume?: number };
  'vfx:spawn': { vfxId: string; x: number; y: number; scale?: number };
  'anim:state': { unitId: number; state: string };
  'ui:notify': { textKey: string; params?: Record<string, string | number>; level?: 'info' | 'warn' | 'error' };
  'ai:objective': { countryId: string; objective: string };
  'save:written': { slot: string };
  'save:loaded': { slot: string };
}
