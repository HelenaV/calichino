const DEFAULT_GOAL_MINUTES = 10;
const GOAL_MINUTES = [5, DEFAULT_GOAL_MINUTES, 15, 20];
const MAX_CARD_SECONDS = 30;

export function goalMinutes(plan) {
  const minutes = plan?.dailyGoalMinutes;
  return GOAL_MINUTES.includes(minutes) ? minutes : DEFAULT_GOAL_MINUTES;
}

export function cardSeconds(elapsedMs) {
  return Number.isFinite(elapsedMs) && elapsedMs > 0
    ? Math.min(MAX_CARD_SECONDS, Math.floor(elapsedMs / 1000)) : 0;
}

export function daySeconds(days, day) {
  const seconds = days?.[day]?.sec;
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
}

export function goalReached(days, day, plan) {
  return daySeconds(days, day) >= goalMinutes(plan) * 60;
}
