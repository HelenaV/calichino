import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  planDailyRound, resolveActiveTheme, switchActiveTheme, themeDone, themeProgress
} from '../../js/learning/daily-round.mjs';
import { createRound } from '../../js/session/round.mjs';
import { decodeProgress, defaultState, encodeProgress, normalizeState } from '../../js/storage/progress-codec.mjs';

const day = 300;
const kinds = ['vokabel', 'wendung', 'literatur'];
const card = (id, theme = 'bus', fields = {}) => ({ id, themes: [theme], ...fields });
const passiveCard = (id, theme) => card(id, theme, { passiveOnly: true });
const verb = (id, tense, rank) => card(id, 'bus', { verb: { tense }, rank, mc: { de_es: {} } });
const context = (cards, progress = {}, themes = ['bus', 'fruta', 'casa']) => ({
  cards, themes: themes.map(id => ({ id })), day,
  state: { ...defaultState(kinds), cards: progress }
});
const passive = (record, fields = {}) => ({ p: { ...record, ...fields } });
const due = { s: 3, d: day, seen: day - 10 };
const earlier = { s: 2, d: day + 2, seen: day - 1 };
const mastered = { s: 5, d: day + 25, seen: day - 35 };
const label = ({ id, side }) => id + ':' + side;

test('resolves a v1.12.36 save by the most recent unfinished theme without changing state', () => {
  const ctx = context([
    passiveCard('bus-card', 'bus'), card('fruit', 'fruta'), passiveCard('house', 'casa')
  ], {
    'bus-card': passive(earlier, { seen: day - 5, lr: day - 3 }),
    fruit: { ...passive(mastered), a: { ...earlier, seen: day - 5, lr: day - 1 } },
    house: passive(mastered, { lr: day })
  });
  delete ctx.state.plan;
  ctx.state.meta.themePick = { day, id: 'bus' };
  Object.freeze(ctx.state);
  assert.equal(resolveActiveTheme(ctx), 'fruta');
  assert.equal(Object.hasOwn(ctx.state, 'plan'), false);
  assert.equal(resolveActiveTheme({ ...ctx, plan: { activePack: 'missing' } }), 'fruta');
  assert.equal(resolveActiveTheme({ ...ctx, plan: { activePack: 'casa' } }), 'casa');
});

test('default theme uses index order without activity and honors a pick tied on activity', () => {
  const ctx = context([passiveCard('fruit', 'fruta'), passiveCard('house', 'casa')]);
  ctx.state.meta.themePick = { day, id: 'casa' };
  assert.equal(resolveActiveTheme(ctx), 'fruta');
  Object.assign(ctx.state.cards, { fruit: passive(earlier), house: passive(earlier) });
  assert.equal(resolveActiveTheme(ctx), 'casa');
  Object.assign(ctx.state.cards, { fruit: passive(mastered), house: passive(mastered) });
  assert.equal(resolveActiveTheme(ctx), 'bus');
  assert.equal(resolveActiveTheme({ ...ctx, themes: [] }), null);
});

test('switching themes preserves every card record and other plan fields', () => {
  const cards = { word: { p: { ...earlier, future: [4] }, a: { x: 1, xd: day - 2 } } };
  const state = { cards, plan: { activePack: 'bus', packs: { bus: { future: true } }, custom: 5 } };
  const before = structuredClone(state);
  switchActiveTheme(state, 'fruta', day);
  assert.equal(state.cards, cards);
  assert.deepEqual(state, { ...before, plan: { ...before.plan, activePack: 'fruta' } });
  const olderState = { cards };
  switchActiveTheme(olderState, 'fruta', day);
  assert.deepEqual(olderState, { cards, plan: { activePack: 'fruta' } });
});

test('theme progress deduplicates cards, includes retired cards in seen and counts learnable cards in total', () => {
  const ctx = context([
    card('started'), card('started'), card('new'), card('retired'), card('unrelated', 'fruta')
  ], {
    started: passive(earlier),
    new: { a: due },
    retired: { p: { x: 1 } },
    unrelated: passive(earlier)
  });
  assert.deepEqual(themeProgress(ctx, 'bus'), { seen: 2, total: 2 });
  assert.deepEqual(themeProgress(ctx, 'missing'), { seen: 0, total: 0 });
});

test('warm-up caps reviews at eight, orders weakness then due date and excludes ineligible sides', () => {
  const rows = [
    ['least-urgent', { d: day - 1 }],
    ['near', { l: 2, nm: 2 }],
    ['clueless', { l: 2, cl: 2 }],
    ['first', { l: 3 }],
    ['oldest', { d: day - 7 }],
    ['older', { d: day - 6 }],
    ['old', { d: day - 3 }],
    ['middle', { d: day - 2 }],
    ['today', {}],
    ['early', { d: day + 1, l: 10 }],
    ['retired', { x: 1, l: 10 }]
  ];
  const ctx = context([
    ...rows.map(([id]) => passiveCard(id, 'fruta')),
    card('active', 'casa'), card('literature', 'casa', { deck: 'literatur' }),
    card('verb', 'casa', { verb: {} }), card('disabled', 'casa', { kind: 'synonym' })
  ], {
    ...Object.fromEntries(rows.map(([id, record]) => [id, passive(due, record)])),
    active: { p: { x: 1 }, a: { ...mastered, d: day, l: 1 } },
    literature: { a: { ...due, l: 20 } },
    verb: { a: { ...due, l: 20 } },
    disabled: passive(due, { l: 20 })
  });
  const round = planDailyRound(ctx, { activeThemeId: 'bus' });
  assert.deepEqual(round.warmup.map(label), [
    'first:p', 'clueless:p', 'near:p', 'active:a', 'oldest:p', 'older:p', 'old:p', 'middle:p'
  ]);
  assert.ok(round.warmup.every(u => u.phase === 'warmup' && u.kind === 'review'));
});

test('warm-up never pulls ahead and the theme can still practice an earlier introduction', () => {
  const ctx = context([passiveCard('theme-early'), passiveCard('other-early', 'fruta')], {
    'theme-early': passive(earlier), 'other-early': passive(earlier, { s: 3, d: day + 1 })
  });
  const round = planDailyRound(ctx, { activeThemeId: 'bus' });
  assert.deepEqual(round.warmup, []);
  assert.deepEqual(round.theme, [{ id: 'theme-early', side: 'p', kind: 'review', phase: 'theme' }]);
});

test('theme block balances existing and new sides, stays in theme, and follows the warm-up', () => {
  const reviewIds = Array.from({ length: 8 }, (_, i) => 'review-' + i);
  const newIds = Array.from({ length: 7 }, (_, i) => 'new-' + i);
  const warmupIds = ['shared', ...Array.from({ length: 7 }, (_, i) => 'warmup-' + i)];
  const ctx = context([
    ...warmupIds.map(id => passiveCard(id, 'fruta')),
    card('shared', 'bus', { themes: ['fruta', 'bus'], passiveOnly: true }),
    ...reviewIds.map(id => passiveCard(id)),
    card('new-active'), ...newIds.map(id => passiveCard(id)), passiveCard('unrelated', 'fruta')
  ], {
    ...Object.fromEntries(warmupIds.map(id => [id, passive(due, { l: 4 })])),
    ...Object.fromEntries(reviewIds.map(id => [id, passive(earlier)])),
    'review-7': passive(due),
    'new-active': passive(mastered)
  });
  const round = planDailyRound(ctx, { activeThemeId: 'bus' });
  const { warmup, theme, units } = round;
  assert.equal(round.themeDone, false);
  assert.deepEqual(warmup.map(u => u.id), warmupIds);
  assert.deepEqual(theme.map(label), [
    'review-7:p', ...reviewIds.slice(0, 5).map(id => id + ':p'),
    'new-active:a', ...newIds.slice(0, 5).map(id => id + ':p')
  ]);
  assert.deepEqual(theme.map(u => u.kind), [...Array(6).fill('review'), ...Array(6).fill('new')]);
  assert.ok(theme.every(u => u.phase === 'theme'));
  assert.deepEqual(units, [...warmup, ...theme]);
  assert.equal(new Set(units.map(label)).size, units.length);
  assert.deepEqual(createRound({ type: 'new', queue: units }).queue, units);
});

test('spaces both sides of multiple theme reviews even when active sides were more urgent', () => {
  const ctx = context([card('one'), card('two'), passiveCard('three'), passiveCard('four')], {
    one: { p: earlier, a: { ...earlier, l: 5 } },
    two: { p: earlier, a: { ...earlier, l: 4 } },
    three: passive(earlier), four: passive(earlier)
  });
  const round = planDailyRound(ctx, { activeThemeId: 'bus' });
  assert.deepEqual(round.warmup, []);
  const labels = round.theme.map(label);
  assert.deepEqual([...labels].sort(), ['four:p', 'one:a', 'one:p', 'three:p', 'two:a', 'two:p']);
  for (const id of ['one', 'two']) {
    assert.ok(labels.indexOf(id + ':a') - labels.indexOf(id + ':p') >= 4);
  }
  assert.ok(round.theme.every(u => u.kind === 'review' && u.phase === 'theme'));
  assert.deepEqual(round, planDailyRound(ctx, { activeThemeId: 'bus' }));
});

test('spaces a due passive side before a new active side across the phase boundary', () => {
  const ctx = context([
    card('paired'), passiveCard('urgent', 'fruta'), passiveCard('warmup', 'fruta'),
    passiveCard('theme-review'), passiveCard('theme-new'), verb('hacer', 'Presente'), verb('ir', 'Futuro')
  ], {
    paired: passive(due), urgent: passive(due, { l: 5 }), warmup: passive(due, { l: 3 }),
    'theme-review': passive(earlier)
  });
  const round = planDailyRound(ctx, { activeThemeId: 'bus' });
  const labels = round.units.map(label);
  assert.equal(labels.indexOf('paired:a') - labels.indexOf('paired:p'), 4);
  assert.ok(round.warmup.some(u => label(u) === 'paired:p' && u.kind === 'review' && u.phase === 'warmup'));
  assert.ok(round.theme.some(u => label(u) === 'paired:a' && u.kind === 'new' && u.phase === 'theme'));
  assert.deepEqual(round.verbs, ['hacer', 'ir'].map(id => ({ id, side: 'a', kind: 'new', phase: 'verb' })));
  assert.deepEqual(round.units, [...round.warmup, ...round.theme, ...round.verbs]);
});

test('daily rounds cap the verb block at three and prioritize weak and overdue conjugations', () => {
  const ctx = context([
    passiveCard('theme-card'), verb('least-overdue', 'Presente'), verb('older', 'Futuro'),
    verb('oldest', 'Indefinido'), verb('weakest', 'Imperfecto'), verb('fresh', 'Presente'),
    card('signal', 'bus', { kind: 'signal' })
  ], {
    'least-overdue': { a: due },
    older: { a: { ...due, d: day - 2 } },
    oldest: { a: { ...due, d: day - 3 } },
    weakest: { a: { ...due, l: 1 } },
    signal: { a: { ...due, l: 10 } }
  });
  const round = planDailyRound(ctx, { activeThemeId: 'bus' });
  assert.deepEqual(round.verbs, ['weakest', 'oldest', 'older']
    .map(id => ({ id, side: 'a', kind: 'review', phase: 'verb' })));
  assert.deepEqual(round.units, [...round.theme, ...round.verbs]);
});

test('daily rounds fill remaining verb slots in survival tense order', () => {
  const ctx = context([
    passiveCard('theme-card'), verb('imperfect', 'Imperfecto', 1), verb('preterite', 'Indefinido', 1),
    verb('future', 'Futuro', 2), verb('present', 'Presente', 3)
  ]);
  const plan = () => planDailyRound(ctx, { activeThemeId: 'bus' }).verbs;
  assert.deepEqual(plan().map(u => [u.id, u.kind]), [['present', 'new'], ['future', 'new']]);
  ctx.state.cards.imperfect = { a: due };
  assert.deepEqual(plan().map(u => [u.id, u.kind]), [['imperfect', 'review'], ['present', 'new']]);
  ctx.state.cards.present = { a: due };
  assert.deepEqual(plan().map(u => [u.id, u.kind]), [['imperfect', 'review'], ['present', 'review']]);
  ctx.state.cards.present = { a: earlier };
  ctx.state.cards.future = { a: earlier };
  ctx.state.cards.imperfect = {};
  assert.deepEqual(plan().map(u => [u.id, u.kind]), [['preterite', 'new'], ['imperfect', 'new']]);
});

test('the verb block excludes card IDs already in warm-up or the theme', () => {
  const ctx = context([
    passiveCard('warmup', 'fruta'), passiveCard('theme'),
    verb('warmup', 'Presente'), verb('theme', 'Presente', 1), verb('other', 'Futuro')
  ], { warmup: { p: due, a: due } });
  const round = planDailyRound(ctx, { activeThemeId: 'bus' });
  assert.deepEqual(round.units.map(label), ['warmup:p', 'theme:p', 'other:a']);
});

test('puts passive first and maximizes spacing when a short queue cannot fit three intervening cards', () => {
  for (const fillers of [0, 1, 2]) {
    const others = Array.from({ length: fillers }, (_, i) => passiveCard('other-' + i));
    const ctx = context([card('paired'), ...others], {
      paired: { p: earlier, a: { ...earlier, l: 5 } },
      ...Object.fromEntries(others.map(({ id }) => [id, passive(earlier)]))
    });
    const round = planDailyRound(ctx, { activeThemeId: 'bus' });
    assert.deepEqual(round.units.map(label), ['paired:p', ...others.map(({ id }) => id + ':p'), 'paired:a']);
  }
});

test('prefers four intervening cards when the unadjusted theme ordering puts the active side much later', () => {
  const others = Array.from({ length: 8 }, (_, i) => passiveCard('other-' + i));
  const ctx = context([card('paired'), ...others], {
    paired: { p: { ...earlier, l: 5 }, a: earlier },
    ...Object.fromEntries(others.map(({ id }) => [id, passive(earlier, { l: 3 })]))
  });
  const labels = planDailyRound(ctx, { activeThemeId: 'bus' }).units.map(label);
  assert.equal(labels.indexOf('paired:a') - labels.indexOf('paired:p'), 5);
});

test('a crowded warm-up preserves the larger gap available to the theme', () => {
  const ctx = context([
    card('one', 'fruta'), card('two', 'fruta'), card('theme-pair'), ...['a', 'b', 'c'].map(id => passiveCard(id))
  ], {
    one: { p: due, a: due }, two: { p: due, a: due }, 'theme-pair': { p: earlier, a: earlier }
  });
  const { warmup, theme } = planDailyRound(ctx, { activeThemeId: 'bus' });
  const warmupLabels = warmup.map(label);
  for (const id of ['one', 'two']) {
    assert.equal(warmupLabels.indexOf(id + ':a') - warmupLabels.indexOf(id + ':p'), 2);
  }
  const themeLabels = theme.map(label);
  assert.equal(themeLabels.indexOf('theme-pair:a') - themeLabels.indexOf('theme-pair:p'), 4);
});

test('new sides follow the daily allowance, with a full batch available on extra rounds', () => {
  const ctx = context([passiveCard('one'), passiveCard('two'), passiveCard('three')]);
  const { meta, settings } = ctx.state;
  settings.newPerDay = 2;
  Object.assign(meta, { newDay: day, newCount: 1 });
  assert.equal(planDailyRound(ctx, { activeThemeId: 'bus' }).theme.length, 1);
  meta.newCount = 3;
  const exhausted = planDailyRound(ctx, { activeThemeId: 'bus' });
  assert.deepEqual(exhausted.theme, []);
  assert.equal(exhausted.themeDone, false);
  assert.equal(planDailyRound(ctx, { activeThemeId: 'bus', extra: true }).theme.length, 2);
  meta.days[day] = { n: 1 };
  assert.equal(planDailyRound(ctx, { activeThemeId: 'bus' }).theme.length, 2);
  delete meta.days[day];
  meta.newDay = day - 1;
  assert.equal(planDailyRound(ctx, { activeThemeId: 'bus' }).theme.length, 2);
});

test('a theme is done once its eligible sides are mastered or retired', () => {
  const ctx = context([passiveCard('maintained'), passiveCard('retired'), card('two-sides')], {
    maintained: passive(mastered, { d: day }),
    retired: { p: { x: 1 } },
    'two-sides': { p: mastered, a: { x: 1 } }
  });
  assert.equal(themeDone(ctx, 'bus'), true);
  const complete = planDailyRound(ctx, { activeThemeId: 'bus' });
  assert.equal(complete.themeDone, true);
  assert.deepEqual(complete.theme, []);
  assert.deepEqual(complete.units.map(label), ['maintained:p']);
  ctx.state.cards['two-sides'] = passive(earlier, { s: 1, seen: day });
  assert.equal(themeDone(ctx, 'bus'), false);
  const waiting = planDailyRound(ctx, { activeThemeId: 'bus' });
  assert.equal(waiting.themeDone, false);
  assert.deepEqual(waiting.theme, []);
  const tomorrow = planDailyRound({ ...ctx, day: day + 1 }, { activeThemeId: 'bus' });
  assert.deepEqual(tomorrow.theme.map(u => [label(u), u.kind]), [['two-sides:p', 'review'], ['two-sides:a', 'new']]);
});

test('a completed theme only includes verbs when there is warm-up work', () => {
  const ctx = context([
    passiveCard('maintained'), verb('due-verb', 'Futuro'), verb('new-verb', 'Presente')
  ], { maintained: passive(mastered), 'due-verb': { a: due } });
  const opts = { activeThemeId: 'bus' };
  assert.deepEqual(planDailyRound(ctx, opts), { warmup: [], theme: [], verbs: [], themeDone: true, units: [] });
  ctx.state.cards.maintained.p.d = day;
  const round = planDailyRound(ctx, opts);
  assert.equal(round.themeDone, true);
  assert.deepEqual(round.theme, []);
  assert.deepEqual(round.units.map(label), ['maintained:p', 'due-verb:a', 'new-verb:a']);
});

test('v2 envelopes round-trip the active theme and preserve unknown fields during normalization', () => {
  const state = defaultState(kinds);
  state.cards.word = { p: { ...earlier, future: [4] } };
  state.plan = { activePack: 'bus', packs: { bus: { future: true } }, future: { flag: true } };
  const options = { revision: 7, appVersion: '1.12.36', now: 1780000000000 };
  const normalized = normalizeState(state, kinds);
  const raw = encodeProgress(state, options);
  assert.deepEqual(JSON.parse(raw), {
    format: 'calichino.progress', schemaVersion: 2, revision: 7, appVersion: options.appVersion, savedAt: options.now,
    state: { cards: state.cards, meta: state.meta, marks: state.marks, settings: state.settings, plan: state.plan }
  });
  const decoded = decodeProgress(raw, kinds);
  assert.deepEqual(decoded, { status: 'ok', state: normalized, revision: 7 });
  assert.deepEqual(normalizeState(decoded.state, kinds), normalized);
  assert.deepEqual(normalized.plan, { dailyGoalMinutes: 10, history: false, ...state.plan });
});
