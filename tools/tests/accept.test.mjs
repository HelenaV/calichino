import { seedReturningProfile } from './returning-profile.mjs';
// v1.12.11: cards may accept more than one correct option (mc.de_es.accept)
import puppeteer from 'puppeteer-core';
import { spawn } from 'child_process';
const PORT = 8773;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await seedReturningProfile(page);
await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const URL_ = `http://127.0.0.1:${PORT}/index.html`;
const SHOTS = process.env.SHOTS || new URL('./shots', import.meta.url).pathname;
(await import('fs')).mkdirSync(SHOTS, { recursive: true });
const ID = 't-voy-a-llamar-llamo';

async function play(pickText) {
  await page.goto(URL_, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
  await page.evaluate(id => { window.__calichino.beginSession([{ id, side: 'a', kind: 'new' }], 'konj'); }, ID);
  await page.waitForSelector('.opt');
  await page.evaluate(() => window.__calichino.uncover());
  await new Promise(r => setTimeout(r, 200));
  const before = await page.$$eval('.opt', bs => bs.map(b => b.textContent));
  await page.evaluate(t => { [...document.querySelectorAll('.opt')].find(b => b.textContent === t).click(); }, pickText);
  await new Promise(r => setTimeout(r, 600));
  const after = await page.evaluate(() => ({
    verdict: document.querySelector('.verdict').textContent.trim(),
    right: window.__calichino.session.stats.right, wrong: window.__calichino.session.stats.wrong,
    tiles: [...document.querySelectorAll('.opts .opt')].map(b => ({ t: b.textContent, c: b.className })),
    note: (document.querySelector('.answer') || {}).textContent || '',
    scroll: document.documentElement.scrollHeight > window.innerHeight + 1 || document.body.scrollHeight > window.innerHeight + 1
  }));
  return { before, after };
}

let r = await play('llamo');
ok(r.before.length === 4 && ['voy a llamar', 'llamo'].every(t => r.before.includes(t)), 'card shows 4 options incl. both accepted');
ok(r.after.right === 1 && r.after.wrong === 0, 'tapping the accepted option counts as right');
ok(r.after.tiles.filter(t => t.c.includes('correct')).length === 2 && !r.after.tiles.some(t => t.c.includes('wrong')), 'both accepted options are green');
ok(r.after.tiles.filter(t => t.c.includes('also')).length === 1 && r.after.tiles.find(t => t.c.includes('also')).t.startsWith('voy a llamar'), 'the other accepted option carries "auch richtig"');
ok(/Vorhaben/.test(r.after.note), 'note explains the nuance: ' + r.after.note.slice(0, 60));
ok(!r.after.scroll, 'no scrolling at 375x667 (accepted pick)');
await page.screenshot({ path: `${SHOTS}/accept-alt.png` });

r = await play('voy a llamar');
ok(r.after.right === 1 && r.after.tiles.filter(t => t.c.includes('also')).length === 1 && r.after.tiles.find(t => t.c.includes('also')).t.startsWith('llamo'), 'tapping the main option labels the other one');

r = await play('llamé');
ok(r.after.wrong === 1 && r.after.tiles.length === 3 && r.after.tiles.filter(t => t.c.includes('correct')).length === 2, 'wrong pick: her pick + both accepted stay');
ok(!r.after.scroll, 'no scrolling at 375x667 (wrong pick, three tiles)');
await page.screenshot({ path: `${SHOTS}/accept-wrong.png` });

const meta = await page.evaluate(() => {
  const C = window.__calichino; const res = [];
  for (const c of C.cards) {
    const m = c.mc && c.mc.de_es; if (!m || !m.accept) continue;
    const opts = [m.near, m.wrong, m.wrong2].map(x => x.toLowerCase());
    if (!m.accept.every(a => opts.includes(a.toLowerCase()))) res.push(c.id + ': accept not in options');
    if (!(c.note || '').trim()) res.push(c.id + ': no note');
  }
  return { n: C.cards.filter(c => c.mc && c.mc.de_es && c.mc.de_es.accept).length, bad: res };
});
ok(meta.bad.length === 0 && meta.n >= 30, `${meta.n} cards with accepted extras, all consistent ${meta.bad.join(' | ')}`);
ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
await browser.close(); srv.kill();
