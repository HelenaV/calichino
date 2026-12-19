import { seedReturningProfile } from './returning-profile.mjs';
// v1.12.12: a finished review round earns the review check even if cards are still due.
import puppeteer from 'puppeteer-core';
import { spawn } from 'child_process';
import net from 'net';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = Number(process.env.PORT) || 8820;
while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await seedReturningProfile(page);
const errors = []; page.on('pageerror', e => errors.push(e.message));
const C = f => page.evaluate(f);
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
// 2 due units in this round, 5 more due units that stay due
const seeded = await page.evaluate(() => { const K = window.__calichino;
  const ids = K.cards.filter(c => !c.verb).map(c => c.id).slice(0, 7);
  ids.forEach(id => { K.state.cards[id] = { p: { s: 3, d: K.today(), r: 2 } }; });
  K.beginSession(ids.slice(0, 2).map(id => ({ id, side: 'p', kind: 'review' })), 'review');
  return ids.length; });
await page.waitForSelector('.card');
for (let i = 0; i < 40; i++) {
  if (!(await C(() => !!window.__calichino.session))) break;
  if (await page.$('.act-yes')) { await page.click('.act-yes'); await new Promise(r => setTimeout(r, 350)); }
  else if (await page.$('.opt:not([disabled])')) {
    await page.evaluate(() => { const K = window.__calichino; const s = K.session; const it = s.queue[s.pos]; const card = K.cards.find(c => c.id === it.id);
      const dir = it.side === 'a' ? 'de_es' : 'es_de'; const want = card.mc[dir].correct;
      const b = [...document.querySelectorAll('.opt')].find(b => b.textContent.trim() === want); (b || document.querySelector('.opt')).click(); });
    await page.waitForSelector('.act-next', { visible: true }); await page.click('.act-next'); await new Promise(r => setTimeout(r, 300));
  } else if (await page.$('.act-check')) { await page.click('.act-check'); await new Promise(r => setTimeout(r, 300)); }
  else break;
}
await page.waitForSelector('#done.active', { timeout: 5000 }).catch(() => {});
const res = await C(() => { const K = window.__calichino; const t = K.today(); let due = 0; Object.values(K.state.cards).forEach(c => ['p','a'].forEach(s => { const q = c[s]; if (q && q.s && !q.x && q.d <= t) due++; }));
  return { rec: K.state.meta.days[t], due }; });
ok(res.due >= 1, `cards still due after the review round (${res.due})`);
ok(res.rec && res.rec.r === 1, 'finished review round with due cards remaining earns the review check');
ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
await browser.close(); srv.kill();
