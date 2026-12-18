import { t } from '../../i18n/index.mjs';
import { autoRead, bindCard, esHTML, topHTML, VERDICT_SLOT } from '../card-chrome.mjs';
import { esc, hl } from '../html.mjs';
import { attachSwipe } from './flip.mjs';

export function renderPlacementDone(s, context) {
  const { $ } = context;
  $('doneEmoji').textContent = '⚡'; $('doneTitle').textContent = t('placement.done'); $('doneReview').hidden = true;
  $('doneAgain').hidden = $('doneThemeComplete').hidden = $('doneThemeBtn').hidden = true;
  $('doneBtn').className = 'btn-primary big';
  $('doneText').textContent = t('placement.score', { retired: s.retired, learn: s.learn });
}
export function renderPlacement(context) {
  const { $, advancePlacement, answerMs, ensure, logEvent, retire, saveState, themeLabel, typeLabel } = context;
  const { session } = context;
  const item = session.queue[session.pos], card = context.byId[item.id];
  context.curReport = () => ({ card, item, sent: card.anchor, dir: 'es_de', stage: null, isNew: true, mode: 'place' });
  session.shownAt = Date.now();
  logEvent('card_shown', { id: card.id, dir: 'ES→DE', cardType: typeLabel(card), stage: 'Neu', theme: themeLabel(card), kind: 'place' });
  const area = $('cardArea');
  area.innerHTML = `<div class="card place">${topHTML(null, undefined, card, context)}${VERDICT_SLOT}
    <div class="swipe-label yes">${esc(t('placement.swipeKnew'))}</div><div class="swipe-label no">${esc(t('placement.swipeLearn'))}</div>
    <div class="hero">${esHTML(card.anchor.es)}
    <div class="place-de">${hl(card.anchor.de)}</div></div>
    <div class="flip-hint">${esc(t('placement.hint'))}</div></div>
    <div class="actions place"><button class="act-no" data-p="learn">${esc(t('placement.learn'))}</button><button class="act-yes" data-p="retire">${esc(t('placement.knew'))}</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, card.anchor, context);
  autoRead(card.anchor.es, context);
  const decide = what => {
    logEvent('answer', {
      id: card.id, dir: 'ES→DE', cardType: typeLabel(card), stage: 'Neu', theme: themeLabel(card), kind: 'place',
      chosen: what === 'retire' ? 'Kenn ich' : 'Lernen',
      ok: null, near: false, ms: answerMs(), mode: 'place'
    });
    const s = context.session.stats;
    if (what === 'retire') { retire(card.id, 'p'); s.retired++; }
    else { ensure(card.id, 'p').q = 1; saveState(); s.learn++; }
    advancePlacement();
  };
  area.querySelectorAll('[data-p]').forEach(b => b.onclick = () => decide(b.dataset.p));
  attachSwipe(root, { onTap: () => {}, onLeft: () => decide('learn'), onRight: () => decide('retire') });
}
