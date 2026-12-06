// Scans EVERY Wendung (Abrufen) in the sentence builder at 375x667, for every sentence it can show:
// all tiles tapped into the line (tallest state) and the answered state. node scan-builder.mjs
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
const srv = spawn('python3', ['-m', 'http.server', '8772', '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 1, isMobile: true });
await page.goto('http://127.0.0.1:8772/index.html', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length);
const jobs = await page.evaluate(() => window.__calichino.cards.filter(c => c.kind === 'wendung' && !c.passiveOnly && !(c.mc && c.mc.de_es && c.mc.de_es.accept)).flatMap(c => [0, 1, 2, 3].slice(0, 1 + (c.alts || []).length).map(r => [c.id, r])));
const res = [];
for (const [id, r] of jobs) {
  await page.evaluate((id, r) => { const C = window.__calichino; const t = C.today(); C.state.cards = { [id]: { a: { s: 2, d: t, r } } }; C.startReviewSession(); }, id, r);
  await page.waitForSelector('.card.build');
  await reveal(page);
  const m = await page.evaluate(() => {
    document.querySelectorAll('.bank .tile').forEach(t => t.click());
    const H = innerHeight, card = document.querySelector('.card');
    const els = [...document.querySelectorAll('.screen.active .bank, .screen.active .actions, .screen.active .card')];
    const a = { page: document.scrollingElement.scrollHeight <= H + 1, bottom: Math.max(...els.map(e => e.getBoundingClientRect().bottom)) <= H + 1, ov: card.scrollHeight - card.clientHeight };
    document.querySelector('.act-check').click();
    const ans = document.querySelector('.answer');
    a.ans = ans.scrollHeight - ans.clientHeight; a.page2 = document.scrollingElement.scrollHeight <= H + 1;
    return a; });
  if (!m.page || !m.bottom || m.ov > 0 || m.ans > 0 || !m.page2) res.push(id + '#' + r + ' ' + JSON.stringify(m));
}
console.log('builder sentences checked:', jobs.length, '· overflowing at 375x667:', res.length); res.forEach(x => console.log(x));
await b.close(); srv.kill();
