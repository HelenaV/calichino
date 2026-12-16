import { marked, norm } from './text.mjs';

// verb cards: vary the sentence on reviews, but only with sentences whose gap is exactly the same form
export function konjSentence(card, p, item) {
  if (item.kind === 'new' || !card.alts || !card.alts.length) return card.anchor;
  const ok = [card.anchor].concat(card.alts.filter(a => norm(marked(a.es)) === norm(card.mc.de_es.correct)));
  return ok[((p && p.r) || 0) % ok.length];
}
