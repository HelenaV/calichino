// Scans EVERY card (both sides) in the answered MC state (knapp daneben) at 375x667 and lists any whose explanation would need scrolling. Slow (~8 min): node scan-all.mjs  (builder: scan-builder.mjs)
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null; // e.g. ONLY=id1,id2 node scan-all.mjs
import { spawn } from 'child_process';
const srv = spawn('python3', ['-m','http.server','8771','--bind','127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 1, isMobile: true });
await page.goto('http://127.0.0.1:8771/index.html', { waitUntil: 'networkidle0' });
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
  const ids = await page.evaluate((side, only) => window.__calichino.cards.filter(c => (side === 'p' ? c.kind !== 'konjugation' && c.kind !== 'synonym' : !!c.mc.de_es) && (!only || only.includes(c.id))).map(c => c.id), side, ONLY);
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
console.log('overflowing at 375x667 (MC knapp daneben):', res.length); res.forEach(r => console.log(r));
await b.close(); srv.kill();
