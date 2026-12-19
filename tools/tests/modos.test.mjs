import { seedReturningProfile } from './returning-profile.mjs';
// v1.12.19: Modi – intro pages, packs Subjuntivo / Signalwörter / Imperativo / Condicional / Im Wechsel
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const ROOT = new URL('../..', import.meta.url).pathname;
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8990; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await seedReturningProfile(page);
await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const URL0 = `http://127.0.0.1:${PORT}/index.html`;
async function fresh(seed) {
  await page.goto(URL0, { waitUntil: 'networkidle0' });
  await page.evaluate(s => { localStorage.clear(); if (s) localStorage.setItem('calichino.state.v1', JSON.stringify(s)); }, seed || null);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
}
const fits = () => page.evaluate(() => {
  const de = document.scrollingElement, a = document.querySelector('.screen.active .answer:not([hidden])'), ip = document.querySelector('#intro.active .intro-page');
  return { page: de.scrollHeight <= innerHeight + 1, answer: a ? a.scrollHeight - a.clientHeight : 0, intro: ip ? ip.scrollHeight - ip.clientHeight : 0 };
});
await fresh();

// 1) data
const D = await page.evaluate(() => {
  const K = window.__calichino, out = {};
  for (const m of ['subjuntivo', 'imperativo', 'condicional', 'wechsel', 'signal']) out[m] = K.modoCards(m).map(c => ({ id: c.id, ord: c.ord, verb: c.verb, mc: c.mc && c.mc.de_es, sents: [c.anchor].concat(c.alts || []), sig: c.sig, kind: c.kind }));
  out.allText = JSON.stringify(K.cards.filter(c => c.modo));
  out.generalNew = K.konjNew().map(u => u.id);
  return out;
});
for (const m of ['subjuntivo', 'imperativo', 'condicional', 'wechsel', 'signal']) ok(D[m].length >= 28 && D[m].length <= 32, `pack ${m} has about 30 cards (${D[m].length})`);
ok(D.signal.every(c => c.kind === 'signal' && c.sig.items.length === 4), 'every Signalwörter card has 4 sentences');
const nSubj = D.signal.map(c => c.sig.items.filter(x => x.subj).length);
ok(nSubj.every(n => n >= 1 && n <= 3) && nSubj.filter(n => n === 2).length > nSubj.length / 2 && nSubj.includes(1) && nSubj.includes(3), 'Signalwörter: 1–3 need the Subjuntivo, mostly 2, some 1 and some 3 (' + nSubj.join('') + ')');
const toks = D.allText.toLowerCase().split(/[^\p{L}]+/u);
const VOS = new Set(['vos', 'vosotros', 'vosotras', 'tenés', 'sos', 'podés', 'querés', 'vení', 'hacés', 'decís', 'ponés', 'sabés', 'salís', 'andá', 'mirá', 'venís', 'habláis', 'tenéis', 'sois', 'estáis']);
ok(!toks.some(t => VOS.has(t)), 'no vos / vosotros in any Modo card' + (toks.some(t => VOS.has(t)) ? ': ' + toks.filter(t => VOS.has(t)).join(',') : ''));
ok(!/spanien|españa|spain/i.test(D.allText), 'no mention of Spain');
// order easy → hard: regular verbs come first in the three single packs
const IRR = new Set('ser ir estar tener hacer poder decir venir salir poner saber haber dar querer ver traer conocer pedir dormir seguir volver oír'.split(' '));
for (const m of ['subjuntivo', 'imperativo', 'condicional']) {
  const firstIrr = D[m].findIndex(c => IRR.has(c.verb.inf) && !(m === 'condicional' && ['ser', 'ir', 'dar', 'estar'].includes(c.verb.inf)));
  const regAfter = D[m].slice(firstIrr).filter(c => !IRR.has(c.verb.inf));
  ok(firstIrr >= 4 && regAfter.length === 0, `${m}: regular verbs first, then irregular (first irregular at #${firstIrr + 1})`);
}
// tenses per pack + paradigm tables
const TEN = { subjuntivo: ['Subjuntivo'], imperativo: ['Imperativo', 'Imperativo negativo'], condicional: ['Condicional'], wechsel: ['Subjuntivo', 'Imperativo', 'Imperativo negativo', 'Condicional'] };
for (const m of Object.keys(TEN)) ok(D[m].every(c => TEN[m].includes(c.verb.tense)), `${m}: only ${TEN[m].join(' / ')}`);
const tableOf = (m, id) => D[m].find(c => c.id === id).verb.table.rows.map(r => r.join('=')).join(' ; ');
const SPOTS = [
  ['subjuntivo', 'v-hablar-subjuntivo-tu', 'yo=hable ; tú=hables ; él/ella/usted=hable ; nosotros=hablemos ; ellos/ustedes=hablen'],
  ['subjuntivo', 'v-llegar-subjuntivo-el-ella', 'yo=llegue ; tú=llegues ; él/ella/usted=llegue ; nosotros=lleguemos ; ellos/ustedes=lleguen'],
  ['subjuntivo', 'v-ir-subjuntivo-tu', 'yo=vaya ; tú=vayas ; él/ella/usted=vaya ; nosotros=vayamos ; ellos/ustedes=vayan'],
  ['subjuntivo', 'v-dormir-subjuntivo-tu', 'yo=duerma ; tú=duermas ; él/ella/usted=duerma ; nosotros=durmamos ; ellos/ustedes=duerman'],
  ['imperativo', 'v-venir-imperativo-ustedes', 'tú=ven ; usted=venga ; nosotros=vengamos ; ustedes=vengan'],
  ['imperativo', 'v-esperar-imperativo-usted', 'tú=espera ; usted=espere ; nosotros=esperemos ; ustedes=esperen'],
  ['imperativo', 'v-tocar-imperativo-negativo-tu', 'tú=no toques ; usted=no toque ; nosotros=no toquemos ; ustedes=no toquen'],
  ['imperativo', 'v-preocuparse-imperativo-negativo-tu', 'tú=no te preocupes ; usted=no se preocupe ; nosotros=no nos preocupemos ; ustedes=no se preocupen'],
  ['condicional', 'v-tener-condicional-tu', 'yo=tendría ; tú=tendrías ; él/ella/usted=tendría ; nosotros=tendríamos ; ellos/ustedes=tendrían'],
  ['condicional', 'v-querer-condicional-tu', 'yo=querría ; tú=querrías ; él/ella/usted=querría ; nosotros=querríamos ; ellos/ustedes=querrían'],
  ['condicional', 'v-haber-condicional-unpersonlich', 'yo=habría ; tú=habrías ; él/ella/usted=habría ; nosotros=habríamos ; ellos/ustedes=habrían'],
  ['condicional', 'v-gustar-condicional-el-ella', 'yo=gustaría ; tú=gustarías ; él/ella/usted=gustaría ; nosotros=gustaríamos ; ellos/ustedes=gustarían'],
];
const spotBad = SPOTS.filter(([m, id, want]) => { try { return tableOf(m, id) !== want; } catch (e) { return true; } });
ok(spotBad.length === 0, 'paradigm tables (presente de subjuntivo, imperativo bejaht/verneint, condicional) are right' + (spotBad.length ? ': ' + spotBad.map(x => x[1] + ' → ' + (() => { try { return tableOf(x[0], x[1]); } catch (e) { return 'missing'; } })()).join(' | ') : ''));
const hiBad = [].concat(...Object.keys(TEN).map(m => D[m])).filter(c => !c.verb.table || !c.verb.table.rows[c.verb.table.hi] || !c.verb.table.rows[c.verb.table.hi][1].toLowerCase().split(/[^\p{L}]+/u).includes(c.mc.correct.toLowerCase()));
ok(hiBad.length === 0, 'the asked form is highlighted in the table' + (hiBad.length ? ': ' + hiBad.map(c => c.id).join(', ') : ''));
// option form consistency: 4 distinct single verb forms (one word, or pronoun + verb when the answer has one); gap = answer
const formBad = [].concat(...Object.keys(TEN).map(m => D[m])).filter(c => {
  const o = [c.mc.correct, c.mc.near, c.mc.wrong, c.mc.wrong2];
  const words = o.map(x => x.trim().split(/\s+/).length);
  return new Set(o.map(x => x.toLowerCase())).size !== 4 || words.some(w => w > 2) || o.some(x => /[.,;!?¿¡]/.test(x)) ||
    c.sents.some(s => (s.es.match(/\[\[(.+?)\]\]/) || [])[1].toLowerCase() !== c.mc.correct.toLowerCase());
});
ok(formBad.length === 0, 'options: 4 distinct verb forms, the gap is exactly the answer' + (formBad.length ? ': ' + formBad.map(c => c.id).join(', ') : ''));
// Im Wechsel: every sentence carries its signal; the indicativo presente is always a trap
ok(D.wechsel.every(c => c.sents.every(s => s.sig && s.sig.length <= 44)), 'Im Wechsel: every sentence has a signal');
// contrast cards: Subjuntivo near = indicativo presente, Condicional near = Futuro and wrong = Imperfecto, negative imperative near = affirmative form
const condBad = D.condicional.filter(c => { const stem = c.mc.correct.replace(/(ía|ías|íamos|ían)$/, ''); return !(c.mc.near.startsWith(stem) && /(é|á|ás|emos|án)$/.test(c.mc.near)) || c.mc.wrong.startsWith(stem) || !/(a|as|amos|an)$/.test(c.mc.wrong); });
ok(condBad.length === 0, 'Condicional: traps are the Futuro (same stem, -é/-á) and the Imperfecto (no r-stem)' + (condBad.length ? ': ' + condBad.map(c => c.id).join(', ') : ''));
ok(D.imperativo.filter(c => c.verb.tense === 'Imperativo negativo' && !c.sents[0].es.includes(' te ') && !c.sents[0].es.includes(' se ') && c.verb.person === 'tú').every(c => c.verb.table.rows[0][1].replace(/^no /, '') !== c.mc.near && c.mc.near.length < c.mc.correct.length), 'Imperativo verneint (tú): the trap is the affirmative form');
// moved cards: general Konjugation offers no new Subjuntivo / Imperativo / Condicional forms; the old ids live on in the new packs
const MOVED = ['v-ser-subjuntivo-el-ella', 'v-ir-imperativo-tu', 'v-tener-condicional-yo', 'v-haber-subjuntivo-unpersonlich', 'v-dar-imperativo-usted', 'v-saber-condicional-usted'];
ok(MOVED.every(id => [].concat(D.subjuntivo, D.imperativo, D.condicional).some(c => c.id === id)), 'moved cards keep their ids in the new packs');
ok(D.generalNew.every(id => !/-(subjuntivo|imperativo|condicional)-/.test(id)), 'general Konjugation: no new Subjuntivo / Imperativo / Condicional forms (they moved)');

// 2) progress of a moved card survives: due in the general block and in its Modo pack
const t0 = await page.evaluate(() => window.__calichino.today());
await fresh({ v: 3, cards: { 'v-tener-condicional-yo': { a: { s: 3, d: t0 - 1, r: 2, l: 0, nm: 0, cl: 0, seen: t0 - 9 } } }, meta: { newDay: -1, newCount: 0 }, settings: { newPerDay: 15 } });
const due = await page.evaluate(() => { const K = window.__calichino; return { gen: K.konjDue().map(u => u.id), modo: K.modoDue('condicional').map(u => u.id) }; });
ok(due.gen.includes('v-tener-condicional-yo') && due.modo.includes('v-tener-condicional-yo'), 'a learned, moved card stays due (general block and its Modo pack)');

// 3) home + Modi list in the theme picker
async function openModos() {
  await page.click('#themeHeader');
  await page.click('#themesModosBtn');
}
await fresh();
let f = await fits(); ok(f.page, 'daily round home fits at 375x667');
ok(!(await page.$('#home #modosBtn')), 'home has no separate Modi entry');
await openModos();
const rows = await page.$$eval('#modoList .modo-go b', bs => bs.map(b => b.textContent));
ok(rows.join('|') === 'Subjuntivo|Signalwörter Subjuntivo|Imperativo|Condicional|Im Wechsel|Objektpronomen|Usted: le', 'Modi order: ' + rows.join(' · '));
ok((await page.$$eval('#modoList .modo-info', b => b.length)) === 7, 'every pack has an Intro button');
ok((await page.$eval('#modoList .modo-item:nth-child(5) .ms', e => e.textContent)).includes('Nach den drei'), 'Im Wechsel is recommended after the three packs');
f = await fits(); ok(f.page, 'Modi list fits');
await page.click('#modos [data-back]');
await page.waitForSelector('#themes.active');

// 4) intro: auto on first open, every page fits (dark + light preference), reopenable
const introFit = [];
for (const scheme of ['dark', 'light']) {
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
  for (const m of ['subjuntivo', 'signal', 'imperativo', 'condicional', 'wechsel']) {
    await page.evaluate(m => window.__calichino.openIntro(m, false), m);
    const n = await page.evaluate(m => window.__calichino.INTRO[m].pages.length, m);
    if (['subjuntivo', 'imperativo', 'condicional'].includes(m)) ok(n >= 2 && n <= 4, `${scheme}: intro ${m} has 2–4 pages (${n})`);
    for (let i = 0; i < n; i++) {
      const r = await fits();
      const col = await page.evaluate(() => { const e = document.querySelector('.intro-page'); const cs = getComputedStyle(e); return cs.color + '|' + cs.backgroundColor + '|' + getComputedStyle(document.querySelector('.intro-page h3')).color; });
      if (r.intro > 0 || !r.page) introFit.push(`${scheme} ${m} p${i + 1} ${JSON.stringify(r)}`);
      if (/rgb\((\d+), (\d+), (\d+)\)/.test(col) && [...col.matchAll(/rgb\((\d+), (\d+), (\d+)\)/g)].some(x => +x[3] > +x[1] + 40)) introFit.push(`${scheme} ${m} p${i + 1} bluish colour ${col}`);
      if (scheme === 'dark' && i === 0) await page.screenshot({ path: `${ROOT}tools/tests/shots/intro-${m}.png` });
      await page.click('#introNext');
    }
  }
}
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
ok(introFit.length === 0, 'all intro pages fit at 375x667 without scrolling, no blue (dark + light)' + (introFit.length ? ': ' + introFit.join(' | ') : ''));
await fresh();
await openModos();
await page.click('#modoList .modo-go[data-m="subjuntivo"]');
ok(await page.evaluate(() => document.querySelector('#intro').classList.contains('active') && /Subjuntivo/.test(document.querySelector('#introTitle').textContent)), 'first open of the Subjuntivo pack shows the intro');
for (let i = 0; i < 4; i++) await page.click('#introNext');
ok(await page.evaluate(() => { const s = window.__calichino.session; return !!s && s.modo === 'subjuntivo' && s.queue[0].id === 'v-hablar-subjuntivo-tu'; }), 'after the intro the Subjuntivo round starts with the first (easiest) card');
ok((await page.$eval('#sessionHead', e => e.textContent)).includes('Subjuntivo'), 'session head names the pack');
await page.click('#quitBtn');
await openModos();
await page.click('#modoList .modo-go[data-m="subjuntivo"]');
ok(await page.evaluate(() => document.querySelector('#session').classList.contains('active')), 'second open goes straight to the cards');
await page.click('#quitBtn'); await openModos();
await page.click('#modoList .modo-info[data-intro="subjuntivo"]');
ok(await page.evaluate(() => document.querySelector('#intro').classList.contains('active')), 'intro can be reopened');
await page.click('#introClose');

// 5) Im Wechsel answer page names the form + signal, fits
await fresh({ v: 3, meta: { newDay: -1, newCount: 0, introSeen: { wechsel: 1, signal: 1, subjuntivo: 1, imperativo: 1, condicional: 1 } }, settings: { newPerDay: 15 } });
await page.evaluate(() => window.__calichino.startModoSession('wechsel'));
await reveal(page);
const wid = await page.evaluate(() => window.__calichino.session.queue[0].id);
await page.evaluate(() => { const C = window.__calichino, it = C.session.queue[C.session.pos], c = C.cards.find(x => x.id === it.id); [...document.querySelectorAll('.opt')].find(b => b.textContent === c.mc.de_es.near).click(); });
await page.waitForSelector('.act-next', { visible: true });
const sg = await page.$eval('.answer .signal', e => e.textContent).catch(() => '');
ok(/Signal/.test(sg) && /(Subjuntivo|Imperativo|Condicional)/.test(sg), `Im Wechsel answer names form + signal (${wid}: ${sg.trim()})`);
f = await fits(); ok(f.page && f.answer <= 0, 'Im Wechsel answer fits ' + JSON.stringify(f));

// 6) Signalwörter card: judge, Fast richtig, layout
const J = await page.evaluate(() => {
  const K = window.__calichino, items = [{ subj: true }, { subj: false }, { subj: true }, { subj: false }];
  return [K.sigJudge(items, new Set([0, 2])).kind, K.sigJudge(items, new Set([0])).kind, K.sigJudge(items, new Set([0, 1, 2])).kind, K.sigJudge(items, new Set([1, 3])).kind, K.sigJudge(items, new Set([1])).kind];
});
ok(J.join(',') === 'correct,almost,almost,wrong,wrong', 'judge: all right = Richtig, exactly one wrong = Fast richtig, more = Falsch (' + J.join(',') + ')');
await page.click('#quitBtn');
await page.evaluate(() => window.__calichino.startModoSession('signal'));
const sigRes = [];
const nSig = await page.evaluate(() => window.__calichino.session.queue.length);
for (let k = 0; k < nSig; k++) {
  const r0 = await fits(); if (!r0.page) sigRes.push('question overflow #' + k);
  // pick the right ones, except at k=1 one mistake (Fast richtig), k=2 two mistakes
  await page.evaluate(k => {
    const C = window.__calichino, it = C.session.queue[C.session.pos], c = C.cards.find(x => x.id === it.id);
    const btns = [...document.querySelectorAll('.sig-item')];
    btns.forEach((b, j) => { let want = c.sig.items[+b.dataset.i].subj; if ((k === 1 && j === 0) || (k === 2 && j <= 1)) want = !want; if (want) b.click(); });
    if (!btns.some(b => b.classList.contains('on'))) btns.find(b => !c.sig.items[+b.dataset.i].subj).click();
  }, k);
  await page.click('.act-check');
  const v = await page.$eval('.verdict', e => e.textContent);
  if (k === 0 && !/Richtig/.test(v)) sigRes.push('k0 verdict ' + v);
  if (k === 1 && !/Fast richtig/.test(v)) sigRes.push('k1 verdict ' + v);
  if (k === 2 && !/Falsch|daneben/.test(v)) sigRes.push('k2 verdict ' + v);
  const rows = await page.$$eval('.sig-row', r => r.length);
  if (rows !== 4) sigRes.push('rows ' + rows);
  const r = await fits(); if (!r.page || r.answer > 0) sigRes.push(`answer overflow #${k} ${JSON.stringify(r)}`);
  if (k === 0) await page.screenshot({ path: `${ROOT}tools/tests/shots/signal-answer.png` });
  await page.click('.act-next');
  await page.evaluate(() => { const s = window.__calichino.session; if (s) { s.queue = s.queue.filter((q, i) => i <= s.pos || q.kind === 'new'); s.total = s.queue.length; } });
  if (!(await page.evaluate(() => !!window.__calichino.session))) break;
}
ok(sigRes.length === 0, `Signalwörter: ${nSig} cards answered; verdicts right; 4 rows with signal + reason; fits 375x667` + (sigRes.length ? ': ' + sigRes.join(' | ') : ''));
// Fast richtig on a review = half interval
await fresh({ v: 3, cards: { 'g-creer-esperar': { a: { s: 3, d: 0, r: 2, l: 0, nm: 0, cl: 0 } } }, meta: { newDay: -1, newCount: 0, introSeen: { signal: 1 } }, settings: { newPerDay: 15 } });
await page.evaluate(() => { const C = window.__calichino; C.state.cards['g-creer-esperar'].a.d = C.today() - 1; C.startModoSession('signal'); });
await page.evaluate(() => {
  const C = window.__calichino, c = C.cards.find(x => x.id === 'g-creer-esperar');
  const btns = [...document.querySelectorAll('.sig-item')];
  btns.forEach((b, j) => { let want = c.sig.items[+b.dataset.i].subj; if (j === 0) want = !want; if (want) b.click(); });
  if (!btns.some(b => b.classList.contains('on'))) btns.find(b => !c.sig.items[+b.dataset.i].subj).click();
});
await page.click('.act-check');
const p = await page.evaluate(() => { const C = window.__calichino; return { p: C.state.cards['g-creer-esperar'].a, t: C.today(), full: C.INTERVAL[4] }; });
ok(p.p.s === 4 && p.p.d - p.t === Math.round(p.full / 2), `Fast richtig on a review: passed, next review after half the interval (${p.p.d - p.t} of ${p.full} days)`);
ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close(); srv.kill();
