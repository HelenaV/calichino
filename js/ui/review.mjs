import { t } from '../i18n/index.mjs';
import { builderParts, foldKey, tileKey, withTarget } from '../learning/exercises/builder.mjs';
import { bindCard, esHTML, explainHTML, fitKonjAnswer, topHTML, verdictHTML, VERDICT_SLOT } from './card-chrome.mjs';
import { esc, gapped, hl } from './html.mjs';
import { builderAnswerHTML, builtLineHTML } from './modes/builder.mjs';
import { sigGapHTML } from './modes/sig.mjs';
import { updateBackBtn, updateProgress } from './session-view.mjs';

export function renderReview(entry, isLive, context) {
  const { $, advance, goForward } = context;
  const card = context.byId[entry.item.id];
  context.curCard = card;
  context.curReport = () => ({ ...entry, card, view: 'answer' });
  const sent = entry.sent, dir = entry.dir, stage = entry.stage, isNew = entry.isNew;
  const area = $('cardArea');
  const isSyn = entry.mode === 'syn', isSig = entry.mode === 'sig';
  const hero = entry.mode === 'builder' ? `<div class="sentence de">${hl(sent.de)}</div>` : isSig ? `<div class="sig-q">${esc(t('signal.question'))}</div>` : isSyn ? `<div class="sentence">${hl('[[' + card.syn.prompt + ']]')}</div>` : dir === 'es_de'
    ? esHTML(sent.es, undefined, context.state.meta.spoke)
    : `<div class="sentence">${hl(sent.de)}</div>` + esHTML(sent.es, 'sec filled', context.state.meta.spoke);
  let mid = '';
  if (entry.mode === 'builder') {
    mid = entry.verdict === 'almost' && entry.builtTokens
      ? `<div class="build-line almost">${builtLineHTML(entry.builtTokens, entry.judge)}</div>`
      : `<div class="build-line ${entry.verdict === 'correct' ? 'good' : 'bad'}">${esc(entry.pick || '')}</div>`;
  }
  let optsHtml = '';
  if (entry.mode !== 'flip' && !isSig) {
    const keep = [];
    if (entry.mode !== 'builder' && entry.verdict !== 'correct' && entry.pick && entry.pick !== entry.correctText) {
      keep.push(`<button class="opt wrong" disabled>${esc(entry.pick)}</button>`);
    }
    const acc = entry.acceptText || [];
    const okTexts = entry.correctText ? [entry.correctText].concat(acc) : [];
    if (entry.mode !== 'builder') okTexts.forEach(tx => {
      const also = acc.length && tx !== entry.pick && (entry.verdict === 'correct' || tx !== entry.correctText);
      keep.push(`<button class="opt correct${also ? ' also' : ''}" disabled>${esc(tx)}</button>`);
    });
    if (keep.length) optsHtml = `<div class="opts kept ${keep.length === 1 ? 'one' : keep.length === 3 ? 'three' : 'two'}">${keep.join('')}</div>`;
  }
  const ansInner = isSig ? entry.sigHTML : isSyn ? entry.synHTML : (dir === 'es_de' ? `<div class="sentence tr">${hl(sent.de)}</div>` : '') +
    (entry.mode === 'builder' ? builderAnswerHTML(null, sent, entry.judge, context.state.meta.spoke) : '') +
    explainHTML(card, sent, entry.showNote);
  area.innerHTML = `<div class="card ${entry.mode === 'builder' ? 'build' : isSig ? 'sig' : isSyn ? 'syn' : 'mc'} review">${topHTML(stage, isNew, context.curCard)}${VERDICT_SLOT}
    <div class="hero${isSig ? ' small' : ''}">${hero}</div>${mid}
    <div class="answer">${ansInner}</div></div>
    ${optsHtml}
    <div class="actions"><button class="act-next">${esc(t('action.next'))}</button></div>`;
  const root = area.querySelector('.card');
  const verd = root.querySelector('.verdict');
  if (verd) verd.innerHTML = verdictHTML(entry.verdict === 'correct' ? 'correct' : entry.verdict);
  bindCard(root, card, sent, context);
  fitKonjAnswer(root);
  area.querySelector('.act-next').onclick = isLive ? advance : goForward;
  updateProgress(context);
  updateBackBtn(context);
}
// v1.12.20: read-only question view of an answered card: the original options in their original order, her pick and the right
// answer marked. It never grades, never logs an answer and never touches the spaced-repetition state.
export function renderQView(entry, isLive, context) {
  const { $, goForward } = context;
  const card = context.byId[entry.item.id];
  context.curCard = card;
  context.curReport = () => ({ ...entry, card, view: 'question' });
  const sent = entry.sent, dir = entry.dir, stage = entry.stage, isNew = entry.isNew, q = entry.q;
  const area = $('cardArea');
  const note = `<div class="qv-note">${esc(t('review.preview'))}</div>`;
  let cls = 'mc', hero = '', body = '', below = '', explanation = '';
  if (entry.mode === 'mc') {
    hero = dir === 'es_de' ? esHTML(sent.es, undefined, context.state.meta.spoke) : `<div class="sentence">${hl(sent.de)}</div><div class="sentence sec">${gapped(sent.es)}</div>`;
    const acc = (entry.acceptText || []).length;
    below = `<div class="opts qv-opts">${q.opts.map((o, i) => {
      const c = ['opt'];
      if (o.ok) { c.push('correct'); if (i !== q.pick && acc && (entry.verdict === 'correct' || !o.main)) c.push('also'); }
      else if (i === q.pick) c.push('wrong');
      if (i === q.pick) c.push('picked');
      return `<button class="${c.join(' ')}" disabled>${esc(o.t)}</button>`;
    }).join('')}</div>`;
    explanation = explainHTML(card, sent, entry.showNote);
  } else if (entry.mode === 'builder') {
    cls = 'build';
    const parts = builderParts(sent);
    const fixed = (t, k) => t && t.trim() ? `<span class="bfixed ${k}">${esc(t.trim())}</span>` : '';
    const br = (t, k) => t ? `<span class="bbracket ${k}">${esc(t)}</span>` : '';
    hero = `<div class="sentence de">${hl(sent.de)}</div>`;
    body = `<div class="build-line" aria-label="${esc(t('builder.yourSentence'))}">${fixed(parts.pre, 'pre')}${br(parts.open, 'open')}<span class="bslot"></span>${br(parts.close, 'close')}${fixed(parts.post, 'post')}</div>`;
    // Reuse the solution chosen when the answer was graded.
    const target = (entry.judge?.via ? builderParts(withTarget(sent, entry.judge.via)).words : parts.words).map(foldKey);
    const keys = q.tiles.map(t => foldKey(tileKey(t)));
    const picked = new Map(q.picked.map((i, pos) => [i, pos]));
    const missing = target.filter((key, pos) => key !== keys[q.picked[pos]]);
    below = `<div class="bank qv-bank">${q.tiles.map((t, i) => {
      const classes = ['tile'];
      if (picked.has(i)) classes.push('picked', keys[i] === target[picked.get(i)] ? 'correct' : 'wrong');
      else {
        const pos = missing.indexOf(keys[i]);
        if (pos !== -1) { classes.push('correct', 'also'); missing.splice(pos, 1); }
      }
      return `<button class="${classes.join(' ')}" disabled>${esc(t)}</button>`;
    }).join('')}</div>`;
    explanation = builderAnswerHTML(null, sent, entry.judge, context.state.meta.spoke) + explainHTML(card, sent, entry.showNote);
  } else if (entry.mode === 'sig') {
    cls = 'sig';
    const items = card.sig.items, pk = new Set(q.picked);
    hero = `<div class="sig-q">${esc(t('signal.question'))}</div><div class="syn-hint">${esc(t('signal.hint'))}</div>`;
    body = `<div class="sig-opts qv-sig">${q.order.map(i => `<button class="sig-item${pk.has(i) ? ' on' : ''}${!!items[i].subj !== pk.has(i) ? ' qv-bad' : pk.has(i) ? ' qv-ok' : ''}" disabled>${sigGapHTML(items[i])}</button>`).join('')}</div>`;
  } else if (entry.mode === 'syn') {
    cls = 'syn';
    const pk = new Set(q.picked);
    hero = `<div class="sentence">${hl('[[' + card.syn.prompt + ']]')}</div><div class="syn-hint">${esc(t('syn.hint'))}</div>`;
    below = `<div class="opts syn-opts qv-opts">${q.tiles.map((x, i) => `<button class="opt syn-tile${pk.has(i) ? ' on' : ''}${x.fit ? ' correct' : pk.has(i) ? ' wrong' : ''}" disabled>${esc(x.t.toLowerCase())}</button>`).join('')}</div>`;
  } else {   // flip card: the front side and her rating
    cls = 'flip';
    hero = dir === 'es_de' ? esHTML(sent.es, undefined, context.state.meta.spoke) : `<div class="sentence">${hl(sent.de)}</div>`;
    body = `<div class="qv-flip ${q.knew ? 'ok' : 'bad'}">${esc(t('review.yourAnswer', { answer: t(q.knew ? 'flip.knew' : 'flip.again') }))}</div>`;
  }
  area.innerHTML = `<div class="card ${cls} review qview">${topHTML(stage, isNew, context.curCard)}<div class="hero${entry.mode === 'sig' ? ' small' : ''}">${hero}</div>${body}${note}</div>${below}
    ${explanation ? `<div class="answer qv-explain">${explanation}</div>` : ''}
    <div class="actions"><button class="act-next">${esc(t('action.next'))}</button></div>`;
  bindCard(area, card, sent, context);
  area.querySelector('.act-next').onclick = goForward;
  updateProgress(context);
  updateBackBtn(context);
}
