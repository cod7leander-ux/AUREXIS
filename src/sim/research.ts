import type { GameContext } from './context';
import type { TechDef } from '../data/schema';
import { canAfford, recomputeModifiers, refund, spend } from './economy';

/** Technology research with prerequisites, cost, time and unlock effects. */

export interface ResearchResult {
  ok: boolean;
  reason?: string;
}

export function startResearch(ctx: GameContext, countryId: string, techId: string): ResearchResult {
  const country = ctx.state.countries[countryId];
  if (!country) return { ok: false, reason: 'unknown_country' };
  const tech = ctx.db.techs.tryGet(techId);
  if (!tech) return { ok: false, reason: 'unknown_tech' };
  if (country.techs.includes(techId)) return { ok: false, reason: 'already_researched' };
  if (country.researching) return { ok: false, reason: 'already_researching' };
  for (const pre of tech.prerequisites) {
    if (!country.techs.includes(pre)) return { ok: false, reason: `requires ${pre}` };
  }
  if (!canAfford(country, tech.cost)) return { ok: false, reason: 'insufficient_resources' };
  spend(country, tech.cost);
  country.researching = { techId, progressHours: 0 };
  ctx.events.emit('research:started', { countryId, techId });
  return { ok: true };
}

export function cancelResearch(ctx: GameContext, countryId: string): boolean {
  const country = ctx.state.countries[countryId];
  if (!country || !country.researching) return false;
  const tech = ctx.db.techs.tryGet(country.researching.techId);
  if (tech) refund(country, tech.cost, 0.5);
  country.researching = null;
  return true;
}

export function updateResearch(ctx: GameContext): void {
  for (const country of Object.values(ctx.state.countries)) {
    const current = country.researching;
    if (!current) continue;
    const tech = ctx.db.techs.tryGet(current.techId);
    if (!tech) {
      country.researching = null;
      continue;
    }
    const rate = (1 + country.modifiers.research) * (0.6 + (country.stability / 100) * 0.5);
    current.progressHours = Math.min(tech.timeHours, current.progressHours + rate);
    if (current.progressHours >= tech.timeHours) {
      country.techs.push(tech.id);
      country.researching = null;
      recomputeModifiers(ctx, country.id);
      ctx.events.emit('research:completed', { countryId: country.id, techId: tech.id });
      if (country.id === ctx.state.playerCountryId) {
        ctx.events.emit('ui:notify', { textKey: 'notify.researchComplete', params: { tech: tech.nameKey }, level: 'info' });
      }
    }
  }
}

export function availableTechs(ctx: GameContext, countryId: string): TechDef[] {
  const country = ctx.state.countries[countryId];
  if (!country) return [];
  return ctx.db.techs.all().filter((tech) => {
    if (country.techs.includes(tech.id)) return false;
    return tech.prerequisites.every((p) => country.techs.includes(p));
  });
}

export function researchProgress(ctx: GameContext, countryId: string): { techId: string; progress: number; total: number } | null {
  const country = ctx.state.countries[countryId];
  if (!country?.researching) return null;
  const tech = ctx.db.techs.tryGet(country.researching.techId);
  if (!tech) return null;
  return {
    techId: tech.id,
    progress: country.researching.progressHours,
    total: tech.timeHours,
  };
}
