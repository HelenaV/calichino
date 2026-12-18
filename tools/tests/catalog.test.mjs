import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCatalog } from '../../js/data/catalog.mjs';
import { decodeIndex, decodePack } from '../../js/data/pack-codec.mjs';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, localizeCard, localizeTheme, normalizeLocale } from '../../js/data/localize.mjs';

const snapshotName = 'catalog-snapshot-v1';
const indexUrl = 'data/index.json';
const offline = async () => { throw new Error('Offline'); };

class MemoryCache {
  #entries = new Map();

  async match(url) { return this.#entries.get(url)?.clone(); }
  async put(url, response) { this.#entries.set(url, response.clone()); }
  async keys() { return [...this.#entries.keys()].map(url => ({ url })); }
  async delete({ url }) { return this.#entries.delete(url); }
}

class MemoryCaches {
  #caches = new Map();

  async open(name) {
    if (!this.#caches.has(name)) this.#caches.set(name, new MemoryCache());
    return this.#caches.get(name);
  }
}

function fixture(rev) {
  const packs = [
    { id: 'first', file: 'packs/first.json', deck: 'words', source: 'first source', rev },
    { id: 'second', file: 'packs/second.json', deck: 'verbs', rev: rev ?? '2' }
  ];
  const index = { format: 1, packs, themes: [{ id: 'daily' }] };
  const urls = packs.map(pack => 'data/' + pack.file + '?v=' + (pack.rev || 1));
  const responses = new Map([
    [indexUrl, Response.json(index)],
    [urls[0], Response.json({ cards: [{ id: 'a', text: rev ?? 'original' }, { id: 'b' }] })],
    [urls[1], Response.json({ cards: [{ id: 'c', source: 'card source' }] })]
  ]);
  return { urls, responses };
}

function fakeFetch({ responses }, calls = []) {
  return (url, options) => {
    calls.push([url, options]);
    return responses.get(url)?.clone() ?? new Response(null, { status: 404 });
  };
}

function multilingualFixture() {
  const info = { id: 'bus', file: 'packs/bus.json', deck: 'themen' };
  const theme = {
    id: 'bus', emoji: '🚌', title: 'Unterwegs', focus: 'Wegbeschreibung', count: 1,
    verbFormIds: ['v-ir-indefinido-nosotros'], i18n: { en: { title: 'Getting Around' } }
  };
  const index = { format: 'calichino.index', schemaVersion: 2, packs: [info], themes: [theme] };
  const spanish = { correct: 'parada', near: 'esquina', wrong: 'ruta', wrong2: 'terminal' };
  const german = { correct: 'Haltestelle', near: 'Ecke', wrong: 'Linie', wrong2: 'Busbahnhof' };
  const english = { correct: 'stop', near: 'corner', wrong: 'route', wrong2: 'terminal', accept: ['corner'] };
  const card = {
    id: 't-la-parada', term: 'la parada', themes: ['bus'], rank: 1, passiveOnly: true,
    anchor: { es: 'La [[parada]] está cerca.', v: ['parada'] },
    alts: [{ es: 'Espero en la [[parada]].' }, { es: 'La [[parada]] está enfrente.' }],
    build: { es: 'La [[parada]] está a tres cuadras de aquí.' },
    mc: { de_es: spanish },
    note: 'Haltestelle für den Bus.',
    i18n: {
      de: {
        meaning: 'die Haltestelle', anchor: 'Die [[Haltestelle]] ist in der Nähe.',
        alts: ['Ich warte an der [[Haltestelle]].', 'Die [[Haltestelle]] ist gegenüber.'],
        build: 'Die [[Haltestelle]] ist drei Blocks entfernt.', origin: 'von parar',
        literal: 'der Halt', synNotes: ['Haltestelle und Endstation unterscheiden'], signalNote: 'Deutscher Hinweis',
        mc: { es_de: german }
      },
      en: {
        meaning: 'bus stop', anchor: { t: 'The [[stop]] is nearby.' },
        alts: ['I’m waiting at the [[stop]].'], note: 'Wait here for the bus.', origin: 'from parar, to stop',
        signalNote: 'English hint', mc: { target_to_native: english }
      }
    }
  };
  const pack = { format: 'calichino.pack', schemaVersion: 2, source: 'fixture', cards: [card] };
  return { info, theme, index, card, pack, spanish, german, english };
}

async function seedSnapshot() {
  const caches = new MemoryCaches();
  const previous = fixture();
  const catalog = await loadCatalog({ fetch: fakeFetch(previous), caches });
  assert.equal(catalog.source, 'network');
  return { caches, previous, catalog };
}

test('decodes an index with optional themes and rejects malformed indexes', () => {
  const info = { id: 'first', file: 'packs/first.json' };
  const index = { format: 1, packs: [info] };
  assert.deepEqual(decodeIndex(index), { status: 'ok', index, packsInfo: [info], themes: [] });
  const themes = [{ id: 'daily' }];
  assert.deepEqual(decodeIndex({ ...index, themes }).themes, themes);
  for (const invalid of [null, [], {}, { packs: {} }, { packs: [null] }, { packs: [{ id: 'a' }] },
    { packs: [{ file: 'pack.json' }] }, { ...index, themes: null }, { ...index, themes: [null] },
    { ...index, format: 2 }]) {
    assert.equal(decodeIndex(invalid).status, 'invalid');
  }
  assert.match(decodeIndex({ packs: [info, { ...info, file: 'other.json' }] }).reason, /Duplicate pack id/);
});

test('normalizes deck, pack and source without changing the input and rejects malformed packs', () => {
  const info = { id: 'first', file: 'packs/first.json', deck: 'index deck', source: 'index source' };
  const card = { id: 'a', deck: 'card deck', source: 'card source', pack: 'old', text: 'original' };
  const pack = { deck: 'pack deck', source: 'pack source', cards: [card, { id: 'b', deck: '', source: '' }] };
  assert.deepEqual(decodePack(pack, info), { status: 'ok', pack: { ...pack, cards: [
    { ...card, pack: 'first' }, { id: 'b', deck: 'pack deck', pack: 'first', source: 'pack source' }
  ] } });
  assert.equal(card.pack, 'old');
  assert.deepEqual(decodePack({ cards: [{ id: 'b' }] }, info).pack.cards[0], {
    id: 'b', deck: 'index deck', pack: 'first', source: 'index source'
  });
  assert.equal(decodePack({ cards: [{ id: 'b' }] }, { ...info, source: '' }).pack.cards[0].source, '');
  for (const invalid of [null, [], {}, { cards: {} }, { cards: [null] }, { cards: [[]] }, { cards: [{}] },
    { cards: [{ id: '' }] }]) {
    assert.equal(decodePack(invalid, info).status, 'invalid');
  }
});

test('decodes v2 index theme metadata and validates verb-form IDs', () => {
  const { info, theme, index } = multilingualFixture();
  assert.deepEqual(decodeIndex(index), { status: 'ok', index, packsInfo: [info], themes: [theme] });
  assert.deepEqual(localizeTheme(theme, 'en'), { ...theme, title: 'Getting Around' });
  assert.deepEqual(localizeTheme(theme), theme);
  assert.deepEqual(localizeTheme(localizeTheme(theme, 'en'), 'de'), theme);
  assert.equal(decodeIndex({ ...index, schemaVersion: 3 }).status, 'invalid');
  for (const verbFormIds of [null, 'v-ir', [2], [''], ['  ']]) {
    assert.match(decodeIndex({ ...index, themes: [{ ...theme, verbFormIds }] }).reason, /verbFormIds/);
  }
});

test('localizes v2 cards while preserving shared Spanish fields and card identity', () => {
  const { info, card, pack, spanish, german, english } = multilingualFixture();
  const original = structuredClone(pack);
  const de = decodePack(pack, info).pack.cards[0];
  const en = decodePack(pack, info, ' en-US ').pack.cards[0];
  assert.equal(DEFAULT_LOCALE, 'de');
  assert.deepEqual(SUPPORTED_LOCALES, ['de', 'en']);
  assert.equal(normalizeLocale('fr-FR'), 'de');
  assert.equal(de.contentLocale, 'de');
  assert.equal(de.meaning, 'die Haltestelle');
  assert.equal(de.note, card.note);
  assert.equal(de.anchor.de, card.i18n.de.anchor);
  assert.equal(de.mc.es_de, german);
  assert.equal(de.mcLocale, 'de');
  assert.equal(en.contentLocale, 'en');
  assert.equal(en.meaning, 'bus stop');
  assert.equal(en.note, 'Wait here for the bus.');
  assert.equal(en.lit, 'der Halt');
  assert.equal(en.literal, 'der Halt');
  assert.equal(en.origin, 'from parar, to stop');
  assert.deepEqual(en.synNotes, card.i18n.de.synNotes);
  assert.equal(en.signalNote, 'English hint');
  assert.deepEqual(en.anchor, { ...card.anchor, de: 'The [[stop]] is nearby.', native: 'The [[stop]] is nearby.', nativeLocale: 'en' });
  assert.equal(en.alts[0].de, 'I’m waiting at the [[stop]].');
  assert.equal(en.alts[1].de, card.i18n.de.alts[1]);
  assert.equal(en.alts[1].nativeLocale, 'de');
  assert.equal(en.build.de, card.i18n.de.build);
  assert.equal(en.mc.es_de, english);
  assert.equal(en.mcLocale, 'en');
  for (const view of [de, en]) {
    assert.equal(view.id, card.id);
    assert.equal(view.term, card.term);
    assert.equal(view.i18n, card.i18n);
    assert.equal(view.anchor.es, card.anchor.es);
    assert.deepEqual(view.alts.map(sentence => sentence.es), card.alts.map(sentence => sentence.es));
    assert.equal(view.build.es, card.build.es);
    assert.equal(view.mc.de_es, spanish);
    assert.equal(view.pack, info.id);
    assert.equal(view.deck, info.deck);
    assert.equal(view.source, pack.source);
  }
  assert.deepEqual(localizeCard(en, 'de'), de);
  assert.deepEqual(localizeCard(de, 'en'), en);
  assert.deepEqual(pack, original);
});

test('falls back for incomplete English fields and multiple-choice sets', () => {
  const { info, card, pack, german, spanish } = multilingualFixture();
  card.i18n.de.note = null;
  card.i18n.en = { mc: { es_en: { correct: 'stop' }, en_es: { ...spanish, near: 'microbús' } } };
  const view = decodePack(pack, info, 'en').pack.cards[0];
  assert.equal(view.meaning, card.i18n.de.meaning);
  assert.equal(view.note, card.note);
  assert.equal(view.contentLocale, 'de');
  assert.equal(view.anchor.nativeLocale, 'de');
  assert.equal(view.mc.es_de, german);
  assert.equal(view.mcLocale, 'de');
  assert.equal(view.mc.de_es, spanish);
  card.i18n.de.mc.native_to_target = spanish;
  assert.equal(localizeCard({ ...card, mc: undefined }, 'en').mc.de_es.near, 'microbús');
  const legacy = { id: 'old', meaning: 'alt', anchor: { es: 'viejo', de: 'alt' } };
  assert.equal(localizeCard(legacy, 'de'), legacy);
  assert.equal(localizeCard(legacy, 'en').anchor.nativeLocale, 'de');
  assert.equal(decodePack({ ...pack, cards: [card, card] }, info).status, 'invalid');
  assert.equal(decodePack({ ...pack, cards: [{ ...card, i18n: [] }] }, info).status, 'invalid');
  assert.equal(decodePack({ ...pack, format: 'other' }, info).status, 'invalid');
});

test('catalog resolves the requested locale on the network and from the same cached bytes', async () => {
  const { index, pack } = multilingualFixture();
  const caches = new MemoryCaches();
  const data = { responses: new Map([
    [indexUrl, Response.json(index)], ['data/packs/bus.json?v=1', Response.json(pack)]
  ]) };
  const en = await loadCatalog({ fetch: fakeFetch(data), caches, locale: 'en' });
  assert.equal(en.source, 'network');
  assert.equal(en.byId['t-la-parada'].meaning, 'bus stop');
  assert.equal(en.themes[0].title, 'Getting Around');
  const de = await loadCatalog({ fetch: offline, caches });
  assert.equal(de.source, 'snapshot');
  assert.equal(de.byId['t-la-parada'].meaning, 'die Haltestelle');
  assert.equal(de.themes[0].title, 'Unterwegs');
});

test('loads packs in index order and saves identical cards for offline use', async () => {
  const caches = new MemoryCaches();
  const data = fixture();
  const calls = [];
  const catalog = await loadCatalog({ fetch: fakeFetch(data, calls), caches });
  assert.equal(catalog.status, 'ok');
  assert.equal(catalog.source, 'network');
  assert.deepEqual(calls, [[indexUrl, { cache: 'no-cache' }], ...data.urls.map(url => [url, undefined])]);
  assert.deepEqual(catalog.cards.map(card => card.id), ['a', 'b', 'c']);
  assert.equal(catalog.cards[0], catalog.packs[0].cards[0]);
  assert.equal(catalog.byId.c, catalog.cards[2]);
  assert.equal(catalog.packsInfo, catalog.index.packs);
  assert.equal(catalog.themes, catalog.index.themes);
  assert.deepEqual(await loadCatalog({ fetch: offline, caches }), { ...catalog, source: 'snapshot' });
});

test('rejects a candidate with a duplicate card id across packs', async () => {
  const caches = new MemoryCaches();
  const data = fixture();
  data.responses.set(data.urls[1], Response.json({ cards: [{ id: 'a' }] }));
  assert.deepEqual(await loadCatalog({ fetch: fakeFetch(data), caches }), {
    status: 'failed', reason: 'Duplicate card id: a'
  });
  const snapshot = await caches.open(snapshotName);
  assert.deepEqual(await snapshot.keys(), []);
});

test('uses the complete snapshot when a pack is missing or contains bad JSON', async () => {
  const { caches, catalog } = await seedSnapshot();
  const update = fixture('new');
  update.responses.delete(update.urls[1]);
  assert.deepEqual(await loadCatalog({ fetch: fakeFetch(update), caches }), { ...catalog, source: 'snapshot' });
  update.responses.set(update.urls[1], new Response('{"cards":'));
  assert.deepEqual(await loadCatalog({ fetch: fakeFetch(update), caches }), { ...catalog, source: 'snapshot' });
});

test('fails offline when there is no committed snapshot', async () => {
  const caches = new MemoryCaches();
  const snapshot = await caches.open(snapshotName);
  await snapshot.put('data/packs/first.json?v=1', Response.json({ cards: [{ id: 'a' }] }));
  assert.deepEqual(await loadCatalog({ fetch: offline, caches }), { status: 'failed', reason: 'Offline' });
});

test('an interrupted refresh leaves the previous snapshot intact', async () => {
  const { caches, previous, catalog } = await seedSnapshot();
  const update = fixture('new');
  const fetchUpdate = fakeFetch(update);
  let first;
  let firstSucceededBeforeFailure;
  const fetch = async (url, options) => {
    if (url === update.urls[1]) {
      firstSucceededBeforeFailure = first?.ok;
      throw new Error('Connection dropped');
    }
    const response = fetchUpdate(url, options);
    if (url === update.urls[0]) first = response;
    return response;
  };
  const snapshot = await caches.open(snapshotName);
  assert.deepEqual(await loadCatalog({ fetch, caches }), { ...catalog, source: 'snapshot' });
  assert.equal(firstSucceededBeforeFailure, true);
  assert.deepEqual((await snapshot.keys()).map(key => key.url), [...previous.urls, indexUrl]);
  assert.deepEqual(await loadCatalog({ fetch: offline, caches }), { ...catalog, source: 'snapshot' });
});

test('a failed cache write preserves the snapshot, and a successful refresh prunes old revisions', async ({ mock }) => {
  const { caches, previous, catalog } = await seedSnapshot();
  const update = fixture('new');
  const snapshot = await caches.open(snapshotName);
  const put = snapshot.put.bind(snapshot);
  const write = mock.method(snapshot, 'put', async (url, response) => {
    if (url === update.urls[1]) throw new Error('Quota exceeded');
    await put(url, response);
  });
  const network = await loadCatalog({ fetch: fakeFetch(update), caches });
  assert.equal(network.source, 'network');
  assert.deepEqual(write.mock.calls.map(call => call.arguments[0]), update.urls);
  assert.deepEqual(await loadCatalog({ fetch: offline, caches }), { ...catalog, source: 'snapshot' });
  write.mock.restore();

  const retry = mock.method(snapshot, 'put');
  assert.deepEqual(await loadCatalog({ fetch: fakeFetch(update), caches }), network);
  assert.deepEqual(retry.mock.calls.map(call => call.arguments[0]), [update.urls[1], indexUrl]);
  assert.deepEqual(new Set((await snapshot.keys()).map(key => key.url)), new Set([indexUrl, ...update.urls]));
  for (const url of previous.urls) assert.equal(await snapshot.match(url), undefined);
  assert.deepEqual(await loadCatalog({ fetch: offline, caches }), { ...network, source: 'snapshot' });
});

test('works without caches and resolves relative catalog URLs against an optional base', async () => {
  const data = fixture();
  const baseUrl = 'https://example.test/calichino/index.html';
  const urls = [indexUrl, ...data.urls].map(url => new URL(url, baseUrl).href);
  const responses = new Map([...data.responses].map(([url, response]) => [new URL(url, baseUrl).href, response]));
  const calls = [];
  const result = await loadCatalog({ fetch: fakeFetch({ responses }, calls), caches: undefined, baseUrl });
  assert.equal(result.source, 'network');
  assert.equal(result.cards.length, 3);
  assert.deepEqual(calls.map(([url]) => url), urls);
  assert.deepEqual(await loadCatalog({ fetch: offline, caches: undefined }), { status: 'failed', reason: 'Offline' });
});
