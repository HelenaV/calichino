import assert from 'node:assert/strict';
import { APP_VERSION } from '../../js/version.mjs';
import { spawn } from 'node:child_process';
import net from 'node:net';
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';

const free = port => new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.once('error', error => {
    if (error.code === 'EADDRINUSE') resolve(false);
    else reject(error);
  });
  listener.listen(port, '127.0.0.1', () => listener.close(() => resolve(true)));
});
const sheet = '#reportSheet';
const reportButton = '.card [data-report]';
const endpoint = 'https://wangenrot.de/calichino/api/report.php';
const retryKey = 'calichino.report.uploadRetryAt';
const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/;
const external = [], errors = [], dialogs = [];
let origin, server, browser;

async function prepare(page) {
  await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss(); });
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (new URL(request.url()).origin === origin) return request.continue();
    external.push(request.url());
    return request.abort();
  });
  await page.goto(origin + '/index.html', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__calichino?.cards.length > 0);
}

async function selectCard(page, mode, side, type, review = false) {
  return page.evaluate(({ mode, side, type, review }) => {
    const app = window.__calichino;
    const card = mode === 'mc' || mode === 'flip' ? app.cards.find(c => c.mc?.es_de && c.mc?.de_es && c.kind === 'vokabel')
      : mode === 'builder' ? app.cards.find(c => c.id === 'e-hacer-caso') : app.cards.find(c => c.kind === mode);
    if (review) app.state.cards[card.id] = { [side]: { s: 3, d: app.today(), r: 0 } };
    app.beginSession([{ id: card.id, side, kind: review ? 'review' : 'new' }], type);
    return card;
  }, { mode, side, type, review });
}

const all = page => page.evaluate(() => window.__calichino.report.queue.all());
const run = page => page.evaluate(() => window.__calichino.report.run());
const calls = page => page.evaluate(() => window.reportCalls);
const toast = (page, message) => page.waitForFunction(text => {
  const el = document.querySelector('#toast.show');
  return el?.textContent === text;
}, {}, message);
async function open(page) {
  await page.click(reportButton);
  await page.waitForSelector(sheet + '[open]');
}
async function save(page, comment = '') {
  await open(page);
  if (comment) await page.type(sheet + ' textarea', comment);
  await page.click(sheet + ' [type="submit"]');
  await page.waitForSelector(sheet, { hidden: true });
}
const optionTexts = (page, selector) => page.$$eval(selector, els => els.map(el => el.textContent));
async function assertLayout(page, availableHeight) {
  const layout = await page.$eval(sheet, el => {
    const { top, left, right, bottom } = el.getBoundingClientRect();
    const rows = el.querySelector('textarea');
    return {
      top, left, right, bottom, scroll: el.scrollHeight > el.clientHeight,
      font: parseFloat(getComputedStyle(rows).fontSize), rows: rows.rows,
      height: Math.min(...[...el.querySelectorAll('button')].map(b => b.offsetHeight))
    };
  });
  assert.ok(layout.top >= 0 && layout.bottom <= availableHeight && layout.left >= 0 && layout.right <= 375);
  assert.ok(!layout.scroll && layout.font >= 16 && layout.rows === 3 && layout.height >= 44);
}

try {
  let port = 8980;
  while (!(await free(port))) port++;
  origin = `http://127.0.0.1:${port}`;
  server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
    cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore'
  });
  await new Promise(resolve => setTimeout(resolve, 800));
  browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await prepare(page);
  const card = await selectCard(page, 'mc', 'p', 'new');
  const originalOptions = await optionTexts(page, '.opts .opt');
  assert.equal(originalOptions.length, 4);
  assert.deepEqual(await page.$eval(reportButton, el => [el.getAttribute('aria-label'), el.title]), ['Fehler melden', 'Fehler melden']);
  await page.evaluate(() => {
    window.reportKeys = [];
    for (const type of ['keydown', 'keypress', 'keyup']) document.addEventListener(type, event => window.reportKeys.push(event.key));
    window.reportCard = document.querySelector('.card');
  });
  await open(page);
  assert.equal(await page.$eval(sheet + ' h2', el => el.textContent), 'Fehler melden');
  assert.deepEqual(await optionTexts(page, sheet + ' button'), ['Abbrechen', 'Senden']);
  assert.equal(await page.$eval(sheet + ' textarea', el => el.required), false);
  await assertLayout(page, 667);
  await page.click(sheet + ' textarea');
  await page.keyboard.type('Ein langer Kommentar. '.repeat(90));
  assert.ok((await page.$eval(sheet + ' textarea', el => el.value.length)) > 1000);
  assert.deepEqual(await page.evaluate(() => window.reportKeys), []);
  await assertLayout(page, 667);
  // Simulate the reduced height available above the keyboard.
  await page.setViewport({ ...page.viewport(), height: 320 });
  await assertLayout(page, 320);
  await page.setViewport({ ...page.viewport(), height: 667 });
  await page.click(sheet + ' [type="button"]');
  await page.waitForSelector(sheet, { hidden: true });
  await open(page);
  await page.mouse.click(5, 300);
  await page.waitForSelector(sheet, { hidden: true });
  assert.deepEqual(await all(page), []);
  assert.equal(await page.evaluate(() => document.querySelector('.card') === window.reportCard), true);
  assert.deepEqual(await optionTexts(page, '.opts .opt'), originalOptions);
  console.log('PASS compact sheet, long comment, keyboard isolation, cancel and backdrop');

  await save(page, '  Die Variante passt nicht.  ');
  await toast(page, 'Meldung gespeichert');
  const [question, ...extra] = await all(page);
  assert.equal(extra.length, 0);
  assert.match(question.id, /^[A-Za-z0-9._-]{8,100}$/);
  assert.match(question.created_at, iso);
  assert.deepEqual(question, {
    id: question.id, created_at: question.created_at, app_version: APP_VERSION, comment: 'Die Variante passt nicht.',
    pack: card.pack, card_id: card.id, card, sentence: card.anchor, dir: 'es_de', side: 'p', mode: 'mc', session_type: 'new',
    stage: 1, is_new: true, options: originalOptions, pick: null, verdict: null, correct_text: null, view: 'question',
    device_id: await page.evaluate(() => window.__calichino.upload.deviceId())
  });
  const trimmed = await page.evaluate(() => {
    const { build } = window.__calichino.report;
    return build('  ' + 'x'.repeat(2500) + '  ').comment;
  });
  assert.equal(trimmed, 'x'.repeat(2000));

  await page.click('.opts .opt');
  await page.waitForSelector('.opts.kept');
  await save(page);
  const [, answer] = await all(page);
  const entry = await page.evaluate(() => window.__calichino.session.currentAnswer);
  assert.equal(answer.comment, '');
  assert.equal(answer.view, 'answer');
  assert.equal(answer.pick, originalOptions[0]);
  assert.equal(answer.verdict, entry.verdict);
  assert.equal(answer.correct_text, entry.correctText);
  assert.deepEqual(answer.options, await optionTexts(page, '.opts.kept .opt'));
  await page.click('#backBtn');
  assert.equal(await page.evaluate(() => window.__calichino.report.build('').correct_text), null);
  await page.click('.act-next');
  const reviewed = await page.evaluate(() => window.__calichino.report.build(''));
  assert.equal(reviewed.view, 'answer');
  assert.equal(reviewed.pick, answer.pick);
  console.log('PASS complete question and answer snapshots, including Back navigation');

  await page.evaluate(() => {
    const { state } = window.__calichino.upload;
    window.reportCalls = [];
    window.reportReplies = [];
    state.fetch = async (url, opts) => {
      if (url !== window.__calichino.report.url) return { status: 201 };
      window.reportCalls.push({ url, method: opts.method, body: JSON.parse(opts.body),
        json: opts.headers['Content-Type'], keyLength: opts.headers['X-Calichino-Key']?.length || 0 });
      const status = window.reportReplies.shift() ?? 201;
      if (status === 'network') throw new TypeError('Failed to fetch');
      return { status, headers: { get: name => name === 'Retry-After' ? '3600' : null } };
    };
  });
  assert.equal(await run(page), 'skipped');
  assert.deepEqual(await calls(page), []);
  await page.evaluate(() => {
    const app = window.__calichino;
    localStorage.setItem('calichino.log.uploadDay', app.log.localISO().slice(0, 10));
    app.upload.state.allowLocal = true;
    window.reportReplies.push(201, 200);
  });
  assert.equal(await run(page), 'ok');
  await toast(page, 'Meldung gesendet');
  assert.deepEqual(await all(page), []);
  const posted = await calls(page);
  assert.equal(posted.length, 2);
  for (const [i, report] of [question, answer].entries()) {
    const request = posted[i];
    assert.equal(request.url, endpoint);
    assert.equal(request.method, 'POST');
    assert.equal(request.json, 'application/json');
    assert.ok(request.keyLength >= 20);
    assert.match(request.body.sent_at, iso);
    assert.deepEqual(request.body, {
      app_version: APP_VERSION, device_id: report.device_id, sent_at: request.body.sent_at, report_id: report.id, report
    });
  }
  const events = await page.evaluate(async () => {
    const log = window.__calichino.log;
    await log.ready();
    return log.all();
  });
  assert.deepEqual(events.filter(e => e.id === question.id).map(e => e.type), ['report_open', 'report_saved', 'report_sent']);
  assert.equal(await run(page), 'empty');
  console.log('PASS origin check, POST payload, 201 and duplicate 200, oldest first and no daily gate');

  await page.evaluate(async report => {
    await window.__calichino.report.queue.add(report);
    window.reportReplies.push('network', 415, 429);
  }, question);
  assert.equal(await run(page), 'network');
  assert.deepEqual(await all(page), [question]);
  assert.equal(await run(page), 'error');
  assert.deepEqual(await all(page), [question]);
  assert.equal(await run(page), 'rate');
  assert.deepEqual(await all(page), [question]);
  assert.ok(Number(await page.evaluate(key => localStorage.getItem(key), retryKey)) > Date.now() + 3500000);
  assert.equal(await run(page), 'skipped');
  assert.equal((await calls(page)).length, 5);
  await page.evaluate(key => {
    localStorage.removeItem(key);
    Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
  }, retryKey);
  assert.equal(await run(page), 'skipped');
  assert.equal((await calls(page)).length, 5);
  assert.deepEqual(await all(page), [question]);
  await page.evaluate(() => { delete navigator.onLine; window.dispatchEvent(new Event('online')); });
  await page.waitForFunction(() => window.reportCalls.length === 6);
  await toast(page, 'Meldung gesendet');
  assert.deepEqual(await all(page), []);
  console.log('PASS queued failures, Retry-After, offline guard and online retry');

  await page.evaluate(() => { window.__calichino.upload.state.allowLocal = false; });
  for (const [kind, session, mode, selector] of [
    ['builder', 'review', 'builder', '.bank .tile'], ['synonym', 'review', 'syn', '.syn-tile'],
    ['signal', 'konj', 'sig', '.sig-item'], ['konjugation', 'konj', 'konj', '.opts .opt']
  ]) {
    const current = await selectCard(page, kind, 'a', session, kind === 'builder');
    if (kind === 'builder' || kind === 'konjugation') {
      await open(page);
      await page.mouse.click(5, 300);
      await page.waitForSelector(sheet, { hidden: true });
      assert.ok(await page.$('#cardArea.covered'));
      await reveal(page);
    }
    const options = await optionTexts(page, selector);
    assert.ok(options.length > 0);
    await save(page);
    const latest = (await all(page)).at(-1);
    assert.equal(latest.mode, mode);
    assert.equal(latest.session_type, session);
    assert.equal(latest.card_id, current.id);
    assert.equal(latest.side, 'a');
    assert.equal(latest.dir, 'de_es');
    assert.deepEqual(latest.options, options);
  }
  await selectCard(page, 'flip', 'p', 'review', true);
  await open(page);
  await page.click(sheet + ' [type="button"]');
  await page.waitForSelector(sheet, { hidden: true });
  assert.ok(await page.$('.card.flip .answer[hidden]'));
  await page.click('.card.flip .hero');
  await save(page);
  const flipped = (await all(page)).at(-1);
  assert.equal(flipped.mode, 'flip');
  assert.equal(flipped.view, 'answer');
  await page.click('#quitBtn');
  await page.click('#placeBtn');
  await save(page);
  assert.equal((await all(page)).at(-1).mode, 'place');
  console.log('PASS builder, synonym, signal, conjugation, flip and placement reports');

  const fallbackContext = await browser.createBrowserContext();
  const fallback = await fallbackContext.newPage();
  await fallback.evaluateOnNewDocument(() => {
    delete window.indexedDB;
    Object.defineProperty(window, 'indexedDB', { value: undefined });
  });
  await prepare(fallback);
  await selectCard(fallback, 'mc', 'p', 'new');
  await save(fallback, 'Offline gespeichert');
  const [local] = await all(fallback);
  assert.equal(local.comment, 'Offline gespeichert');
  assert.deepEqual(await fallback.evaluate(() => JSON.parse(localStorage.getItem('calichino.reports'))), [local]);
  await fallback.reload({ waitUntil: 'networkidle0' });
  assert.deepEqual(await all(fallback), [local]);
  const capped = await fallback.evaluate(async report => {
    const queue = window.__calichino.report.queue;
    await queue.clear();
    for (let i = 0; i < 201; i++) await queue.add({ ...report, id: 'report-' + i });
    return (await queue.all()).map(r => r.id);
  }, local);
  assert.deepEqual(capped, Array.from({ length: 200 }, (_, index) => 'report-' + (index + 1)));
  await fallback.evaluate(async () => {
    const app = window.__calichino;
    await app.report.queue.clear();
    localStorage.setItem('calichino.log.uploadDay', app.log.localISO().slice(0, 10));
    app.upload.state.allowLocal = true;
    app.upload.state.fetch = async () => ({ status: 201 });
  });
  await selectCard(fallback, 'mc', 'p', 'new');
  await save(fallback);
  await toast(fallback, 'Meldung gesendet');
  assert.deepEqual(await all(fallback), []);
  assert.deepEqual(dialogs, []);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log('PASS localStorage persistence, queue cap, immediate upload and no copy prompt or external requests');
} catch (error) {
  console.error('FAIL', error);
  process.exitCode = 1;
} finally {
  try { if (browser) await browser.close(); } finally { if (server) server.kill(); }
}
