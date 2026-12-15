import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeBackup, decodeProgress, defaultState, encodeBackup, normalizeState } from '../../js/storage/progress-codec.mjs';
import { STORE_KEY, backupBeforeImport, loadProgress, saveProgress } from '../../js/storage/progress.mjs';

const kinds = ['vokabel', 'wendung'];
const recoveryPrefix = STORE_KEY + '.recovery-';
const side = { s: 4, d: 123, r: 5 };
const versions = [
  { v: 1, cards: { card: side } },
  { v: 2, cards: { card: { p: side } } },
  { v: 3, cards: { card: { a: { s: 7, d: 456 } } } }
];
const migratedCards = [{ card: { p: side, a: side } }, versions[1].cards, versions[2].cards];

class MemoryStorage {
  #items = new Map();

  get length() { return this.#items.size; }
  key(index) { return [...this.#items.keys()][index] ?? null; }
  getItem(key) { return this.#items.get(key) ?? null; }
  setItem(key, value) { this.#items.set(key, String(value)); }
  removeItem(key) { this.#items.delete(key); }
}

test('decodes empty, legacy, current, corrupt and unsupported progress', () => {
  assert.deepEqual(decodeProgress(null, kinds), {
    status: 'empty',
    state: {
      v: 3, cards: {},
      meta: { newDay: -1, newCount: 0, knownPacks: [], days: {}, best: 0, themePick: null },
      marks: [], settings: { newPerDay: 15, kinds, slow: false }
    }
  });
  for (const [index, stored] of versions.entries()) {
    const decoded = decodeProgress(JSON.stringify(stored), kinds);
    assert.equal(decoded.status, 'ok');
    assert.equal(decoded.state.v, 3);
    assert.deepEqual(decoded.state.cards, migratedCards[index]);
    assert.equal(decoded.legacyVersion, stored.v < 3 ? stored.v : undefined);
    assert.equal(decoded.state.meta.migratedFrom, stored.v < 3 ? 2 : undefined);
  }
  for (const raw of ['{"v":', 'null', '3', '[]', '{"v":3,"meta":{"knownKinds":{}}}']) {
    assert.deepEqual(decodeProgress(raw, kinds), { status: 'corrupt', state: defaultState(kinds) });
  }
  assert.deepEqual(decodeProgress('{"v":99}', kinds), { status: 'unsupported', state: defaultState(kinds) });
});

test('normalization enables added kinds and preserves existing choices', () => {
  const stored = { meta: { knownKinds: ['vokabel'] }, settings: { kinds: [], slow: true }, marks: null };
  const state = normalizeState(stored, kinds);
  assert.deepEqual(state.settings, { newPerDay: 15, kinds: ['wendung'], slow: true });
  assert.deepEqual(state.meta.knownKinds, kinds);
  assert.deepEqual(state.marks, []);
  assert.deepEqual(stored.settings.kinds, []);
});

test('keeps the original raw backup for each legacy version', () => {
  const storage = new MemoryStorage();
  for (const stored of versions.slice(0, 2)) {
    const raw = JSON.stringify(stored, null, 2);
    const key = STORE_KEY + '.backup-v' + stored.v;
    storage.setItem(STORE_KEY, raw);
    const result = loadProgress(kinds, storage);
    assert.equal(result.status, 'ok');
    assert.equal(storage.getItem(key), raw);
    assert.equal(saveProgress(result.state, storage), true);
    assert.equal(storage.getItem(STORE_KEY), JSON.stringify(result.state));
    storage.setItem(STORE_KEY, raw + '\n');
    loadProgress(kinds, storage);
    assert.equal(storage.getItem(key), raw);
  }
});

test('recovers exact raw strings and keeps the three newest copies', ({ mock }) => {
  const storage = new MemoryStorage();
  mock.method(Date, 'now', () => 98);
  storage.setItem(STORE_KEY + '.backup-v1', 'legacy');
  const recoveries = ['{"v":', ' {"v":99} \n', 'null', '[]', 'false', '42'];
  for (const [index, raw] of recoveries.entries()) {
    storage.setItem(STORE_KEY, raw);
    const result = loadProgress(kinds, storage);
    assert.deepEqual(result, {
      state: defaultState(kinds), status: index === 1 ? 'unsupported' : 'corrupt', recoveryKey: recoveryPrefix + (98 + index)
    });
    assert.equal(storage.getItem(result.recoveryKey), raw);
    assert.equal(storage.getItem(STORE_KEY), raw);
    assert.equal(saveProgress(result.state, storage), true);
  }
  assert.equal(storage.length, 5);
  assert.deepEqual([101, 102, 103].map(time => storage.getItem(recoveryPrefix + time)), recoveries.slice(-3));
  assert.equal(storage.getItem(STORE_KEY + '.backup-v1'), 'legacy');
});

test('failed recovery makes subsequent saves read-only', ({ mock }) => {
  const storage = new MemoryStorage();
  const raw = ' {"v":99} \n';
  storage.setItem(STORE_KEY, raw);
  const write = mock.method(storage, 'setItem', () => { throw new Error('Quota exceeded'); });
  const result = loadProgress(kinds, storage);
  write.mock.restore();
  assert.deepEqual(result, { status: 'unsupported', state: defaultState(kinds) });
  assert.equal(saveProgress(result.state, storage), false);
  assert.equal(storage.getItem(STORE_KEY), raw);
  assert.equal(saveProgress(result.state, new MemoryStorage()), true);
});

test('save returns false on quota errors', ({ mock }) => {
  const storage = new MemoryStorage();
  const raw = '{"v":3,"cards":{}}';
  storage.setItem(STORE_KEY, raw);
  mock.method(storage, 'setItem', () => { throw new Error('Quota exceeded'); });
  assert.equal(saveProgress(defaultState(kinds), storage), false);
  assert.equal(storage.getItem(STORE_KEY), raw);
});

test('copies the raw current progress before an import', () => {
  const storage = new MemoryStorage();
  const key = STORE_KEY + '.before-import';
  assert.equal(backupBeforeImport(storage), true);
  assert.equal(storage.getItem(key), null);
  storage.setItem(key, 'previous copy');
  const raw = ' {"v":3,"cards":{}} \n';
  storage.setItem(STORE_KEY, raw);
  assert.equal(backupBeforeImport(storage), true);
  assert.equal(storage.getItem(key), raw);
});

test('backup decoding accepts supported versions and rejects invalid envelopes and versions', () => {
  const backup = state => JSON.stringify({ app: 'calichino', state });
  for (const [index, stored] of versions.entries()) {
    const decoded = decodeBackup(backup(stored), kinds);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.state.v, 3);
    assert.deepEqual(decoded.state.cards, migratedCards[index]);
  }
  assert.deepEqual(decodeBackup('bad json', kinds), { ok: false, reason: 'json' });
  for (const text of ['null', '{}', backup({ v: 3 }), backup({ v: 3, cards: null }),
    backup({ v: 3, cards: {}, meta: { knownKinds: {} } }), JSON.stringify({ app: 'other', state: versions[2] })]) {
    assert.deepEqual(decodeBackup(text, kinds), { ok: false, reason: 'format' });
  }
  assert.deepEqual(decodeBackup(backup({ v: 99, cards: {} }), kinds), { ok: false, reason: 'version' });
});

test('backup encoding preserves the JSON envelope and indentation', () => {
  const state = defaultState(kinds);
  const exported = '2026-01-15T09:00:00.000Z';
  assert.equal(encodeBackup(state, '1.2.3', new Date(exported)), JSON.stringify({
    app: 'calichino', version: '1.2.3', exported, state
  }, null, 1));
});
