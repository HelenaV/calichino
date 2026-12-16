import { konjSentence } from '../learning/exercises/konj.mjs';
import { acceptOf } from '../learning/exercises/mc.mjs';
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
  if (stage <= 2) renderMC(card, item, dir, stage, undefined, context);
  else renderFlip(card, item, dir, stage, context);
}

export function updateBackBtn(context) {
  const b = context.$('backBtn');
  if (!b) return;
  b.disabled = !canGoBack(context.session);
}

function updateSessionHead(item, context) {
  const { $, session } = context;
  const el = $('sessionHead');
  if (!el || !session) return;
  const mode = sessionModeLabel(session.type, item, session);
  const title = sessionThemeTitle(session, item, context);
  el.textContent = title && title !== mode ? (title + ' · ' + mode) : (title || mode);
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

export function renderDone(s, type, due, context) {
  const { $, streak } = context;
  if (type === 'konj') {
    $('doneEmoji').textContent = '🔁'; $('doneTitle').textContent = '¡Chivo!';
    $('doneText').textContent = `${s.right} richtig · ${s.wrong} daneben`;
    $('doneReview').hidden = true; return;
  }
  $('doneEmoji').textContent = type === 'new' ? '🔥' : '🎉';
  $('doneTitle').textContent = '¡Chivo!';
  $('doneText').textContent = `${s.right} richtig · ${s.wrong} daneben` +
    (s.retired ? `\n${s.retired} aussortiert` : '') +
    (type === 'new' ? `\n🔥 ${streak()} ${streak() === 1 ? 'Tag' : 'Tage'} in Folge` : '');
  $('doneReview').textContent = due + ' Wiederholungen starten';
  $('doneReview').hidden = !(type === 'new' && due);
}
