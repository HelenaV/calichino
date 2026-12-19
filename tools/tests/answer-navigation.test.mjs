import { seedReturningProfile } from './returning-profile.mjs';
import assert from "node:assert/strict";
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 9030; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
let browser;
try {
  await new Promise(r => setTimeout(r, 800));
  browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await seedReturningProfile(page);
  await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__calichino?.cards.length);
  for (const mode of ['mc', 'builder', 'konjugation']) {
    const correct = await page.evaluate(mode => {
      const K = window.__calichino;
      const card = mode === 'builder' ? K.cards.find(c => c.id === 'e-hacer-caso')
        : mode === 'konjugation' ? K.cards.find(c => c.kind === mode && c.note)
        : K.cards.find(c => c.anchor?.de.replace(/[\[\]]/g, '') === 'Gehen Sie zwei Blocks geradeaus und dann rechts.')
          || K.cards.find(c => c.kind === 'wendung' && c.note);
      const next = K.cards.find(c => c.kind === 'konjugation' && c.id !== card.id);
      const builder = mode === 'builder';
      K.state.cards = builder ? { [card.id]: { p: { s: 5, d: K.today() + 20 }, a: { s: 3, d: K.today(), r: 0 } } } : {};
      K.beginSession([{ id: card.id, side: 'a', kind: builder ? 'review' : 'new' },
        { id: next.id, side: 'a', kind: 'new' }], builder ? 'review' : 'new');
      return card.mc.de_es.correct;
    }, mode);
    await reveal(page);
    if (mode === 'builder') {
      await page.evaluate(() => {
        for (const word of ['no', 'me', 'hace', 'caso']) {
          [...document.querySelectorAll('.bank .tile:not(.used)')].find(t => t.textContent.trim() === word).click();
        }
      });
      await page.click('.act-check');
    } else {
      await page.evaluate(correct => [...document.querySelectorAll('.opt')].find(o => o.textContent.trim() === correct).click(), correct);
    }
    await page.waitForSelector('.act-next', { visible: true });
    const spanish = await page.$eval('.card .sentence.speak', s => s.textContent.trim());
    const notes = await page.$$eval('.answer .note', ns => ns.map(n => n.textContent));
    assert.ok(spanish);
    async function checkAnswer() {
      const result = await page.evaluate(() => {
        const button = document.querySelector('.act-next');
        const answer = document.querySelector('.answer');
        return {
          button: button?.offsetHeight && button.getBoundingClientRect().bottom <= innerHeight + 1 && button.textContent,
          spanish: [...document.querySelectorAll('.card .sentence.speak')].filter(s => s.offsetHeight).map(s => s.textContent.trim()),
          notes: [...document.querySelectorAll('.answer .note')].filter(n => n.offsetHeight).map(n => n.textContent),
          fits: answer.scrollHeight <= answer.clientHeight + 1 && document.scrollingElement.scrollHeight <= innerHeight + 1
        };
      });
      assert.deepEqual(result, { button: 'Weiter', spanish: [spanish], notes, fits: true }, mode);
    }
    await page.click('#backBtn');
    await page.click('.qview ~ .actions .act-next');
    await checkAnswer();
    await page.click('.act-next');
    await page.waitForSelector('#cardArea.covered');
    // Leave the next question covered when navigating into history.
    await page.click('#backBtn');
    await checkAnswer();
    await page.click('#backBtn');
    await page.click('.qview ~ .actions .act-next');
    await checkAnswer();
    await page.click('.act-next');
    await page.waitForSelector('#cardArea.covered');
    console.log('PASS ' + mode + ' answer navigation');
  }
} finally {
  srv.kill();
  await browser?.close();
}
