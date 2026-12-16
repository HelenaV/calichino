import { foldKey } from './builder.mjs';

export const synText = t => String(t).toLowerCase().trim();
export const synKey = t => foldKey(synText(t));
export function synJudge(picked, fit) {
  const f = new Set(fit.map(synKey)), p = new Set(picked.map(synKey));
  const missed = [...f].filter(x => !p.has(x)), extra = [...p].filter(x => !f.has(x));
  const dist = missed.length + extra.length;
  return { kind: dist === 0 ? 'correct' : dist === 1 ? 'almost' : 'wrong', missed, extra, dist };
}
export function synTiles(card, shuffle) {
  const y = card.syn;
  return shuffle(y.fit.map(f => ({ t: f.t, k: synText(f.t), fit: true })).concat(y.wrong.map(w => ({ t: w, k: synText(w), fit: false }))));
}
