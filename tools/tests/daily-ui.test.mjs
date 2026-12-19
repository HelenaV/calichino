import { seedReturningProfile } from './returning-profile.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';

const KEY = 'calichino.progress.v2';
const PORT = 8801;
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
  await page.evaluateOnNewDocument(now => { Date.now = () => now; }, Date.parse('2026-12-17T18:00:00Z'));

  const ready = () => page.waitForFunction(() => window.__calichino?.cards.length > 0 &&
    document.querySelector('#home.active #startBtn:not(:disabled)'));
  const saved = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);
  const load = async envelope => {
    await page.evaluate((key, value) => localStorage.setItem(key, JSON.stringify(value)), KEY, envelope);
    await page.reload();
    await ready();
  };
  const text = selector => page.$eval(selector, el => el.textContent.trim());
  const progress = () => text('#dailyProgressCount');
  const current = () => page.evaluate(() => {
    const { session } = window.__calichino;
    return session && session.queue[session.pos];
  });
  const header = () => page.$eval('.card-top', el => ({
    label: el.querySelector('.stg')?.textContent ?? null,
    emoji: el.querySelector('.card-theme')?.textContent ?? null,
    dots: el.querySelectorAll('.pips i').length,
    lit: el.querySelectorAll('.pips .on').length,
    aria: el.querySelector('.pips').getAttribute('aria-label')
  }));
  const chooseMC = async (choice = 'correct') => {
    await reveal(page);
    await page.evaluate(choice => {
      const { cards, session } = window.__calichino;
      const { id, side } = session.queue[session.pos];
      const card = cards.find(card => card.id === id);
      const want = card.mc[side === 'p' ? 'es_de' : 'de_es'][choice];
      const option = [...document.querySelectorAll('#cardArea .opts .opt')].find(button => button.textContent === want);
      if (!option) throw new Error(`Missing ${choice} option on ${id}`);
      option.click();
    }, choice);
    await page.waitForSelector('.act-next', { visible: true });
  };
  const finishMCs = async () => {
    while (await current()) {
      await chooseMC();
      await page.click('.act-next');
    }
    await page.waitForSelector('#done.active');
  };
  const assertFitsWithoutBlue = async () => {
    const { fits, blue } = await page.evaluate(() => {
      const screen = document.querySelector('.screen.active');
      const visible = [...screen.querySelectorAll('*')].filter(el => el.getClientRects().length);
      const colors = [document.documentElement, document.body, screen, ...visible].flatMap(el => {
        const style = getComputedStyle(el);
        return [
          style.color, style.background, style.borderColor, style.outlineColor, style.boxShadow,
          style.textDecorationColor, style.fill, style.stroke
        ];
      });
      const blue = colors.flatMap(color => [...color.matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, [^)]+)?\)/g)])
        .filter(([, r, g, b]) => +b > +r + 20 && +b >= +g - 5)
        .map(match => match[0]);
      const controls = [...screen.querySelectorAll('button, .card')].filter(el => el.getClientRects().length);
      const fits = innerWidth === 375 && innerHeight === 667 &&
        document.scrollingElement.scrollHeight <= innerHeight &&
        screen.scrollHeight <= screen.clientHeight &&
        controls.every(el => el.getBoundingClientRect().bottom <= innerHeight) &&
        (!screen.querySelector('.card') || screen.querySelector('.card').scrollHeight <= screen.querySelector('.card').clientHeight);
      return { fits, blue: [...new Set(blue)] };
    });
    assert.ok(fits, 'Visible screen and controls fit without vertical scrolling at 375×667');
    assert.deepEqual(blue, [], 'Computed colors contain no blue accents');
  };

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await ready();
  const day = await page.evaluate(() => window.__calichino.today());
  const { bus, other, busCount } = await page.evaluate(() => {
    const { cards, themes } = window.__calichino;
    return {
      bus: themes.find(t => t.id === 'bus'),
      other: themes.find(t => t.id === 'perros'),
      busCount: cards.filter(card => card.themes?.includes('bus')).length
    };
  });
  const mastered = { s: 6, d: day + 60, r: 9, seen: day - 40, lr: day - 30 };
  const old = await saved();
  old.appVersion = '1.12.36';
  old.state.cards = {
    't-la-parada': { p: { ...mastered, future: { value: 4 } }, a: mastered },
    't-en-la-esquina-por-favor': { p: { s: 2, d: day + 2, r: 3, seen: day - 2, lr: day - 1 }, a: mastered },
    'w-el-exito': { p: { s: 3, d: day - 1, r: 5, l: 4, cl: 3, seen: day - 20 } },
    'w-la-libra': { p: { s: 2, d: day, r: 3, l: 2, nm: 2, seen: day - 10 } }
  };
  Object.assign(old.state.meta, { newDay: day, newCount: 2, days: { [day - 1]: { n: 1, r: 1 } }, best: 1 });
  Object.assign(old.state.settings, { locale: 'de', newPerDay: 5 });
  old.state.marks = [{ k: 'test', id: 't-la-parada', term: 'la parada', es: 'La parada.', de: 'Die Haltestelle.', t: 1 }];
  old.state.plan = { ...old.state.plan, packs: { bus: { saved: true } } };
  delete old.state.plan.activePack;
  await load(old);

  const migrated = await saved();
  assert.equal(migrated.schemaVersion, 2);
  assert.deepEqual(migrated.state, {
    ...old.state,
    meta: { ...old.state.meta, knownKinds: ['vokabel', 'wendung', 'konjugation', 'synonym', 'literatur'] },
    plan: { ...old.state.plan, activePack: null }
  });
  assert.equal((await page.$$('#home #activeTheme')).length, 1);
  assert.equal(await text('#themeTitle'), bus.title);
  assert.equal(await text('#themeEmoji'), bus.emoji);
  assert.equal(await progress(), '0/14');
  assert.equal(await page.$eval('#dailyProgress', el => el.getAttribute('aria-valuenow')), '0');
  assert.equal(await page.$eval('#dailyProgressFill', el => el.style.width), '0%');
  assert.equal((await page.$$('#home #reviewBox, #home #konjBox, #home #modosBtn')).length, 0);
  assert.equal(await text('#startBtn'), 'Start');
  assert.equal(await page.$eval('#themeHeader', el => el.getAttribute('aria-label')), 'Thema wechseln');
  await assertFitsWithoutBlue();

  await page.click('#moreBtn');
  await page.waitForSelector('#more.active');
  assert.equal((await page.$$('#moreKonjBtn, #moreModosBtn')).length, 0);
  await assertFitsWithoutBlue();
  await page.click('#more [data-back]');

  await page.click('#startBtn');
  const initial = await page.evaluate(() => {
    const { session, cards } = window.__calichino;
    const topic = session.queue.slice(2, -2);
    return {
      type: session.type, warmup: session.queue.slice(0, 2),
      topicOnly: topic.every(unit => unit.phase === 'theme' && cards.find(card => card.id === unit.id).themes?.includes('bus')),
      learned: topic.filter(unit => unit.kind === 'review').map(unit => unit.id),
      fresh: topic.filter(unit => unit.kind === 'new').length,
      verbs: session.queue.slice(-2).map(({ id, phase, side, kind }) => ({
        phase, side, kind, tense: cards.find(card => card.id === id).verb?.tense
      }))
    };
  });
  assert.deepEqual(initial, {
    type: 'daily', warmup: ['w-el-exito', 'w-la-libra'].map(id => ({ id, side: 'p', kind: 'review', phase: 'warmup' })),
    topicOnly: true, learned: ['t-en-la-esquina-por-favor'], fresh: 3,
    verbs: Array.from({ length: 2 }, () => ({ phase: 'verb', side: 'a', kind: 'new', tense: 'Presente' }))
  });
  assert.equal((await saved()).state.plan.activePack, 'bus');
  assert.deepEqual(await header(), { label: null, emoji: null, dots: 3, lit: 2, aria: 'Festigen' });
  await assertFitsWithoutBlue();

  await page.click('.act-no');
  await page.waitForSelector('.card.mc');
  assert.equal((await current()).id, 'w-la-libra');
  const seenHeader = await header();
  assert.deepEqual(seenHeader, { label: null, emoji: null, dots: 3, lit: 1, aria: 'Neu' });
  await chooseMC();
  await page.click('#backBtn');
  await page.waitForSelector('.card.qview');
  assert.deepEqual(await header(), seenHeader, 'Back shows the header from before grading');
  await page.click('.act-next');
  await page.click('.act-next');
  assert.deepEqual(await current(), { id: 'w-el-exito', side: 'p', kind: 'practice', phase: 'warmup' });
  await chooseMC();
  await page.click('.act-next');
  assert.equal((await current()).id, 't-en-la-esquina-por-favor');
  await chooseMC();
  await page.click('.act-next');
  assert.equal((await current()).kind, 'new');
  assert.deepEqual(await header(), { label: 'Neu', emoji: bus.emoji, dots: 3, lit: 0, aria: 'Neu' });
  await assertFitsWithoutBlue();

  await finishMCs();
  const finished = (await saved()).state;
  assert.equal(finished.meta.days[day].n, 1);
  assert.equal(finished.meta.days[day].answered, 9);
  assert.equal(finished.meta.newDay, day);
  assert.equal(finished.meta.newCount, 5);
  assert.equal(finished.cards['w-la-libra'].p.s, 3, 'A warm-up review is rated');
  assert.equal(finished.cards['w-el-exito'].p.s, 2, 'A retry keeps the original rating');
  assert.equal(finished.cards['t-en-la-esquina-por-favor'].p.s, 3, 'A theme review is rated');
  assert.deepEqual(finished.cards['t-la-parada'], old.state.cards['t-la-parada']);
  assert.equal(await text('#doneAgain'), 'Noch eine Runde');
  await page.click('#doneThemeBtn');
  await page.waitForSelector('#themes.active');
  const busProgress = await text('#themeList [data-theme="bus"] .tc');
  assert.equal(busProgress, `5/${busCount}`);
  await page.click('#themes [data-back]');
  await page.click('#doneAgain');
  const extra = await page.evaluate(() => window.__calichino.session.queue);
  const phases = extra.map(unit => unit.phase);
  assert.equal(phases.filter(phase => phase === 'warmup').length, 0, 'Another round skips warm-up');
  assert.deepEqual(phases.slice(-2), ['verb', 'verb'], 'Another round ends with two verbs');
  const topicPhases = phases.slice(0, -2);
  assert.ok(topicPhases.length >= 5 && topicPhases.every(phase => phase === 'theme'),
    'Another round starts with at least five topic cards');
  assert.equal(extra.filter(unit => unit.phase === 'theme' && unit.kind === 'new').length, 5, 'Another round has a fresh topic allowance');
  await page.click('#quitBtn');
  assert.equal(await page.$eval('#streakSummary', el => el.hidden), true);
  assert.equal(await text('#startBtn'), 'Weiter');
  assert.equal(await progress(), '9/14');

  await page.click('#themeHeader');
  assert.equal(await text('#themeList [data-theme="bus"] .te'), bus.emoji);
  assert.equal(await text('#themeList [data-theme="bus"] b'), bus.title);
  assert.equal(await text('#themeList [data-theme="bus"] .tc'), busProgress);
  await page.click('#themeList [data-theme="perros"]');
  assert.equal(await text('#themeTitle'), other.title);
  const switched = await saved();
  assert.equal(switched.state.plan.activePack, 'perros');
  assert.deepEqual(switched.state.cards, finished.cards, 'Switching preserves progress for every card');
  await page.reload();
  await ready();
  assert.equal(await text('#themeTitle'), other.title);
  await page.click('#themeHeader');
  assert.equal(await text('#themeList [data-theme="bus"] .tc'), busProgress);
  await page.click('#themes [data-back]');

  const { indefinido, present, verbTotals, modosTotal } = await page.evaluate(() => {
    const { cards, MODOS, modoCards, state } = window.__calichino;
    const verbs = cards.filter(card => card.pack === 'verben-01');
    return {
      indefinido: verbs.find(card => card.verb.tense === 'Indefinido').id,
      present: verbs.find(card => card.verb.tense === 'Presente' && !state.cards[card.id]).id,
      verbTotals: ['Presente', 'Futuro', 'Indefinido', 'Imperfecto'].map(tense =>
        verbs.filter(card => card.verb.tense === tense).length).concat(verbs.length),
      modosTotal: MODOS.reduce((total, { id }) => total + modoCards(id).length, 0)
    };
  });
  const guided = await saved();
  guided.state.cards[indefinido] = { p: { s: 1, d: day + 1, future: { value: 4 } }, a: { s: 1, d: day } };
  guided.state.cards[present] = { a: { s: 1, d: day } };
  guided.state.plan.dailyGoalMinutes = 15;
  await load(guided);
  await page.click('#themeHeader');
  assert.deepEqual(await page.$$eval('#themeList .theme-section-head', headings => headings.map(el => el.textContent)),
    ['Verben & Zeiten', 'Themenpakete']);
  assert.equal(await text('#themeList .theme-section:first-child .theme-section-sub'), 'Empfohlene Reihenfolge für El Salvador');
  assert.deepEqual(await page.$$eval('#themeList .theme-section:first-child [data-verb-pack]', buttons => buttons.map(button => [
    button.dataset.verbPack, button.querySelector('b').textContent, button.querySelector('.tc').textContent
  ])), [
    ['Presente', 'Präsens', `3/${verbTotals[0]}`],
    ['Futuro', 'Zukunft', `0/${verbTotals[1]}`],
    ['Indefinido', 'Indefinido', `1/${verbTotals[2]}`],
    ['Imperfecto', 'Imperfecto', `0/${verbTotals[3]}`],
    ['all', 'Alle Zeiten gemischt', `4/${verbTotals[4]}`],
    ['modos', 'Modi', `${modosTotal} Karten`]
  ]);
  assert.equal((await page.$$('#themeList .theme-section:last-child [data-theme]')).length, 48);
  await page.click('#themeList [data-verb-pack="Indefinido"]');
  await page.waitForSelector('#session.active .card.mc');
  const filtered = await page.evaluate(() => {
    const { type, tense, queue } = window.__calichino.session;
    return { type, tense, queue };
  });
  assert.deepEqual(filtered, {
    type: 'konj', tense: 'Indefinido', queue: [{ id: indefinido, side: 'a', kind: 'review' }]
  });
  assert.match(await text('#sessionHead'), /^Indefinido/);
  const beforeAnswer = (await saved()).state;
  assert.deepEqual(beforeAnswer, guided.state, 'Opening a verb pack preserves saved progress');
  await chooseMC();
  const afterAnswer = (await saved()).state;
  assert.deepEqual(afterAnswer.cards[indefinido].p, { ...beforeAnswer.cards[indefinido].p, x: 1, xd: day, auto: 1 },
    'A clean active answer retires passive and keeps its previous progress');
  assert.deepEqual(afterAnswer.plan, beforeAnswer.plan);
  assert.deepEqual(afterAnswer.meta.days, {
    ...beforeAnswer.meta.days, [day]: { ...beforeAnswer.meta.days[day], answered: 10 }
  });
  await page.click('#quitBtn');
  assert.equal(await page.$eval('#streakSummary', el => el.hidden), true);

  // English labels, including the near miss 'batear' for 'batir' on the new active side.
  const english = await saved();
  english.state.plan.activePack = 'horno';
  english.state.settings.locale = 'en';
  english.state.meta.newCount = 0;
  delete english.state.meta.days[day];
  english.state.cards['w-batir'] = { p: mastered, a: { q: 1 } };
  await load(english);
  assert.equal(await text('#startBtn'), 'Start');
  assert.equal(await page.$eval('#themeHeader', el => el.getAttribute('aria-label')), 'Change topic');
  await page.click('#themeHeader');
  assert.deepEqual(await page.$$eval('#themeList .theme-section-head', headings => headings.map(el => el.textContent)),
    ['Verbs & Tenses', 'Topic packs']);
  assert.equal(await text('#themeList [data-verb-pack="all"] b'), 'All tenses mixed');
  await page.click('#themes [data-back]');
  await page.click('#startBtn');
  assert.deepEqual(await current(), { id: 'w-batir', side: 'a', kind: 'new', phase: 'theme' });
  assert.equal((await header()).label, 'New');
  await chooseMC('near');
  assert.equal(await text('.verdict .near'), 'Almost!');
  await page.click('.act-next');
  await finishMCs();
  assert.equal(await text('#doneAgain'), 'Another round');
  assert.equal(await text('#doneThemeBtn'), 'Switch topic');
  await page.click('#doneBtn');

  // Finish the last learning stage, then check the primary action and the empty-round fallback.
  const complete = await saved();
  complete.state.plan.activePack = 'bus';
  complete.state.cards = await page.evaluate(record => Object.fromEntries(window.__calichino.cards
    .filter(card => card.themes?.includes('bus')).map(card => [card.id, { p: record, a: record }])), mastered);
  complete.state.cards['t-la-parada'].p = { s: 4, d: day + 1, seen: day - 10 };
  await load(complete);
  await page.click('#startBtn');
  assert.deepEqual(await current(), { id: 't-la-parada', side: 'p', kind: 'review', phase: 'theme' });
  await page.click('.act-yes');
  await page.waitForSelector('#session.active .card.mc');
  assert.equal((await current()).phase, 'verb');
  await finishMCs();
  assert.equal(await text('#doneThemeComplete'), 'Topic complete');
  assert.ok(await page.$eval('#doneAgain', button => button.hidden));
  await page.click('#doneBtn');
  assert.equal(await text('#homeThemeComplete'), 'Topic complete');
  assert.equal(await text('#startBtn'), 'Continue');
  await page.click('#startBtn');
  await page.waitForSelector('#themes.active');
  await page.click('#themes [data-back]');

  complete.state.cards['t-la-parada'] = { p: { s: 1, d: day + 1, seen: day, lr: day } };
  await load(complete);
  await page.click('#startBtn');
  await page.waitForSelector('#toast.show');
  assert.equal(await text('#toast'), 'No cards are available for this round');
  assert.ok(await page.$('#home.active'));
  assert.equal(await current(), null);
  assert.deepEqual(errors, []);
  console.log('PASS daily-round home, practice, progress, completion, layout, and English labels');
} finally {
  server.kill();
  await browser?.close();
}
