import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLogUpload } from '../../js/network/log-upload.mjs';
import { createReportUpload } from '../../js/network/report-upload.mjs';
import {
  clearTestProfileStorage, getActiveProfile, isTestProfile, setActiveProfile, storageKey
} from '../../js/storage/profile.mjs';
import { backupBeforeImport, LEGACY_KEY, loadProgress, saveProgress, STORE_KEY } from '../../js/storage/progress.mjs';
import { assertMobileFit, waitForApp, withMobileBrowser } from './mobile-browser.mjs';

const testKey = 'calichino.test.progress.v2';
const kinds = ['vokabel'];

function fakeStorage(t) {
  const values = new Map();
  const storage = {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  });
  return storage;
}

test('profile-scoped migrations, backups, recoveries and reset preserve the real keys', t => {
  const storage = fakeStorage(t);
  assert.equal(getActiveProfile(), 'real');
  assert.equal(storageKey(STORE_KEY), STORE_KEY);
  storage.setItem(STORE_KEY, 'real progress');
  storage.setItem(LEGACY_KEY, 'real legacy');
  storage.setItem(STORE_KEY + '.recovery-1', 'real recovery');
  setActiveProfile('test');
  assert.equal(isTestProfile(), true);
  assert.equal(storageKey(STORE_KEY), testKey);
  assert.equal(loadProgress(kinds).status, 'empty');

  storage.setItem(storageKey(LEGACY_KEY), JSON.stringify({ v: 3, cards: { 'c-chivo': { p: { q: 1 } } } }));
  storage.setItem(testKey, 'old test data');
  const migrated = loadProgress(kinds);
  assert.equal(migrated.migrated, true);
  assert.deepEqual(migrated.state.cards, { 'c-chivo': { p: { q: 1 } } });
  assert.ok(migrated.recoveryKey.startsWith(testKey + '.recovery-'));
  assert.equal(storage.getItem(migrated.recoveryKey), 'old test data');
  assert.equal(backupBeforeImport(), true);
  assert.ok(storage.getItem(testKey + '.before-import'));
  assert.equal(saveProgress(migrated.state), true);
  clearTestProfileStorage();
  assert.equal(storage.length, 4);
  assert.equal(storage.getItem(STORE_KEY), 'real progress');
  assert.equal(storage.getItem(LEGACY_KEY), 'real legacy');
  assert.equal(storage.getItem(STORE_KEY + '.recovery-1'), 'real recovery');
  assert.equal(getActiveProfile(), 'test');
  assert.equal(loadProgress(kinds).status, 'empty');
});

test('both uploaders skip even with an allowed origin and simulated connectivity', async t => {
  fakeStorage(t);
  setActiveProfile('test');
  let reads = 0, writes = 0, fetches = 0;
  const delivery = {
    state: {}, now: () => 1, currentDate: () => new Date(1),
    isOnline: () => true, originAllowed: () => true, autoUploadEnabled: () => true,
    load: () => { reads++; return null; },
    store: () => { writes++; },
    getFetch: () => () => { fetches++; return { status: 201 }; },
    deviceId: () => 'test'
  };
  const logs = createLogUpload({
    delivery, appVersion: '1.12.44', logStore: { mode: 'ls', listAll: async () => [{ k: 1, type: 'app_open' }] }
  });
  const reports = createReportUpload({
    delivery, appVersion: '1.12.44', logEvent() {}, notifySent() {},
    reportStore: { peek: async () => ({ id: 'report' }), remove: async () => true }
  });
  assert.equal(logs.allowed(1), false);
  assert.equal(await logs.run('test'), 'skipped');
  assert.equal(await reports.run(), 'skipped');
  assert.deepEqual([reads, writes, fetches], [0, 0, 0]);
});

if (!process.argv.includes('--unit-only')) {
  test('the hidden sandbox resets independently, blocks uploads and restores the real profile', async () => {
    await withMobileBrowser(async (page, url) => {
      await page.evaluateOnNewDocument(({ legacyKey }) => {
        if (!sessionStorage.getItem('testProfileFixture')) {
          localStorage.setItem(legacyKey, JSON.stringify({
            v: 3, cards: { 'c-chivo': { p: { s: 4, q: 1 }, a: { s: 2 } } },
            meta: { days: { 21: { n: 1, sec: 300 } } },
            settings: { newPerDay: 23, slow: true }
          }));
          sessionStorage.setItem('testProfileFixture', 'seeded');
        }
        window.profileProbe = { realAccess: [], databases: [], posts: 0 };
        for (const action of ['getItem', 'setItem', 'removeItem']) {
          const original = Storage.prototype[action];
          Storage.prototype[action] = function (key, ...args) {
            if (key.startsWith('calichino.') && !key.startsWith('calichino.test.') &&
                key !== 'calichino.activeProfile') window.profileProbe.realAccess.push(key);
            return original.call(this, key, ...args);
          };
        }
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (name, ...args) {
          window.profileProbe.databases.push(name);
          return open.call(this, name, ...args);
        };
        const fetch = window.fetch.bind(window);
        window.fetch = (resource, init) => {
          if ((init?.method ?? resource?.method)?.toUpperCase() === 'POST') {
            window.profileProbe.posts++;
            return Promise.resolve(new Response(null, { status: 201 }));
          }
          return fetch(resource, init);
        };
      }, { legacyKey: LEGACY_KEY });

      await page.goto(url);
      await waitForApp(page);
      const state = () => page.evaluate(() => window.__calichino.state);
      const realRaw = () => page.evaluate(({ primary, legacy }) => [
        localStorage.getItem(primary), localStorage.getItem(legacy)
      ], { primary: STORE_KEY, legacy: LEGACY_KEY });
      const real = await realRaw();
      const realState = await state();
      assert.ok(real.every(Boolean));
      assert.equal(await page.$eval('#testBadge', badge => badge.hidden), true);
      await page.click('#moreBtn');
      assert.equal(await page.$eval('#testModePanel', panel => panel.hidden), true);
      await assertMobileFit(page, '#more.active');
      for (let i = 0; i < 4; i++) await page.tap('#footer');
      assert.equal(await page.$eval('#testModePanel', panel => panel.hidden), true);
      await page.tap('#footer');
      assert.equal(await page.$eval('#testModePanel', panel => panel.hidden), false);

      const switchWith = async selector => {
        await Promise.all([page.waitForNavigation(), page.click(selector)]);
        await waitForApp(page);
      };
      await switchWith('#testProfileBtn');
      assert.equal(await page.$eval('html', el => el.lang), 'en');
      assert.deepEqual((await state()).cards, {});
      assert.ok(await page.$('#onboarding.active #testBadge:not([hidden])'));
      assert.equal(await page.$eval('#testBadge', el => getComputedStyle(el).backgroundColor), 'rgb(255, 179, 71)');
      await page.click('#testBadge');
      assert.equal(await page.$eval('#testModePanel', panel => panel.hidden), false);
      await assertMobileFit(page, '#more.active');
      await page.click('#testPresets [data-locale="de"]');
      await assertMobileFit(page, '#more.active');
      await page.click('#testPresets [data-level="a2"]');
      assert.equal((await state()).settings.locale, 'de');
      assert.equal((await state()).plan.activePack, 'preise');
      await page.click('#testPresets #replayOnboarding');
      assert.ok(await page.$('#onboarding.active[data-step="1"]'));
      await page.click('#testBadge');
      const touched = await page.evaluate(async key => {
        const { log, report } = window.__calichino;
        log.event('test-only-event');
        await log.ready();
        await report.queue.add({ id: 'test-report', created_at: new Date().toISOString() });
        localStorage.setItem(key + '.recovery-1', 'test recovery');
        localStorage.setItem('calichino.test.state.v1.pre-v2', 'test legacy backup');
        return {
          status: [await window.__calichino.upload.run('test'), await report.run()],
          probe: window.profileProbe,
          logs: await log.all(),
          reports: await report.queue.all()
        };
      }, testKey);
      assert.deepEqual(touched.status, ['skipped', 'skipped']);
      assert.deepEqual(touched.probe, { realAccess: [], databases: [], posts: 0 });
      assert.ok(touched.logs.some(event => event.type === 'test-only-event'));
      assert.deepEqual(touched.reports.map(report => report.id), ['test-report']);

      await switchWith('#testFreshBtn');
      assert.ok(await page.$('#onboarding.active[data-step="1"] #testBadge:not([hidden])'));
      assert.equal(await page.$eval('html', el => el.lang), 'en');
      assert.equal((await state()).meta.onboardingDone, false);
      assert.equal((await state()).plan.level, undefined);
      assert.equal((await state()).plan.dailyGoalMinutes, 10);
      const fresh = await page.evaluate(async key => {
        const { log, report } = window.__calichino;
        return {
          probe: window.profileProbe,
          stale: [localStorage.getItem(key + '.recovery-1'), localStorage.getItem('calichino.test.state.v1.pre-v2')],
          oldEvent: (await log.all()).some(event => event.type === 'test-only-event'),
          reports: await report.queue.all()
        };
      }, testKey);
      assert.deepEqual(fresh, {
        probe: { realAccess: [], databases: [], posts: 0 }, stale: [null, null], oldEvent: false, reports: []
      });

      for (let step = 1; step <= 9; step++) {
        assert.ok(await page.$(`#onboarding.active[data-step="${step}"] #testBadge:not([hidden])`));
        await assertMobileFit(page, '#onboarding.active');
        if (step < 9) await page.click('#onboardingNext');
      }
      await page.click('#onboarding [data-level="a0"]');
      await page.click('#onboardingNext');
      assert.ok(await page.$('#home.active .home-actions #moreBtn + #testBadge:not([hidden])'));
      await assertMobileFit(page, '#home.active');
      await page.click('#testBadge');
      await assertMobileFit(page, '#more.active');
      await page.click('#more [data-back]');
      assert.ok(await page.$('#home.active'));
      await page.click('#startBtn');
      assert.ok(await page.$('#session.active #testBadge:not([hidden])'));
      await page.click('#testBadge');
      await switchWith('#realProfileBtn');
      assert.deepEqual(await realRaw(), real);
      assert.deepEqual(await state(), realState);
      assert.ok(await page.$('#home.active'));
      assert.equal(await page.$eval('#testBadge', badge => badge.hidden), true);
      assert.equal(await page.$eval('#testModePanel', panel => panel.hidden), true);
    });
  });
}
