import { t } from '../../i18n/index.mjs';
import { kindOf } from '../../learning/card-kinds.mjs';
import { acceptOf, isCorrectOption, mcOptions, mcVerdict } from '../../learning/exercises/mc.mjs';
import { STAGE_NAMES, stageOf } from '../../learning/progress.mjs';
import { armReveal, autoRead, bindCard, bindKnown, esHTML, explainHTML, fitKonjAnswer, knownRowHTML,
  takeTenseNote, topHTML, verdictHTML, VERDICT_SLOT } from '../card-chrome.mjs';
import { esc, gapped, hl } from '../html.mjs';

// --- multiple choice: sentence + 2×2 tiles; after answering only the relevant tile(s) stay ---
export function renderMC(card, item, dir, stage, sentOverride, context) {
  const sent = sentOverride || card.anchor;
  const { $, advance, answerMs, dirLabel, logEvent, noteAnswer, themeLabel, typeLabel } = context;
  const { opts, hasAccept } = mcOptions(card, dir, context.shuffle);
  const area = $('cardArea');
  if (area._tileTimer) { clearTimeout(area._tileTimer); area._tileTimer = null; }
  const isNew = item.kind === 'new';
  context.curReport = () => ({ card, item, sent, dir, stage, isNew, mode: 'mc' });
  // verb / tense / person are shown only after the answer (explainHTML), never as a hint
  const hero = dir === 'es_de'
    ? esHTML(sent.es)
    : `<div class="sentence">${hl(sent.de)}</div><div class="sentence sec">${gapped(sent.es)}</div>`;
  area.innerHTML = `<div class="card mc">${topHTML(stage, isNew, card, context)}${VERDICT_SLOT}<div class="hero">${hero}</div>
    <div class="answer" hidden></div>${isNew ? knownRowHTML() : ''}</div>
    <div class="opts">${opts.map((o, i) => `<button class="opt" data-i="${i}">${esc(o.t)}</button>`).join('')}</div>
    <div class="actions" hidden><button class="act-next">${esc(t('action.next'))}</button></div>`;
  const root = area.querySelector('.card');
  bindCard(root, card, sent, context);
  if (dir === 'es_de') autoRead(sent.es, context);
  if (isNew) bindKnown(root, card, item, context);
  let answered = false;
  area.querySelectorAll('.opt').forEach(btn => btn.onclick = () => {
    if (answered) return; answered = true;
    const o = opts[+btn.dataset.i];
    const kind = mcVerdict(card, dir, o);
    const correct = kind === 'correct';
    onMCResult(card, item, correct, kind, undefined, context);
    const showNote = takeTenseNote(card, context);   // v1.12.20: tense-wide notes only the first 2 times per tense
    noteAnswer({ item, pos: context.session.pos, dir, stage, isNew, sent, mode: 'mc', showNote,
      verdict: mcVerdict(card, dir, o),
      pick: o.t, correctText: card.mc[dir].correct, acceptText: acceptOf(card, dir),
      q: { opts: opts.map(x => ({ t: x.t, ok: isCorrectOption(x), main: x.k === 'correct' })), pick: +btn.dataset.i } });
    logEvent('answer', {
      id: card.id, dir: dirLabel(item.side), cardType: typeLabel(card),
      stage: isNew ? 'Neu' : (STAGE_NAMES[stageOf(stage)] || 'Neu'),
      theme: themeLabel(card), kind: item.kind || '',
      chosen: o.t, correct: card.mc[dir].correct, ok: correct, near: kind === 'near',
      accepted: acceptOf(card, dir).length ? o.k === 'alt' : undefined,
      ms: answerMs(), order: opts.map(x => x.t), mode: 'mc'
    });
    // 1) the verdict: big, above the sentence, in its reserved row
    root.querySelector('.verdict').innerHTML = verdictHTML(mcVerdict(card, dir, o));
    const kr = root.querySelector('.known-row'); if (kr) kr.remove();
    // 2) tiles: keep the right one (and her pick if it was wrong), the rest fade out
    const boxes = area.querySelectorAll('.opt');
    // every accepted option turns green; the ones she did not tap carry a small "auch richtig" label
    const mainI = opts.findIndex(x => x.k === 'correct');
    boxes.forEach((b, i) => {
      if (isCorrectOption(opts[i])) {
        b.classList.add('correct');
        if (b !== btn && (correct || i !== mainI) && hasAccept) b.classList.add('also');
      } else if (b === btn) b.classList.add('wrong'); else b.classList.add('gone');
    });
    // 3) below the sentence: translation + explanation fade in (the sentence itself never moves)
    if (dir === 'de_es') {
      const sec = root.querySelector('.sentence.sec');
      if (sec) { sec.outerHTML = esHTML(sent.es, 'sentence sec filled'); }
    }
    const ans = root.querySelector('.answer');
    ans.innerHTML = (dir === 'es_de' ? `<div class="sentence tr">${hl(sent.de)}</div>` : '') + explainHTML(card, sent, showNote);
    ans.hidden = false;
    fitKonjAnswer(root);
    bindCard(root, card, sent, context);
    if (dir === 'de_es') autoRead(sent.es, context);
    const seq = context.renderSeq;
    if (area._tileTimer) clearTimeout(area._tileTimer);
    area._tileTimer = setTimeout(() => {
      area._tileTimer = null;
      // A later card or a quit must not inherit this shrink; the nodes belong to the answered card.
      // v1.12.14: fit the Konjugation answer even if the session ended or the kept options were not rearranged
      if (seq === context.renderSeq) fitKonjAnswer(root);
      if (seq !== context.renderSeq || !context.session) return;
      const keep = [...boxes].filter(b => b.isConnected && !b.classList.contains('gone'));
      if (!keep.length) return;
      const optsEl = area.querySelector('.opts');
      if (!optsEl || !keep.every(b => optsEl.contains(b) || area.contains(b))) return;
      // her wrong pick first, then the right one, so the row reads "you said X · right is Y"
      keep.sort((x, y) => (x.classList.contains('wrong') ? -1 : 0) - (y.classList.contains('wrong') ? -1 : 0));
      optsEl.innerHTML = ''; keep.forEach(b => optsEl.appendChild(b));
      optsEl.classList.add('kept', keep.length === 1 ? 'one' : keep.length === 3 ? 'three' : 'two');
      fitKonjAnswer(root);   // v1.12.14: the kept options change the free height
      const act = area.querySelector('.actions');
      if (!act) return;
      act.hidden = false;
      const nxt = act.querySelector('.act-next');
      if (nxt) nxt.onclick = advance;
      if (seq === context.renderSeq) fitKonjAnswer(root);   // v1.12.14: after the Next button appears and takes its space
    }, 220);
  });
  if (dir === 'de_es') armReveal(area, card, item, context);
}
export function onMCResult(card, item, correct, kind, rateOpts, context) {
  const { introduce, prog, rate, requeue, saveState, unitKey } = context;
  const st = context.session.stats;
  if (correct) st.right++; else { st.wrong++; if (kind === 'near') st.near++; }
  if (rateOpts && rateOpts.why === 'almost') st.almost = (st.almost || 0) + 1;
  const err = kind === 'near' ? 'near' : 'clueless';
  if (correct) context.session.doneOk[unitKey(item)] = 1;
  if (item.kind === 'new') {
    introduce(card.id, item.side, kindOf(card) === 'konjugation' || kindOf(card) === 'signal');
    const p = prog(card.id, item.side);
    if (!correct) { p.l = (p.l || 0) + 1; if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
    if (!correct) requeue(item, 0, 'practice');
  } else if (item.kind === 'review') {
    rate(card.id, item.side, correct, err, rateOpts || null);
    if (!correct) requeue(item, 0, 'practice');
  } else {
    if (!correct) {
      const p = prog(card.id, item.side); if (p) { if (err === 'near') p.nm = (p.nm || 0) + 1; else p.cl = (p.cl || 0) + 1; saveState(); }
      requeue(item, 0, 'practice');
    }
  }
}
