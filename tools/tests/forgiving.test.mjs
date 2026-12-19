import { seedReturningProfile } from './returning-profile.mjs';
// v1.12.15: forgiving sentence builder – accepted variants, "Fast richtig!" (edit distance 1),
// shorter next interval for a near-miss, longer build targets at higher levels (learner t128u).
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8880; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await seedReturningProfile(page);
await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);

// 1) judge: variants, near-miss kinds, distance 2, short targets
const J = await page.evaluate(() => {
  const K = window.__calichino;
  const sent = { es: '[[Ya no lo quiero]] aquí.', v: ['No lo quiero ya'] };
  const j = w => { const r = K.builderJudge(w.split(' '), sent); return { kind: r.kind, via: r.via, spot: r.spot, marks: r.marks, gap: r.gap, dist: r.dist }; };
  const short = K.builderJudge(['ya', 'si'], { es: '[[Ya no]] vuelve.' });
  return {
    main: j('ya no lo quiero'), variant: j('no lo quiero ya'), mixedCase: j('Ya no lo quiero'),
    wrong1: j('ya no la quiero'), missing: j('ya no quiero'), extra: j('ya no lo quiero mucho'), swap: j('no ya lo quiero'),
    nearVariant: j('no lo quiero hoy'), two: j('ya no la quiera'), far: j('quiero lo no ya'), empty: j(''),
    short: { kind: short.kind }, dist: [K.tokDist(['a', 'b', 'c'], ['a', 'c', 'b']), K.tokDist(['a', 'b', 'c'], ['c', 'a', 'b']), K.tokDist([], ['a']), K.tokDist(['a', 'b'], ['a', 'b'])]
  };
});
ok(J.main.kind === 'correct' && J.main.via === null, 'main version is correct');
ok(J.variant.kind === 'correct' && J.variant.via === 'No lo quiero ya', 'accepted variant is correct and named');
ok(J.mixedCase.kind === 'correct', 'capital letters do not matter');
ok(J.wrong1.kind === 'almost' && J.wrong1.spot === 'wrong' && J.wrong1.marks.join() === '2', 'one wrong tile = Fast richtig (marked tile 3)');
ok(J.missing.kind === 'almost' && J.missing.spot === 'missing' && J.missing.gap === 2, 'one missing tile = Fast richtig (gap after tile 2)');
ok(J.extra.kind === 'almost' && J.extra.spot === 'extra' && J.extra.marks.join() === '4', 'one extra tile = Fast richtig (marked extra tile)');
ok(J.swap.kind === 'almost' && J.swap.spot === 'swap' && J.swap.marks.join() === '0,1', 'one adjacent swap = Fast richtig (both marked)');
ok(J.nearVariant.kind === 'almost' && J.nearVariant.via === 'No lo quiero ya', 'near-miss is measured against the closest variant');
ok(J.two.kind === 'wrong' && J.two.dist === 2, 'distance 2 is Falsch');
ok(J.far.kind === 'wrong', 'a scrambled sentence is Falsch');
ok(J.empty.kind === 'wrong', 'empty is Falsch');
ok(J.short.kind === 'wrong', 'a 2-tile target has no Fast richtig');
ok(J.dist.join() === '1,2,1,0', 'tokDist: swap 1, rotation 2, insertion 1, equal 0: ' + J.dist);

// 2) deck data: every variant buildable from the bank, B sentences long, level choice
const D = await page.evaluate(() => {
  const K = window.__calichino; const bad = { bank: [], bLen: [], same: [], lvl: [], low: [], shuffleLoss: [] };
  let variants = 0, sents = 0, b = 0, cardsV = new Set(), cardsB = 0;
  const cnt = a => a.reduce((m, w) => (m[w] = (m[w] || 0) + 1, m), {});
  K.cards.filter(c => c.kind === 'wendung' && !c.passiveOnly && c.deck !== 'literatur' && !(c.mc && c.mc.de_es && c.mc.de_es.accept)).forEach(c => {
    if (c.build) cardsB++;
    K.builderSentences(c).forEach(s => {
      sents++;
      const t = K.builderTiles(c, s), have = cnt(t.tiles.filter(x => !x.d).map(x => x.t));
      const acc = K.builderAccepted(s);
      acc.forEach(v => { const need = cnt(v.words); Object.keys(need).forEach(w => { const inBank = t.tiles.filter(x => x.t === w).length; if (inBank < need[w]) bad.bank.push(c.id + ': ' + w); }); });
      variants += acc.length - 1; if (acc.length > 1) cardsV.add(c.id);
      const key = acc.map(v => v.words.join(' '));
      if (new Set(key).size !== key.length) bad.same.push(c.id);
      if (c.build && c.build.includes(s)) { b++; if (t.words.length < 6 || t.words.length > 10) bad.bLen.push(c.id + ' ' + t.words.length); }
    });
    // level: step 3+ → B sentence or the longest target; step 1-2 → one of the short sentences
    const len = s => K.builderParts(s).words.length;
    const base = [c.anchor].concat(c.alts || []);
    for (let r = 0; r < 4; r++) {
      const hi = K.builderSentence(c, { r }, 4), lo = K.builderSentence(c, { r }, 1);
      if (c.build) { if (!c.build.includes(hi)) bad.lvl.push(c.id + ' step4 not B'); if (c.build.includes(lo)) bad.low.push(c.id + ' step1 is B'); }
      else if (len(hi) < Math.min(12, Math.max(...base.map(len)))) bad.lvl.push(c.id + ' step4 not longest');
      if (!base.includes(lo) && !c.build) bad.low.push(c.id + ' step1 not base');
    }
  });
  return { variants, sents, b, cardsV: cardsV.size, cardsB, bad };
});
ok(D.bad.bank.length === 0, `every accepted variant can be built from the tile bank (${D.variants} variants on ${D.cardsV} cards)` + (D.bad.bank.length ? ': ' + D.bad.bank.slice(0, 5).join(', ') : ''));
ok(D.bad.same.length === 0, 'no variant repeats another accepted version');
ok(D.variants >= 60, 'at least 60 variants in the deck: ' + D.variants);
ok(D.b >= 20 && D.bad.bLen.length === 0, `${D.b} long build sentences, each 6-10 tiles` + (D.bad.bLen.length ? ': ' + D.bad.bLen.join(', ') : ''));
ok(D.bad.lvl.length === 0, 'step 3+ gets the long sentence' + (D.bad.lvl.length ? ': ' + D.bad.lvl.slice(0, 5).join(', ') : ''));
ok(D.bad.low.length === 0, 'steps 1-2 stay with the short sentences' + (D.bad.low.length ? ': ' + D.bad.low.slice(0, 5).join(', ') : ''));

// 3) UI
async function openBuilder(id, step) {
  await page.evaluate((id, step) => { const K = window.__calichino; const t = K.today();
    K.state.cards = { [id]: { p: { s: 5, d: t + 20 }, a: { s: step, d: t, r: 0 } } }; K.beginSession([{ id, side: 'a', kind: 'review' }], 'review'); }, id, step);
  await page.waitForSelector('.card.build');
  await reveal(page);
}
async function place(words) {
  return page.evaluate(words => { const miss = [];
    for (const w of words) { const b = [...document.querySelectorAll('.bank .tile:not(.used)')].find(x => x.textContent.trim() === w); if (b) b.click(); else miss.push(w); }
    return miss; }, words);
}
const spare = n => page.evaluate(n => [...document.querySelectorAll('.bank .tile')].map(b => b.textContent.trim()), n);
async function check() { await page.click('.act-check'); await page.waitForSelector('.verdict .v'); return page.$eval('.verdict .v', e => e.textContent); }
const view = () => page.evaluate(() => {
  const a = document.querySelector('.answer');
  return { scroll: document.documentElement.scrollHeight > innerHeight + 1, ansScroll: a ? a.scrollHeight > a.clientHeight + 1 : false,
    cls: document.querySelector('.build-line').className, off: [...document.querySelectorAll('.build-line .tile.off')].map(e => e.textContent),
    gap: document.querySelectorAll('.build-line .tile.gap').length, also: (document.querySelector('.also-ok') || {}).textContent || '', hint: (document.querySelector('.near-hint') || {}).textContent || '',
    next: !!document.querySelector('.act-next'), queue: window.__calichino.session.queue.length };
});
const st = id => page.evaluate(id => { const K = window.__calichino; const p = K.state.cards[id].a; return { s: p.s, d: p.d - K.today(), r: p.r, l: p.l || 0 }; }, id);
const ID = 'e-tener-ganas-de';
const WORDS = 'tengo ganas de comer una sopa de gallina'.split(' ');

// a) clean answer at step 3 → step 4, 20 days
await openBuilder(ID, 3);
ok((await page.$eval('.card.build .sentence.de', e => e.textContent)).includes('Hühnersuppe zu essen'), 'step 3 shows the long sentence (8 tiles)');
ok((await place(WORDS)).length === 0, 'all 8 tiles found in the bank');
ok((await check()) === 'Richtig', 'clean answer: Richtig');
let s = await st(ID); ok(s.s === 4 && s.d === 20, 'clean answer: step 4, due in 20 days: ' + JSON.stringify(s));

// b) variant (optional "yo") is Richtig + "Auch richtig"
await openBuilder(ID, 3);
ok((await place(['yo'].concat(WORDS))).length === 0, 'the yo tile is in the bank');
ok((await check()) === 'Richtig', 'variant with yo: Richtig');
let v = await view();
ok(v.also.includes('Auch richtig') && v.also.includes('yo tengo ganas de comer una sopa de gallina'), 'Auch richtig shows the variant: ' + v.also);
ok(!v.scroll && !v.ansScroll, 'no scrolling (variant result)');
s = await st(ID); ok(s.s === 4 && s.d === 20, 'variant counts like a clean answer');

// c) near-miss (adjacent swap) → Fast richtig, step up, half interval, not requeued
await openBuilder(ID, 3);
const q0 = (await view()).queue;
await place(['ganas', 'tengo'].concat(WORDS.slice(2)));
const verd = await check();
ok(verd === 'Fast richtig!', 'adjacent swap: Fast richtig! (' + verd + ')');
v = await view();
ok(v.cls.includes('almost') && v.off.join() === 'ganas,tengo', 'both swapped tiles are marked: ' + v.off);
ok(v.hint.includes('vertauscht'), 'hint names the problem: ' + v.hint);
ok(v.queue === q0 && v.next, 'near-miss is not asked again in this session');
ok(!v.scroll && !v.ansScroll, 'no scrolling (Fast richtig result)');
const col = await page.$eval('.v.almost', e => getComputedStyle(e).color);
const [cr, cg, cb] = col.match(/\d+/g).map(Number);
ok(cb < cr && cb < cg && cr > 200, 'Fast richtig colour is warm, not blue: ' + col);
s = await st(ID); ok(s.s === 4 && s.d === 10 && s.l === 0, 'near-miss: step 4, due in 10 days (half of 20), no lapse: ' + JSON.stringify(s));
// replay with the back arrow keeps the marked tiles
await page.click('.act-next').catch(() => {});

// d) missing / extra / wrong tile, distance 2
for (const [label, mk, exp] of [
  ['missing tile', () => WORDS.filter(w => w !== 'una'), 'Fast richtig!'],
  ['extra tile', sp => WORDS.concat([sp[0]]), 'Fast richtig!'],
  ['wrong tile', sp => WORDS.map(w => w === 'comer' ? sp[0] : w), 'Fast richtig!'],
  ['two wrong', sp => WORDS.map(w => w === 'comer' ? sp[0] : w === 'sopa' ? sp[1] : w), 'Falsch'],
]) {
  await openBuilder(ID, 3);
  const bankNow = await spare(); const sp = bankNow.filter(t => !WORDS.includes(t) && t !== 'yo');
  if (sp.length < 2) { ok(false, label + ': need 2 spare tiles, bank is ' + bankNow.join(' ')); continue; }
  const build = mk(sp);
  const miss = await place(build);
  if (miss.length) { ok(false, label + ': tiles missing in bank ' + miss.join(',')); continue; }
  const r = await check(); v = await view();
  ok(r === exp, `${label}: ${r}`);
  if (exp === 'Fast richtig!') ok((label === 'missing tile' ? v.gap === 1 : v.off.length === 1), `${label}: the spot is marked (${v.off.join('|') || 'gap ' + v.gap})`);
  ok(!v.scroll && !v.ansScroll, `${label}: no scrolling`);
  if (exp === 'Falsch') { s = await st(ID); ok(s.s === 2 && s.d === 1 && s.l === 1, 'Falsch: back to step 2, due tomorrow: ' + JSON.stringify(s)); ok(v.queue > 1, 'Falsch comes back'); }
}

// e) longest sentence (10 tiles): every near-miss result fits on 375x667
const LONG = 't-tan-como', LW = 'mi gato es tan bravo como el perro del vecino'.split(' ');
for (const [label, mk] of [['swap', () => ['gato', 'mi'].concat(LW.slice(2))], ['missing', () => LW.slice(0, 5).concat(LW.slice(6))], ['extra', sp => LW.concat([sp[0]])]]) {
  await openBuilder(LONG, 3);
  const build = mk((await spare()).filter(t => !LW.includes(t)));
  const miss = await place(build);
  if (miss.length) { ok(false, 'long ' + label + ': tiles missing ' + miss.join(',')); continue; }
  const r = await check(); v = await view();
  ok(r === 'Fast richtig!' && !v.scroll && !v.ansScroll, `10-tile ${label}: ${r}, no scrolling`);
}
// f) step 1 stays short
await openBuilder(ID, 1);
ok(!(await page.$eval('.card.build .sentence.de', e => e.textContent)).includes('Hühnersuppe zu essen'), 'step 1 does not show the long sentence');
// g) back arrow shows the near-miss entry again
await page.evaluate((id) => { const K = window.__calichino; const t = K.today();
  K.state.cards = { [id]: { p: { s: 5, d: t + 20 }, a: { s: 3, d: t, r: 0 } }, 'e-tener-razon': { p: { s: 5, d: t + 20 }, a: { s: 3, d: t, r: 0 } } };
  K.beginSession([{ id, side: 'a', kind: 'review' }, { id: 'e-tener-razon', side: 'a', kind: 'review' }], 'review'); }, ID);
await page.waitForSelector('.card.build'); await reveal(page);
await place(['ganas', 'tengo'].concat(WORDS.slice(2))); await check();
await page.click('.act-next');
await page.waitForSelector('.card.build .bank, .bank');
await page.evaluate(() => window.__calichino.goBack());
await page.waitForSelector('.card.review');
const rv = await page.evaluate(() => ({ v: (document.querySelector('.verdict .v') || {}).textContent, off: [...document.querySelectorAll('.build-line .tile.off')].length, scroll: document.documentElement.scrollHeight > innerHeight + 1 }));
ok(rv.v === 'Fast richtig!' && rv.off === 2 && !rv.scroll, 'back arrow replays Fast richtig with marked tiles: ' + JSON.stringify(rv));
ok(errors.length === 0, 'no page errors ' + errors.join('; '));
await browser.close(); srv.kill();
