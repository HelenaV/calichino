/* Calichino – offline Spanish trainer. Plain JS, no dependencies. */
import { APP_VERSION } from './version.mjs';
import { loadCatalog } from './data/catalog.mjs';
import { SIDES, decodeBackup, encodeBackup, migrate } from './storage/progress-codec.mjs';
import { backupBeforeImport, loadProgress, saveProgress } from './storage/progress.mjs';
import { kindOf, passiveOnly } from './learning/card-kinds.mjs';
import { studyDay, streakOf } from './learning/day.mjs';
import * as progress from './learning/progress.mjs';
import * as planner from './learning/planner.mjs';
import { createSessionController } from './session/controller.mjs';
import * as round from './session/round.mjs';
import { builderAccepted, builderJudge, builderLevel, builderMatches, builderParts, builderSentence,
  builderSentences, builderTiles as makeBuilderTiles, foldKey, NEAR_MIN_TILES, spellingVariants,
  tokDist, withTarget } from './learning/exercises/builder.mjs';
import { isGenuineNear } from './learning/exercises/mc.mjs';
import { sigJudge } from './learning/exercises/sig.mjs';
import { synJudge, synTiles as makeSynTiles } from './learning/exercises/syn.mjs';
import { esc, plain } from './ui/html.mjs';
import { renderPlacement as showPlacement, renderPlacementDone as showPlacementDone } from './ui/modes/place.mjs';
import { renderQView as showQView, renderReview as showReview } from './ui/review.mjs';
import { renderCard as showCard, renderDone as showDone, updateBackBtn,
  updateProgress as showProgress } from './ui/session-view.mjs';

const { STEPS, INTERVAL, STAGE_NAMES, stageOf } = progress;

// learning packs (v1.5): what a card IS, independent of the source file it came from.
// Caliche is not a pack, just a flag/icon on the card. Literatur = passive-only reading words.
const DECKS = {
  vokabel:     { label: 'Vokabeln' },
  wendung:     { label: 'Wendungen' },
  konjugation: { label: 'Konjugation' },
  synonym:     { label: 'Synonyme', icon: '≈' },
  literatur:   { label: 'Literatur' }
};
const SIDE_LABEL = { p: 'Verstehen', a: 'Abrufen' };
const TENSE_DE = {};              // tense labels come from data as-is

// ---------- state ----------
let cards = [];          // all cards (flattened from packs)
let byId = {};
let packsInfo = [];
let themes = [];         // [{id, emoji, title, focus, count}] from index.json
let { state } = loadProgress(Object.keys(DECKS));
let session = null;

function saveState() {
  const saved = saveProgress(state);
  if (!saved) toast('Speichern fehlgeschlagen – bitte Sicherung exportieren');
  return saved;
}

function today() { return studyDay(Date.now()); }
function newCountToday() {
  if (state.meta.newDay !== today()) { state.meta.newDay = today(); state.meta.newCount = 0; }
  return state.meta.newCount;
}

// ---------- data loading (pack index) ----------
async function loadData() {
  const catalog = await loadCatalog({
    fetch: (url, options) => fetch(url, options),
    caches: globalThis.caches,
    baseUrl: document.baseURI,
    locks: navigator.locks
  });
  if (catalog.status === 'failed') {
    cards = []; byId = {}; packsInfo = []; themes = [];
    console.error(catalog.reason);
    return;
  }
  ({ cards, byId, packsInfo, themes } = catalog);
  // announce new packs
  const known = state.meta.knownPacks || [];
  const fresh = packsInfo.filter(p => !known.includes(p.id));
  if (known.length && fresh.length) toast('Neu: ' + fresh.map(p => p.title).join(', '));
  state.meta.knownPacks = packsInfo.map(p => p.id);
  saveState();
  return catalog.index;
}

// ---------- helpers ----------
const $ = id => document.getElementById(id);
function shuffle(a) { return planner.shuffle(a, () => Math.random()); }
function builderTiles(card, sent) { return makeBuilderTiles(card, sent, shuffle); }
function synTiles(card) { return makeSynTiles(card, shuffle); }
function show(id) { const t = document.getElementById('toast'); if (t && id !== 'session') t.classList.remove('show'); document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); window.scrollTo(0, 0); }
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
function prog(id, side) { const e = state.cards[id]; return e ? e[side] : undefined; }
function ensure(id, side) {
  const e = state.cards[id] || (state.cards[id] = {});
  return e[side] || (e[side] = { r: 0, l: 0, nm: 0, cl: 0 });
}
function isNew(id, side) { return progress.isNew(prog(id, side)); }
function isRetired(id, side) { return progress.isRetired(prog(id, side)); }
function fullyRetired(id) { return isRetired(id, 'p') && (passiveOnly(byId[id]) || isRetired(id, 'a')); }
function learningContext(day) {
  return { cards, progress: state.cards, settings: state.settings, meta: state.meta, themes, byId, day };
}
function activeCards() { return planner.activeCards(learningContext()); }
function konjCards() { return planner.konjCards(learningContext()); }
function konjAllCards() { return planner.konjAllCards(learningContext()); }
function unitKey(u) { return planner.unitKey(u); }

// ---------- speech ----------
let esVoice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const vs = speechSynthesis.getVoices().filter(v => /^es[-_]/i.test(v.lang) || v.lang === 'es');
  const pref = ['es-SV', 'es-MX', 'es-US', 'es-419', 'es-CO', 'es-GT'];
  esVoice = null;
  for (const p of pref) { esVoice = vs.find(v => v.lang.replace('_', '-') === p); if (esVoice) break; }
  if (!esVoice) esVoice = vs.find(v => !/es-ES/i.test(v.lang)) || vs[0] || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(text, slow) {
  if (!('speechSynthesis' in window)) { toast('Vorlesen wird hier nicht unterstützt'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(plain(text));
  u.lang = esVoice ? esVoice.lang : 'es-MX';
  if (esVoice) u.voice = esVoice;
  u.rate = (slow || state.settings.slow) ? 0.6 : 0.95;
  speechSynthesis.speak(u);
}
// ---------- home ----------
function dueUnits() { return planner.dueUnits(learningContext(today())); }
function activeReady(id) { return progress.activeReady(prog(id, 'p'), today()); }
function newUnits(allDecks) { return planner.newUnits(learningContext(today()), allDecks); }
function renderHome() {
  const t = today(), rec = state.meta.days[t] || {};
  // streak
  const st = streak();
  $('streakNum').textContent = st;
  $('streakBox').title = st + (st === 1 ? ' Tag' : ' Tage') + ' in Folge' + (state.meta.best > st ? ' · Rekord ' + state.meta.best : '');
  $('streakBox').classList.toggle('lit', !!rec.n);
  let dots = '';
  for (let d = t - 6; d <= t; d++) {
    const r = state.meta.days[d] || {};
    dots += `<span class="dot ${r.n ? 'n' : ''} ${d === t ? 'today' : ''}">${r.n ? '🔥' : ''}${r.r ? '<i>✓</i>' : ''}</span>`;
  }
  $('streakDots').innerHTML = dots;
  // theme of the day + new session
  const th = themeOfDay();
  const { units, fromTheme } = newSessionUnits();
  $('themeEmoji').textContent = th ? th.emoji : '✨';
  $('themeTitle').textContent = th ? th.title : 'Neue Karten';
  $('themeFocus').textContent = th ? th.focus : '';
  const doneNew = !!rec.n;
  $('newStatus').textContent = doneNew ? '✓ Geschafft' :
    units.length ? units.length + ' Karten · ~20 Min.' + (fromTheme < units.length ? ' · teils gemischt' : '') : '';
  $('startBtn').disabled = !units.length;
  $('startBtn').textContent = units.length ? (doneNew ? 'Noch eine Runde' : 'Los geht’s') : 'Alles gelernt ✓';
  $('newBox').classList.toggle('done', doneNew);
  // review block
  const due = dueUnits();
  const dp = due.filter(u => u.side === 'p').length, da = due.length - dp;
  $('dueNum').textContent = due.length;
  $('dueSub').textContent = due.length ? 'fällig' : (rec.r ? 'erledigt ✓' : 'nichts fällig');
  $('reviewBtn').hidden = !due.length;
  $('reviewBox').classList.toggle('done', !due.length);
  $('newPerDay').textContent = state.settings.newPerDay;
  $('slowToggle').setAttribute('aria-pressed', state.settings.slow ? 'true' : 'false');
  const autoUpload = autoUploadEnabled();
  $('autoUploadToggle').setAttribute('aria-pressed', String(autoUpload));
  $('logHint').textContent = autoUpload
    ? 'Wird einmal täglich automatisch an Calichino geschickt, wenn du online bist.'
    : 'Wird nicht automatisch verschickt. Du kannst die Datei selbst exportieren.';
  // Konjugation block
  const kd = konjDue().length, kn = konjNew().length;
  $('konjSub').textContent = kd ? kd + ' fällig' : kn ? kn + ' neue Formen' : 'alles gelernt ✓';
  $('konjBtn').textContent = kd ? 'Wiederholen' : 'Üben';
  $('konjBtn').hidden = !kd && !kn;
  const md = MODOS.reduce((a, x) => a + modoDue(x.id).length, 0);
  $('modosSub').textContent = md ? md + ' fällig' : '';
  // deck chips (Konjugation is separate, see its own block)
  const chips = $('deckChips'); chips.innerHTML = '';
  Object.keys(DECKS).filter(k => k !== 'konjugation').forEach(k => {
    const n = cards.filter(c => kindOf(c) === k && !c.modo && !fullyRetired(c.id)).length;
    const b = document.createElement('button');
    b.className = 'chip' + (state.settings.kinds.includes(k) ? ' on' : '');
    b.innerHTML = (DECKS[k].icon ? '<span class="chip-ic" aria-hidden="true">' + DECKS[k].icon + '</span> ' : '') + esc(DECKS[k].label) + ' <small>' + n + '</small>';
    b.onclick = () => {
      const ds = state.settings.kinds;
      if (ds.includes(k)) { if (ds.length > 1) ds.splice(ds.indexOf(k), 1); else toast('Mindestens ein Stapel'); }
      else ds.push(k);
      saveState(); renderHome();
    };
    chips.appendChild(b);
  });
  // stats: one row per side (Verstehen / Abrufen)
  const ac = activeCards();
  const rows = SIDES.map(side => {
    const counts = { N: 0, 1: 0, 2: 0, 3: 0 };
    ac.forEach(c => { if (side === 'a' && passiveOnly(c)) return; const p = prog(c.id, side); if (p && p.x) return; counts[p && p.s ? stageOf(p.s) : 'N']++; });
    return { side, counts };
  });
  const max = Math.max(1, ...rows.flatMap(r => Object.values(r.counts)));
  $('stats').innerHTML = rows.map(r => `<div class="stats-row"><div class="stats-label">${SIDE_LABEL[r.side]}</div><div class="stats">` +
    ['N', 1, 2, 3].map(k =>
      `<div class="stat"><div class="n">${r.counts[k]}</div><div class="bar s${k}" style="height:${Math.round(34 * r.counts[k] / max)}px"></div><div class="sl">${k === 'N' ? 'Ungesehen' : STAGE_NAMES[k]}</div></div>`).join('') + '</div></div>').join('');
  $('retiredCount').textContent = retiredUnits().length;
  renderMarks();
  $('footer').textContent = 'Calichino ' + APP_VERSION + ' · ' + cards.length + ' Karten · offline bereit';
  updateLogStats();
}
function renderThemeList(cur) {
  const list = $('themeList');
  list.innerHTML = '';
  themes.forEach(t => {
    const left = themeNewUnits(t.id).filter(u => u.side === 'p').length;
    const b = document.createElement('button');
    b.className = 'theme-item' + (cur && cur.id === t.id ? ' on' : '');
    b.innerHTML = `<span class="te">${t.emoji}</span><span class="tt"><b>${esc(t.title)}</b><small>${esc(t.focus)}</small></span><span class="tc">${left ? left : '✓'}</span>`;
    b.onclick = () => { state.meta.themePick = { day: today(), id: t.id }; saveState(); renderHome(); show('home'); };
    list.appendChild(b);
  });
}
function retiredUnits() {
  const out = [];
  cards.forEach(c => SIDES.forEach(side => { if (isRetired(c.id, side)) out.push({ c, side }); }));
  return out;
}
function renderRetired() {
  const list = $('retiredList');
  const retired = retiredUnits();
  if (!retired.length) { list.innerHTML = '<div class="empty">Noch nichts aussortiert.</div>'; return; }
  list.innerHTML = '';
  retired.forEach(({ c, side }) => {
    const row = document.createElement('div'); row.className = 'item';
    row.innerHTML = `<span><b>${esc(c.term)}</b> – ${esc(c.meaning)}<br><small>${SIDE_LABEL[side]}</small></span>`;
    const b = document.createElement('button'); b.textContent = 'Zurückholen';
    b.onclick = () => { delete state.cards[c.id][side]; saveState(); renderHome(); renderRetired(); toast('Wieder neu'); };
    row.appendChild(b); list.appendChild(row);
  });
}


// ---------- usage log (local only, uploaded only to the owner's own webspace, v1.12.17) ----------
const LOG_DB_NAME = 'calichino-log';
const LOG_STORE = 'events';
const LOG_MAX_EVENTS = 50000;
const LOG_MAX_DAYS = 90;
const LOG_LS_KEY = 'calichino.log.v1';
const LOG_LS_SEQ_KEY = 'calichino.log.lsSeq';
const LOG_VER_KEY = 'calichino.lastVersion';

function localISO(d) {
  d = d instanceof Date ? d : new Date();
  const pad = (n, w) => String(n).padStart(w || 2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) +
    '.' + pad(d.getMilliseconds(), 3) + sign + pad(Math.floor(Math.abs(off) / 60)) + ':' + pad(Math.abs(off) % 60);
}
function newSid() {
  try { return crypto.randomUUID(); } catch (e) { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
}

let _logDb = null, _logMode = 'idb', _logQueue = [], _logWriting = false, _logPruned = false, _logLeft = false;
let _logReadyRes;
const _logReady = new Promise(r => { _logReadyRes = r; });

function logOpen() {
  try {
    if (!window.indexedDB) return logOpenLs();
    const req = indexedDB.open(LOG_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LOG_STORE)) {
        const st = db.createObjectStore(LOG_STORE, { keyPath: 'k', autoIncrement: true });
        st.createIndex('t', 't', { unique: false });
      }
    };
    req.onsuccess = () => { _logDb = req.result; _logMode = 'idb'; _logReadyRes(); logFlush(); };
    req.onerror = () => logOpenLs();
  } catch (e) { logOpenLs(); }
}
function logOpenLs() { _logMode = 'ls'; _logDb = null; _logReadyRes(); }

function logEvent(type, data) {
  try {
    if (!type) return;
    const ev = { t: localISO(), type };
    if (data && typeof data === 'object') {
      Object.keys(data).forEach(k => { if (data[k] !== undefined) ev[k] = data[k]; });
    }
    if (session && session.sid && ev.sid == null) ev.sid = session.sid;
    _logQueue.push(ev);
    logFlush();
  } catch (e) { /* never break the app */ }
}
function logFlush() {
  if (_logWriting) return;
  if (_logMode === 'idb' && !_logDb) return;
  _logWriting = true;
  Promise.resolve().then(async () => {
    try {
      while (_logQueue.length) {
        const batch = _logQueue.splice(0, 80);
        if (_logMode === 'idb' && _logDb) {
          await new Promise((res, rej) => {
            try {
              const tx = _logDb.transaction(LOG_STORE, 'readwrite');
              const st = tx.objectStore(LOG_STORE);
              batch.forEach(ev => st.add(ev));
              tx.oncomplete = res;
              tx.onerror = () => { _logQueue.unshift(...batch); rej(tx.error); };
              tx.onabort = () => { _logQueue.unshift(...batch); rej(tx.error); };
            } catch (e) { _logQueue.unshift(...batch); rej(e); }
          });
        } else {
          const arr = logLsRead();
          logStampLsSeq(arr, batch);
          arr.push(...batch);
          logLsWrite(arr);
        }
      }
      if (!_logPruned) { _logPruned = true; await logPrune(); }
    } catch (e) {
      if (_logMode === 'idb') { _logMode = 'ls'; }
    } finally {
      _logWriting = false;
      if (_logQueue.length) logFlush();
    }
  }).catch(() => { _logWriting = false; });
}
// v1.12.17: the localStorage fallback gets its own increasing number per event (like IndexedDB's key), so the upload
// high-water mark also works there. Numbering continues after the highest number already stored.
function logStampLsSeq(arr, batch) {
  let seq = 0;
  try { seq = +localStorage.getItem(LOG_LS_SEQ_KEY) || 0; } catch (e) {}
  arr.forEach(e => { if (e && typeof e.k === 'number' && e.k > seq) seq = e.k; });
  batch.forEach(e => { seq++; e.k = seq; });
  try { localStorage.setItem(LOG_LS_SEQ_KEY, String(seq)); } catch (e) {}
}
function logLsRead() {
  try {
    const arr = JSON.parse(localStorage.getItem(LOG_LS_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}
function logLsWrite(arr) {
  try {
    let out = arr, raw = JSON.stringify(out);
    while (raw.length > 3500000 && out.length > 200) {
      out = out.slice(Math.floor(out.length * 0.2));
      raw = JSON.stringify(out);
    }
    localStorage.setItem(LOG_LS_KEY, raw);
  } catch (e) {
    try { localStorage.setItem(LOG_LS_KEY, JSON.stringify(arr.slice(-Math.max(50, Math.floor(arr.length / 2))))); } catch (e2) {}
  }
}
function logDayCut() {
  const d = new Date();
  d.setDate(d.getDate() - LOG_MAX_DAYS);
  return localISO(d).slice(0, 10);
}
async function logPrune() {
  try {
    const cut = logDayCut();
    if (_logMode === 'idb' && _logDb) {
      await new Promise((res, rej) => {
        const tx = _logDb.transaction(LOG_STORE, 'readwrite');
        const st = tx.objectStore(LOG_STORE);
        const req = st.openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c) return;
          const day = String(c.value && c.value.t || '').slice(0, 10);
          if (day && day < cut) { c.delete(); c.continue(); }
          else { /* later rows may still be older if mixed; keep scanning */ c.continue(); }
        };
        tx.oncomplete = res; tx.onerror = rej;
      });
      const n = await logCountRaw();
      if (n > LOG_MAX_EVENTS) {
        let left = n - LOG_MAX_EVENTS;
        await new Promise((res, rej) => {
          const tx = _logDb.transaction(LOG_STORE, 'readwrite');
          const req = tx.objectStore(LOG_STORE).openCursor();
          req.onsuccess = () => {
            const c = req.result;
            if (c && left > 0) { c.delete(); left--; c.continue(); }
          };
          tx.oncomplete = res; tx.onerror = rej;
        });
      }
    } else {
      let arr = logLsRead().filter(e => e && String(e.t || '').slice(0, 10) >= cut);
      if (arr.length > LOG_MAX_EVENTS) arr = arr.slice(arr.length - LOG_MAX_EVENTS);
      logLsWrite(arr);
    }
  } catch (e) {}
}
function logWaitIdle() {
  return new Promise(res => {
    const tick = () => { if (!_logWriting && !_logQueue.length) res(); else setTimeout(tick, 20); };
    tick();
  });
}
async function logAll() {
  await _logReady; await logWaitIdle();
  try {
    if (_logMode === 'idb' && _logDb) {
      return await new Promise((res, rej) => {
        const r = _logDb.transaction(LOG_STORE, 'readonly').objectStore(LOG_STORE).getAll();
        r.onsuccess = () => res(r.result || []);
        r.onerror = () => rej(r.error);
      });
    }
  } catch (e) {}
  return logLsRead();
}
async function logCountRaw() {
  try {
    if (_logMode === 'idb' && _logDb) {
      return await new Promise((res, rej) => {
        const r = _logDb.transaction(LOG_STORE, 'readonly').objectStore(LOG_STORE).count();
        r.onsuccess = () => res(r.result || 0);
        r.onerror = () => rej(r.error);
      });
    }
  } catch (e) {}
  return logLsRead().length;
}
async function logClearAll() {
  await _logReady;
  _logQueue = [];
  try {
    if (_logDb) {
      await new Promise((res, rej) => {
        const tx = _logDb.transaction(LOG_STORE, 'readwrite');
        tx.objectStore(LOG_STORE).clear();
        tx.oncomplete = res; tx.onerror = rej;
      });
    }
  } catch (e) {}
  try { localStorage.removeItem(LOG_LS_KEY); } catch (e) {}
}
function logSummary(events) {
  const answers = events.filter(e => e.type === 'answer' && e.mode !== 'place');
  const ok = answers.filter(e => e.ok).length;
  const days = new Set(events.map(e => String(e.t || '').slice(0, 10)).filter(Boolean));
  return {
    events: events.length,
    sessions: events.filter(e => e.type === 'session_start').length,
    answers: answers.length,
    correct: ok,
    accuracy: answers.length ? Math.round(1000 * ok / answers.length) / 10 : null,
    days: days.size,
    abandoned: events.filter(e => e.type === 'session_end' && e.reason && e.reason !== 'finished').length
  };
}
async function exportLogPayload() {
  const events = await logAll();
  const now = new Date();
  const day = localISO(now).slice(0, 10);
  const clean = events.map(e => { const o = Object.assign({}, e); delete o.k; return o; });
  return {
    name: 'calichino-log-' + day + '.json',
    payload: {
      app: 'calichino',
      version: APP_VERSION,
      exported: localISO(now),
      cards: cards.length,
      summary: logSummary(clean),
      events: clean
    }
  };
}
async function exportLog() {
  try {
    const { name, payload } = await exportLogPayload();
    const data = JSON.stringify(payload);
    try {
      const file = new File([data], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Calichino Log' });
        return;
      }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    toast('Log gespeichert');
  } catch (e) { toast('Export hat nicht geklappt'); }
}
function formatLogSize(n, bytes) {
  const size = bytes < 1024 ? bytes + ' B'
    : bytes < 1048576 ? (Math.round(bytes / 102.4) / 10) + ' KB'
    : (Math.round(bytes / 104857.6) / 10) + ' MB';
  const num = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return num + ' ' + (n === 1 ? 'Eintrag' : 'Einträge') + ' · ' + size;
}
async function updateLogStats() {
  try {
    const el = $('logStats');
    if (!el) return;
    const events = await logAll();
    const bytes = new Blob([JSON.stringify(events)]).size;
    el.textContent = events.length ? formatLogSize(events.length, bytes) : 'leer';
  } catch (e) { const el = $('logStats'); if (el) el.textContent = '–'; }
}
function typeLabel(c) {
  const k = kindOf(c);
  if (k === 'konjugation') return 'Konjugation';
  if (k === 'literatur') return 'Literatur';
  if (k === 'synonym') return 'Synonyme';
  if (k === 'signal') return 'Signalwörter';
  if (k === 'wendung') return 'Wendung';
  return 'Wort';
}
function dirLabel(side) { return side === 'p' ? 'ES→DE' : 'DE→ES'; }
function themeLabel(c) {
  const ids = (c && c.themes) || [];
  if (!ids.length) return '';
  const t = themes.find(x => x.id === ids[0]);
  return t ? t.title : ids[0];
}
function answerMs() { return Math.max(0, Date.now() - ((session && session.shownAt) || Date.now())); }
function bootLog() {
  try {
    logOpen();
    let prev = null;
    try { prev = localStorage.getItem(LOG_VER_KEY); } catch (e) {}
    if (prev && prev !== APP_VERSION) logEvent('app_update', { from: prev, to: APP_VERSION });
    try { localStorage.setItem(LOG_VER_KEY, APP_VERSION); } catch (e) {}
    const onHide = () => {
      if (!session || session.loggedEnd || _logLeft) return;
      _logLeft = true;
      const s = session.stats || {};
      logEvent('session_leave', {
        mode: session.type, pos: session.pos || 0, done: session.pos || 0,
        total: session.total || 0, right: s.right || 0, wrong: s.wrong || 0,
        durationMs: session.t0 ? Date.now() - session.t0 : 0
      });
    };
    const onShow = () => {
      if (!session || session.loggedEnd) { _logLeft = false; return; }
      if (_logLeft) { _logLeft = false; logEvent('session_resume', { mode: session.type, pos: session.pos || 0 }); }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') onHide(); else onShow();
    });
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
  } catch (e) {}
}


// ---------- v1.12.17: automatic log upload to the owner's own webspace (only that URL) ----------
// At most one successful upload per local day, only when online, only log entries newer than the last
// successful upload. Fails silently. The key is write-only (the server stores only its hash).
const UPLOAD_URL = 'https://wangenrot.de/calichino/api/log.php';
const UPLOAD_KEY = 'af36a98e02ba3533013f9d68b7aa4849332726f1e6a73529';
const UP_DEVICE_KEY = 'calichino_device_id';
const UP_AUTO_KEY = 'calichino.log.autoUpload';
const UP_MARK_KEY = 'calichino.log.uploaded';      // high-water mark {mode, seq}
const UP_DAY_KEY = 'calichino.log.uploadDay';      // local day of the last successful upload
const UP_RETRY_KEY = 'calichino.log.uploadRetryAt'; // after 429: epoch ms before which we do not try again
const UP_CHUNK_BYTES = 400 * 1024;
const UP_DAY_MS = 86400000;
const _upload = { busy: false, fetch: null };

function upStore(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch (e) {} }
function upLoad(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function autoUploadEnabled() { return upLoad(UP_AUTO_KEY) !== '0'; }
function uploadDeviceId() {
  let id = upLoad(UP_DEVICE_KEY);
  if (!id || !/^[A-Za-z0-9._-]{4,100}$/.test(id)) {
    try { id = crypto.randomUUID(); } catch (e) { id = 'd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
    upStore(UP_DEVICE_KEY, id);
  }
  return id;
}
function localDay() { return localISO(new Date()).slice(0, 10); }
function uploadMark() { try { return JSON.parse(upLoad(UP_MARK_KEY) || 'null'); } catch (e) { return null; } }
// log entries in storage order, each with a comparable sequence number (IndexedDB key or localStorage counter)
function uploadEntries(all, mode) {
  if (mode === 'idb') return all.filter(e => e && typeof e.k === 'number').map(e => ({ seq: e.k, ev: e }));
  let run = 0; const out = [];
  all.forEach(e => { if (!e) return; if (typeof e.k === 'number') run = e.k; else run++; out.push({ seq: run, ev: e }); });
  return out;
}
function uploadBody(entries) {
  return JSON.stringify({ app_version: APP_VERSION, device_id: uploadDeviceId(), sent_at: localISO(), entries: entries.map(x => { const o = Object.assign({}, x.ev); delete o.k; return o; }) });
}
// split into chunks whose JSON body stays <= limit bytes (a single huge entry goes alone)
function uploadChunks(list, limit) {
  const chunks = []; let cur = [], size = 0;
  const overhead = new TextEncoder().encode(uploadBody([])).length;
  list.forEach(x => {
    const one = new TextEncoder().encode(JSON.stringify(Object.assign({}, x.ev, { k: undefined }))).length + 1;
    if (cur.length && overhead + size + one > limit) { chunks.push(cur); cur = []; size = 0; }
    cur.push(x); size += one;
  });
  if (cur.length) chunks.push(cur);
  return chunks;
}
function uploadAllowed(now) {
  if (!autoUploadEnabled()) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  // the server accepts only the app's own origin; on localhost / tests nothing is sent (no failed request, no console noise)
  if (!(location.origin === 'https://helenav.github.io' || _upload.allowLocal)) return false;
  if (upLoad(UP_DAY_KEY) === localDay()) return false;
  const retry = +upLoad(UP_RETRY_KEY) || 0;
  if (retry > now) return false;
  return true;
}
function retryAfterMs(res) {
  const h = res && res.headers && res.headers.get ? res.headers.get('Retry-After') : null;
  let ms = 0;
  if (h) { const n = Number(h); ms = isFinite(n) ? n * 1000 : (Date.parse(h) - Date.now()); }
  return Math.max(60000, isFinite(ms) ? ms : 0, 0);
}
// runs one upload round; resolves with a short status string (for tests), never throws, never shows UI
async function maybeUploadLog(reason) {
  if (!uploadAllowed(Date.now())) return 'skipped';
  if (_upload.busy) return 'busy';
  _upload.busy = true;
  try {
    const all = await logAll();
    if (!autoUploadEnabled()) return 'skipped';
    const mode = _logMode;
    const mark = uploadMark();
    const since = mark && mark.mode === mode ? mark.seq : 0;
    const fresh = uploadEntries(all, mode).filter(x => x.seq > since);
    if (!fresh.length) return 'nothing-new';
    const doFetch = _upload.fetch || ((...a) => fetch(...a));
    let sent = 0;
    for (const chunk of uploadChunks(fresh, UP_CHUNK_BYTES)) {
      let res;
      try {
        res = await doFetch(UPLOAD_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Calichino-Key': UPLOAD_KEY }, body: uploadBody(chunk), cache: 'no-store', keepalive: false });
      } catch (e) { return sent ? 'partial' : 'network'; }   // offline again: next online moment
      if (!autoUploadEnabled()) return sent ? 'partial' : 'skipped';
      if (res.status === 201) {
        upStore(UP_MARK_KEY, JSON.stringify({ mode, seq: chunk[chunk.length - 1].seq }));
        sent++;
        continue;
      }
      if (res.status === 429) { upStore(UP_RETRY_KEY, String(Date.now() + retryAfterMs(res))); return sent ? 'partial' : 'rate'; }
      return sent ? 'partial' : 'error';   // 400/401/413/...: try again on a later trigger, no tight loop
    }
    upStore(UP_DAY_KEY, localDay());
    upStore(UP_RETRY_KEY, null);
    return 'ok';
  } catch (e) { return 'error'; }
  finally { _upload.busy = false; }
}
function uploadLater(reason) { setTimeout(() => { maybeUploadLog(reason); reportUploadRun(); }, 1500); }
function wireUpload() {
  try {
    window.addEventListener('online', () => uploadLater('online'));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') uploadLater('visible'); });
  } catch (e) {}
}

// ---------- bug report queue and upload ----------
const REPORT_URL = 'https://wangenrot.de/calichino/api/report.php';
const REPORT_STORE = 'reports';
const REPORT_LS_KEY = 'calichino.reports';
const REPORT_RETRY_KEY = 'calichino.report.uploadRetryAt';
const REPORT_LIMIT = 200;
let reportDb, reportBusy = false;

function openReportDb() {
  if (!reportDb) reportDb = new Promise(resolve => {
    try {
      if (!window.indexedDB) return resolve(null);
      const req = indexedDB.open('calichino-reports', 1);
      req.onupgradeneeded = () => req.result.createObjectStore(REPORT_STORE, { keyPath: 'id' });
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); reportDb = null; };
        resolve(db);
      };
      req.onerror = req.onblocked = () => resolve(null);
    } catch (e) { resolve(null); }
  });
  return reportDb;
}
function readReportFallback(raw) {
  try {
    const all = JSON.parse(raw);
    return Array.isArray(all) ? all.filter(r => r && typeof r.id === 'string') : [];
  } catch (e) { return []; }
}
function capReports(all) {
  return all.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).slice(-REPORT_LIMIT);
}
// Commit each mutation atomically, including the cap and any reports saved while IndexedDB was down.
async function accessReports(update, removeId) {
  const db = await openReportDb();
  if (db) try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(REPORT_STORE, 'readwrite');
      const store = tx.objectStore(REPORT_STORE);
      const req = store.getAll();
      let raw, reports;
      req.onsuccess = () => {
        try {
          // Preserve insertion order when several reports share a timestamp.
          const rows = req.result.sort((a, b) => a.order - b.order);
          const stored = new Map(rows.map(row => [row.id, row]));
          const merged = new Map(rows.map(row => [row.id, row.report]));
          raw = upLoad(REPORT_LS_KEY);
          readReportFallback(raw).forEach(r => { if (!merged.has(r.id)) merged.set(r.id, r); });
          const all = [...merged.values()];
          reports = capReports(update ? update(all) : all);
          const keep = new Set(reports.map(r => r.id));
          for (const id of stored.keys()) if (!keep.has(id)) store.delete(id);
          let order = rows.length ? rows[rows.length - 1].order : 0;
          for (const report of reports) {
            const row = stored.get(report.id);
            if (row?.report !== report) store.put({ id: report.id, order: row?.order ?? ++order, report });
          }
        } catch (e) { tx.abort(); }
      };
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        if (raw != null && upLoad(REPORT_LS_KEY) === raw) upStore(REPORT_LS_KEY, null);
        resolve(update ? true : reports);
      };
    });
  } catch (e) { /* try localStorage */ }
  const all = readReportFallback(upLoad(REPORT_LS_KEY));
  if (!update) return capReports(all);
  // If an IndexedDB deletion failed, don't acknowledge a deletion from an empty fallback.
  if (db && removeId && !all.some(r => r.id === removeId)) return false;
  try {
    localStorage.setItem(REPORT_LS_KEY, JSON.stringify(capReports(update(all))));
    return true;
  } catch (e) { return false; }
}
const reportQueue = {
  all: () => accessReports(),
  add: report => accessReports(all => [...all.filter(r => r.id !== report.id), report]),
  clear: () => accessReports(() => [])
};

function reportUploadAllowed() {
  return navigator.onLine !== false && (location.origin === 'https://helenav.github.io' || _upload.allowLocal) &&
    (+upLoad(REPORT_RETRY_KEY) || 0) <= Date.now();
}
async function reportUploadRun() {
  if (reportBusy || !reportUploadAllowed()) return 'skipped';
  reportBusy = true;
  try {
    const doFetch = _upload.fetch || ((...args) => fetch(...args));
    let sent = false;
    while (reportUploadAllowed()) {
      const [report] = await reportQueue.all();
      if (!report) return sent ? 'ok' : 'empty';
      if (!reportUploadAllowed()) break;
      const body = JSON.stringify({ app_version: APP_VERSION, device_id: uploadDeviceId(), sent_at: localISO(), report_id: report.id, report });
      let res;
      try {
        res = await doFetch(REPORT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Calichino-Key': UPLOAD_KEY }, body, cache: 'no-store', keepalive: false });
      } catch (e) { return 'network'; }
      if (res.status === 429) {
        upStore(REPORT_RETRY_KEY, Date.now() + retryAfterMs(res));
        return 'rate';
      }
      if (res.status !== 201 && res.status !== 200) return 'error';
      if (!await accessReports(all => all.filter(r => r.id !== report.id), report.id)) return 'error';
      logEvent('report_sent', { id: report.id });
      toast('Meldung gesendet');
      sent = true;
    }
    return sent ? 'ok' : 'skipped';
  } catch (e) { return 'error'; }
  finally { reportBusy = false; }
}

// ---------- scheduling ----------
function storeRecord(id, side, record) {
  const e = state.cards[id] || (state.cards[id] = {});
  e[side] = record;
}
function setStage(id, side, stage, opts = {}) {
  const { record, event } = progress.stageRecord(prog(id, side), stage, opts, today());
  storeRecord(id, side, record);
  if (event) logEvent('stage', { id, side, ...event });
  return record;
}
function rate(id, side, correct, errType, opts) {
  const { record, event } = progress.applyOutcome(prog(id, side), { correct, errType, opts }, today());
  storeRecord(id, side, record);
  if (event) logEvent('stage', { id, side, ...event });
  saveState();
}
function introduce(id, side, noCount) {      // first sight of a new unit
  if (!noCount) { newCountToday(); state.meta.newCount++; }
  const { record } = progress.introduceRecord(prog(id, side), today());
  storeRecord(id, side, record);
  saveState();
}
function retire(id, side) {
  const { record, event } = progress.retireRecord(prog(id, side), today());
  storeRecord(id, side, record);
  saveState();
  logEvent('stage', { id, side, ...event });
}

// ---------- session ----------
const sessionController = createSessionController({
  getSession: () => session,
  setSession: value => { session = value; },
  newSid, now: () => Date.now(), rng: () => Math.random(),
  newSessionUnits, reviewQueue, konjDue, konjNew, modoDue, modoNew, newUnits, dueUnits,
  introSeen, hasIntro: m => INTRO[m], openIntro, getCard: id => byId[id], prog, isRetired,
  mixOf, sessionTheme, dirLabel, typeLabel, themeLabel,
  logEvent, toast, show, markDay, saveState, bumpRender, updateProgress,
  renderCard, renderPlacement, renderQView, renderReview, showLive, renderHome, renderDone, renderPlacementDone
});

function themeNewUnits(tid) {
  return planner.themeNewUnits(learningContext(today()), tid);
}
function newSessionUnits() {
  const day = today();
  if (!state.meta.days[day]?.n) newCountToday();
  return planner.newSessionUnits(learningContext(day));
}
function startNewSession() { return sessionController.startNew(); }
function reviewedToday(p) { return progress.reviewedToday(p, today()); }
function reviewQueue() {
  return planner.reviewQueue({ ...learningContext(today()), answered: session?.doneOk || {}, rng: () => Math.random() });
}
function startReviewSession() { return sessionController.startReview(); }
function konjDue() { return planner.konjDue(learningContext(today())); }
function konjNew() { return planner.konjNew(learningContext()); }
function startKonjSession() { return sessionController.startKonj(); }
function dedupeQueue(queue) { return planner.dedupeQueue(queue); }
function beginSession(queue, type, extra) { return sessionController.begin(queue, type, extra); }
function mixOf(queue) { return round.mixOf(queue, prog); }
function sessionTheme(type, queue) { return round.sessionTheme(type, queue, { byId, themeOfDay, themeLabel }); }
// ---------- theme of the day + streak ----------
function themeOfDay() { return planner.themeOfDay(learningContext(today())); }
function dayRec(d) { return state.meta.days[d] || (state.meta.days[d] = {}); }
function markDay(kind) {
  dayRec(today())[kind] = 1;
  const keys = Object.keys(state.meta.days).map(Number).sort((a, b) => a - b);
  while (keys.length > 120) delete state.meta.days[keys.shift()];   // keep ~4 months
  state.meta.best = Math.max(state.meta.best || 0, streak());
}
function streak() { return streakOf(state.meta.days, today()); }
function requeue(item, offset, kind) {
  round.requeue(session, item, kind, round.MAX_REPEATS_IN_SESSION);
}
let curCard = null;   // set by the renderers so the card chrome can show the Caliche mark
let curReport = null;
let renderSeq = 0;
const modeContext = {
  get cards() { return cards; },
  get byId() { return byId; },
  get themes() { return themes; },
  get state() { return state; },
  get session() { return session; },
  get renderSeq() { return renderSeq; },
  get curCard() { return curCard; },
  set curCard(card) { curCard = card; },
  set curReport(report) { curReport = report; },
  $, advance, advancePlacement, answerMs, dirLabel, ensure, goForward, introduce, logEvent, modoInfo,
  newCountToday, noteAnswer, openReportSheet, prog, rate, requeue, retire, saveState, shuffle, speak,
  streak, themeLabel, themeOfDay, toast, typeLabel, unitKey
};
function bumpRender() {
  curReport = null;
  // The container survives navigation. Its reveal state belongs only to the outgoing question.
  const area = $('cardArea');
  if (area) {
    area.classList.remove('covered', 'just-revealed');
    if (area._onReveal) area.removeEventListener('click', area._onReveal);
    area._onReveal = area._uncover = null;
  }
  return ++renderSeq;
}

function next() { return sessionController.next(); }
function renderCard(card, item, dir, stage, k, p) { return showCard(card, item, dir, stage, k, p, modeContext); }
function noteAnswer(entry) {
  if (!session) return;
  round.noteAnswer(session, entry);
  curReport = () => ({ ...entry, card: byId[entry.item.id], view: 'answer' });
  updateBackBtn(modeContext);
}
function liveAnswer() { return round.liveAnswer(session); }
function goBack() { return sessionController.back(); }
function goForward() { return sessionController.forward(); }
function showLive() {
  updateBackBtn(modeContext);
  const entry = liveAnswer();
  if (entry) {
    renderReview(entry, true);
    return;
  }
  next();
}
function renderReview(entry, isLive) { return showReview(entry, isLive, modeContext); }
function renderQView(entry, isLive) { return showQView(entry, isLive, modeContext); }
function advance() { return sessionController.advance(); }
function updateProgress() { return showProgress(modeContext); }
function renderDone(s, type, due) { return showDone(s, type, due, modeContext); }

function reportOptions(mode, view, pick) {
  const area = $('cardArea');
  if (area.classList.contains('covered')) return [];
  if (mode === 'builder' && view === 'answer') return pick ? [pick] : [];
  const selectors = {
    mc: '.opts .opt:not(.gone)',
    builder: '.build-line .tile.in, .bank .tile:not(.used)',
    syn: view === 'answer' ? '.syn-row b, .syn-row s' : '.syn-tile',
    sig: view === 'answer' ? '.sig-s' : '.sig-item'
  };
  return selectors[mode] ? [...area.querySelectorAll(selectors[mode])].map(el => el.textContent) : [];
}
function reportComment(comment) { return String(comment ?? '').trim().slice(0, 2000).trimEnd(); }
function buildReport(comment) {
  if (!session || !curReport) return null;
  const { card, item, sent, dir, mode, stage, isNew, view = 'question', pick = null, verdict = null, correctText = null } = curReport();
  return JSON.parse(JSON.stringify({
    id: newSid(), created_at: localISO(), app_version: APP_VERSION, comment: reportComment(comment),
    pack: card.pack, card_id: card.id, card, sentence: sent, dir, side: item.side,
    mode: mode === 'mc' && session.type === 'konj' ? 'konj' : mode, session_type: session.type,
    stage, is_new: isNew, options: reportOptions(mode, view, pick), pick, verdict,
    correct_text: view === 'answer' ? correctText : null, view, device_id: uploadDeviceId()
  }));
}
function openReportSheet() {
  if ($('reportSheet')) return;
  const report = buildReport('');
  if (!report) return;
  const sheet = document.createElement('dialog');
  sheet.id = 'reportSheet';
  sheet.className = 'report-sheet';
  sheet.setAttribute('aria-labelledby', 'reportTitle');
  sheet.innerHTML = `<form>
    <h2 id="reportTitle">Fehler melden</h2>
    <textarea rows="3" maxlength="2000" aria-label="Kommentar (optional)" placeholder="Was stimmt hier nicht? (optional)"></textarea>
    <p class="report-error" role="alert" hidden>Meldung konnte nicht gespeichert werden.</p>
    <div class="report-actions"><button class="btn-secondary" type="button" autofocus>Abbrechen</button><button class="btn-primary" type="submit">Senden</button></div>
  </form>`;
  const form = sheet.querySelector('form');
  const send = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[type="button"]');
  sheet.addEventListener('close', () => sheet.remove());
  sheet.addEventListener('click', ev => { ev.stopPropagation(); if (ev.target === sheet) sheet.close(); });
  for (const type of ['keydown', 'keypress', 'keyup']) sheet.addEventListener(type, ev => ev.stopPropagation());
  cancel.onclick = () => sheet.close();
  form.onsubmit = async ev => {
    ev.preventDefault();
    ev.stopPropagation();
    if (send.disabled) return;
    send.disabled = true;
    report.comment = reportComment(form.querySelector('textarea').value);
    if (!await reportQueue.add(report)) {
      send.disabled = false;
      form.querySelector('.report-error').hidden = false;
      return;
    }
    logEvent('report_saved', { id: report.id });
    toast('Meldung gespeichert');
    sheet.close();
    reportUploadRun();
  };
  document.body.appendChild(sheet);
  sheet.showModal();
  logEvent('report_open', { id: report.id });
}

// ---------- "Wendung merken" ----------
function marksText() {
  return 'Gemerkte Wendungen – bitte als Wendungskarten anlegen:\n' +
    state.marks.map((m, i) => `${i + 1}. ${m.es} (${m.de}) [Karte: ${m.term}]`).join('\n');
}
async function sendMarks() {
  if (!state.marks.length) { toast('Noch nichts gemerkt'); return; }
  const text = marksText();
  try { if (navigator.share) { await navigator.share({ text }); return; } }
  catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Kopiert'); }
  catch (e) { prompt('Kopieren:', text); }
}
function renderMarks() {
  $('marksCount').textContent = state.marks.length ? state.marks.length : '';
  const list = $('marksList');
  $('marksSend').hidden = !state.marks.length;
  if (!state.marks.length) { list.innerHTML = '<div class="empty">Noch nichts gemerkt.<br>Tippe auf einer Karte auf ☆.</div>'; return; }
  list.innerHTML = '';
  state.marks.forEach(m => {
    const row = document.createElement('div'); row.className = 'item';
    row.innerHTML = `<span><b>${esc(m.es)}</b><br><small>${esc(m.de)}</small></span>`;
    const b = document.createElement('button'); b.textContent = '✕'; b.setAttribute('aria-label', 'entfernen');
    b.onclick = () => { state.marks = state.marks.filter(x => x.k !== m.k); saveState(); renderMarks(); };
    row.appendChild(b); list.appendChild(row);
  });
}
// ---------- placement mode (Schnell einstufen) ----------
function startPlacement() { return sessionController.startPlacement(); }
function advancePlacement() { return sessionController.advancePlacement(); }
function renderPlacementDone(s) { return showPlacementDone(s, modeContext); }
function renderPlacement() { return showPlacement(modeContext); }

// ---------- backup ----------
async function exportProgress() {
  const now = new Date();
  const data = encodeBackup(state, APP_VERSION, now);
  const name = 'calichino-sicherung-' + now.toISOString().slice(0, 10) + '.json';
  try {
    const file = new File([data], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Calichino Sicherung' }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  toast('Sicherung gespeichert');
}
function importProgress(file) {
  const r = new FileReader();
  r.onload = () => {
    const decoded = decodeBackup(r.result, Object.keys(DECKS));
    if ((decoded.ok || decoded.reason === 'version') && !confirm('Aktuellen Fortschritt durch die Sicherung ersetzen?')) return;
    if (!decoded.ok) { toast('Das ist keine gültige Calichino-Sicherung'); return; }
    if (!backupBeforeImport() || !saveProgress(decoded.state)) {
      toast('Sicherung konnte nicht gespeichert werden – Fortschritt unverändert');
      return;
    }
    state = decoded.state;
    renderHome(); toast('Sicherung geladen ✓');
  };
  r.readAsText(file);
}

// ---------- v1.12.19: Modi – Subjuntivo, Signalwörter, Imperativo, Condicional, Im Wechsel ----------
const MODOS = [
  { id: 'subjuntivo', emoji: '💭', title: 'Subjuntivo', sub: 'Wunsch, Zweifel: que vengas' },
  { id: 'signal', emoji: '🔎', title: 'Signalwörter Subjuntivo', sub: 'Braucht der Satz Subjuntivo?' },
  { id: 'imperativo', emoji: '👉', title: 'Imperativo', sub: 'Befehl: ¡ven! – ¡no vengas!' },
  { id: 'condicional', emoji: '🌤️', title: 'Condicional', sub: 'würde, hätte: vendría' },
  { id: 'wechsel', emoji: '🔀', title: 'Im Wechsel', sub: 'Alle drei gemischt' },
  { id: 'pronomen', emoji: '🧩', title: 'Objektpronomen', sub: 'lo, la, le · Stellung · se lo' },
  { id: 'ustedle', emoji: '🎩', title: 'Usted: le', sub: '¿Le ayudo? – höfliches le' }
];
function modoInfo(m) { return MODOS.find(x => x.id === m) || null; }
function modoCards(m) { return planner.modoCards(learningContext(), m); }
function modoDue(m) { return planner.modoDue(learningContext(today()), m); }
function modoNew(m) { return planner.modoNew(learningContext(), m); }
function wechselReady() { return planner.wechselReady(learningContext()); }
function introSeen(m) { return !!(state.meta.introSeen && state.meta.introSeen[m]); }
function startModoSession(m, skipIntro) { return sessionController.startModo(m, skipIntro); }
function modoStatus(m) {
  const d = modoDue(m).length, n = modoNew(m).length;
  if (d) return { txt: d + ' fällig', n: d };
  if (n) return { txt: n + ' neu', n };
  return { txt: 'alles gelernt ✓', n: 0 };
}
function renderModos() {
  const list = $('modoList');
  list.innerHTML = '';
  MODOS.forEach(x => {
    const st = modoStatus(x.id);
    const early = x.id === 'wechsel' && !wechselReady() ? 'Nach den drei Paketen' : x.id === 'ustedle' && modoNew('pronomen').length ? 'Nach „Objektpronomen“' : '';
    const row = document.createElement('div');
    row.className = 'modo-item';
    row.innerHTML = `<button class="modo-go" data-m="${x.id}"><span class="te">${x.emoji}</span><span class="tt"><span class="tr"><b>${esc(x.title)}</b>${early ? '' : `<small class="ms">${esc(st.txt)}</small>`}</span><small>${esc(x.sub)}</small>${early ? `<small class="ms">${esc(early)}</small>` : ''}</span></button>` +
      (INTRO[x.id] ? `<button class="modo-info" data-intro="${x.id}" aria-label="Einführung ${esc(x.title)}">Intro</button>` : '');
    row.querySelector('.modo-go').onclick = () => startModoSession(x.id);
    const ib = row.querySelector('.modo-info');
    if (ib) ib.onclick = () => openIntro(x.id, false);
    list.appendChild(row);
  });
}
// ---------- v1.12.19: Einführung (paged, no scrolling; shown automatically the first time a Modo pack opens) ----------
const ex = (es, de) => `<div class="ix"><div class="ix-es">${es}</div><div class="ix-de">${de}</div></div>`;
const INTRO = {
  subjuntivo: { title: 'Subjuntivo', pages: [
    { h: 'Wozu ist er da?', b: `<p>Der Subjuntivo ist eine eigene Verbform für alles, was <b>keine einfache Tatsache</b> ist: Wünsche, Gefühle, Zweifel, Zwecke und Dinge, die noch nicht passiert sind.</p><p>Im Deutschen gibt es dafür <b>keine echte Entsprechung</b>. Wir sagen einfach „dass du kommst“. Im Spanischen ändert sich das Verb:</p>` + ex('Sé que <b>vienes</b>.', 'Ich weiß, dass du kommst. (Tatsache)') + ex('Quiero que <b>vengas</b>.', 'Ich will, dass du kommst. (Wunsch)') },
    { h: 'Typische Auslöser', b: `<ul class="il"><li><b>quiero que</b> · <b>espero que</b></li><li><b>ojalá</b> (hoffentlich)</li><li><b>para que</b> (damit)</li><li><b>cuando</b> + Zukunft</li><li><b>es importante que</b></li><li><b>no creo que</b></li></ul><p class="im">Aber: <b>creo que</b>, <b>sé que</b> und <b>cuando</b> + Gewohnheit nehmen den normalen Indikativ.</p>` },
    { h: 'So bildest du ihn', b: `<p>Nimm die <b>yo-Form</b> des Präsens, streich das <b>-o</b> und tausch den Vokal:</p><ul class="il"><li>-ar → <b>-e</b>: hablo → <b>hable</b>, hables</li><li>-er/-ir → <b>-a</b>: como → <b>coma</b>, comas</li><li>tengo → <b>tenga</b> · hago → <b>haga</b></li></ul><p class="im">Ganz eigen: ser → <b>sea</b>, ir → <b>vaya</b>, estar → <b>esté</b>, saber → <b>sepa</b>, haber → <b>haya</b>, dar → <b>dé</b>.</p>` },
    { h: 'Beispiele', b: ex('Mi mamá quiere que yo <b>venga</b> el domingo.', 'Meine Mama will, dass ich am Sonntag komme.') + ex('Ojalá que no <b>llueva</b> en las fiestas.', 'Hoffentlich regnet es beim Fest nicht.') + ex('Avísame cuando <b>llegues</b>, pues.', 'Sag Bescheid, wenn du ankommst.') }
  ] },
  signal: { title: 'Signalwörter', pages: [
    { h: 'Diese Wörter rufen den Subjuntivo', b: `<ul class="il sg"><li><i>Wunsch</i> quiero que, espero que, te pido que</li><li><i>Gefühl</i> me alegra que, me da miedo que</li><li><i>Zweifel, Verneinung</i> no creo que, dudo que, es posible que</li><li><i>Zweck</i> para que, sin que</li><li><i>Zukunft</i> cuando, hasta que, antes de que</li><li><i>immer</i> ojalá</li></ul><p class="im">Kein Subjuntivo: creo que, sé que, es verdad que, cuando + Gewohnheit.</p>` },
    { h: 'So geht die Karte', b: `<p>Du siehst <b>vier Sätze</b>. Das Verb steht in Klammern, z. B. <span class="sig-gap">llegar</span>.</p><p>Tippe <b>jeden Satz</b> an, der den Subjuntivo braucht. Mal ist es einer, meist zwei, manchmal drei.</p><p>Danach siehst du bei jedem Satz das Signalwort und einen kurzen Grund.</p>` }
  ] },
  imperativo: { title: 'Imperativo', pages: [
    { h: 'Wozu ist er da?', b: `<p>Der Imperativ ist die <b>Befehls- und Bitteform</b>, wie im Deutschen „Komm!“, „Kommen Sie!“, „Kommt!“.</p><p>Im Alltag brauchst du drei Personen:</p><ul class="il"><li><b>tú</b> (du): ¡ven!</li><li><b>usted</b> (Sie): ¡venga!</li><li><b>ustedes</b> (ihr / Sie, mehrere): ¡vengan!</li></ul><p class="im">Mit <b>por favor</b> klingt jede Form freundlich.</p>` },
    { h: 'Bejaht', b: `<ul class="il"><li><b>tú</b> = er/sie-Form des Präsens: habla, come, escribe</li><li>Kurz und eigen: <b>ten, ven, pon, sal, haz, di, ve, sé</b></li><li><b>usted / ustedes</b> = Subjuntivo-Form: hable / hablen, venga / vengan</li></ul><p class="im">Pronomen hängen hinten dran: <b>dime</b>, <b>tráelo</b>, <b>siéntese</b>.</p>` },
    { h: 'Verneint', b: `<p>Verneint nimmst du <b>immer den Subjuntivo</b>:</p><ul class="il"><li>¡ven! → ¡no <b>vengas</b>!</li><li>¡come! → ¡no <b>comas</b>!</li><li>¡vete! → ¡no te <b>vayas</b>!</li></ul><p class="im">Pronomen stehen dann vorn: dímelo → no me lo <b>digas</b>.</p>` },
    { h: 'Beispiele', b: ex('¡<b>Pase</b> adelante, está en su casa!', 'Kommen Sie herein, fühlen Sie sich wie zu Hause!') + ex('Mija, <b>ven</b> a comer, que se enfría.', 'Kleine, komm essen, sonst wird es kalt.') + ex('No te <b>preocupes</b>, yo te llevo.', 'Mach dir keine Sorgen, ich bringe dich hin.') }
  ] },
  condicional: { title: 'Condicional', pages: [
    { h: 'Wozu ist er da?', b: `<p>Der Condicional ist der deutsche <b>Konjunktiv II</b>: würde, hätte, wäre, könnte.</p><ul class="il"><li><b>Gedachtes</b>: Si tuviera tiempo, <b>iría</b>.</li><li><b>Höfliche Bitte</b>: ¿<b>Podría</b> ayudarme?</li><li><b>Rat</b>: <b>Deberías</b> descansar.</li></ul>` },
    { h: 'So bildest du ihn', b: `<p>Ganzer <b>Infinitiv + -ía</b>:</p><ul class="il"><li>hablar → hablar<b>ía</b>, hablar<b>ías</b></li><li>comer → comer<b>ía</b> · vivir → vivir<b>ía</b></li></ul><p class="im">Eigene Stämme: <b>tendr-</b> (tener), <b>har-</b> (hacer), <b>dir-</b> (decir), <b>podr-</b>, <b>saldr-</b>, <b>pondr-</b>, <b>vendr-</b>, <b>querr-</b>, <b>sabr-</b>, <b>habr-</b>.</p>` },
    { h: 'Nicht verwechseln', b: `<ul class="il"><li><b>tendría</b> = hätte (Condicional)</li><li>tendré = werde haben (Futuro)</li><li>tenía = hatte (Imperfecto)</li></ul><p>Merke: Condicional hat <b>r + ía</b>. Das Futuro hat kein <b>í</b>, das Imperfecto kein <b>r</b>.</p>` },
    { h: 'Beispiele', b: ex('Si tuviera más tiempo, <b>aprendería</b> a bailar cumbia.', 'Wenn ich mehr Zeit hätte, würde ich Cumbia tanzen lernen.') + ex('Disculpe, ¿me <b>podría</b> decir dónde para el bus?', 'Entschuldigung, könnten Sie mir sagen, wo der Bus hält?') + ex('Yo que tú, no <b>saldría</b> con este aguacero.', 'An deiner Stelle würde ich bei dem Platzregen nicht rausgehen.') }
  ] },
  wechsel: { title: 'Im Wechsel', pages: [
    { h: 'Welche Form passt?', b: `<ul class="il wl"><li><i>Subjuntivo</i> Wunsch, Gefühl, Zweifel + que, ojalá, para que, cuando + Zukunft: que <b>vengas</b></li><li><i>Imperativo</i> direkte Aufforderung, oft mit ¡…!: ¡<b>ven</b>! – verneint: ¡no <b>vengas</b>!</li><li><i>Condicional</i> nur gedacht oder höflich, oft mit si + tuviera: <b>vendrías</b></li><li><i>Indikativ</i> einfache Tatsache: <b>vienes</b></li></ul><p class="im">Achte auf das Signal im Satz.</p>` }
  ] },
  pronomen: { title: 'Objektpronomen', pages: [
    { h: 'Wen? Wem?', b: `<p>Wie im Deutschen gibt es zwei Fälle:</p><ul class="il"><li><b>lo, la, los, las</b> = wen? (Akkusativ): <b>la</b> veo = ich sehe sie</li><li><b>le, les</b> = wem? (Dativ): <b>le</b> hablo = ich spreche mit ihr</li></ul><p class="im">Aber der Fall ist nicht immer derselbe wie im Deutschen. Das üben die Karten.</p>` },
    { h: 'Anders als im Deutschen', b: `<ul class="il"><li>ayudar: <b>la</b> ayudo (ihr helfen)</li><li>escuchar: <b>lo</b> escucho (ihm zuhören)</li><li>preguntar: <b>le</b> pregunto (ihn fragen)</li><li>pedir: <b>le</b> pido (ihn bitten)</li><li>gustar: <b>le</b> gusta (ihm gefällt)</li><li>llamar: <b>la</b> llamo (anrufen)</li></ul>` },
    { h: 'usted: le oder lo / la?', b: `<p><b>le</b> heißt auch <b>Ihnen</b>: le doy = ich gebe Ihnen.</p><p>Ist usted das <b>direkte Objekt</b>, nimmst du lo / la:</p><ul class="il"><li>Doña Rosa, me alegra <b>verla</b>.</li><li>Don Carlos, me alegra <b>verlo</b>.</li></ul>` },
    { h: 'Wohin mit dem Pronomen?', b: `<ul class="il"><li>vor dem Verb: <b>la</b> llamo</li><li>Verb + Infinitiv: beides: <b>la</b> puedo llamar · puedo llamar<b>la</b></li><li>nur Infinitiv: angehängt: antes de llamar<b>la</b></li><li>bejahter Imperativ: angehängt: dá<b>mela</b></li><li>verneint: davor: no <b>me lo</b> digas</li></ul>` },
    { h: 'se lo', b: `<p>le / les + lo / la / los / las wird zu <b>se</b>:</p><ul class="il"><li>le doy el libro → <b>se lo</b> doy</li><li>le mando la carta → <b>se la</b> mando</li><li>dile la verdad → di<b>sela</b></li></ul><p class="im">Nie „le lo“. Das se kann ihm, ihr, Ihnen oder ihnen heißen.</p>` },
    { h: 'Beispiele', b: ex('A mi abuela <b>la</b> visito cada semana.', 'Meine Oma besuche ich jede Woche.') + ex('A mi abuela <b>le</b> llevo sopa.', 'Meiner Oma bringe ich Suppe.') + ex('La sopa? Ahorita <b>se la</b> llevo.', 'Die Suppe? Gleich bringe ich sie ihr.') }
  ] },
  ustedle: { title: 'Usted: le', pages: [
    { h: 'Das höfliche le', b: `<p>Mit <b>usted</b> sagt man in Mittelamerika bei diesen Wendungen gern <b>le</b>:</p><ul class="il"><li>¿<b>Le</b> ayudo?</li><li>No <b>le</b> quiero molestar</li><li><b>Le</b> espero aquí · <b>Le</b> llamo mañana</li><li><b>Le</b> saludo · <b>Le</b> acompaño · <b>Le</b> atiendo</li></ul><p class="im">Auch lo / la ist richtig. le klingt höflicher.</p>` },
    { h: 'Beispiele', b: ex('Un momentito, señora, ya <b>le</b> atiendo.', 'Einen Moment, gnädige Frau, ich bin gleich für Sie da.') + ex('Perdone, no <b>le</b> quiero molestar.', 'Verzeihen Sie, ich will Sie nicht stören.') + ex('Don Beto, <b>le</b> llamo mañana.', 'Don Beto, ich rufe Sie morgen an.') }
  ] }
};
let introRun = null;
function openIntro(m, thenStart) {
  if (!INTRO[m]) return;
  introRun = { m, i: 0, thenStart: !!thenStart };
  logEvent('intro_open', { modo: m, auto: !!thenStart });
  show('intro'); renderIntro();
}
function renderIntro() {
  const r = introRun, it = INTRO[r.m], pg = it.pages[r.i], last = r.i === it.pages.length - 1;
  $('introTitle').textContent = 'Einführung · ' + it.title;
  $('introPage').innerHTML = `<h3>${esc(pg.h)}</h3><div class="ib">${pg.b}</div>`;
  $('introDots').innerHTML = it.pages.map((_, i) => `<i class="${i === r.i ? 'on' : ''}"></i>`).join('');
  $('introPrev').disabled = r.i === 0;
  $('introNext').textContent = last ? (r.thenStart ? 'Los geht’s' : 'Fertig') : 'Weiter';
}
function closeIntro(done) {
  const r = introRun; if (!r) return;
  state.meta.introSeen = state.meta.introSeen || {};
  state.meta.introSeen[r.m] = today(); saveState();
  logEvent('intro_close', { modo: r.m, page: r.i + 1, of: INTRO[r.m].pages.length, done: !!done });
  introRun = null;
  if (done && r.thenStart) { startModoSession(r.m, true); return; }
  renderModos(); show('modos');
}
function introStep(d) {
  const r = introRun; if (!r) return;
  const n = INTRO[r.m].pages.length;
  if (r.i + d >= n) return closeIntro(true);
  r.i = Math.max(0, r.i + d); renderIntro();
}

// ---------- wiring ----------
function wire() {
  $('startBtn').onclick = startNewSession;
  $('reviewBtn').onclick = startReviewSession;
  $('konjBtn').onclick = startKonjSession;
  $('modosBtn').onclick = () => { renderModos(); show('modos'); };
  $('introClose').onclick = () => closeIntro(false);
  $('introPrev').onclick = () => introStep(-1);
  $('introNext').onclick = () => introStep(1);
  $('doneReview').onclick = startReviewSession;
  $('placeBtn').onclick = startPlacement;
  $('themeBtn').onclick = () => { renderThemeList(themeOfDay()); show('themes'); };
  $('marksBtn').onclick = () => { renderMarks(); show('marks'); };
  $('moreBtn').onclick = () => { renderHome(); show('more'); };
  $('retiredBtn').onclick = () => { renderRetired(); show('retired'); };
  document.querySelectorAll('[data-back]').forEach(b => b.onclick = () => { renderHome(); show(b.dataset.back || 'home'); });
  $('quitBtn').onclick = sessionController.quit;
  $('backBtn').onclick = goBack;
  $('doneBtn').onclick = () => { renderHome(); show('home'); };
  $('newMinus').onclick = () => { state.settings.newPerDay = Math.max(5, state.settings.newPerDay - 5); saveState(); renderHome(); };
  $('newPlus').onclick = () => { state.settings.newPerDay = Math.min(100, state.settings.newPerDay + 5); saveState(); renderHome(); };
  $('slowToggle').onclick = () => { state.settings.slow = !state.settings.slow; saveState(); renderHome(); };
  $('autoUploadToggle').onclick = () => { upStore(UP_AUTO_KEY, autoUploadEnabled() ? '0' : '1'); renderHome(); };
  $('exportBtn').onclick = exportProgress;
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = e => { if (e.target.files[0]) importProgress(e.target.files[0]); e.target.value = ''; };
  $('logExportBtn').onclick = () => { exportLog(); };
  $('logClearBtn').onclick = () => {
    if (!confirm('Nutzungslog auf diesem Gerät löschen? Das lässt sich nicht rückgängig machen.')) return;
    logClearAll().then(() => { updateLogStats(); toast('Log gelöscht'); });
  };
  $('marksSend').onclick = sendMarks;
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then(reg => {
      window.__swRegistered = true;
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w && w.addEventListener('statechange', () => {
          if (w.state === 'activated' && navigator.serviceWorker.controller) toast('Update geladen – beim nächsten Start aktiv');
        });
      });
    }).catch(e => console.warn('SW', e));
  });
}

bootLog();
wire();
wireUpload();
loadData().then(() => {
  renderHome(); show('home');
  logEvent('app_open', { version: APP_VERSION, cards: cards.length });
  uploadLater('start');
})
  .catch(e => { console.error(e); $('footer').textContent = 'Daten konnten nicht geladen werden.'; });

// test hook
window.__calichino = { get state() { return state; }, get cards() { return cards; }, get session() { return session; }, today, marksText, migrate, newUnits, newSessionUnits, activeReady, introduce, rate, reviewedToday, streak, themeOfDay, get themes() { return themes; }, startNewSession, startReviewSession,
  startKonjSession, beginSession, reviewQueue, konjDue, konjNew, stageOf, setStage, builderTiles, builderParts, builderMatches, builderSentence, builderSentences, builderJudge, builderAccepted, tokDist, foldKey, withTarget, builderLevel, NEAR_MIN_TILES, synJudge, synTiles, spellingVariants, INTERVAL, STEPS, dedupeQueue, goBack, goForward, isGenuineNear,
  upload: { run: maybeUploadLog, allowed: uploadAllowed, chunks: uploadChunks, entries: uploadEntries, body: uploadBody, deviceId: uploadDeviceId, state: _upload, url: UPLOAD_URL, appVersion: () => APP_VERSION, get mode() { return _logMode; } },
  report: { build: buildReport, queue: reportQueue, run: reportUploadRun, open: openReportSheet, url: REPORT_URL },
  log: { event: logEvent, all: logAll, clear: logClearAll, exportPayload: exportLogPayload, localISO, ready: () => _logReady.then(logWaitIdle) },
  MODOS, INTRO, modoCards, modoDue, modoNew, startModoSession, openIntro, sigJudge, wechselReady, konjAllCards, renderModos,
  uncover: () => { const a = $("cardArea"); if (a && a._uncover) a._uncover(); } };
