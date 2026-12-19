import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { defaultThemeForLevel, planDailyRound } from '../../js/learning/daily-round.mjs';
import { newPlacement, recordPlacementAnswer } from '../../js/learning/placement.mjs';
import { decodeProgress, defaultState, encodeProgress } from '../../js/storage/progress-codec.mjs';
import { STORE_KEY } from '../../js/storage/progress.mjs';
import { assertMobileFit, waitForApp, withMobileBrowser } from './mobile-browser.mjs';

const kinds = ['vokabel', 'wendung', 'konjugation', 'synonym', 'literatur'];
const theme = (id, tier) => ({ id, tier });
const word = (id, rank = 1) => ({ id, rank, kind: 'vokabel', themes: [id], caliche: rank === 1 });
const verb = (id, rank, tense) => ({ id, rank, kind: 'konjugation', verb: { tense }, mc: { de_es: {} } });
const ctx = level => {
  const state = defaultState(kinds);
  return {
    day: 21, settings: state.settings, meta: state.meta, progress: state.cards,
    themes: [theme('bus', 'starter'), theme('dia', 'starter'), theme('preise', 'a2'),
      theme('casa', 'a2'), theme('escape', 'b1')],
    cards: [word('bus'), word('dia'), word('preise'), word('casa'), word('escape'),
      verb('present', 2, 'Presente'), verb('easiest', 1, 'Futuro'), verb('hardest', 4, 'Indefinido')],
    plan: { ...state.plan, level, activePack: 'dia', placement: newPlacement() }
  };
};

function answerWindow(context, right) {
  for (let i = 0; i < 5; i++) context.plan = recordPlacementAnswer(context, i < right);
}

test('generated themes have the specified tiers', () => {
  const index = JSON.parse(readFileSync(new URL('../../data/index.json', import.meta.url), 'utf8'));
  for (const [tier, ids] of Object.entries({
    starter: 'dia deseos bus cuerpo animales salud cheros',
    a2: 'preise fruta tienda cocina familia preguntar dinero tiempo lluvia horno casa llevar poner kaputt beides ropa lumbre recipientes perros jardin trafico acciones animos chisme gente cuerdas herramientas suelo strom planes',
    b1: 'conectores refranes tramites infancia escape roturas pronomen vida'
  })) {
    assert.deepEqual(index.themes.filter(theme => theme.tier === tier).map(theme => theme.id).sort(), ids.split(' ').sort());
  }
  assert.ok(index.themes.every(theme => ['starter', 'a2', 'b1'].includes(theme.tier)));
  for (const parent of ['fruta', 'perros', 'jardin']) {
    const expansion = JSON.parse(readFileSync(new URL(`../../data/packs/themen-${parent}2.json`, import.meta.url), 'utf8'));
    assert.ok(expansion.cards.every(card => card.themes.includes(parent)));
    assert.equal(index.themes.find(theme => theme.id === parent).tier, 'a2');
  }
});

test('rounds pick unfinished themes and cap verbs by level while keeping frequent Caliche available', () => {
  const context = ctx('a0');
  assert.equal(defaultThemeForLevel(context, 'a0'), 'dia');
  assert.equal(defaultThemeForLevel(context, 'a1'), 'dia');
  assert.equal(defaultThemeForLevel(context, 'a2'), 'preise');
  assert.equal(defaultThemeForLevel(context, 'b1'), 'escape');
  const mastered = { p: { s: 6 }, a: { s: 6 } };
  Object.assign(context.progress, { dia: mastered, preise: mastered, escape: mastered });
  assert.equal(defaultThemeForLevel(context, 'a0'), 'bus');
  assert.equal(defaultThemeForLevel(context, 'a2'), 'casa');
  assert.equal(defaultThemeForLevel(context, 'b1'), 'casa');
  context.progress.casa = mastered;
  assert.equal(defaultThemeForLevel(context, 'b1'), 'bus');

  context.progress.hardest = { a: { s: 2, d: 20 } };
  for (const [level, expected] of [['a0', []], ['a1', ['easiest']], ['a2', ['hardest', 'present']],
    ['b1', ['hardest', 'present']], [undefined, ['hardest', 'present']]]) {
    context.plan.level = level;
    const round = planDailyRound(context, { activeThemeId: 'bus' });
    assert.deepEqual(round.verbs.map(({ id }) => id), expected);
    assert.ok(round.theme.some(({ id }) => id === 'bus'));
  }
});

test('placement moves one level per five first answers and stops after three windows', () => {
  for (const [start, right, levels, packs] of [
    ['a0', 5, ['a1', 'a2', 'b1'], ['dia', 'preise', 'escape']],
    ['b1', 0, ['a2', 'a1', 'a0'], ['preise', 'dia', 'dia']]
  ]) {
    const context = ctx(start);
    const initial = context.plan;
    for (const [index, level] of levels.entries()) {
      answerWindow(context, right);
      assert.equal(context.plan.level, level);
      assert.equal(context.plan.activePack, packs[index]);
      assert.deepEqual(context.plan.placement, {
        active: index < 2, totalChecks: 5 * (index + 1), windowTotal: 0, windowRight: 0, stableWindows: 0
      });
    }
    assert.deepEqual(initial.placement, newPlacement());
    assert.equal(recordPlacementAnswer(context, !right), context.plan);
  }
});

test('placement stops after two stable windows and preserves a manually selected theme', () => {
  const context = ctx('a1');
  context.plan.manualTheme = true;
  context.plan.activePack = 'bus';
  answerWindow(context, 4);
  assert.equal(context.plan.level, 'a2');
  assert.equal(context.plan.activePack, 'bus');
  answerWindow(context, 3);
  assert.equal(context.plan.placement.stableWindows, 1);
  answerWindow(context, 2);
  assert.equal(context.plan.level, 'a1');
  assert.equal(context.plan.placement.stableWindows, 0);
  assert.equal(context.plan.activePack, 'bus');

  const stable = ctx('a1');
  answerWindow(stable, 3);
  assert.equal(stable.plan.placement.active, true);
  answerWindow(stable, 3);
  assert.deepEqual(stable.plan.placement, {
    active: false, totalChecks: 10, windowTotal: 0, windowRight: 0, stableWindows: 2
  });
});

const encode = state => encodeProgress(state, { appVersion: '1.12.43', revision: 1, now: 1 });

test('the codec distinguishes returning users from profiles partway through onboarding', () => {
  assert.equal(decodeProgress(null, kinds).state.settings.locale, 'en');
  const empty = defaultState(kinds);
  delete empty.settings.locale;
  const unfinished = decodeProgress(encode(empty), kinds).state;
  assert.equal(unfinished.settings.locale, 'en');
  assert.equal(unfinished.meta.onboardingDone, false);

  const old = structuredClone(empty);
  delete old.meta.onboardingDone;
  const existing = decodeProgress(encode(old), kinds).state;
  assert.equal(existing.settings.locale, 'de');
  assert.equal(existing.meta.onboardingDone, true);
  empty.meta.days[21] = { sec: 90 };
  const withHistory = decodeProgress(encode(empty), kinds).state;
  assert.equal(withHistory.settings.locale, 'de');
  assert.equal(withHistory.meta.onboardingDone, true);
  assert.deepEqual(withHistory.meta.days, empty.meta.days);
});

if (!process.argv.includes('--unit-only')) {
  test('onboarding fits in both languages, starts a beginner round and migrates an existing profile', async () => {
    await withMobileBrowser(async (page, url) => {
      await page.goto(url);
      await waitForApp(page);
      const state = () => page.evaluate(() => window.__calichino.state);
      const locale = () => page.$eval('html', el => el.lang);
      const step = () => page.$eval('#onboarding.active', el => Number(el.dataset.step));
      const text = selector => page.$eval(selector, el => el.textContent.trim());
      assert.equal(await locale(), 'en');
      assert.equal(await step(), 1);
      assert.equal((await state()).meta.onboardingDone, false);
      assert.equal(await page.$('#placeBtn'), null);

      for (const language of ['de', 'en']) {
        await page.click(`#onboarding [data-locale="${language}"]`);
        assert.equal(await locale(), language);
        for (const screen of [1, 2, 3, 4]) {
          assert.equal(await step(), screen);
          await assertMobileFit(page, '#onboarding.active');
          assert.equal((await page.$$('#onboardingDots .on')).length, 1);
          if (screen === 2) {
            const welcome = await text('#onboardingWelcome');
            assert.match(welcome, /Evelyn/);
            assert.equal((await page.$$('#onboardingWelcome li')).length, 4);
          }
          if (screen === 3) {
            assert.equal(await page.$eval('#onboarding [data-goal="10"]', el => el.getAttribute('aria-pressed')), 'true');
            assert.equal(await page.$eval('#onboardingRead', el => el.getAttribute('aria-pressed')), 'true');
            if (language === 'en') {
              await page.click('#onboarding [data-goal="15"]');
              await page.click('#onboardingRead');
              assert.equal((await state()).plan.dailyGoalMinutes, 15);
              assert.equal((await state()).settings.tts, false);
            }
          }
          if (screen === 4) {
            const options = await text('#onboarding [data-onboarding-step="4"]');
            assert.doesNotMatch(options, /\b(?:A0|A1|A2|B1)\b/i);
          } else {
            await page.click('#onboardingNext');
          }
        }
        if (language === 'de') {
          for (let i = 0; i < 3; i++) await page.click('#onboardingBack');
        }
      }

      assert.equal(await text('#onboarding [data-level="a0"] b'), 'Brand new');
      assert.equal(await page.$eval('#onboardingNext', el => el.disabled), true);
      await page.click('#onboarding [data-level="a0"]');
      await page.click('#onboardingNext');
      await assertMobileFit(page, '#home.active');
      assert.deepEqual((await state()).plan, {
        ...defaultState(kinds).plan, dailyGoalMinutes: 15, level: 'a0', activePack: 'dia',
        manualTheme: false, placement: newPlacement()
      });
      assert.equal((await state()).meta.onboardingDone, true);
      await page.click('#moreBtn');
      await assertMobileFit(page, '#more.active');
      await page.click('#replayOnboarding');
      assert.equal(await step(), 1);
      await page.click('#onboardingBack');
      await page.click('#more [data-back]');
      await page.click('#startBtn');
      const session = await page.evaluate(() => window.__calichino.session);
      assert.equal(session.activeThemeId, 'dia');
      assert.ok(session.queue.length >= 5);
      assert.ok(session.queue.every(unit => unit.phase !== 'verb'));
      for (let i = 0; i < 5; i++) {
        await assertMobileFit(page, '#session.active');
        await page.evaluate(() => {
          const { cards, session } = window.__calichino;
          const { id, side } = session.queue[session.pos];
          const card = cards.find(card => card.id === id);
          const correct = card.mc[side === 'p' ? 'es_de' : 'de_es'].correct;
          Array.from(document.querySelectorAll('.opts .opt')).find(button => button.textContent === correct).click();
        });
        await page.waitForSelector('#cardArea .act-next', { visible: true });
        await assertMobileFit(page, '#session.active');
        if (i < 4) await page.click('#cardArea .act-next');
      }
      assert.equal((await state()).plan.level, 'a1');
      assert.equal((await state()).plan.placement.totalChecks, 5);
      assert.equal(await page.$('#toast.show'), null);
      await page.click('#backBtn');
      await page.click('#cardArea .act-next');
      assert.equal((await state()).plan.placement.totalChecks, 5);
      await page.reload();
      await waitForApp(page);
      assert.equal((await state()).plan.placement.totalChecks, 5);
      await page.click('#themeBtn');
      await page.click('#themes [data-theme="bus"]');
      assert.equal((await state()).plan.manualTheme, true);
      assert.equal((await state()).plan.activePack, 'bus');

      const old = defaultState(kinds);
      delete old.meta.onboardingDone;
      delete old.settings.locale;
      old.cards = { 'c-chivo': { p: { s: 4, q: 1, extra: [false] }, a: { s: 3, q: 1 } } };
      old.marks = [{ id: 'c-chivo', k: 'test', es: 'chivo', de: 'toll' }];
      old.meta.days[21] = { n: 1, sec: 90 };
      await page.evaluate((key, raw) => localStorage.setItem(key, raw), STORE_KEY, encode(old));
      await page.reload();
      await waitForApp(page);
      assert.equal(await locale(), 'de');
      assert.equal(await page.$('#onboarding.active'), null);
      assert.equal((await state()).meta.onboardingDone, true);
      assert.deepEqual((await state()).cards, old.cards);
      assert.deepEqual((await state()).marks, old.marks);
      assert.deepEqual((await state()).meta.days, old.meta.days);
      const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).state, STORE_KEY);
      assert.deepEqual(saved.cards, old.cards);
      assert.equal(saved.settings.locale, 'de');
      await assertMobileFit(page, '#home.active');
      await page.click('#moreBtn');
      await assertMobileFit(page, '#more.active');
    });
  });
}
