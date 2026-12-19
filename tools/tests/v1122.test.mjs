import { seedReturningProfile } from './returning-profile.mjs';
// v1.12.22: card 21 fix, theme pack "Mi estilo de vida"
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 9030; while (!(await free(PORT))) PORT++;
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
const D = await C(() => {
  const K = window.__calichino;
  const v = K.cards.filter(c => (c.themes || []).includes('vida'));
  const sents = c => [c.anchor].concat(c.alts || []);
  const all = JSON.stringify(v);
  const get = id => K.cards.find(c => c.id === id);
  const c21 = get('v-antes-de-llamarla');
  return { n: v.length, theme: K.themes.find(t => t.id === 'vida'), nSent: v.filter(c => sents(c).length < 3).map(c => c.id),
    vos: /\b(vos|vosotros|sois|tenéis)\b/i.test(v.map(c => sents(c).map(s => s.es).join(' ')).join(' ')), spain: /spanien|españa|spain/i.test(all),
    noteB: (get('t-bien-bronceada') || {}).note, noteQ: (get('t-bien-quemada') || {}).note, grNote: (get('t-ya-esta-bien-grandecito') || {}).note, grType: (get('t-ya-esta-bien-grandecito') || {}).kind,
    ids: v.map(c => [c.id, c.mc.de_es.correct, c.anchor.es]), mixedTerms: v.filter(c => c.kind === 'wendung').map(c => c.id),
    c21: sents(c21).map(s => s.es), c21corr: c21.mc.de_es.correct,
    chunaTerms: K.cards.filter(c => /chu(ñ|n)a/i.test(c.term || '') ).map(c => c.id),
    gramaChuna: sents(get('t-la-grama')).some(s => /chuña/.test(s.es)) };
});
ok(D.n >= 28 && D.n <= 34, `theme "Mi estilo de vida" has about 30 cards (${D.n})`);
ok(D.theme && D.theme.title === 'Mi estilo de vida' && D.theme.count === D.n, 'theme is listed with its title and count');
ok(D.nSent.length === 0, 'every card has at least 3 sentences' + (D.nSent.length ? ': ' + D.nSent.join(',') : ''));
ok(!D.vos && !D.spain, 'no vos/vosotros, never Spain');
ok(/Kompliment/.test(D.noteB) && /härter/.test(D.noteQ) && /Sonnenbrand/.test(D.noteQ), 'bronceada / quemada notes: compliment vs harsher, sunburnt');
ok(D.grType === 'wendung' && /liebevoll/.test(D.grNote) && /ironisch/.test(D.grNote), 'grandecito is a Wendung with an affectionate/ironic note');
ok(D.c21.every(s => !/llamarla\]\] a /.test(s)) && D.c21.length === 3 && D.c21.includes('Mi tía no contesta; para [[llamarla]] uso el teléfono de la tienda.') && D.c21corr === 'llamarla', 'card 21 has no doubled object and still answers llamarla: ' + D.c21.join(' | '));
ok(D.chunaTerms.length === 1 && D.gramaChuna, 'chuña stays one Caliche card; it only appears as context in the grama card');

async function openCard(id) {
  await fresh();
  await C(id => { const K = window.__calichino; K.beginSession([{ id, side: 'a', kind: 'new' }], 'new'); }, id);
  await page.waitForSelector('.card'); await reveal(page);
}
const fit = () => C(() => { const a = document.querySelector('.answer'); const card = document.querySelector('.card'); return { ov: a ? a.scrollHeight - a.clientHeight : 0, cardOv: card.scrollHeight - card.clientHeight, page: document.scrollingElement.scrollHeight <= innerHeight + 1 }; });
const probs = [];
for (const [id] of D.ids) {
  await openCard(id);
  const opts = await C(() => [...document.querySelectorAll('.opt')].length);
  if (opts) { await C(() => document.querySelectorAll('.opt')[0].click()); await page.waitForSelector('.act-next', { visible: true }); await new Promise(r => setTimeout(r, 200)); }
  const f = await fit();
  if (f.ov > 0 || f.cardOv > 0 || !f.page) probs.push(id + ' ' + JSON.stringify(f));
}
ok(probs.length === 0, 'answer pages of all vida cards fit 375x667' + (probs.length ? ': ' + probs.join(' | ') : ''));
await openCard('t-bien-quemada');
await C(() => [...document.querySelectorAll('.opt')].find(b => b.textContent.trim() === 'bien quemada').click());
await page.waitForSelector('.act-next', { visible: true }); await new Promise(r => setTimeout(r, 300));
await page.screenshot({ path: '/workspace/calichino-shots/vida-answer-v1.12.22.png' });
await fresh();
const home = await C(() => document.scrollingElement.scrollHeight <= innerHeight + 1);
ok(home, 'home fits 375x667');
ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close(); srv.kill();
