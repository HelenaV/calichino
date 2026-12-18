import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
const PORT = 8766;
const SHOTS_DIR = process.env.SHOTS || new URL('./shots', import.meta.url).pathname;
(await import('fs')).mkdirSync(SHOTS_DIR, { recursive: true });
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const APP_URL = `http://127.0.0.1:${PORT}/index.html`;
const C = fn => page.evaluate(fn);

// ---- migration from the legacy storage key ----
await page.goto(APP_URL, { waitUntil: 'networkidle0' });
await page.evaluate(() => {
  const t = Math.floor(Date.now() / 86400e3);
  localStorage.setItem('calichino.state.v1', JSON.stringify({ v: 3,
    cards: { 'w-el-exito': { p: { s: 4, d: t + 3, r: 5, l: 1, nm: 0, cl: 1, seen: t - 20 }, a: { s: 3, d: t + 7 } },
             'w-la-libra': { p: { s: 5, d: t + 30 } },
             'c-chivo': { p: { x: 1, xd: t - 1 } },
             'c-pisto': { p: { q: 1 } } },
    meta: { newDay: -1, newCount: 0, knownPacks: ['verben-01', 'wortschatz-01', 'caliche-01'] },
    settings: { newPerDay: 15, kinds: ['vokabel'], slow: false } }));
});
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
const st = await C(() => window.__calichino.state);
const saved = await C(() => JSON.parse(localStorage.getItem('calichino.progress.v2')));
ok(st.v === 3 && saved.schemaVersion === 2 && saved.state.v === undefined, 'legacy v3 state is stored in a v2 envelope');
ok(st.cards['w-el-exito'].p.s === 4 && st.cards['w-el-exito'].a.s === 3, 'each side keeps its learned step');
ok(st.cards['w-la-libra'].p.s === 5, 'saved step 5 progress remains at the start of Sitzt');
ok(st.cards['c-chivo'].p.x === 1 && !st.cards['c-chivo'].a, 'old "Kenn ich sowieso" retires passive only');
ok(st.cards['c-pisto'].p.q === 1, 'placement flag kept on passive');
ok(st.settings.kinds.includes('wendung') && st.settings.kinds.includes('literatur'), 'all learning packs switched on');
const n = await C(() => window.__calichino.cards.length);
ok(n >= 900, 'cards loaded: ' + n);
const types = await C(() => window.__calichino.cards.every(c => c.type === 'Wort' || c.type === 'Wendung'));
ok(types, 'every card has type Wort/Wendung');
const vayas = await C(() => window.__calichino.cards.find(c => c.id === 'v-ir-subjuntivo-tu'));
ok(!/geh nicht! \(verneint\)/.test(vayas.meaning) && /no \+ vayas = geh nicht/.test(vayas.meaning), 'vayas gloss fixed: ' + vayas.meaning);

// ---- fresh state for flow tests ----
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
await page.screenshot({ path: SHOTS_DIR + '/v12-home.png', fullPage: true });
ok(await page.$$eval('#stats .stats-row', e => e.length) === 2, 'stats show Verstehen + Abrufen rows');

// placement: passive only
await page.click('#placeBtn');
await page.waitForSelector('.card.place');
await page.screenshot({ path: SHOTS_DIR + '/v12-place.png' });
const placeSides = await C(() => window.__calichino.session.queue.every(q => q.side === 'p'));
ok(placeSides, 'placement queue asks passive side only');
await C(() => { const s = window.__calichino.session; s.queue.length = s.total = 2; });
const pid = await C(() => { const s = window.__calichino.session; return s.queue[s.pos].id; });
await page.click('[data-p="retire"]');
const pid2 = await C(() => { const s = window.__calichino.session; return s.queue[s.pos].id; });
await page.click('[data-p="learn"]');
const r = await page.evaluate((a, b) => ({ a: window.__calichino.state.cards[a], b: window.__calichino.state.cards[b] }), pid, pid2);
ok(r.a.p.x === 1 && !r.a.a, 'placement retire: passive retired, active untouched');
ok(r.b.p.q === 1 && !r.b.p.s && !r.b.a, 'placement learn: passive queued, active untouched');
ok(await page.$eval('#doneText', el => el.textContent) === '1 aussortiert · 1 zum Lernen', 'placement summary shows retired and learning counts');
await page.click('#doneBtn');

// include the retired card in today's theme so its active side appears in the new session
await page.evaluate(id => { const C = window.__calichino; const t = C.themeOfDay(); const c = C.cards.find(x => x.id === id); c.themes = (c.themes || []).concat(t.id); C.state.settings.newPerDay = 100; }, pid);
await C(() => window.__calichino.startNewSession());
await page.waitForSelector('.card.mc');
const nus = await C(() => window.__calichino.newUnits().map(x => x.id + ':' + x.side));
ok(nus.includes(pid + ':a'), 'active side of a passively retired card is available as new unit');
ok(!nus.includes(pid2 + ':a'), 'active side of a card flagged for learning waits for passive progress');
ok(!(await page.$('.badge')), 'no badges on card');
ok((await page.$$('.pips i')).length === 3, 'three stage pips shown');
ok((await page.$$('.opts .opt')).length === 4, '4 MC tiles');
ok(await page.$$eval('.known-row button', buttons => buttons.length === 1 && buttons[0].textContent === 'Kenn ich sowieso'), 'only Kenn ich sowieso is offered on new cards');

// go to an active new unit, mark "Kenn ich sowieso" -> only active retired
for (let i = 0; i < 40; i++) {
  const it = await C(() => { const s = window.__calichino.session; return s.queue[s.pos]; });
  if (it.side === 'a' && it.kind === 'new') break;
  await page.click('[data-k="retire"]');
  const progress = await page.evaluate(id => window.__calichino.state.cards[id], it.id);
  ok(progress.p.x === 1 && !progress.a, 'passive Kenn ich sowieso retires only the passive side');
  await page.waitForSelector('.card');
}
const itA = await C(() => { const s = window.__calichino.session; return s.queue[s.pos]; });
ok(itA.side === 'a', 'reached active new card');
ok(!!(await page.$('.card-area.covered')), 'DE→ES starts covered');
await reveal(page);
await page.screenshot({ path: SHOTS_DIR + '/v12-active.png' });
ok(!!(await page.$('.sentence.sec .gap')), 'active card shows gapped Spanish');
ok(!(await page.$('.card-area.covered')), 'tap uncovers cloze and options');
await page.click('[data-k="retire"]');
const ra = await page.evaluate(id => window.__calichino.state.cards[id], itA.id);
ok(ra.a.x === 1, 'active "Kenn ich sowieso" retires active side');
// answer a new passive MC normally
const pNewId = await C(() => window.__calichino.cards.find(c => c.kind !== 'konjugation' && !c.passiveOnly && !window.__calichino.state.cards[c.id]).id);
await page.click('#quitBtn');

// active side not new on the same day a passive card was introduced
await page.evaluate(id => { const C = window.__calichino; C.state.cards[id] = { p: { s: 1, d: C.today() + 1, seen: C.today(), r: 1 } }; }, pNewId);
await C(() => window.__calichino.startNewSession()); await page.waitForSelector('.card');
const q2 = await C(() => window.__calichino.session.queue.map(x => x.id + ':' + x.side));
ok(!q2.includes(pNewId + ':a'), 'active side waits until the day after passive intro');
await page.click('#quitBtn');
await page.evaluate(id => { const C = window.__calichino; C.state.cards[id].p.seen = C.today() - 1; C.state.meta.newCount = 0; C.state.cards = { ...C.state.cards }; }, pNewId);
// put it first by flagging q
await page.evaluate(id => { window.__calichino.state.cards[id].a = { q: 1 }; }, pNewId);
const q3 = await C(() => window.__calichino.newUnits().map(x => x.id + ':' + x.side));
ok(q3.includes(pNewId + ':a'), 'active side becomes new the next day');

// review: due units per side
await page.evaluate(() => {
  const C = window.__calichino; const t = C.today();
  C.state.cards = { 'w-el-exito': { p: { s: 6, d: t + 80 }, a: { s: 3, d: t, r: 3 } } };
  C.state.settings.newPerDay = 0;
});
await page.click('#moreBtn'); await page.click('#more [data-back]');
await page.evaluate(() => window.__calichino.startReviewSession()); await page.waitForSelector('.card.flip');
const it3 = await C(() => { const s = window.__calichino.session; return s.queue; });
ok(it3.length === 1 && it3[0].side === 'a', 'only the due side (active) is reviewed');
await page.click('.act-yes'); await new Promise(r => setTimeout(r, 400));
const ex = await C(() => window.__calichino.state.cards['w-el-exito']);
ok(ex.a.s === 4 && ex.p.s === 6 && ex.p.x === 1, 'a clean active review retires passive and preserves its step');

// retired list per side + restore
await page.evaluate(() => { const C = window.__calichino; C.state.cards['c-chivo'] = { p: { x: 1 }, a: { s: 2, d: C.today() + 3 } }; });
await page.goto(APP_URL, { waitUntil: 'networkidle0' }).catch(() => {});
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
await page.evaluate(() => { const C = window.__calichino; C.state.cards['c-chivo'] = { p: { x: 1 }, a: { s: 2, d: C.today() + 3 } }; });
await page.click('#moreBtn'); await page.click('#goalChips [data-goal="15"]'); await page.click('#goalChips [data-goal="10"]');
await page.click('#retiredBtn');
const items = await page.$$eval('#retiredList .item', e => e.map(x => x.textContent));
ok(items.length === 1 && items[0].includes('Verstehen'), 'retired list shows side: ' + items[0]);
await page.click('#retiredList .item button');
await page.click('#retired [data-back]'); await page.click('#more [data-back]');
const ch = await C(() => window.__calichino.state.cards['c-chivo']);
ok(!ch.p && ch.a.s === 2, 'restore brings back only that side');

// ===== Daily round, themes, streak, Herleitung, marks =====
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
const th = await C(() => window.__calichino.themes);
ok(th.length >= 12, 'themes in index: ' + th.length);
ok(th.every(t => t.count >= 14), 'every theme has >= 14 cards: ' + th.map(t => t.id + ':' + t.count).join(' '));
const pron = await C(() => { const C = window.__calichino; const cs = C.cards.filter(c => (c.themes || []).includes('pronomen'));
  const bad = cs.filter(c => { const o = c.mc.de_es, g = (c.anchor.es.match(/\[\[(.+?)\]\]/) || [])[1];
    return !g || g.toLowerCase() !== o.correct.toLowerCase() || /\bvos\b/i.test(JSON.stringify(c)) || c.kind !== 'wendung' || c.note; }).map(c => c.id);
  return { n: cs.length, bad, th: C.themes.some(t => t.id === 'pronomen') }; });
ok(pron.th && pron.n === 30 && pron.bad.length === 0, 'theme "lo, la, le & se lo": 30 Wendung cards, marker = correct option, no vos, no note ' + JSON.stringify(pron));
const tod = th[0];
ok((await page.$eval('#themeTitle', e => e.textContent)) === tod.title, 'home shows the default active theme: ' + tod.title);
await page.click('#themeBtn');
await page.click(`#themeList [data-theme="${tod.id}"]`);
await page.screenshot({ path: SHOTS_DIR + '/v13-home.png', fullPage: true });
await page.evaluate(() => { const C = window.__calichino; C.state.cards['w-el-exito'] = { p: { s: 3, d: C.today(), r: 2 } }; });
await page.click('#moreBtn'); await page.click('#more [data-back]');
ok((await page.$eval('#roundStatus', e => e.textContent)).includes('1 zum Aufwärmen'), 'home shows one warm-up card');
await page.click('#startBtn'); await page.waitForSelector('.card.flip');
const nq = await C(() => window.__calichino.session);
ok(nq.type === 'daily' && nq.queue[0].phase === 'warmup' && nq.queue[0].kind === 'review' && nq.queue[0].id === 'w-el-exito', 'daily round begins with the due review');
const verbStart = nq.queue.findIndex(q => q.phase === 'verb');
const [topic, verbs] = await page.evaluate((tid, verbStart) => {
  const { cards, session } = window.__calichino;
  return [
    session.queue.slice(1, verbStart).every(q => q.phase === 'theme' && q.kind === 'new' &&
      cards.find(c => c.id === q.id).themes?.includes(tid)),
    session.queue.slice(verbStart).every(q => q.phase === 'verb' && q.kind === 'new' && q.side === 'a' &&
      cards.find(c => c.id === q.id).pack === 'verben-01')
  ];
}, tod.id, verbStart);
ok(verbStart > 1 && topic, 'daily round continues with new cards from the active theme');
ok(nq.queue.length - verbStart === 2 && verbs, 'daily round ends with two new verb cards');
await page.click('.act-yes');
await page.waitForSelector('.card.mc');
await page.screenshot({ path: SHOTS_DIR + '/v13-newcard.png' });
for (let i = 0; i < 300; i++) {
  if (!(await C(() => !!window.__calichino.session))) break;
  if (await page.$('.opt:not(.correct):not(.wrong):not(.dim)')) {
    await reveal(page);
    await page.evaluate(() => { const C = window.__calichino; const s = C.session; const it = s.queue[s.pos]; const card = C.cards.find(c => c.id === it.id);
      const dir = it.side === 'p' ? 'es_de' : 'de_es'; const want = card.mc[dir].correct;
      [...document.querySelectorAll('.opt')].find(b => b.textContent === want).click(); });
    await page.waitForSelector('.act-next', { visible: true }); await page.click('.act-next');
  } else if (await page.$('.act-yes')) { await page.click('.act-yes'); await new Promise(r => setTimeout(r, 300)); }
}
await page.waitForSelector('#done.active');
await page.screenshot({ path: SHOTS_DIR + '/v13-done.png' });
ok((await C(() => window.__calichino.streak())) === 1, 'streak = 1 after the daily round');
ok(await page.$eval('#doneAgain', e => !e.hidden && e.textContent === 'Noch eine Runde'), 'done screen offers another daily round');
await page.click('#doneBtn');
ok((await page.$eval('#streakNum', e => e.textContent)) === '1', 'home streak shows 1');
ok((await page.$eval('#startBtn', e => e.textContent)) === 'Noch eine Runde', 'home offers another round after today is done');
await C(() => { const C = window.__calichino; C.state.cards['w-el-exito'].p.d = C.today(); });
await page.evaluate(() => window.__calichino.startReviewSession()); await page.waitForSelector('.card');
const rq = await C(() => window.__calichino.session);
ok(rq.type === 'review' && rq.queue.every(q => q.kind === 'review') && rq.queue.length === 1, 'review session contains only due reviews');
await page.click('.act-yes'); await new Promise(r => setTimeout(r, 400));
await page.waitForSelector('#done.active');
const drec = await C(() => window.__calichino.state.meta.days[window.__calichino.today()]);
ok(drec.n === 1 && drec.r === 1, 'day record has new ✓ and review ✓');
await page.click('#doneBtn');
ok((await page.$$eval('.week .dot.today i', e => e.length)) === 1, 'today dot shows review check');
await page.screenshot({ path: SHOTS_DIR + '/v13-home-done.png', fullPage: true });
await page.evaluate(() => { const C = window.__calichino; const t = C.today(); C.state.meta.days = { [t - 1]: { n: 1 }, [t - 2]: { n: 1 }, [t - 4]: { n: 1 } }; });
ok((await C(() => window.__calichino.streak())) === 2, 'streak alive from yesterday when today not done yet');
await page.click('#themeBtn');
ok((await page.$$('#themeList [data-theme]')).length === th.length, 'theme list lists all topic packs');
await page.screenshot({ path: SHOTS_DIR + '/v13-themes.png', fullPage: true });
await page.evaluate(() => { [...document.querySelectorAll('.theme-item')].find(x => x.textContent.includes('Hunde')).click(); });
ok((await page.$eval('#themeTitle', e => e.textContent)).includes('Hunde'), 'theme override works');
const alm = await C(() => window.__calichino.cards.find(c => c.id === 'e-a-lo-mejor'));
ok(alm.origin && alm.origin.includes('aufs Beste'), 'a lo mejor has Herleitung');
await page.evaluate(() => { window.__calichino.state.marks.push({ k: 'x|y', id: 'w-la-libra', es: '¿A cómo está la libra?', de: 'Was kostet das Pfund?', term: 'la libra', t: 1 }); });
ok((await C(() => window.__calichino.marksText())).includes('¿A cómo está la libra?'), 'marks text contains marked sentence');
await page.evaluate(() => { const C = window.__calichino; const t = C.today(); C.state.cards = { 'e-a-lo-mejor': { p: { s: 3, d: t, r: 1 } } }; });
await page.click('#moreBtn'); await page.click('#goalChips [data-goal="15"]'); await page.click('#goalChips [data-goal="10"]'); await page.click('#more [data-back]');
await page.evaluate(() => window.__calichino.startReviewSession()); await page.waitForSelector('.card.flip');
await page.click('.card.flip .card-top');
await page.waitForSelector('.origin');
await page.screenshot({ path: SHOTS_DIR + '/v13-origin.png' });
ok((await page.$eval('.origin', e => e.textContent)).includes('Herleitung'), 'Herleitung box shown on card back');
await page.click('.card [data-mark]');
ok((await C(() => window.__calichino.state.marks.length)) === 2, 'mark button on card adds a mark');

ok(errors.length === 0, 'no console errors ' + JSON.stringify(errors));
await browser.close(); srv.kill();
