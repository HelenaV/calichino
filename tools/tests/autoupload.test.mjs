import { seedReturningProfile } from './returning-profile.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import puppeteer from 'puppeteer-core';

const key = 'calichino.log.autoUpload';
const toggle = '#autoUploadToggle';
const onHint = 'Wird einmal täglich automatisch an Calichino geschickt, wenn du online bist.';
const offHint = 'Wird nicht automatisch verschickt. Du kannst die Datei selbst exportieren.';
const markKeys = ['calichino.log.uploaded', 'calichino.log.uploadDay', 'calichino.log.uploadRetryAt'];
const free = port => new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.once('error', error => {
    if (error.code === 'EADDRINUSE') resolve(false);
    else reject(error);
  });
  listener.listen(port, '127.0.0.1', () => listener.close(() => resolve(true)));
});

async function assertSettings(page, enabled) {
  assert.equal(await page.$eval(toggle, button => button.getAttribute('aria-pressed')), String(enabled));
  const { hint, lines, fits } = await page.$eval('#more', screen => {
    const text = screen.querySelector('.log-hint');
    return {
      hint: text.textContent,
      lines: text.getBoundingClientRect().height / parseFloat(getComputedStyle(text).lineHeight),
      fits: screen.scrollHeight <= screen.clientHeight && screen.scrollWidth <= screen.clientWidth &&
        document.scrollingElement.scrollHeight <= innerHeight
    };
  });
  assert.equal(hint, enabled ? onHint : offHint);
  assert.ok(lines > 0 && lines <= 2.01, 'log hint fits in at most two lines');
  assert.ok(fits, 'settings fit without scrolling at 375×667');
}

const readSetting = page => page.evaluate(key => localStorage.getItem(key), key);
const readMarks = page => page.evaluate(keys => keys.map(key => localStorage.getItem(key)), markKeys);
const run = (page, kind) => page.evaluate(async kind => {
  const app = window.__calichino;
  app.upload.state.allowLocal = true;
  const calls = [];
  app.upload.state.fetch = async (url, { method, body }) => {
    calls.push({ url, method, body: JSON.parse(body) });
    return { status: 201 };
  };
  try {
    const status = await app[kind].run('test');
    return { status, calls, url: app[kind].url };
  } finally {
    app.upload.state.allowLocal = false;
  }
}, kind);

let server, browser;
try {
  let port = 8990;
  while (!(await free(port))) port++;
  const origin = `http://127.0.0.1:${port}`;
  server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
    cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore'
  });
  await new Promise(resolve => setTimeout(resolve, 800));
  browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await seedReturningProfile(page);
  await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
  const external = [];
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (new URL(request.url()).origin === origin) return request.continue();
    external.push(request.url());
    return request.abort();
  });

  async function openSettings() {
    await page.goto(origin + '/index.html', { waitUntil: 'networkidle0' });
    await page.waitForFunction(() => window.__calichino?.cards.length > 0);
    await page.click('#moreBtn');
    await page.waitForFunction(() => document.querySelector('#logStats').textContent !== '–');
  }

  await openSettings();
  assert.equal(await readSetting(page), null);
  await assertSettings(page, true);
  await page.evaluate(keys => {
    localStorage.setItem(keys[0], JSON.stringify({ mode: window.__calichino.upload.mode, seq: 0 }));
    localStorage.setItem(keys[1], '2000-01-01');
    localStorage.setItem(keys[2], '1');
  }, markKeys);
  const marks = await readMarks(page);
  await page.click(toggle);
  assert.equal(await readSetting(page), '0');
  await assertSettings(page, false);

  const skipped = await run(page, 'upload');
  assert.equal(skipped.status, 'skipped');
  assert.deepEqual(skipped.calls, []);
  assert.deepEqual(await readMarks(page), marks);

  await openSettings();
  await assertSettings(page, false);
  const report = { id: 'autoupload-test', created_at: new Date().toISOString(), comment: 'Test' };
  assert.equal(await page.evaluate(report => window.__calichino.report.queue.add(report), report), true);
  const sentReport = await run(page, 'report');
  assert.equal(sentReport.status, 'ok');
  assert.equal(sentReport.calls.length, 1);
  assert.equal(sentReport.calls[0].url, sentReport.url);
  assert.equal(sentReport.calls[0].body.report_id, report.id);
  assert.deepEqual(await page.evaluate(() => window.__calichino.report.queue.all()), []);
  assert.deepEqual(await readMarks(page), marks);

  await page.click(toggle);
  assert.notEqual(await readSetting(page), '0');
  await assertSettings(page, true);
  await page.evaluate(async () => {
    const log = window.__calichino.log;
    log.event('autoupload_test');
    await log.ready();
  });
  const sentLog = await run(page, 'upload');
  assert.equal(sentLog.status, 'ok');
  assert.equal(sentLog.calls.length, 1);
  assert.equal(sentLog.calls[0].url, sentLog.url);
  assert.equal(sentLog.calls[0].method, 'POST');
  assert.ok(sentLog.calls[0].body.entries.some(event => event.type === 'autoupload_test'));
  await openSettings();
  await assertSettings(page, true);
  assert.deepEqual(external, []);
  console.log('PASS automatic log upload toggle, settings layout, and independent report upload');
} finally {
  try { if (browser) await browser.close(); } finally { if (server) server.kill(); }
}
