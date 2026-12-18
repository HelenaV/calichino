import { DEFAULT_LOCALE, t } from '../i18n/index.mjs';
import { konjSentence } from '../learning/exercises/konj.mjs';
import { acceptOf, mcSentence } from '../learning/exercises/mc.mjs';
import { canGoBack, progressIndex, sessionModeLabel, sessionThemeTitle } from '../session/round.mjs';
import { renderBuilder } from './modes/builder.mjs';
import { renderFlip } from './modes/flip.mjs';
import { renderMC } from './modes/mc.mjs';
import { renderSignal } from './modes/sig.mjs';
import { renderSyn } from './modes/syn.mjs';

export function renderCard(card, item, dir, stage, k, p, context) {
  // Konjugation: always a gap sentence with 4 verb forms to tap
  if (k === 'konjugation') return renderMC(card, item, 'de_es', stage, konjSentence(card, p, item), context);
  // v1.12.16: "Synonyme finden" – tap every Spanish expression that fits the German one
  if (k === 'synonym') return renderSyn(card, item, stage, context);
  // v1.12.19: "Signalwörter Subjuntivo" – tap every sentence that needs the Subjuntivo
  if (k === 'signal') return renderSignal(card, item, stage, context);
  // Wendungen, Abrufen side, Neu + Festigen reviews: build the Spanish sentence from tiles
  if (k === 'wendung' && item.side === 'a' && item.kind !== 'new' && stage <= 4 && (!acceptOf(card, dir).length || card.bv)) return renderBuilder(card, item, stage, context);
  if (stage <= 2) renderMC(card, item, dir, stage, mcSentence(card, p, item, dir), context);
  else renderFlip(card, item, dir, stage, context);
}

export function updateBackBtn(context) {
  const b = context.$('backBtn');
  if (!b) return;
  b.disabled = !canGoBack(context.session);
}

// The round helpers return the original German session labels.
const MODE_LABEL_KEYS = new Map(['stage.1', 'action.review', 'placement.title']
  .map(key => [t(key, {}, DEFAULT_LOCALE), key]));

function headerTitle(session, item, context) {
  if (session.type === 'konj') {
    if (session.tense) return t(`theme.verbTitle.${session.tense}`);
    return (session.modo && context.modoInfo(session.modo)?.title) || t('deck.konjugation');
  }
  if (session.type === 'place' || session.placement) return t('placement.title');
  const title = sessionThemeTitle(session, item, context);
  const fallbackKey = session.type === 'new' ? 'home.newCards' : 'home.review';
  return title === t(fallbackKey, {}, DEFAULT_LOCALE) ? t(fallbackKey) : title;
}

function updateSessionHead(item, context) {
  const { $, session } = context;
  const el = $('sessionHead');
  if (!el || !session) return;
  if (session.type === 'daily') {
    el.textContent = context.themes.find(theme => theme.id === session.activeThemeId)?.title || t('home.review');
    return;
  }
  const label = sessionModeLabel(session.type, item, session);
  const mode = t(MODE_LABEL_KEYS.get(label) ?? label);
  const title = headerTitle(session, item, context);
  el.textContent = title && title !== mode ? t('session.header', { title, mode }) : (title || mode);
}

export function updateProgress(context) {
  const { $, session } = context;
  if (!session) return;
  const i = progressIndex(session);
  $('counter').textContent = Math.min(i + 1, session.total) + '/' + session.total;
  $('progFill').style.width = (100 * session.pos / Math.max(1, session.total)) + '%';
  const it = session.look != null && session.log[session.look] ? session.log[session.look].item : session.queue[session.pos];
  if (it) updateSessionHead(it, context);
  updateBackBtn(context);
}

export function renderDone(s, type, due, context, nextRound) {
  const { $, streak } = context;
  const earnsStreak = type === 'daily' || type === 'new';
  $('doneEmoji').textContent = type === 'konj' ? '🔁' : earnsStreak ? '🔥' : '🎉';
  $('doneTitle').textContent = t('session.cheer');
  $('doneText').textContent = t('session.score', { right: s.right, wrong: s.wrong }) +
    (type !== 'konj' && s.retired ? `\n${t('session.retired', { n: s.retired })}` : '') +
    (earnsStreak ? `\n🔥 ${t('streak.days', { n: streak() })}` : '');
  $('doneReview').textContent = t('session.reviewDue', { n: due });
  $('doneReview').hidden = !(type === 'new' && due);
  $('doneBtn').className = type === 'daily' ? 'btn-secondary big' : 'btn-primary big';
  $('doneAgain').hidden = !nextRound?.units.length;
  $('doneThemeComplete').hidden = !(nextRound?.activeThemeId && nextRound.themeDone);
  $('doneThemeBtn').hidden = !nextRound?.activeThemeId;
}
