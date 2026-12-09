// v1.12.17: automatic log upload – payload mapping, chunking, high-water mark, daily gate (fetch is mocked, nothing leaves the box)
import puppeteer from 'puppeteer-core';
import { spawn } from 'child_process';
import net from 'net';
const free = p => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
let PORT = 8970; while (!(await free(PORT))) PORT++;
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
const external = [];
await page.setRequestInterception(true);
page.on('request', r => { const u = r.url(); if (!u.startsWith(`http://127.0.0.1:${PORT}`)) { external.push(u); r.abort(); } else r.continue(); });
await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__calichino && window.__calichino.cards.length > 0);

// fresh log + mocked fetch
await page.evaluate(async () => {
  const U = window.__calichino.upload, L = window.__calichino.log;
  await L.clear();
  ['calichino.log.uploaded', 'calichino.log.uploadDay', 'calichino.log.uploadRetryAt', 'calichino_device_id'].forEach(k => localStorage.removeItem(k));
  window.__calls = [];
  window.__reply = () => ({ status: 201, headers: { get: () => null } });
  U.state.allowLocal = true;
  U.state.fetch = async (url, opts) => { window.__calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body }); const r = window.__reply(); if (r instanceof Error) throw r; return r; };
});
const calls = () => page.evaluate(() => window.__calls.map(c => ({ url: c.url, method: c.method, headers: c.headers, body: JSON.parse(c.body), bytes: new TextEncoder().encode(c.body).length })));
const reset = () => page.evaluate(async () => { window.__calls = []; ['calichino.log.uploaded', 'calichino.log.uploadDay', 'calichino.log.uploadRetryAt'].forEach(k => localStorage.removeItem(k)); window.__reply = () => ({ status: 201, headers: { get: () => null } }); });
const addEvents = n => page.evaluate(async n => { const L = window.__calichino.log; for (let i = 0; i < n; i++) L.event('test', { i, pad: 'x'.repeat(200) }); await L.ready(); }, n);
const run = () => page.evaluate(() => window.__calichino.upload.run('test'));
const ls = k => page.evaluate(k => localStorage.getItem(k), k);

await page.evaluate(() => window.__calichino.log.ready());
await reset();
await addEvents(5);
let st = await run();
const appv = await page.evaluate(() => window.__calichino.upload.appVersion ? window.__calichino.upload.appVersion() : null);
let c = await calls();
const dev = await ls('calichino_device_id');
ok(st === 'ok', 'upload succeeds: ' + st);
ok(c.length === 1, 'one request for a small log: ' + c.length);
const b = c[0] && c[0].body;
ok(c[0].url === 'https://wangenrot.de/calichino/api/log.php' && c[0].method === 'POST', 'POST goes to the one endpoint URL');
ok(c[0].headers['Content-Type'] === 'application/json' && typeof c[0].headers['X-Calichino-Key'] === 'string' && c[0].headers['X-Calichino-Key'].length >= 20, 'JSON content type and key header present');
ok(b && b.app_version === appv && Array.isArray(b.entries) && !('events' in b) && !('version' in b), 'body uses app_version and entries (not version/events)');
ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/.test(b.sent_at), 'sent_at is localISO: ' + b.sent_at);
ok(/^[A-Za-z0-9._-]{4,100}$/.test(b.device_id) && b.device_id === dev, 'device_id valid and stored');
ok(b.entries.length >= 5 && b.entries.every(e => !('k' in e)) && b.entries.some(e => e.type === 'test'), `entries are the log events without the internal k (${b.entries.length} entries)`);
ok((await page.evaluate(() => window.__calichino.upload.deviceId())) === dev, 'device_id is generated once and reused');

// daily gate
st = await run(); c = await calls();
ok(st === 'skipped' && c.length === 1, 'second run on the same day is skipped: ' + st);
await addEvents(3);
st = await run(); c = await calls();
ok(st === 'skipped' && c.length === 1, 'new entries do not upload again the same day');

// next day: only newer entries
await page.evaluate(() => localStorage.setItem('calichino.log.uploadDay', '2000-01-01'));
const markBefore = await ls('calichino.log.uploaded');
st = await run(); c = await calls();
const nb = c[1] && c[1].body;
ok(st === 'ok' && c.length === 2, 'next day uploads again: ' + st);
ok(nb && nb.entries.filter(e => e.type === 'test').length === 3 && nb.entries.every(e => !('k' in e)), 'only the entries newer than the high-water mark are sent: ' + (nb && nb.entries.filter(e => e.type === 'test').length));
ok(markBefore !== await ls('calichino.log.uploaded'), 'high-water mark advanced');

// nothing new
await page.evaluate(() => localStorage.setItem('calichino.log.uploadDay', '2000-01-01'));
st = await run(); c = await calls();
ok(st === 'nothing-new' && c.length === 2 && (await ls('calichino.log.uploadDay')) === '2000-01-01', 'nothing new: no request, the day is not used up');

// network error: mark and day unchanged, retried later
await addEvents(2);
const markA = await ls('calichino.log.uploaded');
await page.evaluate(() => { window.__reply = () => new TypeError('Failed to fetch'); });
st = await run();
ok(st === 'network' && (await ls('calichino.log.uploaded')) === markA && (await ls('calichino.log.uploadDay')) === '2000-01-01', 'network error: nothing advanced, no day used');
await page.evaluate(() => { window.__reply = () => ({ status: 500, headers: { get: () => null } }); });
st = await run();
ok(st === 'error' && (await ls('calichino.log.uploaded')) === markA, 'server error 500: nothing advanced');

// 429 with Retry-After
await page.evaluate(() => { window.__reply = () => ({ status: 429, headers: { get: h => h === 'Retry-After' ? '3600' : null } }); });
st = await run();
const retryAt = +(await ls('calichino.log.uploadRetryAt'));
ok(st === 'rate' && retryAt > Date.now() + 3500000, '429: retry time stored ~1 h ahead');
await page.evaluate(() => { window.__reply = () => ({ status: 201, headers: { get: () => null } }); window.__calls = []; });
st = await run();
ok(st === 'skipped' && (await calls()).length === 0, 'inside the Retry-After window nothing is sent');
await page.evaluate(() => localStorage.setItem('calichino.log.uploadRetryAt', String(Date.now() - 1000)));
st = await run(); c = await calls();
ok(st === 'ok' && c.length === 1, 'after the Retry-After window it uploads: ' + st);

// offline
await page.evaluate(() => { localStorage.setItem('calichino.log.uploadDay', '2000-01-01'); window.__calls = []; Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true }); });
await addEvents(1);
st = await run();
ok(st === 'skipped' && (await calls()).length === 0, 'offline: skipped');
await page.evaluate(() => { delete navigator.onLine; });
st = await run();
ok(st === 'ok', 'back online: uploads: ' + st);

// chunking: big log
await reset();
await page.evaluate(async () => { const L = window.__calichino.log; await L.clear(); });
await page.evaluate(async () => { const L = window.__calichino.log; for (let i = 0; i < 3000; i++) L.event('big', { i, pad: 'y'.repeat(400) }); await L.ready(); });
const totalBig = await page.evaluate(async () => (await window.__calichino.log.all()).length);
st = await run(); c = await calls();
const sentCount = c.reduce((n, x) => n + x.body.entries.length, 0);
ok(st === 'ok' && c.length >= 3, `big log split into ${c.length} chunks (${totalBig} events)`);
ok(c.every(x => x.bytes <= 400 * 1024), 'every chunk body <= 400 KB: max ' + Math.max(...c.map(x => x.bytes)));
ok(sentCount === totalBig, 'all events sent exactly once: ' + sentCount + '/' + totalBig);
const seqs = c.flatMap(x => x.body.entries.filter(e => e.type === 'big').map(e => e.i));
ok(seqs.every((v, i) => i === 0 || v > seqs[i - 1]), 'chunks keep the order');

// chunk failure in the middle: only completed chunks advance the mark
await reset();
await page.evaluate(async () => { const L = window.__calichino.log; await L.clear(); });
await page.evaluate(async () => { const L = window.__calichino.log; for (let i = 0; i < 3000; i++) L.event('big', { i, pad: 'z'.repeat(400) }); await L.ready(); });
await page.evaluate(() => { let n = 0; window.__reply = () => (++n === 2 ? new TypeError('offline') : { status: 201, headers: { get: () => null } }); });
st = await run(); c = await calls();
const firstChunk = c[0].body.entries.length;
const markMid = JSON.parse(await ls('calichino.log.uploaded'));
ok(st === 'partial' && c.length === 2 && (await ls('calichino.log.uploadDay')) == null, 'middle chunk fails: status partial, day not used up');
await page.evaluate(() => { window.__reply = () => ({ status: 201, headers: { get: () => null } }); window.__calls = []; });
st = await run(); c = await calls();
const resent = c.reduce((n, x) => n + x.body.entries.length, 0);
const allN = await page.evaluate(async () => (await window.__calichino.log.all()).length);
ok(st === 'ok' && resent === allN - firstChunk, `resume sends only the rest (${resent} = ${allN} - ${firstChunk})`);
ok(markMid && markMid.seq > 0, 'mark stored per chunk');

ok(external.length === 0, 'no real network request left the test: ' + external.join(', '));
ok(errors.length === 0, 'no page errors ' + errors.join('; '));
await browser.close(); srv.kill();
