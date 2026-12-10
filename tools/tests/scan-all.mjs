// Scans EVERY card (both sides) in the answered MC state (knapp daneben) at 375x667 and lists any whose explanation would need scrolling. Slow (~8 min): node scan-all.mjs  (builder: scan-builder.mjs)
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null; // e.g. ONLY=id1,id2 node scan-all.mjs
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8771; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 1, isMobile: true });
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length);
const res = [];
async function startRun(ids, side) {
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length);
  await page.click('#startBtn');
  await page.waitForSelector('.card.mc');
  await page.evaluate((ids, side) => {
    const s = window.__calichino.session;
    s.queue = [s.queue[0]].concat(ids.map(id => ({ id, side, kind: 'new' })));
    s.total = s.queue.length;
    s.repeats = {};
  }, ids, side);
  await page.evaluate(() => document.querySelector('[data-k="sure"]').click());
}
for (const side of ['p','a']) {
  const ids = await page.evaluate((side, only) => window.__calichino.cards.filter(c => c.kind !== 'signal' && (side === 'p' ? c.kind !== 'konjugation' && c.kind !== 'synonym' && !!c.mc.es_de : !!c.mc.de_es) && (!only || only.includes(c.id))).map(c => c.id), side, ONLY);
  await startRun(ids, side);
  for (let i = 0; i < ids.length; i++) {
    // A single 1000+ card session can stall Chromium; start a fresh session every 200 cards.
    if (i > 0 && i % 200 === 0) await startRun(ids.slice(i), side);
    await page.waitForSelector('.card');
    await reveal(page);
    const isMC = await page.$('.card.mc');
    if (!isMC) { // flip (stage>2 not expected for fresh) – skip
      await page.evaluate(() => document.querySelector('.act-yes').click()); await new Promise(r => setTimeout(r, 260)); continue; }
    const id = await page.evaluate(() => { const C = window.__calichino; const s = C.session; return s.queue[s.pos].id; });
    await page.evaluate(() => { const o = [...document.querySelectorAll('.opt')]; const C = window.__calichino; const s = C.session; const it = s.queue[s.pos]; const card = C.cards.find(c => c.id === it.id);
      const want = card.mc[it.side === 'p' ? 'es_de' : 'de_es'].near; o.find(b => b.textContent === want).click(); });
    await page.waitForSelector('.act-next', { visible: true });
    const f = await page.evaluate(() => { const a = document.querySelector('.answer'); return { ov: a.scrollHeight - a.clientHeight, page: document.scrollingElement.scrollHeight <= innerHeight + 1 }; });
    if (f.ov > 0 || !f.page) res.push(side + ' ' + id + ' ' + JSON.stringify(f));
    await page.click('.act-next');
    // drop requeued copies
    await page.evaluate(id => { const s = window.__calichino.session; if (!s) return; s.queue = s.queue.filter((q, i) => i <= s.pos || q.kind === 'new'); s.total = s.queue.length; }, id);
  }
}
// v1.12.19: Einführung pages (every page of every Modo intro) and all "Signalwörter Subjuntivo" cards (question + answer)
if (!ONLY) {
  await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length);
  for (const m of await page.evaluate(() => Object.keys(window.__calichino.INTRO))) {
    await page.evaluate(m => window.__calichino.openIntro(m, false), m);
    const n = await page.evaluate(m => window.__calichino.INTRO[m].pages.length, m);
    for (let i = 0; i < n; i++) {
      const f = await page.evaluate(() => { const e = document.querySelector('.intro-page'); return { ov: e.scrollHeight - e.clientHeight, page: document.scrollingElement.scrollHeight <= innerHeight + 1 }; });
      if (f.ov > 0 || !f.page) res.push(`intro ${m} page ${i + 1} ${JSON.stringify(f)}`);
      await page.click('#introNext');
    }
  }
  const sig = await page.evaluate(() => window.__calichino.modoCards('signal').map(c => c.id));
  await page.evaluate(ids => { const C = window.__calichino; C.state.meta.introSeen = { signal: 1 }; C.beginSession(ids.map(id => ({ id, side: 'a', kind: 'new' })), 'konj', { modo: 'signal' }); }, sig);
  for (let i = 0; i < sig.length; i++) {
    await page.waitForSelector('.sig-item');
    const q = await page.evaluate(() => ({ page: document.scrollingElement.scrollHeight <= innerHeight + 1, card: (c => c.scrollHeight - c.clientHeight)(document.querySelector('.card')) }));
    const id = await page.evaluate(() => { const s = window.__calichino.session; return s.queue[s.pos].id; });
    if (!q.page || q.card > 0) res.push('a ' + id + ' (Signalwörter question) ' + JSON.stringify(q));
    await page.evaluate(() => { const C = window.__calichino, s = C.session, c = C.cards.find(x => x.id === s.queue[s.pos].id); const b = [...document.querySelectorAll('.sig-item')]; b.forEach(x => { if (!c.sig.items[+x.dataset.i].subj) x.click(); }); });
    await page.click('.act-check');
    await page.waitForSelector('.act-next', { visible: true });
    const f = await page.evaluate(() => { const a = document.querySelector('.answer'); return { ov: a.scrollHeight - a.clientHeight, page: document.scrollingElement.scrollHeight <= innerHeight + 1 }; });
    if (f.ov > 0 || !f.page) res.push('a ' + id + ' (Signalwörter answer) ' + JSON.stringify(f));
    await page.click('.act-next');
    await page.evaluate(() => { const s = window.__calichino.session; if (!s) return; s.queue = s.queue.filter((q, i) => i <= s.pos || q.kind === 'new'); s.total = s.queue.length; });
  }
  console.log(`checked intro pages + ${sig.length} Signalwörter cards`);
}
console.log('overflowing at 375x667 (MC knapp daneben):', res.length); res.forEach(r => console.log(r));
await b.close(); srv.kill();
