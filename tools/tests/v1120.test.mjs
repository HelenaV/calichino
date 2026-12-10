// v1.12.20: slim Konjugation page (note gating per tense, signal line, imperative), two-stage Back (question view), Nacken/Hals card
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8890; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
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
  await C(() => window.__calichino.log.ready());
}
const answers = () => C(async () => (await window.__calichino.log.all()).filter(e => e.type === 'answer').length);
const snap = () => C(() => JSON.stringify(window.__calichino.state) + '#' + window.__calichino.session.log.length);
const back = async () => { await page.click('#backBtn'); await new Promise(r => setTimeout(r, 250)); };

// ---- D: t-el-cuello
await fresh();
const cu = await C(() => { const c = window.__calichino.cards.find(x => x.id === 't-el-cuello'); const m = c.mc.es_de;
  return { meaning: c.meaning, correct: m.correct, accept: m.accept, others: [m.near, m.wrong, m.wrong2], de: c.anchor.de, note: c.note }; });
ok(cu.correct === 'der Nacken' && (cu.accept || []).join() === 'der Hals', 'el cuello: answer "der Nacken", "der Hals" accepted: ' + JSON.stringify([cu.correct, cu.accept]));
ok(!cu.others.some(x => /Nacken/.test(x)), 'el cuello: "der Nacken" is not a second option: ' + cu.others.join(' / '));
ok(cu.de.includes('[[der Nacken]]') && /Mir tut \[\[der Nacken\]\] weh, weil ich so viel nach unten geschaut habe\./.test(cu.de), 'el cuello: German sentence uses Nacken: ' + cu.de);
ok(/Hals\/Nacken/.test(cu.note) && /garganta/.test(cu.note), 'el cuello: note names Hals/Nacken and la garganta: ' + cu.note);

// ---- B: tense notes are shown only the first 2 times per tense
await fresh();
const plan = await C(() => {
  const K = window.__calichino, cnt = {};
  K.cards.filter(c => c.kind === 'konjugation' && c.verb && c.note).forEach(c => { const k = c.verb.tense + '|' + c.note; (cnt[k] = cnt[k] || []).push(c.id); });
  const wide = Object.entries(cnt).filter(([k, v]) => v.length >= 3).map(([k, v]) => ({ tense: k.split('|')[0], ids: v }));
  return wide;
});
ok(plan.length >= 1 && plan.some(p => p.tense === 'Futuro'), 'there is a tense-wide note (Futuro): ' + plan.map(p => p.tense).join(', '));
async function answerKonj(id) {
  await C(id => { const K = window.__calichino; K.beginSession([{ id, side: 'a', kind: 'new' }], 'konj'); }, id);
  await page.waitForSelector('.card.mc'); await reveal(page);
  await C(id => { const c = window.__calichino.cards.find(x => x.id === id); const w = c.mc.de_es.correct; [...document.querySelectorAll('.opt')].find(b => b.textContent === w).click(); }, id);
  await page.waitForSelector('.act-next', { visible: true });
  await new Promise(r => setTimeout(r, 250));
  return C(() => ({ note: !!document.querySelector('.answer .note'), forms: !!document.querySelector('.answer .forms'), fits: document.scrollingElement.scrollHeight <= innerHeight + 1 }));
}
const seq = {};
for (const p of plan.slice(0, 2)) {
  seq[p.tense] = [];
  for (let i = 0; i < 4; i++) seq[p.tense].push(await answerKonj(p.ids[i]));
}
for (const t of Object.keys(seq)) {
  ok(seq[t].map(x => x.note).join() === 'true,true,false,false', `${t}: usage note on pages 1 and 2 only (${seq[t].map(x => x.note).join()})`);
  ok(seq[t].every(x => x.forms && x.fits), `${t}: forms row on every page, no scrolling`);
}
const store = await C(() => JSON.parse(localStorage.getItem('calichino.tenseNotes') || '{}'));
ok(Object.keys(seq).every(t => store[t] === 4), 'counts are kept per tense in localStorage: ' + JSON.stringify(store));
// looking back at an answered page keeps what was shown then
await fresh();
{
  const t = plan[0], ids = t.ids;
  await answerKonj(ids[0]); await answerKonj(ids[1]); const third = await answerKonj(ids[2]);
  ok(third.note === false, 'third meeting of the tense: no note');
}

// ---- B: Im Wechsel keeps the signal; imperative = four natural forms; negative forms start with "no"
await fresh();
const wid = await C(() => window.__calichino.modoCards('wechsel')[0].id);
await answerKonj(wid);
const sg = await C(() => ({ sig: (document.querySelector('.answer .signal') || {}).textContent, order: [...document.querySelector('.answer').children].map(e => e.className.split(' ')[0]) }));
ok(/Signal/.test(sg.sig || ''), 'Im Wechsel: signal line kept: ' + sg.sig);
ok(sg.order[0] === 'verbtag' && sg.order[1] === 'forms', 'Im Wechsel: verb line then forms: ' + sg.order.join('>'));
const imp = await C(() => { const K = window.__calichino; return { pos: K.cards.find(c => c.kind === 'konjugation' && c.verb.tense === 'Imperativo').id, neg: K.cards.find(c => c.kind === 'konjugation' && c.verb.tense === 'Imperativo negativo').id }; });
for (const [k, id] of Object.entries(imp)) {
  await answerKonj(id);
  const f = await C(() => [...document.querySelectorAll('.answer .forms .f')].map(e => e.textContent));
  ok(f.length === 4 && (k === 'pos' ? f.every(x => !/^no /.test(x)) : f.every(x => /^no /.test(x))), `Imperativo ${k}: four forms in one row${k === 'neg' ? ', each with "no"' : ''}: ${f.join(', ')}`);
}

// ---- C: Back, multiple choice (two cards)
await fresh();
await C(() => { const K = window.__calichino; const a = K.cards.find(c => c.id === 't-el-cuello'); const b = K.cards.find(c => c.id !== a.id && c.id.startsWith('t-la-') && c.kind !== 'wendung' && c.mc);
  K.beginSession([{ id: a.id, side: 'a', kind: 'new' }, { id: b.id, side: 'a', kind: 'new' }], 'new'); });
await page.waitForSelector('.card.mc'); await reveal(page);
const first = await C(() => { const K = window.__calichino; return { id: K.session.queue[0].id, opts: [...document.querySelectorAll('.opt')].map(b => b.textContent), dir: document.querySelector('.card').className }; });
const pickIdx = await C(() => { const K = window.__calichino; const c = K.cards.find(x => x.id === K.session.queue[0].id);
  const side = [c.mc.de_es.correct, c.mc.es_de.correct]; const bs = [...document.querySelectorAll('.opt')]; const i = bs.findIndex(b => !side.includes(b.textContent) && !(c.mc.es_de.accept || []).includes(b.textContent)); bs[i].click(); return i; });
await page.waitForSelector('.act-next', { visible: true });
await new Promise(r => setTimeout(r, 300));
const A1 = await C(() => ({ verdict: (document.querySelector('.verdict') || {}).textContent, qv: !!document.querySelector('.qview') }));
const n0 = await answers(), s0 = await snap();
ok(!A1.qv, 'answer page shown (verdict: ' + A1.verdict + ')');
ok(await C(() => !document.getElementById('backBtn').disabled), 'Back is enabled on the first card\'s answer page');
await back();
const Q = await C(() => ({ qv: !!document.querySelector('.card.qview'), opts: [...document.querySelectorAll('.opt')].map(b => b.textContent), picked: [...document.querySelectorAll('.opt.picked')].map(b => b.textContent), ok: [...document.querySelectorAll('.opt.correct')].map(b => b.textContent),
  next: !!document.querySelector('.act-next'), verdict: !!document.querySelector('.verdict'), clickable: [...document.querySelectorAll('.opt')].some(b => !b.disabled), fits: document.scrollingElement.scrollHeight <= innerHeight + 1 }));
ok(Q.qv, 'first Back: the same card\'s question view');
ok(Q.opts.join('|') === first.opts.join('|'), 'question view: original options in original order');
ok(Q.picked.length === 1 && Q.picked[0] === first.opts[pickIdx], 'question view: her pick is marked: ' + Q.picked);
ok(Q.ok.length >= 1 && !Q.picked.some(p => Q.ok.includes(p)), 'question view: the correct option is marked: ' + Q.ok);
ok(!Q.verdict && !Q.clickable && Q.next && Q.fits, 'question view: read-only, no verdict, fits');
ok((await answers()) === n0 && (await snap()) === s0, 'question view: no new answer in the log, state unchanged');
await page.click('.act-next'); await new Promise(r => setTimeout(r, 250));
ok(await C(() => !document.querySelector('.qview') && !!document.querySelector('.verdict')), 'Weiter from the question view returns to the answer page');
ok((await answers()) === n0 && (await snap()) === s0, 'back and forth: still no re-grade');
await page.click('.act-next'); await page.waitForSelector('.card.mc:not(.qview)'); await new Promise(r => setTimeout(r, 300)); await reveal(page);
await C(() => { const K = window.__calichino; const c = K.cards.find(x => x.id === K.session.queue[1].id); const w = c.mc.de_es.correct, w2 = c.mc.es_de.correct; [...document.querySelectorAll('.opt')].find(b => b.textContent === w || b.textContent === w2).click(); });
await page.waitForSelector('.act-next', { visible: true });
const n1 = await answers();
await back();
ok(await C(() => !!document.querySelector('.card.qview')), 'second card: first Back = its question view');
await back();
const prev = await C(() => ({ qv: !!document.querySelector('.card.qview'), verdict: !!document.querySelector('.verdict'), id: window.__calichino.session.log[window.__calichino.session.look].item.id }));
ok(!prev.qv && prev.verdict && prev.id === first.id, 'second Back: previous card (its answer page) as before');
ok((await answers()) === n1, 'going back logged no answer');

// ---- C: Back, builder
await fresh();
await C(() => { const K = window.__calichino, t = K.today(), id = 'e-hacer-caso';
  K.state.cards = { [id]: { p: { s: 5, d: t + 20 }, a: { s: 3, d: t, r: 0 } } }; K.beginSession([{ id, side: 'a', kind: 'review' }], 'review'); });
await page.waitForSelector('.card.build'); await reveal(page);
const bank0 = await C(() => [...document.querySelectorAll('.bank .tile')].map(t => t.textContent));
await C(() => { for (const w of ['no', 'me', 'hace', 'caso']) [...document.querySelectorAll('.bank .tile:not(.used)')].find(x => x.textContent.trim() === w).click(); });
await page.click('.act-check'); await page.waitForSelector('.verdict .v');
const nb = await answers(), sb = await snap();
await back();
const BQ = await C(() => ({ qv: !!document.querySelector('.card.qview'), line: [...document.querySelectorAll('.build-line .tile.in')].map(t => t.textContent), bank: [...document.querySelectorAll('.bank .tile')].map(t => t.textContent), used: document.querySelectorAll('.bank .tile.qv-used').length, dis: [...document.querySelectorAll('.bank .tile')].every(t => t.disabled), verdict: !!document.querySelector('.verdict') }));
ok(BQ.qv && BQ.line.join(' ') === 'no me hace caso', 'builder: question view shows her built answer: ' + BQ.line.join(' '));
ok(BQ.bank.join('|') === bank0.join('|') && BQ.dis && BQ.used === 4 && !BQ.verdict, 'builder: original bank in original order, her tiles marked, read-only');
ok((await answers()) === nb && (await snap()) === sb, 'builder: no re-grade, no new answer, state unchanged');

// ---- C: Back, Signalwörter
await fresh({ v: 3, meta: { newDay: -1, newCount: 0, introSeen: { signal: 1 } }, settings: { newPerDay: 15 } });
await C(() => window.__calichino.startModoSession('signal'));
await page.waitForSelector('.sig-item');
const sigPick = await C(() => { const b = [...document.querySelectorAll('.sig-item')]; b[0].click(); b[2].click(); return [0, 2]; });
await page.click('.act-check'); await page.waitForSelector('.verdict');
const ns = await answers(), ss = await snap();
await back();
const SQ = await C(() => ({ qv: !!document.querySelector('.card.qview'), on: [...document.querySelectorAll('.sig-item')].map((b, i) => b.classList.contains('on') ? i : -1).filter(i => i >= 0), n: document.querySelectorAll('.sig-item').length, dis: [...document.querySelectorAll('.sig-item')].every(b => b.disabled), rows: document.querySelectorAll('.sig-row').length }));
ok(SQ.qv && SQ.n === 4 && SQ.rows === 0 && SQ.dis, 'Signalwörter: question view with four read-only sentences');
ok(SQ.on.length === 2, 'Signalwörter: her selection is shown (' + SQ.on.length + ' marked)');
ok((await answers()) === ns && (await snap()) === ss, 'Signalwörter: no re-grade, no new answer, state unchanged');
ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close(); srv.kill();
