import { decodeProgress, defaultState } from './progress-codec.mjs';

export const STORE_KEY = 'calichino.state.v1';
const RECOVERY_PREFIX = STORE_KEY + '.recovery-';
const readOnly = new WeakSet();

function recoverRaw(storage, raw) {
  const timestamp = key => Number(key.slice(RECOVERY_PREFIX.length));
  const older = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(RECOVERY_PREFIX) && Number.isSafeInteger(timestamp(key))) older.push(key);
  }
  older.sort((a, b) => timestamp(b) - timestamp(a));
  const now = Date.now();
  const recoveryKey = RECOVERY_PREFIX + (older.length ? Math.max(now, timestamp(older[0]) + 1) : now);
  storage.setItem(recoveryKey, raw);
  try { older.slice(2).forEach(key => storage.removeItem(key)); } catch {}
  return recoveryKey;
}

export function loadProgress(kinds, storage) {
  let raw;
  try {
    storage = storage ?? globalThis.localStorage;
    raw = storage.getItem(STORE_KEY);
  } catch {
    if (storage) readOnly.add(storage);
    return { state: defaultState(kinds), status: 'corrupt' };
  }

  const { state, status, legacyVersion } = decodeProgress(raw, kinds);
  if (legacyVersion) {
    const key = STORE_KEY + '.backup-v' + legacyVersion;
    try { if (!storage.getItem(key)) storage.setItem(key, raw); } catch {}
  }
  if (status !== 'corrupt' && status !== 'unsupported') return { state, status };

  try {
    return { state, status, recoveryKey: recoverRaw(storage, raw) };
  } catch {
    readOnly.add(storage);
    return { state, status };
  }
}

export function saveProgress(state, storage) {
  try {
    storage = storage ?? globalThis.localStorage;
    if (readOnly.has(storage)) return false;
    storage.setItem(STORE_KEY, JSON.stringify(state));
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
