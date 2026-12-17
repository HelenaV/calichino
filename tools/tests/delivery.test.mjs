import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDeliveryState, retryAfterMs } from '../../js/network/delivery-state.mjs';
import { createLogUpload } from '../../js/network/log-upload.mjs';
import { encodeReportBody } from '../../js/network/report-upload.mjs';
import { localISO } from '../../js/storage/log-store.mjs';
import { capReports } from '../../js/storage/report-store.mjs';

const date = new Date(2026, 0, 2, 12, 34, 56, 789);
const sentAt = localISO(date);
const deviceId = 'test-device';
const appVersion = 'test-version';

function setupLogUpload() {
  const values = new Map([['calichino_device_id', deviceId]]);
  const storage = {
    getItem: name => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, value),
    removeItem: name => values.delete(name)
  };
  const delivery = createDeliveryState({
    getStorage: () => storage,
    now: () => date.getTime(),
    currentDate: () => new Date(date),
    isOnline: () => true,
    getOrigin: () => 'https://helenav.github.io'
  });
  return { values, upload: createLogUpload({ delivery, appVersion }) };
}

test('log body preserves wire field order and strips only the internal event key', () => {
  const { upload } = setupLogUpload();
  const event = { k: 2, t: sentAt, type: 'answer', extra: { k: 4 } };
  assert.equal(upload.body(upload.entries([event], 'idb')), JSON.stringify({
    app_version: appVersion, device_id: deviceId, sent_at: sentAt,
    entries: [{ t: sentAt, type: 'answer', extra: { k: 4 } }]
  }));
  assert.equal(event.k, 2);
});

test('log chunks use UTF-8 byte length and keep input order', () => {
  const { upload } = setupLogUpload();
  const limit = 400 * 1024;
  const events = Array.from({ length: 5 }, (_, i) => ({ k: i + 1, type: 'test', pad: 'ñ'.repeat(90000) }));
  const entries = upload.entries(events, 'idb');
  const chunks = upload.chunks(entries, limit);
  assert.deepEqual(chunks.map(chunk => chunk.length), [2, 2, 1]);
  assert.deepEqual(chunks.flat(), entries);
  assert.ok(chunks.every(chunk => Buffer.byteLength(upload.body(chunk)) <= limit));

  const [oversize] = upload.entries([{ k: 6, type: 'test', pad: 'x'.repeat(limit) }], 'idb');
  assert.deepEqual(upload.chunks([oversize, entries[0]], limit), [[oversize], [entries[0]]]);
});

test('log upload gates on the local day and the Retry-After window', () => {
  const { upload, values } = setupLogUpload();
  const now = date.getTime();
  const dayKey = 'calichino.log.uploadDay';
  const retryKey = 'calichino.log.uploadRetryAt';
  assert.equal(upload.allowed(now), true);
  values.set(dayKey, sentAt.slice(0, 10));
  assert.equal(upload.allowed(now), false);
  values.set(dayKey, '2026-01-01');

  const response = value => ({ headers: { get: name => name === 'Retry-After' ? value : null } });
  const delay = retryAfterMs(response('120'), () => now);
  assert.equal(delay, 120000);
  const retryDate = new Date(now + delay);
  retryDate.setMilliseconds(0);
  assert.equal(retryAfterMs(response(retryDate.toUTCString()), () => now), retryDate.getTime() - now);
  assert.equal(retryAfterMs(response('invalid'), () => now), 60000);
  values.set(retryKey, String(now + delay));
  assert.equal(upload.allowed(now + delay - 1), false);
  assert.equal(upload.allowed(now + delay), true);
});

test('report body keeps the full report and its ID in the wire envelope', () => {
  const report = { id: 'report-1', created_at: sentAt, device_id: 'saved-device', comment: 'Un ejemplo' };
  assert.equal(encodeReportBody(report, { appVersion, deviceId, sentAt }), JSON.stringify({
    app_version: appVersion, device_id: deviceId, sent_at: sentAt, report_id: report.id, report
  }));
});

test('report cap keeps the latest 200 in FIFO order, preserving ties', () => {
  const reports = Array.from({ length: 201 }, (_, id) => ({
    id, created_at: new Date(date.getTime() + Math.floor(id / 2) * 1000).toISOString()
  }));
  const [oldest, next, ...rest] = reports;
  const shuffled = [rest.at(-1), oldest, next, ...rest.slice(0, -1)];
  assert.deepEqual(capReports(shuffled), [next, ...rest]);
});
