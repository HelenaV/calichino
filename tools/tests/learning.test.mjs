import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindOf, passiveOnly } from '../../js/learning/card-kinds.mjs';
import { DAY_CUTOFF_HOURS, studyDay, streakOf } from '../../js/learning/day.mjs';
import { planDailyRound } from '../../js/learning/daily-round.mjs';
import { flipSentence, sentenceFor } from '../../js/learning/exercises/flip.mjs';
import { mcSentence } from '../../js/learning/exercises/mc.mjs';
import { cardSeconds, daySeconds, goalMinutes, goalReached } from '../../js/learning/study-time.mjs';
import {
  STEPS, INTERVAL, STAGE_NAMES, stageOf, isNew, isRetired, reviewedToday, isDue, activeReady,
  stageRecord, applyOutcome, introduceRecord, retireRecord, autoRetirePassive
} from '../../js/learning/progress.mjs';
import * as planner from '../../js/learning/planner.mjs';

const day = 300;
const p = id => ({ id, side: 'p' });
const a = id => ({ id, side: 'a' });

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function assertSerialized(actual, expected, message) {
  assert.deepEqual(actual, expected, message);
  assert.equal(JSON.stringify(actual), JSON.stringify(expected), message);
}

function context(overrides) {
  return deepFreeze({
    cards: [], progress: {}, settings: { kinds: ['vokabel', 'wendung'], newPerDay: 5 },
    meta: { days: {}, newDay: day, newCount: 0, themePick: null }, themes: [], day, ...overrides
  });
}

test('applies the longer intervals on correct answers and steps back one step for one day on misses', () => {
  // Each row gives the next correct step, full days, half days, and next wrong step.
  const outcomes = [
    [2, 3, 2, 1],
    [2, 3, 2, 1],
    [3, 8, 4, 1],
    [4, 20, 10, 2],
    [5, 45, 23, 3],
    [6, 100, 50, 4],
    [7, 200, 100, 5],
    [7, 200, 100, 6]
  ];
  const options = deepFreeze([undefined, { factor: 0.5 }, { silent: true }]);
  for (const [step, [up, full, half, down]] of outcomes.entries()) {
    const record = deepFreeze({ s: step, r: 8, q: 1, l: 3, nm: 2, cl: 1, d: 290, seen: 280 });
    for (const correct of [true, false]) {
      for (const errType of ['near', 'far']) {
        for (const opts of options) {
          const next = correct ? up : down;
          const days = correct ? (opts?.factor ? half : full) : 1;
          const outcome = deepFreeze({ correct, errType, opts });
          const actual = applyOutcome(record, outcome, day);
          const expected = {
            record: {
              s: next, r: 9, l: correct ? 3 : 4,
              nm: !correct && errType === 'near' ? 3 : 2, cl: !correct && errType === 'far' ? 2 : 1,
              d: day + days, seen: 280, lr: day
            },
            event: next === step || (correct && opts?.silent) ? null : { from: step, to: next, why: correct ? 'correct' : 'wrong' }
          };
          assertSerialized(actual, expected, `step ${step}, correct ${correct}, ${errType}, opts ${JSON.stringify(opts)}`);
          assert.notEqual(actual.record, record);
        }
      }
    }
  }
});

test('stages with exact clamps, intervals, event reasons and record key order', () => {
  assert.equal(STEPS, 7);
  assert.deepEqual(INTERVAL, { 1: 1, 2: 3, 3: 8, 4: 20, 5: 45, 6: 100, 7: 200 });
  assert.deepEqual(STAGE_NAMES, { 1: 'Neu', 2: 'Festigen', 3: 'Sitzt' });
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(stageOf), [1, 1, 2, 2, 3, 3, 3]);
  assertSerialized(stageRecord(undefined, -2, deepFreeze({ factor: 0.1 }), day), {
    record: { r: 0, l: 0, nm: 0, cl: 0, s: 1, d: 301, seen: 300, lr: 300 },
    event: { from: 0, to: 1, why: 'new' }
  });
  const old = deepFreeze({ lr: 290, d: 301, q: 1, seen: null, s: 2, r: 1 });
  assertSerialized(stageRecord(old, 8, {}, day), {
    record: { lr: 300, d: 500, seen: 300, s: 7, r: 1 }, event: { from: 2, to: 7, why: 'correct' }
  });
  assertSerialized(stageRecord(old, 3, deepFreeze({ factor: 0.5 }), day), {
    record: { lr: 300, d: 304, seen: 300, s: 3, r: 1 }, event: { from: 2, to: 3, why: 'correct' }
  });
  assertSerialized(stageRecord(old, 3, deepFreeze({ failed: true, factor: 0.5 }), day), {
    record: { lr: 300, d: 301, seen: 300, s: 3, r: 1 }, event: { from: 2, to: 3, why: 'wrong' }
  });
  assert.equal(stageRecord(old, 3, deepFreeze({ silent: true }), day).event, null);
  assert.equal(stageRecord(old, 2, undefined, day).event, null);

  assertSerialized(applyOutcome(deepFreeze({ q: 1 }), deepFreeze({ correct: false, errType: 'near' }), day), {
    record: { r: 1, l: 1, nm: 1, s: 1, d: 301, seen: 300, lr: 300 }, event: { from: 0, to: 1, why: 'wrong' }
  });
  assertSerialized(applyOutcome(undefined, deepFreeze({ correct: true }), day), {
    record: { r: 1, l: 0, nm: 0, cl: 0, s: 2, d: 303, seen: 300, lr: 300 },
    event: { from: 0, to: 2, why: 'correct' }
  });
  assertSerialized(applyOutcome(old, deepFreeze({ correct: true, opts: { why: 'almost', factor: 0.5 } }), day), {
    record: { lr: 300, d: 304, seen: 300, s: 3, r: 2 }, event: { from: 2, to: 3, why: 'almost' }
  });
});

test('introduces and retires records without changing their inputs', () => {
  const old = deepFreeze({ seen: 270, q: 1, r: 2, s: 4, d: 290 });
  assertSerialized(introduceRecord(old, day), {
    record: { seen: 300, r: 2, s: 1, d: 301, lr: 300 }, event: null
  });
  assertSerialized(introduceRecord(undefined, day), {
    record: { r: 0, l: 0, nm: 0, cl: 0, s: 1, d: 301, seen: 300, lr: 300 }, event: null
  });
  const retired = retireRecord(old, day);
  assert.equal(retired.record.auto, undefined);
  assertSerialized(retired, {
    record: { seen: 270, r: 2, s: 4, d: 290, x: 1, xd: 300 },
    event: { from: 4, to: 0, retired: true, why: 'retire' }
  });
  assertSerialized(retireRecord(undefined, day), {
    record: { r: 0, l: 0, nm: 0, cl: 0, x: 1, xd: 300 },
    event: { from: 0, to: 0, retired: true, why: 'retire' }
  });
});

test('a clean rated active answer retires passive while preserving its review history', () => {
  const card = { id: 'word' };
  const entry = deepFreeze({
    p: { s: 3, r: 4, l: 2, nm: 1, cl: 1, seen: day - 8, d: day, lr: day - 3, custom: [7] },
    a: { s: 2, d: day + 1 }
  });
  const ctx = context({ cards: [card], progress: { word: entry } });
  const opts = { activeThemeId: 'bus' };
  assert.deepEqual(planner.dueUnits(ctx), [p(card.id)]);
  assert.deepEqual(planDailyRound(ctx, opts).warmup.map(planner.unitKey), ['word:p']);

  const retired = autoRetirePassive(entry, card, { side: 'a', correct: true }, day);
  assert.deepEqual(retired, {
    record: { ...entry.p, x: 1, xd: day, auto: 1 },
    event: { from: 3, to: 0, retired: true, why: 'active_mastered' }
  });
  assert.equal(isDue(retired.record, day), false);
  const updated = { ...entry, p: retired.record };
  const after = { ...ctx, progress: { word: updated } };
  assert.deepEqual(planner.dueUnits(after), []);
  assert.deepEqual(planDailyRound(after, opts).warmup, []);
  assert.equal(autoRetirePassive(updated, card, { side: 'a', correct: true }, day + 1), null);
});

test('passive retirement requires clean active success on a card with an active side', () => {
  const card = { id: 'word' };
  const entry = deepFreeze({ p: { s: 1, d: day } });
  for (const outcome of [
    { side: 'p', correct: true }, { side: 'a', correct: false },
    { side: 'a', correct: true, opts: { factor: 0.5 } }
  ]) {
    assert.equal(autoRetirePassive(entry, card, outcome, day), null);
  }
  for (const fields of [{ passiveOnly: true }, { deck: 'literatur' }]) {
    assert.equal(autoRetirePassive(entry, { ...card, ...fields }, { side: 'a', correct: true }, day), null);
  }
  assert.equal(autoRetirePassive({}, card, { side: 'a', correct: true }, day).record.xd, day);
  assert.equal(isDue(entry.p, day), true);
});

test('study days switch at 03:00 local time and streaks survive until the next day', () => {
  const justBefore = new Date(2026, 0, 15, 2, 59, 59, 999).getTime();
  const cutoff = new Date(2026, 0, 15, 3).getTime();
  const jan15 = Date.UTC(2026, 0, 15) / 86_400_000;
  assert.equal(DAY_CUTOFF_HOURS, 3);
  assert.equal(studyDay(justBefore), jan15 - 1);
  assert.equal(studyDay(cutoff), jan15);
  assert.equal(studyDay(cutoff, 4), jan15 - 1);
  assert.equal(studyDay(justBefore, 0), jan15);

  const days = deepFreeze({ 295: { n: 1 }, 297: { r: 1 }, 298: { n: 1 }, 299: { n: 1 }, 300: { n: 1 } });
  assert.equal(streakOf(days, 300), 3);
  assert.equal(streakOf(days, 301), 3);
  assert.equal(streakOf(days, 302), 0);
  assert.equal(streakOf(days, 297), 0);
});

test('study-time helpers normalize minute goals and count whole seconds up to 30 seconds per answer', () => {
  for (const minutes of [5, 10, 15, 20]) {
    assert.equal(goalMinutes({ dailyGoalMinutes: minutes }), minutes);
  }
  assert.equal(goalMinutes(), 10);
  for (const minutes of [null, 0, 12, '15', NaN]) {
    assert.equal(goalMinutes({ dailyGoalMinutes: minutes }), 10);
  }
  for (const [ms, seconds] of [[-1000, 0], [0, 0], [999, 0], [1999, 1], [29_999, 29], [30_000, 30], [90_000, 30], [NaN, 0]]) {
    assert.equal(cardSeconds(ms), seconds);
  }
  const days = deepFreeze({ 298: { sec: -1 }, 299: { n: 1 }, 300: { sec: 599 }, 301: { sec: 600 } });
  assert.equal(daySeconds(days, 297), 0);
  assert.equal(daySeconds(days, 298), 0);
  assert.equal(daySeconds(days, 299), 0);
  assert.equal(daySeconds(days, 300), 599);
  assert.equal(goalReached(days, 299), false);
  assert.equal(goalReached(days, 300), false);
  assert.equal(goalReached(days, 300, { dailyGoalMinutes: 5 }), true);
  assert.equal(goalReached(days, 301), true);
});

test('streaks combine minute goals with legacy completions and give today time to finish', () => {
  const days = deepFreeze({ 297: { r: 1 }, 298: { sec: 600 }, 299: { n: 1 }, 300: { sec: 5, n: 1 }, 301: { sec: 300 } });
  assert.equal(streakOf(days, 298), 1);
  assert.equal(streakOf(days, 300), 3);
  assert.equal(streakOf(days, 301), 3);
  assert.equal(streakOf(days, 301, 5), 4);
  assert.equal(streakOf(days, 302, 5), 4);
  assert.equal(streakOf(days, 302), 0);
});

test('infers missing review dates with the legacy intervals and uses explicit review dates when available', () => {
  const legacyIntervals = [1, 3, 7, 14, 30, 90, 180];
  for (const [i, interval] of legacyIntervals.entries()) {
    const s = i + 1;
    assert.equal(reviewedToday({ s, d: day + interval }, day), true);
    assert.equal(reviewedToday({ s, d: day + interval, lr: day - 1 }, day), false);
    if (INTERVAL[s] !== interval) assert.equal(reviewedToday({ s, d: day + INTERVAL[s] }, day), false);
    assert.equal(reviewedToday({ s, d: day + INTERVAL[s], lr: day }, day), true);
  }
});

test('classifies legacy cards and progress, including inferred review dates and active readiness', () => {
  const literature = deepFreeze({ deck: 'literatur', kind: 'wendung' });
  assert.equal(kindOf(literature), 'literatur');
  assert.equal(passiveOnly(literature), true);
  assert.equal(passiveOnly(undefined), false);
  assert.equal(passiveOnly(deepFreeze({ passiveOnly: true })), true);
  assert.equal(kindOf(deepFreeze({ kind: 'signal', verb: {} })), 'signal');
  assert.equal(kindOf(deepFreeze({ verb: {} })), 'konjugation');
  assert.equal(kindOf(deepFreeze({ type: 'Wendung' })), 'wendung');
  assert.equal(kindOf(deepFreeze({})), 'vokabel');

  const retired = deepFreeze({ x: 1, s: 4, d: day, seen: day });
  const flagged = deepFreeze({ q: 1 });
  const old = deepFreeze({ s: 3, d: day + 7 });
  const due = deepFreeze({ s: 1, d: day, seen: day });
  assert.equal(isNew(undefined), true);
  assert.equal(isNew(flagged), true);
  assert.equal(isNew(old), false);
  assert.equal(isNew(retired), false);
  assert.equal(isRetired(flagged), false);
  assert.equal(isRetired(retired), true);
  assert.equal(isDue(undefined, day), false);
  assert.equal(isDue(flagged, day), false);
  assert.equal(isDue(old, day), false);
  assert.equal(isDue(retired, day), false);
  assert.equal(isDue(due, day), true);
  assert.equal(reviewedToday(undefined, day), false);
  assert.equal(reviewedToday(deepFreeze({ lr: day, d: day + 1 }), day), true);
  assert.equal(reviewedToday(old, day), true);
  assert.equal(reviewedToday(deepFreeze({ ...old, lr: day - 1 }), day), false);
  assert.equal(reviewedToday(old, day + 1), false);
  assert.equal(reviewedToday(deepFreeze({ s: 8, d: day }), day), true);
  assert.equal(activeReady(undefined, day), false);
  assert.equal(activeReady(flagged, day), false);
  assert.equal(activeReady(retired, day), true);
  assert.equal(activeReady(due, day), false);
  assert.equal(activeReady(deepFreeze({ ...due, s: 2 }), day), true);
  assert.equal(activeReady(due, day + 1), true);
  assert.equal(activeReady(old, day), true);
});

test('new cards mix kinds within rank, prioritize flagged units and fill the daily theme first', () => {
  const ctx = context({
    cards: [
      { id: 'v1' }, { id: 'v2', rank: 3 }, { id: 'easy', rank: 1 },
      { id: 'active', rank: 2 }, { id: 'retired-passive', rank: 4 }, { id: 'same-day' }, { id: 'retired' },
      { id: 'w1', type: 'Wendung' }, { id: 'w2', type: 'Wendung', themes: ['featured'] },
      { id: 'flagged', type: 'Wendung', rank: 5 }, { id: 'passive-only', passiveOnly: true },
      { id: 'book', deck: 'literatur', rank: 2, themes: ['featured'] },
      { id: 'syn', kind: 'synonym', themes: ['empty'] }, { id: 'signal', kind: 'signal', themes: ['empty'] },
      { id: 'verb', verb: {}, themes: ['empty'] }, { id: 'modo', modo: 'subjuntivo', themes: ['empty'] }
    ],
    progress: {
      active: { p: { s: 2, seen: day } }, 'retired-passive': { p: { x: 1 } },
      'same-day': { p: { s: 1, seen: 300 } }, retired: { p: { x: 1 }, a: { x: 1 } },
      flagged: { p: { q: 1 } }, 'passive-only': { p: { s: 2, seen: 299 } }
    },
    themes: [{ id: 'empty' }, { id: 'featured' }, { id: 'other' }]
  });
  const general = [p('flagged'), p('easy'), a('active'), p('v1'), p('w1'), p('v2'), p('w2'), a('retired-passive')];
  assertSerialized(planner.newUnits(ctx), general);
  assertSerialized(planner.newUnits(ctx, true), [...general.slice(0, 2), p('book'), ...general.slice(2)]);
  assertSerialized(planner.themeNewUnits(ctx, 'featured'), [p('book'), p('w2')]);
  assert.deepEqual(planner.themeOfDay(ctx), { id: 'featured' });
  const chosen = { ...ctx, meta: deepFreeze({ ...ctx.meta, themePick: { day, id: 'other' } }) };
  assert.deepEqual(planner.themeOfDay(chosen), { id: 'other' });
  assert.deepEqual(planner.themeOfDay(context({ themes: ctx.themes })), { id: 'empty' });
  assert.equal(planner.themeOfDay(context()), null);

  const full = { units: [p('book'), p('w2'), p('flagged'), p('easy'), a('active')], fromTheme: 2 };
  assertSerialized(planner.newSessionUnits(ctx), full);
  const first = deepFreeze({ ...ctx, meta: { ...ctx.meta, newCount: 3 } });
  assertSerialized(planner.newSessionUnits(first), { units: [p('book'), p('w2')], fromTheme: 2 });
  const done = deepFreeze({ ...first, meta: { ...first.meta, days: { [day]: { n: 1 } } } });
  assertSerialized(planner.newSessionUnits(done), full);
  const stale = deepFreeze({ ...first, meta: { ...first.meta, newDay: day - 1 } });
  assertSerialized(planner.newSessionUnits(stale), full);
});

test('new sessions keep one unit per card and retain the pre-deduplication theme count', () => {
  const card = { id: 'duplicate', themes: ['featured'] };
  const ctx = context({ cards: [card, { ...card }], themes: [{ id: 'featured' }] });
  assertSerialized(planner.newSessionUnits(ctx), { units: [p('duplicate')], fromTheme: 2 });
});

function review(id, group, early = false) {
  return { id, side: 'p', kind: 'review', group, early };
}

test('reviews group by theme, sort by due date, and apply legacy pull-ahead filters', () => {
  const rows = [
    ['beta', ['beta'], 298], ['no-older', [], 296], ['latest', ['alpha'], 300],
    ['shared', ['beta', 'alpha'], 299], ['oldest', ['alpha'], 297, { lr: day }], ['no-newer', [], 300],
    ['unthemed-phrase', [], 295, {}, { type: 'Wendung' }],
    ['plus-three', ['alpha'], 303, { s: 5 }], ['plus-one', ['alpha'], 301], ['plus-one-tie', ['alpha'], 301],
    ['late', ['alpha'], 304], ['neu', ['alpha'], 302, { s: 2 }], ['legacy-neu', ['alpha'], 303, { s: 2 }],
    ['reviewed', ['alpha'], 301, { lr: day }], ['answered', ['alpha'], 301], ['retired', ['alpha'], 299, { x: 1 }],
    ['retired-early', ['alpha'], 301, { x: 1 }], ['other-theme', ['empty'], 301],
    ['modo', ['alpha'], 299, {}, { modo: 'condicional' }], ['verb', ['alpha'], 299, {}, { verb: {} }]
  ];
  const passive = { id: 'passive', passiveOnly: true, themes: ['alpha'] };
  const ctx = context({
    cards: [...rows.map(([id, themes, , , card]) => ({ id, themes, ...card })), passive],
    progress: {
      ...Object.fromEntries(rows.map(([id, , d, record]) => [id, { p: { s: 3, d, ...record } }])),
      passive: { a: { s: 3, d: 301 } }
    },
    answered: { 'answered:p': 1, 'oldest:p': 1 }, rng: () => 0.99
  });
  assertSerialized(planner.dueUnits(ctx), ['beta', 'no-older', 'latest', 'shared', 'oldest', 'no-newer', 'unthemed-phrase'].map(p));
  assertSerialized(planner.reviewQueue(ctx), [
    review('oldest', 'alpha'), review('shared', 'alpha'), review('latest', 'alpha'),
    review('plus-one', 'alpha', true), review('plus-one-tie', 'alpha', true), review('plus-three', 'alpha', true),
    review('beta', 'beta'), review('no-older', '~vokabel'), review('no-newer', '~vokabel'),
    review('unthemed-phrase', '~wendung')
  ]);
  const twoSides = context({ cards: [passive], progress: { passive: { p: { s: 4, d: day }, a: { s: 3, d: day } } } });
  assertSerialized(planner.dueUnits(twoSides), [p('passive'), a('passive')]);
});

test('pull-ahead sorts stably by date before applying the global 30-unit cap', () => {
  const ties = Array.from({ length: 31 }, (_, i) => `tie-${i}`);
  const ids = ['due', ...ties, 'sooner'];
  const ctx = context({
    cards: ids.map(id => ({ id, themes: ['daily'] })),
    progress: Object.fromEntries(ids.map(id => [id, { p: { s: 4, d: id === 'due' ? 300 : id === 'sooner' ? 301 : 303 } }])),
    rng: () => { throw new Error('A single due unit needs no randomness'); }
  });
  assertSerialized(planner.reviewQueue(ctx), [
    review('due', 'daily'), review('sooner', 'daily', true), ...ties.slice(0, 29).map(id => review(id, 'daily', true))
  ]);
});

function seededRng(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

test('review ties follow the seeded shuffle with one random draw per swap', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const ctx = context({
    cards: ids.map(id => ({ id })),
    progress: Object.fromEntries(ids.map(id => [id, { p: { s: 3, d: day } }]))
  });
  let draws = 0;
  const next = seededRng(1);
  const rng = () => { draws++; return next(); };
  const expected = ['d', 'c', 'b', 'a'].map(id => review(id, '~vokabel'));
  assertSerialized(planner.reviewQueue(deepFreeze({ ...ctx, rng })), expected);
  assert.equal(draws, 3);
  assertSerialized(planner.reviewQueue({ ...ctx, rng: seededRng(1) }), expected);
  assert.notDeepEqual(planner.reviewQueue({ ...ctx, rng: seededRng(42) }), expected);
});

test('Konjugation preserves catalog order for due cards and stable rank order for new forms', () => {
  const mc = { de_es: {} };
  const ctx = context({
    cards: [
      { id: 'modo-due', verb: {}, modo: 'subjuntivo', ord: 5, mc }, { id: 'signal-due', kind: 'signal' },
      { id: 'regular', verb: {}, mc }, { id: 'fast', verb: {}, rank: 1, mc },
      { id: 'regular-tie', verb: {}, rank: 3, mc }, { id: 'due', verb: {}, mc },
      { id: 'modo-new', verb: {}, modo: 'subjuntivo', mc }, { id: 'missing-mc', verb: {} },
      { id: 'retired', verb: {}, mc }
    ],
    progress: {
      'modo-due': { a: { s: 1, d: 300 } }, 'signal-due': { a: { s: 3, d: 290 } }, due: { a: { s: 5, d: 295 } },
      retired: { a: { s: 5, d: 280, x: 1 } }
    }
  });
  assert.equal(planner.KONJ_PER_ROUND, 12);
  assertSerialized(planner.konjDue(ctx), ['modo-due', 'signal-due', 'due'].map(a));
  assertSerialized(planner.konjNew(ctx), ['fast', 'regular', 'regular-tie'].map(a));
});

test('Konjugation optionally filters due and new forms by exact tense', () => {
  const form = (id, tense, rank) => ({ id, rank, verb: { tense }, mc: { de_es: {} } });
  const ctx = context({
    cards: [
      form('future-due', 'Futuro'), form('present-due', 'Presente'),
      form('present-new', 'Presente'), form('future-new', 'Futuro', 1),
      form('present-fast', 'Presente', 2), { id: 'signal-due', kind: 'signal' },
      { ...form('modo-due', 'Presente'), modo: 'subjuntivo' }
    ],
    progress: Object.fromEntries(['future-due', 'present-due', 'signal-due', 'modo-due']
      .map(id => [id, { a: { s: 1, d: day } }]))
  });
  assert.deepEqual(planner.VERB_TENSE_ORDER, ['Presente', 'Futuro', 'Indefinido', 'Imperfecto']);
  assert.equal(Object.isFrozen(planner.VERB_TENSE_ORDER), true);
  assert.deepEqual(planner.konjDue(ctx, null), planner.konjDue(ctx));
  assert.deepEqual(planner.konjNew(ctx, null), planner.konjNew(ctx));
  assert.deepEqual(planner.konjDue(ctx, 'Presente'), [a('present-due')]);
  assert.deepEqual(planner.konjDue(ctx, 'Futuro'), [a('future-due')]);
  assert.deepEqual(planner.konjNew(ctx, 'Presente'), [a('present-fast'), a('present-new')]);
  assert.deepEqual(planner.konjNew(ctx, 'Futuro'), [a('future-new')]);
  assert.deepEqual(planner.konjDue(ctx, 'presente'), []);
  assert.deepEqual(planner.konjNew(ctx, 'Imperfecto'), []);
});

test('multiple choice keeps the anchor through two passes and rotates compatible alternatives', () => {
  const card = deepFreeze({
    anchor: { es: 'Tengo [[ganas]].' },
    alts: [{ es: 'Hay [[ganas]].' }, { es: 'Tiene [[hambre]].' }, { es: '¡Qué [[GANAS]]!' }, { es: 'Sin marca.' }],
    mc: { de_es: { correct: 'ganas' } }
  });
  const review = { kind: 'review' };
  for (const dir of ['de_es', 'es_de']) {
    assert.equal(mcSentence(card, undefined, review, dir), card.anchor);
    assert.equal(mcSentence(card, { r: 1 }, review, dir), card.anchor);
    assert.equal(mcSentence(card, { r: 9 }, { kind: 'new' }, dir), card.anchor);
    assert.equal(mcSentence({ ...card, alts: [] }, { r: 2 }, review, dir), card.anchor);
  }
  for (const [dir, sequence] of [['de_es', [0, 2, 0]], ['es_de', [0, 1, 2, 0]]]) {
    sequence.forEach((index, i) => assert.equal(mcSentence(card, { r: i + 2 }, review, dir), card.alts[index]));
  }
  assert.equal(mcSentence({ ...card, alts: card.alts.slice(1, 2) }, { r: 2 }, review, 'de_es'), card.anchor);
  assert.equal(mcSentence({ ...card, alts: card.alts.slice(-1) }, { r: 2 }, review, 'es_de'), card.anchor);
});

test('flip keeps the anchor through two early passes and rotates from pass or step three', () => {
  const card = deepFreeze({ anchor: { es: 'Uno.' }, alts: [{ es: 'Dos.' }, { es: 'Tres.' }] });
  assert.equal(flipSentence(card, undefined, 1), card.anchor);
  assert.equal(flipSentence(card, { r: 1 }, 2), card.anchor);
  assert.equal(flipSentence(card, { r: 2 }, 2), card.alts[0]);
  assert.equal(flipSentence(card, { r: 3 }, 2), card.alts[1]);
  assert.equal(flipSentence(card, { r: 4 }, 3), card.alts[0]);
  assert.equal(flipSentence(card, undefined, 3), card.alts[0]);
  assert.equal(flipSentence(card, { r: 1 }, 3), card.alts[1]);
  assert.equal(flipSentence({ anchor: card.anchor }, { r: 3 }, 3), card.anchor);
  assert.equal(sentenceFor(card, 3, { r: 3 }), card.alts[1]);
});

test('Modo orders due and new by ord and checks all three single packs for Wechsel', () => {
  const mc = { de_es: {} };
  const form = (id, ord, modo = 'subjuntivo') => ({ id, ord, modo, verb: {}, mc });
  const ctx = context({
    cards: [
      form('new-tie-1', 3), form('due-late', 5), form('no-ord'), form('new-tie-2', 3),
      { id: 'due-signal', kind: 'signal', modo: 'subjuntivo', ord: 1 }, form('retired', 2),
      form('conditional', 1, 'condicional'), form('imperative', 1, 'imperativo'), form('mixed', 1, 'wechsel'),
      { id: 'missing-mc', modo: 'subjuntivo', verb: {} }
    ],
    progress: {
      'due-late': { a: { s: 3, d: 290 } }, 'due-signal': { a: { s: 4, d: day } }, retired: { a: { x: 1 } }
    }
  });
  assert.deepEqual(planner.modoCards(ctx, 'subjuntivo').map(c => c.id), ['no-ord', 'due-signal', 'retired', 'new-tie-1', 'new-tie-2', 'due-late']);
  assertSerialized(planner.modoDue(ctx, 'subjuntivo'), ['due-signal', 'due-late'].map(a));
  assertSerialized(planner.modoNew(ctx, 'subjuntivo'), ['no-ord', 'new-tie-1', 'new-tie-2'].map(a));
  const singles = ctx.cards.filter(c => ['subjuntivo', 'imperativo', 'condicional'].includes(c.modo));
  const learned = Object.fromEntries(singles.map(c => [c.id, { a: { s: 1 } }]));
  for (const id of ['no-ord', 'imperative', 'conditional']) {
    assert.equal(planner.wechselReady(context({ cards: ctx.cards, progress: { ...learned, [id]: {} } })), false);
  }
  assert.equal(planner.wechselReady(context({ cards: ctx.cards, progress: learned })), true);
});

test('planners only use the supplied day and rng and work with a deeply frozen context', ({ mock }) => {
  const fail = () => { throw new Error('Unexpected clock or randomness access'); };
  mock.method(Date, 'now', fail);
  mock.method(Math, 'random', fail);
  const word = { id: 'word', themes: ['daily'] };
  const verb = { id: 'verb', verb: {}, mc: { de_es: {} } };
  const ctx = context({
    cards: [word, verb], byId: { word, verb }, themes: [{ id: 'daily' }], rng: () => 0
  });
  assert.deepEqual(planner.activeCards(ctx), [word]);
  assert.deepEqual(planner.dueUnits(ctx), []);
  assert.deepEqual(planner.newUnits(ctx), [p('word')]);
  assert.deepEqual(planner.themeNewUnits(ctx, 'daily'), [p('word')]);
  assert.deepEqual(planner.themeOfDay(ctx), { id: 'daily' });
  assert.deepEqual(planner.newSessionUnits(ctx), { units: [p('word')], fromTheme: 1 });
  assert.deepEqual(planner.reviewQueue(ctx), []);
  assert.deepEqual(planner.konjCards(ctx), [verb]);
  assert.deepEqual(planner.konjAllCards(ctx), [verb]);
  assert.deepEqual(planner.konjDue(ctx), []);
  assert.deepEqual(planner.konjNew(ctx), [a('verb')]);
  assert.deepEqual(planner.modoCards(ctx, 'subjuntivo'), []);
  assert.deepEqual(planner.modoDue(ctx, 'subjuntivo'), []);
  assert.deepEqual(planner.modoNew(ctx, 'subjuntivo'), []);
  assert.equal(planner.wechselReady(ctx), true);
  assert.equal(planner.unitKey(p('word')), 'word:p');
  assert.deepEqual(planner.shuffle(deepFreeze([1, 2]), ctx.rng), [2, 1]);
  const queue = deepFreeze([{ ...p('word'), kind: 'new' }, { ...p('word'), kind: 'review' }, a('word')]);
  assertSerialized(planner.dedupeQueue(queue), [{ ...p('word'), kind: 'new' }, a('word')]);
  assert.deepEqual(planner.dedupeQueue(undefined), []);
  const due = context({ ...ctx, progress: { word: { p: { s: 1, d: day }, a: { s: 2, d: day } } } });
  assertSerialized(planner.reviewQueue(due), [
    { ...review('word', 'daily'), side: 'a' }, review('word', 'daily')
  ]);
});
