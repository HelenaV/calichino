export function sentenceFor(card, stage, p) {
  if (stage <= 2 || !card.alts || !card.alts.length) return card.anchor;
  return card.alts[((p && p.r) || 0) % card.alts.length];
}
