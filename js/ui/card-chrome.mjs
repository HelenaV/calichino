import { t } from '../i18n/index.mjs';
import { cleanSpeechText, speakSpanish } from '../audio/speech.mjs';
import { marked, norm } from '../learning/exercises/text.mjs';
import { stageOf } from '../learning/progress.mjs';
import { removeUpcoming } from '../session/round.mjs';
import { esc, hl, plain } from './html.mjs';

// ---------- card chrome: stage pips + two quiet icons ----------
const ICON_STAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
const ICON_STAR_ON = ICON_STAR.replace('fill="none"', 'fill="currentColor"');
const ICON_REPORT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 5.5h16v10H9l-4 3.5v-3.5H4z"/><path d="M10 9.2a2 2 0 113 1.7c-.6.4-1 .8-1 1.5" stroke-linecap="round"/><circle cx="12" cy="13.6" r=".4" fill="currentColor"/></svg>';
// three pips = three visible stages; the label names the stage (Neu · Festigen · Sitzt)
function pipsHTML(step, isNew) {
  const st = isNew ? 0 : stageOf(step);
  const label = esc(t('stage.' + (isNew ? 1 : st)));
  let h = `<div class="pips" role="img" aria-label="${label}">`;
  for (let i = 1; i <= 3; i++) h += `<i class="${i <= st ? 'on' : ''}"></i>`;
  return h + '</div>';
}

export function topHTML(stage, isNew, card, context) {
  let label = '';
  if (isNew && stage != null) {
    const active = context.session?.activeThemeId;
    const id = card.themes?.includes(active) ? active : card.themes?.[0];
    const emoji = context.themes.find(theme => theme.id === id)?.emoji;
    label = `<span class="stg">${esc(t('stage.1'))}</span>` +
      (emoji ? `<span class="card-theme" aria-hidden="true">${esc(emoji)}</span>` : '');
  }
  const cal = (card.caliche ? `<span class="cal" title="${esc(t('card.calicheHint'))}" aria-label="${esc(t('card.caliche'))}">🫓</span>` : '') +
    (card.kind === 'synonym' ? `<span class="cal synic" title="${esc(t('card.synonymHint'))}" aria-label="${esc(t('deck.synonym'))}">≈</span>` : '');
  return `<div class="card-top"><div class="tl">${stage == null ? '' : pipsHTML(stage, isNew)}${label}${cal}</div><div class="icons">` +
    `<button class="ic" data-mark aria-label="${esc(t('card.mark'))}">${ICON_STAR}</button>` +
    `<button class="ic" data-report aria-label="${esc(t('report.title'))}" title="${esc(t('report.title'))}">${ICON_REPORT}</button></div></div>`;
}
const ICON_SPEAK = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h4l5-4v14l-5-4H3zM15.5 9a4 4 0 0 1 0 6m3-8.5a7.5 7.5 0 0 1 0 11"/></svg>';

export function esHTML(sentEs, cls = 'sentence') {
  return `<div class="${cls} speak" data-speak="${esc(sentEs)}"><button type="button" class="speak-btn" aria-label="${esc(t('speech.replay'))}">${ICON_SPEAK}</button>${hl(sentEs)}</div>`;
}

export function autoRead(text, context) {
  if (context.state.settings?.tts !== false) speakSpanish(text, { slow: context.state.settings?.slow });
}

export function isSpeechSentence(text) {
  return /[.!?][»”"')]*$/.test(cleanSpeechText(text));
}
export function bindCard(root, card, sent, context) {
  root.querySelectorAll('[data-speak]').forEach(el => el.onclick = ev => {
    ev.stopPropagation();
    context.speak(el.dataset.speak, false);
    context.state.meta.spoke = (context.state.meta.spoke || 0) + 1; context.saveState();
  });
  const report = root.querySelector('[data-report]');
  if (report) report.onclick = ev => { ev.stopPropagation(); context.openReportSheet(); };
  bindMark(root, card, sent, context);
}

function verbHint(card) {
  if (!card.verb) return '';
  const v = card.verb;
  return `<div class="hint">${esc(v.inf)} · ${esc(v.tense)} · ${esc(v.person)}</div>`;
}
// on ES→DE verb cards: show only the person, because yo / él / usted often share one form
function personHint(card) {
  if (!card.verb || !card.verb.person || card.verb.person.includes('unpersönlich')) return '';
  return `<div class="hint">${esc(card.verb.person)}</div>`;
}

const FORM_NAME = {
  Subjuntivo: 'mood.subjuntivo', Imperativo: 'mood.imperativo',
  'Imperativo negativo': 'card.negativeImperative', Condicional: 'mood.condicional'
};
// v1.12.16: one short line naming the most common sibling expression (tools/src/synonyme.txt)
export function sibHTML(card) {
  const sb = card && card.sib;
  return sb ? `<div class="sib">≈ <b>${esc(sb.form)}</b> · ${esc(sb.tag)}</div>` : '';
}
// v1.12.20: slim Konjugation answer page – "<infinitive> · <tense>" and the five forms like a poem (no pronouns, no caption, no gloss).
// Notes that repeat on several cards of one tense (e.g. "Fürs Zukünftige sagt man im Alltag oft das Präsens …") show only the first 2 times
// she meets that tense (counted in localStorage per tense); a note that belongs to one card only is always shown.
const TENSE_NOTE_KEY = 'calichino.tenseNotes', TENSE_NOTE_MAX = 2;
let tenseNoteCards, tenseNoteCache;
function isTenseNote(card, cards) {
  if (!card.verb || !card.note) return false;
  if (tenseNoteCards !== cards) {
    tenseNoteCards = cards;
    tenseNoteCache = {};
    cards.forEach(c => {
      if (c.verb && c.note) {
        const key = c.verb.tense + '|' + c.note;
        tenseNoteCache[key] = (tenseNoteCache[key] || 0) + 1;
      }
    });
  }
  return tenseNoteCache[card.verb.tense + '|' + card.note] > 1;
}
function tenseNoteCounts() { try { return JSON.parse(localStorage.getItem(TENSE_NOTE_KEY)) || {}; } catch (e) { return {}; } }
// called once when an answer page is shown for the first time; returns whether the (tense-wide) note is shown this time
export function takeTenseNote(card, context) {
  if (!isTenseNote(card, context.cards)) return true;
  const m = tenseNoteCounts(), n = m[card.verb.tense] || 0;
  m[card.verb.tense] = n + 1;
  try { localStorage.setItem(TENSE_NOTE_KEY, JSON.stringify(m)); } catch (e) {}
  return n < TENSE_NOTE_MAX;
}
function formsHTML(verb) {
  const tb = verb.table;
  return `<div class="forms" aria-label="${esc(t('card.forms', { verb: verb.inf, tense: verb.tense }))}">` +
    tb.rows.map((r, i) => `<span class="f${i === tb.hi ? ' hi' : ''}">${esc(r[1])}</span>`).join('<span class="fc">, </span>') + `</div>`;
}
export function explainHTML(card, sent, showNote) {
  if (card.verb && card.verb.table) {
    let h = `<div class="verbtag">${esc(card.verb.inf)} · ${esc(card.verb.tense.toLowerCase())}</div>` + formsHTML(card.verb);
    // Im Wechsel: name the form and the signal in this sentence that points to it
    if (sent && sent.sig) h += `<div class="signal"><span class="sg-l">${esc(t('card.signal'))}</span> <b>${esc(sent.sig.split(' · ')[0])}</b>${sent.sig.includes(' · ') ? ' · ' + esc(sent.sig.split(' · ').slice(1).join(' · ')) : ''} → <b class="sg-f">${esc(FORM_NAME[card.verb.tense] ? t(FORM_NAME[card.verb.tense]) : card.verb.tense)}</b></div>`;
    if (card.note && showNote !== false) h += `<div class="note">${esc(card.note)}</div>`;
    return h;
  }
  // Skip the term line when it repeats both highlighted parts.
  const same = sent && norm(marked(sent.es)) === norm(card.term) && norm(marked(sent.de)) === norm(card.meaning);
  let h = same ? '' : `<div class="term-line"><b>${esc(card.term)}</b> = ${esc(card.meaning)}</div>`;
  if (card.tone === 'ironisch') h += `<div class="tone">${esc(t('card.ironic'))}</div>`;
  if (card.tone === 'vulgär') h += `<div class="tone vulg">${esc(t('card.vulgar'))}</div>`;
  if (card.caliche) h += `<div class="tone cal-note">${esc(t('card.calicheNote'))}</div>`;
  if (card.note) h += `<div class="note">${esc(card.note)}</div>`;
  h += sibHTML(card);
  if (card.lit) h += `<div class="lit"><span class="lit-l">${esc(t('card.literal'))}</span> ${esc(card.lit)}</div>`;   // v1.12.19: Wortart + Grundbedeutung der Teile
  if (card.origin) h += `<div class="origin"><b>${esc(t('card.origin'))}</b>${esc(card.origin)}</div>`;
  return h;
}
// v1.12.20: if an answer area still scrolls, shrink the notes / wörtlich line / Herleitung and the five forms stepwise (down to 11 / 12 px);
// the last step also tightens the spacing a little. The big sentences are never touched.
export function fitKonjAnswer(root) {
  const ans = root && root.querySelector('.answer');
  if (!ans || !root.querySelector('.forms, .lit, .origin, .note')) return;
  // [note px, forms px, tight?] – tight 1 = ktight, tight 2 = ktight2 (v1.12.18 spacing step, restored in v1.12.20 for pages with a wörtlich line)
  const steps = [[14, 17], [13, 16], [12.5, 15], [12, 14], [11.5, 13], [11, 12], [11, 12, 1], [11, 12, 2]];
  ans.style.removeProperty('--k-note'); ans.style.removeProperty('--k-form');
  ans.classList.remove('kfit', 'ktight', 'ktight2');
  for (const [n, f, tight] of steps) {
    if (ans.scrollHeight <= ans.clientHeight + 1) break;
    ans.classList.add('kfit');
    if (tight) { ans.classList.add('ktight'); if (tight === 2) ans.classList.add('ktight2'); }
    ans.style.setProperty('--k-note', n + 'px'); ans.style.setProperty('--k-form', f + 'px');
  }
}

// ---------- "Wendung merken" ----------
function markKey(card, sent) { return card.id + '|' + plain(sent.es); }
function isMarked(card, sent, state) { return state.marks.some(m => m.k === markKey(card, sent)); }
function bindMark(root, card, sent, context) {
  const b = root.querySelector('[data-mark]');
  if (!b) return;
  const paint = () => { const on = isMarked(card, sent, context.state); b.classList.toggle('on', on); b.innerHTML = on ? ICON_STAR_ON : ICON_STAR; };
  paint();
  b.onclick = ev => {
    ev.stopPropagation();
    const k = markKey(card, sent);
    const i = context.state.marks.findIndex(m => m.k === k);
    if (i >= 0) { context.state.marks.splice(i, 1); context.toast(t('card.unmarked')); }
    else { context.state.marks.push({ k, id: card.id, es: plain(sent.es), de: plain(sent.de), term: card.term, t: Date.now() }); context.toast(t('card.marked')); }
    context.saveState(); paint();
  };
}

export function knownRowHTML() {
  return `<div class="known-row"><button data-k="retire">${esc(t('card.alreadyKnow'))}</button></div>`;
}
export function bindKnown(root, card, item, context) {
  root.querySelector('[data-k="retire"]').onclick = ev => {
    ev.stopPropagation();
    context.newCountToday();
    context.retire(card.id, item.side);
    context.session.stats.retired++;
    context.toast(t('card.retired'));
    removeUpcoming(context.session, item);
    context.advance();
  };
}

// --- verdict: big shape-coded symbol above the sentence (readable under a red night filter) ---
const VERDICT_OK = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22" fill="currentColor"/><path d="M13.5 24.5l7 7 14-15" fill="none" stroke="#14110f" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const VERDICT_NO = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M16.5 16.5l15 15M31.5 16.5l-15 15" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round"/></svg>';
export function verdictHTML(kind) {
  if (kind === 'almost') return `<div class="v almost">${VERDICT_OK}<span>${esc(t('verdict.almost'))}</span></div>`;
  if (kind === 'correct') return `<div class="v good">${VERDICT_OK}<span>${esc(t('verdict.correct'))}</span></div>`;
  return `<div class="v ${kind === 'near' ? 'near' : 'bad'}">${VERDICT_NO}<span>${esc(t(kind === 'near' ? 'verdict.near' : 'verdict.wrong'))}</span></div>`;
}
// The sentence sits at a fixed spot (top bar, reserved verdict row, sentence). Nothing above it ever changes height,
// so answering or flipping only changes what is BELOW the sentence.
export const VERDICT_SLOT = '<div class="verdict" aria-live="polite"></div>';

// DE→ES (and Konjugation): first show only the German sentence, so she can think of the
// whole Spanish sentence. A tap on the card area reveals the cloze and the options.
// No on-screen hint — once you know to tap, the text is just noise.
export function armReveal(area, card, item, context) {
  try {
    if (!area || !context.session) return;
    const key = context.session.pos;
    if (context.session.revealed && context.session.revealed[key]) return;
    const t0 = Date.now();
    area.classList.add('covered');
    if (area._onReveal) area.removeEventListener('click', area._onReveal);
    const uncover = () => {
      if (!area.classList.contains('covered')) return;
      area.classList.remove('covered');
      area.classList.add('just-revealed');
      context.session.revealed = context.session.revealed || {};
      context.session.revealed[key] = 1;
      context.session.shownAt = Date.now();
      context.logEvent('reveal', {
        id: card && card.id, dir: 'DE→ES', cardType: card ? context.typeLabel(card) : '',
        kind: (item && item.kind) || '', thinkMs: Math.max(0, Date.now() - t0)
      });
      if (area._onReveal) { area.removeEventListener('click', area._onReveal); area._onReveal = null; }
      const clear = () => area.classList.remove('just-revealed');
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(clear));
      else setTimeout(clear, 50);
    };
    const onReveal = ev => {
      if (ev && ev.target && ev.target.closest('.ic, .opt, .tile, .act-check, .act-next, .act-yes, .act-no')) return;
      ev && ev.preventDefault && ev.preventDefault();
      uncover();
    };
    area._onReveal = onReveal;
    area._uncover = uncover;
    area.addEventListener('click', onReveal);
  } catch (e) { /* never break the app */ }
}
