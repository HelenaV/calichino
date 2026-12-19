import { seedReturningProfile } from './returning-profile.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';

const KEY = 'calichino.progress.v2';
const PORT = 8803;
const server = spawn('python3', ['-u', '-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], {
  cwd: new URL('../../', import.meta.url), stdio: ['ignore', 'pipe', 'inherit']
});
let browser;
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code, signal]) => { throw new Error(`HTTP server stopped (${signal || code})`); })
  ]);
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox']
  });
  const page = await browser.newPage();
  await seedReturningProfile(page);
  await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.evaluateOnNewDocument(() => {
    window.spokenTexts = [];
    Object.defineProperties(window, {
      speechSynthesis: {
        value: {
          getVoices: () => [{ lang: 'es-MX', localService: true }],
          cancel() {},
          speak: utterance => window.spokenTexts.push(utterance.text)
        }
      },
      SpeechSynthesisUtterance: {
        value: class { constructor(text) { this.text = text; } }
      }
    });
  });

  const ready = () => page.waitForFunction(() => window.__calichino?.cards.length > 0 &&
    document.querySelector('#home.active #startBtn:not(:disabled)'));
  const spoken = () => page.evaluate(() => window.spokenTexts);
  const saved = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)).state, KEY);
  const assertFits = async screen => {
    const size = await page.$eval(`${screen}.active`, el => ({
      width: innerWidth,
      height: innerHeight,
      pageHeight: document.scrollingElement.scrollHeight,
      scrolls: el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth,
      overflow: [...el.querySelectorAll('button, .card')].some(child => {
        const rect = child.getBoundingClientRect();
        return child.getClientRects().length && (rect.bottom > innerHeight + 1 || rect.right > innerWidth + 1);
      })
    }));
    assert.deepEqual(size, { width: 375, height: 667, pageHeight: 667, scrolls: false, overflow: false }, screen);
  };
  const begin = sides => page.evaluate(sides => {
    const app = window.__calichino;
    const ids = ['w-el-exito', 'w-la-mantequilla'];
    const queue = sides.map((side, i) => ({ id: ids[i], side, kind: 'new' }));
    const cards = queue.map(item => app.cards.find(card => card.id === item.id));
    app.beginSession(queue, 'new');
    return cards.map((card, i) => ({
      spanish: card.anchor.es,
      correct: card.mc[sides[i] === 'p' ? 'es_de' : 'de_es'].correct
    }));
  }, sides);
  const cleaned = raw => raw.replace(/\[\[|\]\]/g, '').replace(/\s+/g, ' ').trim();
  const answer = async correct => {
    await page.$$eval('.opt', (options, correct) => {
      options.find(button => button.textContent.trim() === correct).click();
    }, correct);
    await page.waitForSelector('.act-next', { visible: true });
  };

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await ready();
  await assertFits('#home');
  const [passive, active] = await begin(['p', 'a']);
  const spanishPassive = cleaned(passive.spanish);
  const spanishActive = cleaned(active.spanish);
  assert.match(passive.spanish, /\[\[.+\]\]/);
  assert.deepEqual(await spoken(), [spanishPassive]);
  await page.waitForSelector('.speak-btn', { visible: true });
  await assertFits('#session');
  await answer(passive.correct);
  assert.deepEqual(await spoken(), [spanishPassive]);
  await page.click('.act-next');
  assert.equal(await page.$('.speak-btn'), null);
  assert.deepEqual(await spoken(), [spanishPassive]);
  await reveal(page);
  assert.deepEqual(await spoken(), [spanishPassive]);
  await assertFits('#session');
  await answer(active.correct);
  assert.deepEqual(await spoken(), [spanishPassive, spanishActive]);
  await page.waitForSelector('.speak-btn', { visible: true });
  await assertFits('#session');

  await page.click('#backBtn');
  await page.waitForSelector('.qview');
  await page.click('.qview ~ .actions .act-next');
  await page.waitForSelector('.review .speak-btn', { visible: true });
  assert.deepEqual(await spoken(), [spanishPassive, spanishActive]);
  await page.click('.speak-btn');
  assert.deepEqual(await spoken(), [spanishPassive, spanishActive, spanishActive]);
  await page.click('#quitBtn');

  await page.click('#moreBtn');
  await assertFits('#more');
  assert.equal(await page.$eval('#ttsLabel', el => el.textContent), 'Vorlesen');
  assert.equal(await page.$eval('#ttsToggle', el => el.getAttribute('aria-pressed')), 'true');
  const beforeToggle = await saved();
  await page.click('#ttsToggle');
  assert.equal(await page.$eval('#ttsToggle', el => el.getAttribute('aria-pressed')), 'false');
  assert.deepEqual(await saved(), { ...beforeToggle, settings: { ...beforeToggle.settings, tts: false } });
  await page.click('#more [data-locale="en"]');
  assert.equal(await page.$eval('#ttsLabel', el => el.textContent), 'Auto-play audio');
  await assertFits('#more');

  await page.reload();
  await ready();
  assert.equal((await saved()).settings.tts, false);
  await begin(['p']);
  assert.deepEqual(await spoken(), []);
  await page.click('.speak-btn');
  assert.deepEqual(await spoken(), [spanishPassive]);
  await page.$eval('[data-speak]', sentence => sentence.click());
  assert.deepEqual(await spoken(), [spanishPassive, spanishPassive]);
  await assertFits('#session');
  console.log('PASS automatic and manual speech, replay views, persisted setting, and 375×667 layout');
} finally {
  server.kill();
  await browser?.close();
}
