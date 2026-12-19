import { seedReturningProfile } from './returning-profile.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';

const KEY = 'calichino.progress.v2';
const PORT = 8802;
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
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.emulateTimezone('America/El_Salvador');
  await page.evaluateOnNewDocument(start => {
    let now = start;
    Date.now = () => now;
    window.advanceTestClock = ms => { now += ms; };
  }, Date.parse('2026-12-17T18:00:00Z'));

  const ready = () => page.waitForFunction(() => window.__calichino?.cards.length > 0 &&
    document.querySelector('#home.active #startBtn:not(:disabled)'));
  const saved = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);
  const reload = async () => { await page.reload(); await ready(); };
  const load = async envelope => {
    await page.evaluate((key, value) => localStorage.setItem(key, JSON.stringify(value)), KEY, envelope);
    await reload();
  };
  const text = selector => page.$eval(selector, el => el.textContent.trim());
  const hasClass = (selector, name) => page.$eval(selector, (el, name) => el.classList.contains(name), name);
  const chips = '#goalChips [data-goal]';
  const assertGoalChips = async active => {
    assert.deepEqual(await page.$$eval(chips, buttons => buttons.map(button => [
      button.textContent, button.getAttribute('aria-pressed'), button.classList.contains('on')
    ])), ['5', '10', '15', '20'].map(minutes => [minutes, String(minutes === active), minutes === active]));
  };
  const assertFitsWithoutBlue = async selector => {
    const { fits, blue } = await page.$eval(selector, screen => {
      const visible = [...screen.querySelectorAll('*')].filter(el => el.getClientRects().length);
      const colors = [document.documentElement, document.body, screen, ...visible].flatMap(el => {
        const style = getComputedStyle(el);
        return [style.color, style.background, style.borderColor, style.outlineColor, style.boxShadow, style.fill, style.stroke];
      });
      const blue = colors.flatMap(color => [...color.matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, [^)]+)?\)/g)])
        .filter(([, r, g, b]) => +b > +r + 20 && +b >= +g - 5)
        .map(match => match[0]);
      const fits = innerWidth === 375 && innerHeight === 667 &&
        document.scrollingElement.scrollHeight <= innerHeight &&
        screen.scrollHeight <= screen.clientHeight && screen.scrollWidth <= screen.clientWidth &&
        visible.filter(el => el.matches('button, .card')).every(el => el.getBoundingClientRect().bottom <= innerHeight) &&
        visible.filter(el => el.matches('.card')).every(el => el.scrollHeight <= el.clientHeight);
      return { fits, blue: [...new Set(blue)] };
    });
    assert.ok(fits, `${selector} and its controls fit at 375×667 without vertical scrolling`);
    assert.deepEqual(blue, [], `${selector} has no bluish accents`);
  };

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await ready();
  const day = await page.evaluate(() => window.__calichino.today());
  const old = await saved();
  old.appVersion = '1.12.37';
  old.state.cards = {
    'w-el-exito': { p: { s: 3, d: day - 1, r: 5, l: 2, seen: day - 20, extra: { value: 4 } } },
    'w-la-libra': { p: { s: 3, d: day, r: 3, seen: day - 10 }, a: { s: 4, d: day + 5, r: 6 } }
  };
  Object.assign(old.state.meta, {
    knownKinds: [...old.state.settings.kinds], newDay: day, newCount: 25, best: 4,
    days: { [day - 3]: { r: 1 }, [day - 2]: { n: 1 }, [day - 1]: { n: 1, r: 1 } }
  });
  Object.assign(old.state.settings, { locale: 'de', newPerDay: 25 });
  old.state.marks = [{ k: 'test', id: 'w-el-exito', es: 'el éxito', de: 'der Erfolg', t: 1 }];
  old.state.plan = { dailyGoalMinutes: null, activePack: 'perros', packs: { perros: { saved: true } }, history: false };
  await load(old);
  const migrated = await saved();
  assert.equal(migrated.format, old.format);
  assert.equal(migrated.schemaVersion, 2);
  assert.deepEqual(migrated.state, { ...old.state, plan: { ...old.state.plan, dailyGoalMinutes: 10 } });
  assert.equal(await page.$eval('#streakSummary', el => el.hidden), true);
  assert.deepEqual(await page.$$eval('#streakDots .dot.n', dots => dots.map(dot => dot.textContent)), ['🔥', '🔥✓']);
  assert.equal(await hasClass('#streakDots .today', 'n'), false);
  assert.equal(await text('#dailyProgressCount'), '0/14');
  await assertFitsWithoutBlue('#home.active');

  await page.click('#moreBtn');
  assert.equal(await text('#goalLabel'), 'Tagesziel');
  assert.equal(await text('#goalUnit'), 'Min.');
  await assertGoalChips('10');
  await page.click(`${chips}[data-goal="15"]`);
  await assertGoalChips('15');
  await assertFitsWithoutBlue('#more.active');
  const withGoal = await saved();
  assert.deepEqual(withGoal.state, { ...migrated.state, plan: { ...migrated.state.plan, dailyGoalMinutes: 15 } });
  await reload();
  assert.deepEqual((await saved()).state, withGoal.state);
  await page.click('#moreBtn');
  await assertGoalChips('15');
  await page.click('#more [data-back]');

  const startRound = async () => {
    await page.click('#startBtn');
    await page.waitForSelector('#session.active .card.flip');
    assert.deepEqual(await page.evaluate(() => window.__calichino.session.queue.map(unit => unit.phase)),
      ['warmup', 'warmup', 'verb', 'verb']);
  };
  const answer = async (position, elapsedMs) => {
    await page.waitForFunction(pos => window.__calichino.session?.pos === pos, {}, position);
    await page.evaluate(ms => window.advanceTestClock(ms), elapsedMs);
    await page.click('#session .act-yes');
    return (await saved()).state.meta.days[day].sec;
  };
  const finishVerbs = async () => {
    for (let i = 0; i < 2; i++) {
      await page.waitForSelector('#session.active .card.mc');
      await reveal(page);
      await page.evaluate(() => {
        const { cards, session } = window.__calichino;
        const { id } = session.queue[session.pos];
        const correct = cards.find(card => card.id === id).mc.de_es.correct;
        [...document.querySelectorAll('#cardArea .opt')].find(option => option.textContent === correct).click();
      });
      await page.waitForSelector('.act-next', { visible: true });
      await page.click('.act-next');
    }
    await page.waitForSelector('#done.active');
  };

  await startRound();
  await assertFitsWithoutBlue('#session.active');
  assert.equal(await answer(0, 75_000), 30, 'Study seconds per answer are capped at 30');
  assert.equal(await answer(1, 30_999), 60, 'Two capped answers count as one minute');
  await finishVerbs();
  assert.equal(await text('#doneGoal'), 'Heute: 1 / 15 Min.');
  assert.equal(await hasClass('#doneGoal', 'reached'), false, 'A round completion alone does not meet the minute goal');
  await page.click('#doneBtn');
  assert.equal(await text('#dailyProgressCount'), '4/20');

  const beforeGoal = structuredClone(withGoal);
  beforeGoal.state.meta.days[day] = { sec: 899, r: 1 };
  await load(beforeGoal);
  await page.click('#moreBtn');
  await page.click('#more [data-locale="en"]');
  assert.equal(await text('#goalLabel'), 'Daily goal');
  assert.equal(await text('#goalUnit'), 'min');
  await assertGoalChips('15');
  await assertFitsWithoutBlue('#more.active');
  await page.click('#more [data-back]');
  assert.equal(await text('#dailyProgressCount'), '0/20', 'Legacy study seconds are preserved without inventing answers');
  assert.equal(await page.$eval('#streakSummary', el => el.hidden), true);
  assert.equal(await hasClass('#streakDots .today', 'n'), false);
  assert.equal(await text('#streakDots .today'), '✓');
  await startRound();
  await answer(0, 0);
  await answer(1, 0);
  await finishVerbs();
  assert.equal(await text('#doneGoal'), 'Today: 14 / 15 min');

  const reachedGoal = structuredClone(beforeGoal);
  reachedGoal.state.meta.days[day].sec = 900;
  reachedGoal.state.settings.locale = 'en';
  await load(reachedGoal);
  assert.equal((await saved()).state.meta.days[day].n, undefined);
  assert.equal(await page.$eval('#streakSummary', el => el.hidden), true);
  assert.equal(await hasClass('#streakDots .today', 'n'), true);
  assert.equal(await text('#streakDots .today'), '🔥✓');
  assert.equal(await text('#dailyProgressCount'), '0/20');
  const reachedColor = selector => page.$eval(selector, el => {
    const style = getComputedStyle(el);
    return { color: style.color, good: style.getPropertyValue('--good').trim() };
  });
  await assertFitsWithoutBlue('#home.active');
  await startRound();
  await answer(0, 0);
  await answer(1, 0);
  await finishVerbs();
  assert.equal(await text('#doneGoal'), 'Daily goal reached!');
  assert.deepEqual(await reachedColor('#doneGoal'), { color: 'rgb(228, 186, 119)', good: '#e4ba77' });
  assert.deepEqual(errors, []);
  console.log('PASS daily goal settings, legacy progress, timed answers, streak display, layout, and English labels');
} finally {
  server.kill();
  await browser?.close();
}
