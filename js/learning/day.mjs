import { goalReached } from './study-time.mjs';

export const DAY_CUTOFF_HOURS = 3;       // a "day" starts at 03:00 local time

export function studyDay(nowMs, cutoffHours = DAY_CUTOFF_HOURS) {
  const d = new Date(nowMs);
  const beforeCutoff = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600 +
    d.getMilliseconds() / 3600e3 < cutoffHours;
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400e3) - Number(beforeCutoff);
}

export function countsForStreak(days, day, plan) {
  return !!days?.[day]?.n || goalReached(days, day, plan);
}

export function streakOf(days, day, dailyGoalMinutes) {
  const plan = { dailyGoalMinutes };
  let d = day;
  if (!countsForStreak(days, d, plan)) d--;      // today not done yet: streak still alive from yesterday
  let n = 0;
  while (countsForStreak(days, d, plan)) { n++; d--; }
  return n;
}
