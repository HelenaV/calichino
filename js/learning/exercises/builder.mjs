import { plain } from './text.mjs';

// --- sentence builder (Wendungen, Abrufen): tap the Spanish words into order; 2–4 tricky extra tiles ---
const PUNCT = /[¡!¿?.,;:()«»"…]/g;
function bare(w) { return String(w).toLowerCase().replace(PUNCT, ''); }
// small swaps for typical traps: preposition, article, ser/estar, pronoun, person
const PRONOUN_SWAPS = {
  me: ['te', 'le', 'nos', 'se'], se: ['me', 'le', 'nos', 'te'], te: ['me', 'le', 'se', 'nos'],
  le: ['lo', 'les', 'me'], lo: ['le', 'la'], nos: ['les', 'los', 'me'], les: ['los', 'le']
};
const SWAPS = { de: ['a', 'en'], a: ['en', 'de'], en: ['a', 'de'], por: ['para'], para: ['por'], con: ['sin', 'de'], sin: ['con'],
  el: ['la'], la: ['el'], los: ['las'], las: ['los'], un: ['una'], una: ['un'], del: ['de'], al: ['a'],
  mi: ['me'],
  es: ['está'], está: ['es'], son: ['están'], están: ['son'], estoy: ['soy'], soy: ['estoy'], hay: ['ahí'],
  tiene: ['tienes'], tengo: ['tiene'], va: ['vas'], voy: ['va'], hace: ['haces'], da: ['das'], dé: ['da'],
  diste: ['recordaste', 'dio', 'di'], di: ['dio', 'diste'], dio: ['di', 'diste'],
  olvidó: ['perdió', 'cayó'], olvidaron: ['perdieron', 'cayeron'], olvide: ['pierda', 'caiga'],
  muy: ['mucho'], mucho: ['muy'], nada: ['nadie'], nadie: ['nada'] };
const FIRST_PERSON = new Set('me yo di fui vi doy soy estoy tengo hago voy he puse tuve hice dije vine supe pude quise anduve estuve'.split(' '));
const OTHER_PERSON = new Set('te tú ti se le les él ella usted ustedes ellos ellas diste tienes eres estás haces vas puedes sabes quieres das dices'.split(' '));
const ACCENTED_ENDING_EXCEPTIONS = new Set('aquí ahí allí así sí mí qué porqué café bebé té esté dé sé olé pipí maní colibrí ají'.split(' '));
function isFirstPersonWord(word) {
  return FIRST_PERSON.has(word) || (/^\p{L}+[éí]$/u.test(word) && !ACCENTED_ENDING_EXCEPTIONS.has(word));
}
const SPELL_KNOWN = { cocodrilo: 'crocodilo', armadillo: 'armadiyo', mantequilla: 'mantequila', elefante: 'elephante', guitarra: 'gitarra', botella: 'botela', toalla: 'toala', pollo: 'poyo', llave: 'yave', lluvia: 'yuvia', calle: 'caye', caballo: 'cabayo', relámpago: 'relampago', hipopótamo: 'hipopotamo' };
export function spellingVariants(w) {
  const src = String(w || '');
  const low = src.toLowerCase();
  if (low.length < 4) return [];
  const out = [];
  const keepCase = x => src[0] === src[0].toUpperCase() ? x.charAt(0).toUpperCase() + x.slice(1) : x;
  const add = x => { if (x && x !== low && !out.includes(x)) out.push(keepCase(x)); };
  if (SPELL_KNOWN[low]) add(SPELL_KNOWN[low]);
  if (low.includes('ll')) { add(low.replace('ll', 'l')); add(low.replace('ll', 'y')); }
  if (low.includes('rr')) add(low.replace('rr', 'r'));
  if (low.includes('qu')) add(low.replace('qu', 'k'));
  return out;
}

// v1.12.15: the sentence follows the level. Early reviews (Neu, steps 1-2) use the short sentences of the card;
// from step 3 on (or step 2 on a hard card, rank 4-5) the builder takes the long B: sentences (6-10 tiles),
// or - if a card has none - the sentence with the longest build target.
export function builderSentences(card) { return [card.anchor].concat(card.alts || [], card.build || []); }
export function builderLevel(card, stage) { return (stage || 1) + ((card.rank || 3) >= 4 ? 1 : 0); }
export function builderSentence(card, p, stage) {
  const base = [card.anchor].concat(card.alts || []);
  const len = x => builderParts(x).words.length;
  const fit = base.filter(x => len(x) <= 12);
  const short = fit.length ? fit : [base.slice().sort((a, b) => len(a) - len(b))[0]];
  const r = (p && p.r) || 0;
  if (builderLevel(card, stage) <= 2) return short[r % short.length];
  if (card.build && card.build.length) return card.build[r % card.build.length];
  const mx = Math.max.apply(null, short.map(len));
  const longest = short.filter(x => len(x) === mx);
  return longest[r % longest.length];
}
// v1.12.13: the highlighted part of the sentence is exactly what has to be built.
// Everything outside the highlight is shown as fixed text (normal spelling) around the tile slot.
const TILE_PUNCT = /[¡!¿?.,;:()«»"“”„…–—]/g;
export function tileKey(w) { return String(w).toLowerCase().replace(TILE_PUNCT, '').normalize('NFC'); }
export function foldKey(word) {
  // The tilde on n marks a separate letter, even when it is decomposed.
  return String(word).toLowerCase().normalize('NFD')
    .replace(/n[\u0300-\u036f]*\u0303[\u0300-\u036f]*|[\u0300-\u036f]/g, m => m[0] === 'n' ? 'ñ' : '')
    .normalize('NFC');
}
function phoneticKey(word) {
  return foldKey(word).replace(/ll/g, 'y').replace(/v/g, 'b').replace(/z/g, 's')
    .replace(/c(?=[ei])/g, 's').replace(/g(?=[ei])/g, 'j').replace(/qu(?=[ei])/g, 'k')
    .replace(/c(?=[aou])/g, 'k').replace(/ch|h/g, letters => letters === 'ch' ? 'ch' : '');
}
export function isInaudibleTwin(a, b) {
  const left = tileKey(a), right = tileKey(b);
  return Boolean(left && right && phoneticKey(left) === phoneticKey(right));
}
function collapseLetters(word) { return word.replace(/(.)\1+/gu, '$1'); }
const DOUBLED_LETTER_WORDS = new Set(['pero', 'peros', 'perro', 'perros', 'caro', 'caros', 'carro', 'carros', 'coro', 'corro']);
const REAL_LL_LOOKALIKES = new Set([
  'lo', 'la', 'le', 'les', 'los', 'las', 'ya', 'yo', 'y',
  'lama', 'lamas', 'lave', 'laves', 'lega', 'legas', 'lego', 'legó', 'legue', 'legues', 'legué',
  'lora', 'loras', 'loro', 'loros', 'yanta', 'yantas'
]);
const TOP_UP_WORDS = ['ya', 'también', 'siempre', 'nunca', 'aquí', 'ahora', 'después', 'hoy', 'muy', 'bien'];

function hashStart(key, count) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return (hash >>> 0) % count;
}
export function builderParts(sent) {
  const es = String(sent.es);
  const a = es.indexOf('[['), b = es.lastIndexOf(']]');
  let pre = es.slice(0, a), tgt = es.slice(a + 2, b).replace(/\[\[|\]\]/g, ''), post = es.slice(b + 2);
  // opening ¿ / ¡ directly before the highlight belong to the slot's bracket
  const m = pre.match(/[¿¡]\s*$/);
  let open = '';
  if (m) { open = m[0].trim(); pre = pre.slice(0, m.index); }
  else { const m2 = tgt.match(/^\s*[¿¡]/); if (m2) { open = m2[0].trim(); tgt = tgt.slice(m2[0].length); } }
  // closing ? / ! directly after the highlight (or at the end of it)
  let close = '';
  const m3 = post.match(/^\s*[?!]/);
  if (m3) { close = m3[0].trim(); post = post.slice(m3[0].length); }
  else { const m4 = tgt.match(/[?!]\s*$/); if (m4) { close = m4[0].trim(); tgt = tgt.slice(0, m4.index); } }
  const clean = s => s.replace(/[«»"“”„.,;:]/g, '');   // quotes, commas and periods appear only in the solution
  const words = tgt.split(/\s+/).map(tileKey).filter(Boolean);
  return { pre: clean(pre), post: clean(post), open, close, words, target: tgt };
}
// v1.12.15: accepted versions of the built part. sent.v lists variants (replacement text of the highlight).
export function withTarget(sent, tgt) {
  const es = String(sent.es), a = es.indexOf('[['), b = es.lastIndexOf(']]');
  return { es: es.slice(0, a) + '[[' + tgt + ']]' + es.slice(b + 2) };
}
export function plainSentence(sent) { return String(sent.es).replace(/\[\[|\]\]/g, ''); }
export function builderAccepted(sent) {
  const out = [{ words: builderParts(sent).words, text: null }];
  (sent.v || []).forEach(v => {
    const w = builderParts(withTarget(sent, v)).words;
    if (w.length && !out.some(o => builderMatches(o.words, w))) out.push({ words: w, text: v });
  });
  return out;
}
// Damerau-style distance on tiles: wrong, missing, extra tile or one adjacent swap each count 1
export function tokDist(left, right) {
  const a = left.map(foldKey), b = right.map(foldKey);
  const n = a.length, m = b.length, d = [];
  for (let i = 0; i <= n; i++) { d.push([i]); }
  for (let j = 1; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[n][m];
}
// where is the one difference (distance 1)? kind: swap | wrong | extra | missing
function nearSpot(built, target) {
  const a = built.map(foldKey), t = target.map(foldKey);
  if (a.length === t.length) {
    let i = 0; while (i < a.length && a[i] === t[i]) i++;
    if (i + 1 < a.length && a[i] === t[i + 1] && a[i + 1] === t[i] && a.slice(i + 2).join(' ') === t.slice(i + 2).join(' ')) return { spot: 'swap', marks: [i, i + 1], gap: -1 };
    return { spot: 'wrong', marks: [i], gap: -1 };
  }
  if (a.length > t.length) { let i = 0; while (i < t.length && a[i] === t[i]) i++; return { spot: 'extra', marks: [i], gap: -1 }; }
  let i = 0; while (i < a.length && a[i] === t[i]) i++;
  return { spot: 'missing', marks: [], gap: i, word: target[i] };
}
export const NEAR_MIN_TILES = 3;   // a 1- or 2-tile target has no "almost": one wrong tile there is simply wrong
export function builderJudge(builtTokens, sent) {
  const a = builtTokens.map(tileKey).filter(Boolean);
  let best = null;
  builderAccepted(sent).forEach(v => {
    const dist = tokDist(a, v.words);
    if (!best || dist < best.dist) best = { dist, v };
  });
  const t = best.v.words, via = best.v.text;
  if (best.dist === 0) return { kind: 'correct', dist: 0, via, built: a };
  if (best.dist === 1 && t.length >= NEAR_MIN_TILES) return Object.assign({ kind: 'almost', dist: 1, via, built: a }, nearSpot(a, t));
  return { kind: 'wrong', dist: best.dist, via, built: a };
}

export function builderTiles(card, sent, shuffle) {
  const parts = builderParts(sent);
  const words = parts.words;
  // every accepted version has to be buildable: the bank holds the most copies of each word any version needs
  const need = words.slice();
  builderAccepted(sent).slice(1).forEach(v => {
    const have = {}; need.forEach(w => have[w] = (have[w] || 0) + 1);
    const cnt = {}; v.words.forEach(w => { cnt[w] = (cnt[w] || 0) + 1; });
    Object.keys(cnt).forEach(w => { for (let k = have[w] || 0; k < cnt[w]; k++) need.push(w); });
  });
  const context = (parts.pre + ' ' + parts.post).split(/\s+/).map(tileKey).filter(Boolean);
  const protectedWords = need.concat(context);
  const sounds = new Set(protectedWords.map(phoneticKey));
  const collapsedSounds = new Set([...sounds].map(collapseLetters));
  // Check spelling too, since the sound key maps ll to y before looking for repeated letters.
  const collapsedWords = new Set(protectedWords.map(w => collapseLetters(foldKey(w))));
  const cardWords = new Set(builderSentences(card).concat(sent).filter(s => s?.es)
    .flatMap(s => plainSentence(s).toLowerCase().normalize('NFC').match(/\p{L}+/gu) || []));
  // Strip one final s before comparing so a change in s alone preserves valid forms like llamarlas.
  const withoutFinalS = word => word.replace(/s$/, '');
  const llKey = word => word.replace(/ll|l|y/g, 'l');
  const llStems = [...cardWords].filter(word => word.includes('ll')).map(withoutFinalS);
  const extra = [];
  const add = w => {
    const b = tileKey(w);
    if (!b || b.length >= 16 || extra.includes(b)) return false;
    const sound = phoneticKey(b);
    if (sounds.has(sound)) return false;
    if (!DOUBLED_LETTER_WORDS.has(b) &&
        (collapsedSounds.has(collapseLetters(sound)) || collapsedWords.has(collapseLetters(foldKey(b))))) return false;
    if (/^[ly]/.test(b) && !cardWords.has(b) && !REAL_LL_LOOKALIKES.has(b)) {
      const stem = withoutFinalS(b);
      const key = llKey(stem);
      if (llStems.some(word => word !== stem && llKey(word) === key)) return false;
    }
    extra.push(b);
    return true;
  };
  const mc = card.mc && card.mc.de_es;
  // MC options follow the anchor, even when the sentence uses a different person.
  const otherPerson = protectedWords.some(w => OTHER_PERSON.has(w)) && !protectedWords.some(isFirstPersonWord);
  const addMc = w => {
    if (!otherPerson || !isFirstPersonWord(tileKey(w))) add(w);
  };
  // Try traps from the multiple-choice options and highlighted words first.
  if (mc) plain(mc.near ?? '').split(/\s+/).forEach(addMc);
  const skipSwap = { el: 1, la: 1, los: 1, las: 1, un: 1, una: 1, del: 1, al: 1 };
  for (const w of new Set(words)) {
    if (skipSwap[w]) continue;
    const swaps = PRONOUN_SWAPS[w];
    if (swaps) {
      const start = hashStart([card.id, sent.es, w].join('|'), swaps.length);
      for (let i = 0; i < swaps.length; i++) {
        if (add(swaps[(start + i) % swaps.length])) break;
      }
    } else {
      (SWAPS[w] || []).forEach(add);
    }
  }
  if (mc) {
    for (const o of [mc.wrong, mc.wrong2]) {
      for (const w of plain(o ?? '').split(/\s+/)) {
        if (extra.length >= 2) break;
        addMc(w);
      }
    }
  }
  if (extra.length < 2) {
    const start = hashStart([card.id, sent.es].join('|'), TOP_UP_WORDS.length);
    for (let i = 0; i < TOP_UP_WORDS.length && extra.length < 2; i++) {
      add(TOP_UP_WORDS[(start + i) % TOP_UP_WORDS.length]);
    }
  }
  const distract = extra.slice(0, 4);
  return { words, need, distract, parts, tiles: shuffle(need.map(t => ({ t, d: false })).concat(distract.map(t => ({ t, d: true })))) };
}
// Tile order matters. Capitalization, punctuation and accents are ignored.
export function builderMatches(builtTokens, targetTokens) {
  const keys = tokens => tokens.map(t => foldKey(tileKey(t))).filter(Boolean);
  const a = keys(builtTokens), b = keys(targetTokens);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
