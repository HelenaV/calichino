import { isDeepStrictEqual } from 'node:util';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const PORT = 8797;
const KEY = 'calichino.progress.v2';
const LEGACY_KEY = 'calichino.state.v1';
const CUTOFF = Date.parse('2026-01-15T09:00:00.000Z');
const DAY = 20468;
const kinds = ['vokabel', 'wendung', 'konjugation', 'synonym', 'literatur'];
const tmp = await mkdtemp(join(tmpdir(), 'calichino-characterize-'));
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], {
  cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore'
});
const ok = (condition, message) => {
  console.log((condition ? 'PASS ' : 'FAIL ') + message);
  if (!condition) process.exitCode = 1;
};
const equal = (actual, expected, message) => {
  const matches = isDeepStrictEqual(actual, expected);
  ok(matches, message);
  if (!matches) console.error({ actual, expected });
};

let browser;
try {
  await delay(800);
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'],
    downloadBehavior: { policy: 'allow', downloadPath: tmp }
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.emulateTimezone('America/El_Salvador');
  await page.evaluateOnNewDocument(cutoff => {
    const RealDate = Date;
    window.testNow = cutoff;
    window.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [window.testNow])); }
      static now() { return window.testNow; }
    };
    Object.defineProperty(navigator, 'canShare', { value: () => false });
  }, CUTOFF);
  const C = (fn, ...args) => page.evaluate(fn, ...args);
  const ready = () => page.waitForFunction(() => window.__calichino?.cards.length > 0);
  const readState = () => C(() => window.__calichino.state);
  const saved = () => C(key => localStorage.getItem(key), KEY);
  const reload = async () => { await page.reload(); await ready(); };
  const seed = async state => {
    await C((key, raw) => localStorage.setItem(key, raw), LEGACY_KEY, JSON.stringify(state));
    await reload();
  };
  const stateWith = cards => ({
    v: 3, cards, meta: { newDay: DAY, newCount: 1, knownKinds: kinds },
    settings: { newPerDay: 3, kinds, slow: true }
  });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await ready();

  const days = await C(cutoff => [cutoff - 60_000, cutoff].map(now => {
    window.testNow = now;
    return [new Date().getHours(), new Date().getMinutes(), window.__calichino.today()];
  }), CUTOFF);
  equal(days, [[2, 59, DAY - 1], [3, 0, DAY]], 'study day changes at 03:00 local time');

  await seed(stateWith({ 'w-el-exito': { p: { q: 1 } } }));
  const schedule = await C(cutoff => {
    const K = window.__calichino;
    const id = 'w-el-exito';
    const progress = K.state.cards[id];
    const snapshot = side => {
      const { s, d, r, l, nm, cl } = progress[side];
      return [s, K.stageOf(s), d - K.today(), r, l ?? null, nm ?? null, cl ?? null];
    };
    const steps = (side, answers) => answers.map(answer => {
      K.rate(id, side, answer === 'correct', answer);
      return snapshot(side);
    });
    window.testNow = cutoff - 60_000;
    const unseen = K.activeReady(id);
    K.introduce(id, 'p');
    const passiveIntro = { ...progress.p };
    const passive = steps('p', ['correct', 'correct', 'near', 'clueless', 'clueless']);
    const sameDay = K.activeReady(id);
    const beforeCutoff = [K.state.meta.newDay, K.state.meta.newCount];
    window.testNow = cutoff;
    const nextDay = K.activeReady(id);
    K.introduce(id, 'a');
    const activeIntro = { ...progress.a };
    const active = steps('a', [...Array(7).fill('correct'), 'clueless']);
    return {
      unlock: [unseen, sameDay, nextDay], passiveIntro, passive, activeIntro, active,
      passiveAfterActive: progress.p, counts: [beforeCutoff, [K.state.meta.newDay, K.state.meta.newCount]]
    };
  }, CUTOFF);
  const intro = day => ({ s: 1, d: day + 1, seen: day, lr: day, r: 0, l: 0, nm: 0, cl: 0 });
  equal(schedule.unlock, [false, false, true], 'active side unlocks the study day after passive introduction');
  equal(schedule.passiveIntro, { s: 1, d: DAY, seen: DAY - 1, lr: DAY - 1 },
    'passive introduction clears the placement flag and schedules tomorrow');
  equal(schedule.activeIntro, intro(DAY), 'active introduction starts its own step and counters');
  // Step, stage, days until due, reviews, lapses, near misses, clueless.
  equal(schedule.passive, [
    [2, 1, 3, 1, null, null, null], [3, 2, 8, 2, null, null, null], [2, 1, 1, 3, 1, 1, null],
    [1, 1, 1, 4, 2, 1, 1], [1, 1, 1, 5, 3, 1, 2]
  ], 'passive correct answers advance and lapses drop a step with a one-day wait');
  equal(schedule.active, [
    [2, 1, 3, 1, 0, 0, 0], [3, 2, 8, 2, 0, 0, 0], [4, 2, 20, 3, 0, 0, 0],
    [5, 3, 45, 4, 0, 0, 0], [6, 3, 100, 5, 0, 0, 0], [7, 3, 200, 6, 0, 0, 0],
    [7, 3, 200, 7, 0, 0, 0], [6, 3, 1, 8, 1, 0, 1]
  ], 'active steps reach the 200-day cap and a lapse is due tomorrow');
  equal(schedule.passiveAfterActive, { ...intro(DAY - 1), r: 5, l: 3, nm: 1, cl: 2, x: 1, xd: DAY, auto: 1 },
    'clean active review retires passive while preserving its scheduling history');
  equal(schedule.counts, [[DAY - 1, 1], [DAY, 1]], 'introductions count against their own study day');

  const ids = await C(() => window.__calichino.cards.map(card => card.id));
  const learned = { s: 7, d: DAY + 90 };
  await seed(stateWith({
    ...Object.fromEntries(ids.map(id => [id, { p: learned, a: learned }])),
    'w-el-exito': { p: { s: 3, d: DAY - 1 }, a: { s: 4, d: DAY } },
    'e-a-lo-mejor': { p: { s: 3, d: DAY + 2 }, a: { s: 4, d: DAY + 2, lr: DAY } },
    'w-la-libra': { p: { s: 2, d: DAY + 1 }, a: { s: 4, d: DAY, x: 1, xd: DAY } },
    'c-pisto': { p: { s: 2, d: DAY + 3, seen: DAY - 1 } },
    'c-chivo': {},
    'e-hacer-caso': {}
  }));
  const counts = await C(() => {
    const K = window.__calichino;
    const { settings, meta } = K.state;
    const initial = [K.newUnits().length, K.newSessionUnits().units.length];
    settings.newPerDay = 0;
    const zero = [K.newUnits().length, K.newSessionUnits().units.length];
    settings.newPerDay = 3;
    meta.days[K.today()] = { n: 1 };
    const extra = K.newSessionUnits().units.length;
    delete meta.days[K.today()];
    return { initial, zero, extra };
  });
  equal(counts, { initial: [3, 2], zero: [3, 0], extra: 3 },
    'newUnits lists all eligible sides and newSessionUnits applies the first and extra round budgets');
  const queue = [
    { id: 'w-el-exito', side: 'p', kind: 'review', group: 'planes', early: false },
    { id: 'w-el-exito', side: 'a', kind: 'review', group: 'planes', early: false },
    { id: 'e-a-lo-mejor', side: 'p', kind: 'review', group: 'planes', early: true }
  ];
  await page.click('#startBtn');
  equal(await C(() => window.__calichino.session.queue.filter(unit => unit.phase === 'warmup')
    .map(unit => [unit.id, unit.side])), [['w-el-exito', 'p'], ['w-el-exito', 'a']],
  'daily warm-up includes the two learned, non-retired due sides');
  await page.click('#quitBtn');
  equal(await C(() => window.__calichino.reviewQueue()), queue, 'review queue orders the two due sides and pulls in one same-theme side');
  await C(() => window.__calichino.startReviewSession());
  equal(await C(() => window.__calichino.session.queue), queue, 'review session starts with the computed queue');
  await page.click('#quitBtn');

  await C(() => window.__calichino.beginSession([{ id: 'c-chivo', side: 'p', kind: 'new' }], 'new'));
  await page.click('[data-k="retire"]');
  const retired = await C(() => {
    const K = window.__calichino;
    return { p: K.state.cards['c-chivo'].p, ready: K.activeReady('c-chivo'),
      units: K.newUnits().filter(unit => unit.id === 'c-chivo') };
  });
  equal(retired, { p: { r: 0, l: 0, nm: 0, cl: 0, x: 1, xd: DAY }, ready: true,
    units: [{ id: 'c-chivo', side: 'a' }] }, 'retiring passive immediately makes active eligible');
  await page.click('#doneBtn');
  await C(() => window.__calichino.introduce('c-chivo', 'a', true));
  await page.click('#moreBtn');
  await page.click('#retiredBtn');
  await page.$$eval('#retiredList .item', rows => rows
    .find(row => row.querySelector('small').textContent === 'Verstehen').querySelector('button').click());
  equal((await readState()).cards['c-chivo'], { a: intro(DAY) }, 'restore deletes the retired side and preserves the other side');

  const envelope = JSON.parse(await saved());
  const roundTrip = { ...envelope.state, v: 3 };
  equal([envelope.format, envelope.schemaVersion, envelope.state.v], ['calichino.progress', 2, undefined],
    'the progress key holds a v2 envelope');
  equal(await readState(), roundTrip, 'scheduler changes are saved to localStorage');
  await reload();
  equal(await readState(), roundTrip, 'reload round-trips all saved progress');

  await page.click('#moreBtn');
  await page.click('#exportBtn');
  const filename = join(tmp, 'calingo-sicherung-2026-01-15.json');
  let exported;
  for (let i = 0; i < 50; i++) {
    const raw = await readFile(filename, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (raw !== undefined) { exported = JSON.parse(raw); break; }
    await delay(100);
  }
  const appVersion = await C(() => window.__calichino.upload.appVersion());
  equal(exported, {
    app: 'calichino', backupVersion: 2, appVersion, exportedAt: '2026-01-15T09:00:00.000Z',
    progress: { format: 'calichino.progress', schemaVersion: 2, revision: 0, savedAt: CUTOFF, appVersion, state: envelope.state }
  }, 'export downloads the app, version, timestamp and complete state');

  const legacyCards = { 'c-pisto': { p: { s: 7, d: DAY + 180, seen: DAY }, a: { x: 1, xd: DAY } } };
  const legacyPath = join(tmp, 'legacy-v3-backup.json');
  await writeFile(legacyPath, JSON.stringify({
    app: 'calichino', version: '1.12.33', exported: '2026-01-14T09:00:00.000Z',
    state: stateWith(legacyCards)
  }));
  const backups = [
    ['legacy v3 backup', legacyPath, 'c-pisto', legacyCards],
    ['v2 backup envelope', filename, 'w-el-exito', roundTrip.cards]
  ];
  const input = await page.$('#importFile');
  for (const [label, path, id, expected] of backups) {
    page.once('dialog', dialog => dialog.accept());
    await input.uploadFile(path);
    await page.waitForFunction(cardId => window.__calichino.state.cards[cardId]
      && document.querySelector('#toast').textContent === 'Sicherung geladen ✓', {}, id);
    const imported = await readState();
    equal([imported.v, imported.cards], [3, expected], `${label} imports with the expected per-side progress`);
    equal({ ...JSON.parse(await saved()).state, v: 3 }, imported, `${label} import persists the normalized state`);
  }

  const beforeImport = await readState();
  const beforeImportRaw = await saved();
  const originalSetItem = await page.evaluateHandle(() => Storage.prototype.setItem);
  await C(key => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key) throw new DOMException('Storage full', 'QuotaExceededError');
      return setItem.call(this, name, value);
    };
  }, KEY);
  try {
    page.once('dialog', dialog => dialog.accept());
    await input.uploadFile(filename);
    await page.waitForFunction(() => document.querySelector('#toast').textContent
      === 'Sicherung konnte nicht gespeichert werden – Fortschritt unverändert');
    equal([await readState(), await saved()], [beforeImport, beforeImportRaw],
      'a failed import preserves in-memory and stored progress');
    equal(await C(key => localStorage.getItem(key + '.before-import'), KEY), beforeImportRaw,
      'import copies the previous raw progress before attempting to save');
  } finally {
    await C(setItem => { Storage.prototype.setItem = setItem; }, originalSetItem);
    await originalSetItem.dispose();
  }

  for (const [label, raw] of [
    ['malformed JSON', '{"format":"calichino.progress","state":'],
    ['unknown future version', JSON.stringify({ ...envelope, schemaVersion: 99 })]
  ]) {
    await C((key, legacyKey, value) => {
      localStorage.removeItem(legacyKey);
      localStorage.setItem(key, value);
    }, KEY, LEGACY_KEY, raw);
    await reload();
    const { v, cards, marks, settings, meta } = await readState();
    equal({ v, cards, marks, settings, newCount: meta.newCount },
      {
        v: 3, cards: {}, marks: [], newCount: 0,
        settings: { newPerDay: 15, kinds, slow: false, tts: true, locale: 'en' }
      },
      `${label} loads fresh v3 progress`);
    const retrievable = await C((storeKey, original) => Object.keys(localStorage).some(key =>
      key.startsWith(storeKey + '.recovery-') && localStorage.getItem(key) === original), KEY, raw);
    ok(retrievable, `${label} raw save is preserved under a recovery key`);
  }
} finally {
  try { await browser?.close(); }
  finally { srv.kill(); await rm(tmp, { recursive: true, force: true }); }
}
