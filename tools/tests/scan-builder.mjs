// Scans EVERY Wendung (Abrufen) in the sentence builder at 375x667, for every sentence it can show
// (short sentences at steps 1-2, long ones at step 4, v1.12.15):
//  - all tiles tapped into the line (tallest state) and the answered state
//  - the "Fast richtig!" result (target + one extra tile) and the "Auch richtig" result (a variant + one extra tile)
// node scan-builder.mjs
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8900; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await b.newPage(); await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 1, isMobile: true });
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length);
// every (card, step, r) that yields a distinct sentence
const jobs = await page.evaluate(() => { const C = window.__calichino; const out = []; const seen = new Set();
  C.cards.filter(c => c.kind === 'wendung' && !c.passiveOnly && (!(c.mc && c.mc.de_es && c.mc.de_es.accept) || c.bv)).forEach(c => {
    for (const s of [2, 4]) for (let r = 0; r < 4; r++) { const x = C.builderSentence(c, { r }, s); const k = c.id + '|' + x.es; if (!seen.has(k)) { seen.add(k); out.push([c.id, s, r]); } } });
  return out; });
const start = (id, s, r) => page.evaluate((id, s, r) => { const C = window.__calichino; const t = C.today(); C.state.cards = { [id]: { a: { s, d: t, r } } }; const c = C.cards.find(x => x.id === id); if (c.modo) C.beginSession([{ id, side: 'a', kind: 'review' }], 'konj', { modo: c.modo }); else C.startReviewSession(); }, id, s, r);
const measure = () => page.evaluate(() => { const H = innerHeight, card = document.querySelector('.card'); const ans = document.querySelector('.answer');
  return { page: document.scrollingElement.scrollHeight <= H + 1, ans: ans ? ans.scrollHeight - ans.clientHeight : 0, ov: card.scrollHeight - card.clientHeight, bottom: Math.max(...[...document.querySelectorAll('.screen.active .actions, .screen.active .card')].map(e => e.getBoundingClientRect().bottom)) <= H + 1 }; });
const res = []; let near = 0, variantRuns = 0;
for (const [id, s, r] of jobs) {
  await start(id, s, r); await page.waitForSelector('.card.build'); await reveal(page);
  const m = await page.evaluate(() => {
    document.querySelectorAll('.bank .tile').forEach(t => t.click());
    const H = innerHeight, card = document.querySelector('.card');
    const els = [...document.querySelectorAll('.screen.active .bank, .screen.active .actions, .screen.active .card')];
    const a = { page: document.scrollingElement.scrollHeight <= H + 1, bottom: Math.max(...els.map(e => e.getBoundingClientRect().bottom)) <= H + 1, ov: card.scrollHeight - card.clientHeight };
    document.querySelector('.act-check').click();
    const ans = document.querySelector('.answer');
    a.ans = ans.scrollHeight - ans.clientHeight; a.page2 = document.scrollingElement.scrollHeight <= H + 1;
    return a; });
  if (!m.page || !m.bottom || m.ov > 0 || m.ans > 0 || !m.page2) res.push(id + '@' + s + '#' + r + ' ' + JSON.stringify(m));
  // near-miss result: the target plus one spare tile; variant result: the longest variant plus one spare tile
  const info = await page.evaluate((id, s, r) => { const C = window.__calichino; const c = C.cards.find(x => x.id === id); const sent = C.builderSentence(c, { r }, s);
    const acc = C.builderAccepted(sent); return { main: acc[0].words, vars: acc.slice(1).map(v => v.words), n: acc[0].words.length }; }, id, s, r);
  const runs = [];
  if (info.n >= 3) runs.push(['near', info.main]);
  info.vars.forEach(v => { if (v.length >= 3) runs.push(['variant', v]); });
  for (const [kind, words] of runs) {
    await start(id, s, r); await page.waitForSelector('.card.build'); await reveal(page);
    const placed = await page.evaluate(words => { const take = w => { const bt = [...document.querySelectorAll('.bank .tile:not(.used)')].find(x => x.textContent.trim() === w); if (bt) { bt.click(); return true; } return false; };
      const ok = words.every(take);
      const spare = [...document.querySelectorAll('.bank .tile:not(.used)')][0]; if (spare) spare.click();
      document.querySelector('.act-check').click();
      return { ok, v: (document.querySelector('.verdict .v') || {}).textContent, also: !!document.querySelector('.also-ok') }; }, words);
    const mm = await measure();
    kind === 'near' ? near++ : variantRuns++;
    if (!placed.ok || !mm.page || mm.ans > 0 || mm.ov > 0 || !mm.bottom) res.push(`${kind} ${id}@${s}#${r} ${JSON.stringify({ placed, mm })}`);
  }
}
console.log('builder sentences checked:', jobs.length, '· near-miss screens:', near, '· variant screens:', variantRuns, '· overflowing at 375x667:', res.length); res.forEach(x => console.log(x));
await b.close(); srv.kill();
if (res.length) process.exitCode = 1;
