import { seedReturningProfile } from './returning-profile.mjs';
// v1.12.13: builder = only the highlighted part; tiles lowercase without punctuation;
// fixed ¿/¡ … ?/! brackets; normalized text comparison (learner t121u, t122u, t124u, t125u).
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8860; while (!(await free(PORT))) PORT++;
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

const PUNCT = /[¡!¿?.,;:()«»"“”„…–—]/;

// 1) deck-wide data check: tiles are the target only, lowercase, no punctuation; normalized match
const data = await page.evaluate((punctSrc) => {
  const K = window.__calichino; const P = new RegExp(punctSrc);
  const bad = { tileForm: [], match: [], dup: [], bracket: [], fixed: [] }; let n = 0, brackets = 0;
  K.cards.filter(c => c.kind === 'wendung' && !c.passiveOnly && c.deck !== 'literatur' && !(c.mc && c.mc.de_es && c.mc.de_es.accept)).forEach(c => {
    [c.anchor].concat(c.alts || []).forEach(s => {
      n++;
      const t = K.builderTiles(c, s), p = t.parts;
      t.tiles.forEach(x => { if (x.t !== x.t.toLowerCase() || P.test(x.t) || !x.t) bad.tileForm.push(c.id + ':' + x.t); });
      // target tokens = highlighted Spanish span, normalized
      const a = s.es.indexOf('[['), b = s.es.lastIndexOf(']]');
      const tgt = s.es.slice(a + 2, b).replace(/\[\[|\]\]/g, '');
      const norm = w => w.toLowerCase().replace(new RegExp(punctSrc, 'g'), '');
      const want = tgt.split(/\s+/).map(norm).filter(Boolean);
      if (!K.builderMatches(p.words, want)) bad.match.push(c.id + ' @ ' + s.es + ' -> ' + p.words.join(' '));
      // prefer a duplicate copy (a trap tile with the same text) where one exists
      const pick = want.map(w => { const i = t.tiles.findIndex(x => x.d && x.t === w); return i >= 0 ? t.tiles[i].t : w; });
      if (!K.builderMatches(pick, p.words)) bad.dup.push(c.id);
      // brackets: if the highlighted span (plus adjacent mark) is a question/exclamation, the bracket is shown
      const before = s.es.slice(0, a), inside = tgt;
      const opensBefore = /[¿¡]\s*$/.test(before), opensInside = /^\s*[¿¡]/.test(inside);
      if ((opensBefore || opensInside)) { brackets++; if (!/[¿¡]/.test(p.open)) bad.bracket.push('open ' + s.es); }
      if (/[«»"“”„.,;:…]/.test(p.pre + p.post)) bad.fixed.push(s.es + ' -> [' + p.pre + '][' + p.post + ']');
    });
  });
  return { n, brackets, bad };
}, PUNCT.source);
ok(data.bad.tileForm.length === 0, `all builder tiles lowercase and without punctuation (${data.n} sentences)` + (data.bad.tileForm.length ? ': ' + data.bad.tileForm.slice(0, 6).join(', ') : ''));
ok(data.bad.match.length === 0, 'build target = highlighted Spanish span on every builder sentence' + (data.bad.match.length ? ': ' + data.bad.match.slice(0, 5).join(' | ') : ''));
ok(data.bad.dup.length === 0, 'duplicate trap tiles with the same text count as correct' + (data.bad.dup.length ? ': ' + data.bad.dup.slice(0, 5).join(', ') : ''));
ok(data.bad.bracket.length === 0, `opening ¿/¡ shown as fixed bracket (${data.brackets} sentences)` + (data.bad.bracket.length ? ': ' + data.bad.bracket.slice(0, 5).join(' | ') : ''));
ok(data.bad.fixed.length === 0, 'fixed context text shows no commas, periods or quotes' + (data.bad.fixed.length ? ': ' + data.bad.fixed.slice(0, 5).join(' | ') : ''));

// 2) UI: the learner's card "hacer caso" in review mode – place no / me / hace / caso
async function openBuilder(id) {
  await page.evaluate(id => { const K = window.__calichino; const t = K.today();
    K.state.cards = { [id]: { p: { s: 5, d: t + 20 }, a: { s: 3, d: t, r: 0 } } }; K.beginSession([{ id, side: 'a', kind: 'review' }], 'review'); }, id);
  await page.waitForSelector('.card.build');
  await reveal(page);
}
async function place(words) {
  return page.evaluate(words => { const miss = [];
    for (const w of words) { const b = [...document.querySelectorAll('.bank .tile:not(.used)')].find(x => x.textContent.trim() === w); if (b) b.click(); else miss.push(w); }
    return miss; }, words);
}
async function verdict() { await page.click('.act-check'); await page.waitForSelector('.verdict .v'); return page.$eval('.verdict .v', e => e.textContent); }
const layout = () => page.evaluate(() => ({ scroll: document.documentElement.scrollHeight > innerHeight + 1,
  line: [...document.querySelector('.build-line').children].map(e => e.className.includes('bslot') ? '[slot:' + [...e.querySelectorAll('.tile')].map(t => t.textContent).join(' ') + ']' : e.textContent.trim()).join(' | '),
  bank: [...document.querySelectorAll('.bank .tile')].map(t => t.textContent) }));

await openBuilder('e-hacer-caso');
let L = await layout();
ok(L.line.startsWith('Le digo que se ponga un suéter pero | [slot:]'), 'hacer caso: rest of the sentence is fixed text before the slot: ' + L.line);
ok(!L.bank.some(x => x !== x.toLowerCase() || PUNCT.test(x)), 'hacer caso: bank tiles lowercase, no punctuation: ' + L.bank.join(', '));
let miss = await place(['no', 'me', 'hace', 'caso']);
ok(miss.length === 0, 'hacer caso: target tiles available ' + miss.join(','));
ok((await verdict()) === 'Richtig', 'hacer caso: "no me hace caso" counts as correct (t124u)');
ok(!(await layout()).scroll, 'hacer caso answered fits 375x667');

// 3) UI: a question gets fixed ¿ … ? around the slot
const qid = await page.evaluate(() => { const K = window.__calichino; const c = K.cards.find(c => c.kind === 'wendung' && !c.passiveOnly && c.deck !== 'literatur' && [c.anchor].concat(c.alts||[]).some(s => /\[\[¿/.test(s.es) && /\?\]\]/.test(s.es))); return c && c.id; });
if (qid) {
  const idx = await page.evaluate(id => { const K = window.__calichino; const c = K.cards.find(x => x.id === id); return [c.anchor].concat(c.alts||[]).findIndex(s => /\[\[¿/.test(s.es) && /\?\]\]/.test(s.es)); }, qid);
  await page.evaluate((id, r) => { const K = window.__calichino; const t = K.today();
    K.state.cards = { [id]: { p: { s: 5, d: t + 20 }, a: { s: 3, d: t, r } } }; K.beginSession([{ id, side: 'a', kind: 'review' }], 'review'); }, qid, idx);
  await page.waitForSelector('.card.build'); await reveal(page);
  L = await layout();
  const parts = L.line.split(' | ');
  const si = parts.findIndex(x => x.startsWith('[slot'));
  ok(parts[si - 1] === '¿' && parts[si + 1] === '?', `question ${qid}: fixed ¿ … ? around the slot: ` + L.line);
  const words = await page.evaluate((id, r) => { const K = window.__calichino; const c = K.cards.find(x => x.id === id); return K.builderParts([c.anchor].concat(c.alts||[])[r]).words; }, qid, idx);
  await place(words);
  ok((await verdict()) === 'Richtig', `question ${qid}: target in order counts as correct`);
  ok(!(await layout()).scroll, 'question builder answered fits 375x667');
  await page.screenshot({ path: '/workspace/refranes/builder-question.png' });
} else ok(false, 'found a question builder sentence');

// 4) highlight audit: if the Spanish highlight covers the whole sentence, the German highlight must too (and vice versa)
const hl = await page.evaluate(() => {
  const K = window.__calichino; const outside = s => s.replace(/\[\[.*?\]\]/g, '').replace(/[^\p{L}\p{N}]/gu, '');
  const bad = []; let n = 0;
  K.cards.filter(c => c.kind === 'wendung' && !c.passiveOnly && c.deck !== 'literatur' && !(c.mc && c.mc.de_es && c.mc.de_es.accept)).forEach(c => {
    [c.anchor].concat(c.alts || []).forEach(s => { n++;
      const oe = outside(s.es) === '', od = outside(s.de || '') === '';
      if (oe !== od) bad.push(c.id + ' @ ' + s.es + ' || ' + s.de);
      if (s.es.replace(/\[\[|\]\]/g, '') === s.es) bad.push('no ES highlight ' + c.id);
    });
  });
  return { n, bad };
});
ok(hl.bad.length === 0, `highlight audit: whole-sentence Spanish target <=> whole German sentence highlighted (${hl.n} sentences)` + (hl.bad.length ? ': ' + hl.bad.slice(0, 6).join(' | ') : ''));

ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close(); srv.kill();
