import { seedReturningProfile } from './returning-profile.mjs';
// v1.12.16: synonym groups, sibling notes, card type "Synonyme finden" (Wunsch der Lernerin, 7./8. Dez.)
import puppeteer from 'puppeteer-core';
import { spawn } from 'child_process';
import net from 'net';
import fs from 'fs';
const ROOT = new URL('../..', import.meta.url).pathname;
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8940; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const groups = JSON.parse(fs.readFileSync(ROOT + 'data/synonyme.json', 'utf8')).groups;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await seedReturningProfile(page);
await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);

// 1) groups and sibling notes
const D = await page.evaluate(groups => {
  const K = window.__calichino; const byId = Object.fromEntries(K.cards.map(c => [c.id, c]));
  const bad = { missing: [], sib: [], recip: [], tag: [], spain: [], size: [] }; let notes = 0;
  const cardOf = {};
  groups.forEach(g => {
    if (g.members.length < 2) bad.size.push(g.id);
    g.members.forEach((m, i) => {
      if (!m.tag || m.tag.length > 44) bad.tag.push(g.id + '/' + m.form);
      if (/spanien|españa|spain|kastili|castellan/i.test(m.form + m.tag + g.de)) bad.spain.push(g.id);
      if (m.card) { if (!byId[m.card]) { bad.missing.push(g.id + '/' + m.form + ' -> ' + m.card); return; } cardOf[m.card] = { g, i };
        const sb = byId[m.card].sib; notes++;
        const want = g.members.find((x, j) => j !== i);
        if (!sb || sb.form !== want.form || sb.tag !== want.tag) bad.sib.push(m.card);
      }
    });
  });
  // reciprocity: a named sibling that has its own card points back into the same group; pairs name each other
  Object.keys(cardOf).forEach(id => {
    const { g } = cardOf[id], sb = byId[id].sib; if (!sb) return;
    const other = g.members.find(m => m.form === sb.form);
    if (other && other.card) {
      const back = byId[other.card].sib;
      if (!back || back.group !== g.id) bad.recip.push(id + ' <-> ' + other.card);
      if (g.members.filter(m => m.card).length === 2 && g.members.length === 2 && back && back.form !== g.members.find(m => m.card === id).form) bad.recip.push('pair ' + id);
    }
  });
  const withSib = K.cards.filter(c => c.sib).length;
  return { n: groups.length, notes, withSib, bad };
}, groups);
ok(D.n >= 30, `${D.n} synonym groups`);
ok(D.bad.missing.length === 0, 'every group member with a card id exists in the deck' + (D.bad.missing.length ? ': ' + D.bad.missing.join(', ') : ''));
ok(D.bad.size.length === 0, 'every group has at least 2 members');
ok(D.bad.tag.length === 0, 'every member has a short nuance tag (≤ 44 chars)' + (D.bad.tag.length ? ': ' + D.bad.tag.join(', ') : ''));
ok(D.bad.spain.length === 0, 'no group or tag mentions Spain');
ok(D.bad.sib.length === 0 && D.notes === D.withSib, `${D.withSib} sibling notes, each = the first other member of its group` + (D.bad.sib.length ? ': ' + D.bad.sib.join(', ') : ''));
ok(D.bad.recip.length === 0, 'sibling notes are reciprocal (named sibling card points back into the group)' + (D.bad.recip.length ? ': ' + D.bad.recip.join(', ') : ''));

// 2) the synonym cards
const S = await page.evaluate(groups => {
  const K = window.__calichino; const cs = K.cards.filter(c => c.kind === 'synonym');
  const bad = { fit: [], tiles: [], notfit: [], syn: [], dup: [], punct: [], ids: [], pass: [], spain: [] };
  const gm = Object.fromEntries(groups.map(g => [g.id, g]));
  const ids = new Set();
  cs.forEach(c => {
    const y = c.syn, g = gm[y.group]; const fit = y.fit.map(f => f.t.toLowerCase()), wr = y.wrong.map(w => w.toLowerCase());
    if (ids.has(c.id)) bad.ids.push(c.id); ids.add(c.id);
    if (fit.length < 1 || fit.length > 3) bad.fit.push(c.id);
    if (fit.length + wr.length < 4 || fit.length + wr.length > 6) bad.tiles.push(c.id);
    const mem = g.members.map(m => m.form.toLowerCase());
    fit.forEach(f => { if (!mem.includes(f)) bad.notfit.push(c.id + ':' + f); });
    // wrong tiles: not a member of this group, nor of any group that holds a fitting form
    const real = new Set(mem); groups.forEach(og => { if (og.members.some(m => fit.includes(m.form.toLowerCase()))) og.members.forEach(m => real.add(m.form.toLowerCase())); });
    wr.forEach(w => { if (real.has(w)) bad.syn.push(c.id + ':' + w); });
    if (new Set(fit.concat(wr)).size !== fit.length + wr.length) bad.dup.push(c.id);
    fit.concat(wr).forEach(t => { if (/[.,;:()«»"“”„…–—]/.test(t.replace(/[¿?¡!]/g, ''))) bad.punct.push(c.id + ':' + t); if (/españa|spain|spanien/i.test(t)) bad.spain.push(c.id); });
    if (!c.passiveOnly || c.type == null) bad.pass.push(c.id);
  });
  // the same distractor text must not be a fitting expression anywhere on a card with the same prompt group
  return { n: cs.length, bad, fit3: cs.filter(c => c.syn.fit.length === 3).length, ex: cs.slice(0, 40).map(c => c.id) };
}, groups);
ok(S.n >= 30 && S.n <= 36, `${S.n} synonym cards`);
ok(S.bad.ids.length === 0, 'unique card ids');
ok(S.bad.fit.length === 0, 'every synonym card has 1-3 fitting options' + (S.bad.fit.length ? ': ' + S.bad.fit.join(', ') : ''));
ok(S.bad.tiles.length === 0, 'every synonym card has 4-6 tiles' + (S.bad.tiles.length ? ': ' + S.bad.tiles.join(', ') : ''));
ok(S.bad.notfit.length === 0, 'every fitting option is a member of the card’s group');
ok(S.bad.syn.length === 0, 'no distractor is a real synonym (checked against the groups)' + (S.bad.syn.length ? ': ' + S.bad.syn.join(', ') : ''));
ok(S.bad.dup.length === 0, 'no duplicate tiles');
ok(S.bad.punct.length === 0, 'tiles have no punctuation except ¿? ¡!' + (S.bad.punct.length ? ': ' + S.bad.punct.join(', ') : ''));
ok(S.bad.spain.length === 0, 'no tile mentions Spain');
ok(S.bad.pass.length === 0, 'synonym cards are single-sided (Verstehen only)');

// 3) scoring
const J = await page.evaluate(() => { const K = window.__calichino; const fit = ['dinero', 'pisto', 'plata'];
  const r = p => { const j = K.synJudge(p, fit); return [j.kind, j.missed.length, j.extra.length]; };
  return { all: r(['plata', 'dinero', 'pisto']), mixedCase: r(['Dinero', 'PISTO', 'plata']), miss1: r(['dinero', 'pisto']), extra1: r(['dinero', 'pisto', 'plata', 'pista']),
    miss2: r(['dinero']), swap: r(['dinero', 'pisto', 'pista']), allWrong: r(['pista', 'precio']), one: (() => { const j = K.synJudge(['dinero', 'moneda'], ['dinero']); return j.kind; })(), oneOnly: K.synJudge(['dinero'], ['dinero']).kind }; });
ok(J.all[0] === 'correct' && J.mixedCase[0] === 'correct', 'all fitting and none wrong = Richtig (any order, any case)');
ok(J.miss1.join() === 'almost,1,0', 'one missed = Fast richtig');
ok(J.extra1.join() === 'almost,0,1', 'one extra = Fast richtig');
ok(J.miss2[0] === 'wrong' && J.swap[0] === 'wrong' && J.allWrong[0] === 'wrong', 'two missed / one swapped / all wrong = Falsch');
ok(J.one === 'almost' && J.oneOnly === 'correct', 'single-answer card: the answer + one extra = Fast richtig, the answer alone = Richtig');

// 4) UI
async function open(id, step, kind = 'review') {
  await page.evaluate((id, step, kind) => { const K = window.__calichino; const t = K.today();
    K.state.cards = { [id]: kind === 'new' ? {} : { p: { s: step, d: t, r: 0 } } }; K.beginSession([{ id, side: 'p', kind }], kind === 'new' ? 'new' : 'review'); }, id, step, kind);
  await page.waitForSelector('.card.syn');
}
const tilesNow = () => page.evaluate(() => [...document.querySelectorAll('.syn-tile')].map(b => b.textContent.trim()));
async function pick(words) { return page.evaluate(words => { const miss = []; for (const w of words) { const b = [...document.querySelectorAll('.syn-tile')].find(x => x.textContent.trim() === w.toLowerCase()); if (b) b.click(); else miss.push(w); } return miss; }, words); }
async function check() { await page.click('.act-check'); await page.waitForSelector('.verdict .v'); return page.$eval('.verdict .v', e => e.textContent); }
const view = () => page.evaluate(() => { const a = document.querySelector('.answer'); return { scroll: document.documentElement.scrollHeight > innerHeight + 1, ans: a ? a.scrollHeight > a.clientHeight + 1 : false, ok: document.querySelectorAll('.syn-row.ok').length, miss: document.querySelectorAll('.syn-row.miss').length, bad: document.querySelectorAll('.syn-row.bad').length, hint: (document.querySelector('.near-hint') || {}).textContent || '', queue: window.__calichino.session.queue.length, text: document.querySelector('.answer').textContent }; });
const st = id => page.evaluate(id => { const K = window.__calichino; const p = K.state.cards[id].p; return { s: p.s, d: p.d - K.today(), l: p.l || 0 }; }, id);
const ID = 's-geld';
await open(ID, 3);
ok((await page.$eval('.card.syn .sentence', e => e.textContent)) === 'Geld', 'the German expression is on top');
const tl = await tilesNow();
ok(tl.length >= 4 && tl.length <= 6 && tl.every(t => t === t.toLowerCase()), 'tiles shown lowercase: ' + tl.join(' | '));
ok(await page.$eval('.act-check', b => b.disabled), 'Prüfen is disabled until a tile is chosen');
await pick(['dinero']);
const on = await page.$eval('.syn-tile.on', e => { const c = getComputedStyle(e).borderTopColor.match(/\d+/g).map(Number); return { c, pressed: e.getAttribute('aria-pressed') }; });
ok(on.pressed === 'true' && on.c[2] < on.c[0], 'selected tile is toggled on and not blue: ' + on.c);
await pick(['dinero']);
ok((await page.$$('.syn-tile.on')).length === 0, 'a second tap toggles the tile off');
ok((await pick(['dinero', 'pisto', 'plata'])).length === 0, 'tiles found');
ok((await check()) === 'Richtig', 'all fitting, none wrong: Richtig');
let v = await view();
ok(v.ok === 3 && v.miss === 0 && v.bad === 0 && v.text.includes('Caliche'), 'solution lists the fitting expressions with their nuance');
ok(!v.scroll && !v.ans, 'no scrolling (Richtig result)');
let s = await st(ID); ok(s.s === 4 && s.d === 20, 'Richtig: step 4, 20 days: ' + JSON.stringify(s));

await open(ID, 3); const q0 = (await view()).queue;
await pick(['dinero', 'pisto']);
ok((await check()) === 'Fast richtig!', 'one missed: Fast richtig!');
v = await view();
ok(v.miss === 1 && v.ok === 2 && v.hint.includes('fehlt') && v.queue === q0 && !v.scroll && !v.ans, 'missed expression is listed as "fehlte", hint shown, not requeued, no scrolling');
s = await st(ID); ok(s.s === 4 && s.d === 10 && s.l === 0, 'Fast richtig: step 4, half the interval (10 days), no lapse: ' + JSON.stringify(s));

await open(ID, 3);
const extra = (await tilesNow()).find(t => !['dinero', 'pisto', 'plata'].includes(t));
await pick(['dinero', 'pisto', 'plata', extra]);
ok((await check()) === 'Fast richtig!', 'one extra: Fast richtig!');
v = await view();
ok(v.bad === 1 && v.ok === 3 && v.hint.includes('zu viel') && !v.scroll && !v.ans, 'wrong pick is marked briefly, no scrolling');
s = await st(ID); ok(s.s === 4 && s.d === 10, 'one extra: 10 days: ' + JSON.stringify(s));

await open(ID, 3);
const wr = (await tilesNow()).filter(t => !['dinero', 'pisto', 'plata'].includes(t));
await pick(['dinero', wr[0], wr[1]]);
ok((await check()) === 'Falsch', 'worse: Falsch');
v = await view();
s = await st(ID); ok(s.s === 2 && s.d === 1 && s.l === 1 && v.queue > 1, 'Falsch: step 2, tomorrow, comes back: ' + JSON.stringify(s));

// new session: introduces the unit
await open(ID, 1, 'new');
await pick(['dinero', 'pisto', 'plata']); ok((await check()) === 'Richtig', 'new card: Richtig');
s = await st(ID); ok(s.s === 1 && s.d === 1, 'new card is introduced (step 1, tomorrow)');
// back arrow replays the result
await page.evaluate(() => { const K = window.__calichino; const t = K.today();
  K.state.cards = { 's-geld': { p: { s: 3, d: t } }, 's-arbeit-job': { p: { s: 3, d: t } } };
  K.beginSession([{ id: 's-geld', side: 'p', kind: 'review' }, { id: 's-arbeit-job', side: 'p', kind: 'review' }], 'review'); });
await page.waitForSelector('.card.syn'); await pick(['dinero', 'pisto']); await check(); await page.click('.act-next');
await page.waitForSelector('.syn-tile'); await page.evaluate(() => window.__calichino.goBack()); await page.waitForSelector('.card.review');
const rv = await page.evaluate(() => ({ v: document.querySelector('.verdict .v').textContent, rows: document.querySelectorAll('.syn-row').length, scroll: document.documentElement.scrollHeight > innerHeight + 1 }));
ok(rv.v === 'Fast richtig!' && rv.rows === 3 && !rv.scroll, 'back arrow replays the Synonyme result: ' + JSON.stringify(rv));

// 5) pack list + sibling line on a normal card
const chip = await page.evaluate(() => { window.__calichino.state.cards = {}; document.querySelector('#session') && 0; return [...document.querySelectorAll('.chip')].map(c => c.textContent.trim()); });
await page.evaluate(() => { const K = window.__calichino; if (K.renderHome) K.renderHome(); });
const chips = await page.evaluate(() => [...document.querySelectorAll('#deckChips .chip')].map(c => c.textContent.replace(/\s+/g, ' ').trim()));
ok(chips.some(c => /Synonyme \d+$/.test(c)), 'the pack list shows "Synonyme": ' + chips.join(' | '));
await page.evaluate(() => { const K = window.__calichino; const t = K.today(); K.state.cards = { 'c-ahorita': { p: { s: 1, d: t, r: 0 } } }; K.beginSession([{ id: 'c-ahorita', side: 'p', kind: 'review' }], 'review'); });
await page.waitForSelector('.card.mc');
await page.evaluate(() => document.querySelector('.card-area').classList.remove('covered'));
await page.click('.opt');
await page.waitForSelector('.answer .sib');
const sib = await page.evaluate(() => ({ t: document.querySelector('.answer .sib').textContent, scroll: document.documentElement.scrollHeight > innerHeight + 1 }));
ok(sib.t.startsWith('≈ ahora') && !sib.scroll, 'sibling line on the answer page: ' + sib.t);
ok(errors.length === 0, 'no page errors ' + errors.join('; '));
await browser.close(); srv.kill();
