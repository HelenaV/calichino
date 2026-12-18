import { spellingVariants } from './builder.mjs';
import { marked, norm } from './text.mjs';

// v1.12.11: a card may accept further really natural options (mc.accept); any of them counts as correct
export function acceptOf(card, dir) { const m = card && card.mc && card.mc[dir]; return (m && m.accept) || []; }

export function mcSentence(card, p, item, dir) {
  const reviews = p?.r || 0;
  if (item.kind === 'new' || reviews < 2 || !card.alts?.length) return card.anchor;

  const correct = norm(card.mc?.de_es?.correct ?? '');
  const filtered = card.alts.filter(alt => {
    const span = marked(alt.es);
    return span && (dir === 'es_de' || norm(span) === correct);
  });
  return filtered.length ? filtered[(reviews - 2) % filtered.length] : card.anchor;
}

export function mcOptions(card, dir, shuffle) {
  const mc = card.mc[dir];
  const accNorm = acceptOf(card, dir).map(norm);
  const slot = (t, k) => ({ t, k: accNorm.includes(norm(t)) ? 'alt' : k });
  const opts = shuffle([
    { t: mc.correct, k: 'correct' }, slot(mc.near, 'near'),
    slot(mc.wrong, 'wrong'), slot(mc.wrong2, 'wrong')]);
  return { opts, hasAccept: accNorm.length > 0 };
}

export function isCorrectOption(option) { return option.k === 'correct' || option.k === 'alt'; }

export function mcVerdict(card, dir, option) {
  return isCorrectOption(option) ? 'correct' : (isGenuineNear(card.mc[dir].correct, option.t, card) ? 'near' : 'wrong');
}

const NEAR_STOP = { der:1,die:1,das:1,den:1,dem:1,des:1,ein:1,eine:1,einen:1,einem:1,einer:1,
  el:1,la:1,los:1,las:1,un:1,una:1,de:1,del:1,al:1,von:1,im:1,in:1,am:1,zu:1,zum:1,zur:1,
  und:1,oder:1,mein:1,meine:1,meiner:1,meinem:1,meinen:1,meines:1,ihr:1,ihre:1,sein:1,seine:1,
  the:1,and:1,mit:1,für:1,auf:1,aus:1,nach:1,bei:1,ist:1,sind:1 };
function editDist(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 99;
  const dp = Array.from({ length: m + 1 }, (_, i) => i);
  for (let j = 1; j <= n; j++) {
    let prev = dp[0]; dp[0] = j;
    for (let i = 1; i <= m; i++) {
      const tmp = dp[i];
      dp[i] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1]);
      prev = tmp;
    }
  }
  return dp[m];
}
// "Knapp daneben" only for a spelling trap or a very close form, never just because a pick is in mc.near
export function isGenuineNear(correct, pick, card) {
  const a = norm(correct), b = norm(pick);
  if (!a || !b || a === b) return false;
  const compact = s => s.replace(/[^a-z0-9áéíóúüñäöüß]/g, '');
  const ta = compact(a), tb = compact(b);
  const toks = s => s.split(/\s+/).filter(Boolean);
  for (const w of toks(a)) {
    if (spellingVariants(w).some(v => toks(b).map(norm).includes(norm(v)) || norm(v) === b)) return true;
  }
  if (ta.length >= 4 && tb.length >= 4 && Math.abs(ta.length - tb.length) <= 2 && editDist(ta, tb) <= 2) return true;
  const content = s => toks(s).map(norm).filter(t => t.length >= 4 && !NEAR_STOP[t]);
  const A = content(a), B = content(b);
  for (const x of A) for (const y of B) {
    if (x === y && x.length >= 5) return true;
    if (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))) return true;
  }
  // Konjugation: the declared near is a competing tense of the same verb
  if (card && (card.kind === 'konjugation' || card.verb)) {
    const n = card.mc && card.mc.de_es && card.mc.de_es.near;
    if (n && norm(n) === b) return true;
  }
  return false;
}
