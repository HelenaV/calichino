import { encodeProgress, defaultState } from '../../js/storage/progress-codec.mjs';
import { LEGACY_KEY, STORE_KEY } from '../../js/storage/progress.mjs';

export async function seedReturningProfile(page) {
  const state = defaultState(['vokabel', 'wendung', 'konjugation', 'synonym', 'literatur']);
  state.meta.onboardingDone = true;
  state.settings.locale = 'de';
  const raw = encodeProgress(state, { now: 1, revision: 1, appVersion: '1.12.43' });
  await page.evaluateOnNewDocument((legacyKey, key, initial) => {
    if (location.protocol.startsWith('http') && !localStorage.getItem(key) && !localStorage.getItem(legacyKey)) {
      localStorage.setItem(key, initial);
    }
  }, LEGACY_KEY, STORE_KEY, raw);
}
