import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCatalog } from '../../js/data/catalog.mjs';
import { decodeIndex, decodePack } from '../../js/data/pack-codec.mjs';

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
