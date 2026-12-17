import { APP_VERSION } from '../version.mjs';
import { decodeLegacyV3, decodeProgress, defaultState, encodeProgress, legacySignature } from './progress-codec.mjs';

export const STORE_KEY = 'calichino.progress.v2';
export const LEGACY_KEY = 'calichino.state.v1';
const PRE_V2_KEY = LEGACY_KEY + '.pre-v2';
const sessions = new WeakMap();

function recoverRaw(storage, raw, sourceKey, write = (key, value) => storage.setItem(key, value)) {
  const prefix = sourceKey + '.recovery-';
  const timestamp = key => Number(key.slice(prefix.length));
  const older = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(prefix) && Number.isSafeInteger(timestamp(key))) older.push(key);
  }
  older.sort((a, b) => timestamp(b) - timestamp(a));
  const now = Date.now();
  const key = prefix + (older.length ? Math.max(now, timestamp(older[0]) + 1) : now);
  write(key, raw);
  return {
    key,
    prune() {
      try { older.slice(2).forEach(oldKey => storage.removeItem(oldKey)); } catch {}
    }
  };
}

function recover(storage, raw, sourceKey, session) {
  try {
    const copy = recoverRaw(storage, raw, sourceKey);
    copy.prune();
    return copy.key;
  } catch {
    session.readOnly = true;
  }
}

function sameState(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameState(a[key], b[key]));
}

function migrateLegacy(storage, kinds, session, legacy, legacyRaw, legacySig, raw) {
  const originals = new Map();
  const write = (key, value) => {
    originals.set(key, storage.getItem(key));
    storage.setItem(key, value);
  };
  let copy;
  let verified;
  try {
    if (storage.getItem(PRE_V2_KEY) !== legacyRaw) write(PRE_V2_KEY, legacyRaw);
    if (raw !== null) copy = recoverRaw(storage, raw, STORE_KEY, write);

    const candidate = encodeProgress(legacy.state, {
      revision: session.revision + 1, appVersion: session.appVersion, now: Date.now(), legacySig
    });
    verified = decodeProgress(candidate, kinds);
    if (verified.status !== 'ok' || !sameState(legacy.state, verified.state)) throw new Error('Invalid migration');
    write(STORE_KEY, candidate);
    if (storage.getItem(STORE_KEY) !== candidate) throw new Error('Migration readback mismatch');
  } catch {
    // Storage writes are synchronous. Undo the touched keys in reverse order,
    // leaving existing recovery copies alone until the new progress is verified.
    for (const [key, original] of [...originals].reverse()) {
      try {
        if (original === null) storage.removeItem(key);
        else storage.setItem(key, original);
      } catch {}
    }
    session.useLegacy = true;
    return { ...legacy, readOnly: false, migrationFailed: true };
  }

  copy?.prune();
  session.revision = verified.revision;
  session.legacySig = legacySig;
  return { ...verified, migrated: true, ...(copy && { recoveryKey: copy.key }) };
}

export function loadProgress(kinds, storage, appVersion = APP_VERSION) {
  const session = { appVersion, revision: 0 };
  let legacyRaw, raw;
  try {
    storage = storage ?? globalThis.localStorage;
    legacyRaw = storage.getItem(LEGACY_KEY);
    raw = storage.getItem(STORE_KEY);
  } catch {
    if (storage) sessions.set(storage, { ...session, readOnly: true });
    return { state: defaultState(kinds), status: 'corrupt' };
  }

  const primary = decodeProgress(raw, kinds);
  session.revision = primary.revision ?? 0;
  session.legacySig = primary.legacySig;
  sessions.set(storage, session);

  let legacy, legacyRecoveryKey;
  if (legacyRaw !== null) {
    const legacySig = legacySignature(legacyRaw);
    if (raw === null || primary.legacySig !== legacySig) {
      legacy = decodeLegacyV3(legacyRaw, kinds);
      if (legacy.status === 'ok') return migrateLegacy(storage, kinds, session, legacy, legacyRaw, legacySig, raw);
      legacyRecoveryKey = recover(storage, legacyRaw, LEGACY_KEY, session);
    }
  }

  if (primary.status === 'ok' || raw === null) {
    return { ...(raw === null && legacy ? legacy : primary), ...(legacyRecoveryKey && { recoveryKey: legacyRecoveryKey }) };
  }

  const recoveryKey = recover(storage, raw, STORE_KEY, session) ?? legacyRecoveryKey;
  legacy ??= decodeLegacyV3(legacyRaw, kinds);
  return { ...primary, ...(legacy.status === 'ok' && { state: legacy.state }), ...(recoveryKey && { recoveryKey }) };
}

export function saveProgress(state, storage) {
  try {
    storage = storage ?? globalThis.localStorage;
    let session = sessions.get(storage);
    if (!session) {
      const { revision = 0, legacySig } = decodeProgress(storage.getItem(STORE_KEY), []);
      session = { appVersion: APP_VERSION, revision, legacySig };
    }
    if (session.readOnly) return false;
    if (session.useLegacy) {
      storage.setItem(LEGACY_KEY, JSON.stringify(state));
    } else {
      const revision = session.revision + 1;
      if (!Number.isSafeInteger(revision)) return false;
      storage.setItem(STORE_KEY, encodeProgress(state, {
        revision, appVersion: session.appVersion, now: Date.now(), legacySig: session.legacySig
      }));
      session.revision = revision;
      sessions.set(storage, session);
    }
    return true;
  } catch { return false; }
}

export function backupBeforeImport(storage) {
  try {
    storage = storage ?? globalThis.localStorage;
    const raw = storage.getItem(STORE_KEY);
    if (raw !== null) storage.setItem(STORE_KEY + '.before-import', raw);
    return true;
  } catch { return false; }
}
