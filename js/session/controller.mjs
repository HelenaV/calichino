import { kindOf } from '../learning/card-kinds.mjs';
import { KONJ_PER_ROUND, shuffle } from '../learning/planner.mjs';
import { STAGE_NAMES, stageOf } from '../learning/progress.mjs';
import { cardSeconds } from '../learning/study-time.mjs';
import {
  advanceCursor, backStep, commitAnswer, createPlacementRound, createRound, forwardStep,
  noteAnswer as setCurrentAnswer, skipCurrent
} from './round.mjs';

const SIDE_DIR = { p: 'es_de', a: 'de_es' };

export function createSessionController({
  getSession, setSession, newSid, now, rng,
  newSessionUnits, reviewQueue, konjDue, konjNew, modoDue, modoNew, newUnits, dueUnits,
  introSeen, hasIntro, openIntro, getCard, prog, isRetired,
  mixOf, sessionTheme, dirLabel, typeLabel, themeLabel,
  logEvent, toast, show, markDay, recordStudyTime, saveState, bumpRender, updateProgress, isHidden = () => false,
  renderCard, renderPlacement, renderQView, renderReview, showLive, renderHome, renderDone, renderPlacementDone
}) {
  function begin(queue, type, extra) {
    // Freeze the queue before generating the ID and timestamp. Apply extras after publishing the round.
    const round = createRound({ type, queue });
    const frozen = round.queue;
    round.sid = newSid();
    round.t0 = now();
    setSession(round);
    if (extra) Object.assign(round, extra);
    logEvent('session_start', Object.assign({ mode: type, theme: sessionTheme(type, frozen), queue: frozen.length, mix: mixOf(frozen) }, round.modo ? { modo: round.modo } : {}));
    show('session'); next();
  }

  function startNew() {
    const { units } = newSessionUnits();
    if (!units.length) { toast('Heute keine neuen Karten mehr'); return; }
    begin(units.map(u => ({ id: u.id, side: u.side, kind: 'new' })), 'new');
  }

  function startReview() {
    const queue = reviewQueue();
    if (!queue.length) { toast('Heute nichts fällig'); return; }
    begin(queue, 'review');
  }

  function startKonj(tense) {
    const extra = { tense: tense || null };
    const due = konjDue(extra.tense);
    if (due.length) {
      const inf = u => getCard(u.id).verb ? getCard(u.id).verb.inf : '';
      const queue = shuffle(due, rng).sort((a, b) => inf(a).localeCompare(inf(b)));
      begin(queue.map(u => ({ id: u.id, side: 'a', kind: 'review' })), 'konj', extra);
      return;
    }
    const nu = konjNew(extra.tense).slice(0, KONJ_PER_ROUND);
    if (!nu.length) { toast('Alle Verbformen gelernt'); return; }
    begin(nu.map(u => ({ id: u.id, side: 'a', kind: 'new' })), 'konj', extra);
  }

  function startModo(m, skipIntro) {
    if (!skipIntro && !introSeen(m) && hasIntro(m)) { openIntro(m, true); return; }
    const due = modoDue(m), nu = modoNew(m).slice(0, KONJ_PER_ROUND);
    if (!due.length && !nu.length) { toast('Alles gelernt ✓'); return; }
    const queue = due.length ? due.map(u => ({ id: u.id, side: 'a', kind: 'review' })) : nu.map(u => ({ id: u.id, side: 'a', kind: 'new' }));
    begin(queue, 'konj', { modo: m });
  }

  function startPlacement() {
    // Placement asks the passive side only and leaves flagged units for learning.
    const units = newUnits().filter(u => u.side === 'p' && !prog(u.id, 'p')?.q).slice(0, 40);
    if (!units.length) { toast('Keine unbekannten Karten mehr zum Einstufen'); return; }
    setSession(createPlacementRound({ sid: newSid(), t0: now(), units }));
    logEvent('session_start', { mode: 'place', theme: 'Einstufen', queue: units.length, mix: { Neu: units.length, Festigen: 0, Sitzt: 0 } });
    show('session'); nextPlacement();
  }

  function next() {
    bumpRender();
    const round = getSession();
    if (round.pos >= round.queue.length) return finish();
    const item = round.queue[round.pos];
    const card = getCard(item.id);
    if (skipCurrent(round, item, card, card && isRetired(item.id, item.side))) {
      advanceCursor(round);
      return next();
    }
    updateProgress();
    const p = prog(card.id, item.side);
    const stage = item.kind === 'new' ? 1 : (p && p.s) || 1;
    const dir = SIDE_DIR[item.side];
    const kind = kindOf(card);
    round.shownAt = now();
    round.studyHiddenMs = 0;
    round.studyPausedAt = isHidden() ? round.shownAt : null;
    logEvent('card_shown', {
      id: card.id, dir: dirLabel(item.side), cardType: typeLabel(card),
      stage: item.kind === 'new' ? 'Neu' : (STAGE_NAMES[stageOf(stage)] || 'Neu'),
      theme: themeLabel(card), kind: item.kind || ''
    });
    return renderCard(card, item, dir, stage, kind, p);
  }

  function pauseStudyTimer() {
    const round = getSession();
    if (round?.shownAt != null && !round.placement && !round.currentAnswer && round.studyPausedAt == null) {
      round.studyPausedAt = now();
    }
  }

  function resumeStudyTimer() {
    const round = getSession();
    if (round?.studyPausedAt != null && !isHidden()) {
      round.studyHiddenMs += Math.max(0, now() - round.studyPausedAt);
      round.studyPausedAt = null;
    }
  }

  function noteAnswer(entry) {
    const round = getSession();
    if (!round || round.placement || round.currentAnswer || entry.pos !== round.pos) return;
    setCurrentAnswer(round, entry);
    const answeredAt = now();
    const elapsedMs = (round.studyPausedAt ?? answeredAt) - round.shownAt - round.studyHiddenMs;
    const seconds = cardSeconds(elapsedMs);
    if (seconds) {
      recordStudyTime(seconds, answeredAt);
      saveState();
    }
  }

  function advance() {
    const round = getSession();
    if (round.look != null) return forward();
    commitAnswer(round);
    advanceCursor(round);
    next();
  }

  function nextPlacement() {
    const round = getSession();
    if (round.pos >= round.queue.length) {
      const stats = round.stats;
      endSession('finished');
      renderPlacementDone(stats);
      setSession(null); show('done'); return;
    }
    updateProgress();
    renderPlacement();
  }

  function advancePlacement() {
    advanceCursor(getSession());
    nextPlacement();
  }

  function renderStep(step) {
    if (!step) return;
    if (step.backArrow) logEvent('back_arrow', step.backArrow);
    if (step.view === 'qview') return renderQView(step.entry, step.isLive);
    if (step.view === 'review') return renderReview(step.entry, false);
    return showLive();
  }

  function back() {
    bumpRender();
    return renderStep(backStep(getSession()));
  }

  function forward() {
    bumpRender();
    return renderStep(forwardStep(getSession()));
  }

  function endSession(reason) {
    bumpRender();
    try {
      const round = getSession();
      if (!round || round.loggedEnd) return;
      round.loggedEnd = true;
      const s = round.stats || {};
      logEvent('session_end', {
        mode: round.type, reason: reason || 'finished',
        done: round.pos || 0, total: round.total || 0,
        right: s.right || 0, wrong: s.wrong || 0, near: s.near || 0,
        durationMs: round.t0 ? now() - round.t0 : 0
      });
    } catch (e) {}
  }

  function finish() {
    const { stats, type } = getSession();
    endSession('finished');
    markDay('n'); saveState();
    // Every finished review earns the check, even if reviews are still due.
    if (type === 'review') { markDay('r'); saveState(); }
    const due = type === 'konj' ? undefined : dueUnits().length;
    renderDone(stats, type, due);
    setSession(null); show('done');
  }

  function quit() {
    endSession('quit');
    setSession(null);
    renderHome(); show('home');
  }

  return {
    begin, startNew, startReview, startKonj, startModo, startPlacement, next, advance, advancePlacement,
    noteAnswer, pauseStudyTimer, resumeStudyTimer, back, forward, quit
  };
}
