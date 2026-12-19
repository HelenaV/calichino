const DEFAULT_GOAL_MINUTES = 10;
const GOAL_MINUTES = [5, DEFAULT_GOAL_MINUTES, 15, 20];
const MAX_CARD_SECONDS = 30;
const DEFAULT_CARDS_PER_MINUTE = 1.35;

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

export function dayAnswers(days, day) {
  const answered = days?.[day]?.answered;
  return Number.isSafeInteger(answered) && answered > 0 ? answered : 0;
}

export function dailyCardTarget(days, day, plan) {
  let answers = 0, seconds = 0;
  // Use prior days so the target stays steady throughout today's practice.
  for (let d = day - 14; d < day; d++) {
    const count = dayAnswers(days, d);
    const elapsed = daySeconds(days, d);
    // Skip days whose elapsed time cannot come from the tracked answers.
    if (!elapsed || elapsed > count * MAX_CARD_SECONDS) continue;
    answers += count;
    seconds += elapsed;
  }
  let pace = DEFAULT_CARDS_PER_MINUTE;
  if (answers >= 12 && seconds >= 240) {
    const observed = Math.max(0.6, Math.min(3, 60 * answers / seconds));
    const weight = Math.min(0.35, answers / (answers + 60));
    pace += weight * (observed - pace);
  }
  return Math.round(goalMinutes(plan) * pace);
}

export function goalReached(days, day, plan) {
  return daySeconds(days, day) >= goalMinutes(plan) * 60;
}
