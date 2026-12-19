import { isTestProfile } from '../storage/profile.mjs';
import { localISO } from '../storage/log-store.mjs';
import { postUpload, retryAfterMs } from './delivery-state.mjs';

// ---------- v1.12.17: automatic log upload to the owner's own webspace (only that URL) ----------
// At most one successful upload per local day, only when online, only log entries newer than the last
// successful upload. Fails silently. The key is write-only (the server stores only its hash).
const UPLOAD_URL = 'https://wangenrot.de/calichino/api/log.php';
const UP_MARK_KEY = 'calichino.log.uploaded';      // high-water mark {mode, seq}
const UP_DAY_KEY = 'calichino.log.uploadDay';      // local day of the last successful upload
const UP_RETRY_KEY = 'calichino.log.uploadRetryAt'; // after 429: epoch ms before which we do not try again
const UP_CHUNK_BYTES = 400 * 1024;

// log entries in storage order, each with a comparable sequence number (IndexedDB key or localStorage counter)
function uploadEntries(all, mode) {
  if (mode === 'idb') return all.filter(e => e && typeof e.k === 'number').map(e => ({ seq: e.k, ev: e }));
  let run = 0; const out = [];
  all.forEach(e => { if (!e) return; if (typeof e.k === 'number') run = e.k; else run++; out.push({ seq: run, ev: e }); });
  return out;
}

export function createLogUpload({ delivery, logStore, appVersion, uploadsBlocked = isTestProfile }) {
  const { state, load, store, now, currentDate, isOnline, originAllowed, getFetch, deviceId, autoUploadEnabled } = delivery;

  function localDay() { return localISO(currentDate()).slice(0, 10); }
  function uploadMark() { try { return JSON.parse(load(UP_MARK_KEY) || 'null'); } catch (e) { return null; } }

  function uploadBody(entries) {
    return JSON.stringify({
      app_version: appVersion,
      device_id: deviceId(),
      sent_at: localISO(currentDate()),
      entries: entries.map(x => { const o = Object.assign({}, x.ev); delete o.k; return o; })
    });
  }
  // split into chunks whose JSON body stays <= limit bytes (a single huge entry goes alone)
  function uploadChunks(list, limit) {
    const chunks = []; let cur = [], size = 0;
    const overhead = new TextEncoder().encode(uploadBody([])).length;
    list.forEach(x => {
      const one = new TextEncoder().encode(JSON.stringify(Object.assign({}, x.ev, { k: undefined }))).length + 1;
      if (cur.length && overhead + size + one > limit) { chunks.push(cur); cur = []; size = 0; }
      cur.push(x); size += one;
    });
    if (cur.length) chunks.push(cur);
    return chunks;
  }
  function uploadAllowed(now) {
    if (uploadsBlocked()) return false;
    if (!autoUploadEnabled()) return false;
    if (!isOnline()) return false;
    // the server accepts only the app's own origin; on localhost / tests nothing is sent (no failed request, no console noise)
    if (!originAllowed()) return false;
    if (load(UP_DAY_KEY) === localDay()) return false;
    const retry = +load(UP_RETRY_KEY) || 0;
    if (retry > now) return false;
    return true;
  }
  // runs one upload round; resolves with a short status string (for tests), never throws, never shows UI
  async function maybeUploadLog(reason) {
    if (!uploadAllowed(now())) return 'skipped';
    if (state.busy) return 'busy';
    state.busy = true;
    try {
      const all = await logStore.listAll();
      if (uploadsBlocked() || !autoUploadEnabled()) return 'skipped';
      const mode = logStore.mode;
      const mark = uploadMark();
      const since = mark && mark.mode === mode ? mark.seq : 0;
      const fresh = uploadEntries(all, mode).filter(x => x.seq > since);
      if (!fresh.length) return 'nothing-new';
      const doFetch = getFetch();
      let sent = 0;
      for (const chunk of uploadChunks(fresh, UP_CHUNK_BYTES)) {
        if (uploadsBlocked()) return sent ? 'partial' : 'skipped';
        let res;
        try {
          res = await postUpload(doFetch, UPLOAD_URL, uploadBody(chunk));
        } catch (e) { return sent ? 'partial' : 'network'; }   // offline again: next online moment
        if (!autoUploadEnabled()) return sent ? 'partial' : 'skipped';
        if (res.status === 201) {
          store(UP_MARK_KEY, JSON.stringify({ mode, seq: chunk[chunk.length - 1].seq }));
          sent++;
          continue;
        }
        if (res.status === 429) { store(UP_RETRY_KEY, String(now() + retryAfterMs(res, now))); return sent ? 'partial' : 'rate'; }
        return sent ? 'partial' : 'error';   // 400/401/413/...: try again on a later trigger, no tight loop
      }
      store(UP_DAY_KEY, localDay());
      store(UP_RETRY_KEY, null);
      return 'ok';
    } catch (e) { return 'error'; }
    finally { state.busy = false; }
  }

  return { run: maybeUploadLog, allowed: uploadAllowed, chunks: uploadChunks, entries: uploadEntries,
    body: uploadBody, deviceId, state, url: UPLOAD_URL, appVersion: () => appVersion, get mode() { return logStore.mode; } };
}
