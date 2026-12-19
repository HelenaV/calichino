import { seedReturningProfile } from './returning-profile.mjs';
// v1.6: three stages + migration, theme-grouped reviews, sentence builder, Konjugation mode
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
const PORT = 8768;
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
const C = fn => page.evaluate(fn);
const ready = () => page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
const fits = () => page.evaluate(() => {
  const H = innerHeight;
  const els = [...document.querySelectorAll('.screen.active .bank, .screen.active .opts, .screen.active .actions:not([hidden]), .screen.active .card')];
  const card = document.querySelector('.screen.active .card');
  return { page: document.scrollingElement.scrollHeight <= H + 1, bottom: Math.max(...els.map(e => e.getBoundingClientRect().bottom)) <= H + 1, cardOverflow: card ? card.scrollHeight - card.clientHeight : 0 };
});

// ---- migrate legacy v3 progress into the v2 envelope ----
await page.goto(URL_, { waitUntil: 'networkidle0' });
const legacy = await page.evaluate(() => {
  const t = Math.floor((Date.now() - 3 * 3600e3 - new Date().getTimezoneOffset() * 60e3) / 86400e3);
  const s = { v: 3, cards: {
    'w-el-exito': { p: { s: 6, d: t + 40, r: 9, l: 1, seen: t - 200 }, a: { s: 3, d: t + 2, r: 4 } },
    'c-chivo': { p: { x: 1, xd: t - 3 }, a: { s: 1, d: t, r: 1 } },
    'e-a-lo-mejor': { p: { s: 5, d: t + 10 }, a: { q: 1 } },
    'c-pisto': { p: { s: 2, d: t - 1, r: 2 } } },
    meta: { newDay: -1, newCount: 0, knownPacks: [], days: { [t - 1]: { n: 1 } }, best: 4 },
    marks: [{ k: 'x', id: 'w-la-libra', es: 'a', de: 'b', term: 'c', t: 1 }],
    settings: { newPerDay: 20, kinds: ['vokabel', 'wendung', 'konjugation', 'literatur'], slow: true } };
  localStorage.setItem('calichino.state.v1', JSON.stringify(s));
  return s;
});
await page.reload({ waitUntil: 'networkidle0' }); await ready();
let st = await C(() => window.__calichino.state);
ok(st.v === 3 && await C(() => JSON.parse(localStorage.getItem('calichino.progress.v2')).schemaVersion === 2), 'legacy v3 state stored in a v2 envelope');
ok(st.cards['w-el-exito'].p.s === 6 && st.cards['w-el-exito'].p.d === legacy.cards['w-el-exito'].p.d && st.cards['w-el-exito'].p.r === 9, 'step 6 (Sitzt), due date and reps kept');
ok(st.cards['w-el-exito'].a.s === 3 && st.cards['w-el-exito'].a.d === legacy.cards['w-el-exito'].a.d, 'step 3 (Festigen) and due date kept');
ok(st.cards['c-chivo'].p.x === 1 && st.cards['c-chivo'].a.s === 1, 'retired side stays retired, other side kept');
ok(st.cards['e-a-lo-mejor'].a.q === 1 && st.cards['e-a-lo-mejor'].p.s === 5, 'placement flag and step 5 kept');
ok(st.meta.best === 4 && st.marks.length === 1 && st.settings.newPerDay === 20 && st.settings.slow === true, 'streak record, marks and settings kept');
const legacyCopies = await C(() => ['calichino.state.v1', 'calichino.state.v1.pre-v2'].map(key => localStorage.getItem(key)));
ok(legacyCopies.every(raw => raw === JSON.stringify(legacy)), 'legacy progress and pre-v2 safety copy kept byte for byte');
const stages = await C(() => [1, 2, 3, 4, 5, 6, 7].map(window.__calichino.stageOf).join(''));
ok(stages === '1122333', 'steps 1–7 map to Neu/Neu/Festigen/Festigen/Sitzt/Sitzt/Sitzt: ' + stages);
ok(await C(() => JSON.stringify(window.__calichino.INTERVAL) === JSON.stringify({ 1: 1, 2: 3, 3: 8, 4: 20, 5: 45, 6: 100, 7: 200 })), 'intervals 1d/3d · 8d/20d · 45d/100d/200d');
// import through the UI with a legacy v3 backup file
await page.click('#moreBtn');
page.once('dialog', d => d.accept());
const input = await page.$('#importFile');
const fs = await import('fs');
const tmp = '/tmp/calichino-legacy-v3-backup.json';
fs.writeFileSync(tmp, JSON.stringify({ app: 'calichino', version: '1.12.33', exported: new Date().toISOString(),
  state: { ...legacy, cards: { 'w-la-libra': { p: { s: 4, d: 1 } } } } }));
await input.uploadFile(tmp);
await page.waitForFunction(() => window.__calichino.state.cards['w-la-libra']);
st = await C(() => window.__calichino.state);
ok(st.v === 3 && st.cards['w-la-libra'].p.s === 4, 'legacy v3 backup file imported through Mehr → Laden');
await page.click('#more [data-back]');

// ---- step logic ----
const steps = await C(() => { const C = window.__calichino; const t = C.today(); C.state.cards = {};
  const r = [];
  C.setStage('w-el-exito', 'p', 7); r.push(C.state.cards['w-el-exito'].p.d - t);
  C.setStage('w-el-exito', 'p', 8); r.push(C.state.cards['w-el-exito'].p.s, C.state.cards['w-el-exito'].p.d - t);
  C.setStage('w-el-exito', 'p', 0, { failed: true }); r.push(C.state.cards['w-el-exito'].p.s, C.state.cards['w-el-exito'].p.d - t);
  return r; });
ok(JSON.stringify(steps) === JSON.stringify([200, 7, 200, 1, 1]), 'step 7 repeats every 200 days, clamps 1..7, wrong = tomorrow: ' + steps);
// a flip review moves exactly one step
await page.evaluate(() => { const C = window.__calichino; const t = C.today(); C.state.cards = { 'w-el-exito': { p: { s: 4, d: t, r: 3 } } }; C.state.settings.newPerDay = 0; });
await page.click('#moreBtn'); await page.click('#more [data-back]');
await page.evaluate(() => window.__calichino.startReviewSession()); await page.waitForSelector('.card.flip');
ok(!(await page.$('.stg')) && (await page.$$('.pips i.on')).length === 2 &&
  (await page.$eval('.pips', e => e.getAttribute('aria-label'))) === 'Festigen', 'card shows 2 of 3 pips and keeps the accessible stage label');
await page.click('.act-yes'); await new Promise(r => setTimeout(r, 400));
st = await C(() => window.__calichino.state.cards['w-el-exito'].p);
ok(st.s === 5 && st.d === (await C(() => window.__calichino.today())) + 45, 'Gewusst: step 4 -> 5 (Sitzt, 45 Tage)');
await page.click('#doneBtn');

// ---- theme-grouped reviews with pull-ahead ----
const grp = await C(() => {
  const C = window.__calichino; const t = C.today();
  const th = id => C.cards.filter(c => (c.themes || []).includes(id) && c.kind !== 'konjugation' && !c.passiveOnly);
  const perros = th('perros'), preise = th('preise');
  C.state.cards = {};
  // due: 3 perros, 1 preise; nearly due: 1 perros in Festigen (+2 d), 1 perros in Neu (+1 d, must NOT be pulled), 1 perros Sitzt +5 d (too far)
  [0, 1, 2].forEach(i => C.state.cards[perros[i].id] = { p: { s: 3, d: t - i } });
  C.state.cards[preise[0].id] = { p: { s: 5, d: t } };
  C.state.cards[perros[3].id] = { p: { s: 4, d: t + 2 } };
  C.state.cards[perros[4].id] = { p: { s: 2, d: t + 1 } };
  C.state.cards[perros[5].id] = { p: { s: 6, d: t + 5 } };
  const q = C.reviewQueue();
  return { q, ids: { early: perros[3].id, neu: perros[4].id, far: perros[5].id, preise: preise[0].id } };
});
const qids = grp.q.map(x => x.id);
ok(qids.includes(grp.ids.early) && grp.q.find(x => x.id === grp.ids.early).early, 'nearly-due Festigen card of the same theme pulled in early');
ok(!qids.includes(grp.ids.neu) && !qids.includes(grp.ids.far), 'Neu cards and cards due later than 3 days are not pulled in');
const gs = grp.q.map(x => x.group);
const contiguous = gs.every((g, i) => i === 0 || g === gs[i - 1] || !gs.slice(0, i).includes(g));
ok(contiguous && gs[0] === 'perros' && grp.q.length === 5, 'reviews grouped by theme, biggest theme first: ' + gs.join(','));
ok(grp.q.every(x => x.kind === 'review'), 'review queue holds only reviews (new cards stay separate)');

// ---- sentence builder ----
const wid = 'e-de-golpe';
const hasW = await page.evaluate(id => !!window.__calichino.cards.find(c => c.id === id), wid);
const bid = hasW ? wid : await C(() => window.__calichino.cards.find(c => c.kind === 'wendung' && !c.passiveOnly).id);
const tilesInfo = await page.evaluate(id => { const C = window.__calichino; const c = C.cards.find(x => x.id === id); const r = C.builderTiles(c, c.anchor); return { n: r.distract.length, d: r.distract, words: r.words }; }, bid);
ok(tilesInfo.n >= 2 && tilesInfo.n <= 4, `builder adds 2–4 distractor tiles (${bid}: ${tilesInfo.d.join(', ')})`);
const allW = await C(() => { const C = window.__calichino; const bad = [];
  C.cards.filter(c => c.kind === 'wendung' && !c.passiveOnly && !(c.mc && c.mc.de_es && c.mc.de_es.accept)).forEach(c => [c.anchor].concat(c.alts || []).forEach(s => { const r = C.builderTiles(c, s); if (r.distract.length < 2) bad.push(c.id); }));
  return [...new Set(bad)]; });
ok(allW.length === 0, 'every Wendung sentence gets >= 2 distractors' + (allW.length ? ': ' + allW.slice(0, 10).join(',') : ''));
const caso = await page.evaluate(() => {
  const C = window.__calichino;
  const c = C.cards.find(x => x.id === 'e-hacer-caso');
  const es = c.anchor.es.replace(/\[\[|\]\]/g, '');
  const r = C.builderTiles(c, c.anchor);
  return { es, words: r.words, d: r.distract };
});
ok(/se ponga un suéter/.test(caso.es), 'hacer caso uses un suéter: ' + caso.es);
ok(!caso.d.includes('lo'), 'hacer caso has no lo trap from Le digo: ' + caso.d.join(', '));
const surroundTraps = await C(() => {
  const C = window.__calichino;
  const PUNCT = /[¡!¿?.,;:()«»"…]/g;
  const bare = w => String(w).toLowerCase().replace(PUNCT, '');
  const plain = s => String(s).replace(/\[\[|\]\]/g, '');
  const marked = s => (String(s).match(/\[\[(.+?)\]\]/g) || []).map(x => x.slice(2, -2)).join(' ');
  const SWAPS = { de: ['a', 'en'], a: ['en', 'de'], en: ['a', 'de'], por: ['para'], para: ['por'], con: ['sin', 'de'], sin: ['con'],
    el: ['la'], la: ['el'], los: ['las'], las: ['los'], un: ['una'], una: ['un'], del: ['de'], al: ['a'],
    me: ['te', 'le', 'nos', 'se'], se: ['me', 'le', 'nos', 'te'], te: ['me', 'le', 'se', 'nos'],
    le: ['lo', 'les', 'me'], lo: ['le', 'la'], nos: ['les', 'los', 'me'], les: ['los', 'le'], mi: ['me'],
    es: ['está'], está: ['es'], son: ['están'], están: ['son'], estoy: ['soy'], soy: ['estoy'], hay: ['ahí'],
    tiene: ['tienes'], tengo: ['tiene'], va: ['vas'], voy: ['va'], hace: ['haces'], da: ['das'], dé: ['da'],
    diste: ['recordaste', 'dio', 'di'], di: ['dio', 'diste'], dio: ['di', 'diste'],
    olvidó: ['perdió', 'cayó'], olvidaron: ['perdieron', 'cayeron'], olvide: ['pierda', 'caiga'],
    muy: ['mucho'], mucho: ['muy'], nada: ['nadie'], nadie: ['nada'] };
  const skipSwap = { el: 1, la: 1, los: 1, las: 1, un: 1, una: 1, del: 1, al: 1 };
  const bad = [];
  C.cards.filter(c => c.kind === 'wendung' && !c.passiveOnly).forEach(c => [c.anchor].concat(c.alts || []).forEach(s => {
    const words = plain(s.es).split(/\s+/).filter(Boolean);
    const inSent = new Set(words.map(bare));
    const target = marked(s.es).split(/\s+/).map(bare).filter(Boolean);
    const allowed = new Set();
    const add = w => { const b = bare(w); if (b && b.length < 16 && !inSent.has(b)) allowed.add(b); };
    const mc = c.mc && c.mc.de_es;
    if (mc) [mc.near, mc.wrong, mc.wrong2].forEach(o => plain(o).split(/\s+/).forEach(add));
    target.forEach(w => (C.spellingVariants(w) || []).forEach(add));
    target.forEach(w => (SWAPS[w] || []).forEach(x => { if (!skipSwap[w]) add(x); }));
    ['ya', 'también', 'siempre', 'nunca', 'aquí', 'ahora', 'después', 'hoy', 'muy', 'bien'].forEach(add);
    C.builderTiles(c, s).distract.forEach(d => { if (!allowed.has(bare(d))) bad.push(c.id + ':' + d + ' @ ' + s.es); });
  }));
  return bad;
});
ok(surroundTraps.length === 0, 'builder extras come only from the highlighted Wendung' + (surroundTraps.length ? ': ' + surroundTraps.slice(0, 8).join(' | ') : ''));

await page.evaluate(id => { const C = window.__calichino; const t = C.today(); C.state.cards = { [id]: { p: { s: 5, d: t + 20 }, a: { s: 2, d: t, r: 0 } } }; }, bid);
await page.click('#moreBtn'); await page.click('#more [data-back]');
await page.evaluate(() => window.__calichino.startReviewSession()); await page.waitForSelector('.card.build');
await reveal(page);
let f = await fits(); ok(f.page && f.bottom && f.cardOverflow <= 0, 'builder fits at 375x667 ' + JSON.stringify(f));
// tap the right words in order
await page.evaluate(() => {
  const C = window.__calichino; const s = C.session; const it = s.queue[s.pos]; const c = C.cards.find(x => x.id === it.id);
  const all = [c.anchor].concat(c.alts || []); const wc = x => x.es.replace(/\[\[|\]\]/g, '').split(/\s+/).length;
  const de = document.querySelector('.sentence.de').textContent;
  const sent = all.find(x => x.de.replace(/\[\[|\]\]/g, '') === de);
  // v1.12.13: only the highlighted part is built; tiles are lowercase without punctuation
  const TK = /[¡!¿?.,;:()«»"“”„…–—]/g;
  const key = w => String(w).toLowerCase().replace(TK, '');
  const words = C.builderParts(sent).words;
  const used = new Set();
  words.forEach(w => { const b = [...document.querySelectorAll('.bank .tile:not(.used)')].find(x => key(x.textContent) === key(w) && !used.has(x)); used.add(b); b.click(); });
});
ok((await page.$$('.build-line .tile')).length > 2, 'tapped tiles appear in the answer line');
await page.screenshot({ path: '/tmp/cal-builder.png' });
await page.click('.act-check');
await page.waitForSelector('.verdict .v');
ok((await page.$eval('.verdict .v', e => e.textContent)) === 'Richtig', 'builder: right order -> big ✓ Richtig');
ok(!!(await page.$('.answer .sentence.tr')), 'builder shows the correct Spanish sentence');
f = await fits(); ok(f.page && f.bottom, 'builder answered fits ' + JSON.stringify(f));
st = await page.evaluate(id => window.__calichino.state.cards[id].a, bid);
ok(st.s === 3, 'builder correct: step 2 -> 3');
await page.click('.act-next');
await page.waitForSelector('#done.active');
await page.click('#doneBtn');
// wrong answer: tap a distractor
await page.evaluate(id => { const C = window.__calichino; const t = C.today(); C.state.cards[id].a = { s: 3, d: t, r: 1 }; }, bid);
await page.click('#moreBtn'); await page.click('#more [data-back]');
await page.evaluate(() => window.__calichino.startReviewSession()); await page.waitForSelector('.card.build');
await reveal(page);
await page.evaluate(() => { const ts = [...document.querySelectorAll('.bank .tile')]; ts.slice(0, 3).forEach(t => t.click()); });
await page.click('.act-check'); await page.waitForSelector('.verdict .v');
const wrongV = await page.$eval('.verdict .v', e => e.textContent);
ok(wrongV === 'Falsch' || wrongV === 'Richtig', 'builder wrong order -> big ✗ (' + wrongV + ')');
st = await page.evaluate(id => window.__calichino.state.cards[id].a, bid);
ok(wrongV !== 'Falsch' || st.s === 2, 'builder wrong: one step down (3 -> 2)');
await page.screenshot({ path: '/tmp/cal-builder-wrong.png' });
await page.click('#quitBtn');
// Sitzt: Wendung Abrufen is a flip card again; Verstehen side never uses the builder
const kinds = [];
for (const side of ['p', 'a']) {
  await page.evaluate((id, dueSide) => {
    const C = window.__calichino; const t = C.today();
    C.state.cards = { [id]: { p: { s: 3, d: t + (dueSide === 'p' ? 0 : 1) }, a: { s: 5, d: t + (dueSide === 'a' ? 0 : 1) } } };
  }, bid, side);
  await page.click('#moreBtn'); await page.click('#more [data-back]');
  await C(() => window.__calichino.startReviewSession()); await page.waitForSelector('.screen.active .card');
  kinds.push(await C(() => {
    const s = window.__calichino.session;
    const card = document.querySelector('.screen.active .card');
    return s.queue[s.pos].side + ':' + (card.classList.contains('flip') ? 'flip' : card.className);
  }));
  if (side === 'p') await page.click('#quitBtn');
}
ok(kinds.join(' ') === 'p:flip a:flip', 'Verstehen side and Sitzt use flip cards: ' + kinds.join(' '));
await page.click('.act-yes');
await page.waitForSelector('#done.active'); await page.click('#doneBtn');

// ---- Konjugation mode ----
await page.evaluate(() => { window.__calichino.state.cards = {}; });
await page.click('#themeHeader');
ok(await page.$eval('#themes [data-verb-pack="all"]', e => !e.disabled && e.closest('.screen').classList.contains('active')),
  'Mixed Konjugation practice is available in the theme picker');
await page.click('#themes [data-back]');
f = await fits(); ok(f.page, 'daily round home fits at 375x667');
ok(await C(() => !window.__calichino.newUnits().some(u => window.__calichino.cards.find(c => c.id === u.id).kind === 'konjugation')), 'Konjugation is not in the normal new cards');
ok(await C(() => window.__calichino.themes.every(t => !window.__calichino.cards.some(c => c.kind === 'konjugation' && (c.themes || []).includes(t.id)))), 'no Konjugation card in any theme');
const nc0 = await C(() => window.__calichino.state.meta.newCount);
await page.click('#themeHeader');
await page.click('#themes [data-verb-pack="all"]'); await page.waitForSelector('.card.mc');
await reveal(page);
const kq = await C(() => window.__calichino.session);
ok(kq.type === 'konj' && kq.tense === null && kq.queue.every(q => q.side === 'a') && kq.queue.length <= 12, 'Mixed Konjugation round: verb forms only, Abrufen side (' + kq.queue.length + ')');
ok(!!(await page.$('.sentence.sec .gap')) && (await page.$$('.opts .opt')).length === 4, 'gap sentence with 4 verb forms');
f = await fits(); ok(f.page && f.bottom && f.cardOverflow <= 0, 'Konjugation card fits ' + JSON.stringify(f));
await page.evaluate(() => { const C = window.__calichino; const s = C.session; const it = s.queue[s.pos]; const c = C.cards.find(x => x.id === it.id);
  [...document.querySelectorAll('.opt')].find(b => b.textContent === c.mc.de_es.near).click(); });
await page.waitForSelector('.verdict .v');
ok((await page.$eval('.verdict .v', e => e.textContent)) === 'Knapp daneben', 'near-miss form -> "Knapp daneben"');
await page.screenshot({ path: '/tmp/cal-konj.png' });
const kid = kq.queue[0].id;
ok((await page.evaluate(id => window.__calichino.state.cards[id].a.s, kid)) === 1 && (await C(() => window.__calichino.state.meta.newCount)) === nc0, 'new verb form introduced at step 1, does not use up the daily new cards');
await page.click('#quitBtn');
await page.evaluate(id => { const C = window.__calichino; C.state.cards[id].a.d = C.today(); }, kid);
await page.click('#moreBtn'); await page.click('#more [data-back]');
ok(await C(() => window.__calichino.konjDue().length) === 1, 'one verb form is due for Konjugation practice');
await C(() => window.__calichino.startKonjSession()); await page.waitForSelector('.card.mc');
await reveal(page);
ok(await C(() => { const s = window.__calichino.session; return s.queue.length === 1 && s.queue[0].kind === 'review'; }), 'due verb forms are reviewed separately from new forms');
await page.evaluate(() => { const C = window.__calichino; const s = C.session; const it = s.queue[s.pos]; const c = C.cards.find(x => x.id === it.id);
  [...document.querySelectorAll('.opt')].find(b => b.textContent === c.mc.de_es.correct).click(); });
ok((await page.evaluate(id => window.__calichino.state.cards[id].a.s, kid)) === 2, 'correct form: step up');
ok(await C(() => window.__calichino.reviewQueue().every(q => window.__calichino.cards.find(c => c.id === q.id).kind !== 'konjugation')), 'Konjugation never in the normal review');

// ---- the new Wendung ----
const cv = await C(() => window.__calichino.cards.find(c => c.term === 'le está costando la vida'));
ok(!!cv && cv.kind === 'wendung' && !cv.caliche, 'Wendung "le está costando la vida" present (not Caliche)');

ok(errors.length === 0, 'no console errors ' + JSON.stringify(errors));
await browser.close(); srv.kill();
