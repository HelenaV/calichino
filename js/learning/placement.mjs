import { defaultThemeForLevel } from './daily-round.mjs';

export const LEVELS = Object.freeze(['a0', 'a1', 'a2', 'b1']);

export function newPlacement() {
  return { active: true, windowRight: 0, windowTotal: 0, totalChecks: 0, stableWindows: 0 };
}

export function recordPlacementAnswer(ctx, ok) {
  const { plan } = ctx;
  if (!plan.placement?.active) return plan;

  const placement = { ...plan.placement };
  const nextPlan = { ...plan, placement };
  placement.windowTotal++;
  placement.totalChecks++;
  if (ok) placement.windowRight++;
  if (placement.windowTotal !== 5) return nextPlan;

  const index = LEVELS.indexOf(plan.level);
  const shift = placement.windowRight >= 4 && index < LEVELS.length - 1 ? 1 :
    placement.windowRight <= 2 && index > 0 ? -1 : 0;
  if (shift) {
    nextPlan.level = LEVELS[index + shift];
    if (!plan.manualTheme) nextPlan.activePack = defaultThemeForLevel(ctx, nextPlan.level);
    placement.stableWindows = 0;
  } else {
    placement.stableWindows = (placement.stableWindows || 0) + 1;
  }
  placement.windowRight = 0;
  placement.windowTotal = 0;
  if (placement.totalChecks >= 15 || placement.stableWindows >= 2) placement.active = false;
  return nextPlan;
}
