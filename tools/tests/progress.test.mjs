import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decodeBackup, decodeLegacyV3, decodeProgress, defaultState, encodeBackup, encodeProgress, legacySignature, normalizeState
} from '../../js/storage/progress-codec.mjs';
import { LEGACY_KEY, STORE_KEY, backupBeforeImport, loadProgress, saveProgress } from '../../js/storage/progress.mjs';

const kinds = ['vokabel', 'wendung', 'konjugation', 'synonym', 'literatur'];
const appVersion = '1.12.33';
const now = Date.parse('2026-01-15T09:00:00.000Z');
const preV2 = LEGACY_KEY + '.pre-v2';
const recoveryPrefix = STORE_KEY + '.recovery-';
const planDefaults = { dailyGoalMinutes: 10, activePack: null, packs: {}, history: false };

const legacy = {
  v: 3,
  cards: {
    'w-el-exito': {
      p: { s: 4, d: 20470, seen: 20459, lr: 20467, r: 5, l: 1, nm: 1, cl: 0 },
      a: { s: 2, d: 20469, seen: 20463, lr: 20466, r: 2, l: 1, nm: 0, cl: 1, q: 1 }
    },
    'c-chivo': { p: { x: 1, xd: 20444 }, a: { x: 1, xd: 20464 } },
    'e-a-lo-mejor': { p: { q: 1 } }
  },
  meta: {
    newDay: 20468, newCount: 8, knownPacks: ['wortschatz-01', 'caliche-01'], knownKinds: kinds,
    days: { 20466: { n: 1, r: 1 }, 20467: { n: 1 }, 20468: { n: 1, r: 1 } }, best: 12,
    themePick: { day: 20468, id: 'planes' }, introSeen: { signal: 20450 }, builds: 21, flips: 14, spoke: 4,
    migratedFrom: 2, extra: { 'qué': [0, false, null, { value: '好き' }] }
  },
  marks: [{ k: 'w-el-exito|1', id: 'w-el-exito', es: 'Tuvo éxito.', de: 'Es war erfolgreich.', term: 'el éxito', t: now }],
  settings: { newPerDay: 25, kinds: ['vokabel', 'wendung', 'literatur'], slow: true, extra: { speechRate: 0.8 } },
  extra: ['preserve top-level data']
};
const withOnboardingMigration = state => ({
  ...state,
  meta: { ...state.meta, onboardingDone: true },
  settings: { ...state.settings, locale: 'de', tts: true }
});
const legacyRaw = JSON.stringify(legacy, null, 2) + '\n';
const currentRaw = (state = legacy, options = {}) => encodeProgress(state, { appVersion, now, revision: 1, ...options });

class MemoryStorage {
  #items = new Map();

  get length() { return this.#items.size; }
  key(index) { return [...this.#items.keys()][index] ?? null; }
  getItem(key) { return this.#items.get(key) ?? null; }
  setItem(key, value) { this.#items.set(key, String(value)); }
  removeItem(key) { this.#items.delete(key); }
  snapshot() { return Object.fromEntries(this.#items); }
}

test('migrates real v3 data losslessly after taking a safety copy', ({ mock }) => {
  const storage = new MemoryStorage();
  mock.method(Date, 'now', () => now);
  storage.setItem(LEGACY_KEY, legacyRaw);
  const write = mock.method(storage, 'setItem');
  const loaded = loadProgress(kinds, storage, appVersion);
  const { plan, ...state } = loaded.state;

  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.migrated, true);
  assert.equal(loaded.revision, 1);
  assert.equal(loaded.legacySig, legacySignature(legacyRaw));
  assert.deepEqual(state, withOnboardingMigration(legacy));
  assert.deepEqual(plan, planDefaults);
  assert.equal(storage.getItem(LEGACY_KEY), legacyRaw);
  assert.equal(storage.getItem(preV2), legacyRaw);
  assert.deepEqual(write.mock.calls.map(call => call.arguments[0]), [preV2, STORE_KEY]);
  const stored = storage.getItem(STORE_KEY);
  const { v, ...data } = withOnboardingMigration(legacy);
  assert.deepEqual(JSON.parse(stored), {
    format: 'calichino.progress', schemaVersion: 2, revision: 1, savedAt: now,
    appVersion, legacySig: legacySignature(legacyRaw), state: { ...data, plan: planDefaults }
  });
  assert.deepEqual(decodeProgress(stored, kinds).state, loaded.state);

  const reloaded = loadProgress(kinds, storage, appVersion);
  assert.equal(reloaded.migrated, undefined);
  assert.deepEqual(reloaded.state, loaded.state);
  assert.equal(write.mock.callCount(), 2);
  assert.equal(storage.getItem(STORE_KEY), stored);
});

test('a rewritten legacy key migrates again and saves advance the revision', () => {
  const storage = new MemoryStorage();
  storage.setItem(LEGACY_KEY, legacyRaw);
  const first = loadProgress(kinds, storage, appVersion);
  first.state.settings.newPerDay = 30;
  assert.equal(saveProgress(first.state, storage), true);
  const previous = storage.getItem(STORE_KEY);
  assert.equal(JSON.parse(previous).revision, 2);
  assert.equal(loadProgress(kinds, storage).state.settings.newPerDay, 30);

  const rewritten = JSON.stringify({ ...legacy, settings: { ...legacy.settings, newPerDay: 12 } });
  storage.setItem(LEGACY_KEY, rewritten);
  const next = loadProgress(kinds, storage, appVersion);
  assert.equal(next.migrated, true);
  assert.equal(next.revision, 3);
  assert.equal(next.state.settings.newPerDay, 12);
  assert.equal(next.legacySig, legacySignature(rewritten));
  assert.equal(storage.getItem(preV2), rewritten);
  assert.equal(storage.getItem(LEGACY_KEY), rewritten);
  assert.ok(next.recoveryKey.startsWith(recoveryPrefix));
  assert.equal(storage.getItem(next.recoveryKey), previous);
  assert.equal(saveProgress(next.state, storage), true);
  assert.equal(saveProgress(next.state, storage), true);
  const saved = JSON.parse(storage.getItem(STORE_KEY));
  assert.equal(saved.revision, 5);
  assert.equal(saved.legacySig, next.legacySig);
  assert.equal(saved.appVersion, appVersion);
  assert.equal(storage.getItem(LEGACY_KEY), rewritten);
});

test('failed migration writes roll back and the session keeps saving legacy v3', ({ mock }) => {
  const storage = new MemoryStorage();
  storage.setItem(LEGACY_KEY, legacyRaw);
  storage.setItem(preV2, 'previous pre-v2 copy');
  storage.setItem(STORE_KEY, currentRaw(legacy, { revision: 7 }));
  for (const time of [1, 2, 3]) storage.setItem(recoveryPrefix + time, 'earlier copy ' + time);
  const before = storage.snapshot();
  const setItem = storage.setItem.bind(storage);
  const write = mock.method(storage, 'setItem', (key, value) => {
    if (key === STORE_KEY) throw new Error('Quota exceeded');
    setItem(key, value);
  });

  const loaded = loadProgress(kinds, storage, appVersion);
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.migrationFailed, true);
  assert.equal(loaded.readOnly, false);
  assert.deepEqual(loaded.state, { ...withOnboardingMigration(legacy), plan: planDefaults });
  assert.deepEqual(storage.snapshot(), before);
  write.mock.restore();

  loaded.state.settings.newPerDay = 10;
  assert.equal(saveProgress(loaded.state, storage), true);
  assert.deepEqual(JSON.parse(storage.getItem(LEGACY_KEY)), loaded.state);
  assert.equal(storage.getItem(STORE_KEY), before[STORE_KEY]);
  assert.equal(storage.getItem(preV2), before[preV2]);
  assert.equal(loadProgress(kinds, storage, appVersion).revision, 8);
});

test('a failed first migration or a mismatched readback leaves prior storage intact', ({ mock }) => {
  for (const fault of ['safety copy', 'readback']) {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_KEY, legacyRaw);
    const before = storage.snapshot();
    const setItem = storage.setItem.bind(storage);
    const write = mock.method(storage, 'setItem', (key, value) => {
      if (fault === 'safety copy' && key === preV2) throw new Error('Quota exceeded');
      setItem(key, fault === 'readback' && key === STORE_KEY ? 'mangled readback' : value);
    });
    const loaded = loadProgress(kinds, storage, appVersion);
    assert.equal(loaded.migrationFailed, true);
    assert.deepEqual(storage.snapshot(), before);
    write.mock.restore();
  }
});

test('corrupt v2 is recovered and a decodable legacy state is used', () => {
  const storage = new MemoryStorage();
  const corruptRaw = ' {"format":"calichino.progress","state":\n';
  storage.setItem(STORE_KEY, corruptRaw);
  storage.setItem(LEGACY_KEY, legacyRaw);
  const migrated = loadProgress(kinds, storage);
  assert.deepEqual(migrated.state, { ...withOnboardingMigration(legacy), plan: planDefaults });
  assert.equal(migrated.migrated, true);
  assert.equal(storage.getItem(migrated.recoveryKey), corruptRaw);

  const corruptEnvelope = JSON.stringify({ ...JSON.parse(storage.getItem(STORE_KEY)), state: null });
  storage.setItem(STORE_KEY, corruptEnvelope);
  const fallback = loadProgress(kinds, storage);
  assert.equal(fallback.status, 'corrupt');
  assert.equal(fallback.migrated, undefined);
  assert.deepEqual(fallback.state, migrated.state);
  assert.equal(storage.getItem(fallback.recoveryKey), corruptEnvelope);
  assert.equal(storage.getItem(STORE_KEY), corruptEnvelope);
});

test('v1 and v2 legacy payloads are unsupported and recovered without replacing valid v2', () => {
  const storage = new MemoryStorage();
  for (const version of [1, 2]) {
    const raw = ' ' + JSON.stringify({ v: version, cards: {} }) + '\n';
    storage.setItem(LEGACY_KEY, raw);
    const loaded = loadProgress(kinds, storage);
    assert.equal(loaded.status, 'unsupported');
    assert.deepEqual(loaded.state, defaultState(kinds));
    assert.ok(loaded.recoveryKey.startsWith(LEGACY_KEY + '.recovery-'));
    assert.equal(storage.getItem(loaded.recoveryKey), raw);
    assert.equal(storage.getItem(STORE_KEY), null);
    assert.equal(storage.getItem(preV2), null);
  }

  const saved = currentRaw(legacy);
  storage.setItem(STORE_KEY, saved);
  const loaded = loadProgress(kinds, storage);
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.migrated, undefined);
  assert.deepEqual(loaded.state, { ...withOnboardingMigration(legacy), plan: planDefaults });
  assert.equal(storage.getItem(loaded.recoveryKey), storage.getItem(LEGACY_KEY));
  assert.equal(storage.getItem(STORE_KEY), saved);
});

test('recovers exact raw strings and keeps the three newest copies', ({ mock }) => {
  const storage = new MemoryStorage();
  mock.method(Date, 'now', () => 98);
  const recoveries = ['{"state":', ' {"schemaVersion":99} \n', 'null', '[]', 'false', '42'];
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
  assert.equal(storage.length, 4);
  assert.deepEqual([101, 102, 103].map(time => storage.getItem(recoveryPrefix + time)), recoveries.slice(-3));
});

test('failed recovery makes subsequent saves on that storage read-only', ({ mock }) => {
  const storage = new MemoryStorage();
  const raw = ' {"schemaVersion":99} \n';
  storage.setItem(STORE_KEY, raw);
  const write = mock.method(storage, 'setItem', () => { throw new Error('Quota exceeded'); });
  const result = loadProgress(kinds, storage);
  write.mock.restore();
  assert.deepEqual(result, { status: 'unsupported', state: defaultState(kinds) });
  assert.equal(saveProgress(result.state, storage), false);
  assert.equal(storage.getItem(STORE_KEY), raw);
  assert.equal(saveProgress(result.state, new MemoryStorage()), true);
});

test('a failed save leaves the current revision and data intact', ({ mock }) => {
  const storage = new MemoryStorage();
  const raw = currentRaw(legacy, { revision: 21 });
  storage.setItem(STORE_KEY, raw);
  const { state } = loadProgress(kinds, storage, appVersion);
  const write = mock.method(storage, 'setItem', () => { throw new Error('Quota exceeded'); });
  assert.equal(saveProgress(state, storage), false);
  assert.equal(storage.getItem(STORE_KEY), raw);
  write.mock.restore();
  assert.equal(saveProgress(state, storage), true);
  assert.equal(JSON.parse(storage.getItem(STORE_KEY)).revision, 22);
});

test('copies the raw v2 progress before an import', () => {
  const storage = new MemoryStorage();
  const key = STORE_KEY + '.before-import';
  storage.setItem(LEGACY_KEY, legacyRaw);
  assert.equal(backupBeforeImport(storage), true);
  assert.equal(storage.getItem(key), null);
  storage.setItem(key, 'previous copy');
  const raw = ' ' + currentRaw() + '\n';
  storage.setItem(STORE_KEY, raw);
  assert.equal(backupBeforeImport(storage), true);
  assert.equal(storage.getItem(key), raw);
});

test('codec round-trips metadata, unknown side keys and plan keys with defaults', () => {
  const state = structuredClone(legacy);
  Object.assign(state.cards['w-el-exito'].p, { h: [[20460, 0]], stage: 'future', extra: { value: false } });
  state.plan = { dailyGoalMinutes: 12, packs: { custom: { target: 10 } }, future: ['keep'] };
  const legacySig = legacySignature(legacyRaw);
  const raw = currentRaw(state, { revision: 42, legacySig });
  assert.equal(Object.hasOwn(JSON.parse(raw).state, 'v'), false);
  assert.deepEqual(decodeProgress(raw, kinds), {
    status: 'ok', state: { ...withOnboardingMigration(state), plan: { ...planDefaults, ...state.plan, dailyGoalMinutes: 10 } }, revision: 42, legacySig
  });
  assert.notEqual(legacySig, legacySignature(legacyRaw.trim()));
  assert.equal(legacySignature('hello'), '4f9f2cab');
});

test('preserves the active pack and study history through legacy migration and subsequent v2 saves', () => {
  const storage = new MemoryStorage();
  const state = structuredClone(legacy);
  state.plan = { dailyGoalMinutes: 5, activePack: 'planes' };
  state.meta.days[20468].sec = 260;
  const raw = JSON.stringify(state);
  storage.setItem(LEGACY_KEY, raw);
  const loaded = loadProgress(kinds, storage);
  assert.equal(loaded.migrated, true);
  assert.deepEqual(loaded.state, { ...withOnboardingMigration(state), plan: { ...planDefaults, ...state.plan } });
  loaded.state.meta.days[20468].sec += 40;
  loaded.state.meta.days[20468].answered = 2;
  assert.equal(saveProgress(loaded.state, storage), true);
  assert.deepEqual(loadProgress(kinds, storage).state, loaded.state);
  assert.equal(storage.getItem(LEGACY_KEY), raw);
  assert.equal(storage.getItem(preV2), raw);
});

test('codec classifies empty, corrupt and unsupported data', () => {
  for (const decode of [decodeProgress, decodeLegacyV3]) {
    assert.deepEqual(decode(null, kinds), { status: 'empty', state: defaultState(kinds) });
    for (const raw of ['{', 'null', '3', '[]']) {
      assert.deepEqual(decode(raw, kinds), { status: 'corrupt', state: defaultState(kinds) });
    }
  }
  assert.equal(decodeLegacyV3('{"v":3,"meta":{"knownKinds":{}}}', kinds).status, 'corrupt');
  assert.equal(decodeLegacyV3('{"v":99}', kinds).status, 'unsupported');
  assert.equal(decodeProgress(legacyRaw, kinds).status, 'unsupported');
  assert.equal(decodeProgress(JSON.stringify({ ...JSON.parse(currentRaw()), revision: -1 }), kinds).status, 'corrupt');
});

test('normalization enables added kinds and preserves existing choices and kind history', () => {
  const stored = { meta: { knownKinds: ['vokabel', 'custom'] }, settings: { kinds: [], slow: true }, marks: null };
  const state = normalizeState(stored, ['vokabel', 'wendung']);
  assert.deepEqual(state.settings, { newPerDay: 15, kinds: ['wendung'], slow: true, locale: 'de', tts: true });
  assert.deepEqual(state.meta.knownKinds, ['vokabel', 'custom', 'wendung']);
  assert.deepEqual(state.marks, []);
  assert.deepEqual(stored.settings.kinds, []);
});

test('decodes legacy and v2 backups and rejects invalid backup formats', () => {
  const legacyBackup = state => JSON.stringify({ app: 'calichino', version: appVersion, exported: new Date(now).toISOString(), state });
  const expected = { ok: true, state: { ...withOnboardingMigration(legacy), plan: planDefaults } };
  const newBackup = encodeBackup(legacy, appVersion, new Date(now));
  assert.deepEqual(decodeBackup(legacyBackup(legacy), kinds), expected);
  assert.deepEqual(decodeBackup(newBackup, kinds), expected);
  assert.deepEqual(JSON.parse(newBackup), {
    app: 'calichino', backupVersion: 2, appVersion, exportedAt: '2026-01-15T09:00:00.000Z',
    progress: JSON.parse(currentRaw(legacy, { revision: 0 }))
  });
  assert.deepEqual(decodeBackup('bad json', kinds), { ok: false, reason: 'json' });
  for (const raw of ['null', '{}', legacyBackup({ v: 3 }), legacyBackup({ ...legacy, cards: null }),
    legacyBackup({ ...legacy, meta: { knownKinds: {} } }), JSON.stringify({ ...JSON.parse(newBackup), progress: null })]) {
    assert.deepEqual(decodeBackup(raw, kinds), { ok: false, reason: 'format' });
  }
  for (const raw of [legacyBackup({ ...legacy, v: 1 }), legacyBackup({ ...legacy, v: 2 }),
    JSON.stringify({ ...JSON.parse(newBackup), backupVersion: 99 })]) {
    assert.deepEqual(decodeBackup(raw, kinds), { ok: false, reason: 'version' });
  }
});
