import type { GameContext } from '../sim/context';
import { updateStrategicAI } from './strategic';
import { updateOperationalAI } from './operational';
import { updateTacticalAI } from './tactical';

/**
 * AI layer registration. Strategic/operational/tactical each run on their own
 * cadence through the central scheduler (no monolithic AI update).
 */
export function registerAI(ctx: GameContext): void {
  ctx.scheduler.add('ai.strategic', 1440, (c) => updateStrategicAI(c));
  ctx.scheduler.add('ai.operational', 60, (c) => updateOperationalAI(c));
  ctx.scheduler.add('ai.tactical', 5, (c) => updateTacticalAI(c));
}

export { updateStrategicAI, updateOperationalAI, updateTacticalAI };
