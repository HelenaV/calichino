import { bindCard, esHTML, topHTML, VERDICT_SLOT } from '../card-chrome.mjs';
import { hl } from '../html.mjs';
import { attachSwipe } from './flip.mjs';

export function renderPlacementDone(s, context) {
  const { $ } = context;
  $('doneEmoji').textContent = '⚡'; $('doneTitle').textContent = 'Eingestuft'; $('doneReview').hidden = true;
  $('doneText').textContent = `${s.retired} aussortiert · ${s.learn} zum Lernen`;
}
export function renderPlacement(context) {
  const { $, advancePlacement, answerMs, ensure, logEvent, retire, saveState, themeLabel, typeLabel } = context;
  const { session } = context;
  const item = session.queue[session.pos], card = context.byId[item.id];
  context.curCard = card;
  context.curReport = () => ({ card, item, sent: card.anchor, dir: 'es_de', stage: null, isNew: true, mode: 'place' });
  session.shownAt = Date.now();
  logEvent('card_shown', { id: card.id, dir: 'ES→DE', cardType: typeLabel(card), stage: 'Neu', theme: themeLabel(card), kind: 'place' });
  const area = $('cardArea');
  area.innerHTML = `<div class="card place">${topHTML(null, undefined, context.curCard)}${VERDICT_SLOT}
    <div class="swipe-label yes">KENN ICH</div><div class="swipe-label no">LERNEN</div>
    <div class="hero">${esHTML(card.anchor.es, undefined, context.state.meta.spoke)}
    <div class="place-de">${hl(card.anchor.de)}</div></div>
    <div class="flip-hint">← lernen · kenn ich →</div></div>
    <div class="actions place"><button class="act-no" data-p="learn">Lernen</button><button class="act-yes" data-p="retire">Kenn ich</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, card.anchor, context);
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
