import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { builderAccepted, builderTiles, tileKey } from '../../js/learning/exercises/builder.mjs';

function unaccent(word) {
  return word.toLowerCase().normalize('NFD').replace(/(\P{M})(\p{M}*)/gu,
    (_, letter, marks) => letter === 'n' && marks.includes('\u0303') ? 'ñ' : letter);
}

function sound(word) {
  const equivalents = { ll: 'y', v: 'b', z: 's', ce: 'se', ci: 'si', ge: 'je', gi: 'ji',
    qu: 'k', ca: 'ka', co: 'ko', cu: 'ku', h: '' };
  return unaccent(word).replace(/ll|v|z|c[ei]|g[ei]|qu|c[aou]|h/g, letters => equivalents[letters]);
}

function singleLetters(word) {
  const letters = [...word];
  return letters.filter((letter, i) => letter !== letters[i - 1]).join('');
}

const realWords = new Set(['pero', 'peros', 'perro', 'perros', 'caro', 'caros', 'carro', 'carros', 'coro', 'corro']);
const realLLWords = new Set([
  'lo', 'la', 'le', 'les', 'los', 'las', 'ya', 'yo', 'y',
  'lama', 'lamas', 'lave', 'laves', 'lega', 'legas', 'lego', 'legó', 'legue', 'legues', 'legué',
  'lora', 'loras', 'loro', 'loros', 'yanta', 'yantas'
]);
function isSpellingTwin(candidate, word) {
  const candidateSound = sound(candidate);
  const wordSound = sound(word);
  if (candidateSound === wordSound) return true;
  return !realWords.has(candidate) && (singleLetters(candidateSound) === singleLetters(wordSound) ||
    singleLetters(unaccent(candidate)) === singleLetters(unaccent(word)));
}

function findLLSpellingTwin(candidate, cardWords) {
  if (!/^[ly]/.test(candidate) || realLLWords.has(candidate) || cardWords.has(candidate)) return undefined;
  const stem = word => word.endsWith('s') ? word.slice(0, -1) : word;
  const equivalent = word => stem(word).split(/ll|l|y/).join('=');
  return [...cardWords].find(word => word.includes('ll') && stem(candidate) !== stem(word) &&
    equivalent(candidate) === equivalent(word));
}

function counts(words) {
  const out = new Map();
  for (const word of words) out.set(word, (out.get(word) || 0) + 1);
  return out;
}

const keepOrder = tiles => tiles;
const sampleBank = (es, near, v) =>
  builderTiles({ id: 'test', mc: { de_es: { near, wrong: '', wrong2: '' } } }, { es, v }, keepOrder);

for (const [target, typo] of [
  ['llevamos', 'yevamos'], ['llevamos', 'levamos'], ['vaso', 'baso'], ['zapato', 'sapato'],
  ['cena', 'sena'], ['cine', 'sine'], ['gente', 'jente'], ['gira', 'jira'], ['quedo', 'kedo'],
  ['casa', 'kasa'], ['codo', 'kodo'], ['cuna', 'kuna'], ['humo', 'umo'], ['perro', 'perrro'],
  ['acción', 'ación'], ['sólo', 'solo']
]) {
  assert.deepEqual(sampleBank(`[[${target}]]`, `${typo} salta duerme`).distract, ['salta', 'duerme']);
}
assert.deepEqual(sampleBank('Hay [[paseo]] hoy.', 'ay oy biaje salta duerme', ['viaje']).distract, ['salta', 'duerme']);
assert.deepEqual(sampleBank('[[año perro caro]]', 'ano pero carro').distract, ['ano', 'pero', 'carro']);
assert.equal(sampleBank('[[me quedo y me adapto]]', '').distract.length, 2);
assert.equal(sampleBank('«Le, se, nos» [[me quedo]].', '').distract[0], 'te');

const shortBank = {
  id: 'short-bank',
  anchor: { es: '[[Cuando llueve]], los perros no quieren salir.' },
  alts: [{ es: 'Te aviso [[cuando llegue]].' }],
  mc: { de_es: { near: 'cuando lueve', wrong: 'cuando yueve', wrong2: 'si llueve' } }
};
assert.deepEqual(builderTiles(shortBank, shortBank.alts[0], keepOrder).distract, ['si', 'llueve']);
const toppedUp = builderTiles(shortBank, shortBank.anchor, keepOrder).distract;
assert.equal(toppedUp.length, 2);
assert.equal(toppedUp[0], 'si');
assert.deepEqual(builderTiles(structuredClone(shortBank), shortBank.anchor, keepOrder).distract, toppedUp);

const crossSentence = {
  id: 'cross-sentence',
  anchor: { es: '¿Cuánto lleva [[aquí]]?' },
  alts: [{ es: 'Te aviso [[cuando llegue]].' }],
  build: [{ es: 'Cuando Salga/llueva, voy a [[llamarla]] por la llave.' }],
  mc: { de_es: { near: 'levas yevas yegue lueva llamarlas lave lo la' } }
};
assert.deepEqual(builderTiles(crossSentence, crossSentence.anchor, keepOrder).distract, ['llamarlas', 'lave', 'lo', 'la']);
assert.deepEqual(sampleBank('[[paseo]]', 'yevas salta').distract, ['yevas', 'salta']);

let shuffleCalls = 0;
const fallback = builderTiles({ id: 'fallback', mc: { de_es: { near: 'hoy' } } }, {
  es: 'Ya, también, siempre, nunca, aquí, muy. [[Bien]]', v: ['ahora']
}, tiles => {
  shuffleCalls++;
  return tiles;
});
assert.equal(shuffleCalls, 1);
assert.deepEqual(fallback.distract, ['hoy', 'después']);

const packs = new URL('../../data/packs/', import.meta.url);
const frequencies = new Map();
const twins = [];
const duplicateBanks = [];
let sentences = 0;
let underTwo = 0;
const underTwoRequired = [];
let withRepeatedAnswers = 0;
let totalDistractors = 0;

for (const file of (await readdir(packs)).filter(file => file.endsWith('.json')).sort()) {
  const { cards } = JSON.parse(await readFile(new URL(file, packs), 'utf8'));
  for (const card of cards) {
    if (card.kind !== 'wendung' || card.passiveOnly) continue;
    const cardSentences = [card.anchor, ...(card.alts || []), ...(card.build || [])].filter(sent => sent?.es);
    const cardWords = new Set(cardSentences.flatMap(sent => sent.es.replace(/\[\[|\]\]/g, '')
      .normalize('NFC').split(/[^\p{L}]+/u).filter(Boolean).map(tileKey)));
    const seen = new Set();
    for (const sent of cardSentences) {
      const key = JSON.stringify([sent.es, sent.v || []]);
      if (seen.has(key)) continue;
      seen.add(key);

      const { need, parts, distract, tiles } = builderTiles(card, sent, keepOrder);
      const label = `${card.id} (${sent.es})`;
      sentences++;
      if (distract.length < 2) {
        underTwo++;
        if (!card.mc?.de_es?.accept) underTwoRequired.push(label);
      }

      // Repeated answer tiles are required when an accepted sentence repeats a word.
      const required = new Map();
      for (const { words } of builderAccepted(sent)) {
        for (const [word, copies] of counts(words)) {
          required.set(word, Math.max(required.get(word) || 0, copies));
        }
      }
      assert.deepEqual(counts(tiles.filter(tile => !tile.d).map(tile => tile.t)), required, label);
      if ([...required.values()].some(copies => copies > 1)) withRepeatedAnswers++;
      assert.deepEqual(tiles.filter(tile => tile.d).map(tile => tile.t), distract, label);
      if (new Set(distract).size !== distract.length || distract.some(word => required.has(word))) {
        duplicateBanks.push(label);
      }

      const context = `${parts.pre} ${parts.post}`.split(/\s+/).map(tileKey).filter(Boolean);
      const protectedWords = [...need, ...context];
      for (const word of distract) {
        const twin = protectedWords.find(correct => isSpellingTwin(word, correct)) || findLLSpellingTwin(word, cardWords);
        if (twin) twins.push(`${label} ${word} / ${twin}`);
        frequencies.set(word, (frequencies.get(word) || 0) + 1);
        totalDistractors++;
      }
    }
  }
}

const top = [...frequencies].sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b, 'es')).slice(0, 10);
const te = frequencies.get('te') || 0;
const share = te / totalDistractors;
console.log(`${sentences} builder sentences, ${totalDistractors} distractor tiles`);
console.log(`${twins.length} spelling twins, ${underTwo} banks with fewer than 2 distractors`);
console.log(`${duplicateBanks.length} banks with duplicate distractors, ${withRepeatedAnswers} banks requiring repeated answer tiles`);
console.log('Top 10 distractors');
console.log(top.map(([word, count]) => `${word} ${count}`).join(', '));
console.log(`te appears ${te} times (${(share * 100).toFixed(2)}%)`);

assert.ok(sentences > 0);
assert.deepEqual(twins, []);
assert.ok(share < 0.02 && !top.some(([word]) => word === 'te'), 'te must be below 2% and outside the top 10');
assert.deepEqual(underTwoRequired, [], 'Every eligible Wendung sentence must have at least 2 distractors');
assert.deepEqual(duplicateBanks, []);
