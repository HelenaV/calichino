export const DAY_CUTOFF_HOURS = 3;       // a "day" starts at 03:00 local time

export function studyDay(nowMs, cutoffHours = DAY_CUTOFF_HOURS) {
  const d = new Date(nowMs - cutoffHours * 3600e3);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400e3);
}

export function streakOf(days, day) {
  let d = day;
  if (!(days[d] && days[d].n)) d--;      // today not done yet: streak still alive from yesterday
  let n = 0;
  while (days[d] && days[d].n) { n++; d--; }
  return n;
}
