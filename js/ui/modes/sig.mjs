import { t } from '../../i18n/index.mjs';
import { sigJudge, sigQuestion } from '../../learning/exercises/sig.mjs';
import { STAGE_NAMES, stageOf } from '../../learning/progress.mjs';
import { autoRead, bindCard, esHTML, fitKonjAnswer, isSpeechSentence, topHTML, verdictHTML, VERDICT_SLOT } from '../card-chrome.mjs';
import { esc, plain } from '../html.mjs';
import { onMCResult } from './mc.mjs';

// --- Signalwörter Subjuntivo (v1.12.19): 4 sentences, tap every one that needs the Subjuntivo ---
export function sigGapHTML(x) { return esc(x.es).replace(/\[\[(.+?)\]\]/, `<span class="sig-gap">${esc(x.inf)}</span>`); }
function sigAnswerHTML(card, order, picked) {
  const items = card.sig.items;
  return `<div class="sig-res">` + order.map(i => {
    const x = items[i], right = !!x.subj === picked.has(i);
    return `<div class="sig-row ${right ? 'ok' : 'bad'}">${esHTML(x.es, 'sig-s')}` +
      `<div class="sig-why"><b>${esc(x.trigger)}</b> → <span class="${x.subj ? 'sj' : 'ind'}">${esc(t(x.subj ? 'mood.subjuntivo' : 'signal.noSubjunctive'))}</span> · ${esc(x.why)}</div></div>`;
  }).join('') + `</div>`;
}
export function renderSignal(card, item, stage, context) {
  const { $, advance, answerMs, logEvent, noteAnswer } = context;
  const isNew = item.kind === 'new', items = card.sig.items, area = $('cardArea');
  const { order, sent } = sigQuestion(items, context.shuffle);
  context.curReport = () => ({ card, item, sent, dir: 'de_es', stage, isNew, mode: 'sig' });
  area.innerHTML = `<div class="card sig">${topHTML(stage, isNew, card, context)}${VERDICT_SLOT}
    <div class="hero"><div class="sig-q">${esc(t('signal.question'))}</div><div class="syn-hint">${esc(t('signal.hint'))}</div></div>
    <div class="sig-opts">${order.map(i => `<button class="sig-item" data-i="${i}" aria-pressed="false">${sigGapHTML(items[i])}</button>`).join('')}</div>
    <div class="answer" hidden></div></div>
    <div class="actions"><button class="act-check" disabled>${esc(t('action.check'))}</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent, context);
  const picked = new Set();
  const check = area.querySelector('.act-check'), grid = area.querySelector('.sig-opts');
  let done = false, toggles = 0;
  grid.onclick = ev => {
    const b = ev.target.closest('.sig-item'); if (done || !b) return;
    const i = +b.dataset.i; toggles++;
    if (picked.has(i)) picked.delete(i); else picked.add(i);
    b.classList.toggle('on', picked.has(i)); b.setAttribute('aria-pressed', picked.has(i) ? 'true' : 'false');
    check.disabled = !picked.size;
  };
  check.onclick = () => {
    if (done) return; done = true;
    const J = sigJudge(items, picked);
    const correct = J.kind === 'correct', almost = J.kind === 'almost', ok = correct || almost;
    onMCResult(card, item, ok, ok ? 'correct' : 'wrong', almost ? { factor: 0.5, why: 'almost' } : null, context);
    const verdict = correct ? 'correct' : almost ? 'almost' : 'wrong';
    const html = sigAnswerHTML(card, order, picked);
    const pickTxt = order.filter(i => picked.has(i)).map(i => plain(items[i].es)).join(' | ');
    const rightTxt = items.filter(x => x.subj).map(x => plain(x.es)).join(' | ');
    noteAnswer({ item, pos: context.session.pos, dir: 'de_es', stage, isNew, sent, mode: 'sig', verdict, pick: pickTxt, correctText: rightTxt, sigHTML: html,
      q: { order: order.slice(), picked: [...picked] } });
    logEvent('answer', {
      id: card.id, dir: 'DE→ES', cardType: 'Signalwörter',
      stage: isNew ? 'Neu' : (STAGE_NAMES[stageOf(stage)] || 'Neu'),
      theme: 'Signalwörter Subjuntivo', kind: item.kind || '',
      chosen: pickTxt, correct: rightTxt, ok, near: almost, verdict,
      wrongItems: J.wrong.length, ms: answerMs(), order: order.map(i => items[i].trigger), mode: 'sig', toggles
    });
    root.querySelector('.verdict').innerHTML = verdictHTML(verdict);
    grid.remove();
    root.querySelector('.hero').classList.add('small');
    const ans = root.querySelector('.answer');
    ans.innerHTML = html; ans.hidden = false;
    bindCard(ans, card, sent, context);
    autoRead(order.filter(i => items[i].subj).map(i => items[i].es).filter(isSpeechSentence).join(' '), context);
    check.textContent = t('action.next'); check.className = 'act-next'; check.disabled = false;
    check.onclick = advance;
    fitKonjAnswer(root);
  };
}
