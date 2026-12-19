import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { localizeCard, localizeTheme } from '../../js/data/localize.mjs';
import { decodePack } from '../../js/data/pack-codec.mjs';
import {
  applyStaticI18n, DEFAULT_LOCALE, DICTS, getLocale, normalizeLocale, setLocale, SUPPORTED_LOCALES, t
} from '../../js/i18n/index.mjs';
import { renderMC } from '../../js/ui/modes/mc.mjs';

const placeholders = message => [...message.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('German and English have identical keys, plural shapes and placeholders', () => {
  const { de, en } = DICTS;
  assert.deepEqual(Object.keys(en).sort(), Object.keys(de).sort());
  for (const [key, german] of Object.entries(de)) {
    const english = en[key];
    assert.equal(typeof english, typeof german, key);
    if (typeof german === 'object') {
      assert.deepEqual(Object.keys(german).sort(), ['one', 'other'], key);
      assert.deepEqual(Object.keys(english).sort(), ['one', 'other'], key);
    }
    const messages = typeof german === 'string' ? [[german, english]] :
      [[german.one, english.one], [german.other, english.other]];
    for (const [left, right] of messages) {
      assert.equal(typeof left, 'string', key);
      assert.equal(typeof right, 'string', key);
      assert.ok(left.trim() && right.trim(), key);
      assert.deepEqual(placeholders(right), placeholders(left), key);
    }
  }
});

test('interpolates named values and selects singular and plural in the active locale', test => {
  test.after(() => setLocale(DEFAULT_LOCALE));
  assert.equal(DEFAULT_LOCALE, 'en');
  assert.deepEqual(SUPPORTED_LOCALES, ['de', 'en']);
  assert.equal(getLocale(), 'en');
  setLocale('de');
  assert.equal(t('intro.heading', { title: 'Subjuntivo' }), 'Einführung · Subjuntivo');
  assert.equal(t('streak.days', { n: 1 }), '1 Tag in Folge');
  assert.equal(t('streak.days', { n: 2 }), '2 Tage in Folge');
  assert.equal(t('home.roundSize', { n: 1 }), '1 Karten · ~20 Min.');

  setLocale(' en_GB ');
  assert.equal(getLocale(), 'en');
  assert.equal(t('action.next'), 'Next');
  assert.equal(t('action.next', {}, 'de-DE'), 'Weiter');
  assert.equal(t('streak.days', { n: 1 }), '1 day in a row');
  assert.equal(t('log.size', { count: 1, n: '1', size: '5 B' }), '1 entry · 5 B');
  assert.equal(t('log.size', { count: 1234, n: '1,234', size: '5 KB' }), '1,234 entries · 5 KB');
  assert.equal(t('home.roundSize', { n: 1 }), '1 card · ~20 min');

  assert.equal(t('action.next', {}, 'fr'), 'Next');
  setLocale('fr');
  assert.equal(getLocale(), 'en');
  assert.equal(t('missing.key'), 'missing.key');
  assert.equal(t('constructor'), 'constructor');
});

test('falls back to the German message when an English key is missing', test => {
  const english = DICTS.en['streak.days'];
  test.after(() => { DICTS.en['streak.days'] = english; });
  delete DICTS.en['streak.days'];
  assert.equal(t('streak.days', { n: 3 }, 'en'), '3 Tage in Folge');
});

test('static HTML carries the German dictionary text for the initial paint', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const labels = [...html.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)];
  const ariaLabels = [...html.matchAll(/aria-label="([^"]+)" data-i18n-aria="([^"]+)"/g)];
  assert.ok(labels.length && ariaLabels.length);
  for (const [, key, fallback] of labels) assert.equal(t(key, {}, 'de'), fallback, key);
  for (const [, fallback, key] of ariaLabels) assert.equal(t(key, {}, 'de'), fallback, key);
});

test('applies static labels and ARIA labels and sets the document language', test => {
  const element = {
    dataset: { i18n: 'action.next', i18nAria: 'session.previousCard' },
    setAttribute(name, value) { this[name] = value; }
  };
  const document = { documentElement: {}, querySelectorAll: () => [element] };
  globalThis.document = document;
  test.after(() => { delete globalThis.document; });

  applyStaticI18n(document, 'en-GB');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(element.textContent, 'Next');
  assert.equal(element['aria-label'], 'Previous card');
  applyStaticI18n(document, 'fr');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(element.textContent, 'Next');
  assert.equal(element['aria-label'], 'Previous card');
});

const german = {
  meaning: 'die Haltestelle',
  anchor: 'Die [[Haltestelle]] ist hier.',
  note: 'Hier hält der Bus.',
  mc: { target_to_native: { correct: 'Haltestelle', near: 'Bahnhof', wrong: 'Bäckerei', wrong2: 'Park' } }
};
const english = {
  meaning: 'bus stop',
  anchor: 'The [[bus stop]] is here.',
  note: 'This is where the bus stops.',
  mc: { target_to_native: { correct: 'bus stop', near: 'train station', wrong: 'bakery', wrong2: 'park' } }
};
const info = { id: 'transport', file: 'transport.json', deck: 'vokabel' };
const full = {
  id: 'parada', term: 'la parada', anchor: { es: 'La [[parada]] está aquí.' },
  i18n: { de: german, en: english }
};
const partial = {
  ...full, id: 'parada-partial',
  i18n: { de: german, en: { meaning: 'bus stop', mc: { target_to_native: { correct: 'bus stop' } } } }
};
const pack = { format: 'calichino.pack', schemaVersion: 2, cards: [full, partial] };

function exercise(card) {
  const verdict = {}, answer = {};
  const option = { dataset: { i: '0' }, classList: { add() {} } };
  const root = {
    querySelectorAll: () => [],
    querySelector: selector => ({ '.verdict': verdict, '.answer': answer })[selector]
  };
  const area = { querySelector: () => root, querySelectorAll: () => [option] };
  const events = [];
  const item = { id: card.id, kind: 'review', side: 'p' };
  renderMC(card, item, 'es_de', 1, undefined, {
    $: () => area, state: { meta: {} }, shuffle: options => options,
    session: { stats: { right: 0 }, doneOk: {}, pos: 0 }, unitKey: () => card.id + ':p',
    dirLabel: () => 'ES→DE', typeLabel: () => 'Wort', themeLabel: () => '', answerMs: () => 10,
    rate() {}, noteAnswer() {}, logEvent: (...args) => events.push(args)
  });
  option.onclick();
  clearTimeout(area._tileTimer);
  assert.equal(events.length, 1);
  return { prompt: area.innerHTML, answer: answer.innerHTML, event: events[0] };
}

test('one locale drives UI, themes and bilingual exercise content while log codes stay stable', test => {
  test.after(() => setLocale(DEFAULT_LOCALE));
  const theme = { id: 'travel', i18n: {
    de: { title: 'Unterwegs', focus: 'Mit dem Bus' }, en: { title: 'Travel', focus: 'By bus' }
  } };
  const runs = [];
  for (const [stored, expected, expectedTheme, button] of [
    ['de', german, theme.i18n.de, 'Weiter'],
    ['en-GB', english, theme.i18n.en, 'Next']
  ]) {
    const settings = { locale: stored };
    const locale = normalizeLocale(settings.locale);
    setLocale(locale);
    const decoded = decodePack(pack, info, locale);
    assert.equal(decoded.status, 'ok');
    const card = localizeCard(decoded.pack.cards[0], getLocale());
    const localizedTheme = localizeTheme(theme, getLocale());
    assert.equal(localizedTheme.title, expectedTheme.title);
    assert.equal(localizedTheme.focus, expectedTheme.focus);
    assert.equal(t('action.next'), button);
    assert.equal(card.id, full.id);
    assert.equal(card.term, full.term);
    assert.equal(card.anchor.es, full.anchor.es);
    assert.equal(card.meaning, expected.meaning);
    assert.equal(card.anchor.de, expected.anchor);
    assert.equal(card.anchor.nativeLocale, locale);
    assert.deepEqual(card.mc.es_de, expected.mc.target_to_native);
    assert.equal(card.note, expected.note);

    const { prompt, answer, event: [type, { chosen, correct, order, ...codes }] } = exercise(card);
    assert.ok(prompt.includes('>' + button + '</button>'));
    assert.ok(prompt.includes('>' + expected.mc.target_to_native.correct + '</button>'));
    assert.ok(answer.includes(expected.note));
    assert.equal(chosen, expected.mc.target_to_native.correct);
    assert.equal(correct, chosen);
    assert.deepEqual(order, Object.values(expected.mc.target_to_native));
    runs.push([type, codes]);
  }
  assert.deepEqual(runs[0], ['answer', {
    id: 'parada', dir: 'ES→DE', cardType: 'Wort', stage: 'Neu', theme: '', kind: 'review',
    ok: true, near: false, accepted: undefined, ms: 10, mode: 'mc'
  }]);
  assert.deepEqual(runs[1], runs[0]);

  const card = localizeCard(decodePack(pack, info).pack.cards[1], getLocale());
  assert.equal(getLocale(), 'en');
  assert.equal(card.id, partial.id);
  assert.equal(card.meaning, english.meaning);
  assert.equal(card.anchor.de, german.anchor);
  assert.equal(card.anchor.nativeLocale, 'de');
  assert.equal(card.note, german.note);
  assert.deepEqual(card.mc.es_de, german.mc.target_to_native);
  assert.equal(card.mcLocale, 'de');
});
