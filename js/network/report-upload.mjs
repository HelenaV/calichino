import { isTestProfile } from '../storage/profile.mjs';
import { localISO } from '../storage/log-store.mjs';
import { postUpload, retryAfterMs } from './delivery-state.mjs';

const REPORT_URL = 'https://wangenrot.de/calichino/api/report.php';
const REPORT_RETRY_KEY = 'calichino.report.uploadRetryAt';

export function encodeReportBody(report, { appVersion, deviceId, sentAt }) {
  return JSON.stringify({ app_version: appVersion, device_id: deviceId, sent_at: sentAt, report_id: report.id, report });
}

export function createReportUpload({ delivery, reportStore, appVersion, logEvent, notifySent, uploadsBlocked = isTestProfile }) {
  const { load, store, now, currentDate, isOnline, originAllowed, getFetch, deviceId } = delivery;
  let reportBusy = false;

  function reportUploadAllowed() {
    return !uploadsBlocked() && isOnline() && originAllowed() &&
      (+load(REPORT_RETRY_KEY) || 0) <= now();
  }
  async function reportUploadRun() {
    if (reportBusy || !reportUploadAllowed()) return 'skipped';
    reportBusy = true;
    try {
      const doFetch = getFetch();
      let sent = false;
      while (reportUploadAllowed()) {
        const report = await reportStore.peek();
        if (!report) return sent ? 'ok' : 'empty';
        if (!reportUploadAllowed()) break;
        const body = encodeReportBody(report, { appVersion, deviceId: deviceId(), sentAt: localISO(currentDate()) });
        let res;
        try {
          res = await postUpload(doFetch, REPORT_URL, body);
        } catch (e) { return 'network'; }
        if (res.status === 429) {
          store(REPORT_RETRY_KEY, now() + retryAfterMs(res, now));
          return 'rate';
        }
        if (res.status !== 201 && res.status !== 200) return 'error';
        if (!await reportStore.remove(report.id)) return 'error';
        logEvent('report_sent', { id: report.id });
        notifySent();
        sent = true;
      }
      return sent ? 'ok' : 'skipped';
    } catch (e) { return 'error'; }
    finally { reportBusy = false; }
  }

  return { run: reportUploadRun, url: REPORT_URL };
}
