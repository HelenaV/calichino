import { seedReturningProfile } from './returning-profile.mjs';
// v1.12.14: full conjugation table on every Konjugation answer page (requested by the learner, 8 Dec).
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8870; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await seedReturningProfile(page);
await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);

// 1) data: every Konjugation card has a table; the asked form is in the highlighted row; rows/pronouns; no vos
const data = await page.evaluate(() => {
  const K = window.__calichino;
  const ks = K.cards.filter(c => c.kind === 'konjugation');
  const bad = { none: [], hi: [], rows: [], vos: [] };
  const tok = s => s.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  for (const c of ks) {
    const tb = c.verb && c.verb.table;
    if (!tb || !Array.isArray(tb.rows)) { bad.none.push(c.id); continue; }
    const imp = c.verb.tense === 'Imperativo' || c.verb.tense === 'Imperativo negativo';
    const want = imp ? ['tú', 'usted', 'nosotros', 'ustedes'] : ['yo', 'tú', 'él/ella/usted', 'nosotros', 'ellos/ustedes'];
    if (tb.rows.map(r => r[0]).join('|') !== want.join('|')) bad.rows.push(c.id + ':' + tb.rows.map(r => r[0]).join('|'));
    const ans = c.mc.de_es.correct.toLowerCase();
    if (tb.hi == null || !tb.rows[tb.hi] || !tok(tb.rows[tb.hi][1]).includes(ans)) bad.hi.push(c.id + ' ans=' + ans + ' row=' + (tb.rows[tb.hi] || [])[1]);
    if (tb.rows.some(r => /\b(vos|vosotros)\b/i.test(r[0]))) bad.vos.push(c.id);
  }
  return { n: ks.length, bad };
});
ok(data.bad.none.length === 0, `every Konjugation card has a table (${data.n} cards)` + (data.bad.none.length ? ': ' + data.bad.none.join(', ') : ''));
ok(data.bad.rows.length === 0, 'rows are yo, tú, él/ella/usted, nosotros, ellos/ustedes (Imperativo: tú, usted, nosotros, ustedes)' + (data.bad.rows.length ? ': ' + data.bad.rows.join(', ') : ''));
ok(data.bad.hi.length === 0, "the card's answer form is in the highlighted row" + (data.bad.hi.length ? ': ' + data.bad.hi.join(' | ') : ''));
ok(data.bad.vos.length === 0, 'no vos / vosotros rows');

// 2) spot-checks of irregular forms (hand-checked list)
const SPOTS = [
  ['querer', 'Futuro', 'yo=querré ; tú=querrás ; él/ella/usted=querrá ; nosotros=querremos ; ellos/ustedes=querrán'],
  ['poner', 'Condicional', 'yo=pondría ; tú=pondrías ; él/ella/usted=pondría ; nosotros=pondríamos ; ellos/ustedes=pondrían'],
  ['tener', 'Subjuntivo', 'yo=tenga ; tú=tengas ; él/ella/usted=tenga ; nosotros=tengamos ; ellos/ustedes=tengan'],
  ['ser', 'Subjuntivo imperfecto', 'yo=fuera ; tú=fueras ; él/ella/usted=fuera ; nosotros=fuéramos ; ellos/ustedes=fueran'],
  ['ir', 'Subjuntivo imperfecto', 'yo=fuera ; tú=fueras ; él/ella/usted=fuera ; nosotros=fuéramos ; ellos/ustedes=fueran'],
  ['decir', 'Perfecto', 'yo=he dicho ; tú=has dicho ; él/ella/usted=ha dicho ; nosotros=hemos dicho ; ellos/ustedes=han dicho'],
  ['haber', 'Subjuntivo', 'yo=haya ; tú=hayas ; él/ella/usted=haya ; nosotros=hayamos ; ellos/ustedes=hayamos'.replace('ellos/ustedes=hayamos', 'ellos/ustedes=hayan')],
  ['hacer', 'Indefinido', 'yo=hice ; tú=hiciste ; él/ella/usted=hizo ; nosotros=hicimos ; ellos/ustedes=hicieron'],
  ['venir', 'Futuro', 'yo=vendré ; tú=vendrás ; él/ella/usted=vendrá ; nosotros=vendremos ; ellos/ustedes=vendrán'],
  ['saber', 'Subjuntivo', 'yo=sepa ; tú=sepas ; él/ella/usted=sepa ; nosotros=sepamos ; ellos/ustedes=sepan'],
  ['andar', 'Indefinido', 'yo=anduve ; tú=anduviste ; él/ella/usted=anduvo ; nosotros=anduvimos ; ellos/ustedes=anduvieron'],
  ['caber', 'Presente', 'yo=quepo ; tú=cabes ; él/ella/usted=cabe ; nosotros=cabemos ; ellos/ustedes=caben'],
  ['oír', 'Indefinido', 'yo=oí ; tú=oíste ; él/ella/usted=oyó ; nosotros=oímos ; ellos/ustedes=oyeron'],
  ['construir', 'Indefinido', 'yo=construí ; tú=construiste ; él/ella/usted=construyó ; nosotros=construimos ; ellos/ustedes=construyeron'],
  ['seguir', 'Presente', 'yo=sigo ; tú=sigues ; él/ella/usted=sigue ; nosotros=seguimos ; ellos/ustedes=siguen'],
  ['dormir', 'Subjuntivo', 'yo=duerma ; tú=duermas ; él/ella/usted=duerma ; nosotros=durmamos ; ellos/ustedes=duerman'],
  ['pedir', 'Indefinido', 'yo=pedí ; tú=pediste ; él/ella/usted=pidió ; nosotros=pedimos ; ellos/ustedes=pidieron'],
  ['empezar', 'Indefinido', 'yo=empecé ; tú=empezaste ; él/ella/usted=empezó ; nosotros=empezamos ; ellos/ustedes=empezaron'],
  ['ir', 'Imperfecto', 'yo=iba ; tú=ibas ; él/ella/usted=iba ; nosotros=íbamos ; ellos/ustedes=iban'],
  ['decir', 'Imperativo', 'tú=di ; usted=diga ; nosotros=digamos ; ustedes=digan'],
  ['ir', 'Imperativo', 'tú=ve ; usted=vaya ; nosotros=vamos ; ustedes=vayan'],
  ['salir', 'Condicional', 'yo=saldría ; tú=saldrías ; él/ella/usted=saldría ; nosotros=saldríamos ; ellos/ustedes=saldrían'],
];
// the app only stores tables for the card's own tense; check every stored table against the spot list where available
const stored = await page.evaluate(() => { const m = {}; window.__calichino.cards.filter(c => c.kind === 'konjugation').forEach(c => { m[c.verb.inf + '|' + c.verb.tense] = c.verb.table.rows.map(r => r.join('=')).join(' ; '); }); return m; });
let spotBad = [], spotN = 0;
for (const [v, te, want] of SPOTS) { const got = stored[v + '|' + te]; if (got === undefined) continue; spotN++; if (got !== want) spotBad.push(`${v} ${te}: ${got} (want ${want})`); }
ok(spotN >= 12 && spotBad.length === 0, `stored tables match hand-checked irregular forms (${spotN} spot-checks in the deck)` + (spotBad.length ? ': ' + spotBad.join(' | ') : ''));

// 3) UI (v1.12.20: slim page): open Konjugation cards, answer; the page ends with "<inf> · <tense>" and the forms in one row, no pronouns, no caption
async function openKonj(id) {
  await page.evaluate(id => { const K = window.__calichino; K.beginSession([{ id, side: 'a', kind: 'new' }], 'konj'); }, id);
  await page.waitForSelector('.card.mc');
  await reveal(page);
  await page.evaluate(id => { const c = window.__calichino.cards.find(x => x.id === id); const want = c.mc.de_es.correct;
    [...document.querySelectorAll('.opt')].find(b => b.textContent === want).click(); }, id);
  await page.waitForSelector('.act-next', { visible: true });
  await new Promise(r => setTimeout(r, 300));
}
const ids = await page.evaluate(() => window.__calichino.cards.filter(c => c.kind === 'konjugation').map(c => c.id));
const over = [], missing = [], oldStuff = [], badTag = [];
let qTable = null;
for (const id of ids) {
  await openKonj(id);
  const r = await page.evaluate(id => {
    const c = window.__calichino.cards.find(x => x.id === id);
    const a = document.querySelector('.answer');
    const tag = a && a.querySelector('.verbtag'), forms = a && a.querySelector('.forms');
    const f = forms ? [...forms.querySelectorAll('.f')] : [];
    const hi = f.filter(e => e.classList.contains('hi')).map(e => e.textContent);
    const col = forms && forms.querySelector('.f.hi') ? getComputedStyle(forms.querySelector('.f.hi')).color : '';
    return { hasTag: !!tag, hasForms: !!forms, tag: tag ? tag.textContent : '', forms: f.map(e => e.textContent), hi, col, text: forms ? forms.textContent : '',
      old: !!(a && a.querySelector('.conj-table, .ct-head, .ct-grid, .ct-p, .term-line')), rows: c.verb.table.rows.map(r => r[1]), inf: c.verb.inf, tense: c.verb.tense, person: c.verb.person,
      order: a ? [...a.children].map(e => e.className.split(' ')[0]) : [],
      ov: a ? a.scrollHeight - a.clientHeight : 0, page: document.scrollingElement.scrollHeight <= innerHeight + 1,
      cardOv: (() => { const c = document.querySelector('.card'); return c.scrollHeight - c.clientHeight; })() };
  }, id);
  if (!r.hasTag || !r.hasForms || r.order[0] !== 'verbtag' || r.order[1] !== 'forms') missing.push(id + ' ' + r.order.join('>'));
  if (r.old) oldStuff.push(id);
  if (r.tag !== `${r.inf} · ${r.tense.toLowerCase()}`) badTag.push(id + ': ' + r.tag);
  if (r.forms.join('|') !== r.rows.join('|') || r.text !== r.rows.join(', ')) badTag.push(id + ' forms: ' + r.forms.join('|'));
  if (r.ov > 0 || !r.page || r.cardOv > 0) over.push(id + ' ' + JSON.stringify({ ov: r.ov, page: r.page, cardOv: r.cardOv }));
  if (id === 'v-querer-futuro-el-ella') qTable = r;
}
ok(missing.length === 0, `answer page = verb line, then the forms row (${ids.length} Konjugation cards)` + (missing.length ? ': ' + missing.join(', ') : ''));
ok(oldStuff.length === 0, 'no table, caption, grid, person label or gloss line any more' + (oldStuff.length ? ': ' + oldStuff.join(', ') : ''));
ok(badTag.length === 0, 'verb line is "<infinitive> · <tense>" (no person) and the row shows the stored forms without pronoun labels' + (badTag.length ? ': ' + badTag.slice(0, 8).join(' | ') : ''));
ok(over.length === 0, 'Konjugation answer pages fit at 375x667 without scrolling' + (over.length ? ': ' + over.join(' | ') : ''));
if (qTable) {
  console.log('querer Futuro:', qTable.tag, '|', qTable.text, '| highlighted:', qTable.hi.join(','), qTable.col);
  ok(qTable.text === 'querré, querrás, querrá, querremos, querrán', 'querer Futuro: five forms in one row: ' + qTable.text);
  ok(qTable.hi.length === 1 && qTable.hi[0] === 'querrá', 'querer Futuro: querrá is the highlighted form');
  ok(qTable.col === 'rgb(255, 138, 61)', 'highlight uses the accent orange: ' + qTable.col);
}
ok(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close(); srv.kill();
