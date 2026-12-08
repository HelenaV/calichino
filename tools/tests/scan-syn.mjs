// Scans every "Synonyme finden" card at 375x667: the question screen (all tiles chosen = tallest) and the answer screens
// (Richtig, one missed, one extra, every tile chosen). node scan-syn.mjs
import puppeteer from 'puppeteer-core';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8960; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 1, isMobile: true });
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length);
const cs = await page.evaluate(() => window.__calichino.cards.filter(c => c.kind === 'synonym').map(c => ({ id: c.id, fit: c.syn.fit.map(f => f.t.toLowerCase()), wrong: c.syn.wrong.map(w => w.toLowerCase()) })));
const bad = []; let screens = 0;
for (const c of cs) {
  const cases = [['all-fit', c.fit]];
  if (c.fit.length > 1) cases.push(['one-missed', c.fit.slice(1)]);
  if (c.wrong.length) cases.push(['one-extra', c.fit.concat(c.wrong.slice(0, 1))]);
  cases.push(['every-tile', c.fit.concat(c.wrong)]);
  for (const [name, picks] of cases) {
    await page.evaluate(id => { const K = window.__calichino; const t = K.today(); K.state.cards = { [id]: { p: { s: 3, d: t } } }; K.beginSession([{ id, side: 'p', kind: 'review' }], 'review'); }, c.id);
    await page.waitForSelector('.card.syn');
    const q = await page.evaluate(picks => { picks.forEach(w => { const bt = [...document.querySelectorAll('.syn-tile')].find(x => x.textContent.trim() === w); bt && bt.click(); });
      const H = innerHeight; return { page: document.scrollingElement.scrollHeight <= H + 1, bottom: Math.max(...[...document.querySelectorAll('.syn-opts, .actions, .card')].map(e => e.getBoundingClientRect().bottom)) <= H + 1, ov: document.querySelector('.card').scrollHeight - document.querySelector('.card').clientHeight }; }, picks);
    await page.click('.act-check'); await page.waitForSelector('.verdict .v');
    const a = await page.evaluate(() => { const an = document.querySelector('.answer'), H = innerHeight; return { page: document.scrollingElement.scrollHeight <= H + 1, ans: an.scrollHeight - an.clientHeight, bottom: document.querySelector('.act-next').getBoundingClientRect().bottom <= H + 1 }; });
    screens += 2;
    if (!q.page || !q.bottom || q.ov > 0 || !a.page || a.ans > 0 || !a.bottom) bad.push(`${c.id} ${name} ${JSON.stringify({ q, a })}`);
  }
}
console.log('synonym cards:', cs.length, '· screens checked (question + answer):', screens, '· overflowing at 375x667:', bad.length); bad.forEach(x => console.log(x));
await b.close(); srv.kill();
if (bad.length) process.exitCode = 1;
