import { seedReturningProfile } from './returning-profile.mjs';
// v1.12.21: Objektpronomen pack, "Usted: le" block, intro pages, chuña card
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 9010; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await seedReturningProfile(page);
await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const URL0 = `http://127.0.0.1:${PORT}/index.html`;
const C = (fn, ...a) => page.evaluate(fn, ...a);
async function fresh(seed) {
  await page.goto(URL0, { waitUntil: 'networkidle0' });
  await C(s => { localStorage.clear(); if (s) localStorage.setItem('calichino.state.v1', JSON.stringify(s)); }, seed || null);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0 && window.__calichino.log);
}
await fresh();

// ---- data
const D = await C(() => {
  const K = window.__calichino;
  const pr = K.modoCards('pronomen'), ul = K.modoCards('ustedle');
  const strip = s => s.replace(/\[\[|\]\]/g, '');
  const sents = c => [c.anchor].concat(c.alts || []);
  const gapsOk = [], leis = [], vos = [], spain = [];
  [...pr, ...ul].forEach(c => {
    if (c.mc.es_de !== null) gapsOk.push(c.id + ' has es_de');
    if (sents(c).length < 3) gapsOk.push(c.id + ' < 3 sentences');
    sents(c).forEach(s => { if (/\b(vos|vosotros|sois|tenéis)\b/i.test(s.es)) vos.push(c.id); if (/spanien|españa|spain/i.test(s.es + s.de + (c.note || ''))) spain.push(c.id); });
  });
  // basic pack: le/les only where the card is about le/les or se; no leísmo with ver/visitar/invitar/esperar/llamar/ayudar/escuchar
  pr.forEach(c => sents(c).forEach(s => { if (/\b(le|les) (veo|visito|invito|espero|llamo|ayudo|escucho|conozco)\b/i.test(strip(s.es))) leis.push(c.id + ': ' + s.es); }));
  return { nPr: pr.length, nUl: ul.length, gapsOk, leis, vos, spain,
    prAccept: pr.filter(c => c.mc.de_es.accept).map(c => c.id), ulAccept: ul.map(c => [c.id, (c.mc.de_es.accept || []).join('|'), c.mc.de_es.correct, c.note]),
    ulV: ul.every(c => sents(c).every(s => (s.v || []).length >= 1)), prAcceptV: pr.filter(c => c.mc.de_es.accept).every(c => c.bv),
    ids: pr.map(c => [c.id, c.mc.de_es.correct, c.anchor.es]).concat(ul.map(c => [c.id, c.mc.de_es.correct, c.anchor.es])) };
});
ok(D.nPr >= 28 && D.nPr <= 34, `Objektpronomen pack has about 30 cards (${D.nPr})`);
ok(D.nUl === 7, 'Usted: le block has the 7 attested phrases (' + D.nUl + ')');
ok(D.gapsOk.length === 0, 'DE→ES only and at least 3 sentences per card' + (D.gapsOk.length ? ': ' + D.gapsOk.join(', ') : ''));
ok(D.leis.length === 0, 'no leísmo in the basic pack' + (D.leis.length ? ': ' + D.leis.join(' | ') : ''));
ok(D.vos.length === 0 && D.spain.length === 0, 'no vos/vosotros, never Spain');
ok(D.prAccept.length === 5 && D.prAcceptV, 'position cards accept both positions via OK: (and V: for the builder): ' + D.prAccept.join(', '));
ok(D.ulAccept.every(([id, acc, cor, note]) => /^(la|lo|no la|no lo)\b/.test(acc) === false ? /^(la|no la) /.test(acc) : true) && D.ulAccept.every(x => x[1] && /höflicher/.test(x[3])), 'usted-le cards accept the lo/la form and say le sounds more polite');
ok(D.ulV, 'every usted-le sentence lists the lo/la (and other position) variants for the builder');
const need = ['la puedo llamar', 'lo voy a buscar', 'se lo doy', 'se la mando', 'verla', 'verlo', 'la ayudo', 'le hablo', 'le pregunto', 'le pido', 'le gusta', 'la llamo', 'dámela', 'no me lo digas'];
ok(need.every(n => D.ids.some(x => x[1] === n)), 'key cards present (la ayudo, le pregunto, le pido, le gusta, la llamo, verla/verlo, se lo …)');

// ---- not part of the general sessions / placement
const gen = await C(() => { const K = window.__calichino; const ids = new Set(K.modoCards('pronomen').concat(K.modoCards('ustedle')).map(c => c.id)); return { a: K.newUnits(true).filter(u => ids.has(u.id)).length, b: K.newUnits(false).filter(u => ids.has(u.id)).length }; });
ok(gen.a === 0 && gen.b === 0, 'pronoun cards never appear in the general new/review sessions or the placement test');

// ---- Modi list + intro
await C(() => { window.__calichino.renderModos(); document.querySelector('[id=modos]'); });
const nm = await C(() => window.__calichino.MODOS.map(m => m.id));
ok(nm.includes('pronomen') && nm.includes('ustedle'), 'Modi list has both new entries: ' + nm.join(','));
for (const [m, n] of [['pronomen', 6], ['ustedle', 2]]) {
  await C(m => window.__calichino.openIntro(m, false), m);
  const res = [];
  for (let i = 0; i < n; i++) {
    const r = await C(() => { const e = document.querySelector('.intro-page'); return { ov: e.scrollHeight - e.clientHeight, page: document.scrollingElement.scrollHeight <= innerHeight + 1, h: (e.querySelector('h3') || {}).textContent, txt: e.textContent }; });
    if (r.ov > 0 || !r.page) res.push(`${m} p${i + 1} ${JSON.stringify({ ov: r.ov, page: r.page })}`);
    if (/spanien|españa|\bvos\b/i.test(r.txt)) res.push(m + ' p' + i + ' forbidden word');
    if (i < n - 1) await page.click('#introNext'); await new Promise(r => setTimeout(r, 120));
  }
  ok(res.length === 0, `intro ${m}: ${n} pages, each fits 375x667` + (res.length ? ': ' + res.join(' | ') : ''));
  await C(() => { const b = document.querySelector('#intro [data-back], #introClose'); });
}

// ---- play a card: MC, verdict, fits; accepted option counts as right
async function openCard(id, kind, modo, state) {
  await fresh(state);
  await C((id, kind, modo) => { const K = window.__calichino; K.beginSession([{ id, side: 'a', kind }], 'konj', { modo }); }, id, kind, modo);
  await page.waitForSelector('.card'); await reveal(page);
}
const fit = () => C(() => { const a = document.querySelector('.answer'); return { ov: a ? a.scrollHeight - a.clientHeight : 0, page: document.scrollingElement.scrollHeight <= innerHeight + 1 }; });
await openCard('v-le-atiendo', 'new', 'ustedle');
await C(() => [...document.querySelectorAll('.opt')].find(b => b.textContent === 'la atiendo').click());
await page.waitForSelector('.act-next', { visible: true }); await new Promise(r => setTimeout(r, 300));
let v = await C(() => ({ verdict: (document.querySelector('.verdict') || {}).textContent, note: (document.querySelector('.answer .note') || {}).textContent || '' }));
ok(/Richtig/.test(v.verdict) && /höflicher/.test(v.note), 'usted-le: la atiendo is accepted (Richtig) and the note says le sounds more polite: ' + v.verdict.trim());
let f = await fit(); ok(f.ov <= 0 && f.page, 'usted-le answer page fits 375x667 ' + JSON.stringify(f));
await page.screenshot({ path: '/workspace/calichino-shots/ustedle-answer-v1.12.21.png' });

// builder at review stage: the lo/la and the other word order are accepted via V:
await openCard('v-no-le-quiero-molestar', 'review', 'ustedle', { v: 3, cards: { 'v-no-le-quiero-molestar': { a: { s: 3, d: 0, r: 0, l: 0, nm: 0, cl: 0 } } }, meta: { newDay: -1, newCount: 0, introSeen: { ustedle: 1, pronomen: 1 } }, settings: { newPerDay: 15 } });
const isB = await C(() => !!document.querySelector('.card.build'));
ok(isB, 'accepted-position card runs as a sentence builder at review level');
if (isB) {
  const words = ['no', 'quiero', 'molestarla'];
  const have = await C(() => [...document.querySelectorAll('.bank .tile')].map(t => t.textContent));
  ok(words.every(w => have.includes(w)), 'builder bank offers the variant tiles: ' + have.join(' '));
  await C(ws => { for (const w of ws) [...document.querySelectorAll('.bank .tile:not(.used)')].find(x => x.textContent.trim() === w).click(); }, words);
  await page.click('.act-check'); await page.waitForSelector('.verdict .v');
  ok((await page.$eval('.verdict .v', e => e.textContent)) === 'Richtig', 'builder: "no quiero molestarla" (other position, la) counts as Richtig');
  f = await fit(); ok(f.ov <= 0 && f.page, 'builder answer fits ' + JSON.stringify(f));
}

// plain basic card: la ayudo; the typical mistake le ayudo is "knapp daneben", never accepted
await openCard('v-la-ayudo', 'new', 'pronomen');
await C(() => [...document.querySelectorAll('.opt')].find(b => b.textContent === 'le ayudo').click());
await page.waitForSelector('.act-next', { visible: true }); await new Promise(r => setTimeout(r, 300));
v = await C(() => ({ verdict: (document.querySelector('.verdict') || {}).textContent }));
ok(/Knapp|daneben|Falsch/i.test(v.verdict) && !/Richtig/.test(v.verdict), 'le ayudo is not accepted in the basic pack: ' + v.verdict.trim());
f = await fit(); ok(f.ov <= 0 && f.page, 'basic answer page fits ' + JSON.stringify(f));

// chuña (general Caliche vocabulary card)
const ch = await C(() => { const c = window.__calichino.cards.find(x => x.id === 'c-chuna'); return c && { kind: c.kind, caliche: !!c.caliche, s: c.anchor.es, note: c.note, mc: c.mc }; });
ok(ch && ch.kind === 'vokabel' && ch.caliche && ch.s === 'A los cipotes les gusta andar [[chuña]] en la casa.' && ch.mc.es_de.correct === 'barfuß' && ch.note.length < 70, 'chuña card: Caliche vocabulary, barfuß, minimal note: ' + (ch && ch.note));

// ---- home still fits
await fresh();
const homeFits = await C(() => document.scrollingElement.scrollHeight <= innerHeight + 1);
ok(homeFits, 'home fits 375x667');
ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close(); srv.kill();
