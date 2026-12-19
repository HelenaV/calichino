import { seedReturningProfile } from './returning-profile.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import puppeteer from 'puppeteer-core';
import { CACHE_VERSION, SHELL } from './shell.test.mjs';

const PORT = 8798;
const KEY = 'calichino.progress.v2';
const origin = `http://127.0.0.1:${PORT}/`;
const server = spawn('python3', ['-u', '-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], {
  cwd: new URL('../../', import.meta.url), stdio: ['ignore', 'pipe', 'inherit']
});

let browser;
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code, signal]) => {
      throw new Error(`HTTP server stopped before startup (${signal || code})`);
    })
  ]);
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox']
  });
  const page = await browser.newPage();
  await seedReturningProfile(page);
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.setCacheEnabled(false);

  await page.goto(new URL('index.html', origin).href);
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
  if (!await page.evaluate(() => Boolean(navigator.serviceWorker.controller))) await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.waitForFunction(async (entries, cacheName) => {
    const hits = await Promise.all(entries.map(entry => caches.match(entry, { cacheName })));
    return hits.every(response => response?.ok);
  }, {}, SHELL, CACHE_VERSION);
  const waitForApp = () => page.waitForFunction(() => window.__calichino?.cards.length > 0);
  await waitForApp();

  const countCards = () => page.evaluate(() => window.__calichino.cards.length);
  const onlineCount = await countCards();
  const packPrefix = new URL('data/packs/', origin).href;
  let blockedPack;
  const interceptPack = request => {
    if (!blockedPack && request.url().startsWith(packPrefix)) blockedPack = request.url();
    return request.url() === blockedPack ? request.respond({ status: 404 }) : request.continue();
  };
  // Bypass the worker so its precache cannot satisfy the intercepted pack request.
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', interceptPack);
  await Promise.all([
    page.waitForResponse(response => response.url() === blockedPack && response.status() === 404),
    page.reload()
  ]);
  await waitForApp();
  assert.equal(await countCards(), onlineCount, 'The last complete snapshot supplies every card');
  await page.setRequestInterception(false);
  page.off('request', interceptPack);
  await page.setBypassServiceWorker(false);
  console.log('PASS reload uses the complete snapshot when a pack returns 404');

  const seed = await page.evaluate(key => {
    const app = window.__calichino;
    const envelope = JSON.parse(localStorage.getItem(key));
    const saved = envelope.state;
    const id = 'w-el-exito';
    const day = app.today();
    saved.cards[id] = { p: { s: 3, d: day + 7, r: 4, l: 1 }, a: { s: 1, d: day + 1, r: 1, l: 0 } };
    saved.meta.knownKinds = [...saved.settings.kinds];
    saved.settings.newPerDay = 25;
    const raw = JSON.stringify(envelope);
    localStorage.setItem(key, raw);
    return { id, raw, progress: saved.cards[id] };
  }, KEY);
  const readSaved = () => page.evaluate(key => localStorage.getItem(key), KEY);
  const before = await readSaved();
  assert.equal(before, seed.raw);
  const beforeEnvelope = JSON.parse(before);
  assert.equal(beforeEnvelope.schemaVersion, 2);
  assert.deepEqual(beforeEnvelope.state.cards[seed.id], seed.progress);

  // Stop the origin so the worker itself also loses network access.
  const stopped = once(server, 'exit');
  server.kill();
  await stopped;
  await page.setOfflineMode(true);

  const moduleUrls = SHELL.filter(path => /^\.\/js\/.*\.mjs$/.test(path)).map(path => new URL(path, origin).href);
  const servedModules = new Set();
  page.on('response', response => {
    if (response.ok() && response.fromServiceWorker()) servedModules.add(response.url());
  });
  const navigation = await page.reload();
  assert.ok(navigation?.ok() && navigation.fromServiceWorker(), 'The service worker serves the offline navigation');
  await waitForApp();
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  for (const url of moduleUrls) {
    assert.ok(servedModules.has(url), `The service worker serves ${new URL(url).pathname} offline`);
  }
  assert.deepEqual(errors, [], 'No page errors');
  const afterEnvelope = JSON.parse(await readSaved());
  assert.equal(afterEnvelope.revision, beforeEnvelope.revision, 'Offline startup keeps the saved revision');
  assert.equal(JSON.stringify(afterEnvelope.state), JSON.stringify(beforeEnvelope.state),
    'Offline startup preserves the saved state byte for byte');
  assert.deepEqual(await page.evaluate(id => window.__calichino.state.cards[id], seed.id), seed.progress);
  console.log('PASS offline reload boots from the service worker and preserves saved progress');
} finally {
  server.kill();
  await browser?.close();
}
