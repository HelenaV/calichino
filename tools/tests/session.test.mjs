import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KONJ_PER_ROUND } from '../../js/learning/planner.mjs';
import { createSessionController } from '../../js/session/controller.mjs';
import {
  MAX_REPEATS_IN_SESSION, advanceCursor, backStep, canGoBack, commitAnswer, createRound, forwardStep,
  liveAnswer, mixOf, noteAnswer, progressIndex, removeUpcoming, requeue, sessionModeLabel,
  sessionTheme, sessionThemeTitle, skipCurrent
} from '../../js/session/round.mjs';

const unit = (id, side = 'p', kind = 'review') => ({ id, side, kind });
const answer = (item, pos, q) => q ? { item, pos, q: { pick: 0 } } : { item, pos };
const newRound = (queue = [], extra) => createRound({ type: 'new', sid: 'sid', t0: 100, queue, extra });

function assertSerialized(actual, expected) {
  assert.deepEqual(actual, expected);
  assert.equal(JSON.stringify(actual), JSON.stringify(expected));
}

test('creates the round in legacy key order and keeps the first entry per side', () => {
  const first = Object.freeze({ ...unit('word', 'p', 'new'), group: 'theme' });
  const active = unit('word', 'a');
  const input = Object.freeze([first, unit('word'), active]);
  const round = newRound(input);
  const expected = {
    type: 'new', sid: 'sid', t0: 100, loggedEnd: false, revealed: {}, queue: [first, active],
    pos: 0, total: 2, shows: {}, repeats: {}, doneOk: {}, log: [], look: null, currentAnswer: null,
    stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0 }
  };
  assertSerialized(round, expected);
  assert.notEqual(round.queue, input);
  assert.equal(round.queue[0], first);
  assert.equal(Object.hasOwn(round, 'qv'), false);
  assert.notEqual(round.stats, newRound().stats);
  assertSerialized(newRound(input, { total: 12, modo: 'signal' }), { ...expected, total: 12, modo: 'signal' });
  assert.deepEqual(createRound({}).queue, []);
});

test('requeues at the tail up to the cap, counts extra attempts and blocks already-correct sides', () => {
  const word = unit('word', 'p', 'new'), other = unit('other');
  const round = newRound([word, other]);
  assert.equal(MAX_REPEATS_IN_SESSION, 3);
  round.doneOk['word:a'] = 1;
  requeue(round, unit('word', 'a'), 'practice', MAX_REPEATS_IN_SESSION);
  assert.deepEqual(round.repeats, {});
  for (let i = 0; i < MAX_REPEATS_IN_SESSION + 1; i++) {
    requeue(round, word, undefined, MAX_REPEATS_IN_SESSION);
  }
  requeue(round, other, 'review', MAX_REPEATS_IN_SESSION);
  assert.deepEqual(round.repeats, { 'word:p': 4, 'other:p': 1 });
  assertSerialized(round.queue, [word, other, ...Array(3).fill(unit('word', 'p', 'practice')), other]);
  assert.equal(round.total, 6);
  round.doneOk['word:p'] = 1;
  requeue(round, word, 'practice', MAX_REPEATS_IN_SESSION);
  assert.equal(round.repeats['word:p'], 4);
  round.pos = 2;
  removeUpcoming(round, word);
  assert.deepEqual(round.queue, [word, other, unit('word', 'p', 'practice'), other]);
  assert.equal(round.total, 4);
});

test('keeps warm-up retries ahead of the active-theme block', () => {
  const warmup = { ...unit('due'), phase: 'warmup' };
  const theme = { ...unit('topic', 'p', 'new'), phase: 'theme' };
  const round = createRound({ type: 'daily', queue: [warmup, theme] });
  requeue(round, warmup, 'practice', MAX_REPEATS_IN_SESSION);
  requeue(round, theme, 'practice', MAX_REPEATS_IN_SESSION);
  assert.deepEqual(round.queue, [
    warmup, { ...warmup, kind: 'practice' }, theme, { ...theme, kind: 'practice' }
  ]);
  assert.equal(round.total, 4);
});

test('keeps daily retries within their phases when the round ends with verbs', () => {
  const warmup = { ...unit('due'), phase: 'warmup' };
  const theme = { ...unit('topic', 'p', 'new'), phase: 'theme' };
  const verb = { ...unit('verb', 'a', 'new'), phase: 'verb' };
  for (const queue of [[warmup, theme, verb], [warmup, verb]]) {
    const round = createRound({ type: 'daily', queue });
    for (const item of queue) {
      round.pos = round.queue.indexOf(item);
      requeue(round, item, 'practice', MAX_REPEATS_IN_SESSION);
    }
    assert.deepEqual(round.queue, queue.flatMap(item => [item, { ...item, kind: 'practice' }]));
  }
});

test('keeps a warm-up retry away from the matching active card when space is available', () => {
  const passive = { ...unit('word'), phase: 'warmup' };
  const active = { ...unit('word', 'a'), phase: 'theme' };
  const warmup = [unit('due-1'), unit('due-2')].map(item => ({ ...item, phase: 'warmup' }));
  const round = createRound({ type: 'daily', queue: [passive, ...warmup, active] });
  requeue(round, passive, 'practice', MAX_REPEATS_IN_SESSION);
  assert.deepEqual(round.queue, [passive, warmup[0], { ...passive, kind: 'practice' }, warmup[1], active]);
  assert.equal(round.total, 5);
});

test('skips missing cards, retired sides and already-correct practice items only', () => {
  const round = newRound();
  const card = { id: 'word' };
  const practice = unit('word', 'p', 'practice');
  assert.equal(skipCurrent(round, practice, undefined, false), true);
  assert.equal(skipCurrent(round, practice, card, true), true);
  assert.equal(skipCurrent(round, practice, card, false), false);
  round.doneOk['word:p'] = 1;
  assert.equal(skipCurrent(round, practice, card, false), true);
  assert.equal(skipCurrent(round, unit('word'), card, false), false);
  assert.equal(skipCurrent(round, unit('word', 'p', 'new'), card, false), false);
  assert.equal(skipCurrent(round, unit('word', 'a', 'practice'), card, false), false);
});

test('keeps the answer live until commit and adds qv only on the first commit or Back', () => {
  const round = newRound();
  const old = answer(unit('old'), 1, true), live = answer(unit('live'), 0, true);
  noteAnswer(null, live);
  commitAnswer(null);
  commitAnswer(round);
  assert.equal(Object.hasOwn(round, 'qv'), false);
  noteAnswer(round, old);
  assert.equal(liveAnswer(round), null);
  noteAnswer(round, live);
  assert.equal(liveAnswer(round), live);
  assert.deepEqual(round.log, []);
  commitAnswer(round);
  commitAnswer(round);
  assert.equal(round.log.length, 1);
  assert.equal(round.log[0], live);
  assert.equal(round.currentAnswer, null);
  assert.equal(round.qv, false);
  assert.equal(Object.keys(round).at(-1), 'qv');
  advanceCursor(round);
  assert.equal(round.pos, 1);
});

test('Back and Forward traverse question snapshots and reviews without advancing the live cursor', () => {
  const first = answer(unit('first'), 0, true);
  const noQuestion = answer(unit('middle'), 2, false);
  const last = answer(unit('last'), 4, true);
  const live = answer(unit('live'), 5, true);
  const round = newRound([], { log: [first, noQuestion, last], pos: 5, currentAnswer: live });
  const review = entry => ({ view: 'review', entry });
  const backReview = entry => ({ ...review(entry), backArrow: { id: entry.item.id, pos: entry.pos } });
  const qview = (entry, isLive) => ({
    view: 'qview', entry, isLive, backArrow: { id: entry.item.id, pos: entry.pos, view: 'question' }
  });
  const steps = [
    [backStep, qview(live, true), null, true, true, 5],
    [forwardStep, { view: 'live' }, null, false, true, 5],
    [backStep, qview(live, true), null, true, true, 5],
    [backStep, backReview(last), 2, false, true, 4],
    [backStep, qview(last, false), 2, true, true, 4],
    [forwardStep, review(last), 2, false, true, 4],
    [backStep, qview(last, false), 2, true, true, 4],
    [backStep, backReview(noQuestion), 1, false, true, 2],
    [backStep, backReview(first), 0, false, true, 0],
    [backStep, qview(first, false), 0, true, false, 0],
    [backStep, null, 0, true, false, 0],
    [forwardStep, review(first), 0, false, true, 0],
    [forwardStep, review(noQuestion), 1, false, true, 2],
    [forwardStep, review(last), 2, false, true, 4],
    [forwardStep, { view: 'live' }, null, false, true, 5],
    [forwardStep, null, null, false, true, 5]
  ];
  for (const [step, view, look, qv, canBack, index] of steps) {
    const result = step(round);
    assertSerialized(result, view);
    if (view?.entry) assert.equal(result.entry, view.entry);
    assert.equal(round.look, look);
    assert.equal(round.qv, qv);
    assert.equal(canGoBack(round), canBack);
    assert.equal(progressIndex(round), index);
    assert.equal(round.pos, 5);
    assert.equal(round.currentAnswer, live);
    assert.equal(liveAnswer(round), look == null ? live : null);
  }
});

test('Back stops at a first entry without a snapshot and at a lone live question view', () => {
  assert.equal(canGoBack(null), false);
  assert.equal(backStep(null), null);
  assert.equal(forwardStep(null), null);
  const round = newRound();
  assert.equal(canGoBack(round), false);
  assert.equal(backStep(round), null);
  const entry = answer(unit('first'), 0, true);
  noteAnswer(round, entry);
  assert.equal(canGoBack(round), true);
  assert.equal(backStep(round).view, 'qview');
  assert.equal(canGoBack(round), false);
  assert.equal(backStep(round), null);
  assert.deepEqual(forwardStep(round), { view: 'live' });
  const plain = answer(unit('plain'), 0, false);
  noteAnswer(round, plain);
  assert.equal(canGoBack(round), false);
  assert.equal(backStep(round), null);
  commitAnswer(round);
  advanceCursor(round);
  assert.equal(canGoBack(round), true);
  assert.deepEqual(backStep(round), { view: 'review', entry: plain, backArrow: { id: 'plain', pos: 0 } });
  assert.equal(canGoBack(round), false);
  assert.equal(backStep(round), null);
});

function harness(deps = {}) {
  let round = null;
  let clock = 100;
  const calls = [];
  const record = name => (...args) => { calls.push([name, ...args]); };
  const prog = deps.prog || (() => null);
  const themeLabel = card => card?.title || '';
  const controller = createSessionController({
    getSession: () => round,
    setSession: value => { round = value; record('setSession')(value?.type ?? null); },
    now: () => { record('now')(); const time = clock; clock += 10; return time; },
    newSid: () => { record('newSid')(); return 'sid'; },
    rng: () => 0,
    newSessionUnits: () => ({ units: [] }), reviewQueue: () => [],
    konjDue: () => [], konjNew: () => [], modoDue: () => [], modoNew: () => [], newUnits: () => [],
    dueUnits: () => { record('dueUnits')(); return [unit('due')]; },
    introSeen: () => false, hasIntro: () => false, openIntro: record('intro'),
    getCard: id => ({ id }), prog, isRetired: () => false,
    sessionTheme: (type, queue) => sessionTheme(type, queue, { byId: {}, themeOfDay: () => null, themeLabel }),
    mixOf: queue => mixOf(queue, prog), dirLabel: side => side === 'p' ? 'ES→DE' : 'DE→ES',
    typeLabel: () => 'Wort', themeLabel,
    logEvent: (event, payload) => { record(event)(payload); },
    toast: record('toast'), show: record('show'),
    markDay: record('markDay'), recordStudyTime: record('recordStudyTime'), saveState: record('saveState'),
    bumpRender: record('bumpRender'),
    updateProgress: () => { record('progress')(round.pos, round.log?.length); },
    renderCard: (card, item, dir, stage, kind) => { record('card')(card.id, item.kind, dir, stage, kind); },
    renderPlacement: record('placement'), renderQView: record('qview'), renderReview: record('review'),
    showLive: record('live'), renderHome: record('home'), renderDone: record('done'),
    renderPlacementDone: record('placementDone'), ...deps
  });
  return { controller, calls, get round() { return round; } };
}

test('saves visible study time at grading for reviews and retries, with a fresh cap per answer', () => {
  let time = 0, hidden = false;
  const h = harness({ now: () => time, isHidden: () => hidden });
  const card = unit('word');
  h.controller.begin([card], 'daily');
  time = 7_000;
  hidden = true;
  h.controller.pauseStudyTimer();
  time = 12_000;
  h.controller.pauseStudyTimer(); // pagehide may arrive after visibilitychange
  time = 122_000;
  h.controller.resumeStudyTimer(); // pageshow can fire while still hidden
  time = 127_000;
  hidden = false;
  h.controller.resumeStudyTimer();
  time = 132_900;
  h.controller.resumeStudyTimer();
  requeue(h.round, card, 'practice', MAX_REPEATS_IN_SESSION);
  const first = answer(card, 0, true);
  h.controller.noteAnswer(first);
  h.controller.noteAnswer(first);
  assert.equal(h.round.currentAnswer, first);
  assert.equal(h.round.shownAt, 0);
  h.controller.advance();
  time += 80_000;
  const retry = h.round.queue[1];
  assert.equal(retry.kind, 'practice');
  h.controller.noteAnswer(answer(retry, 1, true));
  assert.deepEqual(h.calls.filter(([name]) => name === 'recordStudyTime' || name === 'saveState'), [
    ['recordStudyTime', 12, 132_900], ['saveState'], ['recordStudyTime', 30, 212_900], ['saveState']
  ]);
});

test('starts a hidden card paused and excludes placement from study time', () => {
  let time = 100, hidden = true;
  const card = unit('word');
  const h = harness({ now: () => time, isHidden: () => hidden, newUnits: () => [card] });
  h.controller.begin([card], 'daily');
  time = 60_100;
  hidden = false;
  h.controller.resumeStudyTimer();
  time = 63_100;
  h.controller.noteAnswer(answer(card, 0));
  h.controller.startPlacement();
  time += 30_000;
  h.controller.noteAnswer(answer(h.round.queue[0], 0));
  assert.deepEqual(h.calls.filter(([name]) => name === 'recordStudyTime'), [['recordStudyTime', 3, 63_100]]);
});

test('starts, advances past skipped entries, and quits in the original order using injected clock and RNG', t => {
  t.mock.method(Date, 'now', () => { throw new Error('use the injected clock'); });
  t.mock.method(Math, 'random', () => { throw new Error('use the injected RNG'); });
  const first = unit('first', 'p', 'new'), last = unit('last', 'a', 'new');
  const h = harness({
    newSessionUnits: () => ({ units: [first, unit('missing'), unit('retired'), last] }),
    getCard: id => id === 'missing' ? undefined : { id }, isRetired: id => id === 'retired'
  });
  h.controller.startNew();
  const round = h.round;
  assertSerialized(h.calls.splice(0), [
    ['newSid'], ['now'], ['setSession', 'new'],
    ['session_start', { mode: 'new', theme: 'Sonstiges', queue: 4, mix: { Neu: 4, Festigen: 0, Sitzt: 0 } }],
    ['show', 'session'], ['bumpRender'], ['progress', 0, 0], ['now'],
    ['card_shown', { id: 'first', dir: 'ES→DE', cardType: 'Wort', stage: 'Neu', theme: '', kind: 'new' }],
    ['card', 'first', 'new', 'es_de', 1, 'vokabel']
  ]);
  assert.equal(round.shownAt, 110);
  const entry = answer(round.queue[0], 0, true);
  noteAnswer(round, entry);
  h.controller.advance();
  assert.equal(h.round, round);
  assert.equal(round.log[0], entry);
  assert.equal(round.currentAnswer, null);
  assertSerialized(h.calls.splice(0), [
    ['bumpRender'], ['bumpRender'], ['bumpRender'], ['progress', 3, 1], ['now'],
    ['card_shown', { id: 'last', dir: 'DE→ES', cardType: 'Wort', stage: 'Neu', theme: '', kind: 'new' }],
    ['card', 'last', 'new', 'de_es', 1, 'vokabel']
  ]);
  const current = answer(round.queue[3], 3, true);
  noteAnswer(round, current);
  h.controller.back(); h.controller.back(); h.controller.advance();
  assertSerialized(h.calls.splice(0), [
    ['bumpRender'], ['back_arrow', { id: 'last', pos: 3, view: 'question' }], ['qview', current, true],
    ['bumpRender'], ['back_arrow', { id: 'first', pos: 0 }], ['review', entry, false], ['bumpRender'], ['live']
  ]);
  assert.equal(round.currentAnswer, current);
  h.controller.quit();
  assertSerialized(h.calls.splice(0), [
    ['bumpRender'], ['now'],
    ['session_end', { mode: 'new', reason: 'quit', done: 3, total: 4, right: 0, wrong: 0, near: 0, durationMs: 30 }],
    ['setSession', null], ['home'], ['show', 'home']
  ]);
  assert.equal(round.loggedEnd, true);
  assert.equal(h.round, null);
  h.controller.quit();
  assert.deepEqual(h.calls, [['bumpRender'], ['setSession', null], ['home'], ['show', 'home']]);
});

test('publishes the round before applying extras and logs the original deduplicated queue', () => {
  const h = harness();
  const queue = [unit('first'), unit('first'), unit('second')];
  const replacement = [unit('replacement')];
  h.controller.begin(queue, 'konj', {
    get modo() {
      assert.deepEqual(h.round.queue, [queue[0], queue[2]]);
      return 'signal';
    },
    queue: replacement
  });
  assert.equal(h.round.queue, replacement);
  assertSerialized(h.calls[3], ['session_start', {
    mode: 'konj', theme: 'Konjugation', queue: 2, mix: { Neu: 2, Festigen: 0, Sitzt: 0 }, modo: 'signal'
  }]);
  assert.deepEqual(h.calls.at(-1), ['card', 'replacement', 'review', 'es_de', 1, 'vokabel']);
});

test('finishes daily, new, review and Konjugation rounds in order, marking the appropriate days', () => {
  for (const type of ['daily', 'new', 'review', 'konj']) {
    const queue = [unit('last')];
    const h = harness({ reviewQueue: () => queue });
    if (type === 'review') h.controller.startReview(); else h.controller.begin(queue, type);
    const round = h.round;
    round.stats.right = 1;
    noteAnswer(round, answer(queue[0], 0, true));
    h.calls.length = 0;
    h.controller.advance();
    assertSerialized(h.calls, [
      ['bumpRender'], ['bumpRender'], ['now'],
      ['session_end', { mode: type, reason: 'finished', done: 1, total: 1, right: 1, wrong: 0, near: 0, durationMs: 20 }],
      ['markDay', 'n'], ['saveState'],
      ...(type === 'review' ? [['markDay', 'r'], ['saveState']] : []),
      ...(type === 'konj' ? [] : [['dueUnits']]),
      ['done', round.stats, type, type === 'konj' ? undefined : 1], ['setSession', null], ['show', 'done']
    ]);
    assert.equal(h.round, null);
    assert.equal(round.log.length, 1);
  }
});

test('caps only new Konjugation and Modo rounds, and shuffles before sorting due verbs', t => {
  t.mock.method(Date, 'now', () => { throw new Error('use the injected clock'); });
  t.mock.method(Math, 'random', () => { throw new Error('use the injected RNG'); });
  assert.equal(KONJ_PER_ROUND, 12);
  const units = Array.from({ length: KONJ_PER_ROUND + 3 }, (_, i) => unit(`verb-${i}`, 'a'));
  let due = [];
  let draws = 0;
  const plannerCalls = [];
  const h = harness({
    konjDue: tense => { plannerCalls.push(['konjDue', tense]); return due; },
    konjNew: tense => { plannerCalls.push(['konjNew', tense]); return units; },
    modoDue: m => { plannerCalls.push(['modoDue', m]); return due; },
    modoNew: m => { plannerCalls.push(['modoNew', m]); return units; },
    getCard: id => ({ id, verb: { inf: id === units[0].id || id === units[1].id ? 'vivir' : 'andar' } }),
    rng: () => { draws++; return 0; }
  });
  const newQueue = units.slice(0, KONJ_PER_ROUND).map(u => ({ ...u, kind: 'new' }));
  h.controller.startKonj();
  assertSerialized(h.round.queue, newQueue);
  assert.equal(h.round.tense, null);
  assert.deepEqual(plannerCalls.splice(0), [['konjDue', null], ['konjNew', null]]);
  h.controller.startKonj('Indefinido');
  assertSerialized(h.round.queue, newQueue);
  assert.equal(h.round.tense, 'Indefinido');
  assert.deepEqual(plannerCalls.splice(0), [['konjDue', 'Indefinido'], ['konjNew', 'Indefinido']]);
  assert.equal(draws, 0);
  h.controller.startModo('signal', true);
  assertSerialized(h.round.queue, newQueue);
  assert.equal(h.round.modo, 'signal');
  assert.deepEqual(plannerCalls.splice(0), [['modoDue', 'signal'], ['modoNew', 'signal']]);
  assert.equal(draws, 0);
  due = units;
  h.controller.startKonj('Futuro');
  // With an all-zero RNG, the first form moves to the end before the stable sort.
  assertSerialized(h.round.queue, [...units.slice(2), units[1], units[0]]);
  assert.equal(draws, units.length - 1);
  assert.equal(h.round.tense, 'Futuro');
  assert.deepEqual(plannerCalls.splice(0), [['konjDue', 'Futuro']]);
  h.controller.startModo('signal', true);
  assertSerialized(h.round.queue, units);
  assert.equal(draws, units.length - 1);
  assert.deepEqual(plannerCalls, [['modoDue', 'signal'], ['modoNew', 'signal']]);
});

test('keeps the empty-round toasts and Modo intro gate ahead of session setup', () => {
  const h = harness({ hasIntro: m => m === 'signal' });
  h.controller.startNew();
  h.controller.startReview();
  h.controller.startKonj();
  h.controller.startModo('signal');
  h.controller.startModo('signal', true);
  h.controller.startPlacement();
  assert.deepEqual(h.calls, [
    ['toast', 'Heute keine neuen Karten mehr'], ['toast', 'Heute nichts fällig'],
    ['toast', 'Alle Verbformen gelernt'], ['intro', 'signal', true],
    ['toast', 'Alles gelernt ✓'], ['toast', 'Keine unbekannten Karten mehr zum Einstufen']
  ]);
  assert.equal(h.round, null);
});

test('placement keeps its own shape, filters and cap, and progresses without normal render resets', () => {
  const input = [unit('flagged'), unit('active', 'a'), ...Array.from({ length: 42 }, (_, i) => unit(`card-${i}`))];
  input[3] = input[2];
  const h = harness({ newUnits: () => input, prog: id => id === 'flagged' ? { q: 1 } : undefined });
  const stats = { right: 0, wrong: 0, near: 0, retired: 0, sure: 0, learn: 0 };
  h.controller.startPlacement();
  const round = h.round;
  assertSerialized(round, {
    type: 'place', sid: 'sid', t0: 100, loggedEnd: false, placement: true,
    queue: input.slice(2, 42).map(u => unit(u.id, 'p', 'place')), pos: 0, total: 40,
    shows: {}, repeats: {}, doneOk: {}, stats
  });
  assertSerialized(h.calls.splice(0), [
    ['newSid'], ['now'], ['setSession', 'place'],
    ['session_start', { mode: 'place', theme: 'Einstufen', queue: 40, mix: { Neu: 40, Festigen: 0, Sitzt: 0 } }],
    ['show', 'session'], ['progress', 0, undefined], ['placement']
  ]);
  assert.equal(canGoBack(round), false);
  h.controller.advancePlacement();
  assert.deepEqual(h.calls.splice(0), [['progress', 1, undefined], ['placement']]);
  round.pos = 39;
  h.controller.advancePlacement();
  assertSerialized(h.calls, [
    ['bumpRender'], ['now'],
    ['session_end', { mode: 'place', reason: 'finished', done: 40, total: 40, right: 0, wrong: 0, near: 0, durationMs: 10 }],
    ['placementDone', stats], ['setSession', null], ['show', 'done']
  ]);
  assert.equal(h.round, null);
});

test('uses the existing header precedence and stage mix', () => {
  const featured = { id: 'featured', title: 'Featured' }, group = { id: 'group', title: 'Group' };
  const item = unit('word');
  const byId = { word: { themes: ['featured'] }, other: { themes: ['group'] } };
  const themes = [featured, group];
  let themeCalls = 0;
  const themeOfDay = () => { themeCalls++; return featured; };
  const ctx = { byId, themes, themeOfDay, modoInfo: () => ({ title: 'Signalwörter Subjuntivo' }) };
  const round = newRound([item]);
  assert.equal(sessionThemeTitle(round, { ...item, group: 'group' }, ctx), 'Group');
  assert.equal(themeCalls, 0);
  assert.equal(sessionThemeTitle(round, { ...item, group: '~vokabel' }, ctx), 'Featured');
  assert.equal(sessionThemeTitle(round, unit('missing'), ctx), 'Featured');
  assert.equal(themeCalls, 3);
  assert.equal(sessionThemeTitle({ type: 'konj', modo: 'signal' }, item, ctx), 'Signalwörter Subjuntivo');
  assert.equal(sessionModeLabel('konj', item, round), 'Wiederholen');
  assert.equal(sessionModeLabel('konj', unit('word', 'a', 'new'), round), 'Neu');
  assert.equal(sessionModeLabel('new', item, { placement: true }), 'Einstufen');
  const themed = { ...ctx, themeLabel: card => themes.find(t => t.id === card.themes[0]).title };
  assert.equal(sessionTheme('new', [unit('other')], themed), 'Featured');
  assert.equal(sessionTheme('review', [item, unit('other'), unit('other', 'a')], themed), 'Group');
  assertSerialized(mixOf([item, unit('other'), unit('place', 'p', 'place'), unit('fresh', 'a', 'new')],
    id => ({ s: id === 'word' ? 4 : 5 })), { Neu: 2, Festigen: 1, Sitzt: 1 });
});
