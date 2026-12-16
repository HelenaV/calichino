import { plain } from './text.mjs';

export function sigJudge(items, picked) {
  const wrong = items.map((x, i) => i).filter(i => !!items[i].subj !== picked.has(i));
  return { kind: wrong.length === 0 ? 'correct' : wrong.length === 1 ? 'almost' : 'wrong', wrong };
}

export function sigQuestion(items, shuffle) {
  const order = shuffle(items.map((_, i) => i));
  const sent = { es: plain(items[order[0]].es), de: '' };
  return { order, sent };
}
