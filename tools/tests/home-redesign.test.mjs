import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DICTS } from '../../js/i18n/index.mjs';
import { studyDay } from '../../js/learning/day.mjs';
import { dailyCardTarget, dayAnswers } from '../../js/learning/study-time.mjs';
import { LEGACY_KEY, STORE_KEY } from '../../js/storage/progress.mjs';
import { APP_VERSION } from '../../js/version.mjs';
import { assertMobileFit, waitForApp, withMobileBrowser } from './mobile-browser.mjs';
import { seedReturningProfile } from './returning-profile.mjs';
import { reveal } from './reveal.mjs';

test('the shell, manifest and both dictionaries show Calingo', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const manifest = JSON.parse(readFileSync(new URL('../../manifest.json', import.meta.url), 'utf8'));
  assert.match(html, /<title[^>]*>Calingo<\/title>/);
  assert.match(html, /name="apple-mobile-web-app-title" content="Calingo"/);
  for (const field of ['name', 'short_name', 'description']) assert.match(manifest[field], /\bCalingo\b/);
  assert.equal(DICTS.en['onboarding.welcome'], 'Welcome to Calingo');
  assert.equal(DICTS.de['onboarding.welcome'], 'Willkommen bei Calingo');
  assert.equal(DICTS.en['log.automaticHint'], 'Sent to Calingo automatically once a day when you’re online.');
  assert.equal(DICTS.de['log.automaticHint'], 'Wird einmal täglich automatisch an Calingo geschickt, wenn du online bist.');
  assert.doesNotMatch(html + JSON.stringify([manifest, DICTS]), /calichino/i);
  assert.equal(APP_VERSION, '1.12.46');
  assert.equal(STORE_KEY, 'calichino.progress.v2');
  assert.equal(LEGACY_KEY, 'calichino.state.v1');
});

test('daily targets follow the minutes and adapt only to enough recent timed answers', () => {
  const day = 100;
  const priorDays = {
    [day - 15]: { answered: 300, sec: 1400 },
    [day - 2]: { sec: 999, n: 1 },
    [day - 1]: { answered: 8, sec: 230 },
    [day]: { answered: 30, sec: 240 }
  };
  assert.deepEqual([5, 10, 15, 20].map(dailyGoalMinutes =>
    dailyCardTarget(priorDays, day, { dailyGoalMinutes })), [7, 14, 20, 27]);
  assert.equal(dayAnswers(priorDays, day - 2), 0);
  assert.equal(dayAnswers(priorDays, day), 30);
  assert.equal(dayAnswers(priorDays, day + 1), 0);
  priorDays[day - 1] = { answered: 30, sec: 300 };
  assert.equal(dailyCardTarget(priorDays, day, { dailyGoalMinutes: 10 }), 19);
  assert.equal(studyDay(new Date(2026, 11, 18, 3).getTime()),
    studyDay(new Date(2026, 11, 18, 2, 59, 59, 999).getTime()) + 1);
});

if (!process.argv.includes('--unit-only')) {
  test('home navigation, streak and persisted daily progress in German and English', async () => {
    await withMobileBrowser(async (page, url) => {
      await seedReturningProfile(page);
      await page.emulateTimezone('America/El_Salvador');
      await page.evaluateOnNewDocument(now => {
        Date.now = () => now;
        window.afterCutoff = () => {
          now += 1000;
          window.dispatchEvent(new Event('pageshow'));
        };
      }, Date.parse('2026-12-18T08:59:59Z'));
      await page.goto(url);
      await waitForApp(page);
      const text = selector => page.$eval(selector, el => el.textContent.trim());
      const label = selector => page.$eval(selector, el => el.getAttribute('aria-label'));
      const refreshHome = async () => {
        await page.click('#moreBtn');
        await page.click('#more [data-back]');
      };
      assert.equal(await page.title(), 'Calingo');
      assert.equal(await text('#home .logo'), 'Calingo');
      assert.equal(await text('#startBtn'), 'Start');
      assert.equal(await text('#dailyProgressCount'), '0/14');
      assert.equal((await page.$$('#streakDots .dot')).length, 7);
      assert.equal(await page.$('#home :is(#homeGoal,#streakBox,#themeBtn,#roundStatus,.dock,#marksBtn)'), null);
      assert.equal(await page.$('#home #streakSummary:not([hidden])'), null);
      assert.doesNotMatch(await page.$eval('#home', el => el.innerText), /🔥|Themenkarten|topic cards|Switch topic|\d\s*\/\s*\d+\s*min/i);
      assert.equal(await label('#home .top #moreBtn'), 'Einstellungen');
      assert.equal(await text('#moreBtn'), '⚙︎');
      assert.ok(await page.$eval('#moreBtn', el => el.offsetWidth >= 44 && el.offsetHeight >= 44));
      assert.equal(await label('#themeHeader'), 'Thema wechseln');
      assert.equal(await text('#themeHeader .theme-chevron'), '›');
      await assertMobileFit(page, '#home.active');

      await page.click('#themeHeader .theme-chevron');
      assert.match(await text('#themes.active [aria-current="true"] .tc'), /^0\/(?!14$)\d+$/);
      await page.click('#themes [data-back]');
      await page.evaluate(() => {
        const app = window.__calichino;
        const day = app.today();
        for (let i = 1; i <= 7; i++) app.state.meta.days[day - i] = { n: 1 };
        app.state.marks.push({ k: 'fixture', id: 'c-chivo', es: '¡Qué chivo!', de: 'Wie cool!', t: 1 });
      });
      await refreshHome();
      assert.equal(await page.$('#streakSummary:not([hidden])'), null);
      const weekTop = await page.$eval('#streakDots', el => el.getBoundingClientRect().top);
      await page.evaluate(() => {
        const app = window.__calichino;
        app.state.meta.days[app.today() - 8] = { n: 1 };
      });
      await refreshHome();
      assert.equal(await text('#streakSummary:not([hidden])'), '🔥 8');
      assert.equal(await page.$eval('#streakDots', el => el.getBoundingClientRect().top), weekTop);
      assert.ok(await page.$eval('#streakSummary', el =>
        el.getBoundingClientRect().top >= document.querySelector('#home .logo').getBoundingClientRect().bottom));

      await page.click('#moreBtn');
      await assertMobileFit(page, '#more.active');
      assert.match(await text('#footer'), /^Calingo 1\.12\.46/);
      await page.click('#more #marksBtn');
      assert.match(await text('#marks.active #marksList'), /¡Qué chivo!/);
      await page.click('#marks [data-back]');
      await page.click('#more.active [data-back]');

      const answerCard = async () => {
        await page.click('#startBtn');
        await page.waitForSelector('#session.active .card.mc');
        await assertMobileFit(page, '#session.active');
        await reveal(page);
        await page.evaluate(() => {
          const { cards, session } = window.__calichino;
          const { id, side } = session.queue[session.pos];
          const correct = cards.find(card => card.id === id).mc[side === 'p' ? 'es_de' : 'de_es'].correct;
          [...document.querySelectorAll('#cardArea .opts .opt')].find(button => button.textContent === correct).click();
        });
        await page.waitForSelector('.act-next', { visible: true });
        await assertMobileFit(page, '#session.active');
        await page.click('#quitBtn');
      };
      await answerCard();
      assert.equal(await text('#dailyProgressCount'), '1/14');
      assert.equal(await text('#startBtn'), 'Weiter');
      await page.click('#moreBtn');
      await page.click('#more [data-locale="en"]');
      await assertMobileFit(page, '#more.active');
      await page.click('#more [data-back]');
      await page.reload();
      await waitForApp(page);
      assert.equal(await text('#dailyProgressCount'), '1/14');
      assert.equal(await text('#startBtn'), 'Continue');
      assert.equal(await label('#moreBtn'), 'Settings');
      assert.equal(await label('#themeHeader'), 'Change topic');
      await assertMobileFit(page, '#home.active');
      await answerCard();
      assert.equal(await text('#dailyProgressCount'), '2/14');

      await page.evaluate(() => {
        const app = window.__calichino;
        app.state.meta.days[app.today()].answered = 16;
      });
      await refreshHome();
      assert.equal(await text('#startBtn'), 'More practice');
      assert.equal(await text('#dailyProgressCount'), '16/14');
      assert.equal(await page.$eval('#dailyProgressFill', el => el.style.width), '100%');
      await page.click('#startBtn');
      await page.waitForSelector('#session.active');
      await page.click('#quitBtn');
      await page.click('#moreBtn');
      await page.click('#more [data-locale="de"]');
      await page.click('#more [data-back]');
      assert.equal(await text('#startBtn'), 'Weiterüben');
      await page.evaluate(() => window.afterCutoff());
      assert.equal(await text('#dailyProgressCount'), '0/14');
      assert.equal(await text('#startBtn'), 'Start');
    });
  });
}
