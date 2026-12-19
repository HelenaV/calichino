import { t } from '../../i18n/index.mjs';
import { synJudge, synKey, synTiles } from '../../learning/exercises/syn.mjs';
import { STAGE_NAMES, stageOf } from '../../learning/progress.mjs';
import { autoRead, bindCard, esHTML, fitKonjAnswer, isSpeechSentence, topHTML, verdictHTML, VERDICT_SLOT } from '../card-chrome.mjs';
import { esc, hl } from '../html.mjs';
import { onMCResult } from './mc.mjs';

// --- Synonyme finden (v1.12.16): a German expression on top, 4-6 Spanish tiles, 1-3 fit ---
export function synAnswerHTML(card, J, pickedKeys) {
  const y = card.syn, pk = new Set(pickedKeys.map(synKey));
  const hint = J.kind === 'almost' ? `<div class="near-hint">${esc(t(J.missed.length ? 'syn.oneMissing' : 'syn.oneExtra'))}</div>` : '';
  const rows = y.fit.map(f => `<div class="syn-row ${pk.has(synKey(f.t)) ? 'ok' : 'miss'}">${isSpeechSentence(f.t)
    ? esHTML(f.t, 'syn-s') : `<b>${esc(f.t)}</b>`}<span>${esc(f.tag)}</span></div>`).join('') +
    y.wrong.filter(w => pk.has(synKey(w))).map(w => `<div class="syn-row bad"><s>${esc(w)}</s><span>${esc(t('syn.doesNotFit'))}</span></div>`).join('');
  return hint + `<div class="syn-res">${rows}</div>`;
}
export function renderSyn(card, item, stage, context) {
  const { $, advance, answerMs, logEvent, noteAnswer, themeLabel } = context;
  const sent = card.anchor, isNew = item.kind === 'new';
  context.curReport = () => ({ card, item, sent, dir: 'de_es', stage, isNew, mode: 'syn' });
  const tiles = synTiles(card, context.shuffle), area = $('cardArea');
  area.innerHTML = `<div class="card syn">${topHTML(stage, isNew, card, context)}${VERDICT_SLOT}
    <div class="hero"><div class="sentence">${hl('[[' + card.syn.prompt + ']]')}</div><div class="syn-hint">${esc(t('syn.hint'))}</div></div>
    <div class="answer" hidden></div></div>
    <div class="opts syn-opts">${tiles.map((x, i) => `<button class="opt syn-tile" data-i="${i}" aria-pressed="false">${esc(x.t.toLowerCase())}</button>`).join('')}</div>
    <div class="actions"><button class="act-check" disabled>${esc(t('action.check'))}</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent, context);
  const picked = new Set();
  const check = area.querySelector('.act-check'), grid = area.querySelector('.syn-opts');
  let done = false, toggles = 0;
  grid.onclick = ev => {
    const b = ev.target.closest('.syn-tile'); if (done || !b) return;
    const i = +b.dataset.i; toggles++;
    if (picked.has(i)) picked.delete(i); else picked.add(i);
    b.classList.toggle('on', picked.has(i)); b.setAttribute('aria-pressed', picked.has(i) ? 'true' : 'false');
    check.disabled = !picked.size;
  };
  check.onclick = () => {
    if (done) return; done = true;
    const pickedKeys = [...picked].map(i => tiles[i].k);
    const J = synJudge(pickedKeys, card.syn.fit.map(f => f.t));
    const correct = J.kind === 'correct', almost = J.kind === 'almost', ok = correct || almost;
    onMCResult(card, item, ok, ok ? 'correct' : 'wrong', almost ? { factor: 0.5, why: 'almost' } : null, context);
    const verdict = correct ? 'correct' : almost ? 'almost' : 'wrong';
    const html = synAnswerHTML(card, J, pickedKeys);
    noteAnswer({ item, pos: context.session.pos, dir: 'de_es', stage, isNew, sent, mode: 'syn', verdict,
      pick: pickedKeys.join(' | '), correctText: card.syn.fit.map(f => f.t).join(' | '), synHTML: html,
      q: { tiles: tiles.map(x => ({ t: x.t, fit: !!x.fit })), picked: [...picked] } });
    logEvent('answer', {
      id: card.id, dir: 'DE→ES', cardType: 'Synonyme',
      stage: isNew ? 'Neu' : (STAGE_NAMES[stageOf(stage)] || 'Neu'),
      theme: themeLabel(card), kind: item.kind || '',
      chosen: pickedKeys.join(' | '), correct: card.syn.fit.map(f => f.t).join(' | '), ok, near: almost, verdict,
      missed: J.missed.length, extra: J.extra.length, tiles: tiles.length,
      ms: answerMs(), order: tiles.map(x => x.t), mode: 'syn', toggles
    });
    root.querySelector('.verdict').innerHTML = verdictHTML(verdict);
    grid.remove();
    const ans = root.querySelector('.answer');
    ans.innerHTML = html; ans.hidden = false;
    bindCard(ans, card, sent, context);
    autoRead(card.syn.fit.map(f => f.t).filter(isSpeechSentence).join(' '), context);
    check.textContent = t('action.next'); check.className = 'act-next'; check.disabled = false;
    check.onclick = advance;
    fitKonjAnswer(root);
  };
}
