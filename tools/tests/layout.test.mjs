import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
const PORT = 8767;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const OUT = process.env.SHOTS || new URL('./shots', import.meta.url).pathname;
(await import('fs')).mkdirSync(OUT, { recursive: true });
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
for (const [w, h] of [[390, 844], [375, 667]]) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true });
  const APP_URL = `http://127.0.0.1:${PORT}/index.html`;
  await page.goto(APP_URL, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
  const tag = `${w}x${h}`;
  const fits = () => page.evaluate(() => {
    const H = innerHeight, de = document.scrollingElement;
    const els = [...document.querySelectorAll('.screen.active .opts, .screen.active .actions:not([hidden]), .screen.active .card')];
    const bottom = Math.max(...els.map(e => e.getBoundingClientRect().bottom));
    const card = document.querySelector('.screen.active .card');
    const ans = document.querySelector('.screen.active .answer:not([hidden])');
    return { page: de.scrollHeight <= H + 1, bottom: bottom <= H + 1, cardOverflow: card ? card.scrollHeight - card.clientHeight : 0, answerOverflow: ans ? ans.scrollHeight - ans.clientHeight : 0 };
  });
  // seed: some due reviews + a streak so home looks real
  await page.evaluate(() => { const C = window.__calichino; const t = C.today();
    C.state.meta.days = { [t - 1]: { n: 1, r: 1 }, [t - 2]: { n: 1 }, [t - 3]: { n: 1, r: 1 } };
    C.state.cards['w-el-exito'] = { p: { s: 3, d: t, r: 2 }, a: { s: 2, d: t, r: 1 } };
    C.state.cards['e-hacer-falta'] = { p: { s: 3, d: t, r: 1 } }; });
  await page.click('#moreBtn'); await page.click('#more [data-back]');
  await page.screenshot({ path: `${OUT}/home-${tag}.png` });
  ok((await fits()).page, tag + ' home fits');
  // worst-case MC: longest options, both directions
  const worst = await page.evaluate(() => {
    const C = window.__calichino; let best = null, bl = 0;
    C.cards.forEach(c => ['es_de', 'de_es'].forEach(d => { const m = c.mc[d]; if (!m) return; const l = Math.max(m.correct.length, m.near.length, m.wrong.length, m.wrong2.length) * 2 + (d === 'de_es' ? c.anchor.es.length + c.anchor.de.length : c.anchor.es.length);
      if (l > bl) { bl = l; best = { id: c.id, side: d === 'es_de' ? 'p' : 'a' }; } }));
    return best; });
  for (const side of ['p', 'a']) {
    await page.click('#startBtn'); await page.waitForSelector('.card.mc');
  await reveal(page);
    // swap first queue item for the worst-case card on this side
    await page.evaluate((id, side) => { const s = window.__calichino.session; s.queue[s.pos] = { id, side, kind: 'new' }; }, worst.id, side);
    await page.click('#quitBtn'); // re-render via restart with patched queue
    await page.click('#startBtn'); await page.waitForSelector('.card.mc');
  await reveal(page);
    await page.evaluate((id, side) => { const s = window.__calichino.session; s.queue.splice(s.pos + 1, 0, { id, side, kind: 'new' }); }, worst.id, side);
    // advance to it: retire current then re-render through known button
    await page.evaluate(() => document.querySelector('[data-k="sure"]').click());
    await page.waitForSelector('.card.mc');
  await reveal(page);
    const cur = await page.evaluate(() => { const s = window.__calichino.session; return s.queue[s.pos].id; });
    const f = await fits();
    ok(cur === worst.id && f.page && f.bottom && f.cardOverflow <= 0, `${tag} worst-case MC (${side}) fits [${worst.id}]: ${JSON.stringify(f)}`);
    await page.screenshot({ path: `${OUT}/mc-worst-${side}-${tag}.png` });
    await page.click('#quitBtn');
  }
  // normal MC new card + answered state
  await page.click('#startBtn'); await page.waitForSelector('.card.mc');
  await reveal(page);
  let f = await fits(); ok(f.page && f.bottom && f.cardOverflow <= 0, `${tag} MC fits ${JSON.stringify(f)}`);
  await page.screenshot({ path: `${OUT}/mc-${tag}.png` });
  await page.evaluate(() => { const C = window.__calichino; const s = C.session; const it = s.queue[s.pos]; const card = C.cards.find(c => c.id === it.id);
    const want = card.mc[it.side === 'p' ? 'es_de' : 'de_es'].near; [...document.querySelectorAll('.opt')].find(b => b.textContent === want).click(); });
  await new Promise(r => setTimeout(r, 300));
  await page.screenshot({ path: `${OUT}/mc-answered-tiles-${tag}.png` });
  await page.waitForSelector('.act-next', { visible: true });
  f = await fits(); ok(f.page && f.bottom, `${tag} MC answered fits page ${JSON.stringify(f)}`);
  await page.screenshot({ path: `${OUT}/mc-answered-${tag}.png` });
  await page.click('#quitBtn');
  // v1.4.1: answered states – sentence must not move, verdict above it, only kept tiles remain
  const sentTop = () => page.evaluate(() => { const r = document.querySelector('.card .hero .sentence').getBoundingClientRect(); return Math.round(r.top * 10) / 10; });
  for (const [label, pick, id, side] of [['correct', 'correct', null, null], ['wrong', 'wrong', null, null], ['spelling-near', 'near', 'w-la-mantequilla', 'a']]) {
    await page.click('#startBtn'); await page.waitForSelector('.card.mc');
  await reveal(page);
    if (id) { await page.evaluate((id, side) => { const s = window.__calichino.session; s.queue.splice(s.pos + 1, 0, { id, side: side || 'p', kind: 'new' }); }, id, side);
      await page.evaluate(() => document.querySelector('[data-k="sure"]').click()); await page.waitForSelector('.card.mc'); await reveal(page); }
    const before = await sentTop();
    await page.evaluate(pick => { const C = window.__calichino; const s = C.session; const it = s.queue[s.pos]; const card = C.cards.find(c => c.id === it.id);
      const want = card.mc[it.side === 'p' ? 'es_de' : 'de_es'][pick]; [...document.querySelectorAll('.opt')].find(b => b.textContent === want).click(); }, pick);
    await page.waitForSelector('.act-next', { visible: true }); await new Promise(r => setTimeout(r, 350));
    const after = await sentTop();
    const info = await page.evaluate(pick => {
      const C = window.__calichino; const s = C.session; const it = s.queue[s.pos]; const card = C.cards.find(c => c.id === it.id);
      const dir = it.side === 'p' ? 'es_de' : 'de_es'; const text = card.mc[dir][pick];
      const genuine = pick !== 'correct' && C.isGenuineNear(card.mc[dir].correct, text, card);
      return { verdict: document.querySelector('.verdict .v')?.textContent, tiles: document.querySelectorAll('.opts .opt').length,
        vh: document.querySelector('.verdict svg')?.getBoundingClientRect().height,
        expected: pick === 'correct' ? 'Richtig' : (genuine ? 'Knapp daneben' : 'Falsch') };
    }, pick);
    f = await fits();
    ok(Math.abs(before - after) < 0.5, `${tag} MC ${label}: sentence stays (${before} → ${after})`);
    ok(info.verdict === info.expected && info.vh >= 44, `${tag} MC ${label}: big verdict "${info.verdict}" (expected ${info.expected}) ${info.vh}px`);
    ok(info.tiles === (pick === 'correct' ? 1 : 2), `${tag} MC ${label}: ${info.tiles} tile(s) kept`);
    ok(f.page && f.bottom, `${tag} MC ${label} fits page ${JSON.stringify(f)}`);
    console.log(`INFO ${tag} MC ${label} explanation inner overflow: ${f.answerOverflow}px`);
    await page.screenshot({ path: `${OUT}/mc-${label}-${tag}.png` });
    await page.click('#quitBtn');
  }
  // flip front/back (review of hacer falta with long note)
  await page.click('#reviewBtn'); await page.waitForSelector('.card');
  await page.evaluate(() => { const s = window.__calichino.session; const i = s.queue.findIndex(q => q.id === 'e-hacer-falta'); const [x] = s.queue.splice(i, 1); s.queue.splice(s.pos, 0, x); });
  await page.click('#quitBtn'); await page.click('#reviewBtn'); await page.waitForSelector('.card');
  // ensure hacer falta first
  await page.evaluate(() => { const C = window.__calichino; const s = C.session; s.queue = [{ id: 'e-hacer-falta', side: 'p', kind: 'review' }].concat(s.queue.filter(q => q.id !== 'e-hacer-falta')); s.total = s.queue.length; s.pos = 0; });
  await page.click('#quitBtn');
  await page.evaluate(() => { const C = window.__calichino; const t = C.today(); C.state.cards = { 'e-hacer-falta': { p: { s: 3, d: t, r: 1 } } }; });
  await page.click('#moreBtn'); await page.click('#more [data-back]');
  await page.click('#reviewBtn'); await page.waitForSelector('.card.flip');
  f = await fits(); ok(f.page && f.bottom && f.cardOverflow <= 0, `${tag} flip front fits ${JSON.stringify(f)}`);
  await page.screenshot({ path: `${OUT}/flip-front-${tag}.png` });
  const fb = await sentTop();
  await page.click('.card.flip .card-top'); await page.waitForSelector('.answer:not([hidden])');
  await new Promise(r => setTimeout(r, 400));
  const fa = await sentTop(); ok(Math.abs(fb - fa) < 0.5, `${tag} flip: sentence stays (${fb} → ${fa})`);
  f = await fits(); ok(f.page && f.bottom, `${tag} flip back page fits (explanation inner overflow ${f.answerOverflow}px)`);
  await page.screenshot({ path: `${OUT}/flip-back-${tag}.png` });
  await page.click('#quitBtn');
  // placement
  await page.click('#placeBtn'); await page.waitForSelector('.card.place');
  f = await fits(); ok(f.page && f.bottom && f.cardOverflow <= 0, `${tag} placement fits ${JSON.stringify(f)}`);
  await page.screenshot({ path: `${OUT}/place-${tag}.png` });
  await page.click('#quitBtn');
  // other views
  await page.click('#themeBtn'); await page.screenshot({ path: `${OUT}/themes-${tag}.png` }); await page.click('#themes [data-back]');
  await page.click('#moreBtn'); await page.screenshot({ path: `${OUT}/more-${tag}.png` }); console.log('INFO ' + tag + ' Mehr fits without scrolling: ' + (await fits()).page + ' (scrolling allowed outside card views)'); await page.click('#more [data-back]');
  await page.evaluate(() => window.__calichino.state.marks.push({ k: 'a', id: 'w-la-libra', es: '¿A cómo está la libra de tomate?', de: 'Was kostet das Pfund Tomaten?', term: 'la libra', t: 1 }));
  await page.click('#marksBtn'); await page.screenshot({ path: `${OUT}/marks-${tag}.png` }); await page.click('#marks [data-back]');
  await page.close();
}
await browser.close(); srv.kill();
