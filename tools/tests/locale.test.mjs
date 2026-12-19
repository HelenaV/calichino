import { seedReturningProfile } from './returning-profile.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { CACHE_VERSION, SHELL } from './shell.test.mjs';

const PORT = 8799;
const KEY = 'calichino.progress.v2';
const origin = `http://127.0.0.1:${PORT}/`;
const busCardIds = ['t-la-parada', 't-en-la-esquina-por-favor', 't-bajarse', 't-a-la-vuelta', 't-todo-recto', 't-cuanto-se-hace'];
const busPack = JSON.parse(readFileSync(new URL('../../data/packs/themen-bus.json', import.meta.url), 'utf8'));
const busCards = busCardIds.map(id => busPack.cards.find(card => card.id === id));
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

  const waitForApp = () => page.waitForFunction(() => window.__calichino?.cards.length > 0 && document.querySelector('#footer').textContent);
  const readSaved = () => page.evaluate(key => localStorage.getItem(key), KEY);
  const text = selector => page.$eval(selector, element => element.textContent.trim());
  const openSettings = () => page.click('#moreBtn');
  const choose = async locale => {
    const requests = [];
    const onRequest = request => {
      if (request.url().startsWith(new URL('data/', origin).href)) requests.push(request.url());
    };
    page.on('request', onRequest);
    try {
      await page.click(`#more .locale-row [data-locale="${locale}"]`);
      assert.deepEqual(requests, [], 'Switching uses the loaded catalog');
    } finally {
      page.off('request', onRequest);
    }
  };
  const assertLocale = async (locale, answeredToday = false) => {
    const en = locale === 'en';
    assert.equal(await page.$eval('html', root => root.lang), locale);
    assert.equal(await text('#more h2'), en ? 'More' : 'Mehr');
    assert.equal(await text('#localeLabel'), en ? 'Native language' : 'Muttersprache');
    const startLabel = answeredToday ? (en ? 'Continue' : 'Weiter') : 'Start';
    assert.equal(await text('#startBtn'), startLabel);
    assert.equal(await text('#themeTitle'), en ? 'Getting Around' : 'Unterwegs');
    assert.equal(await text('#themeFocus'), en ? 'Prepositions and giving directions' : 'Präpositionen & Wegbeschreibung');
    assert.deepEqual(await page.$$eval('#more .locale-row [data-locale]', buttons => buttons.map(button => [
      button.textContent, button.getAttribute('aria-pressed')
    ])), [['Deutsch', String(!en)], ['English', String(en)]]);
    assert.equal(await page.$eval('#localeNote', note => note.hidden), !en);
    if (en) {
      assert.equal(await text('#localeNote'), 'All cards are now available in English.');
    }

    const content = await page.evaluate(ids => {
      const { cards } = window.__calichino;
      return ids.map(id => {
        const card = cards.find(entry => entry.id === id);
        return [card.meaning, card.anchor.de, card.alts.map(alt => alt.de), card.mc.es_de, card.note, card.lit ?? null, card.origin ?? null];
      });
    }, busCardIds);
    assert.deepEqual(content, busCards.map(card => {
      const copy = card.i18n.en;
      return en
        ? [copy.meaning, copy.anchor, copy.alts, copy.mc.es_en, copy.note ?? card.note, copy.literal ?? card.lit ?? null, copy.origin ?? card.origin ?? null]
        : [card.meaning, card.anchor.de, card.alts.map(alt => alt.de), card.mc.es_de, card.note, card.lit ?? null, card.origin ?? null];
    }));
    assert.equal(await page.evaluate(() => window.__calichino.cards.find(card => card.id === 'w-el-exito').meaning), en ? 'success' : 'der Erfolg');
  };

  await page.goto(new URL('index.html', origin).href);
  await page.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.waitForFunction(async (entries, cacheName) => {
    const hits = await Promise.all(entries.map(entry => caches.match(entry, { cacheName })));
    return hits.every(response => response?.ok);
  }, {}, SHELL, CACHE_VERSION);
  await waitForApp();
  await page.evaluate(key => {
    const envelope = JSON.parse(localStorage.getItem(key));
    const { cards, meta, marks, settings } = envelope.state;
    const day = window.__calichino.today();
    cards['w-el-exito'] = { p: { s: 3, d: day + 7, r: 4, l: 1 }, a: { s: 1, d: day + 1, r: 1, l: 0 } };
    Object.assign(meta, { newDay: day, newCount: 3, themePick: { day, id: 'bus' }, knownKinds: [...settings.kinds] });
    Object.assign(settings, { newPerDay: 25, slow: true });
    envelope.state.plan.activePack = 'bus';
    marks.push({ k: 't-la-parada|Me bajo en la próxima parada.', id: 't-la-parada', es: 'Me bajo en la próxima parada.',
      de: 'Ich steige an der nächsten Haltestelle aus.', term: 'la parada', t: Date.now() });
    localStorage.setItem(key, JSON.stringify(envelope));
  }, KEY);
  await page.reload();
  await waitForApp();
  const before = await readSaved();
  const baseline = JSON.parse(before).state;
  const assertProgress = async (locale, answeredDay) => {
    const expected = { ...baseline, settings: { ...baseline.settings, locale } };
    if (answeredDay !== undefined) {
      expected.meta = {
        ...baseline.meta,
        days: {
          ...baseline.meta.days,
          [answeredDay]: { ...baseline.meta.days[answeredDay], answered: 1 }
        }
      };
    }
    assert.deepEqual(JSON.parse(await readSaved()).state, expected);
    assert.deepEqual(await page.evaluate(() => {
      const { v, ...state } = window.__calichino.state;
      return state;
    }), expected);
  };

  await openSettings();
  await assertLocale('de');
  await choose('de');
  assert.equal(await readSaved(), before, 'Tapping the active language does not save');
  await choose('en');
  await assertLocale('en');
  await assertProgress('en');
  await page.click('#more [data-back]');

  // A practice answer exercises the live card lookup and renderer and counts toward today's total.
  const example = busCards.find(card => card.id === 't-cuanto-se-hace');
  const english = example.i18n.en;
  await page.evaluate(id => window.__calichino.beginSession([{ id, side: 'p', kind: 'practice' }], 'review'), example.id);
  assert.match(await text('#sessionHead'), /^Getting Around/);
  const options = '#cardArea .opt';
  assert.deepEqual(await page.$$eval(options, buttons => buttons.map(button => button.textContent).sort()), Object.values(english.mc.es_en).sort());
  const answeredDay = await page.$$eval(options, (buttons, correct) => {
    const day = window.__calichino.today();
    buttons.find(button => button.textContent === correct).click();
    return day;
  }, english.mc.es_en.correct);
  assert.equal(await text('#cardArea .answer .sentence'), english.anchor.replace(/\[\[|\]\]/g, ''));
  assert.ok((await text('#cardArea .term-line')).endsWith(english.meaning));
  assert.equal(await text('#cardArea .note'), english.note);
  assert.equal(await text('#cardArea .lit'), `literally ${english.literal}`);
  await page.click('#quitBtn');
  await assertProgress('en', answeredDay);

  const stopped = once(server, 'exit');
  server.kill();
  await stopped;
  await page.setOfflineMode(true);
  const navigation = await page.reload();
  assert.ok(navigation?.ok() && navigation.fromServiceWorker());
  await waitForApp();
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await openSettings();
  await assertLocale('en', true);
  await assertProgress('en', answeredDay);
  await choose('de');
  await assertLocale('de', true);
  await assertProgress('de', answeredDay);
  assert.deepEqual(errors, [], 'No page errors');
  console.log('PASS native language persists offline and localizes the UI and cards without changing progress');
} finally {
  server.kill();
  await browser?.close();
}
