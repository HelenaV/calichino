import { seedReturningProfile } from './returning-profile.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';

const free = p => new Promise(resolve => {
  const server = net.createServer();
  server.once('error', () => resolve(false));
  server.listen(p, '127.0.0.1', () => server.close(() => resolve(true)));
});
let port = 9040;
while (!(await free(port))) port++;
const srv = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
  cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore'
});
let browser;
try {
  await new Promise(resolve => setTimeout(resolve, 800));
  browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await seedReturningProfile(page);
  await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__calichino?.cards.length);

  const grading = await page.evaluate(() => {
    const { builderJudge, builderMatches, builderAccepted, tokDist, synJudge, foldKey } = window.__calichino;
    const question = { es: '¿[[Qué significa]] esa palabra?' };
    return {
      que: builderJudge(['que', 'significa'], question),
      si: builderJudge(['si', 'claro'], { es: '[[Sí, claro]].' }).kind,
      swapped: builderJudge(['significa', 'que'], question).kind,
      enye: builderJudge(['ano'], { es: '[[Año]]' }).kind,
      missing: builderJudge(['que', 'esto'], { es: '¿[[Qué sería esto]]?' }),
      matches: builderMatches(['¿que', 'significa?'], ['Qué', 'significa']),
      distance: tokDist(['si'], ['sí']),
      variants: builderAccepted({ ...question, v: ['Que significa', 'Qué quiere decir'] }).map(v => v.text),
      syn: synJudge(['si'], ['sí']).kind,
      synEnye: synJudge(['ano'], ['año']).kind,
      folded: foldKey('AN\u0301\u0303O')
    };
  });
  assert.deepEqual(grading, {
    que: { kind: 'correct', dist: 0, via: null, built: ['que', 'significa'] },
    si: 'correct', swapped: 'wrong', enye: 'wrong',
    missing: { kind: 'almost', dist: 1, via: null, built: ['que', 'esto'], spot: 'missing', marks: [], gap: 1, word: 'sería' },
    matches: true, distance: 0, variants: [null, 'Qué quiere decir'], syn: 'correct', synEnye: 'wrong', folded: 'año'
  });

  const scan = await page.evaluate(() => {
    const { cards, builderTiles, foldKey } = window.__calichino;
    const twins = [];
    let sentences = 0;
    for (const card of cards) {
      for (const sent of [card.anchor, ...(card.alts || []), ...(card.build || [])]) {
        if (!sent?.es) continue;
        sentences++;
        const { need, parts, distract } = builderTiles(card, sent);
        const context = `${parts.pre} ${parts.post}`.replace(/[¡!¿?.,;:()«»"“”„…–—]/g, '').split(/\s+/);
        const blocked = new Set([...need, ...context].map(foldKey));
        for (const tile of distract) {
          if (blocked.has(foldKey(tile))) twins.push(`${card.id}: ${tile} in ${sent.es}`);
        }
      }
    }
    const context = builderTiles({ mc: { de_es: { near: 'cafe el ano', wrong: 'té', wrong2: 'sin' } } },
      { es: 'Café [[año]] él.' });
    return { sentences, twins, context: context.distract };
  });
  assert.ok(scan.sentences > 1000);
  assert.deepEqual(scan.twins, []);
  assert.deepEqual(scan.context, ['ano', 'té']);

  await page.evaluate(() => {
    const K = window.__calichino;
    const id = 'c-que-onda', day = K.today();
    K.state.cards = { [id]: { a: { s: 1, d: day, r: 0 } } };
    K.beginSession([{ id, side: 'a', kind: 'review' }], 'review');
  });
  await page.waitForSelector('.card.build');
  await reveal(page);
  const bank = await page.$$eval('.bank .tile', tiles => tiles.map(tile => tile.textContent));
  assert.deepEqual(bank.filter(word => word === 'que' || word === 'qué'), ['qué']);
  const kind = await page.evaluate(() => {
    const K = window.__calichino;
    const card = K.cards.find(card => card.id === 'c-que-onda');
    return K.builderJudge(['que', 'onda'], card.anchor).kind;
  });
  assert.equal(kind, 'correct');
  console.log(`PASS accent grading and distractors across ${scan.sentences} sentences`);
} finally {
  srv.kill();
  await browser?.close();
}
