import { t } from '../../i18n/index.mjs';
import { sentenceFor } from '../../learning/exercises/flip.mjs';
import { STAGE_NAMES, stageOf } from '../../learning/progress.mjs';
import { autoRead, bindCard, esHTML, explainHTML, fitKonjAnswer, topHTML, VERDICT_SLOT } from '../card-chrome.mjs';
import { esc, hl, plain } from '../html.mjs';

export function renderFlip(card, item, dir, stage, context) {
  const { $, advance, answerMs, dirLabel, logEvent, noteAnswer, prog, rate, requeue,
    saveState, themeLabel, typeLabel, unitKey } = context;
  const p = prog(card.id, item.side);
  const sent = sentenceFor(card, stage, p);
  const area = $('cardArea');
  const front = dir === 'es_de' ? esHTML(sent.es)
    : `<div class="sentence">${hl(sent.de)}</div>`;
  const showHint = (context.state.meta.flips || 0) < 5;
  area.innerHTML = `<div class="card flip">${topHTML(stage, false, card, context)}${VERDICT_SLOT}
    <div class="swipe-label yes">${esc(t('flip.swipeKnew'))}</div><div class="swipe-label no">${esc(t('flip.swipeAgain'))}</div>
    <div class="hero">${front}</div>
    <div class="answer" hidden></div>
    ${showHint ? `<div class="flip-hint">${esc(t('flip.hint'))}</div>` : ''}</div>
    <div class="actions"><button class="act-no">${esc(t('flip.again'))}</button><button class="act-yes">${esc(t('flip.knew'))}</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent, context);
  if (dir === 'es_de') autoRead(sent.es, context);
  let flipped = false;
  context.curReport = () => ({ card, item, sent, dir, stage, isNew: false, mode: 'flip', view: flipped ? 'answer' : 'question' });
  const flip = () => {
    if (flipped) return; flipped = true;
    context.state.meta.flips = (context.state.meta.flips || 0) + 1; saveState();
    const ans = root.querySelector('.answer');
    ans.innerHTML = (dir === 'es_de' ? `<div class="sentence tr">${hl(sent.de)}</div>` : esHTML(sent.es, 'sentence tr')) + explainHTML(card, sent);
    ans.hidden = false;
    fitKonjAnswer(root);
    bindCard(ans, card, sent, context);
    if (dir === 'de_es') autoRead(sent.es, context);
    const h = root.querySelector('.flip-hint'); if (h) h.remove();
  };
  let done = false;
  const decide = knew => {
    if (done) return; done = true;
    const st = context.session.stats;
    if (knew) { st.right++; context.session.doneOk[unitKey(item)] = 1; } else st.wrong++;
    if (item.kind === 'practice') { if (!knew) requeue(item, 0, 'practice'); }
    else { rate(card.id, item.side, knew, 'clueless'); if (!knew) requeue(item, 0, 'practice'); }
    noteAnswer({ item, pos: context.session.pos, dir, stage, isNew: false, sent, mode: 'flip',
      verdict: knew ? 'correct' : 'wrong', pick: knew ? 'Gewusst' : 'Nochmal', correctText: dir === 'es_de' ? plain(sent.de) : plain(sent.es),
      q: { knew } });
    logEvent('answer', {
      id: card.id, dir: dirLabel(item.side), cardType: typeLabel(card),
      stage: STAGE_NAMES[stageOf(stage)] || 'Sitzt',
      theme: themeLabel(card), kind: item.kind || '',
      chosen: knew ? 'Gewusst' : 'Nochmal', correct: 'Gewusst', ok: knew, near: false,
      ms: answerMs(), mode: 'flip'
    });
    root.style.transition = 'transform .25s ease-out, opacity .25s';
    root.style.transform = `translateX(${knew ? 120 : -120}%) rotate(${knew ? 12 : -12}deg)`;
    root.style.opacity = '0';
    const seq = context.renderSeq;
    const sid = context.session && context.session.sid;
    const pos = context.session && context.session.pos;
    setTimeout(() => {
      if (seq !== context.renderSeq || !context.session || context.session.sid !== sid || context.session.pos !== pos) return;
      advance();
    }, 230);
  };
  area.querySelector('.act-yes').onclick = () => decide(true);
  area.querySelector('.act-no').onclick = () => decide(false);
  attachSwipe(root, { onTap: flip, onLeft: () => decide(false), onRight: () => decide(true) });
}
export function attachSwipe(el, h) {
  let x0 = 0, y0 = 0, dx = 0, dy = 0, active = false, moved = false, id = null;
  const yes = el.querySelector('.swipe-label.yes'), no = el.querySelector('.swipe-label.no');
  el.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    active = true; moved = false; id = e.pointerId; x0 = e.clientX; y0 = e.clientY; dx = dy = 0;
    el.style.transition = 'none';
  });
  el.addEventListener('pointermove', e => {
    if (!active || e.pointerId !== id) return;
    dx = e.clientX - x0; dy = e.clientY - y0;
    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
      moved = true;
      try { el.setPointerCapture(id); } catch (_) {}
      el.style.transform = `translateX(${dx}px) rotate(${dx / 20}deg)`;
      yes.style.opacity = Math.max(0, Math.min(1, dx / 90));
      no.style.opacity = Math.max(0, Math.min(1, -dx / 90));
    }
  });
  const end = e => {
    if (!active || e.pointerId !== id) return;
    active = false;
    if (moved && Math.abs(dx) > 90) { dx > 0 ? h.onRight() : h.onLeft(); return; }
    el.style.transition = 'transform .2s'; el.style.transform = ''; yes.style.opacity = no.style.opacity = 0;
    if (!moved && Math.abs(dy) < 10 && e.type === 'pointerup') h.onTap();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.style.touchAction = 'pan-y';
}
