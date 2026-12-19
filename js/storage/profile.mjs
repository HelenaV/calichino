const PROFILE_KEY = 'calichino.activeProfile';
const REAL_PREFIX = 'calichino.';
const TEST_PREFIX = 'calichino.test.';

export function getActiveProfile(storage) {
  try {
    return (storage ?? globalThis.localStorage).getItem(PROFILE_KEY) === 'test' ? 'test' : 'real';
  } catch {
    return 'real';
  }
}

export function isTestProfile() {
  return getActiveProfile() === 'test';
}

export function setActiveProfile(profile) {
  if (profile !== 'real' && profile !== 'test') throw new TypeError('Invalid profile');
  globalThis.localStorage.setItem(PROFILE_KEY, profile);
}

export function storageKey(baseKey, profile = getActiveProfile()) {
  return profile === 'test' && baseKey.startsWith(REAL_PREFIX)
    ? TEST_PREFIX + baseKey.slice(REAL_PREFIX.length) : baseKey;
}

export function clearTestProfileStorage() {
  const storage = globalThis.localStorage;
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (key?.startsWith(TEST_PREFIX)) storage.removeItem(key);
  }
}
