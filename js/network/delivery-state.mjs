const UPLOAD_KEY = 'af36a98e02ba3533013f9d68b7aa4849332726f1e6a73529';
const UP_DEVICE_KEY = 'calichino_device_id';
const UP_AUTO_KEY = 'calichino.log.autoUpload';

export function createDeliveryState({ getStorage, fetch, now, currentDate, randomUUID, random, isOnline, getOrigin }) {
  const state = { busy: false, fetch: null };

  function store(k, v) { try { if (v == null) getStorage().removeItem(k); else getStorage().setItem(k, String(v)); } catch (e) {} }
  function load(k) { try { return getStorage().getItem(k); } catch (e) { return null; } }
  function autoUploadEnabled() { return load(UP_AUTO_KEY) !== '0'; }
  function deviceId() {
    let id = load(UP_DEVICE_KEY);
    if (!id || !/^[A-Za-z0-9._-]{4,100}$/.test(id)) {
      try { id = randomUUID(); } catch (e) { id = 'd-' + now().toString(36) + '-' + random().toString(36).slice(2, 10); }
      store(UP_DEVICE_KEY, id);
    }
    return id;
  }

  function setAutoUploadEnabled(enabled) { store(UP_AUTO_KEY, enabled ? '1' : '0'); }
  function originAllowed() { return getOrigin() === 'https://helenav.github.io' || state.allowLocal; }
  function getFetch() { return state.fetch || fetch; }

  return { state, load, store, now, currentDate, isOnline, originAllowed, getFetch, deviceId,
    autoUploadEnabled, setAutoUploadEnabled };
}

export function postUpload(fetch, url, body) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Calichino-Key': UPLOAD_KEY },
    body,
    cache: 'no-store',
    keepalive: false
  });
}

export function retryAfterMs(res, now) {
  const h = res && res.headers && res.headers.get ? res.headers.get('Retry-After') : null;
  let ms = 0;
  if (h) { const n = Number(h); ms = isFinite(n) ? n * 1000 : (Date.parse(h) - now()); }
  return Math.max(60000, isFinite(ms) ? ms : 0, 0);
}
