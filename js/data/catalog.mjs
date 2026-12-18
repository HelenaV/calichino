import { decodeIndex, decodePack } from './pack-codec.mjs';
import { DEFAULT_LOCALE, localizeTheme } from './localize.mjs';

const SNAPSHOT_CACHE = 'catalog-snapshot-v1';
let snapshotQueue = Promise.resolve();

async function readJson(get, url, options) {
  const response = await get(url, options);
  if (!response?.ok) throw new Error('Cannot load ' + url);
  try {
    return { response, json: await response.clone().json() };
  } catch {
    throw new Error('Invalid JSON at ' + url);
  }
}

async function readCatalog(get, dataUrl, locale) {
  const { response: indexResponse, json } = await readJson(get, dataUrl + 'index.json', { cache: 'no-cache' });
  const decoded = decodeIndex(json);
  if (decoded.status === 'invalid') throw new Error(decoded.reason);
  const { index, packsInfo } = decoded;
  const themes = decoded.themes.some(theme => theme.i18n) ?
    decoded.themes.map(theme => localizeTheme(theme, locale)) : decoded.themes;
  const entries = await Promise.all(packsInfo.map(async info => {
    const url = dataUrl + info.file + '?v=' + (info.rev || 1);
    const { response, json } = await readJson(get, url);
    const decoded = decodePack(json, info, locale);
    if (decoded.status === 'invalid') throw new Error(info.id + ': ' + decoded.reason);
    return { url, response, pack: decoded.pack };
  }));
  const packs = entries.map(entry => entry.pack);
  const cards = packs.flatMap(pack => pack.cards);
  const byId = Object.create(null);
  for (const card of cards) {
    if (byId[card.id]) throw new Error('Duplicate card id: ' + card.id);
    byId[card.id] = card;
  }
  return { catalog: { index, packs, cards, byId, packsInfo, themes }, indexResponse, entries };
}

function withSnapshot(caches, locks, operation) {
  if (!caches) return;
  const run = async () => operation(await caches.open(SNAPSHOT_CACHE));
  // Serialize snapshot reads, commits and cleanup, including across tabs when locks are available.
  const result = snapshotQueue.then(() => locks ? locks.request(SNAPSHOT_CACHE, run) : run()).catch(() => {});
  snapshotQueue = result.then(() => {});
  return result;
}

async function storeSnapshot(cache, dataUrl, { indexResponse, entries }) {
  const indexUrl = dataUrl + 'index.json';
  const packUrls = new Set(entries.map(entry => entry.url));
  for (const { url, response } of entries) {
    // The generated revision identifies the pack contents. Keep existing entries intact.
    if (!(await cache.match(url))?.ok) await cache.put(url, response);
  }
  await cache.put(indexUrl, indexResponse);
  for (const request of await cache.keys()) {
    const url = request.url ?? request;
    if (url.startsWith(dataUrl) && url !== indexUrl && !packUrls.has(url)) await cache.delete(request);
  }
}

export async function loadCatalog({ fetch, caches, baseUrl, locks, locale = DEFAULT_LOCALE }) {
  const dataUrl = baseUrl ? new URL('data/', baseUrl).href : 'data/';
  let candidate;
  try {
    candidate = await readCatalog(fetch, dataUrl, locale);
  } catch (error) {
    const snapshot = await withSnapshot(caches, locks, cache => readCatalog(url => cache.match(url), dataUrl, locale));
    if (snapshot) return { status: 'ok', source: 'snapshot', ...snapshot.catalog };
    return { status: 'failed', reason: error?.message ?? String(error) };
  }
  await withSnapshot(caches, locks, cache => storeSnapshot(cache, dataUrl, candidate));
  return { status: 'ok', source: 'network', ...candidate.catalog };
}
