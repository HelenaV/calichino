import { seedReturningProfile } from './returning-profile.mjs';
// v1.9: session heading, no repeat of a correctly answered card, pull-in must not
// bring back a Neu card whose new due date sits on the +3-day window, wording.
// v1.10: isGenuineNear (Knapp daneben only for a real near miss).
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
const PORT = 8769;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await seedReturningProfile(page);
await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const URL_ = `http://127.0.0.1:${PORT}/index.html`;
const C = (fn, ...args) => page.evaluate(fn, ...args);
const ready = () => page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);

await page.goto(URL_, { waitUntil: 'networkidle0' }); await ready();

// ---- heading + no requeue of a correct Neu answer (same direction) ----
await page.evaluate(() => {
  const C = window.__calichino;
  const t = C.today();
  C.state.cards = {};
  C.state.meta = { newDay: t, newCount: 0, knownPacks: [], days: {}, best: 0, themePick: { day: t, id: 'familia' } };
  C.state.plan.activePack = 'familia';
  C.state.settings.newPerDay = 8;
  C.state.marks = [];
});
await page.click('#moreBtn'); await page.click('#more [data-back]');
ok((await page.$eval('#themeTitle', e => e.textContent)).includes('Familie'), 'home shows Familie theme');
await page.click('#startBtn');
await page.waitForSelector('#session.screen.active .card');
const head = await C(() => {
  const el = document.getElementById('sessionHead');
  const cs = el ? getComputedStyle(el) : null;
  const r = el ? el.getBoundingClientRect() : null;
  return {
    text: el && el.textContent,
    color: cs && cs.color,
    fontSize: cs && cs.fontSize,
    overflow: !!(el && (el.scrollWidth > el.clientWidth + 1)),
    fits: r && r.right <= innerWidth + 1 && r.bottom <= 80,
    topbarBottom: document.querySelector('.topbar')?.getBoundingClientRect().bottom
  };
});
ok(head.text && /Familie/.test(head.text) && !/Neu/.test(head.text), 'daily round heading shows the active theme: ' + head.text);
ok(head.color === 'rgb(168, 154, 138)', 'heading uses muted light text (no blue): ' + head.color);
ok(head.fontSize === '12px' && head.fits && !head.overflow, 'heading is small and fits 375px: ' + JSON.stringify(head));

const q0 = await C(() => {
  const s = window.__calichino.session;
  const keys = s.queue.map(u => u.id + ':' + u.side);
  const sidesMatchPhases = s.queue.every(u =>
    (u.phase === 'theme' && u.side === 'p') || (u.phase === 'verb' && u.side === 'a')
  );
  return { keys, uniq: new Set(keys).size, sidesMatchPhases, type: s.type };
});
ok(q0.uniq === q0.keys.length, 'initial new-session queue has no duplicate id+direction');
ok(q0.sidesMatchPhases && q0.type === 'daily', 'fresh daily round uses Verstehen (ES→DE) for theme cards and active recall for verb cards');

const first = await C(() => {
  const C = window.__calichino;
  const it = C.session.queue[C.session.pos];
  const card = C.cards.find(c => c.id === it.id);
  return { id: it.id, side: it.side, key: it.id + ':' + it.side, correct: card.mc.es_de.correct, n: C.session.queue.length };
});
await page.evaluate(text => {
  const btn = [...document.querySelectorAll('.opt')].find(b => b.textContent.trim() === text);
  if (!btn) throw new Error('correct option not found: ' + text);
  btn.click();
}, first.correct);
await page.waitForSelector('.act-next', { visible: true });
await page.click('.act-next');
await page.waitForSelector('.card.mc, .card.flip');
const afterOk = await C(key => {
  const s = window.__calichino.session;
  const rest = s.queue.slice(s.pos).map(u => u.id + ':' + u.side);
  return { rest, again: rest.includes(key), doneOk: !!s.doneOk[key], n: s.queue.length };
}, first.key);
ok(afterOk.doneOk && !afterOk.again && afterOk.n === first.n, 'correct Neu card does not come back in the same session (same direction): ' + JSON.stringify(afterOk));

// a wrong answer is re-asked once, at the end of the theme phase
const second = await C(() => {
  const C = window.__calichino;
  const it = C.session.queue[C.session.pos];
  const card = C.cards.find(c => c.id === it.id);
  const wrong = card.mc.es_de.wrong || card.mc.es_de.near;
  return { id: it.id, side: it.side, key: it.id + ':' + it.side, wrong, n: C.session.queue.length };
});
await page.evaluate(text => {
  const btn = [...document.querySelectorAll('.opt')].find(b => b.textContent.trim() === text);
  if (!btn) throw new Error('wrong option not found: ' + text);
  btn.click();
}, second.wrong);
await page.waitForSelector('.act-next', { visible: true });
const afterBad = await C(key => {
  const s = window.__calichino.session;
  const keys = s.queue.map(u => u.id + ':' + u.side);
  const lastTheme = s.queue.findLast(u => u.phase === 'theme');
  const last = lastTheme && lastTheme.id + ':' + lastTheme.side;
  const copies = keys.filter(k => k === key).length;
  return { last, copies, n: s.queue.length, grew: s.queue.length };
}, second.key);
ok(afterBad.copies === 2 && afterBad.last === second.key && afterBad.n === second.n + 1, 'wrong answer is re-asked once, at the end of the theme phase: ' + JSON.stringify(afterBad));
await page.click('#quitBtn');

// ---- the learner's pull-in hypothesis ----
// A correct Neu review moves step 1 → 2 and sets due to today+3, which equals the
// pull-in window. That unit must not be pulled into a review (Neu is never pullable,
// and a card reviewed today is never pulled in).
const pull = await C(() => {
  const C = window.__calichino;
  const t = C.today();
  // pick two familia cards with a Verstehen side
  const fam = C.cards.filter(c => (c.themes || []).includes('familia') && c.mc && c.mc.es_de);
  const a = fam[0], b = fam[1], c = fam[2];
  // a: just answered correctly in Neu (the learner's case): was step 1, now step 2, due +3
  C.state.cards = {};
  C.rate(a.id, 'p', true, 'clueless'); // from new (no s) rate uses s||1 → step 2, d=t+3
  const pa = C.state.cards[a.id].p;
  const caseA = { s: pa.s, d: pa.d - t, stage: C.stageOf(pa.s), lr: pa.lr, inQ: C.reviewQueue().some(u => u.id === a.id && u.side === 'p') };
  // b: Festigen, due in 3 days, NOT reviewed today → should be pullable if something in the theme is due
  C.state.cards[b.id] = { p: { s: 3, d: t, r: 2, lr: t - 10, seen: t - 20 } }; // due today, so a review session has a theme hook
  C.state.cards[c.id] = { p: { s: 5, d: t + 3, r: 4, lr: t - 5, seen: t - 40 } }; // Sitzt, due in 3 days, should pull in
  const q1 = C.reviewQueue();
  const pulledC = q1.some(u => u.id === c.id && u.side === 'p' && u.early);
  const pulledA = q1.some(u => u.id === a.id && u.side === 'p');
  // c was then "reviewed today" with due still +3 (Festigen/Sitzt) — must drop out
  C.state.cards[c.id].p.lr = t;
  const q2 = C.reviewQueue();
  const pulledCAfter = q2.some(u => u.id === c.id && u.side === 'p');
  // Neu step 2, due +3, even if lr is old (should still be blocked as Neu)
  C.state.cards[a.id].p.lr = t - 2;
  const q3 = C.reviewQueue();
  const pulledNeu = q3.some(u => u.id === a.id && u.side === 'p');
  return { caseA, pulledC, pulledA, pulledCAfter, pulledNeu, q1n: q1.length };
});
ok(pull.caseA.s === 2 && pull.caseA.d === 3 && pull.caseA.stage === 1 && !pull.caseA.inQ, 'Neu correct (step 2, due +3) is not pulled into a review: ' + JSON.stringify(pull.caseA));
ok(pull.pulledC && !pull.pulledA, 'Sitzt card due in 3 days is pulled; the just-answered Neu card is not: ' + JSON.stringify({ pulledC: pull.pulledC, pulledA: pull.pulledA }));
ok(!pull.pulledCAfter, 'a card reviewed today is not pulled in, even if due in 3 days');
ok(!pull.pulledNeu, 'Neu stays un-pullable even when lastReviewed is not today');

// ---- wording: habitual vs grammatical ----
const words = await C(() => {
  const iba = window.__calichino.cards.find(c => c.id === 'v-ir-imperfecto-yo' || (c.meaning || '').includes('ging (gewohnheitsmäßig)') || (c.meaning || '').includes('ging (regelmäßig)'));
  const leftover = window.__calichino.cards.filter(c => /ging \(regelmäßig\)|sahen \(regelmäßig\)/.test(c.meaning || ''));
  return { iba: iba && { id: iba.id, meaning: iba.meaning }, leftover: leftover.map(c => c.id) };
});
ok(words.iba && /gewohnheitsmäßig/.test(words.iba.meaning || ''), 'iba meaning uses gewohnheitsmäßig: ' + JSON.stringify(words.iba));
ok(words.leftover.length === 0, 'no habitual "regelmäßig" left in meanings: ' + JSON.stringify(words.leftover));

// ---- back arrow: previous answered card, read-only, no extra scoring ----
await page.evaluate(() => {
  const C = window.__calichino;
  C.state.cards = {};
  C.state.meta = { newDay: C.today(), newCount: 0, knownPacks: [], days: {}, best: 0, themePick: { day: C.today(), id: 'familia' } };
  C.state.plan.activePack = 'familia';
  C.state.settings.newPerDay = 8;
});
await page.click('#moreBtn'); await page.click('#more [data-back]');
await page.click('#startBtn');
await page.waitForSelector('#session.screen.active .card');
ok(await page.$eval('#backBtn', e => e.disabled), 'back arrow is disabled on the first card');
const c1 = await C(() => {
  const C = window.__calichino;
  const it = C.session.queue[0];
  const card = C.cards.find(c => c.id === it.id);
  return { key: it.id + ':' + it.side, correct: card.mc.es_de.correct, nRight: C.session.stats.right };
});
await page.evaluate(text => { [...document.querySelectorAll('.opt')].find(b => b.textContent.trim() === text).click(); }, c1.correct);
await page.waitForSelector('.act-next', { visible: true });
await page.click('.act-next');
await page.waitForSelector('.card');
ok(!(await page.$eval('#backBtn', e => e.disabled)), 'back arrow is enabled after leaving an answered card');
const mid = await C(() => window.__calichino.session.queue[window.__calichino.session.pos].id);
const rightsBefore = await C(() => window.__calichino.session.stats.right);
await page.click('#backBtn');
await page.waitForSelector('.card.review');
const backView = await C(() => {
  const v = document.querySelector('.verdict .v');
  const expl = document.querySelector('.card .note, .card .term-line, .card .verbtag, .card .answer');
  const live = !!document.querySelector('.opt:not([disabled])');
  return { verdict: v && v.textContent, hasExpl: !!expl, live, pos: window.__calichino.session.log[window.__calichino.session.look].pos, look: window.__calichino.session.look };
});
ok(backView.verdict && /Richtig/.test(backView.verdict) && backView.hasExpl && !backView.live && backView.pos === 0, 'back shows the previous card read-only with result and explanation: ' + JSON.stringify(backView));
ok((await C(() => window.__calichino.session.stats.right)) === rightsBefore, 'going back does not change the score');
await page.click('.act-next');
await page.waitForFunction(id => window.__calichino.session.look == null && window.__calichino.session.queue[window.__calichino.session.pos].id === id, {}, mid);
ok(await C(() => window.__calichino.session.look == null && !document.querySelector('.card.review')), 'Weiter from a review returns to the current unanswered card');

// ---- Konjugation: no verb/tense hint before the answer ----
await page.click('#quitBtn');
await page.evaluate(() => { window.__calichino.state.cards = {}; });
await page.click('#moreBtn'); await page.click('#more [data-back]');
{
  await C(() => window.__calichino.startKonjSession());
  await page.waitForSelector('.card.mc');
  ok(!!(await page.$('.card-area.covered')), 'Konjugation starts covered (only German visible)');
  ok(!(await page.$('.reveal-hint')), 'no Tippen-zum-Aufdecken hint');
  await reveal(page);
  const before = await C(() => {
    const hint = document.querySelector('.hero .hint, .card > .hint');
    const tag = document.querySelector('.verbtag');
    const it = window.__calichino.session.queue[0];
    const card = window.__calichino.cards.find(c => c.id === it.id);
    /* revealed by test */
    return { hint: hint && hint.textContent, tag: tag && tag.textContent, opts: [...document.querySelectorAll('.opt')].map(b => b.textContent.trim()), correct: card.mc.de_es.correct, tense: card.verb && card.verb.tense, inf: card.verb && card.verb.inf };
  });
  ok(!before.hint && !before.tag, 'Konjugation question has no verb/tense/person hint: ' + JSON.stringify(before));
  await page.evaluate(text => { const b = [...document.querySelectorAll('.opt')].find(x => x.textContent.trim() === text); if (b) b.click(); }, before.correct);
  await page.waitForSelector('.verbtag, .answer .note');
  const after = await C(() => ({ tag: (document.querySelector('.verbtag') || {}).textContent, forms: (document.querySelector('.answer .forms') || {}).textContent }));
  ok(after.tag && after.tag.includes(before.inf) && after.tag.toLowerCase().includes(before.tense.toLowerCase()), 'verb and tense appear after answering (v1.12.20: "<inf> · <tense>"): ' + JSON.stringify(after));
  ok(after.forms && after.forms.split(', ').length >= 4, 'the forms row appears after answering: ' + JSON.stringify(after));
}

// ---- isGenuineNear: "Knapp daneben" only for a real near miss ----
const nearCases = await C(() => {
  const C = window.__calichino;
  const fn = C.isGenuineNear;
  const comp = C.cards.find(c => c.id === 't-el-compadre');
  const mant = C.cards.find(c => c.id === 'w-la-mantequilla');
  const konj = C.cards.find(c => c.kind === 'konjugation' || c.verb);
  return {
    schwager: fn('der Taufpate meines Kindes', 'der Schwager der Familie', comp),
    pate: fn('der Taufpate meines Kindes', 'der Pate des Kindes', comp),
    mantequila: fn('mantequilla', 'mantequila', mant),
    margarine: fn('Butter', 'Margarine', mant),
    nachher: fn('es fehlt', 'nachher', C.cards.find(c => c.id === 'e-hacer-falta')),
    konjNear: konj ? fn(konj.mc.de_es.correct, konj.mc.de_es.near, konj) : null,
    konjPair: konj && [konj.mc.de_es.correct, konj.mc.de_es.near]
  };
});
ok(!nearCases.schwager, 'Schwager vs Taufpate is Falsch, not Knapp daneben');
ok(nearCases.pate, 'Pate des Kindes is a genuine near of Taufpate');
ok(nearCases.mantequila, 'mantequila is a genuine spelling near of mantequilla');
ok(!nearCases.margarine, 'Margarine vs Butter is Falsch, not Knapp daneben');
ok(!nearCases.nachher, 'nachher vs es fehlt is Falsch, not Knapp daneben');
ok(nearCases.konjNear, 'Konjugation declared near (competing tense) is Knapp daneben: ' + JSON.stringify(nearCases.konjPair));

ok(errors.length === 0, 'no console errors ' + JSON.stringify(errors));
await browser.close(); srv.kill();
