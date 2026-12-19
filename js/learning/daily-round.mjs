import { SIDES } from '../storage/progress-codec.mjs';
import { kindOf, passiveOnly } from './card-kinds.mjs';
import { activeCards, allDeckNewCards, dedupeQueue, konjDue, konjNew, newUnits, unitKey, VERB_TENSE_ORDER } from './planner.mjs';
import { isDue, isNew, isRetired, stageOf } from './progress.mjs';

export const WARMUP_CAP = 8;
export const THEME_BLOCK_SIZE = 12;
export const VERB_BLOCK_CAP = 3;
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

export function defaultThemeForLevel(ctx, level) {
  const unfinished = ctx.themes.filter(({ id }) => !themeDone(ctx, id));
  const preferredId = { a0: 'hola', a1: 'hola', a2: 'preise' }[level];
  const tier = level === 'a0' || level === 'a1' ? 'starter' : level;
  return (unfinished.find(({ id }) => id === preferredId) ??
    unfinished.find(theme => theme.tier === tier) ??
    (level === 'b1' ? unfinished.find(theme => theme.tier === 'a2') : undefined) ??
    unfinished[0])?.id ?? null;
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
  if (plan?.level) return defaultThemeForLevel(ctx, plan.level) ?? themes[0]?.id ?? null;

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

function spaceSides(warmup, theme) {
  const units = [...warmup, ...theme];
  const split = warmup.length;
  const phaseIndices = [warmup.map((_, i) => i), theme.map((_, i) => split + i)];
  const passive = new Map(units.flatMap((unit, i) => unit.side === 'p' ? [[unit.id, i]] : []));
  const partners = new Map();
  const pairCounts = new Map();
  const phaseOf = i => Number(i >= split);
  const phaseEnd = i => i < split ? split : units.length;
  for (const [i, unit] of units.entries()) {
    const p = passive.get(unit.id);
    // If the active side is already in an earlier phase, the phase boundary takes priority.
    if (unit.side !== 'a' || p === undefined || phaseOf(p) > phaseOf(i)) continue;
    const group = phaseOf(p) + phaseOf(i);
    const span = phaseEnd(i) - (p < split ? 0 : split);
    pairCounts.set(group, (pairCounts.get(group) ?? 0) + 1);
    partners.set(p, { index: i, group, span });
    partners.set(i, { index: p, group, span });
  }

  function arrange(gap) {
    const positions = units.map(() => -1);
    const arranged = [];
    function place(pos) {
      if (pos === units.length) return true;
      const phase = phaseOf(pos);
      const indices = phaseIndices[phase];
      // Give an active side its last preferred slot, with four intervening cards.
      const previous = arranged[pos - 5];
      const preferred = previous?.side === 'p' ? partners.get(passive.get(previous.id))?.index : undefined;
      const candidates = preferred !== undefined && phaseOf(preferred) === phase ? [preferred, ...indices] : indices;
      const tried = new Set();
      for (const i of candidates) {
        if (positions[i] !== -1) continue;
        const partner = partners.get(i);
        const side = units[i].side;
        // The latest passive of a group needs a slot of its own before its active side.
        const distance = partner ? Math.min(gap, partner.span - pairCounts.get(partner.group)) : 0;
        const group = partner ? side + partner.group : 'single';
        if (tried.has(group)) continue;
        if (partner && side === 'a' &&
            (positions[partner.index] < 0 || pos - positions[partner.index] < distance)) continue;
        if (partner && side === 'p' && pos + distance >= phaseEnd(partner.index)) continue;

        // Same-phase singles and pairs with the same endpoint phases are interchangeable.
        tried.add(group);
        positions[i] = pos;
        arranged.push(units[i]);
        if (place(pos + 1)) return true;
        positions[i] = -1;
        arranged.pop();
      }
      return false;
    }
    return place(0) ? arranged : null;
  }

  let spaced;
  for (let gap = 4; gap >= 1 && !spaced; gap--) spaced = arrange(gap);
  return spaced ?? units;
}

function planVerbBlock(ctx, excludedIds) {
  if (ctx.plan?.level === 'a0') return [];
  const byId = ctx.byId ?? Object.fromEntries(ctx.cards.map(card => [card.id, card]));
  const verbs = [];
  function add(candidates, kind, limit) {
    for (const unit of candidates) {
      if (verbs.length >= limit) break;
      if (excludedIds.has(unit.id)) continue;
      excludedIds.add(unit.id);
      verbs.push({ ...unit, kind, phase: 'verb' });
    }
  }

  const due = konjDue(ctx)
    .filter(({ id }) => kindOf(byId[id]) === 'konjugation')
    .sort((a, b) => compareUrgency(ctx.progress[a.id].a, ctx.progress[b.id].a));
  if (ctx.plan?.level === 'a1') {
    const rank = ({ id }) => byId[id].rank ?? 3;
    const candidates = due.map(unit => ({ ...unit, kind: 'review' }))
      .concat(konjNew(ctx).map(unit => ({ ...unit, kind: 'new' })))
      .sort((a, b) => rank(a) - rank(b));
    const easiest = candidates.find(unit => !excludedIds.has(unit.id));
    return easiest ? [{ ...easiest, phase: 'verb' }] : [];
  }
  add(due, 'review', VERB_BLOCK_CAP);
  for (const tense of VERB_TENSE_ORDER) {
    if (verbs.length >= 2) break;
    add(konjNew(ctx, tense), 'new', 2);
  }
  return verbs;
}

function assembleRound(ctx, warmup, theme, themeDone) {
  const spaced = spaceSides(warmup, theme);
  const verbs = spaced.length ? planVerbBlock(ctx, new Set(spaced.map(({ id }) => id))) : [];
  return {
    warmup: spaced.slice(0, warmup.length), theme: spaced.slice(warmup.length),
    verbs, themeDone, units: [...spaced, ...verbs]
  };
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
  if (done) return assembleRound(ctx, warmup, [], true);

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
  return assembleRound(ctx, warmup, theme, false);
}
