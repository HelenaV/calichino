import { getActiveProfile, storageKey } from './profile.mjs';

const REPORT_STORE = 'reports';
const REPORT_LS_KEY = 'calichino.reports';
const REPORT_LIMIT = 200;

function readReportFallback(raw) {
  try {
    const all = JSON.parse(raw);
    return Array.isArray(all) ? all.filter(r => r && typeof r.id === 'string') : [];
  } catch (e) { return []; }
}
export function capReports(all) {
  return all.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).slice(-REPORT_LIMIT);
}

export function createReportStore({ getIndexedDB, getStorage, profile = getActiveProfile() }) {
  const reportKey = storageKey(REPORT_LS_KEY, profile);
  let reportDb;

  function loadFallback() {
    try { return getStorage().getItem(reportKey); } catch (e) { return null; }
  }

  function openReportDb() {
    if (!reportDb) reportDb = new Promise(resolve => {
      try {
        const indexedDB = profile === 'test' ? null : getIndexedDB();
        if (!indexedDB) return resolve(null);
        const req = indexedDB.open('calichino-reports', 1);
        req.onupgradeneeded = () => req.result.createObjectStore(REPORT_STORE, { keyPath: 'id' });
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => { db.close(); reportDb = null; };
          resolve(db);
        };
        req.onerror = req.onblocked = () => resolve(null);
      } catch (e) { resolve(null); }
    });
    return reportDb;
  }
  // Commit each mutation atomically, including the cap and any reports saved while IndexedDB was down.
  async function accessReports(update, removeId) {
    const db = await openReportDb();
    if (db) try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(REPORT_STORE, 'readwrite');
        const store = tx.objectStore(REPORT_STORE);
        const req = store.getAll();
        let raw, reports;
        req.onsuccess = () => {
          try {
            // Preserve insertion order when several reports share a timestamp.
            const rows = req.result.sort((a, b) => a.order - b.order);
            const stored = new Map(rows.map(row => [row.id, row]));
            const merged = new Map(rows.map(row => [row.id, row.report]));
            raw = loadFallback();
            readReportFallback(raw).forEach(r => { if (!merged.has(r.id)) merged.set(r.id, r); });
            const all = [...merged.values()];
            reports = capReports(update ? update(all) : all);
            const keep = new Set(reports.map(r => r.id));
            for (const id of stored.keys()) if (!keep.has(id)) store.delete(id);
            let order = rows.length ? rows[rows.length - 1].order : 0;
            for (const report of reports) {
              const row = stored.get(report.id);
              if (row?.report !== report) store.put({ id: report.id, order: row?.order ?? ++order, report });
            }
          } catch (e) { tx.abort(); }
        };
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => {
          if (raw != null && loadFallback() === raw) {
            try { getStorage().removeItem(reportKey); } catch (e) {}
          }
          resolve(update ? true : reports);
        };
      });
    } catch (e) { /* try localStorage */ }
    const all = readReportFallback(loadFallback());
    if (!update) return capReports(all);
    // If an IndexedDB deletion failed, don't acknowledge a deletion from an empty fallback.
    if (db && removeId && !all.some(r => r.id === removeId)) return false;
    try {
      getStorage().setItem(reportKey, JSON.stringify(capReports(update(all))));
      return true;
    } catch (e) { return false; }
  }

  function list() { return accessReports(); }
  async function peek() { return (await list())[0]; }
  function enqueue(report) { return accessReports(all => [...all.filter(r => r.id !== report.id), report]); }
  function remove(id) { return accessReports(all => all.filter(r => r.id !== id), id); }
  function clear() { return accessReports(() => []); }

  return { list, peek, enqueue, remove, clear };
}
