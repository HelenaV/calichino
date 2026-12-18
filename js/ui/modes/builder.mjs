import { t } from '../../i18n/index.mjs';
import { builderJudge, builderSentence, builderTiles, plainSentence, withTarget } from '../../learning/exercises/builder.mjs';
import { STAGE_NAMES, stageOf } from '../../learning/progress.mjs';
import { armReveal, bindCard, esHTML, fitKonjAnswer, sibHTML, topHTML, verdictHTML, VERDICT_SLOT } from '../card-chrome.mjs';
import { esc, hl } from '../html.mjs';

export function builtLineHTML(tokens, J) {
  const marks = J && J.marks || [], gap = J && J.gap != null ? J.gap : -1;
  let h = '';
  const gapEl = `<span class="tile gap" aria-label="${esc(t('builder.gapAria'))}"></span>`;
  tokens.forEach((t, i) => { if (i === gap) h += gapEl; h += `<span class="tile in${marks.includes(i) ? ' off' : ''}">${esc(t)}</span>`; });
  if (gap === tokens.length) h += gapEl;
  return h;
}
const NEAR_HINT = { swap: 'builder.swap', wrong: 'builder.wrong', extra: 'builder.extra', missing: 'builder.missing' };

function builderAlsoHTML(sent, J) {
  return J && J.via ? `<div class="also-ok">${t('builder.alsoCorrect', { answer: `<b>${esc(plainSentence(withTarget(sent, J.via)))}</b>` })}</div>` : '';
}
export function builderAnswerHTML(card, sent, J, spoke) {
  const hint = J && J.kind === 'almost' ? `<div class="near-hint">${NEAR_HINT[J.spot] ? esc(t(NEAR_HINT[J.spot])) : ''}</div>` : '';
  return hint + esHTML(sent.es, 'tr', spoke) + builderAlsoHTML(sent, J) +
    (card ? `<div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>` + sibHTML(card) : '');
}
export function renderBuilder(card, item, stage, context) {
  const { $, advance, answerMs, logEvent, noteAnswer, prog, rate, requeue, themeLabel, unitKey } = context;
  context.curCard = card;
  const p = prog(card.id, item.side);
  const sent = builderSentence(card, p, stage);
  context.curReport = () => ({ card, item, sent, dir: 'de_es', stage, isNew: false, mode: 'builder' });
  const { tiles, parts } = builderTiles(card, sent, context.shuffle);
  const area = $('cardArea');
  const fixed = (s, cls) => s && s.trim() ? `<span class="bfixed ${cls}">${esc(s.trim())}</span>` : '';
  const br = (s, cls) => s ? `<span class="bbracket ${cls}">${esc(s)}</span>` : '';
  area.innerHTML = `<div class="card build">${topHTML(stage, false, context.curCard)}${VERDICT_SLOT}
    <div class="hero"><div class="sentence de">${hl(sent.de)}</div></div>
    <div class="build-line" aria-label="${esc(t('builder.yourSentence'))}">${fixed(parts.pre, 'pre')}${br(parts.open, 'open')}<span class="bslot"></span>${br(parts.close, 'close')}${fixed(parts.post, 'post')}</div>
    <div class="answer" hidden></div>${(context.state.meta.builds || 0) < 3 ? `<div class="flip-hint">${esc(t('builder.hint'))}</div>` : ''}</div>
    <div class="bank">${tiles.map((x, i) => `<button class="tile" data-i="${i}">${esc(x.t)}</button>`).join('')}</div>
    <div class="actions"><button class="act-check" disabled>${esc(t('action.check'))}</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent, context);
  armReveal(area, card, item, context);
  const line = root.querySelector('.build-line'), slot = line.querySelector('.bslot'), bank = area.querySelector('.bank');
  const check = area.querySelector('.act-check');
  const picked = [];   // tile indices in order
  const paint = () => {
    slot.innerHTML = picked.map(i => `<button class="tile in" data-j="${i}">${esc(tiles[i].t)}</button>`).join('');
    bank.querySelectorAll('.tile').forEach(b => b.classList.toggle('used', picked.includes(+b.dataset.i)));
    check.disabled = !picked.length;
  };
  let done = false, adds = 0, removes = 0;
  bank.onclick = ev => { const b = ev.target.closest('.tile'); if (done || !b || b.classList.contains('used')) return; picked.push(+b.dataset.i); adds++; paint(); };
  slot.onclick = ev => { const b = ev.target.closest('.tile'); if (done || !b) return; picked.splice(picked.indexOf(+b.dataset.j), 1); removes++; paint(); };
  check.onclick = () => {
    if (done) return; done = true;
    context.state.meta.builds = (context.state.meta.builds || 0) + 1;
    const h = root.querySelector('.flip-hint'); if (h) h.remove();
    const builtTokens = picked.map(i => tiles[i].t);
    const built = builtTokens.join(' ');
    const J = builderJudge(builtTokens, sent);
    const correct = J.kind === 'correct', almost = J.kind === 'almost', ok = correct || almost;
    const st = context.session.stats;
    if (ok) { st.right++; if (almost) st.almost = (st.almost || 0) + 1; context.session.doneOk[unitKey(item)] = 1; } else st.wrong++;
    // "Fast richtig!" passes (step up, streak, round) but comes back sooner: half the interval of a clean answer
    if (item.kind === 'review') { rate(card.id, item.side, ok, 'clueless', almost ? { factor: 0.5, why: 'almost' } : null); if (!ok) requeue(item, 0, 'practice'); }
    else if (!ok) requeue(item, 0, 'practice');
    const verdict = correct ? 'correct' : almost ? 'almost' : 'wrong';
    noteAnswer({ item, pos: context.session.pos, dir: 'de_es', stage, isNew: false, sent, mode: 'builder',
      verdict, pick: built, correctText: parts.words.join(' '), builtTokens, judge: J,
      q: { tiles: tiles.map(x => x.t), picked: picked.slice() } });
    logEvent('answer', {
      id: card.id, dir: 'DE→ES', cardType: 'Wendung',
      stage: STAGE_NAMES[stageOf(stage)] || 'Festigen',
      theme: themeLabel(card), kind: item.kind || '',
      chosen: built, correct: parts.words.join(' '), ok, near: almost, verdict,
      variant: J.via || '', tiles: parts.words.length,
      ms: answerMs(), mode: 'builder', attempts: 1, adds, removes
    });
    root.querySelector('.verdict').innerHTML = verdictHTML(verdict);
    line.classList.add(correct ? 'good' : almost ? 'almost' : 'bad');
    if (almost) slot.innerHTML = builtLineHTML(builtTokens, J);
    bank.remove();
    const ans = root.querySelector('.answer');
    ans.innerHTML = builderAnswerHTML(card, sent, J, context.state.meta.spoke);
    ans.hidden = false;
    fitKonjAnswer(root);
    bindCard(root, card, sent, context);
    check.textContent = t('action.next'); check.className = 'act-next'; check.disabled = false;
    check.onclick = advance;
  };
}
