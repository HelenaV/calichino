import { dedupeQueue, unitKey } from '../learning/planner.mjs';
import { STAGE_NAMES, stageOf } from '../learning/progress.mjs';

export const MAX_REPEATS_IN_SESSION = 3;

export function createRound({ type, sid, t0, queue, extra }) {
  const frozen = dedupeQueue(queue);
  const round = {
    type, sid, t0, loggedEnd: false, revealed: {}, queue: frozen, pos: 0, total: frozen.length,
    shows: {}, repeats: {}, doneOk: {}, log: [], look: null, currentAnswer: null,
    stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0 }
  };
  if (extra) Object.assign(round, extra);
  return round;
}

export function createPlacementRound({ sid, t0, units }) {
  return {
    type: 'place', sid, t0, loggedEnd: false, placement: true,
    queue: units.map(u => ({ id: u.id, side: 'p', kind: 'place' })),
    pos: 0, total: units.length, shows: {}, repeats: {}, doneOk: {},
    stats: { right: 0, wrong: 0, near: 0, retired: 0, sure: 0, learn: 0 }
  };
}

export function requeue(round, item, kind, maxRepeats) {
  const key = unitKey(item);
  if (round.doneOk && round.doneOk[key]) return;
  const n = round.repeats[key] = (round.repeats[key] || 0) + 1;
  if (n > maxRepeats) return;
  const retry = { id: item.id, side: item.side, kind: kind || 'practice' };
  if (item.phase) retry.phase = item.phase;
  const nextPhase = item.phase === 'warmup' || item.phase === 'theme'
    ? round.queue.findIndex(q => q.phase === 'verb' || (item.phase === 'warmup' && q.phase === 'theme')) : -1;
  const end = nextPhase === -1 ? round.queue.length : nextPhase;
  let index = end;
  if (item.phase) {
    const touchesCard = i => round.queue[i - 1]?.id === item.id || round.queue[i]?.id === item.id;
    while (index > round.pos + 1 && round.queue[index - 1]?.phase === item.phase && touchesCard(index)) index--;
    if (touchesCard(index)) index = end;
  }
  round.queue.splice(index, 0, retry);
  round.total++;
}

export function removeUpcoming(round, item) {
  const key = unitKey(item);
  round.queue = round.queue.filter((q, i) => i <= round.pos || unitKey(q) !== key);
  round.total = round.queue.length;
}

export function skipCurrent(round, item, card, retired) {
  return !!(!card || retired || (round.doneOk && round.doneOk[unitKey(item)] && item.kind === 'practice'));
}

export function advanceCursor(round) { round.pos++; }

export function noteAnswer(round, entry) {
  if (round) round.currentAnswer = entry;
}

export function commitAnswer(round) {
  if (!round || !round.currentAnswer) return;
  round.log.push(round.currentAnswer);
  round.currentAnswer = null;
  round.qv = false;
}

export function liveAnswer(round) {
  return round && round.look == null && round.currentAnswer && round.currentAnswer.pos === round.pos ? round.currentAnswer : null;
}

export function canGoBack(round) {
  if (!round) return false;
  if (round.look == null) return !!((liveAnswer(round) && !round.qv && liveAnswer(round).q) || (round.log && round.log.length));
  return !!((!round.qv && round.log[round.look] && round.log[round.look].q) || round.look > 0);
}

// The first Back from an answer with a question snapshot opens that same question.
function backQuestion(round, entry, isLive) {
  round.qv = true;
  return { view: 'qview', entry, isLive, backArrow: { id: entry.item && entry.item.id, pos: entry.pos, view: 'question' } };
}

export function backStep(round) {
  if (!round) return null;
  if (round.look == null) {
    const live = liveAnswer(round);
    if (live && live.q && !round.qv) return backQuestion(round, live, true);
    if (!round.log || !round.log.length) return null;
    round.look = round.log.length - 1;
  } else {
    const cur = round.log[round.look];
    if (!round.qv && cur && cur.q) return backQuestion(round, cur, false);
    if (round.look > 0) round.look--; else return null;
  }
  round.qv = false;
  const entry = round.log[round.look];
  return { view: 'review', entry, backArrow: { id: entry && entry.item && entry.item.id, pos: entry && entry.pos } };
}

export function forwardStep(round) {
  if (!round) return null;
  if (round.qv) {
    round.qv = false;
    if (round.look == null) return { view: 'live' };
    return { view: 'review', entry: round.log[round.look] };
  }
  if (round.look == null) return null;
  if (round.look < round.log.length - 1) {
    round.look++;
    return { view: 'review', entry: round.log[round.look] };
  }
  round.look = null;
  return { view: 'live' };
}

export function progressIndex(round) {
  return (round.look != null && round.log[round.look]) ? round.log[round.look].pos : round.pos;
}

export function mixOf(queue, prog) {
  const mix = { Neu: 0, Festigen: 0, Sitzt: 0 };
  (queue || []).forEach(u => {
    if (u.kind === 'new' || u.kind === 'place') { mix.Neu++; return; }
    const p = prog(u.id, u.side);
    const n = STAGE_NAMES[p && p.s ? stageOf(p.s) : 1] || 'Neu';
    mix[n] = (mix[n] || 0) + 1;
  });
  return mix;
}

export function sessionTheme(type, queue, { byId, themeOfDay, themeLabel }) {
  if (type === 'konj') return 'Konjugation';
  if (type === 'place') return 'Einstufen';
  const th = themeOfDay();
  if (type === 'new' && th) return th.title;
  const cnt = {};
  (queue || []).forEach(u => {
    const lab = themeLabel(byId[u.id]) || 'Sonstiges';
    cnt[lab] = (cnt[lab] || 0) + 1;
  });
  const keys = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
  return keys[0] || (th ? th.title : '');
}

export function sessionModeLabel(type, item, round) {
  if (type === 'konj') return (item && item.kind === 'review') ? 'Wiederholen' : 'Neu';
  if (type === 'place' || (round && round.placement)) return 'Einstufen';
  if (type === 'review') return 'Wiederholen';
  return 'Neu';
}

export function sessionThemeTitle(round, item, { byId, themes, themeOfDay, modoInfo }) {
  if (!round) return '';
  if (round.type === 'konj') return round.modo && modoInfo(round.modo) ? modoInfo(round.modo).title : 'Konjugation';
  if (round.type === 'place' || round.placement) return 'Einstufen';
  const card = item && byId[item.id];
  const themesOf = (card && card.themes) || [];
  const byGroup = item && item.group && item.group[0] !== '~' ? themes.find(t => t.id === item.group) : null;
  if (byGroup) return byGroup.title;
  if (round.type === 'new') {
    const tod = themeOfDay();
    if (tod && themesOf.includes(tod.id)) return tod.title;
  }
  for (const id of themesOf) { const t = themes.find(x => x.id === id); if (t) return t.title; }
  if (round.type === 'new') { const tod = themeOfDay(); if (tod) return tod.title; return 'Neue Karten'; }
  return 'Wiederholung';
}
