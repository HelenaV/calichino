import { SIDES } from '../storage/progress-codec.mjs';
import { passiveOnly } from './card-kinds.mjs';
import { activeCards, allDeckNewCards, dedupeQueue, newUnits, unitKey } from './planner.mjs';
import { isDue, isNew, isRetired, stageOf } from './progress.mjs';

export const WARMUP_CAP = 8;
export const THEME_BLOCK_SIZE = 12;
const THEME_NEW_CAP = THEME_BLOCK_SIZE / 2;

function withProgressState(ctx) {
  const { state } = ctx;
  return state ? { progress: state.cards, meta: state.meta, settings: state.settings, plan: state.plan, ...ctx } : ctx;
}

function cardsInTheme({ cards }, themeId) {
  return cards.filter(c => c.themes?.includes(themeId));
}

function cardSides(cards) {
  return cards.flatMap(c => (passiveOnly(c) ? ['p'] : SIDES).map(side => ({ id: c.id, side })));
}

function inProgress(record) {
  return !!record?.s && !isRetired(record) && stageOf(record.s) < 3;
}

function hasThemeWork(units, progress) {
  return units.some(({ id, side }) => {
    const record = progress[id]?.[side];
    // A new active side remains pending even during its first-day wait.
    return isNew(record) || inProgress(record);
  });
}

export function themeProgress(ctx, themeId) {
  const { progress } = withProgressState(ctx);
  const ids = new Set(cardsInTheme(ctx, themeId).map(c => c.id));
  let seen = 0, total = 0;
  for (const id of ids) {
    const passive = progress[id]?.p;
    if (!isNew(passive)) seen++;
    if (!isRetired(passive)) total++;
  }
  return { seen, total };
}

export function themeDone(ctx, themeId) {
  const { progress } = withProgressState(ctx);
  const cards = allDeckNewCards({ cards: cardsInTheme(ctx, themeId) });
  return !hasThemeWork(cardSides(cards), progress);
}

function lastActivity(cards, progress) {
  let latest = -Infinity;
  for (const { id } of cards) {
    for (const side of SIDES) {
      const record = progress[id]?.[side];
      latest = Math.max(latest, record?.seen ?? -Infinity, record?.lr ?? -Infinity);
    }
  }
  return latest;
}

export function resolveActiveTheme(ctx) {
  const { themes, plan, meta, progress } = withProgressState(ctx);
  if (themes.some(({ id }) => id === plan?.activePack)) return plan.activePack;

  let bestId = null, bestDay = -Infinity;
  for (const { id } of themes) {
    const cards = cardsInTheme(ctx, id);
    if (!hasThemeWork(cardSides(allDeckNewCards({ cards })), progress)) continue;
    const activity = lastActivity(cards, progress);
    if (bestId === null || activity > bestDay ||
        (activity === bestDay && activity !== -Infinity && id === meta?.themePick?.id)) {
      bestId = id;
      bestDay = activity;
    }
  }
  return bestId ?? themes[0]?.id ?? null;
}

export function switchActiveTheme(state, themeId, _day) {
  state.plan = { ...state.plan, activePack: themeId };
}

function compareUrgency(a, b) {
  return (b.l ?? 0) - (a.l ?? 0) ||
    (b.cl ?? 0) - (a.cl ?? 0) ||
    (b.nm ?? 0) - (a.nm ?? 0) ||
    (a.d ?? Infinity) - (b.d ?? Infinity);
}

export function planDailyRound(ctx, { activeThemeId, extra = false }) {
  ctx = withProgressState(ctx);
  const { progress, day, meta, settings } = ctx;
  const recordOf = ({ id, side }) => progress[id]?.[side];
  const urgentFirst = (a, b) => compareUrgency(recordOf(a), recordOf(b));
  // isDue requires an introduced side. The passive-day gate applies to new active sides.
  const warmup = dedupeQueue(cardSides(activeCards(ctx)))
    .filter(u => isDue(recordOf(u), day))
    .sort(urgentFirst)
    .slice(0, WARMUP_CAP)
    .map(u => ({ ...u, kind: 'review', phase: 'warmup' }));

  const cards = allDeckNewCards({ cards: cardsInTheme(ctx, activeThemeId) });
  const candidates = dedupeQueue(cardSides(cards));
  const done = !hasThemeWork(candidates, progress);
  if (done) return { warmup, theme: [], themeDone: true, units: warmup };

  const warmupKeys = new Set(warmup.map(unitKey));
  const reviews = candidates.filter(u => {
    const record = recordOf(u);
    return !warmupKeys.has(unitKey(u)) && inProgress(record) &&
      (isDue(record, day) || (record.seen ?? record.lr ?? -Infinity) < day);
  }).sort((a, b) => Number(isDue(recordOf(b), day)) - Number(isDue(recordOf(a), day)) || urgentFirst(a, b));

  const usedToday = meta.newDay === day ? meta.newCount : 0;
  const allowance = extra || meta.days[day]?.n
    ? settings.newPerDay
    : Math.max(0, settings.newPerDay - usedToday);
  const fresh = dedupeQueue(newUnits({ ...ctx, cards }, true)).slice(0, Math.min(THEME_NEW_CAP, allowance));
  const theme = [
    ...reviews.slice(0, THEME_BLOCK_SIZE - fresh.length).map(u => ({ ...u, kind: 'review', phase: 'theme' })),
    ...fresh.map(u => ({ ...u, kind: 'new', phase: 'theme' }))
  ];
  return { warmup, theme, themeDone: false, units: [...warmup, ...theme] };
}
