export function flipSentence(card, p, stage) {
  const reviews = p?.r || 0;
  if (!card.alts?.length || (reviews < 2 && stage <= 2)) return card.anchor;
  const index = reviews >= 2 ? reviews - 2 : reviews;
  return card.alts[index % card.alts.length];
}

export function sentenceFor(card, stage, p) { return flipSentence(card, p, stage); }
