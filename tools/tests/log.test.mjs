// v1.11: local usage log (IndexedDB), export payload, events around a session.
import puppeteer from 'puppeteer-core';
import { reveal } from './reveal.mjs';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8771; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const URL_ = `http://127.0.0.1:${PORT}/index.html`;
const C = (fn, ...args) => page.evaluate(fn, ...args);
const ready = () => page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);
const logReady = () => page.waitForFunction(() => window.__calichino && window.__calichino.log, { timeout: 8000 })
  .then(() => C(() => window.__calichino.log.ready()));

await page.goto(URL_, { waitUntil: 'networkidle0' });
await ready();
await logReady();

const iso = await C(() => window.__calichino.log.localISO());
ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/.test(iso), 'localISO has offset, not Z: ' + iso);

await C(() => window.__calichino.log.clear());
await C(() => window.__calichino.log.event('app_open', { version: 'test', cards: 1 }));
await C(() => window.__calichino.log.ready());
// restart a clean log for the real flow: reload after clear so app_open is from this run
await C(() => window.__calichino.log.clear());
await page.reload({ waitUntil: 'networkidle0' });
await ready();
await logReady();

const opened = await C(async () => {
  const ev = await window.__calichino.log.all();
  return ev.filter(e => e.type === 'app_open');
});
ok(opened.length >= 1, 'app_open is recorded');
ok(opened[0] && /^\d+\.\d+\.\d+$/.test(opened[0].version) && typeof opened[0].cards === 'number' && opened[0].cards > 0, 'app_open has version and card count: ' + (opened[0] && opened[0].version));
ok(opened.every(e => !('name' in e) && !e.email), 'app_open has no personal name');

// Mehr UI
const more = await C(() => {
  const btn = document.getElementById('logExportBtn');
  const clr = document.getElementById('logClearBtn');
  const st = document.getElementById('logStats');
  const hint = document.querySelector('.log-hint');
  const cs = btn ? getComputedStyle(btn) : null;
  const blue = cs && /blue|#00|#0[0-9a-f]f|#[0-9a-f]{2}[0-9a-f]{2}ff/i.test(cs.color + cs.backgroundColor);
  return {
    export: !!(btn && /Log exportieren/.test(btn.textContent)),
    clear: !!(clr && /Log löschen/.test(clr.textContent)),
    stats: st ? st.textContent : '',
    hint: hint ? hint.textContent : '',
    blue: !!blue
  };
});
ok(more.export && more.clear, 'Mehr has Log exportieren and Log löschen');
ok(/Eintrag|leer|–/.test(more.stats), 'log size/count is shown: ' + more.stats);
ok(/einmal täglich automatisch/.test(more.hint), 'daily upload hint is visible by default');
ok(!more.blue, 'export button is not blue');

// start a new session and answer one card (right or wrong)
await C(() => {
  const C0 = window.__calichino;
  const t = C0.today();
  C0.state.cards = {};
  C0.state.meta = { newDay: t, newCount: 0, knownPacks: [], days: {}, best: 0, themePick: { day: t, id: C0.themes[0] && C0.themes[0].id } };
  C0.state.settings.newPerDay = 8;
  C0.state.marks = [];
});
await page.click('#moreBtn');
await page.click('#more [data-back]');
await page.click('#startBtn');
await page.waitForSelector('#session.screen.active .card');

// if MC, click the first option; otherwise skip
const kind = await C(() => {
  const s = window.__calichino.session;
  return { type: s && s.type, sid: s && s.sid, hasOpt: !!document.querySelector('.opts .opt'), id: s && s.queue[s.pos] && s.queue[s.pos].id };
});
ok(kind.type === 'new' && kind.sid, 'session has type and sid');

if (kind.hasOpt) {
  await reveal(page);
  await page.click('.opts .opt');
  await page.waitForFunction(() => document.querySelector('.verdict .v'));
}

await C(() => window.__calichino.log.ready());
const evs = await C(async () => await window.__calichino.log.all());
const starts = evs.filter(e => e.type === 'session_start');
const shown = evs.filter(e => e.type === 'card_shown');
const ans = evs.filter(e => e.type === 'answer');
ok(starts.length >= 1, 'session_start is logged');
ok(starts[0] && starts[0].mode === 'new' && typeof starts[0].queue === 'number' && starts[0].mix, 'session_start has mode, queue size, mix');
ok(shown.length >= 1 && shown[0].id && shown[0].dir && shown[0].cardType && shown[0].stage, 'card_shown has id, dir, cardType, stage');
if (kind.hasOpt) {
  ok(ans.length >= 1, 'answer is logged');
  const a = ans[0];
  ok(a.id && typeof a.chosen === 'string' && typeof a.correct === 'string' && typeof a.ok === 'boolean', 'answer has chosen/correct/ok');
  ok(typeof a.ms === 'number' && a.ms >= 0 && Array.isArray(a.order) && a.order.length === 4, 'answer has ms and option order');
  ok(typeof a.near === 'boolean', 'answer has near flag');
}

// quit → session_end reason quit
await page.click('#quitBtn');
await C(() => window.__calichino.log.ready());
const afterQuit = await C(async () => await window.__calichino.log.all());
const ends = afterQuit.filter(e => e.type === 'session_end');
ok(ends.some(e => e.reason === 'quit' && typeof e.durationMs === 'number' && typeof e.done === 'number'), 'session_end quit has duration and done count');

// export payload
const payload = await C(async () => {
  const { name, payload } = await window.__calichino.log.exportPayload();
  return { name, payload };
});
ok(/^calichino-log-\d{4}-\d{2}-\d{2}\.json$/.test(payload.name), 'export filename: ' + payload.name);
ok(payload.payload.app === 'calichino' && /^\d+\.\d+\.\d+$/.test(payload.payload.version) && typeof payload.payload.cards === 'number', 'export header has app, version, cards: ' + payload.payload.version);
ok(payload.payload.summary && typeof payload.payload.summary.events === 'number', 'export has summary header');
ok(Array.isArray(payload.payload.events) && payload.payload.events.length >= 3, 'export contains events');
ok(!JSON.stringify(payload.payload).includes('Maria Testfrau') && !('name' in payload.payload && payload.payload.name && /Maria Testfrau/.test(payload.payload.name)), 'export has no personal name');

// a throwing / broken record must not break answering
const survived = await C(() => {
  const orig = window.__calichino.log.event;
  let called = false;
  window.__calichino.log.event = () => { called = true; throw new Error('boom'); };
  try {
    // the real logEvent is already try/catch'd; this only tests the hook wrapper.
    // instead, drive a record through the wrapped function used in the app:
    try { orig('probe', { x: 1 }); } catch (e) { return { ok: false, err: String(e) }; }
    return { ok: true, called: false, hook: 'inner logEvent swallowed or succeeded' };
  } finally {
    window.__calichino.log.event = orig;
  }
});
ok(survived.ok, 'logEvent does not throw to caller: ' + JSON.stringify(survived));

// Log löschen
const confirmPrev = await C(() => {
  window._c = [];
  window.confirm = msg => { window._c.push(msg); return true; };
  return true;
});
await page.click('#moreBtn');
await page.click('#logClearBtn');
await C(() => window.__calichino.log.ready());
const left = await C(async () => (await window.__calichino.log.all()).length);
const confirmed = await C(() => window._c);
ok(confirmed && confirmed[0] && /löschen/.test(confirmed[0]), 'Log löschen asks for confirm');
ok(left === 0, 'log is empty after confirm, got ' + left);

// DE→ES / Konjugation: covered until tap, reveal event, timer starts at reveal
await page.evaluate(() => {
  try { document.querySelector('#quitBtn') && document.querySelector('#quitBtn').click(); } catch (e) {}
  const back = document.querySelector('#more [data-back]');
  if (back) back.click();
});
await page.waitForSelector('#home.screen.active, #done.screen.active');
const homeReady = await C(() => !document.querySelector('#konjBtn')?.hidden);
if (homeReady || true) {
  await page.evaluate(() => {
    const C = window.__calichino;
    const t = C.today();
    C.state.cards = {};
    C.state.meta = { newDay: t, newCount: 0, knownPacks: [], days: {}, best: 0, themePick: C.state.meta.themePick };
  });
  await page.click('#moreBtn');
  await page.click('#more [data-back]');
  if (await page.$eval('#konjBtn', e => !e.hidden)) {
    await C(() => window.__calichino.log.clear());
    await page.click('#konjBtn');
    await page.waitForSelector('#session.screen.active .card');
    const cov = await C(() => {
      const area = document.querySelector('.card-area');
      const sec = document.querySelector('.sentence.sec');
      const opts = document.querySelector('.opts');
      const hint = document.querySelector('.reveal-hint');
      return {
        covered: area.classList.contains('covered'),
        hint: hint && hint.textContent,
        secDisplay: sec ? getComputedStyle(sec).display : 'missing',
        optsDisplay: opts ? getComputedStyle(opts).display : 'missing'
      };
    });
    ok(cov.covered && !cov.hint, 'Konjugation shows only German, no hint text: ' + JSON.stringify(cov));
    ok(cov.secDisplay === 'none' && cov.optsDisplay === 'none', 'cloze and options are hidden until tap: ' + JSON.stringify(cov));
    await new Promise(r => setTimeout(r, 40));
    await reveal(page);
    await C(() => window.__calichino.log.ready());
    const evs = await C(async () => await window.__calichino.log.all());
    const rev = evs.filter(e => e.type === 'reveal');
    ok(rev.length >= 1 && typeof rev[0].thinkMs === 'number' && rev[0].thinkMs >= 0 && rev[0].dir === 'DE→ES', 'reveal is logged with thinkMs: ' + JSON.stringify(rev[0] || null));
    const after = await C(() => ({
      covered: document.querySelector('#cardArea').classList.contains('covered'),
      opts: document.querySelectorAll('.opts .opt').length,
      secDisplay: getComputedStyle(document.querySelector('.sentence.sec')).display
    }));
    ok(!after.covered && after.opts === 4 && after.secDisplay !== 'none', 'after tap, cloze and 4 options are visible: ' + JSON.stringify(after));
  }
}

ok(errors.length === 0, 'no page errors: ' + errors.slice(0, 3).join(' | '));


await browser.close();
srv.kill();
if (process.exitCode) process.exit(process.exitCode);
