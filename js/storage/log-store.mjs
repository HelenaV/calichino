import { getActiveProfile, storageKey } from './profile.mjs';

const LOG_DB_NAME = 'calichino-log';
const LOG_STORE = 'events';
const LOG_MAX_EVENTS = 50000;
const LOG_MAX_DAYS = 90;
const LOG_LS_KEY = 'calichino.log.v1';
const LOG_LS_SEQ_KEY = 'calichino.log.lsSeq';

export function localISO(d) {
  d = d instanceof Date ? d : new Date();
  const pad = (n, w) => String(n).padStart(w || 2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) +
    '.' + pad(d.getMilliseconds(), 3) + sign + pad(Math.floor(Math.abs(off) / 60)) + ':' + pad(Math.abs(off) % 60);
}

export function createLogStore({ getIndexedDB, getStorage, getSessionId, currentDate, schedule, profile = getActiveProfile() }) {
  const logKey = storageKey(LOG_LS_KEY, profile);
  const sequenceKey = storageKey(LOG_LS_SEQ_KEY, profile);
  let db = null, mode = 'idb';
  let queue = [], writing = false, pruned = false;
  let resolveOpen;
  const opened = new Promise(r => { resolveOpen = r; });

  function open() {
    try {
      const indexedDB = profile === 'test' ? null : getIndexedDB();
      if (!indexedDB) return openFallback();
      const req = indexedDB.open(LOG_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(LOG_STORE)) {
          const st = database.createObjectStore(LOG_STORE, { keyPath: 'k', autoIncrement: true });
          st.createIndex('t', 't', { unique: false });
        }
      };
      req.onsuccess = () => { db = req.result; mode = 'idb'; resolveOpen(); flush(); };
      req.onerror = () => openFallback();
    } catch (e) { openFallback(); }
  }
  function openFallback() { mode = 'ls'; db = null; resolveOpen(); }

  function append(type, data) {
    try {
      if (!type) return;
      const ev = { t: localISO(currentDate()), type };
      if (data && typeof data === 'object') {
        Object.keys(data).forEach(k => { if (data[k] !== undefined) ev[k] = data[k]; });
      }
      const sid = getSessionId();
      if (sid && ev.sid == null) ev.sid = sid;
      queue.push(ev);
      flush();
    } catch (e) { /* never break the app */ }
  }
  function flush() {
    if (writing) return;
    if (mode === 'idb' && !db) return;
    writing = true;
    Promise.resolve().then(async () => {
      try {
        while (queue.length) {
          const batch = queue.splice(0, 80);
          if (mode === 'idb' && db) {
            await new Promise((res, rej) => {
              try {
                const tx = db.transaction(LOG_STORE, 'readwrite');
                const st = tx.objectStore(LOG_STORE);
                batch.forEach(ev => st.add(ev));
                tx.oncomplete = res;
                tx.onerror = () => { queue.unshift(...batch); rej(tx.error); };
                tx.onabort = () => { queue.unshift(...batch); rej(tx.error); };
              } catch (e) { queue.unshift(...batch); rej(e); }
            });
          } else {
            const arr = readFallback();
            stampFallbackSequence(arr, batch);
            arr.push(...batch);
            writeFallback(arr);
          }
        }
        if (!pruned) { pruned = true; await prune(); }
      } catch (e) {
        if (mode === 'idb') { mode = 'ls'; }
      } finally {
        writing = false;
        if (queue.length) flush();
      }
    }).catch(() => { writing = false; });
  }
  // v1.12.17: the localStorage fallback gets its own increasing number per event (like IndexedDB's key), so the upload
  // high-water mark also works there. Numbering continues after the highest number already stored.
  function stampFallbackSequence(arr, batch) {
    let seq = 0;
    try { seq = +getStorage().getItem(sequenceKey) || 0; } catch (e) {}
    arr.forEach(e => { if (e && typeof e.k === 'number' && e.k > seq) seq = e.k; });
    batch.forEach(e => { seq++; e.k = seq; });
    try { getStorage().setItem(sequenceKey, String(seq)); } catch (e) {}
  }
  function readFallback() {
    try {
      const arr = JSON.parse(getStorage().getItem(logKey) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function writeFallback(arr) {
    try {
      let out = arr, raw = JSON.stringify(out);
      while (raw.length > 3500000 && out.length > 200) {
        out = out.slice(Math.floor(out.length * 0.2));
        raw = JSON.stringify(out);
      }
      getStorage().setItem(logKey, raw);
    } catch (e) {
      try { getStorage().setItem(logKey, JSON.stringify(arr.slice(-Math.max(50, Math.floor(arr.length / 2))))); } catch (e2) {}
    }
  }
  function dayCut() {
    const d = currentDate();
    d.setDate(d.getDate() - LOG_MAX_DAYS);
    return localISO(d).slice(0, 10);
  }
  async function prune() {
    try {
      const cut = dayCut();
      if (mode === 'idb' && db) {
        await new Promise((res, rej) => {
          const tx = db.transaction(LOG_STORE, 'readwrite');
          const st = tx.objectStore(LOG_STORE);
          const req = st.openCursor();
          req.onsuccess = () => {
            const c = req.result;
            if (!c) return;
            const day = String(c.value && c.value.t || '').slice(0, 10);
            if (day && day < cut) { c.delete(); c.continue(); }
            else { /* later rows may still be older if mixed; keep scanning */ c.continue(); }
          };
          tx.oncomplete = res; tx.onerror = rej;
        });
        const n = await countRaw();
        if (n > LOG_MAX_EVENTS) {
          let left = n - LOG_MAX_EVENTS;
          await new Promise((res, rej) => {
            const tx = db.transaction(LOG_STORE, 'readwrite');
            const req = tx.objectStore(LOG_STORE).openCursor();
            req.onsuccess = () => {
              const c = req.result;
              if (c && left > 0) { c.delete(); left--; c.continue(); }
            };
            tx.oncomplete = res; tx.onerror = rej;
          });
        }
      } else {
        let arr = readFallback().filter(e => e && String(e.t || '').slice(0, 10) >= cut);
        if (arr.length > LOG_MAX_EVENTS) arr = arr.slice(arr.length - LOG_MAX_EVENTS);
        writeFallback(arr);
      }
    } catch (e) {}
  }
  function waitIdle() {
    return new Promise(res => {
      const tick = () => { if (!writing && !queue.length) res(); else schedule(tick, 20); };
      tick();
    });
  }
  async function listAll() {
    await opened; await waitIdle();
    try {
      if (mode === 'idb' && db) {
        return await new Promise((res, rej) => {
          const r = db.transaction(LOG_STORE, 'readonly').objectStore(LOG_STORE).getAll();
          r.onsuccess = () => res(r.result || []);
          r.onerror = () => rej(r.error);
        });
      }
    } catch (e) {}
    return readFallback();
  }
  async function countRaw() {
    try {
      if (mode === 'idb' && db) {
        return await new Promise((res, rej) => {
          const r = db.transaction(LOG_STORE, 'readonly').objectStore(LOG_STORE).count();
          r.onsuccess = () => res(r.result || 0);
          r.onerror = () => rej(r.error);
        });
      }
    } catch (e) {}
    return readFallback().length;
  }
  async function clear() {
    await opened;
    queue = [];
    try {
      if (db) {
        await new Promise((res, rej) => {
          const tx = db.transaction(LOG_STORE, 'readwrite');
          tx.objectStore(LOG_STORE).clear();
          tx.oncomplete = res; tx.onerror = rej;
        });
      }
    } catch (e) {}
    try { getStorage().removeItem(logKey); } catch (e) {}
  }

  function ready() { return opened.then(waitIdle); }

  return { open, append, listAll, countRaw, prune, clear, waitIdle, ready, get mode() { return mode; } };
}

function logSummary(events) {
  const answers = events.filter(e => e.type === 'answer' && e.mode !== 'place');
  const ok = answers.filter(e => e.ok).length;
  const days = new Set(events.map(e => String(e.t || '').slice(0, 10)).filter(Boolean));
  return {
    events: events.length,
    sessions: events.filter(e => e.type === 'session_start').length,
    answers: answers.length,
    correct: ok,
    accuracy: answers.length ? Math.round(1000 * ok / answers.length) / 10 : null,
    days: days.size,
    abandoned: events.filter(e => e.type === 'session_end' && e.reason && e.reason !== 'finished').length
  };
}

export function exportLogPayload(events, { appVersion, cards, date }) {
  const day = localISO(date).slice(0, 10);
  const clean = events.map(e => { const o = Object.assign({}, e); delete o.k; return o; });
  return {
    name: 'calichino-log-' + day + '.json',
    payload: {
      app: 'calichino',
      version: appVersion,
      exported: localISO(date),
      cards,
      summary: logSummary(clean),
      events: clean
    }
  };
}
